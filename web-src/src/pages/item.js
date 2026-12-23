import { api, getToken } from '../api.js';
import { h, icon, clear, fmtDate, ago, toLocalInput, empty, dialog, confirmDialog, guarded, chip, menu, state, page, toast, spinner, loadFailed, debounce } from '../ui.js';
import { loadWorkflows } from './workflows.js';

const KIND = { ticket: ['confirmation_number', 'Ticket'], task: ['checklist', 'Task'], reminder: ['checklist', 'Task'] };
const EVENT = { created: 'Created', comment: null, stage: (d) => `Moved to ${d.to ?? 'a new stage'}`, updated: (d) => 'Edited ' + Object.keys(d.changes ?? d).filter((k) => k !== 'why').join(', '), completed: () => 'Marked done', dropped: () => 'Dropped', reopened: () => 'Reopened', linked: (d) => `Linked (${d.kind}) ${d.with ? '→ #' + d.with : '← #' + d.from} ${d.title ?? ''}`, file_added: (d) => `Attached ${d.name}`, file_removed: (d) => `Removed ${d.name}`, progress: (d) => `Progress ${d.progress ?? d.to}%` };
const eventLine = (e) => (e.type === 'comment' ? e.data?.body : typeof EVENT[e.type] === 'function' ? EVENT[e.type](e.data ?? {}) : EVENT[e.type] ?? e.type.replace(/_/g, ' '));
const size = (n) => (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(0) + ' KB' : (n / 1048576).toFixed(1) + ' MB');

/** Stage tracker: filled dots up to the current stage; click a stage to move there (click the current one to step back). */
function tracker(stages, idx, onPick, note) {
  const box = h('div', { class: 'track' });
  stages.forEach((s, i) => {
    const reached = idx >= 0 && i <= idx, cur = i === idx;
    if (i) box.append(h('div', { class: 'bridge' + (reached ? ' filled' : '') }));
    box.append(h('div', { class: 'step' + (reached ? ' reached' : '') + (cur ? ' current' : '') }, h('button', { class: 'dot', type: 'button', title: 'Move to ' + s.label, 'aria-label': 'Move to ' + s.label, onclick: () => onPick(cur && i ? stages[i - 1].id : s.id) }, reached ? icon('check') : ''), h('span', {}, s.label)));
  });
  return h('div', {}, box, note && h('p', { class: 'muted s' }, note));
}

async function fetchBlob(url) { const r = await fetch(url, { headers: { authorization: 'Bearer ' + getToken() } }); if (!r.ok) throw new Error('Could not download the file'); return r.blob(); }

