#!/usr/bin/env bash
# Installs the Markbook GNOME Shell extension that keeps the widget
# below all windows (just above the wallpaper) on GNOME Wayland.
set -e
SRC="$(cd "$(dirname "$0")" && pwd)/gnome-extension/markbook-widget@ali"
DEST="$HOME/.local/share/gnome-shell/extensions/markbook-widget@ali"
mkdir -p "$DEST"
cp "$SRC/extension.js" "$SRC/metadata.json" "$DEST/"
CURRENT="$(gsettings get org.gnome.shell enabled-extensions)"
case "$CURRENT" in
  *markbook-widget@ali*) echo "Already enabled." ;;
  "@as []"|"[]") gsettings set org.gnome.shell enabled-extensions "['markbook-widget@ali']" ;;
  *) gsettings set org.gnome.shell enabled-extensions "${CURRENT%]}, 'markbook-widget@ali']" ;;
esac
echo "Installed and enabled. Log out and back in once so GNOME loads it."
echo "After that the widget stays below everything, above the wallpaper."
