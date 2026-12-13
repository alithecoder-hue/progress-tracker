async function recordAndTranscribe(statusFn) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const recorder = new MediaRecorder(stream);
  const chunks = [];
  recorder.ondataavailable = (e) => chunks.push(e.data);
  const stopped = new Promise((r) => { recorder.onstop = r; });
  recorder.start();
  statusFn('Listening… speak, then tap mic again (or wait)');
  // stop on second click via window flag, or after 7 seconds
  window.__voiceStop = () => { if (recorder.state !== 'inactive') recorder.stop(); };
  setTimeout(() => { if (recorder.state !== 'inactive') recorder.stop(); }, 7000);
  await stopped;
  stream.getTracks().forEach((t) => t.stop());
  statusFn('Thinking…');
  const blob = new Blob(chunks, { type: recorder.mimeType });
  const arrayBuffer = await blob.arrayBuffer();
  const ctx = new AudioContext({ sampleRate: 16000 });
  const audio = await ctx.decodeAudioData(arrayBuffer);
  const samples = audio.getChannelData(0);
  // encode 16-bit PCM WAV mono 16kHz
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeStr = (off, str) => { for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i)); };
  writeStr(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); writeStr(8, 'WAVE');
  writeStr(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, 1, true); view.setUint32(24, 16000, true); view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  writeStr(36, 'data'); view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, v * 0x7fff, true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  return window.desktop.transcribeVoice(btoa(binary));
}
function speakReply(text) {
  if (window.desktop && window.desktop.speak) { window.desktop.speak(text); return; }
  try { const u = new SpeechSynthesisUtterance(text); u.lang = 'en-US'; speechSynthesis.cancel(); speechSynthesis.speak(u); } catch (e) {}
}

'use strict';
/* Markbook — Ali. Local-first, offline. Electron userData JSON + localStorage fallback. */

const $ = (s, el) => (el || document).querySelector(s);
const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const COLORS = ['c-blue', 'c-lilac', 'c-peach', 'c-mint', 'c-rose', 'c-sun'];
const CAT_COLORS = { YouTube: '#a03d1e', German: '#3f6b4f', Chess: '#4a4238', Coding: '#33505e', GitHub: '#2a2721', 'Web Dev': '#6b5d43', Health: '#5c7350', Study: '#7a5c2e', Personal: '#8a7a5c' };
const catColor = (c) => CAT_COLORS[c] || '#7a6a4f';

/* ---------- dates / periods ---------- */
function dkey(d) { const x = new Date(d); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); }
function todayKey() { return dkey(new Date()); }
function addDays(key, n) { const d = new Date(key + 'T12:00:00'); d.setDate(d.getDate() + n); return dkey(d); }
function isoWeekKey(d) {
  const x = new Date(d); x.setHours(12, 0, 0, 0);
  const day = (x.getDay() + 6) % 7; x.setDate(x.getDate() - day + 3);
  const firstThu = new Date(x.getFullYear(), 0, 4); firstThu.setHours(12, 0, 0, 0);
  const fday = (firstThu.getDay() + 6) % 7; firstThu.setDate(firstThu.getDate() - fday + 3);
  const week = 1 + Math.round((x - firstThu) / (7 * 864e5));
  return x.getFullYear() + '-W' + String(week).padStart(2, '0');
}
function monthKey(d) { const x = new Date(d); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0'); }
function periodKey(level, date) {
  const d = date || new Date();
  if (level === 'weekly') return isoWeekKey(d);
  if (level === 'monthly') return monthKey(d);
  if (level === 'yearly') return String(d.getFullYear());
  return dkey(d);
}
function periodLabel(level) {
  const now = new Date();
  if (level === 'daily') return now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  if (level === 'weekly') return 'Week ' + isoWeekKey(now).slice(6) + ' · ' + now.getFullYear() + ' — daily wins roll up here';
  return now.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) + ' — the big monthly moves';
}
function timeOfDay(d) { const h = new Date(d).getHours(); return h < 5 ? 'Night' : h < 12 ? 'Morning' : h < 17 ? 'Afternoon' : h < 21 ? 'Evening' : 'Night'; }

/* ---------- state ---------- */
function seedState() {
  const mk = (title, level, category, priority, points) => ({ id: uid() + title.length, title, level, category, priority, points, createdAt: new Date().toISOString() });
  return {
    version: 1,
    tasks: [
      mk('YouTube video', 'daily', 'YouTube', 'High', 30),
      mk('Chess game', 'daily', 'Chess', 'Medium', 15),
      mk('German 20 min', 'daily', 'German', 'High', 20),
      mk('GitHub push', 'weekly', 'GitHub', 'High', 40),
      mk('1 web-dev project', 'monthly', 'Web Dev', 'High', 150),
      mk('1 YouTube course playlist', 'monthly', 'YouTube', 'Medium', 100)
    ],
    logs: [],       // {id,taskId,title,level,category,periodKey,date,status,minutes,enjoyment,note,reason,timeOfDay,at,points}
    focus: [],      // {id,date,minutes,kind:'focus'|'break',at}
    settings: { notifications: true, autostart: false, githubUser: 'alithecoder-hue', githubAuto: true, activityTracking: true, youtubeAuto: true, youtubeChannelId: 'UCG_5juIoYxYsGVEZGHpqwcg', theme: 'light', budgets: { 'instagram.com': 20, 'youtube.com': 90 } },
    journal: {}, freezes: { earned: 0, used: [] },
    shop: { owned: [], equipped: null, spent: 0 },
    activity: [],
    createdAt: new Date().toISOString()
  };
}
let state = seedState();
let view = 'dashboard';
let saveTimer = null;

async function loadState() {
  let raw = null;
  try { if (window.desktop && window.desktop.loadData) raw = await window.desktop.loadData(); } catch (e) { /* fall through */ }
  if (!raw) { try { raw = localStorage.getItem('progress-tracker-v1'); } catch (e) { /* ignore */ } }
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.tasks)) state = Object.assign(seedState(), parsed);
    } catch (e) { /* keep seed */ }
  }
  if (!state.settings) state.settings = { notifications: true, autostart: false, githubUser: 'alithecoder-hue', githubAuto: true, activityTracking: true };
  if (state.settings.githubUser === undefined) state.settings.githubUser = 'alithecoder-hue';
  if (state.settings.githubAuto === undefined) state.settings.githubAuto = true;
  if (state.settings.activityTracking === undefined) state.settings.activityTracking = true;
  if (!state.shop) state.shop = { owned: [], equipped: null, spent: 0 };
  if (!Array.isArray(state.activity)) state.activity = [];
  if (!Array.isArray(state.logs)) state.logs = [];
  if (!Array.isArray(state.focus)) state.focus = [];
}
function normalizeState() {
  (state.tasks || []).forEach((t) => {
    if (!t.category) t.category = 'Personal';
    if (!t.priority) t.priority = 'Medium';
    if (!t.points) t.points = 10;
    if (!t.level) t.level = 'daily';
  });
}
function saveState() {
  const json = JSON.stringify(state);
  try { localStorage.setItem('progress-tracker-v1', json); } catch (e) { /* ignore */ }
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (window.desktop && window.desktop.saveData) window.desktop.saveData(json).catch(() => {});
  }, 150);
  pushReminderState();
}
function pushReminderState() {
  if (window.desktop && window.desktop.updateReminder) {
    const open = tasksFor('daily').filter((t) => !logFor(t)).map((t) => t.title);
    window.desktop.updateReminder({ incomplete: open, enabled: !!state.settings.notifications });
  }
}

/* ---------- derived data ---------- */
function tasksFor(level) { return state.tasks.filter((t) => t.level === level); }
function logFor(task, key) {
  const pk = key || periodKey(task.level);
  return state.logs.find((l) => l.taskId === task.id && l.periodKey === pk);
}
function levelStats(level) {
  const tasks = tasksFor(level);
  let done = 0, skipped = 0;
  tasks.forEach((t) => { const l = logFor(t); if (l && l.status === 'done') done++; else if (l && l.status === 'skipped') skipped++; });
  const total = tasks.length;
  return { total, done, skipped, open: total - done - skipped, pct: total ? Math.round((done / total) * 100) : 0 };
}
function dayRatio(key) {
  const daily = tasksFor('daily');
  if (!daily.length) return 0;
  const done = state.logs.filter((l) => l.level === 'daily' && l.periodKey === key && l.status === 'done').length;
  return Math.min(1, done / daily.length);
}
function currentStreak() {
  let streak = 0; let key = todayKey();
  if (dayRatio(key) === 0) key = addDays(key, -1); // today not done yet doesn't break streak
  const frozen = new Set(((state.freezes || {}).used) || []);
  while (dayRatio(key) > 0 || frozen.has(key)) { streak++; key = addDays(key, -1); if (streak > 3650) break; }
  return streak;
}
function bestStreak() {
  const days = new Set(state.logs.filter((l) => l.level === 'daily' && l.status === 'done').map((l) => l.periodKey));
  let best = 0, run = 0, prev = null;
  Array.from(days).sort().forEach((k) => {
    run = (prev && addDays(prev, 1) === k) ? run + 1 : 1;
    best = Math.max(best, run); prev = k;
  });
  return Math.max(best, currentStreak());
}
function momentumScore() {
  let weighted = 0, weightSum = 0;
  for (let i = 0; i < 7; i++) {
    const w = 7 - i; weighted += dayRatio(addDays(todayKey(), -i)) * w; weightSum += w;
  }
  const base = weightSum ? (weighted / weightSum) * 100 : 0;
  const streakBonus = Math.min(12, currentStreak() * 1.5);
  const focusToday = state.focus.filter((f) => f.date === todayKey() && f.kind === 'focus').reduce((a, f) => a + f.minutes, 0);
  const focusBonus = Math.min(8, focusToday / 10);
  return Math.max(0, Math.min(100, Math.round(base * 0.85 + streakBonus + focusBonus)));
}
function totalPoints() { return state.logs.filter((l) => l.status === 'done').reduce((a, l) => a + (l.points || 10), 0); }
function categoryRanks() {
  const map = {};
  state.tasks.forEach((t) => { if (!map[t.category]) map[t.category] = { category: t.category, points: 0, done: 0, tasks: 0 }; map[t.category].tasks++; });
  state.logs.filter((l) => l.status === 'done').forEach((l) => {
    if (!map[l.category]) map[l.category] = { category: l.category, points: 0, done: 0, tasks: 0 };
    map[l.category].points += (l.points || 10); map[l.category].done++;
  });
  // include this-period potential so ranks look alive on day one
  Object.values(map).forEach((r) => { r.potential = state.tasks.filter((t) => t.category === r.category).reduce((a, t) => a + (t.points || 10), 0); });
  return Object.values(map).sort((a, b) => b.points - a.points || b.potential - a.potential);
}
function focusMinutesOn(key, kind) { return state.focus.filter((f) => f.date === key && f.kind === (kind || 'focus')).reduce((a, f) => a + f.minutes, 0); }
function quests() {
  const doneLogs = state.logs.filter((l) => l.status === 'done');
  const focusTotal = state.focus.filter((f) => f.kind === 'focus').reduce((a, f) => a + f.minutes, 0);
  const perfectDays = (() => { let n = 0; for (let i = 0; i < 365; i++) if (dayRatio(addDays(todayKey(), -i)) >= 1) n++; return n; })();
  const defs = [
    { icon: 'FS', name: 'First Step', desc: 'Complete your first task', value: doneLogs.length, goal: 1 },
    { icon: 'OF', name: 'On Fire', desc: 'Reach a 7-day streak', value: bestStreak(), goal: 7 },
    { icon: 'U', name: 'Unbreakable', desc: 'Reach a 30-day streak', value: bestStreak(), goal: 30 },
    { icon: 'PD', name: 'Perfect Day', desc: 'Finish every daily task in one day', value: perfectDays, goal: 1 },
    { icon: 'PW', name: 'Perfect Week', desc: '7 perfect days in total', value: perfectDays, goal: 7 },
    { icon: 'DF', name: 'Deep Focus', desc: 'Log 500 focus minutes', value: focusTotal, goal: 500 },
    { icon: 'M8', name: 'Momentum 80', desc: 'Reach a Momentum Score of 80', value: momentumScore(), goal: 80 },
    { icon: 'CC', name: 'Century Club', desc: 'Complete 100 tasks', value: doneLogs.length, goal: 100 }
  ];
  return defs.map((q) => Object.assign({}, q, { unlocked: q.value >= q.goal, pct: Math.min(100, Math.round((q.value / q.goal) * 100)) }));
}

