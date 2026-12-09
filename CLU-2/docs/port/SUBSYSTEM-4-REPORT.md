# Subsystem 4: personality, wake words and voice configuration

Ported from the original CLU (Kotlin, branch `claude/clu-android-ai-build-5cspi2`):

- **Settings** (`Settings.kt`):
  - `persona.*`
  - `identity.ownerAddress`
  - `quiet.*`
  - `voice.metallic`
  - `persona.pronunciations`
  - `wake.terminationPhrases`
- **Behaviour:**
  - `PromptBuilder.styleLines` / `lengthLine` / `langLine`
  - `SpeechTextPreprocessor`
  - `VoiceEffect`
  - `QuietHours`

## What it does now

### Personality page (new)
- **How I talk.** Eight settings, each with the original's choices and defaults:

  | Setting | Default |
  |---|---|
  | Response length | balanced |
  | Formality | neutral |
  | Humour | dry |
  | Sarcasm | light |
  | Directness | direct |
  | Explanations | brief reasoning |
  | Unprompted observations | when clearly useful |
  | Reply language | English, Hindi or Hinglish; English by default |

  A changed setting adds **the original's own sentence** to CLU's instructions. For example, Humour "None" adds "Do not use humour." The change applies from the next message, because the cached agent is rebuilt when the instructions change.
- **What I call you:** up to 40 characters. Added as `Address <name> as "<it>".`
- **Your instructions:** up to 2,000 characters. Added as `<name>'s instructions: …`, as in the original.
- **Quiet hours:**
  - On by default, 22:30 to 07:00, and the window can cross midnight.
  - **Mute my voice** gives text-only replies inside the window; it is off by default, as in the original.
  - The window is also what subsystem 6's proactive behaviour will respect.
- **End phrases:**
  - Saying one of these ends a live conversation, on top of CLU's built-in goodbyes.
  - Default: "end of the line", as in the original. Up to 10.
  - Only the whole of what you say counts, so "the end of the line is near" doesn't end it.

### Speaking page (added)
- **Metallic tone:** the original's effect, ring modulation blended with a 4.5 ms feedback comb filter, at the same constants. It is applied to each spoken sentence, and to the short "One sec." filler phrases (made again when the tone changes).
- **Pronunciation fixes:**
  - one per line, `word=how to say it`;
  - whole word, any case, symbols taken literally;
  - up to 50;
  - only what is spoken changes, never what you read.

## Deviations from the original, and why
- **Style lines only when changed.** The original always sent every style line. CLU's system prompt is cached and already describes its manner, so a line is sent only for a setting you changed. Left untouched or set back to the defaults, CLU's request is **byte-for-byte what it was before**. This was measured, below.
- **Metallic tone off by default.** The original's default was 0.25. CLU's voice has had no effect until now, so turning it on silently would change the voice you already have. It is one slider move away.
- **Companions keep their own manner.** In the original, characters received only the length and language lines. Here MALVEX and ISHA get none of it, consistent with keeping CLU's settings out of the companions' prompts.

### Not ported, needing the native voice helper or a decision
- **Several wake words, clap activation, noise-aware strictness.**
  - CLU's wake word is detected in the native voice helper (one phrase, "Hey" plus a name you choose), and the helper is not something I can run or test here.
  - The existing wake word and wake-name settings are unchanged.
- **Pitch adjustment.** In the original this was a playback parameter on Android. Here it would change speed as well, so it was left out rather than shipped broken.
- **Greeting lines on activation, and spoken session-end responses.** In CLU the model already answers the greeting and the goodbye. A fixed line on top would make it say two things.
- **The original's TTS engines** (Piper, Kokoro, KittenTTS, Android TTS). CLU uses Supertonic 3, which you chose earlier; its voice, speed, language and quality settings are unchanged.

## Tests

### Unit tests: `test/persona.test.mjs` (new)
- The original's defaults.
- No style block when untouched, set to the defaults, or given unknown values.
- Every choice gives the original's exact sentence, in its order, then the address and your instructions.
- Length limits.
- Wired only into CLU's standing block, never into the companions'.
- Pronunciation rules: whole word, any case, literal symbols, letters beyond ASCII, capped at 50.
- The metallic effect: off returns the samples untouched; on changes them, stays in range and never wraps.
- The speaker sends the fixed text to the engine and applies the effect to the sound, and returns no voice when muted in quiet hours.
- Quiet hours: across midnight, same-day windows, off, and bad times rejected.
- The panel message accepts only known keys and values.
- End phrases.

`test/live.test.mjs` was updated for the end phrases.

**Result:** the full suite (`npm test`) passes.

### Panel UI check
- Covers: the original's defaults shown; a pick; address and instructions saved; quiet hours (mute, start time); end phrases saved.
- **Result:** passed. **This runs against the panel's built-in sample data, not the real app.**

### Real sidecar with a stand-in model (not a real AI model)
Run in both Conversation Mode and the full agent:

| Check | Conversation Mode | Full agent |
|---|---|---|
| Untouched: style block in the system prompt? | No | No |
| After humour none, sarcasm off, length brief, address "boss" and an instruction | The original's lines, in order | Same |
| An unknown key, or an invalid value ("formality: shouty") | Ignored | Ignored |
| Set back to the defaults: system prompt | **Identical** to untouched (same SHA-256) | **Identical** (07784e15…) |
| MALVEX's request after changing humour | No style lines | No style lines |

- **Size:** in the full agent the five changes added 200 characters, about 50 tokens.
- **Speed:** untouched, nothing changes.

## Not verified
- Hearing the metallic tone and the pronunciation fixes. The voice model (about 401 MB) isn't installed here, so the speaker was tested with a stand-in engine. The effect's maths was checked on generated sound, not by ear.
- A real AI model following the style lines.
- The installed Windows build.
