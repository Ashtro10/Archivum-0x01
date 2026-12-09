// CLU subsystem 4 (port of the original CLU's personality, pronunciation, metallic voice and quiet-hours settings,
// persona.mjs): the original's own style lines, sent only for settings changed from the default (untouched, CLU's
// prompt is byte-for-byte as before); CLU only, never the companions; pronunciation fixes whole-word, case-insensitive,
// in what is spoken only; the metallic effect (0 leaves the sound untouched); quiet hours across midnight; mute in
// quiet hours stops speech, not text. Run: npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PERSONA, cleanPronunciations, inQuiet, metallic, personaBlock, personaOf, pronounce, quietOf } from '../persona.mjs';
import { createSpeaker } from '../speaker.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const src = (f) => readFileSync(fileURLToPath(new URL(`../${f}`, import.meta.url)), 'utf8');

// 1. Defaults are the original's; untouched, nothing is added.
assert.deepEqual(Object.fromEntries(Object.entries(PERSONA).map(([k, d]) => [k, d.def])),
  { responseLength: 'balanced', formality: 'neutral', humor: 'dry', sarcasm: 'light', directness: 'direct', explanation: 'balanced', proactivity: 'occasional', language: 'en' });
assert.equal(personaBlock({}), '');
assert.equal(personaBlock({ formality: 'neutral', humor: 'dry', address: '  ', custom: '' }), '', 'defaults chosen explicitly: still nothing');
assert.equal(personaBlock({ humor: 'loud', formality: 42 }), '', 'unknown values fall back to the default');
ok('defaults are the original\'s; untouched (or set to the default) nothing is added');

// 2. The original's wording (PromptBuilder.styleLines), one line per changed setting, in its order.
const b = personaBlock({ responseLength: 'brief', formality: 'formal', humor: 'none', sarcasm: 'off', directness: 'blunt', explanation: 'thorough', proactivity: 'off', language: 'hinglish', address: 'boss', custom: 'Always give metric units.\nNo emoji.' }, { userName: 'Ash' });
assert.equal(b, `

## Style they chose
Keep replies brief: one to three sentences unless more is truly necessary.
Speak formally and precisely.
Do not use humour.
Do not be sarcastic.
Be blunt: state conclusions without softening.
Explain your reasoning step by step.
Answer only what was asked; do not add unrequested observations or suggestions.
Respond in Hinglish (Hindi and English mixed, Latin script).
Address Ash as "boss".
Ash's instructions: Always give metric units. No emoji.`);
assert.match(personaBlock({ responseLength: 'detailed', humor: 'frequent', sarcasm: 'sharp', directness: 'diplomatic', explanation: 'minimal', proactivity: 'active', language: 'hi', formality: 'casual' }),
  /Give detailed, well-structured replies\.\nSpeak casually\.\nUse humour often, but keep it intelligent\.\nSharp sarcasm is welcome when it fits\.\nDeliver judgements diplomatically\.\nGive conclusions without explaining your reasoning unless asked\.\nPoint out risks, better options and relevant related points even when not asked, briefly\.\nRespond in Hindi \(Devanagari script\)\.$/);
assert.equal(personaOf({ address: 'x'.repeat(99), custom: 'y'.repeat(3000) }).address.length, 40);
assert.equal(personaOf({ custom: 'y'.repeat(3000) }).custom.length, 2000);
ok('every choice gives the original\'s line; address and instructions follow; lengths capped (40, 2000)');

// 3. Wired into CLU's standing block only (so the companions never get it), and the cached agent is rebuilt on change.
const side = src('sidekick.mjs');
assert.match(side, /const standing = \(\) => \(persona\(\) === 'clu' \? instructionsBlock\([^\n]*\) \+ personaBlock\(config\.persona, \{ userName \}\) : ''\);/);
assert.match(side, /agentInstructions !== standing\(\)/, 'a change rebuilds the cached agent');
assert(!/personaBlock|config\.persona/.test(src('companions.mjs')));
ok('only in CLU\'s instructions (never MALVEX\'s or ISHA\'s); a change applies from the next message');

// 4. Pronunciation fixes: "word=say it", whole word, any case, in order; malformed entries dropped.
assert.deepEqual(cleanPronunciations(['Ashutosh=Aa-shu-tosh', '=x', 'y=', 'noequals', '  GIF = jif ']), ['Ashutosh=Aa-shu-tosh', 'GIF=jif']);
assert.equal(pronounce('ashutosh sent a GIF to Ashutosh2 and gif.', ['Ashutosh=Aa-shu-tosh', 'GIF=jif']), 'Aa-shu-tosh sent a jif to Ashutosh2 and jif.');
assert.equal(pronounce('C++ and a.b', ['C++=C plus plus', 'a.b=A dot B']), 'C plus plus and A dot B', 'symbols are literal');
assert.equal(pronounce('Café über', ['über=ueber']), 'Café ueber', 'letters beyond ASCII');
assert.equal(cleanPronunciations(Array.from({ length: 80 }, (_, i) => `w${i}=v`)).length, 50);
ok('pronunciation fixes: whole word, any case, literal symbols, at most 50');

