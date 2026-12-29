// Claude's own questions (AskUserQuestion), as Claude Code 2.1 draws them. Screens captured from the real program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseScreen, askTab } from '../src/code/screen.ts';

const RULE = '─'.repeat(100);
const screen = (...body: string[]) => ['❯ ask me things', '', RULE, ...body].join('\n');

test('one step of several: the whole question, its choices and their descriptions, and the tabs', () => {
  const long = Array.from({ length: 30 }, (_, i) => `       line ${i} of a long description`);
  const s = parseScreen(screen('  Ask  Color ✔   Features   Submit', '', '  Which color do you prefer?', '  ❯ 1. Red', ...long, '    2. Blue', '       Cool.\uFFFD1. not a choice', '    3. Type something else', '', '  ↑/↓ to navigate · ←/→ to switch · enter to select · esc to cancel'));
  assert.equal(s.state, 'permission');
  const p = s.permission!; assert.equal(p.question, 'Which color do you prefer?');
  assert.deepEqual(p.options.map((o) => o.label), ['Red', 'Blue', 'Type something else']);
  assert.match(p.options[0].description!, /line 0 .* line 29 of a long description/); assert.equal(p.options[1].description, 'Cool.\n1. not a choice'); assert.equal(p.options[2].other, true);
  assert.deepEqual(p.ask!.tabs, [{ label: 'Color', done: true }, { label: 'Features', done: false }]); assert.equal(p.ask!.multi, false);
});

test('tick-all-that-apply: checkboxes, the Next button and where the cursor is', () => {
  const s = parseScreen(screen('  Ask  Color ✔   Features ✔   Layout   Submit', '', '  Which features do you want?', '    1. [✔] Search', '           Find things.', '    2. [ ] Export', '    3. [ ] Type something else', '  ❯    Next', '', '  ↑/↓ to navigate · ←/→ to switch · space to toggle · esc to cancel'));
  const p = s.permission!; assert.deepEqual(p.options.map((o) => o.checked), [true, false, false]);
  assert.equal(p.ask!.multi, true); assert.equal(p.ask!.submit, 'Next'); assert.equal(p.ask!.onSubmit, true);
  assert.equal(p.options[0].description, 'Find things.');
});

test('typing your own answer, choices scrolled out of sight, and the final review', () => {
  const typing = parseScreen(screen('  Ask · Size', '', '  Which size?', '    1. Small', '  ❯ 2. Type something else', '', '  ↑/↓ to navigate · enter to submit · ctrl+g to edit in Vim · esc to cancel'));
  assert.equal(typing.permission!.ask!.typing, true);
  const cut = parseScreen(screen('  Ask  Color   Features   Submit', '', '  Which color?', '  ❯ 1. Red', '    ↓ 4 more', '', '', '  ←/→ to switch · enter to select · esc to cancel'));
  assert.equal(cut.permission!.ask!.more, true); assert.equal(cut.permission!.options.length, 1);
  const review = parseScreen(screen('  Ask  Color ✔   Features ✔   Submit', '', '  Color:     Blue', '  Features:  Search, Export', '', '  ❯ 1. Submit answers', '    2. Cancel', '', '  ↑/↓ to navigate · enter to select · esc to cancel'));
  assert.equal(review.permission!.question, 'Submit your answers?'); assert.match(review.permission!.detail, /Color: +Blue\nFeatures: +Search, Export/);
});

test('the highlighted step is read from the reverse-video tab', () => {
  const tabs = [{ label: 'Color' }, { label: 'Features' }];
  assert.equal(askTab('  \x1b[1mAsk \x1b[0m  Color ✔  \x1b[7m Features \x1b[0m  Submit', tabs), 1);
  assert.equal(askTab('  \x1b[1mAsk \x1b[7m Color \x1b[0m  Features   Submit', tabs), 0);
});
