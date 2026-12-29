import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { Ctx } from '../ctx.ts';
import { sniffImage } from '../images.ts';
import { ALLOWED_KEYS, makeTmux, parseRawInput, type Snapshot, type Tmux } from './tmux.ts';
import { parseScreen, stillTyped, screenSig, promptSuggestion, parseUsageScreen, resetInZone, askTab, type ScreenInfo } from './screen.ts';
import { pastConversations, type Past } from './workspace.ts';
import { estimateElsewhere, type PlanSample } from './elsewhere.ts';
import { currentSessionId, pendingTyped, estimateCost, readBack, readDelta, scanUsage, scanUsageInc, newUsageState, metaOf, type UsageState, transcriptPath, type Msg, type UsageRow } from './transcript.ts';

export const PERMISSION_MODES = ['manual', 'acceptEdits', 'auto', 'plan', 'dontAsk', 'bypassPermissions'] as const;
export class CodeError extends Error { status = 400; constructor(m: string, status = 400) { super(m); this.status = status; } }

export interface ProjectRow { id: string; name: string; path: string; rel: string; createdAt: string }
export interface SessionRow { id: string; projectId: string; title: string; aiTitle: string; model: string; permissionMode: string; createdAt: string; startedAt: string | null; desired: boolean }
const tmuxName = (id: string) => `cc-${id}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const tm = (ctx: Ctx): Tmux => makeTmux(ctx.cfg.code.tmuxBin, ctx.cfg.code.socket);

function enabled(ctx: Ctx): void { if (!ctx.cfg.code.enabled) throw new CodeError('The Code tab is turned off (Settings → Code).', 403); }
async function needTmux(ctx: Ctx): Promise<Tmux> { enabled(ctx); const t = tm(ctx); if (!(await t.available())) throw new CodeError('tmux is not installed on the server, so sessions cannot run.', 503); return t; }

// ---------- folders (everything stays inside the projects folder) ----------
export function rootDir(ctx: Ctx): string { const r = resolve(ctx.cfg.code.root); mkdirSync(r, { recursive: true }); return realpathSync(r); }
/** Resolves a folder given relative to the projects folder (or absolute inside it); refuses anything that escapes, symlinks included. */
export function resolveInRoot(ctx: Ctx, input: string): string {
  const root = rootDir(ctx); const raw = String(input ?? '').trim();
  const inside = (p: string) => p === root || p.startsWith(root + sep);
  const abs = isAbsolute(raw) ? resolve(raw) : resolve(root, raw);
  if (!inside(abs)) throw new CodeError('That folder is outside the projects folder.');
  let probe = abs; while (!existsSync(probe) && probe !== root) probe = dirname(probe);
  if (!inside(realpathSync(probe))) throw new CodeError('That folder is outside the projects folder.');
  return abs;
}
export function listFolders(ctx: Ctx, rel: string): { path: string; parent: string | null; dirs: { name: string; rel: string }[] } {
  const root = rootDir(ctx); const dir = resolveInRoot(ctx, rel || root); if (!existsSync(dir)) throw new CodeError('No such folder.', 404);
  const dirs = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.') && d.name !== 'node_modules').map((d) => ({ name: d.name, rel: relative(root, join(dir, d.name)) })).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 300);
  return { path: relative(root, dir), parent: dir === root ? null : relative(root, dirname(dir)), dirs };
}

// ---------- projects ----------
const toProject = (ctx: Ctx, r: Record<string, unknown>): ProjectRow => ({ id: r.id as string, name: r.name as string, path: r.path as string, rel: relative(rootDir(ctx), r.path as string) || '.', createdAt: r.created_at as string });
export const listProjects = (ctx: Ctx): ProjectRow[] => (ctx.db.prepare('SELECT * FROM code_projects ORDER BY created_at').all() as Record<string, unknown>[]).map((r) => toProject(ctx, r));
export function getProject(ctx: Ctx, id: string): ProjectRow { const r = ctx.db.prepare('SELECT * FROM code_projects WHERE id = ?').get(id) as Record<string, unknown> | undefined; if (!r) throw new CodeError('No such project.', 404); return toProject(ctx, r); }

function git(args: string[], cwd: string): Promise<string> {
  return new Promise((res, rej) => execFile('git', args, { cwd, timeout: 180000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, maxBuffer: 4 * 1024 * 1024 }, (e, out, err) => (e ? rej(new CodeError(`git: ${(err || e.message).trim().split('\n').slice(-2).join(' ').slice(0, 300)}`)) : res(out))));
}
export async function addProject(ctx: Ctx, o: { name?: string; folder: string; create?: boolean; cloneUrl?: string }): Promise<ProjectRow> {
  enabled(ctx);
  const folder = String(o.folder ?? '').trim(); if (!folder) throw new CodeError('Choose a folder.');
  const dir = resolveInRoot(ctx, folder);
  if (ctx.db.prepare('SELECT 1 FROM code_projects WHERE path = ?').get(dir)) throw new CodeError('That folder is already a project.');
  if (o.cloneUrl) {
    if (!/^https:\/\/[^\s]+$/.test(o.cloneUrl)) throw new CodeError('Only https:// repository URLs can be cloned.');
    if (existsSync(dir) && readdirSync(dir).length) throw new CodeError('That folder already has files in it — pick a new folder to clone into.');
    mkdirSync(dirname(dir), { recursive: true }); await git(['clone', '--depth', '50', '--', o.cloneUrl, dir], rootDir(ctx));
  } else if (!existsSync(dir)) {
    if (!o.create) throw new CodeError('That folder does not exist. Tick “create it” to make it.');
    mkdirSync(dir, { recursive: true });
  } else if (!statSync(dir).isDirectory()) throw new CodeError('That is a file, not a folder.');
  const id = randomUUID().slice(0, 8); const name = String(o.name ?? '').trim().slice(0, 60) || (dir === rootDir(ctx) ? 'Home folder' : basename(dir));
  ctx.db.prepare('INSERT INTO code_projects (id, name, path, created_at) VALUES (?,?,?,?)').run(id, name, dir, new Date().toISOString());
  return getProject(ctx, id);
}
export function renameProject(ctx: Ctx, id: string, name: string): ProjectRow { getProject(ctx, id); const n = String(name ?? '').trim().slice(0, 60); if (!n) throw new CodeError('Give it a name.'); ctx.db.prepare('UPDATE code_projects SET name = ? WHERE id = ?').run(n, id); return getProject(ctx, id); }
export async function removeProject(ctx: Ctx, id: string): Promise<void> {
  getProject(ctx, id); for (const s of listSessionRows(ctx, id)) await stopSession(ctx, s.id).catch(() => {});
  ctx.db.prepare('DELETE FROM code_projects WHERE id = ?').run(id);   // the folder and the conversation files stay on disk
}

// ---------- sessions ----------
const toSession = (r: Record<string, unknown>): SessionRow => ({ id: r.id as string, projectId: r.project_id as string, title: r.title as string, aiTitle: r.ai_title as string, model: r.model as string, permissionMode: r.permission_mode as string, createdAt: r.created_at as string, startedAt: (r.started_at as string) ?? null, desired: !!r.desired });
export const listSessionRows = (ctx: Ctx, projectId?: string): SessionRow[] => (projectId ? ctx.db.prepare('SELECT * FROM code_sessions WHERE project_id = ? ORDER BY created_at DESC').all(projectId) : ctx.db.prepare('SELECT * FROM code_sessions ORDER BY created_at DESC').all()).map((r) => toSession(r as Record<string, unknown>));
export function getSession(ctx: Ctx, id: string): SessionRow { const r = UUID.test(id) ? ctx.db.prepare('SELECT * FROM code_sessions WHERE id = ?').get(id) as Record<string, unknown> | undefined : undefined; if (!r) throw new CodeError('No such session.', 404); return toSession(r); }

/** New sessions start on Sonnet and skip every permission prompt unless the caller (or the owner's setting) says otherwise. */
export const DEFAULT_MODEL = 'sonnet';
export function createSession(ctx: Ctx, projectId: string, o: { title?: string; model?: string; permissionMode?: string }): SessionRow {
  enabled(ctx); getProject(ctx, projectId);
  const model = String(o.model ?? '').trim() || DEFAULT_MODEL; if (!/^[\w.\-[\]]{1,60}$/.test(model)) throw new CodeError('That model name is not valid.');
  const mode = String(o.permissionMode ?? '').trim() || (ctx.cfg.code.allowBypass ? 'bypassPermissions' : ''); if (mode && !(PERMISSION_MODES as readonly string[]).includes(mode)) throw new CodeError('Unknown permission mode.');
  if (mode === 'bypassPermissions' && !ctx.cfg.code.allowBypass) throw new CodeError('“Bypass permissions” is turned off (Settings → Code → Allow bypass).', 403);
  const n = (ctx.db.prepare('SELECT COUNT(*) n FROM code_sessions WHERE project_id = ?').get(projectId) as { n: number }).n + 1;
  const id = randomUUID(); const title = String(o.title ?? '').trim().slice(0, 80) || `Session ${n}`;
  ctx.db.prepare('INSERT INTO code_sessions (id, project_id, title, model, permission_mode, created_at) VALUES (?,?,?,?,?,?)').run(id, projectId, title, model, mode, new Date().toISOString());
  return getSession(ctx, id);
}
export function renameSession(ctx: Ctx, id: string, title: string): SessionRow { getSession(ctx, id); const t = String(title ?? '').trim().slice(0, 80); if (!t) throw new CodeError('Give it a name.'); ctx.db.prepare('UPDATE code_sessions SET title = ? WHERE id = ?').run(t, id); return getSession(ctx, id); }
/** Past conversations of a project's folder that are not already a session here. */
export function listPast(ctx: Ctx, projectId: string): Past[] {
  const p = getProject(ctx, projectId); const taken = new Set<string>();
  for (const s of listSessionRows(ctx)) { taken.add(s.id); taken.add(currentSessionId(ctx.cfg.code.configDir, p.path, s.id)); }
  return pastConversations(ctx.cfg.code.configDir, p.path, taken);
}
/** Takes a past conversation in as a session (same id), so starting it runs `claude --resume` on it. */
export function adoptConversation(ctx: Ctx, projectId: string, id: string): SessionRow {
  const c = listPast(ctx, projectId).find((x) => x.id === id); if (!c) throw new CodeError('That conversation is not available.', 404);
  const s = createSession(ctx, projectId, { title: c.title.slice(0, 80) }); ctx.db.prepare('UPDATE code_sessions SET id = ? WHERE id = ?').run(id, s.id); return getSession(ctx, id);
}
export async function deleteSession(ctx: Ctx, id: string): Promise<void> { getSession(ctx, id); await stopSession(ctx, id).catch(() => {}); ctx.db.prepare('DELETE FROM code_sessions WHERE id = ?').run(id); }

/** Makes Claude Code skip its first-run screens: onboarding done, and the folder trusted (the owner added it as a project on purpose). */
export function ensureClaudeConfig(ctx: Ctx, projectPath: string): void {
  const file = ctx.cfg.code.globalConfig; let j: Record<string, any> = {};   // eslint-disable-line @typescript-eslint/no-explicit-any
  try { j = JSON.parse(readFileSync(file, 'utf8')); } catch { /* new file */ }
  const before = JSON.stringify([j.hasCompletedOnboarding, j.theme, j.projects?.[projectPath]?.hasTrustDialogAccepted]);
  j.hasCompletedOnboarding = true; j.theme ??= 'dark'; j.projects ??= {}; j.projects[projectPath] ??= { allowedTools: [], mcpContextUris: [], mcpServers: {}, enabledMcpjsonServers: [], disabledMcpjsonServers: [] }; j.projects[projectPath].hasTrustDialogAccepted = true;
  if (JSON.stringify([j.hasCompletedOnboarding, j.theme, j.projects[projectPath].hasTrustDialogAccepted]) === before && existsSync(file)) return;
  mkdirSync(dirname(file), { recursive: true }); const tmp = `${file}.${randomUUID().slice(0, 6)}.tmp`; writeFileSync(tmp, JSON.stringify(j, null, 2), { mode: 0o600 }); renameSync(tmp, file);
}

const runningNames = async (t: Tmux): Promise<Set<string>> => new Set((await t.list()).filter((n) => n.startsWith('cc-')));

export async function startSession(ctx: Ctx, id: string, firstPrompt?: string): Promise<void> {
  const t = await needTmux(ctx); const s = getSession(ctx, id); const p = getProject(ctx, s.projectId);
  if (!existsSync(p.path)) throw new CodeError('The project folder no longer exists.');
  const running = await runningNames(t); if (running.has(tmuxName(id))) { ctx.db.prepare('UPDATE code_sessions SET desired = 1 WHERE id = ?').run(id); return; }
  const live = [...running].filter((n) => !n.startsWith('cc-probe')).length; if (live >= ctx.cfg.code.maxSessions) throw new CodeError(`${live} sessions are already running (the limit is ${ctx.cfg.code.maxSessions}). Stop one first.`);
  if (s.permissionMode === 'bypassPermissions' && !ctx.cfg.code.allowBypass) throw new CodeError('“Bypass permissions” is turned off (Settings → Code).', 403);
  ensureClaudeConfig(ctx, p.path);
  const resumed = !!transcriptPath(ctx.cfg.code.configDir, p.path, id);
  const argv = [ctx.cfg.code.claudeBin, ...(resumed ? ['--resume', currentSessionId(ctx.cfg.code.configDir, p.path, id)] : ['--session-id', id]), ...(s.model ? ['--model', s.model] : []), ...(s.permissionMode ? ['--permission-mode', s.permissionMode] : [])];
  await t.start(tmuxName(id), p.path, argv, ctx.cfg.code.claudeEnv);
  ctx.db.prepare('UPDATE code_sessions SET started_at = ?, desired = 1 WHERE id = ?').run(new Date().toISOString(), id);
  if (s.permissionMode === 'bypassPermissions') void acceptBypassWarning(ctx, id).catch(() => {});
  if (firstPrompt?.trim()) void sendWhenReady(ctx, id, firstPrompt).catch(() => {});
}
/** Claude Code asks once per start "are you sure?" before bypass mode; the owner already chose it, so answer "Yes, I accept" (never any other question). */
async function acceptBypassWarning(ctx: Ctx, id: string): Promise<void> {
  const t = tm(ctx); const name = tmuxName(id);
  for (let i = 0; i < 40; i++) {
    await sleep(500); if (!(await t.has(name))) return;
    const raw = await t.capture(name).catch(() => ''); const sc = parseScreen(raw);
    if (sc.state === 'idle' || sc.state === 'working') return;                      // already past it
    if (/Bypass Permissions mode/i.test(raw) && /Yes, I accept/i.test(raw)) {
      const m = /(\d)\.\s+Yes, I accept/i.exec(raw);
      if (m) { await t.keys(name, [m[1]]); await sleep(200); await t.keys(name, ['Enter']); return; }       // numbered menu: press its number
      if (/^\s*❯\s*(\d\.\s*)?No, exit/m.test(raw)) { await t.keys(name, ['Down']); await sleep(200); }        // un-numbered menu with the cursor on "No, exit": move to "Yes, I accept"
      await t.keys(name, ['Enter']); return;
    }
  }
}
export async function stopSession(ctx: Ctx, id: string): Promise<void> { getSession(ctx, id); const t = tm(ctx); await t.kill(tmuxName(id)); ctx.db.prepare('UPDATE code_sessions SET desired = 0 WHERE id = ?').run(id); }
export async function restartSession(ctx: Ctx, id: string): Promise<void> { await stopSession(ctx, id); await sleep(300); await startSession(ctx, id); }

/** Waits for the prompt box, then types the message (used for the "first prompt" given when a session is created). */
export async function sendWhenReady(ctx: Ctx, id: string, text: string, timeoutMs = 60000): Promise<void> {
  const t = tm(ctx); const end = Date.now() + timeoutMs;
  while (Date.now() < end) { if (!(await t.has(tmuxName(id)))) return; const sc = parseScreen(await t.capture(tmuxName(id))); if (sc.state === 'idle') return void (await sendMessage(ctx, id, text)); await sleep(700); }
}

// ---------- queueing: a message sent while Claude is busy waits here and goes in the moment the prompt box is free ----------
// (Typing it into the busy terminal left it stranded in the box.) One queue per session/pane, delivered in order, in memory only.
const waiting = new Map<string, { texts: string[]; draining: boolean }>();
export const queuedCount = (key: string): number => waiting.get(key)?.texts.length ?? 0;
/** The messages still waiting (shown dotted in the chat until they go in). */
export const queuedTexts = (key: string): string[] => [...(waiting.get(key)?.texts ?? [])];
/** Where a queue is kept between restarts (the database); optional so the queue itself stays testable on its own. */
export interface QueueStore { save(texts: string[]): void }
export const queueStore = (ctx: Ctx, key: string): QueueStore => ({ save: (texts) => { try {
  ctx.db.prepare('DELETE FROM code_queue WHERE key = ?').run(key);
  const ins = ctx.db.prepare('INSERT INTO code_queue (key, text, created_at) VALUES (?, ?, ?)'); const now = new Date().toISOString(); for (const t of texts) ins.run(key, t, now);
} catch (e) { console.error('[code] could not save the message queue', (e as Error).message); } } });
/** An idle-looking screen is only believed if it is still the same, and still idle, a moment later: a spinner that blinked out between two tool calls, or a screen that is still animating, is Claude at work. */
async function confirmedIdle(s: ScreenInfo | null, screen: () => Promise<ScreenInfo | null>): Promise<ScreenInfo | null> {
  if (!s || s.state !== 'idle') return s;
  for (let i = 0; i < 2; i++) {
    await sleep(200);
    let n: ScreenInfo | null; try { n = await screen(); } catch { return { state: 'unknown' }; }
    if (!n || n.state !== 'idle' || screenSig(n) !== screenSig(s)) return n && n.state === 'idle' ? { state: 'working' } : n;
  }
  return s;
}
/** A queued message is only ever removed once it was really delivered (or the session is gone for good): a failed delivery or an unreadable screen waits and tries again. */
function drain(key: string, q: { texts: string[]; draining: boolean }, screen: () => Promise<ScreenInfo | null>, deliver: (text: string) => Promise<void>, store?: QueueStore): void {
  if (q.draining) return;
  q.draining = true;
  void (async () => {
    const give = Date.now() + 6 * 3600_000;
    try {
      let odd = 0, gone = 0;
      while (q.texts.length && Date.now() < give) {
        await sleep(300);
        let s: ScreenInfo | null; try { s = await confirmedIdle(await screen(), screen); } catch { continue; }          // a read that failed is not "the session ended": look again
        if (!s) { if (++gone >= 30) { q.texts.length = 0; store?.save([]); break; } continue; }   // really gone only after ~9 seconds of it
        gone = 0;
        odd = s.state === 'unknown' ? odd + 1 : 0;                   // a screen we cannot read for a while (e.g. just after a compact) is not 'busy' forever
        if (s.state === 'idle' || odd >= 16) {
          odd = 0; const next = q.texts[0];
          try { await deliver(next); if (q.texts[0] === next) q.texts.shift(); store?.save(q.texts); }
          catch { /* it asked a question or hiccuped: keep it and try again when the prompt is free */ }
          // don't send the next one until Claude is seen to have started on this one (or it clearly never will, e.g. a command)
          for (let i = 0; i < 16 && q.texts.length; i++) { await sleep(150); const now = await screen().catch(() => null); if (now && now.state !== 'idle') break; }
        }
      }
    } finally { q.draining = false; if (!q.texts.length) waiting.delete(key); }
  })();
}
/** Sends now if the session is idle and nothing is ahead of it; otherwise queues it. Returns how many messages are waiting (0 = sent). */
export async function sendOrQueue(key: string, text: string, screen: () => Promise<ScreenInfo | null>, deliver: (text: string) => Promise<void>, store?: QueueStore): Promise<number> {
  const sc = await confirmedIdle(await screen(), screen);
  const q = waiting.get(key) ?? { texts: [], draining: false };
  if (!q.texts.length && sc && sc.state !== 'working') { await deliver(text); return 0; }
  if (q.texts.length >= 20) throw new CodeError('Too many messages are already waiting.');
  q.texts.push(text); waiting.set(key, q); store?.save(q.texts);   // (set again: the queue may have been dropped from the map while the screen was being read)
  drain(key, q, screen, deliver, store);
  return q.texts.length;
}
/** Takes one waiting message out so it is never sent. Matched by position AND text, so a stale click cannot remove a different message after the queue moved on. */
export function removeQueued(key: string, index: number, text: string, store?: QueueStore): boolean {
  const q = waiting.get(key); if (!q || q.texts[index] !== text) return false;
  q.texts.splice(index, 1); store?.save(q.texts); if (!q.texts.length && !q.draining) waiting.delete(key);
  return true;
}
/** Restores every queue saved in the database (managed sessions here; panes started outside the app via external.ts). */
export function restoreSavedQueues(ctx: Ctx, kind: 's' | 'x', mk: (id: string) => { screen: () => Promise<ScreenInfo | null>; deliver: (text: string) => Promise<void> }): number {
  let n = 0; let rows: { key: string; text: string }[] = [];
  try { rows = ctx.db.prepare('SELECT key, text FROM code_queue ORDER BY id').all() as unknown as { key: string; text: string }[]; } catch { return 0; }
  const by = new Map<string, string[]>(); for (const r of rows) if (r.key.startsWith(kind + ':')) by.set(r.key, [...(by.get(r.key) ?? []), r.text]);
  for (const [key, texts] of by) { try { const { screen, deliver } = mk(key.slice(2)); restoreQueue(key, texts, screen, deliver, queueStore(ctx, key)); n += texts.length; } catch { /* its session is gone */ } }
  return n;
}
/** After a restart: put the messages that were still waiting back in line (their sessions are started again by bootResume). */
export function restoreQueue(key: string, texts: string[], screen: () => Promise<ScreenInfo | null>, deliver: (text: string) => Promise<void>, store?: QueueStore): void {
  if (!texts.length || waiting.has(key)) return;
  const q = { texts: texts.slice(0, 20), draining: false }; waiting.set(key, q); drain(key, q, screen, deliver, store);
}

export async function sendMessage(ctx: Ctx, id: string, textIn: string): Promise<void> {
  const t = await needTmux(ctx); getSession(ctx, id); const text = String(textIn ?? '').replace(/\r\n?/g, '\n').replace(/\u0000/g, '').trim();
  if (!text) throw new CodeError('Type a message first.'); if (text.length > 30000) throw new CodeError('That message is too long.');
  const name = tmuxName(id); if (!(await t.has(name))) throw new CodeError('This session is stopped. Start it first.');
  const sc = parseScreen(await t.capture(name)); if (sc.state === 'permission' || sc.state === 'dialog') throw new CodeError('Claude is waiting for an answer (see the buttons above the message box).');
  await submitText(t, name, text, () => t.capture(name));
}
/** Types a message into Claude Code's prompt box and makes sure it is actually SUBMITTED. Two things used to leave it sitting unsent:
 *  an `@file` reference opens a file-suggestion popup that swallows Enter (a trailing space closes it), and Enter sent while a paste is still
 *  being processed is lost. So: type, close any popup, press Enter, then look — if the text is still in the box and Claude is not working, press Enter again. */
export async function submitText(t: Tmux, target: string, text: string, capture: () => Promise<string>): Promise<void> {
  const multi = text.includes('\n');
  if (multi) await t.paste(target, text); else await t.literal(target, text);
  await sleep(text.startsWith('/') ? 300 : multi ? 250 : 40);
  if (/@\S*$/.test(text)) { await t.literal(target, ' '); await sleep(150); }
  await t.keys(target, ['Enter']);
  const snippet = (text.trim().split('\n').pop() ?? '').trim().replace(/^!\s*/, '').slice(-30);
  for (const wait of snippet ? [200, 400, 600] : []) {
    await sleep(wait);
    const raw = await capture().catch(() => ''); if (!raw || parseScreen(raw).state === 'working') return;
    if (!stillTyped(raw, snippet)) return;                                // gone from the prompt box: it was sent
    await t.keys(target, ['Enter']);                                      // still sitting there (an extra Enter on an empty box does nothing)
  }
}
export function restoreManagedQueues(ctx: Ctx): number {
  return restoreSavedQueues(ctx, 's', (id) => { const name = tmuxName(id);
    return { screen: async () => { const t = tm(ctx); return (await t.has(name)) ? parseScreen(await t.capture(name)) : null; }, deliver: (text) => sendMessage(ctx, id, text) }; });
}
export const removeQueuedMessage = (ctx: Ctx, id: string, index: number, text: string): boolean => (getSession(ctx, id), removeQueued('s:' + id, index, text, queueStore(ctx, 's:' + id)));
/** What the Code tab calls: sends, or queues behind the work in progress. */
export async function sendOrQueueMessage(ctx: Ctx, id: string, text: string): Promise<number> {
  const t = await needTmux(ctx); getSession(ctx, id); const name = tmuxName(id);
  return sendOrQueue('s:' + id, text, async () => ((await t.has(name)) ? parseScreen(await t.capture(name)) : null), (m) => sendMessage(ctx, id, m), queueStore(ctx, 's:' + id));
}
/** Esc: stop what Claude is doing right now (the session stays up). */
export async function interrupt(ctx: Ctx, id: string): Promise<void> {
  const t = await needTmux(ctx); getSession(ctx, id); const name = tmuxName(id); if (!(await t.has(name))) throw new CodeError('This session is stopped.');
  await t.keys(name, ['Escape']);
}
const MODE_LABEL: Record<string, RegExp> = { manual: /manual mode/, acceptEdits: /accept edits/, auto: /auto mode/, plan: /plan mode/, dontAsk: /don.t ?ask/i, bypassPermissions: /bypass permissions/ };
/** Switch the permission mode of a running session the way a person does: Shift+Tab until the footer shows it. */
export async function setMode(ctx: Ctx, id: string, mode: string): Promise<string> {
  const t = await needTmux(ctx); getSession(ctx, id); const want = MODE_LABEL[mode]; if (!want) throw new CodeError('Unknown permission mode.');
  if (mode === 'bypassPermissions' && !ctx.cfg.code.allowBypass) throw new CodeError('“Bypass permissions” is turned off (Settings → Code → Allow bypass).', 403);
  const name = tmuxName(id); if (!(await t.has(name))) throw new CodeError('This session is stopped. Start it first.');
  for (let i = 0; i < 7; i++) {
    const sc = parseScreen(await t.capture(name)); if (sc.state === 'permission' || sc.state === 'dialog') throw new CodeError('Claude is waiting for an answer first.');
    if (sc.mode && want.test(sc.mode)) { ctx.db.prepare('UPDATE code_sessions SET permission_mode = ? WHERE id = ?').run(mode, id); return sc.mode; }
    await t.keys(name, ['BTab']); await sleep(350);
  }
  throw new CodeError('That mode is not available in this session right now (Claude Code only cycles through the modes it has enabled).');
}
/** Switch the model of a running session with Claude Code's own /model command. */
export async function setModel(ctx: Ctx, id: string, modelIn: string): Promise<void> {
  const model = String(modelIn ?? '').trim(); if (!/^[\w.\-[\]]{1,60}$/.test(model)) throw new CodeError('That model name is not valid.');
  await sendMessage(ctx, id, '/model ' + model); ctx.db.prepare('UPDATE code_sessions SET model = ? WHERE id = ?').run(model, id);
}
export async function pressKeys(ctx: Ctx, id: string, keys: unknown): Promise<void> {
  const t = await needTmux(ctx); getSession(ctx, id);
  const list = Array.isArray(keys) ? keys.map(String) : []; if (!list.length || list.length > 8 || list.some((k) => !ALLOWED_KEYS.has(k))) throw new CodeError('Those keys are not allowed.');
  const name = tmuxName(id); if (!(await t.has(name))) throw new CodeError('This session is stopped.');
  await t.keys(name, list);
}
export async function typeText(ctx: Ctx, id: string, text: string): Promise<void> {   // raw text into the terminal (no Enter): for answers typed into a dialog
  const t = await needTmux(ctx); getSession(ctx, id); const name = tmuxName(id); if (!(await t.has(name))) throw new CodeError('This session is stopped.');
  const s = String(text ?? '').slice(0, 500).replace(/[\r\n\u0000]/g, ''); if (s) await t.literal(name, s);
}
/** Raw terminal input (what a real keyboard sends) for the interactive terminal view. */
export async function sendRaw(ctx: Ctx, id: string, data: string): Promise<void> {
  const t = await needTmux(ctx); getSession(ctx, id); const name = tmuxName(id); if (!(await t.has(name))) throw new CodeError('This session is stopped.');
  await deliverRaw(t, name, data);
}
export async function deliverRaw(t: Tmux, target: string, data: string): Promise<void> {
  const d = String(data ?? '').slice(0, 20000); if (!d) return;
  if (d.length > 1 && !d.includes('\x1b') && /[\r\n]/.test(d.replace(/[\r\n]+$/, ''))) { await t.paste(target, d.replace(/\r\n?/g, '\n')); return; }   // a multi-line paste goes in as one paste, not as Enter presses
  for (const part of parseRawInput(d)) { if ('lit' in part) await t.literal(target, part.lit); else await t.keys(target, [part.key]); }
}
export async function terminalScreen(ctx: Ctx, id: string): Promise<{ running: boolean } & Partial<Snapshot>> {
  const t = await needTmux(ctx); getSession(ctx, id); const name = tmuxName(id); if (!(await t.has(name))) return { running: false };
  return { running: true, ...(await t.snapshot(name)) };
}
export async function resizeTerminal(ctx: Ctx, id: string, cols: number, rows: number): Promise<void> {
  const t = await needTmux(ctx); getSession(ctx, id); const name = tmuxName(id); if (await t.has(name)) await t.resize(name, cols, rows);
}
export async function screenText(ctx: Ctx, id: string, scrollback = 0): Promise<{ running: boolean; text: string }> {
  const t = await needTmux(ctx); getSession(ctx, id); const name = tmuxName(id); if (!(await t.has(name))) return { running: false, text: '' };
  return { running: true, text: await t.capture(name, Math.min(2000, Math.max(0, scrollback))) };
}

export interface Live { dialogText?: string; running: boolean; screen: ScreenInfo | null; msgs: Msg[]; next: number; start?: number; title: string; transcript: boolean; lastActivity: string | null; queue?: string[]; typed?: string[]; fileKey?: string }
/** For a question from Claude: say which step is showing, and (`fit`) make the window taller when choices are scrolled out of sight. */
export async function askExtras(t: Tmux, target: string, screen: ScreenInfo | null, fit: boolean): Promise<void> {
  const ask = screen?.permission?.ask; if (!ask) return;
  const sn = await t.snapshot(target).catch(() => null); if (!sn) return;
  ask.current = askTab(sn.text, ask.tabs);
  if (fit && ask.more && sn.rows < 100) await t.resize(target, sn.cols, 100).catch(() => {});
}
/** Presses the Next / Submit button under a tick-all-that-apply question: move down until the cursor is on it, then Enter. */
export async function pressSubmit(t: Tmux, target: string): Promise<void> {
  for (let i = 0; i < 14; i++) {
    const ask = parseScreen(await t.capture(target)).permission?.ask; if (!ask?.submit) throw new CodeError('There is nothing to submit right now.');
    if (ask.onSubmit) return void (await t.keys(target, ['Enter']));
    await t.keys(target, ['Down']); await sleep(120);
  }
  throw new CodeError('Could not reach the Submit button; use the terminal view.');
}
export async function askSubmit(ctx: Ctx, id: string): Promise<void> {
  const t = await needTmux(ctx); getSession(ctx, id); const name = tmuxName(id); if (!(await t.has(name))) throw new CodeError('This session is stopped.');
  await pressSubmit(t, name);
}

export async function live(ctx: Ctx, id: string, after: number, tail = 0, fit = false): Promise<Live> {
  const t = await needTmux(ctx); const s = getSession(ctx, id); const p = getProject(ctx, s.projectId);
  const name = tmuxName(id); const running = await t.has(name);
  const raw = running ? await t.capture(name).catch(() => '') : '';
  const screen = running ? parseScreen(raw) : null;
  if (screen?.state === 'idle') { const sn = await t.snapshot(name).catch(() => null); const sg = sn && sn.cursorVisible ? promptSuggestion(sn.text, sn.cursorX, sn.cursorY) : undefined; if (sg) screen.suggestion = sg; }
  await askExtras(t, name, screen, fit);
  const file = transcriptPath(ctx.cfg.code.configDir, p.path, id);
  let msgs: Msg[] = [], next = 0, last: string | null = null;
  let start = 0;
  if (file) { const d = tail ? readBack(file, tail) : readDelta(file, after); msgs = d.msgs; next = d.next; if ('start' in d) start = d.start; last = new Date(statSync(file).mtimeMs).toISOString(); }
  const title = [...msgs].reverse().find((m) => m.t === 'title') as { title: string } | undefined;
  if (title && title.title !== s.aiTitle) ctx.db.prepare('UPDATE code_sessions SET ai_title = ? WHERE id = ?').run(title.title, id);
  return { dialogText: screen && (screen.state === 'dialog' || screen.state === 'unknown') ? raw.replace(/\n{3,}/g, '\n\n').trimEnd().slice(-3000) : undefined, running, screen, msgs, next, start, title: title?.title ?? s.aiTitle, transcript: !!file, lastActivity: last, queue: queuedTexts('s:' + id), typed: file ? pendingTyped(file) : [], fileKey: file ? file.split('/').pop() : undefined };
}

export async function sessionSummaries(ctx: Ctx): Promise<{ id: string; running: boolean; state: string }[]> {
  if (!ctx.cfg.code.enabled) return [];
  const t = tm(ctx); const running = (await t.available()) ? await runningNames(t).catch(() => new Set<string>()) : new Set<string>();
  const out: { id: string; running: boolean; state: string }[] = [];
  for (const s of listSessionRows(ctx)) { const name = tmuxName(s.id); if (!running.has(name)) { out.push({ id: s.id, running: false, state: 'stopped' }); continue; }
    out.push({ id: s.id, running: true, state: parseScreen(await t.capture(name).catch(() => '')).state }); }
  return out;
}

/** What a local slash command (/context, /status…) printed on the terminal: the lines after its echoed "❯ /cmd", up to the next rule or empty prompt. The transcript does not keep these. */
export async function commandOutput(ctx: Ctx, id: string, cmd: string): Promise<string> {
  const t = await needTmux(ctx); getSession(ctx, id); const name = tmuxName(id); if (!(await t.has(name))) return '';
  return commandOutputOf(t, name, cmd);
}
export async function commandOutputOf(t: Tmux, name: string, cmd: string): Promise<string> {
  const lines = (await t.capture(name, 400)).split('\n'); const want = '❯ ' + String(cmd).trim(); let at = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (lines[i].trimEnd() === want || lines[i].trimEnd().startsWith(want + ' ')) { at = i; break; }
  if (at < 0) return '';
  const out: string[] = []; for (let i = at + 1; i < lines.length; i++) { const l = lines[i]; if (/^[─╌━]{8,}/.test(l.trim()) || /^❯/.test(l)) break; out.push(l.replace(/^\s*⎿\s{0,2}/, '').trimEnd()); }
  return out.join('\n').replace(/^\n+|\s+$/g, '').slice(0, 6000);
}

/** Older conversation lines (for "scroll up to load more"): the `limit` lines before byte offset `before`. */
export function history(ctx: Ctx, id: string, before: number, limit = 30): { msgs: Msg[]; start: number } {
  const s = getSession(ctx, id); const p = getProject(ctx, s.projectId); const file = transcriptPath(ctx.cfg.code.configDir, p.path, id);
  if (!file || before <= 0) return { msgs: [], start: 0 }; const r = readBack(file, Math.min(100, Math.max(1, limit)), before); return { msgs: r.msgs, start: r.start };
}

// ---------- slash commands ----------
// The commands of Claude Code 2.1.357, as its own "/" menu lists them.
const BUILTIN_COMMANDS: [string, string][] = [
  ['/add-dir', 'Add a working directory'],
  ['/autocompact', 'Set how full the context gets before auto-summarizing'],
  ['/background', 'Send this session to the background and free the terminal'],
  ['/batch', 'Plan a large change; background agents each open a PR'],
  ['/branch', 'Create a branch of the current conversation at this point'],
  ['/btw', 'Ask a side question without interrupting Claude'],
  ['/bug', 'Report a bug or share your session'],
  ['/cd', 'Move this session to a new working directory'],
  ['/changelog', 'View release notes'],
  ['/clear', 'Start a new session with empty context'],
  ['/code-review', 'Review the current diff or a PR for bugs'],
  ['/color', 'Set the prompt bar color for this session'],
  ['/compact', 'Free up context by summarizing the conversation so far'],
  ['/config', 'Open settings'],
  ['/context', 'Show what fills the context'],
  ['/copy', 'Copy the last response to clipboard'],
  ['/debug', 'Turn on debug logging and investigate problems'],
  ['/deep-research', 'Research a question on the web and write a cited report'],
  ['/diff', 'Show uncommitted changes'],
  ['/doctor', 'Health-check your setup and fix issues'],
  ['/effort', 'Set the model\'s effort level'],
  ['/exit', 'Exit the CLI'],
  ['/export', 'Export this session to a file or clipboard'],
  ['/fast', 'Toggle fast mode'],
  ['/feedback', 'Send feedback to Anthropic or report a bug'],
  ['/fewer-permission-prompts', 'Pre-approve safe read-only commands based on your usage'],
  ['/focus', 'Toggle focus view: just your prompt, summary, and response'],
  ['/fork', 'Copy this conversation into a new background session and keep working here'],
  ['/goal', 'Set a goal Claude checks before stopping'],
  ['/help', 'Show help and available commands'],
  ['/hooks', 'View hook configurations for tool events'],
  ['/ide', 'Manage IDE integrations and show status'],
  ['/init', 'Initialize a new CLAUDE.md file with codebase documentation'],
  ['/insights', 'Generate a report analyzing your Claude Code sessions'],
  ['/install-github-app', 'Set up Claude GitHub Actions for a repository'],
  ['/keybindings', 'Open your keyboard shortcuts file'],
  ['/list-agents', 'List subagents, teammates, and other Claude sessions you can message'],
  ['/login', 'Sign in with your Anthropic account'],
  ['/logout', 'Sign out from your Anthropic account'],
  ['/loop', 'Repeat a prompt or command on an interval (e.g. /loop 5m /foo)'],
  ['/mcp', 'Manage MCP servers'],
  ['/memory', 'Edit CLAUDE.md files and memory settings'],
  ['/mobile', 'Show QR code to download the Claude mobile app'],
  ['/model', 'Switch model'],
  ['/output-style', 'List output styles or switch to one'],
  ['/permissions', 'Manage allow and deny tool permission rules'],
  ['/plan', 'Turn on plan mode or view the plan'],
  ['/plugin', 'Manage Claude Code plugins'],
  ['/powerup', 'Learn Claude Code features in short lessons'],
  ['/recap', 'Generate a one-line session recap now'],
  ['/reload-plugins', 'Activate pending plugin changes in the current session'],
  ['/reload-skills', 'Pick up skills added or changed on disk during this session'],
  ['/rename', 'Rename the current conversation'],
  ['/resume', 'Resume a previous session'],
  ['/rewind', 'Restore earlier code, conversation, or both'],
  ['/run', 'Launch this project\'s app to see your change working'],
  ['/sandbox', 'Configure the sandbox'],
  ['/security-review', 'Complete a security review of the pending changes on the current branch'],
  ['/simplify', 'Clean up the changed code without changing behavior'],
  ['/skills', 'List available skills'],
  ['/status', 'Show version, account, model, MCP servers, and setup warnings'],
  ['/statusline', 'Set up the status line'],
  ['/subtask', 'Send a subagent off with your full context; its result comes back here'],
  ['/tasks', 'View and manage this session\'s background work'],
  ['/terminal-setup', 'Set up Shift+Enter for newlines'],
  ['/theme', 'Change the theme'],
  ['/tui', 'Set the terminal UI renderer (classic | fullscreen)'],
  ['/update-config', 'Change settings: hooks, permissions, environment variables'],
  ['/usage', 'Show session cost, plan usage, and activity stats'],
  ['/verify', 'Try your change and report if it works'],
  ['/workflows', 'Browse running and completed workflows'],
];
export function listCommands(ctx: Ctx, id: string) { return listCommandsAt(ctx, getProject(ctx, getSession(ctx, id).projectId).path); }
export function listCommandsAt(ctx: Ctx, projectPath: string): { name: string; description: string; custom: boolean }[] {
  const p = { path: projectPath }; const out = BUILTIN_COMMANDS.map(([name, description]) => ({ name, description, custom: false }));
  const seen = new Set(out.map((c) => c.name));
  const add = (name: string, description: string) => { if (!seen.has(name)) { seen.add(name); out.push({ name, description, custom: true }); } };
  const front = (file: string): string => { try { return /^description:\s*(.+)$/m.exec(readFileSync(file, 'utf8').split('---')[1] ?? '')?.[1]?.trim().slice(0, 120) ?? ''; } catch { return ''; } };
  for (const dir of [join(p.path, '.claude', 'commands'), join(ctx.cfg.code.configDir, 'commands')]) { try { for (const f of readdirSync(dir)) if (/^[\w-]+\.md$/.test(f)) add('/' + f.slice(0, -3), front(join(dir, f)) || 'Custom command'); } catch { /* none */ } }
  for (const dir of [join(p.path, '.claude', 'skills'), join(ctx.cfg.code.configDir, 'skills')]) { try { for (const f of readdirSync(dir)) if (/^[\w:-]+$/.test(f)) add('/' + f, front(join(dir, f, 'SKILL.md')) || 'Skill'); } catch { /* none */ } }
  return out;
}

// ---------- the tmux sessions themselves ----------
export async function tmuxSessions(ctx: Ctx): Promise<{ name: string; known: boolean; sessionId: string | null; title: string | null }[]> {
  const t = await needTmux(ctx); const known = new Map(listSessionRows(ctx).map((s) => [tmuxName(s.id), s]));
  return (await t.list()).map((name) => ({ name, known: known.has(name), sessionId: known.get(name)?.id ?? null, title: known.get(name)?.title ?? null }));
}
export async function killTmux(ctx: Ctx, name: string): Promise<void> { const t = await needTmux(ctx); if (!/^cc-[\w-]{1,60}$/.test(name)) throw new CodeError('Only sessions made by this app can be stopped here.'); await t.kill(name); const s = listSessionRows(ctx).find((x) => tmuxName(x.id) === name); if (s) ctx.db.prepare('UPDATE code_sessions SET desired = 0 WHERE id = ?').run(s.id); }
export async function bootResume(ctx: Ctx): Promise<number> {
  if (!ctx.cfg.code.enabled || !ctx.cfg.code.resumeOnBoot) return 0; const t = tm(ctx); if (!(await t.available())) return 0;
  let n = 0; const running = await runningNames(t);
  for (const s of listSessionRows(ctx)) if (s.desired && !running.has(tmuxName(s.id))) { try { await startSession(ctx, s.id); n++; } catch (e) { console.error('[code] could not resume', s.id, (e as Error).message); } }
  return n;
}

// ---------- pictures ----------
/** Files attached in the Code tab land in <project>/.claude-uploads/ (inside the project, so Claude can read them without a permission prompt). Any file type. */
export function saveUpload(ctx: Ctx, id: string, data: Buffer, nameIn: string): string {
  const s = getSession(ctx, id); return writeUpload(join(getProject(ctx, s.projectId).path, '.claude-uploads'), data, nameIn);
}
export function writeUpload(dir: string, data: Buffer, nameIn: string): string {
  if (!data.length) throw new CodeError('That file is empty.'); if (data.length > 50 * 1024 * 1024) throw new CodeError('Files can be up to 50 MB.');
  const raw = String(nameIn || 'file').split(/[\\/]/).pop()!; const m = /\.([A-Za-z0-9]{1,8})$/.exec(raw); const ext = m ? m[1].toLowerCase() : 'bin';
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${Date.now()}-${raw.replace(/\.[^.]*$/, '').replace(/[^\w-]+/g, '_').slice(0, 50) || 'file'}.${ext}`); writeFileSync(file, data); return file;
}

