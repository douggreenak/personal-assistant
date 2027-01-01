import { api, getToken, uploadFile } from '../api.js';
import { syncDraft } from '../drafts.js';
import { page, h, icon, clear, spinner, wheel, empty, chip, dialog, confirmDialog, toast, guarded, ago, fmtDate, pictureAttach, noEmoji, menu as uiMenu } from '../ui.js';
/** Attaches a ⋯ menu of [label, action] pairs to its button (the menu element has to be in the page to show). */
const menu = (btn, pairs) => { const m = uiMenu(btn, pairs.map(([label, onclick]) => ({ label, onclick }))); btn.after(m); return m; };
import { md } from '../markdown.js';
import { toolCards, todoList, diffRows, diffWords } from './codeTools.js';
import { prepareImage } from '../ui.js';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';

// Code tab: Claude Code agents running in tmux, with a web-style conversation view. Separate from the assistant's own chat.
const LAST = 'code_last_project';
const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };
const kfmt = (n) => (n >= 1e9 ? (n / 1e9).toFixed(1) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + 'k' : String(Math.round(n || 0)));
const usd = (n) => '$' + (n < 10 ? n.toFixed(2) : n.toFixed(0));
/** Question options that ask for words rather than a choice. */
/** A choice in one of Claude Code's menus: "Opus    Opus 5.6 · For complex work" is a name and, after the gap, what it means. */
const optText = (label) => { const [name, ...rest] = label.replace(/\s*\(shift\+tab\)\s*$/, '').split(/\s{2,}/); return [name, rest.length ? h('small', {}, rest.join(' ')) : '']; };
const FREE_TEXT = /type something|tell claude what to do|something else|chat about this|^other\b|\bother\b\.?$/i;
const STATE = { stopped: ['Stopped', ''], idle: ['Ready', 'ok'], working: ['Working', 'warn'], permission: ['Needs you', 'bad'], dialog: ['Needs you', 'bad'], unknown: ['Running', ''] };
const stateChip = (s, running) => { const [t, c] = running === false ? STATE.stopped : STATE[s] || STATE.unknown; return h('span', { class: 'tag code-state ' + c, 'data-state': running === false ? 'stopped' : s }, t); };
const touch = matchMedia('(pointer: coarse)').matches;   // phones: don't pop the keyboard up on its own
const route = () => { const m = /^#\/code(?:\/(p|s|u|t|x|r)(?:\/([\w-]+))?)?/.exec(location.hash) || []; return { kind: m[1] || '', id: m[2] || '' }; };
const go = (path) => { location.hash = '#/code' + (path ? '/' + path : ''); };

// ---- attachments in the conversation: "@/…/.claude-uploads/file" lines become cards; pictures open in a viewer with a download button ----
const ATT = /^@(\/.*\/\.claude-uploads\/[^/\n]+)[ \t]*$/gm;
const IMG = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
const UPLOAD_MAX = 2 * 1024 ** 3;
// Uploads outlive the chat they were started in: a large one takes minutes, and switching chats must not lose it.
const held = new Map();        // draft key → files still uploading, or finished while that chat was closed
const composers = new Map();   // draft key → the message box that is open for it
window.addEventListener('beforeunload', (e) => { if ([...held.values()].some((s) => [...s].some((f) => !f.path))) e.preventDefault(); });
const blobs = new Map();
const blobOf = (path) => { if (!blobs.has(path)) blobs.set(path, fetch('/code/file?path=' + encodeURIComponent(path), { headers: { authorization: 'Bearer ' + getToken() } }).then(async (r) => { if (!r.ok) throw new Error('missing'); const b = await r.blob(); return { blob: b, url: URL.createObjectURL(b) }; }).catch((e) => { blobs.delete(path); throw e; })); return blobs.get(path); };
const niceName = (path) => path.split('/').pop().replace(/^\d{10,}-/, '');
const bytes = (n) => (n >= 1e9 ? (n / 1e9).toFixed(2) + ' GB' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB');
const saveAs = (url, name) => { const a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove(); };
// What a file is, for its thumbnail and viewer
const VID = /\.(mp4|mov|webm)$/i, AUD = /\.(mp3|wav|m4a)$/i, PDF = /\.pdf$/i, TXT = /\.(txt|md|csv|tsv|log|json|html?|xml|xaml|ya?ml|toml|ini|conf|css|py|jsx?|mjs|cjs|tsx?|sh|bat|swift|java|kt|cs|rs|go|c|cpp|h|sql)$/i;
const thumbOf = (path, page = 1) => fetch(`/code/thumb?path=${encodeURIComponent(path)}&page=${page}`, { headers: { authorization: 'Bearer ' + getToken() } }).then(async (r) => { if (!r.ok) throw new Error('missing'); return r.blob(); });
const download = async (path) => { try { const b = await blobOf(path); saveAs(b.url, niceName(path)); } catch { toast('That file is no longer on the server.', { error: true }); } };
function lightbox(path) {
  const name = niceName(path); const stage = h('div', { class: 'lb-stage' });
  const close = () => { box.remove(); document.removeEventListener('keydown', onKey, true); };
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  const box = h('div', { class: 'code-lightbox', role: 'dialog', 'aria-label': name, onclick: (e) => { if (e.target === box || e.target === stage) close(); } },
    h('div', { class: 'lb-bar' }, h('span', { class: 'lb-name' }, name), h('button', { class: 'lb-btn', type: 'button', title: 'Download', 'aria-label': 'Download', onclick: () => download(path) }, icon('download')), h('button', { class: 'lb-btn', type: 'button', title: 'Close', 'aria-label': 'Close', onclick: close }, icon('close'))), stage);
  document.addEventListener('keydown', onKey, true); document.body.append(box);
  const gone = () => stage.replaceChildren(h('p', { class: 'muted' }, 'This file is no longer on the server.'));
  if (PDF.test(path)) {   // pages drawn by the server, so it works the same on a phone
    stage.classList.add('pages');
    (async () => { for (let n = 1; n <= 30 && box.isConnected; n++) { try { const url = URL.createObjectURL(await thumbOf(path, n)); stage.append(h('img', { class: 'lb-page', src: url, alt: `${name}, page ${n}` })); } catch { if (n === 1) gone(); return; } } if (box.isConnected) stage.append(h('p', { class: 'muted' }, 'First 30 pages. Download the file to see the rest.')); })();
  } else blobOf(path).then(async (b) => {
    if (VID.test(path) || AUD.test(path)) stage.append(h(VID.test(path) ? 'video' : 'audio', { class: 'lb-img', src: b.url, controls: true, playsinline: true }));
    else if (TXT.test(path)) { const t = (await b.blob.slice(0, 200000).text()) + (b.blob.size > 200000 ? '\n\n… (download for the rest)' : ''); stage.classList.add('pages'); stage.append(/\.md$/i.test(path) ? h('div', { class: 'lb-doc' }, md(t)) : h('pre', { class: 'lb-doc' }, t)); }
    else stage.append(h('img', { class: 'lb-img', src: b.url, alt: name }));
  }).catch(gone);
}
function attachCard(path) {
  const name = niceName(path); const ext = (/\.([A-Za-z0-9]+)$/.exec(name)?.[1] || 'file').toUpperCase();
  if (IMG.test(path)) {
    const card = h('button', { type: 'button', class: 'code-att pic', title: name, 'aria-label': 'View ' + name, onclick: () => lightbox(path) }, h('span', { class: 'att-ph' }, icon('image')));
    card.loaded = blobOf(path).then((b) => { card.replaceChildren(h('img', { src: b.url, alt: name, loading: 'lazy' })); });
    card.loaded.catch(() => card.classList.add('gone'));
    return card;
  }
  // everything else: a tile with a peek at the contents and the name under it
  const opens = PDF.test(path) || VID.test(path) || AUD.test(path) || TXT.test(path);
  const peek = h('span', { class: 'att-peek' }, icon(/\.(zip|gz|tar|7z|apk|dmg)$/i.test(name) ? 'inventory_2' : 'description'));
  const card = h('button', { type: 'button', class: 'code-att doc', title: name, 'aria-label': (opens ? 'View ' : 'Download ') + name, onclick: () => (opens ? lightbox(path) : download(path)) }, peek, h('span', { class: 'att-cap' }, h('span', { class: 'att-name' }, name), h('span', { class: 'att-meta' }, ext)));
  card.loaded = thumbOf(path).then(async (b) => {
    if (b.type.startsWith('image/')) peek.replaceChildren(h('img', { src: URL.createObjectURL(b), alt: '' }));
    else if (b.type.startsWith('text/')) peek.replaceChildren(h('span', { class: 'att-lines' }, await b.text()));
  });
  card.loaded.catch(() => card.classList.add('gone'));
  return card;
}
/** Files Claude reads, makes or mentions. Paths the server can't show are dropped quietly. */
const MEDIA = 'png|jpe?g|gif|webp|bmp|avif|svg|pdf|mp4|mov|webm|mp3|wav|m4a|docx?|xlsx?|pptx?|zip|apk|dmg';
const DOCS = 'txt|md|csv|html';
const pathRx = (kinds, relative) => new RegExp(`(?<![\\w@:/.~-])((?:/|${relative ? '(?:\\./)?(?=[\\w@+-])' : '(?!)'})(?:[\\w.@+-]+/)*[\\w.@+-]+\\.(?:${kinds}))(?![\\w/])`, 'gi');
const ABS = pathRx(`${MEDIA}|${DOCS}`, false), REL = pathRx(MEDIA, true), ABS_MEDIA = pathRx(MEDIA, false);
const found = (rxs, texts) => { const seen = []; for (const t of texts) for (const rx of rxs) for (const m of String(t || '').matchAll(rx)) if (!m[1].includes('/.claude-uploads/')) seen.push(m[1]); return seen; };
function fileRow(paths) {
  const list = [...new Set(paths)].slice(0, 8); if (!list.length) return null; const row = h('div', { class: 'code-atts code-refpics' });
  for (const p of list) { const c = attachCard(p); row.append(c); c.loaded.catch(() => { c.remove(); if (!row.childElementCount) row.remove(); }); }
  return row;
}
/** A message you sent: its attachment lines as cards, the rest as text. */
function userBody(text) {
  const paths = []; const rest = String(text).replace(ATT, (_, p) => { paths.push(p); return ''; }).trim();
  const parts = []; if (paths.length) parts.push(h('div', { class: 'code-atts' }, ...paths.map(attachCard))); if (rest) parts.push(md(rest));
  return parts.length ? parts : [md(text)];
}

// Rough sizes in tokens, for scale on the Usage page (prose ≈ 1.33 tokens a word; source code ≈ 4 bytes a token)
const WORKS = [
  ['The Great Gatsby', 63e3], ['The Hobbit', 127e3], ['the original Doom source code', 350e3], ['the whole Lord of the Rings series (all three books)', 640e3], ['War and Peace', 780e3], ['the King James Bible', 1.04e6],
  ['the complete works of Shakespeare', 1.2e6], ['the Harry Potter series', 1.45e6], ['A Song of Ice and Fire (five books)', 2.35e6], ['SQLite (the one-file source)', 2.5e6], ['The Wheel of Time', 5.9e6],
  ['the Encyclopaedia Britannica', 58e6], ['the Linux kernel source', 400e6], ['English Wikipedia (article text)', 6.5e9],
];
const times = (n) => (n >= 100 ? Math.round(n).toLocaleString() : n >= 10 ? n.toFixed(0) : n >= 1 ? n.toFixed(1) : n >= 0.01 ? n.toFixed(2) : '<0.01') + '×';
// Which tokens the "For scale" card counts: [id, menu label, how many, how the sentence starts]
const KINDS = [
  ['all', 'All tokens', (t) => t.input + t.output + t.cacheRead + t.cacheWrite, 'Counting every token, you have used about'],
  ['output', 'Output (written by Claude)', (t) => t.output, 'Claude has written about'],
  ['input', 'Input (new, not cached)', (t) => t.input, 'Claude has been sent, outside the cache, about'],
  ['cacheRead', 'Cache read (re-reading)', (t) => t.cacheRead, 'Claude has re-read from the cache about'],
  ['cacheWrite', 'Cache write (newly cached)', (t) => t.cacheWrite, 'Claude has stored in the cache about'],
];
/** One card for the life of the page; `update(totals)` refreshes its numbers. Only this card follows the drop-down. */
function scaleCard() {
  let totals = null, kind = lsGet('code-scale-kind'); if (!KINDS.some(([id]) => id === kind)) kind = 'all';
  const sel = h('md-outlined-select', { label: 'Count', class: 'scale-kind' }, ...KINDS.map(([id, label]) => h('md-select-option', { value: id, selected: id === kind || undefined }, h('div', { slot: 'headline' }, label))));
  const out = h('div', {}); const card = h('div', { class: 'card' }, h('h2', {}, icon('menu_book'), 'For scale'), sel, out);
  const draw = () => {
    if (!totals) return; const [, , count, lead] = KINDS.find(([id]) => id === kind); const n = count(totals);
    const line = (start, name, size) => h('p', {}, start + ' ', h('b', {}, times(n / size)), ' ' + name + '.');
    clear(out).append(line(lead, 'the whole Lord of the Rings series (all three books)', 640e3), line('That is', 'the Linux kernel source', 400e6),
      h('table', { class: 'utable' }, h('thead', {}, h('tr', {}, h('th', {}, 'Compared with'), h('th', {}, 'Its tokens'), h('th', {}, 'Times'))),
        h('tbody', {}, WORKS.map(([name, size]) => h('tr', {}, h('td', {}, name[0].toUpperCase() + name.slice(1)), h('td', {}, kfmt(size)), h('td', {}, times(n / size)))))),
      h('div', { class: 'help' }, `All time: ${kfmt(n)} tokens of this kind. Book and code sizes are rough estimates.`));
  };
  sel.addEventListener('change', () => { kind = sel.value; lsSet('code-scale-kind', kind); draw(); sel.blur(); });
  return { el: card, update: (t) => { totals = t; draw(); } };
}

let codeSeq = 0;
export default async function code(view) {
  const mine = ++codeSeq; const status = await api('/code/status');
  const timers = []; let mainTimers = []; document.body.classList.add('code-page'); const cleanup = () => { mainTimers.forEach(clearInterval); timers.forEach(clearInterval); if (mine === codeSeq) { page.soft = null; document.body.classList.remove('code-page'); } };   // (a newer visit to this page owns the class and the hook)
  if (!status.enabled) { clear(view).append(head(), h('div', { class: 'card' }, empty('terminal', 'The Code tab is turned off', 'Turn it on in Settings → Code.'))); return cleanup; }
  let { projects } = await api('/code/projects'); let r = route();

  // ---- layout like Claude Code on the web: sessions grouped by project on the left, the open session on the right ----
  let curProject = null; const setCur = () => { curProject = r.kind === 'p' ? r.id : r.kind === 's' ? projects.find((p) => p.sessions.some((s) => s.id === r.id))?.id : null; }; setCur();
  const side = h('aside', { class: 'code-side', 'aria-label': 'Sessions' }); const body = h('div', { class: 'code-main' });
  const layout = h('div', { class: 'code-layout', 'data-pane': ['s', 'u', 't', 'x', 'p', 'r'].includes(r.kind) ? 'main' : 'list' }, side, body);
  clear(view).append(head(!status.tmux), layout);
  let externals = [];
  let sideSig = '';
  let sideTop = 0;   // where the session list is scrolled to; redrawing it must not send it back to the top
  function drawSide(list, force) {
    projects = list; const sig = JSON.stringify([list, externals, r.kind, r.id, curProject]); if (!force && sig === sideSig) return; sideSig = sig;   // only touch the sidebar when something in it changed
    const rows = [];
    for (const p of list) {
      rows.push(h('div', { class: 'code-proj' + (curProject === p.id && r.kind === 'p' ? ' sel' : ''), 'data-project': p.id },
        h('button', { class: 'code-proj-name', title: p.path, onclick: () => go('p/' + p.id) }, icon('folder'), h('span', {}, p.name)),
        h('md-icon-button', { 'aria-label': 'New session in ' + p.name, title: 'New session', onclick: () => newSessionDialog(p, status) }, icon('add'))));
      for (const s of p.sessions) rows.push(h('button', { class: 'code-srow' + (r.kind === 's' && r.id === s.id ? ' sel' : ''), 'data-session': s.id, onclick: () => go('s/' + s.id) },
        h('span', { class: 'sdot ' + (s.running ? (s.state === 'working' ? 'work' : s.state === 'permission' || s.state === 'dialog' ? 'ask' : 'on') : ''), title: (STATE[s.running ? s.state : 'stopped'] || STATE.unknown)[0] }), h('span', { class: 'stitle' }, s.aiTitle || s.title)));
    }
    if (externals.length) { rows.push(h('div', { class: 'code-proj ext-head' }, h('span', { class: 'code-proj-name' }, icon('terminal'), h('span', {}, 'On this computer')))); for (const x of externals) rows.push(h('button', { class: 'code-srow' + (r.kind === 'x' && r.id === x.key ? ' sel' : ''), 'data-ext': x.key, title: x.cwd, onclick: () => go('x/' + x.key) }, h('span', { class: 'sdot' + (x.claude ? (x.state === 'working' ? ' work' : x.state === 'permission' || x.state === 'dialog' ? ' ask' : ' on') : ''), title: x.claude ? (STATE[x.state || 'unknown'] || STATE.unknown)[0] : '' }), h('span', { class: 'stitle' }, x.name + ' · ' + x.session + (x.claude ? '' : ' (' + x.command + ')')))); }
    const before = side.querySelector('.code-side-list'); if (before?.clientHeight) sideTop = before.scrollTop;   // (a hidden list reads 0, so keep what we had)
    clear(side).append(
      h('div', { class: 'code-side-top' }, h('md-filled-tonal-button', { class: 'grow', onclick: () => (list.length === 1 ? newSessionDialog(list[0], status) : list.length ? pickProjectDialog(list) : addProjectDialog()) }, icon('add'), 'New session')),
      h('div', { class: 'code-side-list' }, ...(rows.length ? rows : [h('p', { class: 'muted s', style: 'padding:8px 12px' }, 'No projects yet. Add a folder to start.')]),
        h('button', { class: 'code-addproj', onclick: () => addProjectDialog() }, icon('add'), 'Add project')),
      h('div', { class: 'code-side-foot' }, h('button', { class: r.kind === 'u' ? 'sel' : '', 'data-nav': 'usage', onclick: () => go('u') }, icon('speed'), 'Usage'), h('button', { class: r.kind === 'r' ? 'sel' : '', 'data-nav': 'resources', onclick: () => go('r') }, icon('memory'), 'Resources'), h('button', { class: r.kind === 't' ? 'sel' : '', 'data-nav': 'server', onclick: () => go('t') }, icon('dns'), 'Server')));
    side.querySelector('.code-side-list').scrollTop = sideTop;
  }
  const refreshSide = async () => { try { const [pj, ex] = await Promise.all([api('/code/projects'), api('/code/external').catch(() => ({ sessions: [] }))]); externals = ex.sessions; drawSide(pj.projects); } catch { /* retry */ } };
  drawSide(projects); refreshSide();
  timers.push(setInterval(() => { if (!document.hidden && !document.querySelector('md-dialog[open], md-menu[open]')) refreshSide(); }, 4000));
  function pickProjectDialog(list) {
    const sel = h('md-outlined-select', { label: 'Project' }, ...list.map((p, i) => h('md-select-option', { value: p.id, selected: i === 0 || undefined }, h('div', { slot: 'headline' }, p.name))));
    const { close } = dialog({ title: 'New session in…', content: sel, actions: [h('md-text-button', { onclick: () => close() }, 'Cancel'), h('md-filled-button', { onclick: () => { const p = list.find((x) => x.id === sel.value) || list[0]; close(); newSessionDialog(p, status); } }, 'Next')] });
  }

  let mainToken = 0;
  let lastRes = null;   // the last Resources reading: shown at once on the next visit, while a fresh one is fetched
  let creating = false;   // declared up here: everything below `return cleanup` is only functions, and a `let` there would never be set
  async function renderMain() {
    const tok = ++mainToken; mainTimers.forEach(clearInterval); mainTimers = []; const tm = mainTimers;
    layout.dataset.pane = ['s', 'u', 't', 'x', 'p', 'r'].includes(r.kind) ? 'main' : 'list';
  if (r.kind === 'u') usagePage(body, tm);
  else if (r.kind === 'r') resourcesPage(body, tm);
  else if (r.kind === 't') serverPage(body, status, tm);
  else if (r.kind === 's') await sessionPage(body, r.id, projects, status, tm);
  else if (r.kind === 'x') await sessionPage(body, r.id, projects, status, tm, true);
  else {
    const pid = r.kind === 'p' ? r.id : (projects.find((p) => p.id === lsGet(LAST)) || projects[0])?.id;
    if (!pid) clear(body).append(h('div', { class: 'card' }, empty('terminal', 'No projects yet', 'A project is a folder Claude Code works in. Add one to start sessions.'), h('div', { style: 'text-align:center;margin-top:12px' }, h('md-filled-button', { onclick: () => addProjectDialog() }, icon('add'), 'Add a project'))));
    else { lsSet(LAST, pid); projectPage(body, projects.find((p) => p.id === pid), status, tm); }
  }
    if (tok !== mainToken) tm.forEach(clearInterval);   // a newer navigation took over while this one was loading
  }
  await renderMain();
  // Moving between sessions, projects, Usage and Server swaps only the right-hand panel; the sidebar, the page and its scroll stay put.
  let listY = 0;   // on a phone the whole page scrolls the list, so remember the place while a chat is open
  page.soft = async () => { if (layout.dataset.pane === 'list') listY = scrollY; r = route(); setCur(); drawSide(projects, true); await renderMain(); if (layout.dataset.pane === 'list') scrollTo(0, listY); return true; };
  return cleanup;

  function head(warn) { return warn ? h('div', { class: 'card high', style: 'border-left:4px solid var(--md-sys-color-error);margin-bottom:12px' }, h('b', {}, 'The tmux server for Claude Code is not reachable'), h('p', { class: 'muted' }, 'Sessions cannot run until it is. See Settings → Code, or docs/web-ui.md (Code tab).')) : ''; }

  // ---- add project ----
  // Three plain choices: use a folder that exists, make a new one, or copy one from Git. Browse to where you want, then press the button.
  function addProjectDialog() {
    let mode = 'existing', cwd = '';
    const root = status.root; const crumb = h('div', { class: 'code-crumb mono muted' }); const list = h('div', { class: 'list code-folders' });
    const seg = h('div', { class: 'seg', role: 'group' }); const body = h('div', { class: 'form' });
    const newName = h('md-outlined-text-field', { label: 'Name of the new folder', placeholder: 'my-app', 'data-primary': '' });
    const gitUrl = h('md-outlined-text-field', { label: 'Git address', placeholder: 'https://github.com/you/repo.git', 'supporting-text': 'Public https:// repositories. It is copied into a new folder here.' });
    const here = () => '/' + (cwd ? cwd : '');
    const folderOf = (n) => (cwd ? cwd + '/' : '') + n;
    async function browse(rel) {
      const j = await guarded(() => api('/code/folders?path=' + encodeURIComponent(rel))); if (!j) return; cwd = j.path; crumb.textContent = 'In ' + root + (cwd ? '/' + cwd : ''); refresh();
      clear(list).append(...(j.parent !== null ? [h('div', { class: 'row static code-dir', onclick: () => browse(j.parent) }, icon('arrow_back'), h('span', {}, 'Up one level'))] : []),
        ...j.dirs.map((d) => h('div', { class: 'row static code-dir', 'data-dir': d.rel, onclick: () => browse(d.rel) }, icon('folder'), h('span', { class: 'grow' }, d.name), icon('chevron_right'))),
        ...(j.dirs.length ? [] : [h('div', { class: 'muted s', style: 'padding:8px' }, 'No folders in here.')]));
    }
    const drawSeg = () => clear(seg).append(...[['existing', 'Use a folder'], ['new', 'New folder'], ['git', 'From Git']].map(([v, l]) => h('button', { type: 'button', 'aria-pressed': String(v === mode), onclick: () => { mode = v; drawSeg(); drawBody(); } }, l)));
    const drawBody = () => { clear(body).append(...(mode === 'existing' ? [h('p', { class: 'muted s' }, 'Open the folder Claude should work in, then press “Use this folder”.'), crumb, list] : mode === 'new' ? [h('p', { class: 'muted s' }, 'A new empty folder is created in the place you are browsing:'), crumb, newName, list] : [gitUrl, h('p', { class: 'muted s' }, 'It is copied into a new folder in the place you are browsing:'), crumb, list])); refresh(); if (mode !== 'existing') setTimeout(() => (mode === 'new' ? newName : gitUrl).focus(), 50); };
    const go2 = h('md-filled-button', { onclick: submit }, 'Add');
    const refresh = () => { go2.textContent = mode === 'existing' ? (cwd ? 'Use this folder' : 'Use the main folder') : mode === 'new' ? 'Create and add' : 'Copy and add'; };
    async function submit() {
      let b;
      if (mode === 'existing') b = { folder: cwd || '.', create: false };
      else if (mode === 'new') { const n = newName.value.trim(); if (!n) { newName.focus(); return; } b = { folder: folderOf(n), create: true }; }
      else { const u = gitUrl.value.trim(); if (!u) { gitUrl.focus(); return; } const guess = (u.replace(/\.git$/, '').split('/').pop() || 'repo').replace(/[^\w.-]/g, '-'); b = { folder: folderOf(guess), cloneUrl: u }; go2.disabled = true; }
      const j = await guarded(() => api('/code/projects', { method: 'POST', body: b }), 'Project added'); go2.disabled = false;
      if (j) { close(); lsSet(LAST, j.project.id); go('p/' + j.project.id); }
    }
    const { close } = dialog({ title: 'Add a project', content: h('div', { class: 'form' }, seg, body), actions: [h('md-text-button', { onclick: () => close() }, 'Cancel'), go2] });
    drawSeg(); drawBody(); browse('');
  }

  // ---- one project: its sessions ----
  function projectPage(el, p, st, tm) {
    const reload = async () => { const j = await guarded(() => api('/code/projects')); const np = j?.projects.find((x) => x.id === p.id); if (np) draw(np); refreshSide(); };
    const list = h('div', { class: 'list' });
    const draw = (ps) => { const rows = ps.sessions; clear(list).append(...(rows.length ? rows.map((s) => sessionRow(p, s, reload)) : [empty('terminal', 'No sessions yet', 'Start one to talk to Claude Code in this folder.')])); };
    const menuBtn = h('md-icon-button', { 'aria-label': 'Project options' }, icon('more_horiz'));
    clear(el).append(h('div', { class: 'card high' }, h('div', { class: 'code-ph' }, h('md-icon-button', { class: 'code-back-narrow', 'aria-label': 'Back to projects', onclick: () => go('') }, icon('arrow_back')), h('div', { class: 'lead k-task' }, icon('code')), h('div', { style: 'flex:1 1 200px;min-width:0' }, h('div', { class: 'title-m' }, p.name), h('div', { class: 'mono muted', style: 'overflow-wrap:anywhere' }, p.path)),
      h('md-filled-button', { onclick: () => newSessionDialog(p, st) }, icon('add'), 'New session'), h('md-outlined-button', { onclick: () => pastDialog(p) }, icon('history'), 'Resume'), menuBtn), list));
    menu(menuBtn, [['Rename project', () => renameDialog('Rename project', p.name, (n) => api('/code/projects/' + p.id, { method: 'PATCH', body: { name: n } }), () => go('p/' + p.id))],
      ['Remove project', async () => { if (await confirmDialog('Remove this project?', 'Its running sessions are stopped and it disappears from here. The folder and the conversations on disk are not touched.', 'Remove')) { await guarded(() => api('/code/projects/' + p.id, { method: 'DELETE' }), 'Project removed'); go(''); } }]]);
    draw(p);
    const tick = async () => { if (document.hidden || document.querySelector('md-dialog[open], md-menu[open]')) return; try { const j = await api('/code/projects'); const np = j.projects.find((x) => x.id === p.id); if (np) draw(np); } catch { /* retry */ } };
    tm.push(setInterval(tick, 4000));
  }
  function sessionRow(p, s, reload) {
    const title = s.aiTitle || s.title;
    return h('div', { class: 'row code-session', 'data-session': s.id, tabindex: 0, onclick: (e) => { if (!e.target.closest('md-text-button,md-icon-button,md-filled-tonal-button')) go('s/' + s.id); } },
      h('div', { class: 'lead k-task' }, icon('terminal')),
      h('div', { class: 'body' }, h('div', { class: 't' }, title), h('div', { class: 's' }, [s.permissionMode || 'default mode', s.model || 'default model', s.startedAt ? 'started ' + ago(s.startedAt) : 'not started yet'].join(' · '))),
      h('div', { class: 'acts' }, stateChip(s.state, s.running),
        s.running ? h('md-text-button', { onclick: async () => { await guarded(() => api(`/code/sessions/${s.id}/stop`, { method: 'POST' }), 'Stopped'); reload(); } }, icon('stop'), 'Stop')
          : h('md-text-button', { onclick: async () => { const ok = await guarded(() => api(`/code/sessions/${s.id}/start`, { method: 'POST', body: {} }), 'Started'); if (ok) go('s/' + s.id); } }, icon('play_arrow'), 'Start'),
        h('md-icon-button', { 'aria-label': 'Delete session', title: 'Delete session', onclick: async () => { if (await confirmDialog('Delete this session?', `“${title}” is stopped and removed from the list. The conversation file stays on disk.`, 'Delete')) { if (await guarded(() => api('/code/sessions/' + s.id, { method: 'DELETE' }), 'Deleted')) reload(); } } }, icon('delete'))));
  }
  /** No form: a new session starts at once (Sonnet, permission prompts skipped — the server's defaults) and opens straight to the chat. */
  async function newSessionDialog(p) {
    if (creating) return; creating = true;
    try { const j = await guarded(() => api(`/code/projects/${p.id}/sessions`, { method: 'POST', body: {} })); if (j) go('s/' + j.session.id); } finally { creating = false; }
  }
  /** Conversations Claude Code has on disk for this folder that are not sessions here: pick one to carry on with it (claude --resume). */
  async function pastDialog(p) {
    const j = await guarded(() => api(`/code/projects/${p.id}/past`)); if (!j) return;
    const list = h('div', { class: 'list cc-past' }); const f = h('md-outlined-text-field', { label: 'Find a conversation', 'data-primary': '' });
    const draw = () => { const q = String(f.value || '').toLowerCase(); const rows = j.conversations.filter((c) => c.title.toLowerCase().includes(q));
      clear(list).append(...(rows.length ? rows.map((c) => h('button', { type: 'button', class: 'cc-pastrow', 'data-past': c.id, onclick: async () => { const x = await guarded(() => api(`/code/projects/${p.id}/resume`, { method: 'POST', body: { id: c.id } }), 'Resumed'); if (x) { close(); go('s/' + x.session.id); } } }, h('span', {}, c.title), h('span', { class: 'muted s' }, `${ago(c.at)} · ${bytes(c.size)}`))) : [h('p', { class: 'muted s' }, j.conversations.length ? 'No match.' : 'No other conversations in this folder.')])); };
    f.addEventListener('input', draw); draw();
    const { close } = dialog({ title: 'Resume a conversation', dismissable: true, content: h('div', { class: 'form' }, h('p', { class: 'muted s' }, 'Started in a terminal, or removed from this list earlier. If one is still open in a terminal, close it there first.'), j.conversations.length > 6 ? f : '', list), actions: [h('md-text-button', { onclick: () => close() }, 'Close')] });
  }
  function renameDialog(titleText, cur, call, done) {
    const f = h('md-outlined-text-field', { label: 'Name', value: cur, 'data-primary': '' });
    const { close } = dialog({ title: titleText, content: f, actions: [h('md-text-button', { onclick: () => close() }, 'Cancel'), h('md-filled-button', { onclick: async () => { const ok = await guarded(() => call(f.value), 'Renamed'); if (ok) { close(); done(); } } }, 'Save')] });
  }

  // ---- Server: every tmux session ----
  function serverPage(el, st, tm) {
    const box = h('div', { class: 'list' }, spinner());
    const draw = async () => { const j = await guarded(() => api('/code/tmux')); if (!j) return;
      clear(box).append(...(j.sessions.length ? j.sessions.map((t) => h('div', { class: 'row static', 'data-tmux': t.name }, h('div', { class: 'lead k-task' }, icon('terminal')), h('div', { class: 'body' }, h('div', { class: 't' }, t.title || t.name), h('div', { class: 's mono' }, `tmux session ${t.name}${t.known ? '' : ' (not in the app)'}`)),
        h('div', { class: 'acts' }, t.sessionId ? h('md-text-button', { onclick: () => go('s/' + t.sessionId) }, 'Open') : '', h('md-text-button', { onclick: async () => { if (await confirmDialog('Stop this tmux session?', 'The terminal and anything running in it ends. A session from this app can be started again later and resumes its conversation.', 'Stop')) { await guarded(() => api(`/code/tmux/${t.name}/kill`, { method: 'POST' }), 'Stopped'); draw(); } } }, icon('stop'), 'Stop')))) : [empty('terminal', 'Nothing is running', 'Start a session from a project tab.')])); };
    clear(el).append(h('div', { class: 'card high' }, h('h2', {}, h('md-icon-button', { class: 'code-back-narrow', 'aria-label': 'Back to projects', onclick: () => go('') }, icon('arrow_back')), icon('dns'), 'Running tmux sessions'), h('p', { class: 'muted' }, `Up to ${st.maxSessions} sessions can run at once. They live in the assistant's container: restarting the assistant ends them, and the ones that were running are started again (conversation resumed) afterwards.`), box,
      st.allowBypass ? h('p', { class: 'muted' }, '“Bypass permissions” mode is allowed (Settings → Code).') : ''));
    draw(); tm.push(setInterval(() => { if (!document.hidden && !document.querySelector('md-dialog[open], md-menu[open]')) draw(); }, 4000));
  }

  // Brings `el` up to date with `next` without replacing what is already there, so bars glide to their new value and nothing flickers or jumps.
  function morph(el, next) {
    for (const a of [...el.attributes]) if (!next.hasAttribute(a.name)) el.removeAttribute(a.name);
    for (const a of next.attributes) if (el.getAttribute(a.name) !== a.value) el.setAttribute(a.name, a.value);
    const have = [...el.childNodes], want = [...next.childNodes];
    want.forEach((n, i) => { const o = have[i];
      if (!o) el.append(n); else if (o.nodeName !== n.nodeName) o.replaceWith(n);
      else if (o.nodeType === 3) { if (o.data !== n.data) o.data = n.data; } else morph(o, n); });
    for (const o of have.slice(want.length)) o.remove();
  }

  // ---- Resources ----
  function resourcesPage(el, tm) {
    const GB = (n) => (n / 1073741824).toFixed(n >= 1.07e10 ? 0 : 1) + ' GB'; const pc = (n) => Math.max(0, Math.min(100, Math.round(n)));
    const lvl = (n) => (n >= 90 ? 'hot' : n >= 70 ? 'warm' : '');
    const meter = (label, pct, detail) => h('div', { class: 'ubar' }, h('div', { class: 'field-row' }, h('div', { class: 't' }, label), h('div', { class: 'muted' }, detail)), h('div', { class: 'bar', role: 'progressbar', 'aria-valuenow': pct, 'aria-label': label }, h('div', { style: `width:${pct}%`, class: lvl(pct) })));
    const box = h('div', { class: 'res-live' }), problem = h('div', { class: 'err', hidden: true }); let waiting = false;
    const show = (j) => {
      const m = j.mem, used = m.total - m.available, parts = [];
      parts.push(h('h3', {}, 'CPU'), meter(`${j.cpu.threads} threads`, pc(j.cpu.percent), j.cpu.percent + '%'), h('div', { class: 'help' }, `${j.cpu.model} · load ${j.cpu.load.map((x) => x.toFixed(2)).join(' / ')}`));
      if (j.cpu.perCore.length > 1) parts.push(h('div', { class: 'res-cores' }, ...j.cpu.perCore.map((c, i) => h('div', { class: 'res-core', title: `Thread ${i}: ${c}%` }, h('div', { style: `height:${pc(c)}%`, class: lvl(c) })))));
      parts.push(h('h3', {}, 'Memory'), meter('RAM', pc((used / m.total) * 100), `${GB(used)} of ${GB(m.total)}`));
      if (m.swapTotal) parts.push(meter('Swap', pc(((m.swapTotal - m.swapFree) / m.swapTotal) * 100), `${GB(m.swapTotal - m.swapFree)} of ${GB(m.swapTotal)}`));
      for (const g of j.gpus) { parts.push(h('h3', {}, 'GPU'), h('div', { class: 'help' }, g.name));
        if (g.busy !== null) parts.push(meter(g.engines ? 'Busiest engine' : 'Utilization', pc(g.busy), g.busy + '%'));
        if (g.engines) parts.push(...Object.entries(g.engines).map(([k, v]) => meter(k.replace(/\/3D$/, ' 3D'), pc(v), v + '%')));
        if (g.power) parts.push(h('div', { class: 's muted' }, `GPU power ${g.power.toFixed(1)} W`));
        if (g.memTotal) parts.push(meter('Video memory', pc((g.memUsed / g.memTotal) * 100), `${GB(g.memUsed)} of ${GB(g.memTotal)}`));
        if (g.clock !== null && g.clockMax) parts.push(meter('Clock', pc((g.clock / g.clockMax) * 100), `${g.clock} of ${g.clockMax} MHz`));
        if (g.temp !== null) parts.push(h('div', { class: 's muted' }, `Temperature ${g.temp} °C`));
        if (g.busy === null && !g.memTotal && !g.engines) parts.push(h('div', { class: 'help' }, 'Utilization is not available for this GPU, so only its clock is shown.')); }
      parts.push(h('h3', {}, 'Disk'), ...j.disks.map((d) => meter(d.path, pc(((d.total - d.free) / d.total) * 100), `${GB(d.total - d.free)} of ${GB(d.total)}`)));
      const up = j.uptime, days = Math.floor(up / 86400), hrs = Math.floor((up % 86400) / 3600);
      parts.push(h('h3', {}, 'Other'), h('div', { class: 's' }, 'Up ' + (days ? days + ' d ' : '') + hrs + ' h'), ...(j.temps.length ? [h('div', { class: 's' }, 'Temperatures: ' + j.temps.map((t) => `${t.label} ${t.c} °C`).join(' · '))] : []));
      morph(box, h('div', { class: 'res-live' }, ...parts)); };
    const draw = async () => { if (waiting) return; waiting = true;   // never two readings at once on a slow link
      try { lastRes = await api('/code/resources'); problem.hidden = true; if (box.querySelector('.spin-wait')) box.replaceChildren(); show(lastRes); }
      catch (e) { problem.textContent = e.message; problem.hidden = false; if (!lastRes) box.replaceChildren(); }   // keep the last numbers on screen
      finally { waiting = false; } };
    if (lastRes) show(lastRes); else box.append(h('div', { class: 'spin-wait' }, spinner('Reading stats')));
    clear(el).append(h('div', { class: 'card high' }, h('h2', {}, h('md-icon-button', { class: 'code-back-narrow', 'aria-label': 'Back to projects', onclick: () => go('') }, icon('arrow_back')), icon('memory'), 'Server resources'), problem, box));
    draw(); tm.push(setInterval(() => { if (!document.hidden) draw(); }, 1000));
  }

  // ---- Usage ----
  /** Token counts typed in by hand (from another device, say): counted in the totals, listed here to change or remove. */
  function manualCard(changed) {
    const FIELDS = [['input', 'Input'], ['output', 'Output'], ['cacheRead', 'Cache read'], ['cacheWrite', 'Cache write']];
    // "1500000", "1,500,000", "1.5M", "200k"; nothing is zero; anything else is NaN
    const count = (v) => { const m = /^([\d.]+)([kmb]?)$/i.exec(String(v).replace(/[,\s]/g, '')); return !String(v).trim() ? 0 : m ? Math.round(Number(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9 }[m[2].toLowerCase()] ?? 1)) : NaN; };
    const list = h('div', {});
    const load = async () => { try { const { entries } = await api('/code/usage/manual'); clear(list).append(entries.length ? h('div', { class: 'umanual' }, entries.map(row)) : h('div', { class: 'help' }, 'No entries yet.')); } catch (e) { clear(list).append(h('div', { class: 'err' }, e.message)); } };
    const after = () => { load(); changed(); };
    const row = (e) => { const what = `${e.device || 'Entered by hand'}, ${e.day}`;
      return h('div', { class: 'uentry' }, h('div', { class: 'upic-text' }, h('div', {}, h('b', {}, e.device || 'Entered by hand'), ' ', h('span', { class: 'muted' }, [e.day, e.model].filter(Boolean).join(' · '))),
        h('div', { class: 'muted s' }, FIELDS.filter(([k]) => e[k]).map(([k, label]) => `${label.toLowerCase()} ${kfmt(e[k])}`).join(' · '))),
        h('md-icon-button', { 'aria-label': 'Edit entry: ' + what, title: 'Edit', onclick: () => edit(e) }, icon('edit')),
        h('md-icon-button', { 'aria-label': 'Remove entry: ' + what, title: 'Remove', onclick: async () => { if (!(await confirmDialog('Remove entry', `Remove the usage entered for ${what}?`, 'Remove'))) return; await guarded(() => api('/code/usage/manual/' + e.id, { method: 'DELETE' })); after(); } }, icon('delete'))); };
    function edit(e) {
      const now = new Date(); const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      const field = (label, value, extra = {}) => h('md-outlined-text-field', { label, value: String(value || ''), ...extra });
      const day = field('Date', e?.day || today, { type: 'date', max: today }); const device = field('Device or note', e?.device);
      const models = ['Opus', 'Sonnet', 'Haiku', 'Fable']; if (e?.model && !models.includes(e.model)) models.push(e.model);
      const model = h('md-outlined-select', { label: 'Model (for the cost)' }, ...models.map((x) => h('md-select-option', { value: x, selected: x === (e?.model || 'Sonnet') || undefined }, h('div', { slot: 'headline' }, x))));
      const boxes = FIELDS.map(([k, label]) => [k, field(label + ' tokens', e?.[k], { inputmode: 'decimal' })]);
      const err = h('div', { class: 'err', role: 'alert' });
      const save = h('md-filled-button', { onclick: async () => {
        const body = { day: day.value, device: device.value, model: model.value, ...Object.fromEntries(boxes.map(([k, f]) => [k, count(f.value)])) };
        if (FIELDS.some(([k]) => Number.isNaN(body[k]))) { err.textContent = 'Write token counts as numbers, like 250000, 250k or 1.5M.'; return; }
        save.disabled = true; try { await api('/code/usage/manual' + (e ? '/' + e.id : ''), { method: e ? 'PATCH' : 'POST', body }); close(); after(); } catch (x) { err.textContent = x.message; save.disabled = false; } } }, 'Save');
      const { close } = dialog({ title: e ? 'Edit usage' : 'Add usage', content: h('div', { class: 'uform' }, day, device, model, ...boxes.map(([, f]) => f), h('div', { class: 'help' }, 'Write 250000, 250k or 1.5M. If you only know one total, put it under Input.'), err),
        actions: [h('md-text-button', { onclick: () => close() }, 'Cancel'), save] });
    }
    load();
    return h('div', { class: 'card umanual-card' }, h('h2', {}, icon('edit'), 'Entered by hand', h('span', { class: 'grow' }), h('md-text-button', { onclick: () => edit(null) }, icon('add'), 'Add usage')),
      h('div', { class: 'help' }, 'Add tokens used somewhere this server cannot see. They count in the totals below.'), list);
  }
  /** Screenshots of usage on other devices, kept on the server. */
  function picturesCard() {
    const list = h('div', { class: 'upics' }); const input = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, 'aria-label': 'Choose usage pictures' });
    const load = async () => { try { const { pictures } = await api('/code/usage/pictures'); clear(list).append(...(pictures.length ? pictures.map(row) : [h('div', { class: 'help' }, 'No pictures yet.')])); } catch (e) { clear(list).append(h('div', { class: 'err' }, e.message)); } };
    const row = (pic) => { const thumb = h('button', { type: 'button', class: 'upic-thumb', 'aria-label': 'View ' + pic.name, onclick: () => lightbox(pic.path) }, icon('image'));
      blobOf(pic.path).then((b) => thumb.replaceChildren(h('img', { src: b.url, alt: '' }))).catch(() => {});
      return h('div', { class: 'upic' }, thumb, h('div', { class: 'upic-text' }, h('div', { class: 'upic-name' }, pic.name), h('div', { class: 'muted s' }, `${fmtDate(new Date(pic.at).toISOString())} · ${bytes(pic.size)}`)),
        h('md-icon-button', { 'aria-label': 'Download ' + pic.name, title: 'Download', onclick: () => download(pic.path) }, icon('download')),
        h('md-icon-button', { 'aria-label': 'Delete ' + pic.name, title: 'Delete', onclick: async () => { if (!(await confirmDialog('Delete picture', `Delete ${pic.name}?`, 'Delete'))) return; await guarded(() => api('/code/usage/pictures/' + pic.id, { method: 'DELETE' })); load(); } }, icon('delete'))); };
    const add = async (files) => { for (const f of files) { try { await api('/code/usage/pictures?name=' + encodeURIComponent(f.name || 'picture'), { method: 'POST', raw: f }); } catch (e) { toast(`${f.name}: ${e.message}`, { error: true }); } } load(); };
    input.addEventListener('change', () => { add([...input.files]); input.value = ''; });
    const card = h('div', { class: 'card upics-card' }, h('h2', {}, icon('photo_library'), 'Usage pictures', h('span', { class: 'grow' }), h('md-text-button', { onclick: () => input.click() }, icon('upload'), 'Upload')),
      h('div', { class: 'help' }, 'Keep screenshots of usage on your other devices here. You can also drop or paste them.'), list, input);
    card.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types ?? [])].includes('Files')) { e.preventDefault(); card.classList.add('drop'); } });
    card.addEventListener('dragleave', () => card.classList.remove('drop'));
    card.addEventListener('drop', (e) => { card.classList.remove('drop'); if (e.dataTransfer?.files?.length) { e.preventDefault(); add([...e.dataTransfer.files]); } });
    const paste = (e) => { if (!card.isConnected) return document.removeEventListener('paste', paste); const files = [...(e.clipboardData?.files ?? [])]; if (files.length) { e.preventDefault(); add(files); } };
    document.addEventListener('paste', paste);
    load(); return card;
  }

  function usagePage(el, tm) {
    const planBox = h('div', {}, spinner('Reading plan usage')); const tokBox = h('div', {}, spinner());
    const loadPlan = async (force) => { clear(planBox).append(spinner('Reading plan usage')); try { const p = await api('/code/usage/plan' + (force ? '?force=1' : ''));
      clear(planBox).append(...(p.data ? [...p.data.sections.map((s) => h('div', { class: 'ubar' }, h('div', { class: 'field-row' }, h('div', { class: 't' }, s.label), h('div', { class: 'muted' }, s.percent + '% used' + (s.resets ? ' · resets ' + s.resets : ''))), h('div', { class: 'bar', role: 'progressbar', 'aria-valuenow': s.percent, 'aria-label': s.label }, h('div', { style: `width:${Math.min(100, s.percent)}%`, class: s.percent >= 90 ? 'hot' : '' })))),
        h('div', { class: 'help' }, `Read from Claude Code's /usage screen ${p.cached ? '(cached) ' : ''}at ${fmtDate(new Date(p.at).toISOString())}. Reading it costs nothing.`)] : [h('div', { class: 'err' }, p.error || 'Not available.')])); } catch (e) { clear(planBox).append(h('div', { class: 'err' }, e.message)); } };
    const scale = scaleCard();
    const loadTok = async () => { const u = await guarded(() => api('/code/usage?days=14')); if (!u || scale.el.matches(':focus-within')) return;   // (redrawing would shut the open drop-down)
      scale.update(u.total);
      const max = Math.max(1, ...u.days.map((d) => d.input + d.output + d.cacheWrite));
      const tot = (x) => `${kfmt(x.input + x.output)} in/out · ${kfmt(x.cacheRead + x.cacheWrite)} cached · ≈${usd(x.cost)}`;
      const table = (rows, label) => h('table', { class: 'utable' }, h('thead', {}, h('tr', {}, h('th', {}, label), h('th', {}, 'Tokens'), h('th', {}, 'Cached'), h('th', {}, 'Cost'))), h('tbody', {}, rows.length ? rows.map((r) => h('tr', {}, h('td', {}, r.key ?? r.title + ' · ' + r.project + (r.machine ? ' · ' + r.machine : '')), h('td', {}, kfmt(r.tokens ?? (r.input + r.output))), h('td', {}, r.tokens != null ? '' : kfmt(r.cacheRead + r.cacheWrite)), h('td', {}, usd(r.cost)))) : [h('tr', {}, h('td', { colspan: 4, class: 'muted' }, 'Nothing yet.'))]));
      clear(tokBox).append(h('div', { class: 'grid cols-3' }, ['Today', 'Last 7 days', 'All time'].map((l, i) => { const x = [u.today, u.week, u.total][i]; return h('div', { class: 'card ucard' }, h('div', { class: 'muted' }, l), h('div', { class: 'title-l' }, kfmt(x.input + x.output + x.cacheRead + x.cacheWrite) + ' tokens'), h('div', { class: 'muted s' }, tot(x))); })),
        h('div', { class: 'card' }, h('h2', {}, icon('bar_chart'), 'Last 14 days'), h('div', { class: 'chart', role: 'img', 'aria-label': 'Tokens per day' }, u.days.map((d) => h('div', { class: 'col', title: `${d.day}: ${kfmt(d.input + d.output + d.cacheWrite)} tokens (≈${usd(d.cost)})` }, h('div', { class: 'bar', style: `height:${Math.max(2, Math.round(((d.input + d.output + d.cacheWrite) / max) * 100))}%` }), h('div', { class: 'lbl' }, d.day.slice(8))))),
          h('div', { class: 'help' }, 'Counted from the conversation files of sessions run here, plus any other machine that reports in (each API message once), plus what you enter by hand, and saved in the database, so history is kept for all time. Cost is an estimate from list prices — a subscription is not billed per token.')),
        u.total.input + u.total.output + u.total.cacheRead + u.total.cacheWrite ? scale.el : '',
        h('div', { class: 'grid cols-2' }, h('div', { class: 'card' }, h('h2', {}, 'By project'), table(u.byProject, 'Project')), h('div', { class: 'card' }, h('h2', {}, 'By model'), table(u.byModel, 'Model'))),
        ...(u.byMachine && u.byMachine.length > 1 ? [h('div', { class: 'card' }, h('h2', {}, icon('computer'), 'By machine'), table(u.byMachine, 'Machine'), h('div', { class: 'help' }, 'Other computers report their own Claude Code usage with the small script in scripts/claude-usage-report.mjs (see docs/remote-usage.md). Plan limits above already count every device on your account.'))] : []),
        h('div', { class: 'card' }, h('h2', {}, 'Busiest sessions'), table(u.sessions, 'Session'))); };
    clear(el).append(h('div', { class: 'card high' }, h('h2', {}, h('md-icon-button', { class: 'code-back-narrow', 'aria-label': 'Back to projects', onclick: () => go('') }, icon('arrow_back')), icon('speed'), 'Plan limits', h('span', { class: 'grow' }), h('md-text-button', { onclick: () => loadPlan(true) }, icon('refresh'), 'Refresh')), planBox), manualCard(() => loadTok()), picturesCard(), tokBox);
    loadPlan(false); loadTok(); tm.push(setInterval(() => { if (!document.hidden) loadTok(); }, 20000));
  }

  // ---- a session: conversation, terminal, composer ----
  async function sessionPage(el, sid, projects, st, tm, ext = false) {
    const base = ext ? '/code/external/' + sid : '/code/sessions/' + sid;
    const info = await guarded(() => api(ext ? base + '/info' : '/code/sessions/' + sid)); if (!info) { go(''); return; }
    const { session: s, project: p } = ext ? { session: { title: info.title, aiTitle: '', permissionMode: 'started outside the app', model: '' }, project: { id: '', name: info.name, path: info.path } } : info; if (!ext) lsSet(LAST, p.id);
    let lastUsage = null; const ctxPct = (u) => Math.min(100, Math.round((u.context / (/1m/i.test(u.model || '') || u.context > 200000 ? 1e6 : 2e5)) * 100));
    let permSig = '', pendingCmd = null, title = s.aiTitle || s.title, running = false, scr = null, after = 0, view = 'chat', started = false, hidden = 0, stick = true;
    const msgs = h('div', { class: 'msgs code-msgs', role: 'log', 'aria-live': 'polite' }); const tools = new Map();
    const chipHost = h('div', { class: 'code-chips' }); const stateEl = h('span', {}); const infoEl = h('div', { class: 'muted s code-info' }); const titleEl = h('h2', { class: 'code-title' }, title);
    const permBox = h('div', {}); const termHost = h('div', { class: 'term-host', 'aria-label': 'Terminal' }); const termKeys = h('div', { class: 'term-keys' });
    const ta = h('textarea', { rows: 1, 'data-primary': '', placeholder: 'Message Claude Code…', title: 'Enter sends · Shift+Enter adds a line · / for commands', 'aria-label': 'Message' });
    // Claude Code's grey "prompt suggestion", read from its terminal: shown as the placeholder, Tab fills it in.
    const PLACEHOLDER = ta.placeholder; let suggestion = ''; const setSuggestion = (t) => { t = t || ''; if (t === suggestion) return; suggestion = t; ta.placeholder = t ? t + '   (Tab)' : PLACEHOLDER; };
    const KEY_D = 'code-draft:' + (ext ? 'x:' : '') + sid; try { ta.value = lsGet(KEY_D) || ''; } catch { /* none */ }
    const keepText = () => { if (ta.value) lsSet(KEY_D, ta.value); else try { localStorage.removeItem(KEY_D); } catch { /* ignore */ } };
    ta.addEventListener('input', () => { keepText(); draft.changed(); });
    const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 200) + 'px'; }; ta.addEventListener('input', grow); if (ta.value) requestAnimationFrame(grow); { let w = 0; new ResizeObserver(() => { if (ta.clientWidth !== w) { w = ta.clientWidth; grow(); } }).observe(ta); }   // (measuring an empty box before it is on screen made the first line jump)
    // Attachments: any file, uploaded as soon as it is picked/pasted/dropped; the message then carries @path for each.
    let files = []; const strip = h('div', { class: 'pics code-files', hidden: true }); const fin = h('input', { type: 'file', multiple: true, hidden: true, 'aria-label': 'Choose files' });
    const uploading = () => files.some((f) => !f.path && !f.error);
    const boxKey = (ext ? 'ext:' : 'code:') + sid; const waiting = held.get(boxKey) ?? new Set(); held.set(boxKey, waiting);
    const drawFiles = () => { strip.hidden = !files.length; sendBtn.disabled = uploading(); sendBtn.title = uploading() ? 'Uploading… one moment' : '';
      clear(strip).append(...files.map((f, n) => { const busy = !f.path && !f.error; const sz = bytes(f.size || 0);
        return h('div', { class: 'code-file' + (f.error ? ' bad' : busy ? ' busy' : ''), 'aria-busy': String(busy) },
          busy ? h('span', { class: 'code-file-wheel', role: 'status', 'aria-label': 'Uploading ' + f.name }, wheel('sm')) : icon(f.error ? 'error' : f.type.startsWith('image/') ? 'image' : 'description'),
          h('span', { class: 'fname' }, f.name), h('span', { class: 'muted s' }, f.error ? 'failed' : busy ? `uploading… ${Math.floor((f.progress || 0) * 100)}% of ${sz}` : f.size ? sz : ''),
          h('button', { type: 'button', 'aria-label': 'Remove ' + f.name, onclick: () => { files.splice(n, 1); waiting.delete(f); f.abort?.(); drawFiles(); draft.changed(); } }, icon('close'))); })); };
    const progress = (f) => { const el = strip.children[files.indexOf(f)]?.querySelector('.muted.s'); if (el) el.textContent = `uploading… ${Math.floor(f.progress * 100)}% of ${bytes(f.size)}`; };
    const addFiles = (list) => { for (const file of list) {
      if (files.length >= 10) { toast('At most 10 files per message.', { error: true }); break; }
      if (file.size > UPLOAD_MAX) { toast(`${file.name} is over 2 GB.`, { error: true }); continue; }
      const f = { name: file.name || 'file', type: file.type || '', size: file.size, path: '', error: false, progress: 0 }; files.push(f); waiting.add(f);
      const up = uploadFile(`${base}/upload?name=${encodeURIComponent(f.name)}`, file, (p) => { f.progress = p; composers.get(boxKey)?.progress(f); }); f.abort = up.abort;
      up.done.then((r) => { f.path = r.path; composers.get(boxKey)?.finished(f); })
        .catch((e) => { if (e.message === 'cancelled') return; f.error = true; waiting.delete(f); toast(`${f.name}: ${e.message}`, { error: true }); composers.get(boxKey)?.finished(f); });
    } drawFiles(); };
    fin.addEventListener('change', () => { addFiles([...fin.files]); fin.value = ''; });
    ta.addEventListener('paste', (e) => { const fs = [...(e.clipboardData?.files ?? [])]; if (fs.length) { e.preventDefault(); addFiles(fs); } });
    const attachBtn = h('md-icon-button', { 'aria-label': 'Attach files', title: 'Attach files (or paste / drop them)', onclick: () => fin.click() }, icon('add'));
    const dropHost = () => composer; setTimeout(() => { composer.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types ?? [])].includes('Files')) { e.preventDefault(); composer.classList.add('drop'); } }); composer.addEventListener('dragleave', () => composer.classList.remove('drop')); composer.addEventListener('drop', (e) => { composer.classList.remove('drop'); if (e.dataTransfer?.files?.length) { e.preventDefault(); addFiles([...e.dataTransfer.files]); } }); });
    const pics = { button: attachBtn, strip, input: fin };
    const sendBtn = h('md-filled-icon-button', { 'aria-label': 'Send', onclick: () => send() }, icon('arrow_upward'));
    const stopBtn = h('md-filled-tonal-icon-button', { 'aria-label': 'Stop Claude', title: 'Stop what Claude is doing (Esc)', hidden: true, onclick: async () => { await guarded(() => api(`${base}/${ext ? 'keys' : 'interrupt'}`, { method: 'POST', body: ext ? { keys: ['Escape'] } : {} })); poll(); } }, icon('stop'));
    const startBtn = h('md-filled-button', { onclick: async () => { await guarded(() => api(`/code/sessions/${sid}/start`, { method: 'POST', body: {} }), 'Starting…'); poll(); } }, icon('play_arrow'), 'Start session');
    let cmds = []; const cmdBox = h('div', { class: 'code-cmds', role: 'listbox', 'aria-label': 'Suggestions', id: 'codePick', hidden: true });
    api(`${base}/commands`).then((j) => { cmds = j.commands; }).catch(() => {});
    // One list above the message box for everything you can pick: "/" commands, "@" files, earlier prompts, permission mode, model, effort. Arrows move, Enter or Tab takes, Esc closes.
    // An item: { name, desc?, on? (the current choice), take(viaEnter) }
    let pick = null; const closePick = () => { pick = null; cmdBox.hidden = true; clear(cmdBox); ta.removeAttribute('aria-activedescendant'); };
    function openPick(kind, items, i = 0, title = '') {
      if (!items.length) { closePick(); return; } pick = { kind, items, i: Math.max(0, Math.min(i, items.length - 1)) }; cmdBox.hidden = false; cmdBox.dataset.kind = kind;
      clear(cmdBox).append(title ? h('div', { class: 'cc-ptitle' }, title) : '', ...items.map((it, n) => h('button', { type: 'button', role: 'option', id: 'pk' + n, tabindex: -1, 'data-cmd': it.name, onmousedown: (e) => e.preventDefault(), onmousemove: () => { if (pick && pick.i !== n) { pick.i = n; markPick(false); } }, onclick: () => it.take(false) }, h('b', {}, it.name), it.desc ? h('span', { class: 'muted' }, it.desc) : '', it.on ? icon('check') : ''))); markPick();
    }
    function markPick(scroll = true) { [...cmdBox.querySelectorAll('[role=option]')].forEach((b, n) => { b.setAttribute('aria-selected', String(n === pick.i)); if (n === pick.i) { ta.setAttribute('aria-activedescendant', b.id); if (scroll) b.scrollIntoView({ block: 'nearest' }); } }); }
    const setText = (v, at = v.length) => { ta.value = v; keepText(); grow(); ta.setSelectionRange(at, at); drawShell(); draft.changed(); };
    const slashItems = () => { const v = ta.value.toLowerCase(); if (!v.startsWith('/') || /\s/.test(v)) return []; const q = v.slice(1); const pre = cmds.filter((c) => c.name.toLowerCase().startsWith(v)); const rest = q ? cmds.filter((c) => !pre.includes(c) && c.name.toLowerCase().includes(q)) : [];
      return [...pre, ...rest].map((c) => ({ name: c.name, desc: c.description, take: (enter) => { closePick(); if (enter) { setText(c.name); send(); } else { setText(c.name + ' '); ta.focus(); } } })); };
    let fileSeq = 0;
    async function suggest() {
      if (ta.value.startsWith('/') && !/\s/.test(ta.value)) { fileSeq++; openPick('slash', slashItems()); return; }
      const at = ta.selectionStart; const m = /(?:^|\s)@([^\s@]*)$/.exec(ta.value.slice(0, at)); const mine = ++fileSeq;
      if (!m) { closePick(); return; }
      await new Promise((r) => setTimeout(r, 90)); if (mine !== fileSeq) return; let j; try { j = await api(`${base}/files?q=${encodeURIComponent(m[1])}`); } catch { return; } if (mine !== fileSeq) return;
      openPick('file', j.files.map((f) => ({ name: f, take: () => { const from = at - m[1].length; const dir = f.endsWith('/'); setText(ta.value.slice(0, from) + f + (dir ? '' : ' ') + ta.value.slice(at), from + f.length + (dir ? 0 : 1)); closePick(); ta.focus(); if (dir) suggest(); } })));
    }
    ta.addEventListener('input', () => { histAt = -1; armed = 0; helpEl.hidden = true; drawShell(); suggest(); }); ta.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== ta && !touch) closePick(); }, 150));
    // Earlier prompts (Up, Ctrl+R): what you sent in this folder from this browser, plus what this conversation shows.
    const KEY_HIST = 'code-hist:' + p.path; let hist = []; try { hist = JSON.parse(lsGet(KEY_HIST) || '[]'); } catch { /* none */ } let histAt = -1, histDraft = '', armed = 0;
    const remember = (t) => { if (!t || hist[0] === t) return; hist = [t, ...hist.filter((x) => x !== t)].slice(0, 100); lsSet(KEY_HIST, JSON.stringify(hist)); };
    const recall = (d) => { const n = histAt + d; if (n >= hist.length || n < -1) return; if (histAt < 0) histDraft = ta.value; histAt = n; setText(n < 0 ? histDraft : hist[n]); };
    const searchHist = () => { const q = ta.value.toLowerCase(); openPick('hist', hist.filter((x) => x.toLowerCase().includes(q)).slice(0, 40).map((x) => ({ name: x.split('\n')[0].slice(0, 200), take: () => { closePick(); setText(x); ta.focus(); } })), 0, 'Earlier prompts'); if (!pick) toast('No earlier prompts match.'); };
    // "!" at the start is shell mode: the command runs directly, without Claude
    const drawShell = () => { const sh = ta.value.startsWith('!'); composer.classList.toggle('shell', sh); hintEl.textContent = sh ? '! for shell mode' : armed ? 'Esc again to clear' : '? for shortcuts'; };
    // status line under the box, like Claude Code's: permission mode on the left; model, effort and context on the right
    const modeChip = h('button', { type: 'button', class: 'code-pill', title: 'Permission mode (Shift+Tab to cycle)', onclick: () => pickMode() }), modelChip = h('button', { type: 'button', class: 'cc-st', title: 'Model', onclick: () => pickModel() }), effortChip = h('button', { type: 'button', class: 'cc-st', title: 'Effort', onclick: () => pickEffort() }), ctxEl = h('span', { class: 'cc-st cc-ctx', hidden: true });
    const hintEl = h('button', { type: 'button', class: 'code-hint', onclick: () => { helpEl.hidden = !helpEl.hidden; } }, '? for shortcuts');
    const helpEl = h('div', { class: 'cc-help', hidden: true }, ...[['/', 'commands'], ['@', 'file paths'], ['!', 'shell mode'], ['Shift+Tab', 'cycle modes'], ['Esc', 'stop Claude'], ['Esc Esc', 'clear input, or rewind'], ['↑ ↓', 'earlier prompts'], ['Ctrl+R', 'search earlier prompts'], ['Ctrl+O', 'show or hide tool activity'], ['Ctrl+T', 'show or hide to-dos'], ['Shift+Enter', 'new line'], ['Tab', 'take the suggestion']].map(([k, d]) => h('div', {}, h('kbd', {}, k), ' ' + d)));
    const composer = h('div', { class: 'composer code-composer' }, strip, h('span', { class: 'cc-prompt-sign', 'aria-hidden': 'true' }), ta, h('div', { class: 'code-tools', onmousedown: (e) => e.preventDefault() }, pics.button, stopBtn, sendBtn));
    const statusBar = h('div', { class: 'cc-status', onmousedown: (e) => e.preventDefault() }, modeChip, hintEl, h('span', { class: 'grow' }), ext ? '' : modelChip, effortChip, ctxEl);
    const slash = async (cmd) => { if (await guarded(() => api(`${base}/send`, { method: 'POST', body: { text: cmd } }))) { poll(); setTimeout(poll, 700); } };
    const curMode = () => MODE_FROM_SCREEN(scr?.mode) || (ext ? '' : s.permissionMode) || '';
    function pickMode() {
      if (pick?.kind === 'mode') { closePick(); return; } if (ext) { key('BTab'); return; } const cur = curMode();
      const list = st.modes; openPick('mode', list.map((m) => ({ name: MODE_NAMES[m] || m, on: m === cur, take: async () => { closePick(); if (m !== cur && await guarded(() => api(`${base}/mode`, { method: 'POST', body: { mode: m } }))) s.permissionMode = m; poll(); } })), list.indexOf(cur), 'Permission mode'); if (!touch) ta.focus();
    }
    function pickModel() {
      if (pick?.kind === 'model') { closePick(); return; } const l = [['opus', 'Opus', 'Complex work and everyday tasks'], ['fable', 'Fable', 'The toughest challenges'], ['sonnet', 'Sonnet', 'Simpler tasks'], ['haiku', 'Haiku', 'Quick answers']];
      openPick('model', l.map(([v, n, d]) => ({ name: n, desc: d, on: s.model === v, take: async () => { closePick(); if (s.model !== v && await guarded(() => api(`${base}/model`, { method: 'POST', body: { model: v } }), 'Switching model…')) s.model = v; poll(); } })), l.findIndex((x) => x[0] === s.model), 'Model'); if (!touch) ta.focus();
    }
    function pickEffort() {
      if (pick?.kind === 'effort') { closePick(); return; } const l = ['low', 'medium', 'high', 'xhigh', 'max']; const cur = effortNow();
      openPick('effort', l.map((v, n) => ({ name: v, desc: n === 0 ? 'Fastest' : n === 4 ? 'Smartest, slowest' : '', on: v === cur, take: () => { closePick(); shownEffort = v; slash('/effort ' + v); drawStatus(); } })), l.indexOf(cur), 'Effort'); if (!touch) ta.focus();
    }
    let shownEffort = ''; const effortNow = () => scr?.effort || shownEffort || lastUsage?.meta?.effort || '';
    function drawStatus() {
      const m = curMode(); statusBar.dataset.mode = m; modeChip.textContent = MODE_LINE[m] || 'permissions'; modeChip.hidden = !m;
      modelChip.textContent = s.model || lastUsage?.model || 'default model'; const e = effortNow(); effortChip.hidden = !e; effortChip.textContent = e;
      const u = lastUsage; const pct = u ? ctxPct(u) : 0; ctxEl.hidden = pct < 60; ctxEl.textContent = `${100 - pct}% context left`; ctxEl.classList.toggle('hot', pct >= 85);
    }

    async function send(text) {
      text = (text ?? ta.value).trim(); if (!text && !files.length) return;
      if (files.some((f) => !f.path && !f.error)) { toast('Still uploading — one moment.', { error: true }); return; }
      const ok = files.filter((f) => f.path); if (!text && !ok.length) { files = []; drawFiles(); return; } sendBtn.disabled = true; const typed = text, sentFiles = files;
      // The box empties at once: what you type while this one is on its way is the next message. If sending fails, the text comes back.
      closePick(); setText(''); files = []; drawFiles(); draft.changed(); histAt = -1; armed = 0; drawShell(); stick = true;
      try {
        let full = text; for (const f of ok) full = `${full}${full ? '\n' : ''}@${f.path}`;
        if (!/^[\/!]/.test(full)) addSending(full);
        const res = await api(`${base}/send`, { method: 'POST', body: { text: full } }); if (res?.queued) poll(); if (/^\/clear\s*$/.test(full.trim())) { skipClearNote = true; addMsg({ t: 'note', id: 'clear-' + Date.now(), ts: '', text: 'Conversation cleared', kind: 'compact' }); }   // show the separator now, not only once the next message creates the new conversation file
        pendingCmd = full.startsWith('/') ? { cmd: full.split('\n')[0].trim(), at: Date.now() } : null; remember(typed); poll(); setTimeout(poll, 150); setTimeout(poll, 400); setTimeout(poll, 800);
      } catch (e) { sent(text); sending = sending.filter((x) => !x.key.startsWith(flat(text))); drawQueue(lastQ, lastTyped); toast(e.message, { error: true }); setText([typed, ta.value].filter(Boolean).join('\n')); files = [...sentFiles, ...files]; drawFiles(); draft.changed(); } finally { sendBtn.disabled = false; ta.focus({ preventScroll: true }); }
    }
    async function fetchUpload(im) { const bytes = Uint8Array.from(atob(im.data), (c) => c.charCodeAt(0)); return api(`/code/sessions/${sid}/upload?name=${encodeURIComponent(im.name)}`, { method: 'POST', raw: bytes }); }
    // The same unsent message on every device: see drafts.js.
    const draft = syncDraft({ key: (ext ? 'ext:' : 'code:') + sid, alive: () => ta.isConnected,
      read: () => ({ text: ta.value, files: files.filter((f) => f.path).map(({ path, name, type, size }) => ({ path, name, type, size })) }),
      apply: (d) => {
        const atEnd = ta.selectionStart >= ta.value.length, at = ta.selectionStart;
        if (ta.value !== d.text) { ta.value = d.text; keepText(); grow(); const to = atEnd ? d.text.length : Math.min(at, d.text.length); ta.setSelectionRange(to, to); drawShell(); closePick(); histAt = -1; }
        files = [...d.files.map((f) => ({ ...f, name: f.name || f.path.split('/').pop(), error: false })), ...files.filter((f) => !f.path)]; drawFiles();
      },
      stash: (t) => remember(t.trim()) });
    composers.set(boxKey, { progress: (f) => { if (ta.isConnected) progress(f); }, finished: (f) => {
      if (!ta.isConnected) return;   // the chat is closed: the file stays held until it is opened again
      if (f.path) waiting.delete(f); drawFiles(); draft.changed(); } });
    if (waiting.size) { files = [...waiting]; for (const f of files) if (f.path) waiting.delete(f); drawFiles(); draft.changed(); }
    ta.addEventListener('keydown', (e) => {
      if (e.isComposing) return; const eat = () => { e.preventDefault(); e.stopPropagation(); }; const plain = !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey;
      if (pick && plain) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { eat(); pick.i = (pick.i + (e.key === 'ArrowDown' ? 1 : -1) + pick.items.length) % pick.items.length; markPick(); return; }
        if (e.key === 'Enter' || e.key === 'Tab') { eat(); pick.items[pick.i].take(e.key === 'Enter'); return; }
        if (e.key === 'Escape') { eat(); closePick(); return; }
      }
      if (e.key === 'Tab' && e.shiftKey) { eat(); closePick(); key('BTab'); return; }
      if (e.key === 'Tab' && plain && !ta.value && suggestion) { eat(); setText(suggestion); return; }
      if (e.key === '?' && !ta.value && !e.ctrlKey && !e.metaKey) { eat(); helpEl.hidden = !helpEl.hidden; return; }
      if (e.key === 'Escape') { eat(); escape(); return; }
      if (e.key === 'ArrowUp' && plain && !ta.value.slice(0, ta.selectionStart).includes('\n') && hist.length) { eat(); recall(1); return; }
      if (e.key === 'ArrowDown' && plain && histAt >= 0 && !ta.value.slice(ta.selectionEnd).includes('\n')) { eat(); recall(-1); return; }
      if (e.key === 'Enter' && plain && ta.value[ta.selectionStart - 1] === '\\' && ta.selectionStart === ta.selectionEnd) { eat(); const at = ta.selectionStart; setText(ta.value.slice(0, at - 1) + '\n' + ta.value.slice(at), at); return; }   // "\" then Enter: a new line
      if (e.key === 'Enter' && !e.shiftKey) { eat(); send(); }
    });
    /** Esc, as in Claude Code: stops Claude; otherwise twice clears the box, or on an empty box opens /rewind. */
    let escAt = 0;
    function escape() {
      if (!helpEl.hidden) { helpEl.hidden = true; return; }
      if (scr?.state === 'working') { stopBtn.click(); return; }
      const twice = Date.now() - escAt < 900; escAt = twice ? 0 : Date.now();
      if (ta.value) { if (twice) { remember(ta.value.trim()); setText(''); } armed = twice ? 0 : 1; drawShell(); if (armed) setTimeout(() => { armed = 0; drawShell(); }, 900); } else if (twice && running) slash('/rewind');
    }
    let keyLine = Promise.resolve(); const press = (body, path = 'keys') => { keyLine = keyLine.then(() => guarded(() => api(`${base}/${path}`, { method: 'POST', body }))).then(() => { poll(); }); return keyLine; };   // one after the other, so fast typing keeps its order
    const key = (...keys) => press({ keys });
    const MENU_KEYS = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Enter: 'Enter', Tab: 'Tab', Escape: 'Escape', Backspace: 'BSpace' };
    // Keyboard: Enter answers whatever Claude is asking (the highlighted option / the dialog), "/" jumps to the message box.
    if (window.__codeKeys) document.removeEventListener('keydown', window.__codeKeys, true);
    window.__codeKeys = (e) => {
      if (!msgs.isConnected || e.isComposing || document.querySelector('md-dialog[open], md-menu[open]')) return;
      if (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && view === 'chat') { const fn = { o: () => onlyBtn.click(), t: () => { todosOpen = !todosOpen; lsSet('code-todos', todosOpen ? '1' : '0'); drawTodos(); }, r: document.activeElement === ta ? searchHist : null }[e.key.toLowerCase()]; if (fn) { e.preventDefault(); e.stopPropagation(); fn(); } return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.composedPath()[0]; const field = t?.tagName && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable || /^MD-(OUTLINED|FILLED)-(TEXT-FIELD|SELECT)$/.test(t.tagName));
      const onButton = !field && t?.closest?.('button, a, summary, md-text-button, md-filled-button, md-outlined-button, md-filled-tonal-button, md-icon-button, md-menu-item');
      // A Claude Code menu is open: keys go to it, exactly as in the terminal (letters too, for its search box)
      if (view === 'chat' && scr?.state === 'dialog' && !pick && (t === ta ? !ta.value : !field) && !(onButton && (e.key === 'Enter' || e.key === 'Tab' || e.key === ' '))) {
        const k = e.key === 'Tab' && e.shiftKey ? 'BTab' : MENU_KEYS[e.key];
        if (k) { e.preventDefault(); e.stopPropagation(); key(k); return; }
        if (e.key.length === 1) { e.preventDefault(); e.stopPropagation(); press({ data: e.key }, 'input'); return; }
      }
      if (view === 'chat' && scr?.state === 'permission' && !pick && (t === ta ? !ta.value : !field)) {
        const o = scr.permission.options.find((x) => x.key === e.key); if (o) { e.preventDefault(); e.stopPropagation(); permBox.querySelector(`[data-opt="${o.key}"]`)?.click(); return; }
        if (['ArrowUp', 'ArrowDown', 'Escape', ...(scr.permission.ask ? ['ArrowLeft', 'ArrowRight'] : [])].includes(e.key)) { e.preventDefault(); e.stopPropagation(); key(MENU_KEYS[e.key]); return; }
      }
      if (e.key === 'Escape' && !field && view === 'chat' && scr?.state === 'working') { e.preventDefault(); e.stopPropagation(); stopBtn.click(); return; }
      if (e.key === 'Enter' && !e.shiftKey) {
        if (scr?.state !== 'permission' && scr?.state !== 'dialog') return;
        if (field && t !== ta) return; if (t === ta && ta.value.trim()) return;      // typing a message: Enter sends it as usual
        if (!field && t?.closest?.('button, a, md-text-button, md-filled-button, md-outlined-button, md-filled-tonal-button, md-icon-button, md-menu-item')) return;   // a focused button handles its own Enter
        e.preventDefault(); e.stopPropagation(); key('Enter');
      } else if (e.key === '/' && !field) {
        if (view === 'term') return; const target = ta;
        e.preventDefault(); e.stopPropagation(); target.focus(); target.scrollIntoView?.({ block: 'nearest' });
      }
    };
    document.addEventListener('keydown', window.__codeKeys, true);

    // header
    const act = (label, ic, fn, cls = 'md-outlined-button') => h(cls, { onclick: fn, class: 'desk-only', 'aria-label': label, title: label }, icon(ic), h('span', { class: 'lbl' }, label));   // (the label is hidden on phones: icon only)
    const headBtns = h('div', { class: 'code-head-btns' });
    const MODE_NAMES = { manual: 'Manual — ask for everything', acceptEdits: 'Accept edits automatically', auto: 'Auto — Claude judges risk', plan: 'Plan only — no changes', dontAsk: "Don't ask", bypassPermissions: 'Bypass permissions (no prompts)' };
    const MODE_LINE = { manual: 'manual mode on', acceptEdits: 'accept edits on', auto: 'auto mode on', plan: 'plan mode on', dontAsk: "don't ask on", bypassPermissions: 'bypass permissions on' };   // the words Claude Code uses
    const MODE_FROM_SCREEN = (m) => { m = String(m || ''); return /accept edits/.test(m) ? 'acceptEdits' : /plan/.test(m) ? 'plan' : /auto/.test(m) ? 'auto' : /manual/.test(m) ? 'manual' : /bypass/.test(m) ? 'bypassPermissions' : /ask/.test(m) ? 'dontAsk' : ''; };
    function settingsDialog() {
      const cur = MODE_FROM_SCREEN(scr?.mode) || s.permissionMode || 'manual';
      const mode = h('md-outlined-select', { label: 'Permissions' }, ...st.modes.filter((m) => m !== 'bypassPermissions' || st.allowBypass).map((m) => h('md-select-option', { value: m, selected: m === cur || undefined }, h('div', { slot: 'headline' }, MODE_NAMES[m] || m))));
      const known = [['', 'Keep current'], ['sonnet', 'Sonnet'], ['opus', 'Opus'], ['fable', 'Fable'], ['haiku', 'Haiku']];
      const model = h('md-outlined-select', { label: 'Model' }, ...known.map(([v, l]) => h('md-select-option', { value: v, selected: v === '' || undefined }, h('div', { slot: 'headline' }, l + (v === '' && s.model ? ` (${s.model})` : '')))));
      const { close } = dialog({ title: 'Session settings', content: h('div', { class: 'form' }, mode, model, h('div', { class: 'help' }, 'Applied to the running session right away, the same way you would in the terminal (Shift+Tab for permissions, /model for the model). Claude must be idle (not waiting for an answer).')),
        actions: [h('md-text-button', { onclick: () => close() }, 'Cancel'), h('md-filled-button', { onclick: async () => {
          if (mode.value && mode.value !== cur) { const r = await guarded(() => api(`/code/sessions/${sid}/mode`, { method: 'POST', body: { mode: mode.value } }), 'Permissions changed'); if (!r) return; s.permissionMode = mode.value; }
          if (model.value) { const r = await guarded(() => api(`/code/sessions/${sid}/model`, { method: 'POST', body: { model: model.value } }), 'Switching model…'); if (!r) return; s.model = model.value; }
          close(); poll(); } }, 'Apply')] });
    }
    const phone = matchMedia('(max-width: 600px)'); phone.addEventListener?.('change', () => drawHead());
    const stopSession = async () => { if (await confirmDialog('Stop this session?', 'The tmux session ends. Start it again later and the conversation resumes.', 'Stop')) { await guarded(() => api(`/code/sessions/${sid}/stop`, { method: 'POST' }), 'Stopped'); poll(); } };
    const detailsBtn = () => act('Details', 'info', async () => { await usageInfo(); showDetails(); });
    const drawHead = () => { if (ext) { clear(headBtns).append(chip(running ? 'On this computer' : 'Ended'), detailsBtn()); return; } clear(headBtns).append(detailsBtn(), running ? act('Settings', 'tune', settingsDialog) : '', running ? act('Stop', 'stop', async () => { if (await confirmDialog('Stop this session?', 'The tmux session ends. Start it again later and the conversation resumes.', 'Stop')) { await guarded(() => api(`/code/sessions/${sid}/stop`, { method: 'POST' }), 'Stopped'); poll(); } }) : startBtn,
      h('md-icon-button', { id: 'sessMenu', 'aria-label': 'More' }, icon('more_horiz')));
      menu(headBtns.querySelector('#sessMenu'), [...(phone.matches && running ? [['Settings', settingsDialog], ['Stop session', stopSession]] : []), ['Restart', async () => { await guarded(() => api(`/code/sessions/${sid}/restart`, { method: 'POST' }), 'Restarted'); poll(); }], ['Resume another conversation', () => pastDialog(p)], ['Rename', () => renameDialog('Rename session', title, (n) => api('/code/sessions/' + sid, { method: 'PATCH', body: { title: n } }), () => { titleEl.textContent = title = ''; location.reload(); })],
        ['Delete session', async () => { if (await confirmDialog('Delete this session?', 'It is stopped and removed from the list. The conversation file stays on disk.', 'Delete')) { await guarded(() => api('/code/sessions/' + sid, { method: 'DELETE' }), 'Deleted'); go('p/' + p.id); } }]]); };
    // "Replies only": hides tool cards, thinking, slash commands and their output (remembered per session in this browser)
    let emptyReady = false;   // set once the chat's empty-state element exists
    const KEY_H = 'code-replies-only:' + sid; let only = lsGet(KEY_H) === '1';   // everything Claude does is shown, as in Claude Code, unless this session was switched to "Replies only"
    const onlyBtn = h('button', { class: 'code-only', type: 'button', title: 'Show only Claude\'s replies and your messages — hide tool calls, thinking and commands', onclick: () => { only = !only; lsSet(KEY_H, only ? '1' : '0'); drawOnly(); } });
    const drawOnly = () => { onlyBtn.setAttribute('aria-pressed', String(only)); clear(onlyBtn).append(icon(only ? 'visibility_off' : 'visibility'), h('span', { class: 'lbl' }, only ? 'Replies only' : 'All activity')); onlyBtn.setAttribute('aria-label', only ? 'Replies only (tap to show all activity)' : 'All activity (tap for replies only)'); msgs.classList.toggle('replies-only', only); fillUp(); if (emptyReady) updateEmpty(); if (stick) msgs.scrollTop = msgs.scrollHeight; };
    const seg = h('div', { class: 'seg' }); const drawSeg = () => clear(seg).append(...[['chat', 'Conversation'], ['diff', 'Changes'], ['term', 'Terminal']].map(([v, l]) => h('button', { 'aria-pressed': String(view === v), 'data-view': v, onclick: () => { view = v; drawSeg(); layout(); if (v === 'term') termShow(); else if (v === 'diff') loadChanges(); else { stick = true; jump.hidden = true; msgs.scrollTop = msgs.scrollHeight; requestAnimationFrame(() => { if (stick && view === 'chat') msgs.scrollTop = msgs.scrollHeight; }); } } }, l, v === 'diff' && changed?.files.length ? h('span', { class: 'cc-stat' }, h('span', { class: 'add' }, '+' + kfmt(changed.added)), h('span', { class: 'del' }, '−' + kfmt(changed.removed))) : ''))); let changed = null; drawSeg();
    const workEl = h('div', { class: 'code-working', role: 'status', hidden: true }, h('span', { class: 'cc-spark', 'aria-hidden': 'true' }), h('span', { class: 'wlabel' }, 'Working…'), h('button', { type: 'button', class: 'cc-int', onclick: () => stopBtn.click() }, 'esc to interrupt'));
    const jump = h('button', { type: 'button', class: 'code-jump', hidden: true, 'aria-label': 'Jump to latest', title: 'Jump to latest', onclick: () => { stick = true; msgs.scrollTo({ top: msgs.scrollHeight, behavior: 'smooth' }); } }, icon('keyboard_arrow_down'));
    const chatPane = h('div', { class: 'code-chat' }, h('div', { class: 'code-msgs-wrap' }, msgs, jump), workEl, permBox);
    const termPane = h('div', { class: 'code-term' }, termHost, termKeys);
    for (const [l, k] of [['Esc', 'Escape'], ['Tab', 'Tab'], ['⇧Tab', 'BTab'], ['↑', 'Up'], ['↓', 'Down'], ['←', 'Left'], ['→', 'Right'], ['Ctrl+C', 'C-c'], ['Enter', 'Enter']]) termKeys.append(h('md-outlined-button', { 'data-key': k, onclick: () => { termPress(k); } }, l));   // (phones have no Esc/arrow keys; hidden on devices with a real keyboard)
    // Uncommitted changes in the project (git), file by file
    const diffPane = h('div', { class: 'cc-changes', hidden: true }); let changesAt = 0, changesSig = '';
    async function loadChanges() {
      changesAt = Date.now(); let c; try { c = await api(`${base}/changes`); } catch (e) { if (view === 'diff' && !changed) clear(diffPane).append(h('div', { class: 'err' }, e.message)); return; }
      const sig = JSON.stringify(c); if (sig === changesSig) return; changesSig = sig; changed = c; drawSeg(); const openNow = new Set([...diffPane.querySelectorAll('details')].filter((d) => !d.open).map((d) => d.dataset.path)), top = diffPane.scrollTop;
      clear(diffPane).append(h('div', { class: 'cc-chead' }, !c.repo ? 'This folder is not a git repository, so changes are not tracked.' : c.files.length ? [h('b', {}, `${c.files.length + c.more} file${c.files.length + c.more === 1 ? '' : 's'} changed`), h('span', { class: 'cc-stat' }, h('span', { class: 'add' }, '+' + c.added), h('span', { class: 'del' }, '−' + c.removed)), c.branch ? h('span', { class: 'cc-dim' }, 'on ' + c.branch) : ''] : `No uncommitted changes${c.branch ? ' on ' + c.branch : ''}.`),
        ...c.files.map((f, n) => { const d = f.patch?.hunks.length ? diffRows(f.patch) : null; const shown = f.patch ? f.patch.hunks.reduce((k, x) => k + x.lines.filter((l) => l[0] !== ' ').length, 0) : 0;
          return h('details', { class: 'cc-file', 'data-path': f.path, open: n < 20 && !openNow.has(f.path) }, h('summary', {}, h('span', { class: 'cc-path' }, f.path), f.status !== 'modified' ? h('span', { class: 'cc-dim' }, f.status) : '', h('span', { class: 'cc-stat' }, f.added ? h('span', { class: 'add' }, '+' + f.added) : '', f.removed ? h('span', { class: 'del' }, '−' + f.removed) : '')), d ? d.pre : h('div', { class: 'cc-dim cc-nodiff' }, f.binary ? 'Not shown (binary, large, or nothing to compare)' : 'Empty file'), shown < f.added + f.removed ? h('div', { class: 'cc-more cc-nodiff' }, `… +${f.added + f.removed - shown} more changed lines`) : ''); }), c.more ? h('div', { class: 'cc-dim' }, `…and ${c.more} more files.`) : '');
      diffPane.scrollTop = top;
    }
    // Claude's to-do list, above the message box while anything on it is open
    const todoEl = h('div', { class: 'cc-todobox', hidden: true }); let todosOpen = lsGet('code-todos') !== '0', todoSig = '';
    function drawTodos() {
      const l = lastUsage?.meta?.todos || []; const n = (x) => l.filter((t) => t.status === x).length; const open = l.length - n('completed'); todoEl.hidden = !open || view !== 'chat' || !running; const sig = JSON.stringify([l, todosOpen]); if (sig === todoSig) return; todoSig = sig;
      clear(todoEl).append(h('button', { type: 'button', class: 'cc-todohead', 'aria-expanded': String(todosOpen), title: 'Ctrl+T', onclick: () => { todosOpen = !todosOpen; lsSet('code-todos', todosOpen ? '1' : '0'); drawTodos(); } }, h('b', {}, `${l.length} task${l.length === 1 ? '' : 's'}`), ` (${n('completed')} done, ${n('in_progress')} in progress, ${n('pending')} open)`, icon(todosOpen ? 'keyboard_arrow_down' : 'keyboard_arrow_up')), todosOpen ? todoList(l) : '');
    }
    const layout = () => { chatPane.hidden = view !== 'chat'; termPane.hidden = view !== 'term'; diffPane.hidden = view !== 'diff'; composer.hidden = statusBar.hidden = view !== 'chat' || !running; if (view !== 'chat' || !running) { closePick(); helpEl.hidden = true; } drawTodos(); startNote.hidden = running; if (view === 'term') requestAnimationFrame(() => termShow()); };
    let metaEl; const startNote = h('div', { class: 'card code-stopped' }, h('b', {}, 'This session is stopped.'), h('span', { class: 'muted' }, ' Start it to continue the conversation — everything said so far is kept.'));
    clear(el).append(h('div', { class: 'card high code-session-head' }, h('div', { class: 'code-ph' }, h('md-icon-button', { 'aria-label': 'Back to ' + p.name, onclick: () => go(ext ? '' : 'p/' + p.id) }, icon('arrow_back')), h('div', { style: 'flex:1 1 180px;min-width:0' }, titleEl, metaEl = h('div', { class: 'muted s code-meta' }, p.name)), h('div', { class: 'code-head-right' }, stateEl, chipHost, seg, onlyBtn, headBtns))),
      chatPane, diffPane, termPane, startNote, todoEl, cmdBox, composer, statusBar, helpEl, pics.input); drawHead(); layout(); drawOnly();

    // rendering the conversation
    const near = () => msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 80;
    // Messages change height after they are placed (images, content-visibility estimates, expanding tools): keep the bottom pinned while following.
    { const pin = () => { if (stick && view === 'chat' && !chatPane.hidden) msgs.scrollTop = msgs.scrollHeight; }; const ro = new ResizeObserver(pin); ro.observe(msgs); for (const c of msgs.children) ro.observe(c);
      new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) ro.observe(n); pin(); }).observe(msgs, { childList: true }); }
    // Follow the bottom only while the reader is AT the bottom. Any upward intent (wheel, touch drag, keys, or a scrollTop that went down) lets go at once, so a poll or resize can never drag you back; only reaching the real bottom (or Jump to latest) re-attaches.
    { let lastTop = msgs.scrollTop, touchY = 0; const atEnd = () => msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 6;
      const release = () => { stick = false; jump.hidden = atEnd(); };
      msgs.addEventListener('wheel', (e) => { if (e.deltaY < 0) release(); }, { passive: true });
      msgs.addEventListener('touchstart', (e) => { touchY = e.touches[0]?.clientY ?? 0; }, { passive: true });
      msgs.addEventListener('touchmove', (e) => { const y = e.touches[0]?.clientY ?? 0; if (y > touchY + 2) release(); touchY = y; }, { passive: true });
      msgs.addEventListener('keydown', (e) => { if (['ArrowUp', 'PageUp', 'Home'].includes(e.key)) release(); });
      msgs.addEventListener('scroll', () => { const t = msgs.scrollTop; if (t < lastTop - 2 && !atEnd()) stick = false; else if (atEnd()) stick = true; lastTop = t; jump.hidden = stick; }, { passive: true }); }
    const projPath = (p.path || '').replace(/\/$/, '');
    const rel = (f) => (projPath && String(f).startsWith(projPath + '/') ? String(f).slice(projPath.length + 1) : projPath.startsWith('/private/') && String(f).startsWith(projPath.slice(8) + '/') ? String(f).slice(projPath.length - 7) : String(f));   // (macOS: /var is /private/var)
    const abs = (f) => (String(f).startsWith('/') ? String(f) : projPath + '/' + String(f).replace(/^\.\//, ''));
    /** Previews under a tool call: the file it read or wrote, then files it names (its input and output). */
    const toolFiles = (b, result) => {
      const i = b.input || {}; const own = String(i.file_path || i.notebook_path || ''); const list = [];
      if (own && !result.isError && (b.name === 'Write' || b.name === 'Read' && new RegExp(`\\.(${MEDIA}|${DOCS})$`, 'i').test(own))) list.push(own);
      if (b.name === 'SendUserFile') list.push(...[i.files, i.file_path].flat().filter((f) => typeof f === 'string'));
      if (!['Bash', 'PowerShell', 'Read', 'Write', 'Edit', 'MultiEdit', 'Grep', 'Glob'].includes(b.name)) list.push(...found([ABS_MEDIA, REL], [JSON.stringify(i).replace(/\\n/g, ' ').slice(0, 1500)]));
      if (!['Grep', 'Glob', 'Edit', 'MultiEdit'].includes(b.name) && !(b.name === 'Read' && own)) list.push(...found([ABS_MEDIA], [String(result.text || '').slice(0, 4000)]));
      return fileRow(list.map(abs));
    };
    const toolCard = toolCards({ rel, files: toolFiles });
    const copy = async (text, btn) => { try { await navigator.clipboard.writeText(text); } catch { const t = h('textarea', {}); t.value = text; document.body.append(t); t.select(); try { document.execCommand('copy'); } catch { /* ignore */ } t.remove(); } const old = btn.firstChild; btn.replaceChildren(icon('check')); setTimeout(() => btn.replaceChildren(old), 1200); };
    /** Copy buttons: one on every code block, one on the whole reply (appears on hover). */
    function decorate(el, text) {
      for (const pre of el.querySelectorAll('pre')) { const b = h('button', { type: 'button', class: 'code-copy', 'aria-label': 'Copy code', title: 'Copy code' }, icon('content_copy')); b.onclick = () => copy(pre.innerText.replace(/\n$/, ''), b); pre.classList.add('has-copy'); pre.append(b); }
      const all = h('button', { type: 'button', class: 'code-copy-msg', 'aria-label': 'Copy reply', title: 'Copy reply' }, icon('content_copy')); all.onclick = () => copy(text, all); el.append(all);
    }
    function addMsg(m, into = msgs) {
      if (m.t === 'title') { if (into !== msgs) return; title = m.title; titleEl.textContent = title; return; }
      if (m.t === 'mode') return;
      if (m.t === 'user') { if (into === msgs) sent(m.text); if (into === msgs && started) remember(m.command === '!' ? '!' + m.text.slice(2) : m.text); return void into.append(h('div', { class: 'bubble me code-user' + (m.command === '!' ? ' sh' : m.command ? ' cmd' : '') }, m.command ? h('code', {}, m.command === '!' ? m.text.slice(2) : m.text) : userBody(m.text))); }
      if (m.t === 'note' && m.kind === 'output') { const last = into.lastElementChild; if (last?.classList.contains('code-cmdout')) last.remove(); pendingCmd = null; const all = m.text.split('\n'); const pre = h('pre', { class: 'cc-pre plain' }, all.slice(0, 14).join('\n')); const more = all.length > 14 ? h('button', { type: 'button', class: 'cc-more', onclick: () => { pre.textContent = m.text; more.remove(); } }, `… +${all.length - 14} lines`) : ''; return void into.append(h('div', { class: 'cc-elbow cc-out' }, h('div', { class: 'cc-body' }, pre, more))); }
      if (m.t === 'note' && m.kind === 'recap') return void into.append(h('div', { class: 'cc-recap' }, h('b', {}, 'Recap: '), m.text));
      if (m.t === 'note' && m.kind === 'compact') return void into.append(h('div', { class: 'code-compact', role: 'separator' }, h('span', { class: 'wave' }), h('span', { class: 'lbl' }, icon(/clear/i.test(m.text) ? 'cleaning_services' : 'compress'), m.text || 'Conversation compacted'), h('span', { class: 'wave' })));
      if (m.t === 'note') return void into.append(h('div', { class: 'code-note' }, m.text));
      if (m.t === 'assistant') for (const b of m.blocks) {
        if (b.type === 'text') { const el = h('div', { class: 'bubble bot code-bot' }, md(b.text)); decorate(el, b.text); const pr = fileRow(found([ABS, REL], [b.text]).map(abs)); if (pr) el.append(pr); into.append(el); }
        else if (b.type === 'thinking') into.append(h('details', { class: 'code-think' }, h('summary', {}, 'Thinking'), h('div', { class: 'muted' }, md(b.text))));
        else { const card = toolCard(b); tools.set(b.id, card); if (orphans.has(b.id)) { card.result(orphans.get(b.id)); orphans.delete(b.id); } into.append(card); }
      }
      if (m.t === 'result') { const card = tools.get(m.toolUseId); if (card) card.result(m); else orphans.set(m.toolUseId, m); }   // its tool call is further up: shown when that part is loaded
    }
    // messages still waiting for Claude to finish: dotted outline (like a scheduled iMessage) at the end of the chat until they go in
    const queueEl = h('div', { class: 'code-queue' }); let queueSig = '';
    // Your message is on screen the moment you press Send (or leaves the queue), and stays until the conversation file has it
    let sending = [], lastQ = [], lastTyped = []; const deleted = new Set();
    const flat = (t) => String(t).replace(/\s+/g, ' ').trim();
    // Claude can record a waiting message before the server takes it off the list, so remember what has arrived: it must not be shown a second time.
    let arrived = []; const since = new Map();   // since: when each waiting message was first seen
    const sent = (text) => { const key = flat(text); sending = sending.filter((x) => x.key !== key); arrived = [...arrived.slice(-20), { key, at: Date.now() }]; };
    const landed = (t) => { const i = arrived.findIndex((a) => a.key === flat(t) && a.at >= (since.get(t) ?? Infinity) - 5000); if (i < 0) return false; arrived.splice(i, 1); return true; };
    const addSending = (text) => { sending.push({ text, key: flat(text), at: Date.now() }); drawQueue(lastQ, lastTyped); };
    function drawQueue(q, typed = []) {
      for (const t of [...q, ...typed]) if (!since.has(t)) since.set(t, Date.now());
      for (const t of lastQ) if (!q.includes(t) && !typed.includes(t)) { if (!deleted.delete(t) && !landed(t)) sending.push({ text: t, key: flat(t), at: Date.now() }); since.delete(t); }   // it just went in
      // still on the list but already in the conversation above: show it once
      const up = (t) => arrived.some((a) => a.key === flat(t) && a.at >= since.get(t) - 1500);
      lastQ = q; lastTyped = typed; const waiting = new Set([...q, ...typed].map(flat)); sending = sending.filter((x) => !waiting.has(x.key) && Date.now() - x.at < 15000);
      const sig = [q.length, typed.length, ...q.map((t) => t + up(t)), ...typed.map((t) => t + up(t)), ...sending.map((x) => x.key)].join('\u0000'); if (sig === queueSig && queueEl.isConnected && msgs.lastElementChild === queueEl) return; queueSig = sig;
      clear(queueEl).append(...sending.map((x) => h('div', { class: 'bubble me code-user sending' }, userBody(x.text))), ...q.map((t, i) => up(t) ? '' : h('div', { class: 'bubble me code-user queued', title: 'Waiting for Claude to finish — it goes in automatically' }, userBody(t), h('div', { class: 'queued-note' }, icon('schedule'), 'Waiting', h('button', { type: 'button', class: 'queued-del', title: 'Delete — don\'t send this message', 'aria-label': 'Delete queued message', onclick: async () => { deleted.add(t); try { await api(`${base}/unqueue`, { method: 'POST', body: { index: i, text: t } }); } catch (e) { toast(e.message || 'Could not delete it', { error: true }); } poll(); } }, icon('delete'))))),
        // typed straight into Claude Code (the terminal): it holds these itself, so they can't be deleted from here
        ...typed.map((t) => up(t) ? '' : h('div', { class: 'bubble me code-user queued', title: 'Claude reads this at its next step' }, userBody(t), h('div', { class: 'queued-note' }, icon('schedule'), 'Waiting'))));
      msgs.append(queueEl); if (q.length + typed.length + sending.length && stick) msgs.scrollTop = msgs.scrollHeight;
    }
    /** An option that means "let me say it in words" (Type something, No and tell Claude what to do differently, Other…): a text box opens in the card; Send picks the option, types the words and presses Enter. */
    // A permission question, or one of Claude's own questions: possibly several steps (tabs), tick-all-that-apply, and a last "submit" page.
    function permCard(p) {
      const a = p.ask; const answer = (o, card) => { if ((a ? o.other : true) && FREE_TEXT.test(o.label)) typeAnswer(card, o); else key(...(a?.typing ? ['Up', o.key] : [o.key])); };   // (a number pressed while the cursor is in the text row would be typed into it)
      const steps = a && a.tabs.length > 1 ? h('div', { class: 'ask-tabs' }, ...a.tabs.map((t, i) => h('span', { class: 'ask-tab' + (i === a.current ? ' on' : ''), 'aria-current': i === a.current ? 'step' : undefined }, t.done ? '✔ ' : '', t.label)), h('span', { class: 'ask-tab' + (a.current === a.tabs.length ? ' on' : '') }, 'Submit')) : '';
      const options = p.options.map((o) => h('button', { type: 'button', class: 'cc-opt' + (o.selected && !a?.onSubmit ? ' on' : ''), 'data-opt': o.key, ...(a?.multi && o.checked !== undefined ? { role: 'checkbox', 'aria-checked': String(o.checked) } : {}), onclick: (ev) => answer(o, ev.currentTarget.closest('.code-perm')) },
        h('i', {}, o.key + '.'), h('span', {}, a?.multi ? h('span', { class: 'ask-box' + (o.checked ? ' on' : ''), 'aria-hidden': 'true' }) : '', ...optText(o.label), !a?.multi && o.checked ? ' ✔' : '', o.description ? h('small', { class: 'ask-desc' }, o.description) : '')));
      const submit = a?.submit ? h('md-filled-button', { class: 'ask-submit', onclick: async (ev) => { const b = ev.currentTarget; b.disabled = true; await guarded(() => api(`${base}/ask-submit`, { method: 'POST' })); b.disabled = false; poll(); } }, a.submit === 'Next' ? 'Next question' : 'Submit answer') : '';
      const back = a && a.tabs.length > 1 && a.current !== 0 ? h('button', { type: 'button', class: 'cc-opt esc', 'data-ask': 'back', onclick: () => key(...(a.typing ? ['Up', 'Left'] : ['Left'])) }, h('i', {}, '←'), h('span', {}, 'Previous question')) : '';
      return h('div', { class: 'card code-perm' + (a ? ' ask' : ''), role: 'alertdialog', 'aria-label': 'Claude is asking' }, steps, h('b', {}, p.question), p.detail ? h('pre', { class: 'code-pre' }, p.detail) : '', h('div', { class: 'code-perm-btns' }, ...options, submit, back, h('button', { type: 'button', class: 'cc-opt esc', onclick: () => key('Escape') }, h('i', {}, 'Esc'), h('span', {}, 'Cancel'))));
    }
    function typeAnswer(card, o) {
      const open = card.querySelector('.code-perm-type'); if (open) { open.querySelector('md-outlined-text-field')?.focus(); return; }
      const f = h('md-outlined-text-field', { label: o.label.replace(/\s*\((?:esc|shift\+tab)\)\s*$/i, '').replace(/[.…]+$/, ''), class: 'grow', maxlength: '500', 'data-primary': '' });
      const sendBtn = h('md-filled-button', {}, icon('send'), 'Send'); const row = h('div', { class: 'code-perm-type' }, f, h('div', { class: 'code-perm-btns' }, sendBtn, h('md-text-button', { onclick: () => row.remove() }, 'Close')));
      const send = async () => {
        const text = String(f.value || '').replace(/[\r\n]+/g, ' ').trim(); if (!text || sendBtn.disabled) return; sendBtn.disabled = true;
        try { if (!(scr?.permission?.ask?.typing && o.selected)) { if (!(await guarded(() => api(`${base}/keys`, { method: 'POST', body: { keys: [o.key] } })))) return; await new Promise((r) => setTimeout(r, 400)); }   // let Claude Code open its text row (unless the cursor is already in it)
          if (await guarded(() => api(`${base}/keys`, { method: 'POST', body: { text, keys: ['Enter'] } }))) row.remove(); } finally { sendBtn.disabled = false; poll(); }
      };
      sendBtn.addEventListener('click', send); f.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); send(); } });
      card.append(row); setTimeout(() => { row.scrollIntoView({ block: 'nearest' }); f.focus(); }, 60);
    }
    let wasState = '';
    function drawLive(l) {
      const wasRunning = running; running = l.running; scr = l.screen; setSuggestion(l.screen?.state === 'idle' ? l.screen.suggestion : ''); if (running && !wasRunning && view === 'chat' && !touch) setTimeout(() => ta.focus({ preventScroll: true }), 150); const sc = l.screen?.state || 'stopped';
      clear(stateEl).append(stateChip(sc, running)); if (running !== wasRunning || !headBtns.childElementCount) drawHead(); layout();   // not on every poll: redrawing rebuilds the ⋯ menu and closes it
      infoEl.title = infoEl.textContent = [scr?.working && '✻ ' + scr.working, scr?.mode, l.lastActivity && 'last activity ' + ago(l.lastActivity)].filter(Boolean).join(' · ');
      // permission question / dialog
      // Rebuild the question card only when what it says changes. Rebuilding on every poll threw away anything the owner had selected to copy.
      const sig = scr?.state === 'permission' ? 'p' + JSON.stringify(scr.permission) : scr?.state === 'dialog' || scr?.state === 'unknown' && l.dialogText ? 'd' + (scr.state === 'dialog' && scr.hint || l.dialogText || '') : '';
      if (sig !== permSig) { permSig = sig; clear(permBox);
      if (scr?.state === 'permission') permBox.append(permCard(scr.permission));
      else if (scr?.state === 'dialog' || scr?.state === 'unknown' && l.dialogText) permBox.append(h('div', { class: 'card code-dialog', role: 'dialog', 'aria-label': 'Claude Code' }, h('pre', { class: 'code-pre' }, scr.state === 'dialog' && scr.hint ? scr.hint : (l.dialogText || '').split('\n').filter((x) => x.trim()).slice(-24).join('\n')), h('div', { class: 'code-perm-btns' }, ...[['↑', 'Up'], ['↓', 'Down'], ['←', 'Left'], ['→', 'Right'], ['Enter', 'Enter'], ['Tab', 'Tab'], ['Esc', 'Escape']].map(([lb, k]) => h('md-outlined-button', { 'data-key': k, onclick: () => key(k) }, lb)), h('md-text-button', { onclick: () => seg.querySelector('[data-view=term]').click() }, 'Open in terminal')))); if (sig && stick) requestAnimationFrame(() => { msgs.scrollTop = msgs.scrollHeight; }); }
      ta.placeholder = scr?.state === 'dialog' ? (touch ? 'A menu is open: use the buttons above' : 'A menu is open: arrow keys, Enter and Esc work here') : suggestion ? suggestion + '   (Tab)' : PLACEHOLDER;
      composer.classList.toggle('busy', scr?.state === 'working'); stopBtn.hidden = scr?.state !== 'working';
      const working = running && scr?.state === 'working'; workEl.hidden = !working || view !== 'chat'; if (working) { workEl.querySelector('.wlabel').textContent = (scr.working || 'Working…').replace(/^✻\s*/, '').replace(/\s*·\s*(?:esc|ctrl\+c) to interrupt/i, ''); if (stick) msgs.scrollTop = msgs.scrollHeight; }
      { for (const x of msgs.querySelectorAll('.code-think.live')) x.classList.remove('live'); if (working) { const items = [...msgs.querySelectorAll('.bubble:not(.queued), .cc-tool, .code-think')]; const last = items.at(-1); if (last?.classList.contains('code-think')) last.classList.add('live'); } }   // the newest block is a thought and Claude is still working: shimmer it
      if (wasState === 'working' && scr?.state !== 'working' || Date.now() - changesAt > (view === 'diff' ? 4000 : 60000)) loadChanges(); wasState = scr?.state; drawStatus();
    }
    // One poll at a time (two overlapping polls both used the same offset and drew every new message twice) and each message is drawn once.
    let polling = false, again = false; const seen = new Set(), orphans = new Map(); let oldest = 0, loadingOld = false;
    const topNote = h('button', { class: 'code-older', type: 'button', hidden: true, onclick: () => loadOlder() }, icon('keyboard_arrow_up'), 'Load earlier messages');
    const loadingEl = spinner('Loading conversation'); msgs.prepend(topNote); msgs.append(loadingEl);
    async function loadOlder() {
      if (loadingOld || oldest <= 0) return; loadingOld = true; topNote.disabled = true;
      try { const r = await api(`${base}/history?before=${oldest}&limit=30`); const frag = document.createDocumentFragment(); for (const m of r.msgs) { if (m.t !== 'title' && m.t !== 'mode') { if (seen.has(m.id)) continue; seen.add(m.id); } addMsg(m, frag); }
        const prevH = msgs.scrollHeight, prevT = msgs.scrollTop; topNote.after(frag); msgs.scrollTop = prevT + (msgs.scrollHeight - prevH); oldest = r.start; topNote.hidden = oldest <= 0; fillUp(); updateEmpty(); }
      catch (e) { toast(e.message, { error: true }); } finally { loadingOld = false; topNote.disabled = false; }
    }
    function fillUp() { setTimeout(() => { if (oldest > 0 && !loadingOld && msgs.scrollHeight <= msgs.clientHeight + 60) loadOlder(); }, 60); }   // short history (e.g. replies only): keep loading until the box is full or there is no more
    msgs.addEventListener('scroll', () => { if (msgs.scrollTop < 160 && oldest > 0 && !loadingOld) loadOlder(); });
    function poll() { if (polling) { again = true; return Promise.resolve(); } polling = true; return pollOnce().finally(() => { polling = false; if (again) { again = false; poll(); } }); }
    // Never leave the chat looking blank (it reads as "stuck"): say so when there is nothing to show — no messages yet, a stopped session, or "Replies only" hiding everything.
    const emptyEl = h('div', { class: 'code-empty', role: 'status', hidden: true }); msgs.append(emptyEl); emptyReady = true;
    function updateEmpty() {
      if (!started || oldest > 0 || loadingEl.isConnected) { emptyEl.hidden = true; return; }   // still loading, or earlier messages are being fetched
      const skip = new Set([topNote, loadingEl, queueEl, emptyEl]); const kids = [...msgs.children].filter((n) => !skip.has(n));
      if (kids.some((n) => n.getClientRects().length && !n.classList.contains('code-note'))) { emptyEl.hidden = true; return; }
      const hiddenSome = only && kids.some((n) => !n.getClientRects().length && !n.classList.contains('code-note'));
      emptyEl.textContent = hiddenSome ? 'No replies to show. Tool calls and commands are hidden: switch to “All activity” to see them.'
        : 'No messages to display. This session is stopped: start it to begin.';
      emptyEl.classList.toggle('welcome', running && !hiddenSome); if (running && !hiddenSome) clear(emptyEl).append(h('div', { class: 'cc-hello' }, h('span', { class: 'cc-star', 'aria-hidden': 'true' }), h('span', {}, 'Welcome to ', h('b', {}, 'Claude Code'))), h('div', { class: 'cc-dim mono' }, p.path), h('ul', {}, h('li', {}, 'Ask Claude to build, fix or explain something in this folder'), h('li', {}, h('kbd', {}, '/'), ' for commands, ', h('kbd', {}, '@'), ' to mention a file, ', h('kbd', {}, '!'), ' to run a shell command'), h('li', {}, 'Run ', h('kbd', {}, '/init'), ' to write a CLAUDE.md with instructions for Claude')), ext ? '' : h('button', { type: 'button', class: 'cc-link', onclick: () => pastDialog(p) }, 'Resume an earlier conversation'));
      emptyEl.hidden = false; if (emptyEl !== msgs.lastElementChild) msgs.append(emptyEl);
    }
    let curFile = ''; let skipClearNote = false;
    async function pollOnce() {
      if (document.hidden) return;
      try {
        const l = await api((started ? `${base}/live?after=${after}` : `${base}/live?tail=40`) + (view === 'chat' ? '&fit=1' : '')); const first = !started;
        if (started && (l.next < after || (l.fileKey && curFile && l.fileKey !== curFile))) { { const lastReal = [...msgs.children].filter((n) => n !== queueEl && n !== emptyEl && n !== topNote && n !== loadingEl).pop(); if (!lastReal || !lastReal.classList.contains('code-compact')) addMsg({ t: 'note', id: 'clear-' + Date.now(), ts: '', text: 'Conversation cleared', kind: 'compact' }); } skipClearNote = true; topNote.hidden = true; tools.clear(); seen.clear(); orphans.clear(); oldest = 0; started = false; after = 0; again = true; if (stick) msgs.scrollTop = msgs.scrollHeight; usageInfo(); return; }   // the conversation file was replaced (e.g. /clear): start over
        curFile = l.fileKey || curFile; loadingEl.remove(); started = true; after = l.next || after; if (first) { oldest = l.start || 0; topNote.hidden = oldest <= 0; setTimeout(fillUp, 100); }
        let list = l.msgs.filter((m) => { if (skipClearNote && m.t === 'note' && m.kind === 'compact' && /clear/i.test(m.text)) { seen.add(m.id); return false; } if (m.t === 'title' || m.t === 'mode') return true; const k = m.id; if (seen.has(k)) return false; seen.add(k); return true; }); if (first && list.length > 300) { hidden = list.length - 300; list = list.slice(-300); msgs.append(h('div', { class: 'code-note' }, `${hidden} earlier messages are not shown here (they are in the terminal's scrollback and the conversation file).`)); }
        if (l.msgs.length) skipClearNote = false; for (const m of list) addMsg(m); if (list.length) usageSoon(); if (list.length && stick) msgs.scrollTop = msgs.scrollHeight;
        drawLive(l); drawQueue(l.queue || [], l.running ? l.typed || [] : []); updateEmpty();
        if (pendingCmd && l.screen?.state === 'idle' && Date.now() - pendingCmd.at > 900) { const c = pendingCmd; pendingCmd = null; try { const o = await api(`${base}/output?cmd=${encodeURIComponent(c.cmd)}`); if (o.text && !list.some((m) => m.t === 'note')) { msgs.append(h('pre', { class: 'code-pre code-cmdout' }, o.text)); if (stick) msgs.scrollTop = msgs.scrollHeight; } } catch { /* ignore */ } }
      } catch (e) { infoEl.textContent = e.message; }
    }
    // ---- the terminal view: a real terminal (xterm.js). Keystrokes go straight to the session; the screen is redrawn from tmux. ----
    let xt = null, fit = null, lastDraw = '', inFlight = false, outbox = '', sizeSig = '', refreshTimer = 0;
    const SGR_END = '\x1b[0m\x1b[K';
    const drawTerm = (j) => {
      if (!xt) return;
      if (!j.running) { const sig = 'stopped'; if (lastDraw !== sig) { xt.write('\x1b[2J\x1b[H\x1b[?25l(session stopped)'); lastDraw = sig; } return; }
      if (xt.cols !== j.cols || xt.rows !== j.rows) { if (ext) xt.resize(j.cols, j.rows); }   // a terminal started elsewhere keeps its own size
      const lines = j.text.replace(/\n$/, '').split('\n');
      const sig = j.text + '|' + j.cursorX + ',' + j.cursorY + ',' + j.cursorVisible; if (sig === lastDraw) return; lastDraw = sig;
      xt.write('\x1b[?25l\x1b[H' + lines.map((l) => l + SGR_END).join('\r\n') + '\x1b[J' + `\x1b[${j.cursorY + 1};${j.cursorX + 1}H` + (j.cursorVisible ? '\x1b[?25h' : ''));
    };
    async function pollTerm() { if (xt && !termHost.isConnected) { try { xt.dispose(); } catch { /* gone */ } xt = null; return; } if (view !== 'term' || document.hidden || !xt) return; try { drawTerm(await api(`${base}/term`)); } catch { /* retry */ } }
    const kick = (ms = 60) => { clearTimeout(refreshTimer); refreshTimer = setTimeout(pollTerm, ms); };
    async function flushInput() {
      if (inFlight || !outbox) return; inFlight = true;
      try { while (outbox) { const data = outbox; outbox = ''; await api(`${base}/input`, { method: 'POST', body: { data } }); } } catch (e) { toast(e.message || 'Could not send that', { error: true }); outbox = ''; } finally { inFlight = false; kick(); }
    }
    const termSend = (data) => { outbox += data; flushInput(); };
    const TERM_KEYS = { Escape: '\x1b', Tab: '\t', BTab: '\x1b[Z', Up: '\x1b[A', Down: '\x1b[B', Right: '\x1b[C', Left: '\x1b[D', 'C-c': '\x03', Enter: '\r' };
    const termPress = (k) => { termSend(TERM_KEYS[k] ?? ''); xt?.focus(); };
    const fitTerm = () => {
      if (!xt || ext || termPane.hidden) return; try { const d = fit.proposeDimensions(); if (!d || !isFinite(d.cols) || !isFinite(d.rows)) return; const cols = Math.max(20, d.cols - 1), rows = Math.max(5, d.rows); if (cols !== xt.cols || rows !== xt.rows) xt.resize(cols, rows); } catch { return; }   // one column of slack: the measured width can be a hair too generous, which clipped the last letters of long lines
      const sig = xt.cols + 'x' + xt.rows; if (sig === sizeSig || xt.cols < 20) return; sizeSig = sig;
      api(`${base}/resize`, { method: 'POST', body: { cols: xt.cols, rows: xt.rows } }).then(() => kick(120), () => {});
    };
    function termShow() { sizeSig = '';   // the chat view may have made the window taller for a long question

      if (!xt) {
        xt = new Terminal({ cursorBlink: true, fontSize: 13, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', scrollback: 0, convertEol: false, allowProposedApi: true, theme: { background: '#111111', foreground: '#dddddd' }, screenReaderMode: false });
        fit = new FitAddon(); xt.loadAddon(fit); xt.open(termHost);
        xt.onData(termSend);
        xt.attachCustomWheelEventHandler(() => false);   // the screen has no scrollback: without this xterm turns wheel scrolling into Up/Down keys, which moves the selection in Claude Code's menus
        new ResizeObserver(() => fitTerm()).observe(termHost);
      }
      fitTerm(); pollTerm(); xt.focus();
    }

    /** Everything Claude Code recorded about this session: where it runs, what it used, what it changed. */
    const hm = (sec) => (sec >= 3600 ? `${Math.floor(sec / 3600)}h ${Math.round((sec % 3600) / 60)}m` : sec >= 60 ? `${Math.floor(sec / 60)}m ${sec % 60}s` : `${sec}s`);
    function showDetails() {
      const u = lastUsage; if (!u) return; const mt = u.meta || {};
      const row = (k, v) => v === '' || v == null ? '' : h('div', { class: 'code-kv' }, h('span', { class: 'muted' }, k), h('span', {}, v));
      const tools = Object.entries(mt.tools || {}).sort((a, b) => b[1] - a[1]);
      const files = mt.filesChanged || [];
      dialog({ title: 'Session details', dismissable: true, content: h('div', { class: 'code-details' },
        row('Model', u.model), row('Effort', mt.effort), row('Branch', mt.branch), row('Folder', mt.cwd), row('Claude Code', mt.version && 'v' + mt.version), row('Started', mt.startedAt && fmtDate(mt.startedAt)),
        row('Turns', mt.turns ? `${mt.turns} · ${hm(mt.workSeconds)} of work` : ''), row('Compactions', mt.compactions || ''),
        row('Context', `${kfmt(u.context)} tokens`), row('Tokens', `${kfmt(u.input)} in · ${kfmt(u.output)} out · ${kfmt(u.cacheRead)} cache read · ${kfmt(u.cacheWrite)} cache write`), row('Replies', u.messages), row('Estimated cost', '≈' + usd(u.cost)),
        tools.length ? h('div', {}, h('div', { class: 'muted s code-kh' }, `${mt.toolCalls} tool calls`), h('div', { class: 'code-chips' }, tools.map(([n, c]) => h('span', { class: 'tag' }, `${n} ${c}`)))) : '',
        files.length ? h('div', {}, h('div', { class: 'muted s code-kh' }, `${files.length} file${files.length === 1 ? '' : 's'} changed`), h('div', { class: 'mono s code-files' }, files.map((f) => h('div', {}, f.startsWith((mt.cwd || '\0') + '/') ? f.slice(mt.cwd.length + 1) : f)))) : '') ,
        actions: [h('md-text-button', { onclick: (e) => e.target.closest('md-dialog').close() }, 'Close')] });
    }
    let usageAt = 0, usageTimer = 0; function usageSoon() { clearTimeout(usageTimer); const wait = 2500 - (Date.now() - usageAt); if (wait <= 0) usageInfo(); else usageTimer = setTimeout(usageInfo, wait); }
    async function usageInfo() { usageAt = Date.now(); try { const u = await api(`${base}/usage`); { const win = /1m/i.test(u.model || '') || u.context > 200000 ? 1e6 : 2e5; const pct = ctxPct(u); const C = 2 * Math.PI * 9;
        const ring = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); ring.setAttribute('viewBox', '0 0 24 24'); ring.setAttribute('class', 'ctx-ring ' + (pct >= 90 ? 'hot' : pct >= 70 ? 'warm' : ''));
        ring.innerHTML = `<circle cx="12" cy="12" r="9" class="trk"/><circle cx="12" cy="12" r="9" class="val" stroke-dasharray="${(C * pct / 100).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 12 12)"/>`;
        chipHost.style.cursor = 'pointer'; chipHost.onclick = showDetails; chipHost.replaceChildren(h('span', { class: 'ctx-meter', role: 'img', 'aria-label': `Context ${pct}% full` }, ring, h('span', {}, pct + '%')), h('span', { class: 'ctx-cost' }, '≈' + usd(u.cost))); lastUsage = u; drawStatus(); drawTodos(); metaEl.textContent = p.name + (u.meta?.branch ? ' · ' + u.meta.branch : ''); chipHost.title = `Context: ${kfmt(u.context)} of ${kfmt(win)} tokens (${pct}%)\n${kfmt(u.input + u.output)} in/out · ≈${usd(u.cost)}${u.meta?.branch ? '\nBranch ' + u.meta.branch : ''}\nClick for details`; } } catch { /* ignore */ } }
    
    await poll(); usageInfo(); setTimeout(() => { msgs.scrollTop = msgs.scrollHeight; }, 50);
    let beat = 0; tm.push(setInterval(() => { if (beat++ % 2 === 0 || scr?.state === 'working' || sending.length || lastQ.length) poll(); }, 400), setInterval(pollTerm, 400), setInterval(() => { if (!document.hidden) usageInfo(); }, 15000));
    if (running && !touch) setTimeout(() => ta.focus({ preventScroll: true }), 100);
  }
}
