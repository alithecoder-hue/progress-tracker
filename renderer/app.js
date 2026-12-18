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
  const mk = (title, level, category, priority, points) => ({ id: uid() + title.length, title, level, category, priority, points, plan: true, createdAt: new Date().toISOString() });
  return {
    version: 1,
    // 6-month plan + real routine only. No random/fake seeded tasks.
    // Target (18 Jun 2027): 2–3 strong certificates + 3 GitHub projects +
    // German progress + channels alive → month → week → day below.
    tasks: [
      mk('Coursera course session', 'daily', 'Career', 'High', 25),
      mk('YouTube video', 'daily', 'YouTube', 'High', 30),
      mk('German 20 min', 'daily', 'German', 'High', 20),
      mk('Chess game', 'daily', 'Chess', 'Medium', 15),
      mk('Coding practice 45 min', 'daily', 'Coding', 'High', 25),
      mk('Ubuntu pro tip (10 min)', 'daily', 'Coding', 'Medium', 10),
      mk('AI tool discovery (10 min)', 'daily', 'Coding', 'Medium', 10),
      mk('IT fundamentals (20 min)', 'daily', 'Coding', 'Medium', 15),
      mk('Random video (15-30 min)', 'daily', 'Learning', 'Medium', 10),
      mk('GitHub push + README update', 'weekly', 'Coding', 'High', 40),
      mk('LinkedIn post: this week’s learning/project', 'weekly', 'Career', 'High', 40),
      mk('Coursera project milestone (this month’s project)', 'monthly', 'Career', 'High', 100),
      mk('LinkedIn profile update (headline/projects/certificates)', 'monthly', 'Career', 'Medium', 50),
      mk('Coursera: 2–3 strong certificates + 3 GitHub projects', 'yearly', 'Career', 'High', 300)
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
  if (!raw) { try { raw = (window.__markbookStore && window.__markbookStore.get('progress-tracker-v1')) || localStorage.getItem('progress-tracker-v1'); } catch (e) { /* ignore */ } }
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
  if (!Array.isArray(state.phoneActivity)) state.phoneActivity = [];
  if (!Array.isArray(state.phoneReports)) state.phoneReports = [];
  if (!state.phoneLock) state.phoneLock = { active:false, code:'', startedAt:null, expiresAt:null, minutes:25, source:'', unlockRequested:false, attempts:0, verifyBlockedUntil:null };
  if (!state.phoneLimits) state.phoneLimits = { 'com.instagram.android':20, 'com.facebook.katana':15, 'com.google.android.youtube':60, 'com.zhiliaoapp.musically':10 };
  if (typeof ensureCourseraPlan === 'function') ensureCourseraPlan();
}
function normalizeState() {
  (state.tasks || []).forEach((t) => {
    if (!t.category) t.category = 'Personal';
    if (!t.priority) t.priority = 'Medium';
    if (!t.points) t.points = 10;
    if (!t.level) t.level = 'daily';
  });
}
function saveState(opts) {
  if (!(opts && opts.preserveUpdatedAt)) state.updatedAt = new Date().toISOString();
  const json = JSON.stringify(state);
  try { if (window.__markbookStore) window.__markbookStore.set('progress-tracker-v1', json); localStorage.setItem('progress-tracker-v1', json); } catch (e) { /* ignore */ }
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
  const examDays = new Set(((state.settings||{}).examDays) || []);
  let guard = 0;
  while (guard++ < 3650) {
    if (dayRatio(key) > 0 || frozen.has(key)) streak++;
    else if (!examDays.has(key)) break; // exam day bridges, does not count
    key = addDays(key, -1);
  }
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
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeModal();
  const tag=(e.target&&e.target.tagName)||'';
  if ((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='k') { e.preventDefault(); openPalette(); return; }
  if (tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT') return;
  if (e.key==='?') openShortcuts();
  else if (e.key.toLowerCase()==='v') { const b=document.querySelector('[data-action="voice"]'); if(b) b.click(); }
  else if (/^[1-9]$/.test(e.key)) { const views=['dashboard','daily','german','coding','career','weekly','monthly','year','review']; view=views[Number(e.key)-1]; render(); }
});

/* ---------- focus timer ---------- */
const timer = { total: 25 * 60, left: 25 * 60, running: false, handle: null, preset: 25 };
function fmtClock(s) { return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); }
function timerTick() {
  if (timer.left > 0) { timer.left--; const el = $('#timerClock'); if (el) el.textContent = fmtClock(timer.left); return; }
  stopTimer();
  state.focus.push({ id: uid(), date: todayKey(), minutes: timer.preset, kind: 'focus', at: new Date().toISOString() });
  // a short earned break is logged too, so Tracker Detail shows focus vs break
  state.focus.push({ id: uid(), date: todayKey(), minutes: Math.max(3, Math.round(timer.preset / 5)), kind: 'break', at: new Date().toISOString() });
  saveState(); confetti(); toast('Focus session complete — ' + fmtMins(timer.preset) + ' logged. Take your break, Ali.');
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

/* ---------- v4 analytics helpers (real data, graceful empty states) ---------- */
const V4_COLORS = { lime:'#b7f04a', cyan:'#38d6c4', violet:'#9b8cff', coral:'#ff7a59', amber:'#ffb84d', pink:'#ff6fae', blue:'#5ea8f2', muted:'#8b93a7' };
function dayIndex() { return Math.floor((Date.now() - new Date(new Date().getFullYear(), 0, 0)) / 86400000); }
function fmtMins(m) { m = Math.max(0, Math.round(m || 0)); const h = Math.floor(m / 60), mm = m % 60; if (!h) return mm + (mm === 1 ? ' min' : ' mins'); if (!mm) return h + (h === 1 ? ' hour' : ' hours'); return h + (h === 1 ? ' hour ' : ' hours ') + mm + (mm === 1 ? ' min' : ' mins'); }
function fmtMinsShort(m) { m = Math.max(0, Math.round(m || 0)); const h = Math.floor(m / 60), mm = m % 60; return h ? (mm ? h + 'h ' + mm + 'm' : h + 'h') : mm + 'm'; }
function deadlinesSoon(hours) {
  const now = Date.now(); const limit = now + (hours || 72) * 3600000;
  return state.tasks.filter((t) => t.due && ((logFor(t) || {}).status || 'open') === 'open')
    .map((t) => ({ task:t, at:new Date(t.due + 'T23:59:59').getTime() }))
    .filter((x) => x.at <= limit).sort((a,b)=>a.at-b.at);
}
function inferredEnergy() {
  const h = new Date().getHours() + new Date().getMinutes()/60;
  let score = h < 5 ? 28 : h < 8 ? 52 : h < 11 ? 78 : h < 14 ? 64 : h < 17 ? 72 : h < 20 ? 82 : h < 22.5 ? 68 : 42;
  const today = activityToday();
  const waste = (today['Social Media']||0)+(today['Streaming']||0);
  const productive = PRODUCTIVE.reduce((n,c)=>n+(today[c]||0),0);
  const idle = nowActivity && nowActivity.category === 'Idle' ? Math.round((nowActivity.idleSeconds||0)/60) : 0;
  score += Math.min(10, productive/12) - Math.min(16, waste/8) - Math.min(12, idle/3);
  if (nowActivity && PRODUCTIVE.includes(nowActivity.category)) score += 6;
  if (nowActivity && nowActivity.verdict === 'waste') score -= 8;
  score = Math.max(5, Math.min(98, Math.round(score)));
  const label = score >= 75 ? 'Peak' : score >= 60 ? 'Steady' : score >= 45 ? 'Dipping' : 'Low';
  const why = 'Inferred from time of day, ' + fmtMins(productive) + ' productive screen time, ' + fmtMins(waste) + ' waste' + (idle ? ', ' + fmtMins(idle) + ' idle' : '') + '. No manual input.';
  return { score, label, why, productive, waste };
}
function learnedBestTimes() {
  const lanes = [
    { key:'German', match:/german/i, fallback:'15:00' },
    { key:'Coding', match:/cod|github|web/i, fallback:'21:00' },
    { key:'YouTube upload', match:/youtube/i, fallback:'18:20' },
    { key:'LinkedIn', match:/linkedin|career/i, fallback:'13:10' }
  ];
  return lanes.map((lane) => {
    const hours = {};
    state.logs.filter((l)=>l.status==='done' && lane.match.test((l.title||'')+' '+(l.category||'')) && l.at)
      .forEach((l)=>{ const h=new Date(l.at).getHours(); hours[h]=(hours[h]||0)+1; });
    state.activity.filter((a)=>lane.match.test((a.category||'')+' '+(a.app||'')+' '+(a.title||'')) && a.at && a.verdict!=='waste')
      .forEach((a)=>{ const h=new Date(a.at).getHours(); hours[h]=(hours[h]||0)+(a.minutes||1); });
    const best = Object.entries(hours).sort((a,b)=>b[1]-a[1])[0];
    return { lane:lane.key, time:best ? String(best[0]).padStart(2,'0')+':00' : lane.fallback, learned:!!best };
  });
}
function behaviourInsights() {
  const byCat = {};
  state.activity.forEach((a)=>{ if(!byCat[a.category]) byCat[a.category]={mins:0,waste:0,learning:0}; byCat[a.category].mins+=a.minutes||0; if(a.verdict==='waste')byCat[a.category].waste+=a.minutes||0; if(a.verdict==='learning')byCat[a.category].learning+=a.minutes||0; });
  const rows = Object.entries(byCat).sort((a,b)=>b[1].mins-a[1].mins).slice(0,5);
  if (!rows.length) return '<p class="v4-empty">Behaviour learning starts as screen activity is recorded. Nothing is guessed as real data.</p>';
  return rows.map(([cat,v])=>{
    const verdict = v.waste > v.mins*.55 ? 'Drains you' : v.learning > v.mins*.4 || PRODUCTIVE.includes(cat) ? 'Feeds your goals' : 'Neutral';
    const pct = Math.min(100, Math.round(v.mins / Math.max(1, rows[0][1].mins) * 100));
    return '<div class="v4-behaviour"><div><strong>'+esc(cat)+'</strong><span>'+verdict+' · '+fmtMins(v.mins)+' recorded</span></div><div class="v4-track"><i style="width:'+pct+'%"></i></div></div>';
  }).join('');
}
function smartInsights() {
  const e=inferredEnergy(), b=browsingToday(), w=weeklyReport(), best=learnedBestTimes();
  const out=[];
  out.push(e.score>=65 ? 'Energy is '+e.label.toLowerCase()+' ('+e.score+'). Put the hardest open lane first, not inbox work.' : 'Energy is '+e.label.toLowerCase()+' ('+e.score+'). Start with a 15-minute win, then reassess.');
  if (b.wasteMinutes > b.learningMinutes && b.wasteMinutes>0) out.push('Waste is beating learning today ('+fmtMins(b.wasteMinutes)+' vs '+fmtMins(b.learningMinutes)+'). Close one loop before opening another tab.');
  else if (b.learningMinutes>0) out.push('Learning is ahead of waste today ('+fmtMins(b.learningMinutes)+' vs '+fmtMins(b.wasteMinutes)+'). Protect that ratio.');
  out.push('Best learned slot: '+best.map(x=>x.lane+' '+x.time+(x.learned?'':' (starting estimate)')).join(' · ')+'.');
  if (w.tasksDone===0) out.push('No completions in the last 7 days are recorded yet. The plan stays small until real wins appear.');
  else out.push('Last 7 days: '+w.tasksDone+' completions, '+fmtMins(w.focusMinutes)+' focus, average day '+w.avgRatio+'%.');
  return out;
}
function tickerItems() {
  const items=[];
  if (nowActivity && nowActivity.category!=='Unknown') items.push('Now: '+nowActivity.app+' · '+nowActivity.category+(nowActivity.detail?' · '+nowActivity.detail:''));
  deadlinesSoon(72).slice(0,3).forEach(x=>items.push('Important: '+x.task.title+' due '+x.task.due));
  try { const c=courseraStatus(); items.push('Coursera Day '+c.day+'/'+c.total+': '+c.phase.name+(c.doneToday?' · done today ✓':' · 1-hour session open')); } catch(e) {}
  state.logs.filter(l=>l.status==='done').slice(-3).reverse().forEach(l=>items.push('Done: '+l.title));
  const b=browsingToday(); if(b.learningMinutes||b.wasteMinutes) items.push('Browsing today: learning '+fmtMins(b.learningMinutes)+' · waste '+fmtMins(b.wasteMinutes));
  if(!items.length) items.push('Live activity will appear here as Markbook observes your screen','Deadlines inside 72 hours will surface automatically');
  return items;
}
function lineChartSVG() {
  const pts=[]; for(let i=13;i>=0;i--){ const k=addDays(todayKey(),-i); pts.push({k,v:Math.round(dayRatio(k)*100),focus:focusMinutesOn(k,'focus')}); }
  const W=640,H=190,P=28, max=100;
  const xy=pts.map((p,i)=>[P+i*(W-P*2)/(pts.length-1), H-P-(p.v/max)*(H-P*2)]);
  const path=xy.map((p,i)=>(i?'L':'M')+p[0].toFixed(1)+' '+p[1].toFixed(1)).join(' ');
  const area=path+' L'+xy[xy.length-1][0]+' '+(H-P)+' L'+xy[0][0]+' '+(H-P)+' Z';
  const has=pts.some(p=>p.v>0||p.focus>0);
  return '<svg class="v4-chart" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="Momentum completion chart last 14 days">' +
    [0,25,50,75,100].map(v=>{const y=H-P-v/100*(H-P*2);return '<line x1="'+P+'" x2="'+(W-P)+'" y1="'+y+'" y2="'+y+'" class="v4-grid"/><text x="2" y="'+(y+4)+'" class="v4-axis">'+v+'</text>';}).join('') +
    '<path d="'+area+'" class="v4-area"/><path d="'+path+'" class="v4-line"/>' +
    xy.map((p,i)=>'<circle cx="'+p[0]+'" cy="'+p[1]+'" r="4" class="v4-dot"><title>'+pts[i].k+': '+pts[i].v+'% daily done · '+fmtMins(pts[i].focus)+' focus</title></circle>').join('') +
    '</svg>' + (has?'':'<p class="v4-empty">No completions recorded in the last 14 days yet — the line will move with real check-ins.</p>');
}
function donutSVG() {
  const b=browsingToday(); const act=activityToday();
  let parts=[['Learning',b.learningMinutes,V4_COLORS.cyan],['Productive',b.productiveMinutes,V4_COLORS.lime],['Neutral',b.neutralMinutes,V4_COLORS.muted],['Waste',b.wasteMinutes,V4_COLORS.coral]];
  if(!parts.some(p=>p[1]>0)) parts=Object.entries(act).sort((a,b)=>b[1]-a[1]).slice(0,4).map(([k,v],i)=>[k,v,[V4_COLORS.cyan,V4_COLORS.lime,V4_COLORS.violet,V4_COLORS.amber][i]]);
  const total=parts.reduce((n,p)=>n+p[1],0); const r=70,c=2*Math.PI*r; let off=0;
  const circles=total?parts.map(p=>{const len=c*p[1]/total;const s='<circle cx="90" cy="90" r="'+r+'" fill="none" stroke="'+p[2]+'" stroke-width="24" stroke-dasharray="'+len+' '+(c-len)+'" stroke-dashoffset="'+(-off)+'" transform="rotate(-90 90 90)"><title>'+esc(p[0])+' '+fmtMins(p[1])+'</title></circle>';off+=len;return s;}).join('')
    :'<circle cx="90" cy="90" r="'+r+'" fill="none" stroke="var(--v4-line)" stroke-width="24"/>';
  return '<div class="v4-donut-wrap"><svg viewBox="0 0 180 180" class="v4-donut">'+circles+'<text x="90" y="86" text-anchor="middle" class="v4-donut-num">'+fmtMins(total)+'</text><text x="90" y="108" text-anchor="middle" class="v4-axis">screen today</text></svg>' +
    '<div class="v4-legend">'+(parts.length?parts.map(p=>'<span><i style="background:'+p[2]+'"></i>'+esc(p[0])+' <strong>'+fmtMins(p[1])+'</strong></span>').join(''):'<span>No screen activity recorded yet today.</span>')+'</div></div>';
}
function stackedBarsHTML() {
  const monday=new Date(); monday.setDate(monday.getDate()-((monday.getDay()+6)%7));
  const days=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map((name,i)=>{const d=new Date(monday);d.setDate(monday.getDate()+i);const k=dkey(d);
    const act=state.activity.filter(a=>a.date===k);
    return {name,k,focus:focusMinutesOn(k,'focus'),brk:focusMinutesOn(k,'break'),
      learning:act.filter(a=>a.verdict==='learning').reduce((n,a)=>n+a.minutes,0),
      waste:act.filter(a=>a.verdict==='waste').reduce((n,a)=>n+a.minutes,0)};});
  const max=Math.max(45,...days.map(d=>d.focus+d.learning+d.waste));
  return '<div class="v4-stacked">'+days.map(d=>{const h=v=>Math.max(0,Math.round(v/max*150));
    return '<div class="v4-stack-col" title="'+d.k+' focus '+fmtMins(d.focus)+' learning '+fmtMins(d.learning)+' waste '+fmtMins(d.waste)+'"><div class="v4-stack"><i class="waste" style="height:'+h(d.waste)+'px"></i><i class="learning" style="height:'+h(d.learning)+'px"></i><i class="focus" style="height:'+h(d.focus)+'px"></i></div><span class="'+(d.k===todayKey()?'today':'')+'">'+d.name+'</span></div>';}).join('')+'</div>' +
    '<div class="v4-legend inline"><span><i style="background:'+V4_COLORS.lime+'"></i>Focus</span><span><i style="background:'+V4_COLORS.cyan+'"></i>Learning</span><span><i style="background:'+V4_COLORS.coral+'"></i>Waste</span></div>';
}
function consistencyHeatmapHTML(weeks) {
  weeks=weeks||26; const today=new Date(); const start=new Date(today); start.setDate(today.getDate()-((today.getDay()+6)%7)-(weeks-1)*7);
  let cells='';
  for(let col=0;col<weeks;col++) for(let row=0;row<7;row++){const d=new Date(start);d.setDate(start.getDate()+col*7+row);const k=dkey(d);
    if(d>today){cells+='<i class="v4-heat future"></i>';continue;}
    const r=dayRatio(k); const lvl=r>=1?4:r>=.66?3:r>=.34?2:r>0?1:0;
    cells+='<i class="v4-heat l'+lvl+(k===todayKey()?' today':'')+'" title="'+k+' · '+Math.round(r*100)+'% daily done"></i>';}
  return '<div class="v4-heatmap" style="grid-template-columns:repeat('+weeks+',1fr)">'+cells+'</div><div class="v4-heat-scale"><span>Less</span><i class="v4-heat l0"></i><i class="v4-heat l1"></i><i class="v4-heat l2"></i><i class="v4-heat l3"></i><i class="v4-heat l4"></i><span>More</span></div>';
}
function hourHeatmapHTML() {
  const grid=Array.from({length:7},()=>Array(24).fill(0));
  state.activity.forEach(a=>{if(!a.at)return;const d=new Date(a.at);grid[(d.getDay()+6)%7][d.getHours()]+=a.minutes||1;});
  state.logs.filter(l=>l.status==='done'&&l.at).forEach(l=>{const d=new Date(l.at);grid[(d.getDay()+6)%7][d.getHours()]+=15;});
  const max=Math.max(1,...grid.flat()); const days=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
  return '<div class="v4-hourmap"><div class="v4-hour-head"><span></span>'+Array.from({length:24},(_,h)=>'<span>'+(h%3===0?String(h).padStart(2,'0'):'')+'</span>').join('')+'</div>' +
    grid.map((row,i)=>'<div class="v4-hour-row"><span>'+days[i]+'</span>'+row.map((v,h)=>'<i style="opacity:'+(v?(.18+.82*v/max):.08)+'" title="'+days[i]+' '+String(h).padStart(2,'0')+':00 · '+fmtMins(v)+' activity"></i>').join('')+'</div>').join('')+'</div>' +
    (max<=1?'<p class="v4-empty">Hour patterns appear after activity and completions are timestamped.</p>':'');
}
function germanPanelHTML() {
  const words=[['der Apfel','the apple'],['das Wasser','the water'],['der Hund','the dog'],['die Zeit','the time'],['das Haus','the house'],['der Freund','the friend'],['die Arbeit','the work'],['das Buch','the book'],['der Tag','the day'],['die Nacht','the night'],['das Geld','the money'],['der Weg','the way'],['die Stadt','the city'],['das Leben','the life'],['der Kopf','the head'],['die Hand','the hand'],['das Herz','the heart'],['der Morgen','the morning'],['die Sprache','the language'],['das Ziel','the goal']];
  const i=dayIndex(), a=words[i%words.length], b=words[(i+7)%words.length];
  return '<section class="panel v4-card reveal"><div class="panel-head"><h2>German A1</h2><span class="hint">30 mins today</span></div>' +
    '<p class="v4-copy">Watch <strong>30 minutes</strong> of your 9-hour A1 course. Six-month backup: A1 Dec–Jan · A2 Feb–Mar · B1 Apr–Jun.</p>' +
    '<div class="v4-words"><button class="v4-word" data-action="match-reveal" data-answer="'+esc(a[1])+'"><strong>'+esc(a[0])+'</strong><span>Tap to reveal English</span></button>' +
    '<button class="v4-word" data-action="match-reveal" data-answer="'+esc(b[1])+'"><strong>'+esc(b[0])+'</strong><span>Tap to reveal English</span></button></div>' +
    '<div class="v4-actions"><button class="btn-soft" data-open-url="https://www.youtube.com/results?search_query=german+a1+course+9+hours">↗ A1 course</button>' +
    '<button class="btn-soft" data-action="speak-german" data-words="'+esc(a[0]+'. '+b[0]+'.')+'">Speak pronunciation</button>' +
    '<button class="btn-soft" data-open-url="https://www.duolingo.com">↗ Duolingo</button></div></section>';
}
function codingPanelHTML() {
  const plan=[['GitHub workflow','Branch, commit, pull request on a real repo','https://github.com/alithecoder-hue'],['LeetCode easy ×2','Arrays/strings, timed 25 min','https://leetcode.com/problemset/'],['AI coding tools','Try Copilot / Antigravity on a small feature','https://github.com/features/copilot'],['Build a small tool','One script that saves you 10 minutes','https://github.com/alithecoder-hue'],['File management','Organize folders, README, .gitignore','https://github.com/alithecoder-hue'],['API practice','Fetch a public API and display the data','https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API'],['Code puzzle','Codeforces / HackerRank problem','https://codeforces.com/problemset'],['Prompt engineering','Write 5 reusable prompts for coding tasks','https://platform.openai.com/docs/guides/prompt-engineering'],['Automation','Automate one repetitive task with a script','https://github.com/alithecoder-hue'],['System design basics','How a URL shortener or chat app scales','https://github.com/donnemartin/system-design-primer'],['Open source','Read one issue and understand the codebase','https://github.com/explore'],['Cloud deploy','Ship one small project publicly','https://github.com/alithecoder-hue']];
  const cp=plan[dayIndex()%plan.length];
  return '<section class="panel v4-card reveal"><div class="panel-head"><h2>Coding · AI Era</h2><span class="hint">Rotates daily</span></div>' +
    '<p class="v4-big">'+esc(cp[0])+'</p><p class="v4-copy">'+esc(cp[1])+' · 45 min session.</p>' +
    '<div class="v4-chips"><span>GitHub</span><span>LeetCode</span><span>Copilot</span><span>Antigravity</span><span>Automation</span><span>System design</span></div>' +
    '<div class="v4-actions"><button class="btn-soft" data-open-url="'+cp[2]+'">↗ Today’s task</button><button class="btn-soft" data-open-url="https://leetcode.com">↗ LeetCode</button><button class="btn-soft" data-open-url="https://github.com/alithecoder-hue">↗ GitHub</button></div></section>';
}

/* ---------- Coursera 6-month plan (subscription from 18 Dec 2026) ---------- */
const COURSERA = {
  start: '2026-12-18', end: '2027-06-18', weeklyTargetMins: 420,
  phases: [
    { from:'2026-12-18', to:'2027-02-28', name:'Machine Learning Specialization', who:'Andrew Ng · ~95 hours', url:'https://www.coursera.org/specializations/machine-learning-introduction', project:'Project: ML room recommendation in Smart Campus' },
    { from:'2027-03-01', to:'2027-03-31', name:'Generative AI with LLMs', who:'~17 hours', url:'https://www.coursera.org/learn/generative-ai-with-llms', project:'Project: RAG app on your own notes' },
    { from:'2027-04-01', to:'2027-05-31', name:'Deep Learning Specialization 1–3', who:'Courses 1–3 · ~56 hours', url:'https://www.coursera.org/specializations/deep-learning', project:'Project: deployed classifier' },
    { from:'2027-06-01', to:'2027-06-18', name:'Portfolio finish', who:'Certificates + GitHub + LinkedIn', url:'https://www.coursera.org', project:'3 projects polished, internship applications' }
  ]
};
function courseraStatus() {
  const today = todayKey();
  const day = Math.max(0, Math.floor((new Date(today) - new Date(COURSERA.start)) / 86400000) + 1);
  const total = Math.floor((new Date(COURSERA.end) - new Date(COURSERA.start)) / 86400000);
  const phase = COURSERA.phases.find(x => today >= x.from && today <= x.to) || COURSERA.phases[COURSERA.phases.length-1];
  const weekKeys = Array.from({length:7},(_,i)=>addDays(today,i-6));
  const weekMins = (state.activity||[]).filter(a=>weekKeys.includes(a.date)&&/coursera/i.test((a.site||'')+' '+(a.title||''))).reduce((n,a)=>n+(a.minutes||0),0);
  const doneToday = (state.logs||[]).some(l=>l.date===today&&l.status==='done'&&/coursera/i.test((l.title||'')+' '+(l.category||'')));
  return { day: Math.min(day,total), total, phase, weekMins, doneToday };
}
function ensureCourseraPlan() {
  // Alias old titles to plan titles instead of duplicating.
  const aliases = { 'GitHub push': 'GitHub push + README update',
    'Profile management (GitHub/LinkedIn)': 'LinkedIn profile update (headline/projects/certificates)',
    '1 Coursera course completed': 'Coursera project milestone (this month’s project)',
    '4 LinkedIn posts published': 'LinkedIn post: this week’s learning/project' };
  state.tasks.forEach((t) => { if (aliases[t.title] &&
    !state.tasks.some((x) => x !== t && x.title === aliases[t.title])) t.title = aliases[t.title]; });
  const planTasks = [
    ['Coursera course session', 'daily', 'Career', 25],
    ['YouTube video', 'daily', 'YouTube', 30],
    ['German 20 min', 'daily', 'German', 20],
    ['Chess game', 'daily', 'Chess', 15],
    ['Coding practice 45 min', 'daily', 'Coding', 25],
    ['Ubuntu pro tip (10 min)', 'daily', 'Coding', 10],
    ['AI tool discovery (10 min)', 'daily', 'Coding', 10],
    ['IT fundamentals (20 min)', 'daily', 'Coding', 15],
    ['Random video (15-30 min)', 'daily', 'Learning', 10],
    ['GitHub push + README update', 'weekly', 'Coding', 40],
    ['LinkedIn post: this week’s learning/project', 'weekly', 'Career', 40],
    ['Coursera project milestone (this month’s project)', 'monthly', 'Career', 100],
    ['LinkedIn profile update (headline/projects/certificates)', 'monthly', 'Career', 50],
    ['Coursera: 2–3 strong certificates + 3 GitHub projects', 'yearly', 'Career', 300]
  ];
  planTasks.forEach(([title, level, category, points]) => {
    const existing = state.tasks.find((x) => x.level === level && x.title === title);
    if (existing) { existing.plan = true; existing.auto = true; }
    else state.tasks.push({ id: uid(), title, level, category, priority: 'High',
      points, plan: true, auto: true, createdAt: new Date().toISOString() });
  });
  // Replace yearly 6-certificates filler (once, no duplicates).
  let renamed = false;
  state.tasks.forEach((x) => {
    if (/6.*coursera|coursera.*6|six coursera/i.test(x.title) && !renamed &&
        !state.tasks.some((y) => y !== x && y.title === 'Coursera: 2–3 strong certificates + 3 GitHub projects')) {
      x.title = 'Coursera: 2–3 strong certificates + 3 GitHub projects'; renamed = true;
    }
  });
}


/* Detailed 6-month setup: courses, projects, GitHub, LinkedIn (18 Dec 2026–18 Jun 2027, ~7h/week) */
const SETUP_PLAN = [
 {month:'2026-12', label:'Dec 2026 · Launch', course:'ML Specialization C1: Supervised ML — regression, classification (Weeks 1–3)', project:'Smart Campus ML: data audit + baseline room-demand model', github:'Repo: smart-campus-ml · README + first push', linkedin:'Post: “Starting 6 months of ML — Day 1” + profile headline update', deadline:'2026-12-31'},
 {month:'2027-01', label:'Jan 2027 · ML core', course:'ML C1 finish + C2: Advanced Learning Algorithms — neural nets, decision trees', project:'Room recommendation v1 inside Smart Campus (heuristic → ML)', github:'Weekly push · repo: smart-campus-ml · demo screenshots in README', linkedin:'Posts: what regression taught me · Smart Campus ML demo', deadline:'2027-01-31'},
 {month:'2027-02', label:'Feb 2027 · ML finish', course:'ML C3: Unsupervised Learning, Recommenders, RL — specialization complete', project:'Smart Campus ML shipped + evaluation write-up', github:'Release v1.0 · pinned repo · contribution graph unbroken', linkedin:'Post: ML Specialization certificate + project story · add certificate to profile', deadline:'2027-02-28'},
 {month:'2027-03', label:'Mar 2027 · GenAI', course:'Generative AI with LLMs — transformers, fine-tuning, RLHF (3 weeks)', project:'RAG app: chat with your own course notes (embeddings + retrieval)', github:'Repo: notes-rag · README with architecture diagram · weekly push', linkedin:'Posts: how RAG works (simple) · RAG demo video/GIF', deadline:'2027-03-31'},
 {month:'2027-04', label:'Apr 2027 · Deep Learning 1–2', course:'DL C1 Neural Networks + C2 Improving Deep Networks (hyperparams, regularization)', project:'Image/text classifier v1 — data pipeline + training notebook', github:'Repo: dl-classifier · notebooks + results table in README', linkedin:'Posts: backprop in plain words · classifier first results', deadline:'2027-04-30'},
 {month:'2027-05', label:'May 2027 · Deep Learning 3', course:'DL C3: Structuring ML Projects + CNN basics', project:'Classifier deployed (web demo) + error analysis', github:'Live demo link in README · weekly push · issues used properly', linkedin:'Posts: deployed demo · DL certificate + lessons · profile projects section', deadline:'2027-05-31'},
 {month:'2027-06', label:'Jun 2027 · Portfolio', course:'Buffer: finish anything pending before 18 Jun expiry', project:'3 projects polished: Smart Campus ML · Notes RAG · DL Classifier', github:'Profile README · 3 pinned repos · clean READMEs with demos', linkedin:'Post: 6-month results thread · internship applications · featured section', deadline:'2027-06-18'}
];
function setupPlanHTML() {
  const c = courseraStatus(); const ym = todayKey().slice(0,7);
  const pct = Math.min(100, Math.round(c.day / c.total * 100));
  return '<section class="panel v4-card reveal"><div class="panel-head"><h2>6-Month Setup Plan</h2><span class="hint">18 Dec 2026 → 18 Jun 2027 · Day '+c.day+'/'+c.total+' · ~7 hours/week</span></div>' +
    '<div class="v4-track big"><i style="width:'+pct+'%"></i></div><p class="v4-copy">'+pct+'% of subscription used · this week '+fmtMins(c.weekMins)+' / 7 hours · daily 1-hour Coursera session, weekly GitHub push + README, weekly LinkedIn post, monthly project milestone. Realistic beside university + channels: 5×1h course + 1h project/GitHub + 1h LinkedIn/week.</p>' +
    SETUP_PLAN.map(m=>'<div class="v4-lane" style="'+(m.month===ym?'outline:2px solid #b7f04a;border-radius:14px;padding:8px':'')+'"><i style="background:'+(m.month<ym?'#72c51e':m.month===ym?'#b7f04a':'#e2e7f0')+'"></i><strong>'+esc(m.label)+'</strong><span>' +
      esc(m.course)+'<br>Project: '+esc(m.project)+'<br>GitHub: '+esc(m.github)+'<br>LinkedIn: '+esc(m.linkedin)+'<br>Deadline: '+m.deadline+'</span></div>').join('') +
    '<div class="v4-actions"><button class="btn-dark" data-open-url="'+c.phase.url+'">↗ Today’s course</button>' +
    '<button class="btn-soft" data-open-url="https://github.com/alithecoder-hue">↗ GitHub</button>' +
    '<button class="btn-soft" data-open-url="https://www.linkedin.com/feed/">↗ LinkedIn</button></div></section>';
}

function careerPanelHTML() {
  const c = courseraStatus();
  return '<section class="panel v4-card reveal"><div class="panel-head"><h2>Career · Coursera</h2><span class="hint">Day '+c.day+' / '+c.total+' · ends 18 Jun 2027</span></div>' +
    '<p class="v4-big">'+esc(c.phase.name)+'</p>' +
    '<p class="v4-copy">'+esc(c.phase.who)+' · '+esc(c.phase.project)+'.<br>' +
    'This week: <strong>'+fmtMins(c.weekMins)+' / 7 hours</strong> target · today '+(c.doneToday?'done ✓':'session still open — 1 hour counts')+'.</p>' +
    '<div class="v4-track big"><i style="width:'+Math.min(100,Math.round(c.weekMins/COURSERA.weeklyTargetMins*100))+'%"></i></div>' +
    COURSERA.phases.map(x=>'<div class="v4-lane"><i style="background:'+(x===c.phase?'#b7f04a':'#e2e7f0')+'"></i><strong>'+esc(x.name)+'</strong><span>'+x.from.slice(0,7)+' → '+x.to.slice(0,7)+'</span></div>').join('') +
    '<p class="v4-copy"><strong>LinkedIn 10 min:</strong> engage 3 posts, connect 2 developers, read 1 article. Verify “included in subscription” badge — pay nothing extra.</p>' +
    '<div class="v4-actions"><button class="btn-dark" data-open-url="'+c.phase.url+'">↗ Today’s Coursera session</button><button class="btn-soft" data-open-url="https://www.linkedin.com/feed/">↗ LinkedIn</button></div></section>';
}

/* Balanced daily lanes: YouTube, Ubuntu mastery, AI discovery, IT fundamentals */
const LANES = {
  youtube: [
    ['Du und Du upload','Pack → video → title/thumbnail test → playlist + description links','https://studio.youtube.com'],
    ['Du und Du upload','Check CTR/retention of last video before choosing today’s topic','https://studio.youtube.com'],
    ['Stille Denker video','Philosopher topic, parchment thumbnail, verified quote','https://www.youtube.com/@StilleDenkerKanal'],
    ['Du und Du upload','Animation-channel topic only, bright thumbnail, max 2 huge words','https://studio.youtube.com'],
    ['Colombia en la Memoria','Licensed real images, exact subtitles, psychology thumbnail','https://www.youtube.com'],
    ['Du und Du weekend upload','14:00 PKT slot, playlist review after publish','https://studio.youtube.com'],
    ['Channel review (no upload pressure)','Weekly analytics, playlists, next-week topic list','https://studio.youtube.com']
  ],
  ubuntu: [
    ['Terminal: grep + find','Find text/files fast: grep -rn, find . -name','https://ubuntu.com/tutorials/command-line-for-beginners'],
    ['Shortcuts: Super key + workspaces','Super, Super+arrows, Ctrl+Alt+T, workspace switching','https://help.ubuntu.com/stable/ubuntu-help/shell-keyboard-shortcuts.html'],
    ['apt mastery','apt update/search/show, dpkg -l, autoremove safely','https://ubuntu.com/server/docs/package-management'],
    ['Processes: ps/top/kill','See what eats CPU/RAM, kill stuck apps cleanly','https://ubuntu.com/tutorials/command-line-for-beginners'],
    ['Files: permissions chmod/chown','rwx meanings, executable scripts, ownership','https://ubuntu.com/tutorials/command-line-for-beginners'],
    ['SSH + Tailscale','ssh keys, tailscale status, reach laptop anywhere','https://tailscale.com/kb/'],
    ['Shell power: pipes + history','cmd | grep, history, Ctrl+R reverse search, aliases','https://ubuntu.com/tutorials/command-line-for-beginners'],
    ['Disk + backup','df -h, du -sh, rsync basics, backup routine','https://help.ubuntu.com/stable/ubuntu-help/backup-why.html'],
    ['Systemd services','systemctl status, journalctl -u, enable/disable','https://ubuntu.com/server/docs/service-management'],
    ['Networking tools','ip a, ping, ss -tlnp, curl -I','https://ubuntu.com/server/docs/network-configuration'],
    ['Vim/nano survival','Edit config files confidently in terminal','https://ubuntu.com/tutorials/command-line-for-beginners'],
    ['Cron jobs','crontab -e, schedule a backup/reminder','https://ubuntu.com/server/docs/cron'],
    ['Git in terminal','status/add/commit/push/pull, undo mistakes','https://git-scm.com/doc'],
    ['Troubleshooting mindset','Read logs first: journalctl -xe, dmesg | tail','https://help.ubuntu.com']
  ],
  ai: [
    ['Try one new AI tool','Pick from Product Hunt AI / There’s An AI For That, test 10 min, note verdict','https://theresanaiforthat.com'],
    ['Hugging Face model','Run one small model/demo, understand input→output','https://huggingface.co/models'],
    ['Prompt technique','Chain-of-thought / few-shot / structured output practice','https://platform.openai.com/docs/guides/prompt-engineering'],
    ['AI coding tool','Copilot/Antigravity/Cursor feature you have not used','https://github.com/features/copilot'],
    ['Read one AI paper abstract','arXiv cs.AI, explain it in 3 simple lines','https://arxiv.org/list/cs.AI/recent'],
    ['Automation idea','n8n/Zapier-style workflow for one repetitive task','https://n8n.io'],
    ['AI news scan','One reliable AI newsletter, save 2 useful links','https://www.therundown.ai']
  ],
  it: [
    ['Networking: DNS + HTTP','How a URL becomes a page: DNS, TCP, TLS, HTTP','https://developer.mozilla.org/en-US/docs/Web/HTTP/Overview'],
    ['Linux: filesystem layout','/etc /var /home /usr — what lives where','https://ubuntu.com/tutorials/command-line-for-beginners'],
    ['Git branching','Branch, merge, resolve one conflict on purpose','https://git-scm.com/book/en/v2'],
    ['Databases: SQL joins','INNER/LEFT JOIN practice with real tables','https://www.postgresql.org/docs/current/tutorial-join.html'],
    ['Security basics','Passwords, 2FA, phishing, least privilege','https://www.cisa.gov/secure-our-world'],
    ['Cloud basics','VM vs container vs serverless, free-tier deploy','https://cloud.google.com/learn/what-is-cloud-computing'],
    ['APIs: REST','GET/POST, status codes, JSON, test with curl','https://developer.mozilla.org/en-US/docs/Web/HTTP/Methods'],
    ['Docker basics','Image vs container, run one container','https://docs.docker.com/get-started/'],
    ['Python for IT','Automate file/report task with a script','https://docs.python.org/3/tutorial/'],
    ['Web security','XSS, SQL injection, how Django protects you','https://owasp.org/www-project-top-ten/'],
    ['Data structures','Array vs hashmap vs tree — when each wins','https://leetcode.com/explore/'],
    ['Operating systems','Processes, threads, memory, scheduling basics','https://pages.cs.wisc.edu/~remzi/OSTEP/'],
    ['Testing','Write 3 unit tests for Smart Campus','https://docs.djangoproject.com/en/stable/topics/testing/'],
    ['System design','Design URL shortener: DB, cache, scale','https://github.com/donnemartin/system-design-primer']
  ],
  /* One random long-form video daily: category rotates every day,
     variant rotates each cycle. 15-30 min, never Shorts. */
  randomVideo: [
    ['Study', [
      ['How to study effectively','Evidence-based study techniques, one full video','https://www.youtube.com/results?search_query=how+to+study+effectively+science+explained'],
      ['Deep work / focus','Cal Newport-style focus talk, apply one rule tomorrow','https://www.youtube.com/results?search_query=deep+work+focus+explained+long'],
      ['Memory techniques','Spaced repetition / memory palace walkthrough','https://www.youtube.com/results?search_query=memory+techniques+spaced+repetition+explained']]],
    ['MS / PhD abroad', [
      ['MS abroad from Pakistan','Real student journey: applications, funding, mistakes','https://www.youtube.com/results?search_query=ms+abroad+from+pakistan+student+experience'],
      ['PhD life explained','What a PhD actually is, day in the life of a researcher','https://www.youtube.com/results?search_query=phd+life+explained+day+in+the+life'],
      ['Scholarship hunting','Fully funded scholarships: how people actually find them','https://www.youtube.com/results?search_query=fully+funded+scholarships+how+to+apply+guide']]],
    ['Life abroad', [
      ['Life abroad, honest version','Costs, loneliness, first months in a new country','https://www.youtube.com/results?search_query=moving+abroad+honest+experience+first+months'],
      ['Student life in Europe','Dorms, part-time work, budget as an international student','https://www.youtube.com/results?search_query=international+student+life+europe+budget'],
      ['Life in Germany','Living/working in Germany as a foreigner','https://www.youtube.com/results?search_query=life+in+germany+foreigner+experience']]],
    ['Podcast', [
      ['Tech podcast episode','One full episode: founders/engineers talking real work','https://www.youtube.com/results?search_query=technology+podcast+full+episode'],
      ['Mindset podcast','Huberman / modern psychology episode, take 3 notes','https://www.youtube.com/results?search_query=huberman+lab+podcast+episode'],
      ['Business podcast','How a real business was built, numbers included','https://www.youtube.com/results?search_query=business+podcast+how+built+full+episode']]],
    ['Technology', [
      ['How AI models work','Transformers/LLMs explained visually, long-form','https://www.youtube.com/results?search_query=how+large+language+models+work+explained'],
      ['Future tech documentary','One documentary: chips, space, robots or internet history','https://www.youtube.com/results?search_query=technology+documentary+full'],
      ['How the internet works','Networks, servers, cloud — the full picture','https://www.youtube.com/results?search_query=how+the+internet+works+documentary']]],
    ['Skill', [
      ['Communication skill','Speaking clearly / storytelling, practice one drill','https://www.youtube.com/results?search_query=communication+skills+masterclass'],
      ['Money skill','Personal finance basics: saving, investing, avoiding traps','https://www.youtube.com/results?search_query=personal+finance+basics+explained+long'],
      ['Typing / productivity skill','Keyboard-first workflow, speed drills','https://www.youtube.com/results?search_query=typing+speed+productivity+workflow+tutorial']]],
    ['Funny', [
      ['Funny long video','Stand-up set or comedy sketch — full video, guilt-free','https://www.youtube.com/results?search_query=stand+up+comedy+full+set'],
      ['Funny science','Entertaining science channel episode','https://www.youtube.com/results?search_query=funny+science+explained+video'],
      ['Wholesome / interesting','Oddly satisfying or heartwarming long-form','https://www.youtube.com/results?search_query=wholesome+interesting+documentary+short']]],
    ['Wildcard', [
      ['History documentary','One empire/event explained properly','https://www.youtube.com/results?search_query=history+documentary+full+episode'],
      ['Space / universe','Astronomy long-form, feel small in a good way','https://www.youtube.com/results?search_query=universe+space+documentary+full'],
      ['How things are made','Factory/process video: how everyday things get built','https://www.youtube.com/results?search_query=how+things+are+made+factory+documentary']]]
  ]
};
function randomVideoToday() {
  const i = dayIndex();
  const [category, variants] = LANES.randomVideo[i % LANES.randomVideo.length];
  const v = variants[Math.floor(i / LANES.randomVideo.length) % variants.length];
  return { category, title: v[0], desc: v[1], url: v[2] };
}
function lanesPanelHTML() {
  const i = dayIndex();
  const yt = LANES.youtube[new Date().getDay()===0?6:new Date().getDay()-1];
  const rows = [
    ['YouTube today', yt, '#ff7a59'],
    ['Ubuntu pro tip · 10 min', LANES.ubuntu[i%LANES.ubuntu.length], '#38d6c4'],
    ['AI discovery · 10 min', LANES.ai[i%LANES.ai.length], '#9b8cff'],
    ['IT fundamentals · 20 min', LANES.it[i%LANES.it.length], '#b7f04a'],
    ['Chess daily', ['Chess game','One real game, auto-detected from chess.com','https://www.chess.com/play'], '#ffb84d'],
    (() => { const r = randomVideoToday(); return ['Random video · 15-30 min · ' + r.category, [r.title, r.desc + ' · long-form only, Shorts do not count · auto-detected at 15 mins', r.url], '#ff7ab6']; })()
  ];
  return '<section class="panel v4-card reveal"><div class="panel-head"><h2>Daily Lanes</h2><span class="hint">Balanced · small daily, compounds weekly</span></div>' +
    rows.map(([lane,x,color])=>'<div class="v4-lane"><i style="background:'+color+'"></i><strong>'+lane+': '+esc(x[0])+'</strong><span>'+esc(x[1])+' <button class="row-btn" data-open-url="'+x[2]+'">Open ↗</button></span></div>').join('') +
    '<p class="v4-copy">Rotation: Du und Du Mon–Fri + weekend, Stille Denker midweek, Colombia weekly, Sunday review. Coding rotation lives in its panel; Coursera 1h is the big block — lanes stay small so nothing overloads. Random video category rotates daily: study → MS/PhD abroad → life abroad → podcast → technology → skill → funny → wildcard.</p></section>';
}

function balancePanelHTML() {
  const lanes=[['Fun',V4_COLORS.pink,['Chess game','Music + walk 15 min','Call a friend','One quality video, guilt-free']],['Productive',V4_COLORS.blue,['Inbox zero sprint','Clean downloads','Plan tomorrow top 3','Backup important files']],['Learning',V4_COLORS.cyan,['German match game','Read one tech article','Coursera 30 min','Teach one concept']],['Career',V4_COLORS.lime,['LinkedIn engage 10 min','GitHub commit + README','Apply to one opportunity','Update one CV bullet']],['Future',V4_COLORS.violet,['Review roadmap','Check this week’s deadlines','Research one internship','Write three lines about June 2027']]];
  return '<section class="panel v4-card reveal"><div class="panel-head"><h2>Today’s Balance</h2><span class="hint">Handled daily</span></div>' +
    lanes.map(([name,color,items])=>'<div class="v4-lane"><i style="background:'+color+'"></i><strong>'+name+'</strong><span>'+esc(items[dayIndex()%items.length])+'</span></div>').join('')+'</section>';
}
function roadmapPanelHTML() {
  const lanes=[['YouTube','Daily uploads → retention → monetization'],['German','A1 → A2 → B1'],['Coding','Projects → RAG → portfolio'],['Coursera','ML → GenAI → Deep Learning'],['Career','LinkedIn → applications → internship'],['University','Deadlines → exchange → CGPA 3.8+']];
  return '<section class="panel v4-card reveal"><div class="panel-head"><h2>6-Month Roadmap</h2><button class="see-all" data-action="goto" data-view="review">Full review</button></div>' +
    lanes.map(([n,s])=>'<div class="v4-lane"><i></i><strong>'+n+'</strong><span>'+s+'</span></div>').join('') +
    '<p class="v4-copy">Dec 2026 → Jun 2027. Monthly tasks pull from this direction; the full month-by-month table lives in Review.</p></section>';
}
function reviewsHTML() {
  const w=weeklyReport();
  const prevDays=[]; for(let i=13;i>=7;i--) prevDays.push(addDays(todayKey(),-i));
  const prevDone=state.logs.filter(l=>l.status==='done'&&prevDays.includes(l.date)).length;
  const prevFocus=state.focus.filter(f=>f.kind==='focus'&&prevDays.includes(f.date)).reduce((n,f)=>n+f.minutes,0);
  const grade=w.avgRatio>=80?'A':w.avgRatio>=60?'B':w.avgRatio>=40?'C':w.avgRatio>=20?'D':'—';
  const monthLogs=state.logs.filter(l=>l.status==='done'&&String(l.date||'').startsWith(monthKey(new Date())));
  const delta=(a,b)=>a===b?'same as previous 7 days':(a>b?'▲ ':'▼ ')+Math.abs(a-b)+' vs previous 7 days';
  return '<section class="panel v4-card reveal"><div class="panel-head"><h2>Reviews</h2><button class="see-all" data-action="export-report">Export report</button></div>' +
    '<div class="v4-review-grid"><div class="v4-grade"><span>Weekly grade</span><strong>'+grade+'</strong><small>'+w.avgRatio+'% average day</small></div>' +
    '<div><p class="v4-copy"><strong>'+w.tasksDone+'</strong> completions · '+delta(w.tasksDone,prevDone)+'</p><p class="v4-copy"><strong>'+fmtMins(w.focusMinutes)+'</strong> focus · '+delta(w.focusMinutes,prevFocus)+' min</p>' +
    '<p class="v4-copy">Learning '+fmtMins(w.learningMinutes)+' vs waste '+fmtMins(w.wasteMinutes)+' · best '+(w.bestDay||'—')+' · weakest '+(w.worstDay||'—')+'</p>' +
    '<p class="v4-copy"><strong>Monthly:</strong> '+monthLogs.length+' completions this month · momentum '+momentumScore()+'/100 · streak '+currentStreak()+' days.</p></div></div></section>';
}
function notificationItems() {
  const items=[];
  deadlinesSoon(72).forEach(x=>items.push({title:'Deadline inside 72 hours',body:x.task.title+' · due '+x.task.due,view:x.task.level==='yearly'?'year':x.task.level}));
  const yt=state.tasks.find(t=>t.level==='daily'&&/youtube/i.test(t.title+' '+t.category));
  if(yt && !logFor(yt)) items.push({title:'Du und Du not uploaded yet',body:'Auto-monitor is watching. Evening reminder is armed if it stays open.',view:'daily'});
  const b=browsingToday(); if(b.wasteMinutes>b.learningMinutes&&b.wasteMinutes>20) items.push({title:'Waste ahead of learning',body:fmtMins(b.wasteMinutes)+' waste vs '+fmtMins(b.learningMinutes)+' learning today.',view:'review'});
  const pl=phoneLockState(); if(pl.active) items.push({title:'Phone locked — laptop unlock',body:window.__MARKBOOK_PHONE__?'Get the 6-digit code from your laptop Markbook.':'Unlock code: '+(pl.code||'—')+' · expires '+new Date(pl.expiresAt).toLocaleTimeString(),view:'dashboard'});
  (state.phoneReports||[]).filter(r=>r.important).slice(-2).reverse().forEach(r=>items.push({title:'Phone report: '+(r.type||''),body:r.message||'',view:'dashboard'}));
  const open=tasksFor('daily').filter(t=>!logFor(t)); if(open.length) items.push({title:open.length+' daily task(s) open',body:'First open: '+open[0].title,view:'daily'});
  if(!items.length) items.push({title:'All clear',body:'No urgent deadlines or open daily tasks right now.',view:'dashboard'});
  return items;
}
function exportReport() {
  const w=weeklyReport(), e=inferredEnergy();
  const text=['# Markbook Report — '+todayKey(),'','Momentum: '+momentumScore()+'/100','Streak: '+currentStreak()+' days (best '+bestStreak()+')','Inferred energy: '+e.score+' ('+e.label+')','',
    '## Last 7 days','Completions: '+w.tasksDone,'Average day: '+w.avgRatio+'%','Focus: '+fmtMins(w.focusMinutes),'Learning: '+fmtMins(w.learningMinutes),'Waste: '+fmtMins(w.wasteMinutes),'',
    '## Insights',...smartInsights().map(x=>'- '+x),'','## Deadlines inside 72 hours',...(deadlinesSoon(72).map(x=>'- '+x.task.title+' due '+x.task.due)||[]),
    '','Generated locally by Markbook.'].join('\n');
  if (window.desktop && window.desktop.exportFile) { window.desktop.exportFile('markbook-report-'+todayKey()+'.md', text); toast('Report exported.'); return; }
  const blob=new Blob([text],{type:'text/markdown'}); const a=document.createElement('a');
  a.href=URL.createObjectURL(blob); a.download='markbook-report-'+todayKey()+'.md'; a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),2000); toast('Report exported.');
}
function openPalette() {
  const cmds=[['Dashboard','dashboard'],['Daily tasks','daily'],['German','german'],['Coding','coding'],['Career','career'],['Weekly tasks','weekly'],['Monthly tasks','monthly'],['Year','year'],['Reviews','review']];
  openModal('<h3>Search</h3><p class="modal-sub">Jump anywhere in Markbook.</p>' +
    '<div class="field"><input id="paletteInput" placeholder="Type a section…" autocomplete="off"></div><div id="paletteList">' +
    cmds.map(([label,v])=>'<button class="v4-palette-item" data-action="goto" data-view="'+v+'">'+label+'<span>↵</span></button>').join('') +
    '<button class="v4-palette-item" data-action="voice">Talk to Markbook<span>voice</span></button>' +
    '<button class="v4-palette-item" data-action="export-report">Export report<span>file</span></button></div>');
  const input=$('#paletteInput'); if(input){input.focus();input.addEventListener('input',()=>{
    const q=input.value.toLowerCase(); $$('#paletteList .v4-palette-item').forEach(b=>{b.style.display=b.textContent.toLowerCase().includes(q)?'':'none';});
  }); input.addEventListener('keydown',(e)=>{if(e.key==='Enter'){const first=$$('#paletteList .v4-palette-item').find(b=>b.style.display!=='none');if(first)first.click();}});}
}
function openShortcuts() {
  openModal('<h3>Keyboard shortcuts</h3><p class="modal-sub">No sliders, no hunting through menus.</p>' +
    [['Ctrl+K','Command palette'],['?','This shortcuts panel'],['Esc','Close dialog'],['1–9','Jump to sidebar sections'],['V','Talk to Markbook']].map(([k,v])=>'<div class="toggle-row"><strong>'+k+'</strong><span>'+v+'</span></div>').join('') +
    '<div class="modal-actions"><button class="btn-dark" data-action="close-modal">Done</button></div>');
}
function openNotifications() {
  openModal('<h3>Notification center</h3><p class="modal-sub">Important first. Everything else can wait.</p>' +
    notificationItems().map(n=>'<button class="v4-notice" data-action="goto" data-view="'+n.view+'"><strong>'+esc(n.title)+'</strong><span>'+esc(n.body)+'</span></button>').join('') +
    '<div class="modal-actions"><button class="btn-soft" data-action="test-notif">Test desktop notification</button><button class="btn-dark" data-action="close-modal">Done</button></div>');
}
function bindReveal() {
  const els=$$('.reveal'); if(!('IntersectionObserver' in window)){els.forEach(e=>e.classList.add('in'));return;}
  const io=new IntersectionObserver((entries)=>entries.forEach(en=>{if(en.isIntersecting){en.target.classList.add('in');io.unobserve(en.target);}}),{threshold:.08});
  els.forEach(e=>io.observe(e));
}
function quickAddSubmit(e) {
  e.preventDefault(); const input=$('#quickAddInput'); const title=String(input&&input.value||'').trim().slice(0,90); if(!title)return;
  const lower=title.toLowerCase();
  const level=/year|b1|monet|internship/.test(lower)?'yearly':/month|course|project/.test(lower)?'monthly':/week|post|push/.test(lower)?'weekly':'daily';
  const category=/german/.test(lower)?'German':/youtube|video/.test(lower)?'YouTube':/chess/.test(lower)?'Chess':/github|code|leetcode/.test(lower)?'Coding':/linkedin|career/.test(lower)?'Career':'Personal';
  state.tasks.push({id:uid(),title,level,category,priority:'Medium',points:level==='daily'?20:level==='weekly'?40:100,createdAt:new Date().toISOString(),auto:false});
  saveState(); view=level==='yearly'?'year':level; render(); toast('Quick-added to '+level+': '+title);
}