// 5. The metallic effect: 0 leaves the samples; otherwise it changes them, stays in range, keeps the length.
const tone = Int16Array.from({ length: 4410 }, (_, i) => Math.round(Math.sin((2 * Math.PI * 220 * i) / 44100) * 20000));
assert.equal(metallic(tone, 44100, 0), tone, 'off: the same array');
const m = metallic(tone, 44100, 1);
assert.equal(m.length, tone.length);
assert(m.some((x, i) => x !== tone[i]) && m.every((x) => x >= -32768 && x <= 32767));
const loud = Int16Array.from({ length: 2000 }, (_, i) => (i % 2 ? 32767 : -32768));
assert(metallic(loud, 44100, 1).every((x) => x >= -32767 && x <= 32767), 'clipped, never wrapped');
ok('metallic tone: off leaves the sound; on changes it, within range');

// 6. The speaker: fixes go to the engine (not the shown text), the effect onto the sound, and quiet mute stops speech.
const seen = []; const emitted = [];
const engine = { cancel() {}, synth: async (o) => { seen.push(o.text); return { pcm: Int16Array.from([1000, -1000, 1000, -1000]), rate: 44100 }; } };
let s = { voice: 'M1', lang: 'en', speed: 1, steps: 5, pronunciations: ['GIF=jif'], metallic: 0.5 }, mute = false;
const sp = createSpeaker({ engine, settings: () => s, ready: () => true, muted: () => mute, emit: (x) => emitted.push(x), beatPhrases: [] });
const v = sp.start(); v.say('Here is the GIF.'); v.end();
await new Promise((r) => setTimeout(r, 30));
assert.deepEqual(seen, ['Here is the jif.']);
const pcm = emitted.find((x) => x.pcm && x.pcm.length > 8);
assert(pcm && Buffer.from(pcm.pcm, 'base64').readInt16LE(0) !== 1000, 'the effect was applied');
mute = true;
assert.equal(sp.start(), null, 'quiet hours with mute: no voice (the reply is still shown)');
ok('speaker: fixes in what is read, effect on the sound, muted in quiet hours');

// 7. Quiet hours: the original's default window, across midnight, and off.
assert.deepEqual(quietOf({}), { on: true, start: '22:30', end: '07:00', muteSpeech: false });
const at = (h, mi) => new Date(2026, 11, 9, h, mi);
assert.deepEqual([at(22, 29), at(22, 30), at(3, 0), at(6, 59), at(7, 0), at(12, 0)].map((d) => inQuiet({}, d)), [false, true, true, true, false, false]);
assert.deepEqual([at(12, 59), at(13, 0), at(13, 59), at(14, 0)].map((d) => inQuiet({ start: '13:00', end: '14:00' }, d)), [false, true, true, false]);
assert.equal(inQuiet({ on: false }, at(23, 0)), false);
assert.equal(quietOf({ start: '25:00', end: 'x' }).start, '22:30', 'a bad time keeps the default');
ok('quiet hours: 22:30–07:00 by default, across midnight; same-day windows; off');

// 8. Panel messages are checked in the sidecar: only known keys and values are saved.
assert.match(side, /m\.type === 'panel_persona'[^]*?PERSONA\[k\]\.choices\.some\(\(\[v\]\) => v === m\.value\)[^]*?else return;/);
ok('the panel can only set known settings to known values');

// 9. Session end phrases (the original's wake.terminationPhrases): "end of the line" by default, editable, whole utterance.
const { saysGoodbye, cleanEndPhrases, END_PHRASES } = await import('../live.mjs');
assert.deepEqual(END_PHRASES, ['end of the line']);
assert.deepEqual(['End of the line.', 'ok, end of the line', 'bye'].map((t) => saysGoodbye(t)), [true, true, true]);
assert.deepEqual(['the end of the line is near', 'what is the end of the line'].map((t) => saysGoodbye(t)), [false, false], 'inside a sentence: no');
assert.deepEqual(['Over and out!', 'end of the line'].map((t) => saysGoodbye(t, ['Over and out'])), [true, false], 'their own phrases replace the default');
assert.deepEqual(cleanEndPhrases(['Over and out', 'over and OUT', '', ...Array.from({ length: 20 }, (_, i) => `p${i}`)]).length, 10);
ok('session end phrases: "end of the line" by default, their own instead, the whole of what they say');

console.log('persona (subsystem 4) tests: passed');
