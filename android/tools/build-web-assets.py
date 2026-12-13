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
/* Header geometry (Ali screenshot): native container already pads exactly
   status-bar height. Artifact header inside it: 10px top, 12px bottom,
   16px left, 12px right, 38px logo/actions, vertically centred.
   Total from screen top = statusBarHeight + 10px; no extra gap, no clip. */
.apphead{padding:10px 12px 12px 16px!important;gap:9px;align-items:center;min-height:60px;flex:none}
.apphead img{width:38px;height:38px;flex:none}
.apphead .ttl{flex:1 1 auto;min-width:0;overflow:hidden}
.apphead b{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.apphead span{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.headacts{flex:none;gap:0}
.iconbtn{width:40px;height:40px;flex:none}
.avatar{width:38px;height:38px;flex:none;margin-left:2px}
.viewport{padding:2px 16px 18px;min-height:0}
.sheet{max-height:86%;overflow-y:auto;padding-bottom:calc(16px + var(--mb-safe-bottom))}
.toast{white-space:normal;text-align:center;line-height:1.35}
.row .tasktext{flex:1;min-width:0}
.rt,.rs{overflow-wrap:anywhere}
.kpi strong{font-size:clamp(24px,7vw,31px);white-space:nowrap}
.limit{gap:10px}.limit span{text-align:right;overflow-wrap:anywhere}
.chip{min-height:44px}.cta{min-height:48px}.sheetitem{min-height:56px}
.permrow{border:0;background:none;font:inherit}
@media (max-width:360px){.apphead{padding-left:12px!important;padding-right:8px!important;gap:6px}.iconbtn{width:36px}.kpis{gap:8px}.card{padding:13px}}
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
for dummy in ('Momentum</label><strong>82','7 / 10','3h 20m','Grade B+','seed(i+3)','doneBase=4','preview data'):
    if dummy in html: sys.exit('dummy data in assets: '+dummy)
visible = html.split("<script>")[0]
for leak in ("100.91.30.63", "/api/", "17321"):
    if leak in visible:
        sys.exit("backend leakage in visible UI: " + leak)
(DST / "index.html").write_text(html, encoding="utf-8")
print("exact artifact assets generated in " + str(DST))
for f in sorted(DST.iterdir()):
    print("  " + f.name + ": " + str(f.stat().st_size) + " bytes")
