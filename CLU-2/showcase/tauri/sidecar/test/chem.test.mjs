// CLU: molecules checked by RDKit (chem.mjs, @rdkit/rdkit BSD-3-Clause): every named structure valid with its
// standard formula; caffeine identical to PubChem's by RDKit's canonical form; broken ones refused with a reason; and
// RDKit loads as the installed app has it (beside the bundle, no node_modules).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkSmiles, rdkit, saveDepiction } from '../chem.mjs';
import { MOLECULES } from '../molecules.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const RD = await rdkit();
assert(RD, 'RDKit loads');
const want = { caffeine: 'C8H10N4O2', aspirin: 'C9H8O4', glucose: 'C6H12O6', ethanol: 'C2H6O', paracetamol: 'C8H9NO2', nicotine: 'C10H14N2', water: 'H2O' };
let n = 0;
for (const [name, smi] of Object.entries(MOLECULES)) { const r = await checkSmiles(smi); assert(r?.ok, `${name}: ${r?.why}`); if (want[name]) assert.equal(r.formula, want[name], name); n++; }
const pub = await checkSmiles('CN1C=NC2=C1C(=O)N(C(=O)N2C)C'), ours = await checkSmiles(MOLECULES.caffeine);
assert.equal(ours.canonical, pub.canonical); assert.deepEqual([ours.atoms, ours.rings], [14, 2]); assert.match(ours.svg, /^<\?xml|<svg/);
ok(`all ${n} named structures are valid to RDKit with their standard formulas; caffeine = PubChem's (canonical ${ours.canonical})`);
for (const bad of ['C1CC', 'C(C)(C)(C)(C)C', 'c1cccc1', 'Xx']) { const r = await checkSmiles(bad); assert.equal(r.ok, false, bad); assert.match(r.why, /RDKit can't read|couldn't read/); }
ok('an unclosed ring, a five-bonded carbon, a bad aromatic ring and a bad symbol are refused with a reason');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-chem-'));
const f = saveDepiction({ dir, name: 'Caffeine', svg: ours.svg, now: Date.UTC(2026, 11, 31, 19, 0, 0) });
assert.equal(path.basename(f), 'caffeine-2026-12-31-19-00-00.svg'); assert(fs.readFileSync(f, 'utf8').includes('</svg>'));
ok('the standard 2D depiction is saved as an SVG');

// As installed: chem.mjs bundled, RDKit's two files beside it, no node_modules on the way up.
const here = path.dirname(fileURLToPath(import.meta.url)), side = path.join(here, '..');
const inst = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-chem-inst-'));
(await import('esbuild')).buildSync({ entryPoints: [path.join(side, 'chem.mjs')], bundle: true, platform: 'node', format: 'esm', outfile: path.join(inst, 'chem.mjs'), logLevel: 'error' }); // the same bundler as bundle.sh, through its API (works on Windows too)
for (const x of ['RDKit_minimal.js', 'RDKit_minimal.wasm']) fs.copyFileSync(path.join(side, 'node_modules/@rdkit/rdkit/dist', x), path.join(inst, x));
const out = execFileSync(process.execPath, ['--input-type=module', '-e', `const c = await import(${JSON.stringify(pathToFileURL(path.join(inst, 'chem.mjs')).href)}); const r = await c.checkSmiles('CN1C=NC2=C1C(=O)N(C)C(=O)N2C'); console.log(r && r.formula);`], { cwd: inst, encoding: 'utf8' }).trim();
assert.equal(out, 'C8H10N4O2');
assert.match(fs.readFileSync(path.join(side, 'bundle.sh'), 'utf8'), /cp node_modules\/@rdkit\/rdkit\/dist\/RDKit_minimal\.js node_modules\/@rdkit\/rdkit\/dist\/RDKit_minimal\.wasm dist\//);
ok('as installed (bundled, RDKit beside it, no node_modules) it loads and reads caffeine');
const tl = fs.readFileSync(path.join(side, 'tools.mjs'), 'utf8');
assert.match(tl, /if \(r && !r\.ok\) throw new Error/);
ok('the draw tool refuses a molecule RDKit cannot read before anything is drawn');
fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(inst, { recursive: true, force: true });
console.log('chemistry (RDKit) tests: passed');
