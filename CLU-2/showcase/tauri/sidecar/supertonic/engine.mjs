// CLU 2: Supertonic 3 speech synthesis with ONNX Runtime, on this computer.
// Ported from the official Node.js example, nodejs/helper.js in github.com/supertone-oss-archive/supertonic
// (MIT License, Copyright (c) 2025 Supertone Inc.; see LICENSE-supertonic-code-MIT.txt beside this file). The model
// itself is under the OpenRAIL-M licence (downloaded with it, shown in the app).
// Changes from the example: typed arrays instead of nested JavaScript arrays (the same numbers, much less work per
// step), ONNX Runtime passed in (so tests can use a stand-in), one sentence at a time (CLU 2 splits replies into
// sentences itself), the waveform cut to the predicted duration, and no files written. The inference steps, text
// normalisation, inputs and outputs are the example's.

/** The languages the model takes (its own codes), and "na": language-agnostic, for text of unknown language. */
export const LANGS = ['en', 'ko', 'ja', 'ar', 'bg', 'cs', 'da', 'de', 'el', 'es', 'et', 'fi', 'fr', 'hi', 'hr', 'hu', 'id', 'it', 'lt', 'lv', 'nl', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sv', 'tr', 'uk', 'vi', 'na'];

/** The example's text normalisation, then the language tag: what the text encoder reads. */
export function preprocess(text, lang) {
  if (!LANGS.includes(lang)) throw new Error(`Invalid language: ${lang}. Available: ${LANGS.join(', ')}`);
  let t = String(text ?? '').normalize('NFKD');
  t = t.replace(/[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}]+/gu, '');
  const swap = { '–': '-', '‑': '-', '—': '-', _: ' ', '“': '"', '”': '"', '‘': "'", '’': "'", '´': "'", '`': "'",
    '[': ' ', ']': ' ', '|': ' ', '/': ' ', '#': ' ', '→': ' ', '←': ' ' };
  for (const [k, v] of Object.entries(swap)) t = t.replaceAll(k, v);
  t = t.replace(/[♥☆♡©\\]/g, '');
  for (const [k, v] of Object.entries({ '@': ' at ', 'e.g.,': 'for example, ', 'i.e.,': 'that is, ' })) t = t.replaceAll(k, v);
  t = t.replace(/ ,/g, ',').replace(/ \./g, '.').replace(/ !/g, '!').replace(/ \?/g, '?').replace(/ ;/g, ';').replace(/ :/g, ':').replace(/ '/g, "'");
  while (t.includes('""')) t = t.replace('""', '"');
  while (t.includes("''")) t = t.replace("''", "'");
  t = t.replace(/\s+/g, ' ').trim();
  if (!/[.!?;:,'"')\]}…。」』】〉》›»]$/.test(t)) t += '.';
  return `<${lang}>${t}</${lang}>`;
}

/** A voice style file (voice_styles/M1.json …) as the two tensors the model takes. */
export function voiceStyle(ort, json) {
  const s = typeof json === 'string' ? JSON.parse(json) : json;
  const t = (part) => new ort.Tensor('float32', Float32Array.from(part.data.flat(Infinity)), part.dims);
  if (s?.style_ttl?.dims?.[0] !== 1 || s?.style_dp?.dims?.[0] !== 1) throw new Error('A voice style file holds one voice');
  return { ttl: t(s.style_ttl), dp: t(s.style_dp), meta: s.metadata ?? {} };
}

/** Standard normal noise (Box-Muller, as in the example). */
function gaussian(n, rand) {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const u1 = Math.max(1e-10, rand()), u2 = rand();
    out[i] = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  }
  return out;
}

export class SupertonicEngine {
  /** onnx: { dp, enc, vec, voc } sessions; cfg: tts.json; indexer: unicode_indexer.json (code unit → id). */
  constructor({ ort, onnx, cfg, indexer, rand = Math.random }) {
    this.ort = ort; this.s = onnx; this.indexer = indexer; this.rand = rand;
    this.sampleRate = cfg.ae.sample_rate;
    this.baseChunk = cfg.ae.base_chunk_size;
    this.compress = cfg.ttl.chunk_compress_factor;
    this.ldim = cfg.ttl.latent_dim;
  }

