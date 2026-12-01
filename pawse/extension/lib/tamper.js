// JSON paths, lossless JSON editing, and automatic tamper actions. Pure functions.
// JSON is parsed with source access (Chrome 114+), so numbers such as 12345678901234567890 or 10.50
// are written back exactly as they arrived.
import { isJsonText, withQuery, parseQuery } from './body.js';

// ---------- Lossless JSON ----------
const hasRaw = typeof JSON.rawJSON === 'function';
export function parseLossless(text) {
  return JSON.parse(text, function (k, v, ctx) {
    if (hasRaw && typeof v === 'number' && ctx && typeof ctx.source === 'string' && String(v) !== ctx.source) return JSON.rawJSON(ctx.source);
    return v;
  });
}

// Writes JSON in the shape of the original: compact stays compact, indented stays indented.
export function stringifyLike(original, value) {
  const compact = !/\n/.test(String(original || '').trim());
  return compact ? JSON.stringify(value) : JSON.stringify(value, null, 2);
}

// A JSON value typed by the tester: valid JSON is used as is, anything else becomes a string.
export function parseValue(text) {
  const t = String(text ?? '');
  try { return parseLossless(t); } catch { return t; }
}

// ---------- Paths ----------
// Accepts $.a.b[0]["x y"], a.b.0, or a/b/0.
export function parsePath(path) {
  let p = String(path || '').trim();
  if (p.startsWith('$')) p = p.slice(1);
  const out = [];
  const re = /\.?([A-Za-z_$][\w$-]*)|\[(\d+)\]|\[\s*"((?:[^"\\]|\\.)*)"\s*\]|\[\s*'([^']*)'\s*\]|\.?(\d+)|\/([^/]+)/gy;
  let m;
  let i = 0;
  while (i < p.length) {
    re.lastIndex = i;
    m = re.exec(p);
    if (!m || m[0] === '') return null;
    if (m[1] != null) out.push(m[1]);
    else if (m[2] != null) out.push(Number(m[2]));
    else if (m[3] != null) out.push(JSON.parse(`"${m[3]}"`));
    else if (m[4] != null) out.push(m[4]);
    else if (m[5] != null) out.push(Number(m[5]));
    else if (m[6] != null) out.push(/^\d+$/.test(m[6]) ? Number(m[6]) : m[6]);
    i = re.lastIndex;
  }
  return out;
}

export function formatPath(parts) {
  return '$' + parts.map((k) => (typeof k === 'number' ? `[${k}]` : /^[A-Za-z_$][\w$]*$/.test(k) ? `.${k}` : `[${JSON.stringify(k)}]`)).join('');
}

export function getPath(obj, parts) {
  let cur = obj;
  for (const k of parts) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[k];
  }
  return cur;
}

export function setPath(obj, parts, value) {
  if (!parts.length) return value;
  const root = obj && typeof obj === 'object' ? obj : typeof parts[0] === 'number' ? [] : {};
  let cur = root;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (cur[k] == null || typeof cur[k] !== 'object') cur[k] = typeof parts[i + 1] === 'number' ? [] : {};
    cur = cur[k];
  }
  cur[parts[parts.length - 1]] = value;
  return root;
}

export function removePath(obj, parts) {
  if (!parts.length) return obj;
  const parent = getPath(obj, parts.slice(0, -1));
  const k = parts[parts.length - 1];
  if (Array.isArray(parent) && typeof k === 'number') parent.splice(k, 1);
  else if (parent && typeof parent === 'object') delete parent[k];
  return obj;
}

// Every leaf path in a JSON body, for the snippet picker.
export function leafPaths(text, max = 200) {
  let v;
  try { v = parseLossless(text); } catch { return []; }
  const out = [];
  const walk = (x, parts) => {
    if (out.length >= max) return;
    if (x && typeof x === 'object' && !(hasRaw && JSON.isRawJSON?.(x))) {
      const entries = Array.isArray(x) ? x.map((y, i) => [i, y]) : Object.entries(x);
      if (!entries.length) out.push(formatPath(parts));
      for (const [k, y] of entries) walk(y, [...parts, k]);
    } else out.push(formatPath(parts));
  };
  walk(v, []);
  return out.filter((p) => p !== '$');
}

// Sets one JSON field in a body, keeping the body's shape. Returns { ok, body } or { ok: false, error }.
export function setJsonField(body, path, valueText) {
  if (!isJsonText(body)) return { ok: false, error: 'The body isn’t a JSON object or array.' };
  const parts = parsePath(path);
  if (!parts || !parts.length) return { ok: false, error: `Can’t read the path ${path}.` };
  const v = parseLossless(body);
  return { ok: true, body: stringifyLike(body, setPath(v, parts, parseValue(valueText))) };
}