/* ---------- phone lock (laptop unlock) + automatic phone reports ---------- */
function phoneLockState() {
  normalizeState();
  const lock = state.phoneLock || {};
  if (lock.active && lock.expiresAt && Date.now() > new Date(lock.expiresAt).getTime()) {
    lock.active = false; lock.unlockRequested = true; lock.expiredAt = new Date().toISOString(); lock.code = '';
  }
  return lock;
}
function publicPhoneLock() {
  const l = phoneLockState();
  return { active:!!l.active, startedAt:l.startedAt||null, expiresAt:l.expiresAt||null, minutes:l.minutes||25,
    source:l.source||'', unlockRequested:!!l.unlockRequested, attempts:l.attempts||0,
    verifyBlockedUntil:l.verifyBlockedUntil||null };
}
function startPhoneLock(minutes, source) {
  const mins = Math.max(5, Math.min(120, parseInt(minutes,10) || 25));
  const code = String(Math.floor(100000 + Math.random() * 900000));
  state.phoneLock = { active:true, code, startedAt:new Date().toISOString(),
    expiresAt:new Date(Date.now() + mins*60000).toISOString(), minutes:mins,
    source:String(source||'laptop').slice(0,30), unlockRequested:false, attempts:0, verifyBlockedUntil:null };
  saveState(); render();
  if (!window.__MARKBOOK_PHONE__) toast('Phone lock started. Unlock code (laptop only): ' + code);
  return Object.assign(publicPhoneLock(), { ok:true, code });
}
function unlockPhoneLock(source) {
  const l = phoneLockState();
  l.active = false; l.unlockRequested = true; l.code = ''; l.unlockedAt = new Date().toISOString(); l.unlockSource = String(source||'laptop');
  state.phoneLock = l; saveState(); render();
  return Object.assign(publicPhoneLock(), { ok:true });
}
function verifyPhoneLock(code) {
  const l = phoneLockState();
  if (!l.active) return Object.assign(publicPhoneLock(), { ok:true, alreadyUnlocked:true });
  if (l.verifyBlockedUntil && Date.now() < new Date(l.verifyBlockedUntil).getTime())
    return Object.assign(publicPhoneLock(), { ok:false, error:'Too many wrong codes. Wait, use laptop unlock, or wait for timed expiry.' });
  if (String(code||'').trim() === String(l.code||'')) return unlockPhoneLock('laptop-code');
  l.attempts = (l.attempts||0) + 1;
  if (l.attempts >= 5) { l.verifyBlockedUntil = new Date(Date.now()+5*60000).toISOString(); l.attempts = 0; }
  state.phoneLock = l; saveState(); render();
  return Object.assign(publicPhoneLock(), { ok:false, error:'Wrong unlock code. Get the code from your laptop Markbook.' });
}

