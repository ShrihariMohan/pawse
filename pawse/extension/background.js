// Pawse service worker. Owns the Chrome debugger session for one armed tab, pauses matching
// requests with the DevTools Protocol Fetch domain, and applies one decision per paused request.
// The only requests Pawse starts are replays (Repeater, fuzzer, scanner), and only when the tester runs them.
import { ruleMatches, safeOrigin, templatePath, endpointKey, compilePath } from './lib/match.js';
import { headersToList, getHeader, sameHeaders, isTextualContentType, redactHeaders, redactBody, hasRedaction, isSensitiveHeader, isSensitiveKey, enforceLockedHeaders, stripResponseFraming, isReadOnlyResponseHeader } from './lib/headers.js';
import { headerChanges, bodyChanges } from './lib/diff.js';
import { outgoingBody, parseQuery, sameQuery, withQuery, queryChanges, statusPhrase, validStatus } from './lib/body.js';
import { headerFindings, cookieFindings, bodyFindings, editFindings, splitSetCookie, findingId } from './lib/checks.js';
import { DEFAULT_SETTINGS, sanitizeSettings, sanitizeMock, sanitizeTamper, sanitizeProfile, sanitizeProfiles, MAX_PROFILES, mergeIndex, MAX_HISTORY, sanitizeScan, DEFAULT_SCAN, sanitizeTransforms, sanitizeRedirect, sanitizeMatchReplace } from './lib/config.js';
import { applyTamper } from './lib/tamper.js';
import { probeRequests, interpret, estimateRequests } from './lib/scan.js';
import { cookieFindings as cookieChecks, bodyFindings as bodyChecks, headerFindings as headerChecks, splitSetCookie as splitSC } from './lib/checks.js';
import { endpointsToIndex } from './lib/openapi.js';

const PROTOCOL = '1.3';
const MAX_COMPLETED = 25;
const MAX_NOTICES = 15;
const MAX_INDEX = 1000;
const MAX_FINDINGS = 500;
const MAX_RESPONSE_BYTES = 2_000_000;

const S = {
  rules: [],
  settings: { ...DEFAULT_SETTINGS },
  index: {},
  interceptOn: true,
  armed: null, // { tabId, origin, since }
  paused: new Map(), // Fetch requestId -> record (bodies and headers live only here, in memory)
  completed: [], // redacted snapshots, newest first; mirrored to chrome.storage.session (memory only)
  raw: new Map(), // replayKey -> the unredacted request, for the Repeater, fuzzer and scanner. Memory only, gone on disarm
  replays: new Map(), // marker -> { origin, headers, applied } for a replay in flight
  notices: [],
  misses: [], // API calls from the armed tab that nearly matched a rule, with the reason they didn't
  watch: new Map(), // networkId -> snapshot id, for redirect hops of edited requests
  byNetwork: new Map(), // networkId -> snapshot, waiting for a response status
  hopEdits: new Map(), // networkId -> edits of the previous hop, offered (never auto-applied) on a redirect hop
  catchNext: new Set(), // networkIds whose response the tester asked to pause ("Forward + catch response")
  netReq: new Map(), // networkId -> { url, method, hasAuth, endpointKey } for in-scope API calls, for passive checks
  fulfilled: new Set(), // networkIds Pawse answered or rewrote; passive checks skip them
  autoTamperResp: new Map(), // networkId -> { ruleId, ruleName } for tamper rules that also edit the response
  originProbe: new Map(), // networkId -> snapshot, for requests sent with an edited Origin
  findings: {}, // passive security findings, metadata only
  profiles: [], // auth profiles (header overrides) for Replay as another identity
  redirects: [], // URL redirect rules (auto-applied)
  matchReplace: [], // find/replace rules on requests/responses (auto-applied)
  scan: { ...DEFAULT_SCAN }, // active-scanner config
  scanState: null, // { running, done, total, findings, cancel }
  history: [], // opt-in saved history (Settings > Save request history), redacted snapshots
  historyRev: 0,
  timers: new Map(),
  ports: new Set(),
};

// ---------- Startup ----------
const ready = (async () => {
  const local = await chrome.storage.local.get(['rules', 'settings', 'index', 'interceptOn', 'findings', 'history', 'profiles', 'redirects', 'matchReplace', 'scan']);
  S.rules = local.rules || [];
  S.settings = sanitizeSettings({ ...DEFAULT_SETTINGS, ...(local.settings || {}) });
  S.index = local.index || {};
  S.findings = local.findings || {};
  S.profiles = sanitizeProfiles(local.profiles || []);
  S.redirects = sanitizeTransforms(local.redirects || [], sanitizeRedirect);
  S.matchReplace = sanitizeTransforms(local.matchReplace || [], sanitizeMatchReplace);
  S.scan = sanitizeScan(local.scan || {});
  S.history = S.settings.keepHistory ? local.history || [] : [];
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
  if (changes.profiles) S.profiles = sanitizeProfiles(changes.profiles.newValue || []);
  if (changes.redirects) { S.redirects = sanitizeTransforms(changes.redirects.newValue || [], sanitizeRedirect); repattern = true; }
  if (changes.matchReplace) { S.matchReplace = sanitizeTransforms(changes.matchReplace.newValue || [], sanitizeMatchReplace); repattern = true; }
  if (changes.scan) S.scan = sanitizeScan(changes.scan.newValue || {});
  if (changes.settings) {
    S.settings = sanitizeSettings({ ...DEFAULT_SETTINGS, ...(changes.settings.newValue || {}) });
    repattern = true;
    // Turning history off deletes what was saved. Settings says so next to the switch.
    if (!S.settings.keepHistory && S.history.length) { S.history = []; S.historyRev++; chrome.storage.local.remove('history'); }
  }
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

function enabledTransforms() {
  return { redirects: S.redirects.filter((r) => r.enabled), mr: S.matchReplace.filter((r) => r.enabled) };
}
// Origins to intercept for auto-transforms. Empty apiOrigin means "any request on the armed tab".
function transformOrigins(kind) {
  const { redirects, mr } = enabledTransforms();
  const req = [...redirects, ...mr.filter((r) => r.target.startsWith('req-'))];
  const resp = mr.filter((r) => r.target.startsWith('resp-'));
  const list = kind === 'response' ? resp : req;
  if (!list.length) return { any: false, origins: [] };
  if (list.some((r) => !r.apiOrigin)) return { any: true, origins: [] };
  return { any: false, origins: [...new Set(list.map((r) => r.apiOrigin))] };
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
    const local = { index: S.index, findings: S.findings };
    if (S.settings.keepHistory) local.history = S.history;
    chrome.storage.local.set(local);
    chrome.storage.session.set({ completed: S.completed });
  }, 250);
}

