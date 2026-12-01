// Pawse service worker. Owns the Chrome debugger session for one armed tab, pauses matching
// requests with the DevTools Protocol Fetch domain, and applies one decision per paused request.
// Nothing here makes network calls of its own.
import { ruleMatches, safeOrigin, templatePath, endpointKey, compilePath } from './lib/match.js';
import { headersToList, getHeader, sameHeaders, isTextualContentType, redactHeaders, redactBody } from './lib/headers.js';
import { headerChanges, bodyChanges } from './lib/diff.js';

const PROTOCOL = '1.3';
const MAX_COMPLETED = 25;
const MAX_NOTICES = 15;
const MAX_INDEX = 1000;
const DEFAULT_SETTINGS = { timeoutSec: 120, blockOutOfScopeRedirects: true };

const S = {
  rules: [],
  settings: { ...DEFAULT_SETTINGS },
  index: {},
  interceptOn: true,
  armed: null, // { tabId, origin, since }
  paused: new Map(), // Fetch requestId -> record (bodies and headers live only here, in memory)
  completed: [], // redacted snapshots, newest first; mirrored to chrome.storage.session (memory only)
  notices: [],
  misses: [], // API calls from the armed tab that nearly matched a rule, with the reason they didn't
  watch: new Map(), // networkId -> snapshot id, for redirect hops of edited requests
  byNetwork: new Map(), // networkId -> snapshot, waiting for a response status
  hopEdits: new Map(), // networkId -> edits of the previous hop, offered (never auto-applied) on a redirect hop
  timers: new Map(),
  ports: new Set(),
};

// ---------- Startup ----------
const ready = (async () => {
  const local = await chrome.storage.local.get(['rules', 'settings', 'index', 'interceptOn']);
  S.rules = local.rules || [];
  S.settings = { ...DEFAULT_SETTINGS, ...(local.settings || {}) };
  S.index = local.index || {};
  S.interceptOn = local.interceptOn !== false;
  const sess = await chrome.storage.session.get(['completed', 'armedTabId']);
  S.completed = sess.completed || [];
  // A service worker restart drops in-memory state. Release any session it left behind.
  if (sess.armedTabId != null) {
    try { await chrome.debugger.detach({ tabId: sess.armedTabId }); } catch { /* already gone */ }
    await chrome.storage.session.remove('armedTabId');
  }
  await updateBadge();
})();

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});
chrome.runtime.onStartup.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  let repattern = false;
  if (changes.rules) { S.rules = changes.rules.newValue || []; S.misses = []; repattern = true; }
  if (changes.settings) S.settings = { ...DEFAULT_SETTINGS, ...(changes.settings.newValue || {}) };
  if (repattern) applyPatterns().then(broadcast);
  else broadcast();
});

// ---------- Helpers ----------
const send = (method, params = {}) => {
  if (!S.armed) return Promise.reject(new Error('Not armed'));
  return chrome.debugger.sendCommand({ tabId: S.armed.tabId }, method, params);
};

function b64utf8(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function decodeEntries(entries) {
  const chunks = entries.map((e) => (e.bytes ? Uint8Array.from(atob(e.bytes), (c) => c.charCodeAt(0)) : null));
  if (chunks.some((c) => c === null)) return { ok: false, reason: 'streamed body' };
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const all = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.length; }
  try { return { ok: true, text: new TextDecoder('utf-8', { fatal: true }).decode(all) }; } catch { return { ok: false, reason: 'binary body' }; }
}

function rulesForApp(origin) {
  return S.rules.filter((r) => r.enabled && r.appOrigin === origin);
}

function activeApiOrigins() {
  if (!S.armed) return [];
  return [...new Set(rulesForApp(S.armed.origin).map((r) => r.apiOrigin))];
}

function notice(n) {
  S.notices.unshift({ at: Date.now(), ...n });
  S.notices.length = Math.min(S.notices.length, MAX_NOTICES);
}

let persistTimer = null;
function persistSoon() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    chrome.storage.local.set({ index: S.index });
    chrome.storage.session.set({ completed: S.completed });
  }, 250);
}

