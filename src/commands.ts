import { randomUUID } from 'node:crypto';
import type { Ctx } from './ctx.ts';
import type { Item } from './items.ts';
import { decide, listApprovals } from './approvals.ts';
import { ack, parseSnooze, shortId, snooze } from './nag.ts';
import { rememberExchange } from './router.ts';
import { codeDigests, formatDigests } from './code/overview.ts';
import type { Upload } from './images.ts';
import { runAgent } from './agent.ts';
import { testConnector, enableConnector, listConnectors, proposeConnector } from './connectors.ts';

function formatItems(items: Item[], tz: string): string {
  if (!items.length) return 'Nothing open.';
  const groups: Record<string, Item[]> = { ticket: [], reminder: [], task: [] };
  for (const i of items) groups[i.kind].push(i);
  const fmt = (i: Item) => {
    const due = i.dueAt ? ` — due ${new Intl.DateTimeFormat('en-US', { timeZone: tz, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(i.dueAt))}` : '';
    return `• [${shortId(i.id)}] ${i.title}${i.stageLabel ? ` (${i.stageLabel})` : ''}${due}`;
  };
  return (['ticket', 'reminder', 'task'] as const).filter((k) => groups[k].length)
    .map((k) => `*${{ ticket: 'Tickets', reminder: 'Reminders', task: 'Tasks' }[k]}*\n${groups[k].map(fmt).join('\n')}`).join('\n\n');
}

const HELP = `Just tell me things and I'll turn them into tickets, reminders and tasks.
Commands: open · approvals · approve N / reject N · ack ID · snooze ID 1h · done ID · ask <question>
Coding agents: code (all of them) · code <name> (one in detail), or just ask "how is the billing project going?"
Connectors: connector <docs text or URL> · test connector ID · enable connector ID`;

/** Handles one line from the owner (chat or HTTP) and returns the reply text. */
/** `convo` names the conversation (a Google Chat thread); each one has its own recent-turns memory and its own items-in-play. Empty = the default conversation. */
export async function handleOwnerText(ctx: Ctx, textIn: string, sourceId: string = randomUUID(), images: Upload[] = [], convo = ''): Promise<string> {
  const reply = await handleText(ctx, textIn, sourceId, images, convo);
  if (textIn.trim() && reply) { try { rememberExchange(ctx, textIn.trim(), reply, convo); } catch { /* the memory of the last few turns is a convenience */ } }
  return reply;
}

async function handleText(ctx: Ctx, textIn: string, sourceId: string, images: Upload[], convo: string): Promise<string> {
  const text = textIn.trim();
  if (!text && !images.length) return HELP;
  let m: RegExpExecArray | null;
  if (images.length) return runAgent(ctx, text, sourceId, images, undefined, convo);   // pictures always go to the agent with the words

  // Exact commands only (the whole message is the command): instant, no model. Anything else is the agent's to understand.
  if (/^(help|\?)$/i.test(text)) return HELP;
  if (/^(open|what'?s open\??|list|tasks|todo|what do i have\??)$/i.test(text)) return formatItems(ctx.items.list({ state: 'open' }), ctx.cfg.tz);
  if (/^(?:code|coding|agents?|sessions?)$/i.test(text)) return ctx.cfg.code.enabled ? formatDigests(await codeDigests(ctx), {}) : 'The Code tab is turned off.';
  if (/^(approvals?|pending)$/i.test(text)) {
    const p = listApprovals(ctx);
    return p.length ? p.map((a) => `#${a.id} ${a.summary}\n   (${a.reason})`).join('\n') : 'No approvals waiting.';
  }
  if ((m = /^(approve|yes|ok|okay|reject|no|deny)\s+#?(\d+)$/i.exec(text))) {
    return decide(ctx, Number(m[2]), /^(approve|yes|ok|okay)$/i.test(m[1]));
  }
  if (/^(approve|yes|ok|okay) all$/i.test(text)) {
    const p = listApprovals(ctx); if (!p.length) return 'No approvals waiting.';
    const out: string[] = []; for (const a of p) out.push(await decide(ctx, a.id, true));
    return out.join('\n');
  }
  if ((m = /^(ack|acknowledge|got it|handled|done|finished|complete)\s+#?([0-9a-f-]{4,})$/i.exec(text))) {
    const it = ctx.items.find(m[2]); if (!it) return `No item matching "${m[2]}".`;
    if (it.state !== 'open') return `"${it.title}" is already ${it.state}.`;
    const { applyAction } = await import('./actions.ts');
    if (/^(ack|acknowledge|got it)$/i.test(m[1]) && it.kind !== 'reminder') { ack(ctx, it); return `Acknowledged: ${it.title}`; }
    const r = await applyAction(ctx, { op: 'complete', itemId: it.id, confidence: 1, flags: [], why: 'owner said so' }, null, 'owner');
    return r.summary;
  }
  if ((m = /^snooze\s+#?([0-9a-f-]{4,})\s+(.+)$/i.exec(text))) {
    const it = ctx.items.find(m[1]); if (!it) return `No item matching "${m[1]}".`;
    const until = parseSnooze(m[2], ctx.now(), ctx.cfg.tz, ctx.cfg.quietHours);
    if (!until) return `I didn't understand "${m[2]}". Try 30m, 2h, 1d, or tomorrow.`;
    snooze(ctx, it, until); return `Snoozed "${it.title}" until ${new Intl.DateTimeFormat('en-US', { timeZone: ctx.cfg.tz, weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(until)}.`;
  }
  if (/^connectors?$/i.test(text)) { const c = listConnectors(ctx); return c.length ? c.map((x) => `${x.id} — ${x.status}${x.lastError ? ` (error: ${x.lastError})` : ''}`).join('\n') : 'No connectors yet. Send "connector <docs text or URL>".'; }
  if ((m = /^test connector\s+(\S+)$/i.exec(text))) return testConnector(ctx, m[1]);
  if ((m = /^enable connector\s+(\S+)$/i.exec(text))) return enableConnector(ctx, m[1]);
  if ((m = /^connector:?\s+([\s\S]+)$/i.exec(text))) return proposeConnector(ctx, m[1]);
  return runAgent(ctx, (m = /^ask:?\s+(.+)$/is.exec(text)) ? m[1] : text, sourceId, [], undefined, convo);
}
