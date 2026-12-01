// Pawse side panel. Renders state pushed by the service worker and sends decisions back.
// All request content is treated as untrusted text: it only ever reaches the DOM through textContent or .value.
import { METHODS, normalizeOrigin, explainMatch, looksLikeTestHost } from './lib/match.js';
import { isReadOnlyHeader, isSensitiveHeader, isJsonType, tryParseJson } from './lib/headers.js';
import { headerChanges, bodyChanges } from './lib/diff.js';
import { FORMATS, OUTCOME_LABEL, buildRequestReport, buildIndexSummary, defaultTitle, responseLabel } from './lib/export.js';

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
  openIndex: new Set(),
  peek: null,
  format: 'jira',
  exportCtx: null,
  dirty: { rules: false, index: false },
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
const SHORT = { 'forwarded-edited': 'Edited', 'forwarded-original': 'Original', dropped: 'Dropped', timeout: 'Timed out', released: 'Released', expired: 'Expired' };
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
for (const v of ['intercept', 'rules', 'index']) {
  $(`tab-${v}`).addEventListener('click', () => showView(v));
}
document.querySelector('.views').addEventListener('keydown', (e) => {
  const order = ['intercept', 'rules', 'index'];
  const i = order.indexOf(ui.view);
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    const next = order[(i + (e.key === 'ArrowRight' ? 1 : order.length - 1)) % order.length];
    showView(next);
    $(`tab-${next}`).focus();
  }
});
function showView(v) {
  ui.view = v;
  for (const x of ['intercept', 'rules', 'index']) {
    $(`tab-${x}`).setAttribute('aria-selected', String(x === v));
    $(`tab-${x}`).tabIndex = x === v ? 0 : -1;
    $(`view-${x}`).hidden = x !== v;
  }
  if (v === 'rules') renderRules(true);
  if (v === 'index') renderIndex(true);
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
      h('span', { class: 'method', text: r.method }),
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
      const cls = s.outcome === 'dropped' ? 'dropped' : s.blockedRedirect ? 'blocked' : ['timeout', 'expired', 'released'].includes(s.outcome) ? 'warn' : s.outcome === 'forwarded-edited' ? 'edited' : 'ok';
      rbox.append(h('button', { class: 'qrow', type: 'button', 'aria-current': String(ui.selected === s.id), onclick: () => select(s.id) },
        h('span', { class: 'method', text: s.method }),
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
function draftFor(rec) {
  if (!ui.drafts.has(rec.id)) ui.drafts.set(rec.id, rec.draft ? clone(rec.draft) : { body: rec.body, headers: rec.headers.map((x) => ({ ...x })) });
  return ui.drafts.get(rec.id);
}
let draftTimer = null;
function saveDraft(rec) {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => call('draft', { id: rec.id, draft: ui.drafts.get(rec.id) }).catch(() => {}), 300);
}

function currentChanges(rec) {
  const d = draftFor(rec);
  return { hc: headerChanges(rec.headers, d.headers.filter((x) => x.name.trim())), bc: rec.hasBody ? bodyChanges(rec.body, d.body) : [] };
}

function renderEditor(force = false) {
  const box = $('editor');
  const st = ui.state;
  const rec = st.paused.find((r) => r.id === ui.selected);
  const snap = !rec && st.completed.find((s) => s.id === ui.selected);
  const key = rec ? `p:${rec.id}:${rec.state}:${ui.subtab}:${st.index[rec.endpointKey]?.intercept}` : snap ? `c:${snap.id}:${snap.status}:${snap.error}:${snap.blockedRedirect}:${snap.redirectedTo}` : '';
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

  const dest = h('div', { class: 'dest' },
    h('div', { class: 'url' }, h('strong', { text: rec.method + ' ' }), rec.url),
    h('div', { class: 'sub' },
      h('span', { text: `Rule: ${rec.ruleName}` }),
      rec.isRedirectHop ? h('span', { class: 'pill warn', text: 'Redirect hop: Chrome sends the original body and headers' }) : null,
      rec.priorEdits && !locked ? h('button', { class: 'btn tiny', type: 'button', text: 'Apply previous edits', onclick: () => applyPriorEdits(rec) }) : null,
      h('span', { text: 'Method and destination are fixed' })));

  const tabs = h('div', { class: 'subtabs', role: 'tablist', 'aria-label': 'Request parts' });
  const pane = h('div', { class: 'pane', role: 'tabpanel' });
  const labels = { body: 'Body', headers: 'Headers', changes: 'Changes' };
  for (const t of Object.keys(labels)) {
    tabs.append(h('button', {
      type: 'button', role: 'tab', 'aria-selected': String(ui.subtab === t), id: `sub-${t}`,
      onclick: () => { ui.subtab = t; renderEditor(true); },
    }, labels[t], t === 'changes' ? h('span', { class: 'chg-count' }) : null));
  }

  if (ui.subtab === 'body') pane.append(bodyPane(rec, d, locked));
  else if (ui.subtab === 'headers') pane.append(headersPane(rec, d, locked));
  else pane.append(changesPane(rec));

  const fwd = h('button', { class: 'btn primary mint', type: 'button', id: 'fwdBtn', disabled: locked, onclick: () => decide(rec, 'forward') }, 'Forward');
  const decideBar = h('div', { class: 'decide' },
    fwd,
    h('button', { class: 'btn', type: 'button', disabled: locked, onclick: () => decide(rec, 'original'), text: 'Forward original' }),
    h('button', { class: 'btn danger drop', type: 'button', disabled: locked, onclick: () => decide(rec, 'drop'), text: 'Drop' }));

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
  return [dest, tabs, pane, toggle, decideBar];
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
  if (prior.body != null && rec.hasBody) d.body = prior.body;
  saveDraft(rec);
  ui.subtab = 'changes';
  renderEditor(true);
  toast('Applied the previous hop’s edits. Review them, then forward.');
}

function refreshMarkers(rec) {
  const { hc, bc } = currentChanges(rec);
  const n = hc.length + bc.filter((c) => c.kind !== 'reformatted').length;
  const cc = document.querySelector('.chg-count');
  if (cc) cc.textContent = n ? ` (${n})` : '';
  const fwd = $('fwdBtn');
  if (fwd) fwd.textContent = n ? 'Forward with edits' : 'Forward';
}

function bodyPane(rec, d, locked) {
  if (!rec.hasBody) return h('p', { class: 'muted', text: 'This request has no body. You can still edit its headers.' });
  const json = isJsonType(rec.contentType) || tryParseJson(rec.body ?? '').ok;
  const syntax = h('div', { class: 'syntax', 'aria-live': 'polite' });
  const check = () => {
    if (!json) { syntax.textContent = ''; return; }
    const p = tryParseJson(d.body);
    syntax.className = `syntax ${p.ok ? 'good' : 'bad'}`;
    syntax.textContent = p.ok ? 'Valid JSON' : `JSON error: ${p.error}. You can still forward it as written.`;
  };
  const ta = h('textarea', {
    class: 'body-editor', spellcheck: 'false', 'aria-label': 'Request body', value: d.body ?? '', readonly: locked,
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
  const tools = h('div', { class: 'row', style: 'margin-top:8px' },
    json ? h('button', { class: 'btn tiny', type: 'button', disabled: locked, text: 'Format JSON', onclick: () => {
      const p = tryParseJson(d.body);
      if (!p.ok) return toast('Fix the JSON error before formatting.');
      d.body = JSON.stringify(p.value, null, 2); ta.value = d.body; check(); refreshMarkers(rec); saveDraft(rec);
    } }) : null,
    h('button', { class: 'btn tiny ghost', type: 'button', disabled: locked, text: 'Reset body', onclick: () => {
      d.body = rec.body; ta.value = d.body ?? ''; check(); refreshMarkers(rec); saveDraft(rec);
    } }),
    h('span', { class: 'spacer' }),
    h('span', { class: 'muted small', text: rec.contentType || 'No content type' }));
  return h('div', {}, ta, syntax, tools);
}

function headersPane(rec, d, locked) {
  const list = h('div', { class: 'hdr-list' });
  d.headers.forEach((hd, i) => {
    const revealKey = `${rec.id}:${hd.name.toLowerCase()}`;
    const masked = isSensitiveHeader(hd.name) && !ui.reveal.has(revealKey);
    if (isReadOnlyHeader(hd.name)) {
      list.append(h('div', { class: 'hdr locked', title: 'Chrome manages this header' },
        h('span', { class: 'hname', text: hd.name }),
        h('span', { class: 'hval', text: masked ? '••••••••' : hd.value }),
        h('span', { class: 'lock', text: 'Chrome' })));
      return;
    }
    const name = h('input', { value: hd.name, 'aria-label': 'Header name', spellcheck: 'false', disabled: locked,
      oninput: (e) => { hd.name = e.target.value; refreshMarkers(rec); saveDraft(rec); } });
    const val = h('input', { value: hd.value, 'aria-label': `${hd.name || 'Header'} value`, spellcheck: 'false', type: masked ? 'password' : 'text', autocomplete: 'off', disabled: locked,
      oninput: (e) => { hd.value = e.target.value; refreshMarkers(rec); saveDraft(rec); } });
    const actions = h('div', { class: 'hdr-actions' },
      isSensitiveHeader(hd.name) ? h('button', { class: 'icon-btn', type: 'button', text: masked ? 'Show' : 'Hide', 'aria-label': `${masked ? 'Show' : 'Hide'} ${hd.name} value`,
        onclick: () => { masked ? ui.reveal.add(revealKey) : ui.reveal.delete(revealKey); renderEditor(true); } }) : null,
      h('button', { class: 'icon-btn remove', type: 'button', text: 'Remove', disabled: locked, 'aria-label': `Remove ${hd.name}`,
        onclick: () => { d.headers.splice(i, 1); saveDraft(rec); renderEditor(true); } }));
    list.append(h('div', { class: 'hdr' }, name, val, actions));
  });
  const tools = h('div', { class: 'row', style: 'margin-top:10px' },
    h('button', { class: 'btn tiny', type: 'button', disabled: locked, text: 'Add header', onclick: () => {
      d.headers.push({ name: '', value: '' }); saveDraft(rec); renderEditor(true);
      const inputs = document.querySelectorAll('.hdr:not(.locked) input'); inputs[inputs.length - 2]?.focus();
    } }),
    h('button', { class: 'btn tiny ghost', type: 'button', disabled: locked, text: 'Reset headers', onclick: () => {
      d.headers = rec.headers.map((x) => ({ ...x })); saveDraft(rec); renderEditor(true);
    } }));
  const note = h('p', { class: 'muted small', style: 'margin:10px 0 0' }, 'Cookies stay with Chrome and aren’t listed here. Credential values are masked until you show them.');
  return h('div', {}, list, tools, note);
}

function changeList(hc, bc) {
  const items = [];
  for (const c of hc) {
    const detail = c.sensitive
      ? (c.kind === 'removed' ? 'Header removed' : c.kind === 'added' ? 'New value, masked' : 'Value changed, masked')
      : c.kind === 'removed' ? `was ${c.before ?? ''}` : c.kind === 'added' ? c.after ?? '' : `${c.before ?? ''}  →  ${c.after ?? ''}`;
    items.push(h('li', {}, h('span', { class: `kind ${c.kind}`, text: c.kind }), h('span', { class: 'what', text: c.name }), h('span', { class: 'detail', text: detail })));
  }
  for (const c of bc) {
    const detail = c.kind === 'reformatted' ? 'Whitespace only' : c.kind === 'removed' ? `was ${c.before}` : c.kind === 'added' ? c.after : `${c.before}  →  ${c.after}`;
    items.push(h('li', {}, h('span', { class: `kind ${c.kind}`, text: c.kind }), h('span', { class: 'what', text: c.path === '(body)' ? 'Body' : c.path }), h('span', { class: 'detail', text: detail })));
  }
  return items;
}

function changesPane(rec) {
  const { hc, bc } = currentChanges(rec);
  if (!hc.length && !bc.length) return h('p', { class: 'muted', text: 'No edits. Forward sends the original request.' });
  return h('ul', { class: 'changes' }, changeList(hc, bc));
}

async function decide(rec, action) {
  const d = draftFor(rec);
  if (action === 'forward' && rec.hasBody && (isJsonType(rec.contentType)) && !tryParseJson(d.body).ok) {
    toast('Forwarding body with a JSON syntax error, as written.');
  }
  const edits = action === 'forward' ? { body: d.body, headers: d.headers.filter((x) => x.name.trim()) } : {};
  const snap = await act(() => call('decide', { id: rec.id, action, edits }));
  if (snap) {
    ui.selected = snap.id;
    const label = { forward: snap.outcome === 'forwarded-edited' ? 'Forwarded with edits.' : 'Forwarded unchanged.', original: 'Forwarded original.', drop: 'Dropped.' }[action];
    toast(label);
    const next = ui.state.paused.filter((r) => r.state === 'paused' && r.id !== rec.id).sort((a, b) => a.pausedAt - b.pausedAt)[0];
    if (next) ui.selected = next.id;
    renderQueue();
    renderEditor(true);
  }
}

function completedView(s) {
  const outcome = OUTCOME_LABEL[s.outcome] || s.outcome;
  const dest = h('div', { class: 'dest' },
    h('div', { class: 'url' }, h('strong', { text: s.method + ' ' }), s.url),
    h('div', { class: 'sub' }, h('span', { class: `pill ${s.outcome === 'dropped' ? 'dropped' : 'ok'}`, text: outcome }), h('span', { text: `Response: ${responseLabel(s)}` })));
  const kv = h('dl', { class: 'kv' },
    h('dt', { text: 'Rule' }), h('dd', { text: s.ruleName || '' }),
    h('dt', { text: 'Paused' }), h('dd', { text: new Date(s.pausedAt).toLocaleTimeString() }),
    h('dt', { text: 'Decided' }), h('dd', { text: new Date(s.decidedAt).toLocaleTimeString() }),
    s.redirectedTo ? [h('dt', { text: 'Redirected' }), h('dd', { text: s.redirectedTo })] : null,
    s.blockedRedirect ? [h('dt', { text: 'Blocked' }), h('dd', { text: s.blockedRedirect })] : null,
    s.error ? [h('dt', { text: 'Note' }), h('dd', { text: s.error })] : null);
  const pane = h('div', { class: 'pane' }, kv);
  const items = changeList(s.headerChanges || [], s.bodyChanges || []);
  pane.append(h('div', { class: 'section-title', text: 'Changes' }), items.length ? h('ul', { class: 'changes' }, items) : h('p', { class: 'muted small', style: 'margin:0', text: s.outcome === 'forwarded-edited' ? '' : 'No edits.' }));
  if (s.sentHeaders) {
    pane.append(h('div', { class: 'section-title', text: 'Headers sent (credentials redacted)' }),
      h('pre', { class: 'code', text: s.sentHeaders.map((x) => `${x.name}: ${x.value}`).join('\n') }));
  }
  const body = s.sentBody ?? s.originalBody;
  if (body) pane.append(h('div', { class: 'section-title', text: s.sentBody != null ? 'Body sent (secret fields redacted)' : 'Original body (secret fields redacted)' }), h('pre', { class: 'code', text: body }));
  const actions = h('div', { class: 'decide' },
    h('button', { class: 'btn primary', type: 'button', text: 'Copy report', onclick: () => openExport({ kind: 'request', snap: s }) }),
    h('button', { class: 'btn', type: 'button', text: 'Show in API index', onclick: () => { ui.indexQuery = s.pathTemplate; ui.openIndex.add(s.endpointKey); showView('index'); } }));
  return [dest, pane, actions];
}

// ---------- Rules ----------
function openRuleForm(rule, testUrl) {
  const appGuess = ui.state?.armed?.origin || ui.peek?.origin || '';
  ui.ruleForm = rule ? { ...rule, testUrl: testUrl || rule.apiOrigin + samplePath(rule.path) } : {
    id: null, name: '', appOrigin: appGuess, apiOrigin: '', method: 'ANY', path: '/api/**', testUrl: '', enabled: true,
  };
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
      h('dl', { class: 'card-origins' },
        h('dt', { text: 'App' }), h('dd', { text: r.appOrigin }),
        h('dt', { text: 'API' }), h('dd', { text: r.apiOrigin }))));
  }
  view.append(cards, settingsBlock());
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
    h('div', { class: 'row end' },
      h('button', { class: 'btn ghost', type: 'button', text: 'Cancel', onclick: () => { ui.ruleForm = null; renderRules(true); } }),
      h('button', { class: 'btn primary', type: 'submit', text: f.id ? 'Save rule' : 'Add rule' })));
  update();
  return form;
}

