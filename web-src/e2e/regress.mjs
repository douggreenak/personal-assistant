// Browser test for bugs that were fixed once and must not come back: lost typing, pages drawing over each other, dead buttons, missing icons.
// Runs against a THROWAWAY assistant (temp data dir, no model). About half a minute.
//   usage: node web-src/e2e/regress.mjs
import { launch, pinkOrPurple } from './browser.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const root = new URL('../../', import.meta.url).pathname, dir = mkdtempSync(join(tmpdir(), 'assistant-regress-'));
const port = 20000 + Math.floor(Math.random() * 20000), base = `http://127.0.0.1:${port}`, TOKEN = 't'.repeat(32);
const srv = spawn('node', ['src/main.ts'], { cwd: root, env: { PATH: process.env.PATH, PORT: String(port), HOST: '127.0.0.1', ASSISTANT_DATA: dir, ASSISTANT_TOKEN: TOKEN, INGEST_TOKEN: 'i'.repeat(32), WEB_PASSWORD: 'regress-password-1', CLAUDE_BIN: '/bin/false', CODE_ROOT: join(dir, 'projects'), CODE_CLAUDE_BIN: join(root, 'test/fixtures/code/fake-claude.mjs'), CODE_TMUX_SOCKET: 'regress' + port, CLAUDE_CONFIG_DIR: join(dir, 'cfg'), TZ_NAME: 'America/Anchorage' }, stdio: 'ignore' });
const stop = () => { srv.kill(); try { execFileSync('tmux', ['-L', 'regress' + port, 'kill-server'], { stdio: 'ignore' }); } catch { /* none running */ } }; process.on('exit', stop); for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(1));
for (let i = 0; i < 200; i++) { try { if ((await fetch(base + '/healthz')).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 200)); }
const call = (m, p, b) => fetch(base + p, { method: m, headers: { authorization: 'Bearer ' + TOKEN, 'content-type': 'application/json' }, body: b && JSON.stringify(b) }).then((r) => r.json());
const mk = async (b) => (await call('POST', '/items', b)).item;
const it = await mk({ kind: 'task', title: 'Replace the pump' }); await mk({ kind: 'reminder', title: 'Water the plants' }); await mk({ kind: 'ticket', title: 'Printer offline' });
{ const d = new DatabaseSync(join(dir, 'assistant.db'), { timeout: 5000 }); const ins = d.prepare("INSERT INTO approvals (created_at, kind, summary, reason, payload) VALUES (?, 'action', ?, 'money', ?)");
  for (const t of ['Pay rent', 'Pay power']) ins.run(new Date().toISOString(), 'Create task: ' + t, JSON.stringify({ action: { op: 'create', kind: 'task', title: t, confidence: 1, flags: ['money'], why: 'x' } })); d.close(); }

const browser = await launch();
const ctx = await browser.newContext({ viewport: { width: 1300, height: 900 } });
// Signed in; background refreshes (10 s or more) come every second; no crypto.randomUUID, as on plain http over a tailnet.
await ctx.addInitScript((t) => { if (!location.protocol.startsWith('http')) return; localStorage.setItem('assistant_token', t); const si = window.setInterval.bind(window); window.setInterval = (f, ms, ...a) => si(f, ms >= 10000 ? 1000 : ms, ...a); Object.defineProperty(crypto, 'randomUUID', { value: undefined }); }, TOKEN);
const page = await ctx.newPage(); page.setDefaultTimeout(20000); const errors = []; page.on('pageerror', (e) => errors.push(e.message));
const goto = async (p) => { await page.goto('about:blank'); await page.goto(`${base}/#/${p}`); };
const field = (l) => page.locator(`md-outlined-text-field[label="${l}"]`).first();
const type = async (l, v) => { await field(l).click(); await page.keyboard.type(v); };
const val = (l) => field(l).evaluate((e) => e.value);
const dlg = () => page.locator('md-dialog[open]');
const btn = (t, scope = page) => scope.locator('md-filled-button, md-filled-tonal-button, md-outlined-button, md-text-button', { hasText: t }).first();
const row = (t) => page.locator('#view .row', { hasText: t });
let failed = 0, passed = 0;
const step = async (name, fn) => { errors.length = 0; try { await fn(); assert.deepEqual(errors, [], 'page errors'); passed++; console.log('  ✔', name); } catch (e) { failed++; console.log('  ✖', name, '\n     ', String(e.message).split('\n').slice(0, 3).join('\n      ')); } await page.unrouteAll({ behavior: 'ignoreErrors' }); };

