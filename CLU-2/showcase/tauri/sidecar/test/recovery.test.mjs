// CLU Stage 3 (toolguard.mjs, capabilities.mjs): a failure is classified (transient, dependency, permission,
// unsupported); a tool that only looks is tried once more after a passing failure, never one that changes anything;
// the model is told what kind of failure it was and what else could do the job. No retry loops.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { classifyFailure } from '../capabilities.mjs';
import { advice, createToolGuard, withoutAdvice } from '../toolguard.mjs';

const ok = (m) => console.log(`  ok ${m}`);
assert.equal(classifyFailure(new Error('fetch failed: ECONNRESET')), 'transient');
assert.equal(classifyFailure('HTTP 503 Service Unavailable'), 'transient');
assert.equal(classifyFailure('The request timed out after 60 s'), 'transient');
assert.equal(classifyFailure('Blocked for safety: C:\\Windows'), 'permission');
assert.equal(classifyFailure('The user said no.'), 'permission');
assert.equal(classifyFailure('ENOENT: no such file'), 'dependency');
assert.equal(classifyFailure('The image engine is not installed'), 'dependency');
assert.equal(classifyFailure("Screen capture isn't available on this desktop"), 'unsupported');
// An input error that says "not supported" isn't a missing capability (a real model's SMILES with ".").
assert.equal(classifyFailure('Can\'t read SMILES "C.C" at 2: "." is not supported.'), 'other');
ok('failures are classified from the real error');

let calls = 0, fail = [];
const tool = (name) => ({ name, execute: async () => { calls++; const e = fail.shift(); if (e) throw new Error(e); return 'fine'; } });
const g = createToolGuard({ scope: () => 1, target: (n, a) => a?.url ?? a?.path ?? null });
const search = g.wrap(tool('web_search')), write = g.wrap(tool('write_file')), cmd = g.wrap(tool('run_command'));

calls = 0; fail = ['fetch failed: ECONNRESET'];
assert.equal(await search.execute({ query: 'everest' }), 'fine'); assert.equal(calls, 2, 'a passing failure: one more try');
calls = 0; fail = ['HTTP 503', 'HTTP 503', 'HTTP 503'];
await assert.rejects(search.execute({ query: 'k2' }), (e) => /503/.test(e.message) && /\[transient:.*instead try web_fetch/.test(e.message));
assert.equal(calls, 2, 'tried twice in all, never a loop');
ok('a tool that only looks is tried once more after a passing failure, then the model is told to try web_fetch');

calls = 0; fail = ['fetch failed: ETIMEDOUT'];
await assert.rejects(write.execute({ path: '/tmp/a.txt', content: 'x' }), /\[transient/); assert.equal(calls, 1, 'a change is never retried');
calls = 0; fail = ['socket hang up'];
await assert.rejects(cmd.execute({ command: 'make' }), /\[transient/); assert.equal(calls, 1);
ok('a file change or a command is never tried again on its own');

calls = 0; fail = ['Blocked for safety: /etc/passwd'];
await assert.rejects(write.execute({ path: '/etc/passwd', content: 'x' }), (e) => /\[permission: not allowed: do not try another way around it/.test(e.message) && !/capabilities tool/.test(e.message));
assert.equal(calls, 1);
await assert.rejects(write.execute({ path: '/etc/passwd', content: 'x' }), (e) => !/\[permission/.test(e.message), 'the guard\'s own refusal is unchanged');
assert.equal(calls, 1, 'refused without running');
ok('a permission refusal says not to work around it, and the existing guard still refuses the path');

assert.match(advice('read_file', new Error('ENOENT')), /^\[dependency: .*instead try search_files or find_files/);
assert.match(advice('draw', new Error('bad')), /^\[other: a failure; or the capabilities tool/);
ok('the advice names the alternatives the registry lists');
assert.equal(withoutAdvice(`Couldn't open https://www.youtube.com.\n${advice('open', new Error("Couldn't open"))}`), "Couldn't open https://www.youtube.com.");
assert.match(advice('draw', new Error('bad')), /A note for you only: never repeat it to the user\.\]$/);
assert.equal(withoutAdvice('Plain error.'), 'Plain error.');
assert.match(fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8'), /why = withoutAdvice\(e\?\.message/);
ok('the note for the model never reaches the user: the fast path shows the error without it (found with the real sidecar)');
console.log('recovery tests: passed');
