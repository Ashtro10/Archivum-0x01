// CLU round 4: the on-device benchmark. `npm run bench:device` (from CLU-2/showcase/tauri/sidecar) on the computer CLU
// runs on: the real sidecar, with *your* configured model and model server, on a temporary copy of your CLU data (your
// real memory, sessions and settings are never written to; the copy is deleted afterwards).
//
//   npm run bench:device -- [--set quick|full] [--trials 3] [--only greet,chat,...] [--out docs/overhaul/benchmarks]
//
// Per task, from CLU's own stage log (request_stages, prompt_parts, research_timing, fact_check):
//   routing and context (memory retrieval included), the prompt's size and its parts (system, tools, history, the
//   message: characters, and tokens estimated at 3.6 characters each unless the server reports them), the model call's
//   start, its response headers, the first reasoning event, the first visible words, the end, words per second; for web
//   research also the engines, the reference wikis, fetching pages, picking passages and building the evidence.
// Alongside: CPU and RAM of the whole computer (sampled every 0.5 s); on Windows, GPU engine utilisation and the GPU's
// shared and dedicated memory (Windows performance counters); the hardware and the model server (Ollama: version, where
// the model is loaded and how much of it is in GPU memory).
// Cold and warm: with Ollama, the first trial of each set starts with the model unloaded (keep_alive 0); otherwise
// the first request after start is reported as "first", the rest as "warm".
//
// Results: <out>/device-<date>.json and .md. They hold timings, sizes, counts, hardware names and pass/fail checks;
// no answers, no memory, no keys or account details. Nothing is downloaded and no setting is changed.
//
// Round 4.1, safety (e2e/devbench-safety.mjs): the configured model must be on this computer, or the benchmark stops
// before it starts; the copy's settings turn off every way to another model (manual routing, no online model, backups,
// heavy-job models or sub-agents); the sidecar runs with its home folder in the temporary folder, with only the local
// server's own credential, so it can't reach a sign-in or an API key; only Data and Skills are copied. The sidecar,
// the GPU counter reader and the samplers stop, and the temporary folder is removed, however the benchmark ends
// (finished, an error, Ctrl+C). A task that runs out of time is stopped (Stop, as the user would), waited for, and
// recorded as timed out; nothing from it counts towards the next task.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { benchAuth, benchSettings, copyPlan, localOnly } from './devbench-safety.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SIDE = path.join(HERE, '..');
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const SET = arg('set', 'quick'), TRIALS = Number(arg('trials', SET === 'full' ? 3 : 1));
const OUT = path.resolve(arg('out', path.join(SIDE, '..', '..', '..', '..', 'docs', 'overhaul', 'benchmarks')));
const ONLY = (arg('only', '') || '').split(',').filter(Boolean);
const WIN = process.platform === 'win32';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = (cmd, args, ms = 20_000) => new Promise((res) => execFile(cmd, args, { timeout: ms, windowsHide: true, maxBuffer: 8 << 20 }, (e, out) => res(e ? '' : String(out))));
const ps = (script, ms) => run('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], ms);

// ---- the tasks: fixed questions (nothing personal), each with a check where there is one right answer ----
const T = (kind, q, check = null, opts = {}) => ({ kind, q, check, ...opts });
const TASKS = [
  ...['What is your name?', 'Who are you?', 'Hello', 'Thank you.', 'Who made you?', 'Hi CLU', 'What is your name, CLU?', 'Good morning', 'Thanks!', 'What time is it?'].map((q) => T('greet', q)),
  ...['How are you today?', 'What should I cook for dinner?', 'Give me a tip for sleeping better.', "I'm feeling a bit tired.", 'Tell me a joke.', "What's a good name for a cat?",
    'How do I stay focused?', 'Suggest a book to read.', "What's a quick healthy snack?", 'Give me three productivity tips.'].map((q) => T('chat', q)),
  T('factual', 'What is the capital of Australia?', /canberra/i), T('factual', 'What is the chemical formula of ozone?', /O\s*[3₃]/), T('factual', 'Which planet is closest to the Sun?', /mercury/i),
  T('factual', 'Who wrote Pride and Prejudice?', /austen/i), T('factual', 'How many sides does a hexagon have?', /\b6\b|six/i), T('factual', 'What is the boiling point of water in Celsius?', /\b100\b/),
  T('factual', 'In what year did the Second World War end?', /1945/), T('factual', 'What is the largest ocean on Earth?', /pacific/i), T('factual', 'What gas do plants absorb for photosynthesis?', /carbon dioxide|co2|co₂/i),
  T('factual', 'How many days are in a leap year?', /366/),
  T('reason', 'What is 17 times 23?', /\b391\b/), T('reason', 'If a shirt costs 40 and is 25% off, what does it cost?', /\b30\b/), T('reason', 'A train leaves at 14:40 and takes 95 minutes. When does it arrive?', /16[:.]15|4[:.]15/),
  T('reason', 'Tom is taller than Ann. Ann is taller than Raj. Who is the shortest?', /\braj\b/i), T('reason', 'I have 3 apples, eat one, then buy 4 more. How many do I have?', /\b6\b|six/i),
  T('reason', 'If today is Wednesday, what day is it in 10 days?', /saturday/i), T('reason', 'What is 15% of 240?', /\b36\b/), T('reason', 'How many minutes are in 3.5 hours?', /\b210\b/),
  T('reason', 'Which is heavier, a kilogram of feathers or a kilogram of iron?', /same|neither|equal|both/i), T('reason', 'What is 2 to the power of 10?', /1024/),
  T('web', 'Search the web: what is the latest stable version of Node.js?', null), T('web', 'Look up: how tall is the Burj Khalifa?', /828|829/), T('web', 'Search: who painted the Mona Lisa?', /leonardo/i),
  T('web', 'Look up the population of Japan.', /12\d/), T('web', 'Search the web: when did the Berlin Wall fall?', /1989/), T('web', 'Look up: how many bones are in the adult human body?', /206/),
  T('web', 'Search: what is the speed of light in km per second?', /299[,.\s]?792/), T('web', 'Look up: who is the Primarch of the Space Wolves?', /leman russ/i), T('web', 'Search: what is the deepest point in the ocean?', /mariana|challenger/i),
  T('web', 'Look up: what currency does Switzerland use?', /franc/i),
  T('research', 'Research and compare the heights of the five tallest buildings in the world, with sources.', null), T('research', 'Research what the Himalayan Database says about Everest summits per year since 2015.', null),
  T('research', 'Find out the names of all 20 Primarchs in Warhammer 40,000 and their legions.', null), T('research', 'Research the main differences between Vulkan and ROCm for AMD GPUs, with sources.', null),
  T('research', 'Research how many people live in the three largest cities in India, with sources.', null),
  T('tool', "What's my battery level?", null), T('tool', 'How much free disk space do I have?', null), T('tool', 'Which windows do I have open?', null),
  T('tool', 'Find files with "notes" in their name in my Documents folder.', null), T('tool', 'How much memory is this computer using?', null),
  T('follow', 'My favourite colour is teal. Please remember that for this chat.', null, { keep: true }), T('follow', 'What is my favourite colour?', /teal/i, { keep: true }),
  T('follow', 'Name a fruit that is that colour, or close to it.', null, { keep: true }), T('follow', 'And a vegetable?', null, { keep: true }), T('follow', 'Summarise what we just talked about in one sentence.', /teal|colou?r/i, { keep: true }),
];
const QUICK = { greet: 3, chat: 3, factual: 3, reason: 3, web: 3, research: 1, tool: 2, follow: 5 };
const TASKS_CHOSEN = TASKS.filter((t) => (!ONLY.length || ONLY.includes(t.kind))).filter((t, i, all) => SET === 'full' || all.filter((x) => x.kind === t.kind).indexOf(t) < (QUICK[t.kind] ?? 2));

// ---- the user's data, copied (never written to), and the local-only check before anything starts ----
const home = os.homedir(), ROOT = path.join(home, 'CLU 2');
if (!fs.existsSync(path.join(ROOT, 'Data', 'settings.json'))) { console.error(`No CLU settings at ${path.join(ROOT, 'Data')}: start CLU once, set up a model, then run this again.`); process.exit(2); }
const realSettings = JSON.parse(fs.readFileSync(path.join(ROOT, 'Data', 'settings.json'), 'utf8'));
const safe = localOnly(realSettings);
if (!safe.ok) { console.error(`Not started: ${safe.reason}`); process.exit(3); }
const settings = benchSettings(realSettings);
const turnedOff = Object.keys(settings).filter((k) => JSON.stringify(settings[k]) !== JSON.stringify(realSettings[k])).concat(realSettings.onlineModel !== undefined ? ['onlineModel'] : []);
const TMP_PARENT = process.env.DEVBENCH_TMP_ROOT || os.tmpdir(); // (tests: where the temporary folder goes)
const tmp = fs.mkdtempSync(path.join(TMP_PARENT, 'clu-devbench-'));
const TASK_MS = Number(process.env.DEVBENCH_TASK_TIMEOUT_MS) || 15 * 60_000;
const tasks = process.env.DEVBENCH_TASKS_FILE ? JSON.parse(fs.readFileSync(process.env.DEVBENCH_TASKS_FILE, 'utf8')).map((t) => ({ ...t, check: t.check ? new RegExp(t.check, 'i') : null })) : TASKS_CHOSEN; // (tests only)
const LOGS = path.join(tmp, 'CLU 2', 'Data', 'logs');
const model = String(settings.model ?? ''), provider = String(settings.provider ?? '');
const server = safe.server, serverKind = safe.kind, rawModel = safe.rawModel;
const ollama = /11434/.test(server?.baseUrl ?? '') ? String(server.baseUrl).replace(/\/v1\/?$/, '') : null;

// ---- hardware and model server ----
async function hardware() {
  const h = { os: `${os.type()} ${os.release()}`, cpu: os.cpus()[0]?.model?.trim(), logicalCores: os.cpus().length, ramGB: Math.round(os.totalmem() / 2 ** 30) };
  if (WIN) {
    const j = (s) => { try { return JSON.parse(s); } catch { return null; } };
    h.gpus = j(await ps('Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion,AdapterRAM | ConvertTo-Json -Compress'));
    h.npu = j(await ps("Get-PnpDevice -PresentOnly | Where-Object { $_.FriendlyName -match 'NPU|IPU|Neural' } | Select-Object FriendlyName,Status,Class | ConvertTo-Json -Compress"));
    h.ollamaEnv = j(await ps("@{ FLASH_ATTENTION=[Environment]::GetEnvironmentVariable('OLLAMA_FLASH_ATTENTION','User'); KV_CACHE_TYPE=[Environment]::GetEnvironmentVariable('OLLAMA_KV_CACHE_TYPE','User'); NUM_PARALLEL=[Environment]::GetEnvironmentVariable('OLLAMA_NUM_PARALLEL','User'); VULKAN=[Environment]::GetEnvironmentVariable('OLLAMA_VULKAN','User') } | ConvertTo-Json -Compress"));
  }
  const vk = await run('vulkaninfo', ['--summary'], 15_000);
  h.vulkan = vk ? (vk.match(/deviceName\s*=\s*(.+)/g) ?? []).map((l) => l.split('=')[1].trim()) : 'vulkaninfo not found (not a sign Vulkan is missing)';
  return h;
}
async function ollamaState() {
  if (!ollama) return null;
  const get = async (p) => { try { const r = await fetch(`${ollama}${p}`); return r.ok ? r.json() : null; } catch { return null; } };
  const [v, p] = await Promise.all([get('/api/version'), get('/api/ps')]);
  const m = (p?.models ?? []).find((x) => x.name === rawModel || x.model === rawModel) ?? p?.models?.[0];
  return { version: v?.version ?? null, loaded: m ? { name: m.name, sizeGB: +(m.size / 2 ** 30).toFixed(2), inGpuGB: +((m.size_vram ?? 0) / 2 ** 30).toFixed(2), gpuShare: m.size ? Math.round(((m.size_vram ?? 0) / m.size) * 100) : 0, context: m.context_length ?? null } : null };
}
const unload = async () => { if (ollama && rawModel) { try { await fetch(`${ollama}/api/generate`, { method: 'POST', body: JSON.stringify({ model: rawModel, keep_alive: 0 }) }); await sleep(1500); } catch {} } };

// ---- samplers: CPU and RAM (all platforms), GPU counters (Windows) ----
function sampler() {
  const s = { cpu: [], ram: [], gpu: [], gpuShared: [], gpuDedicated: [] };
  let last = os.cpus();
  const t = setInterval(() => {
    const now = os.cpus();
    let idle = 0, total = 0;
    now.forEach((c, i) => { const a = c.times, b = last[i]?.times ?? a; for (const k of Object.keys(a)) total += a[k] - b[k]; idle += a.idle - b.idle; });
    last = now; if (total > 0) s.cpu.push(100 - (idle / total) * 100);
    s.ram.push((os.totalmem() - os.freemem()) / 2 ** 30);
  }, 500);
  let gp = null;
  if (WIN) {
    gp = spawn('typeperf', ['\\GPU Engine(*engtype_3D)\\Utilization Percentage', '\\GPU Engine(*engtype_Compute)\\Utilization Percentage', '\\GPU Adapter Memory(*)\\Shared Usage', '\\GPU Adapter Memory(*)\\Dedicated Usage', '-si', '1'], { windowsHide: true });
    let head = null, buf = '';
    gp.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); const cells = l.split('","').map((c) => c.replace(/^"|"$/g, ''));
      if (!head) { if (/GPU/.test(l)) head = cells; continue; }
      let util = 0, shared = 0, ded = 0;
      cells.forEach((v, k) => { const n = Number(v); if (!Number.isFinite(n) || !head[k]) return; if (/Utilization/.test(head[k])) util += n; else if (/Shared Usage/.test(head[k])) shared += n; else if (/Dedicated Usage/.test(head[k])) ded += n; });
      s.gpu.push(Math.min(100, util)); s.gpuShared.push(shared / 2 ** 30); s.gpuDedicated.push(ded / 2 ** 30); } });
    gp.on('error', () => {});
  }
  return { take() { const out = JSON.parse(JSON.stringify(s)); for (const k of Object.keys(s)) s[k] = []; return out; }, stop() { clearInterval(t); try { gp?.kill(); } catch {} } };
}
const stat = (v) => (v.length ? { avg: +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(1), max: +Math.max(...v).toFixed(1) } : null);

