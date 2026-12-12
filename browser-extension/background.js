// Progress Tracker Companion: reports the active tab (title + URL) and the
// list of open tabs to the Progress Tracker desktop app on this same laptop.
// Nothing leaves the machine: the only destination is 127.0.0.1:17321.
const ENDPOINT = 'http://127.0.0.1:17321/api/tabs';

async function report() {
  try {
    const tabs = await chrome.tabs.query({ currentWindow: true });
    const active = tabs.find((t) => t.active) || tabs[0] || null;
    const clean = (t) => t ? { title: t.title || '', url: t.url || '' } : null;
    await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: clean(active), tabs: tabs.map(clean) })
    });
  } catch (e) {
    // App not running — stay silent, try again on the next tick.
  }
}

chrome.tabs.onActivated.addListener(report);
chrome.tabs.onUpdated.addListener((_id, info) => { if (info.status === 'complete' || info.title) report(); });
chrome.windows.onFocusChanged.addListener(report);
setInterval(report, 20000);
report();
