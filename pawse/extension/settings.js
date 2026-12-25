// Pawse settings page. Settings and rules are written to chrome.storage.local, which the service
// worker watches; history, findings, index imports and Delete all go through the worker.
import { h, $, toast, connectWorker, download, pickFile, stamp, switchEl } from './lib/ui.js';
import { DEFAULT_SETTINGS, sanitizeSettings, exportRulesFile, exportSettingsFile, parseImport, mergeRules, MAX_HISTORY, sanitizeProfile, sanitizeProfiles, MAX_PROFILES } from './lib/config.js';
import { bootTheme, applyTheme, PRESETS, DEFAULT_THEME, sanitizeTheme, contrastRatio, THEME_MODES } from './lib/theme.js';
import { sanitizeScan, DEFAULT_SCAN, sanitizeRedirect, sanitizeMatchReplace, sanitizeTransforms, MR_TARGETS } from './lib/config.js';
import { SCAN_CHECKS } from './lib/scan.js';
bootTheme();
const GITHUB_URL = 'https://github.com/ShrihariMohan/pawse';
const REVIEW_URL = 'https://chromewebstore.google.com/detail/pawse-interceptor/lifdjjnfnemeedpgoieohgafnhmopcmd/reviews';
const theme = () => sanitizeTheme(state?.themeVal || DEFAULT_THEME);

let state = null;
let sig = '';
let includeIndex = false;
chrome.storage.local.get('theme').then(({ theme }) => { if (state) { state.themeVal = theme; sig = ''; render(); } else pendingTheme = theme; });
let pendingTheme = null;
chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.theme && state) { state.themeVal = ch.theme.newValue; sig = ''; render(); } });
const call = connectWorker((s) => {
  s.themeVal = state?.themeVal ?? pendingTheme;
  state = s;
  const next = JSON.stringify([s.settings, s.rules, s.historyCount, Object.keys(s.index).length, Object.keys(s.findings || {}).length, !!s.armed, s.profiles, s.redirects, s.matchReplace, s.scan, s.themeVal]);
  if (next === sig) return;
  sig = next;
  render();
});

const openWorkspace = () => chrome.tabs.create({ url: chrome.runtime.getURL('workspace.html') });
$('openWorkspace').addEventListener('click', openWorkspace);

const settings = () => sanitizeSettings({ ...DEFAULT_SETTINGS, ...(state?.settings || {}) });
async function saveSettings(patch, msg) {
  try {
    await chrome.storage.local.set({ settings: { ...settings(), ...patch } });
    if (msg) toast(msg);
  } catch (e) { toast(e.message); }
}
async function saveRules(rules, msg) {
  try { await chrome.storage.local.set({ rules }); if (msg) toast(msg); } catch (e) { toast(e.message); }
}

function section(id, title, lead, ...body) {
  return h('section', { class: 'psection', id },
    h('h2', { text: title }),
    lead ? h('p', { class: 'plead', text: lead }) : null,
    ...body);
}

function settingRow(title, help, control) {
  return h('div', { class: 'prow' }, h('div', { class: 'prow-text' }, h('div', { class: 'prow-title', text: title }), help ? h('div', { class: 'prow-help' }, help) : null), h('div', { class: 'prow-control' }, control));
}

function toggleRow(key, title, help, onMsg, offMsg) {
  const s = settings();
  return settingRow(title, help, switchEl(s[key], title, () => saveSettings({ [key]: !s[key] }, s[key] ? offMsg : onMsg)));
}

function render() {
  if (!state) return;
  const main = $('main');
  const y = window.scrollY;
  const ae = document.activeElement;
  if (ae && main.contains(ae) && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) {
    ae.addEventListener('blur', () => { sig = ''; render(); }, { once: true });
    return;
  }
  main.replaceChildren(reviewSection(), themeSection(), interceptionSection(), scannerSection(), headersSection(), toolsSection(), profilesSection(), transformsSection(), rulesSection(), privacySection(), backupSection(), workspaceSection());
  window.scrollTo(0, y);
}