// ---- the sidecar: its home and data in the temporary folder ----
const env = { ...process.env, HOME: tmp, USERPROFILE: tmp, ROAMIES_DATA_DIR: tmp, ROAMIES_VERSION: 'devbench', CLU2_NO_PRIME: '1' };
let child = null, buf = '';
// The task under way: events count only while it is open (open is set when its question is asked, closed when it
// ends or is stopped), so a late event from a stopped task never counts towards the next one.
let task = null;
const send = (o) => { try { child?.stdin.write(`${JSON.stringify(o)}\n`); } catch {} };
function start() {
  buf = '';
  child = spawn(process.execPath, ['sidekick.mjs'], { cwd: SIDE, env });
  const me = child;
  me.stdout.on('data', (c) => { if (me !== child) return; buf += c; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(l); } catch { continue; }
    const t = task;
    if (m.type === 'ui' && (m.msg?.kind === 'ask' || m.msg?.bar)) {
      if (m.msg.choices) { send({ type: 'answer', id: m.msg.id, text: m.msg.choices.at(-1) }); continue; } // a confirmation: the safe choice ("Don't allow")
      if (t && !t.open && !t.closed) { t.open = true; t.t0 = performance.now(); send({ type: 'answer', id: m.msg.id, text: t.q }); }
      continue;
    }
    if (!t?.open) continue;
    const text = m.type === 'ui' && m.msg?.kind === 'agent' && m.msg.e?.type === 'text' ? m.msg.e.text : m.type === 'ui' && m.msg?.kind === 'say' ? m.msg.text : null;
    if (text != null) { if (t.first == null && text.trim()) t.first = Math.round(performance.now() - t.t0); t.textLen += text.length; t.answer += text; }
    if (m.type === 'ui' && m.msg?.kind === 'agent' && m.msg.e?.type === 'error') t.errorShown = true;
    if (m.type === 'ui' && ((m.msg?.kind === 'agent' && ['done', 'error'].includes(m.msg.e?.type)) || m.msg?.kind === 'say')) t.done = true; } });
  me.stderr.on('data', () => {});
  // The sidecar's own end of a request, for a stopped task: busy goes false (its "done"/"error" event).
  me.stdout.on('data', (c) => { if (me === child && stopping && /"type":"(done|error)"/.test(String(c))) stopping.ended = true; });
}
let stopping = null;
const logLines = () => { try { return fs.readdirSync(LOGS).flatMap((f) => fs.readFileSync(path.join(LOGS, f), 'utf8').split('\n')); } catch { return []; } };
const parse = (lines, kind) => lines.map((l) => { const m = new RegExp(`^\\S+ ${kind} (.*)$`).exec(l); if (!m) return null; try { return JSON.parse(m[1]); } catch { return null; } }).filter(Boolean);
const connect = async () => { if (server) { send({ type: 'menu', id: `local:connect:${server.id}` }); await sleep(3000); } }; // (in the copy: as the Model page does)

