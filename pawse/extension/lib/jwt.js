// JWT decode, edit and re-sign. Runs locally; any secret typed for HS signing never leaves the page.

export const JWT_RE = /eyJ[A-Za-z0-9_-]{4,}\.eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*/;

export function findJwt(value) {
  const m = JWT_RE.exec(String(value || ''));
  return m ? m[0] : null;
}

const b64urlToBytes = (s) => {
  const b = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b + '='.repeat((4 - (b.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const bytesToB64url = (bytes) => {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
export const b64urlEncode = (text) => bytesToB64url(new TextEncoder().encode(text));
export const b64urlDecode = (s) => new TextDecoder().decode(b64urlToBytes(s));

export function decodeJwt(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return { ok: false, error: 'A JWT has three dot-separated parts.' };
  try {
    const headerText = b64urlDecode(parts[0]);
    const payloadText = b64urlDecode(parts[1]);
    return { ok: true, header: JSON.parse(headerText), payload: JSON.parse(payloadText), headerText, payloadText, signature: parts[2], parts };
  } catch (e) {
    return { ok: false, error: `Not a readable JWT: ${e.message}` };
  }
}

// Human-readable notes for the registered time claims, used by the inspector.
export function claimNotes(payload, now = Date.now()) {
  const out = [];
  const asTime = (v) => new Date(v * 1000).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
  const relative = (v) => {
    const delta = Math.round((v * 1000 - now) / 1000);
    const a = Math.abs(delta);
    const s = a < 60 ? `${a}s` : a < 3600 ? `${Math.round(a / 60)} min` : a < 86400 ? `${Math.round(a / 3600)} h` : `${Math.round(a / 86400)} d`;
    return delta >= 0 ? `in ${s}` : `${s} ago`;
  };
  if (Number.isFinite(payload?.exp)) out.push({ claim: 'exp', text: `Expires ${asTime(payload.exp)} (${relative(payload.exp)})`, warn: payload.exp * 1000 < now });
  if (Number.isFinite(payload?.nbf)) out.push({ claim: 'nbf', text: `Not valid before ${asTime(payload.nbf)} (${relative(payload.nbf)})`, warn: payload.nbf * 1000 > now });
  if (Number.isFinite(payload?.iat)) out.push({ claim: 'iat', text: `Issued ${asTime(payload.iat)} (${relative(payload.iat)})`, warn: false });
  return out;
}

// Re-encodes header and payload. For HS* a secret re-signs it; for 'none' the signature is empty;
// otherwise (RS/ES/PS) the signature can't be recomputed in the browser and is kept or blanked.
export async function encodeJwt({ header, payload, secret, keepSignature = '' }) {
  const h = typeof header === 'string' ? header : JSON.stringify(header);
  const p = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const alg = String((typeof header === 'string' ? JSON.parse(header) : header)?.alg || '').toUpperCase();
  const signingInput = `${b64urlEncode(h)}.${b64urlEncode(p)}`;
  if (alg === 'NONE') return { ok: true, token: `${signingInput}.`, signed: true, note: 'alg: none, so the signature is empty.' };
  if (/^HS(256|384|512)$/.test(alg)) {
    if (!secret) return { ok: false, error: 'Enter the HMAC secret to re-sign this token.' };
    const hash = { HS256: 'SHA-256', HS384: 'SHA-384', HS512: 'SHA-512' }[alg];
    try {
      const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash }, false, ['sign']);
      const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signingInput));
      return { ok: true, token: `${signingInput}.${bytesToB64url(new Uint8Array(sig))}`, signed: true, note: `Re-signed with ${alg}.` };
    } catch (e) {
      return { ok: false, error: `Couldn’t sign: ${e.message}` };
    }
  }
  return { ok: true, token: `${signingInput}.${keepSignature}`, signed: false, note: `${alg || 'This algorithm'} uses a private key, which can’t be used in the browser. The signature was ${keepSignature ? 'kept as the original' : 'left blank'}, so the server will reject it unless it doesn’t verify.` };
}

export async function verifyHs(token, secret) {
  const d = decodeJwt(token);
  if (!d.ok) return { ok: false, error: d.error };
  const alg = String(d.header.alg || '').toUpperCase();
  if (!/^HS(256|384|512)$/.test(alg)) return { ok: false, error: `This token uses ${alg || 'an unknown algorithm'}, not HMAC.` };
  const re = await encodeJwt({ header: d.header, payload: d.payload, secret });
  return re.ok ? { ok: true, valid: re.token === token } : re;
}
