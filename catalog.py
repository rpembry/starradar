"""Offline, owner-initiated ingestion. Reads only the specified file and optional public feeds."""
import argparse
import fcntl
import hashlib
import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit, urlunsplit, urlencode, unquote

from server import ROOT, private_file, read_shelf, write_shelf, unique_object, valid_destinations

LIMIT = timedelta(days=7)
SHARE_URL_LIMIT = 4096
SHARE_TITLE_LIMIT = 240


def canonical(raw):
    if not isinstance(raw, str) or re.search(r"[\s\\\x00-\x1f\x7f]", raw):
        raise ValueError("Invalid URL")
    u = urlsplit(raw)
    host = u.hostname or ""
    if (u.scheme != "https" or host != u.netloc.lower()
            or not re.fullmatch(r"(?:[a-z0-9-]+\.)+[a-z]{2,}", host)
            or host.endswith((".internal", ".local", ".localhost", ".test", ".invalid", ".home.arpa"))):
        raise ValueError("Public HTTPS article URL required")
    query = []
    for key, val in parse_qsl(u.query, keep_blank_values=True):
        name = key.lower()
        if name.startswith("utm_") or name in {"fbclid", "gclid"} or (host == "substack.com" and name == "r"):
            continue
        if re.search(r"(token|signature|secret|password|auth|session|credential|api.?key|^key$|^code$)", name):
            raise ValueError("Sensitive query field")
        query.append((key, val))
    return urlunsplit(("https", host, u.path or "/", urlencode(query), ""))


def stamp(raw, allow_day=False):
    if not isinstance(raw, str):
        raise ValueError("Timestamp required")
    moment = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    if allow_day and len(raw) == 10:
        return moment.date().isoformat()
    if not moment.tzinfo:
        raise ValueError("Include time zone")
    return moment.astimezone(timezone.utc).isoformat()


def article_id(url):
    """One shared identity for canonical feed articles and agent submissions."""
    parts = urlsplit(url)
    key = urlunsplit(parts._replace(path=parts.path.rstrip("/")))
    return hashlib.sha256(key.encode()).hexdigest()


