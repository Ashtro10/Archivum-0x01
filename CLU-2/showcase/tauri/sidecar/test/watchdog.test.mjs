// CLU 2: a model's reasoning counts as activity for the watchdog but is never shown or saved; keep-alive pings don't
// count; a whole request has its own deadline. Run: npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_DEADLINE_MIN, deadlineMs, reasoningIn, stallWatch, watchReasoning } from '../agentstream.mjs';
import { forDisk, withoutReasoning } from '../store.mjs';

// Which streamed events are model reasoning.
const chat = (delta) => JSON.stringify({ choices: [{ index: 0, delta }] });
assert.equal(reasoningIn(chat({ reasoning: 'step 1' })), true, 'Ollama and FCC: reasoning');
assert.equal(reasoningIn(chat({ reasoning_content: 'step 1' })), true, 'reasoning_content');
assert.equal(reasoningIn(chat({ reasoning: '' })), false, 'an empty delta is not work');
assert.equal(reasoningIn(chat({ content: 'Hello' })), false, 'visible text is handled by the model library itself');
assert.equal(reasoningIn(chat({})), false);
assert.equal(reasoningIn(JSON.stringify({ type: 'ping' })), false, 'a ping is not model work');
assert.equal(reasoningIn(JSON.stringify({ type: 'response.reasoning_text.delta', delta: 'x' })), true, 'OpenAI Responses');
assert.equal(reasoningIn(JSON.stringify({ type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'x' } })), true, 'Anthropic');
assert.equal(reasoningIn('not json'), false);

// The transport passes the stream through unchanged and reports only that reasoning arrived, never what it said.
{
  const sse = [
    ': ping\n\n',
    'event: ping\ndata: {"type":"ping"}\n\n',
    `data: ${chat({ reasoning: 'private step one' })}\n\n`,
    `data: ${chat({ reasoning: 'private ' })}`, // an event split across two chunks
    `${''}\n\ndata: ${chat({ reasoning_content: 'step three' })}\n\n`,
    `data: ${chat({ content: '51' })}\n\n`,
    'data: [DONE]\n\n',
  ];
  const bytes = sse.map((s) => new TextEncoder().encode(s));
  const fake = async () => new Response(new ReadableStream({ start(c) { for (const b of bytes) c.enqueue(b); c.close(); } }), { headers: { 'content-type': 'text/event-stream' } });
  const seen = [];
  const res = await watchReasoning(fake, (...args) => seen.push(args))('http://x/v1/chat/completions', {});
  const body = await res.text();
  assert.equal(body, sse.join(''), 'byte for byte');
  assert.equal(seen.length, 3, 'three reasoning events; the comment ping, the ping event and the text are not counted');
  assert.ok(seen.every((a) => a.length === 0), 'the callback is never given the reasoning text');
  // Not a stream (a model list, an error): untouched.
  const json = await watchReasoning(async () => new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } }), () => assert.fail('no stream'))('http://x', {});
  assert.equal(await json.text(), '{"ok":true}');
}

// The watchdog: reasoning keeps it from giving up on a working model; with nothing at all, it gives up.
{
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  let stalls = 0;
  const w = stallWatch(150, () => stalls++);
  for (let i = 0; i < 6; i++) { await wait(60); w.event({ type: 'model_activity' }); }
  assert.equal(stalls, 0, '360 ms of reasoning every 60 ms with a 150 ms limit: still waiting');
  await wait(220);
  assert.equal(stalls, 1, 'quiet for longer than the limit: given up on');
  w.stop();
}

// The whole-request deadline: settings.json requestDeadlineMinutes, 30 by default, 1 to 240.
assert.equal(DEFAULT_DEADLINE_MIN, 30);
assert.equal(deadlineMs(undefined), 30 * 60_000);
assert.equal(deadlineMs(45), 45 * 60_000);
assert.equal(deadlineMs(0), 30 * 60_000, 'out of range: the default');
assert.equal(deadlineMs('abc'), 30 * 60_000);
assert.equal(deadlineMs(241), 30 * 60_000);

// Reasoning is never saved with the conversation.
{
  const msgs = [
    { role: 'user', content: 'What is 17 times 3?' },
    { role: 'assistant', content: [{ type: 'thinking', text: 'private: 17 * 3 = 51', signature: 'sig' }, { type: 'text', text: '51' }] },
    { role: 'assistant', content: [{ type: 'thinking', text: 'private only' }] },
  ];
  const saved = forDisk(msgs);
  assert.ok(!JSON.stringify(saved).includes('private'), 'no reasoning text in what is written');
  assert.deepEqual(saved[1].content, [{ type: 'text', text: '51' }]);
  assert.deepEqual(saved[2], { role: 'assistant', content: [] }, 'a reply that was only reasoning stays, empty, so turns alternate');
  assert.deepEqual(withoutReasoning({ role: 'user', content: 'x' }), { role: 'user', content: 'x' });
}

// The overlay never gets reasoning text: the chat sends its thinking signal with no text (sidekick.mjs).
{
  const side = readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
  assert.match(side, /e\.type === 'thinking_delta'\) ui\(\{ kind: 'agent', e: \{ type: 'thinking', text: '' \} \}\)/);
  assert.ok(!/type: 'thinking', text: e\.text/.test(side), 'nothing passes the reasoning text to the overlay');
  // Local models (Free Claude Code, Ollama, LM Studio) get the watching transport; the request has its deadline.
  // CLU Stage 8: through agentTransport, which wraps localTransport (the stream is still watched) and turns thinking off
  // when no level is set.
  assert.match(side, /config\.provider === 'local' \? \{ fetch: agentTransport \} : config\.provider === GLM \? \{ fetch: hostedTransport \} : \{\}/);
  assert.match(side, /const agentTransport = noThinkFetch\(\(url, init\) => localTransport\(url, init\)/);
  assert.match(side, /deadlineMs\(config\.requestDeadlineMinutes\)/);
}
console.log('watchdog tests: passed');
