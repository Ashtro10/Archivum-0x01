// CLU 2: the Supertonic 3 voice (supertonic.mjs, supertonic/engine.mjs, supertonic-worker.mjs).
//  1-3. Without the real model (always): the pinned files, voices and languages; the model folder's states (missing,
//       incomplete, corrupt, ready) and their repair, with a stand-in model served by a stand-in fetch (resumed
//       downloads, a file that fails its checksum, progress); the app's settings and wiring.
//  4.   With the real model, when SUPERTONIC_TEST_DIR points at an installed copy (CI downloads it; skipped otherwise,
//       and it says so): every file checks out; each of the ten voices speaks; English and Hindi; 16-bit PCM at 44.1 kHz;
//       a cancelled reply stops; the worker keeps one model loaded; timings logged.
// Run: npm test
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, statSync, utimesSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_LANGUAGE, DEFAULT_VOICE, LANGUAGES, MODEL, MODEL_BYTES, SETTINGS, VOICES, clampSetting, createVoiceEngine, defaultModelDir, fileUrl, inspectModel, installModel, isLanguage, isVoice } from '../supertonic.mjs';
import { LANGS, preprocess } from '../supertonic/engine.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const sha = (b) => createHash('sha256').update(b).digest('hex');

// 1. What's pinned: one revision, every file with its size and SHA-256; ten voices; the languages the model takes.
{
  assert.match(MODEL.revision, /^[0-9a-f]{40}$/, 'one exact revision, never a branch');
  assert.equal(MODEL.repo, 'supertone-oss-archive/supertonic-3'); assert.equal(MODEL.license, 'OpenRAIL-M');
  for (const f of MODEL.files) { assert.match(f.sha256, /^[0-9a-f]{64}$/, f.name); assert.ok(f.size > 0); }
  assert.deepEqual(MODEL.files.filter((f) => f.name.endsWith('.onnx')).map((f) => f.name).sort(), ['onnx/duration_predictor.onnx', 'onnx/text_encoder.onnx', 'onnx/vector_estimator.onnx', 'onnx/vocoder.onnx']);
  assert.equal(MODEL_BYTES, 401291751, 'about 401 MB in all');
  assert.equal(fileUrl('onnx/tts.json'), `https://huggingface.co/supertone-oss-archive/supertonic-3/resolve/${MODEL.revision}/onnx/tts.json`);
  assert.deepEqual(VOICES.map((v) => v.id), ['M1', 'M2', 'M3', 'M4', 'M5', 'F1', 'F2', 'F3', 'F4', 'F5']);
  for (const v of VOICES) assert.ok(MODEL.files.some((f) => f.name === `voice_styles/${v.id}.json`), `${v.id} has its style file`);
  assert.ok(VOICES.every((v) => Object.keys(v).join() === 'id,group,sourceRate'), 'no invented names, accents or personalities');
  assert.ok(isVoice(DEFAULT_VOICE) && !isVoice('M6') && !isVoice('fish'));
  assert.deepEqual(LANGUAGES.map((l) => l.code).sort(), [...LANGS].sort(), 'the app offers exactly the model\'s languages');
  assert.equal(LANGUAGES.length, 32, '31 languages and "na"');
  assert.ok(isLanguage('hi') && isLanguage('en') && isLanguage('na') && !isLanguage('xx') && !isLanguage('EN'));
  assert.equal(DEFAULT_LANGUAGE, 'en');
  assert.throws(() => preprocess('Hello', 'xx'), /Invalid language/, 'a language is checked before synthesis');
  assert.equal(preprocess('Hello — world', 'en'), '<en>Hello - world.</en>', 'the model\'s own normalisation and tag');
  assert.equal(preprocess('नमस्ते', 'hi').slice(0, 4), '<hi>');
  assert.equal(clampSetting('speed', 9), SETTINGS.speed.max); assert.equal(clampSetting('steps', 'x'), SETTINGS.steps.def);
  assert.ok(defaultModelDir({ LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' }).replaceAll('\\', '/').endsWith('AppData/Local/CLU 2/models/supertonic-3'));
  ok('pinned revision and checksums; ten voices (ids and verified metadata only); 32 language codes, validated');
}

// 2. The model folder: missing, incomplete, corrupt and ready, told apart; repaired from a stand-in source.
{
  const files = [['onnx/a.onnx', Buffer.alloc(3000, 7)], ['onnx/tts.json', Buffer.from('{"x":1}')], ['voice_styles/M1.json', Buffer.from('{"v":1}')]];
  const model = { ...MODEL, files: files.map(([name, b]) => ({ name, size: b.length, sha256: sha(b) })) };
  const source = new Map(files.map(([name, b]) => [fileUrl(name, model), b]));
  const asked = [];
  // A stand-in for the network: serves the files, honours Range requests (206), counts what was asked.
  const fetchImpl = async (url, opts = {}) => {
    asked.push({ url, range: opts.headers?.range ?? null });
    const b = source.get(url);
    if (!b) return new Response('no', { status: 404 });
    const from = Number(/bytes=(\d+)-/.exec(opts.headers?.range ?? '')?.[1] ?? 0);
    return new Response(b.subarray(from), { status: from ? 206 : 200 });
  };
  const dir = mkdtempSync(path.join(os.tmpdir(), 'clu2-tts-'));
  try {
    assert.equal((await inspectModel(dir, { model })).state, 'missing');
    // Part of one file there already (an interrupted download): it resumes from where it stopped.
    mkdirSync(path.join(dir, 'onnx'), { recursive: true });
    writeFileSync(path.join(dir, 'onnx/a.onnx.part'), files[0][1].subarray(0, 1000));
    const progress = [];
    const r = await installModel(dir, { model, fetchImpl, onProgress: (p) => progress.push(p) });
    assert.equal(r.state, 'ready');
    assert.deepEqual(asked.find((a) => a.url.endsWith('a.onnx')).range, 'bytes=1000-', 'resumed, not started again');
    assert.equal(progress.at(-1).done, progress.at(-1).total, 'progress reaches the total');
    assert.equal((await inspectModel(dir, { model })).state, 'ready');
    // Installed: no more downloads.
    asked.length = 0; await installModel(dir, { model, fetchImpl });
    assert.equal(asked.length, 0, 'a ready model is never downloaded again');
    // Corrupt: same size, different bytes. The quick check sees it (the file changed since it was verified).
    const p = path.join(dir, 'onnx/tts.json');
    writeFileSync(p, '{"y":2}'); const t = new Date(Date.now() + 5000); utimesSync(p, t, t);
    const bad = await inspectModel(dir, { model });
    assert.equal(bad.state, 'corrupt'); assert.deepEqual(bad.bad, ['onnx/tts.json']);
    // Incomplete: a file missing.
    rmSync(path.join(dir, 'voice_styles/M1.json'));
    const half = await inspectModel(dir, { model });
    assert.ok(half.missing.includes('voice_styles/M1.json') && half.bad.includes('onnx/tts.json'));
    // Repair: only what's wrong is fetched again.
    asked.length = 0;
    assert.equal((await installModel(dir, { model, fetchImpl })).state, 'ready');
    assert.deepEqual(asked.map((a) => a.url.split('/').pop()).sort(), ['M1.json', 'tts.json'], 'only the bad and missing files');
    // A download that doesn't match its checksum is refused, and the folder isn't left looking ready.
    source.set(fileUrl('voice_styles/M1.json', model), Buffer.from('{"v":9}'));
    rmSync(path.join(dir, 'voice_styles/M1.json'));
    await assert.rejects(installModel(dir, { model, fetchImpl }), /didn't match its checksum/);
    assert.equal((await inspectModel(dir, { model })).state, 'incomplete');
    // No network at all: a plain failure, nothing else tried.
    await assert.rejects(installModel(dir, { model, fetchImpl: async () => { throw new TypeError('fetch failed'); } }), /fetch failed/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  ok('missing, incomplete and corrupt told apart; resumed download; only what\'s wrong is fetched; bad checksum refused');
}

// 3. The app: one voice engine, the settings kept in its config, no old services, no network while speaking.
{
  const side = readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.match(side, /ttsVoice: DEFAULT_VOICE, ttsLang: DEFAULT_LANGUAGE, ttsSpeed: TTS_SETTINGS\.speed\.def, ttsSteps: TTS_SETTINGS\.steps\.def, ttsDir: null,/, 'voice settings saved with the rest');
  assert.match(side, /if \(key === 'voice' && isVoice\(value\) && value !== config\.ttsVoice\) config\.ttsVoice = value;/, 'only real voices are kept');
  assert.match(side, /else if \(key === 'lang' && isLanguage\(value\) && value !== config\.ttsLang\) config\.ttsLang = value;/, 'only real languages');
  assert.match(side, /if \(!isVoice\(config\.ttsVoice\)\) config\.ttsVoice = DEFAULT_VOICE;/, 'a broken saved voice falls back to the default');
  assert.equal((side.match(/createVoiceEngine\(/g) ?? []).length, 1, 'one engine (one model in memory)');
  assert.ok(!/fish\.mjs|gemini\.mjs|voicestudio\.mjs|FishVoice|GeminiVoice|StudioVoice|fishkey|geminikey|voiceKeyLogin/.test(side), 'no old voice services');
  const worker = readFileSync(new URL('../supertonic-worker.mjs', import.meta.url), 'utf8'), engine = readFileSync(new URL('../supertonic/engine.mjs', import.meta.url), 'utf8');
  assert.ok(!/fetch\(|https?:\/\/|node:https?|node:net/.test(worker + engine), 'synthesis code has no network calls at all');
  ok('settings kept and validated; one engine; no old services; the synthesis path has no network calls');
}

// 4. The real model, when installed (SUPERTONIC_TEST_DIR).
const real = process.env.SUPERTONIC_TEST_DIR;
if (!real) console.log('  skip: real-model checks (set SUPERTONIC_TEST_DIR to an installed Supertonic 3 folder)');
else {
  const deep = await inspectModel(real, { deep: true });
  assert.equal(deep.state, 'ready', `every pinned file checks out (${JSON.stringify(deep)})`);
  const times = [];
  const engine = createVoiceEngine({ dir: () => real, log: (k, d) => times.push([k, d]) });
  try {
    const t0 = Date.now(); await engine.load(); const loadMs = Date.now() - t0;
    const out = [];
    for (const v of VOICES) {
      const r = await engine.synth({ text: 'This is a voice check.', lang: 'en', voice: v.id, steps: 5, speed: 1.05 });
      assert.ok(r.pcm instanceof Int16Array && r.rate === 44100, `${v.id}: 16-bit PCM at 44.1 kHz`);
      assert.ok(r.seconds > 0.5 && r.seconds < 6, `${v.id}: a plausible length (${r.seconds.toFixed(2)} s)`);
      let peak = 0; for (const s of r.pcm) peak = Math.max(peak, Math.abs(s));
      assert.ok(peak > 1000, `${v.id}: not silence (peak ${peak})`);
      out.push([v.id, r.ms, r.seconds]);
    }
    const hi = await engine.synth({ text: 'नमस्ते, आप कैसे हैं?', lang: 'hi', voice: 'F1', steps: 5, speed: 1.05 });
    assert.ok(hi.seconds > 0.5, 'Hindi speaks');
    const mixed = await engine.synth({ text: 'CLU 2 का नया version तैयार है।', lang: 'hi', voice: 'M1', steps: 5, speed: 1.05 });
    assert.ok(mixed.seconds > 0.5, 'mixed Hindi and English in one sentence');
    // Cancellation: three sentences of one reply, cancelled at once: none plays.
    const p = ['One.', 'Two is a longer one.', 'Three.'].map((text) => engine.synth({ text, lang: 'en', voice: 'M1', steps: 5, speed: 1.05, tag: 'r1' }));
    engine.cancel('r1');
    assert.deepEqual((await Promise.all(p)).map((x) => x), [null, null, null], 'a cancelled reply\'s sentences don\'t come back');
    const after = await engine.synth({ text: 'And the next reply still speaks.', lang: 'en', voice: 'M1', steps: 5, speed: 1.05, tag: 'r2' });
    assert.ok(after.seconds > 0.5);
    const rtf = out.map(([, ms, s]) => ms / 1000 / s);
    console.log(`  timings: load ${loadMs} ms; per sentence ${Math.min(...out.map((x) => x[1]))}-${Math.max(...out.map((x) => x[1]))} ms; real-time factor ${Math.min(...rtf).toFixed(2)}-${Math.max(...rtf).toFixed(2)}; rss ${Math.round(process.memoryUsage().rss / 1e6)} MB`);
    ok('real model: every file checks out; all ten voices speak; English, Hindi, mixed; 16-bit 44.1 kHz; cancellation');
  } finally { await engine.unload(); }
}
console.log('supertonic tests: passed');

// CLU 2 latency round 12: the voice engine uses half the cores (speech is made while the model writes the rest of
// the reply; with every core it cut the model's writing speed by ~60% on a CPU).
{
  const { readFileSync } = await import('node:fs');
  const w = readFileSync(new URL('../supertonic-worker.mjs', import.meta.url), 'utf8');
  if (!/Math\.max\(1, Math\.floor\(os\.availableParallelism\(\) \/ 2\)\)/.test(w) || !/intraOpNumThreads: threads, interOpNumThreads: 1/.test(w)) throw new Error('the voice engine should use half the cores');
  console.log('supertonic thread limit tests: passed');
}
