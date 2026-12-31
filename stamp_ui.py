"""Stamp only the UI files served by the desk. Never read deployment settings or data."""
import hashlib
import re
from pathlib import Path

from server import ASSETS, ROOT

RELEASE = "1.1.0"
STAMPS = {
    "shelf.js": (re.compile(rb'const uiBuild = "v[0-9]+\.[0-9]+\.[0-9]+ .*? [0-9a-f]{8}";'),
                 'const uiBuild = "v{version} · {digest}";', 1),
    "index.html": (re.compile(rb'\?ui=[0-9a-f]{8}'), '?ui={digest}', 4),
}


def render(root=ROOT):
    # Normalize the stamp fields before hashing, so repeated builds are identical.
    assets = {name: (root / name).read_bytes() for name in sorted(ASSETS)}
    def stamp(name, digest):
        pattern, template, count = STAMPS[name]
        encoded = template.format(version=RELEASE, digest=digest).encode()
        result, replaced = pattern.subn(encoded, assets[name])
        if replaced != count:
            raise ValueError(f"Check version markers in {name}")
        return result

    h = hashlib.sha256()
    for name, payload in assets.items():
        if name in STAMPS:
            payload = stamp(name, "00000000")
        h.update(name.encode() + b"\0" + len(payload).to_bytes(8, "big") + payload)
    short = h.hexdigest()[:8]
    return {name: stamp(name, short) for name in STAMPS}


if __name__ == "__main__":
    for filename, content in render().items():
        dest = ROOT / filename
        if dest.read_bytes() != content:
            dest.write_bytes(content)
