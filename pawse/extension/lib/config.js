// Settings defaults, rule validation, and JSON import/export. Pure functions.
// Imported files are untrusted: every field is checked, clamped or dropped, and rules get new IDs.
import { METHODS, normalizeOrigin } from './match.js';
import { validStatus } from './body.js';

export const EXPORT_FORMAT = 1;
export const STAGES = ['request', 'response', 'both'];
export const MODES = ['pause', 'mock', 'tamper'];
export const TAMPER_REQUEST_OPS = ['set-header', 'remove-header', 'set-query', 'remove-query', 'set-json', 'remove-json', 'replace'];
export const TAMPER_RESPONSE_OPS = ['set-status', 'set-header', 'remove-header', 'set-json', 'remove-json', 'replace'];
export const MAX_RULES = 500;
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_HISTORY = 500;

export const DEFAULT_SETTINGS = {
  timeoutSec: 120,
  blockOutOfScopeRedirects: true,
  autoFormat: true,
  advancedHeaders: false,
  passiveChecks: true,
  keepHistory: false,
  pauseMultipart: false,
  redactCopies: true,
  rearmOnReload: false,
};

const clampInt = (v, lo, hi, dflt) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

export function sanitizeSettings(input) {
  const s = { ...DEFAULT_SETTINGS };
  if (!input || typeof input !== 'object') return s;
  s.timeoutSec = clampInt(input.timeoutSec, 15, 600, DEFAULT_SETTINGS.timeoutSec);
  for (const k of ['blockOutOfScopeRedirects', 'autoFormat', 'advancedHeaders', 'passiveChecks', 'keepHistory', 'pauseMultipart', 'redactCopies', 'rearmOnReload']) {
    if (typeof input[k] === 'boolean') s[k] = input[k];
  }
  return s;
}

export const DEFAULT_MOCK = { status: 200, contentType: 'application/json', body: '{\n  "ok": true\n}', delayMs: 0 };

export function sanitizeMock(m) {
  if (!m || typeof m !== 'object') return { ...DEFAULT_MOCK };
  return {
    status: validStatus(m.status) || 200,
    contentType: str(m.contentType, 200) || 'application/json',
    body: str(m.body, 200_000),
    delayMs: clampInt(m.delayMs, 0, 30_000, 0),
  };
}

export const MAX_PROFILES = 30;
// An auth profile is a named set of request-header overrides used to replay a request as another
// identity (IDOR/BOLA testing). Values are secrets the tester entered; they live only on this device.
export function sanitizeProfile(pf, { keepId = false } = {}) {
  if (!pf || typeof pf !== 'object') return null;
  const headers = (Array.isArray(pf.headers) ? pf.headers : []).slice(0, 40)
    .map((hd) => ({ name: str(hd?.name, 200).trim(), value: str(hd?.value, 8000) }))
    .filter((hd) => hd.name);
  const name = str(pf.name, 80).trim();
  if (!name) return null;
  return {
    id: keepId && typeof pf.id === 'string' && pf.id ? pf.id.slice(0, 64) : crypto.randomUUID(),
    name,
    color: /^#[0-9a-fA-F]{6}$/.test(pf.color) ? pf.color : '',
    expectForbidden: pf.expectForbidden === true,
    headers,
    createdAt: Number.isFinite(pf.createdAt) ? pf.createdAt : Date.now(),
  };
}
export const MAX_TRANSFORMS = 100;
import { SCAN_CHECKS } from './scan.js';

export const DEFAULT_SCAN = { aggressive: false, delayMs: 120, maxRequests: 400, checks: Object.fromEntries(SCAN_CHECKS.map((c) => [c.id, c.mode === 'safe'])) };
export function sanitizeScan(input) {
  const out = { ...DEFAULT_SCAN, checks: { ...DEFAULT_SCAN.checks } };
  if (!input || typeof input !== 'object') return out;
  if (typeof input.aggressive === 'boolean') out.aggressive = input.aggressive;
  out.delayMs = clampInt(input.delayMs, 0, 5000, DEFAULT_SCAN.delayMs);
  out.maxRequests = clampInt(input.maxRequests, 10, 5000, DEFAULT_SCAN.maxRequests);
  if (input.checks && typeof input.checks === 'object') for (const c of SCAN_CHECKS) if (typeof input.checks[c.id] === 'boolean') out.checks[c.id] = input.checks[c.id];
  // Aggressive checks only run when aggressive is on.
  if (!out.aggressive) for (const c of SCAN_CHECKS) if (c.mode === 'aggressive') out.checks[c.id] = false;
  return out;
}

