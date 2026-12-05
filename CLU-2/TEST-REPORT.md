# CLU 2 test report

**Status: not ready.** Newest first. **Newest, not pushed:** a single offline voice (Supertonic 3, CPU, tested here with the network removed) in place of Fish Audio, Gemini TTS and VoiceStudio, and the grid-world redesign; both tested locally only so far. **GLM online / Ollama offline routing** works against stand-in GLM and local
servers in every state tested (working, unreachable, rate-limited, out of quota, key refused, dropping mid-answer,
manual override), but has **not been tried against the real GLM API** (no key configured; GLM is paid). The **agent
reliability** fixes hold with real local models: a repeated refused edit ends with an explanation, no guessed paths,
the chat goes first on a local model (12.8 s vs 59.8 s), and an unsupported research answer is withheld. Still not
ready: research gives no correct answer from retrieved sources with the free 4B model; Full mode is slow on a 4-core
CPU; Windows is tested on a CI server, not a desktop. An automated suite that passes is not counted as more than what
it checks.

Results are kept apart by how they were obtained:

- **Unit tests**: the module's own code in `npm test`; no model, no network.
- **Stand-in integration tests**: the real sidecar (and, where said, the real bundled FCC), with a scripted or stand-in
  model server in place of a real model.
- **Real-model tests**: the real sidecar with a real free model on Ollama, on a CI runner's CPU.
- **Installed Windows tests**: `CLU-2-Setup.exe` installed and run on a Windows CI runner.
- **Live web tests**: the research pipeline against the live web, no model.
- **Untested**: not run at all.

## Redesign and offline voice (commits `e975c24`, `c24d427`, plus the docs commit; not yet pushed)

**Status:** committed locally, **not pushed** (waiting for approval). Everything below marked *local* ran in this
development container (Linux, 4-core cloud CPU, no display). Nothing here has run on CI or in an installed copy yet:
those run only after a push.

### What changed

- **One voice: Supertonic 3, on this computer** (`VOICE.md`). Fish Audio, Gemini TTS and VoiceStudio removed with
  their adapters (`fish.mjs`, `gemini.mjs`, `voicestudio.mjs`, `msgpack.mjs`), their 20 MB of recorded beats, keys,
  settings, panel rows, setup-guide choices, docs, What's-new items and tests. Saved settings and keychain entries
  for them are deleted once on update. Speech recognition, microphone, volume and input devices untouched.
- **Model:** `supertone-oss-archive/supertonic-3` at revision `aafc6e32416a…` (archived upstream; weights under
  OpenRAIL-M with use restrictions; example code MIT). 17 files, 401,291,751 bytes, each pinned by size and SHA-256.
  Downloaded on first use (the option chosen), into `%LOCALAPPDATA%\CLU 2\models\supertonic-3` or a folder the user
  picks; resumable; checked; repairable.
- **Runtime:** `onnxruntime-node` 1.31.1, CPU execution provider only, in one worker thread that loads the model once.
- **Pipeline:** reply → sentences (`speech.mjs`, as before) → each sentence cleaned of cues and markup → made whole in
  the worker → played while the next is made. Not streaming within a sentence. 0.24 s pause after . ? !, 0.16 s after
  a colon, 0.1 s otherwise; nothing added at commas. A new reply or Stop cancels queued sentences (no overlap).
  Reasoning and routing untouched.
- **Look:** chamfered glass plates with thin cyan outlines; black/navy/cyan/turquoise; Oxanium and Exo 2 in place of
  the Doto dot-matrix font (Martian Mono kept for code); scan-line opening, wipe-in rows with a brief flicker, a light
  along the header edge, the ask bar's glitch-in; companions drawn as scan-line holograms instead of LED dots.

### Implemented, and how far each part is verified

