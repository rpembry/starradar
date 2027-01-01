"""Owner-only StarRadar origin behind a Google-only Cloudflare Access application."""

import fcntl
import json
import os
import re
import stat
import tempfile
import threading
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path

import jwt
import uvicorn
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

ROOT = Path(__file__).resolve().parent
ASSETS = {
    "index.html": "text/html",
    "desk.css": "text/css",
    "desk.js": "text/javascript",
    "shelf.js": "text/javascript",
    "links.js": "text/javascript",
    "art.js": "text/javascript",
    "sw.js": "text/javascript",
    "radar.svg": "image/svg+xml",
    "desk.webmanifest": "application/manifest+json",
    "icon-192.png": "image/png",
    "icon-512.png": "image/png",
    "maskable-512.png": "image/png",
}
HEADERS = {
    "Cache-Control": "private, no-store, max-age=0",
    "CDN-Cache-Control": "no-store",
    "Cloudflare-CDN-Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Security-Policy": (
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
        "img-src 'self'; manifest-src 'self'; connect-src 'self'; worker-src 'self'; "
        "frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
    ),
}
HEX_ID = re.compile(r"[0-9a-f]{64}")
UNDO_WINDOW = timedelta(seconds=30)
INBOX_WINDOW = timedelta(days=7)


@dataclass(frozen=True)
class Settings:
    host: str
    issuer: str
    audience: str
    owner: str
    shelf: Path

    def __post_init__(self):
        if not (
            re.fullmatch(r"[a-z0-9-]+(?:\.[a-z0-9-]+)*(?::[0-9]{1,5})?", self.host)
            and re.fullmatch(r"https://[a-z0-9-]+\.cloudflareaccess\.com", self.issuer)
            and HEX_ID.fullmatch(self.audience)
            and self.owner.isascii()
            and re.fullmatch(r"[^@,;\s]+@[^@,;\s]+", self.owner)
        ):
            raise ValueError("Invalid Access configuration")
        path = self.shelf
        if (not path.is_absolute() or path.resolve() != path or path.is_relative_to(ROOT)
                or path == path.with_suffix(".lock")):
            raise ValueError("Use a private shelf path outside the app directory")

    @classmethod
    def from_env(cls):
        return cls(
            host=os.environ["STARRADAR_HOST"],
            issuer=os.environ["STARRADAR_ISSUER"],
            audience=os.environ["STARRADAR_AUDIENCE"],
            owner=os.environ["STARRADAR_OWNER"],
            shelf=Path(os.environ["STARRADAR_SHELF"]),
        )


def accepts(settings, keys, token):
    try:
        header = jwt.get_unverified_header(token)
        kid = header.get("kid")
        if header.get("alg") != "RS256" or not isinstance(kid, str) or not kid:
            return False
        claims = jwt.decode(
            token, keys.get_signing_key(kid).key, algorithms=["RS256"],
            issuer=settings.issuer, audience=settings.audience,
            options={"require": ["iss", "aud", "exp", "iat", "type", "sub", "email"]},
        )
        email = claims["email"]
        return (
            claims["type"] == "app"
            and claims["aud"] in (settings.audience, [settings.audience])
            and isinstance(claims["sub"], str) and bool(claims["sub"].strip())
            and type(claims["iat"]) is int and type(claims["exp"]) is int
            and isinstance(email, str) and email.isascii()
            and email.casefold() == settings.owner.casefold()
        )
    except (jwt.PyJWTError, ValueError, TypeError, OverflowError, OSError):
        return False