/* ---------- toast / confetti / modal ---------- */
let toastTimer = null;
function toast(msg) {
  const el = $('#toast'); el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, 3400);
}
function confetti() {
  const wrap = document.createElement('div'); wrap.className = 'confetti';
  const cols = ['#8a7a5c', '#c2502a', '#4a6b7a', '#c9a24b', '#3f6b4f', '#e06ba8'];
  for (let i = 0; i < 70; i++) {
    const p = document.createElement('i');
    p.style.left = Math.random() * 100 + 'vw';
    p.style.background = cols[i % cols.length];
    p.style.animationDuration = (1.6 + Math.random() * 1.6) + 's';
    p.style.animationDelay = (Math.random() * 0.35) + 's';
    p.style.transform = 'rotate(' + Math.random() * 360 + 'deg)';
    wrap.appendChild(p);
  }
  document.body.appendChild(wrap);
  setTimeout(() => wrap.remove(), 3800);
}
function openModal(html) { $('#modalBox').innerHTML = html; $('#modalBackdrop').hidden = false; }
function closeModal() { $('#modalBackdrop').hidden = true; $('#modalBox').innerHTML = ''; }
$('#modalBackdrop').addEventListener('click', (e) => { if (e.target.id === 'modalBackdrop') closeModal(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

/* ---------- focus timer ---------- */
const timer = { total: 25 * 60, left: 25 * 60, running: false, handle: null, preset: 25 };
function fmtClock(s) { return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); }
function timerTick() {
  if (timer.left > 0) { timer.left--; const el = $('#timerClock'); if (el) el.textContent = fmtClock(timer.left); return; }
  stopTimer();
  state.focus.push({ id: uid(), date: todayKey(), minutes: timer.preset, kind: 'focus', at: new Date().toISOString() });
  // a short earned break is logged too, so Tracker Detail shows focus vs break
  state.focus.push({ id: uid(), date: todayKey(), minutes: Math.max(3, Math.round(timer.preset / 5)), kind: 'break', at: new Date().toISOString() });
  saveState(); confetti(); toast('Focus session complete — ' + timer.preset + ' min logged. Take your break, Ali.');
  timer.left = timer.total; render();
}
function stopTimer() { timer.running = false; clearInterval(timer.handle); timer.handle = null; }

/* ---------- shared bits ---------- */
function subhead(title, sub, showNew) {
  const streak = currentStreak();
  return '<div class="subhead"><div><h1>' + esc(title) + '</h1><p>' + esc(sub) + '</p></div>' +
    '<div class="subhead-right"><div class="streak-chip"><span class="flame"></span>' + streak + '-day streak · ' + totalPoints() + ' pts</div>' +
    (showNew === false ? '' : '<button class="btn-dark" data-action="new-task">+ New Task</button>') + '</div></div>';
}
function ringSVG(pcts) {
  const rings = [
    { r: 96, color: '#8a7a5c', pct: pcts[0] },
    { r: 74, color: '#c2502a', pct: pcts[1] },
    { r: 52, color: '#4a6b7a', pct: pcts[2] }
  ];
  let out = '<svg class="rings-svg" viewBox="0 0 220 220">';
  rings.forEach((ring) => {
    const c = 2 * Math.PI * ring.r;
    const filled = c * Math.max(0, Math.min(100, ring.pct)) / 100;
    out += '<circle cx="110" cy="110" r="' + ring.r + '" fill="none" stroke="rgba(36,26,77,.09)" stroke-width="15"/>' +
      '<circle cx="110" cy="110" r="' + ring.r + '" fill="none" stroke="' + ring.color + '" stroke-width="15" stroke-linecap="round" stroke-dasharray="' + filled.toFixed(1) + ' ' + c.toFixed(1) + '" transform="rotate(-90 110 110)"/>';
  });
  return out + '</svg>';
}
function coachMessage() {
  const d = levelStats('daily'); const m = momentumScore(); const streak = currentStreak();
  const open = tasksFor('daily').filter((t) => !logFor(t));
  const hour = new Date().getHours();
  if (d.total && d.done === d.total) return { them: 'All daily tasks done, Ali. That is a perfect day — the rings do not lie. Rest guilt-free, tomorrow we go again.', me: 'Perfect day locked in ' };
  if (d.done > 0) return { them: 'Good — ' + d.done + ' of ' + d.total + ' done and momentum is ' + m + '. One more small win: "' + (open[0] ? open[0].title : '') + '". Start the 15-min timer, no overthinking.', me: 'Momentum ' + m + ' · streak ' + streak + ' days ' };
  if (hour >= 18) return { them: 'Evening already, Ali, and the board is untouched. No shame spiral — just pick the easiest one ("' + (open[0] ? open[0].title : 'your first task') + '") and do 15 minutes. A small day beats a zero day.', me: 'Starting now, coach.' };
  if (hour >= 12) return { them: 'Half the day is gone. Your future self is asking nicely: one task, then lunch tastes better. Start with "' + (open[0] ? open[0].title : '') + '".', me: 'On it ' };
  return { them: 'Morning, Ali. ' + d.total + ' tasks, one day, zero excuses needed. First win before noon: "' + (open[0] ? open[0].title : '') + '". I will be here checking every 30 minutes. ', me: 'Let\'s build momentum ' + m + ' → 100' };
}

/* ---------- dashboard ---------- */
function renderDashboard() {
  const daily = tasksFor('daily');
  const d = levelStats('daily'), w = levelStats('weekly'), mo = levelStats('monthly');
  const ranks = categoryRanks().slice(0, 4);
  const maxRank = Math.max(1, ...ranks.map((r) => Math.max(r.points, r.potential)));
  const coach = coachMessage();
  const now = new Date();
  const timeStr = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

  // week bars Mon..Sun
  const monday = new Date(); const dow = (monday.getDay() + 6) % 7; monday.setDate(monday.getDate() - dow);
  const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const weekData = dayNames.map((name, i) => {
    const dt = new Date(monday); dt.setDate(monday.getDate() + i);
    const key = dkey(dt);
    return { name, key, focus: focusMinutesOn(key, 'focus'), brk: focusMinutesOn(key, 'break'), isToday: key === todayKey() };
  });
  const maxBar = Math.max(45, ...weekData.map((x) => Math.max(x.focus, x.brk)));
  const barH = (v) => Math.max(12, Math.round((v / maxBar) * 150));

  const dashDaily = daily.filter((t) => { const l = logFor(t); return !l || (l.status !== 'done' && l.status !== 'skipped'); })
    .concat(daily.filter((t) => { const l = logFor(t); return l && (l.status === 'done' || l.status === 'skipped'); }))
    .slice(0, 6);
  const cards = dashDaily.length ? dashDaily.map((t, i) => {
    const log = logFor(t);
    const done = log && log.status === 'done';
    const skipped = log && log.status === 'skipped';
    const pct = done ? 100 : skipped ? 100 : 8;
    return '<article class="task-card ' + COLORS[i % COLORS.length] + (done ? ' done' : '') + '">' +
      '<span class="priority-chip ' + t.priority.toLowerCase() + '">' + esc(t.priority) + ' Priority</span>' +
      '<h3 class="task-title">' + esc(t.title) + '</h3>' +
      '<div class="task-cat">' + esc(t.category || 'Personal') + ' · ' + (t.points || 10) + ' pts</div>' +
      '<div class="task-avatars"><span style="background:' + catColor(t.category) + '">' + esc(String(t.category || 'P').slice(0, 1)) + '</span><span style="background:#1c1a16">A</span></div>' +
      ((t.subtasks || []).length ? '<div style="margin-top:10px;display:grid;gap:5px">' + t.subtasks.map((sub, idx) =>
        '<label style="display:flex;gap:8px;align-items:center;font-size:13px;cursor:pointer;' + (sub.done ? 'opacity:.55;text-decoration:line-through' : '') + '">' +
        '<input type="checkbox" data-action="toggle-subtask" data-task="' + t.id + '" data-idx="' + idx + '"' + (sub.done ? ' checked' : '') + '> ' + esc(sub.title) + '</label>').join('') + '</div>' : '') +
      (t.due ? '<div style="margin-top:8px;font-size:12px;opacity:.75">Deadline ' + esc(t.due) + '</div>' : '') +
      '<div class="task-spacer"></div>' +
      (done ? '<span class="status-tag done">✓ Done' + (log.minutes ? ' · ' + log.minutes + ' min' : '') + (log.enjoyment ? ' · ' + '★'.repeat(log.enjoyment) : '') + '</span>'
        : skipped ? '<span class="status-tag skipped">Skipped — ' + esc(log.reason || '') + '</span>' : '') +
      '<div class="task-foot" style="margin-top:12px"><div class="progress-track"><div class="progress-fill" style="width:' + pct + '%"></div></div><span class="task-count">' + (done ? '1/1' : '0/1') + '</span></div>' +
      (t.link ? '<div style="margin-top:8px"><button class="btn-ghost" data-open-url="' + esc(t.link) + '">↗ Open direct link</button></div>' : '') +
      '<div class="task-actions">' +
      (done || skipped
        ? '<button class="btn-complete is-done" data-action="undo" data-id="' + t.id + '">↩ Undo</button>'
        : '<button class="btn-complete" data-action="complete" data-id="' + t.id + '">✓ Complete</button><button class="btn-ghost" data-action="skip" data-id="' + t.id + '">Skip</button>') +
      '</div></article>';
  }).join('') : '<div class="empty"><div class="big"></div><strong>No daily tasks yet</strong>Add your first one with + New Task.</div>';

  $('#main').innerHTML =
    subhead("Ali's Markbook", 'Personal tracker · ' + periodLabel('daily')) + nowCardHTML() +
    '<section class="dash-top">' +
      '<div class="panel white"><div class="panel-head"><h2>Today Task</h2><button class="see-all" data-action="goto" data-view="daily">See All (' + daily.length + ')</button></div>' +
      '<div class="today-cards' + (daily.length > 3 ? ' many' : '') + '">' + cards + '</div></div>' +
      '<div class="panel"><div class="panel-head"><h2>Progress</h2><span class="hint">Momentum ' + momentumScore() + '/100</span></div>' +
      '<div class="rings-wrap"><div class="ring-legend">' +
        '<div class="legend-item"><span class="dot" style="background:#8a7a5c"></span><label>Daily Done</label><div class="pct">' + d.pct + '%</div></div>' +
        '<div class="legend-item"><span class="dot" style="background:#c2502a"></span><label>Weekly</label><div class="pct">' + w.pct + '%</div></div>' +
        '<div class="legend-item"><span class="dot" style="background:#4a6b7a"></span><label>Monthly</label><div class="pct">' + mo.pct + '%</div></div>' +
      '</div>' + ringSVG([d.pct, w.pct, mo.pct]) + '</div></div>' +
    '</section>' +
    '<section class="dash-bottom">' +
      '<div class="panel"><div class="panel-head"><h2>Rank Performance</h2><button class="see-all" data-action="goto" data-view="review">See All</button></div>' +
        (ranks.length ? ranks.map((r) => '<div class="rank-row"><div class="rank-avatar" style="background:' + catColor(r.category) + '">' + esc(String(r.category || 'P').slice(0, 1)) + '</div>' +
          '<div class="rank-info"><strong>' + esc(r.category) + '</strong><span>' + r.done + ' completed · ' + r.tasks + ' task' + (r.tasks === 1 ? '' : 's') + '</span>' +
          '<div class="rank-bar"><i style="width:' + Math.round((Math.max(r.points, r.potential * 0.25) / maxRank) * 100) + '%;background:' + catColor(r.category) + '"></i></div></div>' +
          '<div class="rank-points">' + r.points + ' Point</div></div>').join('')
          : '<div class="empty"><strong>No categories yet</strong>Complete a task to start ranking.</div>') +
      '</div>' +
      '<div class="panel"><div class="panel-head"><h2>Tracker Detail</h2><button class="see-all" data-action="goto" data-view="review">See All</button></div>' +
        '<div class="chart-legend"><span><i style="background:#c2502a"></i>Focus Session</span><span><i style="background:#a8b5ad"></i>Break Session</span></div>' +
        '<div class="bars">' + weekData.map((x) =>
          '<div class="bar-group" title="' + x.name + ': ' + x.focus + ' min focus, ' + x.brk + ' min break"><div class="bar-pair">' +
          '<div class="bar focus" style="height:' + barH(x.focus) + 'px"><span class="bar-ghost"></span></div>' +
          '<div class="bar break" style="height:' + barH(x.brk) + 'px"><span class="bar-ghost"></span></div>' +
          '</div><span class="bar-day' + (x.isToday ? ' today' : '') + '">' + x.name + '</span></div>').join('') + '</div>' +
        '<p style="text-align:center;color:var(--muted);font-size:13px;margin-top:6px">Today: <strong style="color:var(--ink)">' + focusMinutesOn(todayKey(), 'focus') + ' min</strong> focused</p>' +
      '</div>' +
      '<div class="panel"><div class="panel-head"><h2>Coach</h2><button class="see-all" data-action="goto" data-view="review">See All</button></div>' +
        '<div class="coach-who"><span class="mini-av" style="background:#3f4a3a">C</span>Coach<time>' + timeStr + '</time></div>' +
        '<div class="coach-msg them">' + esc(coach.them) + '</div>' +
        '<div class="coach-who" style="justify-content:flex-end">Ali<span class="mini-av" style="background:#8a5a2b">' + equippedIcon() + '</span></div>' +
        '<div class="coach-msg me">' + esc(coach.me) + '</div>' +
        '<div class="timer-box"><div class="timer-top"><span>Focus Timer</span><span>' + focusMinutesOn(todayKey(), 'focus') + ' min today</span></div>' +
        '<div class="timer-clock" id="timerClock">' + fmtClock(timer.left) + '</div>' +
        '<div class="timer-presets">' + [15, 25, 45].map((m) => '<button data-action="timer-preset" data-min="' + m + '" class="' + (timer.preset === m ? 'sel' : '') + '">' + m + ' min</button>').join('') + '</div>' +
        '<div class="timer-actions"><button class="start" data-action="timer-toggle" id="timerToggle">' + (timer.running ? '⏸ Pause' : 'Start Focus') + '</button>' +
        '<button class="reset" data-action="timer-reset">Reset</button></div>' +
        '<p class="timer-note">Finished sessions auto-log focus + break minutes to Tracker Detail.</p>' +
        '<div style="display:flex;gap:8px;margin-top:8px">' +
        '<button class="btn-soft" style="flex:1" data-action="voice">Talk to Markbook</button></div></div>' +
      '</div>' +
    '</section>' +
    '<p class="footer-note">Saved on this laptop · works offline · reminders every 30 min (09:00–21:30) while the app runs</p>';
}

/* ---------- list pages ---------- */
function renderList(level) {
  const titles = { daily: 'Daily Tasks', weekly: 'Weekly Tasks', monthly: 'Monthly Tasks' };
  const stats = levelStats(level);
  const tasks = tasksFor(level);
  const rows = tasks.length ? tasks.map((t) => {
    const log = logFor(t);
    const done = log && log.status === 'done';
    const skipped = log && log.status === 'skipped';
    const meta = done
      ? '<span class="log-note">✓ Done ' + esc(log.timeOfDay || '') + (log.minutes ? ' · ' + log.minutes + ' min' : '') + (log.enjoyment ? ' · ' + '★'.repeat(log.enjoyment) : '') + (log.note ? ' · “' + esc(log.note) + '”' : '') + '</span>'
      : skipped ? '<span>Skipped — ' + esc(log.reason || 'no reason') + '</span>'
      : '<span>' + esc(t.category || 'Personal') + ' · ' + esc(t.priority) + ' priority · ' + (t.points || 10) + ' pts</span>';
    return '<div class="list-row">' +
      '<button class="check' + (done ? ' on' : skipped ? ' skipped' : '') + '" data-action="' + (log ? 'undo' : 'complete') + '" data-id="' + t.id + '" title="' + (log ? 'Undo' : 'Complete') + '">' +
      (skipped ? '–' : '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5 5L20 6.5"/></svg>') + '</button>' +
      '<div class="list-info"><strong style="' + (done ? 'text-decoration:line-through' : '') + '">' + esc(t.title) + '</strong>' + meta + '</div>' +
      (log ? '<button class="row-btn" data-action="undo" data-id="' + t.id + '">Undo</button>'
           : '<button class="row-btn primary" data-action="complete" data-id="' + t.id + '">Complete</button><button class="row-btn" data-action="skip" data-id="' + t.id + '">Skip</button>') +
      '<button class="row-btn" data-action="edit-task" data-id="' + t.id + '">Edit</button>' +
      '<button class="row-btn danger" data-action="delete-task" data-id="' + t.id + '">Delete</button></div>';
  }).join('') : '<div class="panel empty"><div class="big"></div><strong>No ' + level + ' tasks yet</strong>Add one — small and specific beats big and vague.</div>';

  $('#main').innerHTML =
    subhead(titles[level], periodLabel(level)) +
    '<div class="summary-strip">' +
      '<div class="stat-card"><label>Completion</label><div class="value">' + stats.pct + '%</div><div class="sub">' + stats.done + ' of ' + stats.total + ' done this period</div></div>' +
      '<div class="stat-card"><label>Open</label><div class="value">' + stats.open + '</div><div class="sub">' + stats.skipped + ' skipped with a reason</div></div>' +
      '<div class="stat-card"><label>Streak</label><div class="value">' + currentStreak() + '</div><div class="sub">Best: ' + bestStreak() + ' days</div></div>' +
      '<div class="stat-card"><label>Momentum</label><div class="value">' + momentumScore() + '<span style="font-size:18px;color:var(--muted)">/100</span></div><div class="sub">Last 7 days, weighted to today</div></div>' +
    '</div>' +
    '<div class="panel white"><div class="panel-head"><h2>' + titles[level] + '</h2><button class="see-all" data-action="new-task" data-level="' + level + '">+ Add ' + level + ' task</button></div>' + rows + '</div>';
}

/* ---------- year ---------- */
function renderYear() {
  const now = new Date(); const year = now.getFullYear();
  const jan1 = new Date(year, 0, 1);
  const dayOfYear = Math.floor((now - jan1) / 864e5) + 1;
  const yearPct = Math.round((dayOfYear / 365) * 100);
  const currentWeek = parseInt(isoWeekKey(now).slice(6), 10);
  // Monday of ISO week 1
  const firstThu = new Date(year, 0, 4); const fday = (firstThu.getDay() + 6) % 7;
  const week1Monday = new Date(firstThu); week1Monday.setDate(firstThu.getDate() - fday);
  let cells = '';
  let activeWeeks = 0, perfectWeeks = 0;
  for (let wk = 1; wk <= 52; wk++) {
    const monday = new Date(week1Monday); monday.setDate(week1Monday.getDate() + (wk - 1) * 7);
    let sum = 0, counted = 0;
    for (let i = 0; i < 7; i++) {
      const dt = new Date(monday); dt.setDate(monday.getDate() + i);
      if (dt <= now) { sum += dayRatio(dkey(dt)); counted++; }
    }
    const ratio = counted ? sum / counted : 0;
    if (ratio > 0) activeWeeks++;
    if (ratio >= 0.99) perfectWeeks++;
    const lvl = ratio >= 0.85 ? 'l4' : ratio >= 0.6 ? 'l3' : ratio >= 0.35 ? 'l2' : ratio > 0 ? 'l1' : '';
    cells += '<div class="week-cell ' + lvl + (wk === currentWeek ? ' current' : wk > currentWeek ? ' future' : '') + '" title="Week ' + wk + ' — ' + Math.round(ratio * 100) + '% of daily tasks"><span>W' + wk + '</span><small>' + (wk > currentWeek ? '·' : Math.round(ratio * 100) + '%') + '</small></div>';
  }
  const doneThisYear = state.logs.filter((l) => l.status === 'done' && l.date && l.date.startsWith(String(year))).length;
  const pace = currentWeek ? Math.round((doneThisYear / currentWeek) * 52) : 0;
  $('#main').innerHTML =
    subhead(year + ' at a glance', '52 weeks. Fill them with colour, Ali — one day at a time.', false) +
    '<div class="summary-strip">' +
      '<div class="stat-card"><label>Year elapsed</label><div class="value">' + yearPct + '%</div><div class="sub">Day ' + dayOfYear + ' of 365 · Week ' + currentWeek + ' of 52</div></div>' +
      '<div class="stat-card"><label>Active weeks</label><div class="value">' + activeWeeks + '</div><div class="sub">Weeks with at least one win</div></div>' +
      '<div class="stat-card"><label>Perfect weeks</label><div class="value">' + perfectWeeks + '</div><div class="sub">Every daily task, every day</div></div>' +
      '<div class="stat-card"><label>Pace</label><div class="value">' + pace + '</div><div class="sub">Projected completions this year at current pace (' + doneThisYear + ' so far)</div></div>' +
    '</div>' +
    '<div class="panel white"><div class="panel-head"><h2>52-Week Grid</h2><span class="hint">Darker = more daily tasks done that week · outlined = this week</span></div>' +
    '<div class="year-grid">' + cells + '</div></div>';
}

/* ---------- review ---------- */
function renderReview() {
  const doneLogs = state.logs.filter((l) => l.status === 'done');
  const skippedLogs = state.logs.filter((l) => l.status === 'skipped');
  const focusTotal = state.focus.filter((f) => f.kind === 'focus').reduce((a, f) => a + f.minutes, 0);
  const enjoys = doneLogs.filter((l) => l.enjoyment);
  const avgEnjoy = enjoys.length ? (enjoys.reduce((a, l) => a + l.enjoyment, 0) / enjoys.length).toFixed(1) : '—';
  const byTime = {};
  doneLogs.forEach((l) => { if (l.timeOfDay) byTime[l.timeOfDay] = (byTime[l.timeOfDay] || 0) + 1; });
  const bestTime = Object.entries(byTime).sort((a, b) => b[1] - a[1])[0];
  const byCat = {};
  doneLogs.forEach((l) => { byCat[l.category] = (byCat[l.category] || 0) + 1; });
  const topCat = Object.entries(byCat).sort((a, b) => b[1] - a[1])[0];
  const hardNotes = doneLogs.filter((l) => l.note).slice(-3).reverse();
  const skipReasons = skippedLogs.filter((l) => l.reason).slice(-3).reverse();
  const completionRate = (doneLogs.length + skippedLogs.length) ? Math.round((doneLogs.length / (doneLogs.length + skippedLogs.length)) * 100) : 0;

  // heatmap: last 26 weeks, columns = weeks, rows Mon..Sun
  const today = new Date(); const dow = (today.getDay() + 6) % 7;
  const startMonday = new Date(today); startMonday.setDate(today.getDate() - dow - 25 * 7);
  let heat = '';
  for (let col = 0; col < 26; col++) {
    for (let row = 0; row < 7; row++) {
      const dt = new Date(startMonday); dt.setDate(startMonday.getDate() + col * 7 + row);
      const key = dkey(dt);
      if (dt > today) { heat += '<div class="heat" style="opacity:.25"></div>'; continue; }
      const r = dayRatio(key);
      const cls = r >= 1 ? 'h4' : r >= 0.66 ? 'h3' : r >= 0.34 ? 'h2' : r > 0 ? 'h1' : '';
      heat += '<div class="heat ' + cls + (key === todayKey() ? ' today' : '') + '" title="' + key + ' — ' + Math.round(r * 100) + '% daily done"></div>';
    }
  }

  const questCards = quests().map((q) =>
    '<div class="quest' + (q.unlocked ? ' unlocked' : '') + '"><div class="ico">' + q.icon + '</div><strong>' + esc(q.name) + (q.unlocked ? ' ✓' : '') + '</strong><p>' + esc(q.desc) + '</p>' +
    '<div class="qprog"><i style="width:' + q.pct + '%"></i></div><p style="margin-top:7px">' + Math.min(q.value, q.goal) + ' / ' + q.goal + '</p></div>').join('');

  $('#main').innerHTML =
    subhead('Monthly Review', 'Honest numbers from your check-in logs — no sugar-coating.', false) +
    '<div class="summary-strip">' +
      '<div class="stat-card"><label>Momentum</label><div class="value">' + momentumScore() + '<span style="font-size:18px;color:var(--muted)">/100</span></div><div class="sub">Streak ' + currentStreak() + ' · best ' + bestStreak() + '</div></div>' +
      '<div class="stat-card"><label>Completed</label><div class="value">' + doneLogs.length + '</div><div class="sub">' + completionRate + '% of decided tasks · ' + totalPoints() + ' pts</div></div>' +
      '<div class="stat-card"><label>Focus time</label><div class="value">' + Math.floor(focusTotal / 60) + 'h ' + (focusTotal % 60) + 'm</div><div class="sub">' + focusMinutesOn(todayKey(), 'focus') + ' min today</div></div>' +
      '<div class="stat-card"><label>Avg enjoyment</label><div class="value">' + avgEnjoy + '<span style="font-size:18px;color:var(--muted)">/5 ★</span></div><div class="sub">From ' + enjoys.length + ' check-ins</div></div>' +
    '</div>' +
    '<div class="panel white" style="margin-bottom:22px"><div class="panel-head"><h2>Consistency Heatmap</h2><span class="hint">Last 26 weeks · each square is a day</span></div><div class="heatmap">' + heat + '</div></div>' +
    '<div class="insight-grid" style="margin-bottom:22px">' +
      '<div class="insight"><div class="ico"></div><strong>Your power time</strong><p>' + (bestTime ? 'Most completions happen in the <b>' + esc(bestTime[0]) + '</b> (' + bestTime[1] + ' tasks). Protect that slot.' : 'Complete tasks at different times and your best slot will show here.') + '</p></div>' +
      '<div class="insight"><div class="ico"></div><strong>Strongest lane</strong><p>' + (topCat ? '<b>' + esc(topCat[0]) + '</b> leads with ' + topCat[1] + ' completions. Feed the winner, fix the weakest lane next.' : 'Your strongest category will appear after your first completions.') + '</p></div>' +
      '<div class="insight"><div class="ico"></div><strong>What felt hard / boring</strong><p>' + (hardNotes.length ? hardNotes.map((l) => '“' + esc(l.note) + '” <span style="color:var(--faint)">(' + esc(l.title) + ')</span>').join('<br>') : 'Notes from your check-ins will collect here so patterns become obvious.') + '</p></div>' +
      '<div class="insight"><div class="ico">⏭</div><strong>Skip patterns</strong><p>' + (skipReasons.length ? skipReasons.map((l) => '“' + esc(l.reason) + '” <span style="color:var(--faint)">(' + esc(l.title) + ')</span>').join('<br>') : 'No skips logged. Either perfect — or not started yet. ') + '</p></div>' +
      '<div class="insight"><div class="ico"></div><strong>Coach verdict</strong><p>' + esc(coachMessage().them) + '</p></div>' +
      '<div class="insight"><div class="ico"></div><strong>Your data, your laptop</strong><p>Everything is stored locally and works offline.<br><br><button class="row-btn primary" data-action="export">Export backup (JSON)</button> <button class="row-btn" data-action="import">Import backup</button></p></div>' +
    '</div>' +
    '<div class="panel white" style="margin-bottom:22px"><div class="panel-head"><h2>Weekly Report Card</h2><span class="hint">Last 7 days</span></div>' +
    (() => {
      const w = weeklyReport(); const f = freezeInfo();
      return '<p style="font-size:15px;line-height:1.7">Tasks done <strong>' + w.tasksDone + '</strong> · average day <strong>' + w.avgRatio + '%</strong> · learning <strong>' + w.learningMinutes + 'm</strong> vs wasting <strong>' + w.wasteMinutes + 'm</strong> · focus <strong>' + w.focusMinutes + 'm</strong>.<br>' +
        'Best day ' + (w.bestDay || '—') + ' · weakest ' + (w.worstDay || '—') + '.<br>' +
        'Streak freezes available: <strong>' + f.available + '</strong> (earn 1 per 7 perfect days; used ' + f.used + ').' +
        (f.available > 0 ? ' <button class="row-btn" data-action="use-freeze">Use freeze for yesterday</button>' : '') + '</p>';
    })() + '</div>' +
    '<div class="panel white" style="margin-bottom:22px"><div class="panel-head"><h2>One-Line Journal</h2><span class="hint">What did today teach you?</span></div>' +
    '<div style="display:flex;gap:8px"><input id="journalInput" maxlength="280" placeholder="One honest line about today…" value="' + esc((state.journal || {})[todayKey()] || '') + '" style="flex:1;padding:11px 14px;border:1px solid var(--line2);border-radius:6px;background:#fff;color:inherit">' +
    '<button class="btn-dark" data-action="save-journal">Save</button></div>' +
    Object.entries(state.journal || {}).sort().reverse().slice(0, 7).map(([d, t]) =>
      '<div class="list-row"><div class="list-info"><strong>' + esc(d) + '</strong><span>' + esc(t) + '</span></div></div>').join('') +
    '</div>' +
    '<div class="panel white" style="margin-bottom:22px"><div class="panel-head"><h2>6-Month Roadmap</h2><span class="hint">Dec 2026 → Jun 2027 · every lane, month by month</span></div>' +
    (() => {
      const lanes = [
        ['YouTube / Du und Du', '#dc2626', ['Daily uploads, CTR tests', 'Playlists + retention fix', '100 subs push', 'Long-form series', 'Monetization push', 'Scale winners']],
        ['German', '#d97706', ['A1 finish', 'A2 start + speaking', 'A2 finish', 'B1 start', 'B1 exam prep', 'B1 level']],
        ['Coding / GitHub', '#2563eb', ['Daily practice, 2 projects', 'Smart Campus ML upgrade', 'RAG project', 'Deep learning project', 'Portfolio site live', '12 projects total']],
        ['Coursera', '#059669', ['ML Specialization start (17 Dec)', 'ML Specialization finish', 'Generative AI with LLMs', 'Deep Learning 1-2', 'Deep Learning 3', 'Certificates + portfolio']],
        ['Career / LinkedIn', '#0891b2', ['Profile rebuild, weekly posts', 'Internship applications', 'Freelance/client outreach', 'Interview prep', 'Summer internship secured', 'First income']],
        ['University / Exchange', '#7c3aed', ['Deadlines: Purdue/ETH/HEC', 'Exchange result + prep', 'Semester focus, CGPA 3.8+', 'Exchange semester / courses', 'Finals strong', 'Year review']],
        ['Chess / Health', '#db2777', ['Daily game, walk habit', 'Puzzles weekly', 'Rating +100', 'Rating +200', 'Exercise consistent', 'Rating +300']]
      ];
      const months = ['Dec', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'];
      let html = '<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%;font-size:12.5px;min-width:760px"><tr><th style="text-align:left;padding:8px">Lane</th>' +
        months.map((m) => '<th style="text-align:left;padding:8px">' + m + '</th>').join('') + '</tr>';
      lanes.forEach(([name, color, steps]) => {
        html += '<tr><td style="padding:8px;font-weight:700;white-space:nowrap"><span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:' + color + ';margin-right:7px"></span>' + esc(name) + '</td>' +
          steps.concat(['']).slice(0, 7).map((step, i) =>
            '<td style="padding:8px;border-top:1px solid var(--line2);' + (i === 0 ? 'background:rgba(217,119,6,.08);font-weight:600' : '') + '">' + esc(step) + '</td>').join('') + '</tr>';
      });
      return html + '</table></div><p style="font-size:13px;opacity:.75;margin-top:8px">December column is live now. Each month, monthly tasks pull from this roadmap.</p>';
    })() + '</div>' +
    '<div class="panel white" style="margin-bottom:22px"><div class="panel-head"><h2>Daily Activity Map — Today</h2><span class="hint">Every screen change, coloured by activity</span></div><div id="activityMap">Reading screen journal…</div></div>' +
    '<div class="panel white" style="margin-bottom:22px"><div class="panel-head"><h2>Browsing Honesty — Today</h2><span class="hint">Learning vs wasting, from your real tabs</span></div>' +
    (() => {
      const b = browsingToday();
      const total = Math.max(1, b.learningMinutes + b.wasteMinutes + b.neutralMinutes + b.productiveMinutes);
      const pct = (m) => Math.round((m / total) * 100);
      return '<div style="display:flex;height:18px;border-radius:999px;overflow:hidden;background:#e9e4d6;margin-bottom:12px">' +
        '<div style="width:' + pct(b.learningMinutes) + '%;background:#3f6b4f"></div>' +
        '<div style="width:' + pct(b.productiveMinutes) + '%;background:#4a6b7a"></div>' +
        '<div style="width:' + pct(b.neutralMinutes) + '%;background:#d8d2c2"></div>' +
        '<div style="width:' + pct(b.wasteMinutes) + '%;background:#c2502a"></div></div>' +
        '<p style="font-size:14px;margin-bottom:10px">Learning <strong>' + b.learningMinutes + 'm</strong> · Productive <strong>' + b.productiveMinutes + 'm</strong> · Neutral <strong>' + b.neutralMinutes + 'm</strong> · Wasting <strong>' + b.wasteMinutes + 'm</strong></p>' +
        (b.topSites.length ? '<p style="font-size:14px;margin-bottom:10px">Top sites: ' + b.topSites.map((x) => '<strong>' + esc(x.site) + '</strong> ' + x.minutes + 'm').join(' · ') + '</p>' : '<p style="font-size:14px;opacity:.75">No browsing tracked yet today. Install the companion Chrome extension (browser-extension folder in the repo) for exact tab tracking.</p>') +
        (b.recentPages.length ? '<div>' + b.recentPages.map((v) =>
          '<div class="rank-row"><div class="rank-avatar" style="background:' + (v.verdict === 'learning' ? '#3f6b4f' : v.verdict === 'waste' ? '#c2502a' : '#8a7a5c') + '">' + (v.verdict === 'learning' ? '' : v.verdict === 'waste' ? '' : '•') + '</div>' +
          '<div class="rank-info"><strong style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(v.title) + '</strong><span>' + esc(v.site || '') + ' · ' + esc(v.verdict) + '</span></div>' +
          '<div class="rank-points">' + v.minutes + ' min</div></div>').join('') + '</div>' : '');
    })() + '</div>' +
    '<div class="panel white" style="margin-bottom:22px"><div class="panel-head"><h2>XP Shop</h2><span class="hint">Balance: ' + pointsBalance() + ' pts · earned ' + totalPoints() + '</span></div>' +
    '<div class="quest-grid">' + SHOP_ITEMS.map((i) => {
      const owned = state.shop.owned.includes(i.id);
      const equipped = state.shop.equipped === i.id;
      return '<div class="quest' + (owned ? ' unlocked' : '') + '"><div class="ico">' + i.icon + '</div><strong>' + esc(i.name) + (equipped ? ' ✓ equipped' : '') + '</strong><p>' + esc(i.desc) + '</p>' +
        '<button class="row-btn' + (owned ? '' : ' primary') + '" style="margin-top:10px" data-action="buy-item" data-id="' + i.id + '">' +
        (equipped ? 'Unequip' : owned ? 'Equip' : 'Buy · ' + i.cost + ' pts') + '</button></div>';
    }).join('') + '</div></div>' +
    '<div class="panel"><div class="panel-head"><h2>Quests &amp; Trophies</h2><span class="hint">' + quests().filter((q) => q.unlocked).length + ' of ' + quests().length + ' unlocked</span></div><div class="quest-grid">' + questCards + '</div></div>';
}

/* ---------- render router ---------- */
function normalizeState() {
  state.journal = state.journal || {};
  state.freezes = state.freezes || { earned: 0, used: [] };
  state.settings = state.settings || {};
  if (state.settings.youtubeAuto === undefined) state.settings.youtubeAuto = true;
  state.settings.youtubeChannelId = state.settings.youtubeChannelId || 'UCG_5juIoYxYsGVEZGHpqwcg';
  state.settings.theme = state.settings.theme || 'light';
  state.settings.budgets = state.settings.budgets || { 'instagram.com': 20, 'youtube.com': 90 };
  document.body.classList.toggle('dark', state.settings.theme === 'dark');
}
function render() {
  normalizeState();
  normalizeState();
  $$('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  $('#profileSub').textContent = 'Momentum ' + momentumScore() + ' · ' + currentStreak();
  $('#bellDot').classList.toggle('off', !state.settings.notifications);
  if (view === 'dashboard') {
    try { renderDashboard(); } catch (err) {
      const m = document.getElementById('main');
      if (m) m.innerHTML = '<div class="panel white" style="margin:22px"><h2>Dashboard hit a snag</h2><p style="margin-top:8px">' + esc(String(err && err.message || err)) + '</p><p style="margin-top:8px">Your tasks and data are safe. Tell Muse this message.</p></div>';
      return;
    }
    const main = document.getElementById('main') || document.querySelector('main');
    if (main && !document.getElementById('newsPanel')) {
      const panel = document.createElement('div');
      panel.className = 'panel white';
      panel.style.margin = '22px 0';
      panel.innerHTML = '<div class="panel-head"><h2>Useful News</h2><span class="hint">Top tech stories, refreshed live</span></div><div id="newsPanel">Loading news…</div>';
      main.appendChild(panel);
    }
    // Smart daily panels: YouTube / German / Coding / LinkedIn
    const mainSmart = document.getElementById('main');
    if (mainSmart && !document.getElementById('smartPanels')) {
      const dayIdx = Math.floor((Date.now() - new Date(new Date().getFullYear(), 0, 0)) / 86400000);
      const germanWords = [
        ['der Apfel','the apple'],['das Wasser','the water'],['der Hund','the dog'],['die Zeit','the time'],
        ['das Haus','the house'],['der Freund','the friend'],['die Arbeit','the work'],['das Buch','the book'],
        ['der Tag','the day'],['die Nacht','the night'],['das Geld','the money'],['der Weg','the way'],
        ['die Stadt','the city'],['das Leben','the life'],['der Kopf','the head'],['die Hand','the hand'],
        ['das Herz','the heart'],['der Morgen','the morning'],['die Sprache','the language'],['das Ziel','the goal']
      ];
      const gw = germanWords[dayIdx % germanWords.length];
      const gw2 = germanWords[(dayIdx + 7) % germanWords.length];
      const codingPlan = [
        ['GitHub workflow', 'Branch, commit, pull request on a real repo', 'https://github.com/alithecoder-hue'],
        ['LeetCode easy x2', 'Arrays/strings, timed 25 min', 'https://leetcode.com/problemset/'],
        ['AI coding tools', 'Try Copilot / Antigravity on a small feature', 'https://github.com/features/copilot'],
        ['Build a small tool', 'One script that saves you 10 minutes', 'https://github.com/alithecoder-hue'],
        ['File management', 'Organize project folders, README, .gitignore', 'https://github.com/alithecoder-hue'],
        ['API practice', 'Fetch a public API, display data in a page', 'https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API'],
        ['Code puzzle', 'Codeforces / HackerRank problem', 'https://codeforces.com/problemset'],
        ['Prompt engineering', 'Write 5 reusable prompts for coding tasks', 'https://platform.openai.com/docs/guides/prompt-engineering'],
        ['Automation', 'Automate one repetitive task with a script/cron', 'https://github.com/alithecoder-hue'],
        ['System design basics', 'How a URL shortener / chat app scales', 'https://github.com/donnemartin/system-design-primer']
      ];
      const cp = codingPlan[dayIdx % codingPlan.length];
      const ytIdeas = ['Warum du dich ständig entschuldigst','Die Psychologie des Schweigens','Menschen, die alles persönlich nehmen','Warum gute Menschen einsam sind','Die stille Kraft des Nein-Sagens','Warum du nachts alles überdenkst'];
      const ytIdea = ytIdeas[dayIdx % ytIdeas.length];
      const wrap = document.createElement('div');
      wrap.id = 'smartPanels';
      wrap.innerHTML =
        '<div class="panel white" style="margin:22px 0"><div class="panel-head"><h2>Du und Du — Daily Video</h2><span class="hint">Auto-monitored: upload detected = task done</span></div>' +
        '<p style="font-size:14px;line-height:1.6">Today\'s suggested next video: <strong>' + esc(ytIdea) + '</strong></p>' +
        '<div style="display:flex;gap:9px;flex-wrap:wrap;margin-top:10px">' +
        '<button class="btn-soft" data-open-url="https://studio.youtube.com">↗ Check progress (Studio analytics)</button>' +
        '<button class="btn-soft" data-open-url="https://www.youtube.com/@DuUndDuMotivation">↗ Channel</button></div></div>' +

        '<div class="panel white" style="margin:22px 0"><div class="panel-head"><h2>German A1 — Today</h2><span class="hint">9-hour A1 course · watch 30 min today</span></div>' +
        '<p style="font-size:14px;line-height:1.7">Assigned: <strong>30 minutes</strong> of the A1 course (6-month backup plan: A1 Dec–Jan, A2 Feb–Mar, B1 Apr–Jun).</p>' +
        '<p style="font-size:15px;margin-top:8px">Words of the day: <strong>' + esc(gw[0]) + '</strong> = ' + esc(gw[1]) + ' · <strong>' + esc(gw2[0]) + '</strong> = ' + esc(gw2[1]) + '</p>' +
        '<div style="display:flex;gap:9px;flex-wrap:wrap;margin-top:10px">' +
        '<button class="btn-soft" data-open-url="https://www.youtube.com/results?search_query=german+a1+course+9+hours">↗ Open A1 course video</button>' +
        '<button class="btn-soft" id="speakGerman">🔊 Speak pronunciation</button>' +
        '<button class="btn-soft" data-open-url="https://www.duolingo.com">↗ Duolingo</button></div>' +
        '<p style="font-size:13px;opacity:.75;margin-top:8px">Match game: cover the English, say the meaning aloud, then check. Speak button reads both words in German.</p></div>' +

        '<div class="panel white" style="margin:22px 0"><div class="panel-head"><h2>Coding — AI Era Plan</h2><span class="hint">Rotating daily: a different skill each day</span></div>' +
        '<p style="font-size:15px">Today: <strong>' + esc(cp[0]) + '</strong></p>' +
        '<p style="font-size:14px;opacity:.85;margin-top:4px">' + esc(cp[1]) + ' · 45 min session</p>' +
        '<div style="display:flex;gap:9px;flex-wrap:wrap;margin-top:10px">' +
        '<button class="btn-soft" data-open-url="' + cp[2] + '">↗ Open today\'s coding task</button>' +
        '<button class="btn-soft" data-open-url="https://leetcode.com">↗ LeetCode</button>' +
        '<button class="btn-soft" data-open-url="https://github.com/alithecoder-hue">↗ GitHub</button></div></div>' +

        '<div class="panel white" style="margin:22px 0"><div class="panel-head"><h2>LinkedIn — Daily Habit</h2><span class="hint">10 min: feed, engage, learn</span></div>' +
        '<p style="font-size:14px;line-height:1.6">Today: react/comment on 3 posts in your feed, connect with 2 developers, read 1 useful article. Weekly post stays on your weekly list.</p>' +
        '<div style="display:flex;gap:9px;flex-wrap:wrap;margin-top:10px">' +
        '<button class="btn-soft" data-open-url="https://www.linkedin.com/feed/">↗ Open LinkedIn feed</button>' +
        '<button class="btn-soft" data-open-url="https://www.linkedin.com/pulse/">↗ Useful articles</button></div></div>';
      const lanes = [
        ['Fun', '#db2777', ['Chess game vs computer', 'Watch 1 quality video guilt-free', 'Music + walk 15 min', 'Try a new game/puzzle', 'Call a friend, no agenda']],
        ['Productive', '#2563eb', ['Inbox zero sprint 15 min', 'Clean downloads folder', 'Plan tomorrow top 3', 'Backup important files', 'Organize desktop']],
        ['Learning', '#059669', ['German words match game', 'Read 1 tech article deeply', 'Coursera session 30 min', 'Watch 1 lecture, take notes', 'Teach someone 1 concept']],
        ['Career', '#0891b2', ['LinkedIn engage 10 min', 'GitHub commit + README', 'Apply to 1 opportunity', 'Update CV 1 bullet', 'Message 1 developer']],
        ['Future', '#7c3aed', ['Review 6-month roadmap', 'Check deadlines this week', 'Save/invest small amount', 'Research 1 scholarship/internship', 'Visualize June 2027, write 3 lines']]
      ];
      wrap.innerHTML += '<div class="panel white" style="margin:22px 0"><div class="panel-head"><h2>Today\'s Balance</h2><span class="hint">Fun · Productive · Learning · Career · Future — handled daily</span></div>' +
        lanes.map(([name, color, items]) =>
          '<div class="list-row"><div class="list-info"><strong><span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:' + color + ';margin-right:7px"></span>' + name + '</strong>' +
          '<span>' + esc(items[dayIdx % items.length]) + '</span></div></div>').join('') + '</div>';
      mainSmart.appendChild(wrap);
      const speakBtn = document.getElementById('speakGerman');
      if (speakBtn) speakBtn.addEventListener('click', () => {
        try {
          const u = new SpeechSynthesisUtterance(gw[0] + '. ' + gw2[0] + '.');
          u.lang = 'de-DE'; u.rate = .82;
          speechSynthesis.speak(u);
        } catch (e) {}
      });
    }
    fillNews();
    const mainEl = document.getElementById('main');
    if (mainEl && !document.getElementById('quickLinks')) {
      const q = document.createElement('div');
      q.className = 'panel white'; q.style.margin = '22px 0'; q.id = 'quickLinks';
      const links = [
        ['VS Code (web)', 'https://vscode.dev'],
        ['YouTube Studio', 'https://studio.youtube.com'],
        ['Du und Du channel', 'https://www.youtube.com/@DuUndDuMotivation'],
        ['GitHub', 'https://github.com/alithecoder-hue'],
        ['LinkedIn', 'https://www.linkedin.com'],
        ['Coursera', 'https://www.coursera.org'],
        ['German A1 course', 'https://www.youtube.com/results?search_query=german+a1+course'],
        ['Chess.com', 'https://www.chess.com']
      ];
      q.innerHTML = '<div class="panel-head"><h2>Direct Links</h2><span class="hint">One click to work</span></div>' +
        '<div style="display:flex;flex-wrap:wrap;gap:9px">' +
        links.map(([label, url]) => '<button class="btn-soft" data-open-url="' + url + '">↗ ' + label + '</button>').join('') + '</div>';
      mainEl.appendChild(q);
    }
    document.querySelectorAll('[data-open-url]').forEach((b) => {
      if (b.dataset.bound) return; b.dataset.bound = '1';
      b.addEventListener('click', () => { if (window.desktop && window.desktop.openExternal) window.desktop.openExternal(b.dataset.openUrl); });
    });
  }
  else if (view === 'year') renderYear();
  else if (view === 'review') { renderReview(); fillActivityMap(); }
  else renderList(view);
  pushReminderState();
}

/* ---------- modals: task form / check-in / skip / settings ---------- */
function taskFormModal(task, presetLevel) {
  const t = task || { title: '', level: presetLevel || 'daily', category: 'Personal', priority: 'Medium', points: 20 };
  const cats = Array.from(new Set(['YouTube', 'German', 'Chess', 'Coding', 'GitHub', 'Web Dev', 'Health', 'Study', 'Personal'].concat(state.tasks.map((x) => x.category))));
  openModal(
    '<h3>' + (task ? 'Edit task' : 'New task') + '</h3><p class="modal-sub">Small and specific wins. “German 20 min” beats “learn German”.</p>' +
    '<form id="taskForm">' +
    '<div class="field"><label>Task title</label><input name="title" required maxlength="80" placeholder="e.g. German 20 min" value="' + esc(t.title) + '"></div>' +
    '<div class="field-row"><div class="field"><label>Level</label><select name="level">' +
      ['daily', 'weekly', 'monthly'].map((l) => '<option value="' + l + '"' + (t.level === l ? ' selected' : '') + '>' + l[0].toUpperCase() + l.slice(1) + '</option>').join('') + '</select></div>' +
    '<div class="field"><label>Category</label><input name="category" list="catList" maxlength="30" value="' + esc(t.category || 'Personal') + '"><datalist id="catList">' + cats.map((c) => '<option value="' + esc(c) + '">').join('') + '</datalist></div></div>' +
    '<div class="field-row"><div class="field"><label>Priority</label><select name="priority">' +
      ['High', 'Medium', 'Low'].map((p) => '<option' + (t.priority === p ? ' selected' : '') + '>' + p + '</option>').join('') + '</select></div>' +
    '<div class="field"><label>Points</label><input name="points" type="number" min="1" max="500" value="' + (t.points || 20) + '"></div></div>' +
    '<div class="field"><label>Deadline (optional — urgent tasks show on the desktop widget)</label><input name="due" type="date" value="' + esc(t.due || '') + '"></div>' +
    '<div class="field"><label>Checklist steps (one per line)</label><textarea name="subtasks" rows="3" placeholder="Collect transcript\nAsk teacher for letter\nSubmit application">' + esc((t.subtasks || []).map((x) => x.title).join('\n')) + '</textarea></div>' +
    '<div class="modal-actions"><button type="button" class="btn-soft" data-action="close-modal">Cancel</button>' +
    '<button type="submit" class="btn-dark">' + (task ? 'Save changes' : '+ Add task') + '</button></div></form>'
  );
  $('#taskForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const data = {
      title: String(fd.get('title')).trim(),
      level: String(fd.get('level')),
      category: String(fd.get('category')).trim() || 'Personal',
      priority: String(fd.get('priority')),
      points: Math.max(1, Math.min(500, parseInt(fd.get('points'), 10) || 20)),
      due: String(fd.get('due') || '') || null,
      subtasks: String(fd.get('subtasks') || '').split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 12)
        .map((title) => { const old = (t.subtasks || []).find((x) => x.title === title); return { title, done: !!(old && old.done) }; })
    };
    if (!data.title) return;
    if (task) Object.assign(task, data);
    else state.tasks.push(Object.assign({ id: uid(), createdAt: new Date().toISOString() }, data));
    saveState(); closeModal(); render();
    toast(task ? 'Task updated.' : 'Task added. Now go earn it, Ali.');
  });
  const input = $('#taskForm input[name=title]'); if (input) input.focus();
}

function checkinModal(task) {
  let enjoyment = 4;
  openModal(
    '<h3>✓ ' + esc(task.title) + '</h3><p class="modal-sub">Quick check-in — this log powers your streaks, insights and Monthly Review.</p>' +
    '<form id="checkinForm">' +
    '<div class="field-row"><div class="field"><label>Time taken (minutes)</label><input name="minutes" type="number" min="0" max="1440" placeholder="e.g. 25"></div>' +
    '<div class="field"><label>Time of day</label><select name="timeOfDay">' + ['Morning', 'Afternoon', 'Evening', 'Night'].map((x) => '<option' + (x === timeOfDay(new Date()) ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></div></div>' +
    '<div class="field"><label>How much did you enjoy it?</label><div class="stars" id="stars">' +
      [1, 2, 3, 4, 5].map((n) => '<button type="button" data-star="' + n + '" class="' + (n <= enjoyment ? 'on' : '') + '">★</button>').join('') + '</div></div>' +
    '<div class="field"><label>What felt hard or boring? (optional)</label><textarea name="note" maxlength="240" placeholder="Honest one-liner — future Ali will thank you"></textarea></div>' +
    '<div class="modal-actions"><button type="button" class="btn-soft" data-action="close-modal">Cancel</button>' +
    '<button type="submit" class="btn-dark">✓ Log completion +' + (task.points || 10) + ' pts</button></div></form>'
  );
  $$('#stars button').forEach((b) => b.addEventListener('click', () => {
    enjoyment = parseInt(b.dataset.star, 10);
    $$('#stars button').forEach((x) => x.classList.toggle('on', parseInt(x.dataset.star, 10) <= enjoyment));
  }));
  $('#checkinForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const minutes = parseInt(fd.get('minutes'), 10);
    state.logs = state.logs.filter((l) => !(l.taskId === task.id && l.periodKey === periodKey(task.level)));
    state.logs.push({
      id: uid(), taskId: task.id, title: task.title, level: task.level, category: task.category,
      periodKey: periodKey(task.level), date: todayKey(), status: 'done',
      minutes: isNaN(minutes) ? null : minutes, enjoyment,
      note: String(fd.get('note') || '').trim(), reason: '',
      timeOfDay: String(fd.get('timeOfDay')), at: new Date().toISOString(), points: task.points || 10
    });
    saveState(); closeModal();
    const stats = levelStats('daily');
    if (task.level === 'daily' && stats.total && stats.done === stats.total) { confetti(); toast('PERFECT DAY, Ali! Every daily task done.'); }
    else toast('Logged +' + (task.points || 10) + ' pts · Momentum ' + momentumScore() + ' · ' + currentStreak() + '-day streak');
    render();
  });
}

function skipModal(task) {
  openModal(
    '<h3>Skip “' + esc(task.title) + '”?</h3><p class="modal-sub">Skipping is allowed. Skipping silently is not — give a reason so the pattern stays honest.</p>' +
    '<form id="skipForm"><div class="field"><label>Reason (required)</label>' +
    '<textarea name="reason" required maxlength="240" placeholder="e.g. Sick today / exam prep took the whole evening"></textarea></div>' +
    '<div class="modal-actions"><button type="button" class="btn-soft" data-action="close-modal">Never mind, I\'ll do it</button>' +
    '<button type="submit" class="btn-dark">Skip with reason</button></div></form>'
  );
  $('#skipForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const reason = String(new FormData(e.target).get('reason') || '').trim();
    if (!reason) return;
    state.logs = state.logs.filter((l) => !(l.taskId === task.id && l.periodKey === periodKey(task.level)));
    state.logs.push({
      id: uid(), taskId: task.id, title: task.title, level: task.level, category: task.category,
      periodKey: periodKey(task.level), date: todayKey(), status: 'skipped',
      minutes: null, enjoyment: null, note: '', reason,
      timeOfDay: timeOfDay(new Date()), at: new Date().toISOString(), points: 0
    });
    saveState(); closeModal(); render();
    toast('⏭Skipped honestly. Tomorrow is a fresh board.');
  });
}

function settingsModal() {
  const s = state.settings;
  openModal(
    '<h3>Settings</h3><p class="modal-sub">Reminders tease you every 30 minutes while the app is running (quiet hours 21:30–09:00). Closing the window keeps it in the tray.</p>' +
    '<div class="toggle-row"><div><strong>30-minute reminders</strong><span>Desktop notification if today\'s tasks are not done</span></div>' +
    '<button class="switch' + (s.notifications ? ' on' : '') + '" id="swNotif" aria-label="Toggle notifications"></button></div>' +
    '<div class="toggle-row"><div><strong>Start on login</strong><span>Open Markbook automatically when Ubuntu starts</span></div>' +
    '<button class="switch' + (s.autostart ? ' on' : '') + '" id="swAuto" aria-label="Toggle autostart"></button></div>' +
    '<div class="toggle-row"><div><strong>Activity awareness</strong><span>Knows your current app (VS Code, Chrome…) and auto-logs focus. Titles never leave this laptop.</span></div>' +
    '<button class="switch' + (state.settings.activityTracking ? ' on' : '') + '" id="swActivity" aria-label="Toggle activity awareness"></button></div>' +
    '<div class="toggle-row"><div><strong>GitHub auto-detect</strong><span>Weekly GitHub task auto-completes when @' + esc(state.settings.githubUser || '') + ' pushes</span></div>' +
    '<button class="switch' + (state.settings.githubAuto ? ' on' : '') + '" id="swGithub" aria-label="Toggle GitHub auto-detect"></button></div>' +
    '<div class="toggle-row"><div><strong>Dark theme</strong><span>Match the widget and your wallpaper</span></div>' +
    '<button class="switch' + (state.settings.theme === 'dark' ? ' on' : '') + '" id="swTheme" aria-label="Toggle dark theme"></button></div>' +
    '<div class="toggle-row"><div><strong>YouTube upload auto-detect</strong><span>Daily YouTube task completes when a video goes live on Du und Du today</span></div>' +
    '<button class="switch' + (state.settings.youtubeAuto ? ' on' : '') + '" id="swYoutube" aria-label="Toggle YouTube auto-detect"></button></div>' +
    '<div class="toggle-row"><div><strong>Screen-time budgets</strong><span>Daily minutes before Markbook warns you</span></div>' +
    '<div style="display:flex;gap:8px;align-items:center"><label style="font-size:12px">Instagram <input id="budgetIg" type="number" min="0" max="600" style="width:64px" value="' + ((state.settings.budgets || {})['instagram.com'] || 20) + '"></label>' +
    '<label style="font-size:12px">YouTube <input id="budgetYt" type="number" min="0" max="600" style="width:64px" value="' + ((state.settings.budgets || {})['youtube.com'] || 90) + '"></label></div></div>' +
    '<div class="toggle-row"><div><strong>Desktop shortcut</strong><span>Add Markbook to your desktop and app menu — open it with a click, no terminal</span></div>' +
    '<button class="row-btn" data-action="install-shortcut">Create shortcut</button>' +
    '<button class="row-btn" data-action="gnome-layer">Fix widget layer</button>' +
    '<button class="row-btn" data-action="pet-home">Pet room wallpaper</button>' +
    '<button class="row-btn" data-action="store-icons">Store desktop icons in room</button></div>' +
    '<div class="toggle-row"><div><strong>Backup</strong><span>Export or import all your data as one JSON file</span></div>' +
    '<div style="display:flex;gap:8px"><button class="row-btn" data-action="export">Export</button><button class="row-btn" data-action="import">Import</button></div></div>' +
    '<div class="modal-actions"><button class="btn-soft" data-action="test-notif">Test notification</button>' +
    '<button class="btn-dark" data-action="close-modal">Done</button></div>'
  );
  $('#swNotif').addEventListener('click', (e) => {
    state.settings.notifications = !state.settings.notifications;
    e.currentTarget.classList.toggle('on', state.settings.notifications);
    saveState(); render();
    toast(state.settings.notifications ? 'Reminders ON — I will be watching every 30 min.' : 'Reminders OFF. You are on your own, Ali.');
  });
  $('#swActivity').addEventListener('click', (e) => {
    state.settings.activityTracking = !state.settings.activityTracking;
    e.currentTarget.classList.toggle('on', state.settings.activityTracking);
    if (!state.settings.activityTracking) nowActivity = null;
    saveState(); render();
    toast(state.settings.activityTracking ? 'Activity awareness ON.' : 'Activity awareness OFF — I see nothing.');
  });
  $('#swGithub').addEventListener('click', (e) => {
    state.settings.githubAuto = !state.settings.githubAuto;
    e.currentTarget.classList.toggle('on', state.settings.githubAuto);
    saveState();
    toast(state.settings.githubAuto ? 'GitHub auto-detect ON.' : 'GitHub auto-detect OFF.');
    if (state.settings.githubAuto) checkGithubPush();
  });
  const swTheme = $('#swTheme');
  if (swTheme) swTheme.addEventListener('click', (e) => {
    state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
    e.currentTarget.classList.toggle('on', state.settings.theme === 'dark');
    saveState(); render();
  });
  const swYoutube = $('#swYoutube');
  if (swYoutube) swYoutube.addEventListener('click', (e) => {
    state.settings.youtubeAuto = !state.settings.youtubeAuto;
    e.currentTarget.classList.toggle('on', state.settings.youtubeAuto);
    saveState();
    toast(state.settings.youtubeAuto ? 'YouTube auto-detect ON.' : 'YouTube auto-detect OFF.');
    if (state.settings.youtubeAuto) checkYoutubeUpload();
  });
  const budgetWire = (id, site) => {
    const el = $(id);
    if (el) el.addEventListener('change', () => {
      state.settings.budgets = state.settings.budgets || {};
      state.settings.budgets[site] = Math.max(0, parseInt(el.value, 10) || 0);
      saveState(); toast('Budget saved: ' + site + ' ' + state.settings.budgets[site] + ' min/day.');
    });
  };
  budgetWire('#budgetIg', 'instagram.com');
  budgetWire('#budgetYt', 'youtube.com');
  $('#swAuto').addEventListener('click', async (e) => {
    state.settings.autostart = !state.settings.autostart;
    e.currentTarget.classList.toggle('on', state.settings.autostart);
    saveState();
    if (window.desktop && window.desktop.setAutostart) {
      const ok = await window.desktop.setAutostart(state.settings.autostart);
      toast(ok ? (state.settings.autostart ? 'Autostart ON — see you at login.' : 'Autostart OFF.') : 'Could not change autostart on this system.');
    } else {
      toast('Autostart works in the installed desktop app.');
    }
  });
}


/* ---------- YouTube upload auto-detect ---------- */
async function checkYoutubeUpload() {
  normalizeState();
  if (!state.settings.youtubeAuto || !window.desktop || !window.desktop.youtubeLatest) return;
  try {
    const r = await window.desktop.youtubeLatest(state.settings.youtubeChannelId);
    if (!r || !r.ok || !r.published) return;
    const pubDate = new Date(r.published);
    if (dkey(pubDate) !== todayKey()) return;
    const task = state.tasks.find((t) => t.level === 'daily' && /youtube/i.test(t.title + ' ' + t.category));
    if (task && ((logFor(task) || {}).status || 'open') === 'open') {
      state.logs.push({ id: uid(), taskId: task.id, periodKey: periodKey('daily'), date: todayKey(),
        status: 'done', minutes: 0, enjoyment: 0, note: 'Auto-detected upload: ' + (r.title || ''), via: 'youtube-auto', at: new Date().toISOString() });
      saveState(); render();
      toast('YouTube upload detected — daily task complete: ' + (r.title || 'new video'));
    }
  } catch (e) { /* offline is fine */ }
}
/* ---------- screen-time budgets ---------- */
const budgetWarned = {};
function checkBudgets() {
  normalizeState();
  const budgets = state.settings.budgets || {};
  const today = browsingToday();
  (today.topSites || []).forEach(({ site, minutes }) => {
    const limit = budgets[site];
    if (!limit) return;
    [80, 100].forEach((pct) => {
      const key = site + ':' + pct + ':' + todayKey();
      if (minutes >= (limit * pct) / 100 && !budgetWarned[key]) {
        budgetWarned[key] = true;
        const msg = site + ': ' + minutes + ' of ' + limit + ' min budget used (' + pct + '%).';
        toast(msg);
        if (window.desktop && window.desktop.notify) window.desktop.notify('Screen-time budget', msg);
      }
    });
  });
}

/* ---------- export / import ---------- */
function exportData() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'progress-tracker-backup-' + todayKey() + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast('Backup exported. Keep it somewhere safe.');
}
function importData(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result));
      if (!parsed || !Array.isArray(parsed.tasks) || !Array.isArray(parsed.logs)) throw new Error('bad file');
      state = Object.assign(seedState(), parsed);
      saveState(); closeModal(); render();
      toast('Backup imported. Welcome back, Ali.');
    } catch (e) { toast('That file is not a valid Markbook backup.'); }
  };
  reader.readAsText(file);
}

