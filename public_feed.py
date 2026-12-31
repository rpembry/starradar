"""Read public RSS and the official Hacker News API on demand. No account or state."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from html import unescape
from http.client import HTTPException
import json
import re
import sys
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
import xml.etree.ElementTree as ET

RSS = {
    "GitHub Changelog": "https://blog.github.com/changelog/feed/",
    "AWS What's New": "https://aws.amazon.com/about-aws/whats-new/recent/feed/",
    "Ubuntu Security Notices": "https://ubuntu.com/security/notices/rss.xml",
}
HN = "https://hacker-news.firebaseio.com/v0/"
# HN links are reader submissions. Don't probe arbitrary domains supplied by users.
PROJECT_HOSTS = {
    "github.com", "go.dev", "blog.rust-lang.org", "ladybird.org",
    "developer.mozilla.org", "webkit.org", "blog.chromium.org",
    "blog.cloudflare.com", "www.python.org", "www.sqlite.org", "www.postgresql.org",
}
ERRORS = (OSError, HTTPException, ValueError, TypeError, OverflowError, ET.ParseError)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def _request(url, method="GET"):
    req = Request(url, method=method, headers={"User-Agent": "StarRadar/1.0 (public feed reader)"})
    with build_opener(NoRedirect()).open(req, timeout=8) as resp:
        if resp.status != 200:
            raise ValueError("unexpected status")
        if method == "HEAD":
            return resp.headers.get_content_type() == "text/html"
        data = resp.read(4_194_305)
        if len(data) > 4_194_304:
            raise ValueError("feed larger than the parser budget")
        return data


def _link_ok(url, hosts):
    # Only read HTTP headers at the exact publishers below. No scraping or redirects.
    try:
        parts = urlsplit(url)
        return bool(parts.scheme == "https" and parts.netloc in hosts
                    and not parts.query and not parts.fragment
                    and not re.search(r"[\s\\\x00-\x1f\x7f]", url)
                    and _request(url, "HEAD"))
    except ERRORS:
        return False


def _iso(when):
    return when.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _now():
    return _iso(datetime.now(timezone.utc))


def _rss_description(name, node):
    if name == "Ubuntu Security Notices":
        code = node.findtext("link").rsplit("/", 1)[-1]
        return f"Canonical published {code}. Check the notice for affected Ubuntu releases, fixed packages and any required restart."
    if name == "GitHub Changelog":
        labels = [item.text for item in node.findall("category") if item.text]
        return "GitHub product update" + (" · " + " · ".join(labels) if labels else "") + ". Open the changelog for rollout and availability details."
    tags = (node.findtext("category") or "").split(",")
    products = [t.split("/", 1)[1] for t in tags if t.startswith("general:products/")]
    return "AWS release announcement" + (" covering " + ", ".join(products) if products else "") + ". The release page lists availability and links to service documentation."


def _rss(name):
    endpoint = RSS[name]
    data = _request(endpoint)
    if b"<!DOCTYPE" in data.upper():
        raise ValueError("unexpected document type")
    channel = ET.fromstring(data)
    for node in channel.findall("./channel/item")[:4]:
        try:
            date = parsedate_to_datetime(node.findtext("pubDate") or "")
            url = (node.findtext("link") or "").strip()
            title = unescape((node.findtext("title") or "").strip())
            if (not title or not date.tzinfo or date > datetime.now(timezone.utc)
                    or not _link_ok(url, {urlsplit(endpoint).netloc})):
                continue
            return [dict(title=title, url=url, summary=_rss_description(name, node), source=name,
                         provenance="Official RSS · " + name, publishedAt=_iso(date), collectedAt=_now())]
        except ERRORS:
            continue
    return []


def _community():
    # Use the official listing and item endpoints. HN times belong to discussions.
    ids = json.loads(_request(HN + "showstories.json"))
    if not isinstance(ids, list):
        raise ValueError("invalid listing")
    result = []
    for story_id in ids[:12]:
        if type(story_id) is not int or story_id <= 0:
            continue
        try:
            item = json.loads(_request(HN + f"item/{story_id}.json"))
            if (not isinstance(item, dict) or item.get("type") != "story" or item.get("id") != story_id
                    or item.get("deleted") or item.get("dead")):
                continue
            title, url = item.get("title"), item.get("url")
            if not isinstance(title, str) or not title.strip() or not isinstance(url, str):
                continue
            posted = datetime.fromtimestamp(item.get("time"), timezone.utc)
            if posted > datetime.now(timezone.utc) or not _link_ok(url, PROJECT_HOSTS):
                continue
            if any(row["url"] == url for row in result):
                continue
            summary = (f"Shared on Show HN on {posted:%d %b %Y at %H:%M UTC}. "
                       f"The project link goes to {urlsplit(url).hostname}. The original publication date is unknown.")
            result.append(dict(title=unescape(title).strip(), url=url, summary=summary,
                               source="Hacker News", provenance="Show HN · official API",
                               publishedAt=None, collectedAt=_now(),
                               discussionUrl=f"https://news.ycombinator.com/item?id={story_id}"))
            if len(result) == 2:
                break
        except ERRORS:
            continue
    return result


def collect():
    """Return fresh metadata only. A failed source leaves the others usable."""
    rows = {}
    with ThreadPoolExecutor(max_workers=4) as pool:
        jobs = {name: pool.submit(_rss, name) for name in RSS}
        jobs["Hacker News"] = pool.submit(_community)
        for name, job in jobs.items():
            try:
                batch = job.result()
            except ERRORS as exc:
                print(f"{name} unavailable ({type(exc).__name__})", file=sys.stderr)
                continue
            if not batch:
                print(f"{name} returned no verified links", file=sys.stderr)
            for row in batch:
                rows.setdefault(row["url"], row)
    return list(rows.values())


if __name__ == "__main__":
    batch = collect()
    print(json.dumps(batch, ensure_ascii=False, indent=2))
    if not batch:
        raise SystemExit(1)
