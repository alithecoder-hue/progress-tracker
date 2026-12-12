# Markbook

A personal desktop progress tracker for Linux — daily, weekly, monthly and yearly goals in one calm dashboard. Built with Electron, works fully offline, no account needed. All data stays on your own machine.

![Markbook dashboard](docs/dashboard.png)

## Features

- **Dashboard** — today's tasks as pastel cards, Daily / Weekly / Monthly progress rings, category rankings, focus-vs-break bars, and a coach panel with a built-in focus timer (15 / 25 / 45 min)
- **Daily / Weekly / Monthly pages** — add, edit and delete your own tasks at each level
- **Check-in log** — completing a task records minutes taken, time of day, enjoyment (1–5 stars) and what felt hard or boring
- **Skip with a reason** — no silent skipping; the pattern shows up in Review
- **Year view** — 52-week grid with pace projection to December 31
- **Review** — 26-week heatmap, streaks, Momentum Score (0–100), insights from your own logs, quests & trophies
- **Reminders** — a desktop notification every 30 minutes while the app runs if today's tasks aren't done (quiet hours 21:30–09:00), tray icon, optional autostart on login
- **Backup** — export / import your data as JSON
- **Muse link** — a tiny local API (port 17321, bound only to localhost and your Tailscale interface, never the LAN/internet) so Muse can read today's progress, complete/add/skip tasks from chat, and send coach notifications: `GET /`, `GET /api/summary`, `GET /api/now`, `POST /api/complete`, `POST /api/skip`, `POST /api/tasks`, `POST /api/notify`
- **Activity awareness** — the dashboard's "Right Now" card recognises your current app (VS Code, Chrome, chess, German…) and auto-logs productive time as focus. Window titles stay in memory on your laptop; only app/category/minutes are stored. Toggle in Settings.
- **GitHub auto-detect** — the weekly GitHub task auto-completes when you push (public events API, checked every 30 min)
- **Browsing honesty** — with the companion Chrome extension (`browser-extension/`, load unpacked, talks only to 127.0.0.1) the app sees your exact active tab: site, page/video title, open-tab count. It judges learning vs wasting (tutorial/course/lesson = 📚 learning; Shorts/social/streaming = 👀 wasting), keeps a daily track in Review → Browsing Honesty (learning/wasting minutes, top sites, recent pages), and nudges you after 20 min of wasting while tasks are open. Without the extension it still classifies from the browser window title.
- **Big desktop widget** — phone-style home-screen widget for your desktop: today/momentum/streak stats, Right Now activity, one-tap task completion, focus timer and coach line. Fixed on your desktop like a phone home-screen widget — behind other windows, on every workspace, auto-opening with the app, and fully clickable. The 🔒/🔓 icon locks/unlocks its position (unlock to drag/resize, lock to fix it there). It shows only your daily record (today/momentum/streak/learning minutes) and urgent tasks before their deadline — set a deadline via Edit task → Deadline. Customize in ⚙️: theme (match wallpaper / auto light-dark / light / dark / glass), size & layout (Small/Square/Wide/Tall/Large), shape (Rounded/Squircle/Pill/Sharp/Blob) and opacity. Position and choices are remembered. Open from the dashboard, tray menu, or `POST /api/widget`.
- **Mini focus widget** — always-on-top floating timer (dashboard button or tray menu) that logs sessions to the main app
- **XP Shop** — spend earned points on avatar gear (cap, shades, sword, crown…) in Review

Starter tasks included: YouTube video, Chess game and German 20 min (daily), GitHub push (weekly), one web-dev project and one YouTube course playlist (monthly). Change them to anything.

## Run it (Linux)

Get the AppImage file (or build it yourself below), then:

```bash
chmod +x Progress-Tracker-1.0.0.AppImage
./Progress-Tracker-1.0.0.AppImage
```

No install needed. On some Ubuntu versions you may need FUSE support first: `sudo apt install libfuse2`.

Your data is saved locally at `~/.config/progress-tracker/progress-tracker-data.json`.

## Develop

```bash
npm install
npm start          # run the app
npm run dist       # build the Linux AppImage into dist/
```

## Tech

Electron (main process in `main.js`, context-isolated preload bridge in `preload.js`, renderer in `renderer/` — plain HTML/CSS/JS, no framework). Persistence is a single JSON file written atomically via IPC, with a `localStorage` fallback so the UI also works opened in a browser.

## License

MIT

## Markbook 1.7 additions

- **Click to open**: Settings → Create shortcut puts Markbook on the desktop and in the app menu (or run `./install-shortcut.sh`). Clicking again focuses the running app.
- **Deadline checklists**: every task can carry steps; the widget shows step progress and the next step.
- **YouTube auto-detect**: daily YouTube task completes when a video goes live on the configured channel today.
- **Weekly report card** in Review, plus a Sunday coach report.
- **Screen-time budgets** per site with 80%/100% warnings (Settings).
- **Global quick-add**: Ctrl+Alt+M anywhere (where the desktop allows global shortcuts).
- **Streak freeze**: earn one per 7 perfect days, spend it to protect a missed day.
- **One-line journal** on the widget and in Review.
- **Daily local backup** to `~/Markbook-backups/` (last 14 kept).
- **German word of the day** on the widget.
- **Dark theme** for the main app (Settings).

## Voice assistant

Click the **Markbook Companion** extension icon in Chrome, tap **Start listening**, and talk.
Markbook acts and speaks back. Examples:

- "German done" / "Mark chess complete"
- "Add task call Ahmed" / "Add weekly task review notes"
- "Skip chess because I am tired"
- "What is urgent?" / "What is left today?" / "Momentum?"
- "Journal: today went well"
- "Open Chrome" / "Open VS Code" / "Open YouTube" / "Open Duolingo" / "Open github.com"
- "Search for Django tutorial" / "Play lofi beats"
- "Show widget" / "Hide widget"

There is also a microphone button on the widget and a **Talk to Markbook** button in the app;
where the desktop app cannot transcribe by itself, it points you to the extension icon.