/* ---------- actions ---------- */
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;
  const task = el.dataset.id ? state.tasks.find((t) => t.id === el.dataset.id) : null;
  if (action === 'goto') { view = el.dataset.view; render(); }
  else if (action === 'new-task') taskFormModal(null, el.dataset.level);
  else if (action === 'edit-task' && task) taskFormModal(task);
  else if (action === 'delete-task' && task) {
    if (confirm('Delete "' + task.title + '"? Past logs stay in your history.')) {
      state.tasks = state.tasks.filter((t) => t.id !== task.id);
      saveState(); render(); toast('Task deleted.');
    }
  }
  else if (action === 'complete' && task) checkinModal(task);
  else if (action === 'skip' && task) skipModal(task);
  else if (action === 'undo' && task) {
    state.logs = state.logs.filter((l) => !(l.taskId === task.id && l.periodKey === periodKey(task.level)));
    saveState(); render(); toast('↩ Undone — task is open again.');
  }
  else if (action === 'buy-item') buyItem(el.dataset.id);
  else if (action === 'open-big-widget') { if (window.desktop && window.desktop.toggleBigWidget) window.desktop.toggleBigWidget().then((r) => toast(r && r.visible ? 'Desktop widget shown.' : 'Desktop widget hidden. Bring it back from here or the tray icon.')); else toast('The desktop widget works in the desktop app.'); }
  else if (action === 'open-widget') { if (window.desktop && window.desktop.openWidget) window.desktop.openWidget(); else toast('Mini widget works in the desktop app.'); }
  else if (action === 'github-check') { toast('Checking GitHub…'); checkGithubPush().then((r) => { if (r.ok && !r.pushedThisWeek) toast('No push this week yet, Ali. The weekly task is waiting.'); else if (!r.ok) toast('GitHub check failed: ' + r.error); }); }
  else if (action === 'close-modal') closeModal();
  else if (action === 'export') exportData();
  else if (action === 'import') $('#importFile').click();
  else if (action === 'save-journal') {
    const input = $('#journalInput');
    normalizeState();
    state.journal[todayKey()] = String(input ? input.value : '').trim().slice(0, 280);
    saveState(); render(); toast('Journal saved for today.');
  }
  else if (action === 'use-freeze') {
    normalizeState();
    const f = freezeInfo();
    const yesterday = addDays(todayKey(), -1);
    if (f.available <= 0) { toast('No streak freeze available yet.'); }
    else if (f.frozenDays.includes(yesterday)) { toast('Yesterday is already frozen.'); }
    else {
      state.freezes.used.push(yesterday);
      saveState(); render(); toast('Streak freeze used for ' + yesterday + '. Chain protected.');
    }
  }
  else if (action === 'toggle-subtask') {
    const task = state.tasks.find((t) => t.id === el.dataset.task);
    if (task && task.subtasks && task.subtasks[el.dataset.idx]) {
      task.subtasks[el.dataset.idx].done = !task.subtasks[el.dataset.idx].done;
      saveState(); render();
    }
  }
  else if (action === 'voice') {
    if (window.__voiceBusy) { if (window.__voiceStop) window.__voiceStop(); }
    else {
      window.__voiceBusy = true;
      (async () => {
        try {
          if (window.desktop && window.desktop.onVoiceProgress) {
            window.desktop.onVoiceProgress((pct) => toast('Downloading voice brain… ' + pct + '% (one time)'));
          }
          const r = await recordAndTranscribe((msg) => toast(msg));
          if (r) { toast((r.text ? '"' + r.text + '" — ' : '') + r.reply); speakReply(r.reply); }
          render();
        } catch (e) { toast('Microphone blocked. Allow mic access and try again.'); }
        window.__voiceBusy = false;
      })();
    }
  }
  else if (action === 'gnome-layer') {
    if (window.desktop && window.desktop.installGnomeExtension) {
      window.desktop.installGnomeExtension().then((r) =>
        toast(r && r.ok ? r.note : 'Could not install: ' + ((r && r.error) || 'unknown')));
    } else toast('Desktop app only.');
  }
  else if (action === 'pet-home') {
    if (window.desktop && window.desktop.petHome) window.desktop.petHome().then((r) => toast(r && r.ok ? r.note : 'Failed: ' + ((r && r.error) || 'unknown')));
  }
  else if (action === 'store-icons') {
    if (window.desktop && window.desktop.storeIcons) window.desktop.storeIcons().then((r) => toast(r && r.ok ? r.note : 'Failed: ' + ((r && r.error) || 'unknown')));
  }
  else if (action === 'install-shortcut') {
    if (window.desktop && window.desktop.installShortcut) {
      window.desktop.installShortcut().then((r) => {
        toast(r && r.ok ? 'Shortcut created. Markbook is now on your desktop and in the app menu.' : 'Could not create shortcut: ' + ((r && r.error) || 'unknown error'));
      });
    } else toast('Shortcuts work in the desktop app.');
  }
  else if (action === 'test-notif') {
    if (window.desktop && window.desktop.testNotification) window.desktop.testNotification();
    else toast('Notifications work in the installed desktop app.');
  }
  else if (action === 'timer-preset') {
    stopTimer(); timer.preset = parseInt(el.dataset.min, 10);
    timer.total = timer.left = timer.preset * 60; render();
  }
  else if (action === 'timer-toggle') {
    if (timer.running) { stopTimer(); el.textContent = 'Start Focus'; }
    else {
      timer.running = true; el.textContent = '⏸ Pause';
      timer.handle = setInterval(timerTick, 1000);
      toast('Focus ' + timer.preset + ' min. Phone down, Ali.');
    }
  }
  else if (action === 'timer-reset') { stopTimer(); timer.left = timer.total; render(); }
});
$('#nav').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-view]');
  if (b) { view = b.dataset.view; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
});
$('#btnSettings').addEventListener('click', settingsModal);
$('#btnBell').addEventListener('click', settingsModal);
$('#importFile').addEventListener('change', (e) => { if (e.target.files[0]) importData(e.target.files[0]); e.target.value = ''; });

