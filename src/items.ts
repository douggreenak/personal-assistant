import { randomUUID } from 'node:crypto';
import { type Db, nowIso, ftsQuery } from './db.ts';
import { WorkflowError, cleanFieldValues, defaultWorkflow, findWorkflow, getWorkflow, promoteWorkflow, listWorkflows, type Workflow } from './workflows.ts';

/** One record for everything you track. A `task` is the light form (title, due date, notes). It becomes a `ticket` the moment it
 *  gets a workflow stage or is partly done; tickets carry a workflow, stage, progress, assignee, tags, custom fields, links and files. */
export type Kind = 'ticket' | 'reminder' | 'task';
export const PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export const LINK_KINDS = ['related', 'blocks', 'duplicate', 'parent'] as const;
export interface Item {
  id: string; number: number; kind: Kind; title: string; detail: string; state: 'open' | 'done' | 'dropped';
  pipelineId: string | null; stageId: string | null; stageLabel: string | null; progress: number;
  dueAt: string | null; priority: string; assignee: string; requester: string; category: string; tags: string[]; fields: Record<string, unknown>;
  backend: 'local' | 'ticketing' | 'canopy'; backendRef: string | null; classId: string | null; externalKey: string | null;
  sourceMessageId: number | null; createdAt: string; updatedAt: string; closedAt: string | null;
  ackedAt: string | null; snoozeUntil: string | null; nextNagAt: string | null; nagCount: number;
}
export interface NewItem {
  kind: Kind; title: string; detail?: string; dueAt?: string | null; priority?: string;
  backend?: Item['backend']; backendRef?: string | null; classId?: string | null; externalKey?: string | null;
  pipelineId?: string | null; stageId?: string | null; stageLabel?: string | null; sourceMessageId?: number | null;
  assignee?: string; requester?: string; category?: string; tags?: string[]; fields?: Record<string, unknown>; progress?: number;
}
export interface ItemLink { kind: string; direction: 'out' | 'in'; item: { id: string; number: number; title: string; state: string } }
export interface ItemFile { id: number; itemId: string; name: string; path: string; size: number; mime: string; at: string }
export interface ItemDetail { item: Item; workflow: Workflow | null; events: { at: string; actor: string; type: string; data: unknown }[]; links: ItemLink[]; files: ItemFile[] }
type Row = Record<string, unknown>;
const str = (v: unknown, field: string, max: number): string => { if (typeof v !== 'string' || v.length > max) throw new WorkflowError(`${field} must be text (up to ${max} characters).`); return v.trim(); };
export function cleanTags(v: unknown): string[] {
  if (!Array.isArray(v) || v.length > 30 || v.some((t) => typeof t !== 'string' || !t.trim() || t.length > 50)) throw new WorkflowError('Tags must be up to 30 short words.');
  return [...new Set((v as string[]).map((t) => t.trim()))];
}

const toItem = (r: Row): Item => ({
  id: r.id as string, number: (r.number as number) ?? 0, kind: r.kind as Kind, title: r.title as string, detail: r.detail as string, state: r.state as Item['state'],
  pipelineId: (r.pipeline_id as string) ?? null, stageId: (r.stage_id as string) ?? null, stageLabel: (r.stage_label as string) ?? null, progress: (r.progress as number) ?? 0, dueAt: (r.due_at as string) ?? null,
  priority: r.priority as string, assignee: (r.assignee as string) ?? '', requester: (r.requester as string) ?? '', category: (r.category as string) ?? '',
  tags: JSON.parse((r.tags as string) || '[]'), fields: JSON.parse((r.fields as string) || '{}'), closedAt: (r.closed_at as string) ?? null, backend: r.backend as Item['backend'], backendRef: (r.backend_ref as string) ?? null,
  classId: (r.class_id as string) ?? null, externalKey: (r.external_key as string) ?? null,
  sourceMessageId: (r.source_message_id as number) ?? null, createdAt: r.created_at as string, updatedAt: r.updated_at as string,
  ackedAt: (r.acked_at as string) ?? null, snoozeUntil: (r.snooze_until as string) ?? null,
  nextNagAt: (r.next_nag_at as string) ?? null, nagCount: r.nag_count as number,
});

