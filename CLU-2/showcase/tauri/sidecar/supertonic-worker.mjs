// CLU 2: the voice engine's worker thread (supertonic.mjs starts it). The model is loaded once and kept; sentences are
// made one at a time in the order they come; a cancelled tag drops its queued sentences and stops the one in progress
// at its next step. ONNX Runtime runs on CPU (all of its usual threads); nothing here uses the network.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { SupertonicEngine, toPcm16, voiceStyle } from './supertonic/engine.mjs';

let engine = null, ort = null, dir = workerData?.dir ?? null;
const styles = new Map();
const queue = [];
const cancelled = new Set();
let running = false;

const files = () => ({ readText: (p) => fs.readFile(path.join(dir, p), 'utf8'), path: (p) => path.join(dir, p) });

async function load(d) {
  if (d && d !== dir) { dir = d; engine = null; styles.clear(); }
  if (engine) return { cached: true };
  ort ??= await import('onnxruntime-node');
  const t = Date.now();
  // CLU 2 latency round 12: half the cores (at least one, as set by SUPERTONIC_THREADS for tests). ONNX Runtime takes all
  // of them by default, and speech is made while the model is still writing the rest of the reply: on a CPU that cut
  // the model's writing speed by ~60%. Speech is still made several times faster than it plays.
  const threads = Number(process.env.SUPERTONIC_THREADS) || Math.max(1, Math.floor(os.availableParallelism() / 2));
  engine = await SupertonicEngine.load(ort, files(), { sessionOptions: { executionProviders: ['cpu'], graphOptimizationLevel: 'all', intraOpNumThreads: threads, interOpNumThreads: 1 } });
  return { ms: Date.now() - t, rate: engine.sampleRate };
}
async function style(id) {
  if (!/^[MF][1-5]$/.test(id)) throw Object.assign(new Error(`Unknown voice: ${id}`), { code: 'voice' });
  if (!styles.has(id)) styles.set(id, voiceStyle(ort, await fs.readFile(path.join(dir, 'voice_styles', `${id}.json`), 'utf8')));
  return styles.get(id);
}

async function pump() {
  if (running) return;
  running = true;
  while (queue.length) {
    const m = queue.shift();
    if (m.tag != null && cancelled.has(m.tag)) { parentPort.postMessage({ id: m.id, result: null }); continue; }
    try {
      await load(m.dir);
      const t = Date.now();
      const r = await engine.synth(m.text, m.lang, await style(m.voice), { steps: m.steps, speed: m.speed, isCancelled: () => m.tag != null && cancelled.has(m.tag) });
      if (!r) { parentPort.postMessage({ id: m.id, result: null }); continue; }
      const pcm = toPcm16(r.wav);
      parentPort.postMessage({ id: m.id, result: { pcm, rate: r.rate, ms: Date.now() - t, seconds: pcm.length / r.rate } }, [pcm.buffer]);
    } catch (e) {
      parentPort.postMessage({ id: m.id, error: String(e?.message ?? e), code: e?.code ?? null });
    }
  }
  running = false;
}

parentPort.on('message', async (m) => {
  if (m.op === 'cancel') { cancelled.add(m.tag); if (cancelled.size > 200) cancelled.delete(cancelled.values().next().value); return; }
  if (m.op === 'load') {
    try { parentPort.postMessage({ id: m.id, result: await load(m.dir) }); } catch (e) { parentPort.postMessage({ id: m.id, error: String(e?.message ?? e), code: 'load' }); }
    return;
  }
  if (m.op === 'synth') { queue.push(m); pump(); }
});
