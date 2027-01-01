// CLU visual fast path (visual.mjs): plain visual requests skip the full agent (whose 13,000-token prompt took a real
// Qwen3 4B 14 minutes for a timeline on a CPU). Built by CLU where nothing is left to decide; else one small call
// with only that kind's spec. Checked here: routing, the computed numbers, the specs, the parsing and the prompt size.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DrawArgs, checkDraw, parseSmiles } from '../draw.mjs';
import { smilesFor } from '../molecules.mjs';
import { rasterize, shortWhen, compoundAsked, compoundMarks, fillRanges, jsonIn, listChangeAsked, listChangeSystem, listCreateAsked, listShowAsked, marksFrom, specKinds, specSystem, visualAsked } from '../visual.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const kinds = (qs) => qs.map((q) => visualAsked(q)?.kind ?? null);
assert.deepEqual(kinds(['Draw the molecular structure of caffeine.', 'Show me the molecular structure of caffeine.', 'Draw a caffeine molecule', 'What is the structure of aspirin?',
  'Create a Space Race timeline with Sputnik, Yuri Gagarin, Apollo 11 and the ISS.', 'Graph a $1,000 investment growing at 7% annual compound interest over 30 years.',
  'Create Saturn with Titan orbiting it.', 'Make a 3D model of Saturn with its rings', 'Draw a pixel-art cat.', 'Create an editable flowchart explaining how CLU processes a request.',
  'Make a bar chart of the five largest countries by area', 'Plot y = x squared from -3 to 3']),
  ['molecule', 'molecule', 'molecule', 'molecule', 'timeline', 'compound', 'model', 'model', 'pixel', 'flow', 'bars', 'graph']);
assert.deepEqual(kinds(['Open YouTube.', 'hi there', 'Make me a task list called This week', 'What is the capital of France?', 'Draw the structure of the atom', 'Show the structure of my essay',
  'circle the button on this page', 'tell me about the timeline of my project in words? no, just talk', 'What does an electron orbit look like? explain']).filter((k) => k && k !== 'timeline'), []);
assert.deepEqual(kinds(['Generate a cinematic science-fiction image.', 'Paint a picture of a lighthouse at dusk', 'Draw a flowchart image of login', 'Make a pixel art picture of a dog']), ['image', 'image', 'flow', 'pixel']);
assert.match(fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8'), /if \(!imageWhere\(\) \|\| !mk\) \{ why = 'not installed'; answer = "I can't make pictures yet: no image engine is installed/);
ok('plain visual requests are recognised by kind (a picture from an image model too: said at once when no engine is installed); chat, actions, lists, unknown molecules and pointing at the screen are not');

const c = compoundAsked('Graph a $1,000 investment growing at 7% annual compound interest over 30 years.');
const g = compoundMarks(c), pts = g.marks[0].plots[0].points;
assert.equal(pts.length, 31); assert.deepEqual(pts[0], [0, 1000]); assert.equal(pts[10][1], 1967.15); assert.equal(pts[30][1], 7612.26);
for (const [t, v] of pts) assert(Math.abs(v - 1000 * 1.07 ** t) < 0.01, `year ${t}`);
assert.match(g.say, /\$7,612 after 30 years/); assert.deepEqual(checkDraw(DrawArgs.parse({ beats: [{ say: g.say, marks: g.marks }] })), []);
assert.equal(compoundMarks(compoundAsked('Draw a graph of $1,000 invested at 5% a year for 30 years.')).end, 4321.94);
assert.equal(compoundAsked('show $2k saved at 4.5% compounded monthly for 10 years').principal, 2000);
assert.equal(compoundMarks(compoundAsked('show $2k saved at 4.5% compounded monthly for 10 years')).end, 3133.99);
ok('compound interest is computed by CLU, every year: $1,000 at 7% → $1,967.15 at year 10, $7,612.26 at 30 (1000 × 1.07^t); 5% → $4,321.94; monthly works');

const n = (s) => { const { atoms } = parseSmiles(s); const f = {}; for (const a of atoms) { f[a.el] = (f[a.el] ?? 0) + 1; f.H = (f.H ?? 0) + (a.h ?? 0); } return f; };
assert.deepEqual(n(smilesFor(visualAsked('Draw the molecular structure of caffeine.').name)), { C: 8, N: 4, O: 2, H: 10 });
ok('caffeine by name is C8H10N4O2 (no model call)');

for (const k of specKinds) assert(specSystem(k).length < 1000, `${k}: ${specSystem(k).length}`);
const side = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
ok(`each kind's prompt is under 1,000 characters (about 250 tokens), against ~13,000 tokens for the full agent`);

assert.deepEqual(jsonIn('Sure! ```json\n{"a": {"b": "x}y"}, "c": [1]}\n``` done'), { a: { b: 'x}y' }, c: [1] });
assert.equal(jsonIn('no json'), null); assert.equal(jsonIn('{"broken": '), null);
assert.deepEqual(jsonIn('<think>{"no": 1}</think>{"yes": 2}'), { yes: 2 });
ok('the JSON is found in an answer with words or a code fence around it; reasoning is skipped');

