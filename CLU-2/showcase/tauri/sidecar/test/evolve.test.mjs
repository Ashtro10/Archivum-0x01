// CLU Project Evolve, round 1 (evolve.mjs): the evolution history. Attempts and their fixed states, autonomy levels
// and pause (the owner only), the hash-chained journal (tampering found), and recovery after a restart.
// Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEvolution, LEVELS, NEXT } from '../evolve.mjs';
import { flushWrites, readJson, writeJson } from '../store.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-evolve-'));
let t = 1_000, n = 0;
const make = () => createEvolution({ dir, read: (f, d) => readJson(f, { backup: true }) ?? d, write: (f, x) => writeJson(f, x, { backup: true }), now: () => ++t, newId: () => `ev-${++n}` });

let ev = make();
assert.deepEqual(ev.settings(), { level: 1, paused: false, name: 'observe' }, 'starts at level 1 (observe), not paused');
assert.equal(Object.keys(LEVELS).length, 4);

// An attempt: observed → planned works at level 1; generating needs level 2.
const a = ev.open({ kind: 'tool', goal: 'Monitor the International Space Station', why: 'Asked for; no tool tracks the ISS', gap: 'no tool returns live ISS position' });
assert.equal(a.status, 'observed');
ev.move(a.id, 'planned', { plan: { objective: 'ISS position' } });
assert.throws(() => ev.move(a.id, 'generating'), /needs autonomy level 2 \(experiment\)/);
ok('a new attempt is observed and can be planned at level 1; generating code needs level 2');

// Levels and pause: the owner only.
assert.throws(() => ev.setLevel(2, { by: 'clu' }), /Only you can change the evolution level/);
assert.throws(() => ev.setLevel(5, { by: 'owner' }), /The level is 1/);
assert.equal(ev.setLevel(2, { by: 'owner' }), true);
ev.move(a.id, 'generating', { model: 'local/ollama/qwen3:4b' });
ev.move(a.id, 'testing');
ev.test(a.id, { name: 'returns latitude and longitude', ok: false, detail: 'missing longitude' });
ev.move(a.id, 'repairing', { note: 'add longitude' });
ev.move(a.id, 'testing');
ev.test(a.id, { name: 'returns latitude and longitude', ok: true });
ev.move(a.id, 'verified');
assert.throws(() => ev.move(a.id, 'activated'), /needs autonomy level 3 \(activate\)/, 'activating on its own needs level 3');
ev.move(a.id, 'activated', { by: 'owner', note: 'approved in the panel' });
const got = ev.get(a.id);
assert.equal(got.status, 'activated'); assert.equal(got.repairs, 1); assert.equal(got.tests.length, 2); assert.equal(got.model, 'local/ollama/qwen3:4b');
assert.deepEqual(got.history.map((h) => h.to), ['planned', 'generating', 'testing', 'repairing', 'testing', 'verified', 'activated']);
ok('levels: only the owner changes them; each step checks its level; the owner can activate a verified skill at any level');