/* browser fallback reminders (desktop app uses Electron notifications) */
setInterval(() => {
  if (window.desktop) return;
  const hour = new Date().getHours() + new Date().getMinutes() / 60;
  if (!state.settings.notifications || hour < 9 || hour > 21.5) return;
  const open = tasksFor('daily').filter((t) => !logFor(t));
  if (open.length && 'Notification' in window && Notification.permission === 'granted') {
    new Notification('Ali, momentum check ', { body: open.length + ' task(s) open today. Start with: ' + open[0].title });
  }
}, 30 * 60 * 1000);

/* ---------- XP shop ---------- */
const SHOP_ITEMS = [
  { id: 'cap', icon: '', name: 'Focus Cap', cost: 100, desc: 'For deep-work days' },
  { id: 'shades', icon: '', name: 'Momentum Shades', cost: 200, desc: '7-day streak energy' },
  { id: 'sword', icon: '', name: 'Streak Sword', cost: 350, desc: 'Cuts through excuses' },
  { id: 'shield', icon: '', name: 'Consistency Shield', cost: 500, desc: 'Protects the chain' },
  { id: 'crown', icon: '', name: 'Perfect Week Crown', cost: 800, desc: 'Royalty of routine' },
  { id: 'rocket', icon: '', name: 'Momentum Rocket', cost: 1200, desc: 'To the yearly goal' }
];
function pointsBalance() { return totalPoints() - ((state.shop && state.shop.spent) || 0); }
function equippedIcon() {
  const item = SHOP_ITEMS.find((i) => i.id === (state.shop && state.shop.equipped));
  return item ? item.icon : 'A';
}
function buyItem(id) {
  const item = SHOP_ITEMS.find((i) => i.id === id);
  if (!item) return;
  if (state.shop.owned.includes(id)) {
    state.shop.equipped = state.shop.equipped === id ? null : id;
    saveState(); render();
    toast(state.shop.equipped ? 'Equipped: ' + item.name : 'Unequipped ' + item.name);
    return;
  }
  if (pointsBalance() < item.cost) { toast('Need ' + item.cost + ' pts — you have ' + pointsBalance() + '. Earn more first, Ali.'); return; }
  state.shop.owned.push(id);
  state.shop.spent += item.cost;
  state.shop.equipped = id;
  saveState(); render(); confetti();
  toast('Bought and equipped ' + item.name + ' (-' + item.cost + ' pts)');
}

