import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCtx } from './helpers.ts';
import { ChatBot, conversationKey, parseChatEvent } from '../src/google/chat.ts';
import { exchangeText, rememberExchange } from '../src/router.ts';
import type { LlmRequest } from '../src/llm.ts';

const ev = (id: string, text: string, thread: string, threading?: string) => ({ chat: { user: { name: 'users/1', email: 'me@example.com', type: 'HUMAN' }, messagePayload: { space: { name: 'spaces/dm', spaceType: 'DIRECT_MESSAGE', ...(threading ? { spaceThreadingState: threading } : {}) }, message: { name: `spaces/dm/messages/${id}`, text, thread: { name: thread } } } } });

function setup() {
  const { ctx, llm } = makeCtx([], { env: { CHAT_ALLOWED_USERS: 'me@example.com' } });
  const seen: LlmRequest[] = []; const posts: { text: string; thread?: string }[] = [];
  llm.agent = (req) => { seen.push(req); return { tool: 'reply', reply: `answer to: ${/<owner_message>\n([\s\S]*?)\n<\/owner_message>/.exec(req.prompt)?.[1]}` }; };
  const fakeFetch = (async (url: string, init?: { body?: string }) => {
    if (String(url).includes('chat.googleapis.com')) { const b = JSON.parse(init?.body ?? '{}'); posts.push({ text: b.text, thread: b.thread?.name }); }
    return new Response('{}', { status: 200 });
  }) as unknown as typeof fetch;
  return { ctx, bot: new ChatBot(ctx, { token: async () => 't' }, fakeFetch), seen, posts };
}

test('chat threads: the conversation key is the thread, or the space when the space has no threads', () => {
  assert.equal(conversationKey({ space: 'spaces/a', thread: 'spaces/a/threads/t1' }), 'spaces/a/threads/t1');
  assert.equal(conversationKey({ space: 'spaces/a', thread: 'spaces/a/threads/t1', threading: 'UNTHREADED_MESSAGES' }), 'spaces/a');
  assert.equal(conversationKey({ space: 'spaces/a' }), 'spaces/a');
  assert.equal(parseChatEvent(ev('1', 'x', 'spaces/dm/threads/T', 'THREADED_MESSAGES'))!.threading, 'THREADED_MESSAGES');
});

test('chat threads: each thread has its own memory of recent turns and does not see the others', async () => {
  const { ctx, bot, seen, posts } = setup();
  await bot.handleEvent(ev('1', 'plan the Fairbanks trip', 'spaces/dm/threads/A'));
  await bot.handleEvent(ev('2', 'order the SDI cables', 'spaces/dm/threads/B'));
  await bot.handleEvent(ev('3', 'and try again', 'spaces/dm/threads/A'));
  assert.match(seen[2].prompt, /Fairbanks trip/); assert.doesNotMatch(seen[2].prompt, /SDI cables/);   // thread A sees only A
  await bot.handleEvent(ev('4', 'what about that?', 'spaces/dm/threads/B'));
  assert.match(seen[3].prompt, /SDI cables/); assert.doesNotMatch(seen[3].prompt, /Fairbanks/);        // thread B sees only B
  assert.doesNotMatch(seen[0].prompt, /Recent exchange/);                                             // a brand-new thread starts empty
  assert.deepEqual(posts.map((p) => p.thread), ['spaces/dm/threads/A', 'spaces/dm/threads/B', 'spaces/dm/threads/A', 'spaces/dm/threads/B']);   // replies stay in their thread
  assert.equal(exchangeText(ctx), '');                                                                 // and the default conversation is untouched
});

test('chat threads: a space without threads is one running conversation', async () => {
  const { bot, seen } = setup();
  await bot.handleEvent(ev('1', 'first thing', 'spaces/dm/threads/X', 'UNTHREADED_MESSAGES'));
  await bot.handleEvent(ev('2', 'second thing', 'spaces/dm/threads/Y', 'UNTHREADED_MESSAGES'));
  assert.match(seen[1].prompt, /first thing/);
});

test('chat threads: old thread memories are pruned (at most 50 are kept)', () => {
  const { ctx } = setup();
  for (let i = 0; i < 60; i++) rememberExchange(ctx, `q${i}`, 'a', `spaces/x/threads/${i}`);
  assert.equal(exchangeText(ctx, 'spaces/x/threads/0'), ''); assert.match(exchangeText(ctx, 'spaces/x/threads/59'), /q59/);
  assert.equal((ctx.db.prepare("SELECT COUNT(*) n FROM kv WHERE key LIKE 'chat.recent:%'").get() as { n: number }).n, 50);
});