try {
  await step('home: a background refresh keeps what you are typing, and the caret', async () => {
    await goto('home'); await type('What should I remember or track?', 'order SDI'); await page.waitForTimeout(2500); await page.keyboard.type(' cables');
    assert.equal(await val('What should I remember or track?'), 'order SDI cables');
  });
  await step('home: the Tasks tile opens Items on tasks, reminders included', async () => {
    await goto('home'); await page.locator('.stat.s3').click(); await row('Water the plants').waitFor(); await row('Replace the pump').waitFor(); assert.equal(await row('Printer offline').count(), 0);
  });
  await step('navigation: a slow page never draws over the one you moved on to', async () => {
    await goto('approvals'); await page.locator('h1', { hasText: 'Approvals' }).waitFor(); await page.route('**/activity?*', async (r) => { await new Promise((x) => setTimeout(x, 900)); await r.continue(); });
    await page.evaluate(() => { location.hash = '#/home'; }); await page.waitForTimeout(150); await page.evaluate(() => { location.hash = '#/inbox'; }); await page.waitForTimeout(1500);
    assert.equal(await page.locator('h1.display').innerText(), 'Inbox');
  });
  await step('items: the newest filter wins when an older answer arrives late', async () => {
    await goto('items'); await page.locator('.seg button', { hasText: 'Everything' }).click(); await row('Printer offline').waitFor();
    await page.route('**/items?state=all*', async (r) => { await new Promise((x) => setTimeout(x, 700)); await r.continue(); });
    await page.locator('.seg button', { hasText: /^All$/ }).click(); await page.locator('.seg button', { hasText: 'Dropped' }).click(); await page.waitForTimeout(1000);
    assert.equal(await page.locator('#view .row').count(), 0); await page.unrouteAll({ behavior: 'ignoreErrors' }); await page.locator('.seg button', { hasText: /^Open$/ }).click();
  });
  await step('items: a refresh keeps the row picked with the keyboard; a failed quick add gives the text back', async () => {
    await goto('items'); await row('Printer offline').waitFor(); await page.keyboard.press('j'); await page.waitForTimeout(1600); assert.equal(await page.locator('#view .row.sel').count(), 1);
    await page.route('**/items', (r) => (r.request().method() === 'POST' ? r.fulfill({ status: 500, json: { error: 'disk full' } }) : r.continue()));
    await type('Quick add a task — type and press Enter', 'Buy filters'); await page.keyboard.press('Enter'); await page.locator('.toast.error').first().waitFor(); assert.equal(await val('Quick add a task — type and press Enter'), 'Buy filters');
  });
  await step('item page: a comment does not throw away unsaved edits; leaving asks first; saving sends only what changed', async () => {
    await goto('item/' + it.id); await type('Details', 'needs a 3/4 fitting'); await type('Add a comment', 'called the shop'); await btn('Comment').click(); await page.locator('.timeline .comment', { hasText: 'called the shop' }).waitFor();
    assert.equal(await val('Details'), 'needs a 3/4 fitting'); assert.equal(await val('Add a comment'), '');
    await page.evaluate(() => { location.hash = '#/items'; }); await dlg().waitFor(); await btn('Cancel', dlg()).click(); await page.waitForTimeout(400); assert.match(page.url(), /#\/item\//); assert.equal(await val('Details'), 'needs a 3/4 fitting');
    await call('PATCH', '/items/' + it.id, { title: 'Replace the pump (north)' }); await btn('Save').click(); await page.waitForTimeout(700);
    const now = (await call('GET', '/items/' + it.id)).item; assert.equal(now.detail, 'needs a 3/4 fitting'); assert.equal(now.title, 'Replace the pump (north)');
    await page.evaluate(() => { location.hash = '#/items'; }); await page.locator('h1', { hasText: 'Items' }).waitFor();
  });
  await step('inbox: adding a message works without crypto.randomUUID', async () => {
    await goto('inbox'); await page.locator('md-fab').click(); await dlg().waitFor(); await dlg().locator('md-outlined-text-field[label="Message"]').click(); await page.keyboard.type('hello from the browser'); await btn('Add', dlg()).click(); await row('hello from the browser').waitFor();
  });
  await step('approvals: Approve all says what it will approve and asks first', async () => {
    await goto('approvals'); await btn('Approve all').click(); await dlg().waitFor(); assert.match(await dlg().innerText(), /Pay rent[\s\S]*Pay power|Pay power[\s\S]*Pay rent/); assert.equal((await call('GET', '/approvals')).approvals.length, 2);
    await btn('Approve all', dlg()).click(); await page.waitForTimeout(900); assert.equal((await call('GET', '/approvals')).approvals.length, 0); assert.ok(!(await btn('Approve all').isVisible()));
  });
  await step('search: an item in the results opens its page', async () => {
    await goto('home'); await page.keyboard.press('Control+k'); await dlg().waitFor(); await dlg().locator('md-outlined-text-field').click(); await page.keyboard.type('printer'); await dlg().locator('.row', { hasText: 'Printer offline' }).click(); await page.waitForURL(/#\/item\//);
  });
  await step('system: Restart asks first; "Restart now" after a guided setup works', async () => {
    let restarts = 0; await page.route('**/admin/restart', (r) => { restarts++; return r.fulfill({ json: { ok: true } }); });
    await goto('system'); await btn('Restart assistant').click(); await dlg().waitFor(); assert.equal(restarts, 0); await btn('Cancel', dlg()).click(); await page.waitForTimeout(400);
    await page.locator('[data-setup=ntfy]').click(); await dlg().waitFor(); await dlg().locator('md-outlined-text-field').evaluate((el) => { el.value = 'https://ntfy.sh\nregress-topic'; el.dispatchEvent(new Event('input', { bubbles: true })); }); await btn('Save', dlg()).click();
    await btn('Restart now', dlg()).click(); await page.locator('md-dialog[open]', { hasText: 'Restart the assistant?' }).waitFor();
  });
  await step('keyboard: 9 goes nowhere (there are eight pages)', async () => {
    await goto('items'); await page.locator('h1', { hasText: 'Items' }).waitFor(); await page.keyboard.press('9'); await page.waitForTimeout(300); assert.match(page.url(), /#\/items$/);
  });
  await step('code: deleting a session from the project list removes its row without an error', async () => {
    const p = (await call('POST', '/code/projects', { folder: 'demo', create: true })).project; const s = (await call('POST', `/code/projects/${p.id}/sessions`, { title: 'Throwaway' })).session;
    await goto('code/p/' + p.id); const r = page.locator(`.code-session[data-session="${s.id}"]`); await r.waitFor(); await r.locator('[aria-label="Delete session"]').click(); await btn('Delete', dlg()).click(); await r.waitFor({ state: 'detached' });
  });
  await step('colours: no pink or purple on any page, light or dark, even with a pink choice saved from before', async () => {
    const bad = []; await page.evaluate(() => localStorage.setItem('ui_seed', '#C2478F'));
    for (const p of ['home', 'items', 'item/' + it.id, 'code', 'inbox', 'approvals', 'connectors', 'system', 'settings']) { await goto(p); await page.waitForTimeout(600); for (const c of ['light', 'dark']) { await page.emulateMedia({ colorScheme: c }); await page.waitForTimeout(100); for (const [k] of await pinkOrPurple(page)) bad.push(`${p.split('/')[0]} ${c}: ${k}`); } }
    await page.emulateMedia({ colorScheme: null }); await page.evaluate(() => localStorage.removeItem('ui_seed')); assert.ok(!bad.length, [...new Set(bad)].slice(0, 8).join(" | "));
  });
  await step('loading: a page that takes a while shows the wheel', async () => {
    const shown = () => page.evaluate(() => Number(getComputedStyle(document.querySelector('.loading') ?? document.body).opacity) * (document.querySelector('.loading') ? 1 : 0));
    await goto('inbox'); await page.locator('h1', { hasText: 'Inbox' }).waitFor(); const slow = (r) => new Promise((ok) => setTimeout(ok, 2500)).then(() => r.continue()); await page.route(/\/items\?/, slow); await page.evaluate(() => { location.hash = '#/items'; }); await page.waitForTimeout(1500); assert.equal(await shown(), 1); await page.locator('.row').first().waitFor(); await page.unroute(/\/items\?/, slow);
  });
  await step('icons: every icon on every page has a shape', async () => {
    const blank = []; for (const p of ['home', 'items', 'item/' + it.id, 'code', 'inbox', 'approvals', 'connectors', 'system', 'settings']) { await goto(p); await page.waitForTimeout(500); const n = await page.locator('svg.ic path').evaluateAll((l) => l.filter((x) => !x.getAttribute('d')).length); if (n) blank.push(`${p.split('/')[0]}: ${n}`); }
    assert.deepEqual(blank, []);
  });
} finally { await browser.close(); stop(); }
console.log(`\n${passed}/${passed + failed} passed`); process.exit(failed ? 1 : 0);
