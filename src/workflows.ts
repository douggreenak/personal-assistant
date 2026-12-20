import type { Db } from './db.ts';

/** A workflow (formerly "pipeline"): an ordered list of stages plus the custom fields its items carry.
 *  The last stage always means "closed". Workflows live in the main database and are edited from the web UI / iPhone app. */
export interface Stage { id: string; label: string }
export type FieldType = 'text' | 'number' | 'date' | 'select' | 'checkbox';
export interface FieldDef { id: string; label: string; type: FieldType; options?: string[] }
export interface Workflow { id: string; name: string; stages: Stage[]; fields: FieldDef[]; isDefault: boolean }
export const FIELD_TYPES: FieldType[] = ['text', 'number', 'date', 'select', 'checkbox'];

export class WorkflowError extends Error { status = 400; constructor(msg: string, status = 400) { super(msg); this.status = status; } }

export const DEFAULT_STAGES: Stage[] = [
  { id: 'reported', label: 'Reported' }, { id: 'diagnosing', label: 'Diagnosing' }, { id: 'waiting_on_parts', label: 'Waiting on parts' },
  { id: 'fix_applied', label: 'Fix applied' }, { id: 'verified', label: 'Verified' }, { id: 'closed', label: 'Closed' },
];
export const WORK_STAGES: Stage[] = [
  { id: 'todo', label: 'To do' }, { id: 'in_progress', label: 'In progress' }, { id: 'review', label: 'Review' }, { id: 'done', label: 'Done' },
];
/** The workflow a plain task moves into when it gets a stage or is partly done. */
export const PROMOTE_KEY = 'workflow.promote';

type Row = Record<string, unknown>;
const toWorkflow = (r: Row): Workflow => ({ id: r.id as string, name: r.name as string, stages: JSON.parse(r.stages as string), fields: JSON.parse((r.fields as string) || '[]'), isDefault: !!r.is_default });

/** Makes sure the two starting workflows exist (never overwrites anything the owner changed). */
export function seedWorkflows(db: Db): void {
  const n = (db.prepare('SELECT COUNT(*) AS n FROM pipelines').get() as { n: number }).n;
  if (n === 0) {
    db.prepare('INSERT INTO pipelines (id, name, stages, fields, is_default, sort) VALUES (?,?,?,?,1,0)').run('it', 'IT ticket', JSON.stringify(DEFAULT_STAGES), '[]');
    db.prepare('INSERT INTO pipelines (id, name, stages, fields, is_default, sort) VALUES (?,?,?,?,0,1)').run('work', 'Work item', JSON.stringify(WORK_STAGES), '[]');
  }
}

export const listWorkflows = (db: Db): Workflow[] => (db.prepare('SELECT * FROM pipelines ORDER BY is_default DESC, sort, name').all() as Row[]).map(toWorkflow);
export function getWorkflow(db: Db, id: string): Workflow {
  const r = db.prepare('SELECT * FROM pipelines WHERE id = ?').get(id) as Row | undefined;
  if (!r) throw new WorkflowError('Workflow not found.', 404);
  return toWorkflow(r);
}
export const findWorkflow = (db: Db, id: string | null | undefined): Workflow | undefined => { if (!id) return undefined; const r = db.prepare('SELECT * FROM pipelines WHERE id = ?').get(id) as Row | undefined; return r ? toWorkflow(r) : undefined; };
/** The workflow the assistant files IT-style tickets in. */
export function defaultWorkflow(db: Db): Workflow {
  const r = (db.prepare('SELECT * FROM pipelines WHERE is_default = 1').get() ?? db.prepare('SELECT * FROM pipelines ORDER BY sort LIMIT 1').get()) as Row | undefined;
  if (!r) { seedWorkflows(db); return defaultWorkflow(db); }
  return toWorkflow(r);
}
/** The workflow a plain task is promoted into (the "work" workflow unless the owner picked another). */
export function promoteWorkflow(db: Db): Workflow {
  const k = (db.prepare('SELECT value FROM kv WHERE key = ?').get(PROMOTE_KEY) as { value: string } | undefined)?.value;
  return findWorkflow(db, k) ?? findWorkflow(db, 'work') ?? defaultWorkflow(db);
}