const COLS: Record<string, string> = {
  title: 'title', detail: 'detail', state: 'state', kind: 'kind', pipelineId: 'pipeline_id', stageId: 'stage_id', stageLabel: 'stage_label', progress: 'progress', dueAt: 'due_at',
  priority: 'priority', assignee: 'assignee', requester: 'requester', category: 'category', tags: 'tags', fields: 'fields', closedAt: 'closed_at',
  backend: 'backend', backendRef: 'backend_ref', ackedAt: 'acked_at', snoozeUntil: 'snooze_until', nextNagAt: 'next_nag_at', nagCount: 'nag_count',
};

export class ItemStore {
  db: Db;
  constructor(db: Db) { this.db = db; }

  create(n: NewItem, actor = 'assistant'): { item: Item; created: boolean } {
    if (n.externalKey) {
      const dup = this.db.prepare('SELECT * FROM items WHERE external_key = ?').get(n.externalKey) as Row | undefined;
      if (dup) return { item: toItem(dup), created: false };
    }
    const id = randomUUID(); const t = nowIso();
    // No new item is ever a nagging reminder: "remind me to …" is stored as a plain task (with its due date), and nothing notifies for it.
    let kind: Kind = n.kind === 'reminder' ? 'task' : n.kind; const nextNag = null;
    // A ticket (or anything given a workflow) starts in that workflow's first stage; a plain task has no workflow at all.
    let wf: Workflow | undefined = n.pipelineId ? getWorkflow(this.db, n.pipelineId) : kind === 'ticket' ? defaultWorkflow(this.db) : undefined;
    if (wf) kind = 'ticket';
    let stageId = n.stageId ?? null, stageLabel = n.stageLabel ?? null;
    if (wf) { const st = wf.stages.find((x) => x.id === stageId) ?? wf.stages[0]; stageId = st.id; stageLabel = st.label; }
    const fields = cleanFieldValues(wf, n.fields ?? {});
    this.db.prepare(`INSERT INTO items (id, number, kind, title, detail, state, pipeline_id, stage_id, stage_label, progress, due_at, priority, assignee, requester, category, tags, fields, backend, backend_ref, class_id, external_key, source_message_id, created_at, updated_at, next_nag_at)
      VALUES (?,?,?,?,?, 'open', ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      id, this.nextNumber(), kind, n.title, n.detail ?? '', wf?.id ?? null, stageId, stageLabel, Math.max(0, Math.min(100, n.progress ?? 0)), n.dueAt ?? null, n.priority ?? 'normal',
      n.assignee ?? '', n.requester ?? '', n.category ?? '', JSON.stringify(n.tags ? cleanTags(n.tags) : []), JSON.stringify(fields),
      n.backend ?? 'local', n.backendRef ?? null, n.classId ?? null, n.externalKey ?? null, n.sourceMessageId ?? null, t, t, nextNag);
    this.event(id, actor, 'created', { kind, backend: n.backend ?? 'local' });
    const item = this.get(id)!;
    this.index(item);
    return { item, created: true };
  }
  /** The next human-friendly number (#1, #2 …): one sequence for tasks and tickets alike. */
  nextNumber(): number { return ((this.db.prepare('SELECT MAX(number) AS m FROM items').get() as { m: number | null }).m ?? 0) + 1; }
  /** One-time clean-up for reminders made before they were removed: they become plain tasks and stop nagging. */
  retireReminders(): number {
    return Number(this.db.prepare("UPDATE items SET kind = 'task', next_nag_at = NULL, snooze_until = NULL WHERE kind = 'reminder' OR next_nag_at IS NOT NULL").run().changes);
  }
  get(id: string): Item | undefined {
    const r = this.db.prepare('SELECT * FROM items WHERE id = ?').get(id) as Row | undefined;
    return r ? toItem(r) : undefined;
  }
  /** Finds an item by full id or unique id prefix (what people type in chat). */
  find(idOrPrefix: string): Item | undefined {
    const exact = this.get(idOrPrefix); if (exact) return exact;
    const num = /^#?(\d{1,7})$/.exec(idOrPrefix.trim());   // "#12" (or just 12) is the item's number
    if (num) { const byNum = this.byNumber(Number(num[1])); if (byNum || idOrPrefix.startsWith('#')) return byNum; }   // a number wins over an id that happens to be all digits
    if (!/^[0-9a-f-]{4,}$/i.test(idOrPrefix)) return undefined;
    const rows = this.db.prepare("SELECT * FROM items WHERE id LIKE ? || '%' LIMIT 2").all(idOrPrefix) as Row[];
    return rows.length === 1 ? toItem(rows[0]) : undefined;
  }
  byNumber(n: number): Item | undefined { const r = this.db.prepare('SELECT * FROM items WHERE number = ?').get(n) as Row | undefined; return r ? toItem(r) : undefined; }
  findByBackend(backend: string, ref: string): Item | undefined {
    const r = this.db.prepare('SELECT * FROM items WHERE backend = ? AND backend_ref = ?').get(backend, ref) as Row | undefined;
    return r ? toItem(r) : undefined;
  }
  list(f: { state?: string; kind?: string; q?: string; stage?: string; pipeline?: string; assignee?: string; tag?: string; priority?: string; limit?: number; hidePowerSchool?: boolean } = {}): Item[] {
    const w: string[] = []; const a: string[] = [];
    if (f.hidePowerSchool) w.push("(external_key IS NULL OR (external_key NOT LIKE 'canopy:ps%' AND external_key NOT LIKE 'canopy:missing:%'))");
    if (f.state && f.state !== 'all') { w.push('state = ?'); a.push(f.state); }
    if (f.kind) { w.push('kind = ?'); a.push(f.kind); }
    if (f.stage) { w.push('stage_id = ?'); a.push(f.stage); }
    if (f.pipeline) { w.push('pipeline_id = ?'); a.push(f.pipeline); }
    if (f.assignee) { w.push('assignee = ?'); a.push(f.assignee); }
    if (f.priority) { w.push('priority = ?'); a.push(f.priority); }
    if (f.tag) { w.push("EXISTS (SELECT 1 FROM json_each(items.tags) WHERE value = ?)"); a.push(f.tag); }
    if (f.q?.trim()) {
      const like = `%${f.q.trim().replace(/[\\%_]/g, '\\$&')}%`;
      w.push("(title LIKE ? ESCAPE '\\' OR detail LIKE ? ESCAPE '\\' OR tags LIKE ? ESCAPE '\\' OR assignee LIKE ? ESCAPE '\\' OR requester LIKE ? ESCAPE '\\' OR CAST(number AS TEXT) = ?)");
      a.push(like, like, like, like, like, f.q.trim().replace(/^#/, ''));
    }
    const sql = `SELECT * FROM items ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY COALESCE(due_at, '9999') , created_at LIMIT ${Math.min(f.limit ?? 200, 1000)}`;
    return (this.db.prepare(sql).all(...a) as Row[]).map(toItem);
  }
  patch(id: string, fields: Partial<Pick<Item, 'title' | 'detail' | 'state' | 'kind' | 'pipelineId' | 'stageId' | 'stageLabel' | 'progress' | 'dueAt' | 'priority' | 'assignee' | 'requester' | 'category' | 'tags' | 'fields' | 'closedAt' | 'backend' | 'backendRef' | 'ackedAt' | 'snoozeUntil' | 'nextNagAt' | 'nagCount'>>, actor = 'assistant', evt?: { type: string; data?: Record<string, unknown> }): Item {
    const sets: string[] = []; const args: (string | number | null)[] = [];
    const f = { ...fields } as Record<string, unknown>;
    if ('state' in f && !('closedAt' in f)) f.closedAt = f.state === 'open' ? null : nowIso();   // closed_at always follows the state
    for (const [k, v] of Object.entries(f)) {
      if (!(k in COLS)) continue;
      sets.push(`${COLS[k]} = ?`); args.push(v !== null && typeof v === 'object' ? JSON.stringify(v) : v as string | number | null);
    }
    if (sets.length) this.db.prepare(`UPDATE items SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).run(...args, nowIso(), id);
    if (evt) this.event(id, actor, evt.type, evt.data ?? fields as Record<string, unknown>);
    const item = this.get(id)!;
    this.index(item);
    return item;
  }