/* Phone screen time on laptop + laptop-only limit editing (phone read-only) */
function phoneScreenPanelHTML() {
  const pa = (state.phoneActivity||[]).slice(-1)[0];
  const labels = {'com.instagram.android':'Instagram','com.facebook.katana':'Facebook','com.google.android.youtube':'YouTube','com.zhiliaoapp.musically':'TikTok'};
  const limits = state.phoneLimits || {};
  const top = pa && Array.isArray(pa.topApps) ? pa.topApps : [];
  const usedFor = pkg => { const a = top.find(x=>x.package===pkg); return a ? (a.minutes||0) : 0; };
  const last = pa ? (pa.at || pa.date || '') : '';
  return '<section class="v4-grid-main">' +
    '<article class="panel v4-card reveal"><div class="panel-head"><h2>Phone screen time</h2><span class="hint">' +
      (pa ? esc(pa.device||'Phone') + ' · last report ' + esc(String(last).slice(0,16).replace('T',' ')) : 'Waiting for first phone report') + '</span></div>' +
    (pa ? '<div class="v4-kpis" style="grid-template-columns:repeat(2,1fr)">' +
      '<div class="v4-kpi"><span>Total screen</span><strong style="font-size:26px">'+fmtMins(pa.screenMinutes||0)+'</strong></div>' +
      '<div class="v4-kpi"><span>Unlocks</span><strong style="font-size:26px">'+(pa.unlocks||0)+'</strong></div>' +
      '<div class="v4-kpi"><span>Learning</span><strong style="font-size:26px">'+fmtMins(pa.learningMinutes||0)+'</strong></div>' +
      '<div class="v4-kpi"><span>Waste</span><strong style="font-size:26px">'+fmtMins(pa.wasteMinutes||0)+'</strong></div></div>' +
      top.slice(0,6).map(a=>'<div class="v4-lane"><i style="background:'+(a.verdict==='waste'?'#ff7a59':'#72c51e')+'"></i><strong>'+esc(a.name||a.package||'')+'</strong><span>'+fmtMins(a.minutes||0)+' · '+esc(a.verdict||'')+'</span></div>').join('')
      : '<p class="v4-empty">Pair the phone and open Markbook there — screen time, unlocks, learning vs waste and top apps appear here automatically.</p>') +
    '</article>' +
    '<article class="panel v4-card reveal"><div class="panel-head"><h2>Phone app limits</h2><span class="hint">Editable here only · phone is read-only</span></div>' +
    Object.keys(labels).map(pkg=>{ const lim = limits[pkg] ?? 0; const used = usedFor(pkg);
      return '<div class="v4-lane"><i style="background:'+(lim>0&&used>=lim?'#ff7a59':'#ffb84d')+'"></i><strong>'+labels[pkg]+'</strong>' +
      '<span>'+fmtMins(used)+' / '+fmtMins(lim)+' today'+(lim>0&&used>=lim?' · limit reached':'')+'</span>' +
      '<button class="row-btn" data-action="phone-limit" data-pkg="'+pkg+'" data-delta="-5">−5</button>' +
      '<button class="row-btn" data-action="phone-limit" data-pkg="'+pkg+'" data-delta="5">+5</button></div>'; }).join('') +
    '<p class="v4-copy">No override or increase exists on the phone. Changes here sync to the phone automatically.</p>' +
    '</article></section>';
}

