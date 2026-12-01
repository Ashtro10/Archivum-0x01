// CLU 2: how fast the local model is, measured, not guessed. Ollama's own timings (/api/chat, not streamed) for a short
// prompt and for one the size of CLU 2's (its system prompt and tools are about 12–13k tokens), and the time to the
// first streamed token through Free Claude Code (/v1/chat/completions), as CLU 2 receives it.
// node e2e/bench.mjs --model qwen3-vl:4b --fcc-model ollama/qwen3-vl:4b --out bench.json
import { writeFileSync } from 'node:fs';
// No limit on waiting for headers or the next byte: a CPU model can read a long prompt for many minutes.
import { Agent, fetch as ufetch } from 'undici';
const fetch = (url, o) => ufetch(url, { ...o, dispatcher: new Agent({ headersTimeout: 0, bodyTimeout: 0 }) });

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const MODEL = arg('model'), FCC_MODEL = arg('fcc-model'), OUT = arg('out', 'bench.json');
const ms = (ns) => Math.round(Number(ns ?? 0) / 1e6);

// About 12k tokens of plain filler, roughly the size of CLU 2's prompt (≈ 4 characters a token).
// (600 lines measured as ~12k tokens on qwen3-vl; 1200 was 24k.)
const LONG = Array.from({ length: 600 }, (_, i) => `Line ${i}: the quick brown fox jumps over the lazy dog near the river bank.`).join('\n');

// Streamed, so a long prompt doesn't run into the client's wait for headers; Ollama's timings come in the last chunk.
async function ollama(prompt, label) {
  const t0 = Date.now();
  const res = await fetch('http://127.0.0.1:11434/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: MODEL, stream: true, options: { num_predict: 64, temperature: 0 }, messages: [{ role: 'user', content: prompt }] }) });
  const reader = res.body.getReader(), dec = new TextDecoder();
  let buf = '', d = {}, firstMs = null;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      const j = JSON.parse(line);
      if (firstMs == null && (j.message?.content || j.message?.thinking)) firstMs = Date.now() - t0;
      if (j.done) d = j;
    }
  }
  return { label, wallMs: Date.now() - t0, firstTokenWallMs: firstMs, loadMs: ms(d.load_duration), promptTokens: d.prompt_eval_count, promptMs: ms(d.prompt_eval_duration),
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
