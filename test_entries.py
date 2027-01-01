"""Disposable MCP contract tests. No deployed desk, cloud access or browser session."""
import json
import os
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from importlib.util import find_spec
from pathlib import Path
from unittest.mock import patch

import catalog
import server

if find_spec("mcp"):
    import entries_mcp as entries
    from mcp import ClientSession, StdioServerParameters
    from mcp.client.stdio import stdio_client

HOST = "projects.example.com"


def update(slug="optics", rev="a"):
    return dict(type="project_update", title="Optics lab", summary="Check the focus distance.",
                source="Projects", published_at=server.utcnow().isoformat(),
                url=f"https://{HOST}/{slug}/tests/#focus", source_revision=rev * 40,
                idempotency_key=f"projects:{slug}:" + rev * 40)


def post(name, kind="message", source="Lab", **kwargs):
    return dict(type=kind, title="Optics lab", summary="Check the focus distance.",
                source=source, published_at=server.utcnow().isoformat(),
                url=f"https://example.com/optics/{name}/", idempotency_key=name, **kwargs)


def setup(test):
    tmp = tempfile.TemporaryDirectory()
    test.addCleanup(tmp.cleanup)
    test.path = Path(tmp.name).resolve() / "test.json"
    server.write_shelf(test.path, {"version": 1, "revision": 0, "items": []})


