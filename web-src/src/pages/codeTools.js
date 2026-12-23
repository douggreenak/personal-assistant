import { h, noEmoji } from '../ui.js';
import { md } from '../markdown.js';

// Tool calls drawn the way Claude Code prints them:  ● Bash(npm test)
//                                                      ⎿  12 passed
//                                                         … +8 lines
// Closed, a card shows the start of the result; open, all of it.
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const linesOf = (t) => { const l = String(t ?? '').replace(/\s+$/, '').split('\n'); return l.length === 1 && !l[0].trim() ? [] : l; };
const isTodo = (n) => n === 'TodoWrite';

/** The rows of a diff with line numbers. `max` cuts it short. */
export function diffRows(patch, max = Infinity) {
  const pre = h('pre', { class: 'cc-diff' }); let n = 0, all = 0;
  patch.hunks.forEach((hk, k) => { let o = hk.oldStart, w = hk.newStart; if (k && n < max) pre.append(h('div', { class: 'gap' }, '⋯'));
    for (const l of hk.lines) { const c = l[0]; const num = c === '-' ? o++ : (c === '+' ? w++ : (o++, w++)); all++; if (n >= max) continue; n++;
      pre.append(h('div', { class: c === '+' ? 'add' : c === '-' ? 'del' : 'ctx' }, h('span', { class: 'ln' }, String(num)), h('span', { class: 'sg' }, c === '+' || c === '-' ? c : ' '), h('span', { class: 'tx' }, l.slice(1) || ' '))); } });
  return { pre, hidden: all - n };
}
export const diffWords = (p) => [p.added && `Added ${plural(p.added, 'line')}`, p.removed && `${p.added ? 'removed' : 'Removed'} ${plural(p.removed, 'line')}`].filter(Boolean).join(', ') || 'No changes';
export function todoList(todos) {
  return h('ul', { class: 'cc-todos' }, todos.map((t) => h('li', { class: t.status || 'pending' }, h('span', { class: 'bx', 'aria-label': t.status === 'completed' ? 'Done' : t.status === 'in_progress' ? 'In progress' : 'To do' }), h('span', {}, (t.status === 'in_progress' && (t.doing || t.activeForm)) || t.text || t.content || ''))));
}

