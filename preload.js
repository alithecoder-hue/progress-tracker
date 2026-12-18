const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  isElectron: true,
  loadData: () => ipcRenderer.invoke('data:load'),
  saveData: (json) => ipcRenderer.invoke('data:save', json),
  updateReminder: (state) => ipcRenderer.send('reminder:update', state),
  setAutostart: (enabled) => ipcRenderer.invoke('autostart:set', enabled),
  getAutostart: () => ipcRenderer.invoke('autostart:get'),
  testNotification: () => ipcRenderer.invoke('notify:test'),
  openWidget: () => ipcRenderer.invoke('widget:open'),
  logFocus: (minutes) => ipcRenderer.invoke('widget:focus', minutes),
  openBigWidget: () => ipcRenderer.invoke('big-widget:open'),
  widgetSummary: () => ipcRenderer.invoke('big-widget:summary'),
  widgetComplete: (title) => ipcRenderer.invoke('big-widget:complete', title),
  widgetSize: (size) => ipcRenderer.invoke('big-widget:size', size),
  widgetPrefs: (prefs) => ipcRenderer.invoke('big-widget:prefs', prefs),
  widgetHide: () => ipcRenderer.invoke('big-widget:hide'),
  toggleBigWidget: () => ipcRenderer.invoke('big-widget:toggle'),
  installShortcut: () => ipcRenderer.invoke('app:install-shortcut'),
  notify: (title, body) => ipcRenderer.invoke('app:notify', title, body),
  youtubeLatest: (channelId) => ipcRenderer.invoke('app:youtube-latest', channelId),
  quickAddSubmit: (payload) => ipcRenderer.invoke('app:quick-add-submit', payload),
  voiceCommand: (text) => ipcRenderer.invoke('app:voice-command', text),
  openVoice: () => ipcRenderer.invoke('app:open-voice'),
  openLink: (url) => ipcRenderer.invoke('app:open-link', url),
  transcribeVoice: (wavBase64) => ipcRenderer.invoke('voice:transcribe', wavBase64),
  speak: (text, lang) => ipcRenderer.invoke('voice:speak', text, lang),
  onVoiceProgress: (cb) => ipcRenderer.on('voice:model-progress', (_e, pct) => cb(pct)),
  installGnomeExtension: () => ipcRenderer.invoke('app:install-gnome-extension'),
  petHome: () => ipcRenderer.invoke('app:pet-home'),
  storeIcons: () => ipcRenderer.invoke('app:store-icons'),
  onPetFetching: (cb) => ipcRenderer.on('pet:fetching', (_e, v) => cb(v)),
  onPetSay: (cb) => ipcRenderer.on('pet:say', (_e, v) => cb(v)),
  onPetDance: (cb) => ipcRenderer.on('pet:dance', (_e, v) => cb(v)),
  onPetTrick: (cb) => ipcRenderer.on('pet:trick', (_e, v) => cb(v)),
  onPetCarry: (cb) => ipcRenderer.on('pet:carry', (_e, v) => cb(v)),
  onPetActivity: (cb) => ipcRenderer.on('pet:activity', (_e, v) => cb(v)),
  bigWidgetVisible: () => ipcRenderer.invoke('big-widget:visible'),
  widgetWallpaper: () => ipcRenderer.invoke('big-widget:wallpaper'),
  widgetPosition: (corner) => ipcRenderer.invoke('big-widget:position', corner),
  widgetFit: (height) => ipcRenderer.invoke('big-widget:fit', height),
  widgetJournal: (text) => ipcRenderer.invoke('big-widget:journal', text),
  onActivity: (handler) => ipcRenderer.on('activity:update', (_e, act) => handler(act)),
  screenJournal: () => ipcRenderer.invoke('screen:journal'),
  fetchNews: () => ipcRenderer.invoke('news:fetch'),
  openExternal: (u) => ipcRenderer.invoke('open:external', u),
  linkInfo: () => ipcRenderer.invoke('link:info'),
  // Muse link: main forwards coach actions (complete/skip/add/summary) here;
  // the renderer applies them to its state and replies with the result.
  onLinkAction: (handler) => {
    ipcRenderer.on('link:action', async (_e, msg) => {
      let result;
      try { result = await handler(msg.action, msg.payload || {}); }
      catch (err) { result = { ok: false, error: String(err && err.message || err) }; }
      ipcRenderer.send('link:result', { id: msg.id, result });
    });
  }
});