// ---------- Fetch patterns ----------
let patternChain = Promise.resolve();
function applyPatterns() {
  patternChain = patternChain.then(async () => {
    if (!S.armed) return;
    const patterns = [];
    if (S.interceptOn) {
      const rules = rulesForApp(S.armed.origin);
      for (const o of activeApiOrigins()) {
        patterns.push({ urlPattern: `${o}/*`, requestStage: 'Request' });
        if (rules.some((r) => r.apiOrigin === o && r.mode === 'pause' && (r.stage === 'response' || r.stage === 'both'))) {
          patterns.push({ urlPattern: `${o}/*`, requestStage: 'Response' });
        }
      }
      // Auto-transforms (redirects / match-replace) need their requests intercepted too.
      const tReq = transformOrigins('request');
      if (tReq.any) patterns.push({ urlPattern: '*', requestStage: 'Request' });
      else for (const o of tReq.origins) patterns.push({ urlPattern: `${o}/*`, requestStage: 'Request' });
      const tResp = transformOrigins('response');
      if (tResp.any) patterns.push({ urlPattern: '*', requestStage: 'Response' });
      else for (const o of tResp.origins) patterns.push({ urlPattern: `${o}/*`, requestStage: 'Response' });
    }
    // While an edited request may still redirect, watch every hop so out-of-scope ones can be blocked.
    // A replay's credentials are added here, so every replay must pass through Pawse.
    if (S.watch.size || S.replays.size) patterns.push({ urlPattern: '*', requestStage: 'Request' });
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
  if (['forwarded-edited', 'forwarded-original', 'dropped', 'timeout', 'response-edited', 'response-original', 'mocked'].includes(snap.outcome)) {
    e.tests += 1;
    e.lastTested = snap.decidedAt;
  }
  e.outcomes[snap.outcome] = (e.outcomes[snap.outcome] || 0) + 1;
  e.lastOutcome = snap.outcome;
  persistSoon();
}

// ---------- Passive findings ----------
function addFindings(list, ctx) {
  if (!list.length) return;
  const now = Date.now();
  for (const f of list) {
    const id = findingId(f, ctx.endpointKey);
    const cur = S.findings[id];
    if (cur) { cur.count += 1; cur.lastSeen = now; cur.detail = f.detail; cur.samplePath = ctx.path; continue; }
    S.findings[id] = {
      id, ...f, endpointKey: ctx.endpointKey, method: ctx.method, apiOrigin: ctx.apiOrigin, appOrigin: S.armed?.origin || '',
      pathTemplate: ctx.pathTemplate, samplePath: ctx.path, firstSeen: now, lastSeen: now, count: 1, dismissed: false,
    };
  }
  const ids = Object.keys(S.findings);
  if (ids.length > MAX_FINDINGS) {
    ids.map((k) => S.findings[k]).sort((a, b) => a.lastSeen - b.lastSeen).slice(0, ids.length - MAX_FINDINGS).forEach((f) => delete S.findings[f.id]);
  }
  persistSoon();
  broadcast();
}

function endpointOf(method, url) {
  const u = new URL(url);
  const pathTemplate = templatePath(u.pathname);
  return { method, apiOrigin: u.origin, path: u.pathname, pathTemplate, endpointKey: endpointKey(method, u.origin, pathTemplate) };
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

function snapshotOf(rec, outcome, sentHeaders, sentBody, sentQuery) {
  if (rec.stage === 'response') return responseSnapshotOf(rec, outcome, null, null, null);
  const ct = rec.contentType;
  const qc = sentQuery ? queryChanges(rec.query, sentQuery) : [];
  const replayKey = crypto.randomUUID();
  S.raw.set(replayKey, { method: rec.method, url: qc.length ? withQuery(rec.url, sentQuery) : rec.url, headers: sentHeaders || rec.headers || [], body: sentBody ?? rec.body ?? '' });
  if (S.raw.size > MAX_COMPLETED * 2) S.raw.delete(S.raw.keys().next().value);
  return {
    replayKey, stage: 'request', queryChanges: qc, sentUrl: qc.length ? withQuery(rec.url, sentQuery) : null,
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

// A paused response. status is what the app received; originalStatus is what the API sent.
function responseSnapshotOf(rec, outcome, sent) {
  const ct = rec.respContentType;
  const base = snapshotOf({ ...rec, stage: 'request' }, outcome, null, null, null);
  const sentHeaders = sent?.headers || null;
  const sentBody = sent?.body ?? null;
  return {
    ...base,
    stage: 'response',
    status: sent ? sent.status : rec.status,
    statusText: sent ? statusPhrase(sent.status) : rec.statusText,
    originalStatus: rec.status,
    responseHeaders: redactHeaders(sentHeaders || rec.respHeaders),
    originalResponseBody: redactBody(rec.respBody, ct),
    sentResponseBody: sentBody != null ? redactBody(sentBody, ct) : null,
    responseChanges: sent ? {
      statusBefore: rec.status, statusAfter: sent.status,
      headerChanges: headerChanges(rec.respHeaders, sentHeaders).map((h) => (h.sensitive ? { ...h, before: undefined, after: undefined } : h)),
      bodyChanges: bodyChanges(rec.respBody, sentBody),
    } : null,
    originalHeaders: redactHeaders(rec.headers),
  };
}

function finish(rec, snap) {
  clearTimeout(S.timers.get(rec.id));
  S.timers.delete(rec.id);
  S.paused.delete(rec.id);
  S.completed.unshift(snap);
  if (S.completed.length > MAX_COMPLETED) S.completed.length = MAX_COMPLETED;
  if (S.settings.keepHistory) {
    S.history.unshift(snap);
    if (S.history.length > MAX_HISTORY) S.history.length = MAX_HISTORY;
    S.historyRev++;
  }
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

// A top-level navigation. Normally Pawse disarms; with rearmOnReload on, a same-origin navigation
// keeps the session so a reload doesn't lose the armed tab.
function onMainNav(frame) {
  if (!S.armed) return;
  const origin = safeOrigin(frame.url);
  if (S.settings.rearmOnReload && origin && origin === S.armed.origin) {
    S.armed.since = Date.now();
    // Re-assert our DevTools domains and Fetch patterns after the document swap.
    (async () => {
      try { await send('Page.enable'); await send('Network.enable', { maxTotalBufferSize: 0, maxResourceBufferSize: 0 }); } catch { /* best effort */ }
      await applyPatterns();
      notice({ kind: 'info', text: `${S.armed?.origin} reloaded. Still armed.` });
      broadcast();
    })();
    return;
  }
  disarm('navigation');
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
  S.catchNext.clear();
  S.netReq.clear();
  S.fulfilled.clear();
  S.autoTamperResp.clear();
  S.originProbe.clear();
  S.raw.clear();
  S.replays.clear();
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
    case 'Network.responseReceivedExtraInfo': onResponseExtra(params); break;
    case 'Network.loadingFinished': S.netReq.delete(params.requestId); S.fulfilled.delete(params.requestId); S.originProbe.delete(params.requestId); break;
    case 'Network.loadingFailed': onFailed(params); break;
    case 'Network.requestWillBeSent': if (params.redirectResponse) onRedirect(params); else onSent(params); break;
    case 'Page.frameNavigated': if (!params.frame.parentId) onMainNav(params.frame); break;
    default: break;
  }
});

function onResponse(p) {
  passiveHeaderChecks(p);
  const snap = S.byNetwork.get(p.requestId);
  if (!snap) return;
  snap.status = p.response.status;
  if (S.settings.passiveChecks) addFindings(editFindings(snap), snap);
  snap.statusText = p.response.statusText || '';
  const e = S.index[snap.endpointKey];
  if (e) e.lastStatus = snap.status;
  S.byNetwork.delete(p.requestId);
  S.hopEdits.delete(p.requestId);
  unwatch(p.requestId);
  persistSoon();
  broadcast();
}

// The tester changed Origin; did the API trust it? Raw headers arrive even when CORS then blocks the
// response, so this runs on whichever response event comes first.
function originProbe(requestId, status, headers) {
  const snap = S.originProbe.get(requestId);
  if (!snap) return;
  S.originProbe.delete(requestId);
  if (!S.settings.passiveChecks) return;
  const sentOrigin = getHeader(snap.sentHeaders || [], 'origin');
  const f = headerFindings({ url: snap.url, status, headers, sentOrigin, appOrigin: snap.appOrigin }).filter((x) => x.check === 'cors-reflected-origin');
  addFindings(f, snap);
}

function passiveHeaderChecks(p) {
  originProbe(p.requestId, p.response.status, p.response.headers);
  const req = S.netReq.get(p.requestId);
  if (!req || !S.settings.passiveChecks || S.fulfilled.has(p.requestId)) return;
  // After a redirect the response can come from another origin under the same request ID.
  if (safeOrigin(p.response.url) !== req.apiOrigin) return;
  const f = headerFindings({ url: req.url, status: p.response.status, headers: p.response.headers, requestHadAuth: req.hasAuth })
    .filter((x) => x.check !== 'cors-reflected-origin');
  addFindings(f, req);
}

function onResponseExtra(p) {
  originProbe(p.requestId, p.statusCode, p.headers);
  const req = S.netReq.get(p.requestId);
  if (!req || !S.settings.passiveChecks || S.fulfilled.has(p.requestId)) return;
  addFindings(cookieFindings({ url: req.url, setCookies: splitSetCookie(p.headers) }), req);
}

function onFailed(p) {
  // A CORS failure can be reported before the raw headers; give them a moment to arrive.
  if (S.originProbe.has(p.requestId)) setTimeout(() => S.originProbe.delete(p.requestId), 2000);
  S.netReq.delete(p.requestId);
  S.fulfilled.delete(p.requestId);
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
  if (!S.armed) return;
  if (p.type !== 'XHR' && p.type !== 'Fetch') return;
  const { url, method } = p.request;
  if (method === 'OPTIONS') return;
  const origin = safeOrigin(url);
  if (!origin) return;
  if (activeApiOrigins().includes(origin)) {
    if (S.netReq.size > 300) S.netReq.delete(S.netReq.keys().next().value);
    const hasAuth = Object.keys(p.request.headers || {}).some((k) => k.toLowerCase() === 'authorization');
    S.netReq.set(p.requestId, { url, hasAuth, ...endpointOf(method, url) });
  }
  if (!S.interceptOn) return;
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
  // Passive checks follow the hop only while it stays on an API origin.
  const req = S.netReq.get(p.requestId);
  if (req) {
    const origin = safeOrigin(p.request.url);
    if (origin && activeApiOrigins().includes(origin)) S.netReq.set(p.requestId, { ...req, url: p.request.url, ...endpointOf(p.request.method, p.request.url) });
    else S.netReq.delete(p.requestId);
  }
}

function unwatch(networkId) {
  if (S.watch.delete(networkId)) applyPatterns();
}

function matchesOrigin(rule, origin) { return !rule.apiOrigin || rule.apiOrigin === origin; }
function doReplace(text, rule) {
  if (text == null) return text;
  try {
    if (rule.regex) return String(text).replace(new RegExp(rule.find, 'g'), rule.replace);
    return String(text).split(rule.find).join(rule.replace);
  } catch { return text; }
}
// Computes redirect + request match-replace for a request. Returns { url, headers, body, changed, applied, body Needed }.
function computeRequestTransform(method, url, request) {
  const origin = safeOrigin(url);
  const { redirects, mr } = enabledTransforms();
  const reqMr = mr.filter((r) => r.target.startsWith('req-') && matchesOrigin(r, origin));
  const redir = redirects.filter((r) => matchesOrigin(r, origin));
  if (!reqMr.length && !redir.length) return null;
  let newUrl = url;
  const applied = [];
  for (const r of redir) {
    let next = newUrl;
    try { next = r.regex ? newUrl.replace(new RegExp(r.from), r.to) : (newUrl.includes(r.from) ? newUrl.split(r.from).join(r.to) : newUrl); } catch { next = newUrl; }
    if (next !== newUrl && safeOrigin(next)) { newUrl = next; applied.push(`Redirect: ${r.name}`); }
  }
  for (const r of reqMr.filter((x) => x.target === 'req-url')) { const n = doReplace(newUrl, r); if (n !== newUrl) { newUrl = n; applied.push(r.name); } }
  // Headers
  let headers = headersToList(request.headers);
  for (const r of reqMr.filter((x) => x.target === 'req-header')) {
    let touched = false;
    headers = headers.map((h) => { const nv = doReplace(h.value, r); const nn = doReplace(h.name, r); if (nv !== h.value || nn !== h.name) touched = true; return { name: nn, value: nv }; });
    if (touched) applied.push(r.name);
  }
  // Body (only decode if a req-body rule exists and there is a body)
  const bodyMr = reqMr.filter((x) => x.target === 'req-body');
  let body = null; let hadBody = false;
  if (bodyMr.length && request.hasPostData) {
    if (request.postDataEntries?.length) { const d = decodeEntries(request.postDataEntries); if (d.ok) { body = d.text; hadBody = true; } }
    else if (typeof request.postData === 'string') { body = request.postData; hadBody = true; }
    if (hadBody) for (const r of bodyMr) { const n = doReplace(body, r); if (n !== body) { body = n; applied.push(r.name); } }
  }
  const changed = applied.length > 0;
  return { url: newUrl, headers, body: hadBody ? body : null, hadBody, changed, applied, redirectedTo: newUrl !== url ? newUrl : null };
}
async function applyRequestTransform(requestId, networkId, method, request, t) {
  const params = { requestId };
  const origHeaders = headersToList(request.headers);
  if (!sameHeaders(origHeaders, t.headers)) params.headers = t.headers.filter((h) => h.name.toLowerCase() !== 'content-length').map((h) => ({ name: h.name.trim(), value: h.value }));
  if (t.hadBody && t.body != null) params.postData = b64utf8(t.body);
  if (t.url !== request.url) params.url = t.url;
  try { await send('Fetch.continueRequest', params); }
  catch { await send('Fetch.continueRequest', { requestId }).catch(() => {}); }
  notice({ kind: 'info', text: `Applied ${t.applied.join(', ')}${t.redirectedTo ? ` → ${safeOrigin(t.redirectedTo)}` : ''}.` });
  broadcast();
}

// Adds a replay's credentials as it leaves the browser. Page scripts never see them, and Cookie, which
// page code can't set, is really replaced. Credentials don't follow a redirect to another origin.
async function continueReplay(requestId, request, replay) {
  const sameOrigin = safeOrigin(request.url) === replay.origin;
  const params = { requestId };
  if (replay.headers.length) {
    const owned = new Set(replay.headers.map((h) => h.name.toLowerCase()));
    params.headers = [...headersToList(request.headers).filter((h) => !owned.has(h.name.toLowerCase()) && h.name.toLowerCase() !== 'content-length'), ...(sameOrigin ? replay.headers : [])];
  }
  try {
    await send('Fetch.continueRequest', params);
    if (sameOrigin) replay.applied = true;
  } catch { await send('Fetch.failRequest', { requestId, errorReason: 'Failed' }).catch(() => {}); }
}

async function onPaused(p) {
  if (p.responseStatusCode !== undefined || p.responseErrorReason) return onResponsePaused(p);
  const { requestId, request, networkId } = p;
  const cont = () => send('Fetch.continueRequest', { requestId }).catch(() => {});
  // Pawse's own replay requests carry a marker and are never paused, tampered or indexed.
  // Only markers Pawse issued count, so a page can't use the header to avoid being paused.
  const reqList = headersToList(request.headers);
  const replay = S.replays.get(getHeader(reqList, 'x-pawse-replay'));
  if (replay) return continueReplay(requestId, request, replay);
  // A replay preflight asks to send the X-Pawse-Replay marker header. Pawse answers it permissively
  // so its own replay isn't blocked by the real server's CORS allow-list.
  if (S.replays.size && request.method === 'OPTIONS' && getHeader(reqList, 'access-control-request-headers').toLowerCase().includes('x-pawse-replay')) {
    return send('Fetch.fulfillRequest', { requestId, responseCode: 204, responsePhrase: 'No Content', responseHeaders: [
      { name: 'Access-Control-Allow-Origin', value: S.armed.origin },
      { name: 'Access-Control-Allow-Credentials', value: 'true' },
      { name: 'Access-Control-Allow-Methods', value: getHeader(reqList, 'access-control-request-method') || 'GET' },
      { name: 'Access-Control-Allow-Headers', value: getHeader(reqList, 'access-control-request-headers') },
      { name: 'Access-Control-Max-Age', value: '0' },
    ] }).catch(cont);
  }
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
  if (preflight) {
    // A mocked API may not exist yet, so Pawse answers the preflight for mock rules itself.
    const hdr = headersToList(request.headers);
    const realMethod = getHeader(hdr, 'access-control-request-method');
    const mockRule = S.rules.find((r) => r.mode === 'mock' && ruleMatches(r, S.armed.origin, realMethod, url));
    if (mockRule && S.index[endpointOf(realMethod, url).endpointKey]?.intercept !== false) {
      S.fulfilled.add(networkId);
      return send('Fetch.fulfillRequest', {
        requestId, responseCode: 204, responsePhrase: 'No Content',
        responseHeaders: [
          { name: 'Access-Control-Allow-Origin', value: S.armed.origin },
          { name: 'Access-Control-Allow-Credentials', value: 'true' },
          { name: 'Access-Control-Allow-Methods', value: realMethod || 'GET' },
          { name: 'Access-Control-Allow-Headers', value: getHeader(hdr, 'access-control-request-headers') || '*' },
          { name: 'Access-Control-Max-Age', value: '0' },
        ],
      }).catch(cont);
    }
  }
  // Auto-transforms: redirects and request match-replace. They forward automatically (no pause).
  if (!preflight) {
    const t = computeRequestTransform(method, url, request);
    if (t && t.changed) return applyRequestTransform(requestId, networkId, method, request, t);
  }
  const rule = S.rules.find((r) => (!preflight || r.method === 'OPTIONS') && (r.mode === 'mock' || r.mode === 'tamper' || r.stage !== 'response') && ruleMatches(r, S.armed.origin, method, url));
  if (!rule) return cont();

  const u = new URL(url);
  const pathTemplate = templatePath(u.pathname);
  const key = endpointKey(method, apiOrigin, pathTemplate);
  const headers = headersToList(request.headers);
  const contentType = getHeader(headers, 'content-type');
  const rec = {
    id: requestId, networkId, stage: 'request', method, url, apiOrigin, appOrigin: S.armed.origin, path: u.pathname,
    pathTemplate, endpointKey: key, ruleId: rule.id, ruleName: rule.name, ruleMode: rule.mode, headers, contentType, query: parseQuery(url),
    hasBody: !!request.hasPostData, body: null, bodyReadOnly: false, isRedirectHop: watchedSnapId !== undefined || !!p.redirectedRequestId,
    priorEdits: (networkId && S.hopEdits.get(networkId)) || null,
  };
  if (S.index[key]?.intercept === false) { touchIndex(rec); broadcast(); return cont(); }

  // Tamper rules apply their edits without pausing.
  if (rule.mode === 'tamper') { touchIndex(rec); return autoTamper(rec, rule, request); }

  if (rule.mode === 'mock') {
    touchIndex(rec);
    const mock = sanitizeMock(rule.mock);
    rec.pausedAt = Date.now();
    if (mock.delayMs) await new Promise((r) => setTimeout(r, mock.delayMs));
    if (!S.armed) return;
    const snap = await fulfillMock(rec, { status: mock.status, headers: [{ name: 'Content-Type', value: mock.contentType }], body: mock.body });
    finish(rec, snap);
    broadcast();
    return;
  }

  let skip = null;
  const multipart = /multipart\//i.test(contentType);
  if (request.hasPostData) {
    if (multipart && !S.settings.pauseMultipart) skip = 'multipart body';
    else if (!multipart && !isTextualContentType(contentType)) skip = 'binary body';
    else if (request.postDataEntries?.length) {
      const d = decodeEntries(request.postDataEntries);
      if (d.ok) rec.body = d.text; else if (multipart) { rec.bodyReadOnly = true; } else skip = d.reason;
    } else if (typeof request.postData === 'string') rec.body = request.postData;
    else if (multipart) rec.bodyReadOnly = true;
    else skip = 'body not available to the debugger (large or streamed)';
  }
  if (skip) {
    notice({ kind: 'skip', text: `Passed through ${method} ${u.pathname} unchanged: ${skip} isn’t supported in this release.` });
    broadcast();
    return cont();
  }
  // Multipart bodies pause so headers can be edited, but the body itself can't be rewritten safely.
  if (multipart) { rec.bodyReadOnly = true; rec.multipart = true; }

  touchIndex(rec);
  holdPaused(rec);
}

// Applies a tamper rule's request actions and continues, with no UI pause. If the rule also has
// response actions, the response is intercepted and tampered when it returns.
async function autoTamper(rec, rule, request) {
  const t = sanitizeTamper(rule.tamper);
  const reqActions = t.actions.filter((a) => a.where === 'request');
  const needResp = t.actions.some((a) => a.where === 'response');
  const cont = () => send('Fetch.continueRequest', { requestId: rec.id, interceptResponse: needResp }).catch(() => {});
  let body = null;
  if (request.hasPostData && reqActions.length) {
    if (request.postDataEntries?.length) { const d = decodeEntries(request.postDataEntries); if (d.ok) body = d.text; }
    else if (typeof request.postData === 'string') body = request.postData;
  }
  const result = reqActions.length
    ? applyTamper({ headers: rec.headers, body, url: rec.url }, reqActions, 'request')
    : { headers: rec.headers, body, url: rec.url, applied: [], errors: [] };
  if (needResp && rec.networkId) S.autoTamperResp.set(rec.networkId, { ruleId: rule.id, ruleName: rule.name });
  const params = { requestId: rec.id };
  if (needResp) params.interceptResponse = true;
  const headersChanged = !sameHeaders(rec.headers, result.headers);
  const bodyChanged = body != null && result.body !== body;
  const queryChanged = result.url !== rec.url;
  if (headersChanged) params.headers = result.headers.filter((h) => h.name.toLowerCase() !== 'content-length').map((h) => ({ name: h.name.trim(), value: h.value }));
  if (bodyChanged) params.postData = b64utf8(result.body);
  if (queryChanged) params.url = result.url;
  const edited = headersChanged || bodyChanged || queryChanged;
  const query = parseQuery(result.url);
  const snap = snapshotOf({ ...rec, query: parseQuery(rec.url) }, edited ? 'forwarded-edited' : 'forwarded-original', result.headers, bodyChanged ? result.body : body, query);
  snap.auto = true;
  if (rec.networkId) S.byNetwork.set(rec.networkId, snap);
  try {
    if (t.delayMs) await new Promise((r) => setTimeout(r, t.delayMs));
    if (!S.armed) return;
    await send('Fetch.continueRequest', params);
  } catch { return cont(); }
  if (!needResp) { finish({ ...rec, stage: 'request' }, snap); }
  if (result.errors.length) notice({ kind: 'skip', text: `${rule.name}: ${result.errors.join('; ')}.` });
  broadcast();
}

function holdPaused(rec) {
  const now = Date.now();
  Object.assign(rec, { pausedAt: now, deadline: now + S.settings.timeoutSec * 1000, state: 'paused', draft: null });
  S.paused.set(rec.id, rec);
  S.timers.set(rec.id, setTimeout(() => decide(rec.id, 'timeout').catch(() => {}), S.settings.timeoutSec * 1000));
  broadcast();
}

// Answers a request with a made-up response. The API is never contacted.
async function fulfillMock(rec, { status, headers, body }) {
  const code = validStatus(status) || 200;
  const list = stripResponseFraming(headers || []).filter((h) => h.name.trim());
  // The app reads the API cross-origin, so the mock needs CORS headers the browser will accept.
  if (rec.apiOrigin !== rec.appOrigin) {
    if (!getHeader(list, 'access-control-allow-origin')) list.push({ name: 'Access-Control-Allow-Origin', value: rec.appOrigin });
    if (!getHeader(list, 'access-control-allow-credentials')) list.push({ name: 'Access-Control-Allow-Credentials', value: 'true' });
  }
  const ct = getHeader(list, 'content-type');
  const base = snapshotOf(rec, 'mocked', null, null, null);
  const snap = { ...base, status: code, statusText: statusPhrase(code), responseHeaders: redactHeaders(list), sentResponseBody: redactBody(body ?? '', ct) };
  try {
    if (rec.networkId) S.fulfilled.add(rec.networkId);
    await send('Fetch.fulfillRequest', { requestId: rec.id, responseCode: code, responsePhrase: statusPhrase(code), responseHeaders: list, body: b64utf8(body ?? '') });
  } catch (e) {
    return { ...base, outcome: 'expired', error: `Chrome no longer holds this request (${e.message}).` };
  }
  return snap;
}

async function autoTamperResponse(p, rule) {
  const { requestId, request, networkId } = p;
  const cont = () => send('Fetch.continueRequest', { requestId }).catch(() => {});
  const respHeaders = (p.responseHeaders || []).map((h) => ({ name: h.name, value: String(h.value) }));
  const ct = getHeader(respHeaders, 'content-type');
  let body = '';
  if (!/text\/event-stream/i.test(ct) && !(ct && !isTextualContentType(ct))) {
    try { const r = await send('Fetch.getResponseBody', { requestId }); body = r.base64Encoded ? (decodeEntries([{ bytes: r.body }]).text || '') : r.body; } catch { /* keep '' */ }
  }
  const actions = sanitizeTamper(rule.tamper).actions.filter((a) => a.where === 'response');
  const result = applyTamper({ headers: respHeaders, body, status: p.responseStatusCode }, actions, 'response');
  const ep = endpointOf(request.method, request.url);
  const rec = {
    id: requestId, networkId, stage: 'response', method: request.method, url: request.url, apiOrigin: ep.apiOrigin,
    appOrigin: S.armed.origin, path: ep.path, pathTemplate: ep.pathTemplate, endpointKey: ep.endpointKey,
    ruleId: rule.id, ruleName: rule.name, headers: headersToList(request.headers), contentType: getHeader(headersToList(request.headers), 'content-type'),
    query: parseQuery(request.url), hasBody: false, body: null, status: p.responseStatusCode, statusText: p.responseStatusText || statusPhrase(p.responseStatusCode),
    respHeaders, respBody: body, respContentType: ct, isRedirectHop: false, priorEdits: null,
  };
  touchIndex(rec);
  const changed = result.status !== p.responseStatusCode || !sameHeaders(respHeaders, result.headers) || result.body !== body;
  let snap;
  try {
    if (changed) {
      if (rec.networkId) S.fulfilled.add(rec.networkId);
      await send('Fetch.fulfillRequest', { requestId, responseCode: result.status, responsePhrase: statusPhrase(result.status),
        responseHeaders: stripResponseFraming(result.headers).map((h) => ({ name: h.name.trim(), value: h.value })), body: b64utf8(result.body ?? '') });
      snap = responseSnapshotOf(rec, 'response-edited', { status: result.status, headers: result.headers, body: result.body });
    } else { await cont(); snap = responseSnapshotOf(rec, 'response-original', null); }
  } catch (e) { snap = { ...responseSnapshotOf(rec, 'expired', null), error: e.message }; }
  snap.auto = true;
  finish(rec, snap);
  if (result.errors.length) notice({ kind: 'skip', text: `${rule.name} (response): ${result.errors.join('; ')}.` });
  broadcast();
}

async function applyResponseMatchReplace(p, rules) {
  const { requestId, networkId } = p;
  const respHeaders = (p.responseHeaders || []).map((h) => ({ name: h.name, value: String(h.value) }));
  const ct = getHeader(respHeaders, 'content-type');
  // Can only rewrite a textual response (we have to re-send the whole body when fulfilling).
  if (/text\/event-stream/i.test(ct) || (ct && !isTextualContentType(ct))) return false;
  const headerRules = rules.filter((r) => r.target === 'resp-header');
  const bodyRules = rules.filter((r) => r.target === 'resp-body');
  let body = '';
  try { const r = await send('Fetch.getResponseBody', { requestId }); body = r.base64Encoded ? (decodeEntries([{ bytes: r.body }]).text || '') : r.body; } catch { return false; }
  let touched = false;
  let headers = respHeaders;
  if (headerRules.length) headers = headers.map((h) => { let v = h.value, n = h.name; for (const r of headerRules) { const nv = doReplace(v, r); const nn = doReplace(n, r); if (nv !== v || nn !== n) touched = true; v = nv; n = nn; } return { name: n, value: v }; });
  for (const r of bodyRules) { const n = doReplace(body, r); if (n !== body) { body = n; touched = true; } }
  if (!touched) return false;
  try {
    if (networkId != null) S.fulfilled.add(networkId);
    await send('Fetch.fulfillRequest', { requestId, responseCode: p.responseStatusCode, responsePhrase: p.responseStatusText || statusPhrase(p.responseStatusCode),
      responseHeaders: stripResponseFraming(headers).map((h) => ({ name: h.name.trim(), value: h.value })), body: b64utf8(body) });
    return true;
  } catch { return false; }
}

async function onResponsePaused(p) {
  const { requestId, request, networkId } = p;
  const cont = () => send('Fetch.continueRequest', { requestId }).catch(() => {});
  const caught = networkId != null && S.catchNext.delete(networkId);
  const autoTamper = networkId != null ? S.autoTamperResp.get(networkId) : null;
  if (autoTamper) S.autoTamperResp.delete(networkId);
  if (!S.interceptOn || p.responseErrorReason || !S.armed) return cont();
  const status = p.responseStatusCode;
  const { url, method } = request;
  const apiOrigin = safeOrigin(url);
  if (!apiOrigin || method === 'OPTIONS' || (status >= 300 && status < 400)) return cont();
  // A tamper rule that edits the response applies here automatically.
  if (autoTamper) {
    const r = S.rules.find((x) => x.id === autoTamper.ruleId);
    if (r) return autoTamperResponse(p, r);
    return cont();
  }
  // Response match-replace rules auto-apply (no pause).
  const respMr = enabledTransforms().mr.filter((r) => r.target.startsWith('resp-') && matchesOrigin(r, apiOrigin));
  if (respMr.length) { const done = await applyResponseMatchReplace(p, respMr); if (done) return; }
  const rule = caught
    ? S.rules.find((r) => ruleMatches(r, S.armed.origin, method, url)) || { id: null, name: 'Caught from a paused request' }
    : S.rules.find((r) => r.mode === 'pause' && (r.stage === 'response' || r.stage === 'both') && ruleMatches(r, S.armed.origin, method, url));
  if (!rule) return cont();
  const ep = endpointOf(method, url);
  if (!caught && S.index[ep.endpointKey]?.intercept === false) return cont();

  const respHeaders = (p.responseHeaders || []).map((h) => ({ name: h.name, value: String(h.value) }));
  const ct = getHeader(respHeaders, 'content-type');
  let skip = null;
  let body = '';
  if (/text\/event-stream/i.test(ct)) skip = 'streamed response';
  else if (ct && !isTextualContentType(ct)) skip = 'binary response';
  else {
    try {
      const r = await send('Fetch.getResponseBody', { requestId });
      if (r.base64Encoded) {
        const d = decodeEntries([{ bytes: r.body }]);
        if (d.ok) body = d.text; else skip = d.reason.replace('body', 'response');
      } else body = r.body;
      if (body.length > MAX_RESPONSE_BYTES) skip = 'response larger than 2 MB';
    } catch { skip = 'response body not available to the debugger'; }
  }
  if (skip) {
    notice({ kind: 'skip', text: `Passed the ${status} response of ${method} ${ep.path} through unchanged: ${skip}.` });
    broadcast();
    return cont();
  }
  const reqHeaders = headersToList(request.headers);
  const rec = {
    id: requestId, networkId, stage: 'response', method, url, apiOrigin, appOrigin: S.armed.origin, path: ep.path,
    pathTemplate: ep.pathTemplate, endpointKey: ep.endpointKey, ruleId: rule.id, ruleName: rule.name,
    headers: reqHeaders, contentType: getHeader(reqHeaders, 'content-type'), query: parseQuery(url), hasBody: false, body: null,
    status, statusText: p.responseStatusText || statusPhrase(status), respHeaders, respBody: body, respContentType: ct,
    isRedirectHop: false, priorEdits: null,
  };
  touchIndex(rec);
  if (S.settings.passiveChecks) addFindings(bodyFindings({ body, contentType: ct }), rec);
  holdPaused(rec);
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
    if (rec.stage === 'response') snap = await decideResponse(rec, action, edits);
    else if (action === 'drop') {
      snap = snapshotOf(rec, 'dropped', null, null);
      await send('Fetch.failRequest', { requestId: id, errorReason: 'Aborted' });
    } else if (action === 'mock') {
      snap = await fulfillMock(rec, edits.mock || {});
    } else if (action === 'forward') {
      const advanced = !!S.settings.advancedHeaders;
      const wanted = Array.isArray(edits.headers) ? edits.headers.filter((h) => h.name.trim()) : rec.headers;
      const headers = enforceLockedHeaders(rec.headers, wanted, advanced);
      const out = rec.hasBody && !rec.bodyReadOnly ? outgoingBody(rec.body, edits.body) : { body: rec.body, changed: false };
      const body = out.body;
      const bodyChanged = out.changed;
      const headersChanged = !sameHeaders(rec.headers, headers);
      const query = Array.isArray(edits.query) ? edits.query.filter((q) => q.name !== '') : rec.query;
      const queryChanged = !sameQuery(rec.query, query);
      const params = { requestId: id };
      if (bodyChanged) params.postData = b64utf8(body);
      // Overrides replace the whole header list, so send every header. Chrome sets Content-Length.
      if (headersChanged) params.headers = headers.filter((h) => h.name.toLowerCase() !== 'content-length').map((h) => ({ name: h.name.trim(), value: h.value }));
      if (queryChanged) params.url = withQuery(rec.url, query);
      if (edits.catchResponse && rec.networkId) { params.interceptResponse = true; S.catchNext.add(rec.networkId); }
      const edited = bodyChanged || headersChanged || queryChanged;
      if (edited && rec.networkId) S.hopEdits.set(rec.networkId, { headerChanges: headerChanges(rec.headers, headers), body: bodyChanged ? body : null });
      snap = snapshotOf(rec, edited ? 'forwarded-edited' : 'forwarded-original', headers, body, query);
      if (rec.networkId) S.byNetwork.set(rec.networkId, snap);
      const sentOrigin = getHeader(headers, 'origin');
      if (rec.networkId && sentOrigin && sentOrigin !== rec.appOrigin) S.originProbe.set(rec.networkId, snap);
      if (edited && S.settings.blockOutOfScopeRedirects && rec.networkId) {
        S.watch.set(rec.networkId, snap.id);
        await applyPatterns();
      }
      await send('Fetch.continueRequest', params);
    } else {
      // 'original' and 'timeout' both release the request exactly as the app sent it.
      snap = snapshotOf(rec, action === 'timeout' ? 'timeout' : 'forwarded-original', rec.headers, rec.body);
      if (rec.networkId) S.byNetwork.set(rec.networkId, snap);
      const params = { requestId: id };
      if (action === 'original' && edits.catchResponse && rec.networkId) { params.interceptResponse = true; S.catchNext.add(rec.networkId); }
      await send('Fetch.continueRequest', params);
    }
  } catch (e) {
    snap = { ...snapshotOf(rec, 'expired', null, null), error: `Chrome no longer holds this request (${e.message}).` };
    if (rec.networkId) { S.byNetwork.delete(rec.networkId); unwatch(rec.networkId); S.catchNext.delete(rec.networkId); }
  }
  finish(rec, snap);
  broadcast();
  return snap;
}

async function decideResponse(rec, action, edits) {
  const id = rec.id;
  if (action === 'drop') {
    const snap = responseSnapshotOf(rec, 'dropped', null);
    await send('Fetch.failRequest', { requestId: id, errorReason: 'Aborted' });
    return snap;
  }
  if (action === 'forward') {
    const advanced = !!S.settings.advancedHeaders;
    const status = validStatus(edits.status) || rec.status;
    const wanted = Array.isArray(edits.headers) ? edits.headers.filter((h) => h.name.trim()) : rec.respHeaders;
    const locked = (h) => isReadOnlyResponseHeader(h.name, advanced);
    const headers = [...rec.respHeaders.filter(locked), ...wanted.filter((h) => !locked(h))];
    const out = outgoingBody(rec.respBody, edits.body);
    const changed = status !== rec.status || !sameHeaders(rec.respHeaders, headers) || out.changed;
    if (changed) {
      const sent = { status, headers: stripResponseFraming(headers), body: out.body };
      if (rec.networkId) S.fulfilled.add(rec.networkId);
      await send('Fetch.fulfillRequest', {
        requestId: id, responseCode: status, responsePhrase: statusPhrase(status),
        responseHeaders: sent.headers.map((h) => ({ name: h.name.trim(), value: h.value })), body: b64utf8(out.body ?? ''),
      });
      return responseSnapshotOf(rec, 'response-edited', sent);
    }
  }
  await send('Fetch.continueRequest', { requestId: id });
  return responseSnapshotOf(rec, action === 'timeout' ? 'timeout' : 'response-original', null);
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
    findings: S.findings,
    profiles: S.profiles.map((p) => ({ ...p, headers: p.headers.map((h) => ({ name: h.name, hasValue: !!h.value })) })),
    redirects: S.redirects,
    matchReplace: S.matchReplace,
    scan: S.scan,
    scanState: S.scanState,
    historyCount: S.history.length,
    historyRev: S.historyRev,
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

// ---------- Active scanner ----------
// Runs the enabled checks against the given base requests by replaying probes in the armed tab.
// Heuristic and request-based; only runs on an explicit Run, only against the armed origin.
async function runScan(targets, checkIds) {
  if (!S.armed) throw new Error('Arm the tab you are testing, then run a scan.');
  if (S.scanState?.running) throw new Error('A scan is already running.');
  const cfg = sanitizeScan(S.scan);
  const checks = (checkIds || []).filter((id) => cfg.checks[id]);
  const bases = (targets || []).filter((t) => t && t.url && safeOrigin(t.url));
  if (!checks.length || !bases.length) throw new Error('Pick at least one target and one enabled check.');
  const total = Math.min(cfg.maxRequests, estimateRequests(checks, bases, cfg.aggressive) + bases.length);
  S.scanState = { running: true, done: 0, total, findings: 0, cancel: false, startedAt: Date.now() };
  broadcast();
  const delay = () => new Promise((r) => setTimeout(r, cfg.delayMs));
  let findingCount = 0;
  const addScanFindings = (list, ep) => { if (list.length) { addFindings(list.map((f) => ({ ...f })), ep); findingCount += list.length; S.scanState.findings = findingCount; } };
  try {
    for (const base of bases) {
      if (S.scanState.cancel || !S.armed) break;
      const ep = endpointOf(base.method || 'GET', base.url);
      const baseline = await replayRequest({ ...base, headers: base.headers || [] }, null).catch(() => null);
      S.scanState.done++; broadcast(); await delay();
      for (const checkId of checks) {
        if (S.scanState.cancel || S.scanState.done >= cfg.maxRequests) break;
        if (checkId === 'security-headers') {
          if (baseline && baseline.ok) {
            const reqAuth = (base.headers || []).some((h) => /^authorization$/i.test(h.name));
            addScanFindings([...headerChecks({ url: base.url, status: baseline.status, headers: baseline.headers, requestHadAuth: reqAuth }),
              ...cookieChecks({ url: base.url, setCookies: splitSC(baseline.headers) }), ...bodyChecks({ body: baseline.body, contentType: '' })], ep);
          }
          continue;
        }
        if (checkId === 'cors-reflect') {
          const probe = { ...base, headers: [...(base.headers || []).filter((h) => !/^origin$/i.test(h.name)), { name: 'Origin', value: 'https://pawse-scan.example' }] };
          const r = await replayRequest(probe, null).catch(() => null);
          S.scanState.done++; broadcast(); await delay();
          const acao = (r?.headers || []).find((h) => h.name.toLowerCase() === 'access-control-allow-origin')?.value;
          if (acao === 'https://pawse-scan.example') addScanFindings([{ check: 'cors-reflected-origin', severity: 'high', title: 'CORS reflects an arbitrary Origin', detail: `${base.method} ${ep.pathTemplate} reflected a foreign Origin in Access-Control-Allow-Origin. A page on that origin could read the response.`, subject: 'origin' }], ep);
          continue;
        }
        if (checkId === 'verbose-errors') {
          const probe = { ...base, url: base.url + (base.url.includes('?') ? '&' : '?') + 'pawse[=%ff', body: base.body };
          const r = await replayRequest(probe, null).catch(() => null);
          S.scanState.done++; broadcast(); await delay();
          if (r && r.ok) addScanFindings(bodyChecks({ body: r.body, contentType: '' }).filter((f) => f.check === 'stack-trace' || f.check === 'sql-error'), ep);
          continue;
        }
        const probes = probeRequests(checkId, base, { aggressive: cfg.aggressive });
        const results = [];
        for (const probe of probes) {
          if (S.scanState.cancel || S.scanState.done >= cfg.maxRequests) break;
          const result = await replayRequest(probe.request, null).catch((e) => ({ ok: false, error: e.message }));
          results.push({ probe, result });
          S.scanState.done++; broadcast(); await delay();
        }
        addScanFindings(interpret(checkId, base, baseline, results, { aggressive: cfg.aggressive }), ep);
      }
    }
  } finally {
    const summary = { requests: S.scanState.done, findings: findingCount, targets: bases.length, canceled: S.scanState.cancel };
    S.scanState = { ...S.scanState, running: false, endedAt: Date.now() };
    broadcast();
    notice({ kind: 'info', text: `Scan ${summary.canceled ? 'stopped' : 'finished'}: ${summary.requests} requests, ${summary.findings} finding${summary.findings === 1 ? '' : 's'}.` });
    return summary;
  }
}

// Runs a fetch inside the armed tab's page and returns the response. The marker header keeps
// Pawse from pausing its own replay. Credential headers are left out of the page's code: the worker
// adds them in continueReplay.
let replaySeq = 0;
async function replayRequest(request, profileId) {
  if (!S.armed) throw new Error('Arm the tab you are testing, then replay.');
  const profile = profileId ? S.profiles.find((p) => p.id === profileId) : null;
  if (profileId && !profile) throw new Error('That auth profile no longer exists.');
  const marker = `r${Date.now()}-${++replaySeq}`;
  let list = (request.headers || []).filter((h) => h.name && h.name.trim()).map((h) => ({ name: h.name.trim(), value: String(h.value ?? '') }));
  // A profile is a different identity, so the original Authorization and Cookie never go with it.
  // Its own headers then replace matching ones (case-insensitive).
  let carried = [];
  if (profile) {
    const own = new Set(profile.headers.map((h) => h.name.toLowerCase()));
    list = list.filter((h) => !own.has(h.name.toLowerCase()) && !/^(authorization|cookie)$/i.test(h.name));
    carried = list.filter((h) => isSensitiveHeader(h.name) && !/csrf|xsrf/i.test(h.name)).map((h) => h.name);
    try { for (const k of new Set(new URL(request.url).searchParams.keys())) if (isSensitiveKey(k)) carried.push(`${k} in the URL`); } catch { /* reported by the page */ }
    list.push(...profile.headers.map((h) => ({ name: h.name, value: h.value })));
  }
  const stale = list.filter((h) => hasRedaction(h.value)).map((h) => h.name);
  if (hasRedaction(request.body)) stale.push('the body');
  if (stale.length) throw new Error(`Pawse no longer has the original values for ${stale.join(', ')}. Replace the [redacted] text, or capture the request again.`);
  // Without a Cookie header the page's own cookies are used, unless the caller or a profile rules them out.
  const noPageCookies = !!profile || request.cookies === 'none' || list.some((h) => /^cookie$/i.test(h.name));
  const secret = list.filter((h) => isSensitiveHeader(h.name));
  const headers = {};
  for (const h of list) if (!isSensitiveHeader(h.name)) headers[h.name] = h.value;
  headers['X-Pawse-Replay'] = marker;
  const init = { method: request.method || 'GET', headers, credentials: noPageCookies ? 'omit' : 'include' };
  if (request.body != null && request.body !== '' && !/^(GET|HEAD)$/i.test(init.method)) init.body = request.body;
  const expr = `(async () => { const t0 = performance.now(); const call = self[\'fetch\'];
    try {
      const r = await call(${JSON.stringify(request.url)}, ${JSON.stringify(init)});
      const text = await r.text(); const h = []; r.headers.forEach((v, k) => h.push({ name: k, value: v }));
      return { ok: true, status: r.status, statusText: r.statusText, headers: h, body: text, ms: Math.round(performance.now() - t0) };
    } catch (e) { return { ok: false, error: String(e && e.message || e), ms: Math.round(performance.now() - t0) }; }
  })()`;
  const flight = { origin: safeOrigin(request.url), headers: secret, applied: false };
  S.replays.set(marker, flight);
  let res;
  try {
    await applyPatterns();
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    res = r?.result?.value;
  } catch (e) { throw new Error(`Couldn't run the replay in the page: ${e.message}`); }
  finally { S.replays.delete(marker); applyPatterns(); }
  if (res?.ok && !flight.applied) throw new Error('Pawse could not set the credentials on this replay, so its result was discarded.');
  if (!res) throw new Error('The replay returned nothing.');
  const label = profile ? profile.name : 'As sent';
  const body = res.ok ? res.body : '';
  const ct = (res.headers || []).find((h) => h.name.toLowerCase() === 'content-type')?.value || '';
  const snap = {
    label, profileId: profileId || null, expectForbidden: profile?.expectForbidden || false,
    method: request.method, url: request.url, ok: res.ok, error: res.error || '',
    status: res.status || 0, statusText: res.statusText || '', ms: res.ms || 0,
    headers: redactHeaders(res.headers || []), body: redactBody(body, ct), bodyLength: body.length,
    at: Date.now(),
  };
  // Other credentials from the original request may be what let it in, so that isn't evidence.
  if (carried.length) snap.note = `Also sent from the original request: ${carried.join(', ')}. Add ${carried.length > 1 ? 'them' : 'it'} to the profile for a clean identity test.`;
  snap.inconclusive = carried.length > 0;
  // IDOR/BOLA heuristic: a profile marked "should be forbidden" that still gets a 2xx.
  if (profile?.expectForbidden && !carried.length && res.ok && res.status >= 200 && res.status < 300) {
    const ep = endpointOf(request.method, request.url);
    addFindings([{ check: 'auth-removed-accepted', severity: 'high', title: 'Possible IDOR/BOLA: forbidden profile got a 2xx',
      detail: `Replaying ${request.method} ${ep.pathTemplate} as "${profile.name}" returned ${res.status}, but that profile is marked as one that should be denied.`, subject: profile.name }], ep);
  }
  return snap;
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
  clearHistory: async () => { S.completed = []; S.raw.clear(); S.notices = []; persistSoon(); broadcast(); },
  dismissNotices: async () => { S.notices = []; broadcast(); },
  clearMisses: async () => { S.misses = []; broadcast(); },
  // Saved history (opt-in) and findings, used by the Workspace and Settings pages.
  getHistory: async () => (S.settings.keepHistory ? S.history : S.completed),
  clearSavedHistory: async () => { S.history = []; S.historyRev++; await chrome.storage.local.remove('history'); broadcast(); },
  findingUpdate: async ({ id, patch }) => {
    const f = S.findings[id];
    if (!f) throw new Error('That finding is no longer listed.');
    if ('dismissed' in patch) f.dismissed = !!patch.dismissed;
    persistSoon();
    broadcast();
    return f;
  },
  findingsClear: async () => { S.findings = {}; persistSoon(); broadcast(); },
  profileSave: async ({ profile }) => {
    const cur = profile.id ? S.profiles.find((p) => p.id === profile.id) : null;
    // A header flagged keep:true (blank on edit) keeps its stored value.
    const headers = (profile.headers || []).map((hd) => {
      if (hd.keep) { const had = cur?.headers.find((x) => x.name.toLowerCase() === hd.name.toLowerCase()); return { name: hd.name, value: had ? had.value : '' }; }
      return { name: hd.name, value: hd.value };
    });
    const clean = sanitizeProfile({ ...profile, id: cur?.id, createdAt: cur?.createdAt, headers }, { keepId: !!cur });
    if (!clean) throw new Error('A profile needs a name.');
    const list = cur ? S.profiles.map((p) => (p.id === cur.id ? clean : p)) : [...S.profiles, clean];
    if (list.length > MAX_PROFILES) throw new Error(`At most ${MAX_PROFILES} profiles.`);
    await chrome.storage.local.set({ profiles: list });
    return { ok: true };
  },
  profileDelete: async ({ id }) => { await chrome.storage.local.set({ profiles: S.profiles.filter((p) => p.id !== id) }); return { ok: true }; },
  indexImport: async ({ entries }) => {
    const { index, added } = mergeIndex(S.index, entries || []);
    S.index = index;
    persistSoon();
    broadcast();
    return { added };
  },
  // Seed the index from an OpenAPI/Swagger document (metadata only), for coverage.
  specImport: async ({ endpoints }) => {
    const incoming = endpointsToIndex(endpoints || []);
    let added = 0;
    for (const e of incoming) { if (!S.index[e.key]) { S.index[e.key] = e; added++; } else S.index[e.key].fromSpec = true; }
    persistSoon();
    broadcast();
    return { added, total: incoming.length };
  },
  // Resend a request from the armed tab's page context, optionally as an auth profile. Used by the
  // Repeater and "Replay as". The request runs with the page's cookies and CORS, like the real app.
  replay: async ({ request, profileId }) => replayRequest(request, profileId),
  replayAll: async ({ request, profileIds }) => {
    const out = [];
    for (const pid of profileIds && profileIds.length ? profileIds : [null]) out.push(await replayRequest(request, pid));
    return out;
  },
  // The unredacted request behind a snapshot, or null once it's gone (disarm, restart or clear).
  replayBase: async ({ key }) => S.raw.get(key) || null,
  runScan: async ({ targets, checks }) => runScan(targets, checks),
  scanCancel: async () => { if (S.scanState?.running) S.scanState.cancel = true; return { ok: true }; },
  captureScreenshot: async () => {
    if (!S.armed) throw new Error('Arm a tab first, then capture.');
    const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    return { dataUrl: `data:image/png;base64,${r.data}`, at: Date.now(), origin: S.armed.origin };
  },
  // Settings > Delete all Pawse data. Disarms, then removes everything Pawse stored in this profile.
  wipeAll: async () => {
    await disarm('user');
    S.raw.clear();
    clearTimeout(persistTimer);
    await chrome.storage.local.clear();
    await chrome.storage.session.clear();
    Object.assign(S, { rules: [], settings: { ...DEFAULT_SETTINGS }, index: {}, findings: {}, history: [], completed: [], notices: [], misses: [], interceptOn: true, profiles: [] });
    S.historyRev++;
    broadcast();
  },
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
