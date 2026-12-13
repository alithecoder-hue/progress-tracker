#!/usr/bin/env bash
# Manual APK pipeline (Gradle daemon unavailable in the VM sandbox).
# Regenerates exact v4 web assets, compiles Kotlin, packages, signs with the
# existing 1.0.1 debug keystore so Ali can upgrade in place.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TOOLS="${MARKBOOK_TOOLS:-$HOME/workspace/tools}"
export JAVA_HOME="${JAVA_HOME:-$TOOLS/jdk-17.0.21.1+2}"
export PATH="$JAVA_HOME/bin:$PATH"
SDK="$TOOLS/android-sdk"
BT="$SDK/build-tools/34.0.0"
PLATFORM="$SDK/platforms/android-35/android.jar"
KOTLINC="$TOOLS/kotlinc/bin/kotlinc"
KEYSTORE="${MARKBOOK_KEYSTORE:-$TOOLS/markbook-debug.keystore}"
OUT="${1:-$HOME/workspace/markbook-android-debug.apk}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

python3 "$ROOT/android/tools/build-web-assets.py"

# Exact logo icons from Electron build/icon.png (no invented mark).
python3 - "$ROOT" <<'PY'
from PIL import Image
import pathlib, sys
root = pathlib.Path(sys.argv[1])
src = Image.open(root / 'build' / 'icon.png').convert('RGBA')
base = root / 'android' / 'app' / 'src' / 'main' / 'res'
for density, size in {'mdpi':48,'hdpi':72,'xhdpi':96,'xxhdpi':144,'xxxhdpi':192}.items():
    img = src.resize((size, size), Image.LANCZOS)
    img.save(base / f'mipmap-{density}' / 'ic_launcher.png')
    img.save(base / f'mipmap-{density}' / 'ic_launcher_round.png')
    fg = size * 108 // 48
    canvas = Image.new('RGBA', (fg, fg), (0, 0, 0, 0))
    inner = int(fg * 0.78)
    canvas.alpha_composite(src.resize((inner, inner), Image.LANCZOS),
                           ((fg - inner) // 2, (fg - inner) // 2))
    canvas.save(base / f'mipmap-{density}' / 'ic_launcher_foreground.png')
src.resize((288, 288), Image.LANCZOS).save(base / 'drawable' / 'splash_logo.png')
print('exact logo icons regenerated from build/icon.png')
PY

RES="$ROOT/android/app/src/main/res"
ASSETS="$ROOT/android/app/src/main/assets"
MANIFEST="$ROOT/android/app/src/main/AndroidManifest.xml"
SRC_DIR="$ROOT/android/app/src/main/java"

mkdir -p "$WORK/compiled" "$WORK/classes" "$WORK/dex"
"$BT/aapt2" compile --dir "$RES" -o "$WORK/compiled/res.zip"
"$BT/aapt2" link -o "$WORK/unsigned.apk" \
  -I "$PLATFORM" \
  --manifest "$MANIFEST" \
  -A "$ASSETS" \
  --java "$WORK/gen" \
  "$WORK/compiled/res.zip"

# Kotlin sources + generated R.java
find "$SRC_DIR" -name '*.kt' > "$WORK/sources.txt"
find "$WORK/gen" -name '*.java' >> "$WORK/sources.txt" || true
"$KOTLINC" @"$WORK/sources.txt" \
  -classpath "$PLATFORM" \
  -d "$WORK/classes" \
  -jvm-target 17

# d8 needs kotlin-stdlib classes too.
KOTLIN_STDLIB="$(find "$TOOLS/kotlinc" -name 'kotlin-stdlib.jar' | head -1)"
"$BT/d8" --lib "$PLATFORM" --output "$WORK/dex" \
  $(find "$WORK/classes" -name '*.class') "$KOTLIN_STDLIB"

cp "$WORK/unsigned.apk" "$WORK/with-dex.apk"
(cd "$WORK/dex" && zip -q "$WORK/with-dex.apk" classes.dex)
"$BT/zipalign" -f 4 "$WORK/with-dex.apk" "$WORK/aligned.apk"
"$BT/apksigner" sign \
  --ks "$KEYSTORE" --ks-pass pass:android --key-pass pass:android \
  --ks-key-alias androiddebugkey \
  --out "$OUT" "$WORK/aligned.apk"
"$BT/apksigner" verify --verbose "$OUT"
"$BT/aapt2" dump badging "$OUT" > "$WORK/badging.txt" && grep -E "package:|sdkVersion|targetSdk|application-label|application-icon|launchable" "$WORK/badging.txt"
ls -lh "$OUT"
echo "APK built: $OUT"
