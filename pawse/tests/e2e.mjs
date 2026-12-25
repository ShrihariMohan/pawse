// End-to-end checks from the Technical Design's release list, run against the real extension in Chromium.
// Prereq: `node test-server/server.cjs` running. Then: `node tests/e2e.mjs`
import { createRequire } from 'module';
import path from 'path';
import fs from 'fs';
import os from 'os';
const require = createRequire(import.meta.url);
let playwright;
try { playwright = require('playwright'); } catch { playwright = require('/opt/npm-tools/node_modules/playwright'); }
const { chromium } = playwright;

const EXT = path.resolve('extension');
const API = 'http://127.0.0.1:4200';
const APP = 'http://127.0.0.1:4100';
const SHOTS = process.env.SHOTS || '';
const results = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function check(name, fn) {
  try { const note = await fn(); results.push({ name, ok: true, note }); console.log(`PASS  ${name}${note ? `  (${note})` : ''}`); }
  catch (e) { results.push({ name, ok: false, note: e.message }); console.log(`FAIL  ${name}: ${e.message}`); }
}
function assert(c, msg) { if (!c) throw new Error(msg); }
const serverLog = async () => (await fetch(`${API}/__log`)).json();
const resetLog = () => fetch(`${API}/__reset`);

const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'pawse-')), {
  channel: 'chromium', headless: true, viewport: { width: 1100, height: 800 },
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
});
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent('serviceworker');
const extId = sw.url().split('/')[2];
await sw.evaluate(() => self.pawseTest.ready);

const H = (cmd, args = {}) => sw.evaluate(([c, a]) => self.pawseTest.handlers[c](a), [cmd, args]);
const state = () => sw.evaluate(() => JSON.parse(JSON.stringify(self.pawseTest.state())));
async function waitPaused(fragment, n = 1, timeout = 5000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const s = await state();
    const hits = s.paused.filter((r) => r.url.includes(fragment) && r.state === 'paused');
    if (hits.length >= n) return hits;
    await sleep(50);
  }
  throw new Error(`No paused request for ${fragment}`);
}
async function arrivals(p, server = 'api') { return (await serverLog()).filter((e) => e.server === server && (!p || e.path === p)); }

await sw.evaluate(() => chrome.storage.local.set({
  rules: [{ id: 'r1', name: 'Test API', enabled: true, appOrigin: 'http://127.0.0.1:4100', apiOrigin: 'http://127.0.0.1:4200', method: 'ANY', path: '/api/**' }],
  settings: { timeoutSec: 120, blockOutOfScopeRedirects: true },
}));
await sleep(100);

const page = await ctx.newPage();
await page.goto(APP);
const tabId = await sw.evaluate(async (app) => (await chrome.debugger.getTargets()).find((t) => t.url.startsWith(app) && t.type === 'page').tabId, APP);
await resetLog();
const run = (name) => page.evaluate((n) => window.run(n), name);

await check('Wrong API origin: nothing pauses, and Pawse explains why', async () => {
  const rules = (await state()).rules;
  await sw.evaluate((r) => chrome.storage.local.set({ rules: r }), rules.map((r) => ({ ...r, apiOrigin: APP })));
  await sleep(150);
  await H('arm', { tabId });
  const res = await Promise.race([run('login'), sleep(3000).then(() => ({ timeout: true }))]);
  assert(res.status === 200, `should pass through: ${JSON.stringify(res)}`);
  await sleep(200);
  const s = await state();
  const m = s.misses.find((x) => x.url.endsWith('/api/login'));
  assert(m && m.fix?.apiOrigin === API, `no near-miss explanation: ${JSON.stringify(s.misses)}`);
  if (SHOTS) {
    const panel = await ctx.newPage();
    await panel.setViewportSize({ width: 400, height: 700 });
    await panel.goto(`chrome-extension://${extId}/sidepanel.html`);
    await panel.waitForSelector('.miss');
    await panel.screenshot({ path: `${SHOTS}/9-miss.png` });
    await panel.click('.miss .btn');
    await panel.waitForSelector('.match-preview.ok');
    await panel.screenshot({ path: `${SHOTS}/10-fix.png` });
    await panel.click('button[type=submit]');
    await sleep(200);
    await panel.screenshot({ path: `${SHOTS}/11-rules.png` });
    await panel.close();
  } else {
    await sw.evaluate((r) => chrome.storage.local.set({ rules: r }), rules);
  }
  await sleep(150);
  const fixed = (await state()).rules[0];
  assert(fixed.apiOrigin === API, `rule not fixed: ${fixed.apiOrigin}`);
  await H('disarm');
  await resetLog();
  return m.reason;
});

await check('Arm the tab and enable Fetch for the API origin', async () => {
  const a = await H('arm', { tabId });
  assert(a.origin === APP, `armed origin ${a.origin}`);
  const s = await state();
  assert(s.activeApiOrigins.includes(API), 'API origin active');
});

await check('Held request has not reached the server; Forward original sends it once', async () => {
  const p = run('login');
  const [r] = await waitPaused('/api/login');
  await sleep(300);
  assert((await arrivals('/api/login')).length === 0, 'arrived while held');
  await H('decide', { id: r.id, action: 'original' });
  const res = await p;
  assert(res.status === 200, `status ${res.status}`);
  assert((await arrivals('/api/login')).length === 1, 'not exactly once');
});

let editedSnapId;
await check('Forward with edits: edited bytes arrive once, untouched headers and cookies preserved', async () => {
  await resetLog();
  const p = run('createOrder');
  const [r] = await waitPaused('/api/orders');
  assert(r.body.includes('PAW-1'), 'body captured');
  const headers = r.headers.filter((h) => h.name.toLowerCase() !== 'authorization').concat([{ name: 'X-Test', value: 'pawse' }]);
  const body = JSON.stringify({ sku: 'PAW-1', qty: -1, note: 'edited ✓ ünïcode' });
  const snap = await H('decide', { id: r.id, action: 'forward', edits: { body, headers } });
  editedSnapId = snap.id;
  const res = await p;
  const got = await arrivals('/api/orders');
  assert(got.length === 1, `arrivals ${got.length}`);
  const g = got[0];
  assert(g.body === body, `body mismatch: ${g.body}`);
  assert(!g.headers.authorization, 'Authorization should be removed');
  assert(g.headers['x-test'] === 'pawse', 'X-Test added');
  assert(g.headers['x-request-id'] === 'req-1', 'untouched header preserved');
  assert(/application\/json/.test(g.headers['content-type']), 'content-type preserved');
  assert((g.headers.cookie || '').includes('pawse_session=cookie-abc123'), `cookie missing: ${g.headers.cookie}`);
  assert(Number(g.headers['content-length']) === Buffer.byteLength(body), `content-length ${g.headers['content-length']} vs ${Buffer.byteLength(body)}`);
  assert(res.status === 401, `page saw ${res.status}`);
  return `cookie kept, content-length recomputed to ${g.headers['content-length']}`;
});

