// Body and query helpers. Pure functions shared by the service worker, side panel and workspace.
// JSON is re-indented token by token, never re-serialised, so number literals such as large IDs and
// amounts keep their exact bytes. A body that only changed whitespace is sent as the original bytes,
// which keeps signed (HMAC) payloads valid.
import { tryParseJson, isSensitiveKey } from './headers.js';

function walkJson(text, indent) {
  let out = '';
  let depth = 0;
  let inStr = false;
  let esc = false;
  const nl = () => (indent ? '\n' + ' '.repeat(depth * indent) : '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      out += c;
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; out += c; continue; }
    if (c === ' ' || c === '\n' || c === '\r' || c === '\t') continue;
    if (c === '{' || c === '[') {
      let j = i + 1;
      while (j < text.length && /[ \n\r\t]/.test(text[j])) j++;
      if (text[j] === (c === '{' ? '}' : ']')) { out += c + text[j]; i = j; continue; }
      depth++;
      out += c + nl();
      continue;
    }
    if (c === '}' || c === ']') { depth--; out += nl() + c; continue; }
    if (c === ',') { out += c + nl(); continue; }
    if (c === ':') { out += indent ? ': ' : ':'; continue; }
    out += c;
  }
  return out;
}

export function isJsonText(text) {
  if (typeof text !== 'string' || !/^\s*[[{]/.test(text)) return false;
  return tryParseJson(text).ok;
}

// Pretty-prints JSON objects and arrays; anything else comes back unchanged.
export function prettyJson(text, indent = 2) {
  return isJsonText(text) ? walkJson(text, indent) : text;
}

export function minifyJson(text) {
  return isJsonText(text) ? walkJson(text, 0) : text;
}

// What the editor shows first. With auto-format on, JSON bodies open indented.
export function displayBody(text, autoFormat = true) {
  if (text == null) return text;
  return autoFormat ? prettyJson(text) : text;
}

// Decides the bytes to send for an edited body.
// - Unchanged apart from whitespace: the original bytes, and not counted as an edit.
// - Changed JSON whose original was compact: sent compact again, literals untouched.
// - Anything else: sent exactly as typed.
export function outgoingBody(original, edited) {
  if (typeof edited !== 'string' || original == null) return { body: original, changed: false };
  if (edited === original) return { body: original, changed: false };
  if (isJsonText(original) && isJsonText(edited)) {
    if (minifyJson(original) === minifyJson(edited)) return { body: original, changed: false };
    const compact = !/\n/.test(original.trim());
    return { body: compact ? minifyJson(edited) : edited, changed: true };
  }
  return { body: edited, changed: true };
}

// ---------- Query strings ----------
export function parseQuery(url) {
  try { return [...new URL(url).searchParams].map(([name, value]) => ({ name, value })); } catch { return []; }
}

export function sameQuery(a, b) {
  const s = (l) => (l || []).filter((q) => q.name !== '').map((q) => `${q.name}\u0000${q.value}`).join('\u0001');
  return s(a) === s(b);
}

// Rebuilds the URL with a new query. Path, origin and fragment are kept.
export function withQuery(url, list) {
  const u = new URL(url);
  const p = new URLSearchParams();
  for (const q of list || []) if (q.name !== '') p.append(q.name, q.value ?? '');
  u.search = p.toString();
  return u.toString();
}

export function queryChanges(before, after) {
  const group = (l) => {
    const m = new Map();
    for (const q of l || []) if (q.name !== '') m.set(q.name, [...(m.get(q.name) || []), q.value ?? '']);
    return m;
  };
  const a = group(before);
  const b = group(after);
  const out = [];
  for (const [k, v] of a) {
    if (!b.has(k)) out.push({ name: k, kind: 'removed', sensitive: isSensitiveKey(k), before: v.join(', ') });
    else if (b.get(k).join('\u0000') !== v.join('\u0000')) out.push({ name: k, kind: 'changed', sensitive: isSensitiveKey(k), before: v.join(', '), after: b.get(k).join(', ') });
  }
  for (const [k, v] of b) if (!a.has(k)) out.push({ name: k, kind: 'added', sensitive: isSensitiveKey(k), after: v.join(', ') });
  return out;
}

// ---------- HTTP status ----------
const PHRASES = {
  200: 'OK', 201: 'Created', 202: 'Accepted', 204: 'No Content', 301: 'Moved Permanently', 302: 'Found', 304: 'Not Modified',
  307: 'Temporary Redirect', 308: 'Permanent Redirect', 400: 'Bad Request', 401: 'Unauthorized', 402: 'Payment Required', 403: 'Forbidden',
  404: 'Not Found', 405: 'Method Not Allowed', 408: 'Request Timeout', 409: 'Conflict', 410: 'Gone', 413: 'Payload Too Large',
  415: 'Unsupported Media Type', 422: 'Unprocessable Entity', 429: 'Too Many Requests', 500: 'Internal Server Error',
  501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout',
};
export function statusPhrase(code) {
  return PHRASES[code] || (code < 300 ? 'OK' : code < 400 ? 'Redirect' : code < 500 ? 'Client Error' : 'Server Error');
}
export function validStatus(n) {
  const v = Number(n);
  return Number.isInteger(v) && v >= 100 && v <= 599 ? v : null;
}
