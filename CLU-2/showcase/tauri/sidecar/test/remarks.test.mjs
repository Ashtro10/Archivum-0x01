// CLU overhaul: remarks while working (remarks.mjs): context by kind, varied, never the user's words back, only for
// real events and within the Frequency's cap, humour off/subtle/normal, nothing for quick exchanges, and wired so the
// speaker drops one the answer overtakes and nothing waits on them. Run: npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRemarks, kindOf, settingsOf, toolKind } from '../remarks.mjs';

const ok = (m) => console.log(`  ok ${m}`);
assert.deepEqual(settingsOf({}), { on: true, spoken: true, frequency: 'balanced', humour: 'subtle' });
assert.deepEqual(settingsOf({ frequency: 'loud', humour: 'wild', on: 0 }), { on: true, spoken: true, frequency: 'balanced', humour: 'subtle' });
ok('defaults: on, spoken, balanced, subtle humour; unknown values fall back');

const kinds = { 'Give me a burger recipe': 'cook', 'Draw the chemical structure of ozone': 'molecule', 'search the latest news on fusion': 'research',
  'fix this bug in my python script': 'debug', 'write a function to sort a list': 'code', 'make a bar chart of sales': 'chart', 'what is on my screen': 'screen',
  'explain why the sky is blue': 'reason', 'hello': 'general' };
for (const [t, k] of Object.entries(kinds)) assert.equal(kindOf(t), k, t);
assert.deepEqual(['web_search', 'edit_file', 'draw', 'take_screenshot', 'send_agent', 'remember_commitment'].map(toolKind), ['research', 'code', 'draw', 'screen', 'agents', null]);
ok('the kind of task from its words, and of each tool');

// Context, variety, no echo.
let n = 0; const seq = [0.9, 0.1, 0.5, 0.3, 0.7, 0.2, 0.6, 0.4, 0.8, 0.05];
const rand = () => seq[n++ % seq.length];
const R = createRemarks({ settings: () => ({ humour: 'off' }), rand, recent: [] });
const cook = R.begin('Give me a burger recipe').opening();
assert.match(cook, /good|worth eating|worthy/i, cook);
assert(!/burger|recipe/i.test(cook), 'never the user\'s words back');
assert.match(R.begin('Draw the chemical structure of ozone').opening(), /molecule|structure/);
const opens = Array.from({ length: 6 }, () => R.begin('search the latest on fusion').opening());
assert.equal(new Set(opens.slice(0, 3)).size, 3, `varied: ${opens.slice(0, 3)}`);
ok('remarks fit the task (dinner, a molecule, research), vary, and never restate the question');

// Only real events, within the cap; balanced: one tool kind; nothing for quick or general requests.
const r = createRemarks({ settings: () => ({ humour: 'off' }), rand: () => 0.4, recent: [] }).begin('research fusion power');
assert.ok(r.opening());
assert.ok(r.tool('web_search'));
assert.equal(r.tool('web_fetch'), null, 'once per kind');
assert.equal(r.tool('read_file'), null, 'balanced: one tool kind, and the cap of 2');
assert.equal(r.waiting(), null, 'cap reached');
assert.equal(createRemarks().begin('hello there').opening(), null, 'a plain chat line: no opening remark');
assert.equal(createRemarks().begin('research it', { quick: true }).opening(), null, 'a quick exchange: none');
assert.equal(createRemarks({ settings: () => ({ on: false }) }).begin('research it').opening(), null, 'off: none');
const min = createRemarks({ settings: () => ({ frequency: 'minimal' }) }).begin('research fusion');
assert.equal(min.opening(), null); assert.equal(min.tool('web_search'), null); assert.ok(min.waiting()); assert.equal(min.waitMs, 15_000);
const exp = createRemarks({ settings: () => ({ frequency: 'expressive', humour: 'off' }), rand: () => 0.3, recent: [] }).begin('hello, how are you today my friend');
assert.ok(exp.opening(), 'expressive: an opening even for a general request');
ok('only for real events, once per kind, within the cap; minimal waits, expressive says a little more; none for quick ones');

// Humour: off never dry; normal sometimes.
const dryLines = /contain my excitement|Leave it with me|Already on it|has opinions|so you do not have to|Patience|Still here/;
const off = createRemarks({ settings: () => ({ humour: 'off' }), rand: () => 0.01, recent: [] });
for (let i = 0; i < 20; i++) assert(!dryLines.test(off.begin('research x').opening() ?? ''), 'off: no humour lines');
const normal = createRemarks({ settings: () => ({ humour: 'normal' }), rand: () => 0.01, recent: [] });
assert.match(normal.begin('research x').opening(), dryLines, 'normal: dry lines appear');
ok('humour: off never, subtle and normal occasionally, dry rather than cheerful');

// Wiring: no model call, never once the answer has started, the old beats when off, cleared at the end.
const side = readFileSync(fileURLToPath(new URL('../sidekick.mjs', import.meta.url)), 'utf8');
const wire = side.slice(side.indexOf('const rmk = remarker.begin('), side.indexOf('const remarkWait'));
assert(!/oneShot|agent\.prompt|enqueue|fetch\(/.test(wire), 'no model call');
assert.match(wire, /if \(!line \|\| answerShown\) return false;/, 'never once the answer is shown');
assert.match(side, /answerShown = true;\n      ui\(\{ kind: 'agent', e: \{ type: 'text', text \} \}\);/);
assert.match(side, /if \(remarksOn\(\)\) remarkNow\(rmk\.tool\(e\.name\)\);[^\n]*\n\s+else if \(SLOW_TOOLS\.has\(e\.name\)\) voice\?\.beat\(\);/, 'off: the old beats');
assert.match(side, /clearTimeout\(remarkOpen\); clearTimeout\(remarkWait\);/);
const speak = readFileSync(fileURLToPath(new URL('../speaker.mjs', import.meta.url)), 'utf8');
assert.match(speak, /remark\(phrase\) \{\n\s+if \(done \|\| queued \|\| heard \|\| !phrase\) return false;/, 'the speaker drops a remark once the answer is queued or heard');
ok('wired without a model call; dropped once the answer starts; the old beats when off; timers cleared');
console.log('remarks (overhaul) tests: passed');
