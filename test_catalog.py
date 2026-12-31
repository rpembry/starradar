"""Offline regression tests for shelf ingestion and owner actions."""
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

import catalog
import server


NOW = datetime(2026, 3, 15, 12, tzinfo=timezone.utc)


def article(path="article", **other):
    return {
        "title": "Sample release",
        "url": "https://example.com/" + path,
        "source": "Example",
        "summary": "A fictional release for the test suite.",
        "provenance": "Release feed",
        "publishedAt": "2026-03-11",
        "collectedAt": NOW.isoformat(),
    } | other


def empty():
    return {"version": 1, "revision": 0, "items": []}


class CatalogTest(unittest.TestCase):
    def test_tracking_and_trailing_slash_deduplicate_without_collapsing_ids(self):
        first = article(url="https://EXAMPLE.com/article/?id=7&utm_source=example#g")
        second = article("article?gclid=1&id=7&fbclid=2", provenance="Weekly digest")
        third = article("article?id=8")
        self.assertEqual(catalog.canonical(first["url"]), "https://example.com/article/?id=7")
        result = catalog.merge(empty(), [first, second, third], NOW)
        self.assertEqual(len(result["items"]), 2)
        merged = next(row for row in result["items"] if row["url"].endswith("id=7"))
        self.assertCountEqual(merged["provenance"].split(" | "), ["Release feed", "Weekly digest"])
        self.assertEqual(merged["publishedAt"], first["publishedAt"])
        self.assertEqual(catalog.merge(result, [first, second, third], NOW + timedelta(hours=1)), result)

    def test_ingestion_does_not_replace_an_edited_note(self):
        stamp = datetime.now(timezone.utc).isoformat()
        saved = article(keptAt=stamp, collectedAt=stamp, note="Original note", inbox=False)
        weekly = article(provenance="Weekly digest", collectedAt=stamp)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp).resolve() / "shelf.json"
            shelf = catalog.ingest(path, [saved])
            row = shelf["items"][0]
            server.update_shelf(path, {
                "id": row["id"], "revision": shelf["revision"],
                "kept": True, "note": "Edited note",
            })
            result = catalog.ingest(path, [saved, weekly])
            self.assertEqual(len(result["items"]), 1)
            current = result["items"][0]
            self.assertEqual(current["note"], "Edited note")
            self.assertEqual(current["keptAt"], row["keptAt"])
            self.assertTrue(current["inbox"])
            self.assertEqual(server.read_shelf(path), result)

    def test_expiration_uses_arrival_and_keeps_saved_items(self):
        incoming = article("old-publication", publishedAt="2024-01-01")
        kept = article("saved", keptAt=NOW.isoformat(), note="Keep this")
        first = catalog.merge(empty(), [incoming, kept], NOW)
        self.assertEqual(len(first["items"]), 2)
        later = NOW + catalog.LIMIT + timedelta(seconds=1)
        result = catalog.merge(first, [], later)
        self.assertEqual([row["url"] for row in result["items"]], [kept["url"]])
        self.assertEqual(result["items"][0]["note"], kept["note"])
        self.assertEqual(catalog.merge(result, [incoming], later + timedelta(days=1)), result)

    def test_backfill_after_a_newer_save_is_not_skipped(self):
        newer = article("recent", inbox=False, keptAt=NOW.isoformat())
        older = article("backfill", inbox=False, collectedAt="2024-01-03",
                        publishedAt=None, keptAt="2024-01-04T17:25:00Z")
        first = catalog.merge(empty(), [newer], NOW)
        result = catalog.merge(first, [older], NOW)
        self.assertCountEqual([r["url"] for r in result["items"]], [older["url"], newer["url"]])
        self.assertEqual(catalog.merge(result, [older, newer], NOW), result)

    def test_replaying_the_same_save_respects_an_explicit_removal(self):
        for inbox in (False, True):
            with self.subTest(inbox=inbox), tempfile.TemporaryDirectory() as tmp:
                path = Path(tmp).resolve() / "shelf.json"
                stamp = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()
                original = article(inbox=inbox, keptAt=stamp, collectedAt=stamp, note="Test note")
                shelf = catalog.ingest(path, [original])
                removed = server.update_shelf(path, {
                    "id": shelf["items"][0]["id"], "revision": shelf["revision"],
                    "kept": False, "note": "",
                })
                replay = catalog.ingest(path, [original])
                self.assertEqual(replay, removed)
                self.assertEqual(len(replay["items"]), int(inbox))
                if inbox:
                    self.assertIsNone(replay["items"][0]["keptAt"])
                    self.assertEqual(replay["items"][0]["note"], "")
                self.assertEqual(server.read_shelf(path), replay)
                # An actual new save for the same URL is still allowed.
                saved_again = original | {"keptAt": datetime.now(timezone.utc).isoformat()}
                restored = catalog.ingest(path, [saved_again])
                self.assertEqual(restored["items"][0]["keptAt"], saved_again["keptAt"])

    def test_deleted_inbox_and_save_stay_deleted_on_backfill(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp).resolve() / "shelf.json"
            records = [article(collectedAt="2001-01-01"),article("other", inbox=False, keptAt=NOW.isoformat())]
            before = catalog.ingest(path, records, backfill=True)
            current = before
            for item in before["items"]:
                current=server.update_shelf(path, {"id": item["id"],"revision":current["revision"],"deleted":True})
            after = catalog.ingest(path, records, backfill=True)
            self.assertEqual(after["items"],[])
            self.assertEqual(len(after["deleted"]),2)
            self.assertNotIn("deleted",server.for_browser(after))

    def test_destination_contract(self):
        open_note = "obsidian://open?vault=Example&file=Sample.md"
        links = {"search": "https://example.com/search", "knowledge": open_note}
        self.assertTrue(server.valid_destinations(links))
        self.assertEqual(catalog.merge(empty(), [], NOW, links)["destinations"], links)
        for invalid in [
            None, [], {"other": "https://example.com/"}, {"search": 123},
            {"search": open_note}, {"knowledge": open_note + "&extra=1"},
            {"search": "http://example.com/"}, {"search": "https://example.com/?q=1"},
            {"tasks": "https://example.com:1234/"}, {"tasks": "javascript:void(0)"},
        ]:
            with self.subTest(invalid=invalid):
                self.assertFalse(server.valid_destinations(invalid))
                if invalid is not None:
                    with self.assertRaises(ValueError):
                        catalog.merge(empty(), [], NOW, invalid)


if __name__ == "__main__":
    unittest.main()