async function saveRules(rules, msg) {
  await act(() => chrome.storage.local.set({ rules }), msg);
}

function submitRule() {
  const f = ui.ruleForm;
  const a = normalizeOrigin(f.appOrigin);
  const b = normalizeOrigin(f.apiOrigin);
  if (!a.ok || !b.ok) return toast('Fix the origins before saving.');
  if (!f.path?.trim()) return toast('Add a path. Use /** to pause every path on this API.');
  const rule = {
    id: f.id || crypto.randomUUID(), name: f.name.trim() || `${f.method === 'ANY' ? 'Any' : f.method} ${f.path.trim()}`,
    enabled: f.enabled !== false, appOrigin: a.origin, apiOrigin: b.origin, method: f.method, path: f.path.trim(), createdAt: f.createdAt || Date.now(),
  };
  const rules = ui.state.rules.some((r) => r.id === rule.id) ? ui.state.rules.map((r) => (r.id === rule.id ? rule : r)) : [...ui.state.rules, rule];
  ui.ruleForm = null;
  saveRules(rules, f.id ? 'Rule saved.' : 'Rule added.');
}

function settingsBlock() {
  const s = ui.state.settings;
  const save = (patch, msg) => act(() => chrome.storage.local.set({ settings: { ...s, ...patch } }), msg);
  const timeout = h('input', { type: 'number', min: '15', max: '600', step: '15', value: String(s.timeoutSec), style: 'width:90px',
    onchange: (e) => {
      const v = Math.min(600, Math.max(15, Number(e.target.value) || 120));
      e.target.value = String(v);
      save({ timeoutSec: v }, `Paused requests now release after ${v} seconds.`);
    } });
  return h('div', { class: 'settings' },
    h('h3', { text: 'Settings' }),
    h('label', { class: 'field' }, 'Release paused requests unchanged after (seconds)', timeout,
      h('span', { class: 'help', text: 'Your app may have its own request timeout. Keep this shorter than it.' })),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.blockOutOfScopeRedirects, onchange: (e) => save({ blockOutOfScopeRedirects: e.target.checked }) }),
      'Block redirects of edited requests that leave your API origins'),
    h('div', { class: 'row' },
      h('button', { class: 'btn tiny', type: 'button', text: 'Clear recent requests', onclick: () => act(() => call('clearHistory'), 'Recent requests cleared.') })),
    h('p', { class: 'muted small', style: 'margin:0', text: 'Rules, settings and the API index stay in this browser profile. Request bodies are kept in memory only and never synced or sent anywhere.' }));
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
  const head = h('div', { class: 'ihead' },
    h('button', { class: 'star', type: 'button', 'aria-pressed': String(!!e.starred), 'aria-label': e.starred ? 'Unstar' : 'Star', text: e.starred ? '★' : '☆',
      onclick: () => call('indexUpdate', { key: e.key, patch: { starred: !e.starred } }) }),
    h('span', { class: 'method', text: e.method }),
    h('button', { class: 'iexpand', type: 'button', 'aria-expanded': String(open), onclick: () => { open ? ui.openIndex.delete(e.key) : ui.openIndex.add(e.key); renderIndexList(true); } },
      h('span', { class: 'ipath', text: e.pathTemplate, title: `${e.apiOrigin}${e.pathTemplate}` }),
      h('span', { class: 'istats', text: e.intercept === false ? `Not pausing. ${stats}` : stats })),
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
  $('exportTitle').textContent = isReq ? 'Copy report for this request' : `Copy summary of ${ctx.entries.length} API${ctx.entries.length > 1 ? 's' : ''}`;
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
connect();
refreshPeek();
showView('intercept');
