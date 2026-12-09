# CLU: restoration, functionality and experience audit

Date: 2026-12-08. Working tree on top of `6b28dcf` (latency round 15). **Nothing here is committed or pushed.**

Statuses used in this report:

- **implemented**: the code is written.
- **automated test passed**: a test in this repository checks it, and the test passed here.
- **end-to-end verified**: checked in the real sidecar or the real page in a browser. A stand-in model is used where named.
- **not verified**: not checked.
- **blocked**: needs hardware, an account or a service this machine doesn't have.

UI controls, code that exists, or a clean build are never counted as "works".

## 1. Baseline: what "original" means

There are two codebases in this repository. The brief treats them as one.

| | CLU-2 (this app) | The original CLU |
|---|---|---|
| Where | `CLU-2/` on `main` and this branch | Branch `claude/clu-android-ai-build-5cspi2` (last commit `5748efb`, 2026-12-01, "0.15.3 on Windows and Android") |
| What | A fork of Roamies v0.1.54 (`98c4676`): Tauri shell, Node sidecar, browser JS | Kotlin core shared by an Android app and a PC desktop host: `core/`, `app/`, `desktop/` (Kotlin with a web shell) |
| Rounds | 1–15 of this work | Its own history: M0–M8.5, Stages 1–4, the "CLU Core console" |

Most of the "original features" in the brief exist only in the original CLU:

- diary, working notes, people, timeline, documents and suggestions;
- health and backups;
- hand tracking;
- the persona settings;
- the console UI.

They were **never part of CLU-2**. Nothing was deleted: since the Roamies baseline, the only files removed are the old cloud voice services (Fish Audio, Gemini TTS, VoiceStudio). Those were replaced by Supertonic 3 at your request.

Each of those features is a subsystem in the original: a database schema, routes, screens and tests. Rebuilding them in CLU-2 is a port of the original, not a restoration. Doing it shallowly would be the "simplified substitute" the brief forbids, so they are listed below as **missing** with a plan, not faked.

## 2. Feature restoration matrix

"Orig." is the original CLU branch. "Now" is CLU-2 with this round's changes.

### Memory and knowledge

