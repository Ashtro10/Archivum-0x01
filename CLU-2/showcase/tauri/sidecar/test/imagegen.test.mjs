// CLU performance overhaul (stage 5): pictures made on this computer (imagegen.mjs): found only when set up; one at a
// time; a cancelled one stops (queued or running) and leaves no file; progress read from sd's own counter; a failure
// says why. A fake `sd` (node) stands in for stable-diffusion.cpp here. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createImageGen, find, progressOf, sdArgs } from '../imagegen.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-img-'));
assert.equal(find({ dataDir: tmp }), null, 'nothing set up: not offered');
fs.mkdirSync(path.join(tmp, 'imagegen', 'models'), { recursive: true });
const fake = path.join(tmp, 'fake-sd.mjs');
fs.writeFileSync(fake, `import fs from 'node:fs';
const a = process.argv.slice(2), g = (k) => a[a.indexOf(k) + 1];
if (g('-p') === 'FAIL') { console.error('out of memory'); process.exit(3); }
const steps = Number(g('--steps')), ms = Number(process.env.STEP_MS || 30);
let i = 0; const t = setInterval(() => { i++; process.stderr.write('  |' + '='.repeat(i) + '>| ' + i + '/' + steps + ' - 0.03s/it\\r');
  if (i === steps) { clearInterval(t); fs.writeFileSync(g('-o'), 'png'); } }, ms);`);
const bin = path.join(tmp, 'imagegen', process.platform === 'win32' ? 'sd.exe' : 'sd');
fs.writeFileSync(bin, ''); fs.writeFileSync(path.join(tmp, 'imagegen', 'models', 'sd15-q8.gguf'), '');
assert.deepEqual(find({ dataDir: tmp }), { bin, model: path.join(tmp, 'imagegen', 'models', 'sd15-q8.gguf') });
ok('found only when the program and a model file are there');

assert.deepEqual(progressOf('  |=====>    | 5/20 - 3.21s/it'), { step: 5, of: 20 });
assert.equal(progressOf('loading model'), null);
const a = sdArgs({ model: 'm.gguf', prompt: 'a cat', width: 1000, height: 100, steps: 99, seed: 7, out: 'o.png', threads: 2 });
assert.deepEqual([a[a.indexOf('-W') + 1], a[a.indexOf('-H') + 1], a[a.indexOf('--steps') + 1], a[a.indexOf('-s') + 1], a[a.indexOf('-t') + 1]], ['768', '256', '50', '7', '2']);
ok('arguments: size kept to 256-768 in steps of 64, at most 50 steps, the seed and threads passed');

const runs = [];
const spawnFn = (cmd, args, o) => { runs.push(Date.now()); return spawn(process.execPath, [fake, ...args], { ...o, env: { ...process.env } }); };
const gen = createImageGen({ where: () => find({ dataDir: tmp }), outDir: path.join(tmp, 'out'), threads: 2, spawnFn });
const seen = [];
const p1 = gen.make({ prompt: 'one', steps: 5 }, { onProgress: (p) => seen.push(p.step) });
const p2 = gen.make({ prompt: 'two', steps: 5 });
assert.equal(gen.waiting, 2);
const [r1, r2] = await Promise.all([p1, p2]);
assert(fs.existsSync(r1.file) && fs.existsSync(r2.file) && r1.file !== r2.file);
assert.deepEqual(seen, [1, 2, 3, 4, 5]);
assert(runs[1] - runs[0] >= 5 * 30 - 20, 'the second started after the first finished');
assert.equal(gen.busy, false);
ok('one picture at a time: the second waits; progress counted; files saved');

const ctl = new AbortController();
const slow = gen.make({ prompt: 'slow', steps: 40 }, { signal: ctl.signal });
const queued = new AbortController();
const behind = gen.make({ prompt: 'behind', steps: 3 }, { signal: queued.signal });
queued.abort();
setTimeout(() => ctl.abort(), 150);
await assert.rejects(slow, (e) => e.cancelled === true);
await assert.rejects(behind, (e) => e.cancelled === true);
assert.equal(fs.readdirSync(path.join(tmp, 'out')).length, 2, 'no file from the cancelled ones');
ok('cancelling ends the running picture and takes a queued one out; nothing left behind');

await assert.rejects(gen.make({ prompt: 'FAIL', steps: 2 }), /failed \(exit 3\): out of memory/);
const after = await gen.make({ prompt: 'after', steps: 2 });
assert(fs.existsSync(after.file), 'the queue carries on after a failure');
ok('a failure says why, and the next picture still runs');
fs.rmSync(tmp, { recursive: true, force: true });
console.log('imagegen (performance stage 5) tests: passed');
