#!/usr/bin/env python3
"""Packs the browser-only version into one file: hydra-web.html.

With --check, only reports whether that file is up to date.
"""
import base64, json, re, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "hydra-web.html"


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
    "three.module.min.js": read("vendor/three.module.min.js").replace('"./three.core.min.js"', '"three-core"'),
    "three.core.min.js": read("vendor/three.core.min.js"),
}
assert "three.core.min.js" not in files["three.module.min.js"]
packed = json.dumps({k: base64.b64encode(v.encode()).decode() for k, v in files.items()})
# Both reader files go into the shell's one script, so drop their import and exports.
reader = read("hydra_usb.js") + re.sub(r"^import .* from './hydra_usb.js';\n", "", read("hydra.js"), flags=re.M)
assert "import " not in reader
page = swap(read("shell.html"), "/*HYDRA*/", re.sub(r"^export ", "", reader, flags=re.M))
page = swap(page, "/*FILES*/", packed)
if "--check" in sys.argv:
    if OUT.read_text(encoding="utf-8") != page:
        raise SystemExit("hydra-web.html is out of date: run make web")
    print("hydra-web.html is up to date")
    raise SystemExit
OUT.write_text(page, encoding="utf-8")
print(f"hydra-web.html, {len(page) // 1024} KB")