await check('Response status is captured for the report', async () => {
  await sleep(200);
  const s = await state();
  const snap = s.completed.find((x) => x.id === editedSnapId);
  assert(snap.status === 401, `status ${snap.status}`);
  assert(snap.outcome === 'forwarded-edited', snap.outcome);
  assert(snap.headerChanges.some((h) => h.name === 'Authorization' && h.kind === 'removed'), 'change recorded');
  assert(!JSON.stringify(snap).includes('admin-token'), 'credential leaked into snapshot');
});

await check('Test-role token: replacing Authorization gives a 403', async () => {
  const p = run('createOrder');
  const [r] = await waitPaused('/api/orders');
  const headers = r.headers.map((h) => (h.name.toLowerCase() === 'authorization' ? { ...h, value: 'Bearer viewer-token' } : h));
  await H('decide', { id: r.id, action: 'forward', edits: { headers } });
  const res = await p;
  assert(res.status === 403, `status ${res.status}`);
});

await check('Drop aborts the request; nothing reaches the server', async () => {
  await resetLog();
  const p = run('getOrder');
  const [r] = await waitPaused('/api/orders/42');
  await H('decide', { id: r.id, action: 'drop' });
  const res = await p;
  assert(res.error, 'page fetch should fail');
  await sleep(200);
  assert((await arrivals('/api/orders/42')).length === 0, 'dropped request arrived');
});

await check('Unmatched route passes through without pausing', async () => {
  const res = await Promise.race([run('other'), sleep(3000).then(() => ({ timeout: true }))]);
  assert(res.status === 200, JSON.stringify(res));
});

await check('Multipart body is skipped (passed through unchanged) and noted', async () => {
  const res = await Promise.race([run('upload'), sleep(3000).then(() => ({ timeout: true }))]);
  assert(res.status === 200, JSON.stringify(res));
  const s = await state();
  assert(s.notices.some((n) => /multipart/.test(n.text)), 'no multipart notice');
});

await check('Cross-origin redirect of an EDITED request is blocked before leaving scope', async () => {
  await resetLog();
  const p = run('redirectOut');
  const [r] = await waitPaused('/api/redirect-out');
  const snap = await H('decide', { id: r.id, action: 'forward', edits: { headers: r.headers.concat([{ name: 'X-Test', value: 'edited' }]) } });
  const res = await p;
  await sleep(300);
  assert((await arrivals(null, 'out')).length === 0, 'out-of-scope server was reached');
  assert(res.error, `page should see a failure, got ${JSON.stringify(res)}`);
  const s = await state();
  const sn = s.completed.find((x) => x.id === snap.id);
  assert(sn.blockedRedirect && sn.blockedRedirect.includes(':4300'), `blockedRedirect ${sn.blockedRedirect}`);
  assert(s.paused.length === 0, 'nothing left paused');
});

await check('Redirect of an UNEDITED request is left to the app (not blocked)', async () => {
  await resetLog();
  const p = run('redirectOut');
  const [r] = await waitPaused('/api/redirect-out');
  await H('decide', { id: r.id, action: 'original' });
  const res = await p;
  const out = await arrivals(null, 'out');
  assert(res.status === 200 && out.length === 1, `status ${res.status}, out ${out.length}`);
  return `hop body ${out[0].body ? 'resent by 307' : 'empty'}`;
});

await check('Probe: an in-scope 307 hop after a body edit is paused again; which body does it carry?', async () => {
  await resetLog();
  const p = run('redirectIn');
  const [r] = await waitPaused('/api/redirect-in');
  const edited = JSON.stringify({ sku: 'EDITED', qty: 9 });
  await H('decide', { id: r.id, action: 'forward', edits: { body: edited } });
  const [hop] = await waitPaused('/api/orders');
  assert(hop.isRedirectHop, 'hop should be flagged as a redirect hop');
  const carried = hop.body === edited ? 'edited body' : hop.body?.includes('ORIG') ? 'ORIGINAL body' : `other: ${hop.body}`;
  const hasAuth = hop.headers.some((h) => h.name.toLowerCase() === 'authorization');
  assert(hop.priorEdits && hop.priorEdits.body === edited, 'previous edits offered on the hop');
  await H('decide', { id: hop.id, action: 'original' });
  await p;
  return `hop carries the ${carried}; Authorization ${hasAuth ? 'present' : 'absent'} on the hop`;
});

await check('Probe: adding a header the preflight did not approve', async () => {
  await resetLog();
  const p = run('createOrder');
  const [r] = await waitPaused('/api/orders');
  await H('decide', { id: r.id, action: 'forward', edits: { headers: r.headers.concat([{ name: 'X-Unlisted', value: '1' }]) } });
  const res = await p;
  const got = await arrivals('/api/orders');
  return `server received ${got.length} request(s)${got[0]?.headers['x-unlisted'] ? ' with X-Unlisted' : ''}; page saw ${res.status ?? res.error}`;
});

await check('Per-API toggle: turning pausing off lets that endpoint pass through', async () => {
  const s = await state();
  const key = Object.keys(s.index).find((k) => k.startsWith('GET ') && k.endsWith('/api/orders/{id}'));
  assert(key, 'index entry for GET /api/orders/{id}');
  await H('indexUpdate', { key, patch: { intercept: false } });
  const res = await Promise.race([run('getOrder'), sleep(3000).then(() => ({ timeout: true }))]);
  assert(res.status === 200, JSON.stringify(res));
  await H('indexUpdate', { key, patch: { intercept: true } });
  const p = run('getOrder');
  const [r] = await waitPaused('/api/orders/42');
  await H('decide', { id: r.id, action: 'original' });
  await p;
});

await check('Two concurrent requests pause independently with one decision each', async () => {
  await resetLog();
  const p1 = run('createOrder');
  const p2 = run('updateUser');
  const rs = [...(await waitPaused('/api/orders')), ...(await waitPaused('/api/users/7'))];
  await H('decide', { id: rs[1].id, action: 'drop' });
  await H('decide', { id: rs[0].id, action: 'original' });
  let second;
  try { await H('decide', { id: rs[0].id, action: 'drop' }); } catch (e) { second = e.message; }
  const [a, b] = await Promise.all([p1, p2]);
  assert(a.status === 201 && b.error, `${JSON.stringify(a)} ${JSON.stringify(b)}`);
  assert(/already has a decision/.test(second || ''), 'second decision should be refused');
});