  // ---- workflow: stages, promotion, progress ----
  private need(id: string): Item { const it = this.get(id); if (!it) throw new WorkflowError('Item not found.', 404); return it; }
  /** Moves an item to a stage. A plain task given a stage becomes a ticket (in `pipelineId`, else the promotion workflow). Landing on the last stage finishes it; leaving that stage reopens it. */
  setStage(id: string, stageId: string, actor = 'assistant', opts: { pipelineId?: string; why?: string } = {}): Item {
    const it = this.need(id);
    const wf = it.pipelineId && !opts.pipelineId ? getWorkflow(this.db, it.pipelineId) : opts.pipelineId ? getWorkflow(this.db, opts.pipelineId) : promoteWorkflow(this.db);
    const st = wf.stages.find((x) => x.id === stageId);
    if (!st) throw new WorkflowError(`stage must be one of: ${wf.stages.map((x) => x.id).join(', ')}.`);
    if (it.pipelineId === wf.id && it.stageId === st.id) return it;
    const last = wf.stages[wf.stages.length - 1].id === st.id;
    const fields = wf.id === it.pipelineId ? it.fields : cleanFieldValues(wf, it.fields);
    const up = this.patch(id, { kind: 'ticket', pipelineId: wf.id, stageId: st.id, stageLabel: st.label, fields, state: last ? 'done' : 'open', ...(last ? { nextNagAt: null } : {}) }, actor,
      { type: 'stage', data: { from: it.stageId, to: st.id, ...(it.pipelineId !== wf.id ? { workflow: wf.id } : {}), ...(opts.why ? { why: opts.why } : {}) } });
    return up;
  }
  /** Switches an item to another workflow; it keeps its stage when the new workflow has one with the same id, otherwise it starts at the first stage. */
  setWorkflow(id: string, pipelineId: string, actor = 'assistant'): Item {
    const it = this.need(id); if (it.pipelineId === pipelineId) return it;
    const wf = getWorkflow(this.db, pipelineId);
    return this.setStage(id, wf.stages.find((x) => x.id === it.stageId)?.id ?? wf.stages[0].id, actor, { pipelineId });
  }
  /** Percent done. A task that is partly done (1–99%) becomes a ticket in "In progress"; 100% on a task finishes it. */
  setProgress(id: string, pct: number, actor = 'assistant'): Item {
    const it = this.need(id); const p = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
    if (p === it.progress) return it;
    let cur = this.patch(id, { progress: p }, actor, { type: 'progress', data: { from: it.progress, to: p } });
    if (it.kind === 'task' && !it.pipelineId) {
      if (p > 0 && p < 100) { const wf = promoteWorkflow(this.db); cur = this.setStage(id, (wf.stages[1] ?? wf.stages[0]).id, actor, { pipelineId: wf.id, why: 'partly done' }); }
      else if (p === 100) cur = this.finish(id, 'done', actor, 'progress reached 100%');
    }
    return cur;
  }
  /** Marks done (a ticket jumps to its workflow's last stage) or dropped. */
  finish(id: string, state: 'done' | 'dropped', actor = 'assistant', why?: string): Item {
    const it = this.need(id); const wf = findWorkflow(this.db, it.pipelineId);
    const last = wf?.stages[wf.stages.length - 1];
    return this.patch(id, { state, nextNagAt: null, ...(state === 'done' && last ? { stageId: last.id, stageLabel: last.label } : {}), ...(state === 'done' ? { progress: 100 } : {}) }, actor,
      { type: state === 'done' ? 'completed' : 'dropped', data: { ...(why ? { why } : {}) } });
  }
  reopen(id: string, actor = 'assistant'): Item {
    const it = this.need(id); const wf = findWorkflow(this.db, it.pipelineId);
    const first = wf?.stages[0]; const stillLast = wf && wf.stages[wf.stages.length - 1].id === it.stageId;
    return this.patch(id, { state: 'open', ...(wf && stillLast && first ? { stageId: first.id, stageLabel: first.label } : {}), ...(it.progress === 100 ? { progress: 0 } : {}) }, actor, { type: 'reopened' });
  }

