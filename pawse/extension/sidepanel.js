// Pawse side panel. Renders state pushed by the service worker and sends decisions back.
// All request content is treated as untrusted text: it only ever reaches the DOM through textContent or .value.
import { METHODS, normalizeOrigin, explainMatch, looksLikeTestHost } from './lib/match.js';
import { isReadOnlyHeader, isReadOnlyResponseHeader, isSensitiveHeader, isSensitiveKey, isJsonType, tryParseJson } from './lib/headers.js';
import { headerChanges, bodyChanges } from './lib/diff.js';
import { displayBody, prettyJson, minifyJson, queryChanges, validStatus } from './lib/body.js';
import { DEFAULT_MOCK, sanitizeMock, sanitizeTamper, TAMPER_REQUEST_OPS, TAMPER_RESPONSE_OPS } from './lib/config.js';
import { bootTheme } from './lib/theme.js';
import { collectionFromSnap } from './lib/postman.js';
import { runCodec, detect, CODECS } from './lib/decode.js';

export const GITHUB_URL = 'https://github.com/ShrihariMohan/pawse';
export const REVIEW_URL = 'https://chromewebstore.google.com/detail/pawse-interceptor/lifdjjnfnemeedpgoieohgafnhmopcmd/reviews';
import { SNIPPET_GROUPS, SNIPPETS, snippetJsonValue, toCurl, toFetch } from './lib/snippets.js';
import { decodeJwt, encodeJwt, findJwt, claimNotes, b64urlEncode } from './lib/jwt.js';
import { setJsonField, leafPaths, OP_LABEL, describeAction } from './lib/tamper.js';
import { FORMATS, OUTCOME_LABEL, buildRequestReport, buildIndexSummary, buildFindingsReport, defaultTitle, responseLabel } from './lib/export.js';

// ---------- DOM helper ----------
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}
const $ = (id) => document.getElementById(id);
const clone = (x) => JSON.parse(JSON.stringify(x));

// ---------- Service worker connection ----------
let port = null;
let rpcSeq = 0;
const pending = new Map();
function connect() {
  port = chrome.runtime.connect({ name: 'pawse-panel' });
  port.onMessage.addListener((msg) => {
    if (msg.type === 'state') onState(msg.state);
    else if (msg.type === 'reply') {
      const p = pending.get(msg.rpc);
      if (!p) return;
      pending.delete(msg.rpc);
      msg.ok ? p.res(msg.result) : p.rej(new Error(msg.error));
    }
  });
  port.onDisconnect.addListener(() => {
    for (const p of pending.values()) p.rej(new Error('Pawse restarted. Try again.'));
    pending.clear();
    setTimeout(connect, 300);
  });
}
function call(cmd, args = {}) {
  return new Promise((res, rej) => {
    const rpc = ++rpcSeq;
    pending.set(rpc, { res, rej });
    try { port.postMessage({ cmd, rpc, ...args }); } catch (e) { pending.delete(rpc); rej(e); }
  });
}

// ---------- UI state ----------
const ui = {
  state: null,
  view: 'intercept',
  selected: null,
  subtab: 'body',
  drafts: new Map(),
  reveal: new Set(),
  editorKey: '',
  ruleForm: null,
  indexQuery: '',
  indexFilter: 'all',
  findingsQuery: '',
  findingsFilter: 'open',
  openIndex: new Set(),
  peek: null,
  format: 'jira',
  exportCtx: null,
  dirty: { rules: false, index: false, findings: false },
};

function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 3200);
}

async function act(fn, okText) {
  try { const r = await fn(); if (okText) toast(okText); return r; } catch (e) { toast(e.message); return undefined; }
}

const ago = (ts) => {
  if (!ts) return '';
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
};
const mmss = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const SHORT = { 'forwarded-edited': 'Edited', 'forwarded-original': 'Original', dropped: 'Dropped', timeout: 'Timed out', released: 'Released', expired: 'Expired', 'response-edited': 'Edited', 'response-original': 'Passed', mocked: 'Mocked' };
const VIEWS = ['intercept', 'rules', 'index', 'findings'];
const openSettings = () => chrome.runtime.openOptionsPage();
const openWorkspace = () => chrome.tabs.create({ url: chrome.runtime.getURL('workspace.html') });
const pathOf = (url) => { try { const u = new URL(url); return u.pathname + u.search; } catch { return url; } };

function browserLabel() {
  const b = navigator.userAgentData?.brands?.find((x) => /Google Chrome|Microsoft Edge|Chromium/.test(x.brand));
  if (b) return `${b.brand} ${b.version}`;
  const m = /Chrome\/(\d+)/.exec(navigator.userAgent);
  return m ? `Chrome ${m[1]}` : '';
}

// ---------- State updates ----------
function onState(state) {
  ui.state = state;
  // Drop drafts for requests that are no longer paused (completion or disarm clears them).
  const live = new Set(state.paused.map((r) => r.id));
  for (const id of ui.drafts.keys()) if (!live.has(id)) { ui.drafts.delete(id); ui.reveal.forEach((k) => k.startsWith(id + ':') && ui.reveal.delete(k)); }
  const exists = live.has(ui.selected) || state.completed.some((s) => s.id === ui.selected);
  if (!exists) ui.selected = null;
  if (!ui.selected) {
    const first = [...state.paused].sort((a, b) => a.pausedAt - b.pausedAt).find((r) => r.state === 'paused');
    if (first) ui.selected = first.id;
  }
  renderTop();
  renderNotices();
  renderQueue();
  renderEditor();
  if (ui.view === 'rules') renderRules();
  if (ui.view === 'index') renderIndex();
  if (ui.view === 'findings') renderFindings();
  const open = Object.values(state.findings || {}).filter((f) => !f.dismissed);
  const fc = $('findingsCount');
  const serious = open.filter((f) => f.severity === 'high' || f.severity === 'medium').length;
  fc.hidden = !open.length;
  fc.textContent = String(open.length);
  fc.classList.toggle('quiet', !serious);
}

// ---------- Top bar and tab line ----------
async function refreshPeek() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    ui.peek = tab ? await call('peek', { tabId: tab.id }) : null;
  } catch { ui.peek = null; }
  renderTop();
}

function renderTop() {
  const st = ui.state;
  if (!st) return;
  const armed = st.armed;
  document.body.classList.toggle('is-armed', !!armed);
  const sw = $('masterSwitch');
  sw.setAttribute('aria-checked', String(st.interceptOn));
  $('masterLabel').textContent = st.interceptOn ? 'Intercept on' : 'Intercept off';

  const btn = $('armBtn');
  const origin = $('tabOrigin');
  const rule = $('tabRule');
  if (armed) {
    origin.textContent = armed.origin;
    const elsewhere = ui.peek && ui.peek.tabId !== armed.tabId;
    const names = st.rules.filter((r) => r.enabled && r.appOrigin === armed.origin).map((r) => r.name);
    rule.textContent = elsewhere
      ? 'Armed in another tab'
      : names.length ? `Armed. Rule${names.length > 1 ? 's' : ''}: ${names.join(', ')}` : 'Armed, but no enabled rule uses this app origin';
    btn.textContent = 'Disarm';
    btn.className = 'btn';
    btn.disabled = false;
  } else {
    const p = ui.peek;
    origin.textContent = p?.origin || 'This page can’t be armed';
    rule.textContent = !p?.origin
      ? 'Open your test app over http or https'
      : p.matchingRules.length ? `Matching rule: ${p.matchingRules.join(', ')}` : 'No rule uses this origin yet';
    btn.textContent = 'Arm this tab';
    btn.className = 'btn primary mint';
    btn.disabled = !p?.origin;
  }
  const n = st.paused.filter((r) => r.state === 'paused').length;
  const c = $('pausedCount');
  c.hidden = !n;
  c.textContent = String(n);
}

$('armBtn').addEventListener('click', async () => {
  if (ui.state?.armed) return act(() => call('disarm'));
  if (!ui.peek) return;
  await act(() => call('arm', { tabId: ui.peek.tabId }), 'Armed. Chrome shows a debugging bar while Pawse is armed.');
});

$('masterSwitch').addEventListener('click', () => {
  const on = !ui.state?.interceptOn;
  const paused = ui.state?.paused.filter((r) => r.state === 'paused').length || 0;
  act(() => call('setIntercept', { on }), on ? 'Intercept on.' : paused ? `Intercept off. Released ${paused} paused request${paused > 1 ? 's' : ''} unchanged.` : 'Intercept off. Requests pass through.');
});

function renderNotices() {
  const box = $('notices');
  box.replaceChildren();
  const list = (ui.state?.notices || []).slice(0, 2);
  if (!list.length) return;
  box.append(
    ...list.map((n) => h('div', { class: `notice ${n.kind === 'warn' ? 'warn' : ''}` }, h('p', { text: n.text }))),
    h('div', { class: 'row end' }, h('button', { class: 'linklike small', type: 'button', text: 'Dismiss', onclick: () => call('dismissNotices') })),
  );
}

// ---------- View tabs ----------
for (const v of VIEWS) {
  $(`tab-${v}`).addEventListener('click', () => showView(v));
}
$('openSettings').addEventListener('click', openSettings);
$('openWorkspace').addEventListener('click', openWorkspace);
$('starGithub').addEventListener('click', () => chrome.tabs.create({ url: GITHUB_URL }));
$('rateReview').addEventListener('click', () => chrome.tabs.create({ url: REVIEW_URL }));
document.querySelector('.views').addEventListener('keydown', (e) => {
  const order = VIEWS;
  const i = order.indexOf(ui.view);
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    const next = order[(i + (e.key === 'ArrowRight' ? 1 : order.length - 1)) % order.length];
    showView(next);
    $(`tab-${next}`).focus();
  }
});
function showView(v) {
  ui.view = v;
  for (const x of VIEWS) {
    $(`tab-${x}`).setAttribute('aria-selected', String(x === v));
    $(`tab-${x}`).tabIndex = x === v ? 0 : -1;
    $(`view-${x}`).hidden = x !== v;
  }
  if (v === 'rules') renderRules(true);
  if (v === 'index') renderIndex(true);
  if (v === 'findings') renderFindings(true);
}