// ---------- Fetch patterns ----------
let patternChain = Promise.resolve();
function applyPatterns() {
  patternChain = patternChain.then(async () => {
    if (!S.armed) return;
    const patterns = [];
    if (S.interceptOn) for (const o of activeApiOrigins()) patterns.push({ urlPattern: `${o}/*`, requestStage: 'Request' });
    // While an edited request may still redirect, watch every hop so out-of-scope ones can be blocked.
    if (S.watch.size) patterns.push({ urlPattern: '*', requestStage: 'Request' });
    try {
      if (patterns.length) await send('Fetch.enable', { patterns });
      else await send('Fetch.disable');
    } catch { /* detached */ }
  });
  return patternChain;
}

// ---------- Index ----------
function touchIndex(rec) {
  const now = Date.now();
  let e = S.index[rec.endpointKey];
  if (!e) {
    e = S.index[rec.endpointKey] = {
      key: rec.endpointKey, method: rec.method, apiOrigin: rec.apiOrigin, appOrigin: rec.appOrigin,
      pathTemplate: rec.pathTemplate, samplePath: rec.path, intercept: true, starred: false, notes: '',
      firstSeen: now, lastSeen: now, lastTested: null, tests: 0,
      outcomes: {}, lastOutcome: null, lastStatus: null,
    };
    const keys = Object.keys(S.index);
    if (keys.length > MAX_INDEX) {
      const evict = keys.map((k) => S.index[k]).filter((x) => !x.starred).sort((a, b) => a.lastSeen - b.lastSeen)[0];
      if (evict) delete S.index[evict.key];
    }
  }
  e.lastSeen = now;
  e.samplePath = rec.path;
  e.appOrigin = rec.appOrigin;
  persistSoon();
  return e;
}

function recordOutcome(snap) {
  const e = S.index[snap.endpointKey];
  if (!e) return;
  if (['forwarded-edited', 'forwarded-original', 'dropped', 'timeout'].includes(snap.outcome)) {
    e.tests += 1;
    e.lastTested = snap.decidedAt;
  }
  e.outcomes[snap.outcome] = (e.outcomes[snap.outcome] || 0) + 1;
  e.lastOutcome = snap.outcome;
  persistSoon();
}

// ---------- Arm / disarm ----------
async function getTabTarget(tabId) {
  const targets = await chrome.debugger.getTargets();
  return targets.find((t) => t.tabId === tabId && t.type === 'page') || null;
}

async function peek(tabId) {
  const t = await getTabTarget(tabId);
  const origin = t ? safeOrigin(t.url) : null;
  const matching = origin ? rulesForApp(origin).map((r) => r.name) : [];
  return { tabId, url: t?.url || '', origin, title: t?.title || '', matchingRules: matching, attachedElsewhere: !!(t && t.attached && S.armed?.tabId !== tabId) };
}

async function arm(tabId) {
  await ready;
  if (S.armed) await disarm('rearm');
  const t = await getTabTarget(tabId);
  const origin = t ? safeOrigin(t.url) : null;
  if (!origin) throw new Error('Open your test app over http or https in this tab, then arm it. Chrome pages and the Web Store can’t be armed.');
  try {
    await chrome.debugger.attach({ tabId }, PROTOCOL);
  } catch (e) {
    throw new Error(/attached/i.test(e.message) ? 'Another debugger is attached to this tab. Close it and try again.' : `Chrome refused to arm this tab: ${e.message}`);
  }
  S.armed = { tabId, origin, since: Date.now() };
  await chrome.storage.session.set({ armedTabId: tabId });
  try {
    await send('Page.enable');
    await send('Network.enable', { maxTotalBufferSize: 0, maxResourceBufferSize: 0 });
  } catch { /* status capture is best effort */ }
  await applyPatterns();
  if (!activeApiOrigins().length) notice({ kind: 'info', text: `No enabled rule has ${origin} as its app origin, so nothing will pause yet.` });
  broadcast();
  return S.armed;
}

function snapshotOf(rec, outcome, sentHeaders, sentBody) {
  const ct = rec.contentType;
  return {
    id: rec.id, networkId: rec.networkId, method: rec.method, url: rec.url, apiOrigin: rec.apiOrigin,
    appOrigin: rec.appOrigin, pathTemplate: rec.pathTemplate, endpointKey: rec.endpointKey,
    ruleName: rec.ruleName, contentType: ct, isRedirectHop: rec.isRedirectHop,
    pausedAt: rec.pausedAt, decidedAt: Date.now(), outcome,
    status: null, statusText: '', error: '', redirectedTo: null, blockedRedirect: null,
    headerChanges: sentHeaders ? headerChanges(rec.headers, sentHeaders).map((h) => (h.sensitive ? { ...h, before: undefined, after: undefined } : h)) : [],
    bodyChanges: sentBody != null && rec.body != null ? bodyChanges(rec.body, sentBody) : [],
    originalHeaders: redactHeaders(rec.headers),
    sentHeaders: sentHeaders ? redactHeaders(sentHeaders) : null,
    originalBody: redactBody(rec.body, ct),
    sentBody: sentBody != null ? redactBody(sentBody, ct) : null,
  };
}