/** @param rel makes a path relative to the project  @param pictures (text…) → a row of picture previews, or null */
export function toolCards({ rel, pictures }) {
  const fileOf = (i) => rel(String(i.file_path || i.path || i.notebook_path || ''));
  function title(b) {
    const i = b.input || {}, n = b.name; const mcp = /^mcp__(.+?)__(.+)$/.exec(n);
    if (mcp) return [`${mcp[1]} - ${mcp[2]} (MCP)`, Object.entries(i).map(([k, v]) => `${k}: ${typeof v === 'string' ? `"${v}"` : JSON.stringify(v)}`).join(', ')];
    if (n === 'Bash' || n === 'PowerShell') return [n, String(i.command || '')];
    if (n === 'Edit' || n === 'MultiEdit') return ['Update', fileOf(i)];
    if (n === 'Grep' || n === 'Glob') return ['Search', [`pattern: "${i.pattern || ''}"`, i.path && `path: "${rel(String(i.path))}"`, i.glob && `glob: "${i.glob}"`].filter(Boolean).join(', ')];
    if (isTodo(n)) return ['Update Todos', ''];
    if (n === 'TaskCreate') return ['New task', String(i.subject || '')];
    if (n === 'TaskUpdate') return ['Update task', `#${i.taskId || '?'}${i.status ? ' → ' + String(i.status).replace('_', ' ') : ''}`];
    if (n === 'Agent' || n === 'Task') return [i.subagent_type || 'Agent', String(i.description || '')];
    if (n === 'ExitPlanMode') return ['Plan', '']; if (n === 'EnterPlanMode') return ['Entered plan mode', '']; if (n === 'AskUserQuestion') return ['Claude asked', ''];
    if (n === 'WebFetch') return ['Fetch', String(i.url || '')]; if (n === 'WebSearch') return ['Web Search', `"${i.query || ''}"`]; if (n === 'Skill') return ['Skill', String(i.skill || '')];
    return [n, fileOf(i) || String(i.description || i.query || i.url || '')];
  }
  /** What the call was given, in full. Empty when its title already says it all. */
  function input(b) {
    const i = b.input || {}, n = b.name;
    if (n === 'Bash' || n === 'PowerShell') return h('div', {}, i.description ? h('div', { class: 'cc-dim' }, i.description) : '', h('pre', { class: 'cc-pre' }, i.command || ''));
    if (n === 'Write') return h('pre', { class: 'cc-pre' }, String(i.content ?? '').slice(0, 60000));
    if (n === 'Edit' || n === 'MultiEdit') return h('div', { class: 'cc-asked' }, (n === 'Edit' ? [i] : i.edits || []).slice(0, 12).map((e) => diffRows({ hunks: [{ oldStart: 1, newStart: 1, lines: [...linesOf(e.old_string).map((l) => '-' + l), ...linesOf(e.new_string).map((l) => '+' + l)] }] }, 200).pre));
    if (i.prompt) return h('div', { class: 'cc-prompt' }, md(String(i.prompt)));
    if (['Read', 'Grep', 'Glob', 'TodoWrite', 'ExitPlanMode', 'EnterPlanMode', 'AskUserQuestion', 'TaskUpdate', 'WebSearch', 'Skill'].includes(n)) { const rest = Object.entries(i).filter(([k, v]) => !['file_path', 'path', 'pattern', 'glob', 'todos', 'plan', 'questions', 'taskId', 'status', 'query', 'skill'].includes(k) && v !== '' && v != null); return rest.length ? h('div', { class: 'cc-dim' }, rest.map(([k, v]) => `${k.replace(/_/g, ' ')}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ')) : ''; }
    return Object.keys(i).length ? h('pre', { class: 'cc-pre' }, JSON.stringify(i, null, 2).slice(0, 6000)) : '';
  }
  const text = (m) => String(m.text || '').replace(/<\/?tool_use_error>/g, '');
  const cut = (lines, max, cls = '') => h('div', {}, h('pre', { class: 'cc-pre plain ' + cls }, lines.slice(0, max).join('\n')), lines.length > max ? h('div', { class: 'cc-more' }, `… +${plural(lines.length - max, 'line')}`) : '');
  /** The short form of a result. */
  function brief(b, m) {
    const n = b.name, i = b.input || {}, lines = linesOf(text(m));
    if (m.isError) return cut(lines.length ? lines : ['Error'], 6, 'err');
    if (m.patch?.hunks?.length) { const d = diffRows(m.patch, 16); return h('div', {}, h('div', {}, diffWords(m.patch)), d.pre, d.hidden > 0 ? h('div', { class: 'cc-more' }, `… +${plural(d.hidden, 'line')}`) : ''); }
    if (n === 'Write') { const w = linesOf(i.content); return h('div', {}, h('div', {}, `Wrote ${plural(w.length, 'line')} to ${fileOf(i)}`), cut(w, 8)); }
    if (n === 'Read') return h('div', {}, m.meta ? 'Read ' + m.meta : lines[0] === '[image]' ? 'Read image' : `Read ${plural(lines.length, 'line')}`);
    if (n === 'Grep' || n === 'Glob') return h('div', {}, m.meta ? 'Found ' + m.meta : lines.length ? `Found ${plural(lines.length, 'line')}` : 'Found nothing');
    if (n === 'Agent' || n === 'Task') return h('div', {}, m.meta ? `Done (${m.meta})` : 'Done');
    if (n === 'WebFetch' || n === 'WebSearch' || n === 'Skill' || n === 'TaskUpdate') return cut(lines, 1);
    if (n === 'ExitPlanMode') return h('div', {}, 'Plan approved');
    if (n === 'AskUserQuestion') return cut(lines, 6);
    return lines.length ? h('div', {}, cut(lines, 4), m.meta ? h('div', { class: 'cc-dim' }, m.meta) : '') : h('div', { class: 'cc-dim' }, m.meta || '(No output)');
  }
  function full(m) {
    const box = h('div', {}); const t = text(m);
    if (m.patch?.hunks?.length) box.append(h('div', {}, diffWords(m.patch)), diffRows(m.patch).pre); else box.append(h('pre', { class: 'cc-pre' + (m.isError ? ' err' : '') }, t || '(No output)'));
    const notes = [m.meta, m.interrupted && 'Interrupted', m.truncated && `Shortened (${m.truncated.toLocaleString()} characters in all)`].filter(Boolean); if (notes.length) box.append(h('div', { class: 'cc-dim' }, notes.join(' · ')));
    return box;
  }
  const elbow = (...kids) => h('div', { class: 'cc-elbow' }, h('div', { class: 'cc-body' }, ...kids));

  /** A card for one tool call; `card.result(m)` fills in what came back. */
  return function card(b) {
    const [name, arg] = title(b); const i = b.input || {}; const inp = input(b);
    const head = h('summary', {}, h('span', { class: 'cc-dot', 'aria-hidden': 'true' }), h('span', { class: 'cc-name' }, name), arg ? h('span', { class: 'cc-arg' }, '(', h('span', {}, noEmoji(arg.split('\n')[0].slice(0, 400)) + (arg.includes('\n') ? ' …' : '')), ')') : '');
    const more = h('div', { class: 'cc-full' }, inp ? elbow(inp) : ''); const det = h('details', {}, head, more); const prev = h('div', { class: 'cc-brief', title: 'Show all of it', onclick: (e) => { if (!e.target.closest('a, button, .cc-plan') && !String(getSelection())) det.open = true; } });
    const el = h('div', { class: 'cc-tool pending', 'data-tool': b.name }, det, prev);
    if (isTodo(b.name)) prev.append(elbow(todoList(i.todos || [])));
    else if (b.name === 'ExitPlanMode' && i.plan) prev.append(h('div', { class: 'cc-plan' }, md(String(i.plan))));
    else if (b.name === 'AskUserQuestion') prev.append(elbow(...(Array.isArray(i.questions) ? i.questions : []).map((q) => h('div', {}, '· ' + (q?.question || '')))));
    const keep = prev.childNodes.length > 0; const wait = keep ? null : elbow(h('span', { class: 'cc-dim' }, b.name === 'Agent' || b.name === 'Task' ? 'Working…' : 'Running…')); if (wait) prev.append(wait);
    const pics = pictures(fileOf(i), b.name === 'Bash' ? '' : JSON.stringify(i).replace(/\\n/g, ' ').slice(0, 1500)); if (pics) el.append(pics);
    el.result = (m) => {
      el.classList.remove('pending'); el.classList.toggle('error', !!m.isError); wait?.remove(); if (m.patch) more.querySelector('.cc-asked')?.closest('.cc-elbow').remove();
      if (!isTodo(b.name) || m.isError) prev.append(elbow(brief(b, m)));
      if (!isTodo(b.name)) more.append(elbow(full(m)));
      const p = pictures(String(m.text || '').slice(0, 4000)); if (p && !pics) el.append(p);
    };
    return el;
  };
}