// ---------- Queue ----------
function renderQueue() {
  const st = ui.state;
  const box = $('queue');
  box.replaceChildren();
  const paused = [...st.paused].sort((a, b) => a.pausedAt - b.pausedAt);
  const recent = st.completed.slice(0, 8);

  if (!paused.length) {
    if (!st.rules.length) {
      box.append(h('div', { class: 'empty' },
        h('strong', { text: 'Add a rule to start' }),
        'A rule names your app origin, API origin, method and path.',
        h('br'), h('button', { class: 'btn', type: 'button', text: 'Add a rule', onclick: () => { showView('rules'); openRuleForm(); } })));
    } else if (!st.armed) {
      box.append(h('div', { class: 'empty' }, h('strong', { text: 'No tab is armed' }), 'Open your test app, then select Arm this tab.'));
    } else if (!st.interceptOn) {
      box.append(h('div', { class: 'empty' }, h('strong', { text: 'Intercept is off' }), 'Requests pass through. Turn intercept on to pause matching requests.'));
    } else {
      const apis = st.activeApiOrigins || [];
      box.append(h('div', { class: 'empty' }, h('strong', { text: 'Waiting for a matching request' }),
        `Use ${st.armed.origin} to trigger an API call.`,
        apis.length ? h('div', { class: 'small', style: 'margin-top:6px' }, `Pausing calls to ${apis.join(', ')}`) : null));
    }
  } else {
    box.append(h('div', { class: 'qhead' }, h('h3', { text: `Paused (${paused.length})` })));
    for (const r of paused) {
      box.append(h('button', {
        class: 'qrow paused', type: 'button', 'aria-current': String(ui.selected === r.id),
        onclick: () => select(r.id),
      },
      h('span', { class: 'method' }, r.method, r.stage === 'response' ? h('span', { class: 'pill resp', text: `RESP ${r.status}` }) : null),
      h('span', { class: 'qpath', text: pathOf(r.url), title: r.url }),
      h('span', { class: 'qmeta' }, r.state === 'submitting' ? h('span', { class: 'pill paused', text: 'Sending' }) : h('span', { class: 'timer', 'data-deadline': r.deadline, text: `${mmss(r.deadline - Date.now())} left` }))));
    }
  }

  const misses = st.armed ? st.misses || [] : [];
  if (misses.length) {
    box.append(h('div', { class: 'qhead' }, h('h3', { text: 'Seen but not paused' }),
      h('button', { class: 'linklike small', type: 'button', text: 'Dismiss', onclick: () => call('clearMisses') })));
    for (const m of misses) {
      const rule = st.rules.find((r) => r.id === m.ruleId);
      box.append(h('div', { class: 'miss' },
        h('div', { class: 'miss-top' }, h('span', { class: 'method', text: m.method }), h('span', { class: 'qpath', text: m.url, title: m.url })),
        h('p', { text: m.reason }),
        rule && m.fix ? h('button', { class: 'btn tiny', type: 'button', text: m.fix.apiOrigin ? `Use ${m.fix.apiOrigin} in this rule` : 'Pause any method in this rule',
          onclick: () => { showView('rules'); openRuleForm({ ...rule, ...m.fix }, m.url); } }) : null));
    }
  }

  const rbox = $('recent');
  rbox.replaceChildren();
  if (recent.length) {
    rbox.append(h('div', { class: 'qhead' }, h('h3', { text: 'Recent' }), h('button', { class: 'linklike small', type: 'button', text: 'Clear', onclick: () => call('clearHistory') })));
    for (const s of recent) {
      const cls = s.outcome === 'dropped' ? 'dropped' : s.blockedRedirect ? 'blocked' : ['timeout', 'expired', 'released'].includes(s.outcome) ? 'warn' : ['forwarded-edited', 'response-edited', 'mocked'].includes(s.outcome) ? 'edited' : 'ok';
      rbox.append(h('button', { class: 'qrow', type: 'button', 'aria-current': String(ui.selected === s.id), onclick: () => select(s.id) },
        h('span', { class: 'method' }, s.method, s.stage === 'response' ? h('span', { class: 'pill resp', text: 'RESP' }) : null),
        h('span', { class: 'qpath', text: pathOf(s.url), title: s.url }),
        h('span', { class: 'qmeta' }, h('span', { class: `pill ${cls}`, text: `${SHORT[s.outcome] || s.outcome}${s.status ? ' ' + s.status : ''}` }))));
    }
  }
}

function select(id) {
  ui.selected = id;
  ui.subtab = 'body';
  renderQueue();
  renderEditor(true);
}

setInterval(() => {
  for (const el of document.querySelectorAll('.timer[data-deadline]')) {
    const left = Number(el.dataset.deadline) - Date.now();
    el.textContent = `${mmss(left)} left`;
    el.classList.toggle('low', left < 20000);
  }
}, 1000);

// ---------- Editor ----------
const isResp = (rec) => rec.stage === 'response';
const advanced = () => !!ui.state?.settings?.advancedHeaders;
const autoFormat = () => ui.state?.settings?.autoFormat !== false;

function draftFor(rec) {
  if (!ui.drafts.has(rec.id)) {
    let d;
    if (rec.draft) d = clone(rec.draft);
    else if (isResp(rec)) d = { status: rec.status, body: displayBody(rec.respBody, autoFormat()), headers: rec.respHeaders.map((x) => ({ ...x })) };
    else {
      d = {
        body: displayBody(rec.body, autoFormat()), headers: rec.headers.map((x) => ({ ...x })), query: (rec.query || []).map((x) => ({ ...x })),
        catchResponse: false, mock: { status: 200, contentType: 'application/json', body: '{\n  "ok": true\n}' },
      };
    }
    ui.drafts.set(rec.id, d);
  }
  return ui.drafts.get(rec.id);
}
let draftTimer = null;
function saveDraft(rec) {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => call('draft', { id: rec.id, draft: ui.drafts.get(rec.id) }).catch(() => {}), 300);
}

function currentChanges(rec) {
  const d = draftFor(rec);
  const hs = d.headers.filter((x) => x.name.trim());
  if (isResp(rec)) {
    return {
      hc: headerChanges(rec.respHeaders, hs), bc: bodyChanges(rec.respBody, d.body), qc: [],
      sc: Number(d.status) !== rec.status ? [{ before: rec.status, after: Number(d.status) }] : [],
    };
  }
  return { hc: headerChanges(rec.headers, hs), bc: rec.hasBody ? bodyChanges(rec.body, d.body) : [], qc: queryChanges(rec.query, d.query || []), sc: [] };
}

function renderEditor(force = false) {
  const box = $('editor');
  const st = ui.state;
  const rec = st.paused.find((r) => r.id === ui.selected);
  const snap = !rec && st.completed.find((s) => s.id === ui.selected);
  const key = rec ? `p:${rec.id}:${rec.state}:${ui.subtab}:${st.index[rec.endpointKey]?.intercept}:${advanced()}` : snap ? `c:${snap.id}:${snap.status}:${snap.error}:${snap.blockedRedirect}:${snap.redirectedTo}` : '';
  if (!force && key === ui.editorKey) return;
  // Don't rebuild under the tester's cursor.
  if (!force && rec && ui.editorKey.startsWith(`p:${rec.id}:paused:${ui.subtab}`) && rec.state === 'paused' && box.contains(document.activeElement)) return;
  ui.editorKey = key;
  box.replaceChildren();
  if (rec) box.append(...pausedEditor(rec));
  else if (snap) box.append(...completedView(snap));
}

function pausedEditor(rec) {
  const d = draftFor(rec);
  const locked = rec.state !== 'paused';
  const idx = ui.state.index[rec.endpointKey];
  const resp = isResp(rec);
  const tabsFor = resp ? { body: 'Body', headers: 'Headers', changes: 'Changes' } : { body: 'Body', query: 'Query', headers: 'Headers', mock: 'Mock', changes: 'Changes' };
  if (!tabsFor[ui.subtab]) ui.subtab = 'body';

  const statusInput = resp ? h('input', {
    class: 'status-input mono', type: 'number', min: '100', max: '599', value: String(d.status), disabled: locked, 'aria-label': 'Response status',
    oninput: (e) => { d.status = e.target.value; refreshMarkers(rec); saveDraft(rec); },
  }) : null;
  const dest = h('div', { class: 'dest' },
    h('div', { class: 'url' }, resp ? h('span', { class: 'pill resp', text: 'Response' }) : null, h('strong', { text: ' ' + rec.method + ' ' }), rec.url),
    h('div', { class: 'sub' },
      h('span', { text: `Rule: ${rec.ruleName}` }),
      resp ? h('label', { class: 'inline' }, 'Status ', statusInput, h('span', { class: 'muted', text: ` API sent ${rec.status}` })) : null,
      rec.isRedirectHop ? h('span', { class: 'pill warn', text: 'Redirect hop: Chrome sends the original body and headers' }) : null,
      rec.priorEdits && !locked ? h('button', { class: 'btn tiny', type: 'button', text: 'Apply previous edits', onclick: () => applyPriorEdits(rec) }) : null,
      h('span', { text: resp ? 'The app is waiting for this response' : 'Method and path are fixed; the query is editable' })));

  const tabs = h('div', { class: 'subtabs', role: 'tablist', 'aria-label': resp ? 'Response parts' : 'Request parts' });
  const pane = h('div', { class: 'pane', role: 'tabpanel' });
  for (const t of Object.keys(tabsFor)) {
    tabs.append(h('button', {
      type: 'button', role: 'tab', 'aria-selected': String(ui.subtab === t), id: `sub-${t}`,
      onclick: () => { ui.subtab = t; renderEditor(true); },
    }, tabsFor[t], t === 'changes' ? h('span', { class: 'chg-count' }) : t === 'query' && rec.query?.length ? h('span', { class: 'muted', text: ` ${rec.query.length}` }) : null));
  }

  if (ui.subtab === 'body') pane.append(resp ? bodyPane(rec, d, locked, rec.respBody, rec.respContentType, 'Response body') : bodyPane(rec, d, locked, rec.body, rec.contentType, 'Request body'));
  else if (ui.subtab === 'query') pane.append(queryPane(rec, d, locked));
  else if (ui.subtab === 'headers') pane.append(headersPane(rec, d, locked));
  else if (ui.subtab === 'mock') pane.append(mockPane(rec, d, locked));
  else pane.append(changesPane(rec));

  const fwd = h('button', { class: 'btn primary mint', type: 'button', id: 'fwdBtn', disabled: locked, onclick: () => decide(rec, 'forward') }, 'Forward');
  const decideBar = h('div', { class: 'decide' },
    fwd,
    h('button', { class: 'btn', type: 'button', disabled: locked, onclick: () => decide(rec, 'original'), text: resp ? 'Pass original' : 'Forward original' }),
    h('button', { class: 'btn danger drop', type: 'button', disabled: locked, onclick: () => decide(rec, 'drop'), text: 'Drop' }));
  const catchRow = resp ? null : h('label', { class: 'check catch' },
    h('input', { type: 'checkbox', checked: d.catchResponse, disabled: locked, onchange: (e) => { d.catchResponse = e.target.checked; saveDraft(rec); } }),
    'Also pause the response when it comes back');

  const toolsRow = locked ? null : toolsBar(rec, d);

  const pausing = idx?.intercept !== false;
  const toggle = h('div', { class: 'endpoint-toggle' },
    h('span', {}, 'Pause ', h('span', { class: 'mono', text: `${rec.method} ${rec.pathTemplate}` }), ' next time'),
    h('button', {
      class: 'switch small', role: 'switch', type: 'button', 'aria-checked': String(pausing),
      'aria-label': `Pause ${rec.method} ${rec.pathTemplate} next time`,
      onclick: () => act(() => call('indexUpdate', { key: rec.endpointKey, patch: { intercept: !pausing } }),
        pausing ? `${rec.method} ${rec.pathTemplate} will pass through from now on. Turn it back on in API index.` : 'This API will pause again.'),
    }, h('span', { class: 'track', 'aria-hidden': 'true' }, h('span', { class: 'thumb' }))));

  queueMicrotask(() => refreshMarkers(rec));
  return [dest, tabs, pane, toolsRow, toggle, catchRow ? h('div', { class: 'catch-row' }, catchRow) : null, decideBar].filter(Boolean);
}

