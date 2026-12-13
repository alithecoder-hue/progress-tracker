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
  function base() {
    try { if (bridge && bridge.getBaseUrl) return bridge.getBaseUrl(); } catch (e) {}
    return localStorage.getItem('markbook-laptop-base') || 'http://100.91.30.63:17321';
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  var sync = { online: null, lastSync: null, pending: false, baseline: null, baselineUpdatedAt: null, saving: false };
  function setBanner() {
    var el = document.getElementById('phoneSyncBanner');
    if (!el) return;
    var q = 0;
    try { q = bridge && bridge.queueSize ? bridge.queueSize() : 0; } catch (e) {}
    el.className = 'phone-sync ' + (sync.online ? 'on' : 'off');
    el.innerHTML = '<i></i><span>' + (sync.online
      ? 'Connected to laptop · ' + base().replace('http://', '') + (sync.lastSync ? ' · synced ' + sync.lastSync : '')
      : 'Laptop offline — showing cached Markbook, changes queue and auto-sync on reconnect') +
      (q ? ' · ' + q + ' report(s) queued' : '') + '</span>' +
      '<button type="button" data-phone-action="sync-now">Sync</button>';
  }
  function markOnline(ok) {
    sync.online = !!ok;
    if (ok) sync.lastSync = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setBanner();
  }
  function fetchT(url, opts, ms) {
    opts = opts || {};
    return new Promise(function (resolve, reject) {
      var done = false;
      var t = setTimeout(function () { if (!done) { done = true; reject(new Error('timeout')); } }, ms || 7000);
      fetch(url, opts).then(function (r) {
        if (done) return; done = true; clearTimeout(t); resolve(r);
      }).catch(function (e) { if (!done) { done = true; clearTimeout(t); reject(e); } });
    });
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
        if (!sessionStorage.getItem('markbook-409')) {
          sessionStorage.setItem('markbook-409', '1');
          localStorage.removeItem('progress-tracker-v1');
          location.reload();
        }
        return false;
      }
      if (!r.ok) throw new Error('state ' + r.status);
      sync.baseline = stripUpdated(json);
      try { sync.baselineUpdatedAt = JSON.parse(json).updatedAt || sync.baselineUpdatedAt; } catch (e) {}
      sync.pending = false;
      try { localStorage.removeItem('markbook-pending-state'); } catch (e) {}
      markOnline(true);
      if (pendingJson) return flushSave();
      return true;
    }).catch(function () {
      sync.saving = false; sync.pending = true;
      try { localStorage.setItem('markbook-pending-state', json); } catch (e) {}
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
      var modal = document.getElementById('modalBackdrop');
      var modalOpen = modal && !modal.hidden;
      if (data.updatedAt && sync.baselineUpdatedAt && data.updatedAt > sync.baselineUpdatedAt && !modalOpen) {
        location.reload();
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
          sync.baseline = stripUpdated(json);
          sync.baselineUpdatedAt = d.data.updatedAt || null;
          markOnline(true);
          // Flush any offline edits made earlier (only if newer than laptop).
          try {
            var pending = localStorage.getItem('markbook-pending-state');
            if (pending) {
              var p = JSON.parse(pending);
              if (!d.data.updatedAt || (p.updatedAt && p.updatedAt > d.data.updatedAt)) {
                pendingJson = pending; sync.pending = true;
                setTimeout(flushSave, 1200);
                return pending;
              }
              localStorage.removeItem('markbook-pending-state');
            }
          } catch (e) {}
          return json;
        }
        markOnline(false);
        return null;
      }).catch(function () { markOnline(false); return null; });
    },
    saveData: function (json) {
      if (sync.baseline && stripUpdated(json) === sync.baseline) return Promise.resolve(true);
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
      try { if (bridge && bridge.adminAction) bridge.adminAction(enabled ? 'start-service' : 'noop', ''); } catch (e) {}
      return Promise.resolve(true);
    },
    getAutostart: function () { return Promise.resolve(true); },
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
    installShortcut: function () { return Promise.resolve({ ok: false, error: 'Already installed as Android app' }); },
    installGnomeExtension: function () { return Promise.resolve({ ok: false, error: 'Desktop only' }); },
    petHome: function () { return Promise.resolve({ ok: false, error: 'Desktop only' }); },
    storeIcons: function () { return Promise.resolve({ ok: false, error: 'Desktop only' }); },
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
    }).join('') || '<p class="v4-empty">Grant Usage Access to see phone app tracking here.</p>';
    main.innerHTML =
      '<div class="subhead"><div><h1>Phone</h1><p>Admin tracking, laptop unlock lock, automatic reports. No manual sync needed.</p></div></div>' +

      '<section class="panel v4-card reveal in"><div class="panel-head"><h2>Connection</h2><span class="hint">' +
        (sync.online ? 'Connected' : 'Offline / queued') + '</span></div>' +
      '<p class="v4-copy">Laptop over Tailscale. Phone auto-reports every 15 minutes and immediately on lock, unlock attempts, waste threshold, permission changes and task completion. Offline reports queue and retry.</p>' +
      '<div class="v4-lock-row"><input id="phoneHost" value="' + esc(st.host || '100.91.30.63') + '" aria-label="Laptop Tailscale IP">' +
      '<input id="phonePort" inputmode="numeric" value="' + esc(st.port || 17321) + '" aria-label="Port" style="max-width:96px">' +
      '<button class="btn-dark" data-phone-action="save-connection">Save + test</button></div>' +
      '<p class="v4-copy">Queued reports: <strong>' + (st.queue || 0) + '</strong> · Battery: <strong>' +
        (st.battery == null ? '—' : st.battery + '%' + (st.charging ? ' charging' : '')) +
        '</strong> · Current app: <strong>' + esc(st.currentApp || '—') + '</strong></p>' +
      '<div class="v4-actions"><button class="btn-soft" data-phone-action="sync-now">Sync + report now</button>' +
      '<button class="btn-soft" data-phone-action="admin" data-key="start-service">Start tracking service</button></div></section>' +

      '<section class="panel v4-card reveal in" style="margin-top:18px"><div class="panel-head"><h2>Phone today</h2><span class="hint">Auto-reported to laptop</span></div>' +
      '<p class="v4-copy">Screen <strong>' + Math.floor((u.screenMinutes || 0) / 60) + 'h ' + ((u.screenMinutes || 0) % 60) +
        'm</strong> · Unlocks <strong>' + (u.unlocks || 0) + '</strong> · Learning <strong>' + (u.learningMinutes || 0) +
        'm</strong> · Waste <strong>' + (u.wasteMinutes || 0) + 'm</strong> · Notifications <strong>' + (st.notificationsToday || 0) + '</strong></p>' +
      apps + '</section>' +

      '<section class="panel v4-card reveal in" style="margin-top:18px"><div class="panel-head"><h2>App limits</h2><span class="hint">Steppers · no sliders</span></div>' +
      '<p class="v4-copy">80% warning, 100% blocker with LinkedIn / German / Coding / Coursera alternatives and a reported +5 min override. YouTube budget includes Shorts warning (' + (st.shortsMinutes||0) + 'm Shorts detected today).</p>' +
      (st.budgets||[]).map(function(b){
        var used = ((u.apps||[]).find(function(a){return a.package===b.package;})||{}).minutes || 0;
        return '<div class="v4-lane phone-perm"><i style="background:' + (used>=b.minutes && b.minutes>0 ? '#ff7a59' : '#ffb84d') + '"></i>' +
          '<strong>' + esc(b.label) + '</strong><span>' + used + ' / ' + b.minutes + ' min today' + (b.installed?'':' · not installed') + '</span>' +
          '<button class="row-btn" data-phone-action="budget" data-key="' + esc(b.package) + '" data-delta="-5">−5</button>' +
          '<button class="row-btn" data-phone-action="budget" data-key="' + esc(b.package) + '" data-delta="5">+5</button></div>';
      }).join('') +
      '<div class="panel-head" style="margin-top:16px"><h2>Useful lane</h2><span class="hint">Encouragement + XP</span></div>' +
      '<p class="v4-copy"><strong>Use this time for:</strong> a LinkedIn article, German words, Coursera session, GitHub commit, or a Chess game. Useful-app time earns encouragement and XP reported to laptop.</p>' +
      (st.useful||[]).map(function(a){
        return '<div class="v4-lane"><i style="background:#72c51e"></i><strong>' + esc(a.label) + '</strong><span>' +
          a.minutes + 'm today' + (a.installed?'':' · not installed') + '</span></div>';
      }).join('') +
      '<div class="v4-actions"><button class="btn-soft" data-open-url="https://www.linkedin.com/feed/">↗ LinkedIn</button>' +
      '<button class="btn-soft" data-open-url="https://www.duolingo.com">↗ German words</button>' +
      '<button class="btn-soft" data-open-url="https://www.coursera.org">↗ Coursera</button>' +
      '<button class="btn-soft" data-open-url="https://github.com/alithecoder-hue">↗ GitHub</button></div></section>' +

      '<section class="panel v4-card reveal in" style="margin-top:18px"><div class="panel-head"><h2>Admin access</h2><span class="hint">You approve each in Android settings</span></div>' +
      permRow('usage', 'Usage Access', 'Screen time per app + unlocks', !!p.usage) +
      permRow('accessibility', 'Accessibility', 'Current app name only, never screen content; lock redirect', !!p.accessibility) +
      permRow('notificationListener', 'Notification access', 'Counts notifications, text not stored', !!p.notificationListener) +
      permRow('deviceAdmin', 'Device Admin', 'Lock phone, focus lock, camera control', !!p.deviceAdmin) +
      permRow('battery', 'Battery unrestricted', 'Background tracking + auto-report', !!p.battery) +
      permRow('overlay', 'Display over apps', 'Persistent lock screen / focus blocker', !!p.overlay) +
      permRow('exactAlarm', 'Exact alarms', 'Focus-end and lock-expiry reminders', !!p.exactAlarm) +
      permRow('notifications', 'Notifications', 'Tracking, reminders, sync alerts', !!p.notifications) +
      '<p class="v4-copy">Honest limit: without Device Owner, Android cannot make a truly inescapable kiosk. Device Admin can still be removed in Android Settings, and emergency calls always stay available.</p></section>' +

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
      '</div><p class="v4-copy">Laptop Unlock Lock lives on Dashboard: start it there or on laptop; unlock code is shown only on laptop, or use laptop Unlock button. Timed auto-expire is the safety exit.</p></section>';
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
    }).catch(function () { toast('Laptop unreachable for voice command. Check Tailscale.'); });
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

  document.addEventListener('DOMContentLoaded', function () {
    var content = document.querySelector('.v4-content');
    if (content && !document.getElementById('phoneSyncBanner')) {
      var banner = document.createElement('div');
      banner.id = 'phoneSyncBanner';
      banner.className = 'phone-sync off';
      var main = document.getElementById('main');
      content.insertBefore(banner, main);
      setBanner();
    }
    var sideFoot = document.querySelector('.v4-side-foot p');
    if (sideFoot) sideFoot.innerHTML = '<i></i>Tracking phone + laptop<br><span>Auto-report over Tailscale only</span>';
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
      localStorage.setItem('markbook-laptop-base', 'http://' + host.trim() + ':' + port);
      setTimeout(function () { location.reload(); }, 500);
    } else if (action === 'budget') {
      var st2 = status();
      var cur = ((st2.budgets||[]).find(function(b){return b.package===el.dataset.key;})||{}).minutes || 0;
      var next = Math.max(0, Math.min(600, cur + (parseInt(el.dataset.delta,10)||0)));
      try { bridge.setBudget(el.dataset.key, next); } catch (err) {}
      setTimeout(renderPhone, 350);
    } else if (action === 'sync-now') {
      try { if (bridge) bridge.syncNow(); } catch (err) {}
      flushSave(); pollRemote(); setBanner();
      setTimeout(renderPhone, 1400);
    }
  }, true);
})();
