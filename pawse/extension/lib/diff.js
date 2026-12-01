// Change detection between the paused request and what the tester sends.
import { isSensitiveHeader, isSensitiveKey, tryParseJson } from './headers.js';

const clip = (s, n = 80) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

export function headerChanges(before, after) {
  const map = (l) => new Map((l || []).map((h) => [h.name.toLowerCase(), h]));
  const a = map(before);
  const b = map(after);
  const out = [];
  for (const [k, h] of a) {
    if (!b.has(k)) out.push({ name: h.name, kind: 'removed', sensitive: isSensitiveHeader(h.name) });
    else if (b.get(k).value !== h.value) out.push({ name: h.name, kind: 'changed', sensitive: isSensitiveHeader(h.name), before: h.value, after: b.get(k).value });
  }
  for (const [k, h] of b) {
    if (!a.has(k)) out.push({ name: h.name, kind: 'added', sensitive: isSensitiveHeader(h.name), after: h.value });
  }
  return out;
}

function deepEqual(x, y) { return JSON.stringify(x) === JSON.stringify(y); }

function show(v, sensitive) {
  if (sensitive) return '[redacted]';
  if (v === undefined) return '';
  return clip(typeof v === 'string' ? JSON.stringify(v) : JSON.stringify(v) ?? String(v));
}

function jsonDiff(a, b, path, key, out) {
  if (out.length >= 50) return;
  const sensitive = key != null && isSensitiveKey(key);
  const bothObjects = a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b);
  if (!bothObjects) {
    if (!deepEqual(a, b)) {
      const kind = a === undefined ? 'added' : b === undefined ? 'removed' : 'changed';
      out.push({ path, kind, before: show(a, sensitive), after: show(b, sensitive), sensitive });
    }
    return;
  }
  if (Array.isArray(a)) {
    const n = Math.max(a.length, b.length);
    for (let i = 0; i < n; i++) jsonDiff(a[i], b[i], `${path}[${i}]`, key, out);
    return;
  }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    const p = /^[A-Za-z_$][\w$]*$/.test(k) ? `${path}.${k}` : `${path}[${JSON.stringify(k)}]`;
    jsonDiff(a[k], b[k], p, k, out);
  }
}

export function bodyChanges(before, after) {
  if (before == null && after == null) return [];
  if ((before ?? '') === (after ?? '')) return [];
  const pa = tryParseJson(before ?? '');
  const pb = tryParseJson(after ?? '');
  if (pa.ok && pb.ok) {
    const out = [];
    jsonDiff(pa.value, pb.value, '$', null, out);
    if (!out.length) return [{ path: '(body)', kind: 'reformatted', before: '', after: '' }];
    return out;
  }
  return [{ path: '(body)', kind: 'changed', before: `${(before ?? '').length} chars`, after: `${(after ?? '').length} chars` }];
}

export function describeChanges(hc, bc) {
  const parts = [];
  for (const h of hc) parts.push(`${h.name} ${h.kind}`);
  const real = bc.filter((c) => c.kind !== 'reformatted');
  if (real.length === 1) parts.push(`body ${real[0].path} ${real[0].kind}`);
  else if (real.length > 1) parts.push(`${real.length} body fields changed`);
  return parts.join(', ');
}