function applyPriorEdits(rec) {
  const d = draftFor(rec);
  const prior = rec.priorEdits;
  for (const c of prior.headerChanges) {
    const i = d.headers.findIndex((x) => x.name.toLowerCase() === c.name.toLowerCase());
    if (c.kind === 'removed') { if (i >= 0) d.headers.splice(i, 1); }
    else if (i >= 0) d.headers[i] = { ...d.headers[i], value: c.after };
    else d.headers.push({ name: c.name, value: c.after });
  }
  if (prior.body != null && rec.hasBody) d.body = displayBody(prior.body, autoFormat());
  saveDraft(rec);
  ui.subtab = 'changes';
  renderEditor(true);
  toast('Applied the previous hop’s edits. Review them, then forward.');
}

function refreshMarkers(rec) {
  const { hc, bc, qc, sc } = currentChanges(rec);
  const n = hc.length + bc.filter((c) => c.kind !== 'reformatted').length + qc.length + sc.length;
  const cc = document.querySelector('.chg-count');
  if (cc) cc.textContent = n ? ` (${n})` : '';
  const fwd = $('fwdBtn');
  if (fwd) fwd.textContent = isResp(rec) ? (n ? 'Send edited response' : 'Pass response') : n ? 'Forward with edits' : 'Forward';
}

// Copy as cURL / fetch, and a JWT inspector when the request carries one.
function toolsBar(rec, d) {
  const resp = isResp(rec);
  const reqForCopy = () => ({ method: rec.method, url: rec.url, headers: d.headers.filter((x) => x.name.trim()), body: resp ? null : (rec.hasBody ? d.body : null) });
  const jwt = !resp && firstJwt(rec, d);
  return h('div', { class: 'tools-bar' },
    resp ? null : h('button', { class: 'btn tiny ghost', type: 'button', text: 'Copy as cURL', onclick: () => copyText(toCurl(reqForCopy(), copyOpts()), 'cURL command') }),
    resp ? null : h('button', { class: 'btn tiny ghost', type: 'button', text: 'Copy as fetch', onclick: () => copyText(toFetch(reqForCopy(), copyOpts()), 'fetch call') }),
    resp ? null : h('button', { class: 'btn tiny ghost', type: 'button', text: 'Copy as Postman', onclick: () => copyText(JSON.stringify(collectionFromSnap(snapForExport(rec, d)), null, 2), 'Postman collection') }),
    h('button', { class: 'btn tiny ghost', type: 'button', text: 'Decode', onclick: () => openDecoder(firstDecodable(rec, d)) }),
    jwt ? h('button', { class: 'btn tiny ghost', type: 'button', text: 'Inspect JWT', onclick: () => openJwt(rec, jwt) }) : null);
}
function copyOpts() { return { redactAuth: ui.state?.settings?.redactCopies !== false, includeManaged: false }; }
// A lightweight snapshot for Postman export of a request currently being edited.
function snapForExport(rec, d) {
  return { method: rec.method, pathTemplate: rec.pathTemplate, url: rec.url, sentHeaders: (d.headers || rec.headers).filter((x) => x.name.trim()),
    sentBody: rec.hasBody ? d.body : null, contentType: rec.contentType, ruleName: rec.ruleName, outcome: 'captured' };
}
function firstDecodable(rec, d) {
  // Suggest the first header value or body chunk that looks encoded.
  for (const hd of (d?.headers || rec.headers || [])) if (detect(hd.value).length) return hd.value;
  return '';
}
async function copyText(text, what) {
  try { await navigator.clipboard.writeText(text); toast(`Copied the ${what}.${/REDACTED/.test(text) ? ' Credentials were redacted.' : ''}`); }
  catch { const ta = h('textarea', { value: text, style: 'position:fixed;opacity:0' }); document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove(); toast(`Copied the ${what}.`); }
}
function firstJwt(rec, d) {
  for (const hd of d.headers) { const t = findJwt(hd.value); if (t) return { token: t, source: `header ${hd.name}`, headerName: hd.name }; }
  if (rec.hasBody && d.body) { const t = findJwt(d.body); if (t) return { token: t, source: 'body' }; }
  return null;
}

function bodyPane(rec, d, locked, original, contentType, label) {
  if (!isResp(rec) && !rec.hasBody) return h('p', { class: 'muted', text: 'This request has no body. You can still edit its query and headers.' });
  if (rec.bodyReadOnly) return h('div', {},
    h('p', { class: 'muted small', style: 'margin:0 0 6px', text: 'Multipart upload. The body is shown read-only; edit the headers instead.' }),
    h('pre', { class: 'code', text: rec.body || '(binary multipart body, not shown)' }));
  const json = isJsonType(contentType) || tryParseJson(original ?? '').ok;
  const syntax = h('div', { class: 'syntax', 'aria-live': 'polite' });
  const check = () => {
    if (!json) { syntax.textContent = ''; return; }
    const p = tryParseJson(d.body ?? '');
    syntax.className = `syntax ${p.ok ? 'good' : 'bad'}`;
    syntax.textContent = p.ok ? 'Valid JSON' : `JSON error: ${p.error}. You can still send it as written.`;
  };
  const ta = h('textarea', {
    class: 'body-editor', spellcheck: 'false', 'aria-label': label, value: d.body ?? '', readonly: locked,
    oninput: (e) => { d.body = e.target.value; check(); refreshMarkers(rec); saveDraft(rec); },
  });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      const s = ta.selectionStart;
      ta.setRangeText('  ', s, ta.selectionEnd, 'end');
      ta.dispatchEvent(new Event('input'));
    }
  });
  check();
  const setBody = (v) => { d.body = v; ta.value = d.body ?? ''; check(); refreshMarkers(rec); saveDraft(rec); };
  const insertAtCursor = (text) => {
    const start = ta.selectionStart ?? ta.value.length;
    ta.setRangeText(text, start, ta.selectionEnd ?? start, 'end');
    ta.dispatchEvent(new Event('input'));
    ta.focus();
  };
  const snippets = locked ? null : snippetMenu(json, d, (id, path) => {
    if (json && path) {
      const r = setJsonField(d.body, path, JSON.stringify(snippetJsonValue(id)));
      if (r.ok) { setBody(prettyJson(r.body)); toast(`Set ${path} to the ${SNIPPETS.find((x) => x.id === id).label.toLowerCase()} value.`); }
      else toast(r.error);
    } else {
      const sv = snippetJsonValue(id);
      insertAtCursor(typeof sv === 'string' ? sv : JSON.stringify(sv));
    }
  });
  const tools = h('div', { class: 'row', style: 'margin-top:8px' },
    json ? h('button', { class: 'btn tiny', type: 'button', disabled: locked, text: 'Format JSON', onclick: () => {
      if (!tryParseJson(d.body ?? '').ok) return toast('Fix the JSON error before formatting.');
      setBody(prettyJson(d.body));
    } }) : null,
    json ? h('button', { class: 'btn tiny ghost', type: 'button', disabled: locked, text: 'Compact', onclick: () => {
      if (!tryParseJson(d.body ?? '').ok) return toast('Fix the JSON error first.');
      setBody(minifyJson(d.body));
    } }) : null,
    h('button', { class: 'btn tiny ghost', type: 'button', disabled: locked, text: 'Reset body', onclick: () => setBody(displayBody(original, autoFormat())) }),
    snippets,
    h('span', { class: 'spacer' }),
    h('span', { class: 'muted small', text: contentType || 'No content type' }));
  const note = json && autoFormat() ? h('p', { class: 'muted small', style: 'margin:6px 0 0', text: 'Shown formatted. If you only change whitespace, Pawse sends the original bytes.' }) : null;
  return h('div', {}, ta, syntax, tools, note);
}

// A dropdown of boundary-value / fuzzing snippets. For JSON bodies it targets a chosen field.
function snippetMenu(json, d, onPick) {
  const details = h('details', { class: 'snip' });
  const summary = h('summary', { class: 'btn tiny' }, 'Test values');
  const body = h('div', { class: 'snip-pop' });
  if (json) {
    const paths = leafPaths(d.body || '');
    const sel = h('select', { class: 'snip-field', 'aria-label': 'Field to set' }, h('option', { value: '', text: 'Insert at cursor' }), paths.map((p) => h('option', { value: p, text: p })));
    body.append(h('label', { class: 'snip-target' }, 'Target ', sel));
    body.dataset.hasSel = '1';
    body._sel = sel;
  }
  for (const g of SNIPPET_GROUPS) {
    body.append(h('div', { class: 'snip-group' }, h('div', { class: 'snip-gtitle', text: g.title }),
      h('div', { class: 'snip-chips' }, g.ids.map((id) => h('button', { class: 'chip', type: 'button', text: SNIPPETS.find((x) => x.id === id).label,
        onclick: () => { onPick(id, body._sel ? body._sel.value : ''); details.open = false; } })))));
  }
  details.append(summary, body);
  return details;
}

