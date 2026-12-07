// CLU 2: spoken replies with Supertonic 3 (speaker.mjs), with a stand-in engine the test controls: sentences go out in
// order as each is made, pauses follow sentence ends (none added after commas), a new reply stops the last one and
// its queued sentences are cancelled (no overlap), nothing malformed reaches the model, a failure is reported once and
// the reply stays text, and the voice picker's preview uses the same words for every voice. Run: npm test
import assert from 'node:assert/strict';
import { PAUSES, createSpeaker, forSpeech, langFor, pauseAfter } from '../speaker.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const tick = () => new Promise((r) => setTimeout(r, 0));
/** A stand-in engine: synth() waits until the test releases it; cancel(tag) resolves that tag's work with null. */
function fakeEngine() {
  const jobs = [], cancelled = new Set();
  return {
    jobs, cancelled, loaded: false,
    load: async () => {},
    synth(req) {
      return new Promise((resolve, reject) => {
        const job = { req, resolve, reject, done: false };
        if (cancelled.has(req.tag)) return resolve(null);
        jobs.push(job);
      });
    },
    cancel(tag) { cancelled.add(tag); for (const j of jobs) if (j.req.tag === tag && !j.done) { j.done = true; j.resolve(null); } },
    // Makes the oldest unfinished job: a little audio, as Supertonic gives it (Int16Array at 44.1 kHz).
    async finish(samples = 4, i = jobs.findIndex((j) => !j.done)) { const j = jobs[i]; j.done = true; j.resolve({ pcm: new Int16Array(samples).fill(1000), rate: 44100, ms: 5 }); await tick(); await tick(); },
    async fail(message, i = jobs.findIndex((j) => !j.done)) { const j = jobs[i]; j.done = true; j.reject(new Error(message)); await tick(); await tick(); },
  };
}
function setup({ ready = true, settings = { voice: 'M2', lang: 'en', speed: 1.1, steps: 6 } } = {}) {
  const engine = fakeEngine(), out = [], problems = [], logs = [];
  const sp = createSpeaker({ engine, settings: () => settings, ready: () => ready, emit: (m) => out.push(m), onProblem: (p) => problems.push(p), log: (k, d) => logs.push([k, d]), beatPhrases: ['One sec.'] });
  return { sp, engine, out, problems, logs };
}
const audio = (out, id) => out.filter((m) => m.id === id && m.pcm);
const seconds = (m) => Buffer.from(m.pcm, 'base64').length / 2 / m.rate;

// 1. Text as it's read: cues and markup out, pauses by sentence end, Devanagari read as Hindi.
{
  assert.equal(forSpeech('[happy] **Leman Russ** led the `Space Wolves`.'), 'Leman Russ led the Space Wolves.');
  assert.equal(forSpeech('- First item'), 'First item');
  assert.equal(forSpeech('   '), '');
  assert.equal(pauseAfter('Done.'), PAUSES.stop); assert.equal(pauseAfter('Really?'), PAUSES.stop); assert.equal(pauseAfter('Wow!'), PAUSES.stop);
  assert.equal(pauseAfter('"Done."'), PAUSES.stop, 'a quote after the stop');
  assert.equal(pauseAfter('Here is the list:'), PAUSES.colon);
  assert.equal(pauseAfter('1. Lion El\'Jonson – Dark Angels'), PAUSES.other, 'a list line without a stop');
  assert.ok(PAUSES.stop > PAUSES.colon && PAUSES.colon > PAUSES.other && PAUSES.other <= 0.12, 'full stops pause longest; nothing long otherwise');
  assert.equal(langFor('नमस्ते, आप कैसे हैं?', 'en'), 'hi', 'Hindi text in an English setting is read as Hindi');
  assert.equal(langFor('Hello there.', 'en'), 'en'); assert.equal(langFor('Bonjour.', 'fr'), 'fr');
  ok('cues and markup out; pauses by sentence end (none after commas, which stay inside a sentence); Hindi script read as Hindi');
}

// 2. A reply: sentences made in order, each played when ready, then the pause; end says how much was said.
{
  const { sp, engine, out } = setup();
  const r = sp.start();
  assert.deepEqual(out.at(-1), { kind: 'speech', stop: true }, 'a new reply stops whatever was playing');
  r.say('Hello, how are you today, my friend, and everyone else?'); r.say('Second one.'); r.end();
  await tick();
  assert.equal(engine.jobs.length, 1, 'one sentence at a time');
  assert.deepEqual(engine.jobs[0].req, { text: 'Hello, how are you today, my friend, and everyone else?', lang: 'en', voice: 'M2', speed: 1.1, steps: 6, tag: r.id }, 'the whole sentence, commas and all, in the picked voice and settings');
  await engine.finish(441);
  assert.equal(engine.jobs.length, 2, 'the next is made once the first is out');
  await engine.finish(441);
  const a = audio(out, r.id);
  assert.equal(a.length, 4, 'each sentence, then its pause');
  assert.ok(Math.abs(seconds(a[1]) - PAUSES.stop) < 0.001, 'a question mark: a sentence-end pause');
  assert.deepEqual(out.at(-1), { kind: 'speech', id: r.id, end: true, chars: 'Hello, how are you today, my friend, and everyone else?'.length + 'Second one.'.length + 2 });
  ok('in order, one at a time, whole sentences, pause after each, end with its length');
}