export function parseStages(v: unknown): Stage[] {
  if (!Array.isArray(v) || v.length < 2 || v.length > 20) throw new WorkflowError('A workflow needs 2 to 20 stages.');
  const seen = new Set<string>();
  return v.map((s) => {
    const label = typeof (s as Stage)?.label === 'string' ? (s as Stage).label.trim() : '';
    if (!label || label.length > 60) throw new WorkflowError('Every stage needs a name (up to 60 characters).');
    let id = typeof (s as Stage)?.id === 'string' && (s as Stage).id ? (s as Stage).id : slug(label);
    if (!/^[a-z0-9_]{1,40}$/.test(id)) id = slug(id);
    let u = id, i = 2; while (seen.has(u)) u = `${id}_${i++}`;   // the same name twice still gets its own id
    seen.add(u);
    return { id: u, label };
  });
}
const slug = (s: string): string => (s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'stage');

export function parseFields(v: unknown): FieldDef[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > 30) throw new WorkflowError('Up to 30 custom fields per workflow.');
  const seen = new Set<string>();
  return v.map((f) => {
    const label = typeof (f as FieldDef)?.label === 'string' ? (f as FieldDef).label.trim() : '';
    if (!label || label.length > 60) throw new WorkflowError('Every field needs a name (up to 60 characters).');
    const type = (f as FieldDef).type;
    if (!FIELD_TYPES.includes(type)) throw new WorkflowError(`A field type must be one of: ${FIELD_TYPES.join(', ')}.`);
    let id = typeof (f as FieldDef).id === 'string' && /^[a-z0-9_]{1,40}$/.test((f as FieldDef).id) ? (f as FieldDef).id : slug(label);
    let u = id, i = 2; while (seen.has(u)) u = `${id}_${i++}`; seen.add(u);
    const def: FieldDef = { id: u, label, type };
    if (type === 'select') {
      const opts = Array.isArray((f as FieldDef).options) ? (f as FieldDef).options!.map((o) => String(o).trim()).filter(Boolean) : [];
      if (!opts.length || opts.length > 50) throw new WorkflowError(`The pick-list "${label}" needs 1 to 50 choices.`);
      def.options = [...new Set(opts)];
    }
    return def;
  });
}

export function createWorkflow(db: Db, input: Row): Workflow {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 80) throw new WorkflowError('A workflow needs a name (up to 80 characters).');
  let id = slug(name); let n = 2; while (findWorkflow(db, id)) id = `${slug(name)}_${n++}`.slice(0, 40);
  const stages = input.stages === undefined ? WORK_STAGES : parseStages(input.stages);
  const fields = parseFields(input.fields);
  const sort = ((db.prepare('SELECT MAX(sort) AS m FROM pipelines').get() as { m: number | null }).m ?? 0) + 1;
  try { db.prepare('INSERT INTO pipelines (id, name, stages, fields, is_default, sort) VALUES (?,?,?,?,0,?)').run(id, name, JSON.stringify(stages), JSON.stringify(fields), sort); }
  catch { throw new WorkflowError('A workflow with that name already exists.', 409); }
  return getWorkflow(db, id);
}

/** Rename and/or change stages and fields. A stage that items still sit in can't be dropped unless `moveStages` says where they go.
 *  `moveStages` is { oldStageId: newStageId }. Items in a stage that becomes the last (or stops being it) are closed/reopened to match. */
