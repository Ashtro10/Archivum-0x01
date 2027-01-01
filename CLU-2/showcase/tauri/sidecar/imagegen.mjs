// CLU performance overhaul, stage 5: pictures made on this computer (Stable Diffusion 1.5-class models through
// stable-diffusion.cpp's `sd` program), without holding up the conversation:
// - a separate process per picture, at a lower priority, using all but two of the processor's cores, so the chat
//   model and the voice keep theirs; the model loads in that process and is gone with it (no memory held between);
// - one picture at a time (a queue): a second waits; cancelling (Stop, or the request ending) takes it out of the
//   queue or ends the process;
// - progress from the program's own step counter.
// It is offered to the model only when the program and a model file are on this computer (find()), so nothing is
// downloaded and nothing changes for anyone who hasn't set it up. Diagrams, charts and molecules stay with draw:
// this is for pictures.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findProgram } from './imageinstall.mjs';

// The program: sd (older releases) or sd-cli (current), .exe on Windows.
const EXES = process.platform === 'win32' ? ['sd-cli.exe', 'sd.exe'] : ['sd-cli', 'sd'];
// CLU: the fast setup, when its files are there (imageinstall.mjs puts them): LCM-LoRA for 4 steps instead of 20, and
// TAESD to decode in ~2 s instead of ~22 and to preview while it works. Measured with SD 1.5 Q4_0, 512x512, 4 CPU cores:
// 41 s in all (first preview at 11 s) against 273 s for 20 steps, and the 4-step picture was the better one.
export const LCM_LORA = 'lcm-lora-sdv1-5';
const MODEL_RE = /\.(gguf|safetensors|ckpt)$/i;

/**
 * Where the generator is: settings ({ bin, model }) first, else <dataDir>/imagegen/sd(.exe) and the first model file in
 * <dataDir>/imagegen/models. → { bin, model } or null.
 */
export function find({ dataDir, settings = {} } = {}) {
  const dir = path.join(dataDir ?? '', 'imagegen');
  const bin = settings.bin || findProgram(dir, EXES) || path.join(dir, EXES[0]);
  let model = settings.model;
  if (!model) {
    try { const f = fs.readdirSync(path.join(dir, 'models')).filter((n) => MODEL_RE.test(n)).sort()[0]; if (f) model = path.join(dir, 'models', f); } catch {}
  }
  try { if (!bin || !model || !fs.statSync(bin).isFile() || !fs.statSync(model).isFile()) return null; } catch { return null; }
  const lora = path.join(dir, 'lora', `${LCM_LORA}.safetensors`), taesd = path.join(dir, 'taesd.safetensors');
  return { bin, model, ...(fs.existsSync(lora) ? { loraDir: path.dirname(lora) } : {}), ...(fs.existsSync(taesd) ? { taesd } : {}) };
}

/** One "step 5/20" from a line of the program's output, or null. */
export function progressOf(line) {
  const m = /\|\s*(\d+)\s*\/\s*(\d+)\s*-\s*[\d.]+\s*(?:s\/it|it\/s)/.exec(String(line));
  return m ? { step: Number(m[1]), of: Number(m[2]) } : null;
}

const clampSize = (n) => Math.min(768, Math.max(256, Math.round((Number(n) || 512) / 64) * 64));
/** The program's arguments for one picture. */
export function sdArgs({ model, prompt, negative = '', width = 512, height = 512, steps = 20, seed, out, threads, loraDir = null, taesd = null, preview = null }) {
  // With LCM-LoRA: 4 steps, no guidance, the LCM sampler (the LoRA named in the prompt, as stable-diffusion.cpp takes it).
  const fast = !!loraDir;
  const a = ['-m', model, '-p', fast ? `${String(prompt)}<lora:${LCM_LORA}:1>` : String(prompt), '-W', String(clampSize(width)), '-H', String(clampSize(height)),
    '--steps', String(fast ? 4 : Math.min(50, Math.max(1, Math.round(steps)))), '--cfg-scale', fast ? '1' : '7', '-o', out, '-t', String(threads)];
  if (fast) a.push('--sampling-method', 'lcm', '--lora-model-dir', loraDir);
  if (taesd) a.push('--taesd', taesd);
  if (preview && taesd) a.push('--preview', 'tae', '--preview-path', preview, '--preview-interval', '1');
  if (negative) a.push('-n', String(negative));
  a.push('-s', String(Number.isInteger(seed) ? seed : Math.floor(Math.random() * 2 ** 31)));
  return a;
}

