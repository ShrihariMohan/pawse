// Pawse Workspace: a full-tab view of the API index, findings and request history.
// Same data source as the side panel (the service worker and this profile's storage). Nothing leaves the browser.
import { h, $, toast, connectWorker, download, stamp, switchEl } from './lib/ui.js';
import { FORMATS, OUTCOME_LABEL, buildIndexSummary, buildFindingsReport, buildRequestReport, responseLabel } from './lib/export.js';
import { buildHar } from './lib/har.js';
import { parseOpenApi, coverage } from './lib/openapi.js';
import { prettyJson } from './lib/body.js';
import { pickFile } from './lib/ui.js';
import { bootTheme } from './lib/theme.js';
import { collectionFromSnaps, collectionFromIndex } from './lib/postman.js';
import { SCAN_CHECKS } from './lib/scan.js';
import { FUZZ_LOCATIONS, PAYLOAD_SETS, parsePayloads, fuzzRequests, markOutliers } from './lib/fuzz.js';
import { bodyChanges } from './lib/diff.js';
import { hasRedaction } from './lib/headers.js';
bootTheme();
const GITHUB_URL = 'https://github.com/ShrihariMohan/pawse';

const ui = {
  tab: 'apis',
  state: null,
  q: { apis: '', findings: '', history: '' },
  apiFilter: 'all',
  sevFilter: 'open',
  sort: { key: 'last', dir: -1 },
  history: [],
  historyRev: -1,
  selected: null,
  format: 'markdown',
  rep: null, // Repeater draft
  shot: null,
  coverageOrigin: '',
  fuzz: null, // Fuzzer draft
  scanTargets: new Set(), // endpointKeys selected for scanning
  diffA: null, diffB: null, // selected snapshot ids for diff
};

// If the side panel sent a request to replay, open the Repeater with it.
chrome.storage.session.get('repeaterSeed').then(({ repeaterSeed }) => {
  if (repeaterSeed?.snap && Date.now() - (repeaterSeed.at || 0) < 60000) { chrome.storage.session.remove('repeaterSeed'); if (ui.state) replaySnap(repeaterSeed.snap); else ui._pendingSeed = repeaterSeed.snap; }
});

const call = connectWorker((s) => {
  ui.state = s;
  if (s.historyRev !== ui.historyRev) loadHistory();
  if (ui._pendingSeed) { const r = ui._pendingSeed; ui._pendingSeed = null; replaySnap(r); return; }
  render();
});

async function loadHistory() {
  ui.historyRev = ui.state.historyRev;
  try { ui.history = await call('getHistory'); } catch { ui.history = []; }
  if (ui.tab === 'history') render(true);
  renderStats();
}

const ago = (ts) => {
  if (!ts) return '';
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
};
const fmtDate = (ts) => (ts ? new Date(ts).toLocaleString() : '');
const SEV = { high: 0, medium: 1, low: 2, info: 3 };
const ext = () => (ui.format === 'markdown' ? 'md' : 'txt');
const pathOf = (url) => { try { const u = new URL(url); return u.pathname + u.search; } catch { return url; } };

// ---------- Header ----------
for (const f of FORMATS) $('format').append(h('option', { value: f.id, text: f.label }));
chrome.storage.local.get('exportFormat').then(({ exportFormat }) => {
  if (FORMATS.some((f) => f.id === exportFormat)) ui.format = exportFormat;
  $('format').value = ui.format;
});
$('format').addEventListener('change', (e) => { ui.format = e.target.value; chrome.storage.local.set({ exportFormat: ui.format }); render(true); });
$('openSettings').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('starGithub').addEventListener('click', () => chrome.tabs.create({ url: GITHUB_URL }));
const TABS = ['apis', 'findings', 'history', 'repeater', 'fuzzer', 'scanner', 'diff'];
for (const t of TABS) {
  $(`wt-${t}`).addEventListener('click', () => { ui.tab = t; for (const x of TABS) $(`wt-${x}`).setAttribute('aria-selected', String(x === t)); render(true); });
}
async function replaySnap(s) { openRepeater(await baseFromSnap(s)); }
function openRepeater(req) {
  ui.rep = { method: req.method || 'GET', url: req.url || '', headers: (req.headers || []).map((x) => ({ ...x })), body: req.body ?? '', hadCookie: hasCookie(req.headers), profileIds: new Set(), running: false, results: [] };
  ui.tab = 'repeater';
  for (const x of TABS) $(`wt-${x}`).setAttribute('aria-selected', String(x === 'repeater'));
  render(true);
}

async function copy(text, what) {
  try { await navigator.clipboard.writeText(text); toast(`Copied ${what} as ${FORMATS.find((f) => f.id === ui.format).label}.`); } catch (e) { toast(e.message); }
}

function renderStats() {
  const s = ui.state;
  if (!s) return;
  const idx = Object.values(s.index);
  const open = Object.values(s.findings || {}).filter((f) => !f.dismissed);
  const armed = $('armed');
  armed.className = `armed-dot ${s.armed ? 'on' : ''}`;
  armed.textContent = s.armed ? `Armed: ${s.armed.origin}` : 'No tab armed';
  const stat = (n, l) => h('div', { class: 'stat' }, h('div', { class: 'n', text: String(n) }), h('div', { class: 'l', text: l }));
  $('stats').replaceChildren(
    stat(idx.length, 'APIs in the index'),
    stat(idx.filter((e) => e.tests).length, 'APIs tested'),
    stat(idx.filter((e) => e.starred).length, 'Starred'),
    stat(open.filter((f) => f.severity === 'high').length, 'High findings'),
    stat(open.length, 'Open findings'),
    stat(ui.history.length, s.settings?.keepHistory ? 'Saved requests' : 'Recent requests (session)'));
}

