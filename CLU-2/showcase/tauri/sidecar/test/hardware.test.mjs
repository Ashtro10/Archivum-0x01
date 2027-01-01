// CLU's hardware detector and backend choice (hardware.mjs). Windows is simulated here with what its PowerShell call
// returns on three kinds of laptop (no real Windows machine in this test); the local run is real. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describeHardware, detect, fingerprint, imageBackends, recordBench, remember } from '../hardware.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const ps = (o) => async () => JSON.stringify({ os: 'Microsoft Windows 11 Home', build: '26100', cpu: 'X', cores: 8, threads: 16, vulkan: true, npus: [], ...o });
const ort = { listSupportedBackends: () => [{ name: 'cpu', bundled: true }, { name: 'dml', bundled: true }] };
// An AMD laptop with integrated Radeon graphics and an NPU (like the HP EliteBook 6 G1a: Ryzen AI 7 350, Radeon 860M)
const amd = await detect({ platform: 'win32', ort, runFn: ps({ gpus: [{ name: 'AMD Radeon(TM) 860M Graphics', vendor: 'Advanced Micro Devices, Inc.', driver: '32.0.21001.9', adapterRam: 536870912, dedicated: 536870912 }], npus: ['NPU Compute Accelerator Device'] }) });
assert.equal(amd.gpus[0].vendor, 'amd'); assert.equal(amd.gpus[0].integrated, true); assert.equal(amd.gpus[0].dedicatedGB, 0.5);
assert.deepEqual(amd.npus, ['NPU Compute Accelerator Device']); assert.equal(amd.vulkan, true); assert.deepEqual(amd.onnx, ['cpu', 'dml']);
assert.equal(amd.directx12.featureLevel, 'not measured');
amd.cpu.features = { avx2: true, avx512f: true };
assert.deepEqual(imageBackends(amd).map((b) => b.build), ['vulkan', 'cpu-avx512']);
assert.match(describeHardware(amd), /NPU: NPU Compute Accelerator Device \(present; no model is assumed to run on it\)/);
ok('an AMD laptop with integrated Radeon and an NPU: integrated GPU, 0.5 GB dedicated, Vulkan then the AVX-512 CPU build; the NPU listed, not assumed usable');
// An NVIDIA laptop
const nv = await detect({ platform: 'win32', ort, runFn: ps({ gpus: [{ name: 'Intel(R) UHD Graphics', vendor: 'Intel Corporation' }, { name: 'NVIDIA GeForce RTX 4060 Laptop GPU', vendor: 'NVIDIA', dedicated: 8589934592 }] }) });
nv.cpu.features = { avx2: true };
assert.deepEqual(imageBackends(nv).map((b) => b.build), ['cuda', 'vulkan', 'cpu-avx2']);
assert.equal(nv.gpus.find((g) => g.vendor === 'nvidia').dedicatedGB, 8);
// No usable GPU (Microsoft's basic adapter), an older CPU
const none = await detect({ platform: 'win32', ort, runFn: ps({ vulkan: true, gpus: [{ name: 'Microsoft Basic Display Adapter', vendor: 'Microsoft' }] }) });
none.cpu.features = { avx: true };
assert.equal(none.vulkan, false, 'the basic adapter is no Vulkan GPU');
assert.deepEqual(imageBackends(none).map((b) => b.build), ['cpu-avx']);
// PowerShell unavailable (a locked-down computer): still a usable answer
const locked = await detect({ platform: 'win32', ort, runFn: async () => '' });
assert.deepEqual(locked.gpus, []); assert.ok(imageBackends(locked).at(-1).build.startsWith('cpu-'));
ok('NVIDIA: CUDA, Vulkan, then CPU; no GPU or a blocked PowerShell: the CPU build that fits the instruction sets');
// Measured first
assert.deepEqual(imageBackends(amd, { 'cpu-avx512': 30, vulkan: 45 }).map((b) => [b.build, b.measured]), [['cpu-avx512', 30], ['vulkan', 45]], 'the faster measured build first, whatever the vendor');
assert.deepEqual(imageBackends(amd, { vulkan: 9 }).map((b) => b.build), ['vulkan', 'cpu-avx512']);
ok('benchmarks decide the order: a CPU build measured faster than Vulkan goes first');
// Per computer, and a new one noticed
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-hw-')); const file = path.join(dir, 'hardware.json');
const r1 = remember(file, amd); assert.equal(r1.isNew, true); assert.equal(r1.movedFrom, null);
recordBench(file, r1.fingerprint, 'vulkan', 12.5);
const r2 = remember(file, nv); assert.equal(r2.isNew, true); assert.equal(r2.movedFrom, r1.fingerprint, 'moved to another computer: noticed');
const r3 = remember(file, amd); assert.equal(r3.isNew, false); assert.deepEqual(r3.bench, { vulkan: 12.5 }, 'back on the first: its benchmarks kept');
assert.notEqual(fingerprint(amd), fingerprint(nv)); assert.ok(!JSON.stringify(JSON.parse(fs.readFileSync(file, 'utf8')).machines).includes(os.userInfo().username), 'no user name kept');
fs.rmSync(dir, { recursive: true, force: true });
ok('kept per computer: moving the drive to another computer is noticed; each keeps its own benchmarks');
// This computer, for real
const here = await detect();
assert.ok(here.cpu.threads > 0 && here.ram.totalGB > 0 && here.ms < 5000);
ok(`this computer, detected in ${here.ms} ms: ${here.cpu.model}, ${here.gpus.length} GPU(s), backends ${imageBackends(here).map((b) => b.build).join(', ')}`);
console.log('hardware tests: passed');
