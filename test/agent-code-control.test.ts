import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeCtx } from './helpers.ts';
import * as C from '../src/code/manager.ts';
import { TOOLS, type AgentState } from '../src/agent.ts';

const FAKE = new URL('./fixtures/code/fake-claude.mjs', import.meta.url).pathname;
let haveTmux = true; try { execFileSync('tmux', ['-V']); } catch { haveTmux = false; }
const base = mkdtempSync(join(tmpdir(), 'cc-ctl-')); const socket = 'test-' + Math.random().toString(36).slice(2, 8);
const root = join(base, 'root'); mkdirSync(root);
const { ctx } = makeCtx(() => ({}), { env: { ASSISTANT_DATA: join(base, 'data'), CODE_ROOT: root, CODE_CLAUDE_BIN: FAKE, CODE_TMUX_SOCKET: socket, CLAUDE_CONFIG_DIR: join(base, 'cfg'), CODE_TMUX_DIRS: join(base, 'none') } });
after(() => { try { execFileSync('tmux', ['-L', socket, 'kill-server']); } catch { /* none */ } });
const tool = TOOLS.find((t) => t.name === 'code_control')!;
const state = (tainted = false): AgentState => ({ ctx, images: [], sourceId: 't', tainted, reads: [] });

test('agent code_control: create, list, rename, send, delete sessions; refused after untrusted text', { skip: !haveTmux }, async () => {
  assert.match(await tool.run(state(true), { do: 'create_project', name: 'Nope' }) as string, /Refused/);
  assert.match(await tool.run(state(), { do: 'create_project', name: 'Billing', folder: 'billing' }) as string, /Done: created project "Billing"/);
  assert.match(await tool.run(state(), { do: 'create_project', name: 'Escape', folder: '../outside' }) as string, /Not done yet: .*outside the projects folder/);
  const p = C.listProjects(ctx)[0]; assert.equal(p.name, 'Billing'); assert.equal(C.listProjects(ctx).length, 1);
  assert.match(await tool.run(state(), { do: 'list' }) as string, /Billing[\s\S]*no sessions/);
  assert.match(await tool.run(state(true), { do: 'create', project: 'billing' }) as string, /Refused/);
  assert.equal(C.listSessionRows(ctx).length, 0);
  assert.match(await tool.run(state(), { do: 'create', project: 'bill', title: 'invoices', mode: 'manual' }) as string, /Done: created and started session "invoices"/);
  const [row] = C.listSessionRows(ctx, p.id); assert.equal(row.title, 'invoices');
  assert.match(await tool.run(state(), { do: 'rename', session: 'invoic', title: 'invoice page' }) as string, /Done: renamed/);
  assert.match(await tool.run(state(), { do: 'send', session: 'invoice page', text: 'hello' }) as string, /Done: sent/);
  assert.match(await tool.run(state(true), { do: 'delete', session: 'invoice' }) as string, /Refused/);
  assert.match(await tool.run(state(), { do: 'delete', session: 'invoice' }) as string, /Done: deleted/);
  assert.equal(C.listSessionRows(ctx).length, 0);
  assert.match(await tool.run(state(), { do: 'stop', session: 'nothing' }) as string, /No match/);
});