function kvRows(list, locked, rec, { readOnly = () => false, sensitive = () => false, nameLabel = 'Name', onChange }) {
  const box = h('div', { class: 'hdr-list' });
  list.forEach((row, i) => {
    const revealKey = `${rec.id}:${row.name.toLowerCase()}`;
    const masked = sensitive(row.name) && !ui.reveal.has(revealKey);
    if (readOnly(row.name)) {
      box.append(h('div', { class: 'hdr locked', title: 'Chrome manages this header' },
        h('span', { class: 'hname', text: row.name }),
        h('span', { class: 'hval', text: masked ? '••••••••' : row.value }),
        h('span', { class: 'lock', text: 'Chrome' })));
      return;
    }
    const name = h('input', { value: row.name, 'aria-label': nameLabel, spellcheck: 'false', disabled: locked,
      oninput: (e) => { row.name = e.target.value; onChange(); } });
    const val = h('input', { value: row.value, 'aria-label': `${row.name || nameLabel} value`, spellcheck: 'false', type: masked ? 'password' : 'text', autocomplete: 'off', disabled: locked,
      oninput: (e) => { row.value = e.target.value; onChange(); } });
    const actions = h('div', { class: 'hdr-actions' },
      sensitive(row.name) ? h('button', { class: 'icon-btn', type: 'button', text: masked ? 'Show' : 'Hide', 'aria-label': `${masked ? 'Show' : 'Hide'} ${row.name} value`,
        onclick: () => { masked ? ui.reveal.add(revealKey) : ui.reveal.delete(revealKey); renderEditor(true); } }) : null,
      h('button', { class: 'icon-btn remove', type: 'button', text: 'Remove', disabled: locked, 'aria-label': `Remove ${row.name}`,
        onclick: () => { list.splice(i, 1); onChange(); renderEditor(true); } }));
    box.append(h('div', { class: 'hdr' }, name, val, actions));
  });
  return box;
}

function headersPane(rec, d, locked) {
  const resp = isResp(rec);
  const adv = advanced();
  const onChange = () => { refreshMarkers(rec); saveDraft(rec); };
  const list = kvRows(d.headers, locked, rec, {
    readOnly: (n) => (resp ? isReadOnlyResponseHeader(n, adv) : isReadOnlyHeader(n, adv)),
    sensitive: isSensitiveHeader, nameLabel: 'Header name', onChange,
  });
  const tools = h('div', { class: 'row', style: 'margin-top:10px' },
    h('button', { class: 'btn tiny', type: 'button', disabled: locked, text: 'Add header', onclick: () => {
      d.headers.push({ name: '', value: '' }); saveDraft(rec); renderEditor(true);
      const inputs = document.querySelectorAll('.hdr:not(.locked) input'); inputs[inputs.length - 2]?.focus();
    } }),
    h('button', { class: 'btn tiny ghost', type: 'button', disabled: locked, text: 'Reset headers', onclick: () => {
      d.headers = (resp ? rec.respHeaders : rec.headers).map((x) => ({ ...x })); saveDraft(rec); renderEditor(true);
    } }));
  const note = h('p', { class: 'muted small', style: 'margin:10px 0 0' },
    adv
      ? (resp ? 'Advanced header editing is on: Set-Cookie can be changed. Content-Length and encoding are recomputed by Chrome.' : 'Advanced header editing is on: Cookie, Origin, Referer and User-Agent can be changed. Credential values are masked until you show them.')
      : (resp ? 'Set-Cookie is locked. ' : 'Cookie, Origin, Referer and User-Agent are locked. '),
    adv ? null : h('button', { class: 'linklike small', type: 'button', text: 'Turn on Advanced header editing in Settings', onclick: openSettings }));
  return h('div', {}, list, tools, note);
}

function queryPane(rec, d, locked) {
  const onChange = () => { refreshMarkers(rec); saveDraft(rec); };
  const list = d.query.length ? kvRows(d.query, locked, rec, { sensitive: isSensitiveKey, nameLabel: 'Parameter name', onChange }) : h('p', { class: 'muted', text: 'This request has no query string. Add a parameter to send one.' });
  const tools = h('div', { class: 'row', style: 'margin-top:10px' },
    h('button', { class: 'btn tiny', type: 'button', disabled: locked, text: 'Add parameter', onclick: () => {
      d.query.push({ name: '', value: '' }); saveDraft(rec); renderEditor(true);
      const inputs = document.querySelectorAll('.hdr:not(.locked) input'); inputs[inputs.length - 2]?.focus();
    } }),
    h('button', { class: 'btn tiny ghost', type: 'button', disabled: locked, text: 'Reset query', onclick: () => {
      d.query = (rec.query || []).map((x) => ({ ...x })); saveDraft(rec); renderEditor(true);
    } }));
  return h('div', {}, list, tools, h('p', { class: 'muted small', style: 'margin:10px 0 0', text: 'Values are shown decoded and re-encoded when sent.' }));
}

function mockPane(rec, d, locked) {
  const m = d.mock;
  const save = () => saveDraft(rec);
  const statusIn = h('input', { class: 'mono', type: 'number', min: '100', max: '599', value: String(m.status), disabled: locked, oninput: (e) => { m.status = e.target.value; save(); } });
  const ctIn = h('input', { class: 'mono', value: m.contentType, disabled: locked, oninput: (e) => { m.contentType = e.target.value; save(); } });
  const bodyIn = h('textarea', { class: 'body-editor', spellcheck: 'false', value: m.body, readonly: locked, 'aria-label': 'Mock response body', oninput: (e) => { m.body = e.target.value; save(); } });
  return h('div', { class: 'form flat' },
    h('p', { class: 'muted small', style: 'margin:0', text: 'Answer this request yourself. The API is not contacted; the app receives this response.' }),
    h('div', { class: 'two' }, h('label', { class: 'field' }, 'Status', statusIn), h('label', { class: 'field' }, 'Content type', ctIn)),
    h('label', { class: 'field' }, 'Body', bodyIn),
    h('div', { class: 'row' },
      h('button', { class: 'btn primary', type: 'button', disabled: locked, text: 'Respond with mock', onclick: () => decide(rec, 'mock') }),
      h('span', { class: 'muted small', text: 'For every call, add a rule with mode Mock.' })));
}

function changeList(hc, bc, qc = [], sc = [], prefix = '') {
  const items = [];
  for (const c of sc) items.push(h('li', {}, h('span', { class: 'kind changed', text: 'changed' }), h('span', { class: 'what', text: 'Status' }), h('span', { class: 'detail', text: `${c.before}  →  ${c.after}` })));
  for (const c of qc) {
    const detail = c.sensitive ? (c.kind === 'removed' ? 'Parameter removed' : 'Value masked') : c.kind === 'removed' ? `was ${c.before ?? ''}` : c.kind === 'added' ? c.after ?? '' : `${c.before ?? ''}  →  ${c.after ?? ''}`;
    items.push(h('li', {}, h('span', { class: `kind ${c.kind}`, text: c.kind }), h('span', { class: 'what', text: `?${c.name}` }), h('span', { class: 'detail', text: detail })));
  }
  for (const c of hc) {
    const detail = c.sensitive
      ? (c.kind === 'removed' ? 'Header removed' : c.kind === 'added' ? 'New value, masked' : 'Value changed, masked')
      : c.kind === 'removed' ? `was ${c.before ?? ''}` : c.kind === 'added' ? c.after ?? '' : `${c.before ?? ''}  →  ${c.after ?? ''}`;
    items.push(h('li', {}, h('span', { class: `kind ${c.kind}`, text: c.kind }), h('span', { class: 'what', text: prefix + c.name }), h('span', { class: 'detail', text: detail })));
  }
  for (const c of bc) {
    const detail = c.kind === 'reformatted' ? 'Whitespace only, original bytes are sent' : c.kind === 'removed' ? `was ${c.before}` : c.kind === 'added' ? c.after : `${c.before}  →  ${c.after}`;
    items.push(h('li', {}, h('span', { class: `kind ${c.kind}`, text: c.kind }), h('span', { class: 'what', text: c.path === '(body)' ? `${prefix}Body` : prefix + c.path }), h('span', { class: 'detail', text: detail })));
  }
  return items;
}

function changesPane(rec) {
  const { hc, bc, qc, sc } = currentChanges(rec);
  const real = bc.filter((c) => c.kind !== 'reformatted');
  if (!hc.length && !real.length && !qc.length && !sc.length) return h('p', { class: 'muted', text: isResp(rec) ? 'No edits. The app receives the response the API sent.' : 'No edits. Forward sends the original request.' });
  return h('ul', { class: 'changes' }, changeList(hc, real, qc, sc));
}

async function decide(rec, action) {
  const d = draftFor(rec);
  const ct = isResp(rec) ? rec.respContentType : rec.contentType;
  if (action === 'forward' && (isResp(rec) || rec.hasBody) && isJsonType(ct) && !tryParseJson(d.body ?? '').ok) {
    toast('Sending a body with a JSON syntax error, as written.');
  }
  let edits = {};
  if (isResp(rec)) {
    if (action === 'forward') {
      if (!validStatus(d.status)) return toast('Enter a status between 100 and 599.');
      edits = { status: Number(d.status), body: d.body, headers: d.headers.filter((x) => x.name.trim()) };
    }
  } else if (action === 'forward') edits = { body: d.body, headers: d.headers.filter((x) => x.name.trim()), query: d.query, catchResponse: d.catchResponse };
  else if (action === 'original') edits = { catchResponse: d.catchResponse };
  else if (action === 'mock') {
    if (!validStatus(d.mock.status)) return toast('Enter a status between 100 and 599.');
    edits = { mock: { status: Number(d.mock.status), headers: [{ name: 'Content-Type', value: d.mock.contentType }], body: d.mock.body } };
  }
  const snap = await act(() => call('decide', { id: rec.id, action, edits }));
  if (snap) {
    ui.selected = snap.id;
    const label = isResp(rec)
      ? { forward: snap.outcome === 'response-edited' ? 'Sent the edited response to the app.' : 'Passed the response unchanged.', original: 'Passed the original response.', drop: 'Dropped the response.' }[action]
      : { forward: snap.outcome === 'forwarded-edited' ? 'Forwarded with edits.' : 'Forwarded unchanged.', original: 'Forwarded original.', drop: 'Dropped.', mock: `Answered with a mocked ${snap.status}.` }[action];
    toast(snap.outcome === 'expired' ? snap.error : label);
    const next = ui.state.paused.filter((r) => r.state === 'paused' && r.id !== rec.id).sort((a, b) => a.pausedAt - b.pausedAt)[0];
    if (next) ui.selected = next.id;
    renderQueue();
    renderEditor(true);
  }
}

