function fmtDur(m){m=Math.max(0,Math.round(m||0));const h=Math.floor(m/60),mm=m%60;if(!h)return mm+(mm===1?' min':' mins');if(!mm)return h+(h===1?' hour':' hours');return h+(h===1?' hour ':' hours ')+mm+(mm===1?' min':' mins');}
const { app, BrowserWindow, ipcMain, Notification, Tray, Menu, nativeImage, shell, screen, nativeTheme, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const https = require('https');
// Display name is Markbook; keep the original data folder so history is preserved.
try { app.setPath('userData', path.join(os.homedir(), '.config', 'progress-tracker')); } catch (e) {}

// Linux: the Chromium SUID sandbox helper needs root ownership + mode 4755,
// which a plain `npm install` clone doesn't have — Electron then aborts with
// "The SUID sandbox helper binary was found, but is not configured correctly".
// This is a local, offline, single-user app loading only its own files, so
// run without the SUID sandbox instead of asking the user to chown binaries.
if (process.platform === 'linux') app.commandLine.appendSwitch('no-sandbox');

let win = null;
let widgetWin = null;
let bigWidgetWin = null;
let avatarWin = null;
let appQuitting = false;
const WIDGET_ONLY = process.argv.includes('--widget-only');
if (WIDGET_ONLY) { try { app.setName('Markbook Widget'); } catch (e) {} }
let currentActivity = null;
let tray = null;
let reminderTimer = null;
let reminderState = { incomplete: [], enabled: true };
let reminderIndex = 0;

const TEASES = [
  (n, t) => ({ title: 'Ali, your future self is watching ', body: `${n} task${n > 1 ? 's' : ''} still open today. Start with: ${t}` }),
  (n, t) => ({ title: 'Momentum check ', body: `Don't break the chain. ${n} left today — "${t}" takes less time than scrolling.` }),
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
    title: 'Markbook',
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
    tray.setToolTip('Markbook — Ali');
    const menu = Menu.buildFromTemplate([
      { label: 'Open Markbook', click: () => { if (win) { win.show(); win.focus(); } } },
      { label: 'Mini focus widget', click: () => openWidget() },
      { label: 'Show / hide desktop widget', click: async () => { if (!widgetProcessAlive()) { saveWidgetState({ hidden: false }); ensureWidgetProcess(); } else { const r = await widgetControl('toggle'); if (r) saveWidgetState({ hidden: !r.visible }); } } },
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
      const exe = process.env.APPIMAGE
        ? '"' + process.env.APPIMAGE + '"'
        : '"' + path.join(__dirname, 'node_modules', '.bin', 'electron') + '" "' + __dirname + '" --no-sandbox';
      const content = [
        '[Desktop Entry]',
        'Type=Application',
        'Name=Markbook',
        'Comment=Ali personal progress tracker',
        `Exec=${exe}`,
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

// ---- mini focus widget ------------------------------------------------------
function openWidget() {
  if (widgetWin && !widgetWin.isDestroyed()) { widgetWin.show(); widgetWin.focus(); return true; }
  widgetWin = new BrowserWindow({
    width: 300, height: 280, alwaysOnTop: true, resizable: false,
    title: 'Focus Widget', autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true
    }
  });
  widgetWin.loadFile(path.join(__dirname, 'renderer', 'widget.html'));
  widgetWin.on('closed', () => { widgetWin = null; });
  return true;
}
ipcMain.handle('widget:open', () => openWidget());
ipcMain.handle('widget:focus', (_e, minutes) => askRenderer('focus', { minutes }));

// ---- big desktop widget -----------------------------------------------------
// Phone-style home-screen widget for the desktop: today tasks with one-tap
// complete, momentum/streak, Right Now activity, focus timer, coach line.
// Draggable, resizable, themes/opacity/sections customizable in the widget;
// size + position + prefs persist in userData.
const WIDGET_SIZES = { s: [340, 430], square: [430, 430], wide: [640, 430], m: [420, 580], l: [540, 700] };
function widgetStateFile() { return path.join(app.getPath('userData'), 'big-widget-state.json'); }
function loadWidgetState() {
  try { return JSON.parse(fs.readFileSync(widgetStateFile(), 'utf8')); } catch (e) { return {}; }
}
function saveWidgetState(patch) {
  try {
    const next = Object.assign(loadWidgetState(), patch);
    fs.mkdirSync(path.dirname(widgetStateFile()), { recursive: true });
    fs.writeFileSync(widgetStateFile(), JSON.stringify(next), 'utf8');
    return next;
  } catch (e) { return {}; }
}
function openAvatar() { return false; // avatar permanently removed

  if (avatarWin && !avatarWin.isDestroyed()) { avatarWin.show(); return true; }
  const { screen } = require('electron');
  const area = screen.getPrimaryDisplay().workArea;
  const scale = loadWidgetState().petScale || 1;
  const w = Math.round(250 * scale); const h = Math.round(300 * scale);
  avatarWin = new BrowserWindow({
    width: w, height: h, x: area.x + area.width - w - 16, y: area.y + area.height - h - 16,
    frame: false, transparent: true, resizable: false, movable: true,
    alwaysOnTop: true, skipTaskbar: true, hasShadow: false, title: 'Markbook Avatar',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  avatarWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false });
  avatarWin.loadFile(path.join(__dirname, 'renderer', 'avatar.html'));
  avatarWin.on('close', (e) => { if (!appQuitting) { e.preventDefault(); avatarWin.hide(); } });
  return true;
}
// ---- pet home: room wallpaper, icon shelves, fetch ----
function roomStoreDir() {
  const dir = path.join(app.getPath('home'), '.local/share/markbook-room');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
function desktopDir() { return path.join(app.getPath('home'), 'Desktop'); }
function findIconFile(name, dirs) {
  const q = String(name || '').toLowerCase().replace(/ icon$/, '').trim();
  for (const dir of dirs) {
    try {
      const files = fs.readdirSync(dir).filter((f) => f.toLowerCase().includes(q));
      if (files.length) return path.join(dir, files[0]);
    } catch (e) {}
  }
  return null;
}
function animatePetFetch(done) {
  if (!avatarWin || avatarWin.isDestroyed()) { done(); return; }
  const { screen } = require('electron');
  const area = screen.getPrimaryDisplay().workArea;
  const start = avatarWin.getBounds();
  const doorX = area.x + Math.round(area.width * 0.42);
  const steps = 26;
  let i = 0;
  try { avatarWin.webContents.send('pet:fetching', true); } catch (e) {}
  const hop = setInterval(() => {
    i++;
    const t = i / steps;
    const x = Math.round(start.x + (doorX - start.x) * t);
    const y = start.y - Math.round(Math.abs(Math.sin(t * Math.PI * 6)) * 26);
    avatarWin.setBounds({ x, y, width: start.width, height: start.height });
    if (i >= steps) {
      clearInterval(hop);
      setTimeout(() => {
        let j = 0;
        const back = setInterval(() => {
          j++;
          const t2 = j / steps;
          const x2 = Math.round(doorX + (start.x - doorX) * t2);
          const y2 = start.y - Math.round(Math.abs(Math.sin(t2 * Math.PI * 6)) * 26);
          avatarWin.setBounds({ x: x2, y: y2, width: start.width, height: start.height });
          if (j >= steps) {
            clearInterval(back);
            try { avatarWin.webContents.send('pet:fetching', false); } catch (e) {}
            done();
          }
        }, 45);
      }, 900);
    }
  }, 45);
}
function setPetSize(scale) {
  const st = loadWidgetState();
  st.petScale = Math.max(0.6, Math.min(2.2, scale));
  saveWidgetState(st);
  if (avatarWin && !avatarWin.isDestroyed()) {
    const b = avatarWin.getBounds();
    const w = Math.round(250 * st.petScale); const h = Math.round(300 * st.petScale);
    avatarWin.setBounds({ x: b.x + b.width - w, y: b.y + b.height - h, width: w, height: h });
  }
  return st.petScale;
}
ipcMain.handle('app:pet-home', async () => {
  try {
    const src = path.join(__dirname, 'assets', 'pet-room.webp');
    const dest = path.join(app.getPath('home'), 'Pictures', 'markbook-pet-room.webp');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
    const { exec } = require('child_process');
    await new Promise((resolve) => exec(
      'gsettings set org.gnome.desktop.background picture-uri "file://' + dest + '" && ' +
      'gsettings set org.gnome.desktop.background picture-uri-dark "file://' + dest + '" && ' +
      'gsettings set org.gnome.desktop.background picture-options "zoom"',
      () => resolve()));
    return { ok: true, note: 'Wallpaper is now the pet room. Shelves are ready for your icons.' };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('app:store-icons', () => {
  try {
    const store = roomStoreDir();
    const files = fs.readdirSync(desktopDir()).filter((f) => !f.startsWith('.'));
    files.forEach((f) => fs.renameSync(path.join(desktopDir(), f), path.join(store, f)));
    return { ok: true, note: files.length + ' icon(s) stored in the pet room. Ask the pet to bring any back by name.' };
  } catch (e) { return { ok: false, error: e.message }; }
});
// ---- pet routines: morning wake, night checklist, dance to music ----
let petRoutineDone = {};
function petSay(text, speak) {
  return; // avatar removed permanently: never interrupt Ali
  try { avatarWin.webContents.send('pet:say', text); } catch (e) {}
  if (speak) {
    const { spawn } = require('child_process');
    const child = spawn('espeak-ng', ['-v', 'en', '-s', '165', String(text).replace(/["`$\\]/g, '').slice(0, 300)], { stdio: 'ignore' });
    child.on('error', () => {
      const c2 = spawn('spd-say', [String(text).slice(0, 300)], { stdio: 'ignore' });
      c2.on('error', () => {}); c2.unref();
    });
    child.unref();
  }
}
async function petRoutines() {
  const now = new Date();
  const key = now.toDateString();
  const mins = now.getHours() * 60 + now.getMinutes();
  if (mins >= 9 * 60 && mins < 9 * 60 + 5 && petRoutineDone.morning !== key) {
    petRoutineDone.morning = key;
    const summary = await askRenderer('summary', {});
    const open = (summary && summary.openToday) || [];
    petSay('Good morning Ali. I am awake. Today: ' + (open.length ? open.join(', ') : 'no tasks yet') +
      '. Streak ' + ((summary && summary.streak) || 0) + ' days. Let us make it a strong day.', true);
  }
  if (mins >= 21 * 60 && mins < 21 * 60 + 5 && petRoutineDone.night !== key) {
    petRoutineDone.night = key;
    const summary = await askRenderer('summary', {});
    const open = (summary && summary.openToday) || [];
    if (open.length) {
      petSay('Night checklist, Ali. Still remaining: ' + open.join(', ') +
        '. Complete them now, or tell me to skip with a reason. I will wait here.', true);
    } else {
      petSay('Night checklist complete. Everything done today. Momentum ' +
        ((summary && summary.momentum) || 0) + '. Sleep well, champion.', true);
    }
  }
}
function petMusicCheck() {
  const { exec } = require('child_process');
  exec('pactl list sink-inputs 2>/dev/null | grep -E "State:|application.name" | head -20', (err, stdout) => {
    const out = String(stdout || '');
    const playing = /State: RUNNING/.test(out) && /(chrome|chromium|spotify|firefox)/i.test(out);
    try { if (avatarWin && !avatarWin.isDestroyed()) avatarWin.webContents.send('pet:dance', playing); } catch (e) {}
  });
}
// ---- pet knows its home: rooms mapped to screen positions ----
const PET_ROOMS = {
  kitchen:  { x: 0.08, y: 0.58, depth: 0.78, label: 'Kitchen' },
  living:   { x: 0.40, y: 0.72, depth: 1.0, label: 'Living room rug' },
  study:    { x: 0.70, y: 0.34, depth: 0.62, label: 'Study desk' },
  bedroom:  { x: 0.82, y: 0.60, depth: 0.8, label: 'Bedroom' },
  shelves:  { x: 0.15, y: 0.34, depth: 0.62, label: 'Icon shelves' },
  door:     { x: 0.52, y: 0.60, depth: 0.82, label: 'Front door' }
};
let petRoom = 'living';
function petGoTo(room, announce) {
  if (!PET_ROOMS[room] || !avatarWin || avatarWin.isDestroyed()) return;
  petRoom = room;
  const { screen } = require('electron');
  const area = screen.getPrimaryDisplay().workArea;
  const start = avatarWin.getBounds();
  const baseScale = loadWidgetState().petScale || 1;
  const depth = PET_ROOMS[room].depth || 1;
  const targetW = Math.round(250 * baseScale * depth);
  const targetH = Math.round(300 * baseScale * depth);
  const targetX = area.x + Math.round(area.width * PET_ROOMS[room].x);
  const targetY = area.y + Math.round(area.height * PET_ROOMS[room].y);
  const steps = 30;
  let i = 0;
  try { avatarWin.webContents.send('pet:fetching', true); } catch (e) {}
  const hop = setInterval(() => {
    i++;
    const t = i / steps;
    const x = Math.round(start.x + (targetX - start.x) * t);
    // walk along the floor: small steps, feet stay near the floor line
    const y = Math.round(start.y + (targetY - start.y) * t) - Math.round(Math.abs(Math.sin(t * Math.PI * 10)) * 7);
    const w = Math.round(start.width + (targetW - start.width) * t);
    const h = Math.round(start.height + (targetH - start.height) * t);
    avatarWin.setBounds({ x, y, width: w, height: h });
    if (i >= steps) {
      clearInterval(hop);
      try { avatarWin.webContents.send('pet:fetching', false); } catch (e) {}
      try { avatarWin.webContents.send('pet:activity', room); } catch (e) {}
      if (announce) petSay('I am in the ' + PET_ROOMS[room].label + '.', false);
    }
  }, 45);
}
function petRoomByContext() {
  const h = new Date().getHours();
  const act = currentActivity || {};
  if (h >= 23 || h < 7) return 'bedroom';
  if (h >= 7 && h < 10) return 'kitchen';
  if (['Coding', 'Study', 'German', 'Writing'].includes(act.category)) return 'study';
  if (act.category === 'YouTube' || act.category === 'Social Media') return 'living';
  if (h >= 21) return 'bedroom';
  return 'living';
}
// ---- pet arranges desktop icons on its shelves itself ----
async function petArrangeIcons() {
  const { screen } = require('electron');
  const area = screen.getPrimaryDisplay().workArea;
  try {
    fs.readdirSync(roomStoreDir()).forEach((f) => {
      try { fs.renameSync(path.join(roomStoreDir(), f), path.join(desktopDir(), f)); } catch (e) {}
    });
  } catch (e) {}
  let files = [];
  try { files = fs.readdirSync(desktopDir()).filter((f) => !f.startsWith('.')); } catch (e) {}
  if (!files.length) {
    petSay('No icons anywhere, Ali. Desktop and room are both empty.', true);
    return { ok: false, reply: 'No icons anywhere to arrange.' };
  }
  const { exec } = require('child_process');
  const shelfX = [0.05, 0.13, 0.21];
  let placed = 0;
  for (let i = 0; i < files.length; i++) {
    const col = i % shelfX.length;
    const row = Math.floor(i / shelfX.length);
    const x = Math.round(area.width * shelfX[col]);
    const y = Math.round(area.height * (0.14 + row * 0.13));
    const file = path.join(desktopDir(), files[i]);
    await new Promise((resolve) => exec(
      'gio set "' + file.replace(/"/g, '') + '" metadata::nautilus-icon-position "' + x + ',' + y + '"',
      () => resolve()));
    placed++;
    if (avatarWin && !avatarWin.isDestroyed()) {
      const b = avatarWin.getBounds();
      avatarWin.setBounds({ x: area.x + x - 40, y: area.y + y + 30, width: b.width, height: b.height });
      try { avatarWin.webContents.send('pet:say', 'Placing ' + files[i].replace(/\.desktop$/, '') + ' on the shelf…'); } catch (e) {}
      await new Promise((r) => setTimeout(r, 650));
    }
  }
  petGoTo('living', false);
  petSay('Done. ' + placed + ' icons arranged on my shelves. My home, my rules.', true);
  return { ok: true, reply: 'Arranged ' + placed + ' icons on the shelves.' };
}
ipcMain.handle('app:arrange-icons', () => petArrangeIcons());
function lowerWidget() {
  if (!bigWidgetWin || bigWidgetWin.isDestroyed()) return;
  // Ask the window manager to keep the widget in the BELOW layer:
  // just above the wallpaper, under every normal window.
  run('xdotool', ['search', '--name', 'Markbook Widget', 'windowlower']);
  run('xprop', ['-name', 'Markbook Widget', '-f', '_NET_WM_STATE', '32a', '-set', '_NET_WM_STATE', '_NET_WM_STATE_BELOW,_NET_WM_STATE_STICKY']);
}
function openBigWidget() {
  if (bigWidgetWin && !bigWidgetWin.isDestroyed()) { bigWidgetWin.show(); return true; }
  const st = loadWidgetState();
  const prefs = st.prefs || {};
  // Fixed on the desktop like a phone home-screen widget, but still clickable:
  // a normal frameless window (desktop-type windows swallow clicks on GNOME),
  // locked in place, behind other windows, on every workspace.
  const locked = prefs.lock !== false && prefs.pin !== false;
  const [w, h] = WIDGET_SIZES[prefs.size] || WIDGET_SIZES.m;
  const width = st.width || w, height = st.height || h;
  let x = st.x, y = st.y;
  if (x === undefined || y === undefined) {
    const area = screen.getPrimaryDisplay().workArea;
    x = area.x + area.width - width - 24;
    y = area.y + 24;
  }
  bigWidgetWin = new BrowserWindow({
    width, height, x, y,
    minWidth: 300, minHeight: 300,
    alwaysOnTop: false,
    transparent: true, frame: false,
    resizable: !locked, movable: !locked, focusable: !locked,
    skipTaskbar: true,
    title: 'Markbook Widget', autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true
    }
  });
  try { bigWidgetWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false }); } catch (e) {}
  bigWidgetWin.loadFile(path.join(__dirname, 'renderer', 'big-widget.html'));
  const remember = () => {
    if (!bigWidgetWin || bigWidgetWin.isDestroyed()) return;
    const b = bigWidgetWin.getBounds();
    saveWidgetState({ x: b.x, y: b.y, width: b.width, height: b.height });
  };
  bigWidgetWin.on('focus', () => setTimeout(lowerWidget, 60));
  bigWidgetWin.on('show', () => setTimeout(lowerWidget, 120));
  bigWidgetWin.on('moved', remember);
  bigWidgetWin.on('resized', remember);
  bigWidgetWin.on('close', (e) => { if (!appQuitting) e.preventDefault(); });
  bigWidgetWin.on('closed', () => { bigWidgetWin = null; });
  return true;
}
async function handleVoiceCommand(rawText) {
  const parts = String(rawText || '').split(/\b(?:and then|then|after that)\b/i).map((x) => x.trim()).filter(Boolean);
  if (parts.length > 1) {
    const replies = [];
    for (const part of parts) {
      const r = await handleVoiceCommand(part);
      replies.push(r.reply);
    }
    return { ok: true, reply: replies.join(' ') };
  }
  const text = String(rawText || '').trim();
  let t = text.toLowerCase().replace(/[.!?]+$/, '');
  t = t.replace(/^(hey |ok |okay )?(markbook|mark book)[, ]+/, '')
       .replace(/^(please |can you |could you |would you )/, '')
       .replace(/\bplease\b/g, '')
       .replace(/\bmark book\b/g, 'markbook')
       .replace(/\bchrome browser\b/g, 'chrome')
       .replace(/\bvs ?code\b/g, 'vs code')
       .replace(/\byou tube\b/g, 'youtube')
       .replace(/\bgit hub\b/g, 'github')
       .replace(/\bduo lingo\b/g, 'duolingo')
       .replace(/\bdo and do\b|\bdu and du\b/g, 'du und du')
       .replace(/\s+/g, ' ').trim();
  if (!text) return { ok: false, reply: 'I did not hear anything.' };
  const summary = await askRenderer('summary', {});
  const open = (summary && summary.openToday) || [];
  const urgent = (summary && summary.urgent) || [];
  let m;
  if (/^(what('s| is) (urgent|due)|urgent|deadlines?)$/.test(t) || t.includes('what is urgent') || t.includes("what's urgent")) {
    if (!urgent.length) return { ok: true, reply: 'Nothing urgent. No deadlines coming up.' };
    return { ok: true, reply: 'Urgent: ' + urgent.map((u) => u.title + ', due ' + u.due).join('. ') + '.' };
  }
  if (/how am i doing|how is my day|my progress|status report/.test(t)) {
    return { ok: true, reply: 'Today ' + summary.daily.done + ' of ' + summary.daily.total + ' done. Momentum ' +
      summary.momentum + ', streak ' + summary.streak + ' days. ' +
      (open.length ? 'Still open: ' + open.join(', ') + '.' : 'Everything is done. Strong day.') };
  }
  if (/what (do i|should i) (have to do|do)|my tasks|to do list|todo/.test(t) ||
      (t.includes('what') && (t.includes('today') || t.includes('left') || t.includes('open')))) {
    return { ok: true, reply: open.length
      ? 'Still open today: ' + open.join(', ') + '. Momentum ' + summary.momentum + ', streak ' + summary.streak + ' days.'
      : 'Everything for today is done. Momentum ' + summary.momentum + '.' };
  }
  if ((m = t.match(/^(?:mark |tick off |tick |complete |finish |done with |i did |i finished |i completed |i have done |i have finished )(.+?)(?: done| complete| finished)?$/)) ||
      (m = t.match(/^(.+?) (?:is )?done$/))) {
    m[1] = m[1].replace(/^(my|the) /, '').replace(/ (lesson|session|practice|game|video)$/, '');
    const r = await askRenderer('complete', { task: m[1].trim(), via: 'voice' });
    return r && r.ok
      ? { ok: true, reply: 'Done. ' + (r.completed || m[1]) + ' ticked off. ' + ((r.summary && r.summary.openToday.length) ? r.summary.openToday.length + ' left today.' : 'Perfect day.') }
      : { ok: false, reply: 'I could not find a task matching ' + m[1] + '.' };
  }
  if ((m = t.match(/^remind me to (.+)$/))) t = 'add task ' + m[1];
  if ((m = t.match(/^(?:add|create|new) (?:a )?(?:task )?(?:called )?(.+)$/))) {
    let title = m[1].trim();
    let level = 'daily';
    if (/\bweekly\b/.test(title)) { level = 'weekly'; title = title.replace(/\bweekly\b/, '').trim(); }
    if (/\bmonthly\b/.test(title)) { level = 'monthly'; title = title.replace(/\bmonthly\b/, '').trim(); }
    title = title.replace(/^(daily|task)\s+/, '');
    let due = null;
    const dayMs = 86400000;
    const fmt = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    if (/\btomorrow\b/.test(title)) { due = fmt(new Date(Date.now() + dayMs)); title = title.replace(/\btomorrow\b/, '').trim(); }
    else if (/\btoday\b/.test(title)) { due = fmt(new Date()); title = title.replace(/\btoday\b/, '').trim(); }
    const inDays = title.match(/in (\d+) days?/);
    if (inDays) { due = fmt(new Date(Date.now() + Number(inDays[1]) * dayMs)); title = title.replace(inDays[0], '').trim(); }
    const r = await askRenderer('add-task', { title, level, due, via: 'voice' });
    return r && r.ok ? { ok: true, reply: 'Added ' + level + ' task: ' + title + (due ? ', due ' + due : '') + '.' }
      : { ok: false, reply: 'I could not add that task.' };
  }
  if ((m = t.match(/^skip (.+?)(?: because (.+))?$/))) {
    const r = await askRenderer('skip', { task: m[1].trim(), reason: (m[2] || 'Skipped by voice').trim(), via: 'voice' });
    return r && r.ok ? { ok: true, reply: 'Skipped ' + m[1] + '. Reason noted.' }
      : { ok: false, reply: 'I could not skip ' + m[1] + '.' };
  }
  if ((m = text.match(/^(?:journal|note|diary)[: ]+(.+)$/i))) {
    const r = await askRenderer('journal-set', { text: m[1].trim() });
    return r && r.ok ? { ok: true, reply: 'Journal saved for today.' } : { ok: false, reply: 'Journal failed.' };
  }
  if ((m = t.match(/^(?:bring back|bring|fetch|get me|give me)(?: the)? (.+?)(?: icon)?$/)) && !/^(me|back)$/.test(m[1])) {
    const name = m[1].trim();
    const stored = findIconFile(name, [roomStoreDir()]);
    const onDesktop = findIconFile(name, [desktopDir()]);
    const inApps = findIconFile(name, [path.join(app.getPath('home'), '.local/share/applications'), '/usr/share/applications']);
    const found = stored || onDesktop || inApps;
    if (!found) return { ok: false, reply: 'I looked in the room and on the shelves. No ' + name + ' icon found.' };
    animatePetFetch(() => {
      try {
        if (stored) fs.renameSync(stored, path.join(desktopDir(), path.basename(stored)));
      } catch (e) {}
      const { spawn } = require('child_process');
      const child = spawn('gtk-launch', [path.basename(found).replace(/\.desktop$/, '')], { detached: true, stdio: 'ignore' });
      child.on('error', () => {});
      child.unref();
    });
    return { ok: true, reply: 'Going into the room to fetch ' + name + ' for you.' };
  }
  if ((m = t.match(/^store(?: the)? (.+?)(?: icon)?(?: in the room)?$/))) {
    const f = findIconFile(m[1].trim(), [desktopDir()]);
    if (!f) return { ok: false, reply: 'No ' + m[1] + ' icon on the desktop to store.' };
    try { fs.renameSync(f, path.join(roomStoreDir(), path.basename(f))); } catch (e) { return { ok: false, reply: e.message }; }
    return { ok: true, reply: 'Stored ' + m[1] + ' in the room. Ask me to bring it back anytime.' };
  }
  if (/make (the )?pet (bigger|larger)|pet bigger|grow/.test(t)) {
    const cur = loadWidgetState().petScale || 1;
    if (WIDGET_ONLY) setPetSize(cur + 0.3); else widgetControl('pet-bigger');
    return { ok: true, reply: 'Growing bigger.' };
  }
  if (/make (the )?pet smaller|pet smaller|shrink/.test(t)) {
    const cur = loadWidgetState().petScale || 1;
    if (WIDGET_ONLY) setPetSize(cur - 0.3); else widgetControl('pet-smaller');
    return { ok: true, reply: 'Shrinking down.' };
  }
  if ((m = t.match(/^(?:delete|trash|throw away|remove)(?: the)? (?:folder |file )?(.+)$/))) {
    const name = m[1].trim();
    const home = app.getPath('home');
    const searchDirs = [desktopDir(), path.join(home, 'Downloads'), path.join(home, 'Documents'), home];
    let target = null;
    for (const dir of searchDirs) {
      try {
        const hit = fs.readdirSync(dir).find((f) => f.toLowerCase() === name || f.toLowerCase().includes(name));
        if (hit) { target = path.join(dir, hit); break; }
      } catch (e) {}
    }
    if (!target) return { ok: false, reply: 'I cannot find ' + name + ' on the desktop, Downloads, Documents or home. Tell me where it lives.' };
    const base = path.basename(target);
    try { if (avatarWin && !avatarWin.isDestroyed()) avatarWin.webContents.send('pet:carry', true); } catch (e) {}
    widgetControl('pet-carry-on');
    animatePetFetch(() => {
      const { spawn } = require('child_process');
      const child = spawn('gio', ['trash', target], { stdio: 'ignore' });
      child.on('error', () => {});
      child.on('close', () => {
        try { if (avatarWin && !avatarWin.isDestroyed()) avatarWin.webContents.send('pet:carry', false); } catch (e) {}
        widgetControl('pet-carry-off');
      });
      child.unref();
    });
    return { ok: true, reply: 'Carrying ' + base + ' to the trash on my back. It is heavy. You can restore it from Trash anytime.' };
  }
  if (/arrange (the )?icons|set (the )?icons|organize (the )?(desktop|icons)|tidy/.test(t)) {
    if (WIDGET_ONLY) { petArrangeIcons(); return { ok: true, reply: 'Arranging my home. Watch me place every icon on its shelf.' }; }
    widgetControl('arrange-icons');
    return { ok: true, reply: 'Arranging my home. Watch me place every icon on its shelf.' };
  }
  if (/where are you/.test(t)) {
    return { ok: true, reply: 'I am in the ' + (PET_ROOMS[petRoom] ? PET_ROOMS[petRoom].label : 'living room') + ' of my home.' };
  }
  if ((m = t.match(/^(?:go to|go in)(?: the)? (kitchen|living room|study|bedroom|shelves|door)$/))) {
    const room = m[1].replace('living room', 'living').replace('study', 'study');
    if (WIDGET_ONLY) petGoTo(room, true); else widgetControl('pet-room-' + room);
    return { ok: true, reply: 'Going to the ' + m[1] + '.' };
  }
  if (/tell (me )?a joke|make me laugh/.test(t)) {
    const jokes = [
      'Why did the developer go broke? He used up all his cache.',
      'I told my computer I needed a break. Now it will not stop sending me KitKat ads.',
      'Why do programmers prefer dark mode? Because light attracts bugs.',
      'German grammar walked into a bar. The bartender said: der, die, das - pick one already.',
      'My streak and I have a relationship. It is complicated, but we meet daily.'
    ];
    return { ok: true, reply: jokes[Math.floor(Math.random() * jokes.length)] };
  }
  if (/do a trick|spin|jump/.test(t)) {
    const kind = t.includes('jump') ? 'jump' : 'spin';
    try { if (avatarWin && !avatarWin.isDestroyed()) avatarWin.webContents.send('pet:trick', kind); } catch (e) {}
    widgetControl('pet-trick-' + kind);
    return { ok: true, reply: kind === 'jump' ? 'Watch me jump.' : 'Spinning. Dizzy now.' };
  }
  if (/feed (the )?pet|give.*treat|good (boy|pet)/.test(t)) {
    try { if (avatarWin && !avatarWin.isDestroyed()) avatarWin.webContents.send('pet:trick', 'jump'); } catch (e) {}
    return { ok: true, reply: 'Yum. Treat accepted. Energy plus ten. Now back to your tasks, Ali.' };
  }
  if (/compliment|motivate me|i am tired|i feel lazy/.test(t)) {
    return { ok: true, reply: 'Ali, listen. You built channels, apps and deadlines from nothing. Tired is allowed. Quitting is not. One small task now, then rest.' };
  }
  if (t.includes('show avatar') || t.includes('wake up')) { widgetControl('avatar-show'); if (WIDGET_ONLY) openAvatar(); return { ok: true, reply: 'I am here. Click me and talk.' }; }
  if (t.includes('hide avatar') || t.includes('go to sleep')) { widgetControl('avatar-hide'); return { ok: true, reply: 'Sleeping. Say wake up when you need me.' }; }
  if (t.includes('show widget') || t.includes('open widget')) { saveWidgetState({ hidden: false }); ensureWidgetProcess(); return { ok: true, reply: 'Widget is on your desktop.' }; }
  if (t.includes('hide widget')) { saveWidgetState({ hidden: true }); widgetControl('hide'); return { ok: true, reply: 'Widget hidden. Ask me to show it, or use the app.' }; }
  // "open terminal and run git pull" / "run command ls" / "in terminal run npm start"
  const runMatch = t.match(/^(?:open terminal and |in (?:the )?terminal )?(?:run|execute)(?: command)? (.+)$/);
  if (runMatch) {
    const cmd = runMatch[1].trim();
    if (/(rm\s+-rf\s+\/|mkfs|dd\s+if=|shutdown|reboot|:\(\)\s*\{)/.test(cmd)) {
      return { ok: false, reply: 'That command is destructive. I will not run it by voice.' };
    }
    const { spawn } = require('child_process');
    const child = spawn('gnome-terminal', ['--', 'bash', '-lc', cmd + '; echo; echo "[done - press Enter to close]"; read'],
      { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
    return { ok: true, reply: 'Running in terminal: ' + cmd };
  }
  const APPS = {
    chrome: ['google-chrome', 'chromium', 'chromium-browser'], browser: ['google-chrome', 'chromium'],
    firefox: ['firefox'], 'vs code': ['code'], vscode: ['code'], code: ['code'],
    terminal: ['gnome-terminal', 'kitty', 'konsole'], files: ['nautilus', 'dolphin'],
    spotify: ['spotify'], vlc: ['vlc'], calculator: ['gnome-calculator'],
    settings: ['gnome-control-center'], telegram: ['telegram-desktop'], discord: ['discord']
  };
  const SITES = {
    youtube: 'https://www.youtube.com', github: 'https://github.com', gmail: 'https://mail.google.com',
    chatgpt: 'https://chatgpt.com', claude: 'https://claude.ai', duolingo: 'https://www.duolingo.com',
    'chess.com': 'https://www.chess.com', chess: 'https://www.chess.com',
    instagram: 'https://www.instagram.com', facebook: 'https://www.facebook.com',
    'youtube studio': 'https://studio.youtube.com', 'google drive': 'https://drive.google.com',
    drive: 'https://drive.google.com', calendar: 'https://calendar.google.com',
    'du und du': 'https://www.youtube.com/channel/UCG_5juIoYxYsGVEZGHpqwcg'
  };
  const launch = (cmds) => new Promise((resolve) => {
    const { spawn } = require('child_process');
    let i = 0;
    const tryNext = () => {
      if (i >= cmds.length) return resolve(false);
      const child = spawn(cmds[i], [], { detached: true, stdio: 'ignore' });
      child.on('error', () => { i++; tryNext(); });
      child.on('spawn', () => { child.unref(); resolve(true); });
    };
    tryNext();
  });
  if ((m = t.match(/^(?:open|launch|start|run) (.+)$/))) {
    const what = m[1].trim().replace(/^(the|my) /, '');
    if (SITES[what]) { shell.openExternal(SITES[what]); return { ok: true, reply: 'Opening ' + what + '.' }; }
    if (APPS[what]) {
      const ok = await launch(APPS[what]);
      return ok ? { ok: true, reply: 'Opening ' + what + '.' }
        : { ok: false, reply: 'I could not find ' + what + ' on this laptop.' };
    }
    if (/^[a-z0-9-]+\.[a-z]{2,}(\/|$)/.test(what)) {
      shell.openExternal('https://' + what);
      return { ok: true, reply: 'Opening ' + what + '.' };
    }
    if (/(course|tutorial|lesson|lecture|video|song|music|podcast|playlist)/.test(what)) {
      shell.openExternal('https://www.youtube.com/results?search_query=' + encodeURIComponent(what));
      return { ok: true, reply: 'Opening YouTube results for ' + what + '. Tap the one you want.' };
    }
    if (what.includes('channel') || what.includes('studio')) {
      shell.openExternal('https://studio.youtube.com');
      return { ok: true, reply: 'Opening YouTube Studio.' };
    }
    // Anything else: search the web for it instead of giving up.
    shell.openExternal('https://www.google.com/search?q=' + encodeURIComponent(what));
    return { ok: true, reply: 'I do not have ' + what + ' saved, so I searched Google for it.' };
  }
  if ((m = t.match(/^(?:search|google|look up|find)(?: google| the web)?(?: for)? (.+)$/))) {
    shell.openExternal('https://www.google.com/search?q=' + encodeURIComponent(m[1]));
    return { ok: true, reply: 'Searching for ' + m[1] + '.' };
  }
  if (/^play (some )?music$/.test(t)) {
    shell.openExternal('https://www.youtube.com/results?search_query=lofi+beats');
    return { ok: true, reply: 'Opening lofi music on YouTube.' };
  }
  if ((m = t.match(/^(?:play|watch) (.+?)(?: on youtube)?$/))) {
    shell.openExternal('https://www.youtube.com/results?search_query=' + encodeURIComponent(m[1]));
    return { ok: true, reply: 'Opening YouTube results for ' + m[1] + '.' };
  }
  if (/volume up|louder/.test(t)) { run('pactl', ['set-sink-volume', '@DEFAULT_SINK@', '+10%']); return { ok: true, reply: 'Volume up.' }; }
  if (/volume down|quieter/.test(t)) { run('pactl', ['set-sink-volume', '@DEFAULT_SINK@', '-10%']); return { ok: true, reply: 'Volume down.' }; }
  if (/^(mute|unmute)/.test(t)) { run('pactl', ['set-sink-mute', '@DEFAULT_SINK@', 'toggle']); return { ok: true, reply: 'Mute toggled.' }; }
  if (t.includes('lock screen') || t === 'lock') { run('loginctl', ['lock-session']); return { ok: true, reply: 'Locking the screen.' }; }
  if (t.includes('screenshot')) { run('gnome-screenshot', []); return { ok: true, reply: 'Screenshot saved to Pictures.' }; }
  if ((m = t.match(/^close (.+)$/))) {
    const KILL = { chrome: 'chrome', firefox: 'firefox', spotify: 'spotify', vlc: 'vlc', telegram: 'telegram', discord: 'discord' };
    if (KILL[m[1].trim()]) { run('pkill', ['-f', KILL[m[1].trim()]]); return { ok: true, reply: 'Closing ' + m[1] + '.' }; }
  }
  if (t.includes('momentum') || t.includes('streak') || t.includes('score')) {
    return { ok: true, reply: 'Momentum ' + summary.momentum + ' out of 100. Streak ' + summary.streak + ' days. Today ' + summary.daily.done + ' of ' + summary.daily.total + ' done.' };
  }
  if (t.includes('next deadline') || t.includes('when is') && t.includes('due')) {
    return urgent.length
      ? { ok: true, reply: 'Next deadline: ' + urgent[0].title + ', due ' + urgent[0].due + '.' }
      : { ok: true, reply: 'No deadlines on the list.' };
  }
  if (/^(hi|hello|hey|salam|assalam)/.test(t)) {
    return { ok: true, reply: 'Salam Ali. ' + (open.length ? open.length + ' tasks open today. First: ' + open[0] + '.' : 'Today is complete. What next?') };
  }
  return { ok: false, reply: 'I heard: ' + text + '. Try: German done, add task call Ahmed, what is urgent, or journal colon your line.' };
}
// ---- direct voice: offline whisper transcription, no Chrome ----
const VOICE_MODEL_URL = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.en.bin';
function voiceModelPath() { return path.join(app.getPath('userData'), 'ggml-small.en.bin'); }
let voiceModelDownloading = null;
function ensureVoiceModel(onProgress) {
  const dest = voiceModelPath();
  try { if (fs.existsSync(dest) && fs.statSync(dest).size > 400 * 1024 * 1024) return Promise.resolve(dest); } catch (e) {}
  if (voiceModelDownloading) return voiceModelDownloading;
  voiceModelDownloading = new Promise((resolve, reject) => {
    const https = require('https');
    const tmp = dest + '.part';
    const file = fs.createWriteStream(tmp);
    const get = (url) => https.get(url, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume(); return get(res.headers.location);
      }
      if (res.statusCode !== 200) { reject(new Error('model download HTTP ' + res.statusCode)); return; }
      const total = Number(res.headers['content-length'] || 0);
      let got = 0;
      res.on('data', (c) => { got += c.length; if (onProgress && total) onProgress(Math.round((got / total) * 100)); });
      res.pipe(file);
      file.on('finish', () => file.close(() => {
        try { fs.renameSync(tmp, dest); resolve(dest); } catch (e) { reject(e); }
      }));
    }).on('error', reject);
    get(VOICE_MODEL_URL);
  }).finally(() => { voiceModelDownloading = null; });
  return voiceModelDownloading;
}
let lastVoice = null;
ipcMain.handle('voice:transcribe', async (event, wavBase64) => {
  lastVoice = { at: new Date().toISOString(), stage: 'received', wavBytes: Math.round(String(wavBase64 || '').length * 0.75) };
  try {
    lastVoice.stage = 'model';
    const model = await ensureVoiceModel((pct) => { lastVoice.modelPct = pct;
      try { event.sender.send('voice:model-progress', pct); } catch (e) {}
    });
    const wav = path.join(app.getPath('temp'), 'markbook-voice-' + Date.now() + '.wav');
    fs.writeFileSync(wav, Buffer.from(String(wavBase64 || ''), 'base64'));
    const bin = path.join(__dirname, 'voice', 'whisper-cli');
    const text = await new Promise((resolve) => {
      const { execFile } = require('child_process');
      execFile(bin, ['-m', model, '-f', wav, '-nt', '-np', '-l', 'en', '-bs', '5',
          '--prompt', 'Markbook commands: open Chrome, open YouTube, open German A1 course, open VS Code, open terminal and run git pull, German done, chess done, add task, remind me tomorrow, what is urgent, what is left today, journal, volume up, lock screen, Du und Du, Duolingo, GitHub.'], 
        { timeout: 60000 }, (err, stdout, stderr) => {
          lastVoice.whisperError = err ? String(err.message).slice(0, 300) : null;
          lastVoice.whisperStderr = String(stderr || '').slice(-300);
          resolve(String(stdout || '').trim());
        });
    });
    try { fs.unlinkSync(wav); } catch (e) {}
    lastVoice.stage = 'transcribed'; lastVoice.rawText = text.slice(0, 200);
    const clean = text.replace(/\[[^\]]*\]/g, '').replace(/\s+/g, ' ').trim();
    if (!clean) return { ok: false, text: '', reply: 'I did not catch that. Try again, a bit closer to the mic.' };
    const result = await handleVoiceCommand(clean);
    lastVoice.stage = 'done'; lastVoice.reply = result.reply;
    return { ok: result.ok, text: clean, reply: result.reply };
  } catch (e) {
    lastVoice = Object.assign(lastVoice || {}, { stage: 'failed', error: e.message });
    return { ok: false, text: '', reply: 'Voice setup failed: ' + e.message };
  }
});
ipcMain.handle('voice:speak', (_e, text, lang) => {
  const clean = String(text || '').replace(/["`$\\]/g, '').slice(0, 300);
  if (!clean) return { ok: false };
  const { spawn } = require('child_process');
  const candidates = [
    ['espeak-ng', ['-v', String(lang || '').startsWith('de') ? 'de' : 'en', '-s', '165', clean]],
    ['espeak', ['-v', String(lang || '').startsWith('de') ? 'de' : 'en', '-s', '165', clean]],
    ['spd-say', ['-r', '-10', clean]],
    ['festival', ['--tts']]
  ];
  let i = 0;
  const tryNext = () => {
    if (i >= candidates.length) return;
    const [cmd, args] = candidates[i++];
    const child = spawn(cmd, args, { stdio: cmd === 'festival' ? ['pipe', 'ignore', 'ignore'] : 'ignore' });
    child.on('error', tryNext);
    if (cmd === 'festival' && child.stdin) { child.stdin.write(clean); child.stdin.end(); }
    child.unref();
  };
  tryNext();
  return { ok: true };
});
ipcMain.handle('app:open-link', (_e, url) => {
  if (/^https?:\/\//.test(String(url || ''))) shell.openExternal(String(url));
  return { ok: true };
});
const courseSeen = new Map();
async function detectCourse(active) {
  try {
    if (!active || !active.url) return;
    const url = String(active.url);
    const title = String(active.title || '').replace(/ - YouTube$/, '').trim();
    const isYouTubeWatch = /youtube\.com\/(watch|playlist)/.test(url);
    const isCourseSite = /(udemy|coursera|edx|khanacademy|freecodecamp|codecademy|duolingo)\./.test(url);
    const courseWords = /(course|tutorial|lesson|lecture|full course|a1|a2|b1|learn|masterclass|bootcamp|playlist)/i.test(title);
    if (!(isCourseSite || (isYouTubeWatch && courseWords))) return;
    const key = url.split('&')[0];
    const seen = (courseSeen.get(key) || 0) + 1;
    courseSeen.set(key, seen);
    if (seen < 2) return; // ~40s on it: he actually started it
    courseSeen.set(key, -9999); // create once per session; renderer dedupes by link anyway
    const r = await askRenderer('add-task', {
      title: title.slice(0, 90) || 'Online course', level: 'monthly',
      category: 'Course', link: key, auto: true, via: 'autopilot'
    });
    if (r && r.ok && r.created) {
      if (Notification.isSupported()) {
        new Notification({ title: 'Course added to Markbook',
          body: title.slice(0, 80) + ' — progress will track itself. Link is on the widget.' }).show();
      }
    }
  } catch (e) { /* never break tab reporting */ }
}
ipcMain.handle('app:open-voice', () => { shell.openExternal(WIDGET_ONLY ? 'http://127.0.0.1:17322/voice' : 'http://127.0.0.1:17321/voice'); return { ok: true }; });
ipcMain.handle('app:install-gnome-extension', async () => {
  try {
    const src = path.join(__dirname, 'gnome-extension', 'markbook-widget@ali');
    const dest = path.join(app.getPath('home'), '.local/share/gnome-shell/extensions/markbook-widget@ali');
    fs.mkdirSync(dest, { recursive: true });
    for (const f of ['extension.js', 'metadata.json']) fs.copyFileSync(path.join(src, f), path.join(dest, f));
    await new Promise((resolve) => {
      const { exec } = require('child_process');
      exec("gsettings get org.gnome.shell enabled-extensions", (err, stdout) => {
        const current = String(stdout || '[]').trim();
        if (current.includes('markbook-widget@ali')) return resolve();
        const list = current === '@as []' || current === '[]' ? "['markbook-widget@ali']"
          : current.replace(/\]$/, ", 'markbook-widget@ali']");
        exec('gsettings set org.gnome.shell enabled-extensions "' + list.replace(/"/g, '\"') + '"', () => resolve());
      });
    });
    return { ok: true, note: 'Installed and enabled. Log out and back in once so GNOME loads it; then the widget stays below everything.' };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('app:voice-command', (_e, text) => handleVoiceCommand(text));
ipcMain.handle('app:notify', (_e, title, body) => {
  if (Notification.isSupported()) new Notification({ title: String(title || 'Markbook'), body: String(body || ''), icon: path.join(__dirname, 'build', 'icon.png') }).show();
  return true;
});
ipcMain.handle('app:youtube-latest', (_e, channelId) => new Promise((resolve) => {
  const id = String(channelId || '').replace(/[^A-Za-z0-9_-]/g, '');
  if (!id) return resolve({ ok: false, error: 'no channel id' });
  const req = https.get('https://www.youtube.com/feeds/videos.xml?channel_id=' + id, { headers: { 'User-Agent': 'Markbook/1.7' } }, (res) => {
    let data = '';
    res.on('data', (c) => { data += c; if (data.length > 200000) req.destroy(); });
    res.on('end', () => {
      const entry = data.split('<entry>')[1] || '';
      const title = (entry.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
      const published = (entry.match(/<published>([^<]*)<\/published>/) || [])[1] || '';
      const videoId = (entry.match(/<yt:videoId>([^<]*)<\/yt:videoId>/) || [])[1] || '';
      resolve({ ok: !!published, title, published, videoId });
    });
  });
  req.on('error', (e) => resolve({ ok: false, error: e.message }));
  req.setTimeout(10000, () => { req.destroy(); resolve({ ok: false, error: 'timeout' }); });
}));
let quickAddWin = null;
function openQuickAdd() {
  if (quickAddWin && !quickAddWin.isDestroyed()) { quickAddWin.show(); quickAddWin.focus(); return; }
  quickAddWin = new BrowserWindow({
    width: 420, height: 300, frame: false, alwaysOnTop: true, resizable: false,
    title: 'Quick add — Markbook', autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  quickAddWin.loadFile(path.join(__dirname, 'renderer', 'quick-add.html'));
  quickAddWin.on('closed', () => { quickAddWin = null; });
}
ipcMain.handle('app:quick-add-submit', async (_e, payload) => {
  const r = await askRenderer('add-task', payload || {});
  if (quickAddWin && !quickAddWin.isDestroyed()) quickAddWin.close();
  if (Notification.isSupported()) new Notification({ title: 'Markbook', body: 'Task added: ' + ((payload || {}).title || ''), icon: path.join(__dirname, 'build', 'icon.png') }).show();
  return r;
});
function dailyLocalBackup() {
  try {
    const src = path.join(app.getPath('userData'), 'progress-tracker-data.json');
    if (!fs.existsSync(src)) return;
    const dir = path.join(os.homedir(), 'Markbook-backups');
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().slice(0, 10);
    fs.copyFileSync(src, path.join(dir, 'markbook-' + stamp + '.json'));
    const files = fs.readdirSync(dir).filter((f) => f.startsWith('markbook-')).sort();
    while (files.length > 14) fs.unlinkSync(path.join(dir, files.shift()));
  } catch (e) { /* backup is best-effort */ }
}
ipcMain.handle('app:install-shortcut', async () => {
  try {
    const home = os.homedir();
    const appDir = __dirname;
    const electronBin = path.join(appDir, 'node_modules', '.bin', 'electron');
    const iconSrc = path.join(appDir, 'build', 'icon.png');
    const iconDir = path.join(home, '.local', 'share', 'icons');
    const iconDest = path.join(iconDir, 'markbook.png');
    fs.mkdirSync(iconDir, { recursive: true });
    if (fs.existsSync(iconSrc)) fs.copyFileSync(iconSrc, iconDest);
    const entry = [
      '[Desktop Entry]',
      'Type=Application',
      'Name=Markbook',
      'Comment=Daily record, urgent deadlines and honest browsing track',
      'Exec="' + electronBin + '" "' + appDir + '" --no-sandbox',
      'Icon=' + iconDest,
      'Terminal=false',
      'Categories=Utility;Office;',
      'StartupWMClass=Markbook',
      ''
    ].join('\n');
    const appsDir = path.join(home, '.local', 'share', 'applications');
    fs.mkdirSync(appsDir, { recursive: true });
    const menuFile = path.join(appsDir, 'markbook.desktop');
    fs.writeFileSync(menuFile, entry, { mode: 0o755 });
    const desktopDir = path.join(home, 'Desktop');
    let desktopFile = null;
    if (fs.existsSync(desktopDir)) {
      desktopFile = path.join(desktopDir, 'Markbook.desktop');
      fs.writeFileSync(desktopFile, entry, { mode: 0o755 });
      await run('gio', ['set', desktopFile, 'metadata::trusted', 'true']);
    }
    const autoDir = path.join(home, '.config', 'autostart');
    fs.mkdirSync(autoDir, { recursive: true });
    fs.writeFileSync(path.join(autoDir, 'markbook-widget.desktop'),
      entry.replace('Name=Markbook', 'Name=Markbook Widget')
        .replace('--no-sandbox', '--widget-only --no-sandbox') +
      'X-GNOME-Autostart-enabled=true\n', { mode: 0o755 });
    await run('update-desktop-database', [appsDir]);
    return { ok: true, menuFile, desktopFile };
  } catch (e) {
    return { ok: false, error: String(e && e.message || e) };
  }
});
function widgetPidFile() { return path.join(app.getPath('userData'), 'widget.pid'); }
function widgetProcessAlive() {
  try {
    const pid = parseInt(fs.readFileSync(widgetPidFile(), 'utf8'), 10);
    if (!pid) return false;
    process.kill(pid, 0);
    return true;
  } catch (e) { return false; }
}
function ensureWidgetProcess() {
  if (WIDGET_ONLY) { openBigWidget(); return true; }
  if (widgetProcessAlive()) {
    widgetControl('version').then((r) => {
      if (!r || r.version !== app.getVersion()) {
        // stale widget from before an update: replace it
        try { process.kill(parseInt(fs.readFileSync(widgetPidFile(), 'utf8'), 10)); } catch (e) {}
        setTimeout(() => ensureWidgetProcess(), 800);
      } else {
        http.get('http://127.0.0.1:17322/show', () => {}).on('error', () => {});
      }
    });
    return true;
  }
  try {
    const { spawn } = require('child_process');
    const electronBin = path.join(__dirname, 'node_modules', '.bin', 'electron');
    const child = spawn(electronBin, [__dirname, '--widget-only', '--no-sandbox', '--ozone-platform-hint=auto'],
      { detached: true, stdio: 'ignore', cwd: __dirname });
    child.unref();
    return true;
  } catch (e) { return false; }
}
function widgetControl(route) {
  return new Promise((resolve) => {
    http.get('http://127.0.0.1:17322/' + route, (res) => {
      let d = ''; res.on('data', (c) => { d += c; });
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { resolve({ ok: true }); } });
    }).on('error', () => resolve(null));
  });
}
ipcMain.handle('big-widget:open', () => ensureWidgetProcess());
ipcMain.handle('big-widget:hide', () => { if (bigWidgetWin && !bigWidgetWin.isDestroyed()) bigWidgetWin.hide(); return true; });
ipcMain.handle('big-widget:toggle', async () => {
  if (!WIDGET_ONLY) {
    if (!widgetProcessAlive()) {
      saveWidgetState({ hidden: false });
      ensureWidgetProcess();
      return { visible: true };
    }
    const r = await widgetControl('toggle');
    if (r) { saveWidgetState({ hidden: !r.visible }); return r; }
    ensureWidgetProcess();
    return { visible: true };
  }
  if (bigWidgetWin && !bigWidgetWin.isDestroyed() && bigWidgetWin.isVisible()) {
    bigWidgetWin.hide();
    saveWidgetState({ hidden: true });
    return { visible: false };
  }
  saveWidgetState({ hidden: false });
  openBigWidget();
  if (bigWidgetWin && !bigWidgetWin.isDestroyed()) { bigWidgetWin.show(); lowerWidget(); }
  return { visible: true };
});
ipcMain.handle('big-widget:visible', () => !!(bigWidgetWin && !bigWidgetWin.isDestroyed() && bigWidgetWin.isVisible()));
ipcMain.handle('big-widget:summary', () => askRenderer('summary', {}));
ipcMain.handle('big-widget:journal', (_e, text) => askRenderer('journal-set', { text }));
ipcMain.handle('big-widget:complete', (_e, title) => askRenderer('complete', { task: title, via: 'big-widget' }));
ipcMain.handle('big-widget:size', (_e, size) => {
  const dims = WIDGET_SIZES[size];
  if (dims && bigWidgetWin && !bigWidgetWin.isDestroyed()) {
    bigWidgetWin.setSize(dims[0], dims[1]);
    saveWidgetState({ width: dims[0], height: dims[1] });
  }
  return true;
});
ipcMain.handle('big-widget:prefs', (_e, prefs) => {
  saveWidgetState({ prefs });
  if (bigWidgetWin && !bigWidgetWin.isDestroyed()) {
    const locked = prefs.lock !== false;
    bigWidgetWin.setMovable(!locked);
    bigWidgetWin.setResizable(!locked);
    try { bigWidgetWin.setFocusable(!locked); } catch (e) {}
    if (locked) setTimeout(lowerWidget, 80);
  }
  return true;
});
ipcMain.handle('big-widget:position', (_e, corner) => {
  if (!bigWidgetWin || bigWidgetWin.isDestroyed()) return false;
  const area = screen.getPrimaryDisplay().workArea;
  const b = bigWidgetWin.getBounds();
  const m = 20;
  const pos = {
    'top-left': [area.x + m, area.y + m],
    'top-right': [area.x + area.width - b.width - m, area.y + m],
    'bottom-left': [area.x + m, area.y + area.height - b.height - m],
    'bottom-right': [area.x + area.width - b.width - m, area.y + area.height - b.height - m],
    center: [area.x + Math.round((area.width - b.width) / 2), area.y + Math.round((area.height - b.height) / 2)]
  }[corner];
  if (!pos) return false;
  bigWidgetWin.setPosition(pos[0], pos[1]);
  saveWidgetState({ x: pos[0], y: pos[1] });
  return true;
});
ipcMain.handle('big-widget:fit', (_e, height) => {
  if (!bigWidgetWin || bigWidgetWin.isDestroyed() || !height) return false;
  const b = bigWidgetWin.getBounds();
  const area = screen.getPrimaryDisplay().workArea;
  const h = Math.max(280, Math.min(Math.round(height), area.height - 32));
  if (Math.abs(h - b.height) > 4) {
    const y = Math.min(b.y, area.y + area.height - h - 12);
    bigWidgetWin.setBounds({ x: b.x, y: Math.max(area.y + 8, y), width: b.width, height: h });
    saveWidgetState({ height: h, y: bigWidgetWin.getBounds().y });
  }
  return true;
});
ipcMain.handle('big-widget:wallpaper', async () => {
  // Read the GNOME wallpaper so the widget can match its colors.
  const dark = nativeTheme.shouldUseDarkColors;
  try {
    let uri = await run('gsettings', ['get', 'org.gnome.desktop.background', dark ? 'picture-uri-dark' : 'picture-uri']);
    if (!uri) uri = await run('gsettings', ['get', 'org.gnome.desktop.background', 'picture-uri']);
    if (!uri) return { dataUrl: null, dark };
    const file = decodeURIComponent(uri.replace(/^'|'$/g, '').replace(/^file:\/\//, ''));
    const img = nativeImage.createFromPath(file);
    if (img.isEmpty()) return { dataUrl: null, dark };
    const small = img.resize({ width: 96, height: 96 });
    return { dataUrl: small.toDataURL(), dark, file };
  } catch (e) {
    return { dataUrl: null, dark };
  }
});

// ---- activity awareness -----------------------------------------------------
// Knows what Ali is doing right now: active window via xdotool (X11/XWayland),
// idle time via GNOME Mutter D-Bus, running-app fallback. Category + app are
// logged locally by the renderer; window titles are only held in memory and
// shown in the app / Muse link, never written to the activity history.
const { execFile } = require('child_process');
function run(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 4000 }, (err, stdout) => resolve(err ? null : String(stdout).trim()));
  });
}
// Intelligent classification: not just which app, but WHAT Ali is doing in it
// and whether it is learning/productive or time-wasting. Browser titles carry
// the page/video title; the companion Chrome extension also sends the URL.
const LEARNING_WORDS = /tutorial|course|lecture|lesson|learn|how to|explained|guide|full course|crash course|masterclass|programming|coding|python|javascript|react|django|sql|algorithm|data structure|machine learning|\bai\b|math|physics|chemistry|biology|history|documentary|podcast|interview|german|deutsch|grammar|vocabulary|chess (lesson|opening|strategy|endgame|puzzle)|study|exam|university|semester|research|documentation|docs\b|stackoverflow|github|leetcode|codeforces/;
const WASTE_WORDS = /shorts|funny|prank|vlog|gaming|gameplay|pubg|free fire|gta|minecraft|fortnite|meme|roast|drama|gossip|celebrity|song|music video|official video|trailer|movie|film|episode|season \d|netflix|reels|tiktok|scroll|challenge|unboxing|haul|mukbang|asmr|satisfying|fails|compilation|highlights|match highlights|cricket live|football live/;
function siteFromUrl(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
}
function classifyActivity(appName, title, url) {
  const site = siteFromUrl(url || '');
  const t = ((appName || '') + ' ' + (title || '') + ' ' + site).toLowerCase();
  const isBrowser = /chrome|chromium|firefox|brave|edge/.test(t) || !!site;
  let category = 'Other', verdict = 'neutral';
  if (/code|vscode|codium|intellij|pycharm|webstorm/.test(t) && !isBrowser) { category = 'Coding'; verdict = 'productive'; }
  else if (/terminal|konsole|gnome-terminal|kitty|alacritty/.test(t)) { category = 'Coding'; verdict = 'productive'; }
  else if (/studio\.youtube|youtube studio/.test(t)) { category = 'YouTube Work'; verdict = 'productive'; }
  else if (/github\.com|gitlab|stackoverflow|leetcode|codeforces|developer\.mozilla|mdn/.test(t)) { category = 'Coding'; verdict = 'learning'; }
  else if (/chatgpt|claude|gemini|perplexity/.test(t)) { category = 'AI Study'; verdict = 'learning'; }
  else if (/duolingo|anki|german|deutsch/.test(t)) { category = 'German'; verdict = 'learning'; }
  else if (/chess\.com|lichess/.test(t)) { category = 'Chess'; verdict = /puzzle|lesson|learn|opening|analysis/.test(t) ? 'learning' : 'neutral'; }
  else if (/docs\.google|notion|obsidian|libreoffice|writer/.test(t)) { category = 'Writing'; verdict = 'productive'; }
  else if (/youtube|youtu\.be/.test(t)) {
    category = 'YouTube';
    if (/shorts/.test(t)) verdict = 'waste';
    else if (LEARNING_WORDS.test(t)) verdict = 'learning';
    else if (WASTE_WORDS.test(t)) verdict = 'waste';
    else verdict = 'neutral';
  }
  else if (/coursera|udemy|edx|khan academy|classroom|moodle|university|lecture|course/.test(t)) { category = 'Study'; verdict = 'learning'; }
  else if (/instagram|facebook|tiktok|twitter|x\.com|reddit|snapchat/.test(t)) { category = 'Social Media'; verdict = 'waste'; }
  else if (/netflix|prime video|hotstar|disney/.test(t)) { category = 'Streaming'; verdict = 'waste'; }
  else if (/spotify|music/.test(t)) { category = 'Music'; verdict = 'neutral'; }
  else if (/whatsapp|telegram|messenger|discord/.test(t)) { category = 'Chat'; verdict = 'neutral'; }
  else if (/files|nautilus|dolphin/.test(t)) { category = 'Files'; verdict = 'neutral'; }
  else if (/markbook|progress tracker|electron/.test(t)) { category = 'Markbook'; verdict = 'productive'; }
  else if (isBrowser) {
    category = 'Browsing';
    if (LEARNING_WORDS.test(t)) verdict = 'learning';
    else if (WASTE_WORDS.test(t)) verdict = 'waste';
  }
  else if (!appName && !title) category = 'Unknown';
  return { category, verdict, site, isBrowser };
}
function categorize(appName, title) { return classifyActivity(appName, title).category; }
// Intelligent screen understanding: what is Ali actually doing in this app?
function inferContext(appName, title, url, category) {
  const t = String(title || '');
  const low = t.toLowerCase();
  let detail = category, taskGuess = '';
  const fileMatch = t.match(/([\w.-]+\.(js|py|html|css|json|md|ts|tsx|jsx|java|cpp|c|sql))\b/i);
  if (/code|vscode|codium/i.test(appName || '')) {
    detail = fileMatch ? 'Editing ' + fileMatch[1] : 'Coding in VS Code';
    taskGuess = 'Coding practice 45 min';
  } else if (/terminal/i.test(appName || '')) {
    detail = /git/.test(low) ? 'Git work in terminal' : 'Terminal work';
    taskGuess = 'GitHub project work';
  } else if (/studio\.youtube/.test(url || '')) { detail = 'YouTube Studio: channel management'; taskGuess = 'YouTube video'; }
  else if (/youtube/.test(url || '')) {
    detail = /shorts/.test(url || '') ? 'Watching YouTube Shorts' : 'Watching YouTube: ' + t.replace(/ - YouTube$/i, '').slice(0, 80);
    taskGuess = /german|deutsch|a1|a2|b1/.test(low) ? 'German 20 min' : '';
  } else if (/coursera/.test(url || '')) { detail = 'Coursera course: ' + t.slice(0, 80); taskGuess = 'Coursera course session'; }
  else if (/github/.test(url || '')) { detail = 'GitHub: ' + t.slice(0, 80); taskGuess = 'GitHub project work'; }
  else if (/linkedin/.test(url || '')) { detail = 'LinkedIn: profile/networking'; taskGuess = 'Profile management (GitHub/LinkedIn)'; }
  else if (/chess|lichess/.test(url || '')) { detail = 'Chess: ' + t.slice(0, 60); taskGuess = 'Chess game'; }
  else if (/duolingo|anki/.test(url || '')) { detail = 'German learning app'; taskGuess = 'German 20 min'; }
  else if (/chatgpt|claude|gemini/.test(url || '')) { detail = 'AI assistant session'; }
  else if (/docs\.google|notion/.test(url || '')) { detail = 'Writing/document work'; }
  else if (/instagram|facebook|tiktok|reddit/.test(url || '')) { detail = 'Social media scrolling'; }
  else if (url) { detail = 'Browsing ' + siteFromUrl(url) + (t ? ': ' + t.slice(0, 70) : ''); }
  else if (t) { detail = appName + ': ' + t.slice(0, 80); }
  return { detail, taskGuess };
}
let browserTabs = null; // {active:{title,url}, tabs:[{title,url}], at} from companion extension
let wasteSince = null, wasteNudged = false;
function maybeWasteNudge(act) {
  if (!act || act.verdict !== 'waste') { wasteSince = null; wasteNudged = false; return; }
  if (!wasteSince) wasteSince = Date.now();
  const mins = (Date.now() - wasteSince) / 60000;
  const open = reminderState.incomplete || [];
  if (mins >= 20 && !wasteNudged && open.length && Notification.isSupported()) {
    const hour = new Date().getHours();
    if (hour >= 9 && hour < 21.5) {
      wasteNudged = true;
      const n = new Notification({
        title: 'Ali, honesty check',
        body: fmtDur(mins) + ' on ' + (act.site || act.category) + ' and "' + open[0] + '" is still open today. Learning or scrolling?',
        icon: path.join(__dirname, 'build', 'icon.png')
      });
      n.on('click', () => { if (win) { win.show(); win.focus(); } });
      n.show();
    }
  }
}
// Real-time screen journal: notes every screen change (app, title, site, verdict)
function screenJournalFile() { return path.join(app.getPath('userData'), 'screen-journal.json'); }
let lastJournalKey = '';
function noteScreen(act) {
  try {
    const key = [act.app, act.title, act.site, act.category].join('|');
    if (key === lastJournalKey) return;
    lastJournalKey = key;
    let entries = [];
    try { entries = JSON.parse(fs.readFileSync(screenJournalFile(), 'utf8')); } catch (e) {}
    entries.push({
      at: new Date().toISOString(),
      time: new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      app: act.app, title: act.title, site: act.site || '', url: act.url || '',
      category: act.category, verdict: act.verdict, idleSeconds: act.idleSeconds,
      detail: act.detail || '', taskGuess: act.taskGuess || ''
    });
    if (entries.length > 3000) entries = entries.slice(-3000);
    fs.writeFileSync(screenJournalFile(), JSON.stringify(entries));
  } catch (e) {}
}
ipcMain.handle('open:external', (_e, url) => { const u = String(url || ''); if (/^https?:\/\//i.test(u)) { try { shell.openExternal(u); } catch (e) {} return { ok: true }; } return { ok: false, error: 'only http/https links' }; });
ipcMain.handle('news:fetch', async () => {
  try {
    const res = await fetch('https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=8');
    const data = await res.json();
    return (data.hits || []).map((h) => ({ title: h.title, url: h.url || ('https://news.ycombinator.com/item?id=' + h.objectID), points: h.points }));
  } catch (e) { return []; }
});
ipcMain.handle('screen:journal', () => readScreenJournal(2000));
function readScreenJournal(limit) {
  try {
    const entries = JSON.parse(fs.readFileSync(screenJournalFile(), 'utf8'));
    const today = new Date().toISOString().slice(0, 10);
    return entries.filter((e) => e.at.startsWith(today)).slice(-(limit || 200));
  } catch (e) { return []; }
}
async function pollActivity() {
  let title = null, appName = null, source = 'unknown';
  const winId = await run('xdotool', ['getactivewindow']);
  if (winId) {
    title = await run('xdotool', ['getwindowname', winId]);
    appName = await run('xdotool', ['getwindowclassname', winId]);
    if (title || appName) source = 'active-window';
  }
  let idleSeconds = 0;
  const idleRaw = await run('gdbus', ['call', '--session', '--dest', 'org.gnome.Mutter.IdleMonitor',
    '--object-path', '/org/gnome/Mutter/IdleMonitor/Core', '--method', 'org.gnome.Mutter.IdleMonitor.GetIdletime']);
  if (idleRaw) {
    const m = idleRaw.match(/(\d+)/);
    if (m) idleSeconds = Math.round(parseInt(m[1], 10) / 1000);
  } else {
    const xp = await run('xprintidle', []);
    if (xp) idleSeconds = Math.round(parseInt(xp, 10) / 1000) || 0;
  }
  if (!appName && !title) {
    // Wayland hides other windows: fall back to known running apps.
    const ps = await run('ps', ['-eo', 'comm=']);
    if (ps) {
      const known = ['code', 'codium', 'chrome', 'chromium', 'firefox', 'brave', 'gnome-terminal', 'kitty', 'spotify'];
      const found = known.find((k) => new RegExp('(^|\n)' + k + '(\n|$)').test(ps));
      if (found) { appName = found; source = 'running-apps'; }
    }
  }
  const pretty = { code: 'VS Code', codium: 'VSCodium', chrome: 'Chrome', chromium: 'Chromium', firefox: 'Firefox', brave: 'Brave', 'gnome-terminal': 'Terminal', kitty: 'Terminal', spotify: 'Spotify' };
  let displayApp = pretty[(appName || '').toLowerCase()] || appName || 'Unknown';
  let url = '';
  const tabFresh = browserTabs && (Date.now() - browserTabs.at) < 90000;
  const browserish = /chrome|chromium|firefox|brave|edge/i.test(appName || '') || !title;
  if (tabFresh && browserish && browserTabs.active) {
    // Companion extension knows the exact tab + URL (works on Wayland too).
    title = browserTabs.active.title || title;
    url = browserTabs.active.url || '';
    if (!appName) displayApp = 'Chrome';
    source = 'browser-extension';
  }
  // system-level context (local only): active process command
  let processCmd = '';
  try {
    const pid = winId ? await run('xdotool', ['getwindowpid', winId]) : '';
    if (pid) processCmd = (await run('ps', ['-p', pid, '-o', 'comm='])) || '';
  } catch (e) {}
  const cls = classifyActivity(appName || displayApp, title, url);
  let category = cls.category;
  let verdict = cls.verdict;
  if (idleSeconds >= 300) { category = 'Idle'; verdict = 'neutral'; }
  const prev = currentActivity;
  const since = prev && prev.app === displayApp && prev.category === category && prev.title === (title || '') ? prev.since : Date.now();
  const ctx = inferContext(displayApp, title, url, category);
  currentActivity = {
    app: displayApp, title: title || '', url, site: cls.site, category, verdict,
    detail: ctx.detail, taskGuess: ctx.taskGuess, process: processCmd,
    openTabs: tabFresh ? browserTabs.tabs.length : null,
    since, idleSeconds, source, at: new Date().toISOString()
  };
  maybeWasteNudge(currentActivity);
  noteScreen(currentActivity);
  if (win && !win.isDestroyed()) win.webContents.send('activity:update', currentActivity);
  return currentActivity;
}

// ---- Muse link -------------------------------------------------------------
// A tiny HTTP API so Muse (on Ali's Tailscale network) can connect to the
// running app directly: read today's progress and send coach notifications.
// Bound ONLY to localhost and the Tailscale interface (100.64.0.0/10) —
// never to the LAN or the public internet.
const LINK_PORT = 17321;
let linkSeq = 0;
const linkPending = new Map();

function fileSummary() {
  try {
    const state = JSON.parse(fs.readFileSync(dataFile(), 'utf8'));
    const today = new Date(); const dkey = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const tk = dkey(today);
    const logFor = (t) => state.logs.find((l) => l.taskId === t.id && l.periodKey === (t.level === 'daily' ? tk : l.periodKey) && (t.level !== 'daily' || l.periodKey === tk));
    const dailyLog = (t) => state.logs.find((l) => l.taskId === t.id && l.periodKey === tk);
    const tasks = state.tasks.map((t) => ({ title: t.title, level: t.level, category: t.category, due: t.due || null,
      subtasks: t.subtasks || [], status: t.level === 'daily' ? ((dailyLog(t) || {}).status || 'open') : 'open' }));
    const daily = tasks.filter((t) => t.level === 'daily');
    const done = daily.filter((t) => t.status === 'done').length;
    let streak = 0; const cursor = new Date(today);
    if (!state.logs.some((l) => l.periodKey === tk && l.status === 'done')) cursor.setDate(cursor.getDate() - 1);
    while (state.logs.some((l) => l.periodKey === dkey(cursor) && l.status === 'done') ||
           (((state.freezes || {}).used) || []).includes(dkey(cursor))) {
      streak++; cursor.setDate(cursor.getDate() - 1); if (streak > 3650) break;
    }
    const act = (state.activity || []).filter((a) => a.date === tk);
    return { ok: true, date: tk, daily: { total: daily.length, done, open: daily.length - done },
      momentum: daily.length ? Math.round((done / daily.length) * 100) : 0, streak,
      openToday: daily.filter((t) => t.status === 'open').map((t) => t.title),
      journalToday: (state.journal || {})[tk] || '',
      phoneActivity: (state.phoneActivity || []).slice(-7),
      phoneReports: (state.phoneReports || []).slice(-20),
      phoneLimits: state.phoneLimits || null,
      phoneLock: (() => { const l = state.phoneLock || {}; return { active:!!l.active, expiresAt:l.expiresAt||null, minutes:l.minutes||25, unlockRequested:!!l.unlockRequested }; })(),
      screenJournalToday: readScreenJournal(120),
      phoneScreenDisplay: (()=>{const pa=(state.phoneActivity||[]).slice(-1)[0];return pa?fmtDur(pa.screenMinutes||0):null;})(), browsingToday: { learningDisplay: fmtDur(act.filter((a) => a.verdict === 'learning').reduce((n, a) => n + a.minutes, 0)), wasteDisplay: fmtDur(act.filter((a) => a.verdict === 'waste').reduce((n, a) => n + a.minutes, 0)), learningMinutes: act.filter((a) => a.verdict === 'learning').reduce((n, a) => n + a.minutes, 0) },
      urgent: state.tasks.filter((t) => t.due).sort((a, b) => String(a.due).localeCompare(String(b.due))).slice(0, 6)
        .map((t) => ({ title: t.title, level: t.level, category: t.category, due: t.due, status: 'open', subtasks: t.subtasks || [] })),
      tasks };
  } catch (e) { return { ok: false, error: 'no data yet' }; }
}
function fileAction(action, payload) {
  try {
    const state = JSON.parse(fs.readFileSync(dataFile(), 'utf8'));
    const today = new Date();
    const tk = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');
    if (action === 'summary') return fileSummary();
    if (action === 'reload-state') {
      const incoming = payload && payload.state;
      if (!incoming || !Array.isArray(incoming.tasks) || !Array.isArray(incoming.logs)) return { ok:false, error:'invalid state' };
      if (incoming.updatedAt && state.updatedAt && incoming.updatedAt < state.updatedAt) return { ok:false, status:409, error:'stale state' };
      if (state.phoneLock && state.phoneLock.active && (!incoming.phoneLock || !incoming.phoneLock.code)) incoming.phoneLock = state.phoneLock;
      // App limits are laptop-only: phone-origin state can never change them.
      if (state.phoneLimits) incoming.phoneLimits = state.phoneLimits;
      fs.writeFileSync(dataFile(), JSON.stringify(incoming), 'utf8');
      return { ok:true, updatedAt: incoming.updatedAt || null };
    }
    if (action === 'phone-lock') {
      state.phoneLock = state.phoneLock || { active:false, code:'', attempts:0 };
      const l = state.phoneLock;
      if (l.active && l.expiresAt && Date.now() > new Date(l.expiresAt).getTime()) { l.active=false; l.unlockRequested=true; l.code=''; }
      const op = String(payload.action || 'status');
      if (op === 'start') {
        const mins = Math.max(5, Math.min(120, parseInt(payload.minutes,10)||25));
        state.phoneLock = { active:true, code:String(Math.floor(100000+Math.random()*900000)),
          startedAt:new Date().toISOString(), expiresAt:new Date(Date.now()+mins*60000).toISOString(),
          minutes:mins, source:String(payload.source||'phone').slice(0,30), unlockRequested:false, attempts:0, verifyBlockedUntil:null };
      } else if (op === 'unlock') {
        l.active=false; l.unlockRequested=true; l.code=''; l.unlockedAt=new Date().toISOString();
      } else if (op === 'verify') {
        if (!l.active) { /* already unlocked */ }
        else if (l.verifyBlockedUntil && Date.now() < new Date(l.verifyBlockedUntil).getTime()) {
          fs.writeFileSync(dataFile(), JSON.stringify(state), 'utf8');
          return { ok:false, active:true, error:'Too many wrong codes. Use laptop unlock or wait for expiry.' };
        } else if (String(payload.code||'').trim() === String(l.code||'')) {
          l.active=false; l.unlockRequested=true; l.code=''; l.unlockedAt=new Date().toISOString();
        } else {
          l.attempts=(l.attempts||0)+1;
          if (l.attempts>=5) { l.verifyBlockedUntil=new Date(Date.now()+5*60000).toISOString(); l.attempts=0; }
          fs.writeFileSync(dataFile(), JSON.stringify(state), 'utf8');
          return { ok:false, active:true, attempts:l.attempts, error:'Wrong unlock code. Get the code from your laptop Markbook.' };
        }
      }
      fs.writeFileSync(dataFile(), JSON.stringify(state), 'utf8');
      const out = { ok:true, active:!!state.phoneLock.active, expiresAt:state.phoneLock.expiresAt||null,
        minutes:state.phoneLock.minutes||25, unlockRequested:!!state.phoneLock.unlockRequested,
        attempts:state.phoneLock.attempts||0 };
      if (op === 'start') out.code = state.phoneLock.code; // stripped before HTTP response; shown on laptop only
      return out;
    }
    if (action === 'phone-report') {
      state.phoneReports = (state.phoneReports||[]).concat({
        id: Date.now().toString(36), type:String(payload.type||'report').slice(0,50),
        message:String(payload.message||'').slice(0,280), important:!!payload.important,
        at:String(payload.at||new Date().toISOString()).slice(0,40),
        data:(payload.data && typeof payload.data==='object') ? payload.data : {}
      }).slice(-100);
      fs.writeFileSync(dataFile(), JSON.stringify(state), 'utf8');
      return { ok:true };
    }
    if (action === 'journal-set') {
      state.journal = state.journal || {};
      state.journal[tk] = String(payload.text || '').slice(0, 280);
      fs.writeFileSync(dataFile(), JSON.stringify(state), 'utf8');
      return { ok: true, journalToday: state.journal[tk] };
    }
    if (action === 'complete') {
      const q = String(payload.task || '').trim().toLowerCase();
      if (!q) return { ok: false, error: 'task not found' };
      const task = state.tasks.find((t) => (t.title || '').toLowerCase() === q) ||
        state.tasks.find((t) => (t.title || '').toLowerCase().includes(q));
      if (!task) return { ok: false, error: 'task not found' };
      const pk = task.level === 'daily' ? tk : task.level === 'yearly' ? tk.slice(0, 4)
        : task.level === 'monthly' ? tk.slice(0, 7) : tk;
      state.logs = (state.logs || []).filter((l) => !(l.taskId === task.id && l.periodKey === pk));
      state.logs.push({ id: Date.now().toString(36), taskId: task.id, title: task.title,
        level: task.level, category: task.category, periodKey: pk, date: tk,
        status: 'done', minutes: Math.max(0, Math.min(600, parseInt(payload.minutes, 10) || 0)),
        points: task.points || 10, via: 'widget', at: new Date().toISOString() });
      fs.writeFileSync(dataFile(), JSON.stringify(state), 'utf8');
      return { ok: true, completed: task.title, summary: fileSummary() };
    }
    return { ok: false, error: 'open Markbook for this action' };
  } catch (e) { return { ok: false, error: e.message }; }
}
function askRenderer(action, payload) {
  return new Promise((resolve) => {
    if (!win || win.isDestroyed()) return resolve(fileAction(action, payload || {}));
    const id = ++linkSeq;
    const timer = setTimeout(() => { linkPending.delete(id); resolve({ ok: false, error: 'renderer timeout' }); }, 5000);
    linkPending.set(id, (result) => { clearTimeout(timer); resolve(result); });
    win.webContents.send('link:action', { id, action, payload: payload || {} });
  });
}
ipcMain.on('link:result', (_e, msg) => {
  const done = msg && linkPending.get(msg.id);
  if (done) { linkPending.delete(msg.id); done(msg.result); }
});

const VOICE_PAGE = `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Talk to Markbook</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#1c1c1c;color:#f2f2f2;font-family:Ubuntu,Cantarell,system-ui,sans-serif}
.card{width:min(520px,92vw);text-align:center;padding:28px}h1{font-size:22px;margin:0 0 6px}
p{opacity:.7;line-height:1.6;font-size:14px}button{margin-top:14px;padding:16px 34px;border:0;border-radius:12px;background:#e95420;color:#fff;font:inherit;font-size:17px;font-weight:600;cursor:pointer}
button.listening{background:#3f8a5c}#out{margin-top:20px;font-size:16px;line-height:1.6;min-height:52px}.you{opacity:.6}</style></head>
<body><div class="card"><h1>Talk to Markbook</h1>
<p>Say: "Open Chrome" · "German done" · "Add task call Ahmed" · "What is urgent?" · "Search for Django tutorial"</p>
<button id="mic">Start listening</button><div id="out"></div></div>
<script>
var btn=document.getElementById('mic'),out=document.getElementById('out');
var Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
function speak(t){try{var u=new SpeechSynthesisUtterance(t);u.lang='en-US';speechSynthesis.cancel();speechSynthesis.speak(u);}catch(e){}}
function send(text){out.innerHTML='<span class="you">You: '+text.replace(/</g,'&lt;')+'</span><br>Thinking…';
fetch('/api/voice-command',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:text})})
.then(function(r){return r.json();}).then(function(d){out.innerHTML='<span class="you">You: '+text.replace(/</g,'&lt;')+'</span><br>'+String(d.reply||'').replace(/</g,'&lt;');speak(d.reply||'');})
.catch(function(){out.textContent='Markbook app is not reachable. Open Markbook first.';});}
if(!Recognition){btn.disabled=true;out.textContent='Speech recognition needs Chrome. Open this page in Chrome: http://127.0.0.1:17321/voice';}
else{var rec=new Recognition();rec.lang='en-US';var listening=false;
btn.onclick=function(){if(listening){rec.stop();return;}try{rec.start();}catch(e){}};
rec.onstart=function(){listening=true;btn.textContent='Listening… tap to stop';btn.classList.add('listening');};
rec.onend=function(){listening=false;btn.textContent='Start listening';btn.classList.remove('listening');};
rec.onerror=function(e){out.textContent='Microphone error: '+e.error+'. Click the lock icon in the address bar and allow the microphone, then try again.';};
rec.onresult=function(e){send(e.results[0][0].transcript);};}
</script></body></html>`;
function linkHandler(req, res) {
  const send = (code, obj) => {
    const body = JSON.stringify(obj);
    res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body),
      'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, x-api-key, x-markbook-token',
      'Access-Control-Allow-Private-Network': 'true' });
    res.end(body);
  };
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, x-api-key, x-markbook-token',
      'Access-Control-Allow-Private-Network': 'true' });
    res.end(); return;
  }
  const url = (req.url || '/').split('?')[0];
  // Markbook Link: LAN clients must pair (token); localhost/Tailscale trusted.
  const remote = (req.socket && req.socket.remoteAddress || '').replace('::ffff:', '');
  const rp = remote.split('.').map(Number);
  const isTailnet = rp[0] === 100 && rp[1] >= 64 && rp[1] <= 127;
  const isLocal = remote === '127.0.0.1' || remote === '::1';
  if (!isLocal && !isTailnet && url !== '/api/ping' && url !== '/api/pair') {
    const st = loadWidgetState() || {};
    if (!st.linkToken || req.headers['x-markbook-token'] !== st.linkToken) {
      return send(401, { ok: false, error: 'pairing required' });
    }
  }
  // Optional API key: if set in widget state, require x-api-key header
  try {
    const apiKey = (loadWidgetState() || {}).apiKey;
    if (apiKey && url.startsWith('/api/') && url !== '/api/pair' && url !== '/api/ping' && req.headers['x-api-key'] !== apiKey) {
      return send(401, { ok: false, error: 'invalid or missing x-api-key' });
    }
  } catch (e) {}
  if (req.method === 'GET' && url === '/voice') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(VOICE_PAGE);
    return;
  }
  if (req.method === 'POST' && url === '/api/pair') {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 4096) req.destroy(); });
    req.on('end', () => {
      let payload = {};
      try { payload = JSON.parse(raw || '{}'); } catch (e) {}
      const st = loadWidgetState() || {};
      const code = String(payload.code || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      global.__pairFails = global.__pairFails || { n: 0, until: 0 };
      if (Date.now() < global.__pairFails.until)
        return send(429, { ok: false, error: 'too many pairing attempts — wait 10 minutes' });
      if (!st.linkCode || code !== st.linkCode) {
        if (++global.__pairFails.n >= 5) { global.__pairFails.until = Date.now() + 600000; global.__pairFails.n = 0; }
        return send(403, { ok: false, error: 'wrong pairing code' });
      }
      global.__pairFails.n = 0;
      if (!st.linkToken) {
        st.linkToken = require('crypto').randomBytes(24).toString('hex');
        saveWidgetState(st);
      }
      if (Notification.isSupported()) new Notification({
        title: 'Phone paired with Markbook',
        body: String(payload.device || 'Your phone') + ' is now connected.',
        icon: path.join(__dirname, 'build', 'icon.png') }).show();
      send(200, { ok: true, token: st.linkToken, app: 'markbook', version: app.getVersion() });
    });
    return;
  }
  if (req.method === 'GET' && url === '/api/ping') {
    return send(200, { ok: true, app: 'markbook', version: app.getVersion(), time: new Date().toISOString() });
  }
  if (req.method === 'GET' && url === '/api/diag') {
    const { execSync } = require('child_process');
    const has = (cmd) => { try { execSync('command -v ' + cmd, { shell: '/bin/bash' }); return true; } catch (e) { return false; } };
    widgetControl('diag').then((widgetDiag) => send(200, { ok: true, version: app.getVersion(), widgetOnly: WIDGET_ONLY, widgetDiag,
      session: process.env.XDG_SESSION_TYPE || 'unknown',
      xdotool: has('xdotool'), xprop: has('xprop'),
      widgetAlive: WIDGET_ONLY ? true : widgetProcessAlive(),
      extensionTabsSeen: !!(currentActivity && currentActivity.openTabs),
      gnomeExtensionInstalled: fs.existsSync(path.join(app.getPath('home'), '.local/share/gnome-shell/extensions/markbook-widget@ali/extension.js')),
      voiceModelMB: (() => { try { return Math.round(fs.statSync(voiceModelPath()).size / 1048576); } catch (e) { return 0; } })(),
      whisperBin: fs.existsSync(path.join(__dirname, 'voice', 'whisper-cli')),
      tts: (() => { const { execSync } = require('child_process'); for (const c of ['espeak-ng','espeak','spd-say','festival']) { try { execSync('command -v ' + c, { shell: '/bin/bash' }); return c; } catch (e) {} } return null; })(),
      lastVoice }));
    return;
  }
  if (req.method === 'GET' && url === '/') {
    return send(200, {
      app: 'progress-tracker',
      status: 'running',
      time: new Date().toISOString(),
      incompleteToday: reminderState.incomplete || [],
      remindersEnabled: !!reminderState.enabled,
      now: currentActivity
    });
  }
  if (req.method === 'GET' && url === '/api/progress') {
    try {
      const f = dataFile();
      const data = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
      if (data && data.phoneLock) data.phoneLock = Object.assign({}, data.phoneLock, { code: '' });
      return send(200, { ok: true, data });
    } catch (e) {
      return send(500, { ok: false, error: e.message });
    }
  }
  if (req.method === 'GET' && url === '/api/now') {
    pollActivity().then((a) => send(200, { ok: true, now: a, minutes: a ? Math.round((Date.now() - a.since) / 60000) : 0 }));
    return;
  }
  if (req.method === 'GET' && url === '/api/summary') {
    askRenderer('summary', {}).then((r) => { if (r && r.ok) r.screenJournalToday = readScreenJournal(200); send(r && r.ok ? 200 : 503, r); });
    return;
  }
  if (req.method === 'GET' && url === '/api/phone-lock') {
    askRenderer('phone-lock', { action: 'status' }).then((r) => {
      const out = Object.assign({}, r); delete out.code; send(r && r.ok ? 200 : 503, out);
    });
    return;
  }
  if (req.method === 'POST' && url === '/api/phone-lock') {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; if (raw.length > 16384) req.destroy(); });
    req.on('end', () => {
      let payload = {};
      try { payload = raw ? JSON.parse(raw) : {}; } catch (e) { return send(400, { ok:false, error:'invalid JSON' }); }
      const remote = String(req.socket.remoteAddress || '');
      const isLocalReq = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
      if (payload.action === 'unlock' && !isLocalReq)
        return send(403, { ok:false, error:'Unlock only from laptop Markbook or with the laptop code.' });
      askRenderer('phone-lock', payload).then((r) => {
        const out = Object.assign({}, r);
        // Unlock code is displayed on the laptop only — never returned to the phone.
        if (payload.action === 'start' && r && r.ok && Notification.isSupported()) {
          new Notification({ title: 'Markbook phone lock started',
            body: 'Unlock code (laptop only): ' + (r.code || 'see Markbook dashboard') +
              ' · expires ' + (r.expiresAt ? new Date(r.expiresAt).toLocaleTimeString() : ''),
            icon: path.join(__dirname, 'build', 'icon.png') }).show();
        }
        delete out.code;
        send(r && r.ok ? 200 : 400, out);
      });
    });
    return;
  }
  if (req.method === 'POST' && url === '/api/phone-report') {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; if (raw.length > 65536) req.destroy(); });
    req.on('end', () => {
      let payload = {};
      try { payload = raw ? JSON.parse(raw) : {}; } catch (e) { return send(400, { ok:false, error:'invalid JSON' }); }
      if (payload.type === 'budget-change' || payload.type === 'limit-override') {
        return send(403, { ok:false, error:'App limits can only be changed on laptop Markbook.' });
      }
      askRenderer('phone-report', payload).then((r) => {
        if (payload.important && Notification.isSupported()) {
          new Notification({ title: 'Phone report: ' + String(payload.type || 'update').slice(0,60),
            body: String(payload.message || '').slice(0,300),
            icon: path.join(__dirname, 'build', 'icon.png') }).show();
        }
        send(r && r.ok ? 200 : 400, r);
      });
    });
    return;
  }
  if (req.method === 'POST' && url === '/api/state') {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; if (raw.length > 3145728) req.destroy(); });
    req.on('end', () => {
      let payload = {};
      try { payload = raw ? JSON.parse(raw) : {}; } catch (e) { return send(400, { ok:false, error:'invalid JSON' }); }
      const incoming = payload.state || payload;
      askRenderer('reload-state', { state: incoming, source: payload.source || 'phone' })
        .then((r) => send(r && r.ok ? 200 : (r && r.status) || 400, r));
    });
    return;
  }
  if (req.method === 'GET' && url === '/api/youtube-latest') {
    const q = new URLSearchParams((req.url || '').split('?')[1] || '');
    const id = String(q.get('channelId') || '').replace(/[^A-Za-z0-9_-]/g, '');
    if (!id) return send(400, { ok:false, error:'no channel id' });
    const yreq = https.get('https://www.youtube.com/feeds/videos.xml?channel_id=' + id,
      { headers: { 'User-Agent': 'Markbook/2.0' } }, (yres) => {
        let data = '';
        yres.on('data', (c) => { data += c; if (data.length > 200000) yreq.destroy(); });
        yres.on('end', () => {
          const entry = data.split('<entry>')[1] || '';
          const title = (entry.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
          const published = (entry.match(/<published>([^<]*)<\/published>/) || [])[1] || '';
          const videoId = (entry.match(/<yt:videoId>([^<]*)<\/yt:videoId>/) || [])[1] || '';
          send(200, { ok: !!published, title, published, videoId });
        });
      });
    yreq.on('error', (e) => send(200, { ok:false, error:e.message }));
    yreq.setTimeout(10000, () => { yreq.destroy(); send(200, { ok:false, error:'timeout' }); });
    return;
  }
  const actionRoutes = {
    '/api/complete': 'complete', '/api/skip': 'skip', '/api/undo': 'undo',
    '/api/tasks': 'add-task', '/api/edit-task': 'edit-task', '/api/delete-task': 'delete-task', '/api/fix-yearly': 'fix-yearly', '/api/delete-tasks': 'delete-tasks', '/api/journal': 'journal-set', '/api/subtasks': 'set-subtasks', '/api/complete-subtask': 'complete-subtask', '/api/focus': 'focus', '/api/github-check': 'github-check', '/api/phone-activity': 'phone-activity'
  };
  if (req.method === 'POST' && actionRoutes[url]) {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; if (raw.length > 65536) req.destroy(); });
    req.on('end', () => {
      let payload = {};
      try { payload = raw ? JSON.parse(raw) : {}; } catch (e) { return send(400, { ok: false, error: 'invalid JSON' }); }
      askRenderer(actionRoutes[url], payload).then((r) => send(r && r.ok ? 200 : 400, r));
    });
    return;
  }
  if (req.method === 'POST' && url === '/api/voice-command') {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; if (raw.length > 16384) req.destroy(); });
    req.on('end', async () => {
      try {
        const payload = JSON.parse(raw || '{}');
        const result = await handleVoiceCommand(payload.text || '');
        send(200, result);
      } catch (e) { send(400, { ok: false, reply: 'Invalid voice command.' }); }
    });
    return;
  }
  if (req.method === 'POST' && url === '/api/tabs') {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; if (raw.length > 65536) req.destroy(); });
    req.on('end', () => {
      try {
        const payload = JSON.parse(raw || '{}');
        browserTabs = {
          active: payload.active || null,
          tabs: Array.isArray(payload.tabs) ? payload.tabs.slice(0, 100) : [],
          at: Date.now()
        };
        detectCourse(browserTabs.active);
        pollActivity().then((a) => send(200, { ok: true, now: a }));
      } catch (e) { send(400, { ok: false, error: 'invalid JSON' }); }
    });
    return;
  }
  if (req.method === 'GET' && url === '/api/tabs') {
    return send(200, { ok: true, tabs: browserTabs });
  }
  if (req.method === 'POST' && url === '/api/widget') {
    send(200, { ok: true, opened: ensureWidgetProcess() });
    return;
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
  return send(404, { ok: false, error: 'not found', routes: ['GET /', 'GET /api/progress', 'POST /api/state', 'GET /api/summary', 'POST /api/complete', 'POST /api/skip', 'POST /api/undo', 'POST /api/tasks', 'POST /api/focus', 'POST /api/github-check', 'GET /api/now', 'POST /api/phone-activity', 'GET/POST /api/phone-lock', 'POST /api/phone-report', 'POST /api/notify', 'POST /api/show'] });
}

function linkPairingCode() {
  const st = loadWidgetState() || {};
  if (!st.linkCode) {
    const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    st.linkCode = Array.from(require('crypto').randomBytes(8))
      .map((n) => chars[n % chars.length]).join('');
    saveWidgetState(st);
  }
  return st.linkCode;
}
function linkLanIps() {
  const ips = [];
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const iface of ifaces || []) {
      if (iface.family !== 'IPv4' || iface.internal) continue;
      const [a, b] = iface.address.split('.').map(Number);
      if (a === 192 || a === 10 || (a === 172 && b >= 16 && b <= 31) ||
          (a === 100 && b >= 64 && b <= 127)) ips.push(iface.address);
    }
  }
  return ips;
}
let linkDiscoveryStarted = false;
function startLinkDiscovery() {
  if (linkDiscoveryStarted) return;
  linkDiscoveryStarted = true;
  linkPairingCode();
  try {
    const dgram = require('dgram');
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    sock.on('error', () => {});
    sock.on('message', (msg, rinfo) => {
      if (String(msg).trim() !== 'MARKBOOK_DISCOVER') return;
      const reply = Buffer.from(JSON.stringify({
        app: 'markbook', name: os.hostname(), port: LINK_PORT,
        version: app.getVersion(), ips: linkLanIps() }));
      sock.send(reply, rinfo.port, rinfo.address, () => {});
    });
    sock.bind(17323, () => { try { sock.setBroadcast(true); } catch (e) {} });
    // Periodic advertisement so phone finds laptop without asking.
    setInterval(() => {
      const adv = Buffer.from(JSON.stringify({
        app: 'markbook-advertise', name: os.hostname(), port: LINK_PORT,
        version: app.getVersion(), ips: linkLanIps() }));
      try { sock.send(adv, 17323, '255.255.255.255', () => {}); } catch (e) {}
    }, 15000);
  } catch (e) {}
}
ipcMain.handle('link:info', () => ({
  code: linkPairingCode(), ips: linkLanIps(), port: LINK_PORT,
  paired: !!(loadWidgetState() || {}).linkToken }));
