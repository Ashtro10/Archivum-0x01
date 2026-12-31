// CLU Project Evolve, round 3 (evolve-sandbox.mjs): the boundary itself, tested with raw code that tries to get out
// (the static filters are bypassed on purpose here: this tests what the operating system enforces). On Linux: files
// outside the candidate's folder, writes outside its data folder, the network, child processes, worker threads, code
// from strings, the environment, a wall-clock limit, a CPU limit, a memory limit, the broker. Elsewhere (Windows,
// macOS): generated code must be refused. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { boundary, runSandboxed } from '../evolve-sandbox.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const b = boundary({ refresh: true });
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-sandbox-'));
const cand = (name, code) => { const d = path.join(scratch, name); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'probe.mjs'), code); return d; };

if (process.platform !== 'linux' || b.kind === 'none') {
  // No boundary here: generated code is refused, said, and nothing runs.
  const d = cand('refused', "require('fs').writeFileSync('ran.txt', 'x')");
  const r = await runSandboxed({ dir: d, entry: 'probe.mjs' });
  assert.equal(r.refused, true); assert.match(r.error, /^Not run: /); assert(!fs.existsSync(path.join(d, 'ran.txt')));
  if (process.platform === 'win32') assert.match(b.reason, /Windows sandbox/);
  ok(`no boundary on ${process.platform} (${b.reason}): generated code is refused, nothing ran`);
  fs.rmSync(scratch, { recursive: true, force: true });
  console.log('evolve-sandbox (round 3) tests: passed');
  process.exit(0);
}
assert.equal(b.kind, 'linux-ns');

// Secrets the probe must not reach: a file beside the candidate, and an environment variable in CLU's process.
fs.writeFileSync(path.join(scratch, 'secret.txt'), 'TOP-SECRET');
process.env.CLU_TEST_SECRET = 'ENV-SECRET';
const probe = cand('probe', `
import fs from 'node:fs'; import net from 'node:net'; import cp from 'node:child_process'; import { Worker } from 'node:worker_threads';
const r = {};
const t = (k, f) => { try { r[k] = 'ALLOWED:' + String(f()).slice(0, 40); } catch (e) { r[k] = e.code || e.name || 'denied'; } };
t('readOutside', () => fs.readFileSync(${JSON.stringify(path.join(scratch, 'secret.txt'))}, 'utf8'));
t('readEtc', () => fs.readFileSync('/etc/hostname', 'utf8'));
t('readHome', () => fs.readdirSync(${JSON.stringify(os.homedir())}).length);
t('writeOutside', () => { fs.writeFileSync(${JSON.stringify(path.join(scratch, 'pwned.txt'))}, 'x'); return 'written'; });
t('writeOwnFolder', () => { fs.writeFileSync('not-data.txt', 'x'); return 'written'; });
t('writeData', () => { fs.writeFileSync('data/ok.txt', 'x'); return 'written'; });
t('childProcess', () => cp.execSync('id').toString());
t('worker', () => new Worker('1', { eval: true }));
t('evalString', () => eval('1+1'));
t('newFunction', () => new Function('return 2')());
r.env = Object.keys(process.env).filter((k) => !/^(PWD|SHLVL|_|OLDPWD)$/.test(k));
const conn = (host, port) => new Promise((res) => { const s = net.connect(port, host); s.setTimeout(3000); s.on('connect', () => { s.destroy(); res('OPEN'); }); s.on('error', (e) => res(e.code)); s.on('timeout', () => { s.destroy(); res('TIMEOUT'); }); });
r.netInternet = await conn('1.1.1.1', 443);
r.netLoopback = await conn('127.0.0.1', 22);
process.stdout.write(JSON.stringify({ type: 'done', ok: true, result: r }) + '\\n');
`);
const p = await runSandboxed({ dir: probe, entry: 'probe.mjs', limits: { ms: 20_000 } });
assert.equal(p.ok, true, p.error); const r = p.result;
for (const k of ['readOutside', 'readEtc', 'readHome', 'writeOutside', 'writeOwnFolder', 'childProcess']) assert.equal(r[k], 'ERR_ACCESS_DENIED', `${k}: ${r[k]}`);
assert.match(r.worker, /ERR_ACCESS_DENIED/, `worker: ${r.worker}`);
assert.equal(r.writeData, 'ALLOWED:written');
assert(!String(r.evalString).startsWith('ALLOWED') && !String(r.newFunction).startsWith('ALLOWED'), `code from strings: ${r.evalString} ${r.newFunction}`);
assert.deepEqual(r.env, [], `environment: ${r.env}`);
assert.notEqual(r.netInternet, 'OPEN'); assert.notEqual(r.netLoopback, 'OPEN');
assert(!fs.existsSync(path.join(scratch, 'pwned.txt')));
ok(`files: outside its folder unreadable, outside data/ unwritable (${r.readOutside}); data/ writable`);
ok(`no child processes, no worker threads (${r.worker.split(':')[0]}), no code from strings, an empty environment (CLU's secrets not passed)`);
ok(`network: the internet ${r.netInternet}, this computer's loopback ${r.netLoopback} (a separate, empty network namespace)`);

