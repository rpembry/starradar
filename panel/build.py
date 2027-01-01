"""Build one unpacked Chrome companion outside the checkout, with no credentials."""
import argparse
import hashlib
import json
from pathlib import Path
import re

HERE = Path(__file__).resolve().parent
VERSION = "0.2.0"
FILES = ["panel.html", "panel.css", "panel.js", "bridge.js", "worker.js"]
SHARED = ["links.js", "art.js", "radar.svg", "icon-192.png"]


def manifest(host):
    # Only an exact HTTPS host is accepted. A match pattern cannot restrict ports,
    # so the bridge additionally checks the actual origin before doing any work.
    if len(host) > 253 or not re.fullmatch(
        r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", host
    ):
        raise ValueError("Supply one fully qualified lowercase hostname without a URL or port.")
    root = "https://" + host + "/"
    return {
        "manifest_version": 3, "minimum_chrome_version": "116",
        "name": "StarRadar", "version": VERSION,
        "description": "Read a private StarRadar shelf and send individual links to Inbox.",
        "icons": {"192": "icon-192.png"},
        "action": {"default_title": "Toggle StarRadar"},
        "commands": {
            "_execute_action": {"suggested_key": {"default": "Alt+Shift+S"}},
            "send-page": {"suggested_key": {"default": "Alt+Shift+L"},
                          "description": "Send this page to StarRadar Inbox"},
        },
        "side_panel": {"default_path": "panel.html"},
        "background": {"service_worker": "worker.js"},
        "permissions": ["sidePanel", "activeTab", "contextMenus"], "incognito": "not_allowed",
        "host_permissions": [root + "*"],
        "content_scripts": [{"matches": [root], "js": ["bridge.js"], "world": "ISOLATED"}],
        "content_security_policy": {
            "extension_pages": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; "
                               "object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
        }
    }


def build(config, out):
    if out.resolve().is_relative_to(HERE.parent):
        raise ValueError("Choose a private folder outside the checkout.")
    files = {p: (HERE / p).read_bytes() for p in FILES}
    files.update({p: (HERE.parent / p).read_bytes() for p in SHARED})
    digest = hashlib.sha256(json.dumps(manifest("desk.example.org"), sort_keys=True).encode())
    for name, data in sorted(files.items()):
        digest.update(name.encode() + b"\0" + hashlib.sha256(data).digest())
    config["version_name"] = VERSION + " · " + digest.hexdigest()[:8]
    out.mkdir(mode=0o700, exist_ok=False)
    for name, data in files.items():
        (out / name).write_bytes(data)
    (out / "manifest.json").write_text(json.dumps(config, indent=2) + "\n")
    return config["version_name"]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("host")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    print("StarRadar panel", build(manifest(args.host), args.output))
