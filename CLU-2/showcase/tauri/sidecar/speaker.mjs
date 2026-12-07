// CLU 2: speaks replies with Supertonic 3 on this computer (supertonic.mjs) and hands the audio to the overlay
// ({ kind: 'speech' } messages: 16-bit mono PCM, base64, with its sample rate).
// - A reply comes in sentence by sentence (speech.mjs SpeechText): each is made in the voice engine's worker, in
//   order, and played as soon as it's ready while the next is made. The model makes a whole sentence at a time (it
//   doesn't stream within one), so the first audio comes once the first sentence is made.
// - Pauses: none are added inside a sentence (commas are the model's own prosody); after a sentence, a short
//   silence by how it ends: full stop, question or exclamation a little longer than a colon or a line without one.
// - Each reply has its own id; stopping it cancels its queued sentences in the engine, so a stopped reply never plays
//   over the next, and two replies never overlap.
// - Beats: when something slow starts and nothing's been said, a short line ("One sec.") so it's never silent; made
//   once per voice and kept in memory.
// - It never falls back to anything else: a sentence that fails is reported once (onProblem) and the reply stays text.
import { cueFeel } from './speech.mjs';

export const BEATS = ['One sec.', 'On it.', 'Let me check.', 'Give me a moment.', 'Looking now.', 'Hang on.', 'Just a second.', 'Checking.'];
// Silence after a sentence, in seconds, by how it ends.
export const PAUSES = { stop: 0.24, colon: 0.16, other: 0.1 };

