#!/usr/bin/env python3
"""Generate Android WebView assets as a 100% exact copy of the approved
browser preview artifact (markbook-phone-preview).

Visual layer: artifact style.css + screen.html + script.js copied verbatim
from android/web/artifact/ (extracted from the artifact; only preview-only
QA-checklist/walkthrough chrome was removed from the script, and the fake
phone frame/QA panel around the screen are not part of the phone UI).
real.js wires real laptop data/sync + native admin/lock/limits underneath.
"""
import pathlib
import shutil
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
ART = ROOT / "android" / "web" / "artifact"
DST = ROOT / "android" / "app" / "src" / "main" / "assets" / "markbook"
DST.mkdir(parents=True, exist_ok=True)
for old in DST.iterdir():
    if old.is_file():
        old.unlink()

style = (ART / "style.css").read_text(encoding="utf-8")
screen = (ART / "screen.html").read_text(encoding="utf-8")
script = (ART / "script.js").read_text(encoding="utf-8")
real = (ROOT / "android" / "web" / "real.js").read_text(encoding="utf-8")
shutil.copyfile(ART / "markbook-logo.png", DST / "markbook-logo.png")
screen = screen.replace("assets/markbook-logo.png", "markbook-logo.png")

override = """
/* exact artifact UI, full-screen on real phone */
html,body{height:100%;margin:0!important;padding:0!important;overflow:hidden}
.screen{width:100%;height:100%;border-radius:0!important}
/* Native container pads for status/gesture bars (MainActivity insets).
   --mb-safe-* injected from real WindowInsets; env() fallback for safety. */
:root{--mb-safe-top:0px;--mb-safe-bottom:0px}
.notch,.status{display:none!important}
"""

html = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
<title>Markbook - Ali</title>
<style>""" + style + """</style>
<style>""" + override + """</style>
</head>
<body>
""" + screen + """
<script>""" + script + """</script>
<script>""" + real + """</script>
</body>
</html>
"""
assert 'data-page="home"' in html and 'id="nav"' in html and "AndroidMarkbook" in html
if 'type="range"' in html:
    sys.exit("slider found in phone assets")
visible = html.split("<script>")[0]
for leak in ("100.91.30.63", "/api/", "17321"):
    if leak in visible:
        sys.exit("backend leakage in visible UI: " + leak)
(DST / "index.html").write_text(html, encoding="utf-8")
print("exact artifact assets generated in " + str(DST))
for f in sorted(DST.iterdir()):
    print("  " + f.name + ": " + str(f.stat().st_size) + " bytes")