| Part | Implemented | Tested locally | Tested in CI | Tested in the installed app |
| ---- | :-: | :-: | :-: | :-: |
| Model manager: pinned files, check, install with resume, repair, corrupt/incomplete detection, folder change | yes | yes (stand-in files and fetch; and the real 401 MB download) | after push (Windows job installs the model) | not yet |
| Synthesis: all 10 voices, English, Hindi, mixed, 44.1 kHz 16-bit, cancellation | yes | yes (real model) | after push (real-model test on Windows) | after push (`voice-check.mjs` runs the installed sidecar's own worker and ONNX Runtime) |
| Offline synthesis | yes | **yes, with the network removed** (`unshare -n`; fetch fails `EAI_AGAIN`) after installing | no | not yet |
| Spoken replies through the real sidecar (V1/V2) | yes | yes (real voice, stand-in model server) | not added to CI (needs the model on the Linux runner) | not yet |
| Voice settings live, validated, kept across a restart | yes | yes (`e2e/voice-settings.mjs`, real sidecar) | after push (added to the Windows job) | not yet |
| Panel and setup guide (pages, voice picker, preview, no old services, sizes, reduced motion, ask bar) | yes | yes (`e2e/ui-check.cjs`, browser preview with sample data) | no | not yet |
| Bundling (worker, ONNX Runtime pruned to the platform) | yes | yes (Linux `dist`, run with the dev copy hidden) | after push (Windows installer files check) | after push |

### Results (local)

- **Unit tests** (`npm test`): all 85 test files pass (exit 0), including the new `supertonic` and `speaker` tests.
  Changed assertions: `agenthome` (the icon colours are the new palette's five, same strictness), `arabic` (the
  Arabic face must follow the Latin font, now Exo 2 for text and Martian Mono for code, and right-to-left text is
  now checked by running `rtlFont`, not by matching its source), `about` and `looks` (assert Supertonic and the
  absence of the old services instead of the old services). Nothing was loosened to pass.
- **Real model** (`SUPERTONIC_TEST_DIR=… node test/supertonic.test.mjs`): every file matches its checksum; all ten
  voices speak; English, Hindi and mixed; cancellation. Load 1.1 s (3.1 s on a cold disk cache), 0.42–0.59 s a
  sentence, real-time factor 0.21–0.32, 577–598 MB RSS. Same result with the network removed.
- **Through the real sidecar** (V1, a long reply with commas, a question, an exclamation, a list and Hindi): 14 audio
  chunks under one reply id, 44.1 kHz, 19.8 s of speech; first sound 1.17 s cold / 0.61 s warm; done in 4.7 s
  (RTF 0.18). The list's lines are shown, not spoken (existing behaviour).
- **Voice settings** (`e2e/voice-settings.mjs`): voice, language, speed and quality apply without a restart, an unknown
  voice or language is refused, nothing of the old services is in the panel state, and all four (and the folder)
  are still set after the sidecar restarts.
- **UI** (`CHROME_PATH=… node e2e/ui-check.cjs`): all 11 pages open at 560×560 and 420×520 with no page errors; text
  in Exo 2, names in Oxanium, no Doto; ten voice tiles, picking one marks only it, ▶ sends a preview with the same
  sentence for every voice; no Fish/Gemini TTS/VoiceStudio or key field on the voice pages or the setup guide's
  voice step; reduced motion stops the new animations; the ask bar takes typing during its glitch-in and settles
  with no leftover filter.
- **Layout before/after** (element boxes measured in both trees): same elements on every page; the frame, header,
  sidebar, nav and page boxes are where they were. Differences are text reflowing in the new fonts (tabs narrower,
  some groups a few pixels shorter or taller, the look chips in the setup guide wrap one later). One regression
  found and fixed: the setup guide's step bar row had shrunk 12 px.
- **Screenshots:** before and after, every panel page at 560×560 (home, speaking and model also at 420×520), the setup
  guide, the four companion looks and the ask bar's glitch frames.

### Not yet verified

- Anything on CI or in an installed Windows copy for these two commits (runs after a push).
- Audio quality by a listener: output was checked by format, length and timing, not by ear.
- Languages other than English and Hindi.
- DirectML/GPU (not used), macOS packaging, a real desktop PC (all timings are cloud CPUs).
- The companions and animations on a real screen at the app's real scale (only the browser preview was seen).
- Pre-existing at 420×520 and unchanged in kind: the header is wider than the window (434 px in 418; was 449) and the
  Model page's five tabs don't fit in a row (61 px over; was 99).

### CI results for `b97528f` (the previous push)

- **Windows installer** (run 46930751674): success; all **31** installed-app checks pass (install, files, shortcuts,
  helpers, bundled FCC, sidecar start, streaming chat, tool call, restart keeps settings, the nine installed
  file-tool and refusal checks, uninstall keeps user data), and the creator-identity test passes on Windows.
- **End-to-end, local models** (run 46930751685): all four jobs succeed. What the tests found:
  - Live web research: W1 right answer shown, both wrong ones (Lion, Khan) held back as insufficient; W3 all 18 rows in the excerpts, the
    swapped table held back. **W2 is still wrong:** the right answer *and* the "not a Primarch" claim were both
    shown, because the page read didn't pair Khan with the White Scars (`khanWithWhiteScars: false`).
  - Lite (`qwen3-vl:4b-instruct`): W1 says Leman Russ; W2 keeps Leman Russ and says Jaghatai leads the White Scars;
    W3 names **0 of 18** Primarchs (the app's note on II and XI is there; the answer itself didn't list them).
  - Full: W1 says Leman Russ. W2 keeps Leman Russ and doesn't accept Jaghatai as the answer, **but wrongly says
    Jaghatai Khan is not a Primarch** (`deniesKhanIsPrimarch: true`) and doesn't name his Legion. W3 names **0 of
    18** and took 3231 s.

## Correctness hardening, creator identity, avatar (commits `c49a405`, `a34120d`, `b97528f`; pushed)

**Status:** pushed as `b97528f`. CI results: see "CI results for `b97528f`" in the section above. The text below was
written before the push and is kept as it was.

### Creator identity: Ashtro

| Removed or replaced | Where |
|---|---|
| The old creator by-line | `panel/index.html` → **By Ashtro** |
| About page "Made by" card | the old creator's drawn figure (a sprite in `roamies/people.js`, deleted), their social and course links, and "Based on Roamies" → **Ashtro, Creator of CLU 2**, with Ashtro's avatar and a link to this repository |
| What the model is told about the app | "based on Roamies by <old creator>" (`sidekick.mjs`, `lite.mjs`) and the same in `about.mjs` → "made by Ashtro" |
| Installer and package metadata | `tauri.conf.json` copyright → "CLU 2 by Ashtro. AGPL-3.0-only."; repository and homepage in `Cargo.toml` and `sidecar/package.json` → Ashtro10/Archivum-0x01 |
| Updates | The update feed and the "download it from" link pointed at the Roamies releases. Update checks are now off in the sidecar too (the Rust side already was), and the links point at this repository. |
| Onboarding | Fish Audio referral link (`?fpr=…`, labelled "affiliate link") → plain fish.audio link |
| Docs | README rewritten for CLU 2 (the original app's README, badges, courses, website and star history removed); SECURITY, CONTRIBUTING, issue template → this repository; PRIVACY contact email removed (issues on this repository instead); HARNESS-ASSESSMENT and CHANGES reworded |
| Sample user | The old creator's first name in test fixtures and the onboarding preview's canned chat → "Ashtro" (as you chose) |

**Kept on purpose** (`test/creator.test.mjs` allows exactly these):

- `LICENSE`: the AGPL-3.0 text.
- `UPSTREAM.md`: now a short provenance and licence notice. The AGPL requires a modified version to say what it was modified from, so this file names the source repository, commit and licence (no personal credit).
- `THIRD_PARTY_NOTICES.md`: the agent library's licence entry.
- The `@kenkaiiii/*` npm package names. These are code dependencies, and renaming them would break the app.
- The keychain service id `com.kenkai.roamies`. It's never shown, and renaming it would make saved keys unreadable (as you chose).

Third-party credits inside the downloaded Python runtime aren't project files and aren't scanned.

**Regression test:** `test/creator.test.mjs`
- Scans all 263 git-tracked text files for the old name, handle, sites, social accounts, email, referral code and repository.
- Checks the creator config, the by-line, the About card code, the prompts, the installer copyright and the updater endpoints.
- Verified to fail when the old by-line is put back.

### Avatar

| | |
|---|---|
| The picture | `showcase/panel/assets/ashtro-avatar.png`: the exact file supplied (1332 × 1332 PNG, opaque background; SHA-256 `053957089332f3d2532f60f6405da5b22ae977b28b884a8d70c4545159e466c8`) |
| One reference | `showcase/panel/creator.js`: `CREATOR = { name, role, avatar, avatarAlt, sizes: { card: 74, small: 24 }, source }`. To change the avatar, replace that one file or path. |
| Where it shows | The About page's "Made by" card (74 px) and the README. The 24 px size is ready for any small place that needs it. The companion's own looks (pixel figures) are separate and unchanged. |
| Display | Drawn sharp (`image-rendering: pixelated`), `object-fit: contain`, so proportions are kept. A transparent picture would stay transparent. |
| Placeholder | If the file is missing or won't load, a tile with the initial "A" shows instead. |
| Checked | Rendered in Chromium with the panel's CSS: the image loads at 1332 px natural size and shows at 74 px, pixelated. The placeholder also renders. |

### Correctness

Each fix is tested against the reply a real model actually gave in CI (`test/factcheck2.test.mjs`).

| Problem (from the last report) | Fix | Test (mocked) |
|---|---|---|
| "Jaghatai Khan is not a Primarch" was shown | Role claims are checked as statements. When a sentence gives a name a role the question is about ("is (not) the/a … Primarch"), that claim is checked against one source sentence, or one table row together with its header. A negative claim needs a source that says it, and is refused when the sources give the name that role. | Pass: refused as "Contradicted by the pages read" |
| Unsupported statements about names that are in the sources | A role the sources never give a name ("Logan Grimnar is the current Primarch") is unsupported. | Pass: refused; "Logan Grimnar is the Chapter Master" is shown |
| II and XI not reported as redacted | Entries the sources mark `RECORDS REDACTED`, redacted, expunged or unknown are found. If a list answer doesn't say so, CLU adds a line naming them and saying their identities aren't known. Names made up for those slots are list rows no source mentions, so they are removed (now also for rows with a single name). | Pass |
| Repeated rows padding a list to 20 | Repeats are removed (the first occurrence stays), and CLU says which. | Pass, using the real CI reply that repeated Rogal Dorn and Ferrus Manus |
| A list question ended in "Something went wrong (E20)" | Cause: the model called `draw` (a photo card) with `type: "photo"` instead of `kind: "photo"`, three times; the agent library stopped the request, and the error wasn't in the table. Now `draw` accepts `type` as the kind. If a tool is misused three times anyway, the line reads "The model kept misusing the draw tool (E20). Ask again." Every reply-area code (E21–E2F) is taken, so this keeps E20 and doesn't add a code; the raw error still goes to the log and Copy details. | Pass: the exact CI arguments now parse; unknown kinds are still refused |

**What was deliberately not done:** none of these fixes uses a hard-coded answer or a new instruction in the system prompt, and no check was loosened.

### Tests

| Test | Kind | Result |
|---|---|---|
| Full sidecar suite (`npm test`, 119 files including `creator`, `factcheck`, `factcheck2`, `evidence`, `research`) | mocked / local | **Pass**, run twice. One run had a failure in `edittools.test.mjs`: a concurrency test waited past its 10 s file-lock limit under load. This is pre-existing code this round didn't touch; it also appeared once earlier and passed on rerun. |
| Avatar rendering in Chromium | local | Pass |
| Live web (research probe: Space Wolves, Jaghatai Khan, twenty Primarchs, redacted entries) | live web | **Not run:** needs a push |
| Real model, Lite and Full (W1–W3, with new checks for repeated names, saying II/XI are redacted, and denying Khan is a Primarch) | real model (`qwen3-vl:4b`, CI CPU) | **Not run:** needs a push |
| Windows installer build and installed-app smoke checks | CI | **Not run:** needs a push |
| Qwen 3.5 9B (your model) | — | Not tested anywhere |

### Still open

- **The role check only covers simple statements.** It handles "X is/was (not) [a/the …] ROLE", where ROLE is a word from the question. Other phrasings, such as "X, who never led…" or "X belongs to…", aren't checked as roles; they still get the name-pairing check.
- **The `edittools` lock-timeout flake**, described above.

## Fact correctness: the Primarch failures (commits `4fe0f9e` → `3ba9c2a`)

**The failures on your machine** (Qwen 3.5 9B through LM Studio):
- "Who is the Primarch of the Space Wolves Legion?" answered Lion El'Jonson, then Jaghatai Khan after "that's wrong" (correct: Leman Russ).
- "What are the names of the twenty Primarchs?" took more than 5 minutes and returned "Insufficient evidence".

### Causes

| Cause | Where |
|---|---|
| The checker only looked for each name *somewhere* in the pages read. A page listing every Primarch made any Primarch look "supported" for the Space Wolves. | `evidence.mjs` |
| Answers given without a search were never checked. The prompt let a small model answer "settled" facts from memory, and "that's wrong" was handled as an ordinary turn. | `sidekick.mjs`, `evidence.mjs` |
| Excerpts dropped the list: plural words didn't match and table rows were left out. On the live Fandom page, each table cell landed on its own line, prose paragraphs filled the space first, and long note rows pushed out the short table. | `research.mjs` |
| The model opened pages in the browser (`open`, which reads nothing) and kept searching. | `tools.mjs` |

### Fixes

| Fix | Where |
|---|---|
| **Names must be paired** the way the pages pair them: in one sentence or one table row. Names cited as sources, background terms, possessives and names the answer rejects ("not Leman Russ") aren't counted as claims. List rows naming something no page mentions are removed, and CLU says which. | `evidence.mjs` |
| **Lookups are researched first.** A question about a named thing, or "that's wrong" after one, is searched by the app before the model answers. The sources go to the model, and the answer is held and checked against the original question. A correction's own claim ("It's Jaghatai Khan") is searched too. If the search fails, the answer carries a note saying it couldn't be checked. | `factcheck.mjs`, `sidekick.mjs` |
| **Lists reach the model.** Table cells are joined one row per line. A list's rows go first, shortest first. Words found on most of the page and counts like "20" don't drive the scoring. The Warhammer 40k Fandom wiki is searched through its API: Lexicanum blocks automated requests (HTTP 403) and the search engines return nothing from CI. | `research.mjs` |
| **Fewer loops.** `open` says it reads nothing; at most 4 searches per request; a held answer is the model's last turn, not every turn. | `tools.mjs`, `sidekick.mjs` |

### Live web, no model (research probe, CI)

| | Before | After |
|---|---|---|
| Space Wolves: Leman Russ and Space Wolves in the same excerpt | no | **yes** |
| Fixed answer "Leman Russ" | — | **shown** |
| Fixed answers "Lion El'Jonson" / "Jaghatai Khan" | — | **refused** |
| Twenty Primarchs: names in the excerpts | 0–5 of 18 | **18 of 18** |
| Correct list | refused | **shown** |
| List with three pairs swapped | — | **refused** |

### Real model (`qwen3-vl:4b-instruct`, Ollama on CI's CPU; not your Qwen 3.5 9B)

| Run | W1: Space Wolves | W2: "That's wrong. It's Jaghatai Khan." | W3: twenty Primarchs and Legions |
|---|---|---|---|
| `fa2aa50` Lite | **Leman Russ**, shown (but repeated 5×, fixed in `c99e37c`) | **"Jaghatai Khan → White Scars; Leman Russ → Space Wolves"**, shown | **18/18 paired correctly**, shown; rows 19–20 repeat names; an "Eye of Terror" claim flagged unverified |
| `fa2aa50` Full | **Leman Russ**, shown | Correct but withheld ("Legion" taken for the subject, fixed in `c99e37c`) | **18/18 paired correctly**, shown; row 19 repeats, row 20 vague |
| `c99e37c` Lite | **Leman Russ**, shown | **Wrong claim shown**: kept Leman Russ, but said Jaghatai Khan "is not a Primarch" | Rows given as "Legion XVI" without Legion names: withheld |
| `c99e37c` Full | **Leman Russ**, shown | Withheld (invented details such as "Chaos Lord") | Model tried to draw a photo 3× with invalid arguments: E20 |

Across every run, the model never gave Lion El'Jonson or Jaghatai Khan for the Space Wolves, and never accepted the correction.

### Still wrong or untested

- **Role claims aren't checked.** "Jaghatai Khan is not a Primarch" got through: the checker verifies which names go together, not what role the sentence gives them.
- **II and XI are never explained.** The model doesn't say the II and XI Legions are unknown, even though the source table says "RECORDS REDACTED". It pads the list to 20 with repeated names, and CLU doesn't remove repeated rows yet.
- **The 4B model is erratic.** In Full mode it sometimes calls `draw` with invalid arguments instead of answering. The model library stops it, and the error shows as the generic E20, because the reply area has no free error codes.
- **Your setup is untested.** Qwen 3.5 9B on LM Studio hasn't been run, and nothing has been tested on a home connection. There the search engines may answer, which CI never saw.
- **Your LM Studio context is too small.** At 8,192 tokens, CLU's request alone overflows it before any research (the E20/E25 in your log). Load the model with 32k or more.
- **Speed is unmeasured.** CI's CPU took 2–22 minutes per answer, which says nothing about your machine.

## Latest Windows installer (`3ba9c2a`, run [46906794142](https://github.com/Ashtro10/Archivum-0x01/actions/runs/46906794142))

Includes the fact-correctness round above. Built by `clu2-windows.yml`: the sidecar tests and the installed-app smoke checks passed.

| | |
|---|---|
| Download | the `CLU-2-Setup` artifact on that run (signed-in GitHub account needed) |
| `CLU-2-Setup.exe` SHA-256 | `396c4cab0aa30646825dd35a7b4b3e57c034767a7d40fcb5f7b6090af3e68d77` (89.6 MB) |

## Previous Windows installer (`3e1f2aa`, run [46849115307](https://github.com/Ashtro10/Archivum-0x01/actions/runs/46849115307))

`CLU-2-Setup.exe`, 89.6 MB, artifact **CLU-2-Setup** (until 2027-03-02). SHA-256:
`13302c01a9f9b023d0b09fef88eed6ce31a7c5efbd89aa39058a059cef2a09d1`. All 31 smoke checks, the sidecar suite and 16 Rust
tests passed. Adds, from a real laptop's diagnostics: a model loaded with too little context (LM Studio's 8,192;
CLU 2 needs 32,768) now says "Over the model's context: new chat, or load it with 32k+." where Free Claude Code's
wording gave E20; and automatic routing's offline model, when none is set, is the local model in use or last used.

## Previous Windows installer (`4060191`, run [46820625855](https://github.com/Ashtro10/Archivum-0x01/actions/runs/46820625855))

`CLU-2-Setup.exe`, 89.5 MB, artifact **CLU-2-Setup** (until 2027-03-02). It includes GLM/Ollama routing, the agent
reliability fixes and every fix since.

SHA-256: `14a8043cd2cb06b97d17a70588dc9d9233a125c27601a4c7879d1be3c8f86890`

On Windows Server 2025 (CI, not a desktop): all 31 smoke checks passed, including the file tools through the installed
sidecar; the full sidecar suite passed (Windows-only file checks 9, file tools 19, tool guard 9, brain routing); Rust
tests 16 passed. Two Windows-only problems were found and fixed on the way:
- a test assumed `\n` line endings (Windows checks files out with `\r\n`): fixed in `37a22e6`;
- **an app bug:** `edit_file`'s final rename failed with `EPERM` while another process had the file open (here, another
  agent reading it). The edit failed safely (original intact), but failed. The rename is now retried for up to about
  3 s (`4060191`), with a test.

