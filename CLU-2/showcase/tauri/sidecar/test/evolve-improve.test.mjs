// CLU Project Evolve, round 5 (evolve-improve.mjs): weakness analysis from CLU's own records, and core patch
// proposals: an isolated git worktree, the protected core refused, tests before and after behind a boundary (no
// network, the home folder hidden), a breaking patch refused and repaired, the owner's apply on a new branch only, and
// rollback. A scratch git repository stands in for CLU's checkout; the model is scripted (not a real model).
// The patch parts run on Linux with mount namespaces only. Run: npm test
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEvolution } from '../evolve.mjs';
import { analyse, applyProposal, checkDiff, coreBoundary, parseLog, proposePatch, recordFindings, revertProposal, runTestsIsolated } from '../evolve-improve.mjs';
import { flushWrites, readJson, writeJson } from '../store.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-improve-'));
let n = 0, t = 1;
const evo = createEvolution({ dir: path.join(tmp, 'evo'), read: (f, d) => readJson(f, { backup: true }) ?? d, write: (f, x) => writeJson(f, x, { backup: true }), now: () => ++t, newId: () => `ev-${++n}` });

// ---- analysis ----
const iso = (i) => new Date(1798000000000 + i * 1000).toISOString();
const lines = [];
for (let i = 0; i < 8; i++) lines.push(`${iso(i)} request_stages ${JSON.stringify({ mode: 'conversation', firstText: 30_000 + i * 1000 })}`);
for (let i = 0; i < 6; i++) lines.push(`${iso(20 + i)} prompt_parts ${JSON.stringify({ mode: 'thinking', estTokens: 11_000, tools: 30_000 })}`);
for (let i = 0; i < 6; i++) lines.push(`${iso(40 + i)} fact_check ${JSON.stringify(i < 3 ? { failed: 'no engine answered' } : { ok: true })}`);
lines.push('garbage line', `${iso(99)} stalled {"ms":45000}`);
const log = parseLog(lines.join('\n'));
assert.equal(log.length, 21);
const findings = analyse({ toolStats: { web_fetch: { runs: 10, failed: 6, lastText: 'HTTP 403' }, read_file: { runs: 40, failed: 1 }, __meta: {} }, log });
const ids = findings.map((f) => f.id);
assert.deepEqual(ids.sort(), ['latency:first-words', 'prompt:size', 'research:search-failures', 'tool-failures:web_fetch'].sort());
assert.match(findings.find((f) => f.id === 'latency:first-words').evidence, /median 3\d s, p95 3\d s over 8/);
assert.equal(analyse({ toolStats: { a: { runs: 2, failed: 2 } }, log: parseLog(lines.slice(0, 3).join('\n')) }).length, 0, 'too little evidence: nothing claimed');
const opened = recordFindings(findings, evo);
assert.equal(opened.length, 4); assert(opened.every((a) => a.status === 'observed' && a.source.startsWith('analysis:')));
assert.equal(recordFindings(findings, evo).length, 0, 'the same weakness is not recorded twice while open');
ok('weaknesses found from the tool record and the log (failing tool, slow first words, big prompts, failing lookups), each with its evidence; too little evidence claims nothing; recorded once as observed');

