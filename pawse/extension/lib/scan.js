// Active scanner logic. Pure functions that build probe requests and interpret the responses into
// findings. The service worker executes the probes by replaying them in the armed tab (real cookies
// and CORS). The scanner is heuristic and request-based — it is NOT a crawler or a full DAST.
// Every probe only runs when the tester clicks Run, only against the armed origin.
import { parseQuery, withQuery } from './body.js';
import { setJsonField, parsePath, parseLossless, stringifyLike, getPath } from './tamper.js';
import { isJsonText } from './body.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// Each check: id, label, a plain-language description (shown in the UI and Settings), severity it can
// raise, mode (safe shown/kept on by default; aggressive gated behind a setting), and what it needs.
export const SCAN_CHECKS = [
  { id: 'security-headers', label: 'Security headers & CORS', mode: 'safe', needs: 'any',
    desc: 'Replays the request once and checks the response for missing security headers, weak CORS, and insecure cookies.' },
  { id: 'auth-bypass', label: 'Authentication bypass', mode: 'safe', needs: 'auth',
    desc: 'Resends the request with the Authorization header and cookies removed. If a protected endpoint still returns 2xx, access control may be missing. Safe mode only does this for GET/HEAD/OPTIONS.' },
  { id: 'idor-id-fuzz', label: 'IDOR via id tampering', mode: 'safe', needs: 'id',
    desc: 'If the URL has a numeric id, re-requests neighbouring ids (id±1) and a random id. A 2xx with different content than a known-bad id suggests missing object-level authorization. GET-style requests only.' },
  { id: 'cors-reflect', label: 'CORS origin reflection', mode: 'safe', needs: 'any',
    desc: 'Resends the request with a foreign Origin header and checks whether the API reflects and trusts it (a cross-site read risk).' },
  { id: 'method-tamper', label: 'HTTP method tampering', mode: 'safe', needs: 'any',
    desc: 'Tries alternate methods (safe: OPTIONS/HEAD) to see what the endpoint accepts. Aggressive mode also tries PUT/DELETE/PATCH, which can change data.' },
  { id: 'injection-query', label: 'Injection probes (query)', mode: 'safe', needs: 'query',
    desc: 'Puts SQL/NoSQL/traversal/template payloads in query parameters and looks for database errors, stack traces or reflected input. Reports "potential" only — confirm by hand.' },
  { id: 'verbose-errors', label: 'Verbose error disclosure', mode: 'safe', needs: 'any',
    desc: 'Sends a malformed value and checks whether the API returns a stack trace or internal error detail.' },
  // Aggressive
  { id: 'auth-bypass-write', label: 'Auth bypass on writes', mode: 'aggressive', needs: 'auth',
    desc: 'Like authentication bypass, but also for POST/PUT/PATCH/DELETE. These can create or change data, so this is off unless you enable aggressive checks.' },
  { id: 'method-tamper-write', label: 'Destructive method tampering', mode: 'aggressive', needs: 'any',
    desc: 'Tries PUT, DELETE and PATCH against the endpoint. These can modify or delete data — only enable on a disposable test environment.' },
  { id: 'injection-body', label: 'Injection probes (body)', mode: 'aggressive', needs: 'json',
    desc: 'Puts injection payloads into JSON body fields. May create malformed records, so it is gated behind aggressive mode.' },
];

export const CHECK_BY_ID = Object.fromEntries(SCAN_CHECKS.map((c) => [c.id, c]));

const INJECTIONS = [
  { p: "' OR '1'='1", k: 'sql' },
  { p: "1; DROP TABLE x--", k: 'sql' },
  { p: '{{7*7}}', k: 'template' },
  { p: '${{7*7}}', k: 'template' },
  { p: '../../../../etc/passwd', k: 'traversal' },
  { p: '<pawse>xss</pawse>', k: 'xss' },
  { p: '{"$gt":""}', k: 'nosql' },
];

const SQL_ERR = /SQLSTATE|SQL syntax|ORA-\d{5}|syntax error at or near|psycopg2|PG::\w+Error|SQLiteException|unterminated quoted string/i;
const STACK_ERR = /Traceback \(most recent call last\)|\bat [\w$.]+\([\w$]+\.java:\d+\)|\/node_modules\/|System\.[A-Za-z.]+Exception|PHP (Fatal|Parse) error/;

