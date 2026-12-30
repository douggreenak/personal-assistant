/** Reads the Claude Code terminal screen (text from tmux capture-pane). Everything the structured transcript can't tell us comes from here. */
export type ScreenState = 'idle' | 'working' | 'permission' | 'dialog' | 'unknown';
export interface PermissionOption { key: string; label: string; selected: boolean; description?: string; checked?: boolean; other?: boolean }
/** Extras for Claude's own questions (AskUserQuestion): several steps as tabs, checkboxes, a Next/Submit button, a row you can type into. */
export interface AskInfo { tabs: { label: string; done: boolean }[]; current?: number; multi: boolean; submit?: string; onSubmit: boolean; typing: boolean; more: boolean }
export interface ScreenInfo { state: ScreenState; working?: string; permission?: { question: string; detail: string; options: PermissionOption[]; ask?: AskInfo }; mode?: string; hint?: string; suggestion?: string; effort?: string }

const OPTION = /^\s*(❯|>)?\s*(\d)\.\s+(.+?)\s*$/;
const RULE = /^[\s─━╌▔▁-]{20,}$/;
/** The last line of every Claude Code menu (/model, /config, /resume…): "↑/↓ to navigate · enter to select · esc to close". */
const MENU_END = /\besc to (?:cancel|close|exit|go back|dismiss)\b/i;
const MODE = /(auto mode|manual mode|plan mode|accept edits|bypass permissions|don't ask|dontAsk)(?:\s+on)?/i;

/** On a wide terminal Claude Code can dock a panel (the file diffs) beside the chat. A captured row then holds both, so the panel's edge and
 *  contents would be read as part of the status line or a question: cut it off at its left border. */
export function withoutPanel(text: string): string {
  const lines = text.split('\n');
  // Screen column → position in the string (emoji and CJK take two columns but one character).
  const at = (line: string, col: number): number => { let c = 0, i = 0; for (const ch of line) { if (c >= col) return c === col ? i : -1; c += /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFF00-\uFF60\p{Emoji_Presentation}]/u.test(ch) ? 2 : 1; i += ch.length; } return -1; };
  const width = (s: string) => { let n = 0; while (at(s + ' ', n) !== s.length && n <= s.length * 2) n++; return n; };
  for (const line of lines) {
    const i = line.search(/│─{10,}/); if (i < 0) continue;
    const col = width(line.slice(0, i)); if (col < 40) continue;
    const cuts = lines.map((l) => { const j = at(l, col); return j >= 0 && l[j] === '│' ? j : -1; });
    if (cuts.filter((j) => j >= 0).length >= 6) return lines.map((l, n) => (cuts[n] >= 0 ? l.slice(0, cuts[n]).trimEnd() : l)).join('\n');
  }
  return text;
}

/** The parsed screen; `sig` (not enumerable, so it never reaches the API) is the bottom of the raw screen, to tell a still screen from an animating one. */
export function parseScreen(text: string): ScreenInfo {
  const info = parseScreenText(withoutPanel(text));
  Object.defineProperty(info, 'sig', { value: text.replace(/\s+$/, '').split('\n').slice(-10).map((l) => l.replace(/\d+/g, '#').trimEnd()).join('\n'), enumerable: false });
  return info;
}
export const screenSig = (s: ScreenInfo | null): string | undefined => (s as unknown as { sig?: string } | null)?.sig;

/** The menu itself: what is below the last full-width rule (above it is the conversation). */
function menuText(lines: string[]): string {
  let from = lines.length - 1; while (from > 0 && !RULE.test(lines[from])) from--;
  const body = lines.slice(RULE.test(lines[from]) ? from + 1 : Math.max(0, lines.length - 30)).filter((l) => !RULE.test(l)); const pad = Math.min(...body.filter((l) => l.trim()).map((l) => /^ */.exec(l)![0].length));
  return body.map((l) => l.slice(Number.isFinite(pad) ? pad : 0).trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\s+$/g, '');
}

