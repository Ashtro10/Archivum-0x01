// CLU 2 latency baseline: the eleven LAT tests of e2e/run.mjs (greeting, a simple question, a follow-up, recalling a
// recent answer and an older conversation, a diary line, memory, a web search, multi-source research, a reasoning
// problem, a multi-step file task), run R times each through the real sidecar. Prints and saves, per test: time to the
// first words on screen and to the end (median and 95th percentile when there are 20+ samples), model calls, tool time,
// and the size of what was sent to the model.
//
// Two ways to run it:
//   node e2e/latency.mjs --runs 5 --out lat.json
//     The scripted stand-in model (e2e/mocks/mock_openai.py, answers at once): what CLU 2 itself adds (routing,
//     prompt building, memory, tools, research) apart from the model, and the prompt each request carries.
//   E2E_PRIMARY=local/ollama/qwen3-vl:4b-instruct E2E_NO_FCC=1 node e2e/latency.mjs --runs 3 --out lat-real.json
//     A real model (any CLU 2 model id E2E_PRIMARY takes, e.g. on the laptop): the end-to-end times a person waits.
// --only LAT01,LAT02 picks tests. Web tests need the network; without it they measure how long failing takes.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const RUNS = Number(arg('runs', 3)), OUT = arg('out', 'latency-results.json');
const ALL = Array.from({ length: 18 }, (_, i) => `LAT${String(i + 1).padStart(2, '0')}`); // LAT12-18: round 13's cases
const ONLY = (arg('only', '') || ALL.join(',')).split(',').filter(Boolean);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clu2-lat-'));

const freePort = () => new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
let mock = null, mockLog = null;
const env = { ...process.env };
if (!env.E2E_PRIMARY) {
  const port = await freePort();
  mockLog = path.join(tmp, 'mock-requests.jsonl');
  const py = spawnSync('python3', ['--version']).status === 0 ? 'python3' : 'python';
  mock = spawn(py, [path.join(HERE, 'mocks', 'mock_openai.py'), String(port), mockLog], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 800));
  Object.assign(env, { E2E_PRIMARY: 'local/mock/mock-vision', E2E_NO_FCC: '1', E2E_SERVERS: JSON.stringify([{ id: 'mock', label: 'Stand-in', baseUrl: `http://127.0.0.1:${port}/v1`, images: true }]) });
}