| Feature | Original implementation | Current implementation | Status | Root cause | Restoration plan | Verification |
|---|---|---|---|---|---|---|
| Memory browsing, search, edit | Orig.: M4 unified memory (five kinds, metadata, consent, consolidation), desktop memory screens (`docs/convergence/M4_MEMORY_KNOWLEDGE.md`) | Memory → What I remember: list, search, Forget, Forget everything; Commitments | **partial** (no edit; one kind) | CLU-2 keeps Roamies' fact list; M4 was never ported | Add Edit to a fact row (small). Porting M4's kinds and consent is a large port | automated test passed (store tests); end-to-end verified (ui-check opens the pages) |
| Working notes | Orig. M4 (commit `a2f71bd`) | none | **missing** | not ported | port with M4 | not verified |
| Diary | Orig. Stage 1: `diary_entries` table, Menu → Diary, "add to my diary", Keep as memory | none (the companions' journal is something else) | **missing** | not ported | port: its own store, never in prompts unless promoted | not verified |
| Tidy-up | Orig.: memory consolidation and maintenance (`MaintenanceScheduler.kt`) | the Tidier specialist (files), a "Tidy Downloads" job; memory consolidation: compaction of conversations | **partial, different** | not ported | port the memory maintenance with M4 | Tidier: end-to-end verified (stand-in model) |
| Learning and its controls | Orig. M4 §5: learning from feedback; inferences wait for approval | Learn Skills switch, skills list (View, Remove), memory pass after conversations | **partial** | no approval queue in CLU-2 | Suggestions (below) adds the approval step | automated test passed (skills, brain) |
| People | Orig.: People view | none (`roamies/people.js` is character art) | **missing** | not ported | port | not verified |
| Timeline | Orig.: Timeline view | only the drawing card type "timeline" | **missing** | not ported | port | not verified |
| Documents | Orig.: Documents view | file tools, no library view | **missing** | not ported | port | not verified |
| Suggestions | Orig.: what CLU infers waits for approval; suggested routines | none: the memory pass saves facts directly | **missing** (behaviour differs) | not ported | port the approval queue; it changes what is saved without asking | not verified |

### Capabilities, health and management

| Feature | Original implementation | Current implementation | Status | Root cause | Restoration plan | Verification |
|---|---|---|---|---|---|---|
| Capabilities | Orig.: Capabilities view, `CapabilityManager.kt`, authoring | Abilities: Skills, Connections (MCP), Routines | **partial** | different design | port the view if wanted | end-to-end verified (ui-check) |
| Health, backup and recovery | Orig.: Memory → Health & backups, verified automatic backups, restore guide, damaged DB never written | JSON stores written with a `.bak` copy; encrypted sync; no health view | **partial** | not ported | port the backup view | automated test passed (store, sync) |
| Agent management | Orig.: tasks with plans, approval cards, permissions, activity record | agent cards (state, step, ask), `tell_agent`, `stop_agent`, `answer_agent`, history index, scheduled jobs | **working** (no plan or approval cards) | different design | — | **the five specialists end-to-end verified, §4** |
| Activity status bar | Orig.: status pill showing model state and engine | panel status light and text; Home's recent activity | **partial** | — | — | end-to-end verified (FCC waiting text, §3) |
| General settings | — | General page | **working** | — | — | ui-check |

### Personality, voice and devices

| Feature | Original implementation | Current implementation | Status | Root cause | Restoration plan | Verification |
|---|---|---|---|---|---|---|
| Personality settings | Orig.: `persona.*` (formality, humour, sarcasm, directness, custom instructions, quiet hours), `SETTINGS_REGISTER.md` | a fixed style per character (CLU, MALVEX, ISHA) | **missing** | not ported | port into the prompt builder (`stablePrompt`) | not verified |
| Hand tracking | Orig.: MediaPipe camera gestures (`f8317f9`, `desktop/.../shell/hands.js`) | none | **missing** | not ported | port: a 17.6 MB model download with consent, camera only while open | blocked here (no camera) |
| Wake words | Orig.: list of words, keyword spotter, clap | one wake word with a custom name (macOS; Windows and Linux with the voice model) | **partial** | — | — | automated test passed (wakename); blocked here (no microphone) |
| Voice | Orig.: Piper, Kokoro and others | Supertonic 3 on this computer | **working** | — | — | automated test passed (supertonic, speaker); playback not verified here |
| Device and app control | Orig.: PC browser tools | hands helpers (macOS Swift, Windows Rust, Hyprland script) | implemented | — | — | automated test passed (hands-win logic); blocked here (no desktop) |

### Tools, services and permissions

| Feature | Original implementation | Current implementation | Status | Root cause | Restoration plan | Verification |
|---|---|---|---|---|---|---|
| Tool management | Orig.: Agents → tools with switches | tool deferral, MCP connection switches | **working** | — | — | automated test passed |
| Internet | Orig.: search providers | web_search and research with evidence checks | **working** | — | — | real-model end-to-end in earlier rounds; not re-run (network) |
| External services | — | MCP connections | implemented | — | — | automated test passed; end-to-end blocked (accounts) |
| Provider selection | — | Model page, FCC, Ollama, LM Studio, other servers | **working**, free-provider bug fixed (§3) | — | — | end-to-end verified (bundled FCC, stand-in provider) |
| Proactive behaviours | Orig.: evening summary, notification and call announcements | morning briefing, focus, private talks, hand-off on its own | **partial** | not ported (Android-specific parts) | — | automated test passed |
| Permissions | Orig.: folders, approvals, standing permissions | Allow File Edits & Commands, `safety.mjs`, agents ask | **working** | — | — | automated test passed (safety: every rule) |

## 3. Stage B: the critical fixes

### B1. The avatar: formation, disassembly, reliability

**Root cause of the square**

- The desktop canvas covers only the union of what is drawn (`core.js place()`).
- The kit reserved about 1.4 × the head's radius (`10-dither.js`).
- The WebGL head drew into a square canvas around the face.

So every fragment was clipped to a square.

**The fix**

- While the head is forming or breaking apart, the kit reserves the whole screen (`clu-avatar.js` `spreading()`).
- The renderer draws across the whole canvas, using the uniforms `uView` (where the face sits) and `uWide`.
- Each fragment starts just past one of the four screen edges and flies to the face.
- Breaking apart sends fragments evenly in all directions, mirrored left and right, past the edges. They used to pour mostly downward: the face's points lie mostly below its centre.
- Fragments fade late, so they reach the edges.
- About a second after forming, the canvas returns to its usual size.

**Also fixed**

- An earlier edit had put `gl.uniform1f(u.uStill, …)` inside a comment, so reduced motion still animated. Fixed.
- A variable I added shadowed the in-flight glow; renamed.
- **Lost WebGL context:** the head gets a new renderer, keeps its animation and doesn't form again.
- **No WebGL2:** the still 2D drawing shows from the first frame.

**Status:** implemented, automated test passed, end-to-end verified in Chromium:

- `e2e/ui-check.cjs` checks:
  - the whole-screen canvas while breaking apart, with fragments reaching both sides;
  - lit pixels near the edges while forming;
  - a small canvas once formed;
  - after `WEBGL_lose_context`: a new renderer, with the head still on screen.
- Not checked in Chromium: the no-WebGL case (checked separately, with WebGL switched off).

Screenshots are in `docs/restoration/`:

- `avatar-form-and-break.png`: rest, breaking 150/450/900 ms, gone, then forming 200 ms to 4 s;
- `avatar-forming-200ms.png`;
- `avatar-breaking-450ms.png`;
- `avatar-no-webgl-fallback.png`.

**Not verified:** on the laptop's GPU and inside the installed Tauri window (headless Chromium uses SwiftShader). FPS wasn't measured this round.

### B2. A free cloud provider loads forever, then cancels

**Root cause**

- Free Claude Code, bundled and started with its defaults, lets **2 requests at a time** through to a provider, and **1 new one every 2 s**.
- A request beyond that waits inside FCC with **nothing at all sent back**, not even headers.
- CLU sent its own background requests through FCC alongside the chat: the memory pass, compaction, background agents.
- The user's next question then sat silent until the 2-minute watchdog cancelled it.

Measured with the bundled FCC (`src-tauri/fcc`) and a stand-in provider answering in 15 s. Five requests at once got their first byte at 15, 17, 30, 32 and 45 s.

**The fix** (`sidekick.mjs`)

- Requests to a model through FCC now take turns in the same slot that models on this computer use (`localslot.mjs`):
  - the chat goes first;
  - housekeeping waits for a quiet spell;
  - background agents give way.
- If FCC hasn't started answering after 20 s, the panel says "Waiting for Free Claude Code (provider) to answer".
- At the limit, the message says why: "…didn't start answering in 2 minutes: the free provider is busy or limiting requests…", and suggests asking again or picking another model.
- No silent provider switch: backups still apply only if you turned them on.
- FCC's own limits are unchanged. They protect the free tiers.

**Status:** implemented, automated test passed (full suite), end-to-end verified with the real sidecar, the bundled FCC and a stand-in provider (`e2e/run.mjs` FC1/FC2):

- **Before:** the memory pass and the next question went to FCC together.
- **After:** the question goes alone.
- **A provider that never answers:** the waiting text at 20 s, then the specific message.

**Not verified:** a real free provider (needs your key).

### B3. Transcripts of CLU's talks with ISHA and MALVEX

**Before**

- Each private talk was kept only in that companion's journal: its lines and a one-line summary together.
- The lines had no times.
- The journal was capped at 30 talks.
- The panel showed only the last four summaries.

**Now** (`companions.mjs` `createTranscripts`)

- Every talk is kept word for word in `CLU 2/Data/Companions/clu-isha.jsonl` and `clu-malvex.jsonl`: who said each line, and when, in order. Nothing caps them.
- A talk cut short when you come back is kept too, marked as cut short.
- The journal keeps only the summary and a link to the transcript.
- Old journal talks are moved over once, with no times, since none were kept.

**In the panel** (Memory → Companions → Their talks with CLU)

- filter by ISHA or MALVEX;
- search every line and summary;
- newest first, a page at a time;
- read a talk line by line, with its summary shown apart;
- delete a talk.

**Privacy**

- Only the panel reads transcripts. No prompt, memory pass or companion turn does.
- A static test checks that the only transcript calls are adding, listing, reading one talk and deleting.
- Companions get only their journal summaries.
- MALVEX gets nothing of CLU's memory.
- ISHA's sharing filter is unchanged.
- Companions still have no tools; that check is unchanged and passes.

**Status:** implemented, automated test passed (`companions.test` 3b and 3c), end-to-end verified:

- **Real sidecar** (stand-in model, test-only `CLU2_PRIVATE_CHAT_MS`): both talks happened, both files were written with times per line, the journal is linked, and the panel listed and opened them.
- **Panel in Chromium** (`ui-check`): listed, searched, opened, Back, with focus kept.

A bug found by the test and fixed: the first talk of a session was counted twice.

Screenshots: `companion-transcript.png`, `companion-talks-list.png`.

## 4. Stage C: capabilities

**The five specialists**

The real sidecar ran with subagents on, every specialist on a scripted stand-in model, asked for each by name. Each one:

- started via `send_agent`;
- ran in its own process and folder;
- wrote `files/<role>-result.md`;
- called `finish`;
- ended `done` with its outcome in `.agent.json` and a line in the history index.

Scout, Builder, Writer and Reviewer are in one run, Tidier in another.

An agent that wrote its file but never called `finish` ended **failed: "Ended without a result"**. It doesn't claim completion without a result.

**Status:** end-to-end verified (stand-in model; it checks the plumbing, not a model's judgement). The driver is in the scratchpad, not the repository.

**The other capabilities**

| Capability | Status |
|---|---|
| Commands, coding, file editing | automated test passed (toolguard, edittools, safety). The K tests in `e2e/run.mjs` exist and were last run on CI in earlier rounds; not re-run here |
| Drawing | automated test passed (draw) |
| Research | automated test passed (research, evidence, factcheck); real-model runs in earlier rounds |
| Computer use | blocked: no desktop session here |
| Hermes | unchanged, additive; automated test passed (hermes) |

## 5. Branding: "CLU 2" → "CLU"

**Renamed:** text people see.

- window titles, tray and menus;
- panel, setup guide and About;
- messages, diagnostics and error details;
- model prompts;
- README and VOICE;
- the Windows helper's two messages;
- installer description and copyright.

**Kept**, because renaming would orphan existing data or installs:

- the `CLU 2` data folder (`~/CLU 2`, `%LOCALAPPDATA%\CLU 2`);
- the Windows start-at-login registry value;
- the keyring label;
- the safety rules' paths.

**Renamed at your request:** `productName` and `publisher` in `tauri.conf.json` are now "CLU". The app installs as "CLU" (`%LOCALAPPDATA%\CLU`, Start menu "CLU", Apps & Features "CLU"; `CLU.app` on macOS). An existing "CLU 2" install is not upgraded in place: it stays beside the new one until uninstalled. Settings and memory carry over, because the data folder is unchanged. The Windows workflow's install checks look for the new name.

Code comments still say "CLU 2:", as markers.

Tests that checked the old wording were updated; paths were left as they are.

## 6. Stage D/E: interface

- No EDX reference exists in either codebase. "edx" appears only inside binary screenshots.
- The original's console design (`docs/CORE_UI.md` on the original branch: cyan line-work, one chamfer, hexagons only with meaning) is the documented reference.
- CLU-2's Tron redesign (round 4) is unchanged this round. The panels don't yet assemble from lines and fragments.

**Status:** not done; unverified against EDX.

## 7. Tests run here

| Test | Result |
|---|---|
| `npm test` (sidecar, every suite) | passed, exit 0 |
| `node e2e/ui-check.cjs` | passed: panel, setup guide, ask bar, avatar formation and context loss, companion transcripts |
| `cargo test` in `hands-win` | passed |
| `e2e/run.mjs` FC1/FC2 (bundled FCC, stand-in provider) | passed, before and after compared |
| Five-specialist run (stand-in) | passed |
| Private-talk transcripts (real sidecar, stand-in) | passed |
| Main Tauri crate | not built here: string changes only; CI builds it |

## 8. Latency

The chat path for models on this computer is unchanged this round. It already used the slot. Only requests through FCC now take turns.

Not re-measured on the laptop. No GPU or NPU claim is made.

## 9. Limitations and what is left

1. **The original CLU's features listed as missing in §2.** Each is a port of a subsystem from the Kotlin codebase. Tell me which matter most and I'll port them one at a time, with tests.
2. **Uninstall the old "CLU 2" install** once the new one is in (§5).
3. **Panel assembly animations** (§6).
4. **Real-hardware checks:** the avatar on the laptop GPU, voice, wake word, computer use and hands.
5. **A real free provider through FCC.**