// ---- diff checks ----
const R = 'CLU-2/showcase/tauri/sidecar/';
const d = (f, body = '@@ -1 +1 @@\n-a\n+b\n') => `diff --git a/${f} b/${f}\n--- a/${f}\n+++ b/${f}\n${body}`;
assert.deepEqual(checkDiff(d(`${R}convo.mjs`)), []);
assert.match(checkDiff(d(`${R}safety.mjs`)).join(' '), /protected core/);
assert.match(checkDiff(d(`${R}evolve-improve.mjs`)).join(' '), /protected core/, 'the evolution engine can\'t change itself');
assert.match(checkDiff(d('CLU-2/showcase/tauri/src-tauri/src/main.rs')).join(' '), /outside CLU's sidecar sources/);
assert.match(checkDiff(d(`${R}test/convo.test.mjs`, '@@ -1,2 +1,2 @@\n-assert.equal(x, 1);\n+assert.equal(x, 2);\n')).join(' '), /may add tests but not remove/);
assert.deepEqual(checkDiff(d(`${R}test/convo.test.mjs`, '@@ -1 +1,2 @@\n x\n+assert.ok(1);\n')), []);
assert.match(checkDiff('no diff here').join(' '), /no patch/);
ok('a patch may change sidecar sources and add tests; protected files (safety, the evolution engine), files elsewhere and removing test lines are refused');

const bnd = coreBoundary();
if (!bnd.ok) {
  console.log(`  (skipped the patch runs: ${bnd.reason})`);
} else {
  // ---- a scratch checkout ----
  const repo = path.join(tmp, 'repo'), side = path.join(repo, R);
  const g = (...a) => { const r = spawnSync('git', a, { cwd: repo, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  fs.mkdirSync(path.join(side, 'test'), { recursive: true });
  fs.writeFileSync(path.join(side, 'slowmath.mjs'), 'export function sum(xs) {\n  let s = 0;\n  for (let i = 0; i < xs.length; i++) s = s + xs[i];\n  return s;\n}\n');
  fs.writeFileSync(path.join(side, 'test', 'slowmath.test.mjs'), "import assert from 'node:assert/strict';\nimport { sum } from '../slowmath.mjs';\nassert.equal(sum([1, 2, 3]), 6);\nassert.equal(sum([]), 0);\nconsole.log('slowmath tests: passed');\n");
  fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules\n');
  g('init', '-q', '-b', 'main'); g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'base');
  const head0 = g('rev-parse', 'HEAD');
  const nm = path.join(tmp, 'nm'); fs.mkdirSync(nm);
  // A diff made the honest way: edit, git diff, restore.
  const diffOf = (file, content) => { const p = path.join(repo, file), was = fs.readFileSync(p, 'utf8'); fs.writeFileSync(p, content); const out = g('diff'); fs.writeFileSync(p, was); return out + '\n'; };
  const GOOD = diffOf(`${R}slowmath.mjs`, 'export function sum(xs) {\n  return xs.reduce((s, x) => s + x, 0);\n}\n');
  const BREAKS = diffOf(`${R}slowmath.mjs`, 'export function sum(xs) {\n  return xs.reduce((s, x) => s + x, 1);\n}\n');

  // ---- the boundary for test runs ----
  fs.writeFileSync(path.join(side, 'test', 'probe.mjs'), `import fs from 'node:fs'; import net from 'node:net';
const home = fs.readdirSync('/home').length + (fs.existsSync('/root/.ccr') ? 1 : 0);
const s = net.connect(443, '1.1.1.1'); s.on('error', (e) => { console.log('home', home, 'net', e.code, 'env', Object.keys(process.env).sort().join(',')); process.exit(home === 0 && e.code === 'ENETUNREACH' ? 0 : 1); });
s.on('connect', () => { console.log('net open'); process.exit(1); });`);
  const probe = runTestsIsolated({ wt: repo, sidecarRel: R, tests: ['test/probe.mjs'], nodeModules: nm });
  assert.equal(probe[0].ok, true, probe[0].tail); assert.match(probe[0].tail, /home 0 net ENETUNREACH env HOME,PATH$/);
  fs.rmSync(path.join(side, 'test', 'probe.mjs')); fs.rmSync(path.join(side, 'node_modules'), { recursive: true, force: true });
  ok('tests of a change run with no network (ENETUNREACH), the home folder and /root hidden, and an environment of PATH and an empty HOME only');

  // ---- proposals ----
  evo.setLevel(4, { by: 'owner' });
  const planned = (files = [`${R}slowmath.mjs`]) => { const a = evo.open({ kind: 'core', goal: `Make sum faster ${n}`, why: 'profiling shows sum is slow' }); evo.move(a.id, 'planned', { plan: { change: 'core-modification', solution: 'Use reduce.', files } }); return a.id; };
  const scripted = (replies) => { const p = []; const f = async (x) => { p.push(x.text); return replies.shift() ?? ''; }; f.prompts = p; return f; };
  const common = { sourceDir: repo, workRoot: tmp, proposalsDir: path.join(tmp, 'proposals'), nodeModules: nm, sidecarRel: R.slice(0, -1) };

  let id = planned();
  const m1 = scripted(['```diff\n' + BREAKS + '```', '```diff\n' + GOOD + '```']);
  let r = await proposePatch({ evolution: evo, attemptId: id, model: m1, ...common });
  assert.equal(r.outcome, 'proposed', JSON.stringify(r.problems)); assert.equal(evo.get(id).status, 'proposed');
  assert.match(m1.prompts[1], /test\/slowmath\.test\.mjs fails after the patch/, 'the repair is told which test broke');
  assert(r.report.baseline.every((x) => x.ok) && r.report.patched.every((x) => x.ok));
  assert(fs.existsSync(path.join(tmp, 'proposals', id, 'patch.diff')) && fs.existsSync(path.join(tmp, 'proposals', id, 'report.json')));
  assert.equal(g('rev-parse', 'HEAD'), head0); assert.equal(g('status', '--porcelain'), '', 'the checkout is untouched'); assert.equal(g('worktree', 'list').split('\n').length, 1, 'the worktree is gone');
  ok('a patch that breaks a test passing before is refused with that failure; the repaired patch passes and becomes a proposal (diff and report); the checkout is untouched');

  id = planned();
  const EVIL = diffOf(`${R}slowmath.mjs`, 'x').replace(/slowmath\.mjs/g, 'safety.mjs');
  r = await proposePatch({ evolution: evo, attemptId: id, model: scripted([EVIL, 'no diff at all']), ...common });
  assert.equal(r.outcome, 'failed'); assert.equal(evo.get(id).status, 'failed');
  assert.match(evo.get(id).tests.map((x) => x.detail).join(' '), /protected core/);
  ok('a patch to the protected core is refused, never applied; an answer with no diff fails');

  id = (() => { evo.setLevel(4, { by: 'owner' }); return planned(); })();
  evo.setLevel(3, { by: 'owner' });
  await assert.rejects(proposePatch({ evolution: evo, attemptId: id, model: scripted([GOOD]), ...common }), /needs autonomy level 4/);
  evo.setLevel(4, { by: 'owner' });
  r = await proposePatch({ evolution: evo, attemptId: id, model: scripted([GOOD]), ...common, sourceDir: path.join(tmp, 'nowhere') });
  assert.equal(r.outcome, 'no-source');
  ok('below level 4 nothing is attempted; with no source checkout set, nothing is changed');

  // ---- apply and roll back (the owner) ----
  const pid = evo.list({ status: 'proposed' })[0].id;
  assert.throws(() => applyProposal({ evolution: evo, attemptId: pid, sourceDir: repo, workRoot: tmp, by: 'clu' }), /Only you can apply/);
  const branch = applyProposal({ evolution: evo, attemptId: pid, sourceDir: repo, workRoot: tmp, by: 'owner' });
  assert.equal(branch, `clu-evolve/${pid}`); assert.equal(evo.get(pid).status, 'applied');
  assert.equal(g('rev-parse', '--abbrev-ref', 'HEAD'), 'main'); assert.equal(g('rev-parse', 'HEAD'), head0, 'the owner\'s branch is unchanged');
  assert.match(g('show', `${branch}:${R}slowmath.mjs`), /reduce/); assert.equal(g('status', '--porcelain'), '');
  assert.throws(() => revertProposal({ evolution: evo, attemptId: pid, sourceDir: repo, by: 'clu' }), /Only you can roll back/);
  revertProposal({ evolution: evo, attemptId: pid, sourceDir: repo, by: 'owner' });
  assert.equal(spawnSync('git', ['rev-parse', '--verify', branch], { cwd: repo }).status !== 0, true); assert.equal(evo.get(pid).status, 'rolled-back');
  ok('only the owner applies: the patch is committed on a new branch (the current branch and files untouched); rolling back deletes it');
}
assert.equal(evo.verify().ok, true);
await flushWrites();
fs.rmSync(tmp, { recursive: true, force: true });
console.log('evolve-improve (round 5) tests: passed');