function completedView(s) {
  const outcome = OUTCOME_LABEL[s.outcome] || s.outcome;
  const resp = s.stage === 'response';
  const dest = h('div', { class: 'dest' },
    h('div', { class: 'url' }, resp ? h('span', { class: 'pill resp', text: 'Response' }) : null, h('strong', { text: ' ' + s.method + ' ' }), s.sentUrl || s.url),
    h('div', { class: 'sub' }, h('span', { class: `pill ${s.outcome === 'dropped' ? 'dropped' : 'ok'}`, text: outcome }), h('span', { text: `${resp ? 'App received' : 'Response'}: ${responseLabel(s)}` })));
  const kv = h('dl', { class: 'kv' },
    h('dt', { text: 'Rule' }), h('dd', { text: s.ruleName || '' }),
    h('dt', { text: 'Paused' }), h('dd', { text: new Date(s.pausedAt).toLocaleTimeString() }),
    h('dt', { text: 'Decided' }), h('dd', { text: new Date(s.decidedAt).toLocaleTimeString() }),
    resp ? [h('dt', { text: 'API sent' }), h('dd', { text: String(s.originalStatus) })] : null,
    s.redirectedTo ? [h('dt', { text: 'Redirected' }), h('dd', { text: s.redirectedTo })] : null,
    s.blockedRedirect ? [h('dt', { text: 'Blocked' }), h('dd', { text: s.blockedRedirect })] : null,
    s.error ? [h('dt', { text: 'Note' }), h('dd', { text: s.error })] : null);
  const pane = h('div', { class: 'pane' }, kv);
  const r = s.responseChanges;
  const items = resp && r
    ? changeList(r.headerChanges || [], (r.bodyChanges || []).filter((c) => c.kind !== 'reformatted'), [], r.statusBefore !== r.statusAfter ? [{ before: r.statusBefore, after: r.statusAfter }] : [])
    : changeList(s.headerChanges || [], (s.bodyChanges || []).filter((c) => c.kind !== 'reformatted'), s.queryChanges || []);
  pane.append(h('div', { class: 'section-title', text: 'Changes' }), items.length ? h('ul', { class: 'changes' }, items) : h('p', { class: 'muted small', style: 'margin:0', text: 'No edits.' }));
  if (resp || s.outcome === 'mocked') {
    if (s.responseHeaders?.length) pane.append(h('div', { class: 'section-title', text: 'Response headers the app received (credentials redacted)' }), h('pre', { class: 'code', text: s.responseHeaders.map((x) => `${x.name}: ${x.value}`).join('\n') }));
    const rb = s.sentResponseBody ?? s.originalResponseBody;
    if (rb) pane.append(h('div', { class: 'section-title', text: 'Response body the app received (secret fields redacted)' }), h('pre', { class: 'code', text: rb }));
  } else {
    if (s.sentHeaders) {
      pane.append(h('div', { class: 'section-title', text: 'Headers sent (credentials redacted)' }),
        h('pre', { class: 'code', text: s.sentHeaders.map((x) => `${x.name}: ${x.value}`).join('\n') }));
    }
    const body = s.sentBody ?? s.originalBody;
    if (body) pane.append(h('div', { class: 'section-title', text: s.sentBody != null ? 'Body sent (secret fields redacted)' : 'Original body (secret fields redacted)' }), h('pre', { class: 'code', text: body }));
  }
  const fs = Object.values(ui.state.findings || {}).filter((f) => f.endpointKey === s.endpointKey && !f.dismissed);
  if (fs.length) {
    pane.append(h('div', { class: 'section-title', text: `Security findings for this API (${fs.length})` }),
      h('ul', { class: 'flist' }, fs.slice(0, 5).map((f) => h('li', {}, h('span', { class: `sev ${f.severity}`, text: f.severity }), h('span', { text: f.title })))),
      h('button', { class: 'linklike small', type: 'button', text: 'Open Findings', onclick: () => { ui.findingsQuery = s.pathTemplate; showView('findings'); } }));
  }
  const actions = h('div', { class: 'decide' },
    h('button', { class: 'btn primary', type: 'button', text: 'Copy report', onclick: () => openExport({ kind: 'request', snap: s }) }),
    h('button', { class: 'btn', type: 'button', text: 'Show in API index', onclick: () => { ui.indexQuery = s.pathTemplate; ui.openIndex.add(s.endpointKey); showView('index'); } }),
    h('button', { class: 'btn', type: 'button', text: 'Replay in Workspace', onclick: () => sendToRepeater(s) }));
  return [dest, pane, actions];
}

// ---------- Rules ----------
function openRuleForm(rule, testUrl) {
  const appGuess = ui.state?.armed?.origin || ui.peek?.origin || '';
  ui.ruleForm = rule ? { ...rule, testUrl: testUrl || rule.apiOrigin + samplePath(rule.path) } : {
    id: null, name: '', appOrigin: appGuess, apiOrigin: '', method: 'ANY', path: '/api/**', testUrl: '', enabled: true, stage: 'request', mode: 'pause',
  };
  ui.ruleForm.stage ||= 'request';
  ui.ruleForm.mode ||= 'pause';
  ui.ruleForm.group ||= '';
  ui.ruleForm.mock = sanitizeMock(ui.ruleForm.mock || DEFAULT_MOCK);
  ui.ruleForm.tamper = sanitizeTamper(ui.ruleForm.tamper || { actions: [], delayMs: 0 });
  renderRules(true);
  setTimeout(() => document.querySelector('#ruleName')?.focus(), 0);
}
function samplePath(p) { return String(p || '/').replace(/\*\*/g, 'items/1').replace(/\*/g, 'x').replace(/:[A-Za-z_]\w*|\{[A-Za-z_]\w*\}/g, '1'); }

function guardRender(viewId, flag, force) {
  const view = $(viewId);
  const ae = document.activeElement;
  if (!force && view.contains(ae) && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) {
    ui.dirty[flag] = true;
    if (!view.dataset.blurHook) {
      view.dataset.blurHook = '1';
      view.addEventListener('focusout', () => setTimeout(() => {
        if (ui.dirty[flag] && !view.contains(document.activeElement)) { ui.dirty[flag] = false; flag === 'rules' ? renderRules(true) : renderIndex(true); }
      }, 0));
    }
    return false;
  }
  ui.dirty[flag] = false;
  return true;
}

function renderRules(force = false) {
  if (!ui.state || !guardRender('view-rules', 'rules', force)) return;
  const st = ui.state;
  const view = $('view-rules');
  view.replaceChildren();
  view.append(h('div', { class: 'row', style: 'margin-bottom:10px' },
    h('p', { class: 'lead', style: 'margin:0;flex:1', text: 'Rules decide which requests Pawse pauses. Turn a rule off to stop pausing that API.' }),
    ui.ruleForm ? null : h('button', { class: 'btn', type: 'button', text: 'Add rule', onclick: () => openRuleForm() })));
  if (ui.ruleForm) view.append(ruleForm());

  const cards = h('div', { class: 'cards' });
  if (!st.rules.length && !ui.ruleForm) cards.append(h('div', { class: 'empty' }, h('strong', { text: 'No rules yet' }), 'Add one for the app and API you’re testing.'));
  for (const r of st.rules) {
    cards.append(h('div', { class: `card ${r.enabled ? '' : 'off'}` },
      h('div', { class: 'card-top' },
        h('button', { class: 'switch small', role: 'switch', type: 'button', 'aria-checked': String(!!r.enabled), 'aria-label': `Pause requests for ${r.name}`,
          onclick: () => saveRules(st.rules.map((x) => (x.id === r.id ? { ...x, enabled: !x.enabled } : x)), r.enabled ? `${r.name} is off.` : `${r.name} is on.`) },
        h('span', { class: 'track', 'aria-hidden': 'true' }, h('span', { class: 'thumb' }))),
        h('span', { class: 'card-name', text: r.name }),
        h('button', { class: 'btn tiny ghost', type: 'button', text: 'Edit', onclick: () => openRuleForm(r) }),
        h('button', { class: 'btn tiny ghost', type: 'button', text: 'Delete', onclick: () => {
          if (confirm(`Delete the rule ${r.name}?`)) saveRules(st.rules.filter((x) => x.id !== r.id), 'Rule deleted.');
        } })),
      h('div', { class: 'card-line', text: `${r.method === 'ANY' ? 'Any method' : r.method}  ${r.path}` }),
      h('div', { class: 'card-tags' },
        r.mode === 'mock'
          ? h('span', { class: 'pill edited', text: `Mock ${r.mock?.status || 200}${r.mock?.delayMs ? `, ${r.mock.delayMs} ms` : ''}` })
          : r.mode === 'tamper'
            ? h('span', { class: 'pill tamper', text: `Auto-tamper: ${r.tamper?.actions?.length || 0} action${(r.tamper?.actions?.length || 0) === 1 ? '' : 's'}${r.tamper?.delayMs ? `, ${r.tamper.delayMs} ms` : ''}` })
            : h('span', { class: 'pill ok', text: { request: 'Pauses requests', response: 'Pauses responses', both: 'Pauses requests and responses' }[r.stage || 'request'] }),
        r.group ? h('span', { class: 'pill group', text: r.group }) : null),
      h('dl', { class: 'card-origins' },
        h('dt', { text: 'App' }), h('dd', { text: r.appOrigin }),
        h('dt', { text: 'API' }), h('dd', { text: r.apiOrigin }))));
  }
  view.append(cards, h('div', { class: 'settings-link' },
    h('p', { class: 'muted small', style: 'margin:0', text: 'Release timeout, redirect blocking, header editing, and rule import/export are in Settings.' }),
    h('button', { class: 'btn tiny', type: 'button', text: 'Open Settings', onclick: openSettings })));
}

