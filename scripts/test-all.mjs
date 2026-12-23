// Everything except the layout test: the unit tests (one process per file) at the same time as the three browser suites
// (the pages in three parts, the Code tab, and bugs that must not come back). Without a Chrome or Chromium only the unit tests run.
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { existsSync } from 'node:fs';
const run = (name, cmd, args) => new Promise((res) => {
  const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }); let out = '';
  p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d));
  p.on('close', (code) => res({ name, code, out }));
});
const t0 = Date.now();
const jobs = [run('unit', 'node', ['--test', `--test-concurrency=${availableParallelism()}`, 'test/*.test.ts'])];
const ready = existsSync(new URL('../web-src/node_modules/playwright-core', import.meta.url)) && (await import('../web-src/e2e/browser.mjs')).browserPath;
if (!process.argv.includes('--no-browser')) {
  if (ready) for (const [name, file] of [['pages', 'parallel'], ['code tab', 'code'], ['regressions', 'regress']]) jobs.push(run(name, 'node', [`web-src/e2e/${file}.mjs`]));
  else console.log('Browser tests SKIPPED: they need `cd web-src && npm install` and a Chrome or Chromium (or CHROMIUM=<path>).');
}
const rs = await Promise.all(jobs);
for (const r of rs) {
  const tail = r.name === 'unit' ? r.out.split('\n').filter((l) => /^(✖|ℹ (tests|pass|fail))|not ok/.test(l)).join('\n') : r.out.trim();
  console.log(`\n== ${r.name}: ${r.code === 0 ? 'PASS' : 'FAIL'} ==\n${tail}`);
}
console.log(`\nTotal ${((Date.now() - t0) / 1000).toFixed(0)}s`);
process.exit(rs.every((r) => r.code === 0) ? 0 : 1);
