// Header classification and redaction. Pure functions shared by the service worker and the side panel.

// Headers Chrome owns. Shown read-only and passed through with their original values,
// unless Advanced header editing is on in Settings.
const CHROME_MANAGED = new Set([
  'accept-charset', 'accept-encoding', 'access-control-request-headers', 'access-control-request-method',
  'connection', 'content-length', 'cookie', 'cookie2', 'date', 'dnt', 'expect', 'host', 'keep-alive',
  'origin', 'referer', 'set-cookie', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'via', 'user-agent',
]);

// Framing headers. Chrome computes these, so they stay locked even in advanced mode.
const ALWAYS_LOCKED = new Set(['content-length', 'host', 'connection', 'keep-alive', 'transfer-encoding', 'te', 'trailer', 'upgrade', 'expect', 'proxy-connection']);

export function isReadOnlyHeader(name, advanced = false) {
  const n = String(name).toLowerCase();
  if (advanced) return ALWAYS_LOCKED.has(n) || n.startsWith(':');
  return CHROME_MANAGED.has(n) || n.startsWith('sec-') || n.startsWith('proxy-');
}

// Response headers that describe the original bytes. Pawse sends a decoded body when it rewrites a
// response, so these are dropped from the rewrite and Chrome recomputes them.
const RESPONSE_FRAMING = new Set(['content-length', 'content-encoding', 'transfer-encoding', 'connection', 'keep-alive']);
export function isReadOnlyResponseHeader(name, advanced = false) {
  const n = String(name).toLowerCase();
  if (RESPONSE_FRAMING.has(n)) return true;
  return !advanced && n === 'set-cookie';
}
export function stripResponseFraming(list) {
  return (list || []).filter((h) => !RESPONSE_FRAMING.has(String(h.name).toLowerCase()));
}

// Without advanced editing, locked headers always leave with their original values,
// whatever the edit list says.
export function enforceLockedHeaders(original, edited, advanced = false) {
  const locked = (h) => isReadOnlyHeader(h.name, advanced);
  return [...(original || []).filter(locked), ...(edited || []).filter((h) => !locked(h))];
}

const SENSITIVE_HEADERS = new Set([
  'authorization', 'proxy-authorization', 'cookie', 'set-cookie', 'x-api-key', 'api-key', 'apikey', 'x-auth-token',
  'x-access-token', 'x-csrf-token', 'x-xsrf-token', 'x-amz-security-token', 'x-goog-api-key',
]);

export function isSensitiveHeader(name) {
  const n = String(name).toLowerCase();
  return SENSITIVE_HEADERS.has(n) || /(token|secret|password|passwd|api[-_]?key|session|signature|credential)/.test(n);
}

export function redactHeaderValue(name, value) {
  if (!isSensitiveHeader(name)) return String(value);
  const v = String(value);
  if (/^(\w+ )?\[redacted, \d+ chars\]$/.test(v)) return v; // already redacted
  const m = /^(Bearer|Basic|Token|Digest|Negotiate|ApiKey|JWT)\s+/i.exec(v);
  const rest = m ? v.length - m[0].length : v.length;
  return `${m ? m[1] + ' ' : ''}[redacted, ${rest} chars]`;
}

export function redactHeaders(list) {
  return (list || []).map((h) => ({ name: h.name, value: redactHeaderValue(h.name, h.value) }));
}

export function headersToList(obj) {
  return Object.entries(obj || {}).map(([name, value]) => ({ name, value: String(value) }));
}

export function getHeader(list, name) {
  const n = name.toLowerCase();
  const h = (list || []).find((x) => x.name.toLowerCase() === n);
  return h ? h.value : '';
}

export function sameHeaders(a, b) {
  const norm = (l) => (l || []).map((h) => `${h.name.toLowerCase()}\u0000${h.value}`).sort().join('\u0001');
  return norm(a) === norm(b);
}

// JSON keys that carry secrets or card data. camelCase, snake_case and kebab-case all count.
const SENSITIVE_LAST = new Set(['password', 'passwd', 'secret', 'token', 'cvv', 'cvc', 'ssn', 'otp', 'pin', 'authorization', 'credential', 'credentials',
  'jwt', 'session', 'auth', 'bearer', 'passphrase', 'pwd', 'tokens', 'signature', 'pan', 'iban', 'cookie']);