@unittest.skipUnless(find_spec("mcp"), "Install requirements-mcp.txt to test the local entry tools")
class Entries(unittest.TestCase):
    def setUp(self):
        setup(self)

    def call(self, name="publish_entry", **args):
        return entries.invoke(self.path, HOST, "owner", name, args)

    def test_owner_only_and_private_file_required(self):
        before = self.path.read_bytes()
        for uid in (0, os.getuid() + 1):
            with patch.object(os, "getuid", return_value=uid), self.assertRaises(PermissionError):
                self.call(**update())
        self.path.chmod(0o644)
        with self.assertRaises(PermissionError):
            self.call("list_entries")
        self.path.chmod(0o600)
        with patch.object(os, "geteuid", return_value=os.getuid() + 1), \
                patch.object(os, "getuid", return_value=os.getuid() + 1), self.assertRaises(PermissionError):
            self.call(**update())
        link = self.path.parent / "other"
        link.symlink_to(self.path)
        with self.assertRaises(PermissionError):
            entries.invoke(link, HOST, "owner", "get_entry", {"id": "a" * 64})
        self.assertEqual(before, self.path.read_bytes())

    def test_no_ambient_writes_or_unsafe_links(self):
        before = self.path.read_bytes()
        for bad in ({"kept": True}, {"deleted": True}, {"ack": True}, {"owner": "other"},
                    {"priority": True}, {"note": "private"}, {"path": "elsewhere"},
                    {"source_revision": "f" * 40}, {"title": "a\nb"}, {"summary": "x" * 481},
                    {"published_at": "2026-01-01"}, {"published_at": "2026-02-30T01:02:03Z"},
                    {"idempotency_key": "unbound"}, {"type": "article"}, {"type": "other"}):
            with self.assertRaises(entries.EntryError):
                self.call(**(update() | bad))
        for url in ("https://other.example.com/optics/", f"https://{HOST}/optics/../other/",
                    f"https://{HOST}/other/", f"https://{HOST}/optics/?x=1"):
            with self.assertRaises(entries.EntryError):
                self.call(**dict(update(), url=url))
        for link in ("file:///etc", "http://example.com/", "https://localhost/", "https://127.0.0.1/",
                     "https://example.com/?credential=test", "https://a@example.com/", "javascript:void(0)"):
            with self.assertRaises(entries.EntryError):
                self.call(**dict(update(), url=link, type="message", source="Tests"))
        self.assertEqual(before, self.path.read_bytes())

    def test_share_link_rejects_untrusted_fields_and_nonowners(self):
        url = "https://example.com/optics"
        before = self.path.read_bytes()
        for bad in ({}, {"url": None}, {"url": "javascript:void(0)"}, {"url": "file:///etc"},
                    {"url": url + "?token=example"}, {"url": url + "x" * catalog.SHARE_URL_LIMIT},
                    {"url": url, "title": "x" * (catalog.SHARE_TITLE_LIMIT + 1)},
                    {"url": url, "title": "one\ntwo"}, {"url": url, "source": "Projects"},
                    {"url": url, "kept": True}, {"url": url, "scope": "owner"}):
            with self.assertRaises(entries.EntryError):
                self.call("share_link", **bad)
        with patch.object(os, "getuid", return_value=os.getuid() + 1), self.assertRaises(PermissionError):
            self.call("share_link", url=url)
        self.assertEqual(self.path.read_bytes(), before)

    def test_share_link_and_publish_article_use_one_identity(self):
        link = "https://example.com/optics/article?utm_source=client#details"
        article = post("article", "article")
        identity = catalog.article_id(catalog.canonical(article["url"]))
        shared = self.call("share_link", url=link, title="Shared reading")
        self.assertEqual(shared, dict(id=identity, status="created", revision=1))
        self.assertEqual(self.call(**article), dict(id=identity, status="duplicate"))
        visible, = server.for_browser(server.read_shelf(self.path))["items"]
        self.assertTrue(visible["sharedAt"])
        readback = self.call("get_entry", id=identity)
        for record in (visible, readback):
            self.assertEqual(record["title"], "Shared reading")
            self.assertEqual(record["source"], "example.com")
        self.assertEqual(self.call("share_link", url=article["url"]), dict(shared, status="existing"))
        server.update_shelf(self.path, dict(id=identity, deleted=True, revision=1))
        self.assertEqual(self.call("share_link", url=link), dict(id=identity, status="deleted", revision=2))
        self.assertEqual(self.call(**article), dict(id=identity, status="suppressed"))
        self.assertFalse(self.call("list_entries")["entries"])

    def test_share_existing_agent_article_keeps_thread_and_private_note(self):
        tagged = post("other", "article", thread_id="lab")
        published = self.call(**tagged)
        data = server.update_shelf(self.path, dict(id=published["id"], revision=1, kept=True, note="Private memo"))
        data["items"][0]["receivedAt"] = (server.utcnow() - timedelta(days=8)).isoformat()
        server.write_shelf(self.path, data)
        self.assertFalse(self.call("list_entries", view="inbox")["entries"])
        receipt = self.call("share_link", url=tagged["url"], title="Different title")
        self.assertEqual(receipt, dict(published, status="received", revision=3))
        visible, = server.for_browser(server.read_shelf(self.path))["items"]
        self.assertTrue(visible["sharedAt"])
        self.assertEqual(visible["note"], "Private memo")
        row, = self.call("list_entries", type="article", view="inbox")["entries"]
        for record in (visible, row):
            self.assertEqual(record["title"], tagged["title"])
            self.assertEqual(record["source"], tagged["source"])
        self.assertTrue(row["kept"])
        self.assertNotIn("Private memo", json.dumps(row))
        self.assertEqual(row["thread_id"], "lab")
        self.assertEqual(self.call(**tagged), dict(published, status="duplicate"))

    def test_recheck_atomic_replacement_and_reject_hard_links(self):
        fd_stat = os.fstat
        replacement = self.path.with_suffix(".next")
        replacement.write_bytes(self.path.read_bytes())
        replacement.chmod(0o600)
        def replace_once(fd):
            if replacement.exists():
                os.replace(replacement, self.path)
            return fd_stat(fd)
        with patch.object(os, "fstat", side_effect=replace_once):
            self.assertEqual(self.call("list_entries")["entries"], [])
        os.link(self.path, self.path.with_suffix(".other"))
        with self.assertRaises(PermissionError):
            self.call(**update())

    def test_concurrent_retries_and_same_page_revisions(self):
        args = update()
        with ThreadPoolExecutor(max_workers=6) as pool:
            replies = list(pool.map(lambda _: self.call(**args), range(10)))
        self.assertEqual(sum(r["status"] == "created" for r in replies), 1)
        self.assertEqual(len({r["id"] for r in replies}), 1)
        with self.assertRaises(entries.EntryError):
            self.call(**dict(args, summary="Changed."))
        second = self.call(**update(rev="b"))
        self.assertNotEqual(second["id"], replies[0]["id"])
        shelf = server.read_shelf(self.path)
        self.assertEqual(shelf["revision"], 2)
        self.assertEqual(len(shelf["items"]), 2)
        self.assertNotIn("entryReceipts", server.for_browser(shelf))
        self.assertNotIn(args["idempotency_key"], self.path.read_text())

    def test_deletion_keep_unkeep_and_expiry(self):
        item = self.call(**update())
        identity = item["id"]
        def change(**kwargs):
            return server.update_shelf(self.path, dict(id=identity, revision=server.read_shelf(self.path)["revision"],
                                                       **kwargs))
        change(kept=True, note="Observer notes")
        self.assertEqual(self.call(**update())["status"], "duplicate")
        self.assertNotIn("Observer", json.dumps(self.call("list_entries")))
        self.assertEqual(self.call("search_entries", query="Observer")["entries"], [])
        change(deleted=True)
        self.assertEqual(self.call(**update())["status"], "suppressed")
        with self.assertRaises(entries.EntryError):
            self.call("get_entry", id=identity)
        restored = change(deleted=False)
        self.assertEqual(restored["items"][0]["note"], "Observer notes")
        later = server.utcnow() + timedelta(days=8)
        with patch.object(server, "utcnow", return_value=later), patch.object(entries, "utcnow", return_value=later):
            self.assertEqual(self.call("list_entries", view="inbox")["entries"], [])
            self.assertEqual(len(self.call("list_entries", view="kept")["entries"]), 1)
            self.assertFalse(self.call("get_entry", id=identity)["inbox"])
            change(kept=False, note="")
            self.assertEqual(self.call(**update())["status"], "suppressed")
            self.assertNotIn("Optics", self.path.read_text())

    def test_canonical_article_suppression_and_refresh(self):
        args = dict(update(), type="article", source="Test", url="https://example.com/item/#part")
        receipt = self.call(**args)
        again = dict(args, idempotency_key="example:next", url="https://example.com/item", summary="Replacement")
        for _ in range(2):
            self.assertEqual(self.call(**again), dict(receipt, status="duplicate"))
        feed = dict(title="Feed", summary="Original", source="Sample", url=again["url"],
                    provenance="Feed", collectedAt=server.utcnow().isoformat())
        shelf = catalog.ingest(self.path, [feed])
        self.assertEqual(len(shelf["items"]), 1)
        self.assertEqual(shelf["items"][0]["summary"], args["summary"])
        server.update_shelf(self.path, dict(id=receipt["id"], deleted=True, revision=shelf["revision"]))
        self.assertEqual(self.call(**args)["status"], "suppressed")
        self.assertFalse(catalog.ingest(self.path, [feed], backfill=True)["items"])

    def test_filters_and_pagination(self):
        for rev in "abcdef":
            self.call(**update(rev=rev))
        self.call(**dict(update(), source="Test", type="message", url="https://example.com/status"))
        page = dict(query="FOCUS", source="projects", type="project_update", limit=2)
        found = []
        for i in range(3):
            reply = self.call("search_entries", **page)
            self.assertEqual(len(reply["entries"]), 2)
            found.extend(r["id"] for r in reply["entries"])
            page["cursor"] = reply["next_cursor"]
        self.assertIsNone(page["cursor"])
        self.assertEqual(len(set(found)), 6)
        self.assertEqual(len(self.call("list_entries", type="message")["entries"]), 1)
        self.assertFalse(self.call("list_entries", since=server.utcnow().isoformat())["entries"])
        for params in ({"limit": 0}, {"limit": 51}, {"cursor": "0" * 64}, {"view": "deleted"}):
            with self.assertRaises(entries.EntryError):
                self.call("list_entries", **params)

    def test_validated_threads_are_stable_and_source_scoped(self):
        for bad in (None, "", 1, "space here", "x/y", "t\n", "x" * 97, "é"):
            with self.assertRaises(entries.EntryError):
                self.call(**post("note", thread_id=bad))
            with self.assertRaises(entries.EntryError):
                self.call("list_entries", thread_id=bad)
        thread = "Test:1.-_" + "a" * 87
        note = post("note", thread_id=thread)
        article = post("result", "article", thread_id=thread)
        ids = {self.call(**args)["id"] for args in (note, article)}
        self.call(**post("note", source="Other", thread_id=thread))
        plain = self.call(**post("untagged"))
        before = self.path.read_bytes()
        for args in (note, article):
            self.assertEqual(self.call(**args)["status"], "duplicate")
            for changed in (dict(args, thread_id="other"),
                            {k: v for k, v in args.items() if k != "thread_id"}):
                with self.assertRaises(entries.EntryError):
                    self.call(**changed)
        with self.assertRaises(entries.EntryError):
            self.call(**dict(article, source="Other"))
        with self.assertRaises(entries.EntryError):
            self.call(**post("untagged", thread_id=thread))
        self.assertEqual(before, self.path.read_bytes())
        self.assertNotIn("threadId", server.read_shelf(self.path)["items"][-1])
        self.assertIsNone(self.call("get_entry", id=plain["id"])["thread_id"])
        for tool, params in [("list_entries", {}), ("search_entries", {"query": "focus"})]:
            self.assertEqual(len(self.call(tool, thread_id=thread, **params)["entries"]), 3)
            self.assertFalse(self.call(tool, thread_id=thread.lower(), **params)["entries"])
            rows = self.call(tool, thread_id=thread, source="lab", **params)["entries"]
            self.assertEqual({r["id"] for r in rows}, ids)
            self.assertTrue(all(r["thread_id"] == thread for r in rows))

    def test_project_threads_derive_from_validated_legacy_links_only(self):
        for requested in ("optics", "other"):
            with self.assertRaises(entries.EntryError):
                self.call(**dict(update(), thread_id=requested))
        first = self.call(**update())
        second = self.call(**dict(update(rev="b"), url=f"https://{HOST}/optics/"))
        self.call(**update(slug="other"))
        shelf = catalog.ingest(self.path, [dict(title="Optics", summary="Other", source="Feed",
            url=update()["url"], provenance="News", collectedAt=server.utcnow().isoformat())])
        self.assertTrue(all("threadId" not in row for row in shelf["items"]))
        before = self.path.read_bytes()
        rows = self.call("list_entries", source="Projects", thread_id="optics")["entries"]
        self.assertEqual({r["id"] for r in rows}, {first["id"], second["id"]})
        self.assertTrue(all(r["thread_id"] == "optics" for r in rows))
        self.assertIsNone(self.call("list_entries", source="Feed")["entries"][0]["thread_id"])
        self.assertEqual(before, self.path.read_bytes())
        historical = shelf["items"][0]
        self.assertIsNone(entries.thread_id(historical, "other.example.com"))
        self.assertEqual(entries.thread_id(dict(historical, threadId="untrusted"), HOST), "optics")


