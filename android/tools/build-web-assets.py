#!/usr/bin/env python3
"""Generate Android WebView assets from the exact Markbook v4 frontend.

Copies renderer/index.html, renderer/app.js, renderer/styles.css verbatim into
android/app/src/main/assets/markbook/, then applies phone-only adaptations:
phone.css + phone.js (Electron IPC shim / native bridge), Phone nav item,
viewport-fit. Run before building the APK so phone UI stays exact.
"""
import pathlib
import shutil
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
SRC = ROOT / "renderer"
WEB = ROOT / "android" / "web"
DST = ROOT / "android" / "app" / "src" / "main" / "assets" / "markbook"

DST.mkdir(parents=True, exist_ok=True)
for name in ("app.js", "styles.css"):
    shutil.copyfile(SRC / name, DST / name)
shutil.copyfile(WEB / "phone.js", DST / "phone.js")
shutil.copyfile(WEB / "phone.css", DST / "phone.css")

html = (SRC / "index.html").read_text(encoding="utf-8")
html = html.replace(
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">',
)
html = html.replace(
    '<link rel="stylesheet" href="styles.css">',
    '<link rel="stylesheet" href="styles.css">\n<link rel="stylesheet" href="phone.css">',
)
html = html.replace(
    '<button data-view="review"><span>▦</span>Reviews</button>',
    '<button data-view="review"><span>▦</span>Reviews</button>\n'
    '      <button data-view="phone"><span>▣</span>Phone</button>',
)
html = html.replace("Search or jump… <kbd>Ctrl K</kbd>", "Search or jump…")
html = html.replace(
    '<script src="app.js"></script>',
    '<script src="phone.js"></script>\n<script src="app.js"></script>',
)
assert "phone.js" in html and "phone.css" in html and 'data-view="phone"' in html
(DST / "index.html").write_text(html, encoding="utf-8")

app_js = (DST / "app.js").read_text(encoding="utf-8")
for marker in ("Momentum graph", "Consistency heat map", "Inferred energy",
               "Phone Lock", "phoneLockPanelHTML", "reviewsHTML"):
    if marker not in app_js:
        sys.exit(f"missing v4 marker in assets: {marker}")
if 'type="range"' in html or "type='range'" in app_js:
    sys.exit("slider found in phone assets")
print(f"web assets generated in {DST}")
for f in sorted(DST.iterdir()):
    print(f"  {f.name}: {f.stat().st_size} bytes")