def share_address(raw):
    """Validate explicitly shared web addresses without resolving or visiting them."""
    if (not isinstance(raw, str) or not 1 <= len(raw) <= SHARE_URL_LIMIT
            or not raw.isprintable() or re.search(r'[\s\\"<>]|%(?![a-fA-F0-9]{2})', raw)):
        raise ValueError("Invalid link")
    u = urlsplit(raw)
    host = u.hostname or ""
    default_port = {"https": 443, "http": 80}.get(u.scheme)
    if (not default_port or u.netloc.lower() not in (host, f"{host}:{default_port}")
            or len(host) > 253 or not re.fullmatch(
                r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", host)
            or host.endswith((".lan", ".corp", ".home", ".onion", ".arpa", ".localdomain"))
            or not re.fullmatch(r"[a-zA-Z0-9._:-]*", u.fragment)):
        raise ValueError("Public web link required")
    decoded = raw
    for _ in range(3):
        decoded = unquote(decoded, errors="strict")
        if (not decoded.isprintable() or "\\" in decoded
                or re.search(r"(?i)[?&;/#][^?&;/#=]*(?:token|signature|secret|password|"
                             r"auth|session|credential|api.?key)[^?&;/#=]*=|"
                             r"[?&;/#](?:sig|key|code|pass|pwd|jwt|access_key|sid|ticket)=|"
                             r"/(?:token|password|reset-password|magic-link|session|access_token)/", decoded)
                or re.search(r"(?i)://[^/?#\s]*@", decoded)
                or re.search(r"(?:^|/)\.{1,2}(?:/|[?#]|$)", decoded)):
            raise ValueError("Unsafe link")
    # Apply the same tracking removal and query policy as feed ingestion. Only
    # explicit shares may retain plain HTTP. Never change the actual scheme.
    address = canonical(urlunsplit(("https", host, u.path, u.query, "")))
    address = urlunsplit(urlsplit(address)._replace(scheme=u.scheme))
    link = address + ("#" + u.fragment if u.fragment else "")
    if len(link) > SHARE_URL_LIMIT:
        raise ValueError("Link too long")
    return article_id(address), link, host


def share_link(path, url, title=None):
    """One atomic owner operation, shared by the authenticated UI and local MCP."""
    identity, link, host = share_address(url)
    if title is not None and (not isinstance(title, str) or not title.isprintable()
            or title != title.strip() or not 1 <= len(title) <= SHARE_TITLE_LIMIT):
        raise ValueError("Invalid title")
    if not path.is_absolute() or path.is_relative_to(ROOT) or path.resolve() != path or path.suffix == ".lock":
        raise ValueError("Use a private shelf")
    with private_file(path.with_suffix(".lock"), lock=True) as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        data = read_shelf(path, locked=True)
        now = datetime.now(timezone.utc)
        row = next((r for r in data["items"] if r["id"] == identity), None)
        if identity in data.get("deleted", {}):
            status = "deleted"
        elif row and row.get("inbox") and stamp(row["receivedAt"]) > (now - timedelta(hours=1)).isoformat():
            # Already visible in even the shortest feed window. Retries are no-ops.
            status = "existing"
        else:
            if row:
                status = "received"
            else:
                status = "created"
                path_label = unquote(urlsplit(link).path).rstrip("/")
                slug = path_label.rsplit("/", 1)[-1].replace("-", " ").replace("_", " ").strip()
                label = slug if 4 <= len(slug) <= SHARE_TITLE_LIMIT else host
                row = dict(id=identity, url=link, title=title or label, source=host,
                           summary=host + path_label, provenance="Shared to StarRadar",
                           category="Link", entryType="article", priority=False, note="", keptAt=None,
                           publishedAt=None, collectedAt=now.isoformat())
                data["items"].append(row)
            row.update(inbox=True, receivedAt=now.isoformat(), sharedAt=now.isoformat())
            data["revision"] += 1
            write_shelf(path, data)
        return dict(id=identity, status=status, revision=data["revision"])


def prepare(raw, now):
    url = canonical(raw["url"])
    identity = article_id(url)
    fields = {k: raw[k] for k in ("title", "source", "summary", "provenance")}
    source = fields["source"]
    category = {"Ubuntu Security Notices": "Security", "AWS What's New": "Cloud",
                "Hacker News": "Community", "GitHub Changelog": "Developer"}.get(source, "Technology")
    fields["category"] = raw.get("category", category)
    if not all(isinstance(s, str) and s.strip() for s in fields.values()):
        raise ValueError("Non-empty text required")
    if "discussionUrl" in raw:
        fields["discussionUrl"] = canonical(raw["discussionUrl"])
    inbox = raw.get("inbox", True)
    saved = stamp(raw["keptAt"]) if raw.get("keptAt") is not None else None
    if type(inbox) is not bool or (not inbox and not saved):
        raise ValueError("Expected an Inbox article or explicit save")
    note = raw.get("note", "")
    if not isinstance(note, str) or (note and not saved):
        raise ValueError("Notes require an explicit save")
    return dict(**fields, id=identity, url=url, inbox=inbox, note=note, keptAt=saved,
                publishedAt=stamp(raw["publishedAt"], True) if raw.get("publishedAt") else None,
                collectedAt=stamp(raw["collectedAt"], True) if raw["collectedAt"] else None, receivedAt=now.isoformat(),
                priority=source == "Ubuntu Security Notices")


def merge(old, records, now, destinations=None, *, backfill=False):
    data = dict(old)
    if destinations is not None:
        if not valid_destinations(destinations):
            raise ValueError("Invalid shortcuts")
        data["destinations"] = destinations
    by_id = {r["id"]: dict(r) for r in data["items"]}
    imported = dict(old.get("importedSaves", {}))
    cutoff = (now - LIMIT).isoformat()
    for incoming in records:
        row = prepare(incoming, now)
        if row["id"] in data.get("deleted", {}):
            continue
        # Replaying a historic save cannot undo a later explicit removal.
        if row["keptAt"]:
            if row["keptAt"] <= imported.get(row["id"], ""):
                continue
            imported[row["id"]] = row["keptAt"]
            data["importedSaves"] = imported
        prev = by_id.get(row["id"])
        if prev is None:
            if backfill or row["keptAt"] or (row["collectedAt"] or "") >= cutoff[:10]:
                by_id[row["id"]] = row
            continue
        if row["keptAt"] and not prev["keptAt"]:
            prev.update(keptAt=row["keptAt"], note=row["note"])
        if not prev["inbox"] and row["inbox"]:
            prev.update(inbox=True, receivedAt=row["receivedAt"])
        if row["provenance"] not in prev["provenance"].split(" | "):
            prev["provenance"] += " | " + row["provenance"]
        prev["publishedAt"] = prev["publishedAt"] or row["publishedAt"]
        prev["collectedAt"] = prev["collectedAt"] or row["collectedAt"]
        if "discussionUrl" in row:
            prev["discussionUrl"] = row["discussionUrl"]
    data["items"] = [r for r in by_id.values() if r["keptAt"] or
                     (r["inbox"] and stamp(r["receivedAt"]) > cutoff)]
    if data != old:
        data["revision"] += 1
    return data


def ingest(path, rows, *, destinations=None, backfill=False):
    if (not path.is_absolute() or path.is_relative_to(ROOT) or path.resolve() != path
            or path == path.with_suffix(".lock")):
        raise ValueError("Choose an absolute private data path outside the source tree")
    with private_file(path.with_suffix(".lock"), lock=True) as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        old = read_shelf(path, locked=True) if path.exists() else {"version": 1, "revision": 0, "items": []}
        new = merge(old, rows, datetime.now(timezone.utc), destinations, backfill=backfill)
        if not path.exists() or new != old:
            write_shelf(path, new)
        return new


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--shelf", type=Path, required=True)
    parser.add_argument("--input", type=Path, help="Private JSON array of selected articles")
    parser.add_argument("--news", action="store_true", help="Request the configured public sources now")
    parser.add_argument("--backfill", action="store_true", help="Bring historical receipts into the rolling window")
    args = parser.parse_args()
    records = []
    if args.input:
        with private_file(args.input.absolute()) as source:
            records = json.load(source, object_pairs_hook=unique_object)
        if not isinstance(records, list):
            parser.error("Expected an array of records")
    if args.news:
        import public_feed
        records.extend(public_feed.collect())
    result = ingest(args.shelf, records, backfill=args.backfill)
    print("Shelf revision", result["revision"])
