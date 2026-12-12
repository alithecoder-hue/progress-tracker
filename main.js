const { app, BrowserWindow, ipcMain, Notification, Tray, Menu, nativeImage, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');

// Linux: the Chromium SUID sandbox helper needs root ownership + mode 4755,
// which a plain `npm install` clone doesn't have — Electron then aborts with
// "The SUID sandbox helper binary was found, but is not configured correctly".
// This is a local, offline, single-user app loading only its own files, so
// run without the SUID sandbox instead of asking the user to chown binaries.
if (process.platform === 'linux') app.commandLine.appendSwitch('no-sandbox');

let win = null;
let tray = null;
let reminderTimer = null;
let reminderState = { incomplete: [], enabled: true };
let reminderIndex = 0;

const TEASES = [
  (n, t) => ({ title: 'Ali, your future self is watching 👀', body: `${n} task${n > 1 ? 's' : ''} still open today. Start with: ${t}` }),
  (n, t) => ({ title: 'Momentum check 🔥', body: `Don't break the chain. ${n} left today — "${t}" takes less time than scrolling.` }),
  (n, t) => ({ title: 'Small win available', body: `Tick off "${t}" and the day already counts. ${n} task${n > 1 ? 's' : ''} to go.` }),
  (n, t) => ({ title: 'Coach reminder 💪', body: `You said daily. I believed you. ${n} open: ${t} is first.` }),
  (n, t) => ({ title: 'Progress > perfection', body: `${n} task${n > 1 ? 's' : ''} left. Even 15 focused minutes on "${t}" moves the ring.` })
];

function dataFile() {
  return path.join(app.getPath('userData'), 'progress-tracker-data.json');
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 980,
    minHeight: 680,
    backgroundColor: '#cfd6ee',
    title: 'Progress Tracker',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      win.hide();
    }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

function createTray() {
  try {
    const img = nativeImage.createFromPath(path.join(__dirname, 'build', 'icon.png')).resize({ width: 24, height: 24 });
    tray = new Tray(img);
    tray.setToolTip('Progress Tracker — Ali');
    const menu = Menu.buildFromTemplate([
      { label: 'Open Progress Tracker', click: () => { if (win) { win.show(); win.focus(); } } },
      { type: 'separator' },
      { label: 'Quit', click: () => { app.isQuitting = true; app.quit(); } }
    ]);
    tray.setContextMenu(menu);
    tray.on('click', () => { if (win) { win.isVisible() ? win.hide() : (win.show(), win.focus()); } });
  } catch (err) {
    console.log('Tray unavailable:', err.message);
  }
}

function maybeRemind() {
  if (!reminderState.enabled) return;
  const now = new Date();
  const hour = now.getHours() + now.getMinutes() / 60;
  if (hour < 9 || hour > 21.5) return; // quiet hours 21:30–09:00
  const list = reminderState.incomplete || [];
  if (!list.length) return;
  if (!Notification.isSupported()) return;
  const msg = TEASES[reminderIndex % TEASES.length](list.length, list[0]);
  reminderIndex++;
  const n = new Notification({ title: msg.title, body: msg.body, icon: path.join(__dirname, 'build', 'icon.png') });
  n.on('click', () => { if (win) { win.show(); win.focus(); } });
  n.show();
}

function autostartDesktopPath() {
  return path.join(os.homedir(), '.config', 'autostart', 'progress-tracker.desktop');
}

function setAutostart(enabled) {
  // Electron login-item API (best effort) + a real freedesktop autostart entry for Ubuntu/Debian.
  try { app.setLoginItemSettings({ openAtLogin: !!enabled }); } catch (e) { /* ignore */ }
  const file = autostartDesktopPath();
  try {
    if (enabled) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const exe = process.env.APPIMAGE || process.execPath;
      const content = [
        '[Desktop Entry]',
        'Type=Application',
        'Name=Progress Tracker',
        'Comment=Ali personal progress tracker',
        `Exec="${exe}"`,
        'Terminal=false',
        'X-GNOME-Autostart-enabled=true',
        ''
      ].join('\n');
      fs.writeFileSync(file, content, 'utf8');
    } else if (fs.existsSync(file)) {
      fs.unlinkSync(file);
    }
    return true;
  } catch (err) {
    console.log('Autostart failed:', err.message);
    return false;
  }
}