// ---------- Privacy ----------
function privacySection() {
  const s = settings();
  const hist = state.historyCount || 0;
  return section('privacy', 'Privacy and data', null,
    h('div', { class: 'promise' },
      h('strong', { text: 'Pawse collects nothing.' }),
      h('p', { text: 'No analytics, no telemetry, no account, no backend, no remote code. Pawse sends nothing to its developer or to third parties. The Repeater, fuzzer and scanner send requests to your API only when you run them. Everything below lives in this Chrome profile on this device and is never synced.' })),
    h('table', { class: 'ptable' },
      h('thead', {}, h('tr', {}, h('th', { text: 'What' }), h('th', { text: 'Where' }), h('th', { text: 'How long' }))),
      h('tbody', {},
        [['Rules, settings, API index and your notes', 'chrome.storage.local', 'Until you delete them or uninstall Pawse'],
          ['Security findings (endpoint, check name, header or cookie name; never values)', 'chrome.storage.local', 'Until you clear them'],
          ['Auth profiles, including the tokens and cookies you enter, unencrypted', 'chrome.storage.local', 'Until you delete them or uninstall Pawse'],
          ['Paused request and response headers, bodies and drafts', 'Service worker memory', 'Until you decide, the timeout, or disarm'],
          ['Recent requests with original credentials, for the Repeater, fuzzer and scanner', 'Service worker memory', 'Until disarm or you clear them'],
          ['Last 25 requests, with credentials and secret fields redacted', 'chrome.storage.session (memory)', 'Until Chrome restarts or you clear them'],
          ['Saved request history, only if you turn it on below', 'chrome.storage.local', s.keepHistory ? `On: ${hist} of up to ${MAX_HISTORY} saved` : 'Off: nothing saved'],
        ].map((r) => h('tr', {}, r.map((c) => h('td', { text: c })))))),
    settingRow('Save request history on this device',
      h('span', {}, `Off by default. When on, Pawse writes your last ${MAX_HISTORY} paused requests and responses to this browser profile so the Workspace can show them after a restart. That includes headers, request bodies and response bodies, with credentials and secret fields (password, token, apiKey, cardNumber and similar) redacted first. Other values in those bodies, such as names, emails or order data, are saved as they were. Turning this off deletes the saved history.`),
      switchEl(s.keepHistory, 'Save request history on this device', () => {
        if (!s.keepHistory && !confirm(`Save up to ${MAX_HISTORY} requests, including redacted headers and bodies, to this browser profile?`)) return;
        saveSettings({ keepHistory: !s.keepHistory }, s.keepHistory ? 'History is off. Saved history was deleted.' : 'History is on. New requests are saved on this device.');
      })),
    h('div', { class: 'row' },
      h('button', { class: 'btn', type: 'button', text: 'Delete saved history', disabled: !hist, onclick: async () => {
        try { await call('clearSavedHistory'); await call('clearHistory'); toast('Saved and recent history deleted.'); } catch (e) { toast(e.message); }
      } }),
      h('button', { class: 'btn danger', type: 'button', text: 'Delete all Pawse data', onclick: async () => {
        if (!confirm('Delete every rule, setting, API index entry, note, finding and saved request? This disarms the tab and can’t be undone. Export a backup first if you need one.')) return;
        try { await call('wipeAll'); toast('All Pawse data was deleted from this profile.'); } catch (e) { toast(e.message); }
      } })));
}

// ---------- Interception ----------
function interceptionSection() {
  const s = settings();
  const timeout = h('input', { type: 'number', min: '15', max: '600', step: '15', value: String(s.timeoutSec), class: 'num', 'aria-label': 'Release after seconds',
    onchange: (e) => {
      const v = Math.min(600, Math.max(15, Number(e.target.value) || 120));
      e.target.value = String(v);
      saveSettings({ timeoutSec: v }, `Paused requests now release after ${v} seconds.`);
    } });
  return section('interception', 'Interception', null,
    settingRow('Release paused requests unchanged after (seconds)', 'Your app may have its own request timeout. Keep this shorter than it. Applies to paused responses too.', timeout),
    toggleRow('blockOutOfScopeRedirects', 'Block redirects of edited requests that leave your API origins',
      'Chrome sends redirect hops with the original headers, not your edits. Blocking stops an edited request from being replayed somewhere you didn’t intend.', 'Out-of-scope redirects are blocked.', 'Out-of-scope redirects are allowed.'),
    toggleRow('autoFormat', 'Format JSON bodies and query parameters automatically',
      'Bodies open indented and query strings open as a table. If you only change whitespace, Pawse still sends the original bytes, so signed payloads stay valid.', 'JSON opens formatted.', 'Bodies open exactly as sent.'),
    toggleRow('passiveChecks', 'Run passive security checks',
      'Checks responses your app already receives from your rules’ API origins for CORS, cookie and header problems, card numbers, stack traces and database errors. No extra requests are sent.', 'Passive checks are on.', 'Passive checks are off.'),
    toggleRow('rearmOnReload', 'Stay armed when the page reloads',
      'Normally any top-level navigation disarms the tab. With this on, reloading the same origin (or navigating within it) keeps the tab armed, so you don’t have to re-arm after every reload. Navigating to a different origin still disarms.', 'Same-origin reloads keep the tab armed.', 'Any navigation disarms the tab.'));
}