function render(force = false) {
  renderStats();
  const view = $('view');
  const ae = document.activeElement;
  if (!force && view.contains(ae) && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) return;
  if (!ui.state) return;
  const y = window.scrollY;
  const map = { apis: apisView, findings: findingsView, repeater: repeaterView, fuzzer: fuzzerView, scanner: scannerView, diff: diffView, history: historyView };
  view.replaceChildren(...(map[ui.tab] || historyView)().filter(Boolean));
  window.scrollTo(0, y);
}

function searchBox(key, placeholder) {
  return h('input', { type: 'search', placeholder, value: ui.q[key], 'aria-label': placeholder,
    oninput: (e) => { ui.q[key] = e.target.value; render(true); const el = document.querySelector('.toolbar input[type="search"]'); el?.focus(); el?.setSelectionRange(e.target.value.length, e.target.value.length); } });
}

function chips(options, current, set) {
  return h('div', { class: 'chips' }, options.map(([id, label, n]) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(current === id), text: `${label} ${n}`, onclick: () => { set(id); render(true); } })));
}

// ---------- APIs ----------
function apiRows() {
  const q = ui.q.apis.trim().toLowerCase();
  const f = ui.apiFilter;
  const nf = findingsByEndpoint();
  const rows = Object.values(ui.state.index)
    .filter((e) => f === 'all' || (f === 'starred' && e.starred) || (f === 'off' && e.intercept === false) || (f === 'untested' && !e.tests) || (f === 'findings' && nf[e.key]) || (f === 'spec' && e.fromSpec))
    .filter((e) => !q || `${e.method} ${e.pathTemplate} ${e.apiOrigin} ${e.appOrigin} ${e.notes}`.toLowerCase().includes(q));
  const { key, dir } = ui.sort;
  const val = (e) => ({ path: e.pathTemplate, method: e.method, tests: e.tests || 0, status: e.lastStatus || 0, findings: nf[e.key] || 0, last: e.lastTested || e.lastSeen || 0 }[key]);
  return rows.sort((a, b) => (b.starred - a.starred) || (val(a) > val(b) ? dir : val(a) < val(b) ? -dir : 0));
}

function findingsByEndpoint() {
  const m = {};
  for (const f of Object.values(ui.state.findings || {})) if (!f.dismissed) m[f.endpointKey] = (m[f.endpointKey] || 0) + 1;
  return m;
}

function sortTh(label, key) {
  const active = ui.sort.key === key;
  return h('th', { 'data-sort': key, 'aria-sort': active ? (ui.sort.dir > 0 ? 'ascending' : 'descending') : null,
    onclick: () => { ui.sort = { key, dir: active ? -ui.sort.dir : key === 'path' || key === 'method' ? 1 : -1 }; render(true); } }, label, active ? (ui.sort.dir > 0 ? ' ↑' : ' ↓') : '');
}

function apisView() {
  const all = Object.values(ui.state.index);
  const nf = findingsByEndpoint();
  const rows = apiRows();
  const toolbar = h('div', { class: 'toolbar' },
    searchBox('apis', 'Search method, path, origin or notes'),
    h('button', { class: 'btn', type: 'button', text: 'Import OpenAPI', onclick: importOpenApi }),
    h('button', { class: 'btn primary', type: 'button', text: 'Copy summary', onclick: () => rows.length ? copy(buildIndexSummary(rows, {}, ui.format).text, `${rows.length} APIs`) : toast('Nothing to copy.') }),
    h('button', { class: 'btn', type: 'button', text: 'Download', onclick: () => rows.length && download(`pawse-api-summary-${stamp()}.${ext()}`, buildIndexSummary(rows, {}, ui.format).text, 'text/plain') }),
    h('button', { class: 'btn', type: 'button', text: 'Download CSV', onclick: () => rows.length && download(`pawse-apis-${stamp()}.csv`, apisCsv(rows, nf), 'text/csv') }),
    h('button', { class: 'btn', type: 'button', text: 'Export Postman', onclick: () => rows.length ? download(`pawse-apis-${stamp()}.postman_collection.json`, JSON.stringify(collectionFromIndex(rows, { name: 'Pawse API index' }), null, 2), 'application/json') && toast('Exported a Postman collection. Import with File → Import.') : toast('Nothing to export.') }));
  const filters = chips([['all', 'All', all.length], ['starred', 'Starred', all.filter((e) => e.starred).length], ['untested', 'Not tested', all.filter((e) => !e.tests).length],
    ['off', 'Not pausing', all.filter((e) => e.intercept === false).length], ['findings', 'With findings', all.filter((e) => nf[e.key]).length], ['spec', 'From spec', all.filter((e) => e.fromSpec).length]], ui.apiFilter, (v) => { ui.apiFilter = v; });
  const cov = coverage(ui.state.index);
  const covBar = cov.total ? h('div', { class: 'coverage' }, h('strong', { text: `Spec coverage: ${cov.tested}/${cov.total} (${cov.pct}%)` }),
    h('div', { class: 'cov-bar' }, h('div', { class: 'cov-fill', style: `width:${cov.pct}%` })), h('span', { class: 'muted', text: `${cov.untested} endpoint${cov.untested === 1 ? '' : 's'} not tested yet` })) : null;
  if (!rows.length) return [toolbar, covBar, filters, h('div', { class: 'empty' }, h('strong', { text: all.length ? 'No APIs match' : 'No APIs yet' }), all.length ? 'Try another search or filter.' : 'APIs appear here after Pawse pauses them in an armed tab, or import an OpenAPI spec.')].filter(Boolean);
  const table = h('table', { class: 'ptable' },
    h('thead', {}, h('tr', {}, h('th', { text: '' }), sortTh('Method', 'method'), sortTh('Endpoint', 'path'), h('th', { text: 'API origin' }), sortTh('Tests', 'tests'),
      h('th', { text: 'Last outcome' }), sortTh('Status', 'status'), sortTh('Last activity', 'last'), sortTh('Findings', 'findings'), h('th', { text: 'Notes' }), h('th', { text: 'Pausing' }))),
    h('tbody', {}, rows.map((e) => h('tr', {},
      h('td', {}, h('button', { class: 'star', type: 'button', 'aria-pressed': String(!!e.starred), 'aria-label': e.starred ? 'Unstar' : 'Star', text: e.starred ? '★' : '☆', onclick: () => call('indexUpdate', { key: e.key, patch: { starred: !e.starred } }) })),
      h('td', { class: 'mono', text: e.method }),
      h('td', { class: 'mono', text: e.pathTemplate, title: e.samplePath }),
      h('td', { class: 'mono', text: e.apiOrigin }),
      h('td', { text: String(e.tests || 0) }),
      h('td', { text: e.lastOutcome ? OUTCOME_LABEL[e.lastOutcome] || e.lastOutcome : 'Seen, not tested' }),
      h('td', { text: e.lastStatus ? String(e.lastStatus) : '' }),
      h('td', { text: ago(e.lastTested || e.lastSeen), title: fmtDate(e.lastTested || e.lastSeen) }),
      h('td', {}, nf[e.key] ? h('button', { class: 'linklike', type: 'button', text: String(nf[e.key]), onclick: () => { ui.q.findings = e.pathTemplate; $('wt-findings').click(); } }) : ''),
      h('td', {}, h('textarea', { class: 'notes-in', rows: '1', value: e.notes || '', placeholder: 'Add a note', 'aria-label': `Notes for ${e.method} ${e.pathTemplate}`,
        onchange: (ev) => call('indexUpdate', { key: e.key, patch: { notes: ev.target.value } }).then(() => toast('Notes saved.')).catch((x) => toast(x.message)) })),
      h('td', {}, switchEl(e.intercept !== false, `Pause ${e.method} ${e.pathTemplate}`, () => call('indexUpdate', { key: e.key, patch: { intercept: e.intercept === false } }))))))
  );
  return [toolbar, covBar, filters, h('div', { class: 'tablewrap' }, table)];
}

