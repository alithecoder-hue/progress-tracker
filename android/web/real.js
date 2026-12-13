/* Real data + native wiring under the exact preview-artifact UI.
   Visual layer is the artifact verbatim; this file only replaces sample
   data with real laptop state and connects native admin/lock/limits. */
(function () {
  'use strict';
  var bridge = window.AndroidMarkbook || null;
  function base() {
    try { if (bridge && bridge.getBaseUrl) return bridge.getBaseUrl(); } catch (e) {}
    return 'http://100.91.30.63:17321';
  }
  function $(s, r) { return (r || document).querySelector(s); }
  function $all(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function todayKey() { return new Date().toISOString().slice(0, 10); }
  var realTasks = []; // {id,title,done}

  function setConn(online) {
    var c = $('.conn');
    if (c) c.textContent = online ? '● Connected' : '○ Offline — will sync';
    var sub = document.getElementById('headSub');
    if (sub && c) sub.innerHTML = new Date().toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }) +
      ' · <span class="conn">' + (online ? '● Connected' : '○ Offline — will sync') + '</span>';
  }

  function applyState(state, summary) {
    if (!state) return;
    var logs = state.logs || [];
    var today = todayKey();
    var doneIds = {};
    logs.forEach(function (l) { if (l.date === today && l.status === 'done') doneIds[l.taskId] = true; });
    var daily = (state.tasks || []).filter(function (t) { return (t.level || 'daily') === 'daily'; });
    if (daily.length && typeof tasks !== 'undefined' && typeof renderTasks === 'function') {
      realTasks = daily.map(function (t) {
        return { id: t.id, title: t.title, done: !!doneIds[t.id] };
      });
      tasks.length = 0;
      daily.forEach(function (t) {
        tasks.push([t.title, t.category || 'Daily', t.priority === 'high' ? 'hot' : '',
          t.priority === 'high' ? 'Urgent' : 'Today', !!doneIds[t.id]]);
      });
      doneBase = 0;
      renderTasks();
      // renderTasks uses /10; correct to real total
      var done = realTasks.filter(function (t) { return t.done; }).length;
      var pct = daily.length ? Math.round(done / daily.length * 100) : 0;
      var p = document.getElementById('dailyPct'); if (p) p.textContent = pct + '%';
      var m = document.getElementById('dailyMeter'); if (m) m.style.width = pct + '%';
      var s = document.getElementById('dailySub');
      if (s) s.textContent = done + ' of ' + daily.length + ' done — tap a task to complete it.';
    }
    // KPI values in order, only where real numbers exist
    var momentum = typeof state.momentum === 'number' ? Math.round(state.momentum) : null;
    var streak = 0, d = new Date(), doneDays = {};
    logs.forEach(function (l) { if (l.status === 'done' && l.date) doneDays[l.date] = true; });
    if (!doneDays[d.toISOString().slice(0, 10)]) d.setDate(d.getDate() - 1);
    while (doneDays[d.toISOString().slice(0, 10)]) { streak++; d.setDate(d.getDate() - 1); }
    var vals = $all('.kpi .val');
    if (vals[0] && momentum != null) vals[0].textContent = momentum;
    if (vals[1]) vals[1].textContent = streak + (streak === 1 ? ' day' : ' days');
    // Profile sheet stats
    $all('.statbox').forEach(function (box) {
      var t = box.textContent || '';
      var v = box.querySelector('.val,strong,b');
      if (!v) return;
      if (/streak/i.test(t)) v.textContent = streak + (streak === 1 ? ' day' : ' days');
      if (/momentum/i.test(t) && momentum != null) v.textContent = momentum;
    });
    // Important banner: nearest deadline task
    var deadlines = (state.tasks || []).filter(function (t) { return t.dueDate && t.dueDate >= today; })
      .sort(function (a, b) { return a.dueDate < b.dueDate ? -1 : 1; });
    var imp = $('.important');
    if (imp && deadlines.length) {
      var days = Math.round((new Date(deadlines[0].dueDate) - new Date(today)) / 86400000);
      var h = imp.querySelector('h2,h3,strong,.ttl');
      var p2 = imp.querySelector('p,.sub');
      if (h) h.textContent = deadlines[0].title;
      if (p2) p2.textContent = days === 0 ? 'Due today' : days === 1 ? 'Due tomorrow' : 'Due in ' + days + ' days';
    }
    setConn(true);
  }

  function load() {
    return fetch(base() + '/api/progress').then(function (r) { return r.json(); })
      .then(function (j) {
        var state = j.state || j.progress || j;
        if (state && state.phoneLock) state.phoneLock = Object.assign({}, state.phoneLock, { code: '' });
        try { localStorage.setItem('markbook-real-state', JSON.stringify(state)); } catch (e) {}
        applyState(state);
      }).catch(function () {
        setConn(false);
        try {
          var cached = localStorage.getItem('markbook-real-state');
          if (cached) { applyState(JSON.parse(cached)); setConn(false); }
        } catch (e) {}
      });
  }

  function post(path, body) {
    return fetch(base() + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    }).then(function (r) { return r.json().catch(function () { return {}; }); });
  }

  // Task toggle -> real complete/undo (artifact handler toggles visuals first)
  var list = document.getElementById('taskList');
  if (list) list.addEventListener('click', function (e) {
    var row = e.target.closest && e.target.closest('.row');
    if (!row || !realTasks.length) return;
    var idx = Array.prototype.indexOf.call(list.children, row);
    var t = realTasks[idx];
    if (!t || !t.id) return;
    var nowDone = row.classList.contains('done');
    post(nowDone ? '/api/complete' : '/api/undo', { taskId: t.id, title: t.title })
      .then(function () { t.done = nowDone; setConn(true); })
      .catch(function () { setConn(false); });
  });

  // Quick add -> real task (replace dummy add)
  var qa = document.getElementById('quickAdd');
  if (qa) qa.addEventListener('click', function (e) {
    e.stopImmediatePropagation(); e.preventDefault();
    var title = window.prompt ? window.prompt('New daily task') : null;
    if (!title) return;
    post('/api/tasks', { title: title, level: 'daily' }).then(load).catch(function () { setConn(false); });
  }, true);

  // Focus lock -> native Device Admin lock, unlock code only on laptop
  var lockBtn = document.getElementById('lockBtn');
  if (lockBtn) lockBtn.addEventListener('click', function (e) {
    e.stopImmediatePropagation(); e.preventDefault();
    if (bridge && bridge.startPhoneLock) {
      if (window.confirm('Lock phone for 25 minutes? Unlock code will show only on your laptop. Emergency calls always work.')) {
        bridge.startPhoneLock(25);
      }
    } else if (typeof toast === 'function') toast('Open Markbook on your phone to use focus lock');
  }, true);

  // German speak -> native TTS
  var speak = document.getElementById('speak');
  if (speak && bridge && bridge.speak) speak.addEventListener('click', function (e) {
    e.stopImmediatePropagation(); e.preventDefault();
    bridge.speak('der Mut. Mut ist, weiterzumachen, wenn niemand zuschaut.', 'de-DE');
  }, true);

  // External useful links + permission rows + limits from native status
  function wireNative() {
    var st = null;
    try { if (bridge && bridge.getStatusJson) st = JSON.parse(bridge.getStatusJson()); } catch (e) {}
    $all('button,.cta').forEach(function (b) {
      var t = (b.textContent || '').trim();
      var url = /Duolingo/i.test(t) ? 'https://www.duolingo.com'
        : /LinkedIn/i.test(t) ? 'https://www.linkedin.com/feed/'
        : /Coursera/i.test(t) ? 'https://www.coursera.org'
        : /GitHub/i.test(t) ? 'https://github.com/alithecoder-hue' : null;
      if (url && !b.dataset.realLink) {
        b.dataset.realLink = '1';
        b.addEventListener('click', function () {
          if (bridge && bridge.openExternal) bridge.openExternal(url);
          else window.open(url, '_blank');
        });
      }
    });
    if (!st) return;
    var permMap = { 'Usage access': 'usage', 'Focus blocker': 'overlay', 'Device admin': 'deviceAdmin',
      'Accessibility': 'accessibility', 'Notifications': 'notifications', 'Battery': 'battery' };
    $all('.limit,.row,.sheetitem').forEach(function (row) {
      var t = row.textContent || '';
      Object.keys(permMap).forEach(function (label) {
        if (t.indexOf(label) > -1 && bridge && bridge.grantPermission && !row.dataset.realPerm) {
          row.dataset.realPerm = '1';
          row.style.cursor = 'pointer';
          row.addEventListener('click', function () { bridge.grantPermission(permMap[label]); });
          var on = st.permissions && st.permissions[permMap[label]];
          var tag = row.querySelector('.tag');
          if (tag) { tag.textContent = on ? 'On' : 'Tap to allow'; tag.className = 'tag ' + (on ? 'good' : 'hot'); }
        }
      });
      (st.budgets || []).forEach(function (b) {
        if (t.indexOf(b.label) > -1) {
          var used = ((st.usage && st.usage.apps) || []).filter(function (a) { return a.package === b.package; })[0];
          var tag = row.querySelector('.tag');
          if (tag) tag.textContent = (used ? used.minutes : 0) + ' / ' + b.minutes + ' min';
        }
      });
    });
    var phoneSub = $all('[data-page="phone"] .sub')[0];
    if (phoneSub && st.usage) {
      phoneSub.textContent = 'Screen ' + Math.floor((st.usage.screenMinutes || 0) / 60) + 'h ' +
        ((st.usage.screenMinutes || 0) % 60) + 'm today · reporting automatically';
    }
  }

  // Back button: close sheet first (native calls this if present)
  window.__markbookBack = function () {
    var open = document.querySelector('.sheet.on');
    if (open && typeof closeSheet === 'function') { closeSheet(); return true; }
    return false;
  };

  wireNative();
  load();
  setInterval(load, 60000);
  setInterval(wireNative, 30000);
  if (bridge && bridge.syncNow) { try { bridge.syncNow(); } catch (e) {} }
})();
