// CLU 2 latency: on a model on this computer, a few large tools used only when asked for (draw, connections, scheduling,
// pinning the avatar, skills) go out in full only when the request is about them; a short version under the same name
// loads the full one; they come last in a fixed order; elsewhere every tool goes out as before. Run: npm test
import assert from 'node:assert/strict';
import { z } from 'zod';
import { DEFERRED, DRAW_WORDS, createToolSet, drewLately, usedLately } from '../tooldefer.mjs';

const tool = (name, size = 10) => ({ name, description: 'x'.repeat(size), parameters: z.object({}), execute: async () => `${name} ran` });
const all = [tool('read_file'), tool('draw', 5000), tool('schedule_job', 900), tool('web_search'), tool('add_connection', 1300), tool('pin_avatar', 700), tool('install_skill', 600), tool('save_skill', 600)];
let guarded = 0;
const set = createToolSet(all, { guard: (fn) => (...a) => { guarded++; return fn(...a); } });
const names = () => set.tools.map((t) => t.name);
const isFull = (n) => all.includes(set.tools.find((t) => t.name === n));

// Before any request, and off this computer: every tool, in its own order, all in full.
assert.deepEqual(set.tools, all);
assert.deepEqual(set.set({ words: 'hello', local: false }).short, []);
assert.deepEqual(set.tools, all, 'a model elsewhere gets the same tools as before');

// On this computer, a request about none of them: each deferred tool short, last, in a fixed order.
const r = set.set({ words: 'rename my report file', local: true });
assert.deepEqual(r.full, []);
assert.deepEqual(names(), ['read_file', 'web_search', 'add_connection', 'schedule_job', 'pin_avatar', 'install_skill', 'save_skill', 'draw']);
const chars = (ts) => JSON.stringify(ts.map((t) => t.rawInputSchema ?? t.description)).length;
assert.ok(chars(set.tools) < 3000, 'short forms are small');
// The model calls a short one: the full one is there for the next step.
const shortDraw = set.tools.at(-1);
assert.match(await shortDraw.execute({ what: 'a timeline of the week' }), /full draw tool is ready/);
assert.ok(isFull('draw')); assert.deepEqual(set.loaded, ['draw']); assert.equal(guarded, 1, 'through the characters\' guard');
assert.ok(!isFull('schedule_job'), 'only the one called');

// Asked for by what it does, or used lately: in full from the start.
assert.deepEqual(set.set({ words: 'Draw me a diagram of the water cycle', local: true }).full, ['draw']);
assert.deepEqual(set.set({ words: 'Every morning at 8, schedule a job to check the news', local: true }).full, ['schedule_job']);
assert.deepEqual(set.set({ words: 'Connect my Notion account', local: true }).full, ['add_connection']);
assert.deepEqual(set.set({ words: 'pin yourself to the corner', local: true }).full, ['pin_avatar']);
assert.deepEqual(set.set({ words: 'save that as a skill', local: true }).full, ['install_skill', 'save_skill']);
for (const w of ['make a chart of my spending', 'show me how a turbine works', 'a timeline of WW2', 'plot y = x^2', 'map of Japan']) assert.ok(DRAW_WORDS.test(w), w);
for (const w of ['hi', 'what is the capital of Japan', 'fix the bug in calc.js', 'remind me at 5pm']) assert.ok(!DEFERRED.some((d) => d.words.test(w)), w);
const drew = [{ role: 'user', content: 'and the moon?' }, { role: 'assistant', content: [{ type: 'tool_call', name: 'draw', args: {} }] }, { role: 'user', content: 'make it bigger' }];
assert.ok(drewLately(drew)); assert.ok(!usedLately(drew, DEFERRED[0]));
assert.deepEqual(set.set({ words: 'make it bigger', messages: drew, local: true }).full, ['draw'], 'a follow-up to a drawing');
console.log('  ok large tools used only when asked for go out in full only then on this computer; short forms load them; elsewhere as before');
console.log('tooldefer tests: passed');
