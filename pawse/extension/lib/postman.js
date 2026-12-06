// Builds a Postman Collection v2.1 document from Pawse's request/response snapshots. Pure functions.
// Snapshots are already redacted, so exported headers/bodies carry redacted credentials and secret fields.
// Import the result in Postman with File → Import, or copy a single item's JSON. There is no reliable
// one-click "open Postman" for an arbitrary request without sending data to Postman's servers, which
// Pawse never does — so this stays a local file/clipboard export.

function headerArray(list) {
  return (list || []).filter((h) => h && h.name).map((h) => ({ key: String(h.name), value: String(h.value ?? '') }));
}

function urlObject(rawUrl) {
  let u;
  try { u = new URL(rawUrl); } catch { return { raw: String(rawUrl || '') }; }
  const path = u.pathname.replace(/^\//, '').split('/').filter((x) => x !== '' || u.pathname === '/');
  const out = {
    raw: u.href,
    protocol: u.protocol.replace(':', ''),
    host: u.hostname.split('.'),
    path: u.pathname === '/' ? [''] : u.pathname.replace(/^\//, '').split('/'),
  };
  if (u.port) out.port = u.port;
  const q = [...u.searchParams];
  if (q.length) out.query = q.map(([key, value]) => ({ key, value }));
  return out;
}

function bodyObject(snap) {
  const body = snap.sentBody ?? snap.originalBody;
  if (body == null || body === '') return undefined;
  const ct = (snap.contentType || '').toLowerCase();
  const opts = {};
  if (/json/.test(ct)) opts.raw = { language: 'json' };
  return { mode: 'raw', raw: String(body), options: opts };
}

// Example response (what the app received), so the request carries its captured response in Postman.
function responseItem(snap) {
  const isResp = snap.stage === 'response' || snap.outcome === 'mocked';
  const status = snap.status;
  if (!status) return [];
  const respHeaders = isResp ? snap.responseHeaders : null;
  const respBody = isResp ? (snap.sentResponseBody ?? snap.originalResponseBody) : null;
  return [{
    name: `${status} ${snap.statusText || ''}`.trim(),
    status: snap.statusText || '',
    code: status,
    header: headerArray(respHeaders),
    body: respBody != null ? String(respBody) : '',
    _postman_previewlanguage: /json/i.test((respHeaders || []).find((h) => /content-type/i.test(h.name))?.value || '') ? 'json' : 'text',
  }];
}

// One snapshot → one Postman request item.
export function requestItem(snap) {
  const method = snap.method || 'GET';
  const item = {
    name: `${method} ${snap.pathTemplate || ''}`.trim() || snap.url,
    request: {
      method,
      header: headerArray(snap.sentHeaders || snap.originalHeaders),
      url: urlObject(snap.sentUrl || snap.url),
    },
    response: responseItem(snap),
  };
  const body = bodyObject(snap);
  if (body) item.request.body = body;
  if (snap.ruleName) item.request.description = `Captured by Pawse. Rule: ${snap.ruleName}. Outcome: ${snap.outcome}. Credentials and secret fields are redacted.`;
  return item;
}

// A request built from an index entry (metadata only — no captured body/response).
export function indexItem(entry) {
  const sample = `${entry.apiOrigin}${entry.samplePath || entry.pathTemplate}`;
  return {
    name: `${entry.method} ${entry.pathTemplate}`,
    request: { method: entry.method === 'ANY' ? 'GET' : entry.method, header: [], url: urlObject(sample),
      description: entry.notes ? `From the Pawse API index. ${entry.notes}` : 'From the Pawse API index.' },
    response: [],
  };
}

export function buildCollection(items, { name = 'Pawse export', version = '1.3.0' } = {}) {
  return {
    info: {
      name,
      _postman_id: cryptoId(),
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
      description: `Exported from Pawse ${version}. Request/response bodies have credentials and secret fields redacted.`,
    },
    item: items,
  };
}

export function collectionFromSnaps(snaps, opts = {}) {
  return buildCollection((snaps || []).map(requestItem), opts);
}
export function collectionFromSnap(snap, opts = {}) {
  return buildCollection([requestItem(snap)], { name: `${snap.method} ${snap.pathTemplate || snap.url}`, ...opts });
}
export function collectionFromIndex(entries, opts = {}) {
  return buildCollection((entries || []).map(indexItem), opts);
}

function cryptoId() {
  try { return crypto.randomUUID(); } catch { return 'pawse-' + Date.now().toString(16); }
}
