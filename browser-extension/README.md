# Progress Tracker Companion (Chrome extension)

This tiny extension tells the Progress Tracker desktop app which browser tab
you are actually on — exact page/video title + URL, plus how many tabs are
open. That is how the app knows whether a YouTube video is a programming
tutorial (learning 📚) or Shorts scrolling (wasting 👀), and keeps your daily
browsing track in Review → **Browsing Honesty**.

Privacy: it talks only to `http://127.0.0.1:17321` — your own laptop.
Nothing is sent to the internet.

## Install (1 minute)

1. Make sure the Progress Tracker app is running.
2. In Chrome, open `chrome://extensions`
3. Turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select this `browser-extension` folder
   (inside your cloned `progress-tracker` repo).
5. Done. Open any website — the app's **Right Now** card shows the site,
   the video/page title, and a learning / neutral / wasting verdict.

Works in Chrome, Chromium, Brave and Edge (any Chromium browser).
