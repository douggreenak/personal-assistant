// A real-phone-like view (touch + mobile emulation, dark) of a working session with a queued message. DEMO_INFO, SHOTS, MODE
import { chromium } from 'playwright-core';
import { readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
const info = JSON.parse(readFileSync(process.env.DEMO_INFO, 'utf8')); const out = process.env.SHOTS; mkdirSync(out, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const post = (p, body) => fetch(info.base + p, { method: 'POST', headers: { authorization: 'Bearer ' + info.token, 'content-type': 'application/json' }, body: JSON.stringify(body) });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium-browser', args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
const page = await ctx.newPage(); if (process.env.MODE === 'dark') await page.addInitScript(() => localStorage.setItem('ui_mode', 'dark'));
await page.goto(info.base + '/'); await page.locator('md-outlined-text-field[label="Password"]').first().evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, info.password);
await page.locator('md-filled-button', { hasText: 'Sign in' }).click(); await wait(1500);
await post(`/code/sessions/${info.session}/send`, { text: 'SLOW start the long job' }); await wait(1500);
await post(`/code/sessions/${info.session}/send`, { text: 'The masking tools all screwed up. Sometimes it just stops masking and then draws a line between the last place you clicked and the cursor, and you cannot mask anymore after that without canceling the mask and restarting. Make sure that every slider in the entire app, on all platforms, works as expected.' });
await page.goto(`${info.base}/#/code/s/${info.session}`); await wait(3500);
await page.screenshot({ path: join(out, 'phone-working.png') });
await page.locator('.code-msgs').evaluate((el) => { el.scrollTop = 0; }); await wait(500); await page.screenshot({ path: join(out, 'phone-top.png') });
await browser.close(); console.log('done');