// ---- Muse link -------------------------------------------------------------
// A tiny HTTP API so Muse (on Ali's Tailscale network) can connect to the
// running app directly: read today's progress and send coach notifications.
// Bound ONLY to localhost and the Tailscale interface (100.64.0.0/10) —
// never to the LAN or the public internet.
const LINK_PORT = 17321;

function linkHandler(req, res) {
  const send = (code, obj) => {
    const body = JSON.stringify(obj);
    res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
    res.end(body);
  };
  const url = (req.url || '/').split('?')[0];
  if (req.method === 'GET' && url === '/') {
    return send(200, {
      app: 'progress-tracker',
      status: 'running',
      time: new Date().toISOString(),
      incompleteToday: reminderState.incomplete || [],
      remindersEnabled: !!reminderState.enabled
    });
  }
  if (req.method === 'GET' && url === '/api/progress') {
    try {
      const f = dataFile();
      const data = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
      return send(200, { ok: true, data });
    } catch (e) {
      return send(500, { ok: false, error: e.message });
    }
  }
  if (req.method === 'POST' && (url === '/api/notify' || url === '/api/show')) {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; if (raw.length > 8192) req.destroy(); });
    req.on('end', () => {
      let payload = {};
      try { payload = raw ? JSON.parse(raw) : {}; } catch (e) { /* ignore */ }
      if (url === '/api/show') {
        if (win) { win.show(); win.focus(); }
        return send(200, { ok: true, shown: !!win });
      }
      if (!Notification.isSupported()) return send(200, { ok: false, error: 'notifications not supported' });
      const n = new Notification({
        title: String(payload.title || 'Ali Coach').slice(0, 120),
        body: String(payload.body || '').slice(0, 300),
        icon: path.join(__dirname, 'build', 'icon.png')
      });
      n.on('click', () => { if (win) { win.show(); win.focus(); } });
      n.show();
      return send(200, { ok: true, notified: true });
    });
    return;
  }
  return send(404, { ok: false, error: 'not found', routes: ['GET /', 'GET /api/progress', 'POST /api/notify', 'POST /api/show'] });
}

function startLinkServer() {
  const hosts = ['127.0.0.1'];
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const iface of ifaces || []) {
      if (iface.family !== 'IPv4' || iface.internal) continue;
      const [a, b] = iface.address.split('.').map(Number);
      if (a === 100 && b >= 64 && b <= 127) hosts.push(iface.address); // Tailscale CGNAT range
    }
  }
  for (const host of hosts) {
    const server = http.createServer(linkHandler);
    server.on('error', (e) => console.log(`Muse link on ${host}:${LINK_PORT} failed:`, e.message));
    server.listen(LINK_PORT, host, () => console.log(`Muse link listening on http://${host}:${LINK_PORT}`));
  }
}

app.whenReady().then(() => {
  createWindow();
  createTray();
  startLinkServer();
  reminderTimer = setInterval(maybeRemind, 30 * 60 * 1000);
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else if (win) win.show();
  });
});

app.on('before-quit', () => { app.isQuitting = true; });
app.on('window-all-closed', () => {
  // Keep running in tray for reminders on Linux; quit only via tray/menu.
  if (process.platform === 'darwin') app.quit();
});

ipcMain.handle('data:load', () => {
  try {
    const f = dataFile();
    if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8');
  } catch (e) { console.log('load failed', e.message); }
  return null;
});

ipcMain.handle('data:save', (_e, json) => {
  try {
    const f = dataFile();
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const tmp = f + '.tmp';
    fs.writeFileSync(tmp, String(json), 'utf8');
    fs.renameSync(tmp, f);
    return true;
  } catch (e) {
    console.log('save failed', e.message);
    return false;
  }
});

ipcMain.on('reminder:update', (_e, state) => {
  if (state && typeof state === 'object') reminderState = state;
});

ipcMain.handle('autostart:set', (_e, enabled) => setAutostart(enabled));
ipcMain.handle('autostart:get', () => fs.existsSync(autostartDesktopPath()));
ipcMain.handle('notify:test', () => {
  if (Notification.isSupported()) {
    new Notification({ title: 'Progress Tracker', body: 'Notifications are working, Ali. Now go earn that checkmark ✅' }).show();
    return true;
  }
  return false;
});