let sample = null, cleaned = false;
function cleanup() {
  if (cleaned) return; cleaned = true;
  try { sample?.stop(); } catch {}
  try { child?.kill(); } catch {}
  child = null;
  // (Windows can hold the stopped sidecar's files a moment longer: the removal retries.)
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch (e) { console.error(`Couldn't remove the temporary folder ${tmp}: ${e.message}. It holds a copy of your CLU data: delete it by hand.`); }
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) { try { process.on(sig, () => { console.error(`\nStopped (${sig}): cleaning up.`); cleanup(); process.exit(130); }); } catch {} }
process.on('exit', cleanup);

const results = [];
let hw = null, server0 = null;
try {
  for (const p of copyPlan(ROOT, path.join(tmp, 'CLU 2'))) fs.cpSync(p.from, p.to, { recursive: true, filter: p.filter });
  fs.writeFileSync(path.join(tmp, 'CLU 2', 'Data', 'settings.json'), JSON.stringify(settings));
  fs.mkdirSync(path.join(tmp, '.gg'), { recursive: true });
  let realAuth = '';
  try { realAuth = fs.readFileSync(path.join(home, '.gg', 'auth.json'), 'utf8'); } catch {}
  fs.writeFileSync(path.join(tmp, '.gg', 'auth.json'), JSON.stringify(benchAuth(realAuth, server.id)));

  hw = await hardware();
  console.log(`CLU device benchmark: ${tasks.length} tasks x ${TRIALS} trial(s); model ${rawModel} on ${serverKind} (${server.baseUrl}); turned off in the copy: ${turnedOff.join(', ') || 'nothing'}`);
  start(); await sleep(4000); await connect();
  sample = sampler();
  const testThrowAfter = Number(process.env.DEVBENCH_TEST_THROW_AFTER) || 0; // (tests only: an unexpected error)
  for (let trial = 1; trial <= TRIALS; trial++) {
    let lastKind = null;
    for (const t of tasks) {
      if (testThrowAfter && results.length >= testThrowAfter) throw new Error('test: unexpected error');
      if (t.kind !== lastKind && !t.keep) { send({ type: 'menu', id: 'new' }); await sleep(600); } // a new conversation per set (follow-ups share theirs)
      const cold = trial === 1 && t.kind !== lastKind && t.kind !== 'greet' && !!ollama;
      if (cold) await unload();
      lastKind = t.kind;
      const before = logLines().length;
      sample.take();
      task = { q: t.q, open: false, closed: false, t0: 0, first: null, done: false, errorShown: null, textLen: 0, answer: '' };
      const cur = task;
      send({ type: 'write_tap' });
      const limit = Date.now() + TASK_MS;
      while (!cur.done && Date.now() < limit) await sleep(200);
      const total = cur.t0 ? Math.round(performance.now() - cur.t0) : null;
      let stopped = null;
      if (!cur.done) {
        // Out of time: closed first (nothing more counts), then stopped as the user would (Stop), and waited for; a
        // sidecar that doesn't end the request is restarted, so the next task starts clean.
        cur.closed = true; cur.open = false;
        stopping = { ended: false };
        send({ type: 'menu', id: 'stop' });
        const until = Date.now() + 15_000;
        while (!stopping.ended && Date.now() < until) await sleep(200);
        stopped = stopping.ended ? 'stopped' : 'restarted';
        stopping = null;
        if (stopped === 'restarted') { try { child.kill(); } catch {} start(); await sleep(4000); await connect(); }
        await sleep(1000);
      }
      cur.closed = true; cur.open = false;
      await sleep(800);
      const lines = logLines().slice(before);
      // This task's own request: its turn number, so a stopped request's late lines aren't taken for this one.
      const turn = parse(lines, 'request').at(0)?.turn ?? parse(lines, 'model').at(0)?.turn ?? null;
      const mine = (x) => turn == null || x.turn == null || x.turn === turn;
      const stages = parse(lines, 'request_stages').filter(mine).at(-1) ?? null, parts = parse(lines, 'prompt_parts').filter(mine), rt = parse(lines, 'research_timing'), fc = parse(lines, 'fact_check').filter(mine), rd = parse(lines, 'request_done').filter(mine).at(-1) ?? null;
      const s = sample.take();
      const gen = stages?.firstText != null && stages?.done != null ? (stages.done - stages.firstText) / 1000 : null;
      results.push({ kind: t.kind, q: t.q, trial, temperature: cold ? 'cold' : results.length ? 'warm' : 'first', ok: !cur.errorShown && cur.done && total != null && cur.first != null, timedOut: !cur.done,
        ...(stopped ? { stopped, timeoutMs: TASK_MS } : {}), turn,
        quality: t.check ? t.check.test(cur.answer) : null, firstVisibleMs: cur.first, totalMs: total, stages: stages ? Object.fromEntries(Object.entries(stages).filter(([k]) => !['deferred', 'turn'].includes(k))) : null,
        modelCalls: parts.length, prompt: parts[0] ? { ...parts[0], estimated: true } : null, promptTokensReported: rd?.in ? rd.in + (rd.cacheRead ?? 0) : null, cacheRead: rd?.cacheRead ?? null, outTokens: rd?.out || null,
        charsPerSecond: gen && cur.textLen ? +(cur.textLen / gen).toFixed(1) : null, research: rt, factCheck: fc.map((f) => ({ ms: f.ms, failed: f.failed })),
        cpu: stat(s.cpu), ramGB: stat(s.ram), gpu: stat(s.gpu), gpuSharedGB: stat(s.gpuShared), gpuDedicatedGB: stat(s.gpuDedicated) });
      const r = results.at(-1);
      console.log(`${t.kind.padEnd(8)} t${trial} ${r.temperature.padEnd(5)} first ${String(r.firstVisibleMs ?? '-').padStart(6)} ms  total ${String(r.totalMs ?? '-').padStart(6)} ms  prompt ~${r.prompt?.estTokens ?? '-'} tok  ${r.quality === null ? '' : r.quality ? 'right' : 'WRONG'}${r.timedOut ? `  (timed out: ${stopped})` : r.ok ? '' : '  (failed)'}`);
    }
  }
  task = null;
  server0 = await ollamaState();
} finally {
  cleanup();
}

