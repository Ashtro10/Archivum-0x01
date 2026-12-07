// CLU 2: Conversation Mode (convo.mjs). Which requests take the short tool-free path and which go to the full agent;
// the plain history it carries; recall of what was said before (this conversation and earlier ones) without a model
// call; and the handoff: a conversation reply that starts with the marker is dropped for the full agent's, and any
// other reply streams through untouched. Run: npm test
import assert from 'node:assert/strict';
import { HANDOFF, asksRecall, chatHistory, chatLive, chatSystem, handoffStream, modeFor, recallFor, recallNote } from '../convo.mjs';

const ok = (m) => console.log(`  ok ${m}`);

// 1. The choice.
{
  const conv = ['Hi CLU!', 'How are you feeling today?', 'Tell me a joke', 'Diary entry: today I finished the voice work and I feel good about it.',
    'What do you remember about me?', 'What did you tell me the capital of Japan was?', 'What did we talk about in our previous conversation?', 'Remind me what we said about the trip', 'And roughly how many people live there?', 'How much do you like music?'];
  for (const q of conv) assert.equal(modeFor(q).mode, 'conversation', q);
  const think = ['Search the web: what is the latest stable version of Node.js?', 'Research and compare Ollama and LM Studio, with sources', 'find calc.js and read it',
    'remind me to call mom at 5', 'Open Spotify', 'Take a screenshot', 'Draw a diagram of the heart', 'Send an agent to make me a website', 'Turn off the voice',
    'What is on my screen?', 'Solve this step by step: 3x + 5 = 20', 'Check https://example.com', 'Forget that I like tea'];
  for (const q of think) assert.equal(modeFor(q).mode, 'thinking', q);
  assert.equal(modeFor('Hi', { image: true }).mode, 'thinking', 'a picture needs the full agent');
  assert.equal(modeFor('Hi', { agentish: true }).mode, 'thinking');
  assert.equal(modeFor('Hi', { system: true }).mode, 'thinking', 'system turns (news, the intro) as before');
  assert.equal(modeFor('Hi', { handoff: true }).mode, 'thinking');
  assert.equal(modeFor('Hi', { off: true }).mode, 'thinking', 'the setting turns it off');
  assert.equal(modeFor('Who wrote Dune?', { lookup: true }).mode, 'conversation', 'a lookup the app researched first: sources ride along');
  assert.equal(modeFor('x'.repeat(700)).mode, 'thinking', 'a long message goes to the full agent');
  ok('chat, diary, memory and recall take the short path; tools, files, screen, web, agents, settings, maths and pictures the full agent');
}

// 2. The history it carries: text only, newest kept, user first, as the agent keeps messages.
{
  const msgs = [
    { role: 'user', content: '<live-state>x</live-state>\n[Mon] Hello there' },
    { role: 'assistant', content: [{ type: 'text', text: 'Hi!' }] },
    { role: 'user', content: '[Mon] Find my file' },
    { role: 'assistant', content: [{ type: 'toolCall', id: 't1', name: 'find_files', args: {} }] },
    { role: 'tool', content: [{ type: 'toolResult', content: 'a.txt' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'It is a.txt.' }] },
    { role: 'user', content: [{ type: 'text', text: '[Mon] Thanks' }, { type: 'image', data: 'xxx' }] },
  ];
  const strip = (s) => s.replace(/^<live-state>[\s\S]*?<\/live-state>\n/, '');
  const h = chatHistory(msgs, { strip });
  assert.deepEqual(h, [
    { role: 'user', content: '[Mon] Hello there' }, { role: 'assistant', content: [{ type: 'text', text: 'Hi!' }] },
    { role: 'user', content: '[Mon] Find my file' }, { role: 'assistant', content: [{ type: 'text', text: 'It is a.txt.' }] },
    { role: 'user', content: '[Mon] Thanks' },
  ]);
  const long = Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: i % 2 ? [{ type: 'text', text: 'y'.repeat(800) }] : 'x'.repeat(800) }));
  const cut = chatHistory(long, { budgetTokens: 1500 });
  assert.ok(cut.length < 12 && cut.length >= 2, `kept ${cut.length}`);
  assert.equal(cut[0].role, 'user', 'starts with them');
  assert.equal(cut.at(-1).content[0].text, 'y'.repeat(800), 'the newest turns are the ones kept');
  ok('history: text only (no tool calls, results, pictures or live blocks), the newest within its budget, user first');
}

