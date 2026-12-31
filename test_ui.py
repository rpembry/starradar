"""Verify that UI changes cannot silently reuse the previous label."""
import tempfile
import unittest
from pathlib import Path

from stamp_ui import ASSETS, ROOT, render


class BuildTest(unittest.TestCase):
    def test_current_stamp(self):
        for name, stamped in render().items():
            self.assertEqual((ROOT / name).read_bytes(), stamped, "Run python stamp_ui.py before release")

    def test_reproducible_and_sensitive_to_ui_changes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in ASSETS:
                (root / name).write_bytes((ROOT / name).read_bytes())
            original = render(root)
            for name in ASSETS:
                path = root / name
                before = path.read_bytes()
                path.write_bytes(before + b" ")
                changed = render(root)
                self.assertNotEqual(original["shelf.js"], changed["shelf.js"])
                self.assertNotEqual(original["index.html"], changed["index.html"])
                path.write_bytes(before)
            self.assertEqual(original, render(root))
