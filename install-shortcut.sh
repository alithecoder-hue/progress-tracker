#!/usr/bin/env bash
# One-time: put Markbook on the desktop + app menu so it opens with a click.
set -e
APP_DIR="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$HOME/.local/share/icons" "$HOME/.local/share/applications"
cp "$APP_DIR/build/icon.png" "$HOME/.local/share/icons/markbook.png"
cat > "$HOME/.local/share/applications/markbook.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Markbook
Comment=Daily record, urgent deadlines and honest browsing track
Exec="$APP_DIR/node_modules/.bin/electron" "$APP_DIR" --no-sandbox
Icon=$HOME/.local/share/icons/markbook.png
Terminal=false
Categories=Utility;Office;
StartupWMClass=Markbook
EOF
chmod +x "$HOME/.local/share/applications/markbook.desktop"
if [ -d "$HOME/Desktop" ]; then
  cp "$HOME/.local/share/applications/markbook.desktop" "$HOME/Desktop/Markbook.desktop"
  chmod +x "$HOME/Desktop/Markbook.desktop"
  gio set "$HOME/Desktop/Markbook.desktop" metadata::trusted true 2>/dev/null || true
fi
update-desktop-database "$HOME/.local/share/applications" 2>/dev/null || true
echo "Done. Markbook is on your desktop and in the app menu - just click it."
mkdir -p "$HOME/.config/autostart"
sed -e 's/Name=Markbook/Name=Markbook Widget/' -e 's/--no-sandbox/--widget-only --no-sandbox/' \
  "$HOME/.local/share/applications/markbook.desktop" > "$HOME/.config/autostart/markbook-widget.desktop"
echo "Widget will also start by itself at login, even if the app is closed."