const REDIR = ['req-url'];
export function sanitizeRedirect(r, { keepId = false } = {}) {
  if (!r || typeof r !== 'object') return null;
  const from = str(r.from, 2000).trim();
  const to = str(r.to, 2000).trim();
  if (!from || !to) return null;
  return { id: keepId && typeof r.id === 'string' && r.id ? r.id.slice(0, 64) : crypto.randomUUID(),
    name: str(r.name, 120).trim() || 'Redirect', enabled: r.enabled !== false, regex: r.regex === true,
    from, to, apiOrigin: okOriginOr(r.apiOrigin), createdAt: Number.isFinite(r.createdAt) ? r.createdAt : Date.now() };
}
export const MR_TARGETS = ['req-url', 'req-header', 'req-body', 'resp-header', 'resp-body'];
export function sanitizeMatchReplace(r, { keepId = false } = {}) {
  if (!r || typeof r !== 'object') return null;
  const find = str(r.find, 4000);
  if (find === '') return null;
  const target = MR_TARGETS.includes(r.target) ? r.target : 'req-body';
  return { id: keepId && typeof r.id === 'string' && r.id ? r.id.slice(0, 64) : crypto.randomUUID(),
    name: str(r.name, 120).trim() || 'Match & replace', enabled: r.enabled !== false, regex: r.regex === true,
    target, find, replace: str(r.replace, 4000), apiOrigin: okOriginOr(r.apiOrigin), createdAt: Number.isFinite(r.createdAt) ? r.createdAt : Date.now() };
}
function okOriginOr(v) { const n = normalizeOrigin(v); return n.ok ? n.origin : ''; }
export function sanitizeTransforms(list, fn) { return (Array.isArray(list) ? list : []).slice(0, MAX_TRANSFORMS).map((x) => fn(x, { keepId: true })).filter(Boolean); }

export function sanitizeProfiles(list) {
  return (Array.isArray(list) ? list : []).slice(0, MAX_PROFILES).map((p) => sanitizeProfile(p, { keepId: true })).filter(Boolean);
}

const TAMPER_OPS = new Set([...TAMPER_REQUEST_OPS, ...TAMPER_RESPONSE_OPS]);
export function sanitizeTamper(t) {
  const actions = Array.isArray(t?.actions) ? t.actions : [];
  const out = [];
  for (const a of actions.slice(0, 50)) {
    if (!a || typeof a !== 'object' || !TAMPER_OPS.has(a.op)) continue;
    const where = a.where === 'response' ? 'response' : 'request';
    if (where === 'request' && !TAMPER_REQUEST_OPS.includes(a.op)) continue;
    if (where === 'response' && !TAMPER_RESPONSE_OPS.includes(a.op)) continue;
    out.push({ op: a.op, where, name: str(a.name, 2000), value: str(a.value, 200_000) });
  }
  return { actions: out, delayMs: clampInt(t?.delayMs, 0, 30_000, 0) };
}

