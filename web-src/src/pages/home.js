import { api } from '../api.js';
import { h, icon, clear, ago, fmtDate, empty, state, guarded, toast, pictureAttach, redraw } from '../ui.js';
import { md } from '../markdown.js';
import { itemRow } from './items.js';
import { syncDraft } from '../drafts.js';

const greeting = () => { const hr = +new Intl.DateTimeFormat('en-US', { timeZone: state.tz, hour: 'numeric', hourCycle: 'h23' }).format(new Date()); return hr < 5 ? 'Still up?' : hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening'; };

export default async function home(view, { nav, refreshStatus }) {
  // Only `top` and `recent` are redrawn on refresh. The box you type in is built once, so a refresh never wipes a half-written note, its pictures or the last answer.
  const top = h('div', { class: 'page settled' }), recent = h('div', { class: 'card' });
  let load = async () => {};
  const refresh = () => { refreshStatus(); return load().catch(() => {}); };
  const composer = (() => {
    const f = h('md-outlined-text-field', { label: 'What should I remember or track?', type: 'textarea', rows: 3, 'data-primary': '', 'supporting-text': 'Ctrl+Enter to send · Markdown, pasted or attached pictures welcome' }); f.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); b.click(); } });
    // The words follow you between devices (see drafts.js); pictures stay on the device they were added on.
    const draft = syncDraft({ key: 'home', alive: () => f.isConnected, read: () => ({ text: f.value || '', files: [] }), apply: (d) => { if (f.value !== d.text) f.value = d.text; } }); f.addEventListener('input', () => draft.changed());
    const pics = pictureAttach(f, (m) => toast(m, { error: true })); const out = h('div', { class: 'reply', hidden: true });
    const b = h('md-filled-button', { onclick: async () => {
      const images = pics.images(), text = f.value; if (!text.trim() && !images.length) return; b.disabled = true;
      const r = await guarded(() => api('/chat', { method: 'POST', body: { text, images: images.map(({ name, data }) => ({ name, data })) } })); b.disabled = false;
      if (r) { if (f.value === text) { f.value = ''; draft.changed(); } pics.clear(); out.replaceChildren(md(r.reply)); out.hidden = false; refresh(); } } }, icon('send'), 'Send');
    return h('div', { class: 'form' }, f, pics.strip, h('div', { class: 'row-acts' }, b, pics.button, h('span', { class: 'grow' })), out, pics.input);
  })();
  // A tile opens Items already showing what the tile counted.
  const openItems = (kind) => { let v = {}; try { v = JSON.parse(localStorage.getItem('items_view') || '{}'); } catch { /* start fresh */ } localStorage.setItem('items_view', JSON.stringify({ ...v, st: 'open', kind, when: '' })); nav('items'); };
  load = async () => {
    const [s, { items }, { events }, { approvals }] = await Promise.all([api('/status'), api('/items?state=open'), api('/activity?limit=8'), api('/approvals')]);
    state.tz = s.tz;
    const now = Date.now();
    const needs = (i) => (i.dueAt && new Date(i.dueAt) < now) || i.priority === 'urgent';
    const urgent = items.filter(needs).slice(0, 5), soon = items.filter((i) => i.dueAt && !needs(i)).slice(0, 5);   // each item in one list only
    const tile = (cls, n, label, ic, to) => h('button', { class: 'card stat ' + cls + (cls === 's4' && !n ? ' zero' : ''), onclick: to }, h('div', { class: 'lbl' }, icon(ic), label), h('div', { class: 'num' }, n));
    redraw(top, [
      h('div', { class: 'page-head' }, h('div', { class: 'label' }, fmtDate(new Date(), { weekday: 'long', month: 'long', day: 'numeric' })), h('h1', { class: 'display' }, greeting() + '.'),
        h('p', { class: 'muted title-m' }, s.items.open ? `You have ${s.items.open} open item${s.items.open === 1 ? '' : 's'}${s.items.overdue ? `, ${s.items.overdue} overdue` : ''}.` : 'Nothing open. Enjoy it.')),
      h('div', { class: 'grid cols-3 tiles4' }, tile('s5', s.items.open, 'Items', 'checklist', () => openItems('')), tile('s1', s.items.tickets, 'Tickets', 'confirmation_number', () => openItems('ticket')), tile('s3', s.items.tasks + (s.items.reminders || 0), 'Tasks', 'checklist', () => openItems('task')),
        tile('s4', s.approvals, 'Need your OK', 'task_alt', () => nav('approvals'))),
      approvals.length ? h('div', { class: 'card high' }, h('h2', {}, icon('task_alt'), h('span', { class: 'grow' }, `${approvals.length} waiting for you`), h('md-text-button', { onclick: () => nav('approvals') }, 'Review')), h('div', { class: 'list' }, approvals.slice(0, 3).map((a) => h('div', { class: 'row static', style: 'grid-template-columns:1fr auto' }, h('div', {}, h('div', { class: 't' }, a.summary), h('div', { class: 's' }, a.reason)), h('div', { class: 'acts' },
        h('md-filled-tonal-button', { onclick: async () => { await guarded(() => api(`/approvals/${a.id}/approve`, { method: 'POST' }), 'Approved'); refresh(); } }, 'Approve')))))) : '',
      h('div', { class: 'grid cols-2' },
        h('div', { class: 'card' }, h('h2', {}, icon('bolt'), 'Needs attention'), urgent.length ? h('div', { class: 'list' }, urgent.map((i) => itemRow(i, refresh))) : empty('verified', 'All clear', 'Nothing overdue or urgent.')),
        h('div', { class: 'card' }, h('h2', {}, icon('event'), 'Coming up'), soon.length ? h('div', { class: 'list' }, soon.map((i) => itemRow(i, refresh))) : empty('event', 'Nothing scheduled', 'Items with a due date show up here.')))].filter(Boolean));
    clear(recent).append(h('h2', {}, icon('history'), 'Recent activity'), events.length ? h('div', { class: 'timeline' }, events.map((e) => h('div', {}, h('div', { class: 't' }, `${e.type} · ${e.title}`), h('div', { class: 'muted' }, `${e.actor} · ${ago(e.at)}`)))) : h('div', { class: 'muted' }, 'No activity yet.'));
  };
  await load();
  clear(view).append(top, h('div', { class: 'grid cols-2' }, recent, h('div', { class: 'card' }, h('h2', {}, icon('chat'), 'Tell the assistant'), h('p', { class: 'muted' }, 'Type or paste anything — it becomes tickets and tasks.'), composer)));
  const t = setInterval(() => !document.hidden && !document.querySelector('md-dialog, md-menu[open]') && load().catch(() => {}), 30000);
  return () => clearInterval(t);
}