function finish(rec, snap) {
  clearTimeout(S.timers.get(rec.id));
  S.timers.delete(rec.id);
  S.paused.delete(rec.id);
  S.completed.unshift(snap);
  if (S.completed.length > MAX_COMPLETED) S.completed.length = MAX_COMPLETED;
  recordOutcome(snap);
  persistSoon();
}

async function disarm(reason = 'user') {
  if (!S.armed) return;
  const tabId = S.armed.tabId;
  // Controlled shutdown: release every paused request unchanged and discard drafts.
  for (const rec of [...S.paused.values()]) {
    if (rec.state !== 'paused') continue;
    try { await send('Fetch.continueRequest', { requestId: rec.id }); } catch { /* request already gone */ }
    finish(rec, snapshotOf(rec, 'released', null, null));
  }
  try { await send('Fetch.disable'); } catch { /* ignore */ }
  try { await chrome.debugger.detach({ tabId }); } catch { /* ignore */ }
  clearSession();
  const why = { navigation: 'The tab navigated, so Pawse disarmed it.', user: 'Disarmed.', rearm: 'Disarmed the previous tab.', 'intercept-off': 'Disarmed.' }[reason] || 'Disarmed.';
  notice({ kind: 'info', text: why });
  await updateBadge(tabId);
  broadcast();
}

function onUnexpectedDetach(reason) {
  const tabId = S.armed?.tabId;
  for (const rec of [...S.paused.values()]) finish(rec, { ...snapshotOf(rec, 'expired', null, null), error: 'The debugger session ended before a decision.' });
  clearSession();
  const why = reason === 'canceled_by_user'
    ? 'Chrome’s debugging bar was cancelled, so Pawse disarmed. Paused requests were not sent by Pawse.'
    : 'The tab closed or Chrome ended the session, so Pawse disarmed.';
  notice({ kind: 'warn', text: why });
  updateBadge(tabId);
  broadcast();
}

function clearSession() {
  for (const t of S.timers.values()) clearTimeout(t);
  S.timers.clear();
  S.paused.clear();
  S.watch.clear();
  S.byNetwork.clear();
  S.hopEdits.clear();
  S.misses = [];
  S.armed = null;
  chrome.storage.session.remove('armedTabId');
}

chrome.debugger.onDetach.addListener((source, reason) => {
  if (S.armed && source.tabId === S.armed.tabId) onUnexpectedDetach(reason);
});

// ---------- Events from the armed tab ----------
chrome.debugger.onEvent.addListener((source, method, params) => {
  if (!S.armed || source.tabId !== S.armed.tabId) return;
  switch (method) {
    case 'Fetch.requestPaused': onPaused(params).catch((e) => console.warn('Pawse paused handler', e)); break;
    case 'Network.responseReceived': onResponse(params); break;
    case 'Network.loadingFailed': onFailed(params); break;
    case 'Network.requestWillBeSent': if (params.redirectResponse) onRedirect(params); else onSent(params); break;
    case 'Page.frameNavigated': if (!params.frame.parentId) disarm('navigation'); break;
    default: break;
  }
});

function onResponse(p) {
  const snap = S.byNetwork.get(p.requestId);
  if (!snap) return;
  snap.status = p.response.status;
  snap.statusText = p.response.statusText || '';
  const e = S.index[snap.endpointKey];
  if (e) e.lastStatus = snap.status;
  S.byNetwork.delete(p.requestId);
  S.hopEdits.delete(p.requestId);
  unwatch(p.requestId);
  persistSoon();
  broadcast();
}

function onFailed(p) {
  const snap = S.byNetwork.get(p.requestId);
  if (snap && !snap.error) snap.error = p.canceled ? 'Cancelled' : p.blockedReason ? `Blocked (${p.blockedReason})` : p.errorText || 'Failed';
  S.byNetwork.delete(p.requestId);
  S.hopEdits.delete(p.requestId);
  unwatch(p.requestId);
  persistSoon();
  broadcast();
}