  /** Edits from the apps and the API. Validates everything, routes stage / workflow / progress changes through their own rules, and records what changed. */
  update(id: string, input: Row, actor = 'owner'): Item {
    let it = this.need(id); const f: Record<string, unknown> = {}; const changes: Record<string, { from: unknown; to: unknown }> = {};
    const set = (k: string, v: unknown) => { const cur = (it as unknown as Record<string, unknown>)[k]; if (JSON.stringify(cur) !== JSON.stringify(v)) { f[k] = v; changes[k] = { from: cur, to: v }; } };
    if (input.title !== undefined) { const t = str(input.title, 'title', 300); if (!t) throw new WorkflowError('A title is required.'); set('title', t); }
    if (input.detail !== undefined) set('detail', str(input.detail, 'detail', 20000));
    for (const [k, max] of [['assignee', 100], ['requester', 100], ['category', 100]] as const) if (input[k] !== undefined) set(k, str(input[k], k, max));
    if (input.priority !== undefined) { if (!(PRIORITIES as readonly string[]).includes(input.priority as string)) throw new WorkflowError(`priority must be one of ${PRIORITIES.join(', ')}.`); set('priority', input.priority); }
    if (input.dueAt !== undefined) { if (input.dueAt !== null && input.dueAt !== '' && (typeof input.dueAt !== 'string' || Number.isNaN(Date.parse(input.dueAt)))) throw new WorkflowError('dueAt must be a date/time or empty.'); set('dueAt', input.dueAt || null); }
    if (input.tags !== undefined) set('tags', cleanTags(input.tags));
    // Switch workflow first so the stage and custom fields below are checked against the right one.
    if (typeof input.pipelineId === 'string' && input.pipelineId && input.pipelineId !== it.pipelineId) it = this.setWorkflow(id, input.pipelineId, actor);
    if (input.fields !== undefined) set('fields', cleanFieldValues(findWorkflow(this.db, it.pipelineId), input.fields, it.fields));
    if (Object.keys(f).length) it = this.patch(id, f as never, actor, { type: 'updated', data: { changes } });
    if (typeof input.stageId === 'string' && input.stageId) it = this.setStage(id, input.stageId, actor, input.pipelineId && typeof input.pipelineId === 'string' ? { pipelineId: input.pipelineId } : {});
    if (input.progress !== undefined) it = this.setProgress(id, Number(input.progress), actor);
    if (input.state === 'done' || input.state === 'dropped') it = this.finish(id, input.state, actor);
    else if (input.state === 'open' && it.state !== 'open') it = this.reopen(id, actor);
    return it;
  }
  comment(id: string, body: unknown, actor = 'owner'): void {
    this.need(id); const text = str(body, 'body', 20000); if (!text) throw new WorkflowError('A comment can\'t be empty.');
    this.event(id, actor, 'comment', { body: text }); this.db.prepare('UPDATE items SET updated_at = ? WHERE id = ?').run(nowIso(), id);
  }
  remove(id: string): void { this.need(id); this.db.prepare("DELETE FROM search WHERE kind = 'item' AND ref = ?").run(id); this.db.prepare('DELETE FROM items WHERE id = ?').run(id); }

