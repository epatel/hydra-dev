#!/usr/bin/env python3
"""Packs the browser-only version into one file: hydra-web.html.

With --check, only reports whether that file is up to date.
"""
import base64, json, re, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent


def swap(text, old, new):
    if text.count(old) != 1:
        raise SystemExit(f"expected exactly one {old!r}, found {text.count(old)}")
    return text.replace(old, new)


def read(name):
    return (HERE / name).read_text(encoding="utf-8")


files = {
    "game.html": swap(read("game.html"), "from '/aim.js'", "from 'aim'"),
    "view.html": re.sub(r'<script type="importmap">.*?</script>\n', "", read("view.html")),
    "aim.js": read("aim.js"),
    "three.module.min.js": read("three.module.min.js").replace('"./three.core.min.js"', '"three-core"'),
    "three.core.min.js": read("three.core.min.js"),
}
assert "three.core.min.js" not in files["three.module.min.js"]
packed = json.dumps({k: base64.b64encode(v.encode()).decode() for k, v in files.items()})
page = swap(read("web.html"), "/*HYDRA*/", re.sub(r"^export ", "", read("hydra.js"), flags=re.M))
page = swap(page, "/*FILES*/", packed)
if "--check" in sys.argv:
    if read("hydra-web.html") != page:
        raise SystemExit("hydra-web.html is out of date: run make web")
    print("hydra-web.html is up to date")
    raise SystemExit
(HERE / "hydra-web.html").write_text(page, encoding="utf-8")
print(f"hydra-web.html, {len(page) // 1024} KB")