await check('Timeout releases the request unchanged', async () => {
  await sw.evaluate(() => chrome.storage.local.set({ settings: { timeoutSec: 2, blockOutOfScopeRedirects: true } }));
  await sleep(100);
  await resetLog();
  const res = await run('updateUser');
  assert(res.status === 200, JSON.stringify(res));
  const got = await arrivals('/api/users/7');
  assert(got.length === 1 && got[0].body.includes('hunter2'), 'original body expected');
  const s = await state();
  assert(s.completed[0].outcome === 'timeout', s.completed[0].outcome);
  assert(!JSON.stringify(s.completed[0]).includes('hunter2'), 'password should be redacted in snapshot');
  await sw.evaluate(() => chrome.storage.local.set({ settings: { timeoutSec: 120, blockOutOfScopeRedirects: true } }));
  await sleep(100);
});

await check('API index records tests, outcomes and last status', async () => {
  const s = await state();
  const e = Object.values(s.index).find((x) => x.method === 'POST' && x.pathTemplate === '/api/orders');
  assert(e && e.tests >= 3, `tests ${e?.tests}`);
  assert(e.outcomes['forwarded-edited'] >= 2, JSON.stringify(e.outcomes));
  assert(e.lastStatus === 201, `lastStatus ${e.lastStatus}`);
  const stored = await sw.evaluate(async () => new Promise((r) => setTimeout(async () => r((await chrome.storage.local.get('index')).index), 400)));
  assert(!JSON.stringify(stored).includes('hunter2') && !JSON.stringify(stored).includes('admin-token'), 'index must hold metadata only');
  return `${Object.keys(s.index).length} APIs indexed`;
});

await check('"Intercept again" from the index creates an exact rule', async () => {
  const s = await state();
  const key = Object.keys(s.index).find((k) => k.startsWith('PUT '));
  const r = await H('indexRearm', { key });
  await sleep(150);
  const rules = (await state()).rules;
  assert(rules.some((x) => x.path === '/api/users/{id}' && x.method === 'PUT' && x.enabled), JSON.stringify(rules));
  return r.rule.name;
});


// ---------- 1.1: query edits, formatting, advanced headers, responses, mocks, findings, history ----------
const setSettings = async (patch) => { await sw.evaluate((p) => chrome.storage.local.get('settings').then(({ settings }) => chrome.storage.local.set({ settings: { ...(settings || {}), ...p } })), patch); await sleep(150); };
const setRules = async (rules) => { await sw.evaluate((r) => chrome.storage.local.set({ rules: r }), rules); await sleep(200); };
const baseRules = async () => (await state()).rules;
let savedRules;
const pretty = (t) => JSON.stringify(JSON.parse(t), null, 2);

await check('Query parameters are editable and sent through the URL override', async () => {
  await resetLog();
  const p = run('search');
  const [r] = await waitPaused('/api/search');
  assert(r.query.length === 2 && r.query[0].value === 'hello world', JSON.stringify(r.query));
  const query = [{ name: 'q', value: 'paws & claws' }, { name: 'page', value: '9' }, { name: 'limit', value: '5' }];
  const snap = await H('decide', { id: r.id, action: 'forward', edits: { query } });
  const res = await p;
  const got = await arrivals();
  assert(got.length === 1 && got[0].path === '/api/search?q=paws+%26+claws&page=9&limit=5', got[0]?.path);
  assert(JSON.parse(res.body).query.limit === '5', res.body);
  assert(snap.outcome === 'forwarded-edited' && snap.queryChanges.length === 3, JSON.stringify(snap.queryChanges));
  return got[0].path;
});

await check('Auto-formatted JSON that only changed whitespace is sent as the original bytes', async () => {
  await resetLog();
  const p = run('createOrder');
  const [r] = await waitPaused('/api/orders');
  const snap = await H('decide', { id: r.id, action: 'forward', edits: { body: pretty(r.body), headers: r.headers } });
  await p;
  const got = await arrivals('/api/orders');
  assert(got[0].body === r.body, `bytes changed: ${got[0].body}`);
  assert(snap.outcome === 'forwarded-original', snap.outcome);
  await resetLog();
  const p2 = run('createOrder');
  const [r2] = await waitPaused('/api/orders');
  await H('decide', { id: r2.id, action: 'forward', edits: { body: pretty(r2.body).replace('"qty": 2', '"qty": 3'), headers: r2.headers } });
  await p2;
  const g2 = await arrivals('/api/orders');
  assert(g2[0].body === '{"sku":"PAW-1","qty":3,"note":"hello"}', `edit should go out compact: ${g2[0].body}`);
});

await check('Cookie and Origin stay locked unless Advanced header editing is on', async () => {
  await resetLog();
  const edit = (hs) => hs.map((x) => (/^cookie$/i.test(x.name) ? { ...x, value: 'pawse_session=OTHER-USER' } : x)).concat([{ name: 'Origin', value: 'http://evil.test' }]);
  let p = run('createOrder');
  let [r] = await waitPaused('/api/orders');
  assert(r.headers.some((x) => /^cookie$/i.test(x.name)), 'the paused request lists its Cookie header');
  await H('decide', { id: r.id, action: 'forward', edits: { headers: edit(r.headers) } });
  await p;
  let g = (await arrivals('/api/orders'))[0];
  assert(g.headers.cookie.includes('cookie-abc123') && g.headers.origin === APP, `locked headers changed: ${g.headers.cookie} ${g.headers.origin}`);
  await setSettings({ advancedHeaders: true });
  await resetLog();
  p = run('createOrder');
  [r] = await waitPaused('/api/orders');
  await H('decide', { id: r.id, action: 'forward', edits: { headers: edit(r.headers).map((x) => (/^user-agent$/i.test(x.name) ? { ...x, value: 'PawseUA/1.0' } : x)) } });
  await p;
  g = (await arrivals('/api/orders'))[0];
  assert(g.headers.cookie === 'pawse_session=OTHER-USER', `cookie ${g.headers.cookie}`);
  assert(g.headers.origin === 'http://evil.test', `origin ${g.headers.origin}`);
  assert(g.headers['user-agent'] === 'PawseUA/1.0', `ua ${g.headers['user-agent']}`);
  return 'Cookie, Origin and User-Agent overridden with advanced editing on';
});

await check('Edited Origin reflected by the API is flagged as a CORS finding', async () => {
  const p = run('corsReflect');
  const [r] = await waitPaused('/api/cors-reflect');
  const headers = r.headers.filter((x) => !/^origin$/i.test(x.name)).concat([{ name: 'Origin', value: 'http://evil.test' }]);
  await H('decide', { id: r.id, action: 'forward', edits: { headers } });
  await p;
  await sleep(300);
  await setSettings({ advancedHeaders: false });
  const f = Object.values((await state()).findings).find((x) => x.check === 'cors-reflected-origin');
  assert(f && f.severity === 'high' && f.pathTemplate === '/api/cors-reflect', JSON.stringify(Object.values((await state()).findings).map((x) => x.check)));
});

