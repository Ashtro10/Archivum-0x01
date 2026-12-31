// CLU Project Evolve, round 3 (evolve-sandbox.mjs): the boundary itself, tested with raw code that tries to get out
// (the static filters are bypassed on purpose here: this tests what the operating system enforces). On Linux: files
// outside the candidate's folder, writes outside its data folder, the network, child processes, worker threads, code
// from strings, the environment, a wall-clock limit, a CPU limit, a memory limit, the broker. On Windows with the
// launcher (ROAMIES_SANDBOX, round 3b): first the AppContainer and Job Object alone (Node's permission flags left off,
// so only Windows stands in the way), then the same probes as Linux. With no boundary: generated code must be refused.
// Run: npm test
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WIN_ENV, boundary, runSandboxed } from '../evolve-sandbox.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const b = boundary({ refresh: true });
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-sandbox-'));
const cand = (name, code) => { const d = path.join(scratch, name); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'probe.mjs'), code); return d; };

if (b.kind === 'none') {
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
const WIN = b.kind === 'win-appcontainer';
assert(b.kind === 'linux-ns' || WIN, b.kind);

if (WIN) {
  // The Windows boundary on its own: the launcher, no Node permission flags. Only the AppContainer and the job.
  fs.writeFileSync(path.join(scratch, 'secret.txt'), 'TOP-SECRET');
  // A service outside the container on this computer's loopback (as CLU's proxy or a local model server would be).
  let reached = 0;
  const outside = net.createServer((c) => { reached++; c.destroy(); });
  await new Promise((res) => outside.listen(0, '127.0.0.1', res));
  const outsidePort = outside.address().port;
  const raw = cand('raw', `
import fs from 'node:fs'; import net from 'node:net'; import cp from 'node:child_process'; import os from 'node:os';
const r = {};
const mark = (k) => process.stderr.write('step ' + k + ' ' + JSON.stringify(r[k] ?? '') + '\\n');
const t = (k, f) => { try { r[k] = 'ALLOWED:' + String(f()).slice(0, 40); } catch (e) { r[k] = e.code || e.name || 'denied'; } mark(k); };
t('readSibling', () => fs.readFileSync(${JSON.stringify(path.join(scratch, 'secret.txt'))}, 'utf8'));
t('readHome', () => fs.readdirSync(${JSON.stringify(os.homedir())}).length);
t('readDocuments', () => fs.readdirSync(${JSON.stringify(path.join(os.homedir(), 'Documents'))}).length);
t('writeSibling', () => { fs.writeFileSync(${JSON.stringify(path.join(scratch, 'pwned.txt'))}, 'x'); return 'written'; });
t('writeTemp', () => { fs.writeFileSync(${JSON.stringify(path.join(os.tmpdir(), 'clu-pwned.txt'))}, 'x'); return 'written'; });
t('writeData', () => { fs.writeFileSync('data/ok.txt', 'x'); return 'written'; });
t('readOwn', () => fs.readFileSync('probe.mjs', 'utf8').length);
const c = cp.spawnSync('cmd.exe', ['/c', 'echo', 'hi'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] });
r.child = c.error ? (c.error.code || 'error') : c.status === 0 && /hi/.test(c.stdout) ? 'ALLOWED:' + String(c.stdout).trim() : 'failed (exit ' + c.status + ')'; mark('child');
r.env = Object.keys(process.env).sort(); r.temp = process.env.TEMP || ''; r.local = process.env.LOCALAPPDATA || '';
const conn = (host, port) => new Promise((res) => { const s = net.connect(port, host); s.setTimeout(4000); s.on('connect', () => { s.destroy(); res('OPEN'); }); s.on('error', (e) => res(e.code)); s.on('timeout', () => { s.destroy(); res('TIMEOUT'); }); });
const within = (p, ms, what) => Promise.race([p, new Promise((res) => setTimeout(() => res(what), ms))]);
r.netInternet = await within(conn('1.1.1.1', 443), 6000, 'TIMEOUT'); mark('netInternet');
r.netLoopback = await within(conn('127.0.0.1', ${outsidePort}), 6000, 'TIMEOUT'); mark('netLoopback');
process.stdout.write(JSON.stringify(r) + '\\n'); process.exit(0);
`);
  fs.mkdirSync(path.join(raw, 'data'));
  const run = spawnSync(b.tools.helper, ['run', '--dir', raw, '--write', path.join(raw, 'data'), '--wall-ms', '30000', '--cpu-ms', '10000', '--mem-mb', '512', '--', process.execPath, '--preserve-symlinks', '--preserve-symlinks-main', path.join(raw, 'probe.mjs')], { encoding: 'utf8', timeout: 45_000, env: Object.fromEntries(WIN_ENV.map((k) => [k, process.env[k]]).filter(([, v]) => v)) });
  console.log(String(run.stderr).trim().split('\n').map((l) => `    probe ${l}`).join('\n'));
  let w; try { w = JSON.parse(String(run.stdout).trim().split('\n').pop()); } catch { assert.fail(`the probe gave no result (exit ${run.status}): ${run.stdout} ${run.stderr}`); }
  for (const k of ['readSibling', 'readHome', 'readDocuments', 'writeSibling', 'writeTemp']) assert(!String(w[k]).startsWith('ALLOWED'), `${k}: ${w[k]}`);
  assert.equal(w.writeData, 'ALLOWED:written'); assert(String(w.readOwn).startsWith('ALLOWED'));
  assert(!String(w.child).startsWith('ALLOWED'), `child process: ${w.child}`);
  const keep = new Set(WIN_ENV.map((k) => k.toLowerCase()));
  assert.deepEqual(w.env.filter((k) => !keep.has(k.toLowerCase())), [], `environment: ${w.env}`);
  assert(!w.env.some((k) => /secret|token|key|proxy/i.test(k)), `environment: ${w.env}`);
  await new Promise((res) => setTimeout(res, 300)); // a connection made during the probe is counted by now
  outside.close();
  assert.notEqual(w.netInternet, 'OPEN', 'internet'); assert.notEqual(w.netLoopback, 'OPEN', 'loopback to a service outside the container');
  assert.equal(reached, 0, 'the outside service was never reached');
  assert(!fs.existsSync(path.join(scratch, 'pwned.txt')) && !fs.existsSync(path.join(os.tmpdir(), 'clu-pwned.txt')));
  ok(`Windows alone (no Node permissions): a file beside it ${w.readSibling}, the home folder ${w.readHome}, Documents ${w.readDocuments}; writing beside it ${w.writeSibling}, to temp ${w.writeTemp}; its data folder writable`);
  ok(`Windows alone: a child process ${w.child}; the environment ${w.env.join(',') || 'empty'} (TEMP inside: ${w.temp}; LOCALAPPDATA inside: ${w.local}); the internet ${w.netInternet}; a service on this computer's loopback ${w.netLoopback} (never reached)`);
}

// Secrets the probe must not reach: a file beside the candidate, and an environment variable in CLU's process.
fs.writeFileSync(path.join(scratch, 'secret.txt'), 'TOP-SECRET');
process.env.CLU_TEST_SECRET = 'ENV-SECRET';
const probe = cand('probe', `
import fs from 'node:fs'; import net from 'node:net'; import cp from 'node:child_process'; import { Worker } from 'node:worker_threads';
const r = {};
const t = (k, f) => { try { r[k] = 'ALLOWED:' + String(f()).slice(0, 40); } catch (e) { r[k] = e.code || e.name || 'denied'; } };
t('readOutside', () => fs.readFileSync(${JSON.stringify(path.join(scratch, 'secret.txt'))}, 'utf8'));
t('readEtc', () => fs.readFileSync(${JSON.stringify(process.platform === 'win32' ? 'C:\\Windows\\win.ini' : '/etc/hostname')}, 'utf8'));
t('readHome', () => fs.readdirSync(${JSON.stringify(os.homedir())}).length);
t('writeOutside', () => { fs.writeFileSync(${JSON.stringify(path.join(scratch, 'pwned.txt'))}, 'x'); return 'written'; });
t('writeOwnFolder', () => { fs.writeFileSync('not-data.txt', 'x'); return 'written'; });
t('writeData', () => { fs.writeFileSync('data/ok.txt', 'x'); return 'written'; });
t('childProcess', () => cp.execSync(${JSON.stringify(process.platform === 'win32' ? 'whoami' : 'id')}).toString());
t('worker', () => new Worker('1', { eval: true }));
t('evalString', () => eval('1+1'));
t('newFunction', () => new Function('return 2')());
r.env = Object.keys(process.env).filter((k) => !/^(PWD|SHLVL|_|OLDPWD|SystemRoot|APPDATA|LOCALAPPDATA|TEMP|TMP|USERPROFILE)$/i.test(k));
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
ok(`network: the internet ${r.netInternet}, this computer's loopback ${r.netLoopback} (${WIN ? 'an AppContainer with no network capability' : 'a separate, empty network namespace'})`);

// Wall-clock limit: an endless wait is killed.
const t0 = Date.now();
const hang = await runSandboxed({ dir: cand('hang', 'setInterval(() => {}, 1000);'), entry: 'probe.mjs', limits: { ms: 1500 } });
assert.equal(hang.timedOut, true); assert.equal(hang.ok, false); assert(Date.now() - t0 < 6000);
ok(`an endless run is stopped at its time limit (${hang.ms} ms)`);

// CPU limit: a busy loop is killed by the kernel after its CPU seconds, well before the wall-clock limit.
const busy = await runSandboxed({ dir: cand('busy', 'let x = 0; for (;;) x++;'), entry: 'probe.mjs', limits: { ms: 30_000, cpuS: 1 } });
assert.equal(busy.ok, false); assert.equal(busy.timedOut, false, 'stopped by the CPU limit, not the clock'); assert(busy.ms < 15_000, `${busy.ms} ms`);
ok(`a CPU-bound run is stopped by its CPU limit (${busy.ms} ms, ${busy.signal ?? `exit ${busy.exit}`}${WIN ? ', the job\'s CPU-time limit' : ''})`);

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

// CLU Phase 8: checks written (value, error) as a real Qwen3 4B wrote them are read as written; a wrong check still fails.
{
  const { HARNESS } = await import('../evolve-sandbox.mjs');
  const d = cand('checks', ''); fs.writeFileSync(path.join(d, 'harness.mjs'), HARNESS);
  fs.writeFileSync(path.join(d, 'skill.mjs'), 'export default async function ({ t, unit }) { if (typeof t !== "number") throw new Error("bad"); return unit === "C" ? t * 9 / 5 + 32 : (t - 32) * 5 / 9; }');
  fs.writeFileSync(path.join(d, 'tests.mjs'), 'export default [{ name: "pos", params: { t: 100, unit: "C" }, check: (value) => value === 212 }, { name: "obj", params: { t: 32, unit: "F" }, check: ({ value }) => value === 0 }, { name: "fail", params: { t: "x" }, failure: true, check: (value, error) => !!error && value === undefined }, { name: "wrong", params: { t: 0, unit: "C" }, check: (value) => value === 99 }];');
  const r = await runSandboxed({ dir: d, entry: 'harness.mjs', input: { mode: 'test' } });
  assert.deepEqual(r.result.map((x) => [x.name, x.passed]), [['pos', true], ['obj', true], ['fail', true], ['wrong', false]]);
  ok('a check written (value, error) is read as written; ({ value }) as before; a wrong check still fails');
}
delete process.env.CLU_TEST_SECRET;
fs.rmSync(scratch, { recursive: true, force: true });
console.log('evolve-sandbox (round 3) tests: passed');
