import { closeSync, existsSync, openSync, readSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Claude Code writes every conversation to <config>/projects/<cwd with / and . → ->/<session-id>.jsonl. We read that file
 * (never the screen) for the chat view and for token usage. Lines are verbose; only a few types matter.
 */
export type Block = { type: 'text'; text: string } | { type: 'thinking'; text: string } | { type: 'tool'; id: string; name: string; input: Record<string, unknown> };
export interface Usage { input: number; output: number; cacheRead: number; cacheWrite: number }
export type Msg =
  | { t: 'user'; id: string; ts: string; text: string; command?: string }
  | { t: 'assistant'; id: string; msgId: string; ts: string; model: string; blocks: Block[]; usage?: Usage }
  | { t: 'result'; id: string; toolUseId: string; ts: string; text: string; isError: boolean }
  | { t: 'note'; id: string; ts: string; text: string; kind?: 'compact' }
  | { t: 'title'; id: string; title: string }
  | { t: 'mode'; id: string; mode: string };

export const encodeCwd = (cwd: string): string => cwd.replace(/[^a-zA-Z0-9]/g, '-');

// After /clear (and similar) Claude Code carries on in a NEW conversation file whose first lines say which session it came from
// ({"type":"derived-from","sessions":[{"id":"<old>","via":"clear"}]}). Without following that, the chat stops at the clear while the terminal moves on.
const parentsOf = new Map<string, string[]>();   // file → the session ids it derives from (cached once the file has real content)
function derivedFrom(file: string): string[] {
  const hit = parentsOf.get(file); if (hit) return hit;
  let ids: string[] = []; let size = 0;
  try {
    size = statSync(file).size; const fd = openSync(file, 'r');
    try { const buf = Buffer.alloc(Math.min(size, 16384)); readSync(fd, buf, 0, buf.length, 0); for (const line of buf.toString('utf8').split('\n').slice(0, 12)) { if (!line.includes('"derived-from"')) continue; try { const e = JSON.parse(line); if (e.type === 'derived-from') ids = (e.sessions ?? []).map((x: { id?: string }) => String(x.id ?? '')).filter(Boolean); } catch { /* partial line */ } } } finally { closeSync(fd); }
  } catch { return []; }
  if (ids.length || size > 16384) parentsOf.set(file, ids);
  return ids;
}
const childCache = new Map<string, { at: number; byParent: Map<string, string> }>();
/** The conversation id this session is on NOW: follows clear/derived-from links to the newest descendant (the id itself when nothing followed). */
export function currentSessionId(configDir: string, cwd: string, sessionId: string): string {
  const dir = join(configDir, 'projects', encodeCwd(cwd)); let c = childCache.get(dir);
  if (!c || Date.now() - c.at > 1500) {
    const byParent = new Map<string, string>(); const born = new Map<string, number>();
    // When several files derive from the same one (resumed twice, branched), follow the most recently written, not whichever the listing returns last
    try { for (const f of readdirSync(dir)) if (f.endsWith('.jsonl')) { const id = f.slice(0, -6); let m = 0; try { m = statSync(join(dir, f)).mtimeMs; } catch { /* gone */ } for (const p of derivedFrom(join(dir, f))) if (p !== id && m >= (born.get(p) ?? -1)) { byParent.set(p, id); born.set(p, m); } } } catch { /* no directory yet */ }
    c = { at: Date.now(), byParent }; childCache.set(dir, c);
  }
  let cur = sessionId; for (let i = 0; i < 20; i++) { const next = c.byParent.get(cur); if (!next || next === cur) break; cur = next; }
  return cur;
}

export function transcriptPath(configDir: string, cwd: string, sessionId: string): string | null {
  sessionId = currentSessionId(configDir, cwd, sessionId);
  const direct = join(configDir, 'projects', encodeCwd(cwd), `${sessionId}.jsonl`); if (existsSync(direct)) return direct;
  const root = join(configDir, 'projects');
  try { for (const d of readdirSync(root)) { const p = join(root, d, `${sessionId}.jsonl`); if (existsSync(p)) return p; } } catch { /* no projects yet */ }
  return null;
}

const toText = (c: unknown): string => typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (x && typeof x === 'object' && (x as { type?: string }).type === 'text' ? String((x as { text?: unknown }).text ?? '') : x && typeof x === 'object' && (x as { type?: string }).type === 'image' ? '[image]' : '')).filter(Boolean).join('\n') : '';
const usageOf = (u: Record<string, unknown> | undefined): Usage | undefined => u ? { input: Number(u.input_tokens ?? 0), output: Number(u.output_tokens ?? 0), cacheRead: Number(u.cache_read_input_tokens ?? 0), cacheWrite: Number(u.cache_creation_input_tokens ?? 0) } : undefined;
const MAX_RESULT = 6000;

