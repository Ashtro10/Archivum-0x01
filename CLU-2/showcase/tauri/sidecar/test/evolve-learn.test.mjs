// CLU Project Evolve, round 6 (evolve-learn.mjs): lessons from failed attempts reaching later prompts, skill
// evaluation and regression detection, engine metrics, the report, and the cost of all of it (it must not slow CLU).
// Records are built in memory or with a scripted model (not a real model). Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEvolution } from '../evolve.mjs';
import { forgePrompt } from '../evolve-forge.mjs';
import { evolvePlan, inventory } from '../evolve-gap.mjs';
import { engineMetrics, evaluateSkills, lessonNote, lessons, recordEvaluations, report } from '../evolve-learn.mjs';
import { flushWrites, readJson, writeJson } from '../store.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-learn-'));
let n = 0, t = 1000;
const evo = createEvolution({ dir: path.join(tmp, 'evo'), read: (f, d) => readJson(f, { backup: true }) ?? d, write: (f, x) => writeJson(f, x, { backup: true }), now: () => (t += 1000), newId: () => `ev-${++n}` });
evo.setLevel(2, { by: 'owner' });

// ---- attempts with real-looking failures (the forge's own messages) ----
const run = (goal, steps) => {
  const a = evo.open({ kind: 'tool', goal, why: 'asked' }); evo.move(a.id, 'planned', { plan: { name: 'x' } }); evo.move(a.id, 'generating'); evo.move(a.id, 'testing');
  for (const [name, okk, detail] of steps) { evo.test(a.id, { name, ok: okk, detail }); if (!okk && steps.at(-1)[1]) { evo.move(a.id, 'repairing'); evo.move(a.id, 'testing'); } }
  evo.move(a.id, steps.at(-1)[1] ? 'verified' : 'failed');
  return a.id;
};
run('weather', [['v1 static checks', false, 'skill.mjs imports a module (only clu is given)'], ['v2 sandboxed tests', true, '4/4']]);
run('tides', [['v1 static checks', false, 'skill.mjs imports a module dynamically'], ['v2 static checks', false, 'skill.mjs: No passing failure case'], ['v3 static checks', false, 'skill.mjs imports a module']]);
run('iss', [['v1 sandboxed tests', false, 'Test "service down" failed: returned a value'], ['v2 sandboxed tests', false, 'No passing failure case'], ['v3 sandboxed tests', true, '3/3']]);
run('stocks', [['v1 static checks', true, ''], ['v1 sandboxed tests', true, '3/3']]);
const ls = lessons(evo.list());
assert.equal(ls[0].id, 'imports'); assert.equal(ls[0].attempts.length, 2); assert.equal(ls[0].count, 3);
assert.deepEqual(ls.map((l) => l.id).sort(), ['failure-case', 'imports', 'wrong-result'].sort());
assert.equal(ls.find((l) => l.id === 'imports').fixedBy, 1, 'one attempt with that failure was fixed by a later passing run');
const note = lessonNote(ls);
assert.match(note, /^Lessons from your earlier attempts:\n- Write skills without imports/); assert(note.length <= 500);
assert.equal(lessonNote([]), ''); assert.equal(lessonNote(ls, { min: 3 }), '', 'a lesson seen once or twice is not forced on prompts when a minimum is asked');
ok('lessons come from the forge\'s own failure messages, grouped (imports in 2 attempts, the failure case in 2, a wrong result in 1), strongest first, with what fixed them; the note stays under 500 characters');

// ---- lessons reach the prompts ----
const fp = forgePrompt({ name: 'x', objective: 'o', solution: 's', parameters: {}, output: 'o', permissions: { network: [] }, tests: [] }, note);
assert.match(fp.system, /Lessons from your earlier attempts/); assert.doesNotMatch(forgePrompt({ name: 'x', objective: 'o', solution: 's', parameters: {}, output: 'o', permissions: { network: [] }, tests: [] }).system, /Lessons/);
const seen = [];
const model = async (p) => { seen.push(p.system); return seen.length === 1 ? JSON.stringify({ verdict: 'new-tool', uses: [], missing: 'tide times', research: [], confidence: 0.9 }) : 'not json'; };
await evolvePlan({ evolution: evo, task: 'Develop the capability to tell me tide times for my beach', inv: inventory({ tools: [{ name: 'web_search', description: 'search the web' }] }), model, lessons: note, planRetries: 0 });
assert(seen.length >= 2 && /Lessons from your earlier attempts/.test(seen[1]), 'the planning prompt carried the lessons');
ok('the lessons go into later planning and code prompts (and only when there are some)');

