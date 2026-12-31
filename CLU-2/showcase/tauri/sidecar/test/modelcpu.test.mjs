// CLU Stage 8 (modelcpu.mjs, budget.mjs): a model on this computer still reading a long prompt isn't taken for a
// hung one, reading or writing (Ollama sends a tool call whole). The limit is extended a minute at a time (at most 15 more) while the model server uses the
// processor; idle or unknown, it stalls as before. Found with a real Qwen3 4B: Ollama was 88% through a 12,792-token
// prompt when the fixed 531 s limit ended it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { phasedWatch } from '../budget.mjs';
import { cpuBusyCheck, serverCpuSeconds, SERVER_NAMES } from '../modelcpu.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ext = { stepMs: 40, maxMs: 120 };

// Busy: extended in steps up to the most, then it stalls (a server stuck at 100% still ends).
let stalls = [], extended = [];
let w = phasedWatch({ readMs: () => 30, gapMs: 1000, busy: async () => true, extend: ext, onExtend: (ms) => extended.push(ms), onStall: (p) => stalls.push(p) });
await sleep(30 + 40 * 3 + 80);
assert.deepEqual(extended, [40, 80, 120]); assert.deepEqual(stalls, ['reading']);
ok('busy: the reading limit is extended step by step, and still ends at the most');

// The model answers during an extension: no stall, writing starts.
stalls = []; extended = []; let firstMs = null;
w = phasedWatch({ readMs: () => 30, gapMs: 1000, busy: async () => true, extend: ext, onExtend: (ms) => extended.push(ms), onStall: (p) => stalls.push(p), onFirst: (ms) => { firstMs = ms; } });
await sleep(55); w.event({ type: 'text_delta' }); await sleep(120); w.stop();
assert.deepEqual(stalls, []); assert.equal(extended.length, 1); assert(firstMs >= 30);
ok('a model that answers during an extension carries on (the first word after the limit is kept)');

for (const b of [async () => false, async () => null, async () => { throw new Error('x'); }]) {
  stalls = []; extended = [];
  phasedWatch({ readMs: () => 30, gapMs: 1000, busy: b, extend: ext, onExtend: (ms) => extended.push(ms), onStall: (p) => stalls.push(p) });
  await sleep(60);
  assert.deepEqual([stalls, extended], [['reading'], []]);
}
stalls = []; extended = [];
phasedWatch({ readMs: () => 1000, gapMs: 30, busy: async () => true, extend: ext, onExtend: (ms, p) => extended.push([ms, p]), onStall: (p) => stalls.push(p) }).event({ type: 'text_delta' });
await sleep(30 + 40 * 3 + 80); assert.deepEqual(stalls, ['writing']); assert.deepEqual(extended, [[40, 'writing'], [80, 'writing'], [120, 'writing']]);
stalls = [];
phasedWatch({ readMs: () => 1000, gapMs: 30, busy: async () => false, extend: ext, onStall: (p) => stalls.push(p) }).event({ type: 'text_delta' });
await sleep(60); assert.deepEqual(stalls, ['writing']);
ok('idle, unknown or a failed check: it stalls as before; the silent gap once writing is extended the same way while the server works, up to the same most');

// Stop during the busy check: nothing fires afterwards.
stalls = []; extended = [];
const slow = phasedWatch({ readMs: () => 20, gapMs: 1000, busy: () => sleep(60).then(() => true), extend: ext, onExtend: (ms) => extended.push(ms), onStall: (p) => stalls.push(p) });
await sleep(35); slow.stop(); await sleep(120);
assert.deepEqual([stalls, extended], [[], []]);
ok('stopped during the check: nothing fires');

// The probe: Linux /proc, read from a fake tree (utime 14, stime 15 in clock ticks).
const proc = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-proc-'));
const put = (pid, name, u, s) => { fs.mkdirSync(path.join(proc, String(pid))); fs.writeFileSync(path.join(proc, String(pid), 'stat'), `${pid} (${name}) S 1 1 1 0 -1 4194560 100 0 0 0 ${u} ${s} 0 0 20 0 8 0 1 1 1`); };
put(10, 'ollama', 150, 50); put(11, 'llama-server', 1000, 0); put(12, 'bash', 9999, 9999); fs.mkdirSync(path.join(proc, 'self'));
assert.equal(await serverCpuSeconds({ platform: 'linux', proc }), 12);
assert.equal(await serverCpuSeconds({ platform: 'linux', proc: path.join(proc, '12') }), null);
assert.equal(await serverCpuSeconds({ platform: 'win32', runFn: async () => 'ollama|12.5\r\nollama_llama_server|100.25\r\nchrome|999\r\n' }), 112.75);
assert.equal(await serverCpuSeconds({ platform: 'darwin', runFn: async () => '/Applications/Ollama.app/Contents/Resources/ollama   1:02.50\nllama-server 1-00:00:01\nSafari 9:00.00\n' }), 62.5 + 86401);
assert(SERVER_NAMES.test('ollama.exe') && !SERVER_NAMES.test('chrome'));
fs.rmSync(proc, { recursive: true, force: true });
let s = 0, t = 0;
const chk = cpuBusyCheck({ sample: async () => s, now: () => t, minCores: 0.25 });
await sleep(5); t = 60_000; s = 30; assert.equal(await chk.busy(), true, '30 CPU-seconds in 60 s: busy');
t = 120_000; s = 31; assert.equal(await chk.busy(), false, '1 CPU-second in 60 s: idle');
ok('the probe reads each platform\'s process CPU time (Linux /proc, Windows Get-Process, macOS ps) for model servers only');

const side = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
assert.match(side, /const cpu = local && !override && onThisComputer\(\) \? cpuBusyCheck\(\) : null;/);
ok('used only for a model on this computer');
console.log('model CPU (watchdog) tests: passed');