function ruleForm() {
  const f = ui.ruleForm;
  const preview = h('div', { class: 'match-preview', 'aria-live': 'polite' });
  const appErr = h('span', { class: 'err' });
  const apiErr = h('span', { class: 'err' });
  const hostWarn = h('div', { class: 'warnline' });

  const update = () => {
    const a = normalizeOrigin(f.appOrigin);
    const b = normalizeOrigin(f.apiOrigin);
    appErr.textContent = f.appOrigin && !a.ok ? a.error : '';
    apiErr.textContent = f.apiOrigin && !b.ok ? b.error : '';
    hostWarn.textContent = b.ok && !looksLikeTestHost(b.origin) ? 'This API host doesn’t look like a dev or staging environment. Pawse is meant for trusted test APIs.' : '';
    preview.replaceChildren();
    if (!a.ok || !b.ok || !f.path) { preview.className = 'match-preview no'; preview.textContent = 'Fill in both origins and a path to see an example match.'; return; }
    const testUrl = f.testUrl || b.origin + samplePath(f.path);
    const testMethod = f.method === 'ANY' ? 'GET' : f.method;
    const res = explainMatch({ ...f, appOrigin: a.origin, apiOrigin: b.origin }, { appOrigin: a.origin, method: testMethod, url: testUrl });
    preview.className = `match-preview ${res.ok ? 'ok' : 'no'}`;
    preview.append(h('div', { text: `${res.ok ? 'Pauses' : 'Doesn’t pause'}: ${testMethod} ${testUrl}` }));
    if (!res.ok) preview.append(h('ul', {}, res.reasons.map((x) => h('li', { text: x }))));
  };
  const bind = (key) => (e) => { f[key] = e.target.value; update(); };

  const methodSel = h('select', { id: 'ruleMethod', onchange: bind('method') }, METHODS.map((m) => h('option', { value: m, text: m === 'ANY' ? 'Any' : m })));
  methodSel.value = f.method;
  const mockBox = h('div', { class: 'mock-fields' });
  const renderMock = () => {
    mockBox.replaceChildren();
    if (f.mode !== 'mock') return;
    const m = f.mock;
    mockBox.append(
      h('div', { class: 'two' },
        h('label', { class: 'field' }, 'Status', h('input', { class: 'mono', type: 'number', min: '100', max: '599', value: String(m.status), oninput: (e) => { m.status = e.target.value; } })),
        h('label', { class: 'field' }, 'Content type', h('input', { class: 'mono', value: m.contentType, oninput: (e) => { m.contentType = e.target.value; } }))),
      h('label', { class: 'field' }, 'Body', h('textarea', { class: 'mono', rows: '4', spellcheck: 'false', value: m.body, oninput: (e) => { m.body = e.target.value; } })),
      h('label', { class: 'field' }, 'Delay (ms)', h('input', { class: 'mono', type: 'number', min: '0', max: '30000', step: '100', value: String(m.delayMs), oninput: (e) => { m.delayMs = e.target.value; } }),
        h('span', { class: 'help', text: 'Simulates a slow API. The API is never contacted while this rule is on.' })));
  };
  const stageSel = h('select', { onchange: (e) => { f.stage = e.target.value; } },
    h('option', { value: 'request', text: 'Requests' }), h('option', { value: 'response', text: 'Responses' }), h('option', { value: 'both', text: 'Requests and responses' }));
  stageSel.value = f.stage;
  const tamperBox = h('div', { class: 'mock-fields' });
  const renderModeFields = () => { renderMock(); renderTamper(f, tamperBox); stageWrap.hidden = f.mode !== 'pause'; };
  const modeSel = h('select', { onchange: (e) => { f.mode = e.target.value; renderModeFields(); } },
    h('option', { value: 'pause', text: 'Pause for me to edit' }),
    h('option', { value: 'mock', text: 'Mock: answer without calling the API' }),
    h('option', { value: 'tamper', text: 'Auto-tamper: edit every match, no pause' }));
  modeSel.value = f.mode;
  const stageWrap = h('label', { class: 'field' }, 'Pause', stageSel);
  renderModeFields();
  const form = h('form', { class: 'form', onsubmit: (e) => { e.preventDefault(); submitRule(); } },
    h('h3', { text: f.id ? 'Edit rule' : 'New rule' }),
    h('label', { class: 'field' }, 'Name', h('input', { id: 'ruleName', value: f.name, placeholder: 'Orders API', oninput: bind('name') })),
    h('label', { class: 'field' }, 'App origin', h('input', { class: 'mono', value: f.appOrigin, placeholder: 'https://staging.app.example.com', oninput: bind('appOrigin') }),
      h('span', { class: 'help', text: 'The site open in the tab. Scheme and port must match exactly.' }), appErr),
    h('label', { class: 'field' }, 'API origin', h('input', { class: 'mono', value: f.apiOrigin, placeholder: 'https://api.staging.example.com', oninput: bind('apiOrigin') }), apiErr, hostWarn),
    h('div', { class: 'two' },
      h('label', { class: 'field' }, 'Method', methodSel),
      h('label', { class: 'field' }, 'Path', h('input', { class: 'mono', value: f.path, placeholder: '/api/orders/:id', oninput: bind('path') }))),
    h('p', { class: 'help small muted', style: 'margin:-4px 0 0', text: 'Exact path, or use :id for one segment, * within a segment, ** for anything. Query strings are ignored.' }),
    h('label', { class: 'field' }, 'Example URL', h('input', { class: 'mono', value: f.testUrl, placeholder: 'Optional. Defaults to a sample of the path', oninput: bind('testUrl') })),
    preview,
    h('div', { class: 'two wide' }, h('label', { class: 'field' }, 'Action', modeSel), stageWrap),
    mockBox,
    tamperBox,
    h('label', { class: 'field' }, 'Group (optional)', h('input', { value: f.group, placeholder: 'e.g. Staging, Auth tests', oninput: bind('group') }),
      h('span', { class: 'help', text: 'Rules with the same group can be switched together in Settings.' })),
    h('div', { class: 'row end' },
      h('button', { class: 'btn ghost', type: 'button', text: 'Cancel', onclick: () => { ui.ruleForm = null; renderRules(true); } }),
      h('button', { class: 'btn primary', type: 'submit', text: f.id ? 'Save rule' : 'Add rule' })));
  update();
  return form;
}

// The auto-tamper actions editor in the rule form.
function renderTamper(f, box) {
  box.replaceChildren();
  if (f.mode !== 'tamper') return;
  const t = f.tamper;
  box.append(h('p', { class: 'help small muted', style: 'margin:0', text: 'Each match is edited automatically and forwarded without pausing. Request actions run before the call; response actions run on the reply.' }));
  const list = h('div', { class: 'tamper-list' });
  const redraw = () => renderTamper(f, box);
  t.actions.forEach((a, i) => {
    const whereSel = h('select', { onchange: (e) => { a.where = e.target.value; if (!opsFor(a.where).includes(a.op)) a.op = opsFor(a.where)[0]; redraw(); } },
      h('option', { value: 'request', text: 'Request' }), h('option', { value: 'response', text: 'Response' }));
    whereSel.value = a.where;
    const opSel = h('select', { onchange: (e) => { a.op = e.target.value; redraw(); } }, opsFor(a.where).map((op) => h('option', { value: op, text: OP_LABEL[op] })));
    opSel.value = a.op;
    const needsName = a.op !== 'set-status';
    const needsValue = !/^remove-/.test(a.op);
    const namePh = { 'set-header': 'Header name', 'remove-header': 'Header name', 'set-query': 'Parameter', 'remove-query': 'Parameter', 'set-json': '$.path.to.field', 'remove-json': '$.path.to.field', replace: 'Text to find' }[a.op] || '';
    const valPh = a.op === 'set-status' ? '500' : a.op === 'replace' ? 'Replacement' : a.op === 'set-json' ? 'JSON value, e.g. "admin" or -1' : 'Value';
    list.append(h('div', { class: 'tamper-row' },
      h('div', { class: 'tamper-head' }, whereSel, opSel,
        h('button', { class: 'icon-btn remove', type: 'button', text: 'Remove', 'aria-label': 'Remove action', onclick: () => { t.actions.splice(i, 1); redraw(); } })),
      needsName ? h('input', { class: 'mono', value: a.op === 'set-status' ? a.value : a.name, placeholder: namePh, oninput: (e) => { a.name = e.target.value; } }) : null,
      needsValue ? h('input', { class: 'mono', value: a.value, placeholder: valPh, oninput: (e) => { a.value = e.target.value; } }) : a.op === 'set-status' ? h('input', { class: 'mono', type: 'number', min: '100', max: '599', value: a.value, placeholder: '500', oninput: (e) => { a.value = e.target.value; } }) : null));
  });
  box.append(list,
    h('div', { class: 'row' },
      h('button', { class: 'btn tiny', type: 'button', text: 'Add action', onclick: () => { t.actions.push({ op: 'set-header', where: 'request', name: '', value: '' }); redraw(); } }),
      h('label', { class: 'field inline' }, 'Delay (ms) ', h('input', { class: 'mono', type: 'number', min: '0', max: '30000', step: '100', value: String(t.delayMs || 0), style: 'width:90px', oninput: (e) => { t.delayMs = Number(e.target.value) || 0; } }))));
}
function opsFor(where) { return where === 'response' ? TAMPER_RESPONSE_OPS : TAMPER_REQUEST_OPS; }

async function saveRules(rules, msg) {
  await act(() => chrome.storage.local.set({ rules }), msg);
}

function submitRule() {
  const f = ui.ruleForm;
  const a = normalizeOrigin(f.appOrigin);
  const b = normalizeOrigin(f.apiOrigin);
  if (!a.ok || !b.ok) return toast('Fix the origins before saving.');
  if (!f.path?.trim()) return toast('Add a path. Use /** to pause every path on this API.');
  if (f.mode === 'mock' && !validStatus(f.mock.status)) return toast('Enter a mock status between 100 and 599.');
  const rule = {
    id: f.id || crypto.randomUUID(), name: f.name.trim() || `${f.method === 'ANY' ? 'Any' : f.method} ${f.path.trim()}`,
    enabled: f.enabled !== false, appOrigin: a.origin, apiOrigin: b.origin, method: f.method, path: f.path.trim(), createdAt: f.createdAt || Date.now(),
    stage: f.stage || 'request', mode: f.mode || 'pause', group: (f.group || '').trim(),
  };
  if (rule.mode === 'mock') rule.mock = sanitizeMock(f.mock);
  else if (rule.mode === 'tamper') {
    rule.tamper = sanitizeTamper(f.tamper);
    if (!rule.tamper.actions.length) return toast('Add at least one tamper action, or choose Pause.');
    const req = rule.tamper.actions.some((x) => x.where === 'request');
    const res = rule.tamper.actions.some((x) => x.where === 'response');
    rule.stage = res && req ? 'both' : res ? 'response' : 'request';
  }
  const rules = ui.state.rules.some((r) => r.id === rule.id) ? ui.state.rules.map((r) => (r.id === rule.id ? rule : r)) : [...ui.state.rules, rule];
  ui.ruleForm = null;
  saveRules(rules, f.id ? 'Rule saved.' : 'Rule added.');
}

// ---------- API index ----------
let indexShell = null;
function renderIndex(force = false) {
  if (!ui.state) return;
  const view = $('view-index');
  if (!indexShell) {
    const search = h('input', { type: 'search', placeholder: 'Search method, path, origin or notes', 'aria-label': 'Search the API index', value: ui.indexQuery,
      oninput: (e) => { ui.indexQuery = e.target.value; renderIndexList(true); } });
    const chips = h('div', { class: 'chips', id: 'indexChips' });
    const list = h('div', { class: 'cards', id: 'indexList' });
    const foot = h('div', { class: 'ifoot' },
      h('button', { class: 'btn primary', type: 'button', text: 'Copy test summary', onclick: () => {
        const entries = filteredIndex();
        if (!entries.length) return toast('Nothing to summarise. Clear the search or filter.');
        openExport({ kind: 'summary', entries });
      } }),
      h('button', { class: 'btn ghost', type: 'button', text: 'Clear index', onclick: () => {
        if (confirm('Clear every API from the index? Rules stay as they are.')) act(() => call('indexClear'), 'Index cleared.');
      } }));
    indexShell = { search, chips, list };
    view.replaceChildren(
      h('p', { class: 'lead', text: 'Every API Pawse has paused, with how it was tested. Turn pausing off for one API, or intercept it again later.' }),
      h('div', { class: 'searchbar' }, search, chips), list, foot);
  }
  if (indexShell.search.value !== ui.indexQuery && document.activeElement !== indexShell.search) indexShell.search.value = ui.indexQuery;
  renderIndexList(force);
}