// ---------- Tamper actions ----------
export const REQUEST_OPS = ['set-header', 'remove-header', 'set-query', 'remove-query', 'set-json', 'remove-json', 'replace'];
export const RESPONSE_OPS = ['set-status', 'set-header', 'remove-header', 'set-json', 'remove-json', 'replace'];
export const OP_LABEL = {
  'set-header': 'Set header', 'remove-header': 'Remove header', 'set-query': 'Set query parameter', 'remove-query': 'Remove query parameter',
  'set-json': 'Set JSON field', 'remove-json': 'Remove JSON field', replace: 'Replace text in body', 'set-status': 'Set status',
};

export function describeAction(a) {
  const where = a.where === 'response' ? 'response ' : '';
  switch (a.op) {
    case 'set-header': return `Set ${where}header ${a.name}: ${a.value}`;
    case 'remove-header': return `Remove ${where}header ${a.name}`;
    case 'set-query': return `Set query ${a.name}=${a.value}`;
    case 'remove-query': return `Remove query ${a.name}`;
    case 'set-json': return `Set ${where}body ${a.name} to ${a.value}`;
    case 'remove-json': return `Remove ${where}body ${a.name}`;
    case 'replace': return `Replace “${a.name}” with “${a.value}” in the ${where || 'request '}body`;
    case 'set-status': return `Set response status to ${a.value}`;
    default: return a.op;
  }
}

// Applies actions for one stage. target = { headers, body, url?, status? }.
// Returns the new target plus which actions applied and which failed.
export function applyTamper(target, actions, where = 'request') {
  let headers = (target.headers || []).map((h) => ({ ...h }));
  let body = target.body;
  let url = target.url;
  let status = target.status;
  const applied = [];
  const errors = [];
  let json = null;
  const loadJson = () => {
    if (json) return json;
    if (body == null || !isJsonText(body)) return null;
    json = { value: parseLossless(body) };
    return json;
  };
  for (const a of actions || []) {
    if ((a.where || 'request') !== where) continue;
    const name = String(a.name || '');
    try {
      switch (a.op) {
        case 'set-header': {
          const i = headers.findIndex((h) => h.name.toLowerCase() === name.toLowerCase());
          if (i >= 0) headers[i] = { name: headers[i].name, value: String(a.value ?? '') };
          else headers.push({ name, value: String(a.value ?? '') });
          break;
        }
        case 'remove-header': {
          const n = headers.length;
          headers = headers.filter((h) => h.name.toLowerCase() !== name.toLowerCase());
          if (headers.length === n) { errors.push(`${describeAction(a)}: header not present`); continue; }
          break;
        }
        case 'set-query':
        case 'remove-query': {
          if (!url) { errors.push(`${describeAction(a)}: no URL`); continue; }
          let q = parseQuery(url).filter((x) => x.name !== name);
          if (a.op === 'set-query') q = [...q, { name, value: String(a.value ?? '') }];
          url = withQuery(url, q);
          break;
        }
        case 'set-json':
        case 'remove-json': {
          const j = loadJson();
          const parts = parsePath(name);
          if (!j || !parts || !parts.length) { errors.push(`${describeAction(a)}: ${!j ? 'body isn’t JSON' : 'bad path'}`); continue; }
          if (a.op === 'set-json') j.value = setPath(j.value, parts, parseValue(a.value));
          else {
            if (getPath(j.value, parts) === undefined) { errors.push(`${describeAction(a)}: field not present`); continue; }
            removePath(j.value, parts);
          }
          break;
        }
        case 'replace': {
          if (json) { body = stringifyLike(body, json.value); json = null; }
          if (body == null || !name || !body.includes(name)) { errors.push(`${describeAction(a)}: text not found`); continue; }
          body = body.split(name).join(String(a.value ?? ''));
          break;
        }
        case 'set-status': {
          const s = Number(a.value);
          if (!Number.isInteger(s) || s < 100 || s > 599) { errors.push(`${describeAction(a)}: not a status`); continue; }
          status = s;
          break;
        }
        default: errors.push(`Unknown action ${a.op}`); continue;
      }
      applied.push(describeAction(a));
    } catch (e) {
      errors.push(`${describeAction(a)}: ${e.message}`);
    }
  }
  if (json) body = stringifyLike(body, json.value);
  return { headers, body, url, status, applied, errors };
}
