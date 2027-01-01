"""Synthetic tests of the shelf origin. No network, browser account or live data."""

import json
import os
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

import server


class ShelfTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        cls.other_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)

    def get_signing_key(self, kid):
        if kid != "sample":
            raise jwt.PyJWKClientError("Unknown key")
        return SimpleNamespace(key=self.key.public_key())

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name).resolve()
        self.public = base / "app"
        self.public.mkdir()
        for f in server.ASSETS:
            (self.public / f).write_bytes(f.encode())
        (self.public / "extra.txt").write_text("do not publish")
        root = patch.object(server, "ROOT", self.public)
        root.start()
        self.addCleanup(root.stop)
        self.shelf = base / "shelf.json"
        self.original = {
            "version": 1,
            "revision": 3,
            "items": [
                {"id": "a" * 64, "title": "Private sample", "keptAt": None},
                {"id": "b" * 64, "title": "Earlier sample", "keptAt": "2026-05-01T10:00:00Z"},
            ],
        }
        self.shelf.write_text(json.dumps(self.original))
        self.shelf.chmod(0o600)
        self.cfg = server.Settings(
            host="reader.example", issuer="https://example.cloudflareaccess.com",
            audience="b" * 64, owner="owner@example.invalid", shelf=self.shelf
        )
        self.origin = "https://" + self.cfg.host
        self.url = "/api/v1/shelf"
        self.api = "/api/v1/keep"
        self.delete = "/api/v1/delete"
        self.removal = {"revision": 3, "id": "b" * 64, "deleted": True}
        self.change = {"revision": 3, "id": "a" * 64, "kept": True, "note": "Sample 🌟"}
        self.app = server.create_app(self.cfg, key_source=self)
        self.client = TestClient(self.app, base_url=self.origin, follow_redirects=False)
        self.addCleanup(self.client.close)
        self.header = "Cf-Access-Jwt-Assertion"
        self.auth = {self.header: self.token()}
        self.write_auth = {**self.auth, "Origin": self.origin}

    def token(self, omit=None, key=None, kid="sample", **changes):
        now = int(time.time())
        claims = {
            "iat": now - 5, "exp": now + 180, "iss": self.cfg.issuer,
            "aud": [self.cfg.audience], "sub": "example", "email": self.cfg.owner,
            "type": "app",
        } | changes
        if omit:
            del claims[omit]
        return jwt.encode(claims, key or self.key, algorithm="RS256", headers={"kid": kid})

    def test_auth_on_every_path(self):
        for path in ["/", self.url, self.api, self.delete, "/docs", "/sw.js", "/index.html", "/server.py"]:
            with self.subTest(path=path):
                res = self.client.get(path)
                self.assertEqual(res.status_code, 401)
                self.assertIn("no-store", res.headers["cache-control"])
                self.assertEqual(res.headers["referrer-policy"], "no-referrer")
                self.assertNotIn("access-control-allow-origin", res.headers)
        self.assertEqual(self.client.post(self.api, json=self.change).status_code, 401)
        self.assertEqual(self.client.head("/").status_code, 401)

    def test_share_requires_owner_and_exact_origin_even_on_a_valid_link(self):
        url = "/api/v1/share"
        body = {"url": "https://example.org/guide"}
        before = self.shelf.read_bytes()
        for headers, status in [
            ({}, 401),
            ({"Origin": self.origin, self.header: self.token(email="guest@example.invalid")}, 401),
            ({"Origin": self.origin, self.header: self.token(exp=0)}, 401),
            (self.auth, 403),
            (self.auth | {"Origin": "null"}, 403),
            (self.auth | {"Origin": "https://other.example.org"}, 403),
        ]:
            r = self.client.post(url, headers=headers, json=body)
            self.assertEqual(r.status_code, status)
            self.assertIn("no-store", r.headers["cache-control"])
        self.assertEqual(self.client.post(url, headers=self.write_auth, data=body).status_code, 415)
        self.assertEqual(self.client.get(url, headers=self.auth).status_code, 405)
        self.assertEqual(self.client.post("/share", headers=self.write_auth, data=body).status_code, 405)
        self.assertEqual(self.shelf.read_bytes(), before)

    def test_share_rejects_unsafe_links_without_echoing_fields(self):
        url = "/api/v1/share"
        before = self.shelf.read_bytes()
        ok = {"url": "https://example.org/page"}
        bad = [None, 4, {}, ["x"], "https://localhost/", "javascript:alert(1)", "file:///etc",
               "http://192.168.1.1/", "http://[::1]/", "https://example.org:8443/",
               "https://example.org\\@example.net/", "https://user:private-marker@example.org/",
               "https://example.org/?sig=private-marker", "https://example.org/#access_token=value",
               "https://example.org/#x\nz", "https://thing.lan", "https://intranet.local/",
               "https://example.org/?a=%3Fcode%3Dprivate-marker", "https://example.org/?%74oken=x",
               "https://example.org/?x=%0d", "https://example.org/%ZZ", "https://example.org/%00",
               "https://example.org/" + "b"*4096, "https://example.org/../path"]
        for obj in [*({"url": raw} for raw in bad), {}, [], ok | {"kept": True}, ok | {"note":"private-marker"},
                    ok | {"title": 42}, ok | {"title": None}, ok | {"title": "a"*241}, ok | {"title": "a\nb"}]:
            r = self.client.post(url, headers=self.write_auth, json=obj)
            self.assertEqual(r.status_code, 400, obj)
            self.assertNotIn("private-marker", r.text)
        headers = self.write_auth | {"Content-Type": "application/json"}
        r = self.client.post(url, headers=headers, content='{"url":"https://example.org","url":"x"}')
        self.assertEqual(r.status_code, 400)
        self.assertEqual(self.client.post(url, headers=headers, content="x"*65537).status_code, 413)
        self.assertEqual(self.shelf.read_bytes(), before)

    def test_share_roundtrip_is_one_article_and_one_receipt_across_clients(self):
        import catalog
        payload = {"url":"https://EXAMPLE.org:443/guide/?utm_medium=demo&id=7#section",
                   "title":"<b>Sample</b> & notes"}
        url = "/api/v1/share"
        with patch("socket.getaddrinfo", side_effect=AssertionError("unexpected network access")):
            r = self.client.post(url, headers=self.write_auth, json=payload)
        identity = catalog.article_id("https://example.org/guide?id=7")
        receipt = dict(id=identity, revision=4, status="created")
        self.assertEqual(r.json(), receipt)
        self.assertIn("no-store", r.headers["cache-control"])
        data = self.client.get(self.url, headers=self.auth).json()
        item = data["items"][-1]
        self.assertEqual(item["url"], "https://example.org/guide/?id=7#section")
        self.assertTrue(item["inbox"] and not item["keptAt"] and not item["note"])
        self.assertEqual(item["title"], payload["title"])
        other = "https://example.org/guide?id=7"
        self.assertEqual(catalog.share_link(self.shelf, other), dict(receipt, status="existing"))
        removal = dict(id=identity,revision=4,deleted=True)
        self.assertEqual(self.client.post(self.delete,headers=self.write_auth,json=removal).status_code,200)
        self.assertEqual(self.client.post(url, headers=self.write_auth, json=payload).json(),
                         dict(receipt, status="deleted", revision=5))
        restored = self.client.post(self.delete, headers=self.write_auth,
                                    json=dict(removal, revision=5, deleted=False)).json()
        self.assertEqual(restored["items"][-1],item)

    def test_concurrent_shared_links_preserve_keep_and_note(self):
        import catalog
        url = "http://example.org:80/authors/writing"
        with ThreadPoolExecutor(max_workers=6) as pool:
            results = list(pool.map(lambda _:catalog.share_link(self.shelf,url), range(12)))
        self.assertEqual(sum(r["status"] == "created" for r in results),1)
        self.assertEqual({r["revision"] for r in results},{4})
        identity = results[0]["id"]
        server.update_shelf(self.shelf,dict(id=identity,kept=True,note="My note",revision=4))
        data = server.read_shelf(self.shelf)
        old = data["items"][-1]
        old.update(inbox=False, receivedAt=(server.utcnow()-timedelta(days=10)).isoformat())
        server.write_shelf(self.shelf,data)
        received = catalog.share_link(self.shelf,url,"New label")
        self.assertEqual(received,dict(id=identity,status="received",revision=6))
        item = server.read_shelf(self.shelf)["items"][-1]
        self.assertTrue(item["inbox"])
        for field in ("note","title","keptAt","source","url"):
            self.assertEqual(item[field],old[field])

    def test_wrong_identity_or_signature(self):
        for changes in [
            dict(iss="https://another.cloudflareaccess.com"), dict(aud="c" * 64),
            dict(aud=[self.cfg.audience, "a" * 64]), dict(sub=""), dict(type="service"),
            dict(exp=123), dict(iat=int(time.time()) + 600), dict(email="other@example.invalid"),
            dict(key=self.other_key), dict(kid="unknown"),
            *[dict(omit=k) for k in ["iss", "aud", "sub", "iat", "exp", "email", "type"]],
        ]:
            with self.subTest(fields=list(changes)):
                r = self.client.get(self.url, headers={self.header: self.token(**changes)})
                self.assertEqual(r.status_code, 401)
        r = self.client.get(self.url, headers={self.header: "invalid", "Cf-Access-Authenticated-User-Email": self.cfg.owner})
        self.assertEqual(r.status_code, 401)
        with patch.object(self, "get_signing_key", side_effect=OSError):
            self.assertEqual(self.client.get(self.url, headers=self.auth).status_code, 401)

    def test_asset_and_origin_boundaries(self):
        for path in ["/", *["/" + name for name in server.ASSETS]]:
            r = self.client.get(path, headers=self.auth)
            self.assertEqual(r.status_code, 200, path)
            self.assertEqual(r.content, (path.lstrip("/") or "index.html").encode())
            self.assertIn("script-src 'self';", r.headers["content-security-policy"])
            self.assertIn("frame-ancestors 'none'", r.headers["content-security-policy"])
        for path in ["/docs", "/redoc", "/openapi.json", "/extra.txt", "/server.py",
                     "/nested/index.html", "/shelf.json", "/%2e%2e/shelf.json"]:
            self.assertEqual(self.client.get(path, headers=self.auth).status_code, 404, path)
        (self.public / "index.html").unlink()
        (self.public / "index.html").symlink_to(self.shelf)
        self.assertEqual(self.client.get("/", headers=self.auth).status_code, 404)
        r = self.client.get(self.url, headers={**self.auth, "Host": "other.example"})
        self.assertEqual(r.status_code, 403)
        r = self.client.options(self.api, headers=self.write_auth)
        self.assertEqual(r.status_code, 405)
        self.assertNotIn("access-control-allow-origin", r.headers)
        self.assertEqual(self.client.get(self.url, headers=self.auth).json(), self.original)

    def test_ambiguous_headers_and_framing(self):
        for name, value, status in [
            (self.header, self.auth[self.header], 401), ("Host", self.cfg.host, 403),
            ("Origin", self.origin, 403), ("Content-Type", "application/json", 415),
            ("Content-Length", "999", 400), ("Transfer-Encoding", "chunked", 400),
            ("Content-Encoding", "gzip", 400),
        ]:
            body = json.dumps(self.change).encode()
            headers = [*self.write_auth.items(), ("Host", self.cfg.host), ("Content-Type", "application/json"),
                       ("Content-Length", str(len(body))), (name, value)]
            with self.subTest(name=name):
                self.assertEqual(self.client.post(self.api, content=body, headers=headers).status_code, status)
        for origin in [None, "null", "http://" + self.cfg.host, "https://other.example"]:
            headers = dict(self.auth)
            if origin:
                headers["Origin"] = origin
            self.assertEqual(self.client.post(self.api, headers=headers, json=self.change).status_code, 403)
        self.assertEqual(self.client.post(self.api, headers=self.write_auth, data=self.change).status_code, 415)
        self.assertEqual(json.loads(self.shelf.read_bytes()), self.original)

    def test_exact_json_contract(self):
        for data in [
            self.change | {"title": "change"}, self.change | {"revision": True},
            self.change | {"kept": 1}, self.change | {"kept": False},
            self.change | {"id": "A" * 64}, self.change | {"note": None},
            self.change | {"note": "\ud800"}, self.change | {"id": []}, [self.change],
            {k: v for k, v in self.change.items() if k != "note"},
        ]:
            with self.subTest(fields=type(data).__name__):
                r = self.client.post(self.api, headers=self.write_auth | {"Content-Type": "application/json"},
                                     content=json.dumps(data))
                self.assertEqual(r.status_code, 400)
        for raw in [b'{"id":"1","id":"2"}', b'{', b'\xff']:
            self.assertEqual(self.client.post(self.api, headers=self.write_auth |
                             {"Content-Type": "application/json"}, content=raw).status_code, 400)
        r = self.client.post(self.api, json=self.change | {"id": "c" * 64}, headers=self.write_auth)
        self.assertEqual(r.status_code, 404)
        self.assertEqual(json.loads(self.shelf.read_bytes()), self.original)

    def test_save_edit_remove(self):
        r = self.client.post(self.api, headers=self.write_auth, json=self.change)
        self.assertEqual(r.status_code, 200)
        result = r.json()
        self.assertEqual(result["revision"], 4)
        self.assertEqual(result["items"][1], self.original["items"][1])
        stamp = result["items"][0]["keptAt"]
        self.assertTrue(stamp)
        self.assertEqual(result["items"][0]["note"], self.change["note"])
        self.assertEqual(self.client.get(self.url, headers=self.auth).json(), result)
        self.assertEqual(self.client.post(self.api, headers=self.write_auth, json=self.change).status_code, 409)
        r = self.client.post(self.api, headers=self.write_auth, json=self.change | {"revision": 4, "note": "edit"})
        self.assertEqual(r.json()["items"][0]["keptAt"], stamp)
        r = self.client.post(self.api, headers=self.write_auth, json=self.change |
                             {"revision": 5, "note": "", "kept": False})
        self.assertEqual(r.json()["items"][0]["keptAt"], None)
        self.assertEqual(r.json()["items"][0]["note"], "")
        self.assertEqual(r.json()["revision"], 6)
        for path in [self.shelf, self.shelf.with_suffix(".lock")]:
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)

    def test_delete_requires_owner_origin_and_exact_body(self):
        for deleted in (True, False):
            body = self.removal | {"deleted": deleted}
            for headers, status in [
                ({"Origin": self.origin}, 401),
                (self.write_auth | {self.header: self.token(email="other@example.invalid")}, 401),
                (self.auth, 403), (self.write_auth | {"Origin": "https://other.example"}, 403),
            ]:
                self.assertEqual(self.client.post(self.delete, json=body, headers=headers).status_code, status)
        for body in [
            self.change, self.removal | {"revision": True}, self.removal | {"id": "bad"},
            self.removal | {"deleted": 1}, self.removal | {"note": "other"}, {},
        ]:
            r = self.client.post(self.delete, json=body, headers=self.write_auth)
            self.assertEqual(r.status_code, 400)
        self.assertEqual(self.client.post(self.api, json=self.removal, headers=self.write_auth).status_code, 400)
        self.assertEqual(self.client.post(self.delete, data=self.removal, headers=self.write_auth).status_code, 415)
        for change, status in [({"revision": 2}, 409), ({"id": "c" * 64}, 404), ({"deleted": False}, 404)]:
            r = self.client.post(self.delete, json=self.removal | change, headers=self.write_auth)
            self.assertEqual(r.status_code, status)
        self.assertEqual(json.loads(self.shelf.read_bytes()), self.original)

    def test_delete_and_undo_restore_saved_note_privately(self):
        now = datetime.now(timezone.utc)
        item = self.original["items"][1]
        item.update(note="Example note", inbox=False)
        self.shelf.write_text(json.dumps(self.original | {"importedSaves": {item["id"]: item["keptAt"]}}))
        with patch.object(server, "utcnow", return_value=now) as clock:
            r = self.client.post(self.delete, json=self.removal, headers=self.write_auth)
            self.assertEqual(r.status_code, 200)
            self.assertEqual(r.json(), self.original | {"revision": 4, "items": self.original["items"][:1]})
            self.assertEqual(self.client.get(self.url, headers=self.auth).json(), r.json())
            record = json.loads(self.shelf.read_bytes())["deleted"][item["id"]]
            self.assertEqual(record, {"at": now.isoformat(), "item": item})
            self.assertEqual(self.client.post(self.delete, json=self.removal, headers=self.write_auth).status_code, 409)
            # Other mutations must also keep all deletion metadata off the wire.
            r = self.client.post(self.api, json=self.change | {"revision": 4}, headers=self.write_auth)
            self.assertEqual(r.status_code, 200)
            self.assertNotIn("deleted", r.json())
            self.assertNotIn("importedSaves", r.json())
            self.assertNotIn(item["note"], r.text)
            clock.return_value = now + timedelta(seconds=29, milliseconds=999)
            undo = self.removal | {"revision": 5, "deleted": False}
            r = self.client.post(self.delete, json=undo, headers=self.write_auth)
            self.assertEqual(r.status_code, 200)
            self.assertEqual(r.json()["revision"], 6)
            self.assertEqual(r.json()["items"][1], item)
            self.assertNotIn(item["id"], json.loads(self.shelf.read_bytes()).get("deleted", {}))

    def test_delete_deadline_purges_item_and_keeps_marker(self):
        now = datetime.now(timezone.utc)
        identity = self.original["items"][0]["id"]
        with patch.object(server, "utcnow", return_value=now) as clock:
            r = self.client.post(self.delete, json=self.removal | {"id": identity}, headers=self.write_auth)
            self.assertEqual(r.status_code, 200)
            self.assertNotIn(identity, r.text)
            clock.return_value = now + timedelta(seconds=30)
            self.assertEqual(self.client.get("/api/v1/revision", headers=self.auth).json(), {"revision": 4})
            data = json.loads(self.shelf.read_bytes())
            self.assertEqual(data["deleted"], {identity: {"at": now.isoformat()}})
            self.assertEqual(data["items"], self.original["items"][1:])
            undo = {"revision": 4, "id": identity, "deleted": False}
            self.assertEqual(self.client.post(self.delete, json=undo, headers=self.write_auth).status_code, 410)
            self.assertEqual(self.client.get(self.url, headers=self.auth).json(), r.json())

    def test_inbox_maintenance_is_based_on_arrival(self):
        now = datetime.now(timezone.utc)
        old = (now - timedelta(days=8)).isoformat()
        unkept, kept = self.original["items"]
        unkept.update(inbox=True, receivedAt=old, collectedAt=now.isoformat())
        kept.update(inbox=True, receivedAt=old)
        fresh = dict(unkept, id="c"*64, collectedAt=old, publishedAt=old, receivedAt=now.isoformat())
        legacy = {"id": "d"*64, "keptAt": None, "inbox": True}
        self.original["items"].extend([fresh, legacy])
        self.shelf.write_text(json.dumps(self.original))
        expected = self.original | {"revision": 4, "items": [kept, fresh, legacy]}
        r = self.client.get(self.url, headers=self.auth)
        self.assertEqual(r.json(), expected)
        self.assertEqual(json.loads(self.shelf.read_bytes()), expected)
        self.assertEqual(self.client.get(self.url, headers=self.auth).json(), expected)
        # Unkeeping an expired article cannot return it to Inbox.
        change = {"revision": 4, "id": kept["id"], "kept": False, "note": ""}
        r = self.client.post(self.api, json=change, headers=self.write_auth)
        self.assertEqual(r.json(), expected | {"revision": 5, "items": [fresh, legacy]})

    def test_refresh_only_uses_configured_adapter(self):
        self.shelf.write_text(json.dumps({"version":1,"revision":0,"items":[]}))
        url = "/api/v1/refresh"
        headers = self.write_auth | {"X-Desk-Refresh":"1"}
        with patch("public_feed.collect", return_value=[dict(
                title="Sample", source="Example", summary="Sample summary",
                url="https://example.com/news", provenance="Feed", collectedAt="2020-01-01"
        )]) as feed:
            self.assertEqual(self.client.post(url).status_code,401)
            self.assertEqual(self.client.post(url,headers=self.auth).status_code,403)
            self.assertEqual(self.client.post(url,headers=self.write_auth).status_code,400)
            self.assertEqual(self.client.post(url,headers=headers,json={"url":"x"}).status_code,400)
            feed.assert_not_called()
            self.assertEqual(self.client.post(url,headers=headers).json(),{"revision":1,"checked":1})
            self.assertEqual(self.client.post(url,headers=headers).json(),{"revision":1,"checked":1})
            self.assertEqual(len(server.read_shelf(self.shelf)["items"]),1)

    def test_conflicting_clients(self):
        def save(n):
            return self.client.post(self.api, headers=self.write_auth, json=self.change | {"note": str(n)}).status_code
        with ThreadPoolExecutor(max_workers=4) as pool:
            self.assertEqual(sorted(pool.map(save, range(4))), [200, 409, 409, 409])
        self.assertEqual(json.loads(self.shelf.read_bytes())["revision"], 4)

    def test_private_files(self):
        with self.assertRaises(ValueError):
            server.Settings(**(vars(self.cfg) | {"shelf": self.public / "shelf.json"}))
        self.shelf.chmod(0o644)
        self.assertEqual(self.client.get(self.url, headers=self.auth).status_code, 503)
        self.shelf.chmod(0o600)
        self.shelf.parent.chmod(0o750)
        self.assertEqual(self.client.get(self.url, headers=self.auth).status_code, 503)
        self.shelf.parent.chmod(0o700)
        self.shelf.with_suffix(".lock").symlink_to(self.shelf)
        self.assertEqual(self.client.post(self.api, headers=self.write_auth, json=self.change).status_code, 503)
        self.assertEqual(json.loads(self.shelf.read_bytes()), self.original)
        self.shelf.unlink()
        self.shelf.symlink_to(self.public / "extra.txt")
        self.assertEqual(self.client.get(self.url, headers=self.auth).status_code, 503)

    def test_failed_atomic_save(self):
        before = set(self.shelf.parent.iterdir())
        with patch.object(os, "replace", side_effect=OSError):
            self.assertEqual(self.client.post(self.api, headers=self.write_auth, json=self.change).status_code, 503)
        self.assertEqual(set(self.shelf.parent.iterdir()), before | {self.shelf.with_suffix(".lock")})
        self.assertEqual(json.loads(self.shelf.read_bytes()), self.original)

    def test_reject_inconsistent_shelf(self):
        marker = {"at": datetime.now(timezone.utc).isoformat()}
        for data in [
            self.original | {"version": True}, self.original | {"extra": "private"},
            self.original | {"items": self.original["items"] * 2}, self.original | {"revision": -1},
            self.original | {"items": [{"id": "f" * 64, "keptAt": "???"}]},
            self.original | {"deleted": []},
            self.original | {"deleted": {"a"*64: marker}},
            self.original | {"deleted": {"c"*64: {"at": "invalid"}}},
            self.original | {"deleted": {"c"*64: marker | {"item": self.original["items"][0]}}},
        ]:
            self.shelf.write_text(json.dumps(data))
            self.assertEqual(self.client.get(self.url, headers=self.auth).status_code, 503)


if __name__ == "__main__":
    unittest.main()
