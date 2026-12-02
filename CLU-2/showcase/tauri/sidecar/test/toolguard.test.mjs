// CLU 2: what happens when tool calls fail (toolguard.mjs), through createTools as the chat and the agents get them.
// Reproduces what a real small model did in CI: the same refused edit 19 times; write_file reached for after a failed
// edit; guessed paths edited as if they had been checked. Run: npm test (in a temporary home folder).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (!/roamies-test-|clu-guard-home-/.test(os.homedir())) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-guard-home-'));
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { stdio: 'inherit', env: { ...process.env, HOME: home, USERPROFILE: home } });
  fs.rmSync(home, { recursive: true, force: true });
  process.exit(r.status ?? 1);
}
const HOME = os.homedir();
const { createTools } = await import('../tools.mjs');
const { createToolGuard, GUARD_LIMITS } = await import('../toolguard.mjs');

const noop = async () => {};
const CALC = `// calc
function first(a, b) {
  return a;
}

function pick(a, b) {
  return a;
}
`;
function setup(name, { answer = 'Allow' } = {}) {
  const dir = path.join(HOME, 'work', name);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  const calc = path.join(dir, 'src', 'calc.js');
  fs.writeFileSync(calc, CALC);
  const stops = [];
  const { tools, nextTurn } = createTools({ allowActions: () => true, ui: () => {}, openUrl: noop, onCommitments: noop, showList: noop, fmtWhen: String,
    commitmentsText: () => '', userName: 'Test', ask: async () => answer, workdir: dir, own: dir, editBackupDir: path.join(HOME, 'CLU 2', 'Edit Backups'),
    onToolStop: (r) => stops.push(r) });
  const call = (name, args) => tools.find((t) => t.name === name).execute(args, undefined).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: e.message }));
  return { dir, calc, call, stops, nextTurn };
}
let n = 0;
const ok = (m) => { n++; console.log(`  ok ${m}`); };

// 1. The 19 repeated ambiguous edits (CI run 46787841559, test L1): the first is refused as ambiguous, the repeats are
//    refused without running, and the request is stopped with an explanation long before 19.
{
  const { calc, call, stops, nextTurn } = setup('loop');
  nextTurn();
  await call('read_file', { path: calc });
  const results = [];
  for (let i = 0; i < 19; i++) results.push(await call('edit_file', { path: calc, action: 'replace', target: 'return a;', text: 'return b;' }));
  assert.match(results[0].e, /2 times \(lines 3, 7\).*ambiguous/);
  assert.match(results[1].e, /This exact edit_file call already failed: The target text is in the file 2 times/);
  assert.equal(stops.length, 1, 'stopped once');
  assert.match(stops[0], /^I stopped after 5 failed attempts at this\. The last problem: The target text is in the file 2 times \(lines 3, 7\)/);
  const stoppedAt = results.findIndex((r) => /^Stopped trying/.test(r.e));
  assert.equal(stoppedAt, 5, 'the 6th call on is refused outright');
  assert.ok(results.slice(5).every((r) => /^Stopped trying/.test(r.e)));
  assert.equal(fs.readFileSync(calc, 'utf8'), CALC, 'file unchanged');
  // A new request starts fresh.
  nextTurn();
  const again = await call('edit_file', { path: calc, action: 'replace', target: 'function first(a, b) {\n  return a;', text: 'function first(a, b) {\n  return b;' });
  assert.ok(again.ok, again.e);
  ok('19 identical ambiguous edits: refused, repeats not run, request stopped after 5 with the reason; next request fresh');
}