const samples = {}; // test → [{ firstTextMs, ms, calls, toolMs, promptChars, tools, sentTools }]
try {
  for (let run = 1; run <= RUNS; run++) {
    const out = path.join(tmp, `run${run}.json`);
    const before = mockLog && fs.existsSync(mockLog) ? fs.readFileSync(mockLog, 'utf8').split('\n').filter(Boolean).length : 0;
    const r = spawnSync(process.execPath, [path.join(HERE, 'run.mjs'), '--out', out, '--only', ONLY.join(',')], { env, stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8', timeout: 4 * 3600_000 });
    if (!fs.existsSync(out)) { console.error(r.stderr.slice(-2000)); throw new Error(`run ${run} wrote no results`); }
    const res = JSON.parse(fs.readFileSync(out, 'utf8'));
    // What the stand-in received in this run, in order: each request's size (messages and tool definitions).
    const reqs = mockLog ? fs.readFileSync(mockLog, 'utf8').split('\n').filter(Boolean).slice(before).map((l) => JSON.parse(l)) : [];
    // A request belongs to a test when its newest user message is that test's question (side calls, such as the
    // memory pass after a reply, are told apart that way and not counted).
    const userText = (q) => JSON.stringify([...(q.messages ?? [])].reverse().find((m) => m.role === 'user')?.content ?? '');
    for (const t of res.tests) {
      const calls = t.requestStats.reduce((n, s) => n + (s.calls ?? 0), 0) || t.models.length;
      const key = JSON.stringify(t.question).slice(1, 40);
      const mine = reqs.filter((q) => userText(q).includes(key));
      (samples[t.name] ??= []).push({
        firstTextMs: t.firstTextMs, ms: t.doneMs ?? t.ms, calls, toolMs: t.toolMsTotal, tools: t.tools.map((x) => x.name), timedOut: t.timedOut,
        promptChars: mine.length ? Math.max(...mine.map((q) => JSON.stringify(q.messages ?? []).length)) : null,
        toolDefChars: mine.length ? Math.max(...mine.map((q) => JSON.stringify(q.tools ?? []).length)) : null,
        toolDefs: mine.length ? Math.max(...mine.map((q) => (q.tools ?? []).length)) : null,
        inTokens: t.requestStats.reduce((n, s) => n + (s.in ?? 0), 0) || null,
        // The last request of the test (a test's own question; a handoff's second request is in the same one).
        stages: t.stages?.at(-1) ?? null, firstAudioMs: t.firstAudioMs ?? null,
        ollama: t.ollamaTimings?.length ? t.ollamaTimings : null,
      });
    }
    console.error(`run ${run}/${RUNS} done`);
  }
} finally { mock?.kill(); }

const pct = (xs, p) => { const v = xs.filter((x) => x != null).sort((a, b) => a - b); if (!v.length) return null; return v[Math.min(v.length - 1, Math.ceil((p / 100) * v.length) - 1)]; };
// CLU 2 latency round 3: median, p95 (from any number of samples: with few it's close to the maximum, and n says how
// many there were) and maximum, for the totals and for each stage of the request.
const stat = (xs) => { const v = xs.filter((x) => x != null); return v.length ? { median: pct(v, 50), p95: pct(v, 95), max: Math.max(...v), n: v.length } : null; };
const STAGES = ['front', 'research', 'classified', 'context', 'sent', 'firstEvent', 'firstText', 'done', 'toolMs', 'charsPerSec', 'outChars'];
const summary = Object.entries(samples).map(([name, s]) => ({
  name, n: s.length,
  firstTextMs: stat(s.map((x) => x.firstTextMs)),
  totalMs: stat(s.map((x) => x.ms)),
  firstAudioMs: stat(s.map((x) => x.firstAudioMs)),
  stages: Object.fromEntries(STAGES.map((k) => [k, stat(s.map((x) => x.stages?.[k] ?? null))]).filter(([, v]) => v)),
  mode: [...new Set(s.map((x) => x.stages?.mode).filter(Boolean))].join(','),
  primed: s.filter((x) => x.stages?.primed).length,
  modelCalls: pct(s.map((x) => x.calls), 50), toolMs: pct(s.map((x) => x.toolMs), 50), tools: [...new Set(s.flatMap((x) => x.tools))],
  promptChars: pct(s.map((x) => x.promptChars), 50), toolDefChars: pct(s.map((x) => x.toolDefChars), 50), toolDefs: pct(s.map((x) => x.toolDefs), 50),
  approxPromptTokens: s[0].promptChars != null ? Math.round((pct(s.map((x) => x.promptChars), 50) + pct(s.map((x) => x.toolDefChars), 50)) / 4) : null,
  timedOut: s.filter((x) => x.timedOut).length,
}));
fs.writeFileSync(OUT, JSON.stringify({ when: new Date().toISOString(), model: env.E2E_PRIMARY, standIn: !!mock, runs: RUNS, host: { cpus: os.cpus().length, cpu: os.cpus()[0]?.model, memGB: Math.round(os.totalmem() / 1e9), platform: process.platform }, summary, samples }, null, 2));
console.table(summary.map((x) => ({ test: x.name, n: x.n, mode: x.mode, firstMs: x.firstTextMs?.median, firstP95: x.firstTextMs?.p95, totalMs: x.totalMs?.median, totalP95: x.totalMs?.p95, totalMax: x.totalMs?.max, calls: x.modelCalls, toolMs: x.toolMs, tools: x.tools.join(' '), '~tokens': x.approxPromptTokens, toolDefs: x.toolDefs })));