/* ---------- GitHub auto-detect ---------- */
async function checkGithubPush() {
  if (!state.settings.githubAuto || !state.settings.githubUser) return { ok: false, error: 'disabled' };
  const task = state.tasks.find((t) => t.level === 'weekly' && (/github/i.test(t.title) || /github/i.test(t.category || '')));
  if (!task) return { ok: false, error: 'no weekly GitHub task' };
  try {
    const res = await fetch('https://api.github.com/users/' + encodeURIComponent(state.settings.githubUser) + '/events/public?per_page=30');
    if (!res.ok) return { ok: false, error: 'github api ' + res.status };
    const events = await res.json();
    const push = events.find((e) => e.type === 'PushEvent' && isoWeekKey(new Date(e.created_at)) === isoWeekKey(new Date()));
    if (!push) return { ok: true, pushedThisWeek: false };
    state.githubLastPush = { repo: push.repo && push.repo.name, at: push.created_at };
    const existing = logFor(task);
    if (!existing || existing.status !== 'done') {
      state.logs = state.logs.filter((l) => !(l.taskId === task.id && l.periodKey === periodKey(task.level)));
      state.logs.push({
        id: uid(), taskId: task.id, title: task.title, level: task.level, category: task.category,
        periodKey: periodKey(task.level), date: dkey(new Date(push.created_at)), status: 'done',
        minutes: null, enjoyment: null, note: 'Auto-detected push to ' + ((push.repo && push.repo.name) || 'GitHub'),
        reason: '', timeOfDay: timeOfDay(new Date(push.created_at)), at: new Date().toISOString(),
        points: task.points || 10, via: 'github-auto'
      });
      saveState(); render();
      toast('GitHub push detected (' + (push.repo && push.repo.name) + ') — weekly task auto-completed +' + (task.points || 10) + ' pts');
    } else { saveState(); }
    return { ok: true, pushedThisWeek: true, repo: push.repo && push.repo.name, at: push.created_at };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
}

/* ---------- activity awareness (what Ali is doing now) ---------- */
let nowActivity = null; // {app, title, category, since, idleSeconds, source}
let activityFocusBank = 0; // productive minutes not yet logged as focus
const PRODUCTIVE = ['Coding', 'Study', 'German', 'Chess', 'YouTube Work', 'Writing'];
function activityToday() {
  const byCat = {};
  state.activity.filter((a) => a.date === todayKey()).forEach((a) => { byCat[a.category] = (byCat[a.category] || 0) + a.minutes; });
  return byCat;
}
function browsingToday() {
  const rows = state.activity.filter((a) => a.date === todayKey() && (a.site || a.category === 'YouTube' || a.category === 'Browsing' || a.category === 'Social Media'));
  const byVerdict = { learning: 0, productive: 0, neutral: 0, waste: 0 };
  const bySite = {};
  rows.forEach((a) => {
    byVerdict[a.verdict || 'neutral'] = (byVerdict[a.verdict || 'neutral'] || 0) + a.minutes;
    if (a.site) bySite[a.site] = (bySite[a.site] || 0) + a.minutes;
  });
  const videos = rows.filter((a) => a.title).slice(-8).reverse()
    .map((a) => ({ title: a.title, site: a.site, verdict: a.verdict, minutes: a.minutes }));
  return {
    learningMinutes: byVerdict.learning, wasteMinutes: byVerdict.waste,
    neutralMinutes: byVerdict.neutral, productiveMinutes: byVerdict.productive,
    topSites: Object.entries(bySite).sort((x, y) => y[1] - x[1]).slice(0, 5).map(([site, minutes]) => ({ site, minutes })),
    recentPages: videos
  };
}
function onActivityUpdate(act) {
  setTimeout(checkBudgets, 500);
  if (!state.settings.activityTracking) { nowActivity = null; return; }
  const prev = nowActivity;
  if (prev && act && prev.category === act.category && prev.app === act.app) act.since = prev.since;
  nowActivity = act;
  if (prev && act && (prev.category !== act.category || prev.title !== act.title)) {
    const mins = Math.round((Date.now() - prev.since) / 60000);
    if (mins >= 1 && prev.category !== 'Idle' && prev.category !== 'Unknown') {
      state.activity.push({ id: uid(), date: todayKey(), app: prev.app, category: prev.category, site: prev.site || '', verdict: prev.verdict || 'neutral', title: prev.site ? String(prev.title || '').slice(0, 140) : '', minutes: mins, at: new Date().toISOString() });
      if (state.activity.length > 2000) state.activity = state.activity.slice(-2000);
      if (PRODUCTIVE.includes(prev.category)) {
        activityFocusBank += mins;
        if (activityFocusBank >= 5) {
          state.focus.push({ id: uid(), date: todayKey(), minutes: activityFocusBank, kind: 'focus', at: new Date().toISOString(), via: 'activity' });
          activityFocusBank = 0;
        }
      }
      saveState();
      autoCompleteFromActivity();
    }
  }
  if (view === 'dashboard' && (!prev || prev.category !== act.category || prev.app !== act.app || prev.title !== act.title)) render();
}
function autoCompleteFromActivity() {
  const today = activityToday();
  const rules = [
    { match: /german/i, cats: ['German'], need: 20, label: 'German' },
    { match: /chess/i, cats: ['Chess'], need: 10, label: 'Chess' },
    { match: /youtube/i, cats: ['YouTube Work'], need: 20, label: 'YouTube work' }
  ];
  let changed = false;
  tasksFor('daily').forEach((t) => {
    if (logFor(t)) return;
    const rule = rules.find((r) => r.match.test(t.title + ' ' + t.category));
    if (!rule) return;
    const mins = rule.cats.reduce((n, c) => n + (today[c] || 0), 0);
    if (mins >= rule.need) {
      state.logs.push({ id: uid(), taskId: t.id, title: t.title, level: t.level, category: t.category,
        periodKey: periodKey(t.level), date: todayKey(), status: 'done', minutes: mins,
        enjoyment: null, note: 'Auto-completed: ' + mins + ' min ' + rule.label + ' detected', points: t.points,
        via: 'autopilot', at: new Date().toISOString() });
      changed = true;
      toast('Auto-completed: ' + t.title + ' (' + mins + ' min detected)');
    }
  });
  if (changed) { saveState(); render(); }
}
function nowCardHTML() {
  if (!state.settings.activityTracking) return '';
  const a = nowActivity;
  const today = activityToday();
  const top = Object.entries(today).sort((x, y) => y[1] - x[1]).slice(0, 3);
  let body;
  if (!a || a.category === 'Unknown') {
    body = '<p class="now-sub">Watching your active window… open VS Code, Chrome or a terminal and I will recognise it. (On Wayland some windows stay hidden — then I fall back to running apps.)</p>';
  } else if (a.category === 'Idle') {
    body = '<p class="now-sub">Idle for ' + Math.round((a.idleSeconds || 0) / 60) + ' min. Breaks count too — come back fresh.</p>';
  } else {
    const mins = Math.max(0, Math.round((Date.now() - a.since) / 60000));
    const open = tasksFor('daily').filter((t) => !logFor(t));
    let hint = '';
    if (a.category === 'Coding' && open.some((t) => /github|web|code/i.test(t.title + t.category))) hint = 'This feeds your coding goals — push when done and GitHub ticks itself. ';
    else if (a.category === 'German' && open.some((t) => /german/i.test(t.title))) hint = 'German task is open today — 20 min here and tell Muse "German done". ';
    else if (a.category === 'Chess' && open.some((t) => /chess/i.test(t.title))) hint = 'One finished game = Chess task done. ';
    else if (a.verdict === 'learning') hint = 'This counts as learning. Keep going — it is logged in your daily track.';
    else if (a.verdict === 'waste' && open.length) hint = 'Honesty check: this looks like time-wasting and ' + open.length + ' task(s) are open (' + open[0].title + ' first?). 20 min of this and I will nudge you.';
    else if (a.category === 'YouTube' && open.length) hint = 'Careful, Ali — ' + open.length + ' task(s) still open today: ' + open[0].title + ' first? ';
    else if (PRODUCTIVE.includes(a.category)) hint = 'Productive lane — this time auto-logs as focus. ';
    body = '<div class="now-main"><span class="now-dot"></span><strong>' + esc(a.app) + '</strong><span class="now-cat">' + esc(a.category) + '</span>' +
      '<span class="now-cat" style="background:' + (a.verdict === 'learning' ? '#e3e8dd;color:#3f6b4f' : a.verdict === 'waste' ? '#f0e0d4;color:#a03d1e' : '#ece7da;color:#6b5d43') + '">' + esc(a.verdict || 'neutral') + '</span>' +
      '<span class="now-mins">' + mins + ' min' + (a.openTabs ? ' · ' + a.openTabs + ' tabs' : '') + '</span></div>' +
      (a.title ? '<p class="now-title">' + esc(String(a.title).slice(0, 90)) + '</p>' : '') +
      (hint ? '<p class="now-sub">' + esc(hint) + '</p>' : '');
  }
  return '<section class="panel white now-card" style="margin-bottom:22px"><div class="panel-head"><h2>Right Now</h2>' +
    '<span class="hint">' + (top.length ? 'Today: ' + top.map(([c, m]) => esc(c) + ' ' + m + 'm').join(' · ') : 'Activity stays on this laptop') + '</span></div>' + body + '</section>';
}

/* ---------- Muse link (coach actions from chat) ---------- */
function findTask(query) {
  if (!query) return null;
  const q = String(query).trim().toLowerCase();
  return state.tasks.find((t) => t.id === query)
    || state.tasks.find((t) => t.title.toLowerCase() === q)
    || state.tasks.find((t) => t.title.toLowerCase().includes(q) || q.includes(t.title.toLowerCase()))
    || state.tasks.find((t) => (t.category || '').toLowerCase() === q)
    || null;
}
function freezeInfo() {
  const perfect = (() => { let n = 0; for (let i = 0; i < 365; i++) if (dayRatio(addDays(todayKey(), -i)) >= 1) n++; return n; })();
  const earned = Math.floor(perfect / 7);
  const used = ((state.freezes || {}).used || []).length;
  return { earned, used, available: Math.max(0, earned - used), frozenDays: (state.freezes || {}).used || [] };
}
function weeklyReport() {
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const key = addDays(todayKey(), -i);
    const logs = state.logs.filter((l) => l.date === key && l.status === 'done');
    const act = state.activity.filter((a) => a.date === key);
    days.push({
      date: key, done: logs.length, ratio: dayRatio(key),
      learning: act.filter((a) => a.verdict === 'learning').reduce((n, a) => n + a.minutes, 0),
      waste: act.filter((a) => a.verdict === 'waste').reduce((n, a) => n + a.minutes, 0),
      focus: state.focus.filter((f) => f.date === key && f.kind === 'focus').reduce((n, f) => n + f.minutes, 0)
    });
  }
  const sum = (k) => days.reduce((n, d) => n + d[k], 0);
  const best = days.slice().sort((a, b) => b.ratio - a.ratio)[0];
  const worst = days.slice().sort((a, b) => a.ratio - b.ratio)[0];
  return { days, tasksDone: sum('done'), learningMinutes: sum('learning'), wasteMinutes: sum('waste'),
    focusMinutes: sum('focus'), bestDay: best && best.date, worstDay: worst && worst.date,
    avgRatio: Math.round((days.reduce((n, d) => n + d.ratio, 0) / 7) * 100) };
}
function coachSummary() {
  const since = addDays(todayKey(), -14);
  const recent = state.logs.filter((l) => l.date >= since);
  const skipCount = {};
  recent.filter((l) => l.status === 'skipped').forEach((l) => { skipCount[l.title] = (skipCount[l.title] || 0) + 1; });
  const mostSkipped = Object.entries(skipCount).sort((a, b) => b[1] - a[1])[0] || null;
  const doneToday = state.logs.filter((l) => l.date === todayKey() && l.status === 'done')
    .map((l) => ({ title: l.title, minutes: l.minutes, enjoyment: l.enjoyment, points: l.points }));
  return {
    ok: true,
    date: todayKey(),
    daily: levelStats('daily'), weekly: levelStats('weekly'), monthly: levelStats('monthly'),
    openToday: tasksFor('daily').filter((t) => !logFor(t)).map((t) => t.title),
    doneToday,
    streak: currentStreak(), bestStreak: bestStreak(),
    momentum: momentumScore(), totalPoints: totalPoints(),
    focusMinutesToday: focusMinutesOn(todayKey(), 'focus'),
    pointsBalance: pointsBalance(), equipped: state.shop ? state.shop.equipped : null, githubLastPush: state.githubLastPush || null,
    now: nowActivity ? { app: nowActivity.app, title: nowActivity.title, site: nowActivity.site || '', url: nowActivity.url || '', category: nowActivity.category, verdict: nowActivity.verdict || 'neutral', openTabs: nowActivity.openTabs, minutes: Math.round((Date.now() - nowActivity.since) / 60000), idleSeconds: nowActivity.idleSeconds || 0 } : null,
    browsingToday: browsingToday(),
    screenTimeToday: (() => {
      const rows = state.activity.filter((a) => a.date === todayKey());
      const byApp = {}; const bySite = {};
      rows.forEach((a) => { byApp[a.app || a.category] = (byApp[a.app || a.category] || 0) + a.minutes;
        if (a.site) bySite[a.site] = (bySite[a.site] || 0) + a.minutes; });
      const top = (o) => Object.entries(o).sort((x, y) => y[1] - x[1]).slice(0, 6).map(([name, minutes]) => ({ name, minutes }));
      return { totalMinutes: rows.reduce((n, a) => n + a.minutes, 0), topApps: top(byApp), topSites: top(bySite) };
    })(),
    activityToday: activityToday(),
    mostSkippedLast14d: mostSkipped ? { title: mostSkipped[0], skips: mostSkipped[1] } : null,
    tasks: state.tasks.map((t) => ({ id: t.id, title: t.title, level: t.level, category: t.category, due: t.due || null,
      link: t.link || null, auto: !!t.auto, status: (logFor(t) || {}).status || 'open',
      watchedMinutes: t.link ? state.activity.filter((a) => a.title && t.title.toLowerCase().includes(String(a.title).toLowerCase().slice(0, 24))).reduce((n, a) => n + a.minutes, 0) : 0 })),
    journalToday: (state.journal || {})[todayKey()] || '',
    freezes: freezeInfo(),
    weeklyReport: weeklyReport(),
    urgent: state.tasks
      .filter((t) => ((logFor(t) || {}).status || 'open') === 'open' && t.due)
      .sort((a, b) => String(a.due).localeCompare(String(b.due)))
      .slice(0, 6)
      .map((t) => ({ title: t.title, level: t.level, category: t.category, due: t.due, link: t.link || null, status: 'open', subtasks: t.subtasks || [] }))
  };
}
function applyLinkAction(action, p) {
  if (action === 'summary') return coachSummary();
  if (action === 'journal-set') {
    normalizeState();
    state.journal[todayKey()] = String(p.text || '').slice(0, 280);
    saveState(); render();
    return { ok: true, journalToday: state.journal[todayKey()] };
  }
  if (action === 'set-subtasks') {
    const task = findTask(p.task);
    if (!task) return { ok: false, error: 'task not found' };
    task.subtasks = (p.subtasks || []).slice(0, 12).map((x) =>
      typeof x === 'string' ? { title: x, done: false } : { title: String(x.title || ''), done: !!x.done });
    saveState(); render();
    return { ok: true, task: task.title, subtasks: task.subtasks, summary: coachSummary() };
  }
  if (action === 'complete-subtask') {
    const task = findTask(p.task);
    if (!task || !task.subtasks) return { ok: false, error: 'task/subtasks not found' };
    const sub = task.subtasks.find((x) => x.title.toLowerCase().includes(String(p.step || '').toLowerCase()));
    if (!sub) return { ok: false, error: 'step not found' };
    sub.done = true; saveState(); render();
    return { ok: true, task: task.title, step: sub.title, summary: coachSummary() };
  }
  if (action === 'github-check') return checkGithubPush().then((r) => Object.assign(r, { summary: coachSummary() }));
  if (action === 'delete-tasks') {
    const titles = p.titles || [];
    const before = state.tasks.length;
    state.tasks = state.tasks.filter((t) => !titles.includes(t.title));
    saveState(); render();
    return { ok: true, deleted: before - state.tasks.length, remaining: state.tasks.length };
  }
  if (action === 'fix-yearly') {
    const titles = p.titles || [];
    let fixed = 0;
    state.tasks.forEach((t) => { if (titles.includes(t.title)) { t.level = 'yearly'; fixed++; } });
    saveState(); render();
    return { ok: true, fixed };
  }
  if (action === 'add-task') {
    const title = String(p.title || '').trim().slice(0, 90);
    if (!title) return { ok: false, error: 'title required' };
    if (p.link) {
      const existing = state.tasks.find((t) => t.link === p.link);
      if (existing) return { ok: true, created: false, task: existing.title };
    }
    const level = ['daily', 'weekly', 'monthly', 'yearly'].includes(p.level) ? p.level : 'daily';
    const task = {
      id: uid(), title, level,
      category: String(p.category || 'Personal').slice(0, 30),
      priority: ['High', 'Medium', 'Low'].includes(p.priority) ? p.priority : 'Medium',
      points: Math.max(1, Math.min(500, parseInt(p.points, 10) || (level === 'daily' ? 20 : level === 'weekly' ? 40 : 100))),
      due: p.due || null, link: p.link || null, auto: !!p.auto, subtasks: (p.subtasks || []).map((x) => typeof x === 'string' ? { title: x, done: false } : x),
      createdAt: new Date().toISOString()
    };
    state.tasks.push(task);
    saveState(); render();
    return { ok: true, created: true, task: task.title };
    saveState(); render();
    toast('Muse added: ' + title);
    return { ok: true, added: task, summary: coachSummary() };
  }
  if (action === 'focus') {
    const minutes = Math.max(1, Math.min(1440, parseInt(p.minutes, 10) || 0));
    if (!minutes) return { ok: false, error: 'minutes required' };
    state.focus.push({ id: uid(), date: todayKey(), minutes, kind: p.kind === 'break' ? 'break' : 'focus', at: new Date().toISOString() });
    saveState(); render();
    return { ok: true, focusMinutesToday: focusMinutesOn(todayKey(), 'focus') };
  }
  const task = findTask(p.task || p.title || p.id);
  if (!task) return { ok: false, error: 'task not found', tasks: state.tasks.map((t) => t.title) };
  if (action === 'undo') {
    state.logs = state.logs.filter((l) => !(l.taskId === task.id && l.periodKey === periodKey(task.level)));
    saveState(); render(); toast('↩ Muse undid: ' + task.title);
    return { ok: true, undone: task.title, summary: coachSummary() };
  }
  if (action === 'complete' || action === 'skip') {
    if (action === 'skip' && !String(p.reason || '').trim()) return { ok: false, error: 'skip reason required' };
    const minutes = parseInt(p.minutes, 10);
    state.logs = state.logs.filter((l) => !(l.taskId === task.id && l.periodKey === periodKey(task.level)));
    state.logs.push({
      id: uid(), taskId: task.id, title: task.title, level: task.level, category: task.category,
      periodKey: periodKey(task.level), date: todayKey(),
      status: action === 'complete' ? 'done' : 'skipped',
      minutes: action === 'complete' && !isNaN(minutes) ? minutes : null,
      enjoyment: action === 'complete' ? Math.max(1, Math.min(5, parseInt(p.enjoyment, 10) || 4)) : null,
      note: String(p.note || '').slice(0, 240),
      reason: action === 'skip' ? String(p.reason).slice(0, 240) : '',
      timeOfDay: timeOfDay(new Date()), at: new Date().toISOString(),
      points: action === 'complete' ? (task.points || 10) : 0,
      via: 'muse-chat'
    });
    saveState(); render();
    const stats = levelStats('daily');
    if (action === 'complete' && task.level === 'daily' && stats.total && stats.done === stats.total) {
      confetti(); toast('PERFECT DAY, Ali! Every daily task done.');
    } else {
      toast(action === 'complete' ? 'Muse logged: ' + task.title + ' +' + (task.points || 10) + ' pts' : '⏭Muse skipped: ' + task.title);
    }
    return { ok: true, task: task.title, status: action === 'complete' ? 'done' : 'skipped', summary: coachSummary() };
  }
  return { ok: false, error: 'unknown action: ' + action };
}

