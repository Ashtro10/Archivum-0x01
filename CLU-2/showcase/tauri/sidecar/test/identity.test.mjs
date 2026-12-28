// CLU overhaul (latency): who it is, answered with no model call (identity.mjs). Only the whole question counts;
// anything else, even close wording, still goes to the model. Each character answers as itself. Run: npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { identityAnswer, identityAsked } from '../identity.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const yes = { name: ["What's your name?", 'whats your name', 'Hey CLU, what is your name?', 'what are you called', 'What should I call you?', 'tell me your name please', 'Do you have a name?', "what's your name again"],
  who: ['Who are you?', 'who am I talking to', 'What are you?', 'Introduce yourself'],
  maker: ['Who made you?', 'who created you', 'Who is your creator?', 'who built you btw'] };
for (const [k, list] of Object.entries(yes)) for (const t of list) assert.equal(identityAsked(t), k, t);
for (const t of ['who are you to judge me?', "what's your name for this file?", 'what is your name in French', 'who made you angry', 'tell me about the person who made you',
  'what are you doing', 'who are you going to vote for', 'name the capital of France', '', 'remember my name is Ash', 'who are your friends'])
  assert.equal(identityAsked(t), null, t);
ok('only the whole question about its name, what it is or who made it; close wording still goes to the model');