const ASK_HEAD = /^\s*(?:←\s*)?Ask(?:\s+·\s+|\s{2,})(\S.*?)\s*(?:→\s*)?$/;
/** The question menu, read whole: it can be far taller than a permission prompt, with a description under every choice. */
function parseAsk(lines: string[]): ScreenInfo['permission'] | null {
  const filled = lines.map((l, i) => [l, i] as const).filter(([l]) => l.trim());
  const footer = filled.slice(-3); if (!/esc to cancel/i.test(footer.map(([l]) => l.trim()).join(' '))) return null;
  let head = lines.length - 1; while (head > 0 && !(ASK_HEAD.test(lines[head]) && RULE.test(lines[head - 1]))) head--;
  if (head <= 0) return null;
  const end = footer.find(([l]) => /(?:↑\/↓|←\/→|enter to|space to|esc to)/i.test(l))?.[1] ?? lines.length;
  const foot = lines.slice(end).join(' ');
  const tabs = ASK_HEAD.exec(lines[head])![1].split(/\s{2,}/).filter((t) => t !== 'Submit').map((t) => ({ label: t.replace(/\s*[✔✓]$/, ''), done: /[✔✓]$/.test(t) }));
  const options: PermissionOption[] = []; const above: string[] = []; const about: string[][] = [];
  let submit: string | undefined, onSubmit = false, more = false;
  for (const line of lines.slice(head + 1, end)) {
    if (/^\s*[↑↓]\s*\d+\s+more/.test(line)) { more = true; continue; }
    const m = /^(\s{0,3}(?:[❯>]\s*)?\s{0,4})(\d{1,2})\.\s+(?:\[([ x✔✓])\]\s*)?(.*?)\s*$/.exec(line);
    if (m && m[1].length <= 5 && (!options.length || Number(m[2]) === Number(options.at(-1)!.key) + 1)) {
      const chosen = m[3] === undefined && /\s[✔✓]$/.test(m[4]);
      options.push({ key: m[2], label: chosen ? m[4].replace(/\s*[✔✓]$/, '') : m[4], selected: /[❯>]/.test(m[1]), ...(m[3] !== undefined ? { checked: m[3] !== ' ' } : chosen ? { checked: true } : {}) });
      about.push([]); continue;
    }
    const button = /^\s*([❯>])?\s+(Next|Submit)\s*$/.exec(line);
    if (button && options.length) { submit = button[2]; onSubmit = !!button[1]; continue; }
    if (!line.trim()) continue;
    if (options.length) about.at(-1)!.push(line.trim()); else above.push(line.trim());
  }
  if (!options.length) return null;
  // (a line break inside a description arrives as a replacement character; the other breaks are only the terminal wrapping)
  options.forEach((o, i) => { const d = about[i].join(' ').replace(/\uFFFD/g, '\n').trim(); if (d) o.description = d; });
  const review = options[0].label === 'Submit answers';
  const multi = !review && options.some((o) => o.checked !== undefined) && !!submit;
  if (!review) options.at(-1)!.other = true;   // the last row is always the one you can type your own answer into
  const typing = !review && /ctrl\+g to edit/i.test(foot) && options.at(-1)!.selected;
  return { question: review ? 'Submit your answers?' : above.join(' '), detail: review ? above.join('\n') : '', options, ask: { tabs, multi, submit, onSubmit, typing, more } };
}
/** Which step tab is highlighted, from a capture with escapes (reverse video). */
export function askTab(ansi: string, tabs: { label: string }[]): number | undefined {
  for (const line of ansi.split('\n').reverse()) {
    if (!ASK_HEAD.test(line.replace(/\x1b\[[0-9;:]*m/g, ''))) continue;
    const on = /\x1b\[(?:[0-9;]*;)?7m([^\x1b]+)/.exec(line)?.[1].replace(/\s*[✔✓]\s*$/, '').trim();
    const i = tabs.findIndex((t) => t.label === on); return on === 'Submit' ? tabs.length : i < 0 ? undefined : i;
  }
  return undefined;
}

function parseScreenText(text: string): ScreenInfo {
  const lines = text.replace(/\s+$/, '').split('\n'); const tail = lines.slice(-30);
  const joined = tail.join('\n');
  const info: ScreenInfo = { state: 'unknown' };
  const modeLine = tail.filter((l) => l.trim()).slice(-3).reverse().find((l) => MODE.test(l) && !OPTION.test(l)); if (modeLine) info.mode = MODE.exec(modeLine)![1].toLowerCase();
  const effort = /[◐◑◒◓○●◔◕]\s*(low|medium|high|xhigh|max)\s*·\s*\/effort/i.exec(tail.slice(-3).join('\n')); if (effort) info.effort = effort[1].toLowerCase();
  const ends = tail.filter((l) => l.trim()).slice(-2).join(' ');
  const ask = parseAsk(lines); if (ask) return { ...info, state: 'permission', permission: ask };
  // A permission question: numbered options plus "Esc to cancel", near the bottom.
  if (/Esc to cancel/.test(joined) || (!modeLine && MENU_END.test(ends))) {
    const opts: PermissionOption[] = []; let first = -1;
    tail.forEach((l, i) => { const m = OPTION.exec(l); if (m && (opts.length === 0 || Number(m[2]) === opts.length + 1)) { if (first < 0) first = i; opts.push({ key: m[2], label: m[3], selected: !!m[1] }); } });
    if (opts.length >= 2) {
      let q = first - 1; while (q >= 0 && !tail[q].trim()) q--;
      // The detail is the tool call being approved: walk up from the question to its "● Tool(...)" header (kept), and never into the chat before it
      // (a "❯" prompt line, the banner/logo) — otherwise a short prompt drags earlier conversation into the card.
      let from = Math.max(0, q - 12); for (let i = q - 1; i >= from; i--) { if (/^\s*[●⏺]/.test(tail[i])) { from = i; break; } if (/^\s*❯/.test(tail[i])) { from = i + 1; break; } }
      const above: string[] = []; for (let i = from; i <= q; i++) above.push(tail[i]);
      const text = above.filter((l) => l.trim() && !RULE.test(l)); let question = (tail[q] ?? '').trim(), detail = text.slice(0, -1).join('\n').trim();
      // A settings menu (/model) has its title on top and an explanation below it, not a question right above the choices.
      if (!/\?$/.test(question) && text.length > 1 && /^\s*[A-Za-z]/.test(text[0]) && !/Esc to cancel/.test(joined)) { question = text[0].trim(); detail = text.slice(1).map((l) => l.trim()).join('\n'); }
      return { ...info, state: 'permission', permission: { question, detail, options: opts } };
    }
    return { ...info, state: 'dialog', hint: menuText(lines) };   // trust prompt, theme picker, login… — answer in the terminal view
  }
  if (/Press Enter to continue|Let's get started|Choose the text style|trust this folder/i.test(joined)) return { ...info, state: 'dialog', hint: tail.filter((l) => l.trim()).join('\n') };
  const working = tail.slice(-14).find((l) => /^\s*[✻✶✳✢✽·*●]\s+\S.*…/.test(l) && /\(\d+[sm]\b|\d+m \d+s|\b(?:esc|ctrl\+c) to interrupt\b|tokens\)|[↑↓]\s*[\d.]+k?\s*tokens/i.test(l));
  if (/(?:esc|ctrl\+c) to interrupt/i.test(tail.slice(-8).join("\n")) || working) return { ...info, state: 'working', working: (working ?? '').replace(/^\s*\S\s+/, '').trim() || undefined };
  if (tail.some((l) => /^\s*❯/.test(l)) || modeLine) return { ...info, state: 'idle' };
  return info;
}

/** Is `snippet` still in the prompt box (between the last two rules)? The same words just above it are the echo of a message that was sent, and
 *  while a menu is open there is no prompt box: an extra Enter there would pick its first entry (/memory then opens a file in an editor). */
export function stillTyped(raw: string, snippet: string): boolean {
  const state = parseScreen(raw).state; if (state === 'permission' || state === 'dialog') return false;
  const lines = raw.replace(/\s+$/, '').split('\n'); let end = lines.length - 1; while (end >= 0 && !RULE.test(lines[end])) end--;
  let from = end - 1; while (from >= 0 && !RULE.test(lines[from])) from--;
  if (end < 0) return lines.slice(-8).join('\n').includes(snippet);          // no box drawn (an older version)
  if (from < 0) return false;                                                // one rule: a menu that is still being drawn
  return /^\s*[❯>!]/.test(lines[from + 1] ?? '') && lines.slice(from + 1, end).join('\n').includes(snippet);
}

/** Claude Code's grey "prompt suggestion": on an empty prompt, the dim text after the cursor (Tab accepts it in the terminal). `text` is a tmux capture with escapes. */
export function promptSuggestion(text: string, cursorX: number, cursorY: number): string | undefined {
  const line = text.replace(/\x1b\[[0-9;:]*m/g, '').split('\n')[cursorY]; if (!line) return undefined;
  const chars = [...line]; const before = chars.slice(0, cursorX).join('').trim(); if (before !== '❯' && before !== '>') return undefined;   // something is typed already → no suggestion
  const rest = chars.slice(cursorX).join('').trim(); if (!rest || /^Try "/.test(rest) || rest.length > 500) return undefined;
  return rest;
}

export interface UsageSection { label: string; percent: number | null; resets: string }
/** The /usage screen: plan limits ("Current session 54% used, Resets 2:40am"), plus the raw text for anything we don't parse. */
export function parseUsageScreen(text: string): { sections: UsageSection[]; session: string; raw: string } {
  const lines = text.split('\n').map((l) => l.replace(/\s+$/, '')); const sections: UsageSection[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /(\d{1,3})%\s*used/.exec(lines[i]); if (!m) continue;
    let label = ''; for (let k = i - 1; k >= Math.max(0, i - 3); k--) { const t = lines[k].trim(); if (t && !/[█▌░▒▓]{3,}/.test(t) && !/^Resets/.test(t)) { label = t; break; } }
    const resets = (lines.slice(i + 1, i + 3).find((l) => /^\s*Resets/.test(l)) ?? '').trim().replace(/^Resets\s*/, '');
    sections.push({ label: label || 'Usage', percent: Number(m[1]), resets });
  }
  const s = lines.findIndex((l) => /^\s*Session\s*$/.test(l)); const sessionLines: string[] = [];
  if (s >= 0) for (let i = s + 1; i < lines.length && lines[i].trim() && !/to switch|Esc to close/.test(lines[i]); i++) sessionLines.push(lines[i].trim());
  return { sections, session: sessionLines.join('\n'), raw: lines.filter((l) => l.trim()).join('\n') };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const partsIn = (ms: number, zone: string) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(ms)).filter((x) => x.type !== 'literal').map((x) => [x.type, Number(x.value)])) as Record<'year' | 'month' | 'day' | 'hour' | 'minute', number>;
/** The instant at which a wall clock in `zone` shows the given date/time. */
function wallToMs(y: number, mo: number, d: number, h: number, mi: number, zone: string): number {
  let guess = Date.UTC(y, mo - 1, d, h, mi);
  for (let i = 0; i < 3; i++) { const p = partsIn(guess, zone); guess += Date.UTC(y, mo - 1, d, h, mi) - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute); }
  return guess;
}
/** Claude's "Resets 2:39am (UTC)" / "Resets Nov 27, 5:59pm (UTC)" shown in the owner's time zone ("Nov 26, 5:39 PM AKST"). Anything it cannot read is returned unchanged. */
export function resetInZone(text: string, tz: string, now = new Date()): string {
  const m = /^(?:([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+)?(\d{1,2})(?::(\d{2}))?\s*([ap]m)\s*(?:\(([^)]+)\))?/i.exec(text.trim()); if (!m) return text;
  try {
    const zone = m[6]?.trim() || tz; let h = Number(m[3]) % 12 + (m[5].toLowerCase() === 'pm' ? 12 : 0); const mi = Number(m[4] ?? 0);
    const nowP = partsIn(now.getTime(), zone); let ms: number;
    if (m[1]) { const mo = MONTHS.indexOf(m[1].toLowerCase()) + 1; if (!mo) return text; ms = wallToMs(nowP.year, mo, Number(m[2]), h, mi, zone); if (ms < now.getTime() - 86400000) ms = wallToMs(nowP.year + 1, mo, Number(m[2]), h, mi, zone); }
    else { ms = wallToMs(nowP.year, nowP.month, nowP.day, h, mi, zone); if (ms < now.getTime()) ms += 86400000; }
    const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { timeZone: tz, ...o }).format(new Date(ms));
    const sameDay = f({ year: 'numeric', month: 'numeric', day: 'numeric' }) === new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric' }).format(now);
    return (sameDay ? 'today ' : f({ month: 'short', day: 'numeric' }) + ', ') + f({ hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  } catch { return text; }
}
