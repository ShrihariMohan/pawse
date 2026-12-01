// Passive security checks on API responses from the armed tab. Pure functions: they read headers
// and bodies Pawse already has and return findings. Pawse never sends extra requests to find these.
// Findings name the header or cookie involved but never carry secret values.

export const SEVERITIES = ['high', 'medium', 'low', 'info'];

export const CHECKS = {
  'auth-removed-accepted': { severity: 'high', title: 'Request succeeded without its credentials' },
  'cors-reflected-origin': { severity: 'high', title: 'CORS trusts an arbitrary Origin' },
  'card-number': { severity: 'high', title: 'Card number in a response' },
  'cors-null-origin': { severity: 'medium', title: 'CORS allows the null origin' },
  'cors-any-credentials': { severity: 'medium', title: 'CORS allows any origin with credentials' },
  'cookie-no-secure': { severity: 'medium', title: 'Cookie without Secure' },
  'cookie-no-httponly': { severity: 'medium', title: 'Session cookie readable by scripts' },
  'cookie-samesite-none-insecure': { severity: 'medium', title: 'SameSite=None cookie without Secure' },
  'stack-trace': { severity: 'medium', title: 'Stack trace or internal error in a response' },
  'sql-error': { severity: 'medium', title: 'Database error in a response' },
  'cookie-no-samesite': { severity: 'low', title: 'Cookie without SameSite' },
  'no-nosniff': { severity: 'low', title: 'Missing X-Content-Type-Options: nosniff' },
  'no-hsts': { severity: 'low', title: 'Missing Strict-Transport-Security' },
  'auth-cacheable': { severity: 'low', title: 'Authenticated response may be cached' },
  'version-disclosure': { severity: 'info', title: 'Server software version disclosed' },
  'jwt-in-body': { severity: 'info', title: 'JWT in a response body' },
};

function finding(check, detail, subject = '') {
  return { check, severity: CHECKS[check].severity, title: CHECKS[check].title, detail, subject };
}

function headerMap(headers) {
  const m = new Map();
  if (Array.isArray(headers)) for (const h of headers) m.set(String(h.name).toLowerCase(), String(h.value));
  else for (const [k, v] of Object.entries(headers || {})) m.set(k.toLowerCase(), String(v));
  return m;
}

// ---------- Response headers ----------
export function headerFindings({ url, status, headers, requestHadAuth = false, sentOrigin = '', appOrigin = '' }) {
  const out = [];
  const h = headerMap(headers);
  let https = false;
  try { https = new URL(url).protocol === 'https:'; } catch { /* keep false */ }
  const acao = h.get('access-control-allow-origin');
  const acac = (h.get('access-control-allow-credentials') || '').toLowerCase() === 'true';
  if (acao === '*' && acac) out.push(finding('cors-any-credentials', 'Access-Control-Allow-Origin is * and Access-Control-Allow-Credentials is true.'));
  if (acao === 'null') out.push(finding('cors-null-origin', 'Access-Control-Allow-Origin is null. Sandboxed iframes and some redirects send Origin: null, so any site can use them to read responses.'));
  if (acao && sentOrigin && appOrigin && sentOrigin !== appOrigin && acao === sentOrigin) {
    out.push(finding('cors-reflected-origin', `The request was sent with Origin ${sentOrigin} and the API allowed it${acac ? ', with credentials' : ''}. A page on that origin could read this response.`, sentOrigin));
  }
  const ct = h.get('content-type') || '';
  if (status >= 200 && status < 400 && ct && !/nosniff/i.test(h.get('x-content-type-options') || '')) {
    out.push(finding('no-nosniff', `The ${ct.split(';')[0]} response has no X-Content-Type-Options: nosniff header.`));
  }
  if (https && !h.has('strict-transport-security')) out.push(finding('no-hsts', 'The HTTPS response has no Strict-Transport-Security header.'));
  if (requestHadAuth && status >= 200 && status < 300) {
    const cc = (h.get('cache-control') || '').toLowerCase();
    if (!/no-store|private/.test(cc)) out.push(finding('auth-cacheable', `The request carried Authorization, but Cache-Control is ${cc ? `"${cc}"` : 'missing'}. Shared caches may store the response.`));
  }
  for (const name of ['server', 'x-powered-by', 'x-aspnet-version', 'x-aspnetmvc-version']) {
    const v = h.get(name);
    if (v && /\d/.test(v)) out.push(finding('version-disclosure', `${name}: ${v.slice(0, 80)}`, name));
  }
  return out;
}