await check('Response rule: the response pauses, is edited, and the app receives the edit', async () => {
  savedRules = await baseRules();
  await setRules([{ id: 'resp', name: 'Order responses', enabled: true, appOrigin: APP, apiOrigin: API, method: 'GET', path: '/api/orders/:id', stage: 'response', mode: 'pause' }, ...savedRules]);
  await resetLog();
  const p = run('getOrder');
  const [req] = await waitPaused('/api/orders/42');
  assert(req.stage === 'request', 'the /api/** rule still pauses the request first');
  await H('decide', { id: req.id, action: 'original' });
  const [r] = await waitPaused('/api/orders/42');
  assert(r.stage === 'response' && r.status === 200 && r.respBody.includes('"open"'), JSON.stringify({ stage: r.stage, status: r.status }));
  assert((await arrivals('/api/orders/42')).length === 1, 'the API answered before the response paused');
  const snap = await H('decide', { id: r.id, action: 'forward', edits: { status: 418, body: '{"id":42,"status":"closed"}', headers: r.respHeaders.concat([{ name: 'X-Pawse', value: '1' }]) } });
  const res = await p;
  assert(res.status === 418 && res.body === '{"id":42,"status":"closed"}', JSON.stringify(res));
  assert(snap.outcome === 'response-edited' && snap.originalStatus === 200 && snap.status === 418, JSON.stringify(snap));
  assert(snap.responseChanges.headerChanges.some((x) => x.name === 'X-Pawse'), 'header change recorded');
  return `app saw ${res.status}`;
});

await check('Passing a paused response unchanged gives the app the original', async () => {
  const p = run('getOrder');
  const [req] = await waitPaused('/api/orders/42');
  await H('decide', { id: req.id, action: 'original' });
  const [r] = await waitPaused('/api/orders/42');
  const snap = await H('decide', { id: r.id, action: 'forward', edits: { status: 200, body: pretty(r.respBody), headers: r.respHeaders } });
  const res = await p;
  assert(res.status === 200 && res.body === '{"id":42,"status":"open"}', JSON.stringify(res));
  assert(snap.outcome === 'response-original', snap.outcome);
  await setRules(savedRules);
});

await check('Catch response: one request’s response pauses without a response rule', async () => {
  const p = run('leaky');
  const [req] = await waitPaused('/api/leaky');
  await H('decide', { id: req.id, action: 'original', edits: { catchResponse: true } });
  const [r] = await waitPaused('/api/leaky');
  assert(r.stage === 'response' && r.status === 500, `${r.stage} ${r.status}`);
  await H('decide', { id: r.id, action: 'original' });
  const res = await p;
  assert(res.status === 500, JSON.stringify(res));
});

await check('Passive checks flag the insecure endpoint, without storing secret values', async () => {
  await sleep(500);
  const fs1 = Object.values((await state()).findings).filter((x) => x.pathTemplate === '/api/leaky');
  const checks = fs1.map((x) => x.check).sort();
  for (const c of ['card-number', 'cookie-no-httponly', 'cookie-no-samesite', 'stack-trace', 'version-disclosure']) assert(checks.includes(c), `missing ${c}: ${checks}`);
  const stored = await sw.evaluate(async () => new Promise((r) => setTimeout(async () => r((await chrome.storage.local.get('findings')).findings), 400)));
  const txt = JSON.stringify(stored);
  assert(!txt.includes('leak123') && !txt.includes('4111111111111111') && !txt.includes('4111 1111 1111 1111'), 'secret values must not be stored');
  return checks.join(', ');
});

await check('Removing Authorization and still getting 200 is flagged high', async () => {
  const p = run('getOrder');
  const [r] = await waitPaused('/api/orders/42');
  await H('decide', { id: r.id, action: 'forward', edits: { headers: r.headers.filter((x) => !/^authorization$/i.test(x.name)) } });
  await p;
  await sleep(300);
  const f = Object.values((await state()).findings).find((x) => x.check === 'auth-removed-accepted');
  assert(f && f.severity === 'high' && f.pathTemplate === '/api/orders/{id}', 'no auth finding');
});

await check('Mock rule answers the request and its preflight; the API is never contacted', async () => {
  savedRules = await baseRules();
  await setRules([{ id: 'mock', name: 'Mocked', enabled: true, appOrigin: APP, apiOrigin: API, method: 'GET', path: '/api/mocked/**', mode: 'mock', stage: 'request', mock: { status: 503, contentType: 'application/json', body: '{"down":true}', delayMs: 300 } }, ...savedRules]);
  await resetLog();
  const t0 = Date.now();
  const res = await run('mocked');
  const took = Date.now() - t0;
  assert(res.status === 503 && res.body === '{"down":true}', JSON.stringify(res));
  assert(took >= 280, `delay not applied: ${took} ms`);
  assert((await serverLog()).length === 0, 'server was contacted');
  const s = await state();
  assert(s.completed[0].outcome === 'mocked' && s.completed[0].status === 503, s.completed[0].outcome);
  await setRules(savedRules);
  return `${took} ms`;
});

await check('Mock one paused request from the editor', async () => {
  await resetLog();
  const p = run('getOrder');
  const [r] = await waitPaused('/api/orders/42');
  await H('decide', { id: r.id, action: 'mock', edits: { mock: { status: 500, headers: [{ name: 'Content-Type', value: 'application/json' }], body: '{"error":"mocked"}' } } });
  const res = await p;
  assert(res.status === 500 && res.body === '{"error":"mocked"}', JSON.stringify(res));
  assert((await arrivals('/api/orders/42')).length === 0, 'server contacted');
});

await check('Saved history is opt-in, redacted, and deleted when turned off', async () => {
  let stored = await sw.evaluate(() => chrome.storage.local.get('history'));
  assert(!stored.history, 'nothing saved while off');
  await setSettings({ keepHistory: true });
  const p = run('updateUser');
  const [r] = await waitPaused('/api/users/7');
  await H('decide', { id: r.id, action: 'original' });
  await p;
  await sleep(500);
  stored = await sw.evaluate(() => chrome.storage.local.get('history'));
  assert(stored.history?.length === 1, `saved ${stored.history?.length}`);
  const txt = JSON.stringify(stored.history);
  assert(!txt.includes('hunter2') && !txt.includes('admin-token'), 'history must be redacted');
  assert((await H('getHistory')).length === 1, 'workspace reads it');
  await setSettings({ keepHistory: false });
  await sleep(300);
  stored = await sw.evaluate(() => chrome.storage.local.get('history'));
  assert(!stored.history, 'history should be deleted when turned off');
});

