// Parses an OpenAPI 3 / Swagger 2 document into endpoints Pawse can seed its index with,
// so coverage ("tested X of Y") is meaningful. Pure functions. JSON only (YAML is rejected with a hint).
import { normalizeOrigin, endpointKey } from './match.js';

const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'patch', 'options', 'head'];

// Turns an OpenAPI path like /orders/{orderId} into Pawse's /orders/{id} template.
export function specPathToTemplate(p) {
  return String(p || '').replace(/\{[^}]+\}/g, '{id}');
}

function originsFromServers(servers, fallbackBase) {
  const out = [];
  for (const s of servers || []) {
    if (!s || typeof s.url !== 'string') continue;
    let url = s.url;
    // Swagger 2 and relative server URLs need a base to resolve against.
    try {
      const u = new URL(url, fallbackBase || undefined);
      const norm = normalizeOrigin(u.origin);
      if (norm.ok && !out.includes(norm.origin)) out.push(norm.origin);
    } catch { /* skip */ }
  }
  return out;
}

// data: parsed JSON. opts.apiOrigin overrides/supplies the origin when the spec has none or relative servers.
export function parseOpenApi(data, { apiOrigin = '', appOrigin = '' } = {}) {
  if (!data || typeof data !== 'object') return { ok: false, error: 'Not an object.' };
  const isV3 = typeof data.openapi === 'string' && data.openapi.startsWith('3');
  const isV2 = data.swagger === '2.0';
  if (!isV3 && !isV2) return { ok: false, error: 'Not an OpenAPI 3 or Swagger 2 document (missing "openapi" or "swagger").' };
  if (!data.paths || typeof data.paths !== 'object') return { ok: false, error: 'No "paths" in the document.' };

  let origins = [];
  if (isV3) origins = originsFromServers(data.servers, apiOrigin || undefined);
  else if (data.host) {
    const scheme = (data.schemes && data.schemes[0]) || 'https';
    const base = `${scheme}://${data.host}`;
    const norm = normalizeOrigin(base);
    if (norm.ok) origins = [norm.origin];
  }
  const chosen = apiOrigin || origins[0] || '';
  const originNorm = chosen ? normalizeOrigin(chosen) : { ok: false };
  if (!originNorm.ok) return { ok: false, error: 'needs-origin', origins, title: data.info?.title || '' };

  const basePath = isV2 && typeof data.basePath === 'string' ? data.basePath.replace(/\/$/, '') : '';
  const endpoints = [];
  const seen = new Set();
  for (const [rawPath, item] of Object.entries(data.paths)) {
    if (!item || typeof item !== 'object') continue;
    const fullPath = (basePath + rawPath).replace(/\/{2,}/g, '/') || '/';
    const template = specPathToTemplate(fullPath.startsWith('/') ? fullPath : '/' + fullPath);
    for (const m of HTTP_METHODS) {
      if (!item[m]) continue;
      const method = m.toUpperCase();
      const key = endpointKey(method, originNorm.origin, template);
      if (seen.has(key)) continue;
      seen.add(key);
      const op = item[m] || {};
      endpoints.push({
        key, method, apiOrigin: originNorm.origin, appOrigin: normalizeOrigin(appOrigin).origin || '',
        pathTemplate: template, samplePath: fullPath,
        summary: typeof op.summary === 'string' ? op.summary.slice(0, 200) : '',
        tags: Array.isArray(op.tags) ? op.tags.slice(0, 8).map((t) => String(t).slice(0, 40)) : [],
      });
    }
  }
  if (!endpoints.length) return { ok: false, error: 'No operations found in the document.' };
  return { ok: true, title: data.info?.title || '', version: data.info?.version || '', apiOrigin: originNorm.origin, origins, endpoints };
}

// Turns endpoints into index entries (metadata only), marked as coming from a spec and not yet tested.
export function endpointsToIndex(endpoints, now = Date.now()) {
  return endpoints.map((e) => ({
    key: e.key, method: e.method, apiOrigin: e.apiOrigin, appOrigin: e.appOrigin,
    pathTemplate: e.pathTemplate, samplePath: e.samplePath,
    intercept: true, starred: false, notes: e.summary ? `Spec: ${e.summary}` : '',
    fromSpec: true, tags: e.tags,
    firstSeen: now, lastSeen: now, lastTested: null, tests: 0,
    outcomes: {}, lastOutcome: null, lastStatus: null,
  }));
}

export function coverage(index, apiOrigin) {
  const entries = Object.values(index || {}).filter((e) => !apiOrigin || e.apiOrigin === apiOrigin);
  const spec = entries.filter((e) => e.fromSpec);
  const total = spec.length;
  const tested = spec.filter((e) => e.tests > 0).length;
  return { total, tested, untested: total - tested, pct: total ? Math.round((tested / total) * 100) : 0 };
}