// ---------- Set-Cookie ----------
const SESSION_NAME = /(sess|sid|auth|token|jwt|login|remember|csrf|xsrf)/i;
export function cookieFindings({ url, setCookies }) {
  const out = [];
  let https = false;
  try { https = new URL(url).protocol === 'https:'; } catch { /* keep false */ }
  for (const line of setCookies || []) {
    const [pair, ...attrs] = String(line).split(';');
    const name = pair.split('=')[0].trim();
    if (!name) continue;
    const a = attrs.map((x) => x.trim().toLowerCase());
    const has = (k) => a.some((x) => x === k || x.startsWith(k + '='));
    const sameSite = (a.find((x) => x.startsWith('samesite=')) || '').split('=')[1] || '';
    const cleared = a.some((x) => x.startsWith('max-age=0') || /expires=.*19[0-9]{2}|expires=thu, 01 jan 1970/.test(x));
    if (cleared) continue;
    if (https && !has('secure')) out.push(finding('cookie-no-secure', `Set-Cookie ${name} has no Secure attribute, so it can be sent over plain HTTP.`, name));
    if (SESSION_NAME.test(name) && !has('httponly')) out.push(finding('cookie-no-httponly', `Set-Cookie ${name} looks like a session or auth cookie and has no HttpOnly attribute.`, name));
    if (sameSite === 'none' && !has('secure')) out.push(finding('cookie-samesite-none-insecure', `Set-Cookie ${name} uses SameSite=None without Secure. Chrome rejects it.`, name));
    if (!sameSite) out.push(finding('cookie-no-samesite', `Set-Cookie ${name} has no SameSite attribute. Chrome treats it as Lax; other browsers may not.`, name));
  }
  return out;
}

export function splitSetCookie(headers) {
  const out = [];
  if (Array.isArray(headers)) {
    for (const h of headers) if (String(h.name).toLowerCase() === 'set-cookie') out.push(...String(h.value).split('\n'));
  } else {
    for (const [k, v] of Object.entries(headers || {})) if (k.toLowerCase() === 'set-cookie') out.push(...String(v).split('\n'));
  }
  return out.filter(Boolean);
}

// ---------- Response bodies ----------
export function luhn(digits) {
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (dbl) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

const CARD_PREFIX = /^(4|5[1-5]|2[2-7]|3[47]|6(011|5|4[4-9])|3(0[0-5]|[68])|35)/;
const STACK = [
  /Traceback \(most recent call last\)/,
  /\bat [\w$.]+\([\w$]+\.java:\d+\)/,
  /\bat [\w$.<>]+ \(\/[^)]+\.(js|ts|mjs|cjs):\d+:\d+\)/,
  /\bat [\w.]+\(\) in .+:line \d+/,
  /\b[A-Z]\w+(Exception|Error): .{0,200}\n\s+at /,
  /\/node_modules\/[^"\s]+\.js:\d+/,
  /System\.[A-Za-z.]+Exception/,
  /PHP (Fatal|Parse) error|on line <b>\d+<\/b>/,
];
const SQL = [/SQLSTATE\[\w+\]/, /\bORA-\d{5}\b/, /You have an error in your SQL syntax/i, /syntax error at or near "/, /unterminated quoted string/i, /SQLiteException|PG::\w+Error|psycopg2\.\w+/];

export function bodyFindings({ body }) {
  const out = [];
  if (typeof body !== 'string' || !body) return out;
  const text = body.length > 1_000_000 ? body.slice(0, 1_000_000) : body;
  if (STACK.some((r) => r.test(text))) out.push(finding('stack-trace', 'The response body contains what looks like a stack trace or internal file path.'));
  if (SQL.some((r) => r.test(text))) out.push(finding('sql-error', 'The response body contains a database error message.'));
  const cards = new Set();
  for (const m of text.matchAll(/(?<![\d.])(\d[\d -]{11,22}\d)(?![\d.])/g)) {
    const d = m[1].replace(/[ -]/g, '');
    if (d.length < 13 || d.length > 19 || /^(\d)\1+$/.test(d) || !CARD_PREFIX.test(d) || !luhn(d)) continue;
    cards.add(`${d.slice(0, 6)}…${d.slice(-4)}`);
    if (cards.size >= 3) break;
  }
  if (cards.size) out.push(finding('card-number', `Found ${cards.size === 1 ? 'a Luhn-valid card number' : `${cards.size} Luhn-valid card numbers`} (BIN and last four: ${[...cards].join(', ')}). Full PANs should never reach the browser.`));
  if (/eyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]{8,}/.test(text)) out.push(finding('jwt-in-body', 'The response body contains a JSON Web Token. Check it is meant to reach the browser.'));
  return out;
}

// ---------- Outcome of an edit ----------
// The tester removed credentials and the API still answered 2xx.
export function editFindings(snap) {
  if (!snap || !(snap.status >= 200 && snap.status < 300)) return [];
  const removed = (snap.headerChanges || []).filter((h) => h.kind === 'removed' && /^(authorization|cookie|x-api-key|x-auth-token|x-access-token)$/i.test(h.name));
  if (!removed.length) return [];
  const names = removed.map((h) => h.name).join(' and ');
  return [finding('auth-removed-accepted', `${snap.method} ${snap.pathTemplate} returned ${snap.status} after ${names} ${removed.length > 1 ? 'were' : 'was'} removed. Confirm this endpoint is meant to be public.`, removed.map((h) => h.name.toLowerCase()).join(','))];
}

export function findingId(f, endpointKey) {
  return `${f.check}|${endpointKey}|${f.subject || ''}`;
}