// Explains near misses: an API call from the armed tab that fits a rule's path but not its
// API origin or method. The usual cause of "nothing pauses" is an origin typo, such as the wrong port.
function onSent(p) {
  if (!S.armed || !S.interceptOn) return;
  if (p.type !== 'XHR' && p.type !== 'Fetch') return;
  const { url, method } = p.request;
  if (method === 'OPTIONS') return;
  const origin = safeOrigin(url);
  if (!origin) return;
  const rules = rulesForApp(S.armed.origin);
  if (!rules.length || rules.some((r) => ruleMatches(r, S.armed.origin, method, url))) return;
  const path = new URL(url).pathname;
  for (const r of rules) {
    if (!compilePath(r.path).test(path)) continue;
    let reason = null;
    let fix = null;
    if (origin !== r.apiOrigin) {
      reason = `Its API origin is ${origin}, but the rule ${r.name} expects ${r.apiOrigin}.`;
      fix = { apiOrigin: origin };
    } else if (r.method !== 'ANY' && r.method !== method) {
      reason = `It’s a ${method} request, but the rule ${r.name} only pauses ${r.method}.`;
      fix = { method: 'ANY' };
    }
    if (!reason) continue;
    const key = `${method} ${origin}${path}`;
    S.misses = [{ key, at: Date.now(), method, url, reason, ruleId: r.id, fix }, ...S.misses.filter((m) => m.key !== key)].slice(0, 6);
    broadcast();
    return;
  }
}

function onRedirect(p) {
  const snap = S.byNetwork.get(p.requestId);
  if (snap) snap.redirectedTo = p.request.url;
}

function unwatch(networkId) {
  if (S.watch.delete(networkId)) applyPatterns();
}

async function onPaused(p) {
  const { requestId, request, networkId } = p;
  const cont = () => send('Fetch.continueRequest', { requestId }).catch(() => {});
  const url = request.url;
  const method = request.method;
  const apiOrigin = safeOrigin(url);
  const watchedSnapId = networkId != null ? S.watch.get(networkId) : undefined;

  if (watchedSnapId !== undefined) {
    // A redirect hop of an edited request. CDP does not carry edited headers to the next hop,
    // so it would leave with the original headers. Block it if it leaves the API origins.
    const inScope = apiOrigin && activeApiOrigins().includes(apiOrigin);
    if (!inScope && S.settings.blockOutOfScopeRedirects) {
      await send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {});
      const snap = S.byNetwork.get(networkId) || S.completed.find((s) => s.id === watchedSnapId);
      if (snap) snap.blockedRedirect = url;
      notice({ kind: 'warn', text: `Blocked a redirect of an edited request to ${apiOrigin || url}, outside your API origins.` });
      S.byNetwork.delete(networkId);
      unwatch(networkId);
      persistSoon();
      broadcast();
      return;
    }
  }

  if (!S.interceptOn || !apiOrigin) return cont();
  // Chrome's Fetch domain also pauses CORS preflights. They belong to the browser, not the app, so they
  // pass through unless a rule names OPTIONS explicitly. The real request is paused right after.
  const preflight = method === 'OPTIONS' && Object.keys(request.headers || {}).some((k) => k.toLowerCase() === 'access-control-request-method');
  const rule = S.rules.find((r) => (!preflight || r.method === 'OPTIONS') && ruleMatches(r, S.armed.origin, method, url));
  if (!rule) return cont();

  const u = new URL(url);
  const pathTemplate = templatePath(u.pathname);
  const key = endpointKey(method, apiOrigin, pathTemplate);
  const headers = headersToList(request.headers);
  const contentType = getHeader(headers, 'content-type');
  const rec = {
    id: requestId, networkId, method, url, apiOrigin, appOrigin: S.armed.origin, path: u.pathname,
    pathTemplate, endpointKey: key, ruleId: rule.id, ruleName: rule.name, headers, contentType,
    hasBody: !!request.hasPostData, body: null, isRedirectHop: watchedSnapId !== undefined || !!p.redirectedRequestId,
    priorEdits: (networkId && S.hopEdits.get(networkId)) || null,
  };
  if (S.index[key]?.intercept === false) { touchIndex(rec); broadcast(); return cont(); }

  let skip = null;
  if (request.hasPostData) {
    if (/multipart\//i.test(contentType)) skip = 'multipart body';
    else if (!isTextualContentType(contentType)) skip = 'binary body';
    else if (request.postDataEntries?.length) {
      const d = decodeEntries(request.postDataEntries);
      if (d.ok) rec.body = d.text; else skip = d.reason;
    } else if (typeof request.postData === 'string') rec.body = request.postData;
    else skip = 'body not available to the debugger (large or streamed)';
  }
  if (skip) {
    notice({ kind: 'skip', text: `Passed through ${method} ${u.pathname} unchanged: ${skip} isn’t supported in this release.` });
    broadcast();
    return cont();
  }

  touchIndex(rec);
  const now = Date.now();
  Object.assign(rec, { pausedAt: now, deadline: now + S.settings.timeoutSec * 1000, state: 'paused', draft: null });
  S.paused.set(requestId, rec);
  S.timers.set(requestId, setTimeout(() => decide(requestId, 'timeout').catch(() => {}), S.settings.timeoutSec * 1000));
  broadcast();
}

