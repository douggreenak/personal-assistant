// A throw-away assistant for the iOS UI tests: the web UI's demo (stand-in Claude, rich conversation) plus items, messages, approvals and a connector.
// Usage: node ios/uitest-server.mjs <port> <out dir>   Prints "ready" and runs until stopped. Never touches a real install.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
const root = new URL('../', import.meta.url).pathname, port = process.argv[2], out = process.argv[3], info = join(out, 'demo-info.json');
rmSync(info, { force: true });
const demo = spawn('node', [join(root, 'web-src/e2e/demo.mjs'), port], { env: { ...process.env, DEMO_OUT: out }, stdio: ['ignore', 'ignore', 'inherit'] });
const stop = () => { demo.kill('SIGTERM'); process.exit(0); }; process.on('SIGTERM', stop); process.on('SIGINT', stop); process.on('exit', () => demo.kill()); demo.on('exit', () => process.exit(1));
for (let i = 0; i < 240 && !existsSync(info); i++) await new Promise((r) => setTimeout(r, 250));
const { base, token, dir } = JSON.parse(readFileSync(info, 'utf8'));
const call = async (m, p, b) => { const r = await fetch(base + p, { method: m, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: b && JSON.stringify(b) }); if (!r.ok) throw new Error(`${m} ${p}: ${await r.text()}`); return r.json(); };
const at = (h) => new Date(Date.now() + h * 3600e3).toISOString();
await call('POST', '/items', { kind: 'task', title: 'Renew the domain', dueAt: at(-20), priority: 'high' });
await call('POST', '/items', { kind: 'task', title: 'Order printer toner', dueAt: at(50), tags: ['office'] });
await call('POST', '/items', { kind: 'reminder', title: 'Water the plants', dueAt: at(5) });
const t = await call('POST', '/items', { kind: 'ticket', title: 'Projector is dim', detail: 'Room 4, replace the lamp?', assignee: 'Sam', tags: ['av', 'office'] });
await call('POST', `/items/${t.item.id}/comments`, { body: 'The lamp is on order.' });
const d = new DatabaseSync(join(dir, 'assistant.db')); d.exec('PRAGMA busy_timeout = 5000'); const now = new Date().toISOString();
const ap = d.prepare("INSERT INTO approvals (created_at, kind, summary, reason, payload) VALUES (?, 'action', ?, ?, ?)");
for (const x of ['Pay the hosting bill', 'Pay the phone bill']) ap.run(now, 'Create task: ' + x, 'It involves money', JSON.stringify({ action: { op: 'create', kind: 'task', title: x, confidence: 1, flags: ['money'], why: 'x' }, trigger: { sender: 'Billing', excerpt: x + ' by Friday, please.' } }));
const ms = d.prepare('INSERT INTO messages (source, source_id, sender, subject, body, received_at, processed_at, error, attempts) VALUES (?,?,?,?,?,?,?,?,?)');
ms.run('gmail', 'a1', 'Pat', 'Lunch on Friday?', 'Are you free for lunch on Friday at noon?', now, now, null, 1);
ms.run('gmail', 'a2', 'Vendor', 'Invoice attached', 'Please find the invoice attached.', now, now, 'skipped from web UI', 1);
d.prepare("INSERT INTO connectors (id, manifest, status, created_at) VALUES ('weather', ?, 'disabled', ?)").run(JSON.stringify({ id: 'weather', name: 'Weather', description: 'Local forecasts.', baseUrl: 'https://weather.example.com', auth: { type: 'bearer', secret: 'WEATHER_KEY' }, actions: [{ id: 'alert', name: 'Create an alert', description: 'Adds a weather alert.', method: 'POST', path: '/alerts', params: [] }] }), now);
d.close(); console.log('ready');
