/* Markbook Android — exact v4 frontend in WebView.
   This shim replaces Electron IPC (window.desktop) with:
   - laptop API over Tailscale for state sync (full state, same data)
   - native Android bridge for admin/tracking/TTS/voice/lock
   Generated assets copy renderer/index.html + app.js + styles.css verbatim;
   only this file + phone.css adapt it to the phone. */
(function () {
  'use strict';
  window.__MARKBOOK_PHONE__ = true;
  document.documentElement.classList.add('phone');
  var bridge = window.AndroidMarkbook || null;
  var store = {
    get: function (k) {
      try { if (bridge && bridge.storageGet) { var v = bridge.storageGet(k); if (v) return v; } } catch (e) {}
      try { return localStorage.getItem(k); } catch (e) { return null; }
    },
    set: function (k, v) {
      try { if (bridge && bridge.storageSet) bridge.storageSet(k, String(v)); } catch (e) {}
      try { localStorage.setItem(k, v); } catch (e) {}
    },
    remove: function (k) {
      try { if (bridge && bridge.storageRemove) bridge.storageRemove(k); } catch (e) {}
      try { localStorage.removeItem(k); } catch (e) {}
    }
  };
  function base() {
    try { if (bridge && bridge.getBaseUrl) return bridge.getBaseUrl(); } catch (e) {}
    return store.get('markbook-laptop-base') || 'http://100.91.30.63:17321';
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  window.__markbookStore = store;
  var sync = { online: null, lastSync: null, pending: false, baseline: null, baselineUpdatedAt: null, saving: false };
  function setBanner() {
    var el = document.getElementById('phoneSyncBanner');
    if (!el) return;
    var q = 0;
    try { q = bridge && bridge.queueSize ? bridge.queueSize() : 0; } catch (e) {}
    el.className = 'phone-sync ' + (sync.online ? 'on' : 'off');
    el.innerHTML = '<i></i><span>' + (sync.saving
      ? 'Syncing…'
      : sync.online
        ? 'Connected' + (sync.lastSync ? ' · updated ' + sync.lastSync : '')
        : 'Offline — changes will sync automatically') + '</span>' +
      '<button type="button" data-phone-action="sync-now">Sync now</button>';
  }
  function markOnline(ok) {
    sync.online = !!ok;
    if (ok) sync.lastSync = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setBanner();
  }
  function fetchT(url, opts, ms) {
    opts = opts || {};
    var ctrl = null;
    try { ctrl = new AbortController(); opts.signal = ctrl.signal; } catch (e) {}
    return new Promise(function (resolve, reject) {
      var done = false;
      var t = setTimeout(function () {
        if (!done) { done = true; try { ctrl && ctrl.abort(); } catch (e) {} reject(new Error('timeout')); }
      }, ms || 7000);
      fetch(url, opts).then(function (r) {
        if (done) return; done = true; clearTimeout(t); resolve(r);
      }).catch(function (e) { if (!done) { done = true; clearTimeout(t); reject(e); } });
    });
  }
  function stripSecrets(json) {
    try {
      var o = JSON.parse(json);
      if (o.phoneLock) o.phoneLock = Object.assign({}, o.phoneLock, { code: '' });
      return JSON.stringify(o);
    } catch (e) { return json; }
  }
  function meaningful(json) {
    try {
      var o = JSON.parse(json);
      delete o.updatedAt; delete o.phoneReports; delete o.phoneActivity;
      if (o.phoneLock) o.phoneLock = Object.assign({}, o.phoneLock, { code: '' });
      return JSON.stringify(o);
    } catch (e) { return json; }
  }
  function stripUpdated(json) {
    try { var o = JSON.parse(json); delete o.updatedAt; return JSON.stringify(o); }
    catch (e) { return json; }
  }
  function doneCount(json) {
    try { return (JSON.parse(json).logs || []).filter(function (l) { return l.status === 'done'; }).length; }
    catch (e) { return 0; }
  }

  var saveTimer = null, pendingJson = null;
  function flushSave() {
    if (!pendingJson || sync.saving) return Promise.resolve(false);
    var json = pendingJson; pendingJson = null; sync.saving = true;
    return fetchT(base() + '/api/state', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: JSON.parse(json), source: 'android' })
    }, 12000).then(function (r) {
      sync.saving = false;
      if (r.status === 409) {
        // Laptop has newer data: reload exact state instead of overwriting it.
        store.remove('markbook-pending-state');
        var last = 0;
        try { last = parseInt(sessionStorage.getItem('markbook-409-at') || '0', 10) || 0; } catch (e) {}
        if (Date.now() - last > 30000) {
          try { sessionStorage.setItem('markbook-409-at', String(Date.now())); } catch (e) {}
          store.remove('progress-tracker-v1');
          location.reload();
        }
        return false;
      }
      if (!r.ok) throw new Error('state ' + r.status);
      sync.baseline = meaningful(json);
      try { sync.baselineUpdatedAt = JSON.parse(json).updatedAt || sync.baselineUpdatedAt; } catch (e) {}
      sync.pending = false;
      try { store.remove('markbook-pending-state'); } catch (e) {}
      markOnline(true);
      if (pendingJson) return flushSave();
      return true;
    }).catch(function () {
      sync.saving = false; sync.pending = true;
      try { store.set('markbook-pending-state', json); } catch (e) {}
      pendingJson = json;
      markOnline(false);
      return false;
    });
  }

  var activityHandler = null;
  function pollNow() {
    fetchT(base() + '/api/now', {}, 6000).then(function (r) { return r.json(); }).then(function (d) {
      markOnline(true);
      if (activityHandler && d && d.now) {
        var a = d.now;
        if (!a.since) a.since = Date.now() - ((d.minutes || 0) * 60000);
        activityHandler(a);
      }
    }).catch(function () { markOnline(false); });
  }
  function pollRemote() {
    if (sync.pending || pendingJson) { flushSave(); return; }
    fetchT(base() + '/api/progress', {}, 7000).then(function (r) { return r.json(); }).then(function (d) {
      markOnline(true);
      var data = d && d.data;
      if (!data) return;
      if (!sync.baseline) { location.reload(); return; } // first real data after offline seed
      var modal = document.getElementById('modalBackdrop');
      var modalOpen = modal && !modal.hidden;
      var active = document.querySelector('#nav button.active');
      var onPhone = active && active.dataset.view === 'phone';
      if (!modalOpen && !onPhone && meaningful(JSON.stringify(data)) !== sync.baseline) {
        location.reload();
      } else if (onPhone || modalOpen) {
        sync.baseline = meaningful(JSON.stringify(data));
        sync.baselineUpdatedAt = data.updatedAt || sync.baselineUpdatedAt;
      }
    }).catch(function () { markOnline(false); });
  }

  window.desktop = {
    isElectron: false,
    isPhone: true,
    loadData: function () {
      return fetchT(base() + '/api/progress', {}, 8000).then(function (r) { return r.json(); }).then(function (d) {
        if (d && d.data && Array.isArray(d.data.tasks)) {
          var json = JSON.stringify(d.data);
          sync.baseline = meaningful(json);
          sync.baselineUpdatedAt = d.data.updatedAt || null;
          store.set('markbook-has-synced', '1');
          markOnline(true);
          // Flush any offline edits made earlier (only if newer than laptop).
          try {
            var pending = store.get('markbook-pending-state');
            if (pending) {
              var p = JSON.parse(pending);
              if (!d.data.updatedAt || (p.updatedAt && p.updatedAt > d.data.updatedAt)) {
                pendingJson = pending; sync.pending = true;
                setTimeout(flushSave, 1200);
                return pending;
              }
              store.remove('markbook-pending-state');
            }
          } catch (e) {}
          return json;
        }
        markOnline(false);
        return null;
      }).catch(function () { markOnline(false); return null; });
    },
    saveData: function (json) {
      json = stripSecrets(json);
      if (!sync.baseline && store.get('markbook-has-synced') !== '1') {
        // First open while laptop unreachable: never push seed/cache over real data.
        return Promise.resolve(true);
      }
      if (sync.baseline && meaningful(json) === sync.baseline) return Promise.resolve(true);
      var before = sync.baseline ? doneCount(sync.baseline) : 0;
      var after = doneCount(json);
      if (after > before && bridge && bridge.reportEvent) {
        try { bridge.reportEvent('task-completed', 'Task completed on phone', 'true'); } catch (e) {}
      }
      pendingJson = json; sync.pending = true;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(flushSave, 450);
      return Promise.resolve(true);
    },
    updateReminder: function () {},
    setAutostart: function (enabled) {
      try { if (bridge && bridge.adminAction) bridge.adminAction(enabled ? 'start-service' : 'stop-service', ''); } catch (e) {}
      return Promise.resolve(true);
    },
    getAutostart: function () { return Promise.resolve(false); },
    testNotification: function () {
      try { if (bridge) bridge.notify('Markbook', 'Notifications are working, Ali.'); } catch (e) {}
      return Promise.resolve(true);
    },
    notify: function (title, body) {
      try { if (bridge) bridge.notify(String(title || 'Markbook'), String(body || '')); } catch (e) {}
      return Promise.resolve(true);
    },
    openExternal: function (url) {
      try { if (bridge && bridge.openExternal) { bridge.openExternal(String(url)); return Promise.resolve(true); } } catch (e) {}
      window.open(url, '_blank');
      return Promise.resolve(true);
    },
    openLink: function (url) { return window.desktop.openExternal(url); },
    speak: function (text, lang) {
      try { if (bridge && bridge.speak) { bridge.speak(String(text || ''), String(lang || 'en-US')); return Promise.resolve(true); } } catch (e) {}
      try {
        var u = new SpeechSynthesisUtterance(String(text || ''));
        u.lang = lang || 'en-US'; u.rate = lang === 'de-DE' ? 0.82 : 1;
        speechSynthesis.cancel(); speechSynthesis.speak(u);
      } catch (e) {}
      return Promise.resolve(true);
    },
    exportFile: function (name, text) {
      try { if (bridge && bridge.saveTextFile) { bridge.saveTextFile(String(name), String(text)); return true; } } catch (e) {}
      return false;
    },
    fetchNews: function () {
      return fetchT('https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=8', {}, 9000)
        .then(function (r) { return r.json(); })
        .then(function (d) {
          return (d.hits || []).map(function (h) {
            return { title: h.title, url: h.url || ('https://news.ycombinator.com/item?id=' + h.objectID), points: h.points };
          });
        }).catch(function () { return []; });
    },
    screenJournal: function () {
      return fetchT(base() + '/api/summary', {}, 9000).then(function (r) { return r.json(); })
        .then(function (d) { return (d && d.screenJournalToday) || []; })
        .catch(function () { return []; });
    },
    youtubeLatest: function (channelId) {
      return fetchT(base() + '/api/youtube-latest?channelId=' + encodeURIComponent(channelId || ''), {}, 12000)
        .then(function (r) { return r.json(); })
        .catch(function (e) { return { ok: false, error: String(e && e.message || e) }; });
    },
    voiceCommand: function (text) {
      return fetchT(base() + '/api/voice-command', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: String(text || '') })
      }, 15000).then(function (r) { return r.json(); });
    },
    phoneLockStart: function (minutes) {
      try { if (bridge && bridge.startPhoneLock) bridge.startPhoneLock(parseInt(minutes, 10) || 25); } catch (e) {}
    },
    phoneLockVerify: function (code) {
      try { if (bridge && bridge.verifyPhoneLock) bridge.verifyPhoneLock(String(code || '')); } catch (e) {}
    },
    onActivity: function (handler) {
      activityHandler = handler;
      pollNow();
      setInterval(pollNow, 30000);
    },
    onLinkAction: function () {},
    onVoiceProgress: function () {},
    toggleBigWidget: function () { return Promise.resolve({ visible: false }); },
    openWidget: function () { return Promise.resolve(false); },
    installShortcut: function () { return Promise.resolve({ ok: false, error: 'Already installed' }); },
    installGnomeExtension: function () { return Promise.resolve({ ok: false, error: 'Available on laptop' }); },
    petHome: function () { return Promise.resolve({ ok: false, error: 'Available on laptop' }); },
    storeIcons: function () { return Promise.resolve({ ok: false, error: 'Available on laptop' }); },
    transcribeVoice: function () { return Promise.reject(new Error('Use phone voice button')); }
  };

  /* ---------- Phone / Admin section (native bridge, exact v4 styling) ---------- */
  function status() {
    try { return JSON.parse(bridge.getStatusJson()); }
    catch (e) { return { permissions: {}, usage: { apps: [] }, lock: {}, queue: 0, battery: null }; }
  }
  function permRow(key, title, desc, on) {
    return '<div class="v4-lane phone-perm"><i style="background:' + (on ? '#72c51e' : '#ff7a59') + '"></i>' +
      '<strong>' + esc(title) + '</strong><span>' + esc(desc) + ' · <b>' + (on ? 'ON' : 'OFF') + '</b></span>' +
      '<button class="row-btn" data-phone-action="grant" data-key="' + key + '">' + (on ? 'Settings' : 'Grant') + '</button></div>';
  }
  function renderPhone() {
    var st = status();
    var p = st.permissions || {};
    var u = st.usage || { apps: [] };
    var main = document.getElementById('main');
    if (!main) return;
    document.querySelectorAll('#nav button').forEach(function (b) {
      b.classList.toggle('active', b.dataset.view === 'phone');
    });
    var crumb = document.getElementById('crumb'); if (crumb) crumb.textContent = 'Phone';
    var apps = (u.apps || []).slice(0, 15).map(function (a) {
      return '<div class="v4-lane"><i></i><strong>' + esc(a.name) + '</strong><span>' +
        a.minutes + 'm · ' + esc(a.verdict) + '</span></div>';
    }).join('') || '<p class="v4-empty">Allow screen-time access to see your phone day here.</p>';
    main.innerHTML =
      '<div class="subhead"><div><h1>Phone</h1><p>Your phone, connected to your Markbook.</p></div></div>' +

      '<section class="panel v4-card reveal in"><div class="panel-head"><h2>Connection</h2><span class="hint">' +
        (sync.online ? 'Connected' : 'Offline') + '</span></div>' +
      '<p class="v4-copy">' + (sync.online ? 'Your phone and laptop are connected. Everything stays in sync automatically.' : 'Your laptop is not reachable right now. Markbook keeps working and will sync automatically.') + '</p>' +
      '<div id="connSettings" hidden><div class="v4-lock-row"><input id="phoneHost" value="' + esc(st.host || '') + '" aria-label="Laptop address" placeholder="Laptop address">' +
      '<input id="phonePort" inputmode="numeric" value="' + esc(st.port || '') + '" aria-label="Port" placeholder="Port" style="max-width:96px">' +
      '<button class="btn-dark" data-phone-action="save-connection">Save</button></div></div>' +
      '<p class="v4-copy">Battery: <strong>' +
        (st.battery == null ? '—' : st.battery + '%' + (st.charging ? ' charging' : '')) +
        '</strong> · Current app: <strong>' + esc(st.currentApp || '—') + '</strong></p>' +
      '<div class="v4-actions"><button class="btn-soft" data-phone-action="sync-now">Sync now</button>' +
      '<button class="btn-soft" data-phone-action="toggle-conn">Connection settings</button></div></section>' +

      '<section class="panel v4-card reveal in" style="margin-top:18px"><div class="panel-head"><h2>Phone today</h2><span class="hint">Today on this phone</span></div>' +
      '<p class="v4-copy">Screen <strong>' + Math.floor((u.screenMinutes || 0) / 60) + 'h ' + ((u.screenMinutes || 0) % 60) +
        'm</strong> · Unlocks <strong>' + (u.unlocks || 0) + '</strong> · Learning <strong>' + (u.learningMinutes || 0) +
        'm</strong> · Waste <strong>' + (u.wasteMinutes || 0) + 'm</strong> · Notifications <strong>' + (st.notificationsToday || 0) + '</strong></p>' +
      apps + '</section>' +

      '<section class="panel v4-card reveal in" style="margin-top:18px"><div class="panel-head"><h2>App limits</h2><span class="hint">Daily limits</span></div>' +
      '<p class="v4-copy">Markbook warns you near the limit, then offers something better to do. Shorts today: ' + (st.shortsMinutes||0) + ' min.</p>' +
      (st.budgets||[]).map(function(b){
        var used = ((u.apps||[]).find(function(a){return a.package===b.package;})||{}).minutes || 0;
        return '<div class="v4-lane phone-perm"><i style="background:' + (used>=b.minutes && b.minutes>0 ? '#ff7a59' : '#ffb84d') + '"></i>' +
          '<strong>' + esc(b.label) + '</strong><span>' + used + ' / ' + b.minutes + ' min today' + (b.installed?'':' · not installed') + '</span>' +
          '<button class="row-btn" data-phone-action="budget" data-key="' + esc(b.package) + '" data-delta="-5">−5</button>' +
          '<button class="row-btn" data-phone-action="budget" data-key="' + esc(b.package) + '" data-delta="5">+5</button></div>';
      }).join('') +
      '<div class="panel-head" style="margin-top:16px"><h2>Useful lane</h2><span class="hint">Good time counts</span></div>' +
      '<p class="v4-copy"><strong>Use this time for:</strong> a LinkedIn article, German words, Coursera session, GitHub commit, or a Chess game. Time in useful apps earns XP and keeps your streak honest.</p>' +
      (st.useful||[]).map(function(a){
        return '<div class="v4-lane"><i style="background:#72c51e"></i><strong>' + esc(a.label) + '</strong><span>' +
          a.minutes + 'm today' + (a.installed?'':' · not installed') + '</span></div>';
      }).join('') +
      '<div class="v4-actions"><button class="btn-soft" data-open-url="https://www.linkedin.com/feed/">↗ LinkedIn</button>' +
      '<button class="btn-soft" data-open-url="https://www.duolingo.com">↗ German words</button>' +
      '<button class="btn-soft" data-open-url="https://www.coursera.org">↗ Coursera</button>' +
      '<button class="btn-soft" data-open-url="https://github.com/alithecoder-hue">↗ GitHub</button></div></section>' +

      '<section class="panel v4-card reveal in" style="margin-top:18px"><div class="panel-head"><h2>Admin access</h2><span class="hint">Tap to allow</span></div>' +
      permRow('usage', 'Usage Access', 'Screen time per app + unlocks', !!p.usage) +
      permRow('accessibility', 'Accessibility', 'Current app name only, never screen content; lock redirect', !!p.accessibility) +
      permRow('notificationListener', 'Notification access', 'Counts notifications, text not stored', !!p.notificationListener) +
      permRow('deviceAdmin', 'Device Admin', 'Lock phone, focus lock, camera control', !!p.deviceAdmin) +
      permRow('battery', 'Battery unrestricted', 'Background tracking + auto-report', !!p.battery) +
      permRow('overlay', 'Display over apps', 'Persistent lock screen / focus blocker', !!p.overlay) +
      permRow('exactAlarm', 'Exact alarms', 'Focus-end and lock-expiry reminders', !!p.exactAlarm) +
      permRow('notifications', 'Notifications', 'Tracking, reminders, sync alerts', !!p.notifications) +
      '<p class="v4-copy">You choose what Markbook can do. Emergency calls always work, and you can turn any of these off anytime.</p></section>' +

      '<section class="panel v4-card reveal in" style="margin-top:18px"><div class="panel-head"><h2>Admin actions</h2><span class="hint">All options</span></div>' +
      '<div class="v4-actions">' +
      '<button class="btn-soft" data-phone-action="admin" data-key="lock-now">Lock screen now</button>' +
      '<button class="btn-soft" data-phone-action="admin" data-key="focus-lock-25">Focus lock 25m</button>' +
      '<button class="btn-soft" data-phone-action="admin" data-key="show-blocker">Show blocker</button>' +
      '<button class="btn-soft" data-phone-action="admin" data-key="hide-blocker">Hide blocker</button>' +
      '<button class="btn-soft" data-phone-action="admin" data-key="test-alarm">Test alarm 1m</button>' +
      '<button class="btn-soft" data-phone-action="admin" data-key="camera-disable">Camera disable</button>' +
      '<button class="btn-soft" data-phone-action="admin" data-key="camera-enable">Camera enable</button>' +
      '<button class="btn-soft" data-phone-action="admin" data-key="remove-admin">Remove Device Admin</button>' +
      '</div><p class="v4-copy">Focus lock lives on your Dashboard. To unlock, use the code shown on your laptop — or simply wait for the timer to finish.</p></section>';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  window.__markbookRenderPhone = renderPhone;
  window.__markbookSyncBanner = setBanner;
  window.__markbookVoiceResult = function (text, error) {
    var toastEl = document.getElementById('toast');
    function toast(msg) {
      if (!toastEl) return;
      toastEl.textContent = msg; toastEl.hidden = false;
      setTimeout(function () { toastEl.hidden = true; }, 4200);
    }
    if (error || !text) { toast(error || 'Did not catch that. Try again.'); return; }
    toast('"' + text + '" — thinking…');
    window.desktop.voiceCommand(text).then(function (r) {
      var reply = (r && (r.reply || r.message)) || 'Done.';
      toast(reply);
      window.desktop.speak(reply, 'en-US');
      setTimeout(function () { pollRemote(); }, 600);
    }).catch(function () { toast('Could not reach your laptop. Check both devices are online.'); });
  };
  window.__markbookLockResult = function (ok, message) {
    var toastEl = document.getElementById('toast');
    if (toastEl) {
      toastEl.textContent = message || (ok ? 'Done.' : 'Failed.');
      toastEl.hidden = false;
      setTimeout(function () { toastEl.hidden = true; }, 4200);
    }
    if (ok) setTimeout(function () { location.reload(); }, 700);
  };


  /* ---------- Bottom navigation: 5 tabs + More sheet (Play Store standard) ---------- */
  var PRIMARY_VIEWS = ['dashboard', 'daily', 'german', 'phone'];
  var MORE_VIEWS = ['coding', 'career', 'weekly', 'monthly', 'year', 'review'];
  function buildBottomNav() {
    var nav = document.getElementById('nav');
    if (!nav || nav.dataset.bottomNav) return;
    nav.dataset.bottomNav = '1';
    nav.setAttribute('aria-label', 'Main navigation');
    var buttons = {};
    nav.querySelectorAll('button[data-view]').forEach(function (b) { buttons[b.dataset.view] = b; });
    // Icon + label structure for every tab
    Object.keys(buttons).forEach(function (view) {
      var b = buttons[view];
      var LABELS = { dashboard: 'Home', daily: 'Daily', german: 'German', coding: 'Coding',
        career: 'Career', weekly: 'Weekly', monthly: 'Monthly', year: 'Year',
        review: 'Reviews', phone: 'Phone' };
      var label = LABELS[view] || view;
      var icon = b.querySelector('span');
      var iconText = icon ? icon.textContent : '•';
      b.innerHTML = '';
      var iconEl = document.createElement('span');
      iconEl.className = 'nav-icon'; iconEl.textContent = iconText; iconEl.setAttribute('aria-hidden', 'true');
      var labelEl = document.createElement('em');
      labelEl.className = 'nav-label'; labelEl.textContent = label;
      b.appendChild(iconEl); b.appendChild(labelEl);
      b.setAttribute('aria-label', label);
      if (MORE_VIEWS.indexOf(view) >= 0) b.classList.add('nav-overflow');
    });
    // Order: Home, Daily, German, Phone, More
    PRIMARY_VIEWS.forEach(function (view) { if (buttons[view]) nav.appendChild(buttons[view]); });
    var moreBtn = document.createElement('button');
    moreBtn.type = 'button'; moreBtn.className = 'nav-more-btn';
    moreBtn.setAttribute('aria-label', 'More sections');
    moreBtn.setAttribute('aria-haspopup', 'dialog');
    moreBtn.setAttribute('aria-expanded', 'false');
    moreBtn.innerHTML = '<span class="nav-icon" aria-hidden="true">•••</span><em class="nav-label">More</em>';
    nav.appendChild(moreBtn);

    // Bottom sheet with the remaining sections + Settings
    var backdrop = document.createElement('div');
    backdrop.className = 'more-backdrop'; backdrop.hidden = true;
    var sheet = document.createElement('div');
    sheet.className = 'more-sheet'; sheet.hidden = true;
    sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-label', 'More sections');
    var grid = MORE_VIEWS.map(function (view) {
      var b = buttons[view]; if (!b) return '';
      var icon = b.querySelector('.nav-icon').textContent;
      var label = b.querySelector('.nav-label').textContent;
      return '<button type="button" class="more-item" data-more-view="' + view + '">' +
        '<span class="more-icon" aria-hidden="true">' + esc(icon) + '</span>' +
        '<em>' + esc(label) + '</em></button>';
    }).join('');
    sheet.innerHTML = '<div class="more-handle" aria-hidden="true"></div>' +
      '<div class="more-head"><strong>More sections</strong>' +
      '<button type="button" class="more-close" aria-label="Close">✕</button></div>' +
      '<div class="more-grid">' + grid +
      '<button type="button" class="more-item" data-more-settings="1">' +
      '<span class="more-icon" aria-hidden="true">⚙</span><em>Settings</em></button></div>';
    document.body.appendChild(backdrop);
    document.body.appendChild(sheet);

    function syncMoreActive() {
      var active = nav.querySelector('button[data-view].active');
      var inMore = active && MORE_VIEWS.indexOf(active.dataset.view) >= 0;
      moreBtn.classList.toggle('active', !!inMore);
      sheet.querySelectorAll('[data-more-view]').forEach(function (item) {
        item.classList.toggle('active', !!active && item.dataset.moreView === active.dataset.view);
      });
    }
    function openSheet() {
      backdrop.hidden = false; sheet.hidden = false;
      requestAnimationFrame(function () {
        backdrop.classList.add('open'); sheet.classList.add('open');
      });
      moreBtn.setAttribute('aria-expanded', 'true');
      syncMoreActive();
    }
    function closeSheet() {
      backdrop.classList.remove('open'); sheet.classList.remove('open');
      moreBtn.setAttribute('aria-expanded', 'false');
      setTimeout(function () { backdrop.hidden = true; sheet.hidden = true; }, 220);
    }
    moreBtn.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      if (sheet.hidden) openSheet(); else closeSheet();
    });
    backdrop.addEventListener('click', closeSheet);
    sheet.querySelector('.more-close').addEventListener('click', closeSheet);
    sheet.addEventListener('click', function (e) {
      var item = e.target.closest && e.target.closest('[data-more-view]');
      if (item && buttons[item.dataset.moreView]) {
        closeSheet();
        buttons[item.dataset.moreView].click();
        setTimeout(syncMoreActive, 30);
        return;
      }
      var settings = e.target.closest && e.target.closest('[data-more-settings]');
      if (settings) {
        closeSheet();
        var btn = document.getElementById('btnSettings');
        if (btn) btn.click();
      }
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !sheet.hidden) closeSheet();
    });
    // Keep More tab highlighted when a More section is active (any entry path)
    try {
      new MutationObserver(syncMoreActive).observe(nav, {
        attributes: true, attributeFilter: ['class'], subtree: true
      });
    } catch (e) {}
    syncMoreActive();
    window.__markbookMoreSheet = { open: openSheet, close: closeSheet, sync: syncMoreActive };
  }


  /* ---------- Profile avatar + sheet (top-right, like most apps) ---------- */
  function profileStats() {
    var momentum = '—', streak = '—';
    try {
      var sub = document.getElementById('profileSub');
      if (sub && sub.textContent) {
        var m = sub.textContent.match(/Momentum\s*(\d+)/i);
        if (m) momentum = m[1];
      }
    } catch (e) {}
    try {
      var raw = store.get('progress-tracker-v1');
      if (raw) {
        var state = JSON.parse(raw);
        if (state && typeof state.momentum === 'number') momentum = String(Math.round(state.momentum));
        var doneDays = {};
        (state.logs || []).forEach(function (l) { if (l.status === 'done' && l.date) doneDays[l.date] = true; });
        var count = 0, d = new Date();
        // streak: consecutive days with a done task, allowing today still open
        if (!doneDays[d.toISOString().slice(0, 10)]) d.setDate(d.getDate() - 1);
        while (doneDays[d.toISOString().slice(0, 10)]) { count++; d.setDate(d.getDate() - 1); }
        streak = count + (count === 1 ? ' day' : ' days');
      }
    } catch (e) {}
    return { momentum: momentum, streak: streak };
  }
  function buildProfile() {
    var profile = document.querySelector('.v4-topbar .profile');
    if (!profile || profile.dataset.profileSheet) return;
    profile.dataset.profileSheet = '1';
    profile.setAttribute('role', 'button');
    profile.setAttribute('tabindex', '0');
    profile.setAttribute('aria-label', 'Open profile');
    profile.setAttribute('aria-haspopup', 'dialog');
    var avatar = profile.querySelector('.avatar');
    if (avatar && !avatar.textContent.trim()) avatar.textContent = 'A';

    var backdrop = document.createElement('div');
    backdrop.className = 'profile-backdrop'; backdrop.hidden = true;
    var sheet = document.createElement('div');
    sheet.className = 'profile-sheet'; sheet.hidden = true;
    sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-label', 'Profile');
    document.body.appendChild(backdrop);
    document.body.appendChild(sheet);

    function renderSheet() {
      var stats = profileStats();
      var dark = document.body.classList.contains('dark');
      sheet.innerHTML = '<div class="more-handle" aria-hidden="true"></div>' +
        '<div class="profile-hero"><div class="profile-avatar">A</div>' +
        '<div><strong>Ali</strong><span>Markbook · your day, honestly tracked</span></div></div>' +
        '<div class="profile-stats">' +
        '<div class="profile-stat"><small>Streak</small><strong>🔥 ' + esc(stats.streak) + '</strong></div>' +
        '<div class="profile-stat"><small>Momentum</small><strong>' + esc(stats.momentum) + '</strong></div>' +
        '</div>' +
        '<div class="profile-rows">' +
        '<div class="profile-row" aria-hidden="true"><span class="profile-row-icon">' + (sync.online ? '🟢' : '⚪') + '</span>' +
          (sync.online ? 'Connected to your laptop' : 'Offline — will sync automatically') +
          (sync.lastSync && sync.online ? '<em>' + esc(sync.lastSync) + '</em>' : '') + '</div>' +
        '<button type="button" class="profile-row" data-profile-action="settings"><span class="profile-row-icon">⚙</span>Settings</button>' +
        '<button type="button" class="profile-row" data-profile-action="theme"><span class="profile-row-icon">◐</span>Theme<em>' + (dark ? 'Dark' : 'Light') + '</em></button>' +
        '<button type="button" class="profile-row" data-profile-action="lock"><span class="profile-row-icon">🔒</span>Lock phone<em>25 min</em></button>' +
        '<button type="button" class="profile-row" data-profile-action="phone"><span class="profile-row-icon">▣</span>Phone &amp; permissions</button>' +
        '<button type="button" class="profile-row" data-profile-action="about"><span class="profile-row-icon">ℹ</span>About Markbook</button>' +
        '</div><div class="profile-about" hidden>Markbook tracks your real day across laptop and phone — tasks, German, coding, channel, limits and reviews in one place. Your data stays on your own devices.</div>';
    }
    function openSheet() {
      renderSheet();
      backdrop.hidden = false; sheet.hidden = false;
      requestAnimationFrame(function () {
        backdrop.classList.add('open'); sheet.classList.add('open');
      });
    }
    function closeSheet() {
      backdrop.classList.remove('open'); sheet.classList.remove('open');
      setTimeout(function () { backdrop.hidden = true; sheet.hidden = true; }, 220);
    }
    profile.addEventListener('click', function (e) { e.preventDefault(); openSheet(); });
    profile.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openSheet(); }
    });
    backdrop.addEventListener('click', closeSheet);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !sheet.hidden) closeSheet();
    });
    sheet.addEventListener('click', function (e) {
      var row = e.target.closest && e.target.closest('[data-profile-action]');
      if (!row) return;
      var action = row.dataset.profileAction;
      if (action === 'about') {
        var about = sheet.querySelector('.profile-about');
        if (about) about.hidden = !about.hidden;
        return;
      }
      closeSheet();
      if (action === 'settings') {
        var btn = document.getElementById('btnSettings'); if (btn) btn.click();
      } else if (action === 'theme') {
        var theme = document.getElementById('btnTheme'); if (theme) theme.click();
      } else if (action === 'lock') {
        if (window.desktop && window.desktop.phoneLockStart) window.desktop.phoneLockStart(25);
      } else if (action === 'phone') {
        var phoneBtn = document.querySelector('#nav button[data-view="phone"]');
        if (phoneBtn) phoneBtn.click();
      }
    });
    window.__markbookProfileSheet = { open: openSheet, close: closeSheet };
  }

  document.addEventListener('DOMContentLoaded', function () {
    buildBottomNav();
    buildProfile();
    var content = document.querySelector('.v4-content');
    if (content && !document.getElementById('phoneSyncBanner')) {
      var banner = document.createElement('div');
      banner.id = 'phoneSyncBanner';
      banner.className = 'phone-sync off';
      var main = document.getElementById('main');
      content.insertBefore(banner, main);
      setBanner();
    }
    var topActions = document.querySelector('.top-actions');
    if (topActions && !document.getElementById('phoneVoiceBtn')) {
      var vb = document.createElement('button');
      vb.id = 'phoneVoiceBtn'; vb.className = 'icon-btn'; vb.type = 'button';
      vb.title = 'Talk to Markbook'; vb.setAttribute('aria-label', 'Talk to Markbook');
      vb.setAttribute('data-action', 'voice'); vb.textContent = '🎙';
      topActions.insertBefore(vb, topActions.firstChild);
    }
    var sideFoot = document.querySelector('.v4-side-foot p');
    if (sideFoot) sideFoot.innerHTML = '<i></i>Phone + laptop connected<br><span>Private to your devices</span>';
    if (content && store.get('markbook-welcomed') !== '1') {
      var welcome = document.createElement('div');
      welcome.className = 'phone-welcome';
      welcome.innerHTML = '<strong>Welcome to Markbook</strong>' +
        'Your phone and laptop, one day. Allow the permissions in the Phone tab so Markbook can watch your time and keep you honest.' +
        '<br><button type="button" data-phone-action="welcome-done">Get started</button>';
      content.insertBefore(welcome, main);
    }
    setInterval(pollRemote, 60000);
    setInterval(setBanner, 30000);
    window.addEventListener('online', function () { flushSave(); pollRemote(); });
  });

  document.addEventListener('click', function (e) {
    var navBtn = e.target.closest && e.target.closest('#nav button[data-view="phone"]');
    if (navBtn) {
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      renderPhone();
      return;
    }
    var voiceBtn = e.target.closest && e.target.closest('[data-action="voice"]');
    if (voiceBtn && bridge && bridge.startVoice) {
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      bridge.startVoice();
      return;
    }
    var el = e.target.closest && e.target.closest('[data-phone-action]');
    if (!el) return;
    e.preventDefault(); e.stopPropagation();
    var action = el.dataset.phoneAction;
    if (action === 'grant') { try { bridge.grantPermission(el.dataset.key); } catch (err) {} }
    else if (action === 'admin') {
      try { bridge.adminAction(el.dataset.key, ''); } catch (err) {}
      setTimeout(renderPhone, 900);
    } else if (action === 'save-connection') {
      var host = (document.getElementById('phoneHost') || {}).value || '100.91.30.63';
      var port = parseInt((document.getElementById('phonePort') || {}).value, 10) || 17321;
      try { bridge.saveConnection(host.trim(), port); } catch (err) {}
      store.set('markbook-laptop-base', 'http://' + host.trim() + ':' + port);
      setTimeout(function () { location.reload(); }, 500);
    } else if (action === 'budget') {
      var st2 = status();
      var cur = ((st2.budgets||[]).find(function(b){return b.package===el.dataset.key;})||{}).minutes || 0;
      var next = Math.max(0, Math.min(600, cur + (parseInt(el.dataset.delta,10)||0)));
      try { bridge.setBudget(el.dataset.key, next); } catch (err) {}
      setTimeout(renderPhone, 350);
    } else if (action === 'welcome-done') {
      store.set('markbook-welcomed', '1');
      var wEl = document.querySelector('.phone-welcome');
      if (wEl) wEl.remove();
      var phoneBtn = document.querySelector('#nav button[data-view="phone"]');
      if (phoneBtn) phoneBtn.click();
    } else if (action === 'toggle-conn') {
      var cs = document.getElementById('connSettings');
      if (cs) cs.hidden = !cs.hidden;
    } else if (action === 'sync-now') {
      try { if (bridge) bridge.syncNow(); } catch (err) {}
      flushSave(); pollRemote(); setBanner();
      var activeBtn = document.querySelector('#nav button.active');
      if (activeBtn && activeBtn.dataset.view === 'phone') setTimeout(renderPhone, 1400);
    }
  }, true);
})();