// ---------- Headers ----------
function headersSection() {
  const s = settings();
  return section('headers', 'Header editing', null,
    settingRow('Advanced header editing',
      h('span', {}, 'Lets you edit Cookie, Origin, Referer, User-Agent and Sec-* request headers, and Set-Cookie on paused responses. Content-Length, Host and connection headers stay with Chrome. ',
        h('strong', { text: 'Edited Origin and Cookie values are sent exactly as typed, so a test can look like a request from another site or user. Use it only on systems you are authorized to test.' })),
      switchEl(s.advancedHeaders, 'Advanced header editing', () => saveSettings({ advancedHeaders: !s.advancedHeaders }, s.advancedHeaders ? 'Advanced header editing is off. Cookie, Origin, Referer and User-Agent are locked.' : 'Advanced header editing is on.'))));
}

// ---------- Tools and testing ----------
function toolsSection() {
  return section('tools', 'Tools and testing', 'Turn on the extra tools Pawse shows in the side panel while you work. The tools themselves run on each request you pause; here you decide which are available and how they behave.',
    toggleRow('pauseMultipart', 'Pause multipart form uploads',
      'Off by default, because multipart bodies can’t be rewritten safely, so they normally pass through. Turn this on to pause them anyway and edit their headers (for example to test file-upload auth). The body is shown read-only.',
      'Multipart uploads now pause so you can edit their headers.', 'Multipart uploads pass through unchanged.'),
    toggleRow('redactCopies', 'Redact credentials in Copy as cURL / fetch',
      'When on, Authorization, Cookie and API-key values are replaced with REDACTED when you copy a request as a cURL or fetch command, so you don’t paste a live token into a ticket or chat. Turn it off to copy the real values for a command you’ll run yourself.',
      'Copied commands hide credentials.', 'Copied commands include real credentials.'),
    h('div', { class: 'prow' }, h('div', { class: 'prow-text' },
      h('div', { class: 'prow-title', text: 'Boundary-value snippets, JWT inspector, Copy as cURL / fetch' }),
      h('div', { class: 'prow-help', text: 'Always available on a paused request from the side panel: insert test values (empty, 0, -1, huge numbers, 10k strings, unicode, injection probes) into a JSON field, decode and re-sign a JWT in a header or body, or copy the request as a cURL or fetch command. Nothing to switch on.' })),
      h('div', { class: 'prow-control' }, h('span', { class: 'pill ok', text: 'On' }))));
}