// ---- summary ----
const pct = (v, p) => { const a = v.filter((x) => x != null).sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.round((p / 100) * (a.length - 1)))] : null; };
const byKind = {};
for (const k of [...new Set(results.map((r) => r.kind))]) {
  const rs = results.filter((r) => r.kind === k), warm = rs.filter((r) => r.temperature !== 'cold');
  byKind[k] = { n: rs.length, failed: rs.filter((r) => !r.ok).length, right: rs.filter((r) => r.quality === true).length, checked: rs.filter((r) => r.quality !== null).length,
    firstMs: { median: pct(warm.map((r) => r.firstVisibleMs), 50), p95: pct(warm.map((r) => r.firstVisibleMs), 95), max: pct(warm.map((r) => r.firstVisibleMs), 100) },
    coldFirstMs: pct(rs.filter((r) => r.temperature === 'cold').map((r) => r.firstVisibleMs), 50),
    totalMs: { median: pct(rs.map((r) => r.totalMs), 50), p95: pct(rs.map((r) => r.totalMs), 95) },
    headersMs: pct(rs.map((r) => (r.stages?.headers != null && r.stages?.modelStart != null ? r.stages.headers - r.stages.modelStart : null)), 50),
    promptTokens: pct(rs.map((r) => r.prompt?.estTokens ?? null), 50), modelCalls: pct(rs.map((r) => r.modelCalls), 50),
    searchMs: pct(rs.flatMap((r) => (r.research ?? []).map((x) => x.searchMs)), 50), pagesMs: pct(rs.flatMap((r) => (r.research ?? []).map((x) => x.readMs)), 50),
    cpuAvg: pct(rs.map((r) => r.cpu?.avg), 50), gpuAvg: pct(rs.map((r) => r.gpu?.avg), 50) };
}
const report = { when: new Date().toISOString(), set: SET, trials: TRIALS, model: rawModel || model, provider, server: serverKind, safety: { localOnly: true, endpoint: server.baseUrl, turnedOffInCopy: turnedOff, credentials: 'only the local server\'s own' }, hardware: hw, ollama: server0, byKind, results };
fs.mkdirSync(OUT, { recursive: true });
const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
fs.writeFileSync(path.join(OUT, `device-${stamp}.json`), JSON.stringify(report, null, 1));
const md = [`# CLU device benchmark, ${report.when}`, '', `Model **${report.model}** on **${serverKind}**; ${hw.cpu}, ${hw.logicalCores} logical cores, ${hw.ramGB} GB RAM, ${hw.os}.`,
  `GPU(s): ${JSON.stringify(hw.gpus ?? 'n/a')}. NPU devices: ${JSON.stringify(hw.npu ?? 'none found')}. Vulkan devices: ${JSON.stringify(hw.vulkan)}.`,
  server0 ? `Ollama ${server0.version}; model loaded: ${JSON.stringify(server0.loaded)} (gpuShare = % of the model in GPU memory). Ollama settings (user environment): ${JSON.stringify(hw.ollamaEnv ?? 'n/a')}.` : '',
  '', `Set: ${SET}, ${TRIALS} trial(s). Prompt tokens are estimates (characters / 3.6). "Warm" excludes the cold first request of a set.`, '',
  '| Task | n | Failed | Right / checked | First words, warm: median / p95 / max | Cold first words | Total: median / p95 | Headers after send | Prompt (est. tokens) | Model calls | Engines | Pages | CPU avg % | GPU avg % |',
  '| ---- | -: | -: | -: | -: | -: | -: | -: | -: | -: | -: | -: | -: | -: |',
  ...Object.entries(byKind).map(([k, b]) => `| ${k} | ${b.n} | ${b.failed} | ${b.right} / ${b.checked} | ${b.firstMs.median ?? '-'} / ${b.firstMs.p95 ?? '-'} / ${b.firstMs.max ?? '-'} ms | ${b.coldFirstMs ?? '-'} ms | ${b.totalMs.median ?? '-'} / ${b.totalMs.p95 ?? '-'} ms | ${b.headersMs ?? '-'} ms | ${b.promptTokens ?? '-'} | ${b.modelCalls ?? '-'} | ${b.searchMs ?? '-'} ms | ${b.pagesMs ?? '-'} ms | ${b.cpuAvg ?? '-'} | ${b.gpuAvg ?? '-'} |`),
  '', 'Per-task stages (ms from the message): routing (classified), context (memory included), sent, modelStart, headers, firstReasoning, firstText, done: see the JSON.', ''].join('\n');
fs.writeFileSync(path.join(OUT, `device-${stamp}.md`), md);
console.log(`\nSaved ${path.join(OUT, `device-${stamp}.json`)} and .md`);
process.exit(0);