function filteredIndex() {
  const q = ui.indexQuery.trim().toLowerCase();
  return Object.values(ui.state.index)
    .filter((e) => ui.indexFilter === 'all' || (ui.indexFilter === 'starred' && e.starred) || (ui.indexFilter === 'off' && e.intercept === false) || (ui.indexFilter === 'untested' && !e.tests))
    .filter((e) => !q || `${e.method} ${e.pathTemplate} ${e.apiOrigin} ${e.appOrigin} ${e.notes}`.toLowerCase().includes(q))
    .sort((a, b) => (b.starred - a.starred) || ((b.lastTested || b.lastSeen) - (a.lastTested || a.lastSeen)));
}

function renderIndexList(force = false) {
  const { chips, list } = indexShell;
  const all = Object.values(ui.state.index);
  chips.replaceChildren(...[['all', 'All'], ['starred', 'Starred'], ['off', 'Not pausing'], ['untested', 'Not tested']].map(([id, label]) => {
    const n = id === 'all' ? all.length : id === 'starred' ? all.filter((e) => e.starred).length : id === 'off' ? all.filter((e) => e.intercept === false).length : all.filter((e) => !e.tests).length;
    return h('button', { class: 'chip', type: 'button', 'aria-pressed': String(ui.indexFilter === id), text: `${label} ${n}`, onclick: () => { ui.indexFilter = id; renderIndexList(true); } });
  }));
  const ae = document.activeElement;
  if (!force && list.contains(ae) && ae.tagName === 'TEXTAREA') { ui.dirty.index = true; return; }
  const entries = filteredIndex();
  list.replaceChildren();
  if (!entries.length) {
    list.append(h('div', { class: 'empty' }, all.length ? h('strong', { text: 'No APIs match' }) : h('strong', { text: 'No APIs yet' }),
      all.length ? 'Try another search or filter.' : 'APIs appear here after Pawse pauses them.'));
    return;
  }
  for (const e of entries) list.append(indexEntry(e));
}

function indexEntry(e) {
  const open = ui.openIndex.has(e.key);
  const stats = e.tests
    ? `Tested ${e.tests} time${e.tests > 1 ? 's' : ''}${e.lastStatus ? `, last response ${e.lastStatus}` : ''}, ${ago(e.lastTested)}`
    : `Seen ${ago(e.lastSeen)}, not tested yet`;
  const nf = Object.values(ui.state.findings || {}).filter((f) => f.endpointKey === e.key && !f.dismissed).length;
  const head = h('div', { class: 'ihead' },
    h('button', { class: 'star', type: 'button', 'aria-pressed': String(!!e.starred), 'aria-label': e.starred ? 'Unstar' : 'Star', text: e.starred ? '★' : '☆',
      onclick: () => call('indexUpdate', { key: e.key, patch: { starred: !e.starred } }) }),
    h('span', { class: 'method', text: e.method }),
    h('button', { class: 'iexpand', type: 'button', 'aria-expanded': String(open), onclick: () => { open ? ui.openIndex.delete(e.key) : ui.openIndex.add(e.key); renderIndexList(true); } },
      h('span', { class: 'ipath', text: e.pathTemplate, title: `${e.apiOrigin}${e.pathTemplate}` }),
      h('span', { class: 'istats' }, e.intercept === false ? `Not pausing. ${stats}` : stats, nf ? h('span', { class: 'sev medium', text: `${nf} finding${nf > 1 ? 's' : ''}` }) : null)),
    h('button', { class: 'switch small', role: 'switch', type: 'button', 'aria-checked': String(e.intercept !== false), 'aria-label': `Pause ${e.method} ${e.pathTemplate}`,
      onclick: () => act(() => call('indexUpdate', { key: e.key, patch: { intercept: e.intercept === false } }), e.intercept === false ? 'This API will pause again.' : 'This API now passes through.') },
    h('span', { class: 'track', 'aria-hidden': 'true' }, h('span', { class: 'thumb' }))));
  const wrap = h('div', { class: `ientry ${e.intercept === false ? 'muted-api' : ''}` }, head);
  if (open) {
    const outcomes = Object.entries(e.outcomes || {}).map(([k, v]) => `${OUTCOME_LABEL[k] || k}: ${v}`).join('; ') || 'None yet';
    const notes = h('textarea', { rows: '2', value: e.notes || '', placeholder: 'Notes, ticket numbers, test data used', 'aria-label': `Notes for ${e.method} ${e.pathTemplate}`,
      onchange: (ev) => act(() => call('indexUpdate', { key: e.key, patch: { notes: ev.target.value } }), 'Notes saved.') });
    wrap.append(h('div', { class: 'ibody' },
      h('dl', { class: 'kv' },
        h('dt', { text: 'API' }), h('dd', { text: e.apiOrigin }),
        h('dt', { text: 'App' }), h('dd', { text: e.appOrigin }),
        h('dt', { text: 'Last path' }), h('dd', { text: e.samplePath }),
        h('dt', { text: 'Outcomes' }), h('dd', { text: outcomes, style: 'font-family:var(--sans)' }),
        h('dt', { text: 'First seen' }), h('dd', { text: new Date(e.firstSeen).toLocaleString(), style: 'font-family:var(--sans)' })),
      h('label', { class: 'field' }, 'Notes', notes),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary mint tiny', type: 'button', text: 'Intercept again', onclick: async () => {
          const r = await act(() => call('indexRearm', { key: e.key }));
          if (r) toast(r.armedHere ? `Rule ${r.rule.name} is on. The next ${e.method} ${e.pathTemplate} will pause.` : `Rule ${r.rule.name} is on. Open ${e.appOrigin} and arm the tab.`);
        } }),
        h('button', { class: 'btn tiny', type: 'button', text: 'Copy report', onclick: () => openExport({ kind: 'summary', entries: [e] }) }),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn tiny ghost', type: 'button', text: 'Remove', onclick: () => act(() => call('indexDelete', { key: e.key }), 'Removed from the index.') }))));
  }
  return wrap;
}

// ---------- Findings ----------
const SEV_RANK = { high: 0, medium: 1, low: 2, info: 3 };
let findingsShell = null;
function filteredFindings() {
  const q = ui.findingsQuery.trim().toLowerCase();
  return Object.values(ui.state.findings || {})
    .filter((f) => (ui.findingsFilter === 'dismissed' ? f.dismissed : !f.dismissed))
    .filter((f) => ['open', 'dismissed'].includes(ui.findingsFilter) || f.severity === ui.findingsFilter)
    .filter((f) => !q || `${f.title} ${f.method} ${f.pathTemplate} ${f.apiOrigin} ${f.detail}`.toLowerCase().includes(q))
    .sort((a, b) => (SEV_RANK[a.severity] - SEV_RANK[b.severity]) || (b.lastSeen - a.lastSeen));
}

function renderFindings(force = false) {
  if (!ui.state) return;
  const view = $('view-findings');
  if (!findingsShell) {
    const search = h('input', { type: 'search', placeholder: 'Search findings', 'aria-label': 'Search findings', value: ui.findingsQuery,
      oninput: (e) => { ui.findingsQuery = e.target.value; renderFindings(true); } });
    const chips = h('div', { class: 'chips' });
    const list = h('div', { class: 'cards' });
    const off = h('div', { class: 'notice warn' });
    const foot = h('div', { class: 'ifoot' },
      h('button', { class: 'btn primary', type: 'button', text: 'Copy findings report', onclick: () => {
        const fs = filteredFindings();
        if (!fs.length) return toast('No findings to report with this filter.');
        openExport({ kind: 'findings', findings: fs });
      } }),
      h('button', { class: 'btn ghost', type: 'button', text: 'Clear all', onclick: () => {
        if (confirm('Clear every finding? They come back if the API still behaves the same way.')) act(() => call('findingsClear'), 'Findings cleared.');
      } }));
    findingsShell = { search, chips, list, off };
    view.replaceChildren(
      h('p', { class: 'lead', text: 'Pawse checks the responses your app already receives from your API origins: CORS, cookies, security headers, leaked card numbers, stack traces, and requests that still succeed after you remove credentials. It never sends requests of its own.' }),
      off, h('div', { class: 'searchbar' }, search, chips), list, foot);
  }
  const { search, chips, list, off } = findingsShell;
  off.hidden = ui.state.settings?.passiveChecks !== false;
  off.replaceChildren(h('p', { text: 'Passive checks are off in Settings, so no new findings are recorded.' }));
  if (search.value !== ui.findingsQuery && document.activeElement !== search) search.value = ui.findingsQuery;
  const all = Object.values(ui.state.findings || {});
  const open = all.filter((f) => !f.dismissed);
  chips.replaceChildren(...[['open', 'Open', open.length], ['high', 'High', open.filter((f) => f.severity === 'high').length], ['medium', 'Medium', open.filter((f) => f.severity === 'medium').length],
    ['low', 'Low', open.filter((f) => f.severity === 'low').length], ['info', 'Info', open.filter((f) => f.severity === 'info').length], ['dismissed', 'Dismissed', all.length - open.length]]
    .map(([id, label, n]) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(ui.findingsFilter === id), text: `${label} ${n}`, onclick: () => { ui.findingsFilter = id; renderFindings(true); } })));
  const fs = filteredFindings();
  list.replaceChildren();
  if (!fs.length) {
    list.append(h('div', { class: 'empty' }, h('strong', { text: all.length ? 'No findings match' : 'No findings yet' }),
      all.length ? 'Try another filter.' : 'Arm a tab and use your app. Responses from your rules’ API origins are checked as they arrive.'));
    return;
  }
  for (const f of fs) {
    list.append(h('div', { class: `finding ${f.severity}` },
      h('div', { class: 'card-top' }, h('span', { class: `sev ${f.severity}`, text: f.severity }), h('span', { class: 'card-name', text: f.title }),
        h('button', { class: 'btn tiny ghost', type: 'button', text: f.dismissed ? 'Restore' : 'Dismiss', onclick: () => call('findingUpdate', { id: f.id, patch: { dismissed: !f.dismissed } }) })),
      h('div', { class: 'card-line', text: `${f.method} ${f.pathTemplate}`, title: `${f.apiOrigin}${f.samplePath}` }),
      h('p', { class: 'fdetail', text: f.detail }),
      h('div', { class: 'istats', text: `${f.apiOrigin} · seen ${f.count} time${f.count > 1 ? 's' : ''}, last ${ago(f.lastSeen)}` })));
  }
}