// ---------- Auth profiles ----------
let editProfile = null;
function profilesSection() {
  const profiles = state.profiles || [];
  const rows = profiles.length ? h('div', { class: 'cards' }, profiles.map((p) => h('div', { class: 'card' },
    h('div', { class: 'card-top' },
      p.color ? h('span', { class: 'swatch', style: `background:${p.color}` }) : null,
      h('span', { class: 'card-name', text: p.name }),
      p.expectForbidden ? h('span', { class: 'pill tamper', text: 'Should be denied' }) : null,
      h('button', { class: 'btn tiny ghost', type: 'button', text: 'Edit', onclick: () => { editProfile = { ...p, headers: p.headers.map((x) => ({ ...x, value: '' })), _edit: true }; sig = ''; render(); } }),
      h('button', { class: 'btn tiny ghost', type: 'button', text: 'Delete', onclick: async () => { if (confirm(`Delete the profile ${p.name}?`)) { try { await call('profileDelete', { id: p.id }); toast('Profile deleted.'); } catch (e) { toast(e.message); } } } })),
    h('div', { class: 'prow-help', text: p.headers.length ? `${p.headers.length} header override${p.headers.length === 1 ? '' : 's'}: ${p.headers.map((x) => x.name).join(', ')}` : 'No headers yet.' })))) : h('div', { class: 'empty' }, h('strong', { text: 'No profiles yet' }), 'Add one for each identity you test as.');
  return section('profiles', 'Auth profiles (Replay as…)', 'Named sets of request-header overrides — a token for User A, for User B, for an admin, for no auth. Replay a captured request as any profile from the Workspace to test for IDOR/BOLA (one user reaching another’s data). The header values are secrets kept only on this device; Pawse never shows them back or sends them anywhere on its own.',
    editProfile ? profileForm() : null,
    rows,
    editProfile ? null : h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', text: 'Add profile', disabled: profiles.length >= MAX_PROFILES, onclick: () => { editProfile = { name: '', color: '', expectForbidden: false, headers: [{ name: 'Authorization', value: '' }], _edit: false }; sig = ''; render(); } })));
}

function profileForm() {
  const f = editProfile;
  const existing = f._edit;
  const hdrs = h('div', { class: 'hdr-list' });
  const drawHdrs = () => {
    hdrs.replaceChildren(...f.headers.map((hd, i) => h('div', { class: 'hdr' },
      h('input', { value: hd.name, placeholder: 'Header name', oninput: (e) => { hd.name = e.target.value; } }),
      h('input', { type: 'password', autocomplete: 'off', value: hd.value, placeholder: existing ? 'Leave blank to keep the saved value' : 'Value (e.g. Bearer …)', oninput: (e) => { hd.value = e.target.value; } }),
      h('button', { class: 'icon-btn remove', type: 'button', text: 'Remove', onclick: () => { f.headers.splice(i, 1); drawHdrs(); } }))));
  };
  drawHdrs();
  return h('form', { class: 'form', onsubmit: (e) => { e.preventDefault(); submitProfile(); } },
    h('h3', { text: existing ? 'Edit profile' : 'New profile' }),
    h('div', { class: 'two wide' },
      h('label', { class: 'field' }, 'Name', h('input', { value: f.name, placeholder: 'User B', oninput: (e) => { f.name = e.target.value; } })),
      h('label', { class: 'field' }, 'Colour', h('input', { type: 'color', value: f.color || '#2fc495', oninput: (e) => { f.color = e.target.value; } }))),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.expectForbidden, onchange: (e) => { f.expectForbidden = e.target.checked; } }),
      'This identity should be denied. Flag a high finding if a replay as this profile still gets a 2xx (likely IDOR/BOLA).'),
    h('div', { class: 'field' }, 'Header overrides', hdrs,
      h('div', { class: 'row', style: 'margin-top:6px' }, h('button', { class: 'btn tiny', type: 'button', text: 'Add header', onclick: () => { f.headers.push({ name: '', value: '' }); drawHdrs(); } }))),
    existing ? h('p', { class: 'prow-help', text: 'Values left blank keep what’s already saved.' }) : null,
    h('div', { class: 'row end' },
      h('button', { class: 'btn ghost', type: 'button', text: 'Cancel', onclick: () => { editProfile = null; sig = ''; render(); } }),
      h('button', { class: 'btn primary', type: 'submit', text: existing ? 'Save profile' : 'Add profile' })));
}

async function submitProfile() {
  const f = editProfile;
  if (!f.name.trim()) return toast('Give the profile a name.');
  const headers = f.headers.filter((hd) => hd.name.trim())
    // On edit, a blank value means "keep the stored value" for an existing header.
    .map((hd) => ({ name: hd.name.trim(), value: hd.value, keep: f._edit && hd.value === '' }));
  try {
    await call('profileSave', { profile: { id: f._edit ? f.id : undefined, name: f.name.trim(), color: f.color, expectForbidden: f.expectForbidden, headers } });
    editProfile = null; sig = ''; render();
    toast(f._edit ? 'Profile saved.' : 'Profile added.');
  } catch (e) { toast(e.message); }
}

// ---------- Rules ----------
function rulesSection() {
  const rules = state.rules || [];
  const table = rules.length ? h('table', { class: 'ptable rules' },
    h('thead', {}, h('tr', {}, ['On', 'Name', 'App', 'API', 'Method and path', 'Action', ''].map((t) => h('th', { text: t })))),
    h('tbody', {}, rules.map((r) => h('tr', { class: r.enabled ? '' : 'off' },
      h('td', {}, switchEl(r.enabled, `Rule ${r.name}`, () => saveRules(rules.map((x) => (x.id === r.id ? { ...x, enabled: !x.enabled } : x)), r.enabled ? `${r.name} is off.` : `${r.name} is on.`))),
      h('td', { text: r.name }),
      h('td', { class: 'mono', text: r.appOrigin }),
      h('td', { class: 'mono', text: r.apiOrigin }),
      h('td', { class: 'mono', text: `${r.method === 'ANY' ? 'Any' : r.method} ${r.path}` }),
      h('td', { text: r.mode === 'mock' ? `Mock ${r.mock?.status || 200}` : { request: 'Pause requests', response: 'Pause responses', both: 'Pause both' }[r.stage || 'request'] }),
      h('td', {}, h('button', { class: 'btn tiny ghost', type: 'button', text: 'Delete', onclick: () => {
        if (confirm(`Delete the rule ${r.name}?`)) saveRules(rules.filter((x) => x.id !== r.id), 'Rule deleted.');
      } })))))) : h('div', { class: 'empty' }, h('strong', { text: 'No rules yet' }), 'Add rules from the Pawse side panel, or import a rules file.');
  return section('rules', 'Rules', 'Create and edit rules in the side panel, where Pawse can preview matches against the tab you have open. Here you can switch them, delete them, and share them as a file.',
    table,
    h('div', { class: 'row' },
      h('button', { class: 'btn primary', type: 'button', text: 'Export rules', disabled: !rules.length, onclick: () => {
        download(`pawse-rules-${stamp()}.json`, JSON.stringify(exportRulesFile(rules), null, 2));
        toast(`Exported ${rules.length} rule${rules.length > 1 ? 's' : ''}. The file holds origins, methods, paths, mock bodies and tamper values. Check it for secrets before you share it.`);
      } }),
      h('button', { class: 'btn', type: 'button', text: 'Import rules…', onclick: () => importFlow('rules') })),
    h('p', { class: 'prow-help', text: 'Rule files are plain JSON. Check a file from someone else before importing it: every origin is validated, but a rule decides which of your requests Pawse pauses or mocks.' }));
}

