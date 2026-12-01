// Pawse Workspace: a full-tab view of the API index, findings and request history.
// Same data source as the side panel (the service worker and this profile's storage). Nothing leaves the browser.
import { h, $, toast, connectWorker, download, stamp, switchEl } from './lib/ui.js';
import { FORMATS, OUTCOME_LABEL, buildIndexSummary, buildFindingsReport, buildRequestReport, responseLabel } from './lib/export.js';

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
};

const call = connectWorker((s) => {
  ui.state = s;
  if (s.historyRev !== ui.historyRev) loadHistory();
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

// ---------- Header ----------
for (const f of FORMATS) $('format').append(h('option', { value: f.id, text: f.label }));
chrome.storage.local.get('exportFormat').then(({ exportFormat }) => {
  if (FORMATS.some((f) => f.id === exportFormat)) ui.format = exportFormat;
  $('format').value = ui.format;
});
$('format').addEventListener('change', (e) => { ui.format = e.target.value; chrome.storage.local.set({ exportFormat: ui.format }); render(true); });
$('openSettings').addEventListener('click', () => chrome.runtime.openOptionsPage());
for (const t of ['apis', 'findings', 'history']) {
  $(`wt-${t}`).addEventListener('click', () => {
    ui.tab = t;
    for (const x of ['apis', 'findings', 'history']) $(`wt-${x}`).setAttribute('aria-selected', String(x === t));
    render(true);
  });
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
  view.replaceChildren(...(ui.tab === 'apis' ? apisView() : ui.tab === 'findings' ? findingsView() : historyView()).filter(Boolean));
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
    .filter((e) => f === 'all' || (f === 'starred' && e.starred) || (f === 'off' && e.intercept === false) || (f === 'untested' && !e.tests) || (f === 'findings' && nf[e.key]))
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
    h('button', { class: 'btn primary', type: 'button', text: 'Copy summary', onclick: () => rows.length ? copy(buildIndexSummary(rows, {}, ui.format).text, `${rows.length} APIs`) : toast('Nothing to copy.') }),
    h('button', { class: 'btn', type: 'button', text: 'Download', onclick: () => rows.length && download(`pawse-api-summary-${stamp()}.${ext()}`, buildIndexSummary(rows, {}, ui.format).text, 'text/plain') }),
    h('button', { class: 'btn', type: 'button', text: 'Download CSV', onclick: () => rows.length && download(`pawse-apis-${stamp()}.csv`, apisCsv(rows, nf), 'text/csv') }));
  const filters = chips([['all', 'All', all.length], ['starred', 'Starred', all.filter((e) => e.starred).length], ['untested', 'Not tested', all.filter((e) => !e.tests).length],
    ['off', 'Not pausing', all.filter((e) => e.intercept === false).length], ['findings', 'With findings', all.filter((e) => nf[e.key]).length]], ui.apiFilter, (v) => { ui.apiFilter = v; });
  if (!rows.length) return [toolbar, filters, h('div', { class: 'empty' }, h('strong', { text: all.length ? 'No APIs match' : 'No APIs yet' }), all.length ? 'Try another search or filter.' : 'APIs appear here after Pawse pauses them in an armed tab.')];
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
  return [toolbar, filters, h('div', { class: 'tablewrap' }, table)];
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
      h('button', { class: 'btn', type: 'button', text: 'Download', onclick: () => download(`${(report.title || 'pawse-report').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)}.${ext()}`, report.text, 'text/plain') })));
}
