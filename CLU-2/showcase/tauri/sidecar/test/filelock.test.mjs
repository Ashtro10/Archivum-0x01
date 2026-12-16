// CLU overhaul: a file lock left by a killed agent whose process id Windows has already given to another (live)
// process is taken over once it hasn't been touched for 3 s, and a working holder keeps its lock touched so it is
// never taken from it. Run: npm test
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withFileLock } from '../filetools.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-lock-')), file = path.join(dir, 'a.txt');
const lock = path.join(dir, 'locks', `${createHash('sha256').update(file).digest('hex').slice(0, 24)}.lock`);
fs.mkdirSync(path.dirname(lock), { recursive: true });
// A leftover lock naming a live process that isn't ours (the parent shell stands in for a reused pid), 10 s old.
fs.writeFileSync(lock, String(process.ppid));
const old = new Date(Date.now() - 10_000); fs.utimesSync(lock, old, old);
let t0 = Date.now();
assert.equal(await withFileLock(path.dirname(lock), file, async () => 'ran'), 'ran');
assert.ok(Date.now() - t0 < 1000, `taken over at once: ${Date.now() - t0} ms`);
ok('a stale lock naming a live but unrelated process is taken over');

// A holder that works for 4.5 s keeps its lock: a second caller waits for it rather than taking it over.
const order = [];
const slow = withFileLock(path.dirname(lock), file, async () => { order.push('slow start'); await new Promise((r) => setTimeout(r, 4500)); order.push('slow end'); });
await new Promise((r) => setTimeout(r, 100));
t0 = Date.now();
await withFileLock(path.dirname(lock), file, async () => { order.push('second'); });
await slow;
assert.deepEqual(order, ['slow start', 'slow end', 'second']);
assert.ok(Date.now() - t0 >= 4000, 'it waited for the working holder');
ok('a working holder keeps its lock past the 3 s stale time (it touches it as it works)');
fs.rmSync(dir, { recursive: true, force: true });
console.log('file lock (overhaul) tests: passed');