const linkBoundHosts = new Set();
function bindLinkHost(host) {
  if (linkBoundHosts.has(host)) return;
  linkBoundHosts.add(host);
  const server = http.createServer(linkHandler);
  server.on('error', (e) => { linkBoundHosts.delete(host);
    console.log(`Muse link on ${host}:${LINK_PORT} failed:`, e.message); });
  server.listen(LINK_PORT, host, () => console.log(`Muse link listening on http://${host}:${LINK_PORT}`));
}
function startLinkServer() {
  // Bind localhost + Tailscale CGNAT (100.64.0.0/10). Re-check interfaces
  // every 20s: if Markbook started before Tailscale connected (or the
  // tailnet IP appeared later), the phone could never reach it before.
  const scan = () => {
    bindLinkHost('127.0.0.1');
    for (const ifaces of Object.values(os.networkInterfaces())) {
      for (const iface of ifaces || []) {
        if (iface.family !== 'IPv4' || iface.internal) continue;
        const [a, b] = iface.address.split('.').map(Number);
        const tailnet = a === 100 && b >= 64 && b <= 127;
        const lan = a === 192 || a === 10 || (a === 172 && b >= 16 && b <= 31);
        if (tailnet || lan) bindLinkHost(iface.address);
      }
    }
  };
  scan();
  setInterval(scan, 20000);
  startLinkDiscovery();
}