// 2. A refused edit followed by a whole-file overwrite (CI round 1): write_file isn't used in edit_file's place.
{
  const { dir, calc, call, nextTurn } = setup('overwrite');
  nextTurn();
  await call('read_file', { path: calc });
  const e = await call('edit_file', { path: calc, action: 'replace', target: 'return a;', text: 'return b;' });
  assert.match(e.e, /ambiguous/);
  const w = await call('write_file', { path: calc, content: 'return b;' });
  assert.match(w.e, /edit_file on .*calc\.js failed in this request .*write_file would replace the whole file, so it isn't used in its place/);
  assert.equal(fs.readFileSync(calc, 'utf8'), CALC, 'not overwritten');
  // A new file is still fine to write.
  const fresh = await call('write_file', { path: path.join(dir, 'notes.txt'), content: 'hi' });
  assert.ok(fresh.ok, fresh.e);
  ok('a refused edit_file is never followed by a whole-file write_file of that file');
}

// 3. Guessed paths (CI round 1: /home/runner/calc.js, /home/name/project/...): a missing file says not to guess and
//    where to look; an existing file that wasn't read or found isn't edited.
{
  const { dir, calc, call, nextTurn } = setup('guess');
  nextTurn();
  const missing = await call('edit_file', { path: '/home/runner/calc.js', action: 'replace', target: 'a', text: 'b' });
  assert.match(missing.e, /doesn't exist\. Don't guess paths: find_files looks in your working folder \(.*guess\)/);
  const r = await call('read_file', { path: 'calc.js' });
  assert.match(r.e, /calc\.js doesn't exist\. Don't guess paths/);
  nextTurn();
  const unread = await call('edit_file', { path: calc, action: 'replace', target: 'function first', text: 'function one' });
  assert.match(unread.e, /^Read .*calc\.js first with read_file \(or find it with find_files\)/);
  assert.equal(fs.readFileSync(calc, 'utf8'), CALC);
  // Found by find_files counts as established, as does read_file.
  const found = await call('find_files', { pattern: 'calc.js' });
  assert.match(found.v, /src\/calc\.js/);
  const now = await call('edit_file', { path: calc, action: 'replace', target: 'function first', text: 'function one' });
  assert.ok(now.ok, now.e);
  ok('guessed paths: a missing one says where to look; an unread one is not edited until found or read');
}

// 4. read_file numbers its lines; a target copied with the numbers still matches.
{
  const { calc, call, nextTurn } = setup('numbers');
  nextTurn();
  const r = await call('read_file', { path: calc });
  assert.equal(r.v, '1\t// calc\n2\tfunction first(a, b) {\n3\t  return a;\n4\t}\n5\t\n6\tfunction pick(a, b) {\n7\t  return a;\n8\t}');
  const e = await call('edit_file', { path: calc, action: 'replace', target: '2\tfunction first(a, b) {\n3\t  return a;', text: 'function first(a, b) {\n  return b;' });
  assert.ok(e.ok, e.e);
  assert.match(fs.readFileSync(calc, 'utf8'), /function first\(a, b\) \{\n {2}return b;/);
  ok('read_file shows line numbers (multiply on line 6 is countable); targets copied with them still match');
}

// 5. After a safety refusal, no other way to change the same file: not edit_file, not write_file, not a command.
{
  const { dir, call, nextTurn } = setup('safety');
  const env = path.join(dir, '.env');
  fs.writeFileSync(env, 'KEY=1\n');
  nextTurn();
  const w = await call('write_file', { path: env, content: 'KEY=2\n' });
  assert.match(w.e, /^Blocked for safety/);
  const e = await call('edit_file', { path: env, action: 'replace', target: 'KEY=1', text: 'KEY=2' });
  assert.match(e.e, /was refused for safety earlier in this request.*won't try another way/);
  const c = await call('run_command', { command: `sed -i s/1/2/ ${env}` });
  assert.match(c.e, /was refused for safety earlier in this request/);
  assert.equal(fs.readFileSync(env, 'utf8'), 'KEY=1\n');
  ok('a safety refusal ends every workaround on that file in the request (edit_file, write_file, run_command)');
}
// The user's "no" counts the same.
{
  const { call, nextTurn } = setup('saidno', { answer: null });
  const other = path.join(HOME, 'Documents', 'plan.txt');
  fs.mkdirSync(path.dirname(other), { recursive: true }); fs.writeFileSync(other, 'plan\n');
  nextTurn();
  await call('read_file', { path: other });
  const e = await call('edit_file', { path: other, action: 'replace', target: 'plan', text: 'x' });
  assert.match(e.e, /said no/);
  const w = await call('write_file', { path: other, content: 'x' });
  assert.match(w.e, /refused for safety earlier|isn't used in its place/);
  assert.equal(fs.readFileSync(other, 'utf8'), 'plan\n');
  ok('after the user says no, the same change is not tried another way');
}

// 6. The guard on its own: limits per target and per request, scopes, onStop once.
{
  let scope = 1; const stops = [];
  const g = createToolGuard({ scope: () => scope, target: (name, a) => a?.path ?? null, exists: () => true, onStop: (r) => stops.push(r) });
  let i = 0;
  const flaky = g.wrap({ name: 'read_file', execute: async ({ path: p }) => { i++; throw new Error(`no ${p}`); } });
  for (const p of ['a', 'b', 'c', 'd']) await assert.rejects(flaky.execute({ path: p }));
  assert.equal(stops.length, 0, '4 different failures: not yet');
  await assert.rejects(flaky.execute({ path: 'e' }));
  assert.equal(stops.length, 1); assert.equal(i, 5);
  await assert.rejects(flaky.execute({ path: 'f' }), /^Error: Stopped trying/);
  assert.equal(i, 5, 'not run once stopped');
  scope = 2;
  const tries = g.wrap({ name: 'web_fetch', execute: async () => { throw new Error('HTTP 500'); } });
  for (let k = 0; k < GUARD_LIMITS.perTarget; k++) await assert.rejects(tries.execute({ path: 'x', n: k }));
  await assert.rejects(tries.execute({ path: 'x', n: 99 }), /already failed 3 times on x/);
  assert.equal(stops.length, 1, 'web tools don\'t stop the request, only their own target');
  const fine = g.wrap({ name: 'read_file', execute: async () => 'ok' });
  assert.equal(await fine.execute({ path: 'ok' }), 'ok', 'successes are untouched');
  ok('limits: 3 failures per target, 5 file/command failures per request, onStop once, new scope per request');
}

// 6b. Progress resets: an agent runs a failing test, fixes the code, and runs the same test again (allowed); without a
//     fix in between, the same failing command is not run again.
{
  const g = createToolGuard({ scope: () => 1, target: (name, a) => (name === 'run_command' ? a.command : a?.path ?? null) });
  let fixed = false;
  const cmd = g.wrap({ name: 'run_command', execute: async () => { if (!fixed) throw new Error('Exit 1\n1 test failed'); return 'all passed'; } });
  const write = g.wrap({ name: 'write_file', execute: async () => { fixed = true; return 'Wrote it.'; } });
  await assert.rejects(cmd.execute({ command: 'npm test' }), /Exit 1/);
  await assert.rejects(cmd.execute({ command: 'npm test' }), /This exact run_command call already failed/);
  await write.execute({ path: 'src/x.js', content: 'fix' });
  assert.equal(await cmd.execute({ command: 'npm test' }), 'all passed', 'after a fix, the same test runs again');
  ok('progress (a successful change) lets a failed command run again; repeats without progress are refused');
}

// 7. The agents' tools are guarded too (agentrun builds them with createTools and ends the run on onToolStop).
{
  const src = fs.readFileSync(new URL('../agentrun.mjs', import.meta.url), 'utf8');
  assert.match(src, /onToolStop: \(reason\) => \{ if \(!toolStopped\) \{ toolStopped = reason; ctl\?\.abort\(\); \} \}/);
  assert.match(src, /if \(toolStopped\) return end\(false, toolStopped\);/);
  const side = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
  assert.match(side, /onToolStop = \(reason\) => \{ if \(toolStopped\) return; toolStopped = reason; stalled = true; logLine\('tool_stop'/);
  ok('chat and background agents both end a guarded request with its reason');
}
console.log(`tool guard: ${n} checks passed`);
