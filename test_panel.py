"""Check the unpacked browser package without contacting a desk."""
import json
from pathlib import Path
import tempfile
import unittest

from panel.build import HERE, build, manifest


class PanelTest(unittest.TestCase):
    def test_permissions(self):
        cfg = manifest("desk.example.org")
        self.assertEqual(cfg["manifest_version"], 3)
        self.assertEqual(cfg["incognito"], "not_allowed")
        self.assertEqual(cfg["permissions"], ["sidePanel", "activeTab", "contextMenus"])
        self.assertEqual(cfg["version"], "0.2.0")
        self.assertEqual(cfg["commands"]["_execute_action"]["suggested_key"]["default"], "Alt+Shift+S")
        self.assertEqual(cfg["commands"]["send-page"]["suggested_key"]["default"], "Alt+Shift+L")
        self.assertFalse(cfg["commands"]["send-page"].get("global"))
        self.assertEqual(cfg["host_permissions"], ["https://desk.example.org/*"])
        self.assertEqual(cfg["content_scripts"], [
            {"matches": ["https://desk.example.org/"], "js": ["bridge.js"], "world": "ISOLATED"}
        ])
        for name in ("externally_connectable", "web_accessible_resources", "optional_permissions"):
            self.assertNotIn(name, cfg)
        self.assertIn("default-src 'none'", cfg["content_security_policy"]["extension_pages"])

    def test_single_site(self):
        for host in ["localhost", "127.0.0.1", "http://example.org", "example.org/desk",
                     "*.example.org", "user@example.org", "example.org:443", "example.org?secret"]:
            with self.subTest(host=host), self.assertRaises(ValueError):
                manifest(host)

    def test_build(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "unpacked"
            version = build(manifest("desk.example.org"), out)
            self.assertEqual(out.stat().st_mode & 0o077, 0)
            self.assertEqual({p.name for p in out.iterdir()}, {
                "manifest.json", "panel.js", "panel.html", "panel.css", "worker.js",
                "bridge.js", "links.js", "radar.svg", "art.js", "icon-192.png"
            })
            self.assertEqual(version, json.loads((out / "manifest.json").read_text())["version_name"])
            self.assertEqual(version, build(manifest("other.example.org"), Path(tmp) / "second"))
            with self.assertRaises(FileExistsError):
                build(manifest("desk.example.org"), out)
            with self.assertRaises(ValueError):
                build(manifest("desk.example.org"), HERE / "private")