/**
 * The queue. run(job, { signal, onProgress }) resolves { file, ms } or rejects (cancelled, failed). spawnFn and threads
 * are for tests.
 */
export function createImageGen({ where, outDir, threads = Math.max(1, os.cpus().length - 2), spawnFn = spawn, log = () => {} }) {
  let chain = Promise.resolve();
  let waiting = 0, running = null;
  const one = (job, { signal, onProgress = () => {}, onPreview = () => {} } = {}) => new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(Object.assign(new Error('Cancelled before it started.'), { cancelled: true }));
    const g = where();
    if (!g) return reject(new Error('The picture maker is not set up on this computer.'));
    fs.mkdirSync(outDir, { recursive: true });
    const out = path.join(outDir, `picture-${new Date().toISOString().replace(/[:.]/g, '-')}.png`);
    const t0 = Date.now();
    const preview = g.taesd ? out.replace(/\.png$/, '.preview.png') : null;
    const child = spawnFn(g.bin, sdArgs({ ...job, model: g.model, out, threads, loraDir: g.loraDir ?? null, taesd: g.taesd ?? null, preview }), { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    // The preview picture as it's rewritten each step: the first one is a useful result long before the last.
    let seenPreview = 0;
    const peek = preview ? setInterval(() => { try { const m = fs.statSync(preview).mtimeMs; if (m > seenPreview) { seenPreview = m; onPreview(preview); } } catch {} }, 500) : null;
    running = child;
    try { os.setPriority(child.pid, 10); } catch {} // below normal: the chat model and the voice come first
    let tail = '';
    const read = (b) => {
      const s = String(b); tail = (tail + s).slice(-2000);
      for (const l of s.split(/[\r\n]+/)) { const p = progressOf(l); if (p) onProgress(p); }
    };
    child.stdout?.on('data', read); child.stderr?.on('data', read);
    const stop = () => { try { child.kill(); } catch {} };
    signal?.addEventListener('abort', stop, { once: true });
    child.on('error', (e) => { running = null; if (peek) clearInterval(peek); signal?.removeEventListener('abort', stop); reject(new Error(`The picture maker didn't start: ${e.message}`)); });
    child.on('close', (code) => {
      running = null; signal?.removeEventListener('abort', stop); if (peek) clearInterval(peek);
      if (preview) { try { fs.rmSync(preview, { force: true }); } catch {} }
      if (signal?.aborted) { fs.rm(out, { force: true }, () => {}); return reject(Object.assign(new Error('Cancelled.'), { cancelled: true })); }
      if (code === 0 && fs.existsSync(out)) { log('image_made', { ms: Date.now() - t0, steps: g.loraDir ? 4 : job.steps ?? 20, fast: !!g.loraDir, taesd: !!g.taesd }); return resolve({ file: out, ms: Date.now() - t0 }); }
      reject(new Error(`The picture maker failed (exit ${code}): ${tail.trim().split(/\r?\n/).slice(-2).join(' ').slice(0, 200)}`));
    });
  });
  return {
    get busy() { return !!running || waiting > 0; },
    get waiting() { return waiting; },
    /** Queued behind any picture already being made; cancelling while queued takes it out. */
    make(job, opts = {}) {
      waiting++;
      const turn = chain.then(() => { waiting--; return one(job, opts); }, () => { waiting--; return one(job, opts); });
      chain = turn.catch(() => {});
      return turn;
    },
  };
}
