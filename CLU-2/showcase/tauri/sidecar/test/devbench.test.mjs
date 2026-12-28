// CLU round 4.1: the device benchmark's safety (e2e/devbench.mjs, e2e/devbench-safety.mjs). Local-only enforcement,
// what is copied and which credentials, cleanup (finished, an error, Ctrl+C), a task that runs out of time (stopped,
// recorded, nothing from it counted for the next task). The real benchmark runs against a stand-in model server here
// (in this test, not a real model), with a fake home folder. Run: npm test
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { benchAuth, benchSettings, copyPlan, isLoopback, localOnly } from '../e2e/devbench-safety.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const BENCH = path.join(HERE, '..', 'e2e', 'devbench.mjs');

// ---- local-only ----
assert.equal(isLoopback('http://127.0.0.1:11434/v1'), true); assert.equal(isLoopback('http://localhost:1234'), true); assert.equal(isLoopback('http://[::1]:8080/v1'), true);
assert.equal(isLoopback('http://192.168.1.20:11434/v1'), false); assert.equal(isLoopback('https://api.openai.com/v1'), false); assert.equal(isLoopback('http://127.0.0.1.evil.com/'), false);
const refused = [
  [{ provider: 'openai', model: 'gpt-5' }, /isn't a model on this computer/],
  [{ provider: 'glm', model: 'glm-5.3' }, /isn't a model on this computer/],
  [{ provider: 'anthropic', model: 'claude-x' }, /isn't a model on this computer/],
  [{ provider: 'local', model: 'local/box/qwen3:4b', localServers: [{ id: 'box', label: 'GPU box', baseUrl: 'http://192.168.1.20:11434/v1' }] }, /not on this computer/],
  [{ provider: 'local', model: 'local/fcc/nvidia/nemotron-3.5' }, /through Free Claude Code to nvidia/],
  [{ provider: 'local', model: 'local/gone/x' }, /isn't on CLU's Model page/],
];
for (const [s, re] of refused) { const r = localOnly(s); assert.equal(r.ok, false, JSON.stringify(s)); assert.match(r.reason, re); }
const accepted = [
  [{ provider: 'local', model: 'local/ollama/qwen3:4b-instruct' }, 'Ollama', 'qwen3:4b-instruct'],
  [{ provider: 'local', model: 'local/fcc/ollama/qwen3:4b' }, 'Free Claude Code → ollama', 'ollama/qwen3:4b'],
  [{ provider: 'local', model: 'local/mine/llama', localServers: [{ id: 'mine', label: 'Mine', baseUrl: 'http://localhost:8080/v1' }] }, 'OpenAI-compatible server', 'llama'],
];
for (const [s, kind, raw] of accepted) { const r = localOnly(s); assert.equal(r.ok, true, JSON.stringify(s)); assert.equal(r.kind, kind); assert.equal(r.rawModel, raw); }
const real = { provider: 'local', model: 'local/ollama/q', routing: 'auto', onlineModel: 'glm-5.3', hybrid: true, backups: true, fallbacks: ['openai/gpt-5'], heavy: { code: 'anthropic/claude' }, subagents: true, delegate: 'auto', voice: true };
const b = benchSettings(real);
assert.deepEqual([b.routing, b.hybrid, b.backups, b.fallbacks, b.heavy, b.subagents, b.delegate, b.voice, b.onlineModel], ['manual', false, false, [], {}, false, 'ask', false, undefined]);
assert.equal(real.routing, 'auto', 'the real settings object is untouched');
assert.deepEqual(benchAuth(JSON.stringify({ 'local:ollama': { type: 'api', key: 'k1' }, openai: { type: 'oauth', access: 'secret' }, glm: { key: 'g' } }), 'ollama'), { 'local:ollama': { type: 'api', key: 'k1' } });
assert.deepEqual(benchAuth('not json', 'ollama'), {}); assert.deepEqual(benchAuth(JSON.stringify({ anthropic: { k: 1 } }), 'ollama'), {});
ok('local only: hosted providers, a server elsewhere on the network and FCC forwarding to a hosted service are refused; Ollama, LM Studio, FCC to Ollama and localhost servers pass');
ok('the copy turns off automatic routing, the online model, backups, heavy-job models, sub-agents, delegation and voice; credentials: the local server\'s own only');

// ---- what is copied ----
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-devbench-test-'));
const fakeHome = path.join(scratch, 'home'), root = path.join(fakeHome, 'CLU 2');
const put = (p, text = 'x') => { fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true }); fs.writeFileSync(path.join(root, p), text); };
for (const p of ['Data/memory.json', 'Data/sessions/s1.json', 'Data/Companions/isha.json', 'Data/models/voice.onnx', 'Data/logs/old.log', 'Data/backups/b.zip', 'Skills/notes/SKILL.md',
  'Skills/notes/node_modules/pkg/index.js', 'Projects/app/.git/HEAD', 'Projects/app/node_modules/a.js', 'Projects/app/main.py', 'Agents/run1/out.txt', 'Data/.git/config']) put(p);
const dest = path.join(scratch, 'copy');
for (const p of copyPlan(root, dest)) fs.cpSync(p.from, p.to, { recursive: true, filter: p.filter });
const copied = (p) => fs.existsSync(path.join(dest, p));
for (const p of ['Data/memory.json', 'Data/sessions/s1.json', 'Data/Companions/isha.json', 'Skills/notes/SKILL.md']) assert(copied(p), `copied: ${p}`);
for (const p of ['Data/models', 'Data/logs', 'Data/backups', 'Skills/notes/node_modules', 'Projects', 'Agents', 'Data/.git']) assert(!copied(p), `not copied: ${p}`);
fs.rmSync(dest, { recursive: true, force: true });
ok('copied: Data (memory, sessions, companions) and Skills; not the voice model, logs, backups, .git, node_modules, the working folder\'s projects or agents\' runs');

// ---- the real benchmark against a stand-in server ----
// /v1/models lists "stand"; a chat answer: "SLOW" streams a word a second for 12 s (it outlives a task's time limit),
// anything else answers "Fresh answer 42." after 1 s. Streams in OpenAI's format.
let requests = 0;
const srv = http.createServer((req, res) => {
  if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ object: 'list', data: [{ id: 'stand', object: 'model', context_length: 131072 }] })); }
  let body = ''; req.on('data', (d) => { body += d; }); req.on('end', () => {
    requests++;
    const j = JSON.parse(body || '{}'), last = [...(j.messages ?? [])].reverse().find((m) => m.role === 'user'), q = typeof last?.content === 'string' ? last.content : JSON.stringify(last?.content ?? '');
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const chunk = (t) => res.write(`data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 0, model: 'stand', choices: [{ index: 0, delta: { content: t } }] })}\n\n`);
    const end = () => { res.write(`data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 0, model: 'stand', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`); res.end(); };
    if (/SLOW/.test(q)) { let i = 0; const t = setInterval(() => { if (res.destroyed || ++i > 12) { clearInterval(t); if (!res.destroyed) end(); return; } chunk(`stale${i} `); }, 1000); req.on('close', () => clearInterval(t)); return; }
    setTimeout(() => { if (!res.destroyed) { chunk('Fresh answer 42.'); end(); } }, 1000);
  });
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const PORT = srv.address().port;
const settingsFile = path.join(root, 'Data', 'settings.json');
const realAuthFile = path.join(fakeHome, '.gg', 'auth.json');
const local = { onboarded: true, setupVersion: 2, voice: true, sound: false, fccOff: true, provider: 'local', model: 'local/st/stand', routing: 'auto', hybrid: true, onlineModel: 'glm-5.3', localServers: [{ id: 'st', label: 'Stand', baseUrl: `http://127.0.0.1:${PORT}/v1` }] };
fs.writeFileSync(settingsFile, JSON.stringify(local));
fs.mkdirSync(path.dirname(realAuthFile), { recursive: true });
fs.writeFileSync(realAuthFile, JSON.stringify({ openai: { type: 'oauth', access: 'REAL-SECRET' }, glm: { type: 'api', key: 'REAL-GLM-KEY' } }));
const hash = (f) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const before = { settings: hash(settingsFile), auth: hash(realAuthFile) };
const tmpRoot = path.join(scratch, 'tmproot'); fs.mkdirSync(tmpRoot);
const outDir = path.join(scratch, 'out');
const tasksFile = path.join(scratch, 'tasks.json');
const bench = (extra = {}, { onLine } = {}) => new Promise((resolve) => {
  const c = spawn(process.execPath, [BENCH, '--out', outDir], { env: { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome, DEVBENCH_TMP_ROOT: tmpRoot, DEVBENCH_TASKS_FILE: tasksFile, DEVBENCH_TASK_TIMEOUT_MS: '3000', ...extra } });
  let out = '';
  c.stdout.on('data', (d) => { out += d; onLine?.(String(d), c); }); c.stderr.on('data', (d) => { out += d; });
  c.on('close', (code, sig) => resolve({ code, sig, out }));
});
// Sidecars left running whose data folder is in tmpRoot (Linux: from /proc; elsewhere not checked).
const leftovers = () => { if (process.platform !== 'linux') return 0; let n = 0; for (const p of fs.readdirSync('/proc').filter((x) => /^\d+$/.test(x))) { try { if (fs.readFileSync(`/proc/${p}/environ`, 'utf8').includes(`ROAMIES_DATA_DIR=${tmpRoot}`)) n++; } catch {} } return n; };
const tmpLeft = () => fs.readdirSync(tmpRoot).length;
const latest = () => { const f = fs.readdirSync(outDir).filter((x) => x.endsWith('.json')).sort().at(-1); return JSON.parse(fs.readFileSync(path.join(outDir, f), 'utf8')); };