const csvCell = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // keep spreadsheets from treating notes as formulas
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
function apisCsv(rows, nf) {
  const head = ['Starred', 'Method', 'Endpoint', 'API origin', 'App origin', 'Tests', 'Last outcome', 'Last status', 'Last tested', 'Open findings', 'Pausing', 'Notes'];
  const lines = rows.map((e) => [e.starred ? 'yes' : '', e.method, e.pathTemplate, e.apiOrigin, e.appOrigin, e.tests || 0, e.lastOutcome ? OUTCOME_LABEL[e.lastOutcome] || e.lastOutcome : '',
    e.lastStatus || '', e.lastTested ? new Date(e.lastTested).toISOString() : '', nf[e.key] || 0, e.intercept === false ? 'no' : 'yes', e.notes || ''].map(csvCell).join(','));
  return [head.join(','), ...lines].join('\n');
}

// ---------- Findings ----------
function findingsView() {
  const all = Object.values(ui.state.findings || {});
  const open = all.filter((f) => !f.dismissed);
  const q = ui.q.findings.trim().toLowerCase();
  const rows = all
    .filter((f) => (ui.sevFilter === 'dismissed' ? f.dismissed : !f.dismissed))
    .filter((f) => ['open', 'dismissed'].includes(ui.sevFilter) || f.severity === ui.sevFilter)
    .filter((f) => !q || `${f.title} ${f.method} ${f.pathTemplate} ${f.apiOrigin} ${f.detail}`.toLowerCase().includes(q))
    .sort((a, b) => (SEV[a.severity] - SEV[b.severity]) || (b.lastSeen - a.lastSeen));
  const toolbar = h('div', { class: 'toolbar' },
    searchBox('findings', 'Search findings'),
    h('button', { class: 'btn primary', type: 'button', text: 'Copy report', onclick: () => rows.length ? copy(buildFindingsReport(rows, {}, ui.format).text, `${rows.length} findings`) : toast('Nothing to copy.') }),
    h('button', { class: 'btn', type: 'button', text: 'Download', onclick: () => rows.length && download(`pawse-findings-${stamp()}.${ext()}`, buildFindingsReport(rows, {}, ui.format).text, 'text/plain') }),
    h('button', { class: 'btn ghost', type: 'button', text: 'Clear all', onclick: () => confirm('Clear every finding?') && call('findingsClear').then(() => toast('Findings cleared.')) }));
  const filters = chips([['open', 'Open', open.length], ...['high', 'medium', 'low', 'info'].map((s) => [s, s[0].toUpperCase() + s.slice(1), open.filter((f) => f.severity === s).length]), ['dismissed', 'Dismissed', all.length - open.length]],
    ui.sevFilter, (v) => { ui.sevFilter = v; });
  const off = ui.state.settings?.passiveChecks === false ? h('div', { class: 'notice warn' }, h('p', { text: 'Passive checks are off in Settings, so no new findings are recorded.' })) : null;
  if (!rows.length) return [toolbar, filters, off, h('div', { class: 'empty' }, h('strong', { text: all.length ? 'No findings match' : 'No findings yet' }), all.length ? 'Try another filter.' : 'Findings appear as your app receives responses from your rules’ API origins.')];
  const table = h('table', { class: 'ptable' },
    h('thead', {}, h('tr', {}, ['Severity', 'Finding', 'Endpoint', 'API origin', 'Detail', 'Seen', 'Last seen', ''].map((t) => h('th', { text: t })))),
    h('tbody', {}, rows.map((f) => h('tr', {},
      h('td', {}, h('span', { class: `sev ${f.severity}`, text: f.severity })),
      h('td', { text: f.title }),
      h('td', { class: 'mono', text: `${f.method} ${f.pathTemplate}`, title: f.samplePath }),
      h('td', { class: 'mono', text: f.apiOrigin }),
      h('td', { text: f.detail }),
      h('td', { text: `${f.count}×` }),
      h('td', { text: ago(f.lastSeen), title: fmtDate(f.lastSeen) }),
      h('td', {}, h('button', { class: 'btn tiny ghost', type: 'button', text: f.dismissed ? 'Restore' : 'Dismiss', onclick: () => call('findingUpdate', { id: f.id, patch: { dismissed: !f.dismissed } }) }))))));
  return [toolbar, filters, off, h('div', { class: 'tablewrap' }, table)];
}

