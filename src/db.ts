import { DatabaseSync } from 'node:sqlite';
import { seedWorkflows } from './workflows.ts';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type Db = DatabaseSync;

const MIGRATIONS: string[] = [`
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,              -- mac | gmail | chat | chat-read | voice | connector:<name>
  source_id TEXT NOT NULL,
  sender TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  received_at TEXT NOT NULL,
  processed_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  retry_at TEXT,                     -- lease while being processed, then backoff after a failure
  error TEXT,
  UNIQUE(source, source_id)
);
CREATE INDEX messages_pending ON messages(processed_at, id);
CREATE TABLE items (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,                -- ticket | reminder | task
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'open',-- open | done | dropped
  stage_id TEXT,
  stage_label TEXT,
  due_at TEXT,
  priority TEXT NOT NULL DEFAULT 'normal',
  backend TEXT NOT NULL DEFAULT 'local',  -- local | ticketing | canopy
  backend_ref TEXT,
  class_id TEXT,
  external_key TEXT UNIQUE,          -- dedupe key for generated items (e.g. canopy alerts)
  source_message_id INTEGER REFERENCES messages(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  acked_at TEXT,
  snooze_until TEXT,
  next_nag_at TEXT,
  nag_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX items_open ON items(state, kind);
CREATE TABLE item_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  at TEXT NOT NULL, actor TEXT NOT NULL, type TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  kind TEXT NOT NULL,                -- action | connector
  summary TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  payload TEXT NOT NULL,
  message_id INTEGER,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | approved | rejected
  decided_at TEXT, decided_by TEXT,
  notified INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE connectors (
  id TEXT PRIMARY KEY, manifest TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'proposed', -- proposed | approved | enabled | disabled
  created_at TEXT NOT NULL, last_run_at TEXT, last_error TEXT
);
CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE VIRTUAL TABLE search USING fts5(kind UNINDEXED, ref UNINDEXED, title, body, tokenize = 'porter unicode61');
CREATE TABLE docs (path TEXT PRIMARY KEY, mtime TEXT NOT NULL, chunks INTEGER NOT NULL);
CREATE TABLE doc_rows (path TEXT NOT NULL, fts_rowid INTEGER NOT NULL);
CREATE INDEX doc_rows_path ON doc_rows(path);
`, `
CREATE TABLE attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '', media_type TEXT NOT NULL, data BLOB NOT NULL
);
CREATE INDEX attachments_msg ON attachments(message_id);
`, `
CREATE TABLE code_projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL);
CREATE TABLE code_sessions (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES code_projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL, ai_title TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', permission_mode TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL, started_at TEXT, desired INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX code_sessions_project ON code_sessions(project_id);
`, `
ALTER TABLE messages ADD COLUMN thread TEXT NOT NULL DEFAULT '';        -- the conversation it belongs to (a text chat, an e-mail thread, a chat space)
ALTER TABLE messages ADD COLUMN counterpart TEXT NOT NULL DEFAULT '';   -- the other side: who the owner wrote to, or who wrote to the owner
CREATE INDEX messages_thread ON messages(thread, id);
CREATE TABLE message_items (message_id INTEGER NOT NULL, item_id TEXT NOT NULL, op TEXT NOT NULL, PRIMARY KEY (message_id, item_id, op));
CREATE INDEX message_items_item ON message_items(item_id);
`, `
CREATE TABLE code_queue (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL);   -- Code-tab messages waiting for Claude to be free; survives a restart
CREATE INDEX code_queue_key ON code_queue(key);
`, `
  CREATE TABLE llm_usage (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, purpose TEXT NOT NULL, model TEXT NOT NULL DEFAULT '', input INTEGER NOT NULL DEFAULT 0, output INTEGER NOT NULL DEFAULT 0, cache_read INTEGER NOT NULL DEFAULT 0, cache_write INTEGER NOT NULL DEFAULT 0, cost REAL NOT NULL DEFAULT 0, ms INTEGER NOT NULL DEFAULT 0, chars INTEGER NOT NULL DEFAULT 0, ok INTEGER NOT NULL DEFAULT 1);
  CREATE INDEX llm_usage_at ON llm_usage (at);
`, `
-- UNUSED (credentials moved to a plain file); kept so existing databases keep their schema version.
CREATE TABLE credentials (
  name TEXT PRIMARY KEY,             -- UPPER_SNAKE, e.g. GITHUB_PAT
  service TEXT NOT NULL DEFAULT '', username TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
  secret TEXT NOT NULL,              -- AES-256-GCM, "v1.<iv>.<tag>.<ciphertext>" (base64url); the key lives in data/credentials.key, never in the database
  created_by TEXT NOT NULL DEFAULT '', updated_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE credential_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, agent TEXT NOT NULL, action TEXT NOT NULL, name TEXT NOT NULL);   -- who saved / read / deleted what; never the value
CREATE INDEX credential_log_name ON credential_log(name, id);
`, `
CREATE TABLE contacts (key TEXT PRIMARY KEY, name TEXT NOT NULL, raw TEXT NOT NULL DEFAULT '');   -- Google Contacts: 'p:<last 10 digits>' or 'e:<email>' -> display name
`, `
-- Code tab Usage page: token totals per session, day and model, kept for all time (never pruned), so history survives deleted sessions and transcripts.
CREATE TABLE code_usage (session_id TEXT NOT NULL, day TEXT NOT NULL, model TEXT NOT NULL, project_id TEXT NOT NULL DEFAULT '', project_name TEXT NOT NULL DEFAULT '', session_title TEXT NOT NULL DEFAULT '',
  input INTEGER NOT NULL DEFAULT 0, output INTEGER NOT NULL DEFAULT 0, cache_read INTEGER NOT NULL DEFAULT 0, cache_write INTEGER NOT NULL DEFAULT 0, messages INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (session_id, day, model));
CREATE INDEX code_usage_day ON code_usage(day);
`, `
-- One record for tasks and tickets: tasks are the light form, tickets add a workflow stage, progress, people, tags, custom fields, links and files.
ALTER TABLE items ADD COLUMN number INTEGER;                       -- the human number (#12); NULL until assigned at startup
ALTER TABLE items ADD COLUMN pipeline_id TEXT;                     -- the workflow (NULL = a plain task)
ALTER TABLE items ADD COLUMN assignee TEXT NOT NULL DEFAULT '';
ALTER TABLE items ADD COLUMN requester TEXT NOT NULL DEFAULT '';
ALTER TABLE items ADD COLUMN category TEXT NOT NULL DEFAULT '';
ALTER TABLE items ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';
ALTER TABLE items ADD COLUMN progress INTEGER NOT NULL DEFAULT 0;
ALTER TABLE items ADD COLUMN fields TEXT NOT NULL DEFAULT '{}';    -- custom field values { fieldId: value }
ALTER TABLE items ADD COLUMN closed_at TEXT;
CREATE UNIQUE INDEX items_number ON items(number);
CREATE TABLE pipelines (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, stages TEXT NOT NULL, fields TEXT NOT NULL DEFAULT '[]', is_default INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0);   -- workflows; the last stage means closed
CREATE TABLE item_links (item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE, other_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE, kind TEXT NOT NULL, PRIMARY KEY (item_id, other_id, kind));
CREATE INDEX item_links_other ON item_links(other_id);
CREATE TABLE item_files (id INTEGER PRIMARY KEY AUTOINCREMENT, item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE, name TEXT NOT NULL, path TEXT NOT NULL, size INTEGER NOT NULL, mime TEXT NOT NULL DEFAULT '', at TEXT NOT NULL);
CREATE INDEX item_files_item ON item_files(item_id);
`, `
-- Usage reported by Claude Code on OTHER machines (see src/code/remoteusage.ts): '' = this machine.
ALTER TABLE code_usage ADD COLUMN machine TEXT NOT NULL DEFAULT '';
`, `
-- Unused now (it fed an estimate of usage from other computers, since removed). Migrations are applied by position, so it stays.
CREATE TABLE code_plan_samples (at INTEGER NOT NULL, label TEXT NOT NULL, percent INTEGER NOT NULL, resets TEXT NOT NULL, local_cost REAL NOT NULL, PRIMARY KEY (at, label));
`, `
-- Token usage typed in by hand on the Usage page (see src/code/usagemanual.ts).
CREATE TABLE usage_manual (id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL, model TEXT NOT NULL DEFAULT '', device TEXT NOT NULL DEFAULT '', input INTEGER NOT NULL DEFAULT 0, output INTEGER NOT NULL DEFAULT 0, cache_read INTEGER NOT NULL DEFAULT 0, cache_write INTEGER NOT NULL DEFAULT 0);
`];

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const { user_version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  for (let v = user_version; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try { db.exec(MIGRATIONS[v]); db.exec(`PRAGMA user_version = ${v + 1}`); db.exec('COMMIT'); }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  seedWorkflows(db);
  return db;
}

export const kvGet = (db: Db, key: string): string | undefined =>
  (db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined)?.value;
export const kvSet = (db: Db, key: string, value: string): void => {
  db.prepare('INSERT INTO kv (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
};
export const nowIso = (): string => new Date().toISOString();

/** Builds a safe FTS5 MATCH expression (OR of quoted prefix terms) from free text. */
export function ftsQuery(text: string, max = 12): string | null {
  const words = [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])].slice(0, max);
  return words.length ? words.map((w) => `"${w}"*`).join(' OR ') : null;
}