// ---------- Decisions ----------
async function decide(id, action, edits = {}) {
  const rec = S.paused.get(id);
  if (!rec || rec.state !== 'paused') throw new Error('This request already has a decision.');
  rec.state = 'submitting';
  clearTimeout(S.timers.get(id));
  broadcast();

  let snap;
  try {
    if (action === 'drop') {
      snap = snapshotOf(rec, 'dropped', null, null);
      await send('Fetch.failRequest', { requestId: id, errorReason: 'Aborted' });
    } else if (action === 'forward') {
      const headers = Array.isArray(edits.headers) ? edits.headers.filter((h) => h.name.trim()) : rec.headers;
      const body = typeof edits.body === 'string' && rec.hasBody ? edits.body : rec.body;
      const bodyChanged = rec.hasBody && body !== rec.body;
      const headersChanged = !sameHeaders(rec.headers, headers);
      const params = { requestId: id };
      if (bodyChanged) params.postData = b64utf8(body);
      // Overrides replace the whole header list, so send every header. Chrome sets Content-Length.
      if (headersChanged) params.headers = headers.filter((h) => h.name.toLowerCase() !== 'content-length').map((h) => ({ name: h.name.trim(), value: h.value }));
      const edited = bodyChanged || headersChanged;
      if (edited && rec.networkId) S.hopEdits.set(rec.networkId, { headerChanges: headerChanges(rec.headers, headers), body: bodyChanged ? body : null });
      snap = snapshotOf(rec, edited ? 'forwarded-edited' : 'forwarded-original', headers, body);
      if (rec.networkId) S.byNetwork.set(rec.networkId, snap);
      if (edited && S.settings.blockOutOfScopeRedirects && rec.networkId) {
        S.watch.set(rec.networkId, snap.id);
        await applyPatterns();
      }
      await send('Fetch.continueRequest', params);
    } else {
      // 'original' and 'timeout' both release the request exactly as the app sent it.
      snap = snapshotOf(rec, action === 'timeout' ? 'timeout' : 'forwarded-original', rec.headers, rec.body);
      if (rec.networkId) S.byNetwork.set(rec.networkId, snap);
      await send('Fetch.continueRequest', { requestId: id });
    }
  } catch (e) {
    snap = { ...snapshotOf(rec, 'expired', null, null), error: `Chrome no longer holds this request (${e.message}).` };
    if (rec.networkId) { S.byNetwork.delete(rec.networkId); unwatch(rec.networkId); }
  }
  finish(rec, snap);
  broadcast();
  return snap;
}

async function setIntercept(on) {
  S.interceptOn = !!on;
  await chrome.storage.local.set({ interceptOn: S.interceptOn });
  if (!S.interceptOn) {
    for (const rec of [...S.paused.values()]) if (rec.state === 'paused') await decide(rec.id, 'original').catch(() => {});
    if (S.paused.size === 0 && S.armed) notice({ kind: 'info', text: 'Intercept is off. Requests pass through; the tab stays armed.' });
  }
  await applyPatterns();
  broadcast();
}

