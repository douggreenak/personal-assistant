let token = localStorage.getItem('assistant_token') || '';
export const getToken = () => token;
export const hasToken = () => !!token;
export const setToken = (t) => { token = t; localStorage.setItem('assistant_token', t); };
export const clearToken = () => { token = ''; localStorage.removeItem('assistant_token'); };

export async function api(path, { method = 'GET', body, raw } = {}) {
  let r;
  try { r = await fetch(path, { method, headers: { authorization: 'Bearer ' + token, ...(raw ? {} : { 'content-type': 'application/json' }) }, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) }); }
  catch { window.dispatchEvent(new CustomEvent('net', { detail: false })); throw new Error('Cannot reach the server'); }
  window.dispatchEvent(new CustomEvent('net', { detail: true }));
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { window.dispatchEvent(new Event('auth-lost')); throw new Error('Signed out'); }
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
/** Sends a file as the request body, reporting how far it has got (fetch cannot). */
export function uploadFile(path, file, onProgress = () => {}) {
  const x = new XMLHttpRequest();
  const done = new Promise((res, rej) => {
    x.open('POST', path); x.setRequestHeader('authorization', 'Bearer ' + token);
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch { /* not JSON */ }
      if (x.status === 401) { window.dispatchEvent(new Event('auth-lost')); rej(new Error('Signed out')); } else if (x.status >= 200 && x.status < 300) res(j); else rej(new Error(j.error || x.statusText)); };
    x.onerror = () => rej(new Error('The upload was interrupted.')); x.onabort = () => rej(new Error('cancelled'));
    x.send(file);
  });
  return { done, abort: () => x.abort() };
}
export async function login(password) {
  const r = await fetch('/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 404) { setToken(password); await api('/status'); return; }   // password login not enabled: accept the API token itself
  if (!r.ok) throw new Error(j.error || 'Sign-in failed');
  setToken(j.token);
}