const numericIdInPath = (url) => { try { const segs = new URL(url).pathname.split('/'); for (let i = segs.length - 1; i >= 0; i--) if (/^\d+$/.test(segs[i])) return { i, val: Number(segs[i]), segs, url: new URL(url) }; } catch { /* */ } return null; };
const setPathSeg = (u, segs, i, val) => { const s = [...segs]; s[i] = String(val); const x = new URL(u); x.pathname = s.join('/'); return x.toString(); };

function stripAuth(headers) {
  return (headers || []).filter((h) => !/^(authorization|cookie|x-api-key|api-key|x-auth-token|x-access-token)$/i.test(h.name));
}
function hasAuth(headers) {
  return (headers || []).some((h) => /^(authorization|cookie|x-api-key|api-key|x-auth-token|x-access-token)$/i.test(h.name) && String(h.value).trim());
}

// Returns the probes for a check against a base request: [{ id, label, request }]. Empty if N/A.
export function probeRequests(checkId, base, { aggressive = false } = {}) {
  const method = (base.method || 'GET').toUpperCase();
  const req = (over) => ({ method, url: base.url, headers: (base.headers || []).map((h) => ({ ...h })), body: base.body, ...over });
  switch (checkId) {
    case 'security-headers':
    case 'cors-reflect':
    case 'verbose-errors':
      return [];
    case 'auth-bypass':
      if (!SAFE_METHODS.has(method) || !hasAuth(base.headers)) return [];
      return [{ id: 'noauth', label: 'without credentials', request: req({ headers: stripAuth(base.headers), cookies: 'none' }) }];
    case 'auth-bypass-write':
      if (SAFE_METHODS.has(method) || !hasAuth(base.headers)) return [];
      return [{ id: 'noauth', label: `without credentials (${method})`, request: req({ headers: stripAuth(base.headers), cookies: 'none' }) }];
    case 'idor-id-fuzz': {
      if (!SAFE_METHODS.has(method)) return [];
      const m = numericIdInPath(base.url);
      if (!m) return [];
      const ids = [m.val + 1, m.val - 1, Math.max(1, Math.floor(Math.random() * 100000))].filter((v) => v !== m.val && v >= 0);
      return ids.map((v) => ({ id: `id${v}`, label: `id=${v}`, request: req({ url: setPathSeg(base.url, m.segs, m.i, v) }) }));
    }
    case 'method-tamper':
      return ['OPTIONS', 'HEAD'].filter((x) => x !== method).map((x) => ({ id: x, label: `method ${x}`, request: req({ method: x }) }));
    case 'method-tamper-write':
      if (!aggressive) return [];
      return ['PUT', 'DELETE', 'PATCH'].filter((x) => x !== method).map((x) => ({ id: x, label: `method ${x}`, request: req({ method: x }) }));
    case 'injection-query': {
      const q = parseQuery(base.url);
      if (!q.length) return [];
      const out = [];
      for (const inj of INJECTIONS) {
        const nq = q.map((x, idx) => (idx === 0 ? { ...x, value: inj.p } : x));
        out.push({ id: `q-${inj.k}-${out.length}`, label: `${q[0].name}=${inj.k}`, inj: inj.k, request: req({ url: withQuery(base.url, nq) }) });
      }
      return out;
    }
    case 'injection-body': {
      if (!aggressive || !isJsonText(base.body)) return [];
      let firstPath = null;
      try { const v = parseLossless(base.body); firstPath = firstStringPath(v); } catch { /* */ }
      if (!firstPath) return [];
      const out = [];
      for (const inj of INJECTIONS) {
        const r = setJsonField(base.body, firstPath, JSON.stringify(inj.p));
        if (r.ok) out.push({ id: `b-${inj.k}-${out.length}`, label: `${firstPath}=${inj.k}`, inj: inj.k, request: req({ body: r.body }) });
      }
      return out;
    }
    default: return [];
  }
}

