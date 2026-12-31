// CLU: molecules by name (molecules.mjs, draw.mjs): every known structure parses and has its standard formula;
// "caffeine" alone draws caffeine (C8H10N4O2), and a wrong structure sent with a known name is replaced. Run: npm test
import assert from 'node:assert/strict';
import { DrawArgs, checkDraw, parseSmiles } from '../draw.mjs';
import { MOLECULES, smilesFor } from '../molecules.mjs';
import { DRAW_WORDS } from '../tooldefer.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const formula = (smiles) => { const { atoms } = parseSmiles(smiles); const n = {}; for (const a of atoms) { n[a.el] = (n[a.el] ?? 0) + 1; n.H = (n.H ?? 0) + (a.h ?? 0); } return n; };
const want = { caffeine: { C: 8, H: 10, N: 4, O: 2 }, water: { O: 1, H: 2 }, 'carbon dioxide': { C: 1, O: 2, H: 0 }, ethanol: { C: 2, H: 6, O: 1 }, glucose: { C: 6, H: 12, O: 6 },
  aspirin: { C: 9, H: 8, O: 4 }, benzene: { C: 6, H: 6 }, paracetamol: { C: 8, H: 9, N: 1, O: 2 }, ibuprofen: { C: 13, H: 18, O: 2 }, nicotine: { C: 10, H: 14, N: 2 },
  dopamine: { C: 8, H: 11, N: 1, O: 2 }, serotonin: { C: 10, H: 12, N: 2, O: 1 }, adrenaline: { C: 9, H: 13, N: 1, O: 3 }, theobromine: { C: 7, H: 8, N: 4, O: 2 },
  'citric acid': { C: 6, H: 8, O: 7 }, vanillin: { C: 8, H: 8, O: 3 }, urea: { C: 1, H: 4, N: 2, O: 1 }, acetone: { C: 3, H: 6, O: 1 }, methane: { C: 1, H: 4 }, ammonia: { N: 1, H: 3 } };
for (const [name, s] of Object.entries(MOLECULES)) assert.doesNotThrow(() => parseSmiles(s), name);
for (const [name, f] of Object.entries(want)) { const got = formula(MOLECULES[name]); for (const [el, n] of Object.entries(f)) assert.equal(got[el] ?? 0, n, `${name}: ${el}`); }
ok(`all ${Object.keys(MOLECULES).length} known structures parse; ${Object.keys(want).length} checked against their standard formulas (caffeine C8H10N4O2)`);

assert.equal(smilesFor('Caffeine'), MOLECULES.caffeine); assert.equal(smilesFor('caffeine molecule'), MOLECULES.caffeine);
assert.equal(smilesFor('acetaminophen'), MOLECULES.paracetamol); assert.equal(smilesFor('unobtainium'), null);
const by = (mark) => DrawArgs.parse({ beats: [{ say: 'This is it.', marks: [mark] }] }).beats[0].marks[0];
assert.equal(by({ kind: 'molecule', label: 'caffeine' }).smiles, MOLECULES.caffeine, 'the name alone');
assert.equal(by({ kind: 'molecule', label: 'caffeine', smiles: 'CN1C=NC2=C1C(=O)N(C)C' }).smiles, MOLECULES.caffeine, 'a wrong structure for a known name is replaced');
assert.equal(by({ kind: 'molecule', label: 'my compound', smiles: 'CCN' }).smiles, 'CCN', 'an unknown name keeps its structure');
assert.deepEqual(checkDraw({ beats: [{ say: 'Caffeine.', marks: [by({ kind: 'molecule', label: 'caffeine' })] }] }).filter((p) => /molecule|smiles/i.test(p)), [], 'passes the draw checks');
ok('a molecule can be named ("caffeine"): its known structure is drawn, a wrong one for a known name replaced, an unknown name keeps its own');

for (const q of ['show me the molecular structure of caffeine', 'make a 3D model of Saturn with Titan orbiting it', 'animate the moon going round the earth', 'make me a weekly plan', 'start a to-do list', 'a task list for this week']) assert.match(q, DRAW_WORDS, q);
ok('molecules, 3D models, orbits, animation and planning lists offer the full draw tool to a local model');
console.log('molecules tests: passed');

// CLU Stage 8 (a real Qwen3 4B): a broken SMILES with the name in text, a label with no place beside it, and a wait.
{
  const { DrawArgs, checkDraw } = await import('../draw.mjs');
  const a = DrawArgs.parse({ target: 'screen', beats: [{ say: 'Here is the molecular structure of caffeine.', wait: 'click', marks: [{ kind: 'molecule', smiles: 'C.C.C.NC(C.O)C.O', text: 'Caffeine' }, { kind: 'label', text: 'Structure of Caffeine' }] }] });
  const m = a.beats[0].marks;
  assert.equal(m.length, 1); assert.equal(m[0].smiles, 'CN1C=NC2=C1C(=O)N(C)C(=O)N2C'); assert.equal(m[0].title, 'Structure of Caffeine');
  assert.equal(a.beats[0].wait, undefined); assert.deepEqual(checkDraw(a), []);
  console.log('  ok the name in text puts the known structure in; a label with no place becomes the card\'s title; the drawing goes through');
}