await check('Settings page: privacy statement, advanced headers switch, rules export and workspace shortcut', async () => {
  const sp = await ctx.newPage();
  await sp.setViewportSize({ width: 1200, height: 900 });
  await sp.goto(`chrome-extension://${extId}/settings.html`);
  await sp.waitForSelector('#privacy .promise');
  const text = await sp.textContent('#privacy');
  assert(/collects nothing/i.test(text) && /sends nothing to its developer or to third parties/i.test(text), 'privacy statement');
  const was = !!(await state()).settings.advancedHeaders;
  await sp.click('button[aria-label="Advanced header editing"]');
  await sleep(200);
  assert((await state()).settings.advancedHeaders === !was, 'switch saved');
  assert(!Object.values((await state()).findings).some((x) => x.check === 'cors-null-origin'), 'redirect hops to other origins must not be credited to the API');
  await sp.click('button[aria-label="Advanced header editing"]');
  const [dl] = await Promise.all([sp.waitForEvent('download'), sp.click('text=Export rules')]);
  const file = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
  assert(file.pawse === 1 && file.kind === 'rules' && file.rules.length >= 1 && !('id' in file.rules[0]), JSON.stringify(file).slice(0, 200));
  if (SHOTS) await sp.screenshot({ path: `${SHOTS}/12-settings.png`, fullPage: true });
  const [ws] = await Promise.all([ctx.waitForEvent('page'), sp.click('#openWorkspace')]);
  await ws.waitForLoadState();
  assert(ws.url().endsWith('/workspace.html'), ws.url());
  await ws.setViewportSize({ width: 1300, height: 860 });
  await ws.waitForSelector('.ptable');
  if (SHOTS) {
    await ws.screenshot({ path: `${SHOTS}/13-workspace-apis.png` });
    await ws.click('#wt-findings');
    await ws.screenshot({ path: `${SHOTS}/14-workspace-findings.png` });
    await ws.click('#wt-history');
    await sleep(200);
    await ws.screenshot({ path: `${SHOTS}/15-workspace-history.png` });
  }
  await ws.close();
  await sp.close();
  return `${file.rules.length} rules exported`;
});

await check('Rules import from a file through the settings page', async () => {
  const before = (await state()).rules.length;
  const sp = await ctx.newPage();
  await sp.goto(`chrome-extension://${extId}/settings.html#rules`);
  await sp.waitForSelector('#rules');
  const tmp = path.join(os.tmpdir(), 'pawse-import.json');
  fs.writeFileSync(tmp, JSON.stringify({ pawse: 1, kind: 'rules', rules: [
    { name: 'Imported', appOrigin: APP, apiOrigin: 'http://127.0.0.1:4999', method: 'GET', path: '/v2/**' },
    { name: 'Broken', appOrigin: 'javascript:alert(1)', apiOrigin: API, method: 'GET', path: '/' },
  ] }));
  const [chooser] = await Promise.all([sp.waitForEvent('filechooser'), sp.click('text=Import rules…')]);
  await chooser.setFiles(tmp);
  await sp.waitForSelector('#importDialog[open]');
  const dialogText = await sp.textContent('#importDialog');
  assert(/1 valid rule/.test(dialogText) && /1 item skipped/.test(dialogText), dialogText);
  if (SHOTS) await sp.screenshot({ path: `${SHOTS}/16-import.png` });
  await sp.click('#importDialog button:text-is("Import")');
  await sleep(300);
  const rules = (await state()).rules;
  assert(rules.length === before + 1 && rules.some((r) => r.name === 'Imported' && r.apiOrigin === 'http://127.0.0.1:4999'), JSON.stringify(rules.map((r) => r.name)));
  await sp.close();
});


// ---------- Phase 3/4: tamper rules, multipart ----------
await check('Tamper rule rewrites a request automatically with no pause', async () => {
  savedRules = await baseRules();
  await setRules([{ id: 'tamp', name: 'Force admin role', enabled: true, appOrigin: APP, apiOrigin: API, method: 'POST', path: '/api/orders', mode: 'tamper',
    tamper: { actions: [
      { op: 'remove-header', where: 'request', name: 'Authorization' },
      { op: 'set-header', where: 'request', name: 'X-Role', value: 'admin' },
      { op: 'set-json', where: 'request', name: '$.qty', value: '-5' },
    ], delayMs: 0 } }, ...savedRules]);
  await resetLog();
  const res = await run('createOrder');
  await sleep(200);
  assert((await state()).paused.length === 0, 'tamper must not pause');
  const g = (await arrivals('/api/orders'))[0];
  assert(!g.headers.authorization, 'Authorization should be stripped');
  assert(g.headers['x-role'] === 'admin', 'X-Role added');
  assert(JSON.parse(g.body).qty === -5, `body not tampered: ${g.body}`);
  assert(res.status === 401, `page saw ${res.status}`);
  const snap = (await state()).completed[0];
  assert(snap.outcome === 'forwarded-edited' && snap.auto, 'recorded as an automatic edit');
  await setRules(savedRules);
  return 'auth stripped, role forced, qty set to -5';
});

await check('Tamper rule can also rewrite the response status', async () => {
  savedRules = await baseRules();
  await setRules([{ id: 'tr', name: 'Force 500 on orders', enabled: true, appOrigin: APP, apiOrigin: API, method: 'GET', path: '/api/orders/:id', mode: 'tamper',
    tamper: { actions: [{ op: 'set-status', where: 'response', name: '', value: '503' }, { op: 'set-json', where: 'response', name: '$.status', value: '"down"' }] } }, ...savedRules]);
  await resetLog();
  const res = await run('getOrder');
  assert(res.status === 503, `page saw ${res.status}`);
  assert(JSON.parse(res.body).status === 'down', res.body);
  assert((await arrivals('/api/orders/42')).length === 1, 'the API was still called');
  await setRules(savedRules);
});

await check('Multipart pauses for header editing when the setting is on; body stays read-only', async () => {
  await setSettings({ pauseMultipart: true });
  await resetLog();
  const p = run('upload');
  const [r] = await waitPaused('/api/upload');
  assert(r.multipart && r.bodyReadOnly, `expected read-only multipart: ${JSON.stringify({ m: r.multipart, ro: r.bodyReadOnly })}`);
  const headers = r.headers.concat([{ name: 'X-Scan', value: 'pawse' }]);
  await H('decide', { id: r.id, action: 'forward', edits: { headers, body: 'IGNORED' } });
  await p;
  const g = (await arrivals('/api/upload'))[0];
  assert(g.headers['x-scan'] === 'pawse', 'header edit applied');
  assert(/multipart\/form-data/.test(g.headers['content-type']), 'multipart content-type preserved');
  assert(g.body.includes('a.txt') && g.body.includes('abc'), `original multipart body must be intact: ${g.body.slice(0, 80)}`);
  await setSettings({ pauseMultipart: false });
  await resetLog();
  const res = await run('upload');
  assert(res.status === 200 && (await arrivals('/api/upload')).length === 1, 'multipart passes through when the setting is off');
});