// ---------- JWT inspector ----------
let jwtCtx = null;
function openJwt(rec, found) {
  const d = decodeJwt(found.token);
  if (!d.ok) return toast(d.error);
  jwtCtx = { rec, found, alg: String(d.header.alg || '').toUpperCase(), signature: d.signature };
  $('jwtSource').textContent = `Found in the ${found.source}. Algorithm: ${d.header.alg || 'unknown'}. Edits stay on your device until you forward the request.`;
  $('jwtHeader').value = JSON.stringify(d.header, null, 2);
  $('jwtPayload').value = JSON.stringify(d.payload, null, 2);
  $('jwtToken').value = found.token;
  $('jwtSecret').value = '';
  const isHs = /^HS(256|384|512)$/.test(jwtCtx.alg);
  $('jwtSecretField').hidden = !isHs;
  renderJwtClaims(d.payload);
  $('jwtQuick').replaceChildren(
    h('button', { class: 'btn tiny ghost', type: 'button', text: 'Set exp to +1h', onclick: () => patchPayload((p) => { p.exp = Math.floor(Date.now() / 1000) + 3600; }) }),
    h('button', { class: 'btn tiny ghost', type: 'button', text: 'Expire now', onclick: () => patchPayload((p) => { p.exp = Math.floor(Date.now() / 1000) - 60; }) }),
    h('button', { class: 'btn tiny ghost', type: 'button', text: 'alg: none', onclick: () => { try { const hd = JSON.parse($('jwtHeader').value); hd.alg = 'none'; $('jwtHeader').value = JSON.stringify(hd, null, 2); jwtCtx.alg = 'NONE'; $('jwtSecretField').hidden = true; resign(); } catch { toast('Fix the header JSON first.'); } } }));
  $('jwtNote').textContent = '';
  $('jwtApply').textContent = found.source === 'body' ? 'Apply to body' : `Apply to ${found.headerName}`;
  $('jwtDialog').showModal();
  resign();
}
function renderJwtClaims(payload) {
  const notes = claimNotes(payload);
  $('jwtClaims').replaceChildren(...notes.map((n) => h('span', { class: `claim ${n.warn ? 'warn' : ''}`, text: n.text })));
}
function patchPayload(fn) {
  try { const p = JSON.parse($('jwtPayload').value); fn(p); $('jwtPayload').value = JSON.stringify(p, null, 2); renderJwtClaims(p); resign(); }
  catch { toast('Fix the payload JSON first.'); }
}
async function resign() {
  if (!jwtCtx) return;
  let header; let payload;
  try { header = JSON.parse($('jwtHeader').value); payload = JSON.parse($('jwtPayload').value); }
  catch { $('jwtNote').textContent = 'Header or payload is not valid JSON.'; return; }
  renderJwtClaims(payload);
  const r = await encodeJwt({ header, payload, secret: $('jwtSecret').value, keepSignature: jwtCtx.signature });
  if (!r.ok) { $('jwtNote').textContent = r.error; return; }
  $('jwtToken').value = r.token;
  $('jwtNote').textContent = r.note;
}
for (const id of ['jwtHeader', 'jwtPayload', 'jwtSecret']) { /* bound after DOM ready below */ }

// ---------- Decoder ----------
function openDecoder(initial = '') {
  const inEl = $('decIn'); const outEl = $('decOut');
  inEl.value = initial || '';
  const btns = $('decBtns'); btns.replaceChildren();
  for (const [id, c] of Object.entries(CODECS)) {
    btns.append(h('button', { class: 'btn tiny', type: 'button', text: `${c.label} \u2193`, title: `Decode ${c.label}`, onclick: () => { const r = runCodec(id, 'decode', inEl.value); outEl.value = r.ok ? r.value : r.error; } }));
  }
  for (const [id, c] of Object.entries(CODECS)) {
    btns.append(h('button', { class: 'btn tiny ghost', type: 'button', text: `${c.label} \u2191`, title: `Encode ${c.label}`, onclick: () => { const r = runCodec(id, 'encode', inEl.value); outEl.value = r.ok ? r.value : r.error; } }));
  }
  const refreshDetect = () => {
    const d = detect(inEl.value);
    $('decDetect').replaceChildren(...(d.length ? [h('span', { class: 'claim', text: 'Detected:' }), ...d.map((x) => h('button', { class: 'claim', type: 'button', style: 'cursor:pointer', text: `${x.label} \u2192`, onclick: () => { outEl.value = x.value; } }))] : []));
  };
  inEl.oninput = refreshDetect;
  refreshDetect();
  outEl.value = '';
  $('decodeDialog').showModal();
}

// ---------- Export dialog ----------
const seg = $('formatSeg');
for (const f of FORMATS) {
  seg.append(h('label', {}, h('input', { type: 'radio', name: 'fmt', value: f.id, onchange: () => { ui.format = f.id; chrome.storage.local.set({ exportFormat: f.id }); updatePreview(); } }), h('span', { text: f.label })));
}
for (const id of ['exTitle', 'exExpected', 'exActual', 'exNotes', 'exBody']) $(id).addEventListener('input', updatePreview);
$('exBody').addEventListener('change', updatePreview);

function openExport(ctx) {
  ui.exportCtx = ctx;
  const isReq = ctx.kind === 'request';
  $('exportTitle').textContent = isReq ? 'Copy report for this request'
    : ctx.kind === 'findings' ? `Copy ${ctx.findings.length} finding${ctx.findings.length > 1 ? 's' : ''}`
      : `Copy summary of ${ctx.entries.length} API${ctx.entries.length > 1 ? 's' : ''}`;
  $('exRequestFields').hidden = !isReq;
  $('exTitle').value = isReq ? defaultTitle(ctx.snap) : '';
  $('exExpected').value = '';
  $('exActual').value = isReq ? `API responded: ${responseLabel(ctx.snap)}.` : '';
  $('exNotes').value = isReq ? '' : '';
  $('exBody').checked = true;
  for (const r of seg.querySelectorAll('input')) r.checked = r.value === ui.format;
  updatePreview();
  $('exportDialog').showModal();
}

function currentReport() {
  const ctx = ui.exportCtx;
  if (!ctx) return { title: '', text: '' };
  if (ctx.kind === 'request') {
    return buildRequestReport(ctx.snap, {
      title: $('exTitle').value.trim(), expected: $('exExpected').value, actual: $('exActual').value,
      notes: $('exNotes').value, includeBody: $('exBody').checked, browser: browserLabel(),
    }, ui.format);
  }
  if (ctx.kind === 'findings') return buildFindingsReport(ctx.findings, { title: $('exTitle').value.trim(), notes: $('exNotes').value }, ui.format);
  return buildIndexSummary(ctx.entries, { title: $('exTitle').value.trim(), notes: $('exNotes').value }, ui.format);
}

function updatePreview() {
  $('formatHint').textContent = FORMATS.find((f) => f.id === ui.format)?.hint || '';
  $('exPreview').textContent = currentReport().text;
}

$('exCopy').addEventListener('click', async () => {
  const { text } = currentReport();
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = h('textarea', { value: text, style: 'position:fixed;opacity:0' });
    document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
  toast(`Copied as ${FORMATS.find((f) => f.id === ui.format).label}. Paste it into ${ui.format === 'jira' ? 'Jira' : ui.format === 'slack' ? 'your channel' : 'your ticket or channel'}.`);
});

$('exDownload').addEventListener('click', () => {
  const { title, text } = currentReport();
  const ext = ui.format === 'markdown' ? 'md' : 'txt';
  const slug = (title || 'pawse-report').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'pawse-report';
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' })), download: `${slug}.${ext}` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

// ---------- Boot ----------
chrome.storage.local.get('exportFormat').then(({ exportFormat }) => { if (FORMATS.some((f) => f.id === exportFormat)) ui.format = exportFormat; });
chrome.tabs.onActivated.addListener(refreshPeek);
chrome.tabs.onUpdated.addListener((_id, info) => { if (info.status === 'complete') refreshPeek(); });
window.addEventListener('focus', refreshPeek);
for (const id of ['jwtHeader', 'jwtPayload', 'jwtSecret']) $(id).addEventListener('input', () => resign());
$('jwtCopy').addEventListener('click', () => copyText($('jwtToken').value, 'token'));
$('jwtApply').addEventListener('click', () => {
  const rec = jwtCtx?.rec; const token = $('jwtToken').value;
  if (!rec) return;
  const d = draftFor(rec);
  if (jwtCtx.found.source === 'body') { d.body = (d.body || '').replace(jwtCtx.found.token, token); }
  else { const hd = d.headers.find((x) => x.name === jwtCtx.found.headerName); if (hd) hd.value = hd.value.replace(jwtCtx.found.token, token); }
  jwtCtx.found.token = token;
  saveDraft(rec);
  $('jwtDialog').close();
  renderEditor(true);
  toast('Applied the edited token. Review the changes, then forward.');
});

// Keyboard shortcuts: F forward, O forward original, D drop, on the selected paused request.
document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target;
  if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
  if (document.querySelector('dialog[open]')) return;
  const rec = ui.state?.paused.find((r) => r.id === ui.selected && r.state === 'paused');
  if (!rec) return;
  const k = e.key.toLowerCase();
  if (k === 'f') { e.preventDefault(); decide(rec, 'forward'); }
  else if (k === 'o') { e.preventDefault(); decide(rec, 'original'); }
  else if (k === 'd') { e.preventDefault(); decide(rec, 'drop'); }
});

async function sendToRepeater(s) {
  const req = { method: s.method, url: s.sentUrl || s.url, headers: (s.sentHeaders || s.originalHeaders || []).filter((x) => !/^x-pawse/i.test(x.name)), body: s.sentBody ?? s.originalBody ?? '' };
  try { await chrome.storage.session.set({ repeaterSeed: { req, at: Date.now() } }); } catch { /* ignore */ }
  chrome.tabs.create({ url: chrome.runtime.getURL('workspace.html#repeater') });
  toast('Opening the Repeater in the Workspace with this request.');
}

$('decCopy').addEventListener('click', () => copyText($('decOut').value, 'output'));
bootTheme();
connect();
refreshPeek();
showView('intercept');