/* ---------- init ---------- */
(async function init() {
  await loadState();
  if (window.desktop && window.desktop.getAutostart) {
    try { state.settings.autostart = await window.desktop.getAutostart(); } catch (e) { /* ignore */ }
  }
  saveState();
  render();
  if (window.desktop && window.desktop.onLinkAction) window.desktop.onLinkAction(applyLinkAction);
  if (window.desktop && window.desktop.onActivity) window.desktop.onActivity(onActivityUpdate);
  checkGithubPush();
  setInterval(checkGithubPush, 30 * 60 * 1000);
checkYoutubeUpload();
setInterval(checkYoutubeUpload, 30 * 60 * 1000);
})();

const ACT_COLORS = { Coding: '#2563eb', German: '#d97706', Chess: '#7c3aed', YouTube: '#dc2626',
  Study: '#059669', 'AI Study': '#0891b2', Social: '#db2777', Idle: '#d8d2c2', Browsing: '#64748b', Other: '#a8a29e' };
async function fillActivityMap() {
  const el = document.getElementById('activityMap');
  if (!el || !window.desktop || !window.desktop.screenJournal) return;
  const entries = await window.desktop.screenJournal();
  if (!entries.length) { el.innerHTML = '<p style="font-size:14px;opacity:.75">No screen activity noted yet today. Keep Markbook running and your day will paint itself here.</p>'; return; }
  const totals = {};
  let blocks = '';
  entries.forEach((e, i) => {
    const start = new Date(e.at);
    const end = i + 1 < entries.length ? new Date(entries[i + 1].at) : new Date();
    const mins = Math.max(0, (end - start) / 60000);
    totals[e.category] = (totals[e.category] || 0) + mins;
    const left = ((start.getHours() * 60 + start.getMinutes()) / 1440) * 100;
    const width = Math.max(.25, (mins / 1440) * 100);
    const color = ACT_COLORS[e.category] || ACT_COLORS.Other;
    blocks += '<div title="' + esc(e.time + ' · ' + e.app + ' · ' + (e.title || e.category)) + '" style="position:absolute;left:' + left + '%;width:' + width + '%;top:0;bottom:0;background:' + color + ';border-radius:2px"></div>';
  });
  const hours = [0, 3, 6, 9, 12, 15, 18, 21, 24].map((h) =>
    '<span style="position:absolute;left:' + (h / 24 * 100) + '%;transform:translateX(-50%);font-size:11px;opacity:.65">' + String(h).padStart(2, '0') + ':00</span>').join('');
  const legend = Object.entries(totals).sort((a, b) => b[1] - a[1]).map(([cat, mins]) =>
    '<span style="display:inline-flex;align-items:center;gap:6px;margin:0 14px 6px 0;font-size:13px"><span style="width:12px;height:12px;border-radius:3px;background:' + (ACT_COLORS[cat] || ACT_COLORS.Other) + '"></span>' + esc(cat) + ' <strong>' + Math.round(mins) + 'm</strong></span>').join('');
  el.innerHTML =
    '<div style="position:relative;height:44px;background:#efe9da;border-radius:8px;overflow:hidden;margin-bottom:6px">' + blocks + '</div>' +
    '<div style="position:relative;height:18px;margin-bottom:12px">' + hours + '</div>' +
    '<div>' + legend + '</div>' +
    '<p style="font-size:13px;opacity:.75;margin-top:6px">Hover any block to see exactly what was on screen. ' + entries.length + ' screen changes noted today.</p>';
}

async function fillNews() {
  const el = document.getElementById('newsPanel');
  if (!el || !window.desktop || !window.desktop.fetchNews) return;
  const items = await window.desktop.fetchNews();
  if (!items.length) { el.innerHTML = '<p style="font-size:14px;opacity:.75">News unavailable right now (offline?).</p>'; return; }
  el.innerHTML = items.map((n) =>
    '<div class="list-row"><div class="list-info"><strong style="white-space:normal">' + esc(n.title) + '</strong>' +
    '<span>Hacker News · ' + (n.points || 0) + ' points</span></div>' +
    '<button class="row-btn" data-news-url="' + esc(n.url) + '">Read</button></div>').join('');
  el.querySelectorAll('[data-news-url]').forEach((b) => b.addEventListener('click', () => {
    if (window.desktop.openExternal) window.desktop.openExternal(b.dataset.newsUrl);
  }));
}
