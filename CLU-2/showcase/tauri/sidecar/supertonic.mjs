// CLU 2's voice: Supertonic 3 (Supertone Inc.), speech synthesis on this computer with ONNX Runtime. No account, no
// key, nothing sent anywhere: once the model's files are here, speaking needs no network.
// - The model: the archived open-weight release, pinned to one revision of huggingface.co/supertone-oss-archive/
//   supertonic-3, each file checked by size and SHA-256 (MODEL below). Downloaded once, with progress, into the
//   user's local app data (or a folder they pick); an interrupted download resumes; a file that fails its check is
//   fetched again. That's the only time the network is used.
// - The voices: the ten preset styles that come with it (M1–M5, F1–F5). What's known about each is what its file says
//   (the sample rate of the recording it was made from), and the M/F naming of the release.
// - Inference runs in a worker thread (supertonic-worker.mjs), so the sidecar keeps answering while a sentence is
//   made: one model loaded once and kept, one sentence at a time, queued; a reply that's stopped drops what's queued
//   for it, and a sentence in progress stops at its next step.
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { dataPaths } from './datadir.mjs';

export const MODEL = Object.freeze({
  id: 'supertonic-3',
  name: 'Supertonic 3',
  maker: 'Supertone Inc.',
  repo: 'supertone-oss-archive/supertonic-3',
  revision: 'aafc6e32416a594460b32413efc49d7fe4ce6d46',
  license: 'OpenRAIL-M',
  licenseFile: 'LICENSE',
  sampleRate: 44100,
  files: Object.freeze([
    { name: 'LICENSE', size: 15007, sha256: '0d944a9110fed9a9602d60e0423a272903e7bd21ab060490774efc77c2275e9f' },
    { name: 'onnx/tts.json', size: 8253, sha256: '42078d3aef1cd43ab43021f3c54f47d2d75ceb4e75f627f118890128b06a0d09' },
    { name: 'onnx/unicode_indexer.json', size: 277676, sha256: '9bf7346e43883a81f8645c81224f786d43c5b57f3641f6e7671a7d6c493cb24f' },
    { name: 'onnx/duration_predictor.onnx', size: 3700147, sha256: 'c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db' },
    { name: 'onnx/text_encoder.onnx', size: 36416150, sha256: 'c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff' },
    { name: 'onnx/vector_estimator.onnx', size: 256534781, sha256: '883ac868ea0275ef0e991524dc64f16b3c0376efd7c320af6b53f5b780d7c61c' },
    { name: 'onnx/vocoder.onnx', size: 101424195, sha256: '085de76dd8e8d5836d6ca66826601f615939218f90e519f70ee8a36ed2a4c4ba' },
    { name: 'voice_styles/M1.json', size: 291748, sha256: 'e35604687f5d23694b8e91593a93eec0e4eca6c0b02bb8ed69139ab2ea6b0a5b' },
    { name: 'voice_styles/M2.json', size: 292055, sha256: 'b76cbf62bac707c710cf0ae5aba5e31eea1a6339a9734bfae33ab98499534a50' },
    { name: 'voice_styles/M3.json', size: 290198, sha256: 'ea1ac35ccb91b0d7ecad533a2fbd0eec10c91513d8951e3b25fbba99954e159b' },
    { name: 'voice_styles/M4.json', size: 291522, sha256: 'ca8eefad4fcd989c9379032ff3e50738adc547eeb5e221b82593a6d7b3bac303' },
    { name: 'voice_styles/M5.json', size: 291469, sha256: 'dd22b92740314321f8ae11c5e87f8dd60d060f15dd3a632b5adf77f471f77af2' },
    { name: 'voice_styles/F1.json', size: 292046, sha256: 'bbdec6ee00231c2c742ad05483df5334cab3b52fda3ba38e6a07059c4563dbc2' },
    { name: 'voice_styles/F2.json', size: 292423, sha256: '7c722c6a72707b1a77f035d67f0d1351ba187738e06f7683e8c72b1df3477fc6' },
    { name: 'voice_styles/F3.json', size: 290794, sha256: '12f6ef2573baa2defa1128069cb59f203e3ab67c92af77b42df8a0e3a2f7c6ab' },
    { name: 'voice_styles/F4.json', size: 291808, sha256: 'c2fa764c1225a76dfc3e2c73e8aa4f70d9ee48793860eb34c295fff01c2e032b' },
    { name: 'voice_styles/F5.json', size: 291479, sha256: '45966e73316415626cf41a7d1c6f3b4c70dbc1ba2bee5c1978ef0ce33244fc8d' },
  ].map(Object.freeze)),
});
export const MODEL_BYTES = MODEL.files.reduce((n, f) => n + f.size, 0);
export const fileUrl = (name, model = MODEL) => `https://huggingface.co/${model.repo}/resolve/${model.revision}/${name}`;

