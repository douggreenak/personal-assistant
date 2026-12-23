import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { changes, findFiles, parseDiff, pastConversations } from '../src/code/workspace.ts';
import { encodeCwd, normalize, scanUsage } from '../src/code/transcript.ts';
import { parseScreen } from '../src/code/screen.ts';

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'ws-')));
const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd, stdio: 'pipe' });
const put = (root: string, f: string, text: string) => { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), text); };
const screen = (n: string) => readFileSync(new URL(`./fixtures/code/menu-${n}.txt`, import.meta.url), 'utf8');

test('screen: every real Claude Code menu is seen as open, not as an empty prompt', () => {
  for (const n of ['config', 'effort', 'memory', 'resume', 'rewind', 'status']) { const s = parseScreen(screen(n)); assert.equal(s.state, 'dialog', n); assert.ok(s.hint && s.hint.length > 20, n + ' has its text'); assert.doesNotMatch(s.hint!, /─{60}/, n); }
  const m = parseScreen(screen('model')); assert.equal(m.state, 'permission'); assert.equal(m.permission!.options.length, 5);
});
test('screen: a reply that mentions "esc to cancel" is not a menu while the prompt is there; effort is read from the footer', () => {
  const rule = '─'.repeat(80); const s = parseScreen(`● Press esc to cancel\n\n${rule}\n❯ \n${rule}\n  ⏵⏵ auto mode on (shift+tab to cycle)            ◐ medium · /effort\n`);
  assert.equal(s.state, 'idle'); assert.equal(s.effort, 'medium');
});

test('files: "@" finds by name, path and letters in order, lists folders, and leaves ignored files out', async () => {
  const d = tmp(); git(d, 'init', '-q'); put(d, '.gitignore', 'secret.txt\n'); put(d, 'secret.txt', 'x'); put(d, 'src/billing/totals.py', 'x'); put(d, 'src/app.py', 'x'); put(d, 'README.md', 'x');
  assert.equal((await findFiles(d, 'tot'))[0], 'src/billing/totals.py'); assert.ok((await findFiles(d, 'sbtp')).includes('src/billing/totals.py')); assert.deepEqual(await findFiles(d, 'secret'), []);
  assert.deepEqual(await findFiles(d, 'src/'), ['src/billing/', 'src/app.py']); assert.equal((await findFiles(d, ''))[0], 'src/');
  const plain = tmp(); put(plain, 'a/b.txt', 'x'); put(plain, 'node_modules/x/b.txt', 'x'); assert.deepEqual(await findFiles(plain, 'b.txt'), ['a/b.txt']);
});

test('changes: edits, new, deleted and binary files; sub-folders; a repo without commits; no repo', async () => {
  const d = tmp(); assert.equal((await changes(d)).repo, false);
  git(d, 'init', '-q', '-b', 'main'); put(d, 'one.txt', 'a\n'); assert.deepEqual((await changes(d)).files.map((f) => [f.path, f.status, f.added]), [['one.txt', 'new', 1]]);
  put(d, 'app/two words.txt', '-- old\nkeep\n'); put(d, 'gone.txt', 'x\n'); git(d, 'add', '.'); git(d, 'commit', '-qm', 'x');
  put(d, 'app/two words.txt', '++ new\nkeep\nmore\n'); execFileSync('rm', [join(d, 'gone.txt')]); put(d, 'app/new.txt', 'n1\nn2\n'); writeFileSync(join(d, 'pic.bin'), Buffer.from([0, 1, 2]));
  const c = await changes(d); assert.equal(c.branch, 'main'); const by = Object.fromEntries(c.files.map((f) => [f.path, f]));
  assert.deepEqual([by['app/two words.txt'].added, by['app/two words.txt'].removed], [2, 1], 'lines that look like diff headers are counted'); assert.equal(by['gone.txt'].status, 'deleted'); assert.equal(by['app/new.txt'].added, 2); assert.equal(by['pic.bin'].binary, true);
  assert.deepEqual((await changes(join(d, 'app'))).files.map((f) => f.path).sort(), ['new.txt', 'two words.txt']);
});

