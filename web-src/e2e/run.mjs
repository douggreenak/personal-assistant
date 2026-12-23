// End-to-end browser test of the web UI against a THROWAWAY assistant (temp data dir, random port).
// It never calls the AI model: the worker's Claude binary is /bin/false, so messages just fail and show up as "failing".
//   usage: node web-src/e2e/run.mjs
import { launch } from './browser.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const root = new URL('../../', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'assistant-e2e-'));
const port = 20000 + Math.floor(Math.random() * 20000), base = `http://127.0.0.1:${port}`;
const PW = 'e2e-password-1';
const srv = spawn('node', ['src/main.ts'], { cwd: root, env: { PATH: process.env.PATH, PORT: String(port), HOST: '127.0.0.1', ASSISTANT_DATA: dir, ASSISTANT_TOKEN: 't'.repeat(32), INGEST_TOKEN: 'i'.repeat(32), WEB_PASSWORD: PW, CLAUDE_BIN: '/bin/false', CODE_ROOT: join(dir, 'projects'), CODE_CLAUDE_BIN: join(root, 'test/fixtures/code/fake-claude.mjs'), CODE_TMUX_SOCKET: 'e2e' + port, CLAUDE_CONFIG_DIR: join(dir, 'claudecfg'), TZ_NAME: 'America/Anchorage' }, stdio: ['ignore', 'pipe', 'pipe'] });
const stop = () => { srv.kill(); try { execFileSync('tmux', ['-L', 'e2e' + port, 'kill-server'], { stdio: 'ignore' }); } catch { /* none */ } }; process.on('exit', stop); for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(1));   // also when the run is cut short
let log = ''; srv.stdout.on('data', (d) => (log += d)); srv.stderr.on('data', (d) => (log += d));
for (let i = 0; i < 200; i++) { try { if ((await fetch(base + '/healthz')).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 200)); }

const results = []; let current = '';
// E2E_GROUP=a|b runs half of the steps (each half has its own server + browser), so the two halves can run side by side. Default: all.
const GROUP = process.env.E2E_GROUP || 'all';
const groupOf = (n) => /^(keyboard:|items: sort|command palette|unsaved settings|connection lost)/.test(n) ? 'b'
  : /^(code tab|settings: (edit|theme)|system:|connectors:|mobile:|chat page|connect wizard|dialogs ignore|write connectors)/.test(n) ? 'c' : 'a';
const ONLY = process.env.E2E_ONLY && new RegExp(process.env.E2E_ONLY, 'i');   // E2E_ONLY='code tab' runs just the matching steps (and signing in)
const step = async (name, fn) => { if (ONLY && !ONLY.test(name) && !/^(login: wrong|no JavaScript)/.test(name)) return; if (GROUP !== 'all' && !/^no JavaScript errors/.test(name) && groupOf(name) !== GROUP) return; current = name; try { await fn(); results.push([true, name]); console.log('  ✔', name); } catch (e) { results.push([false, name, e]); console.log('  ✖', name, '\n     ', String(e.message).split('\n').slice(0, 4).join('\n      ')); { const at = /run\.mjs:(\d+)/.exec(e.stack || ''); if (at) console.log('      at run.mjs:' + at[1]); } if (errors.length) console.log('      page errors:', errors.slice(-3).join(' | ').slice(0, 400)); await page.screenshot({ path: join(dir, 'fail-' + results.length + '.png') }).catch(() => {});
  await page.evaluate(() => { document.querySelectorAll('md-dialog').forEach((d) => d.remove()); }).catch(() => {}); await page.reload().catch(() => {}); await page.waitForTimeout(800); } };   // a failed step must not leave its dialog open over the next ones

const browser = await launch();
const ctx = await browser.newContext({ viewport: { width: 1300, height: 900 } });
const page = await ctx.newPage(); page.setDefaultTimeout(20000);   // (long enough for a busy, shared computer)
{ const wait = page.waitForTimeout.bind(page); page.waitForTimeout = (ms) => wait(Math.max(60, Math.round(ms * 0.4))); }   // the fixed pauses were generous; real waits are on selectors
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/status of (4\d\d)|ERR_INTERNET_DISCONNECTED/.test(m.text())) errors.push('console: ' + m.text()); });
page.on('dialog', (d) => d.dismiss());

const setField = (label, value) => page.locator(`md-outlined-text-field[label="${label}"], md-outlined-select[label="${label}"]`).first().evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, value);
const btn = (text, scope = page) => scope.locator('md-filled-button, md-filled-tonal-button, md-outlined-button, md-text-button', { hasText: text }).first();
const goto = async (p) => { await page.goto(`${base}/#/${p}`); await page.waitForTimeout(700); };
const heading = (t) => page.locator('h1.display', { hasText: t }).waitFor();
const toastText = (re) => page.locator('.toast', { hasText: re }).first().waitFor();
const row = (text) => page.locator('.row', { hasText: text });
const group = (name) => page.locator('summary', { hasText: new RegExp('^\\s*' + name + '\\s*$') });
const mi = (t) => page.locator('md-menu-item:visible', { hasText: t }).first();
const dlg = () => page.locator('md-dialog[open]');
const db = () => new DatabaseSync(join(dir, 'assistant.db'), { timeout: 5000 });
const card = (text) => page.locator('.card', { hasText: text });
const seg = (text) => page.locator('.seg button:visible', { hasText: new RegExp('^' + text + '$') }).first().click();
const section = (name) => page.locator('.set-nav-item', { hasText: name }).click();   // Settings shows one section at a time
const value = (label) => page.locator(`md-outlined-text-field[label="${label}"]`).first().evaluate((e) => e.value);
const press = async (k) => { await page.keyboard.press(k); await page.waitForTimeout(250); };
const api = (method, path, body) => fetch(base + path, { method, headers: { authorization: 'Bearer ' + 't'.repeat(32), 'content-type': 'application/json' }, body: body && JSON.stringify(body) }).then((r) => r.json());
const setting = async (key) => (await api('GET', '/settings')).settings.find((s) => s.key === key)?.value;
/** Success is silent in this UI (only errors pop up), so steps look at what changed: on the page, or here on the server. */
const until = async (fn, what, ms = 20000) => { for (const end = Date.now() + ms; ;) { if (await fn()) return; if (Date.now() > end) throw new Error('timed out waiting for ' + what); await new Promise((r) => setTimeout(r, 150)); } };

