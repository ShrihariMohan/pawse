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

await check('Extension code makes no network calls of its own', async () => {
  const files = ['background.js', 'sidepanel.js', ...fs.readdirSync(path.join(EXT, 'lib')).map((f) => `lib/${f}`)];
  const offenders = files.filter((f) => /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource/.test(fs.readFileSync(path.join(EXT, f), 'utf8')));
  assert(!offenders.length, offenders.join(', '));
  const html = fs.readFileSync(path.join(EXT, 'sidepanel.html'), 'utf8');
  assert(!/https?:\/\//.test(html), 'remote URL in panel HTML');
});

await ctx.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
fs.writeFileSync('tests/e2e-results.json', JSON.stringify(results, null, 2));
process.exit(failed.length ? 1 : 0);