// ---------- Index commands ----------
async function rearmEndpoint(key) {
  const e = S.index[key];
  if (!e) throw new Error('That API is no longer in the index.');
  e.intercept = true;
  let rule = S.rules.find((r) => r.appOrigin === e.appOrigin && r.apiOrigin === e.apiOrigin && r.path === e.pathTemplate && (r.method === e.method || r.method === 'ANY'));
  const rules = [...S.rules];
  if (rule) {
    rule = { ...rule, enabled: true };
    rules[rules.findIndex((r) => r.id === rule.id)] = rule;
  } else {
    rule = { id: crypto.randomUUID(), name: `${e.method} ${e.pathTemplate}`, enabled: true, appOrigin: e.appOrigin, apiOrigin: e.apiOrigin, method: e.method, path: e.pathTemplate, createdAt: Date.now() };
    rules.push(rule);
  }
  await chrome.storage.local.set({ rules });
  persistSoon();
  return { rule, armedHere: S.armed?.origin === e.appOrigin };
}

// ---------- Badge ----------
async function updateBadge(tabIdForClear) {
  try {
    if (tabIdForClear != null && (!S.armed || S.armed.tabId !== tabIdForClear)) await chrome.action.setBadgeText({ tabId: tabIdForClear, text: '' });
    if (!S.armed) return;
    const n = [...S.paused.values()].filter((r) => r.state === 'paused').length;
    const tabId = S.armed.tabId;
    if (n) {
      await chrome.action.setBadgeBackgroundColor({ tabId, color: '#C4362C' });
      await chrome.action.setBadgeText({ tabId, text: String(n) });
    } else {
      await chrome.action.setBadgeBackgroundColor({ tabId, color: S.interceptOn ? '#1F9E78' : '#5B6B7B' });
      await chrome.action.setBadgeText({ tabId, text: S.interceptOn ? 'ON' : 'OFF' });
    }
  } catch { /* tab gone */ }
}

// ---------- Panel messaging ----------
function publicState() {
  return {
    armed: S.armed,
    interceptOn: S.interceptOn,
    paused: [...S.paused.values()].map(({ ...r }) => r),
    completed: S.completed,
    notices: S.notices,
    misses: S.misses,
    rules: S.rules,
    settings: S.settings,
    index: S.index,
    activeApiOrigins: activeApiOrigins(),
  };
}

let bTimer = null;
function broadcast() {
  if (bTimer) return;
  bTimer = setTimeout(() => {
    bTimer = null;
    const msg = { type: 'state', state: publicState() };
    for (const p of S.ports) { try { p.postMessage(msg); } catch { /* closed */ } }
    updateBadge();
  }, 16);
}

const handlers = {
  getState: async () => publicState(),
  peek: async ({ tabId }) => peek(tabId),
  arm: async ({ tabId }) => arm(tabId),
  disarm: async () => disarm('user'),
  setIntercept: async ({ on }) => setIntercept(on),
  decide: async ({ id, action, edits }) => decide(id, action, edits),
  draft: async ({ id, draft }) => { const r = S.paused.get(id); if (r) r.draft = draft; },
  indexUpdate: async ({ key, patch }) => {
    const e = S.index[key];
    if (!e) throw new Error('That API is no longer in the index.');
    for (const k of ['intercept', 'starred', 'notes']) if (k in patch) e[k] = patch[k];
    persistSoon();
    broadcast();
    return e;
  },
  indexDelete: async ({ key }) => { delete S.index[key]; persistSoon(); broadcast(); },
  indexClear: async () => { S.index = {}; persistSoon(); broadcast(); },
  indexRearm: async ({ key }) => rearmEndpoint(key),
  clearHistory: async () => { S.completed = []; S.notices = []; persistSoon(); broadcast(); },
  dismissNotices: async () => { S.notices = []; broadcast(); },
  clearMisses: async () => { S.misses = []; broadcast(); },
};

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'pawse-panel' || port.sender?.id !== chrome.runtime.id) return;
  S.ports.add(port);
  ready.then(() => port.postMessage({ type: 'state', state: publicState() }));
  port.onDisconnect.addListener(() => S.ports.delete(port));
  port.onMessage.addListener(async (msg) => {
    await ready;
    const h = handlers[msg?.cmd];
    if (!h) return;
    try {
      const result = await h(msg);
      port.postMessage({ type: 'reply', rpc: msg.rpc, ok: true, result });
    } catch (e) {
      port.postMessage({ type: 'reply', rpc: msg.rpc, ok: false, error: e.message || String(e) });
    }
  });
});

// Exposed for the automated integration tests in /tests. Same commands the panel uses.
self.pawseTest = { handlers, state: () => publicState(), ready };