/** One transcript line → zero or more display messages. */
export function normalize(e: Record<string, any>): Msg[] {   // eslint-disable-line @typescript-eslint/no-explicit-any
  const id = String(e.uuid ?? ''); const ts = String(e.timestamp ?? '');
  if (e.type === 'ai-title' && e.aiTitle) return [{ t: 'title', id: 'title', title: String(e.aiTitle) }];
  if (e.type === 'permission-mode' && e.permissionMode) return [{ t: 'mode', id: 'mode', mode: String(e.permissionMode) }];
  if (e.isSidechain || e.isMeta || e.isCompactSummary) return [];     // (the summary Claude writes when compacting is not something you said)
  if (e.type === 'system') return e.subtype === 'turn_duration' && Number(e.durationMs) >= 1000 ? [{ t: 'note', id, ts, text: `Worked for ${Math.round(Number(e.durationMs) / 1000)}s` }] : e.subtype === 'compact_boundary' ? [{ t: 'note', id, ts, text: 'Conversation compacted', kind: 'compact' }] : [];
  const c = e.message?.content;
  if (e.type === 'user') {
    if (typeof c === 'string') return userText(id, ts, c);
    const out: Msg[] = [];
    for (const b of Array.isArray(c) ? c : []) {
      if (b?.type === 'tool_result') out.push({ t: 'result', id: id + ':' + b.tool_use_id, toolUseId: String(b.tool_use_id), ts, text: toText(b.content).slice(0, MAX_RESULT), isError: !!b.is_error });
      else if (b?.type === 'text') out.push(...userText(id, ts, String(b.text ?? '')));
      else if (b?.type === 'image') out.push({ t: 'user', id: id + ':img', ts, text: '[image]' });
    }
    return out;
  }
  if (e.type === 'assistant' && Array.isArray(c)) {
    const blocks: Block[] = [];
    for (const b of c) {
      if (b?.type === 'text' && String(b.text ?? '').trim()) blocks.push({ type: 'text', text: String(b.text) });
      else if (b?.type === 'thinking' && String(b.thinking ?? '').trim()) blocks.push({ type: 'thinking', text: String(b.thinking) });
      else if (b?.type === 'tool_use') blocks.push({ type: 'tool', id: String(b.id), name: String(b.name), input: (b.input && typeof b.input === 'object' ? b.input : {}) as Record<string, unknown> });
    }
    if (!blocks.length) return [];
    return [{ t: 'assistant', id, msgId: String(e.message?.id ?? id), ts, model: String(e.message?.model ?? ''), blocks, usage: usageOf(e.message?.usage) }];
  }
  return [];
}
function userText(id: string, ts: string, text: string): Msg[] {
  const t = text.trim(); if (!t) return [];
  if (/^This session is being continued from (a|another) previous conversation/i.test(t)) return [];
  const cmd = /<command-name>\s*([^<]+?)\s*<\/command-name>/.exec(t);
  if (cmd && cmd[1] === '/clear') return [{ t: 'note', id, ts, text: 'Conversation cleared', kind: 'compact' }];
  if (cmd) { const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(t)?.[1]?.trim(); return [{ t: 'user', id, ts, text: args ? `${cmd[1]} ${args}` : cmd[1], command: cmd[1] }]; }
  const out = /<local-command-stdout>([\s\S]*?)<\/local-command-stdout>/.exec(t); if (out) return out[1].trim() ? [{ t: 'note', id, ts, text: out[1].trim().slice(0, 1500) }] : [];
  if (/^<(system-reminder|local-command-caveat|task-notification)/.test(t)) return [];
  // Claude Code wraps bracketed pastes (every multi-line message we send) in <pasted_content id="…"> tags: show only what the person typed.
  const shown = t.replace(/<\\?\/?pasted_content\b[^>]*>/gi, '').trim();
  return shown ? [{ t: 'user', id, ts, text: shown }] : [];
}

