import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCtx } from './helpers.ts';
import { contactKey, labelFor, lookupName, searchContacts, syncContacts, contactsStatus } from '../src/google/contacts.ts';
import { storeMessage } from '../src/pipeline.ts';
import { ingestMacRows } from '../src/mac.ts';
import { TOOLS, type AgentState } from '../src/agent.ts';

const people = { connections: [
  { names: [{ displayName: 'Sam Carter' }], phoneNumbers: [{ value: '(907) 555-0123' }, { value: '+1 907 555 0199' }], emailAddresses: [{ value: 'Sam@Example.com' }] },
  { names: [{ displayName: 'Mike Lee' }], phoneNumbers: [{ value: '907-555-0777' }] },
  { phoneNumbers: [{ value: '907-555-0000' }] },   // no name: ignored
] };
const others = { otherContacts: [{ names: [{ displayName: 'Plumber Joe' }], phoneNumbers: [{ value: '+19075550888' }] }, { names: [{ displayName: 'Not Sam' }], phoneNumbers: [{ value: '9075550123' }] }] };
const fetcher = (status = 200) => (async (url: string) => {
  const u = String(url);
  if (status !== 200 && u.includes('/connections')) return new Response('{"error":"insufficient scope"}', { status });
  if (u.includes('/connections')) return new Response(JSON.stringify(people), { status: 200 });
  if (u.includes('/otherContacts')) return new Response(JSON.stringify(others), { status: 200 });
  return new Response('{}', { status: 404 });
}) as unknown as typeof fetch;
const user = { token: async () => 't' };

test('contacts: phone numbers match whatever the formatting; e-mails match any case', () => {
  assert.equal(contactKey('+1 (907) 555-0123'), 'p:9075550123'); assert.equal(contactKey('9075550123'), 'p:9075550123'); assert.equal(contactKey('907.555.0123'), 'p:9075550123');
  assert.equal(contactKey('Sam@Example.com'), 'e:sam@example.com'); assert.equal(contactKey('Sam Carter'), null); assert.equal(contactKey('12345'), null); assert.equal(contactKey('me'), null);
});

test('contacts: sync stores names; saved contacts win over other-contacts; names label numbers', async () => {
  const { ctx } = makeCtx([]);
  const r = await syncContacts(ctx, user, fetcher());
  assert.equal(r.contacts, 3); assert.equal(contactsStatus(ctx).status, 'ok');
  assert.equal(lookupName(ctx, '+19075550123'), 'Sam Carter');       // not "Not Sam": saved contacts win
  assert.equal(lookupName(ctx, 'sam@example.com'), 'Sam Carter'); assert.equal(lookupName(ctx, '+19075550888'), 'Plumber Joe'); assert.equal(lookupName(ctx, '+19990000000'), null);
  assert.equal(labelFor(ctx, '+19075550123'), 'Sam Carter (+19075550123)'); assert.equal(labelFor(ctx, '+19990000000'), '+19990000000'); assert.equal(labelFor(ctx, 'Already Named'), 'Already Named');
  assert.deepEqual(searchContacts(ctx, 'sam').map((x) => x.name), ['Sam Carter']); assert.deepEqual(searchContacts(ctx, '555-0777'.replace('-', '')).map((x) => x.name), ['Mike Lee']);
});

test('contacts: new texts arrive with the name; old ones are relabeled on the next sync (search too)', async () => {
  const { ctx } = makeCtx([]);
  storeMessage(ctx, { source: 'mac', sourceId: 'old', sender: '+19075550123', body: 'call me about the invoice', counterpart: '+19075550123' });
  await syncContacts(ctx, user, fetcher());
  ingestMacRows(ctx, [{ rowid: 2, guid: 'g2', text: 'dinner at six?', is_from_me: 0, handle: '9075550777', chat: 'c', date: Date.now() } as never, { rowid: 3, guid: 'g3', text: 'sure', is_from_me: 1, handle: '+19075550123', chat: 'c2', date: Date.now() } as never]);
  const rows = ctx.db.prepare('SELECT source_id, sender, counterpart, subject FROM messages ORDER BY id').all() as Record<string, string>[];
  assert.equal(rows[0].sender, 'Sam Carter (+19075550123)');                // the one stored before contacts existed: relabeled by the sync
  assert.equal(rows[1].sender, 'Mike Lee (9075550777)'); assert.equal(rows[1].counterpart, 'Mike Lee (9075550777)');
  assert.equal(rows[2].sender, 'me'); assert.equal(rows[2].subject, 'to Sam Carter (+19075550123)');
  assert.equal((ctx.db.prepare("SELECT COUNT(*) n FROM search WHERE search MATCH 'Carter'").get() as { n: number }).n, 2);   // the relabeled old text and the new outgoing one
});

test('contacts: without the Contacts permission the sync says what to do, and nothing breaks', async () => {
  const { ctx } = makeCtx([]);
  await assert.rejects(() => syncContacts(ctx, user, fetcher(403)), /reconnect your Google account/);
  assert.equal(contactsStatus(ctx).status, 'needs-reconnect');
  const st: AgentState = { ctx, images: [], sourceId: 't', tainted: false, reads: [] }; const tool = TOOLS.find((t) => t.name === 'contacts')!;
  assert.match(await tool.run(st, { query: 'sam' }) as string, /reconnect/);
  assert.equal(storeMessage(ctx, { source: 'mac', sourceId: 'x', sender: '+19075550123', body: 'hi' }) !== null, true);   // texts still flow, as bare numbers
  await syncContacts(ctx, user, fetcher());
  assert.match(await tool.run(st, { query: 'sam' }) as string, /Sam Carter: \(907\) 555-0123/);
});

test('contacts: a switched-off People API is reported as that, not as a missing permission', async () => {
  const { ctx } = makeCtx([]);
  const off = (async () => new Response(JSON.stringify({ error: { message: 'People API has not been used in project 664686187564 before or it is disabled.', details: [{ reason: 'SERVICE_DISABLED' }] } }), { status: 403 })) as unknown as typeof fetch;
  await assert.rejects(() => syncContacts(ctx, user, off), /People API is switched off[\s\S]*664686187564/);
  assert.equal(contactsStatus(ctx).status, 'api-disabled');
});