function phoneLockPanelHTML() {
  const l = phoneLockState(); const phone = !!window.__MARKBOOK_PHONE__;
  const left = l.active && l.expiresAt ? Math.max(0, Math.ceil((new Date(l.expiresAt)-Date.now())/60000)) : 0;
  const reports = (state.phoneReports||[]).slice(-5).reverse();
  return '<section class="v4-grid-main">' +
    '<article class="panel v4-card reveal"><div class="panel-head"><h2>Phone Lock · Laptop Unlock</h2><span class="hint">' + (l.active ? 'LOCKED · '+fmtMins(left)+' left' : 'Unlocked') + '</span></div>' +
    (l.active
      ? '<p class="v4-copy"><strong>Phone is locked</strong> until ' + esc(new Date(l.expiresAt).toLocaleTimeString()) + ' or laptop unlock. Emergency calls stay available. ' +
        (phone ? 'Enter the 6-digit code shown on your laptop:' : 'Unlock code (shown only on this laptop): <strong class="v4-lock-code">' + esc(l.code||'—') + '</strong>') + '</p>' +
        (phone ? '<div class="v4-lock-row"><input id="phoneLockCode" inputmode="numeric" maxlength="6" placeholder="6-digit laptop code" autocomplete="one-time-code"><button class="btn-dark" data-action="phone-lock-verify">Unlock</button></div>' : '<div class="v4-actions"><button class="btn-dark" data-action="phone-lock-unlock">Unlock phone from laptop</button></div>')
      : '<p class="v4-copy">Start a focus lock: phone locks with Device Admin + lock screen. <strong>Unlock only from this laptop</strong> (code shown here, or Unlock button). Timed auto-expire is the safety exit.</p>' +
        '<div class="v4-actions">' + [15,25,45,60,120].map(m=>'<button class="btn-soft" data-action="phone-lock-start" data-min="'+m+'">Lock '+fmtMins(m)+'</button>').join('') + '</div>') +
    '<p class="v4-copy">Emergency calls always work, and the lock ends by itself when the timer finishes.</p></article>' +
    '<article class="panel v4-card reveal"><div class="panel-head"><h2>Phone Reports</h2><span class="hint">Automatic · no manual sync</span></div>' +
    (reports.length ? reports.map(r=>'<div class="v4-lane"><i></i><strong>'+esc(r.type||'report')+'</strong><span>'+esc(r.message||'')+' · '+esc(String(r.at||'').slice(11,16))+'</span></div>').join('')
      : '<p class="v4-empty">Phone auto-reports activity, lock state, battery, permissions and important events every 15 minutes and immediately on lock/unlock/waste events. Offline reports queue and retry.</p>') +
    ((state.phoneActivity||[]).length ? '<p class="v4-copy">Latest phone day: ' + esc(state.phoneActivity[state.phoneActivity.length-1].date||'') + ' · ' +
      fmtMins(state.phoneActivity[state.phoneActivity.length-1].screenMinutes||0) + ' screen · ' +
      (state.phoneActivity[state.phoneActivity.length-1].unlocks||0) + ' unlocks · battery ' +
      esc(String(state.phoneActivity[state.phoneActivity.length-1].battery||'—')) + '</p>' : '') +
    '</article></section>';
}