// Returns { ok, rule } or { ok: false, error }. keepId keeps the ID (local edits); imports get new IDs.
export function validateRule(r, { keepId = false } = {}) {
  if (!r || typeof r !== 'object') return { ok: false, error: 'Not a rule object' };
  const a = normalizeOrigin(r.appOrigin);
  if (!a.ok) return { ok: false, error: `App origin: ${a.error}` };
  const b = normalizeOrigin(r.apiOrigin);
  if (!b.ok) return { ok: false, error: `API origin: ${b.error}` };
  const method = String(r.method || 'ANY').toUpperCase();
  if (!METHODS.includes(method)) return { ok: false, error: `Unknown method ${method}` };
  let path = str(r.path, 500).trim();
  if (!path) return { ok: false, error: 'Missing path' };
  if (!path.startsWith('/')) path = '/' + path;
  let stage = STAGES.includes(r.stage) ? r.stage : 'request';
  const mode = MODES.includes(r.mode) ? r.mode : 'pause';
  // A tamper rule's stage follows the stages its actions touch.
  if (mode === 'tamper') {
    const acts = Array.isArray(r.tamper?.actions) ? r.tamper.actions : [];
    const req = acts.some((a) => (a?.where || 'request') === 'request');
    const res = acts.some((a) => a?.where === 'response');
    stage = res && req ? 'both' : res ? 'response' : 'request';
  }
  const rule = {
    id: keepId && typeof r.id === 'string' && r.id ? r.id.slice(0, 64) : crypto.randomUUID(),
    name: str(r.name, 120).trim() || `${method === 'ANY' ? 'Any' : method} ${path}`,
    enabled: r.enabled !== false,
    appOrigin: a.origin,
    apiOrigin: b.origin,
    method,
    path,
    stage,
    mode,
    group: str(r.group, 80).trim(),
    createdAt: Number.isFinite(r.createdAt) ? r.createdAt : Date.now(),
  };
  if (mode === 'mock') rule.mock = sanitizeMock(r.mock);
  else if (mode === 'tamper') {
    rule.tamper = sanitizeTamper(r.tamper);
    if (!rule.tamper.actions.length) return { ok: false, error: 'A tamper rule needs at least one action' };
  } else if (Number.isFinite(r.delayMs) && r.delayMs > 0) rule.delayMs = clampInt(r.delayMs, 0, 30_000, 0);
  return { ok: true, rule };
}

const fingerprint = (r) => [r.appOrigin, r.apiOrigin, r.method, r.path, r.stage || 'request', r.mode || 'pause'].join('|');

// ---------- Export ----------
export function exportRulesFile(rules) {
  return {
    pawse: EXPORT_FORMAT,
    kind: 'rules',
    exportedAt: new Date().toISOString(),
    rules: (rules || []).map(({ id, createdAt, ...r }) => r),
  };
}

export function exportSettingsFile({ settings, rules, index, includeIndex = false }) {
  const out = {
    pawse: EXPORT_FORMAT,
    kind: 'settings',
    exportedAt: new Date().toISOString(),
    settings: sanitizeSettings(settings),
    rules: exportRulesFile(rules).rules,
  };
  // The API index holds metadata and your notes only: no bodies, no credentials.
  if (includeIndex) out.index = Object.values(index || {}).map((e) => ({ ...e }));
  return out;
}

// Full backup of the local-config objects that aren't rules/settings/index (opt-in parts only when asked).
export function exportExtras({ redirects, matchReplace, scan, theme }) {
  const out = {};
  if (Array.isArray(redirects) && redirects.length) out.redirects = sanitizeTransforms(redirects, sanitizeRedirect).map(({ id, createdAt, ...r }) => r);
  if (Array.isArray(matchReplace) && matchReplace.length) out.matchReplace = sanitizeTransforms(matchReplace, sanitizeMatchReplace).map(({ id, createdAt, ...r }) => r);
  if (scan) out.scan = sanitizeScan(scan);
  if (theme) out.theme = theme;
  return out;
}

// ---------- Import ----------
const INDEX_FIELDS = ['method', 'apiOrigin', 'appOrigin', 'pathTemplate', 'samplePath', 'starred', 'notes', 'intercept', 'firstSeen', 'lastSeen', 'lastTested', 'tests', 'lastOutcome', 'lastStatus'];

function sanitizeIndexEntry(e) {
  if (!e || typeof e !== 'object') return null;
  const method = String(e.method || '').toUpperCase();
  const api = normalizeOrigin(e.apiOrigin);
  if (!METHODS.includes(method) || method === 'ANY' || !api.ok || typeof e.pathTemplate !== 'string' || !e.pathTemplate.startsWith('/')) return null;
  const out = {};
  for (const k of INDEX_FIELDS) if (k in e) out[k] = e[k];
  out.method = method;
  out.apiOrigin = api.origin;
  const app = normalizeOrigin(e.appOrigin);
  out.appOrigin = app.ok ? app.origin : '';
  out.pathTemplate = e.pathTemplate.slice(0, 500);
  out.samplePath = str(e.samplePath, 500) || out.pathTemplate;
  out.notes = str(e.notes, 4000);
  out.starred = e.starred === true;
  out.intercept = e.intercept !== false;
  for (const k of ['firstSeen', 'lastSeen', 'lastTested', 'tests', 'lastStatus']) out[k] = Number.isFinite(e[k]) ? e[k] : k === 'tests' ? 0 : null;
  out.firstSeen = out.firstSeen || Date.now();
  out.lastSeen = out.lastSeen || out.firstSeen;
  out.lastOutcome = typeof e.lastOutcome === 'string' ? e.lastOutcome.slice(0, 40) : null;
  out.outcomes = {};
  out.key = `${method} ${api.origin}${out.pathTemplate}`;
  return out;
}