function firstStringPath(v, prefix = '$') {
  if (typeof v === 'string') return prefix === '$' ? null : prefix;
  if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) { const p = firstStringPath(v[i], `${prefix}[${i}]`); if (p) return p; } return null; }
  if (v && typeof v === 'object') { for (const k of Object.keys(v)) { const p = firstStringPath(v[k], /^[A-Za-z_$][\w$]*$/.test(k) ? `${prefix}.${k}` : `${prefix}[${JSON.stringify(k)}]`); if (p) return p; } }
  return null;
}

const ok2xx = (r) => r && r.ok && r.status >= 200 && r.status < 300;
const F = (check, severity, title, detail, subject = '') => ({ check, severity, title, detail, subject });

// Interprets results. baseline = the unmodified request's response (for comparison). probes = [{probe, result}].
export function interpret(checkId, base, baseline, probes, { aggressive = false } = {}) {
  const out = [];
  const ep = safePath(base.url);
  switch (checkId) {
    case 'auth-bypass':
    case 'auth-bypass-write':
      for (const { probe, result } of probes) if (ok2xx(result)) out.push(F('auth-removed-accepted', 'high', 'Authentication bypass: endpoint answered without credentials', `${base.method} ${ep} returned ${result.status} ${probe.label}. Confirm whether this endpoint is meant to be public.`, 'authorization'));
      break;
    case 'idor-id-fuzz':
      for (const { probe, result } of probes) {
        if (ok2xx(result) && result.bodyLength > 0 && !(baseline && baseline.bodyLength === result.bodyLength && sameBody(baseline, result))) {
          out.push(F('idor', 'high', 'Possible IDOR: another object id returned data', `${base.method} ${ep} returned ${result.status} for ${probe.label} (${result.bodyLength} bytes). If that id isn't yours, object-level authorization may be missing.`, 'id'));
        }
      }
      break;
    case 'cors-reflect': {
      const r = probes[0]?.result || baseline;
      // handled by the worker via header checks; nothing numeric here
      break;
    }
    case 'method-tamper':
    case 'method-tamper-write':
      for (const { probe, result } of probes) if (result && result.ok && result.status < 405 && result.status !== 404 && result.status !== 501) out.push(F('method-tamper', checkId === 'method-tamper-write' ? 'medium' : 'info', 'Method accepted', `${ep} accepted ${probe.label} with ${result.status}. Confirm every method is meant to be allowed.`, probe.label));
      break;
    case 'injection-query':
    case 'injection-body':
      for (const { probe, result } of probes) {
        if (!result || !result.ok) continue;
        if (SQL_ERR.test(result.body || '')) out.push(F('sql-error', 'medium', 'Possible injection: database error after a payload', `${base.method} ${ep} returned a database error when "${probe.label}" was injected. Investigate for SQL/NoSQL injection.`, probe.inj));
        else if (STACK_ERR.test(result.body || '')) out.push(F('stack-trace', 'medium', 'Injection payload triggered a stack trace', `${base.method} ${ep} returned a stack trace for payload "${probe.label}".`, probe.inj));
        else if (probe.inj === 'xss' && (result.body || '').includes('<pawse>xss</pawse>')) out.push(F('xss-reflected', 'medium', 'Input reflected unescaped (possible XSS)', `${base.method} ${ep} reflected an injected HTML payload unescaped. Check output encoding.`, probe.inj));
        else if (probe.inj === 'template' && /\b49\b/.test(result.body || '') && !/\b49\b/.test(baseline?.body || '')) out.push(F('ssti', 'high', 'Possible server-side template injection', `${base.method} ${ep} evaluated {{7*7}} to 49. Investigate for SSTI.`, probe.inj));
      }
      break;
    default: break;
  }
  return out;
}

function sameBody(a, b) { return (a.body || '').slice(0, 2000) === (b.body || '').slice(0, 2000); }
function safePath(url) { try { const u = new URL(url); return u.pathname; } catch { return url; } }

// Counts total requests a scan will make, for the warning and the cap.
export function estimateRequests(checks, targets, aggressive) {
  let n = 0;
  for (const base of targets) { n += 1; for (const id of checks) n += probeRequests(id, base, { aggressive }).length; }
  return n;
}
