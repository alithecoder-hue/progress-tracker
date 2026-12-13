# Markbook Android — companion app

Native Kotlin app that connects your phone to Markbook on your laptop.
Dark analytics dashboard, tasks (complete/skip/undo), journal, focus logging,
phone screen-time tracking, and two-way sync over **Tailscale only**.
Data goes phone → your laptop. Nothing goes to any cloud.

## Install (Ali, step by step)

1. **Tailscale on phone**: install Tailscale from Play Store, sign in with the
   **same account** as your laptop, turn the VPN on. Your laptop is
   `100.91.30.63` on the tailnet.
2. **Markbook on laptop**: make sure Markbook v4+ is running (it serves the
   API on port 17321, Tailscale + localhost only).
3. **Install the APK**: download `markbook-android-debug.apk`, tap it, allow
   "Install unknown apps" for your browser/file manager when Android asks.
4. Open Markbook → **Setup** tab → confirm laptop IP `100.91.30.63`, port
   `17321` → **Save + test connection**. You should see "Synced with laptop ✓".
5. **Grant tracking permissions** in Setup, one by one (Android requires you
   to approve each in system settings — the app cannot bypass this):
   1. **Usage Access** — screen time per app + unlocks (core tracking).
   2. **Accessibility** — which app is in front, name only, never screen content.
   3. **Notification access** (optional) — counts notifications/day, text not stored.
   4. **Device Admin** (optional) — focus lock: lock screen on demand from Phone tab.
   5. **Battery unrestricted** — stops Android killing background sync.
6. Tap **Start tracking service**. A permanent "Markbook is tracking"
   notification appears; phone summary syncs to the laptop every 15 minutes
   and after reboot.

## What syncs

- Phone → laptop: `POST /api/phone-activity` — screen minutes, unlocks,
  learning vs waste minutes, top 12 apps, current app, notification count.
  Stored in Markbook state (`state.phoneActivity`, last 60 days) and included
  in `GET /api/summary`.
- Laptop → phone: `GET /api/summary` — tasks, momentum, streak, urgent
  deadlines, weekly report, laptop current activity.
- Phone actions: complete/skip (reason required)/undo tasks, journal,
  focus minutes — same endpoints Muse uses.

## Permissions honesty

"Admin access" on Android = Device Admin, which you grant in system
settings and can revoke anytime (Settings → Security → Device admin apps).
Accessibility and Usage Access work the same way. This app uses only those
official, user-approved routes — no root, no bypass, no hidden tracking.
The foreground service always shows a notification while tracking.

## Build

Debug APK in this VM was built manually (aapt2 + kotlinc + d8 + apksigner)
because Gradle's daemon could not run in the sandbox; the Gradle project is
complete and GitHub Actions (`.github/workflows/android.yml`) builds
`app-debug.apk` on every push touching `android/**`.

Local build with Android Studio / SDK:
```bash
cd android
gradle assembleDebug
# APK: app/build/outputs/apk/debug/app-debug.apk
```

## Troubleshooting

- "Laptop not reachable": Tailscale on both devices? Same account? Markbook
  open on laptop? IP in Setup still `100.91.30.63`?
- Phone apps empty: Usage Access not granted (Setup → 1).
- Tracking stops: battery unrestricted (Setup → 5) + check OEM battery saver.
