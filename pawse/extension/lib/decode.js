// Encoders/decoders used by the side-panel and Workspace inspectors. Pure, runs locally.

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

function b64Encode(text) {
  const bytes = enc.encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function b64Decode(text) {
  const t = text.replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
  const bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4));
  return dec.decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}
function hexEncode(text) {
  return [...enc.encode(text)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function hexDecode(text) {
  const t = text.replace(/\s+/g, '');
  if (t.length % 2) throw new Error('odd length');
  const bytes = new Uint8Array(t.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    const b = parseInt(t.substr(i * 2, 2), 16);
    if (Number.isNaN(b)) throw new Error('not hex');
    bytes[i] = b;
  }
  return dec.decode(bytes);
}

export const CODECS = {
  base64: { label: 'Base64', encode: b64Encode, decode: b64Decode },
  url: { label: 'URL', encode: (t) => encodeURIComponent(t), decode: (t) => decodeURIComponent(t.replace(/\+/g, ' ')) },
  hex: { label: 'Hex', encode: hexEncode, decode: hexDecode },
  unicode: {
    label: 'Unicode \\u',
    encode: (t) => [...t].map((c) => (c.charCodeAt(0) > 126 || c.charCodeAt(0) < 32 ? '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0') : c)).join(''),
    decode: (t) => t.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))),
  },
  html: {
    label: 'HTML entities',
    encode: (t) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    decode: (t) => t.replace(/&(#x?[0-9a-fA-F]+|\w+);/g, (m, e) => {
      const named = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };
      if (e[0] === '#') return String.fromCharCode(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
      return named[e] ?? m;
    }),
  },
};

export function runCodec(id, dir, text) {
  const c = CODECS[id];
  if (!c) return { ok: false, error: 'Unknown codec' };
  try { return { ok: true, value: dir === 'encode' ? c.encode(text) : c.decode(text) }; }
  catch (e) { return { ok: false, error: `Couldn't ${dir}: ${e.message}` }; }
}

// Best-effort "what is this?" — tries decoders and returns the ones that produce readable, different text.
export function detect(text) {
  const t = String(text || '').trim();
  const out = [];
  if (!t) return out;
  const readable = (s) => s && s !== t && /[\x20-\x7e]/.test(s) && !/[\x00-\x08\x0e-\x1f]/.test(s);
  if (/^[A-Za-z0-9+/_-]{8,}={0,2}$/.test(t) && t.length % 4 !== 1) {
    const r = runCodec('base64', 'decode', t);
    if (r.ok && readable(r.value)) out.push({ codec: 'base64', label: 'Base64', value: r.value });
  }
  if (/%[0-9a-fA-F]{2}/.test(t)) {
    const r = runCodec('url', 'decode', t);
    if (r.ok && readable(r.value)) out.push({ codec: 'url', label: 'URL-encoded', value: r.value });
  }
  if (/^[0-9a-fA-F\s]{8,}$/.test(t) && t.replace(/\s+/g, '').length % 2 === 0) {
    const r = runCodec('hex', 'decode', t);
    if (r.ok && readable(r.value)) out.push({ codec: 'hex', label: 'Hex', value: r.value });
  }
  if (/\\u[0-9a-fA-F]{4}|\\x[0-9a-fA-F]{2}/.test(t)) {
    const r = runCodec('unicode', 'decode', t);
    if (r.ok && readable(r.value)) out.push({ codec: 'unicode', label: 'Unicode escapes', value: r.value });
  }
  if (/&(#x?[0-9a-fA-F]+|\w+);/.test(t)) {
    const r = runCodec('html', 'decode', t);
    if (r.ok && readable(r.value)) out.push({ codec: 'html', label: 'HTML entities', value: r.value });
  }
  return out;
}