  /** Loads the four models from a folder (read with readFile, so the folder can be anywhere). */
  static async load(ort, files, { sessionOptions = {}, rand } = {}) {
    const cfg = JSON.parse(await files.readText('onnx/tts.json'));
    const indexer = JSON.parse(await files.readText('onnx/unicode_indexer.json'));
    const make = (name) => ort.InferenceSession.create(files.path(`onnx/${name}.onnx`), sessionOptions);
    const [dp, enc, vec, voc] = await Promise.all(['duration_predictor', 'text_encoder', 'vector_estimator', 'vocoder'].map(make));
    return new SupertonicEngine({ ort, onnx: { dp, enc, vec, voc }, cfg, indexer, rand });
  }

  textIds(text, lang) {
    const t = preprocess(text, lang);
    const ids = new BigInt64Array(t.length);
    for (let i = 0; i < t.length; i++) ids[i] = BigInt(this.indexer[t.charCodeAt(i)] ?? 0);
    return ids;
  }

  /**
   * One utterance: { wav: Float32Array (cut to its predicted length), seconds, rate }.
   * steps: denoising steps (more is cleaner and slower; the example uses 5); speed: 1 is the model's pace (the example
   * uses 1.05). isCancelled() is checked between steps, so a cancelled one stops early.
   */
  async synth(text, lang, style, { steps = 5, speed = 1.05, isCancelled = () => false } = {}) {
    const { ort } = this;
    const ids = this.textIds(text, lang);
    const n = ids.length;
    const textIds = new ort.Tensor('int64', ids, [1, n]);
    const textMask = new ort.Tensor('float32', new Float32Array(n).fill(1), [1, 1, n]);
    const dp = await this.s.dp.run({ text_ids: textIds, style_dp: style.dp, text_mask: textMask });
    const seconds = dp.duration.data[0] / speed;
    const enc = await this.s.enc.run({ text_ids: textIds, style_ttl: style.ttl, text_mask: textMask });
    if (isCancelled()) return null;
    const wavLen = Math.floor(seconds * this.sampleRate);
    const chunk = this.baseChunk * this.compress;
    const latentLen = Math.max(1, Math.floor((wavLen + chunk - 1) / chunk));
    const dim = this.ldim * this.compress;
    // The latent mask is all ones for a single utterance (its length is the padded length).
    const latentMask = new ort.Tensor('float32', new Float32Array(latentLen).fill(1), [1, 1, latentLen]);
    let latent = gaussian(dim * latentLen, this.rand);
    const total = new ort.Tensor('float32', Float32Array.of(steps), [1]);
    for (let step = 0; step < steps; step++) {
      if (isCancelled()) return null;
      const out = await this.s.vec.run({
        noisy_latent: new ort.Tensor('float32', latent, [1, dim, latentLen]), text_emb: enc.text_emb, style_ttl: style.ttl,
        text_mask: textMask, latent_mask: latentMask, total_step: total, current_step: new ort.Tensor('float32', Float32Array.of(step), [1]),
      });
      latent = Float32Array.from(out.denoised_latent.data);
    }
    if (isCancelled()) return null;
    const voc = await this.s.voc.run({ latent: new ort.Tensor('float32', latent, [1, dim, latentLen]) });
    const all = voc.wav_tts.data;
    return { wav: all.subarray(0, Math.min(all.length, wavLen)), seconds, rate: this.sampleRate };
  }
}

/** Float samples (-1…1) as 16-bit PCM, clipped. */
export function toPcm16(wav) {
  const out = new Int16Array(wav.length);
  for (let i = 0; i < wav.length; i++) { const v = Math.max(-1, Math.min(1, wav[i])); out[i] = v < 0 ? v * 0x8000 : v * 0x7fff; }
  return out;
}
