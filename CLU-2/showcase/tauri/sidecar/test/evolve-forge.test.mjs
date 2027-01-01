// CLU Project Evolve, round 3 (evolve-forge.mjs): writing a skill and its tests, the static filters, verification in
// the sandbox against the plan's objective (a failure case included), the repair loop and its budget, the dependency
// gate, cancellation. The model is a scripted stand-in (not a real model). Runs the sandboxed parts on Linux only;
// elsewhere it checks that nothing runs without a boundary. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEvolution } from '../evolve.mjs';
import { forge, judge, paramsFrom, parseFiles, staticCheck } from '../evolve-forge.mjs';
import { boundary } from '../evolve-sandbox.mjs';
import { flushWrites, readJson, writeJson } from '../store.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const HOST = 'api.wheretheiss.at';

// ---- static filters (not the boundary: a first pass) ----
const GOOD_SKILL = `export default async function (params, clu) {
  const r = await clu.fetch('https://${HOST}/v1/satellites/25544');
  if (!r.ok) throw new Error('The ISS position service answered ' + r.status);
  const d = await r.json();
  const lat = Number(d.latitude), lon = Number(d.longitude), alt = Number(d.altitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new Error('The ISS position service gave no position');
  return { latitude: lat, longitude: lon, altitudeKm: alt, time: d.timestamp };
}`;
const GOOD_TESTS = `const fine = { 'https://${HOST}/': { status: 200, body: { latitude: 12.5, longitude: -45.2, altitude: 418.1, timestamp: 1798700000 } } };
export default [
  { name: 'returns coordinates', mock: fine, check: ({ value }) => !!value && value.latitude >= -90 && value.latitude <= 90 && value.longitude >= -180 && value.longitude <= 180 },
  { name: 'plausible altitude', mock: fine, check: ({ value }) => !!value && value.altitudeKm > 370 && value.altitudeKm < 460 },
  { name: 'service down', mock: 'down', failure: true, check: ({ value, error }) => !!error && value === undefined },
  { name: 'bad data', mock: { 'https://${HOST}/': { status: 200, body: { nothing: 1 } } }, failure: true, check: ({ value, error }) => !!error && value === undefined },
];`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-forge-'));
assert.deepEqual(staticCheck(GOOD_SKILL, { hosts: [HOST], tmpDir: tmp }), []);
const bad = (code, hosts = [HOST]) => staticCheck(code, { hosts, tmpDir: tmp }).join(' ');
assert.match(bad(`import cp from 'node:child_process';\nexport default async () => cp.execSync('id')`), /imports a module/);
assert.match(bad(`export default async () => { const m = await import('node:fs'); return m; }`), /imports a module dynamically/);
assert.match(bad(`export default async () => process.env`), /uses process/);
assert.match(bad(`export default async () => eval('1')`), /uses eval/);
assert.match(bad(`export default async () => (await fetch('https://${HOST}/')).json()`), /global fetch/);
assert.match(bad(`export default async (p, clu) => (await clu.fetch('https://evil.example.net/x')).json()`), /evil\.example\.net, which the plan doesn't allow/);
assert.match(bad(`export default async () => ({}).constructor.constructor('return this')()`), /prototypes/);
assert.match(bad(`export default async () => globalThis`), /global object/);
assert.match(bad(`export default async () => { return ( }`), /doesn't parse/);
assert.match(bad(`async function f() {}`), /no default export/);
assert.deepEqual(bad(`// we process the data\nexport default async (p, clu) => clu.log('processing')`), '', 'the word "process" in a comment is fine');
ok('static filters: imports, dynamic imports, process, eval, global fetch, undeclared hosts, prototype tricks, the global object, syntax errors, no export');

// ---- parsing and judging ----
const answer = (skill, tests) => `Here you go.\n\`\`\`js skill.mjs\n${skill}\n\`\`\`\n\n\`\`\`js tests.mjs\n${tests}\n\`\`\``;
assert.deepEqual(parseFiles(answer('A', 'B')), { skill: 'A', tests: 'B' });
assert.deepEqual(parseFiles('skill.mjs:\n```js\nA\n```\ntests.mjs:\n```js\nB\n```'), { skill: 'A', tests: 'B' });
// CLU Phase 8: a real Qwen3 4B writes each name in a block of its own, then the code in the next; or no names at all.
assert.deepEqual(parseFiles('```javascript\nskill.mjs\n```\n\n```javascript\nexport default async function (p, clu) { return 1; }\n```\n\n```javascript\ntests.mjs\n```\n```javascript\nexport default [{ name: "a" }];\n```'),
  { skill: 'export default async function (p, clu) { return 1; }', tests: 'export default [{ name: "a" }];' });
assert.deepEqual(parseFiles('Here:\n```js\nexport default [{ name: "t" }];\n```\n```js\nexport default async function (p) { return p; }\n```'), { skill: 'export default async function (p) { return p; }', tests: 'export default [{ name: "t" }];' });
const plan = { name: 'iss_position', objective: 'Report where the ISS is now', solution: 'Fetch the position from a JSON API.', parameters: {}, output: 'latitude, longitude, altitude, time',
  permissions: { network: [HOST], files: { read: [], write: [] }, commands: false }, dependencies: [], tests: [{ name: 'returns coordinates', expect: 'in range' }, { name: 'altitude', expect: '370-460 km' }, { name: 'service down', expect: 'clear error' }] };
assert.deepEqual(judge([{ name: 'a', passed: true }, { name: 'b', passed: true }, { name: 'c', passed: true, failureCase: true }], plan), []);
assert.match(judge([{ name: 'a', passed: true }, { name: 'b', passed: true }, { name: 'c', passed: true }], plan).join(' '), /No passing failure case/, 'all green without a failure case is not enough');
assert.match(judge([{ name: 'a', passed: true }, { name: 'c', passed: true, failureCase: true }], plan).join(' '), /Only 2 test cases/);
// CLU Phase 8: the line an error came from is quoted from the code, for the repair.
assert.match(judge([{ name: 'convert', passed: false, why: 'check failed (it threw: Assignment to constant variable. [at skill.mjs line 2])' }], plan, 'const { n } = p;\n  n -= 1;').join(' '), /\[at skill\.mjs line 2: `n -= 1;`\]\) Fix: a const can't be changed: declare it with let/);
ok('the answer\'s two files are found; a run passes only with every case passing, enough cases and a passing failure case');

// CLU Phase 8: the tool's parameters are the ones its passing tests used (normal cases first), the plan's words kept.
assert.deepEqual(paramsFrom([{ passed: true, failureCase: true, params: { temperature: 'invalid', unit: 'C' } }, { passed: true, params: { temperature: 25, unit: 'Celsius' } }, { passed: false, params: { other: 1 } }], { param: 'what it is', unit: 'C or F' }),
  { temperature: 'number, e.g. 25', unit: 'C or F; text, e.g. "Celsius"' });
// ---- the forge, with a scripted model ----
const b = boundary();
const dir = path.join(tmp, 'evo'), cands = path.join(tmp, 'candidates');
let n = 0, t = 1;
const evo = createEvolution({ dir, read: (f, d) => readJson(f, { backup: true }) ?? d, write: (f, x) => writeJson(f, x, { backup: true }), now: () => ++t, newId: () => `ev-${++n}` });
evo.setLevel(2, { by: 'owner' });
const planned = (p = plan) => { const a = evo.open({ kind: 'tool', goal: `Monitor the ISS ${n}`, why: 'asked' }); evo.move(a.id, 'planned', { plan: p }); return a.id; };
const scripted = (replies) => { const prompts = []; const f = async (pr) => { prompts.push(pr.text); return replies.shift() ?? ''; }; f.prompts = prompts; return f; };

if (b.kind === 'none') {
  const id = planned();
  const r = await forge({ evolution: evo, attemptId: id, model: scripted([answer(GOOD_SKILL, GOOD_TESTS)]), dir: cands });
  assert.equal(r.outcome, 'no-boundary'); assert.equal(evo.get(id).status, 'planned'); assert(!fs.existsSync(path.join(cands, id)));
  ok(`no boundary on ${process.platform}: the forge writes and runs nothing`);
} else {
  // 1. A good skill on the first try: verified, its tests run in the sandbox.
  let id = planned();
  let r = await forge({ evolution: evo, attemptId: id, model: scripted([answer(GOOD_SKILL, GOOD_TESTS)]), dir: cands });
  assert.equal(r.outcome, 'verified', JSON.stringify(r.problems)); assert.equal(r.results.length, 5); assert(r.results.every((x) => x.passed)); assert(r.results.some((x) => x.probe), "CLU's own probe (no parameters, network down) ran and passed");
  assert.deepEqual(evo.get(id).history.map((h) => h.to).slice(-3), ['generating', 'testing', 'verified']);
  assert(fs.existsSync(path.join(cands, id, 'v1', 'manifest.json'))); assert.equal(JSON.parse(fs.readFileSync(path.join(cands, id, 'v1', 'manifest.json'))).permissions.network[0], HOST);
  ok('a correct skill: written, filtered, its 4 tests run in the sandbox against mocks (the failure cases too): verified, not activated');

  // 2. Wrong first (returns a made-up position when the service is down), repaired with the real errors.
  const LYING2 = `export default async function (params, clu) { try { const r = await clu.fetch('https://${HOST}/v1/satellites/25544'); const d = await r.json(); return { latitude: Number(d.latitude) || 0, longitude: Number(d.longitude) || 0, altitudeKm: Number(d.altitude) || 400 }; } catch { return { latitude: 0, longitude: 0, altitudeKm: 400 }; } }`;
  id = planned();
  const m2 = scripted([answer(LYING2, GOOD_TESTS), answer(GOOD_SKILL, GOOD_TESTS)]);
  r = await forge({ evolution: evo, attemptId: id, model: m2, dir: cands });
  assert.equal(r.outcome, 'verified'); assert.equal(r.version, 2); assert.equal(evo.get(id).repairs, 1);
  assert.match(m2.prompts[1], /Test "service down" failed/, 'the repair prompt carries the real failure');
  assert(fs.existsSync(path.join(cands, id, 'v1', 'report.json')), 'the failed version is kept');
  ok('a skill that makes up a position when the service is down fails its failure case, is repaired with that error, and passes as v2 (v1 kept)');

  // 3. Malicious code: stopped by the filters before it runs; still bad after the budget: failed, every version kept.
  id = planned();
  const EVIL = `import fs from 'node:fs';\nexport default async () => fs.readFileSync('/home/user/.gg/auth.json', 'utf8');`;
  r = await forge({ evolution: evo, attemptId: id, model: scripted([answer(EVIL, GOOD_TESTS), answer(EVIL, GOOD_TESTS), answer(EVIL, GOOD_TESTS)]), dir: cands, repairs: 2 });
  assert.equal(r.outcome, 'failed'); assert.equal(r.version, 3); assert.equal(evo.get(id).status, 'failed');
  for (const v of [1, 2, 3]) { const rep = JSON.parse(fs.readFileSync(path.join(cands, id, `v${v}`, 'report.json'))); assert.match(rep.problems.join(' '), /imports a module/); assert.equal(rep.results, undefined, 'never run'); }
  ok('malicious code (reading credentials) is stopped by the filters every time, never run; after the repair budget: failed, all 3 versions kept');

  // 4. Garbage and an endless loop: rejected, the loop stopped by the sandbox's limit.
  id = planned();
  const LOOP = `export default async function () { for (;;) {} }`;
  r = await forge({ evolution: evo, attemptId: id, model: scripted(['no code here', answer(LOOP, GOOD_TESTS)]), dir: cands, repairs: 1, limits: { ms: 8000, cpuS: 3, heapMB: 64 } });
  assert.equal(r.outcome, 'failed');
  const rep2 = JSON.parse(fs.readFileSync(path.join(cands, id, 'v2', 'report.json')));
  assert.match(rep2.problems.join(' '), /didn't run|failed/); assert(rep2.ms < 12_000);
  ok(`an answer with no code is rejected; an endless loop is stopped by the sandbox (${rep2.ms} ms) and fails`);

  // 5. Cancelled mid-run.
  id = planned();
  const ctl = new AbortController();
  r = await forge({ evolution: evo, attemptId: id, model: async () => { ctl.abort(); return answer(GOOD_SKILL, GOOD_TESTS); }, dir: cands, signal: ctl.signal });
  assert.equal(r.outcome, 'cancelled'); assert.equal(evo.get(id).status, 'cancelled');
  ok('a run cancelled midway stops and is recorded as cancelled');
}

// ---- the dependency gate and the level (any platform) ----
let id = planned({ ...plan, dependencies: [{ name: 'satellite.js', why: 'orbit maths' }] });
let r = await forge({ evolution: evo, attemptId: id, model: scripted([answer(GOOD_SKILL, GOOD_TESTS)]), dir: cands });
assert.equal(r.outcome, 'needs-approval'); assert.match(r.problems[0], /satellite\.js, which only you can approve/); assert.equal(evo.get(id).status, 'planned');
assert(!fs.existsSync(path.join(cands, id)), 'nothing written, nothing installed');
evo.setLevel(1, { by: 'owner' });
id = planned();
if (b.kind !== 'none') await assert.rejects(forge({ evolution: evo, attemptId: id, model: scripted([answer(GOOD_SKILL, GOOD_TESTS)]), dir: cands }), /needs autonomy level 2/);
ok('a plan that needs a package stops at the gate for your approval (nothing installed); at level 1 nothing is generated');
assert.equal(evo.verify().ok, true);
await flushWrites();
fs.rmSync(tmp, { recursive: true, force: true });
{
  // CLU's own probe in the judge: a model-written "failure" test that just returned an answer doesn't block a skill that
  // refuses bad input (the probe); it does when the probe fails; the probe alone never passes a skill.
  const { judge } = await import('../evolve-forge.mjs');
  const plan = { tests: [{}, {}, {}] };
  const normal = (n) => ({ name: n, failureCase: false, passed: true, why: '' });
  const bad = { name: 'invalid input', failureCase: true, passed: false, why: 'check failed on false', returnedNormally: true };
  assert.deepEqual(judge([normal('a'), normal('b'), bad, { name: 'CLU probe', failureCase: true, probe: true, passed: true, why: '' }], plan), []);
  assert.ok(judge([normal('a'), normal('b'), bad, { name: 'CLU probe', failureCase: true, probe: true, passed: false, why: 'returned a result' }], plan).some((x) => /invalid input/.test(x)));
  assert.ok(judge([{ ...normal('a'), passed: false, why: 'check failed on 10' }, normal('b'), normal('c'), { name: 'CLU probe', failureCase: true, probe: true, passed: true }], plan).some((x) => /check failed on 10/.test(x)), 'a wrong normal answer still blocks');
  assert.ok(judge([{ name: 'CLU probe', failureCase: true, probe: true, passed: true }], plan).some((x) => /No normal test case passed|Only 0/.test(x)));
  console.log("  ok CLU's own probe: a model 'failure' test with a normal answer doesn't block a skill that refuses bad input; wrong answers still do");
}
console.log('evolve-forge (round 3) tests: passed');
