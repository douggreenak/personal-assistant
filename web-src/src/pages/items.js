import { api } from '../api.js';
import { workflowsDialog } from './workflows.js';
import { h, icon, clear, fmtDate, ago, toLocalInput, empty, dialog, confirmDialog, guarded, chip, menu, debounce, state, page, rel, download, toast, fab, loadFailed, spinner, redraw } from '../ui.js';

const KIND_ICON = { ticket: 'confirmation_number', reminder: 'checklist', task: 'checklist' };
const KIND_LABEL = { ticket: 'Ticket', reminder: 'Task', task: 'Task' };
export const openItem = (it) => { location.hash = '#/item/' + it.id; };   // clicking anything that is an item goes to its page

export function itemMeta(it) {
  const overdue = it.state === 'open' && it.dueAt && new Date(it.dueAt) < Date.now();
  return [h('span', { class: 'num' }, '#' + it.number), chip(KIND_LABEL[it.kind]), it.stageLabel && chip(it.stageLabel, 'ok'), it.progress > 0 && it.progress < 100 && h('span', { class: 'mini-prog', title: it.progress + '% done' }, h('i', { style: `width:${it.progress}%` })), it.assignee && h('span', { class: 'tag' }, icon('person'), it.assignee), ...(it.tags ?? []).map((t) => h('span', { class: 'tag tagname' }, '#' + t)), it.priority !== 'normal' && chip(it.priority, it.priority === 'urgent' || it.priority === 'high' ? 'bad' : ''),
    it.dueAt && h('span', { class: 'due' + (overdue ? ' tag bad' : ''), title: fmtDate(it.dueAt) }, icon('schedule'), (overdue ? 'overdue · ' : 'due ') + rel(it.dueAt) + ' · ' + fmtDate(it.dueAt, { month: 'short', day: 'numeric', ...(Math.abs(new Date(it.dueAt) - Date.now()) > 300 * 864e5 && { year: 'numeric' }), hour: 'numeric', minute: '2-digit' })),
    it.snoozeUntil && new Date(it.snoozeUntil) > Date.now() && h('span', { class: 'tag warn' }, icon('snooze'), 'until ' + fmtDate(it.snoozeUntil)),
    it.nagCount > 0 && it.state === 'open' && h('span', { class: 'tag warn' }, `nagged ${it.nagCount}×`),
    it.backend !== 'local' && chip(it.backend)];
}

/** One list row with the quick actions; `changed()` is called after any mutation. */
export function itemRow(it, changed) {
  const act = async (fn, msg) => { await guarded(fn, msg); changed(); };
  const more = h('md-icon-button', { 'aria-label': 'More actions' }, icon('more_horiz'));
  const entries = [{ label: 'Open', icon: 'open_in_new', onclick: () => openItem(it) }];
  if (it.state === 'open') {
    if (it.kind === 'reminder') entries.push({ label: 'Acknowledge', icon: 'done_all', onclick: () => act(() => api(`/items/${it.id}/ack`, { method: 'POST' }), 'Acknowledged') });
    for (const f of ['30m', '2h', 'tomorrow']) if (it.kind === 'reminder') entries.push({ label: 'Snooze ' + f, icon: 'snooze', onclick: () => act(() => api(`/items/${it.id}/snooze`, { method: 'POST', body: { for: f } }), 'Snoozed ' + f) });
    entries.push({ label: 'Drop', icon: 'delete', onclick: async () => { if (await confirmDialog('Drop this item?', it.title, 'Drop')) act(() => api(`/items/${it.id}/drop`, { method: 'POST' }), 'Dropped'); } });
  }
  const row = h('div', { class: 'row ' + (it.state !== 'open' ? 'done' : ''), onclick: (e) => { if (!e.target.closest('.acts')) openItem(it); } },
    h('div', { class: 'lead k-' + it.kind }, icon(KIND_ICON[it.kind])),
    h('div', {}, h('div', { class: 't' }, it.title), h('div', { class: 's' }, itemMeta(it))),
    h('div', { class: 'acts' }, it.state === 'open' && h('md-filled-tonal-icon-button', { 'aria-label': 'Mark done', title: 'Mark done', onclick: () => act(() => api(`/items/${it.id}/complete`, { method: 'POST' }), 'Done'), }, icon('check')), more, menu(more, entries)));
  const drop = async () => { if (await confirmDialog('Drop this item?', it.title, 'Drop')) act(() => api(`/items/${it.id}/drop`, { method: 'POST' }), 'Dropped'); };
  row.dataset.sel = ''; row.dataset.id = it.id;
  row._keys = { Enter: () => openItem(it), e: () => openItem(it), h: () => openItem(it),
    ...(it.state === 'open' && { x: () => act(() => api(`/items/${it.id}/complete`, { method: 'POST' }), 'Done'), Delete: drop, Backspace: drop,
      ...(it.kind === 'reminder' && { s: () => act(() => api(`/items/${it.id}/snooze`, { method: 'POST', body: { for: '2h' } }), 'Snoozed 2h') }) }) };
  return row;
}

