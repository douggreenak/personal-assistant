#!/usr/bin/env node
// Reports Claude Code token usage from THIS machine to your Assistant server, so its Usage page covers every
// computer you use Claude Code on. Dependency-free (Node 18+); run it from cron / launchd / Task Scheduler.
//
//   node claude-usage-report.mjs --url http://assistant:8090 --token <ingest token> [--machine "Work Mac"]
//
// Settings can also come from the environment (ASSISTANT_URL, ASSISTANT_TOKEN, ASSISTANT_MACHINE) or from
// ~/.assistant-agent.conf (the same file the Mac agent uses). Only totals and a short session title are sent:
// never message text. Do not run it on the Assistant's own host: those sessions are already counted.
//
// Counting matches the server exactly (src/code/transcript.ts): assistant replies only, sub-agents skipped,
// each API message once (Claude Code writes a message once per content block; the last record wins).
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { homedir, hostname } from 'node:os';
import { fileURLToPath } from 'node:url';

const dayIn = (ts, tz) => { const d = new Date(ts); if (isNaN(+d)) return String(ts).slice(0, 10); try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d); } catch { return String(ts).slice(0, 10); } };
const usageOf = (u) => u ? { input: Number(u.input_tokens ?? 0), output: Number(u.output_tokens ?? 0), cacheRead: Number(u.cache_read_input_tokens ?? 0), cacheWrite: Number(u.cache_creation_input_tokens ?? 0) } : undefined;

/** Per-day, per-model totals for one conversation file. */
export function aggregateFile(file, tz) {
  const byMsg = new Map(); let cwd = '', title = '';
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (line.includes('"ai-title"')) { try { const e = JSON.parse(line); if (e.type === 'ai-title' && e.aiTitle) title = String(e.aiTitle); } catch { /* skip */ } continue; }
    if (!line.includes('"usage"')) continue;
    try {
      const e = JSON.parse(line); if (e.type !== 'assistant' || e.isSidechain) continue;
      const u = usageOf(e.message?.usage); if (!u) continue;
      if (typeof e.cwd === 'string' && e.cwd) cwd = e.cwd;
      const model = String(e.message?.model ?? ''); if (model.startsWith('<')) continue;   // synthetic messages
      byMsg.set(String(e.message?.id ?? e.uuid), { day: dayIn(String(e.timestamp ?? ''), tz), model, u });
    } catch { /* skip a bad line */ }
  }
  const agg = new Map();
  for (const { day, model, u } of byMsg.values()) {
    const k = `${day}|${model}`; const r = agg.get(k) ?? { day, model, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, messages: 0 };
    r.input += u.input; r.output += u.output; r.cacheRead += u.cacheRead; r.cacheWrite += u.cacheWrite; r.messages++; agg.set(k, r);
  }
  const session = basename(file, '.jsonl'); const project = cwd ? basename(cwd.replace(/[\\/]+$/, '')) || cwd : '';
  return [...agg.values()].map((r) => ({ session, project, title, ...r }));
}

/** Every top-level conversation file under <config>/projects/<project>/. */
export function conversationFiles(configDir) {
  const root = join(configDir, 'projects'); if (!existsSync(root)) return [];
  const out = [];
  for (const d of readdirSync(root, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    for (const f of readdirSync(join(root, d.name), { withFileTypes: true })) if (f.isFile() && f.name.endsWith('.jsonl')) out.push(join(root, d.name, f.name));
  }
  return out;
}

function readConf() {
  const out = {}; const f = join(homedir(), '.assistant-agent.conf');
  if (existsSync(f)) for (const l of readFileSync(f, 'utf8').split('\n')) { const m = /^\s*(?:export\s+)?(ASSISTANT_\w+)=(.*)$/.exec(l); if (m) out[m[1]] = m[2].trim().replace(/^["']|["']$/g, ''); }
  return out;
}

async function main() {
  const a = process.argv.slice(2); const arg = (n) => { const i = a.indexOf('--' + n); return i >= 0 ? a[i + 1] : undefined; };
  const conf = readConf();
  const url = (arg('url') || process.env.ASSISTANT_URL || conf.ASSISTANT_URL || '').replace(/\/+$/, ''); const token = arg('token') || process.env.ASSISTANT_TOKEN || conf.ASSISTANT_TOKEN || '';
  const machine = arg('machine') || process.env.ASSISTANT_MACHINE || conf.ASSISTANT_MACHINE || hostname().replace(/\.local$/, '');
  const configDir = arg('dir') || process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
  const tz = arg('tz') || process.env.TZ_NAME || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const dry = a.includes('--dry-run'); const all = a.includes('--all');
  if (!dry && (!url || !token)) { console.error('Need --url and --token (or ASSISTANT_URL / ASSISTANT_TOKEN, or ~/.assistant-agent.conf).'); process.exit(2); }
  const stateFile = join(homedir(), '.claude-usage-report.json'); let state = {}; try { state = JSON.parse(readFileSync(stateFile, 'utf8')); } catch { /* first run */ }
  const rows = []; const sigs = {};
  for (const f of conversationFiles(configDir)) {
    const st = statSync(f); const sig = `${st.size}:${Math.floor(st.mtimeMs)}`; if (!all && state[f] === sig) continue;
    try { rows.push(...aggregateFile(f, tz)); sigs[f] = sig; } catch (e) { console.error('skipped', f, e.message); }
  }
  console.log(`${machine}: ${rows.length} usage rows from ${Object.keys(sigs).length} changed conversations`);
  if (dry) { console.log(JSON.stringify(rows.slice(0, 3), null, 2)); return; }
  for (let i = 0; i < rows.length; i += 400) {
    const res = await fetch(`${url}/ingest/claude-usage`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ machine, rows: rows.slice(i, i + 400) }) });
    if (!res.ok) { console.error('server said', res.status, (await res.text()).slice(0, 200)); process.exit(1); }
  }
  writeFileSync(stateFile, JSON.stringify({ ...state, ...sigs })); console.log('reported');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch((e) => { console.error(e.message); process.exit(1); });