assert.equal(identityAnswer('name', { name: 'CLU' }), "I'm CLU.");
assert.match(identityAnswer('who', { name: 'CLU', userName: 'Ash' }), /^I'm CLU, your AI companion, Ash\./);
assert.equal(identityAnswer('maker', {}), 'Ashtro made me.');
assert.equal(identityAnswer('name', { character: 'malvex' }), 'MALVEX. Remember it.');
assert.equal(identityAnswer('name', { character: 'isha' }), "I'm ISHA.");
ok('each character answers as itself; nothing invented');

const side = readFileSync(fileURLToPath(new URL('../sidekick.mjs', import.meta.url)), 'utf8');
assert.match(side, /identityAsked\(turnWords\) : null; if \(k\) return identityTurn\(k, text\); \}/);
const turn = side.slice(side.indexOf('function identityTurn('), side.indexOf('async function diaryTurn('));
assert(!/oneShot|agent\.prompt|enqueue|chatTurn/.test(turn), 'no model call');
assert.match(turn, /session\.messages\.push\(/, 'kept in the conversation for follow-ups');
ok('wired before any model call; the exchange stays in the conversation');
console.log('identity (overhaul) tests: passed');

// CLU overhaul (stage 9): what is shown but never said: citation markers, bracketed notes about tools and agents,
// asides about the work, and a URL's leftover "at". Voice cues, short placeholders and ordinary words stay.
{
  const { speakable } = await import('../speech.mjs');
  const said = (t) => speakable(t);
  assert.equal(said('[Scout is researching the launch date] Prime launched in 2022 [1].'), 'Prime launched in 2022.');
  assert.equal(said('It rose 40% [1, 3] according to Reuters.'), 'It rose 40% according to Reuters.');
  assert.equal(said('Sales doubled [^4] in 2023 【2】.'), 'Sales doubled in 2023.');
  assert.equal(said('(Searching the web for sources…) The answer is 42.'), 'The answer is 42.');
  assert.equal(said('Ozone is bent (see [2]).'), 'Ozone is bent.');
  assert.equal(said('I checked (via reuters.com) and it holds.'), 'I checked and it holds.');
  assert.equal(said('Read more at https://example.com/a.'), 'Read more.');
  assert.equal(said('[Tool: web_search]'), '');
  assert.equal(said('[happy] Great news!'), '[happy] Great news!');
  assert.equal(said('Use [name] here.'), 'Use name here.');
  assert.equal(said('The tools you need are a hammer and nails.'), 'The tools you need are a hammer and nails.');
  assert.equal(said('[serious] Your meeting is at 3 (in an hour).'), '[serious] Your meeting is at 3 (in an hour).');
  console.log('  ok speech: no citations, tool or agent notes, asides or URLs; cues and real words kept');
}

// CLU overhaul (stages 10-12): the appearance setting: CLU original or neural, MALVEX neural or classic; only known
// values saved; sent to the overlay at start and on change; the overlay maps it to the renderers (neural-orb.js).
{
  const sideSrc = readFileSync(fileURLToPath(new URL('../sidekick.mjs', import.meta.url)), 'utf8');
  assert.match(sideSrc, /appearance: \{ clu: 'original', malvex: 'neural', isha: 'face' \},/, 'CLU original and MALVEX neural by default');
  assert.match(sideSrc, /\(who === 'clu' && \['original', 'neural'\]\.includes\(v\)\) \|\| \(who === 'malvex' && \['neural', 'classic'\]\.includes\(v\)\)/);
  assert.match(sideSrc, /ui\(\{ kind: 'appearance', \.\.\.appearanceNow\(\) \}\);\n    ui\(\{ kind: 'look', look: persona\(\) \}\);/, 'sent before the look at start');
  const orb = readFileSync(fileURLToPath(new URL('../../../roamies/neural-orb.js', import.meta.url)), 'utf8');
  assert.match(orb, /R\.ART\.clu = clu === 'neural' \? 'cluneural' : 'cluhead'/);
  const kit = readFileSync(fileURLToPath(new URL('../../../roamies/10-dither.js', import.meta.url)), 'utf8');
  assert.match(kit, /l === 'cluneural' \? Roamie\.cluNeural : l === 'malvexneural' \? Roamie\.malvexNeural/);
  const page = readFileSync(fileURLToPath(new URL('../../../desktop.html', import.meta.url)), 'utf8');
  assert.match(page, /clu-avatar\.js"><\/script>\r?\n<script src="roamies\/neural-orb\.js">/, 'loaded with the original face, before the kit');
  console.log('  ok appearance: CLU original or neural, MALVEX neural or classic; saved; sent at start; drawn by neural-orb.js');
}

// ISHA's face from the owner's references (tools/isha-from-reference.py → roamies/isha-face-data.js): the portrait's
// grid and the chart's 30 expressions; loaded before the renderer.
{
  const html = readFileSync(fileURLToPath(new URL('../../../desktop.html', import.meta.url)), 'utf8');
  assert.match(html, /isha-face-data\.js"><\/script>\r?\n<script src="roamies\/isha-face\.js">/);
  const data = readFileSync(fileURLToPath(new URL('../../../roamies/isha-face-data.js', import.meta.url)), 'utf8');
  const d = JSON.parse(data.slice(data.indexOf('{'), data.lastIndexOf('}') + 1));
  assert.equal(d.G, 160);
  assert.equal(d.names.length, 30);
  assert.deepEqual(d.names.slice(0, 6), ['neutral', 'smile', 'playful', 'serious', 'angry', 'sad']);
  assert.equal(Object.keys(d.deltas).length, 29, 'every expression but neutral has its change');
  assert.equal(Buffer.from(d.base, 'base64').length, 160 * 160);
  console.log('  ok ISHA: the portrait\'s 160 x 160 grid and the chart\'s 30 expressions, loaded before the renderer');
}

// CLU performance overhaul: the time and the date from the computer's clock, the plain question only.
{
  const { identityAsked: asked, identityAnswer: answer } = await import('../identity.mjs');
  for (const q of ['What time is it?', "what's the time", 'Hey CLU, what time is it?']) assert.equal(asked(q), 'time', q);
  for (const q of ['What is the date today?', 'what day is it', "What's today?"]) assert.equal(asked(q), 'date', q);
  for (const q of ['what time is it in Tokyo?', "what's the date of the election?", 'what day is my meeting?', 'what time does the shop close?', 'What is the time zone here?']) assert.equal(asked(q), null, q);
  const now = new Date(2026, 11, 27, 17, 5);
  assert.equal(answer('time', { now, locale: 'en-GB' }), "It's 17:05.");
  assert.equal(answer('date', { now, locale: 'en-GB' }), "It's Sunday, 27 December 2026.");
  assert.equal(answer('time', { now, locale: 'en-GB', character: 'malvex' }), "It's 17:05.", 'every character tells the time');
  console.log('  ok the time and the date are answered from the clock; questions about other times go to the model');
}

// CLU round 3: the name at the end, "ur", "your name?", greetings and thanks, all without a model call; and the
// near misses still go to the model.
{
  const { identityAsked: asked, identityAnswer: answer } = await import('../identity.mjs');
  const want = { 'What is your name, CLU?': 'name', 'whats ur name': 'name', 'Your name?': 'name', 'Who are you, CLU?': 'who', 'what is your name clue': 'name',
    'Hello.': 'greet', 'Hi CLU': 'greet', 'hey there': 'greet', 'Good evening, CLU': 'greet', 'Thank you.': 'thanks', 'Thanks so much': 'thanks', 'Cheers': 'thanks' };
  for (const [q, k] of Object.entries(want)) assert.equal(asked(q), k, q);
  for (const q of ['hello, can you check my email?', 'thanks, now do the next one', 'Hi, what is the weather?', 'Thank you for nothing', 'How are you?', 'Hello world program in python', 'r u there'])
    assert.equal(asked(q), null, q);
  assert.equal(answer('greet', { character: 'clu', userName: 'Ash', pick: 0 }), 'Hello, Ash. What can I do for you?');
  assert.equal(answer('greet', { character: 'malvex', pick: 0 }), 'What do you want?');
  assert.equal(answer('thanks', { character: 'isha', pick: 0 }), 'Anytime!');
  assert.equal(answer('greet', { character: 'clu', pick: 1 }), "Hi. I'm here.", 'no name: no stray comma');
  console.log('  ok round 3: the name at the end, "ur", greetings and thanks answered without a model; near misses go on');
  const side = readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
  assert.match(side, /const k = identityAsked\(String\(text\)\);\s*if \(k\) \{ identityTurn\(k, text, \{ aside: true \}\); return running; \}/, 'answered beside a running request, not queued behind it');
  assert.match(side, /tagWait\('reading', 'your request'\)/); assert.match(side, /tagRetry\(RETRY_REASON\[e\.reason\]/);
  console.log('  ok round 3: not queued behind a running request; reading and retrying shown beside the avatar');
}