// ---------- usage ----------
const scanCache = new Map<string, { sig: string; st: UsageState; r: ReturnType<typeof scanUsage> }>();
function usageFor(ctx: Ctx, s: SessionRow, p: ProjectRow) {
  const file = transcriptPath(ctx.cfg.code.configDir, p.path, s.id); if (!file) return { rows: [] as UsageRow[], lastContext: 0, lastModel: '', meta: metaOf(newUsageState()) };
  const st = statSync(file); const sig = `${st.size}:${st.mtimeMs}`; const c = scanCache.get(file);
  if (c?.sig === sig) return c.r; const state = c?.st ?? newUsageState(); const r = scanUsageInc(file, ctx.cfg.tz, state); scanCache.set(file, { sig, st: state, r }); saveUsage(ctx, s, p, r.rows); return r;
}
/** Usage is kept in the database for all time (code_usage), so it outlives deleted sessions and transcripts. Totals only ever go up (MAX), so a replaced or trimmed transcript can't erase history. */
function saveUsage(ctx: Ctx, s: SessionRow, p: ProjectRow, rows: UsageRow[]): void {
  if (!rows.length) return;
  const st = ctx.db.prepare(`INSERT INTO code_usage (session_id, day, model, project_id, project_name, session_title, input, output, cache_read, cache_write, messages) VALUES (?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(session_id, day, model) DO UPDATE SET project_id = excluded.project_id, project_name = excluded.project_name, session_title = excluded.session_title,
      input = MAX(input, excluded.input), output = MAX(output, excluded.output), cache_read = MAX(cache_read, excluded.cache_read), cache_write = MAX(cache_write, excluded.cache_write), messages = MAX(messages, excluded.messages)`);
  const title = s.aiTitle || s.title;
  try { ctx.db.exec('BEGIN'); for (const r of rows) st.run(s.id, r.day, r.model, p.id, p.name, title, r.input, r.output, r.cacheRead, r.cacheWrite, r.messages); ctx.db.exec('COMMIT'); } catch (e) { try { ctx.db.exec('ROLLBACK'); } catch { /* none open */ } console.error('[usage] save failed', e); }
}
/** Read every session's transcript and store what it holds (called in the background, so history is saved even when the Usage page is never opened). */
export function saveAllUsage(ctx: Ctx): void {
  const projects = new Map(listProjects(ctx).map((p) => [p.id, p]));
  for (const s of listSessionRows(ctx)) { const p = projects.get(s.projectId); if (p) { try { usageFor(ctx, s, p); } catch { /* unreadable transcript */ } } }
}
const sum = (rows: UsageRow[]) => rows.reduce((a, r) => ({ input: a.input + r.input, output: a.output + r.output, cacheRead: a.cacheRead + r.cacheRead, cacheWrite: a.cacheWrite + r.cacheWrite, messages: a.messages + r.messages, cost: a.cost + estimateCost(r) }), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, messages: 0, cost: 0 });
export function sessionUsage(ctx: Ctx, id: string) { const s = getSession(ctx, id); const u = usageFor(ctx, s, getProject(ctx, s.projectId)); return { ...sum(u.rows), context: u.lastContext, model: u.lastModel, meta: u.meta }; }
export function usageOverview(ctx: Ctx, days = 14) {
  saveAllUsage(ctx);   // bring the stored history up to date, then read everything (all time) from the database
  const all = (ctx.db.prepare('SELECT session_id AS session, machine, day, model, project_id AS project, project_name AS projectName, session_title AS title, input, output, cache_read AS cacheRead, cache_write AS cacheWrite, messages FROM code_usage').all() as unknown as (UsageRow & { session: string; project: string; projectName: string; title: string; machine: string })[]);
  const today = new Date(); const dayList = Array.from({ length: days }, (_, i) => new Intl.DateTimeFormat('en-CA', { timeZone: ctx.cfg.tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(today.getTime() - (days - 1 - i) * 86400000)));   // days in the owner's time zone
  const bySession = new Map<string, typeof all>(); for (const r of all) bySession.set(r.session, [...(bySession.get(r.session) ?? []), r]);
  const perSession = [...bySession.values()].map((rows) => { const t = sum(rows); return { id: rows[0].session, title: rows[0].title, project: rows[0].projectName, machine: rows[0].machine, tokens: t.input + t.output + t.cacheRead + t.cacheWrite, cost: t.cost }; });
  const byDay = dayList.map((day) => ({ day, ...sum(all.filter((r) => r.day === day)) }));
  const group = (key: (r: (typeof all)[number]) => string) => { const m = new Map<string, typeof all>(); for (const r of all) m.set(key(r), [...(m.get(key(r)) ?? []), r]); return [...m].map(([k, rows]) => ({ key: k, ...sum(rows) })).sort((a, b) => b.cost - a.cost); };
  const since = (n: number) => sum(all.filter((r) => r.day >= dayList[Math.max(0, dayList.length - n)]));
  return { days: byDay, today: since(1), week: since(7), total: sum(all), byProject: group((r) => r.projectName || r.project), byModel: group((r) => r.model || 'unknown'), byMachine: group((r) => r.machine || 'This machine'), sessions: perSession.sort((a, b) => b.cost - a.cost).slice(0, 15), estimate: true };
}

let plan: { at: number; data: ReturnType<typeof parseUsageScreen> | null; error?: string } | null = null; let planBusy: Promise<void> | null = null;
/** Plan limits from Claude Code's own /usage screen (free: it makes no model call). Opens a throw-away tmux session, reads it, closes it. Kept for 3 hours: main.ts refreshes it in the background (every minute while sessions work, every 2 hours otherwise), so opening the Usage page is instant. */
/** Is any managed or terminal Claude Code session working right now? */
export async function anySessionWorking(ctx: Ctx): Promise<boolean> {
  if ((await sessionSummaries(ctx)).some((s) => s.state === 'working')) return true;
  const { discover } = await import('./external.ts'); return (await discover(ctx).catch(() => [])).some((x) => x.state === 'working' && x.session !== 'cc-probe-usage');
}
/** Background refresh: re-read the plan limits when they are `busyMs` old while sessions work, or `idleMs` old otherwise. */
export async function refreshPlanUsage(ctx: Ctx, busyMs = 60_000, idleMs = 2 * 3600_000): Promise<void> {
  if (!ctx.cfg.code.enabled) return;
  const age = plan ? Date.now() - plan.at : Infinity; if (age < busyMs - 5000) return;
  if (age >= idleMs || await anySessionWorking(ctx)) await planUsage(ctx, true);
}
/** Everything this server's own sessions have spent so far (list-price estimate; other machines' reports are left out). */
function localCostNow(ctx: Ctx): number {
  saveAllUsage(ctx);
  const rows = ctx.db.prepare("SELECT day, model, input, output, cache_read AS cacheRead, cache_write AS cacheWrite, messages FROM code_usage WHERE machine = ''").all() as unknown as UsageRow[];
  return rows.reduce((a, r) => a + estimateCost(r), 0);
}
/** Keeps each plan reading next to the local ledger, so usage from elsewhere can be estimated later (src/code/elsewhere.ts). */
function recordPlanSample(ctx: Ctx, sections: { label: string; percent: number | null; resets: string }[]): void {
  const at = Date.now(), cost = localCostNow(ctx); const st = ctx.db.prepare('INSERT OR REPLACE INTO code_plan_samples (at, label, percent, resets, local_cost) VALUES (?,?,?,?,?)');
  for (const s of sections) if (s.percent != null) st.run(at, s.label, s.percent, s.resets, cost);
  ctx.db.prepare('DELETE FROM code_plan_samples WHERE at < ?').run(at - 90 * 86400_000);
}
export function elsewhereEstimate(ctx: Ctx) {
  const rows = ctx.db.prepare('SELECT at, label, percent, resets, local_cost AS cost FROM code_plan_samples WHERE at > ? ORDER BY at').all(Date.now() - 60 * 86400_000) as unknown as PlanSample[];
  return estimateElsewhere(rows);
}
export async function planUsage(ctx: Ctx, force = false) {
  if (plan && !force && Date.now() - plan.at < 3 * 3600_000) return { ...plan, cached: true };
  if (!planBusy) planBusy = (async () => {
    const name = 'cc-probe-usage'; let t: Tmux | undefined;
    try {
      t = await needTmux(ctx); await t.kill(name).catch(() => {});   // a probe left over from before, if any (inside the try: whatever goes wrong is reported on the page, never a bare error)
      const dir = rootDir(ctx); ensureClaudeConfig(ctx, dir);
      await t.start(name, dir, [ctx.cfg.code.claudeBin], ctx.cfg.code.claudeEnv); let ready = false;
      for (let i = 0; i < 40 && !ready; i++) { await sleep(700); const sc = parseScreen(await t.capture(name).catch(() => '')); if (sc.state === 'idle') ready = true; else if (sc.state === 'dialog' && i > 6) throw new Error('Claude Code is asking a question I cannot answer (it may need to sign in: run `claude login` once).'); }
      if (!ready) throw new Error('Claude Code did not start in time.');
      await t.literal(name, '/usage'); await sleep(250); await t.keys(name, ['Enter']); await sleep(3500);
      const data = parseUsageScreen(await t.capture(name)); for (const sec of data.sections) sec.resets = resetInZone(sec.resets, ctx.cfg.tz); if (!data.sections.length) throw new Error('The usage screen had no limits to show (is this an API-key login?).');
      plan = { at: Date.now(), data }; try { recordPlanSample(ctx, data.sections); } catch (e) { console.error('[usage] plan sample failed', e); }
    } catch (e) { plan = { at: Date.now(), data: null, error: (e as Error).message }; } finally { await t?.kill(name).catch(() => {}); }
  })().finally(() => { planBusy = null; });
  await planBusy; return { ...plan!, cached: false };
}
