// CLU 2: the voice as an installed copy has it: the installed sidecar's own voice worker (supertonic-worker.mjs, with
// the ONNX Runtime it ships beside it), run by the installed Node, on a model folder. Loads once, says a sentence in
// two voices and in Hindi, cancels a queued one, and prints what happened as JSON (load and synthesis times, sample
// rate, seconds of audio, real-time factor, memory).
// node e2e/voice-check.mjs <installed sidecar folder> <model folder>
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';

const [side, dir] = process.argv.slice(2);
const w = new Worker(pathToFileURL(path.join(side, 'supertonic-worker.mjs')), { workerData: { dir } });
let seq = 0;
const waiting = new Map();
w.on('message', (m) => { const p = waiting.get(m.id); if (p) { waiting.delete(m.id); m.error ? p.reject(new Error(m.error)) : p.resolve(m.result); } });
w.on('error', (e) => { console.log(JSON.stringify({ ok: false, error: `worker: ${e.message}` })); process.exit(1); });
const call = (op, args) => new Promise((resolve, reject) => { const id = ++seq; waiting.set(id, { resolve, reject }); w.postMessage({ id, op, ...args }); });
const out = { ok: false, runs: [] };
try {
  let t = Date.now();
  out.load = await call('load', { dir }); out.loadMs = Date.now() - t;
  for (const [voice, lang, text] of [['M1', 'en', 'This is CLU, speaking on this computer.'], ['F1', 'en', 'Short answers, made locally.'], ['F2', 'hi', 'नमस्ते, मैं CLU हूँ।']]) {
    t = Date.now();
    const r = await call('synth', { dir, voice, lang, text, steps: 5, speed: 1.05, tag: null });
    out.runs.push({ voice, lang, ms: Date.now() - t, rate: r.rate, seconds: Math.round(r.seconds * 100) / 100, samples: r.pcm.length, rtf: Math.round(((Date.now() - t) / 1000 / r.seconds) * 100) / 100 });
  }
  const pending = call('synth', { dir, voice: 'M2', lang: 'en', text: 'This one is cancelled before it plays.', steps: 5, speed: 1.05, tag: 'x' });
  w.postMessage({ id: 0, op: 'cancel', tag: 'x' });
  out.cancelled = (await pending) === null;
  out.rssMB = Math.round(process.memoryUsage().rss / 1e6);
  out.ok = out.runs.every((r) => r.rate === 44100 && r.seconds > 0.5) && out.cancelled;
} catch (e) { out.error = String(e?.message ?? e); }
console.log(JSON.stringify(out));
await w.terminate();
process.exit(out.ok ? 0 : 1);
