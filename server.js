/* SRK Options Radar — local server (no dependencies, Node 20+)
   Serves the dashboard and proxies NSE option-chain + Yahoo daily candles (browsers can't call them directly).
   Run:  node server.js            → http://127.0.0.1:8642
         HOST=0.0.0.0 node server.js → also open it from your phone on the same Wi-Fi */
const http = require('http');
const fs = require('fs');
const path = require('path');

const WWW = path.join(__dirname, 'www');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

// ---- NSE cookie session ----
let cookie = '', cookieAt = 0;
function collectCookies(res) {
  const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : (res.headers.get('set-cookie') || '').split(/,(?=[^;]+=)/);
  const jar = Object.fromEntries(cookie.split('; ').filter(Boolean).map((c) => [c.split('=')[0], c]));
  for (const c of list) { const kv = c.split(';')[0].trim(); if (kv.includes('=')) jar[kv.split('=')[0]] = kv; }
  cookie = Object.values(jar).join('; ');
}
async function warm(force) {
  if (!force && cookie && Date.now() - cookieAt < 4 * 60 * 1000) return;
  const r = await fetch('https://www.nseindia.com/option-chain', { headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9' } });
  collectCookies(r); await r.arrayBuffer(); cookieAt = Date.now();
}
async function nse(p) {
  for (let attempt = 0; attempt < 2; attempt++) {
    await warm(attempt > 0);
    const r = await fetch('https://www.nseindia.com' + p, { headers: { 'User-Agent': UA, Accept: 'application/json, text/plain, */*', 'Accept-Language': 'en-US,en;q=0.9', Referer: 'https://www.nseindia.com/option-chain', Cookie: cookie } });
    collectCookies(r);
    const text = await r.text();
    if (r.ok) { try { return JSON.parse(text); } catch (e) { /* html challenge → retry */ } }
  }
  throw new Error('NSE did not return data');
}

const cache = new Map(); // short cache to avoid hammering NSE
async function cached(key, ttl, fn) {
  const c = cache.get(key);
  if (c && Date.now() - c.t < ttl) return c.v;
  const v = await fn(); cache.set(key, { v, t: Date.now() }); return v;
}

function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

async function handle(req, res) {
  const u = new URL(req.url, 'http://x');
  try {
    if (u.pathname === '/api/ping') return send(res, 200, { app: 'srk-options-radar' });
    if (u.pathname === '/api/nse') {
      const p = u.searchParams.get('path') || '';
      if (!/^\/api\/option-chain[a-z0-9-]*\?[A-Za-z0-9=&%._-]+$/.test(p)) return send(res, 400, { error: 'bad path' });
      return send(res, 200, await cached(p, 20000, () => nse(p)));
    }
    if (u.pathname === '/api/candles') {
      const s = u.searchParams.get('sym') || '';
      if (!/^[\^A-Za-z0-9_.&-]{1,30}$/.test(s)) return send(res, 400, { error: 'bad symbol' });
      const url = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(s) + '?range=1y&interval=1d';
      const j = await cached(url, 10 * 60 * 1000, async () => { const r = await fetch(url, { headers: { 'User-Agent': UA } }); if (!r.ok) throw new Error('Yahoo ' + r.status); return r.json(); });
      return send(res, 200, j);
    }
    // static
    let f = path.normalize(path.join(WWW, decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname)));
    if (!f.startsWith(WWW)) return send(res, 403, 'forbidden', 'text/plain');
    fs.readFile(f, (err, buf) => (err ? send(res, 404, 'not found', 'text/plain') : send(res, 200, buf, TYPES[path.extname(f)] || 'application/octet-stream')));
  } catch (e) {
    send(res, 502, { error: e.message });
  }
}

function start(port = +(process.env.PORT || 8642), host = process.env.HOST || '127.0.0.1') {
  return new Promise((resolve, reject) => {
    const srv = http.createServer(handle);
    srv.on('error', (e) => (e.code === 'EADDRINUSE' && port !== 0 ? start(0, host).then(resolve, reject) : reject(e)));
    srv.listen(port, host, () => resolve(srv));
  });
}

module.exports = { start };
if (require.main === module) start().then((s) => { const a = s.address(); console.log(`SRK Options Radar → http://${a.address === '0.0.0.0' ? 'localhost' : a.address}:${a.port}`); });