// Parses a Pawse JSON file. Accepts a rules file, a settings file, or a bare array of rules.
export function parseImport(text) {
  if (typeof text !== 'string') return { ok: false, error: 'Empty file' };
  if (text.length > MAX_IMPORT_BYTES) return { ok: false, error: 'The file is larger than 5 MB.' };
  let data;
  try { data = JSON.parse(text); } catch (e) { return { ok: false, error: `Not valid JSON: ${e.message}` }; }
  let kind = 'rules';
  let rawRules = [];
  if (Array.isArray(data)) rawRules = data;
  else if (data && typeof data === 'object') {
    if (data.pawse != null && data.pawse > EXPORT_FORMAT) return { ok: false, error: `This file was made by a newer Pawse (format ${data.pawse}). Update Pawse and try again.` };
    kind = data.kind === 'settings' ? 'settings' : 'rules';
    rawRules = Array.isArray(data.rules) ? data.rules : [];
    if (!Array.isArray(data.rules) && kind === 'rules') return { ok: false, error: 'No rules found in this file.' };
  } else return { ok: false, error: 'Not a Pawse file.' };

  const rules = [];
  const errors = [];
  rawRules.slice(0, MAX_RULES).forEach((r, i) => {
    const v = validateRule(r);
    if (v.ok) rules.push(v.rule);
    else errors.push(`Rule ${i + 1}${r && r.name ? ` (${String(r.name).slice(0, 40)})` : ''}: ${v.error}`);
  });
  if (rawRules.length > MAX_RULES) errors.push(`Only the first ${MAX_RULES} rules were read.`);
  const out = { ok: true, kind, rules, errors };
  if (kind === 'settings') {
    out.settings = data.settings && typeof data.settings === 'object' ? sanitizeSettings(data.settings) : null;
    if (Array.isArray(data.index)) out.index = data.index.slice(0, 1000).map(sanitizeIndexEntry).filter(Boolean);
    if (Array.isArray(data.redirects)) out.redirects = sanitizeTransforms(data.redirects, sanitizeRedirect);
    if (Array.isArray(data.matchReplace)) out.matchReplace = sanitizeTransforms(data.matchReplace, sanitizeMatchReplace);
    if (data.scan) out.scan = sanitizeScan(data.scan);
    if (data.theme) out.theme = data.theme;
  }
  return out;
}

// mode 'merge' adds rules that aren't already present (same origins, method, path, stage and mode).
// mode 'replace' swaps the whole list.
export function mergeRules(existing, incoming, mode = 'merge') {
  if (mode === 'replace') return { rules: [...incoming], added: incoming.length, skipped: 0, removed: (existing || []).length };
  const seen = new Set((existing || []).map(fingerprint));
  const rules = [...(existing || [])];
  let added = 0;
  let skipped = 0;
  for (const r of incoming) {
    const f = fingerprint(r);
    if (seen.has(f)) { skipped++; continue; }
    seen.add(f);
    rules.push(r);
    added++;
  }
  return { rules: rules.slice(0, MAX_RULES), added, skipped, removed: 0 };
}

export function mergeIndex(existing, incoming) {
  const out = { ...(existing || {}) };
  let added = 0;
  for (const e of incoming || []) {
    const cur = out[e.key];
    if (!cur) { out[e.key] = e; added++; continue; }
    cur.starred = cur.starred || e.starred;
    if (e.notes && !cur.notes.includes(e.notes)) cur.notes = cur.notes ? `${cur.notes}\n${e.notes}` : e.notes;
  }
  return { index: out, added };
}