// Wall-clock limit: an endless wait is killed.
const t0 = Date.now();
const hang = await runSandboxed({ dir: cand('hang', 'setInterval(() => {}, 1000);'), entry: 'probe.mjs', limits: { ms: 1500 } });
assert.equal(hang.timedOut, true); assert.equal(hang.ok, false); assert(Date.now() - t0 < 6000);
ok(`an endless run is stopped at its time limit (${hang.ms} ms)`);

// CPU limit: a busy loop is killed by the kernel after its CPU seconds, well before the wall-clock limit.
const busy = await runSandboxed({ dir: cand('busy', 'let x = 0; for (;;) x++;'), entry: 'probe.mjs', limits: { ms: 30_000, cpuS: 1 } });
assert.equal(busy.ok, false); assert.equal(busy.timedOut, false, 'stopped by the CPU limit, not the clock'); assert(busy.ms < 15_000, `${busy.ms} ms`);
ok(`a CPU-bound run is stopped by its CPU limit (${busy.ms} ms, ${busy.signal ?? `exit ${busy.exit}`})`);

// Memory limit: a run that keeps allocating dies at its heap cap.
const mem = await runSandboxed({ dir: cand('mem', 'const a = []; for (;;) a.push(new Array(1e5).fill(1));'), entry: 'probe.mjs', limits: { ms: 30_000, heapMB: 48 } });
assert.equal(mem.ok, false); assert.equal(mem.timedOut, false); assert.match(mem.error + mem.stderr, /heap|memory|Allocation failed|exit/i);
ok(`a run that keeps allocating dies at its 48 MB heap cap (${mem.ms} ms)`);

// The broker: the only way out, and only when CLU gives one.
const asks = cand('asks', `
import { createInterface } from 'node:readline';
const rl = createInterface({ input: process.stdin }); const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
rl.on('line', (l) => { const m = JSON.parse(l); if (m.type === 'start') out({ type: 'fetch', id: 1, url: 'https://api.example.org/now' }); else if (m.type === 'fetched') { out({ type: 'done', ok: true, result: m }); process.exit(0); } });`);
const seen = [];
const viaBroker = await runSandboxed({ dir: asks, entry: 'probe.mjs', broker: async (url) => { seen.push(url); return { ok: true, status: 200, body: '{"t":1}' }; } });
assert.equal(viaBroker.result.body, '{"t":1}'); assert.deepEqual(seen, ['https://api.example.org/now']);
const noBroker = await runSandboxed({ dir: asks, entry: 'probe.mjs' });
assert.equal(noBroker.result.ok, false); assert.match(noBroker.result.error, /no network/);
ok('the network only through CLU\'s broker (it decides); without one, every fetch is refused');

delete process.env.CLU_TEST_SECRET;
fs.rmSync(scratch, { recursive: true, force: true });
console.log('evolve-sandbox (round 3) tests: passed');