/** The preset voices: their ids, the release's M/F naming, and the sample rate of the recording each was made from
 *  (from each style file's own metadata). Nothing else is claimed about them. */
export const VOICES = Object.freeze([
  ['M1', 'male', 44100], ['M2', 'male', 44100], ['M3', 'male', 24000], ['M4', 'male', 24000], ['M5', 'male', 24000],
  ['F1', 'female', 44100], ['F2', 'female', 44100], ['F3', 'female', 48000], ['F4', 'female', 24000], ['F5', 'female', 24000],
].map(([id, group, source]) => Object.freeze({ id, group, sourceRate: source })));
// The upstream examples' default voice.
export const DEFAULT_VOICE = 'M1';
export const isVoice = (id) => VOICES.some((v) => v.id === id);

/** The languages it reads, by the model's own codes; "na" reads text of any language without a language's rules. */
export const LANGUAGES = Object.freeze([
  ['en', 'English'], ['hi', 'Hindi'], ['ar', 'Arabic'], ['bg', 'Bulgarian'], ['hr', 'Croatian'], ['cs', 'Czech'], ['da', 'Danish'],
  ['nl', 'Dutch'], ['et', 'Estonian'], ['fi', 'Finnish'], ['fr', 'French'], ['de', 'German'], ['el', 'Greek'], ['hu', 'Hungarian'],
  ['id', 'Indonesian'], ['it', 'Italian'], ['ja', 'Japanese'], ['ko', 'Korean'], ['lv', 'Latvian'], ['lt', 'Lithuanian'], ['pl', 'Polish'],
  ['pt', 'Portuguese'], ['ro', 'Romanian'], ['ru', 'Russian'], ['sk', 'Slovak'], ['sl', 'Slovenian'], ['es', 'Spanish'], ['sv', 'Swedish'],
  ['tr', 'Turkish'], ['uk', 'Ukrainian'], ['vi', 'Vietnamese'], ['na', 'Any language (language-agnostic)'],
].map(([code, name]) => Object.freeze({ code, name })));
export const isLanguage = (code) => LANGUAGES.some((l) => l.code === code);
export const DEFAULT_LANGUAGE = 'en';

/** The speech settings a user can change, with their limits and defaults. steps: denoising steps (quality vs time). */
export const SETTINGS = Object.freeze({ speed: { min: 0.7, max: 1.5, def: 1.05 }, steps: { min: 2, max: 12, def: 5 } });
export const clampSetting = (k, v) => { const s = SETTINGS[k]; const n = Number(v); return Number.isFinite(n) ? Math.min(s.max, Math.max(s.min, n)) : s.def; };

/** Where the model lives unless the user picked a folder: local app data on Windows (as the speech-recognition model). */
export function defaultModelDir(env = process.env) {
  const root = env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'CLU 2') : dataPaths().dir;
  return path.join(root, 'models', MODEL.id);
}

const STAMP = '.verified.json';
async function sha256(file) {
  const h = createHash('sha256');
  for await (const c of createReadStream(file)) h.update(c);
  return h.digest('hex');
}

/**
 * What's in a model folder: { state: 'ready' | 'missing' | 'incomplete' | 'corrupt', missing: [names], bad: [names],
 * have (bytes), need (bytes) }. Quick by default (sizes, and the checksums recorded when the files were last verified);
 * deep: every file's SHA-256 computed now.
 */
export async function inspectModel(dir, { deep = false, model = MODEL } = {}) {
  let stamp = {};
  try { stamp = JSON.parse(await fs.readFile(path.join(dir, STAMP), 'utf8')); } catch { /* none yet */ }
  const missing = [], bad = [];
  let have = 0;
  for (const f of model.files) {
    const p = path.join(dir, f.name);
    const st = await fs.stat(p).catch(() => null);
    if (!st) { missing.push(f.name); continue; }
    if (st.size !== f.size) { (st.size < f.size ? missing : bad).push(f.name); continue; }
    have += st.size;
    const known = stamp[f.name];
    const fresh = known && known.sha256 === f.sha256 && known.mtimeMs === st.mtimeMs && known.size === st.size;
    if (deep || !fresh) { if ((await sha256(p)) !== f.sha256) bad.push(f.name); else stamp[f.name] = { sha256: f.sha256, size: st.size, mtimeMs: st.mtimeMs }; }
  }
  if (!missing.length && !bad.length) await fs.writeFile(path.join(dir, STAMP), JSON.stringify(stamp)).catch(() => {});
  const state = bad.length ? 'corrupt' : missing.length === model.files.length ? 'missing' : missing.length ? 'incomplete' : 'ready';
  return { state, missing, bad, have, need: model.files.reduce((n, f) => n + f.size, 0) };
}