// 3. Interrupted by a new reply: no overlap, the old one's queue cancelled, its late audio never plays.
{
  const { sp, engine, out } = setup();
  const a = sp.start();
  a.say('First reply, sentence one.'); a.say('First reply, sentence two.'); await tick();
  const b = sp.start(); // a new response arrives
  assert.ok(engine.cancelled.has(a.id), 'the old reply is cancelled in the engine');
  b.say('Second reply.'); b.end(); await tick();
  await engine.finish(); // b's sentence (a's were cancelled)
  assert.equal(audio(out, a.id).length, 0, 'nothing of the stopped reply plays');
  assert.equal(audio(out, b.id).length, 2);
  assert.ok(out.some((m) => m.id === b.id && m.end));
  assert.ok(!out.some((m) => m.id === a.id && m.end), 'a stopped reply has no end of its own (the stop covers it)');
  sp.stop(); assert.deepEqual(out.at(-1), { kind: 'speech', stop: true });
  ok('a new reply stops the last: its queued sentences cancelled, nothing of it plays, no overlap');
}

// 4. Nothing malformed is sent: empty or symbol-only chunks are dropped.
{
  const { sp, engine } = setup();
  const r = sp.start();
  r.say(''); r.say('   '); r.say('**'); r.say('—'); r.say('[happy]'); r.say('Real words.'); r.end(); await tick();
  assert.equal(engine.jobs.length, 1); assert.equal(engine.jobs[0].req.text, 'Real words.');
  ok('empty, symbol-only and cue-only chunks never reach the model');
}

// 5. A failure: reported once (before any audio), the reply ends, no fallback anywhere.
{
  const { sp, engine, out, problems } = setup();
  const r = sp.start();
  r.say('One.'); r.say('Two.'); r.end(); await tick();
  await engine.fail('model files missing');
  assert.deepEqual(problems, [{ reason: 'error', message: 'model files missing' }]);
  assert.ok(out.some((m) => m.id === r.id && m.end), 'the reply ends (text stays on screen)');
  assert.equal(engine.jobs.length, 1, 'the rest isn\'t tried');
  ok('a failure is reported once; the reply ends; nothing else is tried');
}

// 6. Not installed: no voice at all (the app says why and offers the install).
{
  const { sp } = setup({ ready: false });
  assert.equal(sp.on, false); assert.equal(sp.start(), null); assert.equal(sp.preview('F1', 'x'), null);
  ok('without the model: no voice, no preview');
}

// 7. The voice picker: a preview in the voice asked for, the same words for each; settings unchanged.
{
  const { sp, engine } = setup();
  sp.preview('F3', 'This is how I sound.'); await tick();
  assert.equal(engine.jobs[0].req.voice, 'F3'); assert.equal(engine.jobs[0].req.text, 'This is how I sound.');
  await engine.finish();
  sp.preview('M5', 'This is how I sound.'); await tick();
  assert.equal(engine.jobs[1].req.voice, 'M5'); assert.equal(engine.jobs[1].req.text, engine.jobs[0].req.text, 'the same words for every voice');
  const r = sp.start(); r.say('Back to normal.'); await tick();
  assert.equal(engine.jobs.at(-1).req.voice, 'M2', 'a preview doesn\'t change the picked voice');
  ok('previews: the asked voice, the same words; the picked voice unchanged');
}

// 8. Beats: made once per voice, played only while nothing else has been said.
{
  const { sp, engine, out } = setup();
  const r = sp.start();
  assert.equal(r.beat(), true); await tick();
  assert.equal(engine.jobs[0].req.text, 'One sec.');
  await engine.finish(10);
  assert.equal(audio(out, r.id).length, 2, 'the beat and its pause');
  assert.equal(r.beat(), false, 'once per reply');
  const r2 = sp.start(); assert.equal(r2.beat(), true);
  assert.equal(engine.jobs.length, 1, 'kept: not made again for the same voice');
  ok('beats made once per voice and kept');
}
console.log('speaker (Supertonic) tests: passed');

// CLU 2 latency round 7: after the model loads ahead of time, the beats are made in the voice picked, so the first beat
// plays at once; a reply starting cancels what's left of that warm-up.
{
  const engine = fakeEngine(), logs = [];
  const sp = createSpeaker({ engine, settings: () => ({ voice: 'M1', lang: 'en', speed: 1, steps: 5 }), ready: () => true, emit: () => {}, log: (k, d) => logs.push([k, d]), beatPhrases: ['One sec.', 'On it.'] });
  sp.prewarm(); await tick(); await tick();
  assert.equal(engine.jobs[0].req.text, 'One sec.'); assert.equal(engine.jobs[0].req.tag, 'warm');
  await engine.finish(); await engine.finish();
  assert.deepEqual(engine.jobs.map((j) => j.req.text), ['One sec.', 'On it.'], 'each beat once');
  assert.ok(logs.some(([k, d]) => k === 'voice_warm' && d.beats === 2));
  // A beat now plays at once, from what was made.
  const v = sp.start(); assert.equal(v.beat(), true); assert.equal(engine.jobs.length, 2, 'no synthesis for a cached beat');
  // A reply starting during a warm-up cancels it.
  const e2 = fakeEngine(), sp2 = createSpeaker({ engine: e2, settings: () => ({ voice: 'F1', lang: 'en', speed: 1, steps: 5 }), ready: () => true, emit: () => {}, beatPhrases: ['One sec.'] });
  sp2.prewarm(); await tick(); await tick();
  sp2.start(); assert.ok(e2.cancelled.has('warm'), 'the warm-up gives way');
  ok('after loading: the beats made ahead; a reply cancels what\'s left');
}
console.log('speaker warm-up tests: passed');