// Fixed transitions.
assert.throws(() => ev.move(a.id, 'generating'), /can't go from activated to generating/);
ev.move(a.id, 'rolled-back', { note: 'slower than the old way' });
assert.equal(ev.get(a.id).rollbacks.length, 1);
assert.deepEqual(NEXT['rolled-back'], []);
assert.throws(() => ev.move(a.id, 'activated'), /can't go from rolled-back/);
ok('only the listed transitions; a rollback is recorded; a rolled-back attempt is finished');

// Core changes: prepared at level 4, applied by the owner only, never "activated".
const c = ev.open({ kind: 'core', goal: 'Shorter tool prompt', why: 'tool requests carry ~9,000 tokens' });
ev.move(c.id, 'planned'); ev.setLevel(4, { by: 'owner' });
ev.move(c.id, 'generating'); ev.move(c.id, 'testing'); ev.move(c.id, 'verified');
assert.throws(() => ev.move(c.id, 'activated', { by: 'owner' }), /A core change is applied, not activated/);
ev.move(c.id, 'proposed');
assert.throws(() => ev.move(c.id, 'applied'), /Only you can apply a change to CLU/);
assert.throws(() => ev.move(c.id, 'rejected'), /Only you can reject a proposal/);
ev.move(c.id, 'applied', { by: 'owner' });
ok('a core change: prepared and tested at level 4, proposed, applied only by the owner');

// Pause: cancels what's running, refuses new steps, resumes.
const b = ev.open({ kind: 'workflow', goal: 'Weekly report', why: 'repeated by hand' });
ev.move(b.id, 'planned'); ev.move(b.id, 'generating');
assert.throws(() => ev.setPaused(true, { by: 'clu' }), /Only you can pause/);
assert.deepEqual(ev.setPaused(true, { by: 'owner' }), [b.id]);
assert.equal(ev.get(b.id).status, 'cancelled');
const d = ev.open({ kind: 'tool', goal: 'Something else', why: 'x' });
assert.throws(() => ev.move(d.id, 'planned'), /Evolution is paused/);
ev.setPaused(false, { by: 'owner' });
ev.move(d.id, 'planned');
ok('pause: running attempts cancelled, nothing new may start; resume');

// Restart: an attempt under way is interrupted, said in the journal; nothing resumes on its own.
ev.move(d.id, 'generating');
await flushWrites();
ev = make();
assert.equal(ev.get(d.id).status, 'interrupted');
assert.equal(ev.level(), 4, 'settings kept');
assert.match(ev.log(1)[0].text, /1 attempt\(s\) under way were marked interrupted: ev-4/);
ev.move(d.id, 'planned');
ok('after a restart: an attempt under way is interrupted (recorded), and can be planned again; settings kept');

// The journal: intact, then a changed line and a removed line are found.
const v = ev.verify();
assert.equal(v.ok, true, v.message);
const raw = fs.readFileSync(ev.files.journal, 'utf8').split('\n').filter(Boolean);
fs.writeFileSync(ev.files.journal, raw.map((l, i) => (i === 3 ? l.replace('generating', 'GENERATED') : l)).join('\n') + '\n');
assert.equal(ev.verify().ok, false); assert.equal(ev.verify().firstBad, 4);
fs.writeFileSync(ev.files.journal, raw.filter((_, i) => i !== 5).join('\n') + '\n');
assert.equal(ev.verify().ok, false); assert.match(ev.verify().message, /missing or changed/);
ok(`journal: ${raw.length} entries chained; a changed entry and a removed one are both found`);

// Lists for the panel.
assert.deepEqual(ev.list({ status: 'activated' }).map((x) => x.id), []);
assert.deepEqual(ev.list({ kind: 'core' }).map((x) => x.id), [c.id]);
assert.equal(ev.list({ q: 'space station' })[0].id, a.id);
assert.throws(() => ev.open({ kind: 'magic', goal: 'x' }), /Unknown kind/); assert.throws(() => ev.open({ kind: 'tool', goal: '' }), /needs a goal/);
ok('lists by state, kind and words; unknown kinds and empty goals refused');

// No tool or agent can write the evolution files (safety.mjs keeps CLU 2/Data off limits).
{
  const { checkWrite, BLOCK } = await import('../safety.mjs');
  const home = os.homedir();
  for (const f of ['CLU 2/Data/evolution/journal.jsonl', 'CLU 2/Data/evolution/attempts.json', 'CLU 2/Data/evolution/candidates/ev-1/index.mjs'])
    assert.equal(checkWrite(path.join(home, f), home).level, BLOCK, f);
  ok('no tool or agent can write the evolution history or its candidates');
}
await flushWrites();
fs.rmSync(dir, { recursive: true, force: true });
console.log('evolve (round 1) tests: passed');