/* ---------- dashboard (v4 analytics; tasks live in their tabs) ---------- */
function renderDashboard() {
  const d=levelStats('daily'), w=levelStats('weekly'), mo=levelStats('monthly');
  const e=inferredEnergy(), best=learnedBestTimes(), coach=coachMessage();
  const soon=deadlinesSoon(72);
  const weekDots=Array.from({length:7},(_,i)=>{const k=addDays(todayKey(),i-6);return '<i class="'+(dayRatio(k)>0?'on':'')+'" title="'+k+'"></i>';}).join('');
  const ticker=tickerItems();
  $('#main').innerHTML =
    '<div class="v4-hero reveal in"><div><p class="v4-eyebrow">'+esc(periodLabel('daily'))+'</p><h1>Good '+(new Date().getHours()<12?'morning':new Date().getHours()<18?'afternoon':'evening')+', Ali.</h1>' +
    '<p>Markbook is watching the real signals — screen, completions, deadlines — and deciding the next move with you.</p></div>' +
    '<form id="quickAddForm" class="v4-quick"><input id="quickAddInput" maxlength="90" placeholder="Quick-add: German 20 min, LinkedIn post, monthly project…" autocomplete="off"><button class="btn-dark" type="submit">Add</button></form></div>' +

    '<div class="v4-ticker reveal" aria-label="Live activity ticker"><span>LIVE</span><div class="v4-ticker-track">' +
      ticker.concat(ticker).map(t=>'<em>'+esc(t)+'</em>').join('') + '</div></div>' +

    (soon.length ? '<section class="v4-important reveal"><div><p class="v4-eyebrow">Important · next 72 hours</p><h2>'+esc(soon[0].task.title)+'</h2><p>Due '+esc(soon[0].task.due)+' · '+esc(soon[0].task.category||'Personal')+(soon.length>1?' · +'+(soon.length-1)+' more deadline(s)':'')+'</p></div>' +
      '<button class="btn-dark" data-action="goto" data-view="'+(soon[0].task.level==='yearly'?'year':soon[0].task.level)+'">Open '+(soon[0].task.level==='yearly'?'Year':soon[0].task.level)+' tab</button></section>'
      : '<section class="v4-important calm reveal"><div><p class="v4-eyebrow">Important · next 72 hours</p><h2>No deadline emergency</h2><p>Nothing due inside 72 hours. Use the calm for German, coding, or the channel.</p></div><button class="btn-soft" data-action="goto" data-view="monthly">Check monthly</button></section>') +

    '<section class="v4-kpis">' +
      '<article class="panel v4-card v4-kpi reveal"><span>Momentum</span><strong>'+momentumScore()+'<small>/100</small></strong><p>Weighted last 7 days</p></article>' +
      '<article class="panel v4-card v4-kpi reveal"><span>Streak</span><strong>'+currentStreak()+' <small>days</small></strong><div class="v4-week-dots">'+weekDots+'</div><p>Best '+bestStreak()+' days</p></article>' +
      '<article class="panel v4-card v4-kpi reveal"><span>Focus today</span><strong>'+fmtMins(focusMinutesOn(todayKey(),'focus'))+'</strong><p>'+d.done+'/'+d.total+' daily done · tasks in Daily</p></article>' +
      '<article class="panel v4-card v4-kpi reveal"><span>Points</span><strong>'+totalPoints()+'</strong><p>Balance '+pointsBalance()+' pts</p></article>' +
    '</section>' +

    '<section class="v4-grid-main">' +
      '<article class="panel v4-card reveal"><div class="panel-head"><h2>Momentum graph</h2><span class="hint">Daily completion · 14 days</span></div>'+lineChartSVG()+'</article>' +
      '<article class="panel v4-card reveal"><div class="panel-head"><h2>Screen time</h2><span class="hint">Real tracked activity</span></div>'+donutSVG()+'</article>' +
    '</section>' +

    '<section class="v4-grid-main">' +
      '<article class="panel v4-card reveal"><div class="panel-head"><h2>Focus stack</h2><span class="hint">This week</span></div>'+stackedBarsHTML()+'</article>' +
      '<article class="panel v4-card reveal"><div class="panel-head"><h2>Goal rings</h2><span class="hint">Daily · Weekly · Monthly</span></div>' +
        '<div class="rings-wrap"><div class="ring-legend">' +
        '<div class="legend-item"><span class="dot" style="background:#b7f04a"></span><label>Daily</label><div class="pct">'+d.pct+'%</div></div>' +
        '<div class="legend-item"><span class="dot" style="background:#ff7a59"></span><label>Weekly</label><div class="pct">'+w.pct+'%</div></div>' +
        '<div class="legend-item"><span class="dot" style="background:#38d6c4"></span><label>Monthly</label><div class="pct">'+mo.pct+'%</div></div></div>' +
        ringSVG([d.pct,w.pct,mo.pct])+'</div></article>' +
    '</section>' +

    nowCardHTML() +

    '<section class="v4-grid-main">' +
      '<article class="panel v4-card reveal"><div class="panel-head"><h2>Consistency heat map</h2><span class="hint">Last 26 weeks</span></div>'+consistencyHeatmapHTML(26)+'</article>' +
      '<article class="panel v4-card reveal"><div class="panel-head"><h2>Activity by hour</h2><span class="hint">Learned from timestamps</span></div>'+hourHeatmapHTML()+'</article>' +
    '</section>' +

    '<section class="v4-grid-3">' +
      '<article class="panel v4-card reveal"><div class="panel-head"><h2>Inferred energy</h2><span class="hint">Automatic</span></div>' +
        '<div class="v4-energy"><strong>'+e.score+'</strong><span>'+e.label+'</span></div><div class="v4-track big"><i style="width:'+e.score+'%"></i></div><p class="v4-copy">'+esc(e.why)+'</p></article>' +
      '<article class="panel v4-card reveal"><div class="panel-head"><h2>Best times</h2><span class="hint">Learned, not asked</span></div>' +
        best.map(x=>'<div class="v4-lane"><i></i><strong>'+esc(x.lane)+'</strong><span>'+x.time+(x.learned?' · learned':' · starting estimate')+'</span></div>').join('') +
        '<p class="v4-copy">Plan auto-adjusts as completions and screen behaviour accumulate.</p></article>' +
      '<article class="panel v4-card reveal"><div class="panel-head"><h2>Behaviour toward apps</h2><span class="hint">Observed</span></div>'+behaviourInsights()+'</article>' +
    '</section>' +

    '<section class="v4-grid-main">' +
      '<article class="panel v4-card reveal"><div class="panel-head"><h2>Smart insights</h2><span class="hint">Coach</span></div>' +
        smartInsights().map(x=>'<p class="v4-insight">'+esc(x)+'</p>').join('')+'<p class="v4-copy">'+esc(coach.them)+'</p></article>' +
      '<article class="panel v4-card reveal"><div class="panel-head"><h2>Focus cocoon</h2><span class="hint">'+fmtMins(focusMinutesOn(todayKey(),'focus'))+' today</span></div>' +
        '<div class="timer-box"><div class="timer-top"><span>Focus timer</span><span>Buttons only</span></div><div class="timer-clock" id="timerClock">'+fmtClock(timer.left)+'</div>' +
        '<div class="timer-presets">'+[15,25,45,60].map(m=>'<button data-action="timer-preset" data-min="'+m+'" class="'+(timer.preset===m?'sel':'')+'">'+fmtMins(m)+'</button>').join('')+'</div>' +
        '<div class="timer-actions"><button class="start" data-action="timer-toggle" id="timerToggle">'+(timer.running?'Pause':'Start focus')+'</button><button class="reset" data-action="timer-reset">Reset</button></div>' +
        '<p class="timer-note">Finished sessions auto-log focus + break minutes.</p><button class="btn-soft v4-voice" data-action="voice">Talk to Markbook</button></div></article>' +
    '</section>' +

    '<section class="v4-grid-3">'+germanPanelHTML()+codingPanelHTML()+careerPanelHTML()+'</section>' +
    '<section class="v4-grid-main">'+balancePanelHTML()+roadmapPanelHTML()+'</section>' + lanesPanelHTML() +
    phoneScreenPanelHTML() +
    phoneLockPanelHTML() +
    reviewsHTML() +
    '<section class="panel v4-card reveal"><div class="panel-head"><h2>Useful News</h2><span class="hint">Top tech stories</span></div><div id="newsPanel">Loading news…</div></section>' +
    '<p class="footer-note">Local-first · tasks live in Daily / Weekly / Monthly / Year · Ctrl+K palette · ? shortcuts</p>';
  const qf=$('#quickAddForm'); if(qf) qf.addEventListener('submit',quickAddSubmit);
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
      ? '<span class="log-note">✓ Done ' + esc(log.timeOfDay || '') + (log.minutes ? ' · ' + fmtMins(log.minutes) : '') + (log.enjoyment ? ' · ' + '★'.repeat(log.enjoyment) : '') + (log.note ? ' · “' + esc(log.note) + '”' : '') + '</span>'
      : skipped ? '<span>Skipped — ' + esc(log.reason || 'no reason') + '</span>'
      : '<span>' + esc(t.category || 'Personal') + ' · ' + esc(t.priority) + ' priority · ' + (t.points || 10) + ' pts</span>';
    return '<div class="list-row">' +
      '<button class="check' + (done ? ' on' : skipped ? ' skipped' : '') + '" data-action="' + (log ? 'undo' : 'complete') + '" data-id="' + t.id + '" title="' + (log ? 'Undo' : 'Complete') + '">' +
      (skipped ? '–' : '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5 5L20 6.5"/></svg>') + '</button>' +
      '<div class="list-info"><strong style="' + (done ? 'text-decoration:line-through' : '') + '">' + esc(t.title) + '</strong>' + meta +
      (t.due ? '<span> · Due ' + esc(t.due) + '</span>' : '') +
      ((t.subtasks||[]).length ? '<div class="v4-subtasks">' + t.subtasks.map((sub,idx)=>'<label><input type="checkbox" data-action="toggle-subtask" data-task="'+t.id+'" data-idx="'+idx+'"'+(sub.done?' checked':'')+'> '+esc(sub.title)+'</label>').join('') + '</div>' : '') +
      (t.link ? '<div style="margin-top:7px"><button class="row-btn" data-open-url="'+esc(t.link)+'">↗ Open direct link</button></div>' : '') + '</div>' +
      (log ? '<button class="row-btn" data-action="undo" data-id="' + t.id + '">Undo</button>'
           : '<button class="row-btn primary" data-action="complete" data-id="' + t.id + '">Complete</button><button class="row-btn" data-action="skip" data-id="' + t.id + '">Skip</button>') +
      (t.plan ? '<span class="hint">Plan task</span>'
        : '<button class="row-btn" data-action="edit-task" data-id="' + esc(t.id) + '">Edit</button>' +
          '<button class="row-btn danger" data-action="delete-task" data-id="' + esc(t.id) + '">Delete</button>') + '</div>';
  }).join('') : '<div class="panel empty"><div class="big"></div><strong>No ' + level + ' tasks yet</strong>Add one — small and specific beats big and vague.</div>';

  $('#main').innerHTML =
    subhead(titles[level], periodLabel(level)) +
    '<div class="summary-strip">' +
      '<div class="stat-card"><label>Completion</label><div class="value">' + stats.pct + '%</div><div class="sub">' + stats.done + ' of ' + stats.total + ' done this period</div></div>' +
      '<div class="stat-card"><label>Open</label><div class="value">' + stats.open + '</div><div class="sub">' + stats.skipped + ' skipped with a reason</div></div>' +
      '<div class="stat-card"><label>Streak</label><div class="value">' + currentStreak() + '</div><div class="sub">Best: ' + bestStreak() + ' days</div></div>' +
      '<div class="stat-card"><label>Momentum</label><div class="value">' + momentumScore() + '<span style="font-size:18px;color:var(--muted)">/100</span></div><div class="sub">Last 7 days, weighted to today</div></div>' +
    '</div>' +
    (level === 'daily' ? (() => { const yt = tasks.find((t)=>/youtube/i.test(t.title+' '+t.category)); const log = yt && logFor(yt);
      const ideas=['Warum du dich ständig entschuldigst','Die Psychologie des Schweigens','Menschen, die alles persönlich nehmen','Warum gute Menschen einsam sind','Die stille Kraft des Nein-Sagens','Warum du nachts alles überdenkst'];
      return '<section class="panel v4-card reveal" style="margin-bottom:18px"><div class="panel-head"><h2>Du und Du — daily upload</h2><span class="hint">Auto-monitored</span></div>' +
      '<p class="v4-copy">Status: <strong>'+(log&&log.status==='done'?'Uploaded / done today':log&&log.status==='skipped'?'Skipped today':'Not detected yet today')+'</strong>. Upload detection completes the task automatically; if it is still open in the evening, Markbook sends a reminder notification.</p>' +
      '<p class="v4-copy">Next-video suggestion: <strong>'+esc(ideas[dayIndex()%ideas.length])+'</strong></p>' +
      '<div class="v4-actions"><button class="btn-soft" data-open-url="https://studio.youtube.com">↗ Check progress (Studio analytics)</button><button class="btn-soft" data-open-url="https://www.youtube.com/@DuUndDuMotivation">↗ Channel</button></div></section>'; })() : '') +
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
    '<div class="year-grid">' + cells + '</div></div>' +
    '<div class="panel white" style="margin-top:22px"><div class="panel-head"><h2>Yearly Tasks</h2><span class="hint">'+levelStats('yearly').done+'/'+levelStats('yearly').total+' done</span></div>' +
    (tasksFor('yearly').length ? tasksFor('yearly').map((t)=>{const log=logFor(t);const done=log&&log.status==='done';const skipped=log&&log.status==='skipped';
      return '<div class="list-row"><div class="list-info"><strong style="'+(done?'text-decoration:line-through':'')+'">'+esc(t.title)+'</strong><span>'+esc(t.category||'Personal')+' · '+(t.points||10)+' pts'+(t.due?' · due '+esc(t.due):'')+'</span></div>' +
      (log?'<button class="row-btn" data-action="undo" data-id="'+t.id+'">Undo</button>':'<button class="row-btn primary" data-action="complete" data-id="'+t.id+'">Complete</button><button class="row-btn" data-action="skip" data-id="'+t.id+'">Skip</button>') +
      (t.plan?'<span class="hint">Plan task</span>':'<button class="row-btn" data-action="edit-task" data-id="'+esc(t.id)+'">Edit</button>')+'</div>';}).join('')
      : '<p class="v4-empty">No yearly tasks yet. Quick-add one from Dashboard with words like B1, monetization, or internship.</p>') + '</div>';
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
      '<div class="stat-card"><label>Focus time</label><div class="value">' + fmtMins(focusTotal) + '</div><div class="sub">' + fmtMins(focusMinutesOn(todayKey(), 'focus')) + ' today</div></div>' +
      '<div class="stat-card"><label>Avg enjoyment</label><div class="value">' + avgEnjoy + '<span style="font-size:18px;color:var(--muted)">/5 ★</span></div><div class="sub">From ' + enjoys.length + ' check-ins</div></div>' +
    '</div>' +
    reviewsHTML() +
    '<div class="panel white" style="margin-bottom:22px"><div class="panel-head"><h2>Activity by Hour</h2><span class="hint">Learned from timestamps</span></div>' + hourHeatmapHTML() + '</div>' +
    '<div class="panel white" style="margin-bottom:22px"><div class="panel-head"><h2>Consistency Heatmap</h2><span class="hint">Last 26 weeks · each square is a day</span></div><div class="heatmap">' + heat + '</div></div>' +
    '<div class="insight-grid" style="margin-bottom:22px">' +
      '<div class="insight"><div class="ico"></div><strong>Your power time</strong><p>' + (bestTime ? 'Most completions happen in the <b>' + esc(bestTime[0]) + '</b> (' + bestTime[1] + ' tasks). Protect that slot.' : 'Complete tasks at different times and your best slot will show here.') + '</p></div>' +
      '<div class="insight"><div class="ico"></div><strong>Strongest lane</strong><p>' + (topCat ? '<b>' + esc(topCat[0]) + '</b> leads with ' + topCat[1] + ' completions. Feed the winner, fix the weakest lane next.' : 'Your strongest category will appear after your first completions.') + '</p></div>' +
      '<div class="insight"><div class="ico"></div><strong>What felt hard / boring</strong><p>' + (hardNotes.length ? hardNotes.map((l) => '“' + esc(l.note) + '” <span style="color:var(--faint)">(' + esc(l.title) + ')</span>').join('<br>') : 'Notes from your check-ins will collect here so patterns become obvious.') + '</p></div>' +
      '<div class="insight"><div class="ico">⏭</div><strong>Skip patterns</strong><p>' + (skipReasons.length ? skipReasons.map((l) => '“' + esc(l.reason) + '” <span style="color:var(--faint)">(' + esc(l.title) + ')</span>').join('<br>') : 'No skips logged. Either perfect — or not started yet. ') + '</p></div>' +
      '<div class="insight"><div class="ico"></div><strong>Coach verdict</strong><p>' + esc(coachMessage().them) + '</p></div>' +
      '<div class="insight"><div class="ico"></div><strong>Your data, your laptop</strong><p>Everything is stored locally and works offline.<br><br><button class="row-btn primary" data-action="export">Export backup</button> <button class="row-btn" data-action="import">Import backup</button></p></div>' +
    '</div>' +
    '<div class="panel white" style="margin-bottom:22px"><div class="panel-head"><h2>Weekly Report Card</h2><span class="hint">Last 7 days</span></div>' +
    (() => {
      const w = weeklyReport(); const f = freezeInfo();
      return '<p style="font-size:15px;line-height:1.7">Tasks done <strong>' + w.tasksDone + '</strong> · average day <strong>' + w.avgRatio + '%</strong> · learning <strong>' + fmtMins(w.learningMinutes) + '</strong> vs wasting <strong>' + fmtMins(w.wasteMinutes) + '</strong> · focus <strong>' + fmtMins(w.focusMinutes) + '</strong>.<br>' +
        'Best day ' + (w.bestDay || '—') + ' · weakest ' + (w.worstDay || '—') + '.<br>' +
        'Streak freezes available: <strong>' + f.available + '</strong> (earn 1 per 7 perfect days; used ' + f.used + ').' +
        (f.available > 0 ? ' <button class="row-btn" data-action="use-freeze">Use freeze for yesterday</button>' : '') + '</p>';
    })() + '</div>' +
    '<div class="panel white" style="margin-bottom:22px"><div class="panel-head"><h2>One-Line Journal</h2><span class="hint">What did today teach you?</span></div>' +
    '<div style="display:flex;gap:8px"><input id="journalInput" maxlength="280" placeholder="One honest line about today…" value="' + esc((state.journal || {})[todayKey()] || '') + '" style="flex:1;padding:11px 14px;border:1px solid var(--line2);border-radius:6px;background:var(--card,#fff);color:inherit">' +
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
        ['Coursera', '#059669', ['ML Specialization start (18 Dec, Day 1)', 'ML Specialization finish + Smart Campus ML', 'Generative AI with LLMs + RAG project', 'Deep Learning 1-2', 'Deep Learning 3 + classifier', '2–3 certificates + 3 projects + portfolio']],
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
        '<p style="font-size:14px;margin-bottom:10px">Learning <strong>' + fmtMins(b.learningMinutes) + '</strong> · Productive <strong>' + fmtMins(b.productiveMinutes) + '</strong> · Neutral <strong>' + fmtMins(b.neutralMinutes) + '</strong> · Wasting <strong>' + fmtMins(b.wasteMinutes) + '</strong></p>' +
        (b.topSites.length ? '<p style="font-size:14px;margin-bottom:10px">Top sites: ' + b.topSites.map((x) => '<strong>' + esc(x.site) + '</strong> ' + fmtMins(x.minutes)).join(' · ') + '</p>' : '<p style="font-size:14px;opacity:.75">No browsing tracked yet today. Install the companion Chrome extension (browser-extension folder in the repo) for exact tab tracking.</p>') +
        (b.recentPages.length ? '<div>' + b.recentPages.map((v) =>
          '<div class="rank-row"><div class="rank-avatar" style="background:' + (v.verdict === 'learning' ? '#3f6b4f' : v.verdict === 'waste' ? '#c2502a' : '#8a7a5c') + '">' + (v.verdict === 'learning' ? '' : v.verdict === 'waste' ? '' : '•') + '</div>' +
          '<div class="rank-info"><strong style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(v.title) + '</strong><span>' + esc(v.site || '') + ' · ' + esc(v.verdict) + '</span></div>' +
          '<div class="rank-points">' + fmtMins(v.minutes) + '</div></div>').join('') + '</div>' : '');
    })() + '</div>' +
    '<div class="panel"><div class="panel-head"><h2>Quests &amp; Trophies</h2><span class="hint">' + quests().filter((q) => q.unlocked).length + ' of ' + quests().length + ' unlocked</span></div><div class="quest-grid">' + questCards + '</div></div>';
}

