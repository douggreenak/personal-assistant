import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCtx } from './helpers.ts';
import { ChatBot, parseChatEvent } from '../src/google/chat.ts';
import type { LlmRequest } from '../src/llm.ts';

// A tiny valid-looking PNG: signature + IHDR (10x10).
const png = (() => { const b = Buffer.alloc(33); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(10, 16); b.writeUInt32BE(10, 20); return b; })();
const ev = (name: string, text: string, attachment: unknown[]) => ({ chat: { user: { name: 'users/1', email: 'me@example.com', type: 'HUMAN' }, messagePayload: { space: { name: 'spaces/dm', spaceType: 'DIRECT_MESSAGE' }, message: { name, text, attachment } } } });
const upload = { name: 'spaces/dm/messages/1/attachments/a', contentName: 'receipt.png', contentType: 'image/png', source: 'UPLOADED_CONTENT', attachmentDataRef: { resourceName: 'RES123' } };

function setup(mediaStatus = 200, bytes: Buffer = png) {
  const { ctx, llm } = makeCtx([], { env: { CHAT_PUBSUB_SUBSCRIPTION: 'projects/p/subscriptions/s', CHAT_ALLOWED_USERS: 'me@example.com' } });
  const seen: LlmRequest[] = []; const posts: string[] = []; const downloads: string[] = [];
  llm.agent = (req) => { seen.push(req); return { tool: 'reply', reply: 'I see your picture.' }; };
  const fakeFetch = (async (url: string, init?: { body?: string }) => {
    const u = String(url);
    if (u.includes('/media/')) { downloads.push(u); return new Response(mediaStatus === 200 ? new Uint8Array(bytes) : 'no', { status: mediaStatus }); }
    if (u.includes('chat.googleapis.com')) { posts.push(String(JSON.parse(init?.body ?? '{}').text)); return new Response('{}', { status: 200 }); }
    return new Response('{}', { status: 200 });
  }) as unknown as typeof fetch;
  return { bot: new ChatBot(ctx, { token: async () => 't' }, fakeFetch), seen, posts, downloads };
}

test('chat: attachments are parsed from the event', () => {
  const e = parseChatEvent(ev('spaces/dm/messages/1', '', [upload, { contentName: 'a.pdf', contentType: 'application/pdf', source: 'DRIVE_FILE', driveDataRef: { driveFileId: 'x' } }]))!;
  assert.equal(e.attachments.length, 2); assert.equal(e.attachments[0].resourceName, 'RES123'); assert.equal(e.attachments[1].resourceName, undefined);
});

test('chat: a picture sent with no words is downloaded and reaches the agent', async () => {
  const { bot, seen, posts, downloads } = setup();
  await bot.handleEvent(ev('spaces/dm/messages/1', '', [upload]));
  assert.equal(downloads.length, 1); assert.match(downloads[0], /\/media\/RES123\?alt=media/);
  assert.equal(seen.length, 1); assert.equal(seen[0].images?.length, 1); assert.equal(seen[0].images![0].mediaType, 'image/png');
  assert.equal(seen[0].images![0].data, png.toString('base64'));
  assert.deepEqual(posts, ['I see your picture.']);
});

test('chat: a picture with words goes to the agent with the words', async () => {
  const { bot, seen } = setup();
  await bot.handleEvent(ev('spaces/dm/messages/2', 'log this receipt', [upload]));
  assert.equal(seen.length, 1); assert.match(seen[0].prompt, /log this receipt/); assert.equal(seen[0].images?.length, 1);
});

test('chat: a failed download or a non-picture is skipped; a picture-only message then gets a plain explanation', async () => {
  const bad = setup(404);
  await bad.bot.handleEvent(ev('spaces/dm/messages/3', '', [upload]));
  assert.equal(bad.seen.length, 0); assert.match(bad.posts[0], /couldn't read that attachment/);
  const fake = setup(200, Buffer.from('this is not a picture at all, just text'));
  await fake.bot.handleEvent(ev('spaces/dm/messages/4', 'what is this?', [upload]));   // the words still get answered
  assert.equal(fake.seen.length, 1); assert.equal(fake.seen[0].images, undefined);
});
