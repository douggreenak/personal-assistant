import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseScreen, withoutPanel } from '../src/code/screen.ts';

const row = (left: string, right: string, wide = 0) => left + ' '.repeat(60 - left.length - wide) + '│' + right;
const rule = '─'.repeat(100);
const screen = [
  row('● Both windows are filled. 🎉 Now a night shot. 夜', '─'.repeat(39), 1),
  row('', 'public/models/max.glb'),
  row('● Building and photograph night and day · 40s', '─'.repeat(39)),
  row('  ⎿  $ npm run build', 'Binary file - cannot display diff'),
  row('', ''),
  row('· Coalescing… (36m 34s · ↓ 28.6k tokens)', '─'.repeat(39)),
  row('  ⎿  Tip: Use /btw to ask a side question', 'public/models/tex/prop.webp'),
  row('', ''),
  rule, '❯ ', rule,
  '  ⏵⏵ bypass permissions on (shift+tab to cycle) · esc to interrupt',
].join('\n');

test('a panel docked beside the chat is not read as part of the status line', () => {
  const s = parseScreen(screen);
  assert.equal(s.state, 'working');
  assert.equal(s.working, 'Coalescing… (36m 34s · ↓ 28.6k tokens)');
  const left = withoutPanel(screen);
  assert.ok(!left.includes('│') && !left.includes('Binary file'), left);
  assert.ok(left.includes(rule), 'the prompt box stays');
});

test('tables and short boxes are left alone', () => {
  const table = ['┌──────┬──────┐', '│ a    │ b    │', '├──────┼──────┤', '│ 1    │ 2    │', '└──────┴──────┘'].join('\n');
  assert.equal(withoutPanel(table), table);
});