// ---------- Backup ----------
function backupSection() {
  const n = Object.keys(state.index || {}).length;
  return section('backup', 'Backup and restore', 'One file with your settings and rules, so you can move Pawse to another profile or share a full setup with your team.',
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: includeIndex, onchange: (e) => { includeIndex = e.target.checked; } }),
      `Include the API index and your notes (${n} API${n === 1 ? '' : 's'}). The index holds endpoints, outcomes and notes only; never bodies or credentials.`),
    h('div', { class: 'row' },
      h('button', { class: 'btn primary', type: 'button', text: 'Export settings', onclick: () => {
        download(`pawse-settings-${stamp()}.json`, JSON.stringify(exportSettingsFile({ settings: settings(), rules: state.rules, index: state.index, includeIndex }), null, 2));
        toast('Settings exported.');
      } }),
      h('button', { class: 'btn', type: 'button', text: 'Import settings…', onclick: () => importFlow('settings') })));
}

// ---------- Workspace ----------
function workspaceSection() {
  return section('workspace', 'Workspace', 'A full-tab view of the same data the side panel uses: API index, findings and request history, with reports you can copy or download. It reads this profile’s storage directly; nothing is uploaded.',
    h('button', { class: 'btn primary', type: 'button', text: 'Open Workspace', onclick: openWorkspace }));
}

// ---------- Import ----------
async function importFlow(expected) {
  const file = await pickFile();
  if (!file) return;
  if (file.text == null) return toast('That file is larger than 5 MB.');
  const res = parseImport(file.text);
  if (!res.ok) return toast(res.error);
  const form = $('importForm');
  let mode = 'merge';
  let applySettings = res.kind === 'settings' && !!res.settings;
  let applyIndex = !!res.index?.length;
  const existing = state.rules || [];
  const preview = h('p', { class: 'hint' });
  const updatePreview = () => {
    const m = mergeRules(existing, res.rules, mode);
    preview.textContent = mode === 'replace'
      ? `Your ${existing.length} rule${existing.length === 1 ? '' : 's'} will be replaced by ${res.rules.length}.`
      : `${m.added} rule${m.added === 1 ? '' : 's'} will be added${m.skipped ? `, ${m.skipped} already exist and will be skipped` : ''}.`;
  };
  const modeSeg = h('fieldset', { class: 'seg' }, h('legend', { text: 'Rules' }),
    ['merge', 'replace'].map((m) => h('label', {}, h('input', { type: 'radio', name: 'imode', value: m, checked: m === mode, onchange: () => { mode = m; updatePreview(); } }), h('span', { text: m === 'merge' ? 'Add to my rules' : 'Replace my rules' }))));
  updatePreview();
  form.replaceChildren(
    h('h2', { id: 'importTitle', text: `Import ${res.kind === 'settings' ? 'settings' : 'rules'} from ${file.name}` }),
    expected === 'rules' && res.kind === 'settings' ? h('p', { class: 'hint', text: 'This is a settings file. Only its rules are imported here; use Import settings to apply the rest.' }) : null,
    h('p', { class: 'hint', text: `${res.rules.length} valid rule${res.rules.length === 1 ? '' : 's'} found.` }),
    res.errors.length ? h('div', { class: 'notice warn' }, h('div', {}, h('strong', { text: `${res.errors.length} item${res.errors.length > 1 ? 's' : ''} skipped` }), h('ul', {}, res.errors.slice(0, 8).map((e) => h('li', { text: e }))))) : null,
    res.rules.length ? h('ul', { class: 'import-list' }, res.rules.slice(0, 12).map((r) => h('li', { class: 'mono', text: `${r.name}: ${r.method} ${r.apiOrigin}${r.path}${r.mode === 'mock' ? ' (mock)' : ''}` }))) : null,
    res.rules.length ? modeSeg : null,
    res.rules.length ? preview : null,
    expected === 'settings' && res.settings ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: applySettings, onchange: (e) => { applySettings = e.target.checked; } }), 'Apply the settings in this file (timeout, redirects, formatting, checks, header editing, history)') : null,
    expected === 'settings' && res.index?.length ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: applyIndex, onchange: (e) => { applyIndex = e.target.checked; } }), `Add ${res.index.length} API index entr${res.index.length === 1 ? 'y' : 'ies'} with notes and stars`) : null,
    h('div', { class: 'row end' },
      h('button', { class: 'btn ghost', value: 'cancel', type: 'submit', text: 'Cancel' }),
      h('button', { class: 'btn primary', type: 'button', text: 'Import', onclick: async () => {
        const done = [];
        try {
          if (res.rules.length) {
            const m = mergeRules(existing, res.rules, mode);
            await chrome.storage.local.set({ rules: m.rules });
            done.push(mode === 'replace' ? `${m.rules.length} rules` : `${m.added} rule${m.added === 1 ? '' : 's'}`);
          }
          if (expected === 'settings' && applySettings && res.settings) {
            if (res.settings.keepHistory && !settings().keepHistory && !confirm('This file turns on Save request history, which stores redacted requests on this device. Keep that on?')) res.settings.keepHistory = false;
            await chrome.storage.local.set({ settings: res.settings });
            done.push('settings');
          }
          if (expected === 'settings' && applyIndex && res.index?.length) {
            const r = await call('indexImport', { entries: res.index });
            done.push(`${r.added} API index entr${r.added === 1 ? 'y' : 'ies'}`);
          }
          $('importDialog').close();
          toast(done.length ? `Imported ${done.join(', ')}.` : 'Nothing to import.');
        } catch (e) { toast(e.message); }
      } })));
  $('importDialog').showModal();
}