/** Reads complete lines from byte `offset`; returns the messages and the offset to continue from. */
export function readDelta(file: string, offset: number, maxBytes = 4_000_000): { msgs: Msg[]; next: number; size: number } {
  const size = statSync(file).size; if (offset > size) offset = 0;   // file was replaced
  if (offset >= size) return { msgs: [], next: offset, size };
  const len = Math.min(size - offset, maxBytes); const buf = Buffer.alloc(len); const fd = openSync(file, 'r');
  try { readSync(fd, buf, 0, len, offset); } finally { closeSync(fd); }
  const lastNl = buf.lastIndexOf(0x0a); if (lastNl < 0) return { msgs: [], next: offset, size };
  const msgs: Msg[] = [];
  for (const line of buf.subarray(0, lastNl).toString('utf8').split('\n')) { if (!line.trim()) continue; try { msgs.push(...normalize(JSON.parse(line))); } catch { /* skip a damaged line */ } }
  return { msgs, next: offset + lastNl + 1, size };
}

/** The newest `limit` conversation lines that end at byte `before` (default: the end of the file), read from the back with a growing window,
 *  so a long chat costs about the same as a short one. `start` is where the first returned line begins (0 = the beginning of the file);
 *  `next` is where the data ended (continue with readDelta from there). */
export function readBack(file: string, limit: number, before?: number): { msgs: Msg[]; start: number; next: number } {
  const size = statSync(file).size; const fd = openSync(file, 'r');
  try {
    let end = before === undefined ? size : Math.min(before, size);
    if (before === undefined && end > 0) {   // ignore a half-written last line
      let p = end; end = 0;
      while (p > 0) { const len = Math.min(65536, p); const buf = Buffer.alloc(len); readSync(fd, buf, 0, len, p - len); const i = buf.lastIndexOf(0x0a); if (i >= 0) { end = p - len + i + 1; break; } p -= len; }
    }
    for (let win = 128 * 1024; ; win *= 4) {
      const from = Math.max(0, end - win); const len = end - from; const buf = Buffer.alloc(len); if (len) readSync(fd, buf, 0, len, from);
      let first = 0; if (from > 0) { const nl = buf.indexOf(0x0a); if (nl < 0) { if (from === 0) break; continue; } first = nl + 1; }   // drop the partial first line
      const lines: { off: number; text: string }[] = []; let o = first;
      while (o < len) { let e = buf.indexOf(0x0a, o); if (e < 0) e = len; lines.push({ off: from + o, text: buf.subarray(o, e).toString('utf8') }); o = e + 1; }
      const groups: { off: number; ms: Msg[] }[] = []; let count = 0, start = from + first;
      for (let i = lines.length - 1; i >= 0 && count < limit; i--) {
        start = lines[i].off; if (!lines[i].text.trim()) continue;
        try { const ms = normalize(JSON.parse(lines[i].text)); if (ms.length) { groups.unshift({ off: start, ms }); if (ms.some((m) => m.t === 'user' || m.t === 'assistant')) count++; } } catch { /* skip a damaged line */ }
      }
      if (count >= limit || from === 0) return { msgs: groups.flatMap((g) => g.ms), start: from === 0 && count < limit ? 0 : start, next: end };
    }
    return { msgs: [], start: 0, next: end };
  } finally { closeSync(fd); }
}

