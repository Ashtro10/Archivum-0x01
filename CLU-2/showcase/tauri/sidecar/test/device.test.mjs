// CLU subsystem 5: this computer and hand tracking (device.mjs, gesturepack.mjs, hands.mjs). The snapshot and the
// battery on each platform (from fixed readings); settings panels by name and alias on Windows, macOS and Linux; the
// device tools offered only for requests about this computer; Conversation Mode sends those to the full agent; the
// gesture pack refuses anything not matching its pins (tarball integrity, file hashes) and keeps nothing unverified;
// the Hands server: 127.0.0.1 only, Host checked, one-time code, token needed for CLU's data, strict CSP. Run: npm test
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs, { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { DEVICE_WORDS, PANELS, battery, describeSnapshot, opener, panelOf, snapshot } from '../device.mjs';
import { FILES, FROM_TARBALL, TARBALL, MODEL, TOTAL_BYTES, createGesturePack, untar } from '../gesturepack.mjs';
import { agendaOf, createHandsServer } from '../hands.mjs';
import { createToolSet } from '../tooldefer.mjs';
import { modeFor } from '../convo.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const src = (f) => readFileSync(fileURLToPath(new URL(`../${f}`, import.meta.url)), 'utf8');

// 1. Settings panels (the original's device.settings, on a desktop): names, the original's aliases, per platform.
assert.deepEqual(['wifi', 'Wi Fi', 'wi-fi', 'bluetooth', 'brightness', 'screen', 'volume', 'internet', 'nope'].map(panelOf), ['wifi', 'wifi', 'wifi', 'bluetooth', 'display', 'display', 'sound', 'network', null]);
assert.deepEqual(opener('wifi', 'win32'), ['cmd', ['/c', 'start', '', 'ms-settings:network-wifi']]);
assert.deepEqual(opener('bluetooth', 'darwin'), ['open', ['x-apple.systempreferences:com.apple.BluetoothSettings']]);
assert.deepEqual(opener('sound', 'linux'), ['gnome-control-center', ['sound']]);
assert.equal(opener('rm -rf /', 'linux'), null, 'only known panels: nothing from the request reaches a command');
for (const p of Object.values(PANELS)) assert(/^ms-settings:[a-z-]+$/.test(p.win) && /^x-apple\.systempreferences:[\w.?-]+$/.test(p.mac) && /^[a-z-]+$/.test(p.linux));
ok('settings panels: names and the original\'s aliases; a fixed address per platform; nothing else opens');

// 2. Battery and snapshot, from fixed readings.
const sys = { '/sys/class/power_supply': ['AC', 'BAT0'], AC: { type: 'Mains' }, BAT0: { type: 'Battery', capacity: '76', status: 'Charging' } };
const readDir = (p) => sys[p]; const readFile = (p) => { const [, , , , d, f] = p.split('/'); const v = sys[d]?.[f]; if (v == null) throw new Error('none'); return `${v}\n`; };
assert.deepEqual(await battery('linux', { readDir, readFile }), { percent: 76, charging: true });
assert.equal(await battery('linux', { readDir: () => ['AC'], readFile }), null, 'a desktop with no battery');
assert.deepEqual(await battery('darwin', { exec: async () => "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)	41%; discharging; 3:10 remaining present: true" }), { percent: 41, charging: false });
assert.deepEqual(await battery('darwin', { exec: async () => " -InternalBattery-0 (id=1)	100%; charged; 0:00 remaining" }), { percent: 100, charging: true });
assert.deepEqual(await battery('win32', { exec: async () => '{"EstimatedChargeRemaining":58,"BatteryStatus":2}' }), { percent: 58, charging: true });
assert.equal(await battery('win32', { exec: async () => '' }), null);
const s = await snapshot({ dataDir: '/x', statfs: () => ({ bavail: 1024, bsize: 1024 * 1024, blocks: 4096 }), bat: async () => ({ percent: 50, charging: false }) });
assert.deepEqual([s.storage, s.battery, s.processors > 0, s.memory.totalMB > 0], [{ freeMB: 1024, totalMB: 4096 }, { percent: 50, charging: false }, true, true]);
assert.match(describeSnapshot(s), /Storage \(the drive CLU's data is on\): 1\.0 GB free of 4\.0 GB\. Battery: 50%\./);
const real = await snapshot({ dataDir: os.tmpdir() });
assert(real.processors > 0 && real.storage?.totalMB > 0, 'this computer, for real');
ok('battery on Linux, macOS and Windows (and none); the snapshot, also of this computer');

// 3. The device tools are offered only for requests about this computer (or right after one); Conversation Mode
// sends those requests to the full agent; nothing else changes.
for (const t of ["what's my battery at", 'open the wifi settings', 'how much disk space is left', 'is bluetooth on', 'turn down the brightness']) assert(DEVICE_WORDS.test(t), t);
for (const t of ['hello', 'what do you remember about me', 'tell me about the war of 1812', 'I charge forward']) assert(!DEVICE_WORDS.test(t), t);
const side = src('sidekick.mjs');
assert.match(side, /\(DEVICE_TOOLS\.has\(name\) && !DEVICE_WORDS\.test\(words\) && !DEVICE_TOOL_LIST\.some\(\(d\) => usedLately\(msgs, d\)\)\)/);
const fake = ['read_file', 'device_status', 'open_settings'].map((name) => ({ name, description: name, parameters: {}, execute: async () => '' }));
const ts = createToolSet(fake, { deferred: [], hidden: (n, w) => n !== 'read_file' && !DEVICE_WORDS.test(w) });
ts.set({ words: 'hello' }); assert.deepEqual(ts.tools.map((t) => t.name), ['read_file']);
ts.set({ words: 'how is my battery' }); assert.deepEqual(ts.tools.map((t) => t.name), ['read_file', 'device_status', 'open_settings']);
assert.deepEqual(['how is my battery?', 'open wifi settings', 'hello there', 'how much free space do I have'].map((t) => modeFor(t).mode), ['thinking', 'thinking', 'conversation', 'thinking']);
ok('device tools only for requests about this computer; Conversation Mode hands those to the full agent');

// 4. The gesture pack: the original's pins; refuses a tarball that fails npm's integrity, a file that fails its pin;
// keeps nothing unverified; serves only pinned names.
assert.equal(TOTAL_BYTES, 17_589_787);
assert.deepEqual(FILES.map((f) => f.name), ['vision_bundle.mjs', 'vision_wasm_internal.js', 'vision_wasm_internal.wasm', 'hand_landmarker.task']);
const tarOf = (entries) => { // a minimal ustar archive, gzipped
  const parts = [];
  for (const [name, data] of entries) {
    const h = Buffer.alloc(512); h.write(name, 0); h.write('0000644\0', 100); h.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124); h.write('ustar\0', 257);
    parts.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  return zlib.gzipSync(Buffer.concat([...parts, Buffer.alloc(1024)]));
};
const t = untar(tarOf([['package/a.txt', Buffer.from('aaa')], ['package/wasm/b.bin', Buffer.from([1, 2, 3, 4])]]), ['package/wasm/b.bin']);
assert.deepEqual([...t.keys()], ['package/wasm/b.bin']); assert.deepEqual([...t.get('package/wasm/b.bin')], [1, 2, 3, 4]);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-gp-'));
const asked = [];
const pack = createGesturePack({ dir: () => dir, fetchImpl: async (u) => { asked.push(u); return { ok: true, arrayBuffer: async () => tarOf([['package/vision_bundle.mjs', Buffer.from('evil')]]) }; } });
assert.equal(pack.status().installed, false);
assert.match(await pack.install(), /does not match npm's published integrity/);
assert.deepEqual(asked, [TARBALL], 'stopped at the tarball; the model was never fetched');
assert.deepEqual(fs.readdirSync(dir), [], 'nothing kept');
assert.match(pack.status().progress, /^Failed: /);
const src2 = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-gp-src-'));
for (const f of FILES) fs.writeFileSync(path.join(src2, f.name), Buffer.alloc(f.size));
assert.throws(() => pack.installFrom(src2), /does not match its pinned hash/);
assert.equal(pack.file('vision_bundle.mjs'), null); assert.equal(pack.file('../../etc/passwd'), null); assert.equal(pack.file('hands.html'), null);
assert.deepEqual(Object.values(FROM_TARBALL), FILES.slice(0, 3).map((f) => f.name));
assert.equal(MODEL, 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task');
ok('gesture pack: the original\'s pins; a bad tarball or file refused, nothing kept, the model not fetched; only pinned names served');

// 5. The agenda (the original's DeviceRoutes.agenda) from CLU's commitments.
const day = new Date(2026, 11, 9, 0, 0).getTime(), H = 3_600_000;
const a = agendaOf([{ id: 'a', text: 'Dentist', due: day + 15 * H, status: 'open' }, { id: 'b', text: 'Call mum', due: day + 33 * H, status: 'open' }, { id: 'c', text: 'Old', due: day - 5 * H, status: 'open' },
  { id: 'd', text: 'Someday', due: null, status: 'open' }, { id: 'e', text: 'Done', due: day + 16 * H, status: 'done' }, { id: 'f', text: 'Later', due: day + 60 * H, status: 'open' }], day + 10 * H);
assert.deepEqual(a.items.map((i) => [i.title, i.day]), [['Dentist', 'today'], ['Call mum', 'tomorrow']]);
assert.deepEqual([a.overdue, a.undated], [1, 1]);
ok('agenda: today and tomorrow, in order; overdue and undated counted; finished ones left out');

// 6. The Hands server.
const req = (port, p, { method = 'GET', host = `127.0.0.1:${port}`, headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { Host: host, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers } }, (res) => {
    const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(c).toString() }));
  });
  r.on('error', reject); if (body) r.write(JSON.stringify(body)); r.end();
});
const hands = createHandsServer({ dir: new URL('../hands/', import.meta.url), pack, views: { status: () => ({ state: 'ready' }), agenda: () => a, device: async () => s } });
const { url, port } = await hands.start();
const code = /#code=([\w-]+)$/.exec(url)[1];
assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/#code=[\w-]{20,}$/);
const page = await req(port, '/');
assert.equal(page.status, 200); assert.match(page.body, /CLU · Hands/);
assert.match(page.headers['content-security-policy'], /default-src 'none'; script-src 'self' 'wasm-unsafe-eval'/);
assert.equal((await req(port, '/', { host: 'evil.example:80' })).status, 421, 'another host (DNS rebinding) refused');
assert.equal((await req(port, '/v1/status')).status, 401, 'no token, no data');
assert.equal((await req(port, '/v1/session', { method: 'POST', body: { code: 'x'.repeat(code.length) } })).status, 403, 'a wrong code');
assert.equal((await req(port, '/v1/session', { method: 'POST', body: { code } })).status, 403, 'and the right one is gone after a wrong try');
const again = await hands.start(), code2 = /#code=([\w-]+)$/.exec(again.url)[1];
assert.equal((await req(port, '/v1/session', { method: 'POST', body: { code: code2 }, headers: { Origin: 'http://evil.example' } })).status, 403, 'another site\'s page can\'t use it');
const third = await hands.start(), code3 = /#code=([\w-]+)$/.exec(third.url)[1];
const sess = await req(port, '/v1/session', { method: 'POST', body: { code: code3 } });
const token = JSON.parse(sess.body).token;
assert.equal((await req(port, '/v1/session', { method: 'POST', body: { code: code3 } })).status, 403, 'single use');
const auth = { Authorization: `Bearer ${token}` };
assert.deepEqual(JSON.parse((await req(port, '/v1/status', { headers: auth })).body), { state: 'ready' });
assert.equal(JSON.parse((await req(port, '/v1/agenda', { headers: auth })).body).items.length, 2);
assert.equal(JSON.parse((await req(port, '/v1/gesture', { headers: auth })).body).installed, false);
assert.equal((await req(port, '/v1/gesture/install', { method: 'POST', headers: auth, body: {} })).status, 400, 'install needs the confirm the page sends');
assert.equal((await req(port, '/gesture/vision_bundle.mjs')).status, 404, 'not installed: nothing served');
assert.equal((await req(port, '/../sidekick.mjs')).status, 404);
assert.equal((await req(port, '/hands.mjs')).status, 404, 'only the page\'s own files');
hands.stop();
await assert.rejects(req(port, '/'), 'stopped: gone');
ok('Hands server: 127.0.0.1, Host and Origin checked, single-use code, token for data, strict CSP, only its files, stops');

// 7. Packaged with the app, and the pack lives in CLU's data folder (no tool can write it).
assert.match(src("bundle.sh"), /cp hands\/hands\.html hands\/hands\.css hands\/hands\.js hands\/gestures\.cjs hands\/console\.html hands\/console\.css hands\/console\.js dist\/hands\//);
assert.match(side, /createGesturePack\(\{ dir: \(\) => path\.join\(STORE_DIR, 'Gesture'\)/);
const { checkWrite, BLOCK } = await import('../safety.mjs');
assert.equal(checkWrite('~/CLU 2/Data/Gesture/vision_bundle.mjs', '/home/u').level, BLOCK);
ok('the page ships in the bundle; the pack is in CLU\'s data folder, which no tool can write');

fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(src2, { recursive: true, force: true });
console.log('device and hands (subsystem 5) tests: passed');