/* ---------- render router ---------- */
function sanitizeState() {
  if (!Array.isArray(state.tasks)) state.tasks = [];
  state.tasks = state.tasks.filter((t) => t && typeof t.title === 'string' && t.title);
  ['logs','focus','activity','phoneActivity','phoneReports'].forEach((k) => {
    if (!Array.isArray(state[k])) state[k] = [];
    state[k] = state[k].filter((x) => x && typeof x === 'object');
  });
  state.activity.forEach((a) => { a.minutes = Math.max(0, parseInt(a.minutes, 10) || 0); });
  state.focus.forEach((f) => { f.minutes = Math.max(0, parseInt(f.minutes, 10) || 0); });
  if (!state.settings || typeof state.settings !== 'object') state.settings = {};
  if (!state.journal || typeof state.journal !== 'object') state.journal = {};
}
function normalizeState() {
  sanitizeState();
  (state.tasks || []).forEach((t) => {
    if (!t.category) t.category = 'Personal';
    if (!t.priority) t.priority = 'Medium';
    if (!t.points) t.points = 10;
    if (!t.level) t.level = 'daily';
    if (!t.id) t.id = uid();
  });
  state.journal = state.journal || {};
  state.freezes = state.freezes || { earned: 0, used: [] };
  state.settings = state.settings || {};
  if (state.settings.youtubeAuto === undefined) state.settings.youtubeAuto = true;
  state.settings.youtubeChannelId = state.settings.youtubeChannelId || 'UCG_5juIoYxYsGVEZGHpqwcg';
  state.settings.theme = state.settings.theme || 'light';
  state.settings.budgets = state.settings.budgets || { 'instagram.com': 20, 'youtube.com': 90 };
  if (!Array.isArray(state.phoneActivity)) state.phoneActivity = [];
  if (!Array.isArray(state.phoneReports)) state.phoneReports = [];
  if (!state.phoneLock) state.phoneLock = { active:false, code:'', startedAt:null, expiresAt:null, minutes:25, source:'', unlockRequested:false, attempts:0, verifyBlockedUntil:null };
  if (!state.phoneLimits) state.phoneLimits = { 'com.instagram.android':20, 'com.facebook.katana':15, 'com.google.android.youtube':60, 'com.zhiliaoapp.musically':10 };
  document.body.classList.toggle('dark', state.settings.theme === 'dark');
}
function render() {
  normalizeState();
  $$('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  const ps=$('#profileSub'); if(ps) ps.textContent = 'Momentum ' + momentumScore() + ' · streak ' + currentStreak();
  const bd=$('#bellDot'); if(bd) bd.classList.toggle('off', !state.settings.notifications);
  const titles={dashboard:'Dashboard',daily:'Daily',german:'German',coding:'Coding',career:'Career',weekly:'Weekly',monthly:'Monthly',year:'Year',review:'Reviews'};
  const crumb=$('#crumb'); if(crumb) crumb.textContent=titles[view]||view;
  try {
    if (view === 'dashboard') { renderDashboard(); fillNews(); }
    else if (view === 'german') { $('#main').innerHTML=subhead('German','A1 now, B1 by June — direct buttons inside the section.',false)+'<section class="v4-grid-main">'+germanPanelHTML()+balancePanelHTML()+'</section>'+roadmapPanelHTML(); }
    else if (view === 'coding') { $('#main').innerHTML=subhead('Coding','AI-era survival plan, rotating daily.',false)+'<section class="v4-grid-main">'+codingPanelHTML()+careerPanelHTML()+'</section>'+roadmapPanelHTML(); }
    else if (view === 'career') { $('#main').innerHTML=subhead('Career','LinkedIn habit, Coursera, useful articles.',false)+setupPlanHTML()+'<section class="v4-grid-main">'+careerPanelHTML()+balancePanelHTML()+'</section><section class="panel v4-card reveal"><div class="panel-head"><h2>Useful News</h2><span class="hint">Top tech stories</span></div><div id="newsPanel">Loading news…</div></section>'; fillNews(); }
    else if (view === 'year') renderYear();
    else if (view === 'review') { renderReview(); fillActivityMap(); }
    else renderList(view);
  } catch (err) {
    const m=document.getElementById('main');
    if(m) m.innerHTML='<div class="panel white" style="margin:22px"><h2>This section hit a snag</h2><p style="margin-top:8px">Your tasks and data are safe.</p><p style="margin-top:14px"><button class="btn-dark" data-action="goto" data-view="dashboard">Back to Dashboard</button></p></div>';
  }
  bindReveal();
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
      ['daily', 'weekly', 'monthly', 'yearly'].map((l) => '<option value="' + l + '"' + (t.level === l ? ' selected' : '') + '>' + l[0].toUpperCase() + l.slice(1) + '</option>').join('') + '</select></div>' +
    '<div class="field"><label>Category</label><input name="category" list="catList" maxlength="30" value="' + esc(t.category || 'Personal') + '"><datalist id="catList">' + cats.map((c) => '<option value="' + esc(c) + '">').join('') + '</datalist></div></div>' +
    '<div class="field-row"><div class="field"><label>Priority</label><select name="priority">' +
      ['High', 'Medium', 'Low'].map((p) => '<option' + (t.priority === p ? ' selected' : '') + '>' + p + '</option>').join('') + '</select></div>' +
    '<div class="field"><label>Points</label><input name="points" type="number" min="1" max="500" value="' + (t.points || 20) + '"></div></div>' +
    '<div class="field"><label>Deadline (optional — urgent tasks stand out)</label><input name="due" type="date" value="' + esc(t.due || '') + '"></div>' +
    '<div class="field"><label>Link (optional)</label><input name="link" type="url" maxlength="300" placeholder="https://…" value="' + esc(t.link || '') + '"></div>' +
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
      link: String(fd.get('link') || '').trim().slice(0,300),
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
  const phone = !!window.__MARKBOOK_PHONE__;
  openModal(
    '<h3>Settings</h3><p class="modal-sub">' + (phone ? 'Your day, your rules. Changes save automatically.' : 'Reminders tease you every 30 minutes while the app is running (quiet hours 21:30–09:00). Closing the window keeps it in the tray.') + '</p>' +
    '<div class="toggle-row"><div><strong>Reminders</strong><span>A gentle nudge if today\'s tasks are not done</span></div>' +
    '<button class="switch' + (s.notifications ? ' on' : '') + '" id="swNotif" aria-label="Toggle notifications"></button></div>' +
    (phone ? '' : '<div class="toggle-row"><div><strong>Start on login</strong><span>Open Markbook automatically when Ubuntu starts</span></div>' +
    '<button class="switch' + (s.autostart ? ' on' : '') + '" id="swAuto" aria-label="Toggle autostart"></button></div>') +
    '<div class="toggle-row"><div><strong>Activity awareness</strong><span>Recognises what you are working on and logs focus automatically. Private to your devices.</span></div>' +
    '<button class="switch' + (state.settings.activityTracking ? ' on' : '') + '" id="swActivity" aria-label="Toggle activity awareness"></button></div>' +
    '<div class="toggle-row"><div><strong>GitHub auto-detect</strong><span>Weekly GitHub task auto-completes when @' + esc(state.settings.githubUser || '') + ' pushes</span></div>' +
    '<button class="switch' + (state.settings.githubAuto ? ' on' : '') + '" id="swGithub" aria-label="Toggle GitHub auto-detect"></button></div>' +
    '<div class="toggle-row"><div><strong>Dark theme</strong><span>Easier on the eyes at night</span></div>' +
    '<button class="switch' + (state.settings.theme === 'dark' ? ' on' : '') + '" id="swTheme" aria-label="Toggle dark theme"></button></div>' +
    '<div class="toggle-row"><div><strong>Exam / university mode</strong><span>Pause without unfair streak break — today is protected</span></div>' +
    '<button class="switch' + (((state.settings.examDays||[]).includes(todayKey())) ? ' on' : '') + '" id="swExam" aria-label="Toggle exam mode"></button></div>' +
    '<div class="toggle-row"><div><strong>YouTube upload auto-detect</strong><span>Daily YouTube task completes when a video goes live on Du und Du today</span></div>' +
    '<button class="switch' + (state.settings.youtubeAuto ? ' on' : '') + '" id="swYoutube" aria-label="Toggle YouTube auto-detect"></button></div>' +
    '<div class="toggle-row"><div><strong>Screen-time budgets</strong><span>Daily minutes before Markbook warns you</span></div>' +
    '<div style="display:flex;gap:8px;align-items:center"><label style="font-size:12px">Instagram <input id="budgetIg" type="number" min="0" max="600" style="width:64px" value="' + ((state.settings.budgets || {})['instagram.com'] || 20) + '"></label>' +
    '<label style="font-size:12px">YouTube <input id="budgetYt" type="number" min="0" max="600" style="width:64px" value="' + ((state.settings.budgets || {})['youtube.com'] || 90) + '"></label></div></div>' +
    (phone ? '' : '<div class="toggle-row"><div><strong>Desktop shortcut</strong><span>Add Markbook to your desktop and app menu — open it with a click, no terminal</span></div>' +
    '<button class="row-btn" data-action="install-shortcut">Create shortcut</button>' +
'</div>') +
    (phone ? '' : '<div class="toggle-row"><div><strong>Pair phone</strong><span id="linkInfo">Markbook Link finds your phone on this Wi-Fi automatically. Open Markbook on your phone, Settings, enter this code once.</span></div>' +
    '<strong id="linkCode" style="font-size:20px;letter-spacing:3px">····</strong></div>') +
    '<div class="toggle-row"><div><strong>Backup</strong><span>Export or import all your data as one file</span></div>' +
    '<div style="display:flex;gap:8px"><button class="row-btn" data-action="export">Export</button><button class="row-btn" data-action="import">Import</button></div></div>' +
    '<div class="modal-actions"><button class="btn-soft" data-action="test-notif">Test notification</button>' +
    '<button class="btn-dark" data-action="close-modal">Done</button></div>'
  );
  if (window.desktop && window.desktop.linkInfo) {
    window.desktop.linkInfo().then((info) => {
      const el = document.getElementById('linkCode');
      if (el && info) el.textContent = info.code;
      const sub = document.getElementById('linkInfo');
      if (sub && info && info.paired) sub.textContent = 'Phone paired. It reconnects automatically on this Wi-Fi, Tailscale, or relay.';
    }).catch(() => {});
  }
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
  const swExam = $('#swExam');
  if (swExam) swExam.addEventListener('click', (e) => {
    state.settings.examDays = state.settings.examDays || [];
    const k = todayKey(); const i = state.settings.examDays.indexOf(k);
    if (i >= 0) state.settings.examDays.splice(i,1); else state.settings.examDays.push(k);
    e.currentTarget.classList.toggle('on', state.settings.examDays.includes(k));
    saveState(); toast(state.settings.examDays.includes(k) ? 'Exam mode ON today — streak protected.' : 'Exam mode OFF.');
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
      saveState(); toast('Budget saved: ' + site + ' ' + fmtMins(state.settings.budgets[site]) + '/day.');
    });
  };
  budgetWire('#budgetIg', 'instagram.com');
  budgetWire('#budgetYt', 'youtube.com');
  const swAutoEl = $('#swAuto'); if (swAutoEl) swAutoEl.addEventListener('click', async (e) => {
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
      state.logs.push({ id: uid(), taskId: task.id, title: task.title, level: task.level,
        category: task.category, periodKey: periodKey('daily'), date: todayKey(),
        status: 'done', minutes: 0, enjoyment: 0, points: task.points || 10,
        note: 'Auto-detected upload: ' + (r.title || ''), via: 'youtube-auto', at: new Date().toISOString() });
      saveState(); render();
      toast('YouTube upload detected — daily task complete: ' + (r.title || 'new video'));
    }
  } catch (e) { /* offline is fine */ }
}
/* ---------- screen-time budgets ---------- */
const budgetWarned = {};
function checkBudgets() {
  normalizeState();
  if (!state.settings.notifications) return;
  const budgets = state.settings.budgets || {};
  const today = browsingToday();
  (today.topSites || []).forEach(({ site, minutes }) => {
    const limit = budgets[site];
    if (!limit) return;
    [80, 100].forEach((pct) => {
      const key = site + ':' + pct + ':' + todayKey();
      if (minutes >= (limit * pct) / 100 && !budgetWarned[key]) {
        budgetWarned[key] = true;
        const msg = site + ': ' + fmtMins(minutes) + ' of ' + fmtMins(limit) + ' budget used (' + pct + '%).';
        toast(msg);
        if (window.desktop && window.desktop.notify) window.desktop.notify('Screen-time budget', msg);
      }
    });
  });
}