console.log('E2E against', base);
try {
  if (GROUP !== 'all' && GROUP !== 'a') { await page.goto(base + '/'); await setField('Password', PW); await btn('Sign in').click(); await heading(/Good (morning|afternoon|evening)|Still up/); }
  await step('login: wrong password is refused, right one signs in', async () => {
    await page.goto(base + '/'); await page.locator('md-outlined-text-field[label="Password"]').waitFor();
    await setField('Password', 'nope'); await btn('Sign in').click(); await page.locator('.err', { hasText: 'Wrong password' }).waitFor();
    await setField('Password', PW); await btn('Sign in').click(); await heading(/Good (morning|afternoon|evening)|Still up/);
  });

  await step('navigation: all eight pages open from the rail', async () => {
    for (const [label, title] of [['Items', 'Items'], ['Inbox', 'Inbox'], ['Approvals', 'Approvals'], ['Connect', 'Connectors'], ['System', 'System'], ['Settings', 'Settings'], ['Home', /Good|Still/]]) {
      await page.locator('.rail .dest', { hasText: label }).click(); await heading(title);
    }
    await page.locator('.rail .dest', { hasText: 'Code' }).click(); await page.locator('.code-layout').first().waitFor(); assert.equal(await page.locator('.rail .dest').count(), 8);
  });

  await step('items: create a task and a ticket, filter, search', async () => {
    await goto('items'); await page.locator('md-fab').click(); await dlg().waitFor();
    await setField('Title', 'Renew passport'); await setField('Details', 'forms are in the drawer'); await setField('Due', '2030-03-04T10:00'); await setField('Priority', 'high');
    await btn('Create', dlg()).click(); await page.waitForURL(/#\/item\//); await page.locator('.item-head', { hasText: 'Task #' }).waitFor();   // a new item opens on its own page
    assert.equal(await value('Title'), 'Renew passport'); assert.equal(await value('Details'), 'forms are in the drawer');
    await goto('items'); await row('Renew passport').waitFor(); assert.match(await row('Renew passport').innerText(), /high/); assert.match(await row('Renew passport').innerText(), /Mar 4, 2030/);
    await page.locator('md-fab').click(); await dlg().waitFor(); await setField('Type', 'ticket'); await setField('Title', 'Printer offline'); await btn('Create', dlg()).click(); await page.locator('.item-page .track').waitFor();
    await goto('items'); await row('Printer offline').waitFor(); await seg('Tickets'); await row('Renew passport').waitFor({ state: 'detached' }); assert.equal(await row('Printer offline').count(), 1);
    await seg('Tasks'); await row('Printer offline').waitFor({ state: 'detached' }); assert.equal(await row('Renew passport').count(), 1);
    await seg('Everything'); await row('Printer offline').waitFor(); await setField('Filter', 'passport'); await row('Printer offline').waitFor({ state: 'detached' }); assert.equal(await row('Renew passport').count(), 1);
    await setField('Filter', ''); await row('Printer offline').waitFor(); assert.equal(await page.locator('.toast.error').count(), 0);
  });

  await step('items: validation — empty title does not create anything', async () => {
    const before = (await api('GET', '/items?state=all')).items.length; await page.locator('md-fab').click(); await dlg().waitFor(); await btn('Create', dlg()).click(); await page.waitForTimeout(500);
    assert.equal(await dlg().count(), 1); await btn('Cancel', dlg()).click(); await dlg().waitFor({ state: 'detached' }); assert.equal((await api('GET', '/items?state=all')).items.length, before);
  });

  await step('items: edit, history, complete, reopen, drop (with confirm)', async () => {
    await row('Renew passport').click(); await page.locator('.item-page').waitFor(); await setField('Title', 'Renew passport (rush)'); await btn('Save').click();
    await page.locator('.timeline', { hasText: 'Edited title' }).waitFor(); assert.match(await page.locator('.timeline').innerText(), /Created/);
    await goto('items'); await row('Renew passport (rush)').locator('md-filled-tonal-icon-button').click(); await row('Renew passport (rush)').waitFor({ state: 'detached' });
    await seg('Done'); await row('Renew passport (rush)').click(); await page.locator('.item-page').waitFor(); await page.locator('.item-page').getByRole('button', { name: 'More actions' }).click(); await mi('Reopen').click(); await page.locator('.item-head .tag, .item-head .chip', { hasText: 'Open' }).first().waitFor();
    await goto('items'); await seg('Open'); await row('Renew passport (rush)').waitFor(); await row('Printer offline').getByRole('button', { name: 'More actions' }).click(); await mi('Drop').click();
    await dlg().waitFor(); assert.ok(await row('Printer offline').count(), 'nothing happens before you confirm'); await btn('Drop', dlg()).click(); await row('Printer offline').waitFor({ state: 'detached' });
    assert.equal((await api('GET', '/items?state=dropped')).items.filter((i) => i.title === 'Printer offline').length, 1);
  });

  await step('reminders are plain tasks: asking for one gives a task, with nothing to snooze or acknowledge', async () => {
    assert.equal((await api('POST', '/items', { kind: 'reminder', title: 'Call dentist' })).item.kind, 'task'); await goto('home'); await goto('items'); await row('Call dentist').waitFor(); assert.match(await row('Call dentist').innerText(), /Task/);
    await row('Call dentist').getByRole('button', { name: 'More actions' }).click(); await mi('Drop').waitFor(); assert.equal(await mi('Snooze').count(), 0); assert.equal(await mi('Acknowledge').count(), 0); await page.keyboard.press('Escape'); await page.waitForTimeout(400);
  });

  await step('inbox: failing messages appear, can be retried and skipped (model is stubbed out)', async () => {
    await goto('inbox'); await page.locator('md-fab').click(); await dlg().waitFor(); await setField('Subject (optional)', 'Test subject'); await setField('Message', 'pick up the parcel'); await btn('Add', dlg()).click(); await row('Test subject').waitFor();
    const find = async () => (await api('GET', '/messages?filter=all&limit=50')).messages.find((m) => m.subject === 'Test subject'); await until(async () => (await find())?.error, 'the stubbed model to fail', 20000);
    await seg('Failing'); await row('Test subject').filter({ hasText: 'failing' }).waitFor();
    const again = page.waitForResponse((r) => /\/retry$/.test(r.url())); await row('Test subject').locator('md-icon-button[title="Process again"]').click(); assert.equal((await again).status(), 200);
    await seg('All'); await row('Test subject').locator('md-icon-button[title="Skip"]').click(); await until(async () => (await find()).processedAt, 'the message to be skipped');
    await seg('Processed'); await row('Test subject').filter({ hasText: 'skipped' }).waitFor();
    await row('Test subject').click(); await dlg().waitFor(); assert.match(await dlg().innerText(), /pick up the parcel/); await btn('Close', dlg()).click(); await dlg().waitFor({ state: 'detached' });
  });

  await step('approvals: approve creates the item, reject discards', async () => {
    const d = db(); const ins = d.prepare("INSERT INTO approvals (created_at, kind, summary, reason, payload) VALUES (?, 'action', ?, 'money', ?)");
    for (const t of ['Pay electric bill', 'Buy a boat', 'Pay rent']) ins.run(new Date().toISOString(), 'Create task: ' + t, JSON.stringify({ action: { op: 'create', kind: 'task', title: t, confidence: 1, flags: ['money'], why: 'x' } })); d.close();
    await goto('approvals'); await card('Pay electric bill').waitFor(); assert.match(await page.locator('.rail .dest[data-id=approvals] .badge').innerText(), /3/);
    await btn('Approve', card('Pay electric bill')).click(); await page.locator('.ok-box').waitFor(); await card('Buy a boat').waitFor();   // what it did stays on the page
    await btn('Reject', card('Buy a boat')).click(); await until(async () => (await api('GET', '/approvals')).approvals.length === 1, 'one approval left'); await page.locator('.card.high', { hasText: 'Buy a boat' }).waitFor({ state: 'detached' });
    await seg('Approved'); await card('Pay electric bill').waitFor(); await seg('Rejected'); await card('Buy a boat').waitFor(); await seg('Waiting'); await btn('Approve', card('Pay rent')).click(); await page.locator('.empty', { hasText: 'Nothing needs your OK' }).waitFor();
    await goto('items'); await row('Pay electric bill').waitFor(); await row('Pay rent').waitFor(); assert.equal(await row('Buy a boat').count(), 0);
  });

  await step('home: stat tiles and sections reflect the data; quick links work', async () => {
    await goto('home'); await page.locator('.stat.s3 .num').waitFor(); assert.ok(+(await page.locator('.stat.s3 .num').innerText()) >= 2);
    await page.locator('.stat.s3').click(); await heading('Items');
  });

  await step('connectors: card, set key, dry-run fails safely, delete, edit instructions', async () => {
    const m = { id: 'acme', name: 'Acme Alerts', description: 'Alerts from Acme', baseUrl: 'https://api.acme.invalid', auth: { type: 'bearer', secret: 'ACME_KEY' }, poll: { path: '/alerts', intervalMinutes: 15, idField: 'id', bodyFields: ['text'] } };
    const d = db(); d.prepare("INSERT INTO connectors (id, manifest, status, created_at) VALUES ('acme', ?, 'approved', ?)").run(JSON.stringify(m), new Date().toISOString()); d.close();
    const saved = async () => (await api('GET', '/connectors/full')).connectors.find((c) => c.id === 'acme'); const box = card('Acme Alerts');
    await goto('connectors'); await box.waitFor(); assert.match(await box.innerText(), /Proposed[\s\S]*Approved/); assert.ok(!/✓ Credential/.test(await box.innerText()));
    await btn('Set key', box).click(); await dlg().waitFor(); await setField('ACME_KEY', 'sk-test-123'); await btn('Save', dlg()).click(); await box.filter({ hasText: '✓ Credential' }).waitFor(); assert.match(await box.innerText(), /Change key/); assert.ok(!(await page.locator('body').innerText()).includes('sk-test-123'));
    await btn('Instructions', box).click(); await dlg().waitFor(); await setField('Instructions for Acme Alerts', 'Treat HW as homework.'); await btn('Save', dlg()).click(); await btn('Edit instructions', box).waitFor(); assert.equal((await saved()).manifest.instructions, 'Treat HW as homework.');
    await dlg().waitFor({ state: 'detached' }); await btn('Edit instructions', box).click(); await dlg().waitFor(); assert.equal(await value('Instructions for Acme Alerts'), 'Treat HW as homework.'); await btn('Clear', dlg()).click(); await btn('Edit instructions', box).waitFor({ state: 'detached' }); assert.ok(!(await saved()).manifest.instructions);
    await dlg().waitFor({ state: 'detached' }); await btn('Test', box).click(); await dlg().waitFor({ timeout: 20000 }); assert.match(await dlg().innerText(), /Dry run failed/); await btn('OK', dlg()).click(); await dlg().waitFor({ state: 'detached' });
    await btn('Enable', box).click(); await page.waitForTimeout(800); assert.notEqual((await saved()).status, 'enabled', 'an untested connector is not switched on');
    await box.getByRole('button', { name: 'Delete' }).click(); await dlg().waitFor(); await btn('Delete', dlg()).click(); await box.waitFor({ state: 'detached' }); assert.equal(await saved(), undefined);
  });

  await step('system: status, connections and logs render; a connection can be set up; restart asks first', async () => {
    await goto('system'); await card('Connections').waitFor(); const txt = (await page.locator('main').innerText()).toLowerCase();
    for (const w of ['Version', 'Uptime', 'Gmail', 'Server log', 'Maintenance']) assert.ok(txt.includes(w.toLowerCase()), w);
    assert.match(await page.locator('.logs').innerText(), /assistant listening/);
    await page.locator('[data-setup=ntfy]').click(); await dlg().waitFor(); await dlg().getByText('What I need from you').waitFor(); assert.match(await dlg().innerText(), /What to do/);   // a connection that is not set up explains itself
    await dlg().locator('md-outlined-text-field').first().evaluate((el) => { el.value = 'https://ntfy.sh\nassistant-e2e-topic'; el.dispatchEvent(new Event('input', { bubbles: true })); }); await btn('Save', dlg()).click();
    await dlg().locator('text=Saved: ').waitFor(); await btn('Close', dlg()).click(); await dlg().waitFor({ state: 'detached' }); assert.equal(await setting('NTFY_TOPIC'), 'assistant-e2e-topic');
    await btn('Restart assistant').click(); await dlg().waitFor(); assert.match(await dlg().innerText(), /Restart the assistant/); await btn('Cancel', dlg()).click(); await dlg().waitFor({ state: 'detached' });
    await seg('Errors'); assert.ok(!/assistant listening/.test(await page.locator('.logs').innerText()), 'Errors hides ordinary lines');
  });

  await step('settings: edit → unsaved bar → save persists; discard works; secrets are masked; a bad value is refused', async () => {
    const bar = page.locator('.savebar'); await goto('settings'); await section('General'); await setField('Quiet hours', '21-6'); await bar.waitFor(); assert.match(await bar.innerText(), /1 unsaved/);
    await btn('Discard', bar).click(); await bar.waitFor({ state: 'detached' }); await until(async () => (await value('Quiet hours')) !== '21-6', 'the old value to come back'); await setField('Quiet hours', '21-6'); await setField('Nag gaps (minutes)', '10,20');
    await btn('Save', bar).click(); await bar.waitFor({ state: 'detached' }); assert.equal(await setting('QUIET_HOURS'), '21-6'); assert.equal(await setting('NAG_MINUTES'), '10,20');
    await page.reload(); await section('General'); assert.equal(await value('Quiet hours'), '21-6');
    await section('Security & access'); assert.match(await page.locator('md-outlined-text-field[label="Ingest token"]').evaluate((e) => e.placeholder), /set/);
    await setField('Ingest token', 'new-ingest-token-value-1234'); await btn('Save', bar).click(); await bar.waitFor({ state: 'detached' }); assert.ok(!JSON.stringify(await api('GET', '/settings')).includes('new-ingest-token-value-1234'), 'a secret is never sent back');
    await section('General'); await setField('Time zone', 'Not/AZone'); await btn('Save', bar).click(); await page.locator('.toast.error', { hasText: /time zone/i }).waitFor(); await btn('Discard', bar).click(); await bar.waitFor({ state: 'detached' });
  });

  await step('settings: theme mode and color apply instantly and persist', async () => {
    const theme = () => page.evaluate(() => document.documentElement.dataset.theme); await goto('settings'); await section('Appearance'); await seg('Dark'); assert.equal(await theme(), 'dark');
    assert.notEqual(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(255, 255, 255)');
    await page.locator('.swatch[title=Green]').click(); assert.ok(await page.evaluate(() => document.documentElement.style.getPropertyValue('--md-sys-color-primary')));
    await page.reload(); await section('Appearance'); assert.equal(await theme(), 'dark'); assert.equal(await page.evaluate(() => localStorage.getItem('ui_seed')), '#2E7D32');
    await seg('Light'); assert.equal(await theme(), 'light');
    const hue = await page.evaluate(() => ['primary', 'primary-container', 'tertiary', 'secondary-container', 'surface-container'].map((r) => getComputedStyle(document.documentElement).getPropertyValue('--md-sys-color-' + r).trim()));
    for (const c of hue) { const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)); assert.ok(!(r > g + 25 && b > g + 25), `pink/purple colour ${c}`); }   // magenta-ish = red and blue both well above green
  });

  await step('settings: change password through the dialog, then sign in with it', async () => {
    const pw = page.locator('md-outlined-text-field[label="Password"]'); await goto('settings'); await section('Security & access'); await btn('Change password').click(); await dlg().waitFor();
    await setField('Current password', PW); await setField('New password (8+ characters)', 'second-pass-9'); await setField('Repeat new password', 'mismatch-9'); await btn('Change', dlg()).click(); await toastText(/do not match/);
    await setField('Repeat new password', 'second-pass-9'); await btn('Change', dlg()).click(); await dlg().waitFor({ state: 'detached' });
    await btn('Sign out').click(); await pw.waitFor(); await setField('Password', PW); await btn('Sign in').click(); await page.locator('.err', { hasText: 'Wrong password' }).waitFor();
    await setField('Password', 'second-pass-9'); await btn('Sign in').click(); await heading('Settings');      // the page you were on is kept
  });

  await step('search dialog finds items and messages', async () => {
    await page.getByRole('button', { name: 'Search' }).click(); await dlg().waitFor(); await setField('Search messages, items and files', 'parcel'); await dlg().locator('.row').first().waitFor({ timeout: 5000 });
    assert.match(await dlg().innerText(), /parcel/); await btn('Close', dlg()).click();
  });

  await step('sign-out and session loss return to the login screen', async () => {
    await page.locator('.topbar').getByRole('button', { name: 'Sign out' }).click(); await page.locator('md-outlined-text-field[label="Password"]').waitFor();
    await page.evaluate(() => localStorage.setItem('assistant_token', 'bogus')); await page.reload(); await page.locator('md-outlined-text-field[label="Password"]').waitFor({ timeout: 6000 });
    await setField('Password', 'second-pass-9'); await btn('Sign in').click(); await page.locator('h1.display').waitFor();
  });

  await step('mobile: bottom nav and the More menu work, nothing overflows sideways', async () => {
    await page.setViewportSize({ width: 390, height: 800 }); await goto('home');
    assert.ok(await page.locator('.bottom-nav').isVisible()); assert.ok(!(await page.locator('.rail').isVisible()));
    for (const p of ['home', 'items', 'inbox', 'approvals', 'connectors', 'system', 'settings']) { await goto(p); assert.ok(!(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)), 'overflow on ' + p); }
    await page.locator('.bottom-nav .dest', { hasText: 'Code' }).click(); await page.locator('.code-layout').first().waitFor();
    await page.locator('#moreBtn').click(); await page.locator('md-menu-item', { hasText: 'System' }).click(); await heading('System');
  });

  await step('settings: backup downloads, and restoring it brings back the saved state (and undoes later changes)', async () => {
    const T = 't'.repeat(32); const call = (m, p, b) => fetch(base + p, { method: m, headers: { authorization: 'Bearer ' + T, 'content-type': 'application/json' }, body: b && JSON.stringify(b) }).then((r) => r.json());
    const titles = async () => (await call('GET', '/items?state=open')).items.map((i) => i.title);
    await call('POST', '/items', { kind: 'task', title: 'Backup keeper' }); assert.ok((await titles()).includes('Backup keeper'));
    await goto('settings'); await section('Backup'); await btn('Download backup').waitFor();
    await page.evaluate(() => { const o = URL.createObjectURL.bind(URL); URL.createObjectURL = (b) => { window.savedBlob = b; return o(b); }; });
    const [dl] = await Promise.all([page.waitForEvent('download'), btn('Download backup').click()]);
    assert.match(dl.suggestedFilename(), /^assistant-backup-\d{4}-\d{2}-\d{2}\.backup$/);
    const path = join(dir, 'saved.backup'); writeFileSync(path, Buffer.from(await page.evaluate(async () => { const b = new Uint8Array(await window.savedBlob.arrayBuffer()); let t = ''; for (let i = 0; i < b.length; i += 8192) t += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(t); }), 'base64'));   // (the browser's own download folder may be unreachable)
    assert.match(await page.locator('.card', { hasText: 'Saved on the server' }).innerText(), /Nightly backup is on/);
    await btn('Back up now').click(); await page.locator('.row .t', { hasText: /^manual-.*\.backup$/ }).first().waitFor();
    assert.ok((await call('GET', '/backup/list')).backups.some((b) => b.kind === 'manual'));
    await call('POST', '/items', { kind: 'task', title: 'Added after the backup' }); assert.ok((await titles()).includes('Added after the backup'));
    // a wrong file is refused with a plain message and changes nothing
    await page.locator('input[aria-label="Choose a backup file"]').setInputFiles({ name: 'x.backup', mimeType: 'application/octet-stream', buffer: Buffer.from('not a backup') });
    await btn('Restore', page.locator('md-dialog[open]')).click(); await toastText(/not a backup file/); assert.ok((await titles()).includes('Added after the backup'));
    await page.locator('input[aria-label="Choose a backup file"]').setInputFiles({ name: 'saved.backup', mimeType: 'application/octet-stream', buffer: readFileSync(path) });
    await btn('Restore', page.locator('md-dialog[open]')).click();
    await page.locator('md-dialog[open]', { hasText: 'Backup restored' }).waitFor();
    const after = await titles(); assert.ok(after.includes('Backup keeper')); assert.ok(!after.includes('Added after the backup'));
    await page.locator('md-dialog[open] md-text-button', { hasText: 'Close' }).click(); await page.waitForTimeout(800);
  });


  const active = () => page.evaluate(() => { const a = document.activeElement; return a ? (a.getAttribute('label') || a.tagName) : ''; });

  await step('keyboard: "/" always lands in the text box of the current page', async () => {
    await page.setViewportSize({ width: 1300, height: 900 });
    for (const [pg, expect] of [['home', 'What should I remember or track?'], ['items', 'Filter'], ['inbox', 'Search messages'], ['settings', 'Filter settings'], ['system', 'Filter the server log']]) {
      await goto(pg); await page.locator('body').click({ position: { x: 700, y: 5 } }); await press('/'); assert.equal(await active(), expect, pg);
      await page.keyboard.type('a/b'); const v = await page.locator(`md-outlined-text-field[label="${expect}"]`).evaluate((e) => e.value); assert.equal(v, 'a/b', pg + ': typing "/" inside a box must type it');
      await press('Escape'); assert.notEqual(await active(), expect, pg + ': Esc leaves the box');
    }
    for (const pg of ['approvals', 'connectors']) { await goto(pg); await page.locator('h1').click(); await press('/'); await dlg().waitFor(); assert.match(await dlg().innerText(), /Search/); await press('Escape'); await page.waitForTimeout(400); }
  });

  await step('keyboard: g-chords and number keys navigate; the hint appears', async () => {
    const at = (h) => (h === 'Code' ? page.locator('.code-layout').first().waitFor() : heading(h)); const away = async () => { await page.evaluate(() => document.activeElement?.blur?.()); };
    await goto('home'); await page.locator('h1').click(); await press('g'); assert.ok(await page.locator('.chord-hint').isVisible()); await press('i'); await heading('Items');
    for (const [k, h] of [['h', /Good|Still/], ['b', 'Inbox'], ['a', 'Approvals'], ['o', 'Connectors'], ['y', 'System'], ['k', 'Code'], ['s', 'Settings']]) { await away(); await press('g'); await press(k); await at(h); }
    for (const [k, h] of [['2', 'Items'], ['3', 'Code'], ['4', 'Inbox'], ['5', 'Approvals'], ['6', 'Connectors'], ['7', 'System'], ['8', 'Settings'], ['1', /Good|Still/]]) { await away(); await press(k); await at(h); }
    await press('g'); await press('z'); assert.equal(await page.locator('.chord-hint').count(), 0);          // unknown second key cancels
  });

  await step('keyboard: ? shows the list, Esc closes it; Ctrl+K searches from inside a text box', async () => {
    await goto('items'); await page.locator('h1').click(); await press('?'); await dlg().waitFor(); assert.match(await dlg().innerText(), /Keyboard shortcuts/); assert.match(await dlg().innerText(), /Jump to the text box/); await press('Escape'); await page.waitForTimeout(500);
    assert.equal(await dlg().count(), 0);
    await press('/'); await press('Control+k'); await dlg().waitFor(); assert.match(await dlg().innerText(), /Search/); await press('Escape'); await page.waitForTimeout(500);
  });

  await step('keyboard: n creates, Ctrl+Enter submits, j/k select, x completes, e opens, Delete drops (with confirm)', async () => {
    for (const t of ['Alpha task', 'Bravo task', 'Charlie task']) await api('POST', '/items', { kind: 'task', title: t });
    await goto('items'); await page.locator('h1').click(); await press('n'); await dlg().waitFor(); await setField('Title', 'Delta task'); await page.locator('md-outlined-text-field[label="Title"]').focus(); await page.keyboard.press('Control+Enter'); await page.waitForURL(/#\/item\//); await dlg().waitFor({ state: 'detached' });
    await goto('items'); await row('Delta task').waitFor(); const sel = page.locator('.row.sel .t'); await press('j'); assert.equal(await sel.count(), 1);
    const first = await sel.innerText(); await press('j'); const second = await sel.innerText(); assert.notEqual(first, second); await press('k'); assert.equal(await sel.innerText(), first);
    await press('j'); await press('x'); await row(second).waitFor({ state: 'detached' });
    for (const k of ['e', 'Enter']) { await goto('items'); await row(first).waitFor(); if (!(await sel.count())) await press('j'); const t = await sel.innerText(); await press(k); await page.locator('.item-page').waitFor(); assert.equal(await value('Title'), t); await goto('items'); await row(first).waitFor(); }
    if (!(await sel.count())) await press('j'); const n = await page.locator('.row').count(); await press('Delete'); await dlg().waitFor(); assert.match(await dlg().innerText(), /Drop this item/); await btn('Cancel', dlg()).click(); await dlg().waitFor({ state: 'detached' }); assert.equal(await page.locator('.row').count(), n);
    await press('Delete'); await dlg().waitFor(); await btn('Drop', dlg()).click(); await page.waitForFunction((k) => document.querySelectorAll('.row').length === k, n - 1);
    await press('j'); await press('Escape'); assert.equal(await page.locator('.row.sel').count(), 0);
  });

  await step('keyboard: x and Delete decide approvals; the settings filter narrows to what matches', async () => {
    const d = db(); for (const t of ['Keyboard approve', 'Keyboard reject']) d.prepare("INSERT INTO approvals (created_at, kind, summary, reason, payload) VALUES (?, 'action', ?, 'money', ?)").run(new Date().toISOString(), 'Create task: ' + t, JSON.stringify({ action: { op: 'create', kind: 'task', title: t, confidence: 1, flags: ['money'], why: 'x' } })); d.close();
    const ids = async (s) => (await api('GET', '/approvals?status=' + s)).approvals.map((a) => a.summary); await goto('approvals'); await card('Keyboard approve').waitFor(); await page.locator('h1').click();
    await press('j'); const one = await page.locator('.card.sel .title-m').innerText(); await press('x'); await until(async () => (await ids('approved')).includes(one), 'x to approve');
    await until(async () => (await page.locator('.card.high').count()) === 1, 'the decided one to go'); await press('j'); const two = await page.locator('.card.sel .title-m').innerText(); await press('Delete'); await until(async () => (await ids('rejected')).includes(two), 'Delete to reject'); assert.notEqual(one, two);
    await goto('settings'); await page.locator('h1').click(); await press('/'); await page.keyboard.type('quiet'); await page.waitForTimeout(400);
    assert.equal(await page.locator('.set-pane [data-q]:visible').count(), 1); assert.ok(await page.locator('md-outlined-text-field[label="Quiet hours"]').isVisible());
    await page.keyboard.press('Control+a'); await page.keyboard.press('Meta+a'); await page.keyboard.type('zzzz-nothing'); await page.waitForTimeout(400); assert.equal(await page.locator('.set-pane [data-q]:visible').count(), 0);
  });

  await step('keyboard: t toggles the theme, r refreshes, n opens the page-specific "new"', async () => {
    await goto('home'); await page.locator('h1').click(); const before = await page.evaluate(() => document.documentElement.dataset.theme); await press('t'); assert.notEqual(await page.evaluate(() => document.documentElement.dataset.theme), before); await press('t');
    await press('r'); await page.locator('.page-head').waitFor();
    await goto('inbox'); await page.locator('h1').click(); await press('n'); await dlg().waitFor(); assert.match(await dlg().innerText(), /Add to inbox/); await press('Escape'); await page.waitForTimeout(500);
    await goto('connectors'); await page.locator('h1').click(); await press('n'); await dlg().waitFor(); assert.match(await dlg().innerText(), /Add a connector/); await press('Escape'); await page.waitForTimeout(500);
  });


  await step('items: time filters, quick add, relative dates', async () => {
    const T = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 16);
    await api('POST', '/items', { kind: 'task', title: 'Zeta overdue', dueAt: T(-2), priority: 'low' });
    await api('POST', '/items', { kind: 'task', title: 'Yankee soon', dueAt: T(3), priority: 'urgent' });
    await goto('items'); await row('Zeta overdue').waitFor();
    assert.match(await row('Zeta overdue').innerText(), /overdue · 2 days ago/); assert.match(await row('Yankee soon').innerText(), /due in 3 days/);
    await page.getByRole('button', { name: /Overdue/ }).click(); await page.waitForTimeout(300); assert.equal(await row('Yankee soon').count(), 0); assert.ok(await row('Zeta overdue').count());
    await page.getByRole('button', { name: 'Any time' }).click();
    await page.locator('md-outlined-text-field[label^="Quick add"]').click(); await page.keyboard.type('Quick added thing'); await page.keyboard.press('Enter'); await row('Quick added thing').waitFor();
  });

  await step('command palette: commands, Enter runs the first match; tab title shows counts', async () => {
    await goto('home'); await page.locator('h1').click(); await press('Control+k'); await dlg().waitFor();
    assert.match(await dlg().innerText(), /Go to Items/); await page.keyboard.type('sett'); await page.waitForTimeout(250); await page.keyboard.press('Enter'); await page.waitForTimeout(700);
    await heading('Settings'); assert.equal(await dlg().count(), 0); assert.match(await page.title(), /Settings · Assistant/);
    const d = db(); d.prepare("INSERT INTO approvals (created_at, kind, summary, reason, payload) VALUES (?, 'action', 'Title count', 'money', ?)").run(new Date().toISOString(), JSON.stringify({ action: { op: 'create', kind: 'task', title: 'Title count', confidence: 1, flags: ['money'], why: 'x' } })); d.close();
    await goto('approvals'); await page.waitForTimeout(900); assert.match(await page.title(), /^\(\d+\) Approvals/);
  });

  await step('unsaved settings: leaving asks first; Cancel stays, Discard leaves', async () => {
    await goto('settings'); await section('General'); await setField('Quiet hours', '20-5'); await page.locator('.savebar').waitFor();
    await page.locator('.rail .dest[data-id=items]').click(); await dlg().waitFor(); assert.match(await dlg().innerText(), /Discard unsaved changes/);
    await btn('Cancel', dlg()).click(); await dlg().waitFor({ state: 'detached' }); assert.match(page.url(), /#\/settings/); assert.ok(await page.locator('.savebar').count());
    await page.locator('.rail .dest[data-id=items]').click(); await dlg().waitFor(); await btn('Discard', dlg()).click(); await heading('Items'); assert.match(page.url(), /#\/items/); assert.notEqual(await setting('QUIET_HOURS'), '20-5');
  });

  await step('connection lost: banner appears and clears when the server answers again', async () => {
    await goto('home'); await ctx.setOffline(true); await page.evaluate(() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', bubbles: true }))); await page.locator('.offline').waitFor();
    await ctx.setOffline(false); await page.evaluate(() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', bubbles: true }))); await page.locator('.offline').waitFor({ state: 'detached' });
  });


  await step('dialogs ignore clicks outside; proposed connectors can be approved right on their card', async () => {
    await page.setViewportSize({ width: 1300, height: 900 });
    await goto('connectors'); await page.locator('h1').click(); await press('n'); await dlg().waitFor();
    await page.locator('md-outlined-text-field[label^="Paste docs"]').click(); await page.keyboard.type('draft text');
    await page.mouse.click(6, 450); await page.waitForTimeout(500); assert.equal(await dlg().count(), 1, 'a click on the dim area must not close the dialog');
    assert.equal(await page.locator('md-outlined-text-field[label^="Paste docs"]').evaluate((e) => e.value), 'draft text');
    await press('Escape'); await page.waitForTimeout(600); assert.equal(await dlg().count(), 0, 'Esc still closes');
    const man = { id: 'proposed-co', name: 'Proposed Co', description: 'x', baseUrl: 'https://api.proposed.example', auth: { type: 'bearer', secret: 'PROPOSED_KEY' }, poll: { path: '/v1/a', intervalMinutes: 15, bodyFields: ['title'], itemsPath: '', idField: 'id', params: {} } };
    const d = db(); d.prepare("INSERT INTO connectors (id, manifest, status, created_at) VALUES ('proposed-co', ?, 'proposed', ?)").run(JSON.stringify(man), new Date().toISOString());
    d.prepare("INSERT INTO approvals (created_at, kind, summary, reason, payload) VALUES (?, 'connector', 'Connect Proposed Co', 'new outside service', ?)").run(new Date().toISOString(), JSON.stringify({ id: 'proposed-co' })); d.close();
    await page.reload(); await page.waitForTimeout(900); const card = page.locator('.card', { hasText: 'Proposed Co' }); await card.waitFor();
    await btn('Approve', card).click(); await btn('Set key', card).waitFor();   // the card moves on to the credential step
    assert.equal((await api('GET', '/connectors/full')).connectors.find((c) => c.id === 'proposed-co').status, 'approved');
  });


  await step('connect wizard: one Connect button, live progress, clean failure (model is stubbed out), nothing left behind', async () => {
    await goto('home'); await goto('connectors'); await page.locator('h1').click(); await press('n'); await dlg().waitFor();
    assert.equal(await page.locator('md-filled-button', { hasText: /Propose|Review/ }).count(), 0);
    await btn('Connect', dlg()).click(); await page.waitForTimeout(300); assert.ok(await dlg().count(), 'empty paste does nothing');
    await page.locator('md-outlined-text-field[label^="Paste docs"]').click(); await page.keyboard.type('Acme API: GET https://api.acme.example/orders returns a list of orders');
    await btn('Connect', dlg()).click();
    await dlg().locator('.autolog .astep').first().waitFor(); await dlg().locator('.err').waitFor({ timeout: 20000 });
    assert.match(await dlg().innerText(), /Reading what you pasted/); assert.match(await dlg().innerText(), /build a safe connector|claude exited/);
    // what the owner SEES matters, not just what is in the page: the form and Connect button must be gone, the result on screen
    assert.equal(await page.locator('md-outlined-text-field[label^="Paste docs"]').isVisible(), false, 'paste form must be hidden while/after connecting');
    assert.equal(await btn('Connect', dlg()).isVisible(), false, 'Connect button must be hidden after it was pressed');
    assert.equal(await dlg().locator('.err').isVisible(), true); const eb = await dlg().locator('.err').boundingBox(), db_ = await dlg().evaluate((el) => { const r = el.shadowRoot.querySelector('.container').getBoundingClientRect(); return { y: r.y, height: r.height }; }); assert.ok(eb.y >= db_.y && eb.y + eb.height <= db_.y + db_.height, 'the error is inside the visible dialog');
    await btn('Edit and try again', dlg()).click(); await page.waitForTimeout(300);
    assert.equal(await page.locator('md-outlined-text-field[label^="Paste docs"]').isVisible(), true, 'form is back for the retry'); assert.equal(await btn('Connect', dlg()).isVisible(), true);
    assert.equal(await page.locator('md-outlined-text-field[label^="Paste docs"]').evaluate((e) => e.value), 'Acme API: GET https://api.acme.example/orders returns a list of orders', 'text is kept for the retry');
    await press('Escape'); await page.waitForTimeout(500);
  });


  await step('write connectors: card shows reads/writes, per-action "no need to ask" switch (DELETE always asks)', async () => {
    const man = { id: 'billing', name: 'Billing Co', description: 'x', baseUrl: 'https://api.billing.example', auth: { type: 'none' }, actions: [
      { id: 'create_invoice', name: 'Create invoice', description: 'Bill a customer', method: 'POST', path: '/invoices', params: [{ name: 'amount', description: 'dollars', in: 'body', required: true }] },
      { id: 'delete_invoice', name: 'Delete invoice', description: 'Remove one', method: 'DELETE', path: '/invoices/{id}', params: [{ name: 'id', description: 'id', in: 'path', required: true }] }] };
    const d = db(); d.prepare("INSERT INTO connectors (id, manifest, status, created_at) VALUES ('billing', ?, 'enabled', ?)").run(JSON.stringify(man), new Date().toISOString()); d.close();
    await goto('home'); await goto('connectors'); const card = page.locator('.card', { hasText: 'Billing Co' }); await card.waitFor();
    assert.match(await card.innerText(), /writes/i); assert.match(await card.innerText(), /Writes only/);
    await card.locator('summary', { hasText: '2 write actions' }).click();
    assert.match(await card.innerText(), /always asks/);
    await card.getByRole('switch', { name: /Allow Create invoice without asking/ }).click(); await until(async () => (await api('GET', '/connectors/full')).connectors.find((c) => c.id === 'billing').autoActions.join() === 'create_invoice', 'the switch to be saved');
    await card.getByRole('switch', { name: /Allow Create invoice without asking/ }).click(); await until(async () => !(await api('GET', '/connectors/full')).connectors.find((c) => c.id === 'billing').autoActions.length, 'the switch to be saved');
  });

  await step('MCP connectors: card shows the server and its tools; destructive tools always ask', async () => {
    const man = { id: 'mcp-notes', name: 'Notes MCP', description: 'MCP server notes.example.com', baseUrl: 'https://notes.example.com', auth: { type: 'bearer', secret: 'NOTES_MCP_KEY' }, mcp: { url: 'https://notes.example.com/mcp' }, actions: [
      { id: 'search_notes', name: 'search_notes', description: '(read-only) Search', method: 'POST', path: '/', tool: 'search_notes', readOnly: true, params: [{ name: 'query', description: 'text', in: 'body', required: true, type: 'string' }] },
      { id: 'delete_note', name: 'delete_note', description: 'Delete', method: 'DELETE', path: '/', tool: 'delete_note', params: [{ name: 'id', description: 'id', in: 'body', required: true, type: 'string' }] }] };
    const d = db(); d.prepare("INSERT INTO connectors (id, manifest, status, created_at) VALUES ('mcp-notes', ?, 'enabled', ?)").run(JSON.stringify(man), new Date().toISOString()); d.close();
    await goto('home'); await goto('connectors'); const card = page.locator('.card', { hasText: 'Notes MCP' }); await card.waitFor();
    assert.match(await card.innerText(), /MCP server · https:\/\/notes.example.com\/mcp/);
    await card.locator('summary', { hasText: '2 MCP tools' }).click();
    assert.match(await card.innerText(), /read-only/); assert.match(await card.innerText(), /always asks/);
  });


  await step('code tab: add a project, start a session, chat, answer a permission question, terminal, usage, stop and start', async () => {
    await goto('code'); await page.locator('.code-main .title-m', { hasText: 'No projects yet' }).waitFor();
    await btn('Add a project').click(); await dlg().waitFor();
    await dlg().locator('.seg button', { hasText: 'New folder' }).click(); await setField('Name of the new folder', 'demo'); await btn('Create and add', dlg()).click();
    await page.locator('.code-proj.sel', { hasText: 'demo' }).waitFor();
    await btn('New session').click();
    await page.locator('.code-session-head').waitFor(); await page.locator('.code-srow.sel', { hasText: 'Session 1' }).waitFor(); await page.locator('.code-state[data-state=idle]').waitFor({ timeout: 20000 });
    await page.waitForFunction(() => document.activeElement?.closest?.('.code-composer')); await page.locator('.code-composer textarea').fill('hello e2e'); await page.keyboard.press('Enter');
    await page.locator('.code-bot', { hasText: 'Echo: hello e2e' }).waitFor({ timeout: 15000 });
    assert.ok(await page.locator('.code-user', { hasText: 'hello e2e' }).count());
    await page.locator('.code-state[data-state=idle]').waitFor();
    await page.locator('input[aria-label="Choose files"]').setInputFiles({ name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 hello') });   // any file type is attached, uploaded, and sent as @path
    await page.locator('.code-file', { hasText: 'notes.pdf' }).waitFor(); await page.locator('.code-file', { hasText: 'KB' }).waitFor();
    await page.locator('.code-composer textarea').fill('read this'); await page.keyboard.press('Enter');
    await page.locator('.code-user', { hasText: 'read this' }).filter({ hasText: 'notes.pdf' }).waitFor({ timeout: 15000 }); assert.equal(await page.locator('.code-file').count(), 0);
    await page.locator('.code-state[data-state=idle]').waitFor();
    {   // a long conversation: only the newest part loads first, older parts load when you scroll up
      const pd = join(dir, 'claudecfg', 'projects'); const f = readdirSync(pd).flatMap((d) => readdirSync(join(pd, d)).filter((x) => x.endsWith('.jsonl')).map((x) => join(pd, d, x)))[0];
      const old = []; for (let i = 0; i < 150; i++) { old.push(JSON.stringify({ type: 'user', uuid: 'old-u' + i, timestamp: '2026-01-01T00:00:00Z', message: { role: 'user', content: 'old question ' + i } })); old.push(JSON.stringify({ type: 'assistant', uuid: 'old-a' + i, timestamp: '2026-01-01T00:00:01Z', message: { id: 'old-m' + i, role: 'assistant', model: 'x', content: [{ type: 'text', text: 'old answer ' + i }] } })); }
      writeFileSync(f, old.join('\n') + '\n' + readFileSync(f, 'utf8'));
      await goto('inbox'); await goto('code'); await page.locator('.code-srow', { hasText: 'Session 1' }).first().click(); await page.locator('.code-bot', { hasText: 'Echo: hello e2e' }).waitFor();
      const n0 = await page.locator('.code-user').count(); assert.ok(n0 < 60, 'only the newest messages are loaded first (' + n0 + ')'); assert.equal(await page.locator('.code-user', { hasText: 'old question 0' }).count(), 0);
      await page.locator('.code-msgs').evaluate((el) => { el.scrollTop = 0; });
      await page.waitForFunction((n) => document.querySelectorAll('.code-user').length > n, n0, { timeout: 10000 });   // scrolling to the top loaded older ones
    }
    await page.evaluate(() => { window.__side = document.querySelector('.code-side'); });   // switching inside the Code tab must not rebuild the page or the sidebar
    await page.locator('.code-side [data-nav=usage]').click(); await page.locator('.code-main .ubar, .code-main h2, .code-main .card').first().waitFor();
    assert.equal(await page.evaluate(() => window.__side === document.querySelector('.code-side') && document.body.contains(window.__side)), true);
    await page.locator('.code-srow', { hasText: 'Session 1' }).first().click(); await page.locator('.code-composer textarea').waitFor();
    assert.equal(await page.evaluate(() => window.__side === document.querySelector('.code-side')), true);
    await page.locator('.code-composer textarea').fill('draft kept'); await goto('inbox'); await goto('code'); await page.locator('.code-srow', { hasText: 'Session 1' }).first().click();   // an unsent prompt survives leaving the chat
    await page.waitForFunction(() => document.querySelector('.code-composer textarea')?.value === 'draft kept'); await page.locator('.code-composer textarea').fill('');
    await page.locator('.code-bot', { hasText: 'Echo: hello e2e' }).waitFor(); assert.equal(await page.locator('.code-only').getAttribute('aria-pressed'), 'false');   // switched to all activity for the steps below
    await btn('Settings').click(); await dlg().waitFor(); await dlg().locator('md-outlined-select[label="Permissions"]').evaluate((el) => { el.value = 'plan'; el.dispatchEvent(new Event('change', { bubbles: true })); }); await btn('Apply', dlg()).click();
    await page.locator('.code-pill', { hasText: /plan mode/i }).waitFor({ timeout: 15000 }); await page.locator('md-dialog[open]').waitFor({ state: 'detached', timeout: 15000 });   // permission mode changed from the UI
    await page.locator('.code-composer textarea').fill('/co'); await page.locator('.code-cmds [data-cmd="/context"]').waitFor(); assert.ok(await page.locator('.code-cmds [data-cmd="/compact"]').count()); await page.locator('.code-composer textarea').fill('/compa');
    await page.keyboard.press('Tab'); assert.equal(await page.locator('.code-composer textarea').inputValue(), '/compact ');   // Tab completes the first match
    await page.locator('.code-composer textarea').fill('/context'); await page.keyboard.press('Enter');
    await page.locator('.code-cmdout', { hasText: 'Context window: 1k of 200k used' }).waitFor({ timeout: 10000 });
    await page.locator('.code-composer textarea').fill('PERMISSION go'); await page.keyboard.press('Enter');
    await page.locator('.code-perm').waitFor({ timeout: 15000 }); assert.match(await page.locator('.code-perm').innerText(), /Do you want to create perm.txt/);
    await page.locator('.code-perm [data-opt="1"]').click();
    await page.locator('.cc-tool[data-tool=Write]').waitFor({ timeout: 15000 }); await page.locator('.code-perm').waitFor({ state: 'detached', timeout: 15000 });
    await page.locator('.seg button[data-view=term]').click(); await page.waitForFunction(() => /Created perm.txt/.test(document.querySelector('.xterm')?.innerText || ''));
    await page.locator('.seg button[data-view=chat]').click();
    await page.locator('.ctx-meter').waitFor({ timeout: 20000 });
    await page.locator('.code-side-foot [data-nav=usage]').click(); await page.locator('.ubar', { hasText: 'Current session' }).waitFor({ timeout: 40000 });
    assert.ok(await page.locator('.utable', { hasText: 'demo' }).count());
    await page.locator('.code-side-foot [data-nav=server]').click(); await page.locator('[data-tmux]').waitFor();
    await btn('Stop', page.locator('[data-tmux]')).click(); await dlg().waitFor(); await btn('Stop', dlg()).click(); await page.locator('text=Nothing is running').waitFor({ timeout: 8000 });
    await page.locator('.code-proj-name', { hasText: 'demo' }).click(); await page.locator('.code-session .code-state[data-state=stopped]').waitFor({ timeout: 8000 });
    await btn('Start', page.locator('.code-session')).click(); await page.locator('.code-bot', { hasText: 'Echo: hello e2e' }).waitFor({ timeout: 20000 });   // conversation came back
    await page.locator('.code-state[data-state=idle]').waitFor({ timeout: 20000 });
  });

  await step('no JavaScript errors were logged during the whole run', async () => { assert.deepEqual(errors, []); });
} finally {
  await browser.close(); stop();
}
const failed = results.filter((r) => !r[0]);
console.log(`\n${results.length - failed.length}/${results.length} passed`); if (failed.length) { console.log(log.split('\n').slice(-15).join('\n')); console.log('screenshots in', dir); process.exit(1); }
