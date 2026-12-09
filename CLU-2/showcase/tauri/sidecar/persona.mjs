// CLU: personality, form of address, reply language, pronunciation fixes, the metallic voice and quiet hours, ported
// from the original CLU (Settings.kt persona.* / voice.* / quiet.*, PromptBuilder.styleLines, SpeechTextPreprocessor,
// VoiceEffect, QuietHours). The style lines are the original's own wording.
//
// One difference, on purpose: the original always sent every style line. CLU's system prompt is cached and already
// describes its manner, so a line is sent only for a setting changed from its default (every default is the original's
// default). Untouched, requests stay byte-for-byte as they were.

/** The settings, their choices (original values and labels) and defaults. */
export const PERSONA = Object.freeze({
  responseLength: { label: 'Response length', def: 'balanced', choices: [['brief', 'Brief'], ['balanced', 'Balanced'], ['detailed', 'Detailed']] },
  formality: { label: 'Formality', def: 'neutral', choices: [['casual', 'Casual'], ['neutral', 'Neutral'], ['formal', 'Formal']] },
  humor: { label: 'Humour', def: 'dry', choices: [['none', 'None'], ['dry', 'Dry, occasional'], ['frequent', 'Frequent']] },
  sarcasm: { label: 'Sarcasm', def: 'light', choices: [['off', 'Off'], ['light', 'Light'], ['sharp', 'Sharp']] },
  directness: { label: 'Directness', def: 'direct', choices: [['diplomatic', 'Diplomatic'], ['direct', 'Direct'], ['blunt', 'Blunt']] },
  explanation: { label: 'Explanations', def: 'balanced', choices: [['minimal', 'Conclusions only'], ['balanced', 'Brief reasoning'], ['thorough', 'Step-by-step reasoning']] },
  proactivity: { label: 'Unprompted observations', def: 'occasional', choices: [['off', 'Never'], ['occasional', 'When clearly useful'], ['active', 'Freely']] },
  language: { label: 'Reply language', def: 'en', choices: [['en', 'English'], ['hi', 'Hindi'], ['hinglish', 'Hinglish']] },
});
export const LIMITS = Object.freeze({ address: 40, custom: 2000, pronunciations: 50, pronunciation: 120 });

/** The original's style lines (PromptBuilder.styleLines, lengthLine, langLine), by setting and value. */
const LINES = {
  responseLength: { brief: 'Keep replies brief: one to three sentences unless more is truly necessary.', detailed: 'Give detailed, well-structured replies.', balanced: 'Keep replies reasonably concise; expand only when the topic needs it.' },
  formality: { casual: 'Speak casually.', formal: 'Speak formally and precisely.', neutral: 'Use a neutral, measured register.' },
  humor: { none: 'Do not use humour.', frequent: 'Use humour often, but keep it intelligent.', dry: 'Use dry humour occasionally.' },
  sarcasm: { off: 'Do not be sarcastic.', sharp: 'Sharp sarcasm is welcome when it fits.', light: 'Light sarcasm is acceptable.' },
  directness: { diplomatic: 'Deliver judgements diplomatically.', blunt: 'Be blunt: state conclusions without softening.', direct: 'Be direct.' },
  explanation: { minimal: 'Give conclusions without explaining your reasoning unless asked.', thorough: 'Explain your reasoning step by step.', balanced: "Briefly give the key reason behind an answer when it isn't obvious." },
  proactivity: { off: 'Answer only what was asked; do not add unrequested observations or suggestions.', active: 'Point out risks, better options and relevant related points even when not asked, briefly.', occasional: 'Add an unrequested observation only when it clearly matters (a real risk or a much better option), in one sentence.' },
  language: { hi: 'Respond in Hindi (Devanagari script).', hinglish: 'Respond in Hinglish (Hindi and English mixed, Latin script).', en: null },
};

const one = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

/** The saved persona, cleaned: unknown values go back to the default. */
export function personaOf(saved = {}) {
  const p = {};
  for (const [k, d] of Object.entries(PERSONA)) p[k] = d.choices.some(([v]) => v === saved?.[k]) ? saved[k] : d.def;
  p.address = one(saved?.address, LIMITS.address);
  p.custom = String(saved?.custom ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f]+/g, ' ').trim().slice(0, LIMITS.custom);
  return p;
}