const gotLock = WIDGET_ONLY ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) { win.show(); win.focus(); }
  });
}
app.whenReady().then(() => {
  try {
    const { session } = require('electron');
    session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'media'));
  } catch (e) {}
  if (WIDGET_ONLY) {
    try { fs.writeFileSync(path.join(app.getPath('userData'), 'widget.pid'), String(process.pid)); } catch (e) {}
    // restore real Ubuntu wallpaper once (pet home wallpaper retired)
    try {
      const st = loadWidgetState();
      if (!st.ubuntuWallpaperRestored) {
        const { execFile } = require('child_process');
        const candidates = [
          '/usr/share/backgrounds/warty-final-ubuntu.png',
          '/usr/share/backgrounds/ubuntu-default-greyscale-wallpaper.png'
        ];
        const wp = candidates.find((c) => fs.existsSync(c)) || candidates[0];
        ['picture-uri', 'picture-uri-dark'].forEach((key) => {
          execFile('gsettings', ['set', 'org.gnome.desktop.background', key, 'file://' + wp], () => {});
        });
        st.ubuntuWallpaperRestored = true;
        saveWidgetState(st);
      }
    } catch (e) {}
    // widget + avatar removed at Ali's request: headless background process only
    const ctl = http.createServer((req, res) => {
      const route = (req.url || '').split('?')[0];
      if (req.method === 'GET' && route === '/voice') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(VOICE_PAGE.replace("fetch('/api/voice-command'", "fetch('/api/voice-command'"));
        return;
      }
      if (req.method === 'POST' && route === '/api/voice-command') {
        let raw = '';
        req.on('data', (c) => { raw += c; if (raw.length > 16384) req.destroy(); });
        req.on('end', async () => {
          let out;
          try { out = await handleVoiceCommand((JSON.parse(raw || '{}')).text || ''); }
          catch (e) { out = { ok: false, reply: 'Invalid voice command.' }; }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(out));
        });
        return;
      }
      let out = { ok: true };
      if (route === '/toggle' || route === '/show') { out = { ok: true, visible: false }; }
      else if (route === '/diag') { out = { ok: true, version: app.getVersion(), lastVoice, voiceModelMB: (() => { try { return Math.round(fs.statSync(voiceModelPath()).size / 1048576); } catch (e) { return 0; } })() }; }
      else if (route === '/arrange-icons') { petArrangeIcons(); out = { ok: true }; }
      else if (route.startsWith('/pet-room-')) { petGoTo(route.replace('/pet-room-', ''), true); out = { ok: true }; }
      else if (route === '/pet-carry-on') { try { avatarWin.webContents.send('pet:carry', true); } catch (e) {} out = { ok: true }; }
      else if (route === '/pet-carry-off') { try { avatarWin.webContents.send('pet:carry', false); } catch (e) {} out = { ok: true }; }
      else if (route === '/pet-trick-spin') { try { avatarWin.webContents.send('pet:trick', 'spin'); } catch (e) {} out = { ok: true }; }
      else if (route === '/pet-trick-jump') { try { avatarWin.webContents.send('pet:trick', 'jump'); } catch (e) {} out = { ok: true }; }
      else if (route === '/pet-bigger') { setPetSize((loadWidgetState().petScale || 1) + 0.3); out = { ok: true }; }
      else if (route === '/pet-smaller') { setPetSize((loadWidgetState().petScale || 1) - 0.3); out = { ok: true }; }
      else if (route === '/avatar-show') { out = { ok: true, visible: false }; }
      else if (route === '/avatar-hide') { if (avatarWin && !avatarWin.isDestroyed()) avatarWin.hide(); out = { ok: true, visible: false }; }
      else if (route === '/version') { out = { ok: true, version: app.getVersion() }; }
      else if (route === '/hide') { if (bigWidgetWin) bigWidgetWin.hide(); out = { ok: true, visible: false }; }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out));
    });
    ctl.listen(17322, '127.0.0.1');
    return;
  }
  createWindow();
  createTray();
  startLinkServer();
  pollActivity();
  setInterval(pollActivity, 15000);
  // Always-on: autostart at login + tray background tracking
  try {
    let wantAuto = true;
    try { const st = JSON.parse(fs.readFileSync(dataFile(), 'utf8'));
      if (st && st.settings && st.settings.autostart === false) wantAuto = false; } catch (e) {}
    setAutostart(wantAuto);
  } catch (e) {}
  // Track ALL Chrome profiles via their History files (extension covers one profile)
  const seenHistory = new Set();
  const pollChromeProfiles = async () => {
    try {
      const base = path.join(os.homedir(), '.config', 'google-chrome');
      const profiles = fs.readdirSync(base).filter((d) => d === 'Default' || d.startsWith('Profile '));
      for (const profile of profiles) {
        const hist = path.join(base, profile, 'History');
        if (!fs.existsSync(hist)) continue;
        const tmp = path.join(os.tmpdir(), 'markbook-hist-' + profile.replace(/\s/g, '_') + '.db');
        try { fs.copyFileSync(hist, tmp); } catch (e) { continue; }
        const out = await run('sqlite3', [tmp,
          "SELECT url, title, last_visit_time FROM urls ORDER BY last_visit_time DESC LIMIT 5;"]);
        if (!out) continue;
        out.split('\n').forEach((line) => {
          const parts = line.split('|');
          if (parts.length < 2) return;
          const url = parts[0], title = parts[1];
          const key = profile + '|' + url;
          if (seenHistory.has(key)) return;
          seenHistory.add(key);
          let site = '';
          try { site = new URL(url).hostname.replace(/^www\./, ''); } catch (e) {}
          const cls = classifyActivity('Chrome', title, url);
          noteScreen({ app: 'Chrome (' + profile + ')', title, site, url,
            category: cls.category, verdict: cls.verdict, idleSeconds: 0 });
        });
      }
    } catch (e) {}
  };
  pollChromeProfiles();
  setInterval(pollChromeProfiles, 60000);
  // Frequent reminder notifications instead of widget (Ali, 12 Dec)
  const remind = async () => {
    try {
      if (!reminderState.enabled) return;
      const hour = new Date().getHours() + new Date().getMinutes() / 60;
      if (hour < 9 || hour > 21.5) return;
      const summary = await askRenderer('summary', {});
      if (!summary || !summary.ok) return;
      const open = summary.openToday || [];
      const urgent = (summary.urgent || [])[0];
      if (!open.length) return; // all done: no nagging
      const body = open.length + ' tasks open: ' + open.slice(0, 3).join(', ') +
        (urgent ? ' · Next deadline: ' + urgent.title + ' (' + urgent.due + ')' : '');
      new Notification({ title: 'Markbook reminder', body,
        icon: path.join(__dirname, 'build', 'icon.png') }).show();
    } catch (e) {}
  };
  setTimeout(remind, 90 * 1000);
  setInterval(remind, 2 * 60 * 60 * 1000);
  ensureWidgetProcess(); // spawns pet process (avatar), widget window no longer opens
  try { globalShortcut.register('Control+Alt+M', openQuickAdd); } catch (e) { /* Wayland may refuse */ }
  dailyLocalBackup();
  setTimeout(dailyLocalBackup, 60 * 1000);
  setInterval(dailyLocalBackup, 6 * 60 * 60 * 1000);
  reminderTimer = setInterval(maybeRemind, 30 * 60 * 1000);
  setInterval(() => { if (widgetProcessAlive()) ensureWidgetProcess(); }, 60000); // auto-update pet after pulls
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else if (win) win.show();
  });
});

app.on('before-quit', () => { appQuitting = true; });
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
ipcMain.handle('apikey:get', () => (loadWidgetState() || {}).apiKey || '');
ipcMain.handle('apikey:generate', () => {
  const st = loadWidgetState() || {};
  st.apiKey = 'mk_' + require('crypto').randomBytes(24).toString('hex');
  saveWidgetState(st);
  return st.apiKey;
});
ipcMain.handle('apikey:clear', () => {
  const st = loadWidgetState() || {};
  delete st.apiKey; saveWidgetState(st);
  return { ok: true };
});
ipcMain.handle('autostart:get', () => fs.existsSync(autostartDesktopPath()));
ipcMain.handle('notify:test', () => {
  if (Notification.isSupported()) {
    new Notification({ title: 'Markbook', body: 'Notifications are working, Ali. Now go earn that checkmark ✅' }).show();
    return true;
  }
  return false;
});

app.on('will-quit', () => { try { globalShortcut.unregisterAll(); } catch (e) {} });
