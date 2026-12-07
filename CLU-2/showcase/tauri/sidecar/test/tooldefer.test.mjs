// CLU 2 latency: on a model on this computer, draw's long definition goes out only when a drawing is wanted; a short
// draw under the same name loads it; elsewhere every tool goes out as before. Run: npm test
import assert from 'node:assert/strict';
import { z } from 'zod';
import { DRAW_WORDS, createToolSet, drewLately } from '../tooldefer.mjs';

const tool = (name, size = 10) => ({ name, description: 'x'.repeat(size), parameters: z.object({}), execute: async () => `${name} ran` });
const all = [tool('read_file'), tool('draw', 5000), tool('web_search')];
let guarded = 0;
const set = createToolSet(all, { guard: (fn) => (...a) => { guarded++; return fn(...a); } });
const names = () => set.tools.map((t) => t.name);

// Before any request, and off this computer: every tool, in its own order, the full draw.
assert.deepEqual(names(), ['read_file', 'draw', 'web_search']);
assert.equal(set.set({ words: 'hello', local: false }), 'full');
assert.deepEqual(set.tools, all, 'a model elsewhere gets the same tools as before');

// On this computer, nothing about drawing: the short draw, last.
assert.equal(set.set({ words: 'rename my report file', local: true }), 'short');
assert.deepEqual(names(), ['read_file', 'web_search', 'draw']);
const short = set.tools.at(-1);
assert.ok(short !== all[1] && JSON.stringify(short.rawInputSchema).length < 300, 'short');
// The model calls it: the full one is there for the next step (the agent reads the list again every step).
assert.match(await short.execute({ what: 'a timeline of the week' }), /full draw tool is ready/);
assert.equal(set.tools.at(-1), all[1]); assert.equal(set.loaded, true); assert.equal(guarded, 1, 'through the characters\' guard');

// A drawing asked for, or drawn lately: the full draw from the start.
assert.equal(set.set({ words: 'Draw me a diagram of the water cycle', local: true }), 'full');
assert.equal(set.tools.at(-1), all[1]);
for (const w of ['make a chart of my spending', 'show me how a turbine works', 'a timeline of WW2', 'plot y = x^2', 'map of Japan']) assert.ok(DRAW_WORDS.test(w), w);
for (const w of ['hi', 'what is the capital of Japan', 'fix the bug in calc.js', 'remind me at 5pm']) assert.ok(!DRAW_WORDS.test(w), w);
const drew = [{ role: 'user', content: 'and the moon?' }, { role: 'assistant', content: [{ type: 'tool_call', name: 'draw', args: {} }] }, { role: 'user', content: 'make it bigger' }];
assert.ok(drewLately(drew));
assert.equal(set.set({ words: 'make it bigger', messages: drew, local: true }), 'full', 'a follow-up to a drawing');
assert.ok(!drewLately([{ role: 'user', content: 'hello' }]));
console.log('  ok draw\'s long definition only when a drawing is wanted on this computer; the short one loads it; elsewhere as before');
console.log('tooldefer tests: passed');
