import { statSync } from 'node:fs';
import { execFile } from 'node:child_process';

/** Thin wrapper over the tmux CLI. Its own server (a dedicated socket), arguments always passed as arrays (no shell). */
export interface Tmux {
  available(): Promise<boolean>;
  has(name: string): Promise<boolean>;
  list(): Promise<string[]>;
  start(name: string, cwd: string, argv: string[], env?: Record<string, string>): Promise<void>;
  kill(name: string): Promise<void>;
  capture(name: string, scrollback?: number): Promise<string>;
  literal(name: string, text: string): Promise<void>;
  keys(name: string, keys: string[]): Promise<void>;
  paste(name: string, text: string): Promise<void>;
  /** The pane as it looks (colors included) with its size and cursor, for the interactive terminal view. */
  snapshot(name: string): Promise<Snapshot>;
  resize(name: string, cols: number, rows: number): Promise<void>;
}
export interface Snapshot { text: string; cols: number; rows: number; cursorX: number; cursorY: number; cursorVisible: boolean }

const CSI_KEYS: Record<string, string> = { A: 'Up', B: 'Down', C: 'Right', D: 'Left', H: 'Home', F: 'End', Z: 'BTab', P: 'F1', Q: 'F2', R: 'F3', S: 'F4' };
const TILDE_KEYS: Record<string, string> = { '1': 'Home', '2': 'IC', '3': 'DC', '4': 'End', '5': 'PPage', '6': 'NPage', '7': 'Home', '8': 'End', '15': 'F5', '17': 'F6', '18': 'F7', '19': 'F8', '20': 'F9', '21': 'F10', '23': 'F11', '24': 'F12' };
export type RawPart = { lit: string } | { key: string };
/** What a real terminal sends (typed characters, control codes, arrow-key escape sequences) as tmux literals and key names. Only names from fixed tables ever reach tmux. */
export function parseRawInput(data: string): RawPart[] {
  const out: RawPart[] = []; let lit = ''; const flush = () => { if (lit) { out.push({ lit }); lit = ''; } };
  const key = (k: string) => { flush(); out.push({ key: k }); };
  for (let i = 0; i < data.length; i++) {
    const c = data[i];
    if (c === '\x1b') {
      const n = data[i + 1];
      if (n === '[' || n === 'O') {
        const m = /^[\d;?>]*[A-Za-z~]/.exec(data.slice(i + 2));
        if (!m) { key('Escape'); continue; }
        const seq = m[0]; i += 1 + seq.length; const fin = seq.slice(-1); const nums = seq.slice(0, -1).split(';');
        const base = fin === '~' ? TILDE_KEYS[nums[0]] : CSI_KEYS[fin]; if (!base) continue;   // anything unknown (focus reports, replies) is dropped
        const mod = Number(nums[1] ?? 1) - 1; const pre = (mod & 4 ? 'C-' : '') + (mod & 2 ? 'M-' : '') + (mod & 1 && !base.startsWith('BTab') ? 'S-' : '');
        key(pre + base); continue;
      }
      if (n !== undefined && n >= ' ' && n !== '\x7f') { key('M-' + n); i++; continue; }
      key('Escape'); continue;
    }
    if (c === '\r') key('Enter');
    else if (c === '\t') key('Tab');
    else if (c === '\x7f' || c === '\b') key('BSpace');
    else if (c === '\n') key('C-j');
    else if (c < ' ') key('C-' + String.fromCharCode(c.charCodeAt(0) + 96));
    else lit += c;
  }
  flush(); return out;
}

/** The keys the web UI may press (nothing else is passed to tmux as a key name). */
export const ALLOWED_KEYS = new Set(['Enter', 'Escape', 'Tab', 'BTab', 'Up', 'Down', 'Left', 'Right', 'Space', 'BSpace', 'C-c', 'C-d', 'C-l', 'C-o', 'C-t', 'C-r', 'y', 'n', ...'0123456789']);

