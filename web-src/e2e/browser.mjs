// The browser for every script here: $CHROMIUM, or the first Chrome/Chromium found in the usual places.
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
const PLACES = ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium'];
export const browserPath = process.env.CHROMIUM || PLACES.find((p) => existsSync(p));
export function launch() {
  if (!browserPath) { console.error('No Chrome or Chromium found. Install one, or set CHROMIUM=<path to it>.'); process.exit(1); }
  return chromium.launch({ executablePath: browserPath, args: ['--no-sandbox'] });
}
/** Elements drawn in pink or purple, which this app does not use anywhere. */
export const pinkOrPurple = (page) => page.evaluate(() => {
  const bad = new Map(); const parse = (c) => { const m = c.match(/rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[,/ ]+([\d.]+))?/); return m ? [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]] : null; };
  const hsl = ([r, g, b]) => { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn; if (!d) return [0, 0, l]; const s = d / (1 - Math.abs(2 * l - 1)); let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return [(h * 60 + 360) % 360, s, l]; };
  for (const el of document.querySelectorAll('body *')) { const cs = getComputedStyle(el);
    for (const p of ['color', 'backgroundColor', 'borderTopColor', 'fill', 'stroke']) { const c = parse(cs[p] || ''); if (!c || c[3] < 0.3) continue; const [h, s, l] = hsl(c); if (s > 0.12 && s * (1 - Math.abs(2 * l - 1)) > 0.08 /* not just a tinted grey */ && l > 0.06 && l < 0.97 && h >= 248 && h <= 345) { const k = `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} ${p} ${cs[p]} hue${Math.round(h)}`; bad.set(k, (bad.get(k) || 0) + 1); } } }
  return [...bad.entries()].slice(0, 12);
});