/* ---------- export / import ---------- */
function exportData() {
  if (window.desktop && window.desktop.exportFile) { window.desktop.exportFile('progress-tracker-backup-' + todayKey() + '.json', JSON.stringify(Object.assign({}, state, { phoneLock: Object.assign({}, state.phoneLock, { code: '' }) }), null, 2)); toast('Backup exported. Keep it somewhere safe.'); return; }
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
      const keepLock = state.phoneLock;
      const keepLimits = state.phoneLimits;
      state = Object.assign(seedState(), parsed);
      state.phoneLock = keepLock;
      state.phoneLimits = keepLimits;
      sanitizeState(); ensureCourseraPlan();
      saveState(); closeModal(); render();
      toast('Backup imported. Welcome back, Ali.');
    } catch (e) { toast('That file is not a valid Markbook backup.'); }
  };
  reader.readAsText(file);
}

/* ---------- actions ---------- */
document.addEventListener('click', (e) => {
  const openEl = e.target.closest('[data-open-url]');
  if (openEl) { if (window.desktop && window.desktop.openExternal) window.desktop.openExternal(openEl.dataset.openUrl); else window.open(openEl.dataset.openUrl,'_blank'); return; }
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;
  const task = el.dataset.id ? state.tasks.find((t) => t.id === el.dataset.id) : null;
  if (action === 'goto') { view = el.dataset.view; closeModal(); render(); window.scrollTo({top:0,behavior:'smooth'}); }
  else if (action === 'palette') openPalette();
  else if (action === 'shortcuts') openShortcuts();
  else if (action === 'notifications') openNotifications();
  else if (action === 'export-report') exportReport();
  else if (action === 'theme-toggle') { state.settings.theme=state.settings.theme==='dark'?'light':'dark'; saveState(); render(); toast(state.settings.theme==='dark'?'Dark theme on.':'Light theme on.'); }
  else if (action === 'match-reveal') { el.querySelector('span').textContent = el.dataset.answer; el.classList.add('revealed'); }
  else if (action === 'speak-german') { if (window.desktop && window.desktop.speak) window.desktop.speak(el.dataset.words||'', 'de-DE'); else { try { const u=new SpeechSynthesisUtterance(el.dataset.words||''); u.lang='de-DE'; u.rate=.82; speechSynthesis.cancel(); speechSynthesis.speak(u); } catch(err) { toast('Speech is unavailable right now.'); } } }
  else if (action === 'new-task') taskFormModal(null, el.dataset.level);
  else if (action === 'edit-task' && task) { if (task.plan) toast('Plan tasks are protected — add your own task instead.'); else taskFormModal(task); }
  else if (action === 'delete-task' && task) {
    if (task.plan) { toast('Plan task — protected from accidental delete. Skip it for today instead.'); return; }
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
          if (window.desktop && window.desktop.onVoiceProgress && !window.__voiceProgressWired) {
            window.__voiceProgressWired = true;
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
  else if (action === 'phone-limit') {
    if (window.__MARKBOOK_PHONE__) { toast('App limits can only be changed on your laptop Markbook.'); return; }
    const pkg = el.dataset.pkg, delta = parseInt(el.dataset.delta,10)||0;
    state.phoneLimits = state.phoneLimits || {};
    state.phoneLimits[pkg] = Math.max(0, Math.min(600, (state.phoneLimits[pkg]||0) + delta));
    saveState(); render(); toast('Phone limit updated — syncs to phone automatically.');
  }
  else if (action === 'phone-lock-start') {
    const mins = parseInt(el.dataset.min,10)||25;
    if (!confirm('Lock your phone for '+fmtMins(mins)+'? Unlock only from laptop Markbook (code or Unlock button), or timed auto-expire. Emergency calls stay available.')) return;
    if (window.__MARKBOOK_PHONE__ && window.desktop && window.desktop.phoneLockStart) window.desktop.phoneLockStart(mins);
    else startPhoneLock(mins,'laptop');
  }
  else if (action === 'phone-lock-unlock') { unlockPhoneLock('laptop-button'); toast('Phone unlock sent — it polls every ~10 seconds while locked.'); }
  else if (action === 'phone-lock-verify') {
    const input=$('#phoneLockCode'); const code=input?input.value:'';
    if (window.desktop && window.desktop.phoneLockVerify) window.desktop.phoneLockVerify(code);
    else { const r=verifyPhoneLock(code); toast(r.ok?'Unlocked.':'Wrong code.'); }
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
      toast('Focus ' + fmtMins(timer.preset) + '. Phone down, Ali.');
    }
  }
  else if (action === 'timer-reset') { stopTimer(); timer.left = timer.total; render(); }
});
$('#nav').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-view]');
  if (b) { view = b.dataset.view; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
});
$('#btnSettings').addEventListener('click', settingsModal);
$('#btnBell').addEventListener('click', openNotifications);
const btnTheme=$('#btnTheme'); if(btnTheme) btnTheme.addEventListener('click',()=>{state.settings.theme=state.settings.theme==='dark'?'light':'dark';saveState();render();});
const btnPalette=$('#btnPalette'); if(btnPalette) btnPalette.addEventListener('click',openPalette);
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

