// Settings defaults, rule validation, and JSON import/export. Pure functions.
// Imported files are untrusted: every field is checked, clamped or dropped, and rules get new IDs.
import { METHODS, normalizeOrigin } from './match.js';
import { validStatus } from './body.js';

export const EXPORT_FORMAT = 1;
export const STAGES = ['request', 'response', 'both'];
export const MODES = ['pause', 'mock'];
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
  for (const k of ['blockOutOfScopeRedirects', 'autoFormat', 'advancedHeaders', 'passiveChecks', 'keepHistory']) {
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
  const stage = STAGES.includes(r.stage) ? r.stage : 'request';
  const mode = MODES.includes(r.mode) ? r.mode : 'pause';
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
    createdAt: Number.isFinite(r.createdAt) ? r.createdAt : Date.now(),
  };
  if (mode === 'mock') rule.mock = sanitizeMock(r.mock);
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