const T = (n: string) => (n.startsWith('%') ? n : n + ':');   // a pane id (%3) is used as is; a session name needs the trailing colon
export interface PaneInfo { session: string; pane: string; command: string; cwd: string; window: string }
export function makeTmux(bin: string, socket: string): Tmux & { panes(): Promise<PaneInfo[]> } {
  const run = (args: string[], input?: string): Promise<string> => new Promise((resolve, reject) => {
    const p = execFile(bin, [socket.startsWith('/') ? '-S' : '-L', socket, ...args], { timeout: 15000, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' }, (err, stdout, stderr) => {
      if (err) return reject(new Error((stderr || err.message).trim().slice(0, 300)));
      resolve(stdout);
    });
    if (input !== undefined) { p.stdin?.on('error', () => {}); p.stdin?.end(input); }
  });
  const noServer = (e: Error) => /no server running|no sessions|error connecting|can't find session|no current target/i.test(e.message);   // ("no current target": a server that is up but has no sessions)
  return {
    // A path socket means "the tmux server running on the host": it must already exist (we never start a server of our own there, or sessions would run inside the container).
    available: () => new Promise((r) => execFile(bin, ['-V'], { timeout: 5000 }, (e) => {
      if (e) return r(false); if (!socket.startsWith('/')) return r(true);
      try { if (!statSync(socket).isSocket()) return r(false); } catch { return r(false); }
      run(['list-sessions']).then(() => r(true), (er: Error) => r(/no sessions/i.test(er.message)));   // the host's server must answer (a dead one leaves a stale socket file)
    })),
    has: (name) => (name.startsWith('%') ? run(['display-message', '-p', '-t', name, '#{pane_id}']).then((o) => o.trim() === name, () => false) : run(['has-session', '-t', '=' + name]).then(() => true, () => false)),
    panes: () => run(['list-panes', '-a', '-F', '#{session_name} @@ #{pane_id} @@ #{pane_current_command} @@ #{pane_current_path} @@ #{window_name}']).then((o) => o.split('\n').filter(Boolean).map((l) => { const [session, pane, command, cwd, window] = l.split(' @@ '); return { session, pane, command, cwd, window }; }), (e) => { if (noServer(e)) return []; throw e; }),
    list: () => run(['list-sessions', '-F', '#{session_name}']).then((o) => o.split('\n').filter(Boolean), (e) => { if (noServer(e)) return []; throw e; }),
    start: async (name, cwd, argv, env = {}) => {
      const e = Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]);
      await run(['new-session', '-d', '-s', name, '-x', '140', '-y', '45', '-c', cwd, ...e, '--', ...argv]);
      await run(['set-option', '-t', name, 'history-limit', '20000']).catch(() => {});
    },
    kill: (name) => run(['kill-session', '-t', '=' + name]).then(() => {}, (e) => { if (!noServer(e)) throw e; }),
    capture: (name, scrollback = 0) => run(['capture-pane', '-p', '-t', T(name), ...(scrollback ? ['-S', `-${scrollback}`] : [])]),
    literal: (name, text) => run(['send-keys', '-t', T(name), '-l', '--', text]).then(() => {}),
    keys: (name, keys) => run(['send-keys', '-t', T(name), ...keys]).then(() => {}),
    snapshot: async (name) => {
      const [text, info] = await Promise.all([run(['capture-pane', '-e', '-p', '-t', T(name)]), run(['display-message', '-p', '-t', T(name), '#{pane_width} #{pane_height} #{cursor_x} #{cursor_y} #{cursor_flag}'])]);
      const [cols, rows, cx, cy, vis] = info.trim().split(' ').map(Number);
      return { text, cols: cols || 80, rows: rows || 24, cursorX: cx || 0, cursorY: cy || 0, cursorVisible: vis !== 0 };
    },
    resize: (name, cols, rows) => run(['resize-window', '-t', T(name), '-x', String(Math.min(400, Math.max(20, Math.round(cols)))), '-y', String(Math.min(200, Math.max(5, Math.round(rows))))]).then(() => {}),
    paste: async (name, text) => { await run(['load-buffer', '-b', 'cc-in', '-'], text); await run(['paste-buffer', '-p', '-d', '-b', 'cc-in', '-t', T(name)]); },
  };
}
