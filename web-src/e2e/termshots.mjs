// Code tab chat: sends a picture and a file, then screenshots the session (desktop + phone) into $SHOTS.
import { chromium } from 'playwright-core';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const root = new URL('../../', import.meta.url).pathname; const dir = mkdtempSync(join(tmpdir(), 'shots-')); const out = process.env.SHOTS; mkdirSync(out, { recursive: true });
const port = 20000 + Math.floor(Math.random() * 20000), base = `http://127.0.0.1:${port}`; const PW = 'e2e-password-1', TOK = 't'.repeat(32);
const srv = spawn('node', ['src/main.ts'], { cwd: root, env: { PATH: process.env.PATH, PORT: String(port), HOST: '127.0.0.1', ASSISTANT_DATA: dir, ASSISTANT_TOKEN: TOK, INGEST_TOKEN: 'i'.repeat(32), WEB_PASSWORD: PW, CLAUDE_BIN: '/bin/false', CODE_ROOT: join(dir, 'projects'), CODE_CLAUDE_BIN: join(root, 'test/fixtures/code/fake-claude.mjs'), CODE_TMUX_SOCKET: 'shots' + port, CLAUDE_CONFIG_DIR: join(dir, 'cfg'), TZ_NAME: 'America/Anchorage' }, stdio: 'ignore' });

for (let i = 0; i < 50; i++) { try { if ((await fetch(base + '/healthz')).ok) break; } catch { /* */ } await new Promise((r) => setTimeout(r, 200)); }
const api = async (p, body, m = 'POST') => (await fetch(base + p, { method: m, headers: { authorization: 'Bearer ' + TOK, 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const p = (await api('/code/projects', { folder: 'demo', create: true })).project; const s = (await api(`/code/projects/${p.id}/sessions`, { title: 'Demo session' })).session; await wait(4000);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/snap/bin/chromium', args: ['--no-sandbox'] });
for (const [tag, w, h] of [['d', 1400, 800], ['m', 390, 844]]) {
  const page = await (await browser.newContext({ viewport: { width: w, height: h } })).newPage(); page.on('pageerror', (e) => console.log('PAGEERR', e.message)); await page.goto(base + '/'); await page.locator('md-outlined-text-field[label="Password"]').first().evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('input')); }, PW);
  await page.locator('md-filled-button', { hasText: 'Sign in' }).click(); await wait(1500);
  await page.goto(`${base}/#/code/s/${s.id}`); await wait(2000);
  await page.locator('.seg button[data-view="term"]').click(); await wait(1500);
  await page.screenshot({ path: join(out, `${tag}-term0.png`) });
  await page.locator('.term-host .xterm-helper-textarea').focus(); await page.keyboard.type('hello from the terminal'); await wait(900);
  await page.screenshot({ path: join(out, `${tag}-term1.png`) });
  console.log(tag, 'text:', (await page.locator('.term-host .xterm-rows').innerText()).replace(/\n+/g, ' | ').slice(0, 400));
  await page.close();
}
await browser.close(); srv.kill(); try { execFileSync('tmux', ['-L', 'shots' + port, 'kill-server'], { stdio: 'ignore' }); } catch { /* */ }
console.log('done', out);
