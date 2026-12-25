// Pawse test bench. Zero dependencies: `node test-server/server.cjs`
//   App:          http://127.0.0.1:4100   (the page you arm)
//   API:          http://127.0.0.1:4200   (in scope; logs every arrival)
//   Out of scope: http://127.0.0.1:4300   (should never receive an edited request's redirect)
// GET http://127.0.0.1:4200/__log shows exactly what reached each server, so you can verify
// server-side that held requests did not arrive and forwarded ones arrived once with the right bytes.
const http = require('http');
const fs = require('fs');
const path = require('path');

const APP = 4100, API = 4200, OUT = 4300;
const HOST = '127.0.0.1';
const APP_ORIGIN = `http://${HOST}:${APP}`;
const log = [];

function readBody(req) {
  return new Promise((res) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => res(Buffer.concat(c).toString('utf8'))); });
}
function record(server, req, body) {
  const entry = { server, method: req.method, path: req.url, headers: req.headers, body, at: Date.now() };
  log.push(entry);
  console.log(`[${server}] ${req.method} ${req.url} ${body ? `(${body.length} bytes)` : ''}`);
}
function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', APP_ORIGIN);
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type,x-test,x-role,x-request-id,x-pawse-replay');
  res.setHeader('Access-Control-Max-Age', '0');
}
function json(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

http.createServer((req, res) => {
  const file = req.url === '/' ? 'index.html' : req.url.slice(1);
  if (!/^[\w.-]+$/.test(file)) { res.writeHead(404); return res.end(); }
  fs.readFile(path.join(__dirname, file), (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': file.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/plain' });
    res.end(data);
  });
}).listen(APP, HOST, () => console.log(`App  ${APP_ORIGIN}`));

http.createServer(async (req, res) => {
  cors(res);
  const url = new URL(req.url, `http://${HOST}:${API}`);
  if (url.pathname === '/__log') return json(res, 200, log);
  if (url.pathname === '/__reset') { log.length = 0; return json(res, 200, { ok: true }); }
  const body = await readBody(req);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  record('api', req, body);
  const auth = req.headers.authorization || '';
  const p = url.pathname;

  if (p === '/api/login' && req.method === 'POST') {
    res.setHeader('Set-Cookie', 'pawse_session=cookie-abc123; Path=/; HttpOnly; SameSite=Lax');
    return json(res, 200, { ok: true });
  }
  if (p === '/api/me') {
    // Correctly protected by a session cookie, for cookie-based replay tests.
    if (!/pawse_session=cookie-abc123/.test(req.headers.cookie || '')) return json(res, 401, { error: 'Log in first' });
    return json(res, 200, { user: 'cookie-user' });
  }
  if (p === '/api/orders' && req.method === 'POST') {
    if (!auth) return json(res, 401, { error: 'Missing Authorization' });
    if (auth === 'Bearer viewer-token') return json(res, 403, { error: 'Viewer role cannot create orders' });
    let parsed = null; try { parsed = JSON.parse(body); } catch { return json(res, 400, { error: 'Invalid JSON' }); }
    return json(res, 201, { id: 1001, received: parsed });
  }
  if (/^\/api\/orders\/\d+$/.test(p) && req.method === 'GET') return json(res, 200, { id: Number(p.split('/').pop()), status: 'open' });
  if (/^\/api\/users\/\d+$/.test(p) && req.method === 'PUT') return json(res, 200, { updated: true });
  if (p === '/api/upload' && req.method === 'POST') return json(res, 200, { uploaded: true });
  if (p === '/api/redirect-out') { res.writeHead(307, { Location: `http://${HOST}:${OUT}/landing` }); return res.end(); }
  if (p === '/api/redirect-in') { res.writeHead(307, { Location: `http://${HOST}:${API}/api/orders` }); return res.end(); }
  if (p === '/api/search') return json(res, 200, { query: Object.fromEntries(url.searchParams) });
  if (p === '/api/leaky') {
    // Deliberately insecure, for the passive checks.
    res.setHeader('Server', 'nginx/1.18.0');
    res.setHeader('Set-Cookie', 'session_token=leak123; Path=/');
    return json(res, 500, { error: 'Unhandled', card: '4111 1111 1111 1111', stack: 'TypeError: x is undefined\n    at handler (/srv/app/index.js:12:5)' });
  }
  if (p === '/api/cors-reflect') {
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
    return json(res, 200, { ok: true, origin: req.headers.origin || null, ua: req.headers['user-agent'] || null });
  }
  if (p === '/other') return json(res, 200, { ok: true, note: 'unmatched route' });
  return json(res, 404, { error: 'Not found' });
}).listen(API, HOST, () => console.log(`API  http://${HOST}:${API}  (log: /__log)`));

http.createServer(async (req, res) => {
  // Permissive on purpose: a cross-origin redirect makes the Origin "null", so reflect whatever arrives.
  cors(res);
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  const body = await readBody(req);
  if (req.method === 'OPTIONS') { record('out-preflight', req, body); res.writeHead(204); return res.end(); }
  record('out', req, body);
  json(res, 200, { reached: 'out-of-scope server' });
}).listen(OUT, HOST, () => console.log(`Out  http://${HOST}:${OUT}`));
