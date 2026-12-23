// Screenshots every part of the Code tab from a running demo (see demo.mjs). SHOTS=<dir> [DEMO_INFO=<file>] [MODE=dark]
import { chromium } from 'playwright-core';
import { readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
const info = JSON.parse(readFileSync(process.env.DEMO_INFO, 'utf8')); const out = process.env.SHOTS; mkdirSync(out, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms)); const dark = process.env.MODE === 'dark';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium-browser', args: ['--no-sandbox'] });
for (const [tag, w, h] of (process.env.SIZES === 'd' ? [['d', 1440, 900]] : process.env.SIZES === 'm' ? [['m', 390, 844]] : [['d', 1440, 900], ['m', 390, 844]])) {
  const page = await (await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: tag === 'm' ? 2 : 1 })).newPage();
  if (dark) await page.addInitScript(() => localStorage.setItem('ui_mode', 'dark'));
  await page.goto(info.base + '/'); await page.locator('md-outlined-text-field[label="Password"]').first().evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, info.password);
  await page.locator('md-filled-button', { hasText: 'Sign in' }).click(); await wait(1500);
  const shot = async (name) => { await wait(900); await page.screenshot({ path: join(out, `${tag}-${name}.png`) }); };
  await page.goto(`${info.base}/#/code`); await shot('home');
  await page.goto(`${info.base}/#/code/s/${info.session}`); await wait(1800); await shot('session-all');
  const only = page.locator('.code-only'); if (await only.count()) { await only.click(); await wait(700); await shot('session-replies'); await only.click(); await wait(700); }
  for (const d of await page.locator('.cc-tool .cc-brief').all()) await d.click({ timeout: 1000 }).catch(() => {});
  await wait(500); await page.locator('.code-msgs').evaluate((el) => { el.scrollTop = 0; }); await shot('session-top');
  await page.locator('.code-msgs').evaluate((el) => { el.scrollTop = el.scrollHeight * 0.45; }); await shot('session-mid');
  await page.locator('.code-msgs').evaluate((el) => { el.scrollTop = el.scrollHeight; }); await shot('session-bottom');
  const seg = page.locator('.seg button', { hasText: 'Terminal' }); if (await seg.count()) { await seg.click(); await shot('terminal'); await page.locator('.seg button', { hasText: 'Conversation' }).click(); }
  await page.locator('.code-composer textarea').fill('/'); await shot('slash');
  await page.locator('.code-composer textarea').fill('Looks good — now also run the full suite and summarise the result for me in a short paragraph.'); await shot('composer-typed');
  await page.locator('.code-composer textarea').fill('');
  for (const [name, sel] of [['details', '.ctx-meter'], ['settings', '[aria-label="Settings"]'], ['rename', '.code-title']]) { const el = page.locator(sel).first(); if (await el.count() && await el.isVisible()) { await el.click().catch(() => {}); await shot(name); await page.keyboard.press('Escape'); await wait(300); } }
  await page.goto(`${info.base}/#/code/p/${info.project}`); await shot('project');
  await page.goto(`${info.base}/#/code/u`); await wait(4000); await shot('usage');
  await page.goto(`${info.base}/#/code/r`); await shot('resources');
  await page.goto(`${info.base}/#/code/t`); await shot('server');
  await page.goto(`${info.base}/#/code`); const ns = page.locator('md-filled-tonal-button, md-filled-button', { hasText: 'New session' }).first(); if (await ns.count()) { await ns.click(); await shot('new-session'); await page.keyboard.press('Escape'); }
  await page.close();
}
await browser.close(); console.log('done', out);
