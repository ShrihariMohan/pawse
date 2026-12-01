// Boundary-value and fuzzing snippets, and "copy as cURL / fetch". Pure functions.

// One-click test values. `json: true` means the value is inserted as a JSON literal (number, null,
// array), otherwise as a JSON string.
export const SNIPPETS = [
  { id: 'empty', label: 'Empty string', value: '', json: false },
  { id: 'null', label: 'null', value: 'null', json: true },
  { id: 'zero', label: 'Zero', value: '0', json: true },
  { id: 'neg', label: 'Negative (-1)', value: '-1', json: true },
  { id: 'maxint', label: 'Max safe int', value: '9007199254740991', json: true },
  { id: 'overflow', label: 'Over 64-bit', value: '99999999999999999999', json: true },
  { id: 'float', label: 'Float (0.1)', value: '0.1', json: true },
  { id: 'bool', label: 'Boolean true', value: 'true', json: true },
  { id: 'emptyarr', label: 'Empty array', value: '[]', json: true },
  { id: 'emptyobj', label: 'Empty object', value: '{}', json: true },
  { id: 'long', label: '10k characters', value: 'A'.repeat(10000), json: false },
  { id: 'unicode', label: 'Unicode and emoji', value: '𝕏ẞ😀‮exe', json: false },
  { id: 'spaces', label: 'Whitespace only', value: '   ', json: false },
  { id: 'sqli', label: "SQL ' OR 1=1 --", value: "' OR 1=1 --", json: false },
  { id: 'xss', label: 'XSS <script>', value: '<script>alert(1)</script>', json: false },
  { id: 'traversal', label: 'Path traversal', value: '../../../../etc/passwd', json: false },
  { id: 'template', label: 'Template ${7*7}', value: '${7*7}', json: false },
  { id: 'nullbyte', label: 'Null byte', value: 'a\u0000b', json: false },
];

export const SNIPPET_GROUPS = [
  { title: 'Numbers', ids: ['zero', 'neg', 'maxint', 'overflow', 'float'] },
  { title: 'Empty and type', ids: ['empty', 'null', 'bool', 'emptyarr', 'emptyobj'] },
  { title: 'Strings', ids: ['long', 'unicode', 'spaces', 'nullbyte'] },
  { title: 'Injection probes', ids: ['sqli', 'xss', 'traversal', 'template'] },
];

export function snippetJsonValue(id) {
  const s = SNIPPETS.find((x) => x.id === id);
  if (!s) return undefined;
  if (s.json) { try { return JSON.parse(s.value); } catch { return s.value; } }
  return s.value;
}

// ---------- Copy as cURL / fetch ----------
const shQuote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

// Which headers to include. By default the ones Chrome adds itself (Cookie, Host, sec-*, content-length)
// are left out, since the point is a request you can re-run elsewhere.
function usableHeaders(headers, includeManaged) {
  const managed = /^(cookie|host|content-length|connection|keep-alive|transfer-encoding|origin|referer|sec-|proxy-|:)/i;
  return (headers || []).filter((h) => h.name && (includeManaged || !managed.test(h.name)));
}

export function toCurl(req, { includeManaged = false, redactAuth = true } = {}) {
  const parts = [`curl ${shQuote(req.url)}`];
  if (req.method && req.method !== 'GET') parts.push(`-X ${req.method}`);
  for (const h of usableHeaders(req.headers, includeManaged)) {
    const value = redactAuth && /^(authorization|cookie|x-api-key|api-key|x-auth-token)$/i.test(h.name) ? 'REDACTED' : h.value;
    parts.push(`-H ${shQuote(`${h.name}: ${value}`)}`);
  }
  if (req.body != null && req.body !== '') parts.push(`--data-raw ${shQuote(req.body)}`);
  return parts.join(' \\\n  ');
}

export function toFetch(req, { includeManaged = false, redactAuth = true } = {}) {
  const headers = {};
  for (const h of usableHeaders(req.headers, includeManaged)) {
    headers[h.name] = redactAuth && /^(authorization|cookie|x-api-key|api-key|x-auth-token)$/i.test(h.name) ? 'REDACTED' : h.value;
  }
  const init = { method: req.method || 'GET' };
  if (Object.keys(headers).length) init.headers = headers;
  if (req.body != null && req.body !== '') init.body = req.body;
  init.credentials = 'include';
  const fn = 'fetch';
  return `${fn}(${JSON.stringify(req.url)}, ${JSON.stringify(init, null, 2)});`;
}