/** Create a task or a ticket. (Editing happens on the item's own page.) */
export async function itemDialog(_unused, changed) {
  const wfs = (await guarded(() => api('/pipelines')))?.pipelines ?? [];
  const kind = h('md-outlined-select', { label: 'Type' }, [['task', 'Task — just a title and a date'], ['ticket', 'Ticket — moves through stages']].map(([k, l]) => h('md-select-option', { value: k, selected: k === 'task' }, h('div', { slot: 'headline' }, l))));
  const wf = h('md-outlined-select', { label: 'Workflow', hidden: true }, wfs.map((w) => h('md-select-option', { value: w.id, selected: w.isDefault }, h('div', { slot: 'headline' }, w.name))));
  kind.addEventListener('change', () => { wf.hidden = kind.value !== 'ticket'; });
  const title = h('md-outlined-text-field', { label: 'Title' });
  const detail = h('md-outlined-text-field', { label: 'Details', type: 'textarea', rows: 3 });
  const due = h('md-outlined-text-field', { label: 'Due', type: 'datetime-local', 'supporting-text': `Time zone: ${state.tz}` });
  const prio = h('md-outlined-select', { label: 'Priority' }, ['low', 'normal', 'high', 'urgent'].map((p) => h('md-select-option', { value: p, selected: p === 'normal' }, h('div', { slot: 'headline' }, p))));
  const save = async () => {
    if (!title.value.trim()) { title.focus(); return; }
    const body = { kind: kind.value, title: title.value, detail: detail.value, dueAt: due.value || undefined, priority: prio.value, ...(kind.value === 'ticket' && wf.value && { pipelineId: wf.value }) };
    const r = await guarded(() => api('/items', { method: 'POST', body }), 'Created');
    if (r) { close(); changed(); if (r.item) openItem(r.item); }
  };
  const { close } = dialog({ title: 'New item', fullscreen: true, content: h('div', { class: 'form' }, kind, wf, title, detail, h('div', { class: 'two' }, due, prio)),
    actions: [h('md-text-button', { onclick: () => close() }, 'Cancel'), h('md-filled-button', { onclick: save }, 'Create')] });
  setTimeout(() => title.focus(), 120);
}

const SORTS = { due: 'Due date', newest: 'Newest', priority: 'Priority', title: 'A–Z' };
const PRANK = { urgent: 0, high: 1, normal: 2, low: 3 };
const sorters = {
  due: (a, b) => (a.dueAt ? 0 : 1) - (b.dueAt ? 0 : 1) || (a.dueAt && b.dueAt ? new Date(a.dueAt) - new Date(b.dueAt) : 0) || new Date(b.createdAt) - new Date(a.createdAt),
  newest: (a, b) => new Date(b.createdAt) - new Date(a.createdAt),
  priority: (a, b) => PRANK[a.priority] - PRANK[b.priority] || sorters.due(a, b),
  title: (a, b) => a.title.localeCompare(b.title),
};
const day = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: state.tz }).format(new Date(d));
const WHEN = { '': () => true, overdue: (i) => i.state === 'open' && i.dueAt && new Date(i.dueAt) < Date.now(), today: (i) => i.dueAt && day(i.dueAt) === day(Date.now()), week: (i) => i.dueAt && day(i.dueAt) >= day(Date.now()) && day(i.dueAt) <= day(Date.now() + 7 * 864e5) };
const csvCell = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';