// ---------- History ----------
function historyView() {
  const saved = !!ui.state.settings?.keepHistory;
  const q = ui.q.history.trim().toLowerCase();
  const rows = ui.history.filter((s) => !q || `${s.method} ${s.url} ${s.outcome} ${s.status} ${s.ruleName}`.toLowerCase().includes(q));
  const src = h('p', { class: 'srcnote' }, saved
    ? `Showing ${ui.history.length} saved request${ui.history.length === 1 ? '' : 's'} from this device (Save request history is on). Credentials and secret fields were redacted before saving. `
    : 'Showing the last 25 requests from this browser session. They’re cleared when Chrome restarts. To keep a longer history on this device, turn on Save request history in ',
  saved ? null : h('button', { class: 'linklike', type: 'button', text: 'Settings', onclick: () => chrome.tabs.create({ url: chrome.runtime.getURL('settings.html#privacy') }) }), saved ? null : '.');
  const toolbar = h('div', { class: 'toolbar' },
    searchBox('history', 'Search method, URL, outcome or status'),
    h('button', { class: 'btn', type: 'button', text: 'Download all reports', onclick: () => {
      if (!rows.length) return toast('Nothing to download.');
      const sep = ui.format === 'markdown' ? '\n\n---\n\n' : '\n\n' + '-'.repeat(60) + '\n\n';
      download(`pawse-evidence-${stamp()}.${ext()}`, rows.map((s) => buildRequestReport(s, { includeBody: true }, ui.format).text).join(sep), 'text/plain');
    } }),
    h('button', { class: 'btn', type: 'button', text: 'Export HAR', onclick: () => rows.length && download(`pawse-${stamp()}.har`, JSON.stringify(buildHar(rows, { version: ui.state.version || '1.3.0' }), null, 2), 'application/json') }),
    h('button', { class: 'btn', type: 'button', text: 'Export Postman', onclick: () => exportPostmanSnaps(rows, 'Pawse history') }),
    h('button', { class: 'btn', type: 'button', text: 'Export JSON', onclick: () => rows.length && download(`pawse-history-${stamp()}.json`, JSON.stringify({ pawse: 1, kind: 'history', exportedAt: new Date().toISOString(), redacted: true, requests: rows }, null, 2)) }));
  if (!rows.length) return [src, toolbar, h('div', { class: 'empty' }, h('strong', { text: ui.history.length ? 'No requests match' : 'No requests yet' }), ui.history.length ? 'Try another search.' : 'Requests appear here after you decide on them in the side panel.')];
  if (!rows.some((s) => s.id === ui.selected)) ui.selected = rows[0].id;
  const list = h('div', { class: 'hlist' }, rows.map((s) => {
    const cls = s.outcome === 'dropped' ? 'dropped' : ['timeout', 'expired', 'released'].includes(s.outcome) ? 'warn' : ['forwarded-edited', 'response-edited', 'mocked'].includes(s.outcome) ? 'edited' : 'ok';
    return h('button', { class: 'qrow', type: 'button', 'aria-current': String(ui.selected === s.id), onclick: () => { ui.selected = s.id; render(true); } },
      h('span', { class: 'method' }, s.method, s.stage === 'response' ? h('span', { class: 'pill resp', text: 'RESP' }) : null),
      h('span', { class: 'qpath', text: (() => { try { const u = new URL(s.sentUrl || s.url); return u.pathname + u.search; } catch { return s.url; } })(), title: s.url }),
      h('span', { class: 'qmeta' }, h('span', { class: `pill ${cls}`, text: `${OUTCOME_LABEL[s.outcome] ? s.outcome.replace('forwarded-', '').replace('response-', '') : s.outcome}${s.status ? ' ' + s.status : ''}` }), ' ', ago(s.decidedAt)));
  }));
  return [src, toolbar, h('div', { class: 'split' }, list, historyDetail(rows.find((s) => s.id === ui.selected)))];
}

function historyDetail(s) {
  if (!s) return h('div');
  const report = buildRequestReport(s, { includeBody: true }, ui.format);
  const resp = s.stage === 'response' || s.outcome === 'mocked';
  const pane = h('div', { class: 'pane' },
    h('dl', { class: 'kv' },
      h('dt', { text: 'Outcome' }), h('dd', { text: OUTCOME_LABEL[s.outcome] || s.outcome }),
      h('dt', { text: 'Response' }), h('dd', { text: responseLabel(s) }),
      h('dt', { text: 'Rule' }), h('dd', { text: s.ruleName || '' }),
      h('dt', { text: 'App' }), h('dd', { text: s.appOrigin }),
      h('dt', { text: 'Decided' }), h('dd', { text: fmtDate(s.decidedAt) })),
    h('div', { class: 'section-title', text: 'Report preview' }),
    h('pre', { class: 'code', text: report.text }),
    s.sentHeaders || s.originalHeaders ? [h('div', { class: 'section-title', text: 'Request headers (credentials redacted)' }), h('pre', { class: 'code', text: (s.sentHeaders || s.originalHeaders).map((x) => `${x.name}: ${x.value}`).join('\n') })] : null,
    resp && s.responseHeaders ? [h('div', { class: 'section-title', text: 'Response headers (credentials redacted)' }), h('pre', { class: 'code', text: s.responseHeaders.map((x) => `${x.name}: ${x.value}`).join('\n') })] : null);
  return h('div', { class: 'hdetail' },
    h('div', { class: 'dest' }, h('div', { class: 'url' }, h('strong', { text: s.method + ' ' }), s.sentUrl || s.url), h('div', { class: 'sub', text: report.title })),
    pane,
    h('div', { class: 'decide' },
      h('button', { class: 'btn primary', type: 'button', text: 'Copy report', onclick: () => copy(report.text, 'the report') }),
      h('button', { class: 'btn', type: 'button', text: 'Replay / as…', onclick: () => replaySnap(s) }),
      h('button', { class: 'btn', type: 'button', text: 'Download', onclick: () => download(`${(report.title || 'pawse-report').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)}.${ext()}`, report.text, 'text/plain') })));
}