/** Lines for CLU's system prompt: only settings changed from the default, then address and custom instructions. '' if none. */
export function personaBlock(saved, { userName = '' } = {}) {
  const p = personaOf(saved), out = [];
  for (const k of Object.keys(PERSONA)) if (p[k] !== PERSONA[k].def && LINES[k][p[k]]) out.push(LINES[k][p[k]]);
  if (p.address) out.push(`Address ${userName || 'the user'} as "${p.address}".`);
  if (p.custom) out.push(`${userName || 'The user'}'s instructions: ${p.custom.replace(/\n+/g, ' ')}`);
  return out.length ? `\n\n## Style they chose\n${out.join('\n')}` : '';
}

/** "word=say it like this" entries, cleaned; malformed ones dropped (as the original's parser drops them). */
export function cleanPronunciations(list) {
  const out = [];
  for (const e of Array.isArray(list) ? list : String(list ?? '').split('\n')) {
    const s = one(e, LIMITS.pronunciation), i = s.indexOf('=');
    if (i <= 0 || i === s.length - 1) continue;
    const word = s.slice(0, i).trim(), say = s.slice(i + 1).trim();
    if (word && say) out.push(`${word}=${say}`);
    if (out.length >= LIMITS.pronunciations) break;
  }
  return out;
}
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** SpeechTextPreprocessor.apply: whole-word, case-insensitive replacements, in order. Only the text that is spoken. */
export function pronounce(text, entries) {
  let t = String(text ?? '');
  for (const e of cleanPronunciations(entries)) {
    const i = e.indexOf('=');
    t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}_])${esc(e.slice(0, i))}(?![\\p{L}\\p{N}_])`, 'giu'), e.slice(i + 1));
  }
  return t;
}

/**
 * VoiceEffect.process: ring modulation (a 55–95 Hz sine carrier) blended with a 4.5 ms feedback comb filter, by amount
 * in [0, 1]; 0 leaves the sound as it is. pcm: Int16Array (Supertonic's output). Returns a new Int16Array.
 */
export function metallic(pcm, rate, amount) {
  const amt = Math.min(1, Math.max(0, Number(amount) || 0));
  if (amt <= 0.001 || !pcm?.length) return pcm;
  const carrier = 55 + 40 * amt, delay = Math.max(1, Math.trunc(rate * 0.0045)), fb = 0.35 + 0.3 * amt;
  const line = new Float32Array(delay), out = new Int16Array(pcm.length);
  const ringMix = 0.45 * amt, combMix = 0.6 * amt, step = (2 * Math.PI * carrier) / rate;
  let idx = 0, phase = 0;
  for (let i = 0; i < pcm.length; i++) {
    const x = pcm[i] / 32768;
    const ring = x * Math.sin(phase);
    phase += step; if (phase > 2 * Math.PI) phase -= 2 * Math.PI;
    const combOut = x + fb * line[idx];
    line[idx] = combOut; idx = (idx + 1) % delay;
    const y = (1 - ringMix - combMix * 0.5) * x + ringMix * ring + combMix * 0.5 * combOut * 0.6;
    out[i] = Math.round(Math.min(1, Math.max(-1, y)) * 32767);
  }
  return out;
}

/** Quiet hours (QuietHours.kt): a window of the day, which may cross midnight ("22:30"–"07:00"). */
export const QUIET_DEFAULT = Object.freeze({ on: true, start: '22:30', end: '07:00', muteSpeech: false });
const mins = (hhmm) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm ?? '')); return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null; };
export function quietOf(saved = {}) {
  return { on: saved?.on !== undefined ? !!saved.on : QUIET_DEFAULT.on, start: mins(saved?.start) != null ? saved.start : QUIET_DEFAULT.start,
    end: mins(saved?.end) != null ? saved.end : QUIET_DEFAULT.end, muteSpeech: !!saved?.muteSpeech };
}
export function inQuiet(saved, date = new Date()) {
  const q = quietOf(saved);
  if (!q.on) return false;
  const s = mins(q.start), e = mins(q.end), n = date.getHours() * 60 + date.getMinutes();
  if (s === e) return false;
  return s < e ? n >= s && n < e : n >= s || n < e;
}
