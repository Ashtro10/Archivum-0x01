// CLU 2: how fast the local model is, measured, not guessed. Ollama's own timings (/api/chat, not streamed) for a short
// prompt and for one the size of CLU 2's (its system prompt and tools are about 12–13k tokens), and the time to the
// first streamed token through Free Claude Code (/v1/chat/completions), as CLU 2 receives it.
// node e2e/bench.mjs --model qwen3-vl:4b --fcc-model ollama/qwen3-vl:4b --out bench.json
import { writeFileSync } from 'node:fs';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const MODEL = arg('model'), FCC_MODEL = arg('fcc-model'), OUT = arg('out', 'bench.json');
const ms = (ns) => Math.round(Number(ns ?? 0) / 1e6);

// About 12k tokens of plain filler, roughly the size of CLU 2's prompt (≈ 4 characters a token).
const LONG = Array.from({ length: 1200 }, (_, i) => `Line ${i}: the quick brown fox jumps over the lazy dog near the river bank.`).join('\n');

async function ollama(prompt, label) {
  const t0 = Date.now();
  const res = await fetch('http://127.0.0.1:11434/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: MODEL, stream: false, options: { num_predict: 64, temperature: 0 }, messages: [{ role: 'user', content: prompt }] }) });
  const d = await res.json();
  return { label, wallMs: Date.now() - t0, loadMs: ms(d.load_duration), promptTokens: d.prompt_eval_count, promptMs: ms(d.prompt_eval_duration),
    promptTokensPerSec: d.prompt_eval_duration ? Math.round((d.prompt_eval_count / (d.prompt_eval_duration / 1e9)) * 10) / 10 : null,
    outTokens: d.eval_count, genMs: ms(d.eval_duration), genTokensPerSec: d.eval_duration ? Math.round((d.eval_count / (d.eval_duration / 1e9)) * 10) / 10 : null,
    timeToFirstTokenMs: ms(Number(d.load_duration ?? 0) + Number(d.prompt_eval_duration ?? 0)) };
}

async function viaFcc(prompt, label) {
  const t0 = Date.now();
  const res = await fetch('http://127.0.0.1:8082/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: FCC_MODEL, stream: true, max_tokens: 64, messages: [{ role: 'user', content: prompt }] }) });
  const reader = res.body.getReader(), dec = new TextDecoder();
  let first = null, chunks = 0, text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const s = dec.decode(value);
    for (const m of s.matchAll(/"content":\s*"((?:[^"\\]|\\.)*)"/g)) { if (m[1] && first == null) first = Date.now() - t0; if (m[1]) { chunks++; text += m[1]; } }
  }
  return { label, status: res.status, timeToFirstTokenMs: first, totalMs: Date.now() - t0, contentChunks: chunks, sample: text.slice(0, 80) };
}

const out = { model: MODEL, runs: [] };
out.runs.push(await ollama('Say hello in five words.', 'ollama short prompt (cold or warm)'));
out.runs.push(await ollama('Say hello in five words.', 'ollama short prompt (warm)'));
out.runs.push(await ollama(`${LONG}\n\nHow many lines were there? Answer in one sentence.`, 'ollama ~12k-token prompt'));
if (FCC_MODEL) {
  out.runs.push(await viaFcc('Say hello in five words.', 'through FCC, short prompt, streamed'));
  // A different first line, so Ollama can't reuse the cached prompt from the run above.
  out.runs.push(await viaFcc(`Second copy.\n${LONG}\n\nHow many lines were there? Answer in one sentence.`, 'through FCC, ~12k-token prompt, streamed'));
}
writeFileSync(OUT, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