export interface UsageRow { day: string; model: string; input: number; output: number; cacheRead: number; cacheWrite: number; messages: number }
/** Token usage per day and model. A message is written once per content block with the same usage: count each API message once (the last record wins). */
export interface UsageState { offset: number; byMsg: Map<string, { day: string; model: string; u: Usage }>; lastContext: number; lastModel: string }
export const newUsageState = (): UsageState => ({ offset: 0, byMsg: new Map(), lastContext: 0, lastModel: '' });
/** Incremental: reads only the complete lines added since `st.offset` (a 45 MB transcript is not re-parsed, and the event loop not blocked, every time it grows). */
export function scanUsageInc(file: string, tz: string, st: UsageState): { rows: UsageRow[]; lastContext: number; lastModel: string } {
  try {
    const size = statSync(file).size; if (size < st.offset) Object.assign(st, newUsageState());   // file was replaced
    if (size > st.offset) {
      const fd = openSync(file, 'r');
      try {
        while (st.offset < size) {
          const len = Math.min(size - st.offset, 8_000_000); const buf = Buffer.alloc(len); readSync(fd, buf, 0, len, st.offset);
          const nl = buf.lastIndexOf(0x0a); if (nl < 0) { if (len < size - st.offset) { st.offset += len; continue; } break; }   // (a half-written last line waits)
          for (const line of buf.subarray(0, nl).toString('utf8').split('\n')) {
            if (line.includes('"compact_boundary"')) {   // /compact (or auto-compact): the context is now the summary, not the last big reply; the next reply measures it exactly
              try { const e = JSON.parse(line); if (e.subtype === 'compact_boundary') st.lastContext = Number(e.compactMetadata?.postTokens ?? 0) || 0; } catch { /* skip */ }
              continue;
            }
            if (!line.includes('"usage"')) continue;
            try { const e = JSON.parse(line); if (e.type !== 'assistant' || e.isSidechain) continue; const u = usageOf(e.message?.usage); if (!u) continue;
              const key = String(e.message?.id ?? e.uuid); const model = String(e.message?.model ?? '');
              if (model.startsWith('<')) continue;   // synthetic messages
              st.byMsg.set(key, { day: dayIn(String(e.timestamp ?? ''), tz), model, u }); st.lastContext = u.input + u.cacheRead + u.cacheWrite; st.lastModel = model; } catch { /* skip */ }
          }
          st.offset += nl + 1;
        }
      } finally { closeSync(fd); }
    }
  } catch { /* unreadable: report what we have */ }
  const agg = new Map<string, UsageRow>();
  for (const { day, model, u } of st.byMsg.values()) {   // a message is written once per content block with the same usage: count each API message once (the last record wins)
    const k = `${day}|${model}`; const r = agg.get(k) ?? { day, model, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, messages: 0 };
    r.input += u.input; r.output += u.output; r.cacheRead += u.cacheRead; r.cacheWrite += u.cacheWrite; r.messages++; agg.set(k, r);
  }
  return { rows: [...agg.values()], lastContext: st.lastContext, lastModel: st.lastModel };
}
/** Token usage per day and model (whole file, once). */
export function scanUsage(file: string, tz = 'UTC'): { rows: UsageRow[]; lastContext: number; lastModel: string } { return scanUsageInc(file, tz, newUsageState()); }
import { readFileSync } from 'node:fs';
/** The calendar day (YYYY-MM-DD) a timestamp falls on in the owner's time zone. */
const dayIn = (ts: string, tz: string): string => { const d = new Date(ts); if (isNaN(+d)) return ts.slice(0, 10); try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d); } catch { return ts.slice(0, 10); } };
const readFileUtf8 = (f: string) => readFileSync(f, 'utf8');

/** Approximate list prices in USD per million tokens — an ESTIMATE shown as such (a subscription is not billed per token). */
const PRICES: [RegExp, { in: number; out: number; read: number; write: number }][] = [
  [/opus/i, { in: 15, out: 75, read: 1.5, write: 18.75 }],
  [/haiku/i, { in: 1, out: 5, read: 0.1, write: 1.25 }],
  [/sonnet|fable/i, { in: 3, out: 15, read: 0.3, write: 3.75 }],
];
export const estimateCost = (r: { model: string; input: number; output: number; cacheRead: number; cacheWrite: number }): number => {
  const p = PRICES.find(([re]) => re.test(r.model))?.[1] ?? PRICES[2][1];
  return (r.input * p.in + r.output * p.out + r.cacheRead * p.read + r.cacheWrite * p.write) / 1e6;
};
