import { execFile } from 'node:child_process';
import { closeSync, openSync, readFileSync, readSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, join, sep } from 'node:path';
import { encodeCwd, normalize, type Patch } from './transcript.ts';

/**
 * What the Code tab shows about a project's folder: files for "@" mentions, uncommitted changes, and past conversations.
 * The folder belongs to an agent, and this process holds the owner's keys, so a repository's own config must never make git RUN anything
 * here: hooks, fsmonitor, external diff/textconv and clean/smudge filters are all switched off.
 */
const OFF = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.quotePath=false', '-c', 'core.pager=cat', '-c', 'submodule.recurse=false'];
const run = (cwd: string, args: string[], extra: Record<string, string> = {}): Promise<string> => new Promise((res, rej) => execFile('git', [...OFF, ...args], { cwd, timeout: 15000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', ...extra } }, (e, out) => (e ? rej(e) : res(out))));
async function git(cwd: string): Promise<(args: string[]) => Promise<string>> {
  const names = [...new Set((await run(cwd, ['config', '-z', '--name-only', '--get-regexp', '^filter\\.']).catch(() => '')).split('\0').filter((n) => /\.(clean|smudge|process|required)$/i.test(n)))];   // reading config runs nothing
  const env: Record<string, string> = { GIT_CONFIG_COUNT: String(names.length) };   // (as variables, not "-c name=value": a filter's name may itself contain "=")
  names.forEach((n, i) => { env[`GIT_CONFIG_KEY_${i}`] = n; env[`GIT_CONFIG_VALUE_${i}`] = /required$/i.test(n) ? 'false' : ''; });
  return (args) => run(cwd, args, env);
}

// ---------- files for "@" ----------
const SKIP = new Set(['node_modules', '.git', '.claude-uploads', '__pycache__', '.venv', 'dist', '.next']);
const cache = new Map<string, { at: number; files: string[] }>();
function walk(root: string): string[] {
  const out: string[] = []; const todo = ['']; let dirs = 0;
  while (todo.length && out.length < 20000 && dirs++ < 3000) { const rel = todo.shift()!; let list; try { list = readdirSync(join(root, rel), { withFileTypes: true }); } catch { continue; }
    for (const d of list) { if (SKIP.has(d.name)) continue; const p = rel ? rel + '/' + d.name : d.name; if (d.isDirectory()) todo.push(p); else if (d.isFile()) out.push(p); } }
  return out;
}
async function allFiles(root: string): Promise<string[]> {
  const c = cache.get(root); if (c && Date.now() - c.at < 8000) return c.files;
  let files: string[]; try { files = (await run(root, ['ls-files', '-co', '--exclude-standard', '-z'])).split('\0').filter((f) => f && !f.startsWith('.claude-uploads/')).slice(0, 50000); if (!files.length) files = walk(root); } catch { files = walk(root); }
  if (cache.size > 50) cache.clear(); cache.set(root, { at: Date.now(), files }); return files;
}
/** Lower is better; null = no match. Name prefix, then name contains, then path contains, then letters in order. */
function rank(path: string, q: string): number | null {
  const p = path.toLowerCase(), name = basename(p.replace(/\/$/, '')); const depth = path.split('/').length;
  if (p.startsWith(q)) return depth; if (name.startsWith(q)) return 100 + depth; if (name.includes(q)) return 200 + depth; if (p.includes(q)) return 300 + depth;
  let i = 0; for (const ch of p) if (ch === q[i]) i++; return i === q.length ? 400 + p.length : null;
}
export async function findFiles(root: string, query: string, limit = 30): Promise<string[]> {
  const files = await allFiles(root); const q = query.toLowerCase().slice(0, 200); const dirs = new Set<string>();
  for (const f of files) { const parts = f.split('/'); for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/') + '/'); }
  const all = [...dirs, ...files];
  if (!q || q.endsWith('/')) return all.filter((p) => p.toLowerCase().startsWith(q) && p.length > q.length && !p.slice(q.length).replace(/\/$/, '').includes('/')).sort((a, b) => Number(b.endsWith('/')) - Number(a.endsWith('/')) || a.localeCompare(b)).slice(0, limit);   // one folder's contents
  return all.map((p) => [rank(p, q), p] as const).filter((x): x is readonly [number, string] => x[0] !== null).sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1])).slice(0, limit).map((x) => x[1]);
}

// ---------- uncommitted changes ----------
export interface Change { path: string; status: 'new' | 'modified' | 'deleted'; added: number; removed: number; binary?: boolean; patch?: Patch }
export interface Changes { repo: boolean; branch: string; files: Change[]; added: number; removed: number; more: number }
const MAX_LINES = 600;
export function parseDiff(text: string): Map<string, Patch> {
  const out = new Map<string, Patch>(); let cur: Patch | null = null, left = 0, old = 0, neu = 0;
  for (const l of text.split('\n')) {
    if (l.startsWith('diff --git ')) { cur = { hunks: [], added: 0, removed: 0 }; old = neu = 0; continue; }
    if (!cur) continue;
    if (old <= 0 && neu <= 0) {   // between hunks: headers (inside a hunk a line may well start with "--- " or "+++ ")
      const name = /^(?:---|\+\+\+) (?:[ab]\/)?(.+?)\t?$/.exec(l); if (name) { if (name[1] !== '/dev/null') { cur.file = name[1]; out.set(name[1], cur); left = MAX_LINES; } continue; }
      const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(l); if (h) { old = Number(h[2] ?? 1); neu = Number(h[4] ?? 1); cur.hunks.push({ oldStart: Number(h[1]), newStart: Number(h[3]), lines: [] }); }
      continue;
    }
    if (l.startsWith('\\')) continue;
    if (l[0] === '+') { cur.added++; neu--; } else if (l[0] === '-') { cur.removed++; old--; } else { old--; neu--; }
    if (left-- > 0) cur.hunks.at(-1)!.lines.push(l.slice(0, 2000));
  }
  for (const p of out.values()) p.hunks = p.hunks.filter((h) => h.lines.length);
  return out;
}
/** Everything that differs from the last commit, untracked files included. */
export async function changes(root: string): Promise<Changes> {
  const none: Changes = { repo: false, branch: '', files: [], added: 0, removed: 0, more: 0 }; const g = await git(root);
  let prefix: string; try { prefix = (await g(['rev-parse', '--show-prefix'])).trim(); } catch { return none; }
  const branch = (await g(['symbolic-ref', '--short', '-q', 'HEAD']).catch(() => g(['rev-parse', '--short', 'HEAD'])).catch(() => '')).trim();
  const base = await g(['rev-parse', '-q', '--verify', 'HEAD']).then(() => 'HEAD', () => '4b825dc642cb6eb9a060e54bf8d69288fbee4904');   // no commit yet: compare with an empty tree
  const status = (await g(['status', '--porcelain=v1', '-z', '-uall', '--no-renames', '--ignore-submodules=all', '--', '.'])).split('\0').filter((x) => x.length > 3 && !x.slice(3 + prefix.length).startsWith('.claude-uploads/'));
  const diff = parseDiff(await g(['diff', base, '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--ignore-submodules=all', '--relative', '--src-prefix=a/', '--dst-prefix=b/', '--', '.']).catch(() => ''));
  const files: Change[] = []; const real = realpathSync(root);
  for (const s of status.slice(0, 200)) {
    const code = s.slice(0, 2), path = s.slice(3 + prefix.length); const p = diff.get(path);
    if (p) { files.push({ path, status: code.includes('D') ? 'deleted' : code.includes('A') ? 'new' : 'modified', added: p.added, removed: p.removed, patch: p }); continue; }
    if (code !== '??') { files.push({ path, status: code.includes('D') ? 'deleted' : code.includes('A') ? 'new' : 'modified', added: 0, removed: 0, binary: true }); continue; }
    try {   // untracked: the whole file is new. A link that leaves the project is listed but never read.
      const file = realpathSync(join(root, path)); const st = statSync(file); if (!file.startsWith(real + sep) || !st.isFile()) { files.push({ path, status: 'new', added: 0, removed: 0, binary: true }); continue; }
      const buf = st.size > 512 * 1024 ? null : readFileSync(file); if (!buf || buf.includes(0)) { files.push({ path, status: 'new', added: 0, removed: 0, binary: true }); continue; }
      const lines = buf.toString('utf8').replace(/\n$/, '').split('\n'); files.push({ path, status: 'new', added: buf.length ? lines.length : 0, removed: 0, patch: { file: path, added: lines.length, removed: 0, hunks: buf.length ? [{ oldStart: 0, newStart: 1, lines: lines.slice(0, MAX_LINES).map((l) => '+' + l.slice(0, 2000)) }] : [] } });
    } catch { /* gone meanwhile */ }
  }
  return { repo: true, branch, files, added: files.reduce((n, f) => n + f.added, 0), removed: files.reduce((n, f) => n + f.removed, 0), more: Math.max(0, status.length - 200) };
}

// ---------- past conversations ----------
export interface Past { id: string; title: string; at: string; size: number }
/** Conversations Claude Code has on disk for this folder (started in a terminal, or removed from the app), newest first. */
export function pastConversations(configDir: string, cwd: string, taken: Set<string>): Past[] {
  const dir = join(configDir, 'projects', encodeCwd(cwd)); const all: { id: string; file: string; at: number; size: number }[] = [];
  try { for (const f of readdirSync(dir)) if (/^[0-9a-f-]{36}\.jsonl$/.test(f) && !taken.has(f.slice(0, -6))) { const st = statSync(join(dir, f)); all.push({ id: f.slice(0, -6), file: join(dir, f), at: st.mtimeMs, size: st.size }); } } catch { return []; }
  const out: Past[] = [];
  for (const x of all.sort((a, b) => b.at - a.at).slice(0, 60)) {
    let first = '', title = '';
    try { const fd = openSync(x.file, 'r'); try {
      const head = Buffer.alloc(Math.min(x.size, 262144)); readSync(fd, head, 0, head.length, 0); const tail = Buffer.alloc(Math.min(x.size, 65536)); readSync(fd, tail, 0, tail.length, x.size - tail.length);
      for (const l of head.toString('utf8').split('\n')) { if (!l.includes('"user"')) continue; try { const e = JSON.parse(l); if (e.type !== 'user') continue; const m = normalize(e).find((k) => k.t === 'user') as { text: string } | undefined; if (m) { first = m.text; break; } } catch { /* cut line */ } }
      for (const l of [...head.toString('utf8').split('\n'), ...tail.toString('utf8').split('\n')]) if (l.includes('"ai-title"')) { try { const e = JSON.parse(l); if (e.type === 'ai-title' && e.aiTitle) title = String(e.aiTitle); } catch { /* cut line */ } }
    } finally { closeSync(fd); } } catch { continue; }
    if (first || title) out.push({ id: x.id, title: (title || first).replace(/\s+/g, ' ').slice(0, 120), at: new Date(x.at).toISOString(), size: x.size });
  }
  return out;
}