if (location.hash) setTimeout(() => document.querySelector(location.hash)?.scrollIntoView(), 100);


// ---------- Review / star ----------
function reviewSection() {
  return section('review', 'Enjoying Pawse?', 'Pawse is free and local-only. A review or a star genuinely helps — and if you ask for a feature in your review, it gets built.',
    h('div', { class: 'row' },
      h('button', { class: 'btn primary', type: 'button', text: '★ Rate & review', onclick: () => chrome.tabs.create({ url: REVIEW_URL }) }),
      h('button', { class: 'btn', type: 'button', text: 'Star on GitHub', onclick: () => chrome.tabs.create({ url: GITHUB_URL }) })),
    h('p', { class: 'prow-help', text: 'Request any feature in your Chrome Web Store review — we read them and build them.' }));
}

// ---------- Theme ----------
function themeSection() {
  const t = theme();
  const save = (patch) => { const next = sanitizeTheme({ ...t, ...patch }); applyTheme(next); chrome.storage.local.set({ theme: next }); state.themeVal = next; sig = ''; render(); };
  const modeSeg = h('fieldset', { class: 'seg' }, h('legend', { text: 'Mode' }),
    THEME_MODES.map((m) => h('label', {}, h('input', { type: 'radio', name: 'tmode', value: m, checked: t.mode === m, onchange: () => save({ mode: m }) }), h('span', { text: m[0].toUpperCase() + m.slice(1) }))));
  const presets = h('div', { class: 'chips' }, PRESETS.map((pr) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(t.primary === pr.primary && t.secondary === pr.secondary), onclick: () => save({ primary: pr.primary, secondary: pr.secondary }) },
    h('span', { class: 'swatch', style: `background:${pr.primary}` }), ' ' + pr.name)));
  const primary = h('input', { type: 'color', value: t.primary, oninput: (e) => save({ primary: e.target.value }) });
  const secondary = h('input', { type: 'color', value: t.secondary, oninput: (e) => save({ secondary: e.target.value }) });
  const cr = contrastRatio('#ffffff', t.primary);
  return section('theme', 'Theme', 'Pick light, dark or follow your system, and set the accent colours. Applies to the side panel, this page and the Workspace.',
    settingRow('Appearance', 'Explicit light or dark overrides your system setting.', modeSeg),
    settingRow('Primary colour', 'Buttons, the armed state and primary accents.', primary),
    settingRow('Secondary colour', 'Links, focus rings and secondary accents.', secondary),
    h('div', { class: 'prow' }, h('div', { class: 'prow-text' }, h('div', { class: 'prow-title', text: 'Presets' }), h('div', { class: 'prow-help', text: 'Quick starting points — tweak from there.' })), h('div', { class: 'prow-control' }, presets)),
    cr < 2.5 ? h('p', { class: 'prow-help', style: 'color:var(--amber)', text: 'Heads up: this primary colour is quite light; white text on it may be hard to read on buttons.' }) : null);
}