// ---- skill evaluation and regressions ----
const runs = (v, okN, badN, ms = 300) => [...Array(okN).fill(0).map((_, i) => ({ at: i, v, ok: true, ms: ms + i })), ...Array(badN).fill(0).map((_, i) => ({ at: 100 + i, v, ok: false, ms: 50 }))];
const skills = [
  { name: 'iss_position', active: 'v2', enabled: true, versions: ['v1', 'v2'], recent: [...runs('v1', 10, 0), ...runs('v2', 3, 5)] },
  { name: 'dice_roll', active: 'v1', enabled: true, versions: ['v1'], recent: runs('v1', 20, 1) },
  { name: 'tides', active: 'v1', enabled: true, versions: ['v1'], recent: runs('v1', 7, 3) },
  { name: 'fresh', active: 'v1', enabled: true, versions: ['v1'], recent: runs('v1', 2, 0) },
];
const ev = evaluateSkills(skills);
const byName = Object.fromEntries(ev.map((e) => [e.name, e]));
assert.equal(byName.iss_position.verdict, 'failing'); assert.deepEqual(byName.iss_position.regression, { from: 'v1', to: 'v2', before: 1, after: 3 / 8 });
assert.equal(byName.dice_roll.verdict, 'healthy'); assert.equal(byName.dice_roll.regression, null); assert.equal(byName.dice_roll.p50, 310);
assert.equal(byName.tides.verdict, 'degraded'); assert.equal(byName.fresh.verdict, 'not enough runs');
const opened = recordEvaluations(ev, evo);
assert.deepEqual(opened.map((a) => a.source).sort(), ['eval:iss_position', 'eval:tides']);
assert.match(opened.find((a) => a.source === 'eval:iss_position').why, /v2 succeeds 38% of the time, v1 did 100%/);
assert.equal(recordEvaluations(ev, evo).length, 0, 'recorded once while open');
ok('skills are judged on their recent runs (healthy 95%, degraded 70%, failing 38%, too few runs: no verdict); v2 doing clearly worse than v1 is a regression; the bad ones become improvement attempts, once');

// ---- engine metrics and the report ----
const m = engineMetrics(evo.list());
assert.equal(m.built, 4); assert.equal(m.verified, 3); assert.equal(m.verifiedRate, 0.75); assert.equal(m.firstTryRate, 0.25);
assert(m.timeToVerifiedMedianMs > 0);
const text = report({ metrics: m, evals: ev, ls });
assert.match(text, /4 built, 3 passed their tests \(75%; first try 25%\)/);
assert.match(text, /iss_position v2 failing \(38% of 8 runs\), worse than v1: rolling back is recommended/);
assert.match(text, /What I've learned: Write skills without imports/);
assert.equal(report({ metrics: engineMetrics([]) }), "I haven't tried to develop anything yet, so there's nothing to learn from.");
ok('the engine\'s own performance is measured (built, verified, first-try rate, repairs, time to verified) and reported in plain words');

// ---- cost: must not slow CLU ----
const many = Array.from({ length: 2000 }, (_, i) => ({ id: `a${i}`, status: i % 3 ? 'failed' : 'verified', createdAt: 0, repairs: i % 4, history: [{ at: 0, to: 'planned' }, { at: 1, to: 'generating' }, { at: 9, to: i % 3 ? 'failed' : 'verified' }], tests: [{ at: 1, name: 'v1 static checks', ok: false, detail: 'imports a module' }, { at: 2, name: 'v2 sandboxed tests', ok: !(i % 3), detail: 'Test "x" failed' }] }));
const bigSkills = Array.from({ length: 50 }, (_, i) => ({ name: `s${i}`, active: 'v2', versions: ['v1', 'v2'], recent: [...runs('v1', 100, 0), ...runs('v2', 90, 10)] }));
const t0 = process.hrtime.bigint();
for (let i = 0; i < 10; i++) { lessonNote(lessons(many)); engineMetrics(many); evaluateSkills(bigSkills); }
const each = Number(process.hrtime.bigint() - t0) / 1e6 / 10;
assert(each < 100, `one full analysis took ${each.toFixed(1)} ms`);
ok(`2,000 attempts and 50 skills with 200 runs each analysed in ${each.toFixed(1)} ms (measured here); it runs only when asked, after a build, or every 6 hours while idle, never on the chat path`);

assert.equal(evo.verify().ok, true);
await flushWrites();
fs.rmSync(tmp, { recursive: true, force: true });
console.log('evolve-learn (round 6) tests: passed');
