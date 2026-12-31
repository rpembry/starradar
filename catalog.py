"""Offline, owner-initiated ingestion. Reads only the specified file and optional public feeds."""
import argparse
import fcntl
import hashlib
import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit, urlunsplit, urlencode

from server import ROOT, private_file, read_shelf, write_shelf, unique_object, valid_destinations

LIMIT = timedelta(days=7)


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