/** A sentence as Supertonic should read it: voice cues ([happy] …) and leftover markup out; '' if nothing's left. */
export function forSpeech(sentence) {
  return String(sentence ?? '')
    .replace(/\[[^\]\n]{1,24}\]/g, ' ') // voice cues and checkboxes
    .replace(/[*_~`#>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1') // no space left before punctuation where markup was
    .trim()
    .replace(/^[-•]\s*/, '');
}
/** The pause after a sentence, by its last character. */
export function pauseAfter(sentence) {
  const end = String(sentence ?? '').trim().replace(/["'”’)\]]+$/, '').slice(-1);
  return /[.!?…。！？]/.test(end) ? PAUSES.stop : /[:;]/.test(end) ? PAUSES.colon : PAUSES.other;
}
/** The language a sentence is read in: the one picked; English text with Devanagari in it is read as Hindi. */
export function langFor(sentence, picked) {
  if (picked === 'en' && /[ऀ-ॿ]/.test(sentence)) return 'hi';
  return picked;
}
const silence = (rate, seconds) => Buffer.alloc(Math.round(rate * seconds) * 2);
const b64 = (pcm) => Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString('base64');

/**
 * engine: supertonic.mjs createVoiceEngine(); settings(): { voice, lang, speed, steps }; ready(): the model is
 * installed and checked. emit(message) to the overlay; log(kind, data); onProblem({ reason, message }).
 */
export function createSpeaker({ engine, settings, ready, emit, log = () => {}, onProblem = () => {}, beatPhrases = BEATS, now = () => Date.now() }) {
  let seq = 0, current = null;
  const beats = new Map(); // voice → Map(phrase → { pcm, rate })

  // CLU 2 latency: once the model is loaded, the beats ("One sec.") are made in the voice picked, so the first beat plays
  // at once instead of after ~0.4 s of synthesis. (A throwaway first line was measured and didn't make the first real
  // sentence any faster, so there isn't one.) Background work: a reply starting cancels what's left (tag 'warm').
  let warming = false;
  async function warm() {
    if (warming) return;
    warming = true;
    const s = settings(), t0 = now();
    try {
      if (!beats.has(s.voice)) beats.set(s.voice, new Map());
      for (const phrase of beatPhrases) {
        if (current) break;
        if (beats.get(s.voice).has(phrase)) continue;
        const r = await make(phrase, 'warm', s);
        if (!r) break;
        beats.get(s.voice).set(phrase, r);
      }
      log('voice_warm', { ms: now() - t0, beats: beats.get(s.voice).size });
    } catch { /* cancelled, or the voice failed: a reply says so itself */ }
    finally { warming = false; }
  }

  function stopAll() {
    if (current) { current.abort(); current = null; }
    emit({ kind: 'speech', stop: true });
  }

  /** One sentence in the voice picked now: { pcm (Int16Array), rate } or null (cancelled). */
  function make(text, tag, s = settings()) {
    return engine.synth({ text, lang: langFor(text, s.lang), voice: s.voice, speed: s.speed, steps: s.steps, tag });
  }

  /** A new reply's voice. say(sentence) as they come, then end(); abort() stops it. Null when the model isn't ready. */
  function start({ voice: forVoice = null } = {}) {
    if (!ready()) return null;
    stopAll();
    engine.cancel('warm'); // the warm-up gives way to a reply
    const id = `s${++seq}`, t0 = now(), s = { ...settings(), ...(forVoice ? { voice: forVoice } : {}) };
    let chain = Promise.resolve(), done = false, ended = false, heard = false, failed = false, chars = 0, queued = 0, spoken = 0, feel = null;
    const finish = (whole) => {
      if (done) return;
      done = true;
      emit({ kind: 'speech', id, end: true, ...(whole && heard && chars ? { chars } : {}) });
      if (current === me) current = null;
    };
    const play = (pcm, rate, after) => {
      if (done) return;
      if (!heard) { heard = true; log('speech_first_audio', { id, ms: now() - t0, voice: s.voice }); }
      emit({ kind: 'speech', id, rate, pcm: b64(pcm) });
      if (after) emit({ kind: 'speech', id, rate, pcm: silence(rate, after).toString('base64') });
    };
    const me = {
      id,
      say(sentence) {
        if (done || failed) return;
        const text = forSpeech(sentence);
        if (!/[\p{L}\p{N}]/u.test(text)) return; // nothing to read out (a stray symbol): never sent to the model
        const f = cueFeel(sentence);
        if (f !== feel) { feel = f; emit({ kind: 'speech', id, feel: f, at: spoken }); }
        spoken += text.length + 1;
        queued++;
        chain = chain.then(async () => {
          if (done) return;
          try {
            const r = await make(text, id, s);
            if (!r || done) return;
            chars += text.length + 1;
            play(r.pcm, r.rate, pauseAfter(text));
          } catch (e) {
            if (done) return;
            failed = true;
            log('speech_error', { id, heard, message: String(e?.message ?? e).slice(0, 300) });
            if (!heard) onProblem({ reason: e?.code ?? 'error', message: String(e?.message ?? e) });
            finish(false);
          }
        });
      },
      /** Something slow is starting: a short beat, unless it's already said something. */
      beat() {
        if (done || queued || heard) return false;
        const phrase = beatPhrases[Math.floor(Math.random() * beatPhrases.length)];
        const have = beats.get(s.voice)?.get(phrase);
        if (have) { play(have.pcm, have.rate, PAUSES.other); return true; }
        // Not made yet in this voice: made now (and kept), played if the reply hasn't started talking by then.
        make(phrase, `${id}-beat`, s).then((r) => {
          if (!r) return;
          if (!beats.has(s.voice)) beats.set(s.voice, new Map());
          beats.get(s.voice).set(phrase, r);
          if (!queued && !heard) play(r.pcm, r.rate, PAUSES.other);
        }).catch(() => {});
        return true;
      },
      end() { if (done || ended) return; ended = true; chain = chain.then(() => finish(true)); },
      abort() { if (done) return; done = true; engine.cancel(id); engine.cancel(`${id}-beat`); if (current === me) current = null; },
    };
    log('speech_start', { id, voice: s.voice, lang: s.lang, speed: s.speed, steps: s.steps });
    current = me;
    return me;
  }

  return {
    get on() { return !!ready(); },
    get speaking() { return !!current; },
    start,
    stop: stopAll,
    /** Loads the model ahead of the first reply (while the user is still talking); quiet if it can't. */
    prewarm() {
      if (!ready() || engine.loaded) return;
      engine.load().then(() => warm()).catch((e) => log('voice_load_error', { message: String(e?.message ?? e).slice(0, 300) }));
    },
    /** One line in a given voice, for the voice picker: the same words for every voice, made here, never fetched. */
    preview(voice, text) {
      const v = start({ voice });
      if (!v) return null;
      v.say(text); v.end();
      return v.id;
    },
    forgetBeats() { beats.clear(); },
  };
}