function pointsBalance() { return Math.max(0, totalPoints() - ((state.shop && state.shop.spent) || 0)); }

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
  if (window.__MARKBOOK_PHONE__) {
    const prevPhone = nowActivity;
    if (prevPhone && act && prevPhone.category === act.category && prevPhone.app === act.app) act.since = prevPhone.since;
    nowActivity = act;
    if (view === 'dashboard' && (!prevPhone || prevPhone.category !== act.category || prevPhone.app !== act.app || prevPhone.title !== act.title)) render();
    return;
  }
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
  const siteMins = (re) => (state.activity || []).filter((a) => a.date === todayKey()
    && re.test(((a.site || '') + ' ' + (a.title || '') + ' ' + (a.category || ''))))
    .reduce((n, a) => n + (a.minutes || 0), 0);
  const rules = [
    { match: /german/i, cats: ['German'], need: 20, label: 'German' },
    { match: /chess/i, cats: ['Chess'], need: 10, label: 'Chess' },
    { match: /coursera/i, need: 25, label: 'Coursera', mins: () => siteMins(/coursera/i) },
    { match: /coding practice/i, cats: ['Coding'], need: 25, label: 'Coding' },
    { match: /ubuntu/i, need: 10, label: 'Ubuntu/terminal', mins: () => siteMins(/terminal|ubuntu/i) },
    { match: /ai tool/i, cats: ['AI Study'], need: 10, label: 'AI tools' },
    { match: /it fundamentals/i, need: 15, label: 'IT study', mins: () => siteMins(/developer\.mozilla|stackoverflow|docs|Study/i) },
    { match: /linkedin|github small/i, need: 10, label: 'LinkedIn/GitHub', mins: () => siteMins(/linkedin|github/i) }
  ];
  let changed = false;
  // Random video: 15+ mins long-form YouTube today, Shorts never count.
  const ytMins = (state.activity || []).filter((a) => a.date === todayKey() && a.category === 'YouTube'
    && a.verdict !== 'waste' && !/shorts|german|deutsch/i.test(a.title || '')).reduce((n, a) => n + (a.minutes || 0), 0);
  tasksFor('daily').forEach((t) => {
    if (logFor(t)) return;
    if (/random video/i.test(t.title) && ytMins >= 15) {
      state.logs.push({ id: uid(), taskId: t.id, title: t.title, level: t.level, category: t.category,
        periodKey: periodKey(t.level), date: todayKey(), status: 'done', minutes: ytMins,
        enjoyment: null, note: 'Auto-completed: ' + fmtMins(ytMins) + ' long-form YouTube detected (' + randomVideoToday().category + ' day)', points: t.points,
        via: 'autopilot', at: new Date().toISOString() });
      changed = true;
      toast('Auto-completed: ' + t.title + ' (' + fmtMins(ytMins) + ' watched)');
      return;
    }
    const rule = rules.find((r) => r.match.test(t.title + ' ' + t.category));
    if (!rule) return;
    const mins = rule.mins ? rule.mins() : (rule.cats || []).reduce((n, c) => n + (today[c] || 0), 0);
    if (mins >= rule.need) {
      state.logs.push({ id: uid(), taskId: t.id, title: t.title, level: t.level, category: t.category,
        periodKey: periodKey(t.level), date: todayKey(), status: 'done', minutes: mins,
        enjoyment: null, note: 'Auto-completed: ' + fmtMins(mins) + ' ' + rule.label + ' detected', points: t.points,
        via: 'autopilot', at: new Date().toISOString() });
      changed = true;
      toast('Auto-completed: ' + t.title + ' (' + fmtMins(mins) + ' detected)');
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
    body = '<p class="now-sub">Watching what you are working on — open your editor, browser or course and Markbook will recognise it.</p>';
  } else if (a.category === 'Idle') {
    body = '<p class="now-sub">Idle for ' + fmtMins(Math.round((a.idleSeconds || 0) / 60)) + '. Breaks count too — come back fresh.</p>';
  } else {
    const mins = Math.max(0, Math.round((Date.now() - a.since) / 60000));
    const open = tasksFor('daily').filter((t) => !logFor(t));
    let hint = '';
    if (a.category === 'Coding' && open.some((t) => /github|web|code/i.test(t.title + t.category))) hint = 'This feeds your coding goals — push when done and GitHub ticks itself. ';
    else if (a.category === 'German' && open.some((t) => /german/i.test(t.title))) hint = 'German task is open today — 20 minutes here and it is done. ';
    else if (a.category === 'Chess' && open.some((t) => /chess/i.test(t.title))) hint = 'One finished game = Chess task done. ';
    else if (a.verdict === 'learning') hint = 'This counts as learning. Keep going — it is logged in your daily track.';
    else if (a.verdict === 'waste' && open.length) hint = 'Honesty check: this looks like time-wasting and ' + open.length + ' task(s) are open (' + open[0].title + ' first?). 20 min of this and I will nudge you.';
    else if (a.category === 'YouTube' && open.length) hint = 'Careful, Ali — ' + open.length + ' task(s) still open today: ' + open[0].title + ' first? ';
    else if (PRODUCTIVE.includes(a.category)) hint = 'Productive lane — this time auto-logs as focus. ';
    body = '<div class="now-main"><span class="now-dot"></span><strong>' + esc(a.app) + '</strong><span class="now-cat">' + esc(a.category) + '</span>' +
      '<span class="now-cat" style="background:' + (a.verdict === 'learning' ? '#e3e8dd;color:#3f6b4f' : a.verdict === 'waste' ? '#f0e0d4;color:#a03d1e' : '#ece7da;color:#6b5d43') + '">' + esc(a.verdict || 'neutral') + '</span>' +
      '<span class="now-mins">' + fmtMins(mins) + (a.openTabs ? ' · ' + a.openTabs + ' tabs' : '') + '</span></div>' +
      (a.title ? '<p class="now-title">' + esc(String(a.title).slice(0, 90)) + '</p>' : '') +
      (hint ? '<p class="now-sub">' + esc(hint) + '</p>' : '');
  }
  return '<section class="panel white now-card" style="margin-bottom:22px"><div class="panel-head"><h2>Right Now</h2>' +
    '<span class="hint">' + (top.length ? 'Today: ' + top.map(([c, m]) => esc(c) + ' ' + fmtMins(m)).join(' · ') : 'Activity stays on this laptop') + '</span></div>' + body + '</section>';
}

/* ---------- Muse link (coach actions from chat) ---------- */
function findTask(query) {
  if (!query) return null;
  const q = String(query).trim().toLowerCase();
  if (!q) return null;
  return state.tasks.find((t) => t.id === query)
    || state.tasks.find((t) => (t.title || '').toLowerCase() === q)
    || state.tasks.find((t) => (t.title || '').toLowerCase().includes(q))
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
    phoneActivity: (state.phoneActivity || []).slice(-7),
    phoneLock: publicPhoneLock(),
    phoneReports: (state.phoneReports || []).slice(-20),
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
  if (action === 'reload-state') {
    const incoming = p && p.state;
    if (!incoming || !Array.isArray(incoming.tasks) || !Array.isArray(incoming.logs)) return { ok:false, error:'invalid state' };
    if (incoming.updatedAt && state.updatedAt && incoming.updatedAt < state.updatedAt)
      return { ok:false, status:409, error:'stale state — laptop has newer data' };
    const keepLock = state.phoneLock;
    const keepLimits = state.phoneLimits;
    state = Object.assign(seedState(), incoming);
    state.phoneLock = keepLock; // lock + code are laptop-owned, never accepted from phone
    state.phoneLimits = keepLimits; // limits laptop-only, phone state cannot raise them
    sanitizeState();
    normalizeState(); saveState({ preserveUpdatedAt: true }); render();
    return { ok:true, updatedAt: state.updatedAt, summary: coachSummary() };
  }
  if (action === 'phone-lock') {
    const op = String(p.action || 'status');
    if (op === 'start') return startPhoneLock(p.minutes, p.source || 'phone');
    if (op === 'unlock') return unlockPhoneLock(p.source || 'laptop');
    if (op === 'verify') return verifyPhoneLock(p.code);
    return Object.assign(publicPhoneLock(), { ok:true });
  }
  if (action === 'phone-report') {
    normalizeState();
    const entry = { id: uid(), type:String(p.type||'report').slice(0,50),
      message:String(p.message||'').slice(0,280), important:!!p.important,
      at:String(p.at || new Date().toISOString()).slice(0,40),
      data:(p.data && typeof p.data==='object') ? p.data : {} };
    state.phoneReports = (state.phoneReports||[]).concat(entry).slice(-100);
    saveState(); render();
    return { ok:true, report:entry };
  }
  if (action === 'phone-activity') {
    normalizeState();
    state.phoneActivity = state.phoneActivity || [];
    const entry = {
      date: String(p.date || todayKey()).slice(0, 10),
      at: new Date().toISOString(),
      device: String(p.device || 'Android phone').slice(0, 60),
      screenMinutes: Math.max(0, parseInt(p.screenMinutes, 10) || 0),
      unlocks: Math.max(0, parseInt(p.unlocks, 10) || 0),
      learningMinutes: Math.max(0, parseInt(p.learningMinutes, 10) || 0),
      wasteMinutes: Math.max(0, parseInt(p.wasteMinutes, 10) || 0),
      topApps: (Array.isArray(p.topApps) ? p.topApps : []).slice(0, 12).map((a) => ({
        name: String((a && (a.name || a.package)) || '').slice(0, 60),
        package: String((a && a.package) || '').slice(0, 80),
        minutes: Math.max(0, parseInt(a && a.minutes, 10) || 0),
        verdict: ['learning','productive','neutral','waste'].includes(a && a.verdict) ? a.verdict : 'neutral'
      })),
      currentApp: String(p.currentApp || '').slice(0, 80),
      notificationsToday: Math.max(0, parseInt(p.notificationsToday,10)||0),
      battery: p.battery == null ? null : Math.max(0, Math.min(100, parseInt(p.battery,10)||0)),
      charging: !!p.charging,
      permissions: (p.permissions && typeof p.permissions === 'object') ? p.permissions : {},
      lock: (p.lock && typeof p.lock === 'object') ? { active:!!p.lock.active, expiresAt:p.lock.expiresAt||null } : { active:false, expiresAt:null }
    };
    state.phoneActivity = state.phoneActivity.filter((x) => x.date !== entry.date);
    state.phoneActivity.push(entry);
    state.phoneActivity = state.phoneActivity.slice(-60);
    saveState(); render();
    return { ok: true, phoneActivity: entry };
  }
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
      typeof x === 'string' ? { title: x, done: false } : { title: String((x && x.title) || ''), done: !!(x && x.done) });
    saveState(); render();
    return { ok: true, task: task.title, subtasks: task.subtasks, summary: coachSummary() };
  }
  if (action === 'complete-subtask') {
    const task = findTask(p.task);
    if (!task || !task.subtasks) return { ok: false, error: 'task/subtasks not found' };
    const sub = task.subtasks.find((x) => x && x.title && x.title.toLowerCase().includes(String(p.step || '').toLowerCase()));
    if (!sub) return { ok: false, error: 'step not found' };
    sub.done = true; saveState(); render();
    return { ok: true, task: task.title, step: sub.title, summary: coachSummary() };
  }
  if (action === 'github-check') return checkGithubPush().then((r) => Object.assign(r, { summary: coachSummary() }));
  if (action === 'delete-tasks') {
    const titles = p.titles || [];
    const before = state.tasks.length;
    state.tasks = state.tasks.filter((t) => t.plan || !titles.includes(t.title)); // plan tasks protected
    saveState(); render();
    return { ok: true, deleted: before - state.tasks.length, remaining: state.tasks.length };
  }
  if (action === 'fix-yearly') {
    const titles = p.titles || [];
    let fixed = 0;
    state.tasks.forEach((t) => { if (!t.plan && titles.includes(t.title)) { t.level = 'yearly'; fixed++; } });
    saveState(); render();
    return { ok: true, fixed };
  }
  if (action === 'edit-task' || action === 'delete-task') {
    const task = findTask(p.taskId || p.id);
    if (!task) return { ok:false, error:'task not found' };
    if (task.plan) return { ok:false, error:'Plan tasks are protected from edit/delete.' };
    if (action === 'delete-task') state.tasks = state.tasks.filter(x=>x.id!==task.id);
    else { if (p.title) task.title = String(p.title).slice(0,90);
      if (p.category) task.category = String(p.category).slice(0,30);
      if (p.link !== undefined) task.link = String(p.link).slice(0,300);
      if (['daily','weekly','monthly','yearly'].includes(p.level)) task.level = p.level; }
    saveState(); render(); return { ok:true, task: task.title, summary: coachSummary() };
  }
  if (action === 'add-task') {
    const title = String(p.title || '').trim().slice(0, 90);
    if (!title) return { ok: false, error: 'title required' };
    if (p.link) {
      const existing = state.tasks.find((t) => t.link === p.link);
      if (existing) return { ok: true, created: false, task: existing.title };
    }
    const level = ['daily', 'weekly', 'monthly', 'yearly'].includes(p.level) ? p.level : 'daily';
    const dup = state.tasks.find((t) => t.level === level && t.title.toLowerCase() === title.toLowerCase());
    if (dup) return { ok: true, created: false, task: dup.title };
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
    toast('Added: ' + title);
    return { ok: true, created: true, task: task.title, summary: coachSummary() };
  }
  if (action === 'focus') {
    const minutes = Math.min(1440, parseInt(p.minutes, 10) || 0);
    if (minutes < 1) return { ok: false, error: 'minutes required' };
    state.focus.push({ id: uid(), date: todayKey(), minutes, kind: p.kind === 'break' ? 'break' : 'focus', at: new Date().toISOString() });
    saveState(); render();
    return { ok: true, focusMinutesToday: focusMinutesOn(todayKey(), 'focus') };
  }
  const task = findTask(p.taskId || p.task || p.title || p.id);
  if (!task) return { ok: false, error: 'task not found', tasks: state.tasks.map((t) => t.title) };
  // Idempotent phone ops: same opId never double-counts XP/streak.
  state.processedOps = state.processedOps || [];
  if (p.opId && state.processedOps.includes(p.opId)) return { ok: true, duplicate: true, task: task.title, summary: coachSummary() };
  if (action === 'skip' && !String(p.reason || '').trim()) return { ok: false, error: 'skip reason required' };
  if (p.opId) { state.processedOps.push(p.opId); state.processedOps = state.processedOps.slice(-300); }
  if (action === 'undo') {
    state.logs = state.logs.filter((l) => !(l.taskId === task.id && l.periodKey === periodKey(task.level)));
    saveState(); render(); toast('Undone: ' + task.title);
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
      minutes: action === 'complete' && !isNaN(minutes) ? Math.max(0, Math.min(600, minutes)) : null,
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
      toast(action === 'complete' ? 'Done: ' + task.title + ' +' + (task.points || 10) + ' pts' : 'Skipped: ' + task.title);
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
  if (!window.__MARKBOOK_PHONE__) {
    checkGithubPush();
    setInterval(checkGithubPush, 30 * 60 * 1000);
    checkYoutubeUpload();
    setInterval(checkYoutubeUpload, 30 * 60 * 1000);
  }
const youtubeEveningReminder=()=>{
  if (window.__MARKBOOK_PHONE__) return;
  normalizeState();
  const hour=new Date().getHours();
  const task=state.tasks.find((t)=>t.level==='daily'&&/youtube/i.test(t.title+' '+t.category));
  if(!task||hour<18||hour>=22||logFor(task)) return;
  if(state.settings.lastYoutubeReminder===todayKey()) return;
  state.settings.lastYoutubeReminder=todayKey(); saveState();
  const body='Du und Du video not uploaded yet today. Auto-monitor has not detected an upload.';
  toast(body);
  if(window.desktop&&window.desktop.notify) window.desktop.notify('Markbook reminder',body);
};
youtubeEveningReminder();
setInterval(youtubeEveningReminder,15*60*1000);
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
    '<span style="display:inline-flex;align-items:center;gap:6px;margin:0 14px 6px 0;font-size:13px"><span style="width:12px;height:12px;border-radius:3px;background:' + (ACT_COLORS[cat] || ACT_COLORS.Other) + '"></span>' + esc(cat) + ' <strong>' + fmtMins(mins) + '</strong></span>').join('');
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