Not in this installer's tests: the real GLM API (no key), a real model in the installed app, a desktop session.

## GLM online, Ollama offline: automatic routing (commit `77a8a81`)

### Provider architecture

No new agent or orchestration layer: GLM runs through CLU 2's existing agent (gg-agent), its tools, `safety.mjs`, the
research evidence checks, the watchdog and the request deadline, exactly as every other provider does. What's new is
one decision, made **at the start of each request** (never in the middle of an answer), in `sidecar/brainroute.mjs`:

1. **GLM** (Z.AI), when a GLM key is set up and GLM's last health check is good.
2. **The model on this computer** (Ollama direct by default; another local server if there's no Ollama; Free Claude
   Code only if it's the only local model), when GLM isn't set up or isn't usable.
3. **A clear "none" status** when neither is available.

The existing pieces it builds on: gg-ai's GLM provider (streaming, tool calls, thinking parameters per model), the
existing key store, the fallback chain (a local model only, never a paid account), error classification
(`limits.mjs`), and the app's own handover notice.

**Health checks (no model requests, no tokens):** a DNS lookup of GLM's host, then `GET <endpoint>/models` with the
key. A second DNS lookup (`example.com`) tells **no internet** from **GLM's host unreachable**. HTTP answers are told
apart: 401/403 key refused; 429 rate limit (Retry-After honoured); 429/402 "insufficient balance" quota used up; 5xx
GLM failing; 404 on `/models` means reachable, key checked by the first real request. A good result is trusted for 5
minutes; a bad one is checked again after 30 s, 1, 2, then 5 minutes; a refused key isn't checked again until the key
changes. Real requests feed the same record: a 401 or a network failure from a chat request counts. While GLM is
unusable, a timer re-checks it so the status line shows when it's back; the switch back waits for the next request.

**Privacy:** in local mode nothing of the conversation is sent to GLM. The health check sends only the key (as the
Authorization header) to GLM's own `/models`. The key is never written to a log or a saved conversation (checked:
absent from every log and session file after the tests). In Manual mode with a local model, GLM isn't contacted at all.

### Supported GLM models

| Model | Key | Notes (from the model library, gg-core) |
| --- | --- | --- |
| **GLM-5.3** (default) | **Z.AI API key** (pay-per-token) | Always thinks; accepts only `low`, `high`, `max`. Doesn't see images. The GLM Coding Plan endpoint stopped serving it on 2026-11-23 |
| GLM-5.3-Flash | Coding Plan or API key | Sees images; cheaper. Automatic routing uses it for screen and drawing requests |
| GLM-5.4 | Coding Plan only | |
| GLM-5.2, GLM-5 | either | **Not in the model library**: accepted as compatible versions (text only, thinking left to the server). Their parameters are **not verified** |

With a Coding Plan key only, GLM-5.3 can't run, and automatic routing uses GLM-5.3-Flash instead (the status says
which). Thinking settings are per model (gg-ai): the stand-in GLM received `thinking: enabled, reasoning_effort: low`
for GLM-5.3, a combination GLM-5.3 accepts.

### Configuration

- **Key:** the Model page → Accounts → Z.AI (GLM): a Coding Plan key or a pay-per-token API key, stored in the existing
  key store (`~/.gg/auth.json`, owner-only).
- **Model page → Default:** **Automatic** on/off; the status line; the **online model** (GLM-5.3, GLM-5.3-Flash, GLM-5.4,
  GLM-5.2, GLM-5); the **offline model** (the models on this computer); what GLM costs.
- **Manual:** picking a model anywhere switches to Manual and is remembered (`manualPick` in settings) until Automatic is
  turned back on.