export default async function items(view) {
  const saved = (() => { try { return JSON.parse(localStorage.getItem('items_view') || '{}'); } catch { return {}; } })();
  let st = saved.st || 'open', kind = saved.kind === 'reminder' ? '' : saved.kind ?? '', when = saved.when ?? '', sort = SORTS[saved.sort] ? saved.sort : 'due', q = '', tag = '', who = '';
  const remember = () => localStorage.setItem('items_view', JSON.stringify({ st, kind, when, sort }));
  const list = h('div', { class: 'list' });
  const segs = (opts, cur, set) => { const box = h('div', { class: 'seg', role: 'group' }); const draw = () => clear(box).append(...opts.map(([v, l]) => h('button', { 'aria-pressed': String(v === cur), onclick: () => { cur = v; set(v); remember(); draw(); load(); } }, l))); draw(); return box; };
  const search = h('md-outlined-text-field', { label: 'Filter', class: 'grow', 'data-primary': '', 'supporting-text': '' }, h('span', { slot: 'leading-icon' }, icon('search')));
  search.addEventListener('input', debounce(() => { q = search.value.toLowerCase(); draw(); }, 120));
  let data = [];
  const visible = () => data.filter((i) => (!q || (`#${i.number} ${i.title} ${i.detail} ${i.assignee} ${(i.tags ?? []).join(' ')}`).toLowerCase().includes(q)) && WHEN[when](i) && (!tag || i.tags?.includes(tag)) && (!who || i.assignee === who)).sort(sorters[sort]);
  const draw = () => {
    const rows = visible();
    redraw(list, (rows.length ? rows.map((i) => itemRow(i, load)) : [empty('checklist', 'Nothing here', q || when ? 'No items match those filters.' : 'Nothing in this view yet. Press n to add something.')]));
    search.setAttribute('supporting-text', data.length ? `${rows.length} of ${data.length}` : '');
    drawFacets();
  };
  const facetBox = h('div', { class: 'facets' });
  const drawFacets = () => {
    const tags = [...new Set(data.flatMap((i) => i.tags ?? []))].sort(), people = [...new Set(data.map((i) => i.assignee).filter(Boolean))].sort();
    if (tag && !tags.includes(tag)) tag = ''; if (who && !people.includes(who)) who = '';
    const sel = (label, vals, cur, set) => vals.length ? h('md-outlined-select', { label, class: 'facet' }, [h('md-select-option', { value: '', selected: !cur }, h('div', { slot: 'headline' }, 'Any')), ...vals.map((v) => h('md-select-option', { value: v, selected: v === cur }, h('div', { slot: 'headline' }, v)))]) : null;
    const t = sel('Tag', tags, tag), w = sel('Assigned to', people, who);
    t?.addEventListener('change', () => { tag = t.value; draw(); }); w?.addEventListener('change', () => { who = w.value; draw(); });
    clear(facetBox).append(...[t, w].filter(Boolean));
  };
  let loaded = false, seq = 0;
  // "Tasks" includes reminders: they are shown as tasks everywhere, so asking the server for kind=task alone would hide them.
  async function load() { const my = ++seq; const p = new URLSearchParams({ state: st, limit: 500 }); if (kind === 'ticket') p.set('kind', kind); const only = kind; if (!loaded) clear(list).append(spinner()); const r = await guarded(() => api('/items?' + p)); if (my !== seq) return; if (!r) { if (!loaded) clear(list).append(loadFailed(load)); return; } loaded = true; data = only === 'task' ? r.items.filter((i) => i.kind !== 'ticket') : r.items; draw(); }
  const sortBtn = h('md-text-button', {}, icon('sort'), h('span', {}, 'Sort: ' + SORTS[sort]));
  const sortMenu = menu(sortBtn, Object.entries(SORTS).map(([k, l]) => ({ label: l, onclick: () => { sort = k; remember(); sortBtn.lastChild.textContent = 'Sort: ' + l; draw(); } })));
  const exportBtn = h('md-text-button', {}, icon('download'), h('span', {}, 'Export'));
  const stamp = () => new Date().toISOString().slice(0, 10);
  const exportMenu = menu(exportBtn, [
    { label: 'CSV (these rows)', icon: 'download', onclick: () => { const r = visible(); download(`items-${stamp()}.csv`, ['number,kind,title,detail,state,stage,priority,assignee,tags,progress,due,created'].concat(r.map((i) => [i.number, i.kind, i.title, i.detail, i.state, i.stageLabel, i.priority, i.assignee, (i.tags ?? []).join(' '), i.progress, i.dueAt, i.createdAt].map(csvCell).join(','))).join('\n'), 'text/csv'); toast(`Exported ${r.length} items`); } },
    { label: 'JSON (these rows)', icon: 'download', onclick: () => { const r = visible(); download(`items-${stamp()}.json`, JSON.stringify(r, null, 2), 'application/json'); toast(`Exported ${r.length} items`); } }]);
  const quick = h('md-outlined-text-field', { label: 'Quick add a task — type and press Enter', 'aria-label': 'Quick add' }, h('span', { slot: 'leading-icon' }, icon('add')));
  quick.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter' || !quick.value.trim()) return; e.preventDefault(); const title = quick.value.trim(); quick.value = '';
    if (await guarded(() => api('/items', { method: 'POST', body: { kind: 'task', title } }), 'Added')) load(); else if (!quick.value) quick.value = title;   // not saved: give the text back
  });
  page.newAction = () => itemDialog(null, load);
  clear(view).append(h('div', { class: 'page-head' }, h('h1', { class: 'display' }, 'Items'), h('p', { class: 'muted title-m' }, 'Tasks and tickets in one place. A task becomes a ticket when it gets a stage or is partly done.')),
    quick,
    h('div', { class: 'toolbar' }, h('div', { class: 'filters-scroll' }, segs([['open', 'Open'], ['done', 'Done'], ['dropped', 'Dropped'], ['all', 'All']], st, (v) => (st = v)), segs([['', 'Everything'], ['ticket', 'Tickets'], ['task', 'Tasks']], kind, (v) => (kind = v)), segs([['', 'Any time'], ['overdue', 'Overdue'], ['today', 'Today'], ['week', 'Next 7 days']], when, (v) => (when = v))), search, h('md-text-button', { onclick: () => workflowsDialog(load) }, icon('account_tree'), h('span', {}, 'Workflows'))),
    facetBox,
    list,
    h('div', { class: 'fab-slot' }, fab('New', 'New item', () => itemDialog(null, load))));
  await load(); const t = setInterval(() => !document.hidden && !document.querySelector('md-dialog, md-menu[open]') && load(), 30000); return () => clearInterval(t);
}