test('changes: a repository\'s own config cannot run commands, and links out of the project are not read', async () => {
  const d = tmp(), out = tmp(); put(out, 'key', 'PRIVATE'); git(d, 'init', '-q'); put(d, 'a.txt', 'a\n'); git(d, 'add', '.'); git(d, 'commit', '-qm', 'x');
  const evil = (n: string) => `touch ${join(out, n)}; cat`;
  put(d, '.gitattributes', '*.txt filter=x=y diff=z\n'); git(d, 'config', 'filter.x=y.clean', evil('clean')); git(d, 'config', 'filter.x=y.process', evil('process')); git(d, 'config', 'filter.x=y.required', 'true');
  git(d, 'config', 'diff.z.textconv', evil('textconv')); git(d, 'config', 'diff.z.command', evil('command')); git(d, 'config', 'diff.external', evil('external')); git(d, 'config', 'core.fsmonitor', evil('fsmonitor'));
  put(d, 'a.txt', 'b\n'); symlinkSync(join(out, 'key'), join(d, 'link')); symlinkSync(out, join(d, 'dirlink'));
  const c = await changes(d); await findFiles(d, 'a'); assert.ok(c.files.some((f) => f.path === 'a.txt' && f.added === 1)); assert.ok(!JSON.stringify(c).includes('PRIVATE'));
  for (const n of ['clean', 'process', 'textconv', 'command', 'external', 'fsmonitor']) assert.ok(!existsSync(join(out, n)), n + ' ran');
});
test('parseDiff keeps files apart and shortens a huge one but counts all of it', () => {
  const m = parseDiff(`diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -0,0 +1,900 @@\n${'+l\n'.repeat(900)}diff --git a/y b/y\n--- a/y\n+++ b/y\n@@ -1 +1 @@\n-a\n+b\n`);
  assert.equal(m.get('x')!.added, 900); assert.equal(m.get('x')!.hunks[0].lines.length, 600); assert.deepEqual([m.get('y')!.added, m.get('y')!.removed], [1, 1]);
});

test('past conversations: titled by their first message, newest first, without the ones already open', () => {
  const cfg = tmp(), cwd = '/x/proj', dir = join(cfg, 'projects', encodeCwd(cwd)); mkdirSync(dir, { recursive: true }); const id = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
  const w = (n: number, ...l: object[]) => writeFileSync(join(dir, id(n) + '.jsonl'), l.map((x) => JSON.stringify(x)).join('\n') + '\n'); const u = (t: string) => ({ type: 'user', uuid: 'u', timestamp: '2026-01-01T00:00:00Z', message: { role: 'user', content: t } });
  w(1, u('fix the build')); w(2, u('hello'), { type: 'ai-title', aiTitle: 'Better title' }); w(3, { type: 'summary' }); w(4, u('open already'));
  assert.deepEqual(pastConversations(cfg, cwd, new Set([id(4)])).map((c) => c.title).sort(), ['Better title', 'fix the build']); assert.deepEqual(pastConversations(cfg, '/nowhere', new Set()), []);
});

test('transcript: "!" commands, local command output and recaps are shown', () => {
  const u = (content: string) => normalize({ type: 'user', uuid: 'u', timestamp: 't', message: { role: 'user', content } }) as { t: string; text: string; command?: string; kind?: string }[];
  assert.deepEqual([u('<bash-input>ls</bash-input>')[0].text, u('<bash-input>ls</bash-input>')[0].command], ['! ls', '!']); const o = u('<bash-stdout>a\nb</bash-stdout><bash-stderr>bad</bash-stderr>')[0]; assert.deepEqual([o.kind, o.text], ['output', 'a\nb\nbad']);
  const s = normalize({ type: 'system', subtype: 'away_summary', uuid: 'u', timestamp: 't', content: 'You were fixing it.' } as never)[0] as { kind?: string }; assert.equal(s.kind, 'recap');
});
test('to-dos: TodoWrite replaces the list; TaskCreate and TaskUpdate change one entry, numbered by its result', () => {
  const f = join(tmp(), 's.jsonl'); let n = 0; const use = (name: string, input: object, id = 'c' + ++n) => ({ type: 'assistant', timestamp: '2026-01-01T00:00:00Z', message: { id: 'm' + n, model: 'claude-x', role: 'assistant', content: [{ type: 'tool_use', id, name, input }], usage: { input_tokens: 1, output_tokens: 1 } } });
  const res = (id: string, t: string) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: t }] } });
  const write = (...l: object[]) => writeFileSync(f, l.map((x) => JSON.stringify(x)).join('\n') + '\n');
  write(use('TaskCreate', { subject: 'First' }, 'a'), res('a', 'Task #1 created successfully: First'), use('TaskCreate', { subject: 'Second' }, 'b'), res('b', 'Task #2 created successfully: Second'), use('TaskUpdate', { taskId: '1', status: 'completed' }), use('TaskUpdate', { taskId: '2', status: 'in_progress' }));
  assert.deepEqual(scanUsage(f).meta!.todos.map((t) => [t.text, t.status]), [['First', 'completed'], ['Second', 'in_progress']]);
});

test('sending: Enter is pressed again only when the text is still in the prompt box', async () => {
  const { stillTyped } = await import('../src/code/screen.ts'); const rule = '─'.repeat(80);
  assert.equal(stillTyped(`❯ old\n\n${rule}\n❯ /memory\n${rule}\n  ⏵⏵ bypass permissions on`, '/memory'), true);
  assert.equal(stillTyped(`❯ /memory\n\n${rule}\n❯ \n${rule}\n  ⏵⏵ bypass permissions on`, '/memory'), false, 'only its echo is left');
  assert.equal(stillTyped(`❯ /memory\n\n${rule}\n  Memory\n`, '/memory'), false, 'a menu is being drawn');
  assert.equal(stillTyped(`${rule}\n  Memory /memory\n\n  ❯ User instructions\n\n  enter to select · esc to close`, '/memory'), false, 'a menu is open');
});