  // ---- links and files ----
  addLink(id: string, otherId: string, kind: string, actor = 'owner'): void {
    const a = this.need(id), b = this.need(otherId);
    if (a.id === b.id) throw new WorkflowError('An item cannot link to itself.');
    if (!(LINK_KINDS as readonly string[]).includes(kind)) throw new WorkflowError(`A link is one of: ${LINK_KINDS.join(', ')}.`);
    const sym = kind === 'related' || kind === 'duplicate';
    const exists = this.db.prepare('SELECT 1 FROM item_links WHERE kind = ? AND ((item_id = ? AND other_id = ?) OR (? AND item_id = ? AND other_id = ?))').get(kind, a.id, b.id, sym ? 1 : 0, b.id, a.id);
    if (exists) return;
    this.db.prepare('INSERT INTO item_links (item_id, other_id, kind) VALUES (?,?,?)').run(a.id, b.id, kind);
    this.event(a.id, actor, 'linked', { kind, with: b.number, title: b.title }); this.event(b.id, actor, 'linked', { kind, from: a.number, title: a.title });
  }
  removeLink(id: string, otherId: string, kind: string): void {
    this.db.prepare('DELETE FROM item_links WHERE kind = ? AND ((item_id = ? AND other_id = ?) OR (item_id = ? AND other_id = ?))').run(kind, id, otherId, otherId, id);
  }
  links(id: string): ItemLink[] {
    const q = (sql: string, direction: 'out' | 'in') => (this.db.prepare(sql).all(id) as Row[]).map((r) => ({ kind: r.kind as string, direction, item: { id: r.id as string, number: (r.number as number) ?? 0, title: r.title as string, state: r.state as string } }));
    return [...q('SELECT l.kind, i.id, i.number, i.title, i.state FROM item_links l JOIN items i ON i.id = l.other_id WHERE l.item_id = ? ORDER BY l.rowid', 'out'),
      ...q('SELECT l.kind, i.id, i.number, i.title, i.state FROM item_links l JOIN items i ON i.id = l.item_id WHERE l.other_id = ? ORDER BY l.rowid', 'in')];
  }
  addFile(id: string, f: { name: string; path: string; size: number; mime: string }): ItemFile {
    this.need(id); const at = nowIso();
    const r = this.db.prepare('INSERT INTO item_files (item_id, name, path, size, mime, at) VALUES (?,?,?,?,?,?)').run(id, f.name, f.path, f.size, f.mime, at);
    this.event(id, 'owner', 'file_added', { name: f.name, size: f.size }); this.db.prepare('UPDATE items SET updated_at = ? WHERE id = ?').run(at, id);
    return { id: Number(r.lastInsertRowid), itemId: id, name: f.name, path: f.path, size: f.size, mime: f.mime, at };
  }
  private toFile = (r: Row): ItemFile => ({ id: r.id as number, itemId: r.item_id as string, name: r.name as string, path: r.path as string, size: r.size as number, mime: r.mime as string, at: r.at as string });
  files(id: string): ItemFile[] { return (this.db.prepare('SELECT * FROM item_files WHERE item_id = ? ORDER BY id').all(id) as Row[]).map(this.toFile); }
  file(fileId: number): ItemFile | undefined { const r = this.db.prepare('SELECT * FROM item_files WHERE id = ?').get(fileId) as Row | undefined; return r ? this.toFile(r) : undefined; }
  removeFile(fileId: number): ItemFile | undefined { const f = this.file(fileId); if (f) { this.db.prepare('DELETE FROM item_files WHERE id = ?').run(fileId); this.event(f.itemId, 'owner', 'file_removed', { name: f.name }); } return f; }