// ---------- Scanner ----------
function scanCfg() { return sanitizeScan(state?.scan || DEFAULT_SCAN); }
function saveScan(patch, msg) { const next = sanitizeScan({ ...scanCfg(), ...patch }); chrome.storage.local.set({ scan: next }); if (msg) toast(msg); state.scan = next; sig = ''; render(); }
function scannerSection() {
  const c = scanCfg();
  const num = (key, label, min, max, step) => settingRow(label, null, h('input', { type: 'number', class: 'num', min: String(min), max: String(max), step: String(step), value: String(c[key]), onchange: (e) => { const v = Math.min(max, Math.max(min, Number(e.target.value) || min)); e.target.value = String(v); saveScan({ [key]: v }); } }));
  const checkRow = (chk) => {
    const on = c.checks[chk.id] && (chk.mode === 'safe' || c.aggressive);
    const disabled = chk.mode === 'aggressive' && !c.aggressive;
    return h('div', { class: 'prow' },
      h('div', { class: 'prow-text' }, h('div', { class: 'prow-title' }, chk.label, chk.mode === 'aggressive' ? h('span', { class: 'pill tamper', style: 'margin-left:8px', text: 'aggressive' }) : null), h('div', { class: 'prow-help', text: chk.desc })),
      h('div', { class: 'prow-control' }, disabled ? h('span', { class: 'muted small', text: 'needs aggressive' }) : switchEl(on, chk.label, () => saveScan({ checks: { ...c.checks, [chk.id]: !c.checks[chk.id] } }))));
  };
  return section('scanner', 'Active scanner', 'The Workspace scanner replays crafted requests against your armed tab to look for auth bypass, IDOR, injection and more. It sends real requests, so only run it on systems you are authorized to test.',
    settingRow('Aggressive checks', h('span', {}, 'Off by default. Aggressive checks try destructive methods (PUT/DELETE/PATCH) and inject into request bodies, which ', h('strong', { text: 'can change or delete data' }), '. Only enable on a disposable test environment.'),
      switchEl(c.aggressive, 'Aggressive checks', () => saveScan({ aggressive: !c.aggressive }, c.aggressive ? 'Aggressive checks off.' : 'Aggressive checks on — use only on disposable environments.'))),
    num('delayMs', 'Delay between requests (ms)', 0, 5000, 10),
    num('maxRequests', 'Maximum requests per scan', 10, 5000, 10),
    h('h3', { style: 'margin:16px 0 0', text: 'Checks' }),
    ...SCAN_CHECKS.map(checkRow));
}

