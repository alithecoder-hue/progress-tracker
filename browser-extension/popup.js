// Voice commands for Markbook. Chrome's speech recognition transcribes,
// the local Markbook app (127.0.0.1 only) understands and acts, and the
// reply is spoken back here.
const btn = document.getElementById('mic');
const out = document.getElementById('out');
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

function speak(text) {
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-US';
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  } catch (e) { /* text reply still shows */ }
}

async function sendCommand(text) {
  out.innerHTML = '<span class="you">You: ' + text.replace(/</g, '&lt;') + '</span><br>Thinking…';
  try {
    const res = await fetch('http://127.0.0.1:17321/api/voice-command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text })
    });
    const data = await res.json();
    out.innerHTML = '<span class="you">You: ' + text.replace(/</g, '&lt;') + '</span><br>' +
      String(data.reply || '').replace(/</g, '&lt;');
    speak(data.reply || '');
  } catch (e) {
    out.textContent = 'Markbook app is not reachable. Open Markbook first, then try again.';
  }
}

if (!Recognition) {
  btn.disabled = true;
  out.textContent = 'Speech recognition is not available in this browser.';
} else {
  const rec = new Recognition();
  rec.lang = 'en-US';
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  let listening = false;
  btn.addEventListener('click', () => {
    if (listening) { rec.stop(); return; }
    try { rec.start(); } catch (e) { /* already started */ }
  });
  rec.onstart = () => { listening = true; btn.textContent = 'Listening… tap to stop'; btn.classList.add('listening'); };
  rec.onend = () => { listening = false; btn.textContent = 'Start listening'; btn.classList.remove('listening'); };
  rec.onerror = (e) => { out.textContent = 'Microphone error: ' + e.error + '. Allow microphone access for this extension.'; };
  rec.onresult = (e) => {
    const text = e.results[0][0].transcript;
    sendCommand(text);
  };
}
</script>