  detail(id: string): ItemDetail {
    const item = this.need(id);
    return { item, workflow: findWorkflow(this.db, item.pipelineId) ?? null, events: this.events(id), links: this.links(id), files: this.files(id) };
  }
  /** Distinct tags and assignees in use (for the filter menus). */
  facets(): { tags: string[]; assignees: string[]; workflows: Workflow[] } {
    const tags = (this.db.prepare("SELECT DISTINCT j.value AS t FROM items, json_each(items.tags) j WHERE items.state = 'open' ORDER BY 1").all() as { t: string }[]).map((r) => r.t);
    const assignees = (this.db.prepare("SELECT DISTINCT assignee FROM items WHERE assignee != '' ORDER BY 1").all() as { assignee: string }[]).map((r) => r.assignee);
    return { tags, assignees, workflows: listWorkflows(this.db) };
  }
  event(itemId: string, actor: string, type: string, data: Record<string, unknown> = {}): void {
    this.db.prepare('INSERT INTO item_events (item_id, at, actor, type, data) VALUES (?,?,?,?,?)').run(itemId, nowIso(), actor, type, JSON.stringify(data));
  }
  events(itemId: string): { at: string; actor: string; type: string; data: unknown }[] {
    return (this.db.prepare('SELECT * FROM item_events WHERE item_id = ? ORDER BY id').all(itemId) as Row[]).map((e) => ({ at: e.at as string, actor: e.actor as string, type: e.type as string, data: JSON.parse(e.data as string) }));
  }
  private index(item: Item): void {
    this.db.prepare("DELETE FROM search WHERE kind = 'item' AND ref = ?").run(item.id);
    if (item.state === 'open') this.db.prepare("INSERT INTO search (kind, ref, title, body) VALUES ('item', ?, ?, ?)").run(item.id, item.title, item.detail);
  }
  /** Open items most likely to be touched by `text`: keyword matches first, topped up with the most recent. */
  candidates(text: string, limit = 25): Item[] {
    const out = new Map<string, Item>();
    const q = ftsQuery(text);
    if (q) {
      const refs = this.db.prepare("SELECT ref FROM search WHERE kind = 'item' AND search MATCH ? ORDER BY bm25(search) LIMIT ?").all(q, limit) as { ref: string }[];
      for (const r of refs) { const it = this.get(r.ref); if (it && it.state === 'open') out.set(it.id, it); }
    }
    if (out.size < limit) {
      for (const it of this.list({ state: 'open', limit: 200 }).reverse()) { if (out.size >= limit) break; out.set(it.id, it); }
    }
    return [...out.values()];
  }
}
