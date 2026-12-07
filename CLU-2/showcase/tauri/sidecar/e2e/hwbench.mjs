// CLU 2: how fast a model runs on this computer, CPU against GPU, from Ollama's own timings (no guessing). For the
// laptop (Ryzen AI 7 350, Radeon 860M): whether Ollama uses the GPU at all, and whether it's faster than the CPU here.
//   node e2e/hwbench.mjs [model] [--runs 3] [--url http://127.0.0.1:11434]
// For each of CPU only (num_gpu 0) and Ollama's default (the GPU when it can use it), with the model loaded fresh:
// load time, prompt reading (tokens/s) for a short chat prompt (~400 tokens) and a full-agent-sized one (~3,000), and
// writing speed (tokens/s); plus where Ollama put the model (/api/ps: size in GPU memory). The NPU (XDNA 2) isn't used by
// Ollama; nothing here claims otherwise.
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const model = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'qwen3:4b';
const RUNS = Number(arg('runs', 3)), URL_ = arg('url', 'http://127.0.0.1:11434');
const words = (n) => Array.from({ length: n }, (_, i) => ['plan', 'notes', 'memory', 'voice', 'screen', 'files', 'agent', 'reminder'][i % 8]).join(' ');
const PROMPTS = { chat: `You are CLU, a desktop assistant. ${words(300)}\nSay hello in one short sentence.`, agent: `You are CLU, a desktop assistant with tools. ${words(2300)}\nSay hello in one short sentence.` };
const post = async (path, body) => { const r = await fetch(`${URL_}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(`${path}: HTTP ${r.status} ${await r.text()}`); return r.json(); };
const med = (xs) => { const v = xs.filter((x) => x != null).sort((a, b) => a - b); return v.length ? v[Math.floor((v.length - 1) / 2)] : null; };
const tps = (n, ns) => (n && ns ? Math.round((n / (ns / 1e9)) * 10) / 10 : null);
const out = { model, url: URL_, when: new Date().toISOString(), modes: {} };
for (const [mode, options] of [['cpu', { num_gpu: 0 }], ['default (GPU if Ollama can use it)', {}]]) {
  await post('/api/generate', { model, keep_alive: 0 }).catch(() => {}); // unloaded: each mode loads fresh
  const runs = [];
  for (let i = 0; i < RUNS; i++) {
    for (const [kind, prompt] of Object.entries(PROMPTS)) {
      const r = await post('/api/generate', { model, prompt: `${prompt}\n(run ${i} ${kind} ${mode})`, stream: false, options: { ...options, num_predict: 48, temperature: 0 }, keep_alive: '5m' });
      runs.push({ kind, loadMs: Math.round((r.load_duration ?? 0) / 1e6), promptTokens: r.prompt_eval_count, promptTps: tps(r.prompt_eval_count, r.prompt_eval_duration), genTokens: r.eval_count, genTps: tps(r.eval_count, r.eval_duration), totalMs: Math.round((r.total_duration ?? 0) / 1e6) });
    }
  }
  const ps = await fetch(`${URL_}/api/ps`).then((r) => r.json()).catch(() => null);
  const loaded = ps?.models?.find((m) => m.name === model || m.model === model);
  out.modes[mode] = {
    firstLoadMs: runs[0]?.loadMs,
    chat: { promptTps: med(runs.filter((r) => r.kind === 'chat').map((r) => r.promptTps)), genTps: med(runs.filter((r) => r.kind === 'chat').map((r) => r.genTps)) },
    agent: { promptTokens: runs.find((r) => r.kind === 'agent')?.promptTokens, promptTps: med(runs.filter((r) => r.kind === 'agent').map((r) => r.promptTps)), genTps: med(runs.filter((r) => r.kind === 'agent').map((r) => r.genTps)) },
    inGpuMemoryMB: loaded ? Math.round((loaded.size_vram ?? 0) / 1e6) : null, totalMB: loaded ? Math.round((loaded.size ?? 0) / 1e6) : null,
    runs,
  };
  console.error(`${mode}: done`);
}
console.log(JSON.stringify(out, null, 2));