export default async function item(view, { nav }) {
  const ref = decodeURIComponent((location.hash.match(/^#\/item\/([^/?]+)/) || [])[1] || '');
  let d, workflows = [], promote = '';
  // What you typed but have not saved. The page is redrawn after every action (a comment, a stage, a file), and this is what keeps the redraw from throwing it away.
  const drafts = new Map(); const NOTE = h('span', { class: 'muted s', role: 'status' });
  const showDirty = () => { NOTE.textContent = [...drafts.keys()].some((k) => k !== 'comment') ? 'Unsaved changes' : ''; };
  const keep = (el, key, saved, read = () => el.value) => {
    const on = () => { const v = read(); if (v === saved) drafts.delete(key); else drafts.set(key, v); showDirty(); };
    el.addEventListener('input', on); el.addEventListener('change', on); return el;
  };
  const cur = (key, saved) => (drafts.has(key) ? drafts.get(key) : saved);
  const body = h('div', { class: 'item-page' });
  const back = () => { if (history.length > 1 && document.referrer !== undefined) history.back(); else nav('items'); };
  clear(view).append(body);
  const load = async () => {
    const [j, w] = await Promise.all([api('/items/' + encodeURIComponent(ref)), loadWorkflows()]);
    d = j; workflows = w.pipelines; promote = w.promote; draw();
  };
  const act = async (fn, msg) => { const r = await guarded(fn, msg); if (r) await guarded(load); return r; };
  const wfOf = (id) => workflows.find((w) => w.id === id);

  function draw() {
    const it = d.item, wf = d.workflow, open = it.state === 'open';
    const text = (key, saved, props) => keep(h('md-outlined-text-field', { ...props, value: cur(key, saved) }), key, saved);
    const pick = (key, saved, props, opts) => keep(h('md-outlined-select', props, opts.map(([v, l]) => h('md-select-option', { value: v, selected: cur(key, saved) === v }, h('div', { slot: 'headline' }, l)))), key, saved);
    const [ic, kindLabel] = KIND[it.kind] ?? KIND.task;
    const title = text('title', it.title, { label: 'Title', class: 'grow big' });
    const detail = text('detail', it.detail, { label: 'Details', type: 'textarea', rows: 4 });
    const due = text('dueAt', toLocalInput(it.dueAt), { label: 'Due', type: 'datetime-local', 'supporting-text': `Time zone: ${state.tz}` });
    const prio = pick('priority', it.priority, { label: 'Priority' }, ['low', 'normal', 'high', 'urgent'].map((p) => [p, p]));
    const assignee = text('assignee', it.assignee, { label: 'Assigned to' });
    const requester = text('requester', it.requester, { label: 'Requested by' });
    const category = text('category', it.category, { label: 'Category' });
    const tags = text('tags', it.tags.join(', '), { label: 'Tags', 'supporting-text': 'Separate with commas' });
    const fieldInputs = (wf?.fields ?? []).map((f) => {
      const v = it.fields[f.id], key = 'field:' + f.id;
      if (f.type === 'checkbox') { const sw = h('md-switch', { selected: cur(key, !!v), 'aria-label': f.label }); keep(sw, key, !!v, () => sw.selected); return { f, el: h('label', { class: 'switch-row' }, h('span', {}, f.label), sw), get: () => sw.selected }; }
      if (f.type === 'select') { const s = pick(key, v ?? '', { label: f.label }, [['', '—'], ...f.options.map((o) => [o, o])]); return { f, el: s, get: () => s.value || null }; }
      const t = text(key, String(v ?? ''), { label: f.label, type: f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text' });
      return { f, el: t, get: () => (t.value === '' ? null : t.value) };
    });
    const save = async () => {
      if (!title.value.trim()) { title.focus(); return; }
      // Only what you changed is sent, so saving never puts back an old value over something the assistant updated meanwhile.
      const all = { title: title.value, detail: detail.value, priority: prio.value, assignee: assignee.value, requester: requester.value, category: category.value, tags: tags.value.split(',').map((x) => x.trim()).filter(Boolean), dueAt: due.value || null };
      const patch = Object.fromEntries(Object.entries(all).filter(([k]) => drafts.has(k))); const changed = fieldInputs.filter((x) => drafts.has('field:' + x.f.id));
      if (changed.length) patch.fields = Object.fromEntries(changed.map((x) => [x.f.id, x.get()]));
      if (!Object.keys(patch).length) return;
      const sent = [...drafts].filter(([k]) => k !== 'comment');
      await act(async () => { const r = await api('/items/' + it.id, { method: 'PATCH', body: patch }); for (const [k, v] of sent) if (drafts.get(k) === v) drafts.delete(k); return r; }, 'Saved');
    };
    // ---- stage / workflow ----
    const stageBlock = (() => {
      if (it.kind === 'ticket' && wf) {
        const idx = wf.stages.findIndex((s) => s.id === it.stageId);
        const wsel = h('md-outlined-select', { label: 'Workflow', class: 'wf-pick' }, workflows.map((w) => h('md-select-option', { value: w.id, selected: w.id === wf.id }, h('div', { slot: 'headline' }, w.name))));
        wsel.addEventListener('change', async () => { if (wsel.value === wf.id) return; const target = wfOf(wsel.value); if (await confirmDialog('Change workflow?', `Move this ticket to “${target.name}”, starting at “${target.stages[0].label}”.`, 'Change')) act(() => api(`/items/${it.id}/stage`, { method: 'POST', body: { stageId: target.stages[0].id, pipelineId: target.id } }), 'Workflow changed'); else wsel.value = wf.id; });
        return h('section', { class: 'card' }, h('div', { class: 'sec-head' }, h('h2', {}, icon('timeline'), 'Stage'), workflows.length > 1 && wsel), tracker(wf.stages, idx, (stageId) => act(() => api(`/items/${it.id}/stage`, { method: 'POST', body: { stageId } }), 'Moved')));
      }
      const w = wfOf(promote) ?? workflows[0];
      return w && open && h('section', { class: 'card' }, h('div', { class: 'sec-head' }, h('h2', {}, icon('timeline'), 'Track it')), tracker(w.stages, -1, (stageId) => act(() => api(`/items/${it.id}/stage`, { method: 'POST', body: { stageId, pipelineId: w.id } }), 'Now a ticket'), 'Pick a stage and this task becomes a ticket.'));
    })();
    // ---- progress ----
    const pct = h('span', { class: 'pct' }, it.progress + '%');
    const slider = h('input', { type: 'range', min: 0, max: 100, step: 5, value: it.progress, class: 'prog', 'aria-label': 'Percent done', disabled: !open });
    slider.addEventListener('input', () => { pct.textContent = slider.value + '%'; slider.style.setProperty('--v', slider.value + '%'); });
    slider.addEventListener('change', () => act(() => api('/items/' + it.id, { method: 'PATCH', body: { progress: Number(slider.value) } }), it.kind === 'task' && +slider.value > 0 && +slider.value < 100 ? 'Now a ticket' : 'Progress saved'));
    slider.style.setProperty('--v', it.progress + '%');
    // ---- comments / history ----
    const comment = text('comment', '', { label: 'Add a comment', type: 'textarea', rows: 2 });
    const send = async () => { if (!comment.value.trim() || sendBtn.disabled) return; sendBtn.disabled = true; await act(async () => { const r = await api(`/items/${it.id}/comments`, { method: 'POST', body: { body: comment.value } }); drafts.delete('comment'); return r; }); sendBtn.disabled = false; };
    const sendBtn = h('md-filled-tonal-button', { onclick: send }, 'Comment');
    // ---- links ----
    const addLink = () => {
      let findSeq = 0; const q = h('md-outlined-text-field', { label: 'Find an item by title or number', 'data-primary': '' }), kind = h('md-outlined-select', { label: 'Relationship' }, [['related', 'Related to'], ['blocks', 'Blocks'], ['duplicates', 'Duplicates'], ['parent', 'Part of']].map(([v, l], i) => h('md-select-option', { value: v, selected: !i }, h('div', { slot: 'headline' }, l))));
      const res = h('div', { class: 'list' });
      const find = async () => { const my = ++findSeq; const j = await guarded(() => api('/items?state=all&limit=15&q=' + encodeURIComponent(q.value))); if (!j || my !== findSeq) return; clear(res).append(...j.items.filter((x) => x.id !== it.id).map((x) => h('div', { class: 'row', onclick: async () => { if (await guarded(() => api(`/items/${it.id}/links`, { method: 'POST', body: { otherId: x.id, kind: kind.value } }), 'Linked')) { dlg.close(); guarded(load); } } }, h('div', { class: 'lead' }, icon(KIND[x.kind]?.[0] ?? 'checklist')), h('div', {}, h('div', { class: 't' }, `#${x.number} ${x.title}`), h('div', { class: 's' }, chip(x.state)))))); };
      q.addEventListener('input', debounce(find, 200));
      const dlg = dialog({ title: 'Link an item', content: h('div', { class: 'form' }, kind, q, res), actions: [h('md-text-button', { onclick: () => dlg.close() }, 'Cancel')] }); find(); setTimeout(() => q.focus(), 100);
    };
    const linksBlock = h('section', { class: 'card' }, h('div', { class: 'sec-head' }, h('h2', {}, icon('link'), 'Linked items'), h('md-text-button', { onclick: addLink }, icon('add'), 'Link')),
      d.links.length ? h('div', { class: 'list' }, d.links.map((l) => h('div', { class: 'row', onclick: () => { location.hash = '#/item/' + l.item.id; } }, h('div', { class: 'lead' }, icon('link')), h('div', {}, h('div', { class: 't' }, `#${l.item.number} ${l.item.title}`), h('div', { class: 's' }, chip(({ related: 'related to', blocks: l.direction === 'out' ? 'blocks' : 'blocked by', duplicates: 'duplicates', parent: l.direction === 'out' ? 'part of' : 'has part' })[l.kind] ?? l.kind), chip(l.item.state))),
        h('div', { class: 'acts' }, h('md-icon-button', { 'aria-label': 'Remove link', onclick: (e) => { e.stopPropagation(); const [a, b] = l.direction === 'out' ? [it.id, l.item.id] : [l.item.id, it.id]; act(() => api(`/items/${a}/links`, { method: 'DELETE', body: { otherId: b, kind: l.kind } }), 'Unlinked'); } }, icon('close')))))) : h('p', { class: 'muted s' }, 'Nothing linked.'));
    // ---- files ----
    const picker = h('input', { type: 'file', multiple: true, hidden: true });
    picker.addEventListener('change', async () => {
      for (const f of picker.files) { if (f.size > 25 * 1048576) { toast(f.name + ' is over 25 MB', { error: true }); continue; } await guarded(async () => { const r = await fetch(`/items/${it.id}/files?name=${encodeURIComponent(f.name)}`, { method: 'POST', headers: { authorization: 'Bearer ' + getToken(), 'content-type': f.type || 'application/octet-stream' }, body: f }); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Upload failed'); }, 'Attached ' + f.name); }
      picker.value = ''; guarded(load);
    });
    const open_ = async (f) => { const url = URL.createObjectURL(await fetchBlob(`/items/${it.id}/files/${f.id}`)); if (/^image\/(?!svg)|pdf$|^text\/plain$/.test(f.mime)) window.open(url, '_blank', 'noopener'); else { const a = h('a', { href: url, download: f.name }); document.body.append(a); a.click(); a.remove(); } setTimeout(() => URL.revokeObjectURL(url), 60000); };
    const filesBlock = h('section', { class: 'card' }, h('div', { class: 'sec-head' }, h('h2', {}, icon('attach_file'), 'Attachments'), h('md-text-button', { onclick: () => picker.click() }, icon('add'), 'Attach'), picker),
      d.files.length ? h('div', { class: 'list' }, d.files.map((f) => h('div', { class: 'row', onclick: () => guarded(() => open_(f)) }, h('div', { class: 'lead' }, icon(f.mime.startsWith('image/') ? 'image' : 'description')), h('div', {}, h('div', { class: 't' }, f.name), h('div', { class: 's' }, size(f.size) + ' · ' + ago(f.at))),
        h('div', { class: 'acts' }, h('md-icon-button', { 'aria-label': 'Remove attachment', onclick: async (e) => { e.stopPropagation(); if (await confirmDialog('Remove this attachment?', f.name, 'Remove')) act(() => api(`/items/${it.id}/files/${f.id}`, { method: 'DELETE' }), 'Removed'); } }, icon('delete')))))) : h('p', { class: 'muted s' }, 'No files attached.'));
    // ---- header actions ----
    const more = h('md-icon-button', { 'aria-label': 'More actions' }, icon('more_vert'));
    const entries = [open ? { label: 'Mark done', icon: 'check', onclick: () => act(() => api(`/items/${it.id}/complete`, { method: 'POST' }), 'Done') } : { label: 'Reopen', icon: 'undo', onclick: () => act(() => api(`/items/${it.id}/reopen`, { method: 'POST' }), 'Reopened') },
      open && { label: 'Drop', icon: 'block', onclick: async () => { if (await confirmDialog('Drop this item?', it.title, 'Drop')) act(() => api(`/items/${it.id}/drop`, { method: 'POST' }), 'Dropped'); } },
      { label: 'Delete forever', icon: 'delete', onclick: async () => { if (await confirmDialog('Delete forever?', `“${it.title}” and its history and attachments will be gone.`, 'Delete')) if (await guarded(() => api('/items/' + it.id, { method: 'DELETE' }), 'Deleted')) { drafts.clear(); nav('items'); } } }].filter(Boolean);
    const overdue = open && it.dueAt && new Date(it.dueAt) < Date.now();
    clear(body).append(
      h('div', { class: 'item-head' }, h('md-icon-button', { 'aria-label': 'Back', onclick: back }, icon('arrow_back')),
        h('div', { class: 'grow' }, h('div', { class: 'label' }, `${kindLabel} #${it.number}`), h('div', { class: 's' }, chip(open ? (it.stageLabel || 'Open') : it.state === 'done' ? 'Done' : 'Dropped', open ? '' : 'ok'), overdue && chip('overdue', 'bad'), it.backend === 'canopy' && chip('Canopy'), h('span', { class: 'muted' }, ` created ${ago(it.createdAt)}${it.closedAt ? ' · closed ' + ago(it.closedAt) : ''}`))),
        open && h('md-filled-tonal-button', { onclick: () => act(() => api(`/items/${it.id}/complete`, { method: 'POST' }), 'Done') }, icon('check'), 'Done'), more, menu(more, entries)),
      stageBlock,
      h('section', { class: 'card' }, h('div', { class: 'sec-head' }, h('h2', {}, icon(ic), 'Details'), NOTE, h('md-filled-button', { onclick: save }, 'Save')),
        h('div', { class: 'form' }, title, detail, h('div', { class: 'two' }, due, prio), h('div', { class: 'two' }, assignee, requester), h('div', { class: 'two' }, category, tags),
          fieldInputs.length > 0 && h('div', { class: 'label' }, wf.name + ' fields'), ...fieldInputs.map((x) => x.el))),
      h('section', { class: 'card' }, h('div', { class: 'sec-head' }, h('h2', {}, icon('percent'), 'Progress'), pct), slider,
        h('p', { class: 'muted s' }, it.kind === 'task' ? 'Partly done? Set a percentage and this task becomes a ticket. 100% finishes it.' : 'Tracks how far along it is. A ticket is closed by moving it to the last stage.')),
      linksBlock, filesBlock,
      h('section', { class: 'card' }, h('div', { class: 'sec-head' }, h('h2', {}, icon('forum'), 'Comments & history')), comment, h('div', {}, sendBtn),
        h('div', { class: 'timeline' }, d.events.slice().reverse().map((e) => h('div', {}, h('div', { class: 't' + (e.type === 'comment' ? ' comment' : '') }, eventLine(e)), h('div', { class: 'muted' }, `${e.actor} · ${fmtDate(e.at)}`), e.data?.why && h('div', { class: 's muted' }, e.data.why))))));
    showDirty(); page.guard = () => drafts.size > 0;
  }
  try { await load(); } catch (e) { clear(body).append(h('div', { class: 'card' }, h('h2', {}, 'Not found'), h('p', { class: 'muted' }, e.message), h('md-filled-tonal-button', { onclick: () => nav('items') }, 'Back to items'))); }
}
