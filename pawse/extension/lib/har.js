// Builds a HAR 1.2 log from Pawse's completed-request snapshots. Pure function.
// Snapshot headers and bodies are already redacted; URLs are redacted here.
import { redactUrl } from './headers.js';

function headerList(list) {
  return (list || []).map((h) => ({ name: String(h.name), value: String(h.value) }));
}

function queryFromUrl(url) {
  try { return [...new URL(url).searchParams].map(([name, value]) => ({ name, value })); } catch { return []; }
}

function mimeOf(headers) {
  const h = (headers || []).find((x) => String(x.name).toLowerCase() === 'content-type');
  return h ? h.value : '';
}

function entryOf(snap) {
  const isResp = snap.stage === 'response' || snap.outcome === 'mocked';
  const reqHeaders = snap.sentHeaders || snap.originalHeaders || [];
  const reqBody = snap.sentBody ?? snap.originalBody;
  const url = redactUrl(snap.sentUrl || snap.url);
  const started = new Date(snap.pausedAt || snap.decidedAt || Date.now()).toISOString();
  const time = Math.max(0, (snap.decidedAt || 0) - (snap.pausedAt || 0));

  const request = {
    method: snap.method,
    url,
    httpVersion: 'HTTP/1.1',
    cookies: [],
    headers: headerList(reqHeaders),
    queryString: queryFromUrl(url),
    headersSize: -1,
    bodySize: reqBody != null ? reqBody.length : 0,
  };
  if (reqBody != null && reqBody !== '') request.postData = { mimeType: mimeOf(reqHeaders) || 'text/plain', text: reqBody };

  const respBody = isResp ? (snap.sentResponseBody ?? snap.originalResponseBody) : null;
  const respHeaders = isResp ? snap.responseHeaders || [] : [];
  const status = snap.status || 0;
  const response = {
    status,
    statusText: snap.statusText || '',
    httpVersion: 'HTTP/1.1',
    cookies: [],
    headers: headerList(respHeaders),
    content: { size: respBody ? respBody.length : 0, mimeType: mimeOf(respHeaders) || '', text: respBody || '' },
    redirectURL: redactUrl(snap.redirectedTo) || '',
    headersSize: -1,
    bodySize: respBody ? respBody.length : 0,
  };

  return {
    startedDateTime: started,
    time,
    request,
    response,
    cache: {},
    timings: { send: 0, wait: time, receive: 0 },
    comment: `Pawse outcome: ${snap.outcome}${snap.ruleName ? `; rule: ${snap.ruleName}` : ''}. Credentials and secret fields are redacted.`,
  };
}

export function buildHar(snaps, { version = '1.2.0' } = {}) {
  return {
    log: {
      version: '1.2',
      creator: { name: 'Pawse Interceptor', version },
      comment: 'Exported by Pawse. Request/response bodies have credentials and secret fields redacted.',
      pages: [],
      entries: (snaps || []).map(entryOf),
    },
  };
}
