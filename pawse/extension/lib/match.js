// Rule matching and endpoint identity. Pure functions: used by the service worker and the side panel.

export const METHODS = ['ANY', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];

export function normalizeOrigin(input) {
  const s = String(input || '').trim();
  let u;
  try { u = new URL(s); } catch { return { ok: false, error: 'Enter a full origin, like https://staging.example.com' }; }
  if (!/^https?:$/.test(u.protocol)) return { ok: false, error: 'Use an http or https origin.' };
  if ((u.pathname && u.pathname !== '/') || u.search || u.hash) {
    return { ok: false, error: `Enter the origin only, without a path: ${u.origin}`, origin: u.origin };
  }
  return { ok: true, origin: u.origin };
}

export function safeOrigin(url) {
  try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.origin : null; } catch { return null; }
}

// Path rules: exact by default. `*` = one segment's worth of characters, `**` = anything (including /),
// `:name` or `{name}` = exactly one non-empty segment. The query string is never part of a match.
const compiled = new Map();
export function compilePath(rulePath) {
  const key = String(rulePath || '');
  if (compiled.has(key)) return compiled.get(key);
  let p = key.trim().split('?')[0];
  if (!p.startsWith('/')) p = '/' + p;
  let re = '';
  for (let i = 0; i < p.length;) {
    if (p.startsWith('**', i)) { re += '.*'; i += 2; continue; }
    const ch = p[i];
    if (ch === '*') { re += '[^/]*'; i++; continue; }
    if (ch === ':' && p[i - 1] === '/') {
      const m = /^:[A-Za-z_]\w*/.exec(p.slice(i));
      if (m) { re += '[^/]+'; i += m[0].length; continue; }
    }
    if (ch === '{') {
      const m = /^\{[A-Za-z_]\w*\}/.exec(p.slice(i));
      if (m) { re += '[^/]+'; i += m[0].length; continue; }
    }
    re += ch.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    i++;
  }
  if (re.length > 1 && re.endsWith('/')) re = re.slice(0, -1);
  const rx = new RegExp('^' + re + '/?$');
  compiled.set(key, rx);
  return rx;
}

// Explains, in plain language, why a URL does or doesn't match a rule. Drives the Rules preview.
export function explainMatch(rule, { appOrigin, method, url }) {
  const reasons = [];
  let u;
  try { u = new URL(url); } catch { return { ok: false, reasons: ['Enter a full URL to test, including https://'] }; }
  if (appOrigin !== rule.appOrigin) reasons.push(`The app is ${appOrigin || 'not set'}, but this rule expects ${rule.appOrigin}.`);
  if (u.origin !== rule.apiOrigin) reasons.push(`The API origin is ${u.origin}, but this rule expects ${rule.apiOrigin}. Scheme and port must match too.`);
  const m = String(method || '').toUpperCase();
  if (rule.method !== 'ANY' && m !== rule.method) reasons.push(`The method is ${m}, but this rule only pauses ${rule.method}.`);
  if (!compilePath(rule.path).test(u.pathname)) reasons.push(`The path ${u.pathname} doesn't fit ${rule.path}.`);
  return { ok: reasons.length === 0, reasons };
}

export function ruleMatches(rule, appOrigin, method, url) {
  if (!rule.enabled) return false;
  return explainMatch(rule, { appOrigin, method, url }).ok;
}

// Endpoint identity for the API index and per-API toggles: IDs, UUIDs, long tokens and emails
// in the path collapse to placeholders so /orders/17 and /orders/42 are the same API.
const ID_SEGMENTS = [
  /^\d+$/,
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  /^[0-9a-f]{16,}$/i,
  /^(?=.*\d)[A-Za-z0-9_-]{20,}$/,
];
export function templatePath(pathname) {
  const out = String(pathname || '/').split('/').map((seg) => {
    if (!seg) return seg;
    let d = seg;
    try { d = decodeURIComponent(seg); } catch { /* keep raw */ }
    if (/^[^@\s/]+@[^@\s/]+$/.test(d)) return '{email}';
    return ID_SEGMENTS.some((r) => r.test(d)) ? '{id}' : seg;
  }).join('/');
  return out || '/';
}

export function endpointKey(method, apiOrigin, pathTemplate) {
  return `${String(method).toUpperCase()} ${apiOrigin}${pathTemplate}`;
}

// A hostname that looks like a dev or staging environment. Used only for a soft warning.
export function looksLikeTestHost(origin) {
  try {
    const h = new URL(origin).hostname;
    if (h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h.endsWith('.localhost') || h.endsWith('.test')) return true;
    return /(^|[.-])(dev|develop|development|stg|stage|staging|qa|uat|test|testing|sandbox|preview|preprod|local)([.-]|\d|$)/i.test(h);
  } catch { return false; }
}