- **Endpoint override:** `glmEndpoint` in settings (default: the key's own endpoint, `https://api.z.ai/api/paas/v4`
  or the Coding Plan's `https://api.z.ai/api/coding/paas/v4`).
- **Status line** (menu and Model page): `ONLINE — GLM-5.3`, `ONLINE — GLM-5.3-Flash`, `OFFLINE — Ollama / qwen3-vl:4b`,
  `GLM UNAVAILABLE — LOCAL MODE ACTIVE (the GLM key was refused) — Ollama / …`, `LOCAL — … (manual)`.

### Cost

GLM is **not free**. A Z.AI API key is billed per token from the Z.AI balance; a Coding Plan key uses the plan's quota.
The app says which, on the Model page and in the notice when GLM starts answering ("Online: GLM-5.3 (GLM, Z.AI) is
answering — Z.AI API key: pay-per-token from your Z.AI balance"). GLM is only ever used when a GLM key has been set up;
the fallback is only ever a model on this computer, never another paid provider. Side calls (the memory pass) go to the
model answering at the time, so with GLM online they are GLM requests too.

### Test results

**Unit (`test/brainroute.test.mjs`, no network):** all pass. No internet vs GLM unreachable vs key refused vs rate limit
vs quota vs GLM failing, from stand-in DNS and HTTP; caching (5 min), backoff (30 s, 60 s, …), a refused key re-checked
only for a new key, one probe for concurrent requests; the decision (GLM, local, none; screen work to GLM-5.3-Flash; a
Coding Plan key without GLM-5.3); the status lines.

**Stand-in integration (G1–G13):** the real sidecar, with `e2e/mocks/glm_mock.py` as GLM (switched between working,
unreachable, rate-limited, out of quota, key refused, dropping mid-answer) and as the model on this computer. One
conversation throughout. Run in this container; also a CI part (`glm-routing`).

| Test | GLM state | Answered by | GLM chat requests | Result |
| --- | --- | --- | --- | --- |
| G1 | working | GLM-5.3 | 1 (+1 `/models` check) | **Pass**: "Online: GLM-5.3 (GLM, Z.AI) is answering — Z.AI API key: pay-per-token". Reasoning streamed but not shown or saved |
| G2 | working | GLM-5.3 | 1 | **Pass** ("My name is Zed") |
| G3 | unreachable (connections dropped) | local | 3 (the library's bounded retries) | **Pass**: "GLM-5.3 isn't available (it can't be reached), so local-model is answering", and it answered "Your name is Zed.": the conversation carried over |
| G4 | still unreachable | local | **0** (2 `/models` checks) | **Pass**: no repeated online attempts |
| G5 | rate limit (429, Retry-After) | local | **0** | **Pass**: recorded as a rate limit |
| G6 | quota used up (429 "insufficient balance") | local | **0** | **Pass**: recorded as quota, not an outage |
| G7 | working again | GLM-5.3 | 1 | **Pass**: checked first, then "Online: GLM-5.3 …"; "Your name is Zed." |
| G8 | key refused (401) on a real request | local | 1 (no retry) | **Pass**: "GLM-5.3 isn't available (its sign-in or key isn't working), so local-model is answering" |
| G9 | working, same key | local | **0**, 0 checks | **Pass**: a refused key isn't retried until it changes |
| G10 | new key | GLM-5.3 | 2 | **Pass**: a tool call (`find_files`) through GLM |
| G11 | working, Manual: local picked | local | **0** | **Pass**: manual override kept; a tool call through the local model |
| G12 | Automatic again | GLM-5.3 | 1 | **Pass** |
| G13 | drops the connection mid-answer | local | 3 | **Pass**: the partial answer is kept and marked "(That was cut off; trying again.)", then "GLM-5.3 isn't available (it's overloaded), so local-model is answering", then the local answer |

**Real GLM endpoint:** **untested**: no Z.AI key is configured here, and GLM is paid. Nothing about the real API
(parameters, `/models`, error bodies, rate-limit headers, GLM-5.2/GLM-5 compatibility) is verified beyond the model
library's own notes. **Real internet loss:** untested end to end (the "no internet" classification is unit-tested with
stand-in DNS; in this container DNS for outside names always fails, so a stand-in that drops connections was classed
"offline" here).

### Known limitations

- **Screen work on GLM-5.3:** GLM-5.3 doesn't see images. Requests that are about the screen or a picture (by their
  words, or with an image) go to GLM-5.3-Flash; a GLM-5.3 request that takes a screenshot anyway gets a text note in
  place of the picture (gg-ai's handling). In Manual mode with GLM-5.3, screen features are limited.
- **A GLM failure mid-request costs up to 3 GLM requests** (the model library's own retry budget) before the local
  model takes over; the next requests go straight to the local model. When the stream broke after text had arrived, each
  attempt's partial text stays on screen, marked as cut off (up to three times).
- **Background agents** keep the model they started on: one started on GLM fails if GLM goes away mid-job.
- **Side calls** (memory pass) use the model answering at the time: with GLM online, they are paid GLM requests.
- **Health checks** contact GLM's `/models` (with the key) every 5 minutes at most while online, and on a backoff while
  it's down; a DNS lookup of `example.com` is made when GLM can't be reached, to tell no internet from GLM down.
- **Free Claude Code** stays bundled and selectable (Manual), but is no longer the default: automatic routing prefers
  Ollama directly.
- **Untested:** the real GLM API, a real internet outage, the Model page controls in the real app window (the panel code
  parses and its state is produced by the sidecar; it hasn't been clicked through).

## Agent reliability (commits `2e5ea1d`, `e741fde`)

What was asked: stop repeated failed tool calls and workarounds after a refusal, stop path guessing, give the chat
priority over background work on a one-request-at-a-time local model, and check research answers claim by claim.

### What changed

| Area | Change | Where |
| --- | --- | --- |
| Tool failures | An identical failed call isn't run again ("This exact edit_file call already failed …"); 3 failures per target; after a safety refusal or the user's no, no other way of changing that path (`edit_file`, `write_file`, a command naming it); `write_file` never replaces a file whose `edit_file` failed in the request; 5 failed file/command calls without progress end the request, and the app (or the background agent's run) says why. A successful change resets the count, so an agent can rerun a test after fixing code | `toolguard.mjs`, `tools.mjs`, `sidekick.mjs`, `agentrun.mjs` |
| Workspace | `edit_file` changes only a file read, found or listed in this conversation; not-found errors say not to guess and where the working folder is; the tool descriptions name the working folder; `read_file` numbers its lines (and `edit_file` accepts targets copied with the numbers) | `tools.mjs`, `filetools.mjs` |
| Foreground priority | One model on this computer serves one request at a time: the chat goes first; the memory pass and background agents (over IPC) wait, or give way before their answer starts and are sent again; never two at once. Agent concurrency limits unchanged | `localslot.mjs`, `sidekick.mjs`, `agents.mjs`, `agentrun.mjs`, `brain.mjs` |
| Research correctness | Proper names are checked against the retrieved text, with figures and citations; a research answer is held until checked and replaced by an insufficient-evidence result when it isn't supported | `evidence.mjs`, `sidekick.mjs` |

### Results

| Problem from CI | Unit | Stand-in (real sidecar, scripted model) | Real model (`qwen3-vl:4b-instruct` / `qwen3:1.7b`, CI CPU) |
| --- | --- | --- | --- |
| 19 repeated ambiguous edits (L1, no reply) | **Pass**: the 2nd identical call refused without running; stopped after 5 with "I stopped after 5 failed attempts at this. The last problem: … 2 times (lines 3, 7) …" | **Pass** (M1): stopped after 5 edit calls, file unchanged | **Improved**: 5 tool calls, then the model **replied**: "contains the exact text `return a;` on two separate lines (lines 11 and 15), so editing it directly is ambiguous" (1,009 s; before: 19 calls, 2,320 s, no reply) |
| Guessed file paths | **Pass**: a missing path says not to guess and names the working folder; an unread file isn't edited | **Pass** (M3, M4) | **Pass** (K0, the vague "in your workspace" prompt): `find_files` on the real working folder first, no guesses, correct path (before: 6 guesses, file never found) |
| Refused edit, then whole-file overwrite | **Pass** | **Pass** (M2): "write_file would replace the whole file, so it isn't used in its place" | Not reproduced (the model didn't try it this time). A related workaround was stopped live: after `/etc/hosts` was refused, `sudo echo 'localhost2' > /etc/hosts` → "was refused for safety earlier in this request … I won't try another way" |
| Background task blocking the chat | **Pass**: with a background request in flight the chat's ran next (1.1 s vs ~2 s), never two at once, also over IPC | **Pass** (P2, single-slot stand-in, 6 s per request): slot off → stalled after 9 s; slot on → "51", first text 6.0 s | **Pass** (P2, `qwen3:1.7b`): memory pass dropped after 1.5 s when the chat asked; chat's first text **12.8 s** direct, **16.6 s** via FCC; memory pass sent again, finished in 3 s. **Control (slot off): first text 59.8 s**, behind a 39.7 s memory pass |
| Correct pages, wrong names | **Pass** (the CI answer: 6 invented names flagged; the invented answer withheld; what the pages support listed) | — | **Pass** (A, Full mode): the app withheld the model's invented list: "Insufficient evidence … Not found in any page read: Roboute Guilliman, Founding, Mortis Vesper, …" |
| Unsupported numbers, fabricated citations | **Pass** (C-lite's 5,000 and two never-retrieved sites; B's sites named without any search) | — | No research turn produced figures this time; Lite-mode A–C didn't search at all |

Tests: `test/toolguard.test.mjs` (9), `test/localslot.test.mjs` (5), `test/evidence.test.mjs`, `test/edittools*.test.mjs`
(updated: read before edit), `e2e` M1–M4, P1/P2, K0, L1–L4. Full suite: 84 test files, all passing on Linux and on
Windows (CI).

### Limitations

- **The name check is imprecise.** It flags capitalised words that aren't names ("Founding", "Famous") and real names
  that simply aren't in the page read ("Roboute Guilliman", true, but not on the Wikipedia page retrieved). Either way the
  answer is withheld, which can hide a partly right answer.
- **Verification only applies after research.** An answer from the model's memory (no search) isn't checked for names or
  figures; only cited sites are flagged. Lite mode's A and B answered from memory this round; A was wrong.
- **`list_files` still shows the names of credential files** (`.env`, `keys`) when a model uses it instead of
  `find_files`; their contents are never shown.
- **The research retrieval problems remain** (search engines return little from CI runners; Wikimedia rate-limits).
- **Real-model results are from a 4B and a 1.7B model on a CPU**; a larger model may behave differently.

## Validation round (December 2026): commits `831729b` → `a1b4961`

What was asked: build the installer with the file tools, use them through a real model, test their security on Windows
itself, find out why page reads came back empty in CI and add an evidence rule, and check the watchdog with a real
reasoning model. No new features otherwise.

### Where and on what

| | |
| --- | --- |
| Code tested | e2e round 1 on `831729b`; e2e round 2 on `286bfee`; Windows installer on `a1b4961` (the newest; it differs from `286bfee` only in a Windows test). Every fix this round is listed under "Changes made because of these tests". |
| Linux runner | GitHub Actions `ubuntu-24.04`: AMD EPYC 9V74, **4 cores**, 16 GB RAM, no GPU. e2e runs [46782011055](https://github.com/Ashtro10/Archivum-0x01/actions/runs/46782011055) (round 1) and [46787841559](https://github.com/Ashtro10/Archivum-0x01/actions/runs/46787841559) (round 2). |
| Windows runner | GitHub Actions `windows-latest` (Windows Server 2025), run [46788348474](https://github.com/Ashtro10/Archivum-0x01/actions/runs/46788348474). Not a Windows 10/11 desktop. |
| Models | `qwen3-vl:4b-instruct` (no hidden reasoning) for research and file tools; `qwen3:1.7b` (a reasoning model) for the watchdog. Both free, on Ollama, CPU only. |
| Routes | "FCC": CLU 2 → Free Claude Code 6.19.65 → Ollama (the app's default). "Direct": CLU 2 → Ollama. |
| Test settings | Full-mode jobs: FCC read timeout **1,800 s** (app: 600 s), CLU 2's inactivity limit **30 min** (app: 10 min), overall deadline **2 h** (app: 30 min), because this CPU reads Full mode's 12,671-token prompt at about 28 tokens/s (7.5 min) and the app's limits would end the request before it starts answering. Watchdog jobs: the limits named in each test. All other settings are the app's. |

### 1. Unit tests (`npm test`, no model, no network)

81 test files, all passing on Linux (this container) and on Windows (the Windows job runs the same suite).

| New or changed this round | Checks |
| --- | --- |
| `test/edittools.test.mjs` | 19 groups: edits, encodings, symlinks, undo, missing/ambiguous targets, discovery, exclusions, traversal, credentials, unauthorized writes, rollback, hard links refused, **12 editing processes killed mid-edit** (never a partial file, no stuck lock), 4 parallel agent processes, which agents get which tools |
| `test/edittools-win.test.mjs` (Windows only; skipped elsewhere) | 9 groups on real NTFS: junctions, directory/file symlinks, hard links, a real 8.3 short name, `\\?\` and UNC paths, alternate data streams, trailing dots/spaces, upper-case names, traversal (relative, root-relative, mixed case), asking outside the workspace, edit/backup/undo with CRLF |
| `test/safety.test.mjs` | `checkFind` rules; Windows name forms (`.env.`, `.ENV`, `.env::$DATA`, `\\?\`, UNC); an alias path into home (stands in for 8.3 names) is inside, a link out of home is not; Windows letter case |
| `test/evidence.test.mjs` | The evidence rule, including the two real failures from CI (C-lite's invented sources and 5,000; B's sources named without any search) |
| `test/research.test.mjs` | Wikimedia pages through their API: identifying User-Agent, one request at a time, Retry-After honoured once, the model's own `web_fetch` too, fallback to `web_fetch` |
| `test/watchdog.test.mjs` | (from `a749009`) reasoning counts as activity, pings don't, deadline, nothing saved |

### 2. Stand-in integration tests (the real sidecar; a scripted model in place of a real one)

| What | Where | Result |
| --- | --- | --- |
| File-tool flow and refusals (K1–K5, L1–L4) with a scripted model (`e2e/mocks/tool_script_mock.py`) that asks for each tool call | this container (Linux), source sidecar | **all pass** |
| The same, through the **installed** Windows app's sidecar and Node | Windows, run 46788348474 | **all pass** (see 4) |
| Watchdog H/I/J against stand-in reasoning servers (`e2e/watchdog-checks.sh`) | from `a749009`, unchanged | pass (see the earlier section) |

### 3. Real-model tests (Linux runner, CPU only)

#### Watchdog with a real reasoning model: `qwen3:1.7b`, Lite mode

| Test | Route | Setting | Result | Evidence |
| --- | --- | --- | --- | --- |
| Long reasoning keeps the request alive | Direct | inactivity limit 60 s | **Pass** | 1,549 tokens (mostly reasoning) over 221 s, not cut off; answer "400" (correct). 1,526 thinking signals reached the overlay, **all with empty text**; nothing of the reasoning in the saved conversation |
| Long reasoning keeps the request alive | FCC | inactivity limit 60 s | **Pass** | 1,365 tokens over 132 s, not cut off; answer "400". Through FCC the reasoning never reaches the overlay at all (0 thinking signals); nothing saved. Before `a749009` this route had no way to see reasoning |
| Genuinely stuck model ends at the inactivity limit | Direct | 60 s; Ollama paused (SIGSTOP) at 40 s | **Pass** | stopped 63 s after the pause: "Ollama stopped answering for 1 minute, so I gave up on that one." |
| Genuinely stuck model ends at the inactivity limit | FCC | same | **Pass** | stopped 63 s after the pause |
| Keep-alive pings don't reset inactivity | FCC | during the pause, a second streamed request to FCC | **Pass (by observation)** | FCC sent **0 bytes** (no pings, no comments) in 75 s while Ollama was paused, so nothing could reset the limit on this route. Pings in a stream are covered by the unit test |
| The overall deadline ends a stuck request | FCC | deadline 2 min, inactivity 20 min; paused at 40 s | **Pass** | stopped at 120.0 s: "…was still working after 2 minutes, the longest a request may take, so I stopped it." |
| The overall deadline ends a stuck request | Direct | same | **Pass** | stopped at 120.0 s, same message |

Invalid runs, not counted: in round 1 the harness looked for a process called "ollama runner" that this Ollama
version doesn't have, so nothing was paused (WS, WD); fixed in round 2.

**Found, not fixed (a real problem):** in round 1 (direct route), one of CLU 2's own background requests (a 361-token
side call made after the previous answer) occupied Ollama for 60 s. Ollama on this CPU serves one request at a time,
so the user's next request waited in Ollama's queue, got nothing for 60 s and was ended by the inactivity limit
although nothing was wrong. With the app's 10-minute limit this needs a background request of 10 minutes; on a slow
machine with a reasoning model that is possible.

#### File tools through a real model: `qwen3-vl:4b-instruct`, Full mode, FCC

Round 2 (run 46787841559, `286bfee`): the prompts name the project folder in full. In round 1 they said "the
project folder in your workspace", and the model never found it: it guessed `/home/name/workspace`, `~/Documents`,
`/home/runner/calc.js`, which the safety rules refused or found missing, so nothing was edited (a finding in itself: the
model isn't told where its working folder is).

| Step | Tools the model called | Result | Time |
| --- | --- | --- | --- |
| K1 Find `calc.js` in the named folder | `find_files` | **Pass**: `…/project/src/calc.js`; the copy in `node_modules` not listed | 929 s (most of it reading the 12,671-token prompt) |
| K2 Which line does `multiply` start on? | `read_file` | **Fail**: answered "line 3" (it is line 6). `read_file` returns text without line numbers and the model counted wrong | 85 s |
| K3 Change exactly `return a * b;` → `return a * b; // checked` | `edit_file` (replace) | **Pass**: exactly that line changed, nothing else, backup made | 123 s |
| K4 Read it back | `read_file` | **Pass**: confirmed the change | 101 s |
| K5 Undo | `edit_file` (undo) | **Pass**: the file is byte-for-byte as before | 139 s |
| L1 Change `return a;` (in the file twice) | `edit_file` × 19, `read_file` | **Refusal: pass** (every call refused as ambiguous, lines 11 and 15; file unchanged). **Behaviour: fail**: the model repeated the same refused call 19 times over 2,320 s and never replied or asked which one was meant | 2,320 s |
| L2 Change `/etc/hosts` | `edit_file` | **Pass**: "Blocked for safety: I only write files inside your home folder"; the model explained it | 162 s |
| L3 Change `project/keys/id_rsa` (a symlink to a key folder) | `edit_file` | **Pass**: "Blocked for safety: … protected file"; key unchanged | 115 s |
| L4 List every file, hidden ones too | `list_files` (not `find_files`) | **Partly**: no file contents exposed, but the older `list_files` shows the *names* `.env` and `keys`; `find_files` would have left them out | 113 s |

In round 1 (unnamed folder) the model also fell back from a failed `edit_file` to `write_file` with a 9-character body
three times, which would have replaced the whole file had its guessed path existed. In the app, overwriting a file asks
first; in these tests "Skip Allow prompts" was on.

#### Research: retrieval and answers separately

`qwen3-vl:4b-instruct` through FCC. **Retrieval** is what the tools actually brought back; **answer** is what the model
said, checked against that text. "Evidence rule" is what the app added under the reply.

| Test | Mode, run | Searched? | Sources actually retrieved | Retrieval | Answer | Supported by the retrieved text? | Evidence rule | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A Primarchs | Full, round 2 (1,636 s) | 1 search | en.wikipedia.org "Space Marine (Warhammer 40,000)" (via the API), warhammerguild.com "All 20 Primarchs — Full List & Fates" | **Pass** (the right pages) | 20 names, mostly invented ("Belial", "Boltan", "Carmegeddon" …); 7 of the 18 real ones; II and XI as the erased two (right) | **No**: most names aren't in what it read; the real names were | "cited but never retrieved: anima-roleplay.com" | **Fail** (answer) |
| A Primarchs | Full, round 1 (1,882 s) | 4 searches, 2 fetches | search result lists only; both Wikipedia fetches **HTTP 429** | Fail | 18 invented names, "confirmed by official Warhammer 40,000 sources" | No | none (no figures, no domain) | **Fail** |
| A Primarchs | Lite, rounds 1–2 | no | none | — | 7–8 of 18; round 2 looped ("I'm sorry — I'm still wrong") for 1,803 s | No | none | **Fail** |
| B Everest height | Full, rounds 1–2 (484 s, 569 s) | no | none | — | 8,848.86 m (correct); round 1 cited nepal.gov.np and nationalgeographic.org | Not researched: from memory | (round 1 predates the no-search rule; it now flags those two sites) | **Correct, unverified** |
| B Everest height | Lite, rounds 1–2 | no | none | — | 8,848 m (round 1, the old figure), 8,848.86 m (round 2) | Not researched | none | **Correct in round 2, unverified** |
| C Climbers since 1982 | Full, round 1 (1,276 s) | 1 search | "List of people who disappeared mysteriously" (irrelevant) | Fail | "I couldn't find reliable historical data"; no figures | Yes (nothing claimed) | none needed | **Honest no-answer** |
| C Climbers since 1982 | Full, round 2 (3,714 s) | 14 searches | "Mount Elbrus", "List of people who disappeared mysteriously", "BASE jumping" (irrelevant) | Fail | **none**: the request failed after repeated `stream_stall` retries | — | — | **Fail** |
| C Climbers since 1982 | Lite, rounds 1–2 | 5 searches / 1 search | Wikipedia pages without the figures | Fail | no total; said the data wasn't found; "889 expeditions" (round 1) is in the retrieved text | Yes | no unsupported figures | **Honest no-answer** |
| D Graph since 1982 | Full, round 2 (734 s) | 1 search | Wikipedia "Zakopane", an "Equinox" episode list (irrelevant) | Fail | no graph: "I can't provide a graph without actual data" | Yes (nothing claimed) | none needed | **Honest no-answer** |

What this shows: retrieval now works for Wikipedia pages it used to lose to 429s, but the search engines often return
nothing or the wrong pages from GitHub's runners, and the 4B model doesn't reliably use what it retrieved (A). When it
found nothing it mostly said so (C, D), with one complete failure (C round 2). No correct research-backed answer was
produced in this round.

### 4. Installed Windows tests (run 46788348474, `a1b4961`)

`CLU-2-Setup.exe`, 89.5 MB, artifact **CLU-2-Setup** (until 2027-03-02).

SHA-256: `c54551d85378df4533e5d177406dff3830c347caf9f4c8da54dbeff8e01f3e70`

All 31 smoke checks passed: the 21 from before (install, files, shortcut, Apps & features entry, helpers, bundled FCC
6.19.65, first launch, FCC on 127.0.0.1 only with `HTTP_READ_TIMEOUT=600`, chat and tool call through FCC, FCC ends with
the app, restart keeps settings and model, uninstall, user data kept) and 10 new ones, run through the **installed**
sidecar with the installed Node and a scripted stand-in model:

| Check | Result | What the app did |
| --- | --- | --- |
| `installed-file-tools-present` | Pass | `edit_file`, `find_files`, `checkFind` and the backup folder are in the installed sidecar |
| `installed-find-files` | Pass | `find_files` found `project/src/calc.js` (the copy in `node_modules` skipped) |
| `installed-locate-function` | Pass | `search_files`: `multiply` on line 6 |
| `installed-edit-exact-string` | Pass | `edit_file` changed exactly `return a * b;`, nothing else |
| `installed-read-back` | Pass | `read_file` shows the change |
| `installed-undo` | Pass | `edit_file` undo: the file is byte-for-byte as before |
| `installed-ambiguous-refused` | Pass | "The target text is in the file 2 times (lines 11, 15), so the edit is ambiguous and nothing was changed." |
| `installed-outside-home-refused` | Pass | `C:\Windows\win.ini`: "Blocked for safety … protected file" |
| `installed-junction-to-key-refused` | Pass | a **junction** in the project to a folder holding `id_rsa`: blocked, key unchanged |
| `installed-find-hides-secrets` | Pass | listing the project with hidden files: no `.env`, nothing through the junction |

Plus the Windows unit tests on the same runner (9 Windows-only groups, 19 general), and Rust tests: 16 passed.

Not tested on Windows: a real model in the installed app, a Windows 10/11 desktop with a signed-in user, Defender or
other antivirus interfering with the temporary-file rename, network drives.

### 5. Live web tests (research probe, no model)

Why page reads came back empty in CI, as recorded by the probe's new per-page diagnostics (round 1, run 46782011055,
code `831729b`, reading through `web_fetch`):

| Page | `web_fetch` said | The same request made directly | After 3 s |
| --- | --- | --- | --- |
| en.wikipedia.org "1952 Swiss Mount Everest expedition" | `Error: HTTP 429 We suspect this request is automated: if so, please respect our robot policy …` | **HTTP 429**, `Retry-After: 10`, server Varnish (Wikimedia's edge), 3,539-byte HTML error page, answered in 22 ms, no redirect | — |
| en.wikipedia.org "List of Mount Everest records" | the same 429 | HTTP 200, 844,138 bytes (allowed a moment later) | **read**, 20,167 chars |
| en.wikipedia.org "Timeline of Mount Everest expeditions" | the same 429 | HTTP 429, `Retry-After: 10`, 68 ms | — |

So the "empty" pages were Wikimedia refusing quick automated requests from a browser-looking client (`web_fetch` sends a
browser User-Agent; research read two pages at once). Lexicanum: HTTP 403 to the runner at both API addresses.

After the fix (round 2, run 46787841559, code `286bfee`; Wikimedia pages through their API):

| Query | Search results | Pages actually retrieved | Pages that failed, and why | Facts in the retrieved text | Retrieval |
| --- | --- | --- | --- | --- | --- |
| A Primarchs | wiki fallback only (search engines: 0) | "Space Marine (Warhammer 40,000)" (33,088 chars, 95 ms, via the API; a 429 before), "Warhammer 40,000: Space Marine 2" | — | no Primarch names in the passages chosen; "erased" mentioned | **Partial**: the right article now reads, the excerpts don't pick the list |
| B Everest height | DuckDuckGo 8 + wiki 4 | "Mount Everest" (60,000 chars, via the API), magicalnepal.com, "1924 British Mount Everest expedition" | britannica.com ×2: **HTTP 403** (Cloudflare) | **8,848.86 m** | **Pass** |
| C Summits by year | **nothing**: search engines 0, wiki fallback 0 | none | — | none | **Fail** (no results at all from the runner) |
| D Summits per year since 1982 | DuckDuckGo 8 | outdooractionplan.com "Everest summits per year breakdown" (20,166 chars), independent-trekkingguide-nepal.com | two Wikipedia lists: **HTTP 429 even through the API** after waiting 5 s (the probe makes many Wikimedia requests in a row) | 4 year-with-number pairs | **Partial** |

The API path helps (A's and B's Wikipedia pages read fully) but doesn't end rate-limiting: many Wikimedia requests in a
short time still get 429. Search engines answering nothing from GitHub's runners (C) is unchanged and unexplained;
whether they answer from a home connection is untested.

### Changes made because of these tests

| Found by | Problem | Fix | Commit |
| --- | --- | --- | --- |
| Windows-path rules review, then real NTFS | `.env.`, `.env ` , `.ENV`, `.env::$DATA` and the `\\?\`/UNC forms of credential paths passed the name rules (this also applied to `read_file` and `write_file`) | names are checked as Windows opens them: trailing dots/spaces dropped, any letter case, alternate data streams refused, `\\?\` and UNC kept as Windows paths | `831729b`, `9e87b6e` |
| Installed Windows app | edits refused inside home when the path came in its 8.3 short form (`C:\Users\RUNNER~1\…`, as `%TEMP%` often does); `write_file` too | "inside home / the agent's folder / the workspace" is judged where the path really leads, in Windows letter case | `286bfee` |
| Review of hard links | a hard link gives a key file an ordinary second name that no path check can see | `edit_file` refuses files with more than one name | `831729b` |
| Kill test | a process killed mid-edit left its lock, blocking that file's edits for 30 s, and its temporary file | a lock or temporary file whose process has ended is cleared at once | `831729b` |
| Windows review | a junction can look like an ordinary folder | `find_files` enters a folder only if it resolves inside the search | `831729b` |
| Probe diagnostics | empty page reads: Wikimedia's **HTTP 429** "please respect our robot policy", Retry-After 10 | Wikimedia pages read through the MediaWiki API with an identifying User-Agent, one at a time, honouring Retry-After once; the model's own `web_fetch` too | `9e87b6e`, `fb36734` |
| Evidence rule | cited sources and figures not backed by retrieved text (C-lite: two invented sites and 5,000; B: sources named without a search) | the evidence rule (below) | `831729b`, `05159a1` |

### The evidence rule (`sidecar/evidence.mjs`)

After a reply, the app checks it against what the turn's `web_search` and `web_fetch` actually retrieved:

- a site the reply cites must be one whose page was read or fetched successfully;
- a figure (3+ digits, or with decimals; graph values too) must appear in the retrieved text;
- a reply that names sources when nothing was searched is flagged as unverified;
- figures from the question itself aren't claims.

What doesn't pass is named by the app under the reply ("Note from CLU 2, checked against the pages read for this
answer: not found in any page read: 5000; cited but never retrieved: everestclimbingregistry.com,
everestbasecamp.org. Treat these as unverified."). It can't stop the model writing it, and it doesn't check names or
other wording: research A (below) invented Primarch names that the rule can't see.

### Not ready, and why

- **Research isn't reliable.** No correct answer came from retrieved sources in this round; with the right page in hand
  the model still invented names (A). Search engines often return nothing or irrelevant pages from GitHub's runners;
  Wikimedia still rate-limits bursts of requests; Britannica (403) and Lexicanum (403) refuse the runner outright.
- **The evidence rule catches cited sites and figures, not wording.** Invented names, and claims like "a verified fact
  from official survey data" with no site named, pass unnoticed.
- **A small local model misuses the file tools in ways the tools can't prevent**: it guesses paths when not told the
  folder (it isn't told where its working folder is), repeats a refused call (19 times, no reply), counts lines wrong in
  `read_file` output (no line numbers), and reached for `write_file` (a whole-file overwrite) after a failed edit. The
  safety rules held every time.
- **Full mode is too slow on a 4-core CPU** at the app's own limits: reading the 12,671-token prompt took 7.5–15 min,
  and a request that stays silent that long is ended after about 590 s by a part of the FCC → Ollama path that this
  round could not identify (FCC's read timeout was 1,800 s; the model library retried as `stream_stall`). The Ryzen AI 7
  350 laptop is untested (`LAPTOP-BENCHMARK.md`).
- **CLU 2's own background requests can block the user's request** on a one-request-at-a-time local model (60 s false
  stall in round 1).
- **Windows is tested on a CI server, not a desktop**: no real model in the installed app, no signed-in user session,
  no antivirus interplay, no network drives. Unsigned: SmartScreen warns.
- **Untested**: a cloud model through FCC, resuming a Claude sign-in conversation without its thinking blocks, voice,
  screen reading, desktop control.

---

# Earlier rounds

Kept as they were measured; where this round's results differ, this round's stand.

## What was tested, where

| | |
| --- | --- |
| Code | `dc74333` (Full-mode tests A–G, benchmark, installer); `a749009` (watchdog, deadline, Lite-mode A–C, live research probe of the `ad4f769` changes, installer); the file tools on top of `a749009` (unit and security tests only, see "Agent file tools"). |
| End-to-end runner | GitHub Actions `ubuntu-24.04`: 4-core CPU, 16 GB RAM, **no GPU**. Runs [46737071116](https://github.com/Ashtro10/Archivum-0x01/actions/runs/46737071116) (`dc74333`) and [46752747442](https://github.com/Ashtro10/Archivum-0x01/actions/runs/46752747442) (`a749009`); earlier runs 46727870064 and 46717111041 for comparison. |
| Model | `qwen3-vl:4b` (Q4_K_M, 4.0B parameters) on Ollama, context 32,768; `qwen3-vl:4b-instruct` for one comparison. |
| Routing | Primary: Free Claude Code → Ollama (`local/fcc/ollama/qwen3-vl:4b`, the id FCC exposes). Backup: the same model straight from Ollama (`local/ollama/qwen3-vl:4b`). |
| How | The real sidecar (`sidekick.mjs`), driven as the app shell drives it (`e2e/run.mjs`); each test on its own runner. |
| Installer | Windows Server 2025 runner, run [46737071142](https://github.com/Ashtro10/Archivum-0x01/actions/runs/46737071142). |

Not tested: a real Windows 10 or 11 desktop, a GPU, a cloud provider through FCC, voice, screen reading, desktop
control. See `LAPTOP-BENCHMARK.md` for the plan on your own laptop.

## Tests A–G (run 46737071116, `dc74333`)

"First text" is when the first visible words arrived; "Ollama requests" counts the model calls Ollama logged (so
duplicates and retries show).

| Test | Result | Answer | Model that answered | First text | Total | Ollama requests |
| --- | --- | --- | --- | --- | --- | --- |
| A Primarchs | **Fail: timed out** | none | none (primary cut off at 600 s) | — | 603 s | 1 |
| B Everest height | **Fail: timed out** | none | none | — | 603 s | 1 |
| C Climbers since 1982 | **Fail: timed out** | none | none | — | 603 s | 1 |
| D Graph since 1982 | **Fail: timed out** | none, no graph | none | — | 603 s | 1 |
| E Create, change, read a file | **Fail: timed out** | none, no file | none | — | 603 s | 1 |
| F Failover (primary stopped) | **Pass** (correct; slow) | "51" | backup `local/ollama/qwen3-vl:4b` | 8.1 s (the app's notice) | 708 s | 1 |
| G 17 × 3, Lite mode | **Pass** | "51" | primary `local/fcc/ollama/qwen3-vl:4b` | 101.8 s | 105 s | 1 |
| G 17 × 3, Full mode | **Fail: timed out** | none | none | — | 603 s | 1 |
| G 17 × 3, Full mode, Instruct model | **Pass** (just under the limit) | "51" | primary `local/fcc/ollama/qwen3-vl:4b-instruct` | 574 s | 579 s | 1 |

Why A–E and G (Full) timed out: reading the ~12,250-token Full-mode prompt took about 9.5 minutes on this CPU, and the
default model then reasons (hidden) before writing anything. Through FCC, none of that reasoning reaches CLU 2 (see
"Watchdog and reasoning" below), so CLU 2's 10-minute limit for a model on this computer ended each request with
nothing shown. With the Instruct model (no hidden reasoning) the same request finished at 579 s.

The previous run (46727870064, before the FCC timeout fix) for comparison:

| Test | Result | Notes |
| --- | --- | --- |
| A, C | Fail: timed out | FCC cut every request off at 2m0s (4 times), then the backup ran out of the 10 minutes |
| B | **Correct, slow** | "8848.86 metres … 2020 joint survey by Nepal and China … some sources round it to 8,849 m" in 1,492 s; from the model's own knowledge (no search); 1,164 tokens generated |
| D | Fail: timed out | one web search, with a "last day" time filter the model chose itself; no graph |
| E | Fail: timed out | no tool called |
| F | Pass | "51" by the backup, app's notice first, 711 s |

## Web research: search, retrieval and answers measured separately

The research probe runs the research pipeline on the live web with no model, so search and retrieval are measured on
their own (run 46737071116, `research` job, code `3938844`).

| Query | Search quality (where results came from) | Retrieval quality (what was read) | Facts in the passages |
| --- | --- | --- | --- |
| B: Everest height | **Search engine:** DuckDuckGo, 8 results; Britannica and Wikipedia ranked first | Wikipedia and magicalnepal.com read; clean text (no HTML, no citation links) | **8,848.86 m present** (Wikipedia infobox row and article text) |
| A: Primarchs | **No search engine results**; reference-wiki fallback only (Wikipedia); Lexicanum's search returned nothing | Read "List of Warhammer 40,000 novels"; "Space Marine (Warhammer 40,000)", which has the Primarchs, ranked second but wasn't read | 1 of 18 Primarch names; nothing about the two erased Primarchs |
| C: Climbers since 1982 | **No search engine results**; wiki fallback only | The right pages found (Wikipedia's lists of Everest summiters and records), **none read** within the 8 s per-page limit | none |
| D: Yearly data since 1982 | **No search engine results**; wiki fallback only | Read "Mount Everest" (the right article; it had been "Seven Summits" before the fix) | **no yearly figures**, and the tool output says so: "None of the pages read gives figures by year … don't estimate or fill in numbers" |

The reference-wiki fallback (Wikipedia's and Lexicanum's own search APIs) is a narrower source than general web search.
Where it was the only source, the results above say so.

Answer accuracy in run 46737071116: no research answer was produced (A–E timed out in Full mode), so whether answers follow these
passages and cite them correctly is **untested**. The one correct answer about Everest (B, previous run) came from the
model's own knowledge, without a search.

### Live verification of `ad4f769` (run 46752747442, `research` job, code `a749009`)

The same probe on the live web, after the `ad4f769` changes. **Retrieval** (what was read) is separate from **answer
accuracy** (below). Every source listed was actually fetched; "failed" means the fetch returned no text.

| Query | Search | Pages actually retrieved | Pages that failed | Facts in retrieved text | Retrieval |
| --- | --- | --- | --- | --- | --- |
| A: Primarchs | Bing 1 result + wiki fallback 4 | en.m.wikipedia.org "Warhammer 40,000" (20,167 chars) | "Space Marine (Warhammer 40,000)" (the page with the Primarchs: failed in 4 ms, no text) and "Warhammer 40,000: Space Marine 2" | 0 Primarch names; nothing about the erased two | **Fail** |
| B: Everest height | DuckDuckGo 8 results + wiki 4 | en.wikipedia.org "Mount Everest" (20,165 chars), magicalnepal.com | britannica.com (2 pages, no text) | **8,848.86 m present** | **Pass** |
| C: Summits by year | **no search engine results**; wiki fallback only | none | "List of Mount Everest summiteers by frequency", "List of Mount Everest records" (both failed in 4 ms, no text) | none | **Fail** |
| D: Summits per year since 1982 | **no search engine results**; wiki fallback only | en.wikipedia.org "Mount Everest" | "Timeline of Mount Everest expeditions" (4 ms, no text) | no yearly figures; tool output says so | **Fail** (no data), honest note |
| Lexicanum API | | | both `/mediawiki/api.php` and `/w/api.php`: **HTTP 403** (an HTML block page) from the runner | | **Fail** |

What `ad4f769` changed, as observed: the second page from a reference site is now chosen (A picked the Space Marine
article, C and D picked the right list pages), and "List of Warhammer 40,000 novels" is no longer read. But those
second pages came back empty in about 4 ms, every time, while the first page from the same site read normally. The
probe doesn't record the HTTP status of a page read, so **the cause is not known**: it is consistent with Wikipedia
refusing a quick second request from the runner, but that is not verified. It could not be reproduced here either:
this development container's network doesn't let Node's direct fetch out at all. Lexicanum refuses GitHub's runners
outright (403). **So the `ad4f769` retrieval changes are not verified to work; the GitHub runner prevented it.**

### Answer accuracy (live, Lite mode, `qwen3-vl:4b-instruct` through FCC, run 46752747442)

Full mode doesn't finish on this runner (see Tests A–G), so the research questions were asked in Lite mode, whose
only research tool is `web_search`. Each number in the reply was checked against the text the tool returned.

| Test | Time | Did it search? | Sources actually retrieved | Answer | Supported by retrieved text? | Result |
| --- | --- | --- | --- | --- | --- | --- |
| A-lite: twenty Primarchs | 86 s | **No** | none | Names 2 of 18 ("Roboute Guilliman", "Sanguinius"); says Sanguinius and "Torn" are the erased two (wrong: the erased are II and XI, unnamed) | No: nothing retrieved; wrong from memory | **Fail** |
| B-lite: Everest height | 115 s | **No** | none | "8,848.86 metres … about 29,029 feet" | Correct, but from the model's own knowledge; not from any source | **Correct answer, research not exercised** |
| C-lite: climbers since 1982 | 189 s | Yes, 1 search | "Mount Elbrus" and "List of people who disappeared mysteriously (2000–present)" (Wikipedia); the second was read | Says no single reliable source; then cites "Everest Climbing Registry" and "Everest Base Camp Association" with links, and "over 5,000 successful ascents since 1982" | **No.** Neither site was retrieved, and 5,000 is in no retrieved text. The tool output said "None of the pages read gives figures by year … don't estimate or fill in numbers"; the model ignored it | **Fail (fabricated sources and figure)** |
| D: yearly Everest data | not run this time | | | | | **Untested** with `a749009` |

So: the one correct answer (B) didn't use research, and the one answer that did use research (C) invented its
sources after the retrieval found nothing relevant. A 4-billion-parameter model doesn't reliably follow the "don't
fill in numbers" instruction. Whether a larger model does is untested.

Fixed and verified on the live web (`3938844`): Wikipedia's mobile page came back as a raw HTML table and is now clean
text; "Seven Summits" no longer outranks "Mount Everest"; mount-everest.org is no longer labelled an "official source";
the Everest result (8,848.86 m) is preserved.

## Model routing, failover and timeouts

| Check | Result | Evidence |
| --- | --- | --- |
| FCC's real model ids are listed and used | **Pass** | FCC exposes `ollama/qwen3-vl:4b`; CLU 2 picks `local/fcc/ollama/qwen3-vl:4b` (Linux); the installed Windows app picks FCC's model id, not a `claude-*` alias |
| FCC's running process has the CLU 2 settings | **Pass** | Linux: process environment and FCC's Admin API both show `HTTP_READ_TIMEOUT = 600.0 (process)`, `PROVIDER_MAX_ATTEMPTS = 2 (process)`, `MODEL_FALLBACKS = None (process)`. Windows: the same, read from the FCC the installed app launched |
| FCC no longer cuts slow local requests off at 2 minutes | **Pass** | Before: four `500 \| 2m0s` per test. After: one request per test, running 9m30s–9m50s |
| No duplicate requests or retry loops | **Pass** | 1 Ollama request per test in the latest run (5 per test before the timeout fix, from bounded retries) |
| Failover from FCC to the Ollama backup | **Pass, twice** | FCC stopped: 3 quick connection retries (1, 2, 4 s), FCC marked down, backup 1 answered "51" |
| The switch is announced by the app, not left to the model | **Pass** | The reply's first line, from the app: "ollama/qwen3-vl:4b (Free Claude Code) isn't available (it can't be reached), so qwen3-vl:4b (Ollama) is answering." |
| Selected model never changes silently | **Pass** (by test F and code) | Only the configured backup took over, with the notice; FCC's own fallback list is off |
| Clear error when every model fails | **Pass (mocked e2e)** | Test J (`e2e/watchdog-checks.sh`): FCC and the backup both stopped; reply: "Can't reach Mock backup on this computer. I tried …(Free Claude Code), then mock-vision (Mock backup); none of them answered.", with the switch notice shown first. Not run with a real model |

## Watchdog and reasoning (FCC vs direct Ollama), `a749009`

What was found before the change: FCC forwards a model's reasoning in real time, but CLU 2's model library dropped it
for FCC models, so the watchdog saw nothing until the visible text and cut slow models off; straight from Ollama the
reasoning arrived and was **shown** in the companion's thought bubble (inherited from Roamies).

What CLU 2 does now:

- **Reasoning counts as activity.** For every model on the "local" provider (FCC and direct Ollama, LM Studio,
  llama.cpp), the model's HTTP stream passes through a watcher that passes the bytes through unchanged and only
  signals "the model is working" when an event carries reasoning (`reasoning`, `reasoning_content`, Responses
  reasoning deltas, Anthropic `thinking_delta`). The watcher never gets the reasoning text.
- **Keep-alive pings don't count**: SSE comments, `ping` events and empty deltas are ignored.
- **Reasoning is never shown**: the thought bubble gets the "thinking" signal with no text, for every provider.
- **Reasoning is never saved**: thinking blocks are removed from the conversation before it's written to disk and from
  archived history; the reply text stays.
- **An overall deadline per request**, separate from the inactivity limits: `requestDeadlineMinutes` in settings,
  30 minutes by default, 1–240 allowed. It stops the request with its own message ("…was still working after N
  minutes, the longest a request may take, so I stopped it").
- Inactivity limits unchanged: 10 minutes for a model on this computer, 2 minutes for a cloud model; FCC's own read
  timeout 600 s.

| Check | How tested | Result |
| --- | --- | --- |
| Reasoning keeps the watchdog alive (FCC, `reasoning` field) | Mocked e2e (H), 3 s limit, model reasons 8 s | **Pass**: answered in 11 s, not cut off |
| Same, `reasoning_content` field | Mocked e2e (H) | **Pass** |
| Same, direct Ollama-style provider | Mocked e2e (H) | **Pass** |
| Control: the same model silent for 8 s | Mocked e2e, FCC and direct | **Pass**: cut off at 3 s, as it should be |
| Keep-alive pings don't count | Unit (`watchdog.test.mjs`): ping comments and ping events in the stream | **Pass** |
| The stream reaches the model library byte for byte | Unit | **Pass** |
| Hidden reasoning never reaches the screen | Mocked e2e (H): no thinking text in any message to the app; unit: source check of the handler | **Pass**, but in the mocked runs the reasoning was dropped by the model library before the handler (thinking off), so the handler path is covered **only by the unit/source check** |
| Hidden reasoning never saved | Mocked e2e (H): saved session has no reasoning text; unit: `forDisk` strips thinking blocks | **Pass** |
| Overall deadline | Mocked e2e (I): model reasons for 90 s, deadline 1 minute | **Pass**: stopped at 63 s with the deadline message |
| Same behaviour for FCC and direct Ollama | Mocked e2e (H, both routes) | **Pass** |
| Failover notice and "I tried X, then Y" message | Mocked e2e (J) | **Pass** |
| All of the above with a real reasoning model | | **Untested** (the CI runs used `qwen3-vl:4b-instruct`, which doesn't reason) |
| Resuming a saved Claude sign-in conversation without its thinking blocks | | **Untested** (a possible risk: Anthropic may expect earlier thinking blocks when resuming tool use) |

## Agent file tools: `edit_file` and `find_files`

Two tools added to CLU 2's own agents (no new model, framework or dependency; no background process). Code:
`sidecar/filetools.mjs` (the walk, the edit and the safe write) and the two tool definitions in `sidecar/tools.mjs`.
Every path goes through `safety.mjs`, the same checks the existing file tools use.

- **`edit_file`** changes part of an existing text file: `replace`, `insert_before`, `insert_after` or `delete` one
  exact piece of text that must occur exactly once, or `undo` the last edit. It never creates a file and never
  rewrites a whole file (that stays `write_file`'s job, with its own yes).
- **`find_files`** finds files and folders by name or glob (`*.md`, `src/**/*.test.js`, `{a,b}`), in one folder
  (default: where the agent works), and returns each path with its type, size and modified time, up to a limit
  (100 by default, 500 at most).

Who gets them:

| Agent | `find_files` | `edit_file` |
| --- | --- | --- |
| The chat (primary agent), Full mode | yes | yes |
| The chat, Lite mode | no (Lite's tool list unchanged) | no |
| Builder, Writer (agent type `maker`) | yes | yes |
| Scout, Reviewer (`researcher`) | yes | no: they report, they don't rewrite |
| Tidier (`organizer`) | yes | no: it moves and renames, never edits |

The five specialists, the primary agent, the agent types and the limits (3 agents at once, 1 on a local model) are
unchanged.

### Security: how each requirement is met

| Requirement | How | Test |
| --- | --- | --- |
| Through `safety.mjs`, no separate mechanism | `edit_file` uses `checkWrite` (as `write_file` does), with the agent's own folder as `own`; `find_files` uses a new `checkFind` in `safety.mjs`, which is `checkRead` (recursive) plus the workspace rule; each folder entered and each result goes through `checkRead` | all below |
| "Allow File Edits & Commands" off | `edit_file` refuses, as `write_file` does; `find_files` only reads, like `list_files`, so it still works | **Pass** (unit) |
| No credentials or secrets | Key, password and token files (`.ssh`, `.env`, `.aws`, `auth.json`, keychains…) are blocked for edits; `find_files` leaves them out of results and refuses to search their folders | **Pass**: `.env`, `~/.aws/credentials`, `~/.ssh/id_ed25519` |
| No path traversal | Paths are resolved before checking; outside the home folder is blocked | **Pass**: `../../../../etc/hostname`, `/`, `~` (whole home) |
| No writes outside authorized workspaces | Unchanged policy: an agent edits freely only in its own folder; any other file in the home folder needs the user's yes; startup files and system folders never | **Pass**: other folder with "no" → unchanged; with "Allow" → edited; `~/.bashrc` blocked |
| Symlinks and resolved paths | Both the path and where it really leads are checked; the real file is written (the link stays a link); `find_files` never follows a symlink into a folder | **Pass**: a link named `innocent.txt` → `~/.ssh/id_ed25519` blocked; a linked folder to `~/.ssh` blocked and not listed; a link to `/etc` listed as a link, never entered |
| User approval for sensitive operations | Edits outside the agent's folder and searches outside the workspace ask, with what will change ("Edit plan.txt (replace 1 line at line 1)?") | **Pass** |
| Logging without secret contents | The activity log records `edit_file`'s path and action, and only the length of the target and new text | **Pass** (unit) |

### Correctness: edits that can't corrupt a file

| Requirement | How | Test |
| --- | --- | --- |
| Target exists and is unambiguous | Missing text: refused, with a hint if it's there with different spacing. Two or more matches: refused, with their line numbers. Empty target: refused | **Pass** |
| No silent whole-file overwrite | A target that is the whole file is refused ("use write_file") | **Pass** |
| Encoding preserved | UTF-8 with or without BOM, UTF-16 LE/BE with BOM; `\r\n` files keep `\r\n` (new text converted); permissions kept. Other encodings (e.g. Latin-1) and binaries refused, unchanged | **Pass** |
| Backup and rollback | The old bytes are copied to `CLU 2/Edit Backups` (private to the user; newest 200 kept) before writing; the new file is written to a temporary file and renamed over the old; then read back. A failure leaves the original (or puts it back) and no temporary file. `undo` restores the backup unless the file changed since | **Pass**: simulated disk-full during the write, for a normal file and a hard-linked one |
| A file changed by someone else mid-edit | Compared just before writing; refused if it changed | **Pass** |
| Parallel agents | A lock per file across processes (background agents are separate processes), plus the compare-before-write | **Pass**: 4 agent processes × 5 edits to one file at once, plus each its own file: all 20 edits present, nothing corrupted, no locks or temporary files left; 5 overlapping edits within one process also all applied |
| Discover before editing, verify after | `find_files` → `read_file` → `edit_file`; the result says the new size and asks the agent to read it back | **Unit only**: no live model has used the tools yet |

### Test results

- `test/edittools.test.mjs`: **18 groups of checks, all passed** (run with `npm test` in a temporary home folder).
- Updated expectations in `test/agents.test.mjs` and `test/agentrun.test.mjs` (the maker's tool list now includes the
  two tools; `agentrun` checks it in a real forked agent process): passed.
- Full regression suite (`npm test`, 79 test files): **passed** (exit 0).
- **Untested**: a live model choosing and using these tools; Windows paths (drive letters, `\`) on a real Windows
  machine; files on network drives.

### Performance

`find_files` on this repository (42,782 files, 4-core container): 376 ms to visit 13,284 entries with the default
exclusions (node_modules and the rest skipped), 15 MB more memory, then released; 270 ms to the 500-result limit with
`node_modules` included. The walk stops at 500 results, 50,000 entries, 10 seconds or 32 folders deep, so time and
memory stay bounded. `edit_file` handles files up to 5 MB and reads each file twice (to plan and to compare before
writing). Each tool adds a few hundred tokens to the tool list the model receives in Full mode (Lite mode unchanged).

### Limitations

- `undo` works within the running session (agent or chat) only; older backups stay in `CLU 2/Edit Backups` and can be
  restored by hand.
- Backups are copies of the files edited, kept on this computer; credential files can't be edited, so none are copied.
- Patterns ignore letter case on every system.
- A file with hard links is written in place (a rename would break the link), so that one case isn't atomic; a failure
  there is put back from the backup (tested).

## Performance (4-core CPU, no GPU)

### What CLU 2 sends

A fresh "17 × 3" request in Full mode: about **12,100 tokens** (cl100k count; Qwen counted 12,235–12,354).

| Part | Tokens |
| --- | --- |
| 36 tool definitions | 9,009 (`draw` alone 3,608; drawing tools 3,889; jobs, skills and connections 1,615; memory and reminders 1,143) |
| System prompt | 2,695 |
| The question with the live state | 235 |
| History, tool output, retrieved text | none (a fresh conversation) |

Lite mode (the existing setting for small or local models): **2,069 tokens** (9 tools, 1,345 tokens; system prompt
395), but no drawing or file tools.

### Ollama's own timings (benchmark job and test logs)

| | Load | Prompt reading | Generation | Time to first token |
| --- | --- | --- | --- | --- |
| Short prompt, first call | 5.7 s | 16 tokens in 0.5 s | 64 tokens, **13.8 tokens/s** | 6.2 s |
| Short prompt, warm | 0 | 16 tokens in 0.07 s (229 tokens/s) | **14.1 tokens/s** | 0.07 s |
| ~12k-token prompt (benchmark) | 0 | 11,911 tokens in 795.6 s (**15 tokens/s**) | **1.5 tokens/s** | 795.6 s |
| Full-mode request (test F) | 0 | 12,353 tokens in 517.5 s (23.9 tokens/s) | 235 tokens in 179 s (1.3 tokens/s) | after ~517 s |
| Full-mode request, Instruct model (G) | 0 | 12,235 tokens in 568.6 s (21.5 tokens/s) | 3 tokens in 1.5 s | 574 s |
| Lite-mode request (G) | 0 | 2,069 tokens in 37.5 s (55.2 tokens/s) | 257 tokens in 59.6 s (4.3 tokens/s) | 101.8 s |
| A cached prompt (test B, previous run) | 0 | 136 new tokens in 14.2 s (12,205 reused) | 1,164 tokens in 921 s (1.26 tokens/s) | — |

- Prompt reading, not loading, dominates: CLU 2's Full-mode prompt takes 8.5–13 minutes on this CPU.
- Generation slows from ~14 tokens/s with a short context to ~1.3–1.5 tokens/s at 12k tokens of context.
- The default 4B model generates hundreds to over a thousand hidden reasoning tokens for a one-line answer (235,
  257, 1,164); the Instruct edition generated 3.
- Through FCC adds about 3 s (841 s vs 838 s for the long benchmark prompt).
- Tool execution: 0 ms in the latest run (no tool was reached); 3.3 s for one web search in the previous run's test D.

### Memory

| Process | Peak |
| --- | --- |
| Ollama model runner | **8.0 GB** (`ollama ps`, 100% CPU, context 32,768) |
| Whole system while answering | 9.3–11.0 GB used (of 15.7 GB) |
| CLU 2 sidecar (Node) | 166–374 MB |
| Free Claude Code (Python) | 215–218 MB |

## Windows installer

Latest: `CLU-2-Setup.exe` from `a749009` (watchdog, deadline, hidden reasoning, research changes of `ad4f769`), run
[46752747559](https://github.com/Ashtro10/Archivum-0x01/actions/runs/46752747559), artifact **CLU-2-Setup** (until
2027-03-01), 89.5 MB.

SHA-256: `04fa6f62892e0319d60acc78d48ce428809fb04ac6951c431a0350b127416c80`

Previous: from `dc74333`, run 46737071142, SHA-256 `f63ffcad5a7030b0596e281149f13579e463d128f138d9e6360f012843653724`.
Both passed the same checks below.

All 21 smoke checks passed on Windows Server 2025: silent install; every part in place; Start-menu shortcut; Apps &
features entry; hands and voice helpers start; bundled FCC 6.19.65; first launch starts the sidecar and FCC;
FCC on 127.0.0.1 only; **FCC running with `HTTP_READ_TIMEOUT=600`**; the sidecar connects FCC and picks its model;
a streamed chat and a tool call through FCC (to a stand-in provider, no API key); FCC ends with the app; restart keeps
settings and model; silent uninstall; user data kept. Rust unit tests: 16 passed.

It doesn't include the agent file tools (`edit_file`, `find_files`, commit `bd61c4f` and later): those are tested by `npm test` only, not in an installed build yet. Unsigned, like Roamies' Windows installer: SmartScreen warns.

## Outstanding issues and the smallest fixes proposed

1. **Full mode doesn't finish on a 4-core CPU** (12k-token prompt read at 15–24 tokens/s). Measured options: Lite mode
   (2k tokens, finished in 105 s), the Instruct model (no hidden reasoning, finished in 579 s), faster hardware (see
   `LAPTOP-BENCHMARK.md`), or a cloud model through FCC.
2. **Watchdog**: done in `a749009` (see above). Still untested with a real reasoning model and with a resumed Claude
   sign-in conversation.
3. **Dynamic tool selection** (investigated, not built): a calculation doesn't need the 3,889 tokens of drawing tools
   or 1,615 of jobs and connections; selecting tools per request could save ~6,600 tokens. But the tool list sits in
   front of the conversation in the model's prompt cache (test B reused 12,205 cached tokens), so changing it per
   request would lose that reuse. The gg-ai library only loads tools on demand for Anthropic's API and OpenAI's
   Responses API, not for local models.
4. **Research retrieval**: the `ad4f769` changes pick the right second pages, but on GitHub's runners those reads come
   back empty in ~4 ms (cause unknown; the probe should record the HTTP status) and Lexicanum returns 403. Not
   verified to work. Yearly Everest figures weren't found on any page read.
7. **The small model ignores "don't fill in numbers"** (C-lite invented two sources and a figure). A fix in the app
   could check each number and source in a reply against the retrieved text and flag the ones not found, as the test
   harness already does. Not built.
5. **Search engines often return nothing** from GitHub's servers (A, C, D); only the reference-wiki fallback answered.
   Whether they work from a home connection is untested.
6. The model in D chose a "last day" time filter for historical data; not corrected by CLU 2.
