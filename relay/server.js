// Markbook Link relay — zero dependencies. Long-poll HTTP queue.
// Auth: pairing code is the shared secret; relay only stores its SHA-256
// hash as the room id and passes opaque payloads through. TTL 7 days,
// idempotent by message id, ack deletes.
const http = require('http');
const crypto = require('crypto');
const PORT = process.env.PORT || 8787;
const TTL = 7 * 86400e3;
const rooms = new Map(); // roomHash -> [{id,to,payload,at}]
const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
function send(res, code, obj) {
  const b = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' });
  res.end(b);
}
function roomOf(req) {
  const auth = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  return auth ? hash(auth) : null;
}
const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204, {});
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/health') return send(res, 200, { ok: true, app: 'markbook-relay' });
  const room = roomOf(req);
  if (!room) return send(res, 401, { ok: false, error: 'pairing code required' });
  if (!rooms.has(room)) rooms.set(room, []);
  const q = rooms.get(room);
  const now = Date.now();
  while (q.length && now - q[0].at > TTL) q.shift();
  if (req.method === 'POST' && url.pathname === '/send') {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 262144) req.destroy(); });
    req.on('end', () => {
      let m; try { m = JSON.parse(raw); } catch (e) { return send(res, 400, { ok: false }); }
      if (!m.id || !m.to) return send(res, 400, { ok: false, error: 'id and to required' });
      if (!q.some((x) => x.id === m.id)) q.push({ id: m.id, to: m.to, payload: m.payload, at: now });
      send(res, 200, { ok: true, queued: q.length });
    });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/poll') {
    const me = url.searchParams.get('device') || '';
    const mine = q.filter((x) => x.to === me || x.to === 'all');
    return send(res, 200, { ok: true, messages: mine });
  }
  if (req.method === 'POST' && url.pathname === '/ack') {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      let m; try { m = JSON.parse(raw); } catch (e) { m = {}; }
      const ids = new Set(m.ids || []);
      rooms.set(room, q.filter((x) => !ids.has(x.id)));
      send(res, 200, { ok: true });
    });
    return;
  }
  send(res, 404, { ok: false });
});
server.listen(PORT, () => console.log('markbook relay on ' + PORT));