/**
 * Downloads what's missing or bad into dir (each file to .part, resumed with a Range request where possible, checked,
 * then moved into place). onProgress({ done, total, file }). The only network use. Throws with a plain reason.
 */
export async function installModel(dir, { onProgress = () => {}, signal, fetchImpl = fetch, deep = true, model = MODEL } = {}) {
  const total = model.files.reduce((n, f) => n + f.size, 0);
  const before = await inspectModel(dir, { deep, model });
  for (const name of before.bad) await fs.rm(path.join(dir, name), { force: true });
  const todo = model.files.filter((f) => before.missing.includes(f.name) || before.bad.includes(f.name));
  let done = total - todo.reduce((n, f) => n + f.size, 0);
  const report = (file) => onProgress({ done, total, file });
  report(null);
  for (const f of todo) {
    const final = path.join(dir, f.name), part = `${final}.part`;
    await fs.mkdir(path.dirname(final), { recursive: true });
    let from = (await fs.stat(part).catch(() => null))?.size ?? 0;
    if (from > f.size) { await fs.rm(part, { force: true }); from = 0; }
    if (from < f.size) {
      const res = await fetchImpl(fileUrl(f.name, model), { signal, redirect: 'follow', headers: from ? { range: `bytes=${from}-` } : {} });
      if (!res.ok) throw new Error(`The download of ${f.name} failed (HTTP ${res.status}).`);
      if (from && res.status !== 206) { from = 0; await fs.rm(part, { force: true }); } // no resume: from the start
      const h = await fs.open(part, from ? 'a' : 'w');
      done += from;
      try {
        for await (const c of res.body) { await h.write(c); done += c.length; report(f.name); }
      } finally { await h.close(); }
    }
    if ((await sha256(part)) !== f.sha256) { await fs.rm(part, { force: true }); throw new Error(`${f.name} didn't match its checksum after downloading; try again.`); }
    await fs.rename(part, final);
  }
  const after = await inspectModel(dir, { deep: true, model });
  if (after.state !== 'ready') throw new Error(`The model is still ${after.state} after installing.`);
  return after;
}

/**
 * The voice engine: a worker thread with the model loaded once. synth() queues one sentence; the answer is
 * { pcm: Int16Array, rate, ms } or null if it was cancelled. cancel(tag) drops the queued sentences with that tag and
 * stops the one in progress. load() is optional (the first synth loads); unload() frees the memory.
 * workerUrl: the worker script (the bundled one beside this file by default).
 */
export function createVoiceEngine({ dir, log = () => {}, workerUrl = new URL('./supertonic-worker.mjs', import.meta.url), WorkerImpl = Worker } = {}) {
  let worker = null, loading = null, seq = 0, loadedAt = 0;
  const pending = new Map();
  function spawn() {
    if (worker) return worker;
    worker = new WorkerImpl(workerUrl, { workerData: { dir: dir() } });
    worker.on('message', (m) => {
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      if (!pending.size) worker?.unref?.(); // idle: it doesn't keep the process alive
      if (m.error) p.reject(Object.assign(new Error(m.error), { code: m.code }));
      else p.resolve(m.result);
    });
    const fail = (e) => {
      const err = e instanceof Error ? e : new Error(`The voice engine stopped (${e}).`);
      for (const p of pending.values()) p.reject(err);
      pending.clear(); worker = null; loading = null;
    };
    worker.on('error', fail);
    worker.on('exit', (code) => { if (worker) fail(code); });
    worker.unref?.();
    return worker;
  }
  const call = (op, args = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    const w = spawn();
    w.ref?.(); // working: kept alive until its answers are in
    w.postMessage({ id, op, ...args });
  });
  return {
    get loaded() { return !!loadedAt; },
    async load() {
      loading ??= (async () => { const t = Date.now(); const r = await call('load', { dir: dir() }); loadedAt = Date.now(); log('voice_load', { ms: Date.now() - t, ...r }); return r; })()
        .catch((e) => { loading = null; throw e; });
      return loading;
    },
    async synth({ text, lang, voice, steps, speed, tag = null }) {
      await this.load();
      return call('synth', { text, lang, voice, steps, speed, tag });
    },
    cancel(tag) { if (worker) worker.postMessage({ id: 0, op: 'cancel', tag }); },
    async unload() { const w = worker; worker = null; loading = null; loadedAt = 0; if (w) await w.terminate(); for (const p of pending.values()) p.reject(new Error('unloaded')); pending.clear(); },
  };
}

/** Whether the worker's runtime can be found (onnxruntime-node beside the bundle, or installed). */
export const runtimeAvailable = (base = new URL('.', import.meta.url)) => existsSync(new URL('node_modules/onnxruntime-node/package.json', base));