// ---------- Repeater ----------
function repeaterView() {
  if (!ui.rep) {
    const recent = ui.history.slice(0, 20);
    return [h('p', { class: 'lead', text: 'Resend a request with your edits, as many times as you like, and replay it as different auth profiles to test for IDOR/BOLA. Requests run from the armed tab. A profile replaces the original Authorization and cookies. Arm the tab you’re testing first.' }),
      ui.state.armed ? null : h('div', { class: 'notice warn' }, h('p', { text: 'No tab is armed. Arm the tab you’re testing in the Pawse side panel, then come back.' })),
      recent.length ? h('div', {}, h('div', { class: 'section-title', text: 'Start from a recent request' }),
        h('div', { class: 'hlist' }, recent.map((srec) => h('button', { class: 'qrow', type: 'button', onclick: () => replaySnap(srec) },
          h('span', { class: 'method', text: srec.method }), h('span', { class: 'qpath', text: pathOf(srec.sentUrl || srec.url), title: srec.url }), h('span', { class: 'qmeta', text: ago(srec.decidedAt) })))))
        : h('div', { class: 'empty' }, h('strong', { text: 'Nothing to replay yet' }), 'Decide on a request in the side panel, then open it here, or build one below.'),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'button', text: 'New request', onclick: () => openRepeater({ method: 'GET', url: ui.state.armed ? ui.state.armed.origin + '/' : '', headers: [], body: '' }) }))];
  }
  const r = ui.rep;
  const profiles = ui.state.profiles || [];
  const methodSel = h('select', {}, ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map((m) => h('option', { value: m, text: m })));
  methodSel.value = r.method; methodSel.onchange = (e) => { r.method = e.target.value; };
  const form = h('div', { class: 'rep-form' },
    redactedNotice(r),
    h('div', { class: 'row' }, h('label', { class: 'field', style: 'width:110px' }, 'Method', methodSel),
      h('label', { class: 'field', style: 'flex:1' }, 'URL', h('input', { class: 'mono', value: r.url, oninput: (e) => { r.url = e.target.value; } }))),
    h('label', { class: 'field' }, 'Headers (one per line, Name: value)', h('textarea', { class: 'mono', rows: '5', value: r.headers.map((x) => `${x.name}: ${x.value}`).join('\n'), oninput: (e) => { r.headers = parseHeaderLines(e.target.value); } })),
    h('label', { class: 'field' }, 'Body', h('textarea', { class: 'mono body-editor', rows: '5', value: r.body, oninput: (e) => { r.body = e.target.value; } })),
    h('div', { class: 'field' }, 'Replay as',
      h('div', { class: 'chips' },
        h('label', { class: 'chip' }, h('input', { type: 'checkbox', checked: r.profileIds.size === 0, onchange: (e) => { if (e.target.checked) r.profileIds.clear(); render(true); } }), ' As sent'),
        profiles.map((p) => h('label', { class: 'chip' }, h('input', { type: 'checkbox', checked: r.profileIds.has(p.id), onchange: (e) => { e.target.checked ? r.profileIds.add(p.id) : r.profileIds.delete(p.id); render(true); } }), ' ', p.color ? h('span', { class: 'swatch', style: `background:${p.color};width:10px;height:10px;display:inline-block;vertical-align:middle` }) : null, ' ' + p.name)))),
    profiles.length ? null : h('p', { class: 'prow-help' }, 'Add auth profiles in ', h('button', { class: 'linklike', type: 'button', text: 'Settings', onclick: () => chrome.tabs.create({ url: chrome.runtime.getURL('settings.html#profiles') }) }), ' to replay as another identity.'),
    h('div', { class: 'row' },
      h('button', { class: 'btn primary', type: 'button', text: r.running ? 'Sending…' : 'Send', disabled: r.running || !ui.state.armed, onclick: () => runRepeater() }),
      h('button', { class: 'btn ghost', type: 'button', text: 'Clear results', onclick: () => { r.results = []; render(true); } }),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn ghost', type: 'button', text: 'Close', onclick: () => { ui.rep = null; render(true); } })));
  const results = h('div', { class: 'rep-results' }, r.results.length ? r.results.map(repCard) : h('p', { class: 'muted', text: ui.state.armed ? 'Send to see responses here. When you replay as several profiles, their status and body size are compared.' : 'Arm the tab you’re testing to send.' }));
  return [h('div', { class: 'rep' }, form, results)];
}
function parseHeaderLines(text) {
  return String(text).split('\n').map((line) => { const i = line.indexOf(':'); if (i < 0) return null; return { name: line.slice(0, i).trim(), value: line.slice(i + 1).trim() }; }).filter((x) => x && x.name);
}
function repCard(res, i, all) {
  const cls = !res.ok ? 'err2' : res.status >= 200 && res.status < 300 ? 'ok2' : 'warn2';
  const flag = res.expectForbidden && !res.inconclusive && res.ok && res.status >= 200 && res.status < 300;
  const base = all[0];
  const sameAsBase = i > 0 && base && res.ok && base.ok && res.status === base.status && res.bodyLength === base.bodyLength;
  return h('div', { class: `rep-card ${cls}` },
    h('div', { class: 'rep-head' }, h('span', { class: 'pill ok', text: res.label }),
      res.ok ? h('span', { class: 'rep-status', text: `${res.status} ${res.statusText}` }) : h('span', { class: 'rep-status', text: 'Failed' }),
      h('span', { class: 'rep-meta', text: res.ok ? `${res.bodyLength} bytes · ${res.ms} ms` : res.error }),
      flag ? h('span', { class: 'sev high', text: 'Possible IDOR' }) : null,
      sameAsBase ? h('span', { class: 'pill warn', text: 'Same as “As sent”' }) : null),
    res.note ? h('p', { class: 'prow-help', text: res.note }) : null,
    res.ok && res.body ? h('pre', { class: 'code', style: 'max-height:200px', text: res.body.slice(0, 4000) }) : null);
}
async function runRepeater() {
  const r = ui.rep;
  if (!r.url) return toast('Enter a URL.');
  r.running = true; render(true);
  try {
    const ids = [...r.profileIds];
    const req = { method: r.method, url: r.url, headers: r.headers, body: r.body, cookies: r.hadCookie && !hasCookie(r.headers) ? 'none' : 'page' };
    r.results = await call('replayAll', { request: req, profileIds: r.profileIds.size ? ids : [null] });
  } catch (e) { toast(e.message); }
  r.running = false; render(true);
}

// ---------- OpenAPI import ----------
async function importOpenApi() {
  const file = await pickFile('.json,.yaml,.yml,application/json');
  if (!file) return;
  if (file.text == null) return toast('That file is larger than 5 MB.');
  if (/\.(ya?ml)$/i.test(file.name) || /^\s*[a-zA-Z]/.test(file.text.trim()) && !file.text.trim().startsWith('{')) {
    let data; try { data = JSON.parse(file.text); } catch { return toast('Please export the spec as JSON. YAML isn’t supported here; most tools (Swagger Editor, redocly) can convert it.'); }
    return finishOpenApi(data, file.name);
  }
  let data; try { data = JSON.parse(file.text); } catch (e) { return toast(`Not valid JSON: ${e.message}`); }
  finishOpenApi(data, file.name);
}
async function finishOpenApi(data, name) {
  let r = parseOpenApi(data);
  if (!r.ok && r.error === 'needs-origin') {
    const origin = prompt(`The spec "${r.title || name}" has no absolute server URL. Enter the API origin to use (e.g. https://api.staging.example.com):`, ui.state.armed ? '' : '');
    if (!origin) return;
    r = parseOpenApi(data, { apiOrigin: origin.trim() });
  }
  if (!r.ok) return toast(r.error === 'needs-origin' ? 'A valid API origin is required.' : r.error);
  try {
    const res = await call('specImport', { endpoints: r.endpoints });
    ui.coverageOrigin = r.apiOrigin;
    toast(`Imported ${res.added} new endpoint${res.added === 1 ? '' : 's'} from ${r.title || name} (${r.endpoints.length} in the spec). Coverage is shown above.`);
  } catch (e) { toast(e.message); }
}

// ---------- Postman export (buttons wired from toolbars) ----------
function exportPostmanSnaps(snaps, name) {
  if (!snaps.length) return toast('Nothing to export.');
  download(`pawse-${stamp()}.postman_collection.json`, JSON.stringify(collectionFromSnaps(snaps, { name, version: ui.state.version || '1.3.0' }), null, 2), 'application/json');
  toast('Exported a Postman collection. Import it in Postman with File → Import.');
}

// ---------- Fuzzer ----------
// The original request while the worker still holds it, otherwise the redacted copy.
async function baseFromSnap(s) {
  const raw = s.replayKey ? await call('replayBase', { key: s.replayKey }).catch(() => null) : null;
  if (raw) return { ...raw, headers: raw.headers.filter((x) => !/^x-pawse/i.test(x.name)) };
  return { method: s.method, url: s.sentUrl || s.url, headers: (s.sentHeaders || s.originalHeaders || []).filter((x) => !/^x-pawse/i.test(x.name)), body: s.sentBody ?? s.originalBody ?? '' };
}
const hasCookie = (headers) => (headers || []).some((x) => /^cookie$/i.test(x.name));
const isRedacted = (b) => hasRedaction(b.body) || (b.headers || []).some((x) => hasRedaction(x.value));
function redactedNotice(b) {
  return isRedacted(b) ? h('div', { class: 'notice warn' }, h('p', { text: 'Pawse no longer has this request’s original credentials; it keeps them only until the tab is disarmed. Replace the [redacted] text, or capture the request again.' })) : null;
}
function fuzzerView() {
  if (!ui.fuzz) {
    const recent = ui.history.slice(0, 20);
    return [h('p', { class: 'lead', text: 'Send a payload list over one insertion point of a request and watch the status/length/time for anomalies — a lightweight Intruder. Runs in the armed tab, so arm the tab you’re testing first.' }),
      ui.state.armed ? null : h('div', { class: 'notice warn' }, h('p', { text: 'No tab is armed. Arm the tab in the Pawse side panel, then come back.' })),
      recent.length ? h('div', {}, h('div', { class: 'section-title', text: 'Start from a recent request' }),
        h('div', { class: 'hlist' }, recent.map((s) => h('button', { class: 'qrow', type: 'button', onclick: async () => { ui.fuzz = { base: await baseFromSnap(s), location: 'query', name: (parseQ(s)[0] || {}).name || '', set: 'boundary', custom: '', running: false, results: [] }; render(true); } },
          h('span', { class: 'method', text: s.method }), h('span', { class: 'qpath', text: pathOf(s.sentUrl || s.url), title: s.url }), h('span', { class: 'qmeta', text: ago(s.decidedAt) })))))
        : h('div', { class: 'empty' }, h('strong', { text: 'No requests captured yet' }), 'Decide on a request in the side panel first.')];
  }
  const z = ui.fuzz;
  const q = parseQ({ url: z.base.url });
  const locSel = h('select', {}, FUZZ_LOCATIONS.map((l) => h('option', { value: l, text: { query: 'Query parameter', header: 'Header', json: 'JSON body field', raw: 'Raw body (§marker§)' }[l] })));
  locSel.value = z.location; locSel.onchange = (e) => { z.location = e.target.value; render(true); };
  const nameInput = h('input', { class: 'mono', value: z.name, placeholder: z.location === 'json' ? '$.path.to.field' : z.location === 'header' ? 'Header-Name' : 'param', oninput: (e) => { z.name = e.target.value; } });
  const setSel = h('select', {}, [...Object.entries(PAYLOAD_SETS).map(([id, p]) => h('option', { value: id, text: p.label })), h('option', { value: 'custom', text: 'Custom (below)' })]);
  setSel.value = z.set; setSel.onchange = (e) => { z.set = e.target.value; render(true); };
  const form = h('div', { class: 'rep-form' },
    redactedNotice(z.base),
    h('label', { class: 'field' }, 'Request', h('input', { class: 'mono', value: `${z.base.method} ${z.base.url}`, readonly: true })),
    h('div', { class: 'two wide' }, h('label', { class: 'field' }, 'Insert into', locSel), h('label', { class: 'field' }, z.location === 'query' ? 'Parameter' : z.location === 'header' ? 'Header' : z.location === 'json' ? 'JSON path' : 'Marker', nameInput)),
    z.location === 'query' && q.length ? h('div', { class: 'chips' }, q.map((p) => h('button', { class: 'chip', type: 'button', text: p.name, onclick: () => { z.name = p.name; render(true); } }))) : null,
    h('label', { class: 'field' }, 'Payloads', setSel),
    z.set === 'custom' ? h('textarea', { class: 'mono', rows: '5', placeholder: 'One payload per line', value: z.custom, oninput: (e) => { z.custom = e.target.value; } }) : h('p', { class: 'prow-help', text: `${PAYLOAD_SETS[z.set].list.length} payloads: ${PAYLOAD_SETS[z.set].list.slice(0, 6).join(', ')}…` }),
    h('div', { class: 'row' },
      h('button', { class: 'btn primary', type: 'button', text: z.running ? 'Running…' : 'Run fuzzer', disabled: z.running || !ui.state.armed, onclick: () => runFuzz() }),
      h('button', { class: 'btn ghost', type: 'button', text: 'Close', onclick: () => { ui.fuzz = null; render(true); } })));
  const results = z.results.length ? fuzzTable(z.results) : h('p', { class: 'muted', text: 'Run to see a results table. Rows that differ in status or size are flagged.' });
  return [h('div', { class: 'rep' }, form, h('div', {}, results))];
}
function parseQ(s) { try { return [...new URL(s.url).searchParams].map(([name, value]) => ({ name, value })); } catch { return []; } }
function fuzzTable(results) {
  return h('div', { class: 'tablewrap' }, h('table', { class: 'ptable' },
    h('thead', {}, h('tr', {}, ['#', 'Payload', 'Status', 'Length', 'Time', ''].map((t) => h('th', { text: t })))),
    h('tbody', {}, results.map((r, i) => h('tr', { style: r.outlier ? 'background:var(--amber-soft)' : '' },
      h('td', { text: String(i + 1) }),
      h('td', { class: 'mono', text: r.payload.length > 40 ? r.payload.slice(0, 40) + '…' : r.payload || '(empty)' }),
      h('td', { class: 'mono', text: r.ok ? String(r.status) : 'err' }),
      h('td', { text: r.ok ? String(r.bodyLength) : '' }),
      h('td', { text: r.ok ? r.ms + ' ms' : (r.error || '') }),
      h('td', {}, r.outlier ? h('span', { class: 'pill warn', text: 'outlier' }) : ''))))));
}
async function runFuzz() {
  const z = ui.fuzz;
  if (!z.name && z.location !== 'raw') return toast('Choose an insertion point.');
  const payloads = z.set === 'custom' ? parsePayloads(z.custom) : PAYLOAD_SETS[z.set].list;
  if (!payloads.length) return toast('Add some payloads.');
  if (isRedacted(z.base)) return toast('Capture this request again first: its original credentials are gone.');
  if (payloads.length > 300) return toast('Keep it under 300 payloads for the browser.');
  z.running = true; z.results = []; render(true);
  const reqs = fuzzRequests(z.base, { location: z.location, name: z.name }, payloads);
  const out = [];
  for (const { payload, request } of reqs) {
    try { const r = await call('replay', { request }); out.push({ payload, ok: r.ok, status: r.status, bodyLength: r.bodyLength, ms: r.ms, error: r.error }); }
    catch (e) { out.push({ payload, ok: false, error: e.message }); }
    z.results = markOutliers(out); render(true);
  }
  z.running = false; render(true);
  toast(`Fuzzer done: ${out.length} requests.`);
}

// ---------- Scanner ----------
function scannerView() {
  const scan = ui.state.scan || {};
  const enabled = SCAN_CHECKS.filter((c) => scan.checks && scan.checks[c.id] && (c.mode === 'safe' || scan.aggressive));
  const recent = ui.history.slice(0, 25);
  const st = ui.state.scanState;
  const running = st && st.running;
  const toolbar = h('div', {},
    h('p', { class: 'lead', text: 'The scanner replays crafted requests against your armed tab to look for auth bypass, IDOR, injection and more. It sends real requests — only run it on systems you’re authorized to test.' }),
    ui.state.armed ? null : h('div', { class: 'notice warn' }, h('p', { text: 'No tab is armed. Arm the tab you’re testing in the side panel first.' })),
    h('div', { class: 'notice' + (scan.aggressive ? ' warn' : '') }, h('p', {}, scan.aggressive ? 'Aggressive checks are ON — destructive methods and body injection may change data. ' : 'Safe mode: non-destructive checks only. ',
      h('button', { class: 'linklike', type: 'button', text: 'Change checks in Settings', onclick: () => chrome.tabs.create({ url: chrome.runtime.getURL('settings.html#scanner') }) }))));
  const checks = h('div', { class: 'coverage', style: 'flex-wrap:wrap' }, h('strong', { text: `${enabled.length} check${enabled.length === 1 ? '' : 's'} enabled:` }),
    ...enabled.map((c) => h('span', { class: 'pill ok', text: c.label })), enabled.length ? null : h('span', { class: 'muted', text: 'none — enable some in Settings' }));
  if (!recent.length) return [...toolbar.childNodes ? [toolbar] : [], checks, h('div', { class: 'empty' }, h('strong', { text: 'No requests to scan yet' }), 'Use your app with Pawse armed so requests appear, then scan them here.')];
  const targets = h('div', { class: 'hlist', style: 'max-height:320px' }, recent.map((s) => {
    const id = s.id;
    const on = ui.scanTargets.has(id);
    return h('label', { class: 'qrow', style: 'cursor:pointer' },
      h('input', { type: 'checkbox', checked: on, onchange: (e) => { e.target.checked ? ui.scanTargets.add(id) : ui.scanTargets.delete(id); render(true); } }),
      h('span', { class: 'method', text: s.method }), h('span', { class: 'qpath', text: pathOf(s.sentUrl || s.url), title: s.url }), h('span', { class: 'qmeta', text: ago(s.decidedAt) }));
  }));
  const progress = running
    ? h('div', { class: 'coverage' }, h('strong', { text: `Scanning… ${st.done}/${st.total}` }), h('div', { class: 'cov-bar' }, h('div', { class: 'cov-fill', style: `width:${st.total ? Math.round(st.done / st.total * 100) : 0}%` })), h('span', { class: 'muted', text: `${st.findings} findings` }), h('button', { class: 'btn tiny', type: 'button', text: 'Stop', onclick: () => call('scanCancel') }))
    : st && st.done ? h('p', { class: 'srcnote', text: `Last scan: ${st.done} requests, ${st.findings} findings. ` }) : null;
  const run = h('div', { class: 'row' },
    h('button', { class: 'btn primary', type: 'button', text: running ? 'Scanning…' : 'Run scan', disabled: running || !ui.state.armed || !enabled.length, onclick: () => runScanNow(recent) }),
    h('button', { class: 'btn ghost', type: 'button', text: 'Select all', onclick: () => { recent.forEach((s) => ui.scanTargets.add(s.id)); render(true); } }),
    h('button', { class: 'btn ghost', type: 'button', text: 'Clear', onclick: () => { ui.scanTargets.clear(); render(true); } }),
    Object.keys(ui.state.findings || {}).length ? h('button', { class: 'btn', type: 'button', text: 'View findings', onclick: () => { ui.tab = 'findings'; for (const x of TABS) $(`wt-${x}`).setAttribute('aria-selected', String(x === 'findings')); render(true); } }) : null);
  return [toolbar, checks, h('div', { class: 'section-title', text: 'Requests to scan' }), targets, progress, run];
}
async function runScanNow(recent) {
  const picked = await Promise.all(recent.filter((s) => ui.scanTargets.has(s.id)).map(baseFromSnap));
  if (!picked.length) return toast('Select at least one request to scan.');
  const targets = picked.filter((b) => !isRedacted(b));
  if (!targets.length) return toast('Capture these requests again first: their original credentials are gone.');
  if (targets.length < picked.length) toast(`Skipping ${picked.length - targets.length} request(s) whose original credentials are gone.`);
  const scan = ui.state.scan || {};
  const checks = SCAN_CHECKS.filter((c) => scan.checks && scan.checks[c.id] && (c.mode === 'safe' || scan.aggressive)).map((c) => c.id);
  try { const sum = await call('runScan', { targets, checks }); toast(`Scan finished: ${sum.requests} requests, ${sum.findings} findings.`); }
  catch (e) { toast(e.message); }
  render(true);
}

// ---------- Diff ----------
function diffView() {
  const withResp = ui.history.filter((s) => (s.sentResponseBody ?? s.originalResponseBody ?? s.sentBody ?? s.originalBody));
  if (withResp.length < 1) return [h('p', { class: 'lead', text: 'Compare two captured responses side by side. Capture some requests first.' })];
  const pick = (which) => h('select', { onchange: (e) => { ui[which] = e.target.value; render(true); } },
    h('option', { value: '', text: '— choose —' }), withResp.map((s) => h('option', { value: s.id, text: `${s.method} ${pathOf(s.sentUrl || s.url)} · ${s.status || ''} · ${ago(s.decidedAt)}` })));
  const a = withResp.find((s) => s.id === ui.diffA);
  const b = withResp.find((s) => s.id === ui.diffB);
  const selA = pick('diffA'); if (ui.diffA) selA.value = ui.diffA;
  const selB = pick('diffB'); if (ui.diffB) selB.value = ui.diffB;
  const bodyOf = (s) => s ? String(s.sentResponseBody ?? s.originalResponseBody ?? s.sentBody ?? s.originalBody ?? '') : '';
  let diffEl = h('p', { class: 'muted', text: 'Pick two responses to compare.' });
  if (a && b) {
    const changes = bodyChanges(bodyOf(a), bodyOf(b)).filter((c) => c.kind !== 'reformatted');
    diffEl = h('div', {},
      h('div', { class: 'coverage' }, h('strong', { text: changes.length ? `${changes.length} difference${changes.length === 1 ? '' : 's'}` : 'No structural differences' }),
        h('span', { class: 'muted', text: `A: ${a.status || '?'} (${bodyOf(a).length}b) · B: ${b.status || '?'} (${bodyOf(b).length}b)` })),
      changes.length ? h('ul', { class: 'changes' }, changes.slice(0, 200).map((c) => h('li', {},
        h('span', { class: `kind ${c.kind}`, text: c.kind }), h('span', { class: 'what', text: c.path === '(body)' ? 'Body' : c.path }),
        h('span', { class: 'detail', text: c.kind === 'removed' ? `was ${c.before}` : c.kind === 'added' ? c.after : `${c.before} → ${c.after}` })))) : null,
      h('div', { class: 'split' }, h('pre', { class: 'code', text: bodyOf(a).slice(0, 8000) }), h('pre', { class: 'code', text: bodyOf(b).slice(0, 8000) })));
  }
  return [h('p', { class: 'lead', text: 'Compare two captured responses — handy for authorization testing (same request as two users) or before/after an edit.' }),
    h('div', { class: 'two wide' }, h('label', { class: 'field' }, 'Response A', selA), h('label', { class: 'field' }, 'Response B', selB)), diffEl];
}