const SENSITIVE_PAIRS = new Set(['api_key', 'private_key', 'secret_key', 'access_key', 'card_number', 'client_secret',
  'session_id', 'card_no', 'account_number', 'security_code']);
export function isSensitiveKey(key) {
  const parts = String(key).replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (!parts.length) return false;
  if (SENSITIVE_LAST.has(parts[parts.length - 1])) return true;
  if (parts.length > 1 && SENSITIVE_PAIRS.has(parts.slice(-2).join('_'))) return true;
  return ['apikey', 'accesstoken', 'refreshtoken', 'idtoken', 'clientsecret', 'cardnumber', 'sessionid', 'cardno', 'accountnumber', 'securitycode'].includes(parts.join(''));
}

// JSON Web Tokens are secrets wherever they appear, whatever the key is called.
const JWT_RE = /\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*/g;
const redactTokens = (s) => s.replace(JWT_RE, '[redacted]');

// Best effort for text that doesn't parse: "key": "value" pairs and <key>value</key> elements.
function redactLoose(text) {
  return redactTokens(text)
    .replace(/(["'])([\w-]+)\1(\s*:\s*)("(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|[^\s,}\]]+)/g, (m, q, k, sep) => (isSensitiveKey(k) ? `${q}${k}${q}${sep}"[redacted]"` : m))
    .replace(/<([\w:.-]+)((?:\s[^<>]*)?)>([^<]+)<\/\1>/g, (m, k, attrs) => (isSensitiveKey(k) ? `<${k}${attrs}>[redacted]</${k}>` : m));
}

// Redacts secret query parameters, a password in the address, and tokens anywhere in a URL.
export function redactUrl(url) {
  if (!url) return url;
  const raw = String(url);
  let u;
  try { u = new URL(raw); } catch { return redactTokens(raw); }
  let changed = false;
  for (const k of new Set(u.searchParams.keys())) if (isSensitiveKey(k)) { u.searchParams.set(k, 'REDACTED'); changed = true; }
  if (u.password) { u.password = 'REDACTED'; changed = true; }
  if (/[=&](?!$)/.test(u.hash)) {
    const f = new URLSearchParams(u.hash.slice(1));
    for (const k of new Set(f.keys())) if (isSensitiveKey(k)) { f.set(k, 'REDACTED'); u.hash = f.toString(); changed = true; }
  }
  return redactTokens(changed ? u.href : raw).replaceAll('[redacted]', 'REDACTED');
}

// True when text still holds a placeholder that redaction left behind, so it can't be sent as is.
export function hasRedaction(text) {
  return /\[redacted(, \d+ chars)?\]/.test(String(text ?? ''));
}

function redactJson(v) {
  if (typeof v === 'string') return redactTokens(v);
  if (Array.isArray(v)) return v.map(redactJson);
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = isSensitiveKey(k) ? '[redacted]' : redactJson(val);
    return out;
  }
  return v;
}

export function isJsonType(contentType) {
  return /\bjson\b|\+json/i.test(contentType || '');
}

export function tryParseJson(text) {
  try { return { ok: true, value: JSON.parse(text) }; } catch (e) { return { ok: false, error: e.message }; }
}

// Redacts secrets from a text body. Returns text; JSON is pretty-printed.
export function redactBody(text, contentType) {
  if (text == null) return null;
  const t = String(text);
  const parsed = tryParseJson(t);
  if (parsed.ok && (isJsonType(contentType) || /^[\s]*[[{]/.test(t))) return JSON.stringify(redactJson(parsed.value), null, 2);
  if (/x-www-form-urlencoded/i.test(contentType || '')) {
    const p = new URLSearchParams(t);
    for (const k of [...p.keys()]) if (isSensitiveKey(k)) p.set(k, '[redacted]');
    return p.toString();
  }
  return redactLoose(t);
}

export function isTextualContentType(ct) {
  if (!ct) return true; // decided by a strict UTF-8 decode instead
  return /json|text\/|xml|x-www-form-urlencoded|graphql|javascript|yaml|csv/i.test(ct);
}