// A hosted model configured: stops before launching anything; nothing copied, nothing changed.
fs.writeFileSync(tasksFile, JSON.stringify([{ kind: 'chat', q: 'Fast question', check: 'fresh answer' }]));
fs.writeFileSync(settingsFile, JSON.stringify({ ...local, provider: 'glm', model: 'glm-5.3' }));
const hosted = await bench();
assert.equal(hosted.code, 3); assert.match(hosted.out, /Not started: .*isn't a model on this computer/);
assert.equal(tmpLeft(), 0, 'nothing copied'); assert.equal(requests, 0); assert(!fs.existsSync(outDir));
fs.writeFileSync(settingsFile, JSON.stringify(local)); before.settings = hash(settingsFile);
ok('a hosted model configured: the benchmark stops before it starts, and says why');

// A task that runs out of time, then one that doesn't: stopped, recorded as timed out, the stale words not counted.
fs.writeFileSync(tasksFile, JSON.stringify([{ kind: 'chat', q: 'SLOW question' }, { kind: 'chat', q: 'Fast question', check: 'fresh answer 42' }]));
const r1 = await bench();
assert.equal(r1.code, 0, r1.out);
const rep1 = latest();
const [slow, fast] = rep1.results;
assert.equal(slow.timedOut, true); assert(['stopped', 'restarted'].includes(slow.stopped), slow.stopped); assert.equal(slow.ok, false); assert.equal(slow.timeoutMs, 3000);
assert.equal(fast.timedOut, false); assert.equal(fast.ok, true); assert.equal(fast.quality, true, 'the second task\'s own answer');
assert(fast.firstVisibleMs >= 900, `its first words are its own (the stand-in waits 1 s): ${fast.firstVisibleMs} ms`);
assert.notEqual(fast.turn, slow.turn, 'its own request');
assert.equal(rep1.safety.localOnly, true); assert.match(rep1.safety.turnedOffInCopy.join(','), /routing/); assert.match(rep1.safety.turnedOffInCopy.join(','), /onlineModel/);
assert(!JSON.stringify(rep1).includes('REAL-SECRET') && !JSON.stringify(rep1).includes('stale'), 'no secrets or answers in the results');
assert.equal(tmpLeft(), 0, 'temporary folder removed'); assert.equal(leftovers(), 0, 'no sidecar left');
assert.deepEqual({ settings: hash(settingsFile), auth: hash(realAuthFile) }, before, 'real settings and credentials unchanged');
ok(`a task out of time is stopped (${slow.stopped}) and recorded; the next task's answer and timing are its own (${fast.firstVisibleMs} ms)`);
ok('finished normally: temporary folder removed, no sidecar left, real settings and credentials unchanged');

// An unexpected error partway: cleaned up all the same.
fs.writeFileSync(tasksFile, JSON.stringify([{ kind: 'chat', q: 'Fast question' }, { kind: 'chat', q: 'Fast question again' }]));
const r2 = await bench({ DEVBENCH_TEST_THROW_AFTER: '1' });
assert.notEqual(r2.code, 0); assert.match(r2.out, /test: unexpected error/);
assert.equal(tmpLeft(), 0); assert.equal(leftovers(), 0);
ok('an unexpected error: temporary folder removed, no sidecar left');

// Ctrl+C (SIGINT) while a task runs: cleaned up, exit 130. (Windows has no POSIX signals for this test to send.)
if (process.platform !== 'win32') {
  fs.writeFileSync(tasksFile, JSON.stringify([{ kind: 'chat', q: 'SLOW question' }]));
  let sent = false;
  const r3 = await bench({ DEVBENCH_TASK_TIMEOUT_MS: '60000' }, { onLine: (l, c) => { if (!sent && /CLU device benchmark:/.test(l)) { sent = true; setTimeout(() => c.kill('SIGINT'), 9000); } } });
  assert.equal(r3.code, 130, r3.out); assert.match(r3.out, /Stopped \(SIGINT\): cleaning up/);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(tmpLeft(), 0); assert.equal(leftovers(), 0);
  ok('Ctrl+C during a task: temporary folder removed, no sidecar left, exit 130');
}
assert.deepEqual({ settings: hash(settingsFile), auth: hash(realAuthFile) }, before, 'real settings and credentials unchanged throughout');
srv.close();
fs.rmSync(scratch, { recursive: true, force: true });
console.log('devbench safety tests: passed');
