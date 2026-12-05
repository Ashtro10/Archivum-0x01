# CLU 2's voice: Supertonic 3, on your computer

CLU 2 speaks its replies with **Supertonic 3**, an open-weight text-to-speech model by Supertone Inc., run on this
computer's CPU with ONNX Runtime. It needs no account, no key and no network once installed. It is CLU 2's only voice:
the Fish Audio, Gemini TTS and VoiceStudio services, their keys and their settings were removed. Speech
*recognition* (listening, the microphone, the wake word) is separate and unchanged.

## What is used, and where it comes from

| Part | Version | License | Where it lives |
| ---- | ------- | ------- | -------------- |
| Supertonic 3 model (4 ONNX graphs, config, 10 voice styles) | Hugging Face [`supertone-oss-archive/supertonic-3`](https://huggingface.co/supertone-oss-archive/supertonic-3), revision `aafc6e32416a594460b32413efc49d7fe4ce6d46` | **BigScience OpenRAIL-M** (use restrictions, see below), © 2026 Supertone Inc. | Downloaded on first use; **not bundled** in the installer |
| Inference code (text preparation, the 4-stage pipeline) | ported from the archived [`supertone-oss-archive/supertonic`](https://github.com/supertone-oss-archive/supertonic) Node.js example | MIT, © 2025 Supertone Inc. (`showcase/tauri/sidecar/supertonic/LICENSE-supertonic-code-MIT.txt`) | `showcase/tauri/sidecar/supertonic/engine.mjs` |
| [onnxruntime-node](https://www.npmjs.com/package/onnxruntime-node) | exactly `1.31.1` | MIT, © Microsoft Corporation | shipped beside the sidecar (`dist/node_modules`), CPU execution provider only |

Both upstream repositories are archived (read-only); nothing is fetched from them at run time except the model files,
once, from the pinned revision.

### The model's license (OpenRAIL-M)

The model files come with their license (`LICENSE` in the model folder; the panel links to it under Speaking → Voice
files). It allows use and redistribution, but **Attachment A forbids some uses**, among them: breaking the law;
harming minors; false information meant to harm; impersonating people without consent (deepfakes); defamation and
harassment; discrimination; medical advice; and law-enforcement or immigration profiling. Item (e) asks that content
made with the model not be placed anywhere **without clearly saying it is machine-generated**: CLU 2's speech is its
own assistant voice, and anyone who records it and shares it elsewhere should say it's synthetic. If you
redistribute the model files, the license requires passing on these restrictions and a copy of the license.

## Installing

- **First use:** Speaking → Voice → **Install** in the panel (or the voice step of the setup guide). It downloads
  401,291,751 bytes (about 401 MB, 17 files) from Hugging Face into
  `%LOCALAPPDATA%\CLU 2\models\supertonic-3` on Windows (elsewhere, `models/supertonic-3` in CLU 2's data folder).
- **Checked:** every file's size and SHA-256 must match the pinned values in `showcase/tauri/sidecar/supertonic.mjs`;
  a file that doesn't is never used. Downloads go to `.part` files and resume where they stopped; nothing is
  downloaded twice.
- **Folder:** Speaking → Voice files → Change. CLU 2 looks for the files there; Install puts them there.
- **States shown:** installed (works offline), missing, incomplete (some files), damaged (a file doesn't match),
  installing (with progress and Cancel).

## Repairing

**Repair** (shown when files are missing or damaged) re-checks every file, keeps the good ones and downloads only the
missing or bad ones. **Check files** (shown when installed) re-checks every file against its checksum. To start over, delete the folder and Install again.

## Offline

Synthesis never uses the network: the code that makes speech (`supertonic-worker.mjs`, `supertonic/engine.mjs`,
`speaker.mjs`) has no network calls, and no key or cloud service is asked for. Tested with the network removed after
installing (`unshare -n`, where any fetch fails): the model loads, all ten voices speak, Hindi works, cancelling
works. The download itself, once, needs `huggingface.co` and its file CDN.

## Voices

Ten voices from the model, with only what the model says about them: five male (**M1–M5**) and five female
(**F1–F5**), and the sample rate of each voice's source recording (M1, M2, F1, F2: 44.1 kHz; F3: 48 kHz; the
others: 24 kHz). All speak at 44.1 kHz. **M1** is the default, as in the upstream examples.

Pick one under Speaking → Voice; ▶ plays the same sentence in each voice, made on this computer. The choice is saved
and takes effect at once, with no restart.

## Languages

The language list is the model's: 31 languages plus a language-agnostic mode (`na`): English, Hindi, Arabic,
Bulgarian, Croatian, Czech, Danish, Dutch, Estonian, Finnish, French, German, Greek, Hungarian, Indonesian, Italian,
Japanese, Korean, Latvian, Lithuanian, Polish, Portuguese, Romanian, Russian, Slovak, Slovenian, Spanish, Swedish,
Turkish, Ukrainian, Vietnamese. A language not on the list is refused.

There's no general language detection. One rule only: with English picked, a sentence with Devanagari letters is read
as Hindi (so mixed Hindi and English replies work). **Quality is not the same in every language**; only English and
Hindi were heard in testing here (through the model's output, not by a listener's judgement), and the rest are as
the model provides them.

## Settings

Speaking → Voice: **voice**, **language**, **speed** (0.7–1.5, default 1.05) and **quality** (denoising steps 2–12,
default 5: more is slower). Volume is the existing Speaking → Volume.

## How a reply is spoken

The reply's text on screen is never changed. As it arrives, it is cut into sentences (`speech.mjs`); each sentence
has voice cues and markup taken out and is made **whole** in a worker thread, in order, and played as soon as it's
ready while the next one is made. This is **not streaming within a sentence**: the first sound comes once the first
sentence is made. Commas are left to the model's own phrasing (no added pause); after a sentence there's a short
silence: 0.24 s after a full stop, question or exclamation, 0.16 s after a colon, 0.1 s otherwise. A new reply, or
Stop, cancels the old one's queued sentences, so two replies never overlap. Lists, tables, quotes and source lines
are shown and not read aloud (as before). If speech fails, it says so once and the reply stays as text; there's no
fallback to anything else.

## Hardware and speed

Needs a 64-bit CPU and about **600 MB of free memory** while the voice is loaded, plus 401 MB of disk. The model is
loaded once, on the first spoken reply (or ahead of it, while you're still talking), and kept in that one worker.

Measured on a **4-core cloud CPU** (this development container, not a desktop PC, and not your computer):

| | |
| - | - |
| Model load | 0.8–1.3 s; 3.1 s the first time after a restart (files not yet in the disk cache) |
| One sentence | 0.38–0.6 s |
| Real-time factor (time to make ÷ length of speech) | 0.17–0.32 |
| Memory of the process with the model loaded | 560–600 MB RSS |
| A 14-sentence reply through the real sidecar (19.8 s of speech) | first sound after 1.17 s (model cold) / 0.61 s (warm); all made in 4.7 s |

Windows timings come from GitHub's Windows CI servers (also shared cloud CPUs) and say nothing certain about a
particular PC.

## Limitations

- CPU only. DirectML and GPU providers are not used or tested.
- Whole sentences, not streaming: a long first sentence delays the first sound.
- Packaged and tested on Windows (CI) and Linux (here); macOS packaging is untested.
- Pronunciation and naturalness were not judged by a listener in testing.
- Lists, tables and source lines are not spoken.
