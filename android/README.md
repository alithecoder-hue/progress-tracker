# Markbook Android 2.0.0 — exact v4 app on phone

Not a native imitation: the phone renders the **exact Markbook v4 frontend**
(`renderer/index.html` + `app.js` + `styles.css`, copied verbatim into APK
assets by `tools/build-web-assets.py`) in a WebView, adapted to phone
viewport with bottom navigation. A native Kotlin bridge provides admin
tracking, TTS/voice, app limits, laptop-unlock lock, and automatic reporting.

Exact logo: launcher/splash use the Electron app's `build/icon.png`;
in-app header uses the same v4 sidebar SVG as the web app.

## Features

- Exact v4: Dashboard analytics (Important banner, KPI, momentum graph,
  donut, stacked bars, heat maps, inferred energy, best times, behaviour
  insights, balance, roadmap, news), Daily/German/Coding/Career/Weekly/
  Monthly/Year/Reviews, search palette, notification center, dark/light,
  quick-add, focus timer, German words/match/speak (native TTS), direct
  links opening external apps, zero sliders.
- Full state sync with laptop over Tailscale (`GET /api/progress`,
  `POST /api/state`): same tasks/logs/settings. Offline cache + queued
  edits auto-sync on reconnect; stale writes are rejected (409) instead of
  overwriting newer laptop data.
- **Automatic reporting — no manual sync:** foreground service reports phone
  activity every 15 min and immediately on lock start/end, unlock attempts,
  waste threshold, limit hits/overrides, useful-app milestones, permission
  changes, battery events, and task completion. Offline reports queue
  on-device and retry every minute. Laptop shows Phone Reports on Dashboard
  + notification center; important events notify on laptop.
- **Laptop Unlock Lock:** start from phone or laptop; Device Admin `lockNow`
  + persistent lock screen + accessibility redirect. Unlock **only** via
  laptop: 6-digit code shown on laptop Markbook (never returned to phone),
  or laptop Unlock button (phone polls ~10s while locked). Timed auto-expire
  (15–120m, default 25m), wrong-code rate limit, emergency call preserved.
- **App limits:** Instagram 20m, Facebook 15m, YouTube 60m with Shorts
  detection/warning, TikTok 10m defaults; configurable with −5/+5 steppers
  in Phone section. 80% warning; 100% overlay blocker offering LinkedIn,
  German/Duolingo, GitHub, Coursera, Close app, or reported +5 min override.
  Useful apps (LinkedIn, Duolingo, Coursera, GitHub, Chess) earn
  encouragement notifications + XP reports to laptop.
- Admin: Usage Access, Accessibility (app name + Shorts title only, never
  screen content), Notification Listener (count only), Device Admin
  (lock/focus lock/camera), Overlay, Exact alarms, Battery, Notifications,
  foreground service, boot restart. Each has status + grant + test/action
  in the Phone section.

Honest limits: without Device Owner, Android cannot make a truly
inescapable kiosk. Lock/limits use Device Admin + overlay + accessibility;
Device Admin can still be removed in Android Settings, and emergency calls
always stay available. All permissions are user-approved in system settings.

## Install (Ali)

1. Laptop: `cd ~/progress-tracker && git pull`, quit/reopen Markbook
   (new `/api/state`, `/api/phone-lock`, `/api/phone-report` endpoints).
2. Phone: Tailscale on, same account as laptop. Laptop is `100.91.30.63`.
3. Install the APK (same signing key as 1.0.1 — upgrade in place, no
   uninstall needed). Allow "Install unknown apps" if Android asks.
4. Open Markbook → **Phone** (bottom nav) → confirm `100.91.30.63 : 17321`
   → Save + test. Grant permissions 1–8, start tracking service.
5. Dashboard → Phone Lock card to lock; unlock code appears on laptop only.

## Build

```bash
python3 android/tools/build-web-assets.py   # exact frontend -> assets
bash android/tools/build-apk.sh ~/workspace/markbook-android-debug.apk
```

Manual pipeline (aapt2 → kotlinc → d8 → zipalign → apksigner) because the
Gradle daemon cannot run in the VM sandbox. compile/target SDK 35
(Android 15), min SDK 26, version 2.0.0 (versionCode 3).
