// Small DOM and messaging helpers for the full-page views (Settings, Workspace).
// Content from requests only reaches the DOM through textContent or .value.

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}

export const $ = (id) => document.getElementById(id);

export function toast(text) {
  let t = $('toast');
  if (!t) { t = h('div', { id: 'toast', class: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.append(t); }
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 3600);
}

// Same port protocol as the side panel. onState receives every state push from the service worker.
export function connectWorker(onState) {
  let port = null;
  let seq = 0;
  const pending = new Map();
  const open = () => {
    port = chrome.runtime.connect({ name: 'pawse-panel' });
    port.onMessage.addListener((msg) => {
      if (msg.type === 'state') onState(msg.state);
      else if (msg.type === 'reply') {
        const p = pending.get(msg.rpc);
        if (!p) return;
        pending.delete(msg.rpc);
        msg.ok ? p.res(msg.result) : p.rej(new Error(msg.error));
      }
    });
    port.onDisconnect.addListener(() => {
      for (const p of pending.values()) p.rej(new Error('Pawse restarted. Try again.'));
      pending.clear();
      setTimeout(open, 300);
    });
  };
  open();
  return (cmd, args = {}) => new Promise((res, rej) => {
    const rpc = ++seq;
    pending.set(rpc, { res, rej });
    try { port.postMessage({ cmd, rpc, ...args }); } catch (e) { pending.delete(rpc); rej(e); }
  });
}

export function download(name, text, type = 'application/json') {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` })), download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function pickFile(accept = '.json,application/json') {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept, style: 'display:none' });
    input.addEventListener('change', async () => {
      const f = input.files?.[0];
      input.remove();
      if (!f) return resolve(null);
      resolve({ name: f.name, size: f.size, text: f.size > 5 * 1024 * 1024 ? null : await f.text() });
    });
    document.body.append(input);
    input.click();
  });
}

export const stamp = () => new Date().toISOString().slice(0, 10);

export function switchEl(checked, label, onToggle) {
  return h('button', { class: 'switch small', role: 'switch', type: 'button', 'aria-checked': String(!!checked), 'aria-label': label, onclick: onToggle },
    h('span', { class: 'track', 'aria-hidden': 'true' }, h('span', { class: 'thumb' })));
}