// 3. Recall: found by shared words, in this conversation and earlier ones; "last time" without shared words.
{
  assert.ok(asksRecall('What did you tell me the capital of Japan was?'));
  assert.ok(asksRecall('What did we talk about in our previous conversation?'));
  assert.ok(asksRecall('remind me what we decided about the trip'));
  assert.ok(!asksRecall('What is the capital of Japan?'));
  const current = [{ role: 'user', content: 'What is the capital of Japan?' }, { role: 'assistant', content: [{ type: 'text', text: 'The capital of Japan is Tokyo.' }] }, { role: 'user', content: 'cool' }];
  const sessions = [{ id: 's1', label: 'the conversation of Fri Dec 04 2026', messages: [{ role: 'user', content: 'I want to plan a trip to Kyoto in spring' }, { role: 'assistant', content: [{ type: 'text', text: 'Kyoto in April has the cherry blossoms.' }] }] }];
  const t0 = performance.now();
  const hits = recallFor('What did you tell me the capital of Japan was?', { current, sessions });
  assert.ok(performance.now() - t0 < 50, 'no model call: milliseconds');
  assert.equal(hits[0].text, 'The capital of Japan is Tokyo.');
  assert.equal(hits[0].from, 'this conversation');
  const trip = recallFor('What did we say about Kyoto?', { current, sessions });
  assert.match(trip[0].text, /Kyoto/); assert.equal(trip[0].from, 'the conversation of Fri Dec 04 2026');
  const last = recallFor('What did we talk about in our previous conversation?', { current: [], sessions });
  assert.deepEqual(last.map((h) => h.text), ['I want to plan a trip to Kyoto in spring'], 'last time: how it started');
  assert.match(recallNote(hits, 'Ashtro'), /this conversation, you: "The capital of Japan is Tokyo\."/);
  assert.equal(recallNote([], 'Ashtro'), '');
  ok('recall: what was said before, from this conversation or earlier ones, found in milliseconds without a model call');
}

// 4. The prompt: short, the character, no tools, the handoff explained.
{
  const sys = chatSystem({ name: 'CLU', body: 'a glowing sphere of light', style: 'calm.', user: 'Ashtro', version: '0.9.0', voice: false });
  assert.ok(sys.length < 2500, `${sys.length} chars`);
  assert.match(sys, /You are CLU/); assert.ok(sys.includes(HANDOFF)); assert.match(sys, /never claim to be human or conscious/);
  assert.match(chatLive({ user: 'Ashtro', facts: ['Likes tea'], commitments: '- Call mom' }), /<about-them>[\s\S]*Likes tea[\s\S]*Call mom[\s\S]*<\/about-them>/);
  assert.equal(chatLive({ user: 'Ashtro' }), '');
  ok('a short prompt: the character, honesty rules, the handoff marker; facts and commitments only when there are some');
}

