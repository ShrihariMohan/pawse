// Intruder-style fuzzer: expand a payload list over one insertion point of a base request.
// Pure. The worker replays the resulting requests; the Workspace shows a status/length/time table.
import { parseQuery, withQuery } from './body.js';
import { setJsonField } from './tamper.js';

export const FUZZ_LOCATIONS = ['query', 'header', 'json', 'raw'];

// A built-in payload set, plus the user can paste their own (one per line).
export const PAYLOAD_SETS = {
  'boundary': { label: 'Boundary values', list: ['', '0', '-1', '1', '2147483648', '99999999999999999999', '3.14', 'true', 'null', '[]', '{}'] },
  'idor-ids': { label: 'IDOR ids (1–20)', list: Array.from({ length: 20 }, (_, i) => String(i + 1)) },
  'sqli': { label: 'SQL injection', list: ["'", "' OR '1'='1", "1' OR '1'='1'--", "'; WAITFOR DELAY '0:0:5'--", '" OR ""="', "1 UNION SELECT NULL--"] },
  'xss': { label: 'XSS', list: ['<script>alert(1)</script>', '"><img src=x onerror=alert(1)>', "'-alert(1)-'", 'javascript:alert(1)'] },
  'traversal': { label: 'Path traversal', list: ['../etc/passwd', '../../../../etc/passwd', '..\\..\\..\\windows\\win.ini', '%2e%2e%2fetc%2fpasswd'] },
  'auth': { label: 'Common usernames', list: ['admin', 'administrator', 'root', 'test', 'user', 'guest'] },
};

export function parsePayloads(text) {
  return String(text || '').split('\n').map((l) => l).filter((l) => l.length || l === '').slice(0, 2000);
}

// target: { location, name (query/header/json path), } . Returns [{ payload, request }].
export function fuzzRequests(base, target, payloads) {
  const method = (base.method || 'GET').toUpperCase();
  const out = [];
  for (const payload of payloads) {
    const headers = (base.headers || []).map((h) => ({ ...h }));
    let url = base.url;
    let body = base.body;
    if (target.location === 'query') {
      const q = parseQuery(base.url).map((x) => (x.name === target.name ? { ...x, value: payload } : x));
      if (!q.some((x) => x.name === target.name)) q.push({ name: target.name, value: payload });
      url = withQuery(base.url, q);
    } else if (target.location === 'header') {
      const i = headers.findIndex((h) => h.name.toLowerCase() === target.name.toLowerCase());
      if (i >= 0) headers[i] = { ...headers[i], value: payload }; else headers.push({ name: target.name, value: payload });
    } else if (target.location === 'json') {
      const r = setJsonField(base.body ?? '', target.name, JSON.stringify(payload));
      if (r.ok) body = r.body; else body = base.body;
    } else if (target.location === 'raw') {
      // Replace the marker §§ with the payload; if no marker, append.
      body = base.body && base.body.includes('§') ? base.body.replace(/§[^§]*§|§/g, payload) : (base.body || '') + payload;
    }
    out.push({ payload, request: { ...base, method, url, headers, body } });
  }
  return out;
}

// Flags rows whose status or length stands out from the rest, to spot anomalies at a glance.
export function markOutliers(results) {
  const lens = results.filter((r) => r.ok).map((r) => r.bodyLength);
  if (!lens.length) return results;
  const sorted = [...lens].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const statuses = {};
  for (const r of results) if (r.ok) statuses[r.status] = (statuses[r.status] || 0) + 1;
  const commonStatus = Object.entries(statuses).sort((a, b) => b[1] - a[1])[0]?.[0];
  return results.map((r) => ({
    ...r,
    outlier: r.ok && ((commonStatus && String(r.status) !== commonStatus) || (median > 0 && Math.abs(r.bodyLength - median) > Math.max(40, median * 0.5))),
  }));
}