// ---------- Copies and replays that go through the interface ----------
await check('Copy as Postman redacts the headers, body and URL of a paused request', async () => {
  savedRules = await baseRules();
  const p = page.evaluate((api) => fetch(`${api}/api/users/7?access_token=URLSECRET`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin-token' }, body: '{"name":"Ada","password":"hunter2"}' }).then((r) => r.status), API);
  const [r] = await waitPaused('/api/users/7');
  const panel = await ctx.newPage();
  await panel.addInitScript(() => { window.__clip = []; navigator.clipboard.writeText = async (t) => { window.__clip.push(t); }; });
  await panel.goto(`chrome-extension://${extId}/sidepanel.html`);
  await panel.click('text=Copy as Postman');
  const [text] = await panel.evaluate(() => window.__clip);
  await H('decide', { id: r.id, action: 'original' });
  await p;
  await panel.close();
  assert(text.includes('Ada'), 'ordinary fields are kept');
  for (const secret of ['admin-token', 'hunter2', 'URLSECRET']) assert(!text.includes(secret), `leaked ${secret}`);
});

await check('Repeater "As sent" replays the original credentials, opened from the side panel', async () => {
  const p = page.evaluate((api) => fetch(`${api}/api/orders`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer viewer-token' }, body: '{"sku":"UI","password":"pw1"}' }).then((r) => r.status), API);
  const [r] = await waitPaused('/api/orders');
  await H('decide', { id: r.id, action: 'original' });
  assert(await p === 403, 'viewer is denied');
  await sleep(400);
  const stored = await sw.evaluate(async () => JSON.stringify([await chrome.storage.session.get(null), await chrome.storage.local.get(null)]));
  assert(!stored.includes('viewer-token') && !stored.includes('pw1'), 'originals must stay in memory');
  assert(!JSON.stringify(await state()).includes('viewer-token'), 'originals must not be broadcast');
  await resetLog();
  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${extId}/sidepanel.html`);
  await panel.locator('.qrow', { hasText: '/api/orders' }).first().click();
  const [ws] = await Promise.all([ctx.waitForEvent('page'), panel.click('text=Replay in Workspace')]);
  await ws.click('button:text-is("Send")');
  await ws.waitForSelector('.rep-card');
  const card = await ws.textContent('.rep-head');
  const got = await arrivals('/api/orders');
  await ws.close(); await panel.close();
  assert(card.includes('403'), `replay should match the original: ${card}`);
  assert(got.length === 1 && got[0].headers.authorization === 'Bearer viewer-token' && got[0].body.includes('pw1'), JSON.stringify(got));
});

await check('Cookie identities: a profile replaces the page session, with no false IDOR', async () => {
  await H('findingsClear');
  await sw.evaluate(() => chrome.storage.local.set({ profiles: [
    { id: 'cb', name: 'Cookie B', headers: [{ name: 'Cookie', value: 'pawse_session=user-b' }], expectForbidden: true, createdAt: 1 },
    { id: 'tb', name: 'Token B', headers: [{ name: 'Authorization', value: 'Bearer PROFILESECRET' }], expectForbidden: true, createdAt: 1 },
    { id: 'ok', name: 'Same user', headers: [{ name: 'Cookie', value: 'pawse_session=cookie-abc123' }], createdAt: 1 },
  ] }));
  await sleep(150);
  await page.evaluate(() => { const f = window.fetch; window.__f = f; window.__seen = []; window.fetch = function (u, i) { window.__seen.push(JSON.stringify(i || {})); return f.apply(this, arguments); }; });
  await resetLog();
  const request = { method: 'GET', url: API + '/api/me', headers: [], body: null };
  const out = await H('replayAll', { request, profileIds: [null, 'cb', 'tb', 'ok'] });
  const seen = await page.evaluate(() => { window.fetch = window.__f; return window.__seen.join(); });
  assert(out.map((r) => r.status).join() === '200,401,401,200', out.map((r) => r.status).join());
  const got = await arrivals('/api/me');
  assert(got[1].headers.cookie === 'pawse_session=user-b', `cookie sent: ${got[1].headers.cookie}`);
  assert(!got[2].headers.cookie && got[2].headers.authorization === 'Bearer PROFILESECRET', JSON.stringify(got[2].headers));
  assert(!Object.values((await state()).findings).some((f) => /IDOR/.test(f.title)), 'false IDOR finding');
  assert(seen.includes('Pawse') && !seen.includes('PROFILESECRET') && !seen.includes('user-b'), 'page scripts must not see profile values');
  const carried = await H('replay', { request: { method: 'GET', url: API + '/api/orders/42', headers: [{ name: 'X-API-Key', value: 'k' }], body: null }, profileId: 'cb' });
  assert(carried.inconclusive && /X-API-Key/.test(carried.note), 'a carried credential is inconclusive');
  assert(!Object.values((await state()).findings).some((f) => /IDOR/.test(f.title)), 'inconclusive must not raise a finding');
  await sw.evaluate(() => chrome.storage.local.remove('profiles'));
});

await check('Scanner does not report an auth bypass on a protected cookie API', async () => {
  await H('findingsClear');
  await sw.evaluate(() => chrome.storage.local.set({ scan: { delayMs: 0, maxRequests: 50, checks: { 'auth-bypass': true } } }));
  await sleep(150);
  await resetLog();
  await H('runScan', { targets: [{ method: 'GET', url: API + '/api/me', headers: [{ name: 'Cookie', value: 'pawse_session=cookie-abc123' }], body: null }], checks: ['auth-bypass'] });
  const got = await arrivals('/api/me');
  assert(got.length === 2 && got[0].headers.cookie && !got[1].headers.cookie, JSON.stringify(got.map((g) => g.headers.cookie)));
  assert(!Object.values((await state()).findings).some((f) => f.check === 'auth-removed-accepted'), 'false auth bypass');
  await sw.evaluate(() => chrome.storage.local.remove('scan'));
});

await check('Redacted placeholders are never sent, and a made-up replay marker does not skip pausing', async () => {
  await resetLog();
  let error = '';
  try { await H('replay', { request: { method: 'GET', url: API + '/api/orders/42', headers: [{ name: 'Authorization', value: 'Bearer [redacted, 12 chars]' }], body: null } }); } catch (e) { error = e.message; }
  assert(/no longer has the original values/.test(error), error || 'replay should refuse');
  assert((await arrivals()).length === 0, 'nothing should be sent');
  const p = page.evaluate((api) => fetch(`${api}/api/search?m=1`, { headers: { 'X-Pawse-Replay': 'fake' } }).then((r) => r.status), API);
  const [held] = await waitPaused('/api/search');
  await H('decide', { id: held.id, action: 'original' });
  await p;
});

// ---------- Phase 5: replay, replay-as, screenshots, OpenAPI, rearm ----------
await check('Replay resends a request from the page and returns the response', async () => {
  savedRules = await baseRules();
  await resetLog();
  const res = await H('replay', { request: { method: 'GET', url: API + '/api/orders/42', headers: [{ name: 'Authorization', value: 'Bearer admin-token' }], body: null } });
  assert(res.ok && res.status === 200, JSON.stringify(res));
  assert(JSON.parse(res.body).id === 42, res.body);
  const got = await arrivals('/api/orders/42');
  assert(got.length === 1, `replay should reach the server once: ${got.length}`);
  assert(!got[0].headers['x-pawse-replay'] === false || got[0].headers['x-pawse-replay'], 'marker header present on the wire');
  return `status ${res.status}, ${res.ms} ms`;
});

await check('Replay as an auth profile swaps credentials; forbidden profile getting 2xx is flagged (IDOR)', async () => {
  await sw.evaluate(() => chrome.storage.local.set({ profiles: [
    { id: 'viewer', name: 'Viewer', headers: [{ name: 'Authorization', value: 'Bearer viewer-token' }], expectForbidden: true, createdAt: 1 },
  ] }));
  await sleep(150);
  // /api/orders POST returns 403 for viewer-token: a correct denial, so no finding.
  const denied = await H('replay', { request: { method: 'POST', url: API + '/api/orders', headers: [{ name: 'Content-Type', value: 'application/json' }, { name: 'Authorization', value: 'Bearer admin-token' }], body: '{"sku":"X","qty":1}' }, profileId: 'viewer' });
  assert(denied.status === 403, `expected 403 for viewer: ${denied.status}`);
  // /api/orders/42 GET has no auth check: a forbidden profile still gets 200 -> IDOR finding.
  const leak = await H('replay', { request: { method: 'GET', url: API + '/api/orders/42', headers: [{ name: 'Authorization', value: 'Bearer admin-token' }], body: null }, profileId: 'viewer' });
  assert(leak.status === 200 && leak.label === 'Viewer', JSON.stringify(leak));
  await sleep(200);
  const f = Object.values((await state()).findings).find((x) => x.title && x.title.includes('IDOR'));
  assert(f && f.severity === 'high', 'IDOR finding expected');
  // profile values must not appear in broadcast state
  const st = await state();
  assert(!JSON.stringify(st.profiles).includes('viewer-token'), 'profile secret leaked into state');
  assert(st.profiles[0].headers[0].hasValue === true, 'profile headers masked with hasValue');
  await sw.evaluate(() => chrome.storage.local.remove('profiles'));
  return 'denial clean, IDOR flagged, secrets masked';
});

await check('replayAll runs a request under several profiles', async () => {
  await sw.evaluate(() => chrome.storage.local.set({ profiles: [{ id: 'a', name: 'Admin', headers: [{ name: 'Authorization', value: 'Bearer admin-token' }], createdAt: 1 }] }));
  await sleep(150);
  const out = await H('replayAll', { request: { method: 'GET', url: API + '/api/orders/42', headers: [], body: null }, profileIds: [null, 'a'] });
  assert(out.length === 2 && out[0].label === 'As sent' && out[1].label === 'Admin', JSON.stringify(out.map((x) => x.label)));
  await sw.evaluate(() => chrome.storage.local.remove('profiles'));
});

await check('Capture screenshot returns a PNG data URL', async () => {
  const r = await H('captureScreenshot', {});
  assert(typeof r.dataUrl === 'string' && r.dataUrl.startsWith('data:image/png;base64,') && r.dataUrl.length > 1000, 'no screenshot');
});

await check('OpenAPI import seeds the index and coverage counts it', async () => {
  const spec = { endpoints: [
    { key: `GET ${API}/api/orders/{id}`, method: 'GET', apiOrigin: API, appOrigin: APP, pathTemplate: '/api/orders/{id}', samplePath: '/api/orders/1', summary: 'Get order', tags: ['orders'] },
    { key: `GET ${API}/api/widgets`, method: 'GET', apiOrigin: API, appOrigin: APP, pathTemplate: '/api/widgets', samplePath: '/api/widgets', summary: '', tags: [] },
  ] };
  const r = await H('specImport', spec);
  assert(r.added >= 1, `added ${r.added}`);
  const idx = (await state()).index;
  assert(idx[`GET ${API}/api/widgets`]?.fromSpec === true, 'spec endpoint not added');
  // the existing /api/orders/{id} we already tested should now also be marked fromSpec
  assert(idx[`GET ${API}/api/orders/{id}`]?.fromSpec === true, 'existing endpoint not marked from spec');
});

await check('Stay armed on same-origin reload when the setting is on', async () => {
  await setSettings({ rearmOnReload: true });
  await H('arm', { tabId });
  assert((await state()).armed, 'armed');
  await page.reload();
  await sleep(600);
  assert((await state()).armed, 'should still be armed after a same-origin reload');
  // a cross-origin navigation still disarms
  await page.goto('http://127.0.0.1:4300/landing').catch(() => {});
  await sleep(400);
  assert(!(await state()).armed, 'cross-origin navigation should disarm');
  await setSettings({ rearmOnReload: false });
  await page.goto(APP);
  await sleep(200);
});



// ---------- Phase 6: match-replace, redirect, scanner ----------
await check('Re-arm for transform & scanner tests', async () => {
  await page.goto(APP);
  await sleep(150);
  await H('arm', { tabId });
  assert((await state()).armed, 'should be armed');
});

await check('Request match-replace rewrites the body automatically (no pause)', async () => {
  savedRules = await baseRules();
  await sw.evaluate((api) => chrome.storage.local.set({ matchReplace: [{ id: 'm1', enabled: true, name: 'swap sku', target: 'req-body', find: 'PAW-1', replace: 'HACKED', regex: false, apiOrigin: api }] }), API);
  await sleep(200);
  await resetLog();
  const res = await run('createOrder');
  await sleep(200);
  assert((await state()).paused.length === 0, 'match-replace must not pause');
  const g = (await arrivals('/api/orders'))[0];
  assert(g && JSON.parse(g.body).sku === 'HACKED', `body not replaced: ${g && g.body}`);
  await sw.evaluate(() => chrome.storage.local.remove('matchReplace'));
  await sleep(150);
});

await check('Response match-replace rewrites the response the app receives', async () => {
  // Without this, the pause rule holds the request until the 120-second release.
  await setRules(savedRules.map((r) => ({ ...r, enabled: false })));
  await sw.evaluate((api) => chrome.storage.local.set({ matchReplace: [{ id: 'm2', enabled: true, name: 'open->closed', target: 'resp-body', find: 'open', replace: 'closed', regex: false, apiOrigin: api }] }), API);
  await sleep(200);
  const res = await run('getOrder');
  assert(res.status === 200 && JSON.parse(res.body).status === 'closed', `response not replaced: ${res.body}`);
  await sw.evaluate(() => chrome.storage.local.remove('matchReplace'));
  await setRules(savedRules);
});

await check('Redirect rule sends a request to another path automatically', async () => {
  await sw.evaluate((api) => chrome.storage.local.set({ redirects: [{ id: 'r1', enabled: true, name: 'orders->search', from: '/api/orders/42', to: '/api/search?q=redirected', regex: false, apiOrigin: api }] }), API);
  await sleep(200);
  await resetLog();
  const res = await run('getOrder');
  await sleep(150);
  const got = await arrivals();
  assert(got.some((e) => e.path.startsWith('/api/search')), `not redirected: ${got.map((e) => e.path)}`);
  assert(JSON.parse(res.body).query?.q === 'redirected', `page didn't get redirected response: ${res.body}`);
  await sw.evaluate(() => chrome.storage.local.remove('redirects'));
  await sleep(150);
});

await check('Active scanner finds an auth bypass and records progress', async () => {
  await sw.evaluate(() => chrome.storage.local.set({ scan: { aggressive: false, delayMs: 0, maxRequests: 200, checks: { 'auth-bypass': true, 'security-headers': true, 'idor-id-fuzz': true } } }));
  await sleep(150);
  // /api/orders/42 GET has no auth check: dropping Authorization still returns 200 -> finding.
  const target = { method: 'GET', url: API + '/api/orders/42', headers: [{ name: 'Authorization', value: 'Bearer admin-token' }], body: null };
  const summary = await H('runScan', { targets: [target], checks: ['auth-bypass', 'security-headers', 'idor-id-fuzz'] });
  assert(summary.requests > 0, 'scanner made no requests');
  const findings = Object.values((await state()).findings);
  assert(findings.some((f) => f.check === 'auth-removed-accepted'), 'no auth-bypass finding');
  const st = (await state()).scanState;
  assert(st && !st.running && st.done > 0, `scan state wrong: ${JSON.stringify(st)}`);
  return `${summary.requests} requests, ${summary.findings} findings`;
});

await check('Scanner respects the enabled-check toggles and the request cap', async () => {
  await sw.evaluate(() => chrome.storage.local.set({ scan: { aggressive: false, delayMs: 0, maxRequests: 2, checks: { 'auth-bypass': true } } }));
  await sleep(150);
  const target = { method: 'GET', url: API + '/api/orders/42', headers: [{ name: 'Authorization', value: 'Bearer admin-token' }], body: null };
  // injection-body is aggressive and disabled -> no probes even if requested
  const summary = await H('runScan', { targets: [target], checks: ['auth-bypass', 'injection-body'] });
  assert(summary.requests <= 2, `cap not respected: ${summary.requests}`);
});


// ---------- UI screenshots of the real side panel ----------
if (SHOTS) {
  const p = run('createOrder');
  await waitPaused('/api/orders');
  const panel = await ctx.newPage();
  await panel.setViewportSize({ width: 400, height: 900 });
  await panel.goto(`chrome-extension://${extId}/sidepanel.html`);
  await panel.waitForSelector('.qrow.paused');
  await panel.screenshot({ path: `${SHOTS}/1-body.png` });
  await panel.click('#sub-headers');
  await panel.click('button[aria-label="Remove Authorization"]');
  await panel.click('#sub-body');
  const ta = panel.locator('.body-editor');
  await ta.fill('{"sku":"PAW-1","qty":-1,"note":"hello"}');
  await panel.click('#sub-changes');
  await panel.screenshot({ path: `${SHOTS}/2-changes.png` });
  await panel.click('#fwdBtn');
  await p;
  await sleep(400);
  await panel.screenshot({ path: `${SHOTS}/3-completed.png` });
  await panel.click('text=Copy report');
  await panel.fill('#exExpected', 'API returns 401 and no order is created');
  await panel.screenshot({ path: `${SHOTS}/4-export-jira.png` });
  await panel.click('text=Slack');
  await panel.screenshot({ path: `${SHOTS}/5-export-slack.png` });
  await panel.click('button[value="close"]');
  await panel.click('#tab-index');
  await panel.click('.iexpand >> nth=0');
  await panel.screenshot({ path: `${SHOTS}/6-index.png`, fullPage: true });
  await panel.click('#tab-rules');
  await panel.click('#view-rules button:text-is("Edit") >> nth=0');
  await panel.screenshot({ path: `${SHOTS}/7-rules.png`, fullPage: true });
  await panel.emulateMedia({ colorScheme: 'dark' });
  await panel.click('#tab-intercept');
  await panel.screenshot({ path: `${SHOTS}/8-dark.png` });
}

await check('Top-level navigation disarms the tab', async () => {
  await page.reload();
  await sleep(500);
  const s = await state();
  assert(!s.armed, 'still armed');
});

await check('Only the user-started replay sends requests; no other network calls or remote URLs', async () => {
  const callers = ['background.js', 'sidepanel.js', 'settings.js', 'workspace.js'].filter((f) => /self\[\\?['"]fetch/.test(fs.readFileSync(path.join(EXT, f), 'utf8')));
  assert(callers.join() === 'background.js', `replay callers: ${callers}`);
  const files = ['background.js', 'sidepanel.js', 'settings.js', 'workspace.js', ...fs.readdirSync(path.join(EXT, 'lib')).map((f) => `lib/${f}`)];
  const offenders = files.filter((f) => /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource/.test(fs.readFileSync(path.join(EXT, f), 'utf8')));
  assert(!offenders.length, offenders.join(', '));
  for (const f of ['sidepanel.html', 'settings.html', 'workspace.html']) {
    const html = fs.readFileSync(path.join(EXT, f), 'utf8');
    assert(!/https?:\/\//.test(html), `remote URL in ${f}`);
  }
});

await ctx.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
fs.writeFileSync('tests/e2e-results.json', JSON.stringify(results, null, 2));
process.exit(failed.length ? 1 : 0);