// 5. The handoff.
{
  const fake = (events) => { const p = (async function* () { for (const e of events) yield e; })(); p.then = (a, b) => Promise.resolve().then(a, b); return p; };
  const collect = async (s) => { const out = []; for await (const e of s) out.push(e); return out; };
  const full = [{ type: 'text_delta', text: 'Full answer.' }, { type: 'turn_end' }];
  // A normal reply streams through, and the full agent is never started.
  let started = 0, told = 0;
  const a = await collect(handoffStream(fake([{ type: 'text_delta', text: 'Hel' }, { type: 'text_delta', text: 'lo!' }, { type: 'turn_end' }]), () => { started++; return fake(full); }, () => told++));
  assert.deepEqual(a.map((e) => e.text ?? e.type), ['Hel', 'lo!', 'turn_end']); assert.equal(started, 0); assert.equal(told, 0);
  // The marker, even split across pieces: the conversation reply is dropped and the full agent's events follow.
  const b = await collect(handoffStream(fake([{ type: 'text_delta', text: ' [[TH' }, { type: 'text_delta', text: 'INK]]' }, { type: 'turn_end' }]), () => { started++; return fake(full); }, () => told++));
  assert.deepEqual(b.map((e) => e.text ?? e.type), ['Full answer.', 'turn_end']); assert.equal(started, 1); assert.equal(told, 1);
  // A reply that only starts like the marker ("[" of a voice cue) is not a handoff.
  const c = await collect(handoffStream(fake([{ type: 'text_delta', text: '[' }, { type: 'text_delta', text: 'happy] Hi' }, { type: 'turn_end' }]), () => { started++; return fake(full); }));
  assert.deepEqual(c.map((e) => e.text ?? e.type), ['[', 'happy] Hi', 'turn_end']); assert.equal(started, 1);
  // Thinking signals before the words wait with them (nothing is shown before the choice is made).
  const d = await collect(handoffStream(fake([{ type: 'thinking_delta' }, { type: 'text_delta', text: 'Sure.' }, { type: 'turn_end' }]), () => fake(full)));
  assert.deepEqual(d.map((e) => e.text ?? e.type), ['thinking_delta', 'Sure.', 'turn_end']);
  ok('handoff: the marker (even split) swaps in the full agent; anything else streams through as it came');
}
// Latency, round 2: chat never thinks (and goes back if a server refuses that); the prompt read ahead; the slot says when it's idle.
{
  const { noThinkBody, noThinkFetch, primeBody, NO_THINK } = await import('../convo.mjs');
  const body = JSON.stringify({ model: 'qwen3:4b', messages: [{ role: 'user', content: 'hi' }], stream: true });
  assert.deepEqual(JSON.parse(noThinkBody(body)), { ...JSON.parse(body), ...NO_THINK });
  assert.equal(noThinkBody(JSON.stringify({ model: 'm', messages: [], reasoning_effort: 'high' })), null, 'a request that says how to think is left alone');
  assert.equal(noThinkBody('not json'), null); assert.equal(noThinkBody(undefined), null);
  const sent = [];
  const ok = noThinkFetch(async (u, i) => { sent.push(JSON.parse(i.body)); return new Response('{}', { status: 200 }); });
  await ok('x', { method: 'POST', body }); assert.equal(sent[0].reasoning_effort, 'none'); assert.equal(sent[0].chat_template_kwargs.enable_thinking, false);
  const seen = [], logs = [];
  const picky = noThinkFetch(async (u, i) => { const j = JSON.parse(i.body); seen.push(j); return new Response('{}', { status: 'reasoning_effort' in j ? 400 : 200 }); }, { log: (k) => logs.push(k) });
  assert.equal((await picky('x', { body })).status, 200, 'refused with them: sent again without');
  await picky('x', { body });
  assert.deepEqual(seen.map((j) => 'reasoning_effort' in j), [true, false, false], 'and not tried again'); assert.deepEqual(logs, ['no_think_refused']);
  const off = noThinkFetch(async (u, i) => { seen.push(JSON.parse(i.body)); return new Response('{}'); }, { on: () => false });
  await off('x', { body }); assert.ok(!('reasoning_effort' in seen.at(-1)), 'off (Free Claude Code): untouched');
  const pb = JSON.parse(primeBody({ model: 'qwen3:4b', system: 'You are CLU.' }));
  assert.deepEqual(pb.messages, [{ role: 'system', content: 'You are CLU.' }, { role: 'user', content: '.' }]); assert.equal(pb.max_tokens, 1); assert.equal(pb.stream, false); assert.equal(pb.reasoning_effort, 'none');
  assert.ok(!('reasoning_effort' in JSON.parse(primeBody({ model: 'm', system: 's', noThink: false }))));
  const { createSlots } = await import('../localslot.mjs');
  const idle = []; const slots = createSlots({ onIdle: (k) => idle.push(k) });
  const a = await slots.acquire('foreground'); const b = slots.acquire('background'); a.release(); (await b).release();
  assert.deepEqual(idle, ['background'], 'told once nothing runs or waits, with the last kind');
  const side = (await import('node:fs')).readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
  assert.match(side, /fetch: chatTransport/); assert.match(side, /lease = await slots\.acquire\('prime', ctl\.signal\)/, 'the read-ahead is its own kind of background work: the chat stops it');
  assert.match(side, /if \(kind === 'prime'\) return;/, 'and reading a prompt ahead doesn\'t start another read-ahead (round 14: it looped every 1.4 s)');
  { const s2 = createSlots(); const p = await s2.acquire('prime'); let pre = false; p.onPreempt(() => { pre = true; }); s2.acquire('foreground'); assert.ok(pre, 'the chat preempts a read-ahead'); }
  assert.match(side, /system: chatSystemNow\(companion\)/, 'the read-ahead and the request use the same prompt');
  console.log('  ok chat never thinks (falls back if refused); the prompt is read ahead as background work');
}
// A question about a file that also reads like a lookup still goes to the full agent (it needs the file tools).
{
  const { modeFor: mf } = await import('../convo.mjs');
  assert.equal(mf('In calc.js, find the function named multiply. Which line does it start on?', { lookup: true }).mode, 'thinking');
  assert.equal(mf('What is on my screen right now?', { lookup: true }).mode, 'thinking');
  assert.equal(mf('What is the capital of Japan?', { lookup: true }).mode, 'conversation', 'a plain lookup stays quick');
  console.log('  ok a lookup about a file, the screen or an app goes to the full agent');
}
// Latency: a recalled turn keeps the part that answers the question, not just its start; short ones whole.
{
  const { focusClip, chatSystem: cs } = await import('../convo.mjs');
  const long = 'We talked about many things at first. The weather was nice and we planned a walk for the weekend. ' + 'Then dinner and films came up for a long time. '.repeat(6) + 'Near the end you told me your favourite band is Daft Punk and their best album is Discovery. Then we said goodbye.';
  const c = focusClip(long, new Set(['favourite', 'band']), 320);
  assert.ok(c.length <= 330 && /Daft Punk/.test(c) && c.startsWith('…'), c);
  assert.equal(focusClip('Short and whole.', new Set(['x']), 320), 'Short and whole.');
  assert.match(cs({ name: 'CLU', body: 'b', style: 's', user: 'Ashtro', version: '1', voice: false }), /diary line or something they tell you to remember/);
  console.log('  ok recalled turns keep the part that answers; greetings, diary lines and things to remember get one sentence');
}
console.log('convo (Conversation Mode) tests: passed');
