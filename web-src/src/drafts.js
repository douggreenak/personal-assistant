// Keeps one prompt box the same on every device. The box pushes what you type and, while you are not typing, takes what another device typed.
// `read()` returns { text, files }, `apply(draft)` puts a server draft in the box, `stash(text)` keeps a version that lost out.
import { api } from './api.js';

const EMPTY = JSON.stringify({ text: '', files: [] });

export function syncDraft({ key, read, apply, stash = () => {}, alive }) {
  const store = 'draft-sync:' + key, mine = () => JSON.stringify(read());
  let meta = { rev: 0, synced: EMPTY }, touched = false, busy = false, again = false, timer = 0, shown = false;
  try { meta = JSON.parse(localStorage.getItem(store)) || meta; } catch { /* start fresh */ }
  const keep = (rev, synced) => { meta = { rev, synced }; try { localStorage.setItem(store, JSON.stringify(meta)); } catch { /* ignore */ } };
  async function sync() {
    if (busy) { again = true; return; } busy = true;
    try {
      const d = await api('/drafts?key=' + encodeURIComponent(key));
      const now = mine(), dirty = now !== meta.synced, moved = d.rev !== meta.rev;
      // Not typed in since this page opened: the server is right if it has moved on, or if this box came up empty.
      if ((moved && (!dirty || !touched)) || (!touched && d.rev && now === EMPTY)) { if (dirty && now !== EMPTY) stash(read().text); apply(d); keep(d.rev, mine()); }
      else if (dirty) {
        if (moved && d.text) stash(d.text);   // both changed: the one being typed in wins, the other goes to earlier prompts
        const r = await api('/drafts', { method: 'POST', body: { key, ...JSON.parse(now) } }); keep(r.rev, now);
      }
    } catch { /* offline: the next round tries again */ }
    finally { busy = false; if (again) { again = false; sync(); } }
  }
  // The box goes away with its page; the syncing goes with it.
  const poll = setInterval(() => { if (alive()) shown = true; else if (shown) return stop(); if (!document.hidden) sync(); }, 1000);
  const wake = () => sync(); document.addEventListener('visibilitychange', wake);   // push on the way out, pull on the way back
  const stop = () => { clearInterval(poll); document.removeEventListener('visibilitychange', wake); };
  sync();
  return {
    /** Call after anything you do changes the box. */
    changed() { touched = true; if (!timer) timer = setTimeout(() => { timer = 0; sync(); }, 300); },
  };
}