def private_file(path, *, lock=False):
    parent = path.parent.stat()
    if (path.parent.resolve() != path.parent or parent.st_uid != os.geteuid()
            or stat.S_IMODE(parent.st_mode) != 0o700):
        raise PermissionError("Private directory required")
    flags = os.O_CREAT | os.O_RDWR if lock else os.O_RDONLY
    for _ in range(4):
        fd = os.open(path, flags | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
        stream = os.fdopen(fd, "r+b" if lock else "rb")
        info = os.fstat(fd)
        if (stat.S_ISREG(info.st_mode) and info.st_uid == os.geteuid()
                and info.st_nlink == 1 and stat.S_IMODE(info.st_mode) == 0o600):
            return stream
        stream.close()
        # A concurrent atomic replacement can unlink the old inode between open and
        # fstat. Reopen the new file and recheck every permission before reading.
        if lock or info.st_nlink != 0:
            break
    raise PermissionError("Private regular file required")


def unique_object(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("Duplicate JSON field")
    return obj


def identifier(value):
    return isinstance(value, str) and HEX_ID.fullmatch(value) is not None


def revision(value):
    return type(value) is int and value >= 0


def valid_destinations(links):
    if not isinstance(links, dict) or not set(links) <= {"search", "threads", "requests", "knowledge", "tasks", "agents"}:
        return False
    # Only the explicit open command may launch a local knowledge app.
    for name, url in links.items():
        if not isinstance(url, str):
            return False
        if name == "knowledge" and re.fullmatch(
                r"obsidian://open\?vault=[a-zA-Z0-9%_.-]+&file=[a-zA-Z0-9%_./-]+", url):
            continue
        if not re.fullmatch(r"https://(?:[a-z0-9-]+\.)+[a-z]{2,}/[a-zA-Z0-9/_#.-]*", url):
            return False
    return True


def utcnow():
    return datetime.now(timezone.utc)


def instant(value):
    if not isinstance(value, str):
        raise ValueError("Timestamp required")
    when = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if when.tzinfo is None:
        raise ValueError("Time zone required")
    return when


def validate_item(item):
    if (not isinstance(item, dict) or not identifier(item.get("id"))
            or "keptAt" not in item or not isinstance(item.get("note", ""), str)):
        raise ValueError("Invalid item")
    if item["keptAt"] is not None:
        instant(item["keptAt"])
    if "receivedAt" in item:
        instant(item["receivedAt"])


def maintain(data, now, *, increment):
    # Only changes to the visible shelf invalidate a browser revision.
    def expired(item):
        return (not item["keptAt"] and item.get("inbox", True) and "receivedAt" in item
                and instant(item["receivedAt"]) <= now - INBOX_WINDOW)

    remaining = [item for item in data["items"] if not expired(item)]
    changed = len(remaining) != len(data["items"])
    if changed:
        data["items"] = remaining
        if increment:
            data["revision"] += 1
    for record in data.get("deleted", {}).values():
        if "item" in record and (expired(record["item"]) or
                                 not timedelta(0) <= now - instant(record["at"]) < UNDO_WINDOW):
            del record["item"]
            changed = True
    return changed


def read_shelf(path, *, locked=False):
    # Atomic file replacement lets ordinary reads skip the write lock.
    with private_file(path) as stream:
        data = json.load(stream, object_pairs_hook=unique_object)
    if (not isinstance(data, dict)
            or set(data) - {"destinations", "importedSaves", "deleted", "labels", "entryReceipts"} != {"version", "revision", "items"}
            or not isinstance(data.get("labels", {}), dict)
            or not all(k in {"search","hint","requests"} and isinstance(v,str)
                       for k,v in data.get("labels", {}).items())
            or not valid_destinations(data.get("destinations", {}))
            or not isinstance(data.get("deleted", {}), dict)
            or not isinstance(data.get("entryReceipts", {}), dict)
            or not all(identifier(k) and identifier(v) for k,v in data.get("entryReceipts", {}).items())
            or not isinstance(data.get("importedSaves", {}), dict)
            or not all(identifier(k) and isinstance(v, str) for k,v in data.get("importedSaves", {}).items())
            or type(data["version"]) is not int or data["version"] != 1
            or not revision(data["revision"]) or not isinstance(data["items"], list)):
        raise ValueError("Invalid shelf")
    seen = set()
    for item in data["items"]:
        validate_item(item)
        if item["id"] in seen:
            raise ValueError("Duplicate item")
        seen.add(item["id"])
    for identity, record in data.get("deleted", {}).items():
        if (not identifier(identity) or identity in seen or not isinstance(record, dict)
                or set(record) - {"item"} != {"at"}):
            raise ValueError("Invalid deletion")
        instant(record["at"])
        if "item" in record:
            validate_item(record["item"])
            if record["item"]["id"] != identity:
                raise ValueError("Mismatched deletion")
    if maintain(data, utcnow(), increment=True):
        if not locked:
            # Re-read after acquiring the ingestion lock to preserve concurrent saves.
            with private_file(path.with_suffix(".lock"), lock=True) as lock:
                fcntl.flock(lock, fcntl.LOCK_EX)
                return read_shelf(path, locked=True)
        write_shelf(path, data)
    return data


def write_shelf(path, data):
    maintain(data, utcnow(), increment=False)
    staged = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    try:
        with staged:
            staged.write(json.dumps(data, ensure_ascii=False, allow_nan=False).encode("utf-8"))
            staged.flush()
            os.fsync(staged.fileno())
        os.replace(staged.name, path)
        directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        Path(staged.name).unlink(missing_ok=True)


def update_shelf(path, change):
    with private_file(path.with_suffix(".lock"), lock=True) as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        data = read_shelf(path, locked=True)
        if change["revision"] != data["revision"]:
            raise HTTPException(409, "Shelf changed. Refresh before saving.")
        identity = change["id"]
        now = utcnow()
        if change.get("deleted") is False:
            record = data.get("deleted", {}).get(identity)
            if record is None:
                raise HTTPException(404, "Deletion unavailable")
            if "item" not in record or now - instant(record["at"]) >= UNDO_WINDOW:
                raise HTTPException(410, "Undo expired")
            data["items"].append(record["item"])
            del data["deleted"][identity]
        else:
            item = next((row for row in data["items"] if row["id"] == identity), None)
            if item is None:
                raise HTTPException(404, "Item unavailable")
            if change.get("deleted"):
                data["items"].remove(item)
                data.setdefault("deleted", {})[identity] = {"at": now.isoformat(), "item": item}
            else:
                item["keptAt"] = (item["keptAt"] or now.isoformat()) if change["kept"] else None
                item["note"] = change["note"]
                if item.get("inbox") is False and not item["keptAt"]:
                    data["items"].remove(item)
        data["revision"] += 1
        write_shelf(path, data)
        return data


def parse_change(data, *, deletion=False):
    if (not isinstance(data, dict) or not revision(data.get("revision"))
            or not identifier(data.get("id"))):
        raise ValueError("Invalid change")
    if deletion:
        if set(data) != {"revision", "id", "deleted"} or type(data["deleted"]) is not bool:
            raise ValueError("Invalid deletion")
        return data
    if (set(data) != {"revision", "id", "kept", "note"}
            or not isinstance(data["kept"], bool) or not isinstance(data["note"], str)
            or (not data["kept"] and data["note"])):
        raise ValueError("Invalid change")
    data["note"].encode("utf-8")
    return data


def for_browser(data):
    return {k: v for k, v in data.items() if k in {"version", "revision", "items", "destinations", "labels"}}


def create_app(settings: Settings, *, key_source=None, collector=None):
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, redirect_slashes=False)
    keys = key_source if key_source is not None else jwt.PyJWKClient(
        settings.issuer + "/cdn-cgi/access/certs", timeout=4
    )
    origin = "https://" + settings.host
    collection_lock = threading.Lock()

    @app.middleware("http")
    async def authorize(request, call_next):
        headers = request.headers
        if headers.getlist("host") != [settings.host]:
            return Response(status_code=403, headers=HEADERS)
        tokens = headers.getlist("cf-access-jwt-assertion")
        if len(tokens) != 1 or not await run_in_threadpool(accepts, settings, keys, tokens[0]):
            return Response(status_code=401, headers=HEADERS)
        if headers.getlist("origin") not in ([], [origin]):
            return Response(status_code=403, headers=HEADERS)
        if request.method == "POST" and headers.getlist("origin") != [origin]:
            return Response(status_code=403, headers=HEADERS)
        if request.method not in {"GET", "HEAD", "POST"}:
            return Response(status_code=405, headers=HEADERS)
        try:
            response = await call_next(request)
        except (OSError, ValueError, TypeError, RecursionError, AttributeError):
            return Response(status_code=503, headers=HEADERS)
        response.headers.update(HEADERS)
        return response

    @app.get("/api/v1/revision")
    def current_revision():
        return {"revision": read_shelf(settings.shelf)["revision"]}

    @app.get("/api/v1/shelf")
    def shelf():
        return JSONResponse(for_browser(read_shelf(settings.shelf)))

    @app.post("/api/v1/refresh")
    def refresh(request: Request):
        # Only the installed adapters can select a source. Never accept a URL.
        if (request.headers.getlist("content-length") != ["0"]
                or "transfer-encoding" in request.headers
                or request.headers.getlist("x-desk-refresh") != ["1"]):
            raise HTTPException(400, "Expected an empty refresh request")
        if not collection_lock.acquire(blocking=False):
            raise HTTPException(409, "Already refreshing")
        try:
            import catalog
            import public_feed
            batch = collector() if collector else public_feed.collect()
            if not batch:
                raise HTTPException(503, "Sources unavailable")
            result = catalog.ingest(settings.shelf, batch, backfill=True)
            return {"revision":result["revision"], "checked":len(batch)}
        finally:
            collection_lock.release()

    @app.post("/api/v1/keep")
    async def keep(request: Request):
        return await mutate(request, deletion=False)

    @app.post("/api/v1/delete")
    async def delete(request: Request):
        return await mutate(request, deletion=True)

    @app.post("/api/v1/share")
    async def share(request: Request):
        import catalog
        data = await read_json(request)
        if (not isinstance(data, dict) or set(data) not in ({"url"}, {"url", "title"})
                or ("title" in data and not isinstance(data["title"], str))):
            raise HTTPException(400, "Expected one web link and optional title")
        try:
            return await run_in_threadpool(catalog.share_link, settings.shelf, data["url"], data.get("title"))
        except ValueError:
            raise HTTPException(400, "Invalid link or title") from None

    async def read_json(request):
        h = request.headers
        content_types = h.getlist("content-type")
        if len(content_types) != 1 or not re.fullmatch(
                r"application/json(?:\s*;\s*charset=utf-8)?", content_types[0], re.I):
            raise HTTPException(415, "JSON required")
        lengths = h.getlist("content-length")
        if ("transfer-encoding" in h or "content-encoding" in h or len(lengths) != 1
                or not re.fullmatch(r"[0-9]+", lengths[0])):
            raise HTTPException(400, "Invalid request framing")
        if len(lengths[0]) > 6 or int(lengths[0]) > 65536:
            raise HTTPException(413, "Request too large")
        body = await request.body()
        try:
            if len(body) != int(lengths[0]):
                raise ValueError
            return json.loads(body.decode("utf-8"), object_pairs_hook=unique_object)
        except (ValueError, RecursionError):
            raise HTTPException(400, "Invalid change") from None

    async def mutate(request, *, deletion):
        try:
            change = parse_change(await read_json(request), deletion=deletion)
        except (ValueError, RecursionError):
            raise HTTPException(400, "Invalid change") from None
        result = await run_in_threadpool(update_shelf, settings.shelf, change)
        return JSONResponse(for_browser(result))

    @app.api_route("/", methods=["GET", "HEAD"])
    @app.api_route("/{asset}", methods=["GET", "HEAD"])
    def file(asset: str = "index.html"):
        path = ROOT / asset
        if asset not in ASSETS or path.is_symlink() or not path.is_file():
            raise HTTPException(404, "Asset unavailable")
        return Response(content=path.read_bytes(), media_type=ASSETS[asset])

    return app


def serve(collector=None, *, port=8000):
    uvicorn.run(
        create_app(Settings.from_env(), collector=collector), host="127.0.0.1", port=port, proxy_headers=False,
        ws="none", access_log=False, log_config=None, log_level="critical", server_header=False,
    )


if __name__ == "__main__":
    serve()
