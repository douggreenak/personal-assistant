import test from 'node:test';
import assert from 'node:assert/strict';
import { promptSuggestion } from '../src/code/screen.ts';

test('reads the grey suggestion after an empty prompt', () => {
  const t = '──────\n\x1b[39m❯ \x1b[2mrun the tests\x1b[0m\n──────';
  assert.equal(promptSuggestion(t.replace(' ', ' '), 2, 1), 'run the tests');
});
test('no suggestion when something is typed or only the Try hint shows', () => {
  assert.equal(promptSuggestion('❯ hello world', 7, 0), undefined);
  assert.equal(promptSuggestion('❯ Try "fix lint errors"', 2, 0), undefined);
  assert.equal(promptSuggestion('❯ ', 2, 0), undefined);
});