@unittest.skipUnless(find_spec("mcp"), "Install requirements-mcp.txt to test the MCP client")
class Protocol(unittest.IsolatedAsyncioTestCase):
    async def test_transports(self):
        setup(self)
        for scope in ("projects", "read", "owner"):
            params = StdioServerParameters(command=sys.executable, args=[
                "-I", "-B", str(Path(entries.__file__).resolve()), "--scope", scope,
                "--projects-host", HOST, "--shelf", str(self.path)])
            async with stdio_client(params) as (reader, writer), ClientSession(reader, writer) as client:
                await client.initialize()
                tools = {tool.name: tool for tool in (await client.list_tools()).tools}
                reads = {"get_entry", "list_entries", "search_entries"}
                self.assertEqual(set(tools), {"projects": {"publish_entry"}, "read": reads,
                                             "owner": reads | {"publish_entry", "share_link"}}[scope])
                receipt = await client.call_tool("publish_entry", update())
                self.assertEqual(receipt.isError, scope == "read")
                if scope == "projects":
                    identity = receipt.structuredContent["id"]
                    self.assertTrue((await client.call_tool("publish_entry", dict(
                        update(), type="message", url="https://example.com/", source="Test"))).isError)
                if scope == "owner":
                    self.assertEqual(receipt.structuredContent, {"status": "duplicate", "id": identity})
                row = await client.call_tool("get_entry", {"id": identity})
                self.assertEqual(row.isError, scope == "projects")
                if scope != "projects":
                    self.assertEqual(row.structuredContent["url"], update()["url"])
                    self.assertEqual(row.structuredContent["thread_id"], "optics")
                    for tool, params in [("list_entries", {}), ("search_entries", {"query": "focus"})]:
                        result = await client.call_tool(tool, params)
                        self.assertEqual(result.structuredContent["entries"], [row.structuredContent])
                if scope == "owner":
                    tagged = await client.call_tool("publish_entry", post("note", thread_id="optics"))
                    self.assertFalse(tagged.isError)
                    for tool, params in [("list_entries", {}), ("search_entries", {"query": "focus"})]:
                        page = await client.call_tool(tool, dict(params, thread_id="optics", source="Lab"))
                        results = page.structuredContent["entries"]
                        self.assertEqual([r["id"] for r in results], [tagged.structuredContent["id"]])
                        self.assertEqual(results[0]["thread_id"], "optics")
                link = {"url": "http://example.com/reading", "title": "Workshop reading"}
                shared = await client.call_tool("share_link", link)
                if scope != "owner":
                    self.assertTrue(shared.isError)
                    continue
                self.assertFalse(tools["share_link"].annotations.readOnlyHint)
                self.assertFalse(shared.isError)
                result = shared.structuredContent
                self.assertEqual(result, dict(id=result["id"], status="created", revision=3))
                retry = await client.call_tool("share_link", {"url": link["url"]})
                self.assertEqual(retry.structuredContent, dict(result, status="existing"))
                readback = await client.call_tool("get_entry", {"id": result["id"]})
                matches = await client.call_tool("search_entries", {"query": "Workshop", "view": "inbox"})
                self.assertEqual(matches.structuredContent["entries"], [readback.structuredContent])
                self.assertEqual(readback.structuredContent["title"], link["title"])
                self.assertEqual(readback.structuredContent["source"], "example.com")
                self.assertEqual(readback.structuredContent["url"], link["url"])
                self.assertFalse(readback.structuredContent["kept"])
                bad = await client.call_tool("share_link", {"url": link["url"] + "?secret=private-marker"})
                self.assertTrue(bad.isError)
                self.assertNotIn("private-marker", str(bad))
        self.assertEqual(server.read_shelf(self.path)["revision"], 3)