export function updateWorkflow(db: Db, id: string, input: Row): Workflow {
  const cur = getWorkflow(db, id);
  const name = typeof input.name === 'string' && input.name.trim() ? input.name.trim().slice(0, 80) : cur.name;
  const stages = input.stages === undefined ? cur.stages : parseStages(input.stages);
  const fields = input.fields === undefined ? cur.fields : parseFields(input.fields);
  const move = (input.moveStages ?? {}) as Record<string, string>;
  const keep = new Set(stages.map((s) => s.id));
  const used = db.prepare('SELECT stage_id, COUNT(*) AS n FROM items WHERE pipeline_id = ? AND stage_id IS NOT NULL GROUP BY stage_id').all(id) as { stage_id: string; n: number }[];
  const stuck = used.filter((u) => !keep.has(u.stage_id) && !keep.has(move[u.stage_id]));
  if (stuck.length) throw new WorkflowError(`${stuck.map((u) => `${u.n} item(s) are in "${cur.stages.find((s) => s.id === u.stage_id)?.label ?? u.stage_id}"`).join(', ')}. Choose where they should go first.`, 409);
  db.exec('BEGIN');
  try {
    const label = (sid: string) => stages.find((s) => s.id === sid)?.label ?? sid;
    for (const u of used) { const to = move[u.stage_id]; if (!keep.has(u.stage_id) && keep.has(to)) db.prepare('UPDATE items SET stage_id = ?, stage_label = ? WHERE pipeline_id = ? AND stage_id = ?').run(to, label(to), id, u.stage_id); }
    for (const s of stages) db.prepare('UPDATE items SET stage_label = ? WHERE pipeline_id = ? AND stage_id = ?').run(s.label, id, s.id);   // renamed stages show their new name
    const last = stages[stages.length - 1].id; const t = new Date().toISOString();
    db.prepare("UPDATE items SET state = 'open', closed_at = NULL WHERE pipeline_id = ? AND stage_id != ? AND state = 'done'").run(id, last);
    db.prepare("UPDATE items SET state = 'done', closed_at = COALESCE(closed_at, ?) WHERE pipeline_id = ? AND stage_id = ? AND state = 'open'").run(t, id, last);
    db.prepare('UPDATE pipelines SET name = ?, stages = ?, fields = ? WHERE id = ?').run(name, JSON.stringify(stages), JSON.stringify(fields), id);
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch { /* none open */ } if (e instanceof WorkflowError) throw e; throw new WorkflowError('Could not save that workflow (is the name already used?).', 409); }
  return getWorkflow(db, id);
}

export function setDefaultWorkflow(db: Db, id: string): void { getWorkflow(db, id); db.prepare('UPDATE pipelines SET is_default = (id = ?)').run(id); }
export function deleteWorkflow(db: Db, id: string): void {
  getWorkflow(db, id);
  const n = (db.prepare('SELECT COUNT(*) AS n FROM items WHERE pipeline_id = ?').get(id) as { n: number }).n;
  if (n) throw new WorkflowError(`${n} item(s) still use this workflow. Move them to another workflow first.`, 409);
  if (listWorkflows(db).length <= 1) throw new WorkflowError('You need at least one workflow.', 409);
  const wasDefault = defaultWorkflow(db).id === id;
  db.prepare('DELETE FROM pipelines WHERE id = ?').run(id);
  if (wasDefault) setDefaultWorkflow(db, listWorkflows(db)[0].id);
}

/** Checks values for custom fields against the workflow's definitions. Unknown ids are dropped; empty values clear a field. */
export function cleanFieldValues(wf: Workflow | undefined, input: unknown, current: Record<string, unknown> = {}): Record<string, unknown> {
  if (input === undefined) return current;
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new WorkflowError('fields must be an object.');
  const out = { ...current };
  for (const [k, raw] of Object.entries(input as Record<string, unknown>)) {
    const def = wf?.fields.find((f) => f.id === k); if (!def) continue;
    if (raw === null || raw === '' || raw === undefined) { delete out[k]; continue; }
    if (def.type === 'number') { const n = Number(raw); if (!Number.isFinite(n)) throw new WorkflowError(`"${def.label}" must be a number.`); out[k] = n; }
    else if (def.type === 'checkbox') out[k] = raw === true || raw === 'true' || raw === 1;
    else if (def.type === 'date') { if (typeof raw !== 'string' || Number.isNaN(Date.parse(raw))) throw new WorkflowError(`"${def.label}" must be a date.`); out[k] = raw.slice(0, 10); }
    else if (def.type === 'select') { if (!def.options?.includes(String(raw))) throw new WorkflowError(`"${def.label}" must be one of: ${def.options?.join(', ')}.`); out[k] = String(raw); }
    else { if (typeof raw !== 'string' || raw.length > 2000) throw new WorkflowError(`"${def.label}" must be text (up to 2000 characters).`); out[k] = raw; }
  }
  return out;
}