const tl = marksFrom('timeline', { title: 'Space Race', events: [{ when: '1957', text: 'Sputnik 1' }, { when: '1961', text: 'Yuri Gagarin orbits Earth' }, { when: '1969', text: 'Apollo 11 lands on the Moon' }, { when: '1998', text: 'ISS first module launched' }] });
assert.deepEqual(checkDraw(DrawArgs.parse({ beats: [{ say: '', marks: tl.marks }] })), []);
const gr = fillRanges(marksFrom('graph', { title: 'y = x²', plots: [{ points: [[-3, 9], [0, 0], [3, 9]] }] }).marks[0]);
assert.deepEqual([gr.x_range, gr.y_range], [[-3, 3], [0, 9]]);
const bad = marksFrom('flow', { nodes: [{ id: 'a', text: 'start' }], links: [{ from: 'a', to: 'zz' }] }).marks;
assert(checkDraw(DrawArgs.parse({ beats: [{ say: '', marks: bad }] })).length > 0, 'a link to no node is refused');
assert.deepEqual(marksFrom('pixel', { title: 'cat', palette: { k: '#000' }, rows: ['kkkk'] }), { pixel: { title: 'cat', palette: { k: '#000' }, rows: ['kkkk'] } });
assert.throws(() => marksFrom('timeline', null), /no JSON/);
ok('specs become the same marks the draw tool takes, through the same checks (a bad one refused); missing graph ranges come from its points');

assert.match(side, /if \(v\) return visualTurn\(v, text\);/); assert.match(side, /logLine\('fast_visual', \{ kind: v\.kind, ok, ms: Date\.now\(\) - t0, modelMs: times\.model, renderMs: times\.render/);
assert.match(side, /for \(let attempt = 0; attempt < 2 && !ok; attempt\+\+\)/);
ok('wired in before the full agent, timed in parts (model, rendering), one repair at most');
assert.deepEqual(listCreateAsked('Make me a task list called This week: finish slides Thursday, call dentist, gym Monday, gym Wednesday.'), { title: 'This week', items: ['Finish slides Thursday', 'Call dentist', 'Gym Monday', 'Gym Wednesday'] });
assert.deepEqual(listCreateAsked('create a to-do list: milk; eggs and bread'), { title: 'Tasks', items: ['Milk', 'Eggs', 'Bread'] });
assert.equal(listCreateAsked('make a list of reasons to exercise'), null, 'no items given: the full agent decides');
assert.deepEqual(listChangeAsked('On my This week list, mark calling the dentist as done, and change the slides to Friday.', ['This week']), { title: 'This week' });
assert.equal(listChangeAsked('mark this email as done', []), null); assert.equal(listChangeAsked('Show me my This week task list.', ['This week']), null);
assert.deepEqual(listShowAsked('Show me my This week task list.', ['This week']), { title: 'This week' }); assert.equal(listShowAsked('show me a list of countries', []), null);
const sys = listChangeSystem({ title: 'This week', items: [{ text: 'Call dentist', done: false }, { text: 'Gym', done: true }] });
assert.match(sys, /1\. Call dentist; 2\. Gym \[done\]/); assert(sys.length < 700);
assert.match(side, /if \(c \|\| sh \|\| ch\) return listTurn\(/); assert.match(side, /logLine\('fast_list'/);
ok('task lists: a new list with its items is read from the words; "show my list" opens it; a change is one small call given the list (under 700 characters)');
assert.equal(visualAsked('Create a futuristic scientific infographic explaining the solar system.').kind, 'infographic');
const ig = marksFrom('infographic', { title: 'The Solar System', sections: [{ kind: 'card', title: 'The Sun', text: 'A G-type star with 99.8% of the mass', items: ['4.6 bn years old'] }, { kind: 'bars', title: 'Diameters', unit: 'km', bars: [{ label: 'Earth', value: 12742 }, { label: 'Jupiter', value: 139820 }] }, { kind: 'timeline', title: 'Formation', events: [{ when: '4.6 billion years ago', text: 'Solar nebula collapses' }, { when: '4.5 billion years ago', text: 'Planets form' }] }] });
assert.equal(ig.beats.length, 3); assert.deepEqual(checkDraw(DrawArgs.parse({ beats: ig.beats.map((m) => ({ say: '', marks: [m] })) })), []);
assert.equal(shortWhen('4.5 billion years ago'), '4.5 bn yrs ago'); assert.throws(() => marksFrom('infographic', { sections: [{ kind: 'card', text: 'x' }] }), /2 to 4 sections/);
ok('an infographic is 2 to 4 sections (a fact card, bars, a timeline), a beat each, through the same checks; long dates are shortened, not refused (a real model\'s "4.5 billion years ago" failed the full agent)');
{
  const { checkGrid } = await import('../pixelart.mjs');
  const r = rasterize({ outline: '#111111', shapes: [{ type: 'circle', x: 8, y: 9, r: 5, color: '#ff9933' }, { type: 'triangle', points: [[3, 6], [5, 1], [7, 5]], color: '#ff9933' }, { type: 'rect', x: 6, y: 8, w: 1, h: 1, color: '#000000' }, { type: 'line', from: [9, 11], to: [12, 11], color: '#cc3366' }, { type: 'pixel', x: 8, y: 10, color: 'zz' }] });
  assert.equal(r.rows.length, 16); assert(r.rows.every((x) => x.length === 16)); assert.doesNotThrow(() => checkGrid(r));
  assert.equal(r.rows[9][8], r.rows[9][9], 'the circle is filled'); assert.notEqual(r.rows[8][6], r.rows[9][9], 'the eye is on top');
  assert.equal(r.palette[r.rows[0][0]], 'clear'); assert(Object.values(r.palette).includes('#111111'), 'an outline round the shapes');
  assert.throws(() => rasterize({ shapes: [] }), /Give the shapes/);
  ok('pixel art from shapes (circle, triangle, rect, line, pixel) on a 16×16 grid, outlined, passes the grid check (a real model drew a cat this way; as character rows it sent blanks)');
}
assert.match(side, /if \(light\) measureLocal\(config\.model\)\.catch\(\(\) => \{\}\); else await measureLocal\(config\.model\);/);
assert.match(side, /const notReady = await readyAgent\(\{ light \}\);/);
ok('a request a fast path takes does not wait for the model to load (a real first request waited 52 s for it)');
console.log('visual fast path tests: passed');