// ---------- Redirects & Match-replace ----------
function transformsSection() {
  const redirects = state.redirects || [];
  const mr = state.matchReplace || [];
  const saveRedirects = (list, msg) => { chrome.storage.local.set({ redirects: sanitizeTransforms(list, sanitizeRedirect) }); if (msg) toast(msg); };
  const saveMr = (list, msg) => { chrome.storage.local.set({ matchReplace: sanitizeTransforms(list, sanitizeMatchReplace) }); if (msg) toast(msg); };
  const redirCard = (r) => h('div', { class: 'card' },
    h('div', { class: 'card-top' }, switchEl(r.enabled, r.name, () => saveRedirects(redirects.map((x) => x.id === r.id ? { ...x, enabled: !x.enabled } : x))),
      h('span', { class: 'card-name', text: r.name }), r.regex ? h('span', { class: 'pill ok', text: 'regex' }) : null,
      h('button', { class: 'btn tiny ghost', type: 'button', text: 'Delete', onclick: () => saveRedirects(redirects.filter((x) => x.id !== r.id), 'Redirect deleted.') })),
    h('div', { class: 'prow-help mono', text: `${r.from}  →  ${r.to}${r.apiOrigin ? `  (on ${r.apiOrigin})` : ''}` }));
  const mrCard = (r) => h('div', { class: 'card' },
    h('div', { class: 'card-top' }, switchEl(r.enabled, r.name, () => saveMr(mr.map((x) => x.id === r.id ? { ...x, enabled: !x.enabled } : x))),
      h('span', { class: 'card-name', text: r.name }), h('span', { class: 'pill ok', text: r.target }), r.regex ? h('span', { class: 'pill ok', text: 'regex' }) : null,
      h('button', { class: 'btn tiny ghost', type: 'button', text: 'Delete', onclick: () => saveMr(mr.filter((x) => x.id !== r.id), 'Rule deleted.') })),
    h('div', { class: 'prow-help mono', text: `“${r.find}”  →  “${r.replace}”${r.apiOrigin ? `  (on ${r.apiOrigin})` : ''}` }));
  return section('transforms', 'Redirects & match-replace', 'Automatic transforms applied to intercepted requests and responses on the armed tab — no pausing. Use an API origin to scope a rule, or leave it blank to apply to any intercepted request.',
    h('h3', { text: 'URL redirects' }),
    redirects.length ? h('div', { class: 'cards' }, redirects.map(redirCard)) : h('p', { class: 'prow-help', text: 'No redirects yet. Point a URL (or pattern) at another target — e.g. a prod app at a staging API.' }),
    redirectForm(saveRedirects, redirects),
    h('h3', { style: 'margin-top:20px', text: 'Match & replace' }),
    mr.length ? h('div', { class: 'cards' }, mr.map(mrCard)) : h('p', { class: 'prow-help', text: 'No match-replace rules yet. Find text in a request or response and replace it automatically.' }),
    mrForm(saveMr, mr));
}
let redirDraft = { name: '', from: '', to: '', regex: false, apiOrigin: '' };
function redirectForm(save, list) {
  const f = redirDraft;
  return h('form', { class: 'form flat', style: 'margin-top:10px', onsubmit: (e) => { e.preventDefault(); const r = sanitizeRedirect(f); if (!r) return toast('Enter both a From and a To.'); save([...list, r], 'Redirect added.'); redirDraft = { name: '', from: '', to: '', regex: false, apiOrigin: '' }; sig = ''; render(); } },
    h('div', { class: 'two wide' }, h('label', { class: 'field' }, 'Name', h('input', { value: f.name, placeholder: 'Point app at staging API', oninput: (e) => { f.name = e.target.value; } })),
      h('label', { class: 'field' }, 'Scope to API origin (optional)', h('input', { class: 'mono', value: f.apiOrigin, placeholder: 'https://api.example.com', oninput: (e) => { f.apiOrigin = e.target.value; } }))),
    h('div', { class: 'two wide' }, h('label', { class: 'field' }, 'From (URL or pattern)', h('input', { class: 'mono', value: f.from, placeholder: '/api/v1/', oninput: (e) => { f.from = e.target.value; } })),
      h('label', { class: 'field' }, 'To', h('input', { class: 'mono', value: f.to, placeholder: '/api/v2/', oninput: (e) => { f.to = e.target.value; } }))),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.regex, onchange: (e) => { f.regex = e.target.checked; } }), 'Treat From as a regular expression (To may use $1)'),
    h('div', { class: 'row end' }, h('button', { class: 'btn', type: 'submit', text: 'Add redirect' })));
}
let mrDraft = { name: '', target: 'req-body', find: '', replace: '', regex: false, apiOrigin: '' };
function mrForm(save, list) {
  const f = mrDraft;
  const sel = h('select', { onchange: (e) => { f.target = e.target.value; } }, MR_TARGETS.map((t) => h('option', { value: t, text: { 'req-url': 'Request URL', 'req-header': 'Request headers', 'req-body': 'Request body', 'resp-header': 'Response headers', 'resp-body': 'Response body' }[t] })));
  sel.value = f.target;
  return h('form', { class: 'form flat', style: 'margin-top:10px', onsubmit: (e) => { e.preventDefault(); const r = sanitizeMatchReplace(f); if (!r) return toast('Enter the text to find.'); save([...list, r], 'Rule added.'); mrDraft = { name: '', target: 'req-body', find: '', replace: '', regex: false, apiOrigin: '' }; sig = ''; render(); } },
    h('div', { class: 'two wide' }, h('label', { class: 'field' }, 'Name', h('input', { value: f.name, placeholder: 'Rewrite base URL', oninput: (e) => { f.name = e.target.value; } })),
      h('label', { class: 'field' }, 'Where', sel)),
    h('div', { class: 'two wide' }, h('label', { class: 'field' }, 'Find', h('input', { class: 'mono', value: f.find, oninput: (e) => { f.find = e.target.value; } })),
      h('label', { class: 'field' }, 'Replace', h('input', { class: 'mono', value: f.replace, oninput: (e) => { f.replace = e.target.value; } }))),
    h('div', { class: 'two wide' }, h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.regex, onchange: (e) => { f.regex = e.target.checked; } }), 'Regex (Replace may use $1)'),
      h('label', { class: 'field' }, 'Scope to API origin (optional)', h('input', { class: 'mono', value: f.apiOrigin, placeholder: 'https://api.example.com', oninput: (e) => { f.apiOrigin = e.target.value; } }))),
    h('div', { class: 'row end' }, h('button', { class: 'btn', type: 'submit', text: 'Add rule' })));
}
