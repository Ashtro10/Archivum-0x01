# CLU 2: changes from Roamies v0.1.54

Baseline: the unmodified Roamies v0.1.54 tree, committed as the first commit that adds `CLU-2/`
(`git diff <baseline> -- CLU-2` shows everything below). Only three kinds of change were made:
the AI provider, the name, and the Windows installer build.

## 1. AI provider: Free Claude Code (FCC)

| File | Change |
| --- | --- |
| `showcase/tauri/fetch-fcc.sh` (new) | Bundles FCC v6.19.65 (pinned commit) on CPython 3.14.10 into `src-tauri/fcc/`, from FCC's own `uv.lock`. |
| `showcase/tauri/build.sh` | Runs `fetch-fcc.sh` (2 lines). |
| `showcase/tauri/src-tauri/src/fcc.rs` (new) | Starts the bundled FCC on launch (`127.0.0.1:8082`, no browser), uses an FCC already running on that port instead of starting a second one, restarts it if it stops (3 times in 5 min at most), stops it on quit, and makes it exit when the app's process is gone (even after a crash). Unit test included. |
| `showcase/tauri/src-tauri/src/main.rs` | `mod fcc`; `fcc::start` before the sidecar; `fcc::stop` on exit. |
| `showcase/tauri/src-tauri/tauri.conf.json` | Bundles `fcc/` as a resource. |
| `showcase/tauri/sidecar/local.mjs` | FCC as a third built-in local server (beside Ollama and LM Studio), using Roamies' existing OpenAI-compatible server support; its notes point at FCC's Admin page. |
| `showcase/tauri/sidecar/sidekick.mjs` | Connects FCC on launch (retrying while it starts); FCC's `claude-sonnet-5-5` shortcut becomes the default model when none is set; a Disconnect on its row sticks across launches. |
| `showcase/panel/panel.js` | An **Admin** link on FCC's row in Model → Accounts. |
| `showcase/onboarding/*` | The setup guide's AI step says CLU 2 talks through FCC. |
| `showcase/tauri/sidecar/about.mjs` | The in-app manual mentions FCC. |
| `showcase/tauri/sidecar/test/local.test.mjs` | Built-in list now starts with FCC; new FCC test cases. |
| `.gitignore` | Ignores `src-tauri/fcc/`. |

Not changed: the provider architecture (gg-core/gg-ai), streaming, tool calling, context handling, and the other
providers. Claude, ChatGPT and API-key sign-ins still work if someone chooses them; nothing switches to them by
itself. The backup models setting stays off until the user turns it on and picks the backups.

## 2. Name: CLU 2

| Area | Files | Change |
| --- | --- | --- |
| App metadata | `tauri.conf.json`, `Cargo.toml`, `sidecar/package.json` | Product name `CLU 2`, executable `clu-2.exe`, identifier `com.clu2.desktop`, publisher, description, copyright. |
| Windows | `main.rs`, `sidecar.rs`, `voice.rs`, `hands-win/src/act.rs`, `hands-win/src/select.rs` | Window titles, tray tooltip and menu, error texts, Open-at-Login registry value `CLU 2`. |
| Pages | `panel/index.html`, `panel/panel.js`, `onboarding/index.html`, `onboarding/onboarding.js`, `desktop.html` | Titles and labels. The About page shows CLU 2's creator, Ashtro (`panel/creator.js`), and links to CLU 2's source. |
| What it says | `sidekick.mjs`, `about.mjs`, `lite.mjs`, `agents.mjs`, `agentrun.mjs`, `tools.mjs`, `claudecode.mjs`, `errors.mjs`, `diagnostics.mjs`, `sync.mjs`, `secrets.mjs`, `cardimage.mjs` | "Roamies" → "CLU 2" in user-facing and model-facing text; it describes itself as made by Ashtro. Diagnostics no longer point to Roamies' issue tracker. |
| Looks | `sidekick.mjs`, `roamies/host.js`, `roamies/notch.js`, `onboarding.js` | The JARVIS look is named **CLU**; the Roamie look is named **Classic** (ids unchanged, so saved settings still work). |
| Data folder | `datadir.mjs`, `main.rs` (logs), `voicemodel.mjs`, `safety.mjs` | `~/CLU 2` instead of `~/Roamies`, so CLU 2 never shares memory or settings with a Roamies install. The safety rules protect both folders. |
| Icon | `src-tauri/icons/*`, `icons/source/make-icons.py` (new) | New icon in the same style (teal LED dots on a dark tile) reading "CLU 2" instead of the Roamie face. |
| macOS helpers | `hands/main.swift`, `shared/shot.swift` | The bundle id they use to recognise the app's own windows (macOS isn't built for this fork; kept consistent). |
| Updates | `main.rs`, `tauri.conf.json` | The update check is off (`UPDATE_FEED = false`) and no update bundles are made: Roamies' feed would install Roamies over CLU 2. |
| Tests | `sidecar/test/*.test.mjs` | Expected texts and paths follow the rename; new safety cases for `~/CLU 2`. |
| Docs | `UPSTREAM.md`, `BUILD.md`, `CHANGES.md`, `TEST-REPORT.md` (new), `README.md`, `THIRD_PARTY_NOTICES.md` | Attribution, build steps, this list, tests, FCC's license. |

Left as they are, on purpose:

- **The wake phrase "Hey Roamies"**. The voice helpers recognise it with a hand-tuned rule (`voice-win/src/wake.rs`,
  `voice/main.swift`), and "CLU" is shorter than the 4-letter minimum for a wake name. Changing it would change the
  voice functionality, so the texts that tell users what to say still say "Hey Roamies". Users can set their own
  wake name (4+ letters) in Listening → Wake Word Name.
- Internal identifiers: helper names (`roamies-node`, `roamies-voice`, `roamies-hands`), `ROAMIES_*` environment
  variables, the `roamies` crate and folder names, CSS font aliases, the sync folder name, user agents, the Linux/macOS
  keychain service name.
- macOS- and Linux-only code (Swift helpers, `linux.rs`, the Linux hands script) and Roamies' own CI workflows
  under `CLU-2/.github/` (inactive in this repository).
- `LICENSE` (AGPL-3.0) and the provenance notice in `UPSTREAM.md`. The creator is Ashtro: About page, by-line, prompts,
  installer metadata and docs (see the TEST-REPORT section on the creator identity).

## 3. Windows installer

| File | Change |
| --- | --- |
| `.github/workflows/clu2-windows.yml` (repository root, new) | Builds `CLU-2-Setup.exe` on `windows-latest`, writes its SHA-256, uploads both, then installs and smoke-tests it. |

## 4. Agent file tools: `edit_file` and `find_files`

| File | Change |
| --- | --- |
| `showcase/tauri/sidecar/filetools.mjs` (new) | The bounded file walk and glob matching for `find_files`; edit planning (exact, unique target), encoding detection, the backed-up atomic write and the per-file lock for `edit_file`. |
| `showcase/tauri/sidecar/tools.mjs` | The two tool definitions, routed through `safety.mjs`; `write_file` and `search_files` descriptions point to them. |
| `showcase/tauri/sidecar/safety.mjs` | `checkFind` (`checkRead` plus the workspace rule); `edit_file` arguments logged as lengths only. |
| `showcase/tauri/sidecar/agents.mjs` | `find_files` for every agent type; `edit_file` for makers only (Builder, Writer). |
| `showcase/tauri/sidecar/sidekick.mjs`, `route.mjs` | The companion's "editing" / "finding" labels; `edit_file` counts as code work for routing. |
| `showcase/tauri/sidecar/test/edittools.test.mjs` (new) | Edits, targets, discovery, exclusions, traversal, symlinks, credentials, unauthorized writes, rollback, parallel agents. |

See `TEST-REPORT.md`, "Agent file tools".

## 5. Validation round: fixes found by testing

| File | Change |
| --- | --- |
| `showcase/tauri/sidecar/safety.mjs` | Windows names checked as Windows opens them (trailing dots and spaces dropped, any letter case, alternate data streams refused, `\\?\` and UNC forms kept as Windows paths); "inside home / the agent's folder / the workspace" judged where a path really leads (8.3 short names, letter case); Windows paths not resolved on macOS or Linux. Tests in `test/safety.test.mjs`. |
| `showcase/tauri/sidecar/filetools.mjs`, `tools.mjs` | `edit_file` refuses hard-linked files; `find_files` enters a folder only if it resolves inside the search; a lock or temporary file left by a killed edit is cleared at once. |
| `showcase/tauri/sidecar/research.mjs`, `tools.mjs` | Wikimedia pages (research's reads and the model's own `web_fetch`) through the MediaWiki API with an identifying User-Agent, one at a time, honouring Retry-After once: Wikimedia answered `web_fetch` with HTTP 429. |
| `showcase/tauri/sidecar/evidence.mjs` (new), `sidekick.mjs` | The evidence rule: cited sites and figures checked against what was retrieved; what isn't backed is named under the reply. |
| `showcase/tauri/sidecar/e2e/*`, `.github/workflows/*` | Real-model file-tool, refusal and watchdog tests; research probe diagnostics; the Windows job drives the installed sidecar; Windows-only security tests (`test/edittools-win.test.mjs`). |

See `TEST-REPORT.md`, "Validation round".

## 6. One local voice: Supertonic 3 (commit `e975c24`)

| File | Change |
| --- | --- |
| `showcase/tauri/sidecar/supertonic.mjs` (new) | The pinned model (Hugging Face revision, 17 files with sizes and SHA-256), its folder (check, install with resume, repair), the ten voices, 32 language codes, speed and quality limits, and the engine handle (one worker, one model load). |
| `showcase/tauri/sidecar/supertonic-worker.mjs`, `supertonic/engine.mjs` (new) | ONNX Runtime (CPU) in a worker thread: loads once, makes one sentence at a time in order, cancels between denoising steps. The engine is a port of the archived upstream MIT example (licence beside it). |
| `showcase/tauri/sidecar/speaker.mjs` | Rewritten for Supertonic: whole sentences in order, a pause after each by how it ends, no overlap between replies, no fallback. |
| `showcase/tauri/sidecar/sidekick.mjs` | Voice settings (voice, language, speed, quality, folder), install/repair/cancel/check, preview, old voice keys and settings removed (once) from saved settings and the keychain. |
| `showcase/panel/*`, `showcase/onboarding/*` | Speaking page and the setup guide's voice step: model status with Install/Repair and progress, the voice grid with ▶ preview, language, speed and quality; the old services' rows, keys and recordings removed. |
| `showcase/tauri/sidecar/fish.mjs`, `gemini.mjs`, `voicestudio.mjs`, `msgpack.mjs`, `beats/` (removed) | Fish Audio, Gemini TTS and VoiceStudio, and Fish's recorded beats (20 MB). |
| `showcase/tauri/sidecar/bundle.sh`, `package.json` | `onnxruntime-node` 1.31.1, shipped beside the sidecar and pruned to the target platform. |
| `.github/workflows/clu2-windows.yml` | Installs the model on the Windows runner, runs the real-model test, and checks the installed app's own voice worker. |

Not changed: speech recognition (listening, microphone, wake word), volume, model providers and routing. See
`VOICE.md`.

## 7. Grid-world redesign (commit `c24d427`)

| File | Change |
| --- | --- |
| `showcase/onboarding/onboarding.css` | The shared look: Oxanium and Exo 2 in place of the Doto dot-matrix font (Martian Mono kept for code and commands), a black/navy/cyan/turquoise palette, chamfered glass plates with 1 px lit outlines in place of stepped pixel frames, a grid floor, smooth motion in place of stepped. |
| `showcase/panel/panel.css` | The panel's frame and motion: a scan line when it opens, rows that wipe in with a short flicker, a light running along the header's edge; all off with reduced motion. |
| `showcase/roamies/10-dither.js` | The companions: LED dots and ordered dither become horizontal scan lines and clean shade bands, drawn smoothed under the existing glow. Sprites, sizes and moves unchanged. |
| `showcase/roamies/ask-bar.js` | The ask bar glitches in (jumps, splits, flickers) for 320 ms, then holds still; it takes typing from the first moment. |
| `showcase/roamies/*.js`, `desktop.html` | The overlay's cards, capsule and tickets in the same palette, chamfered shapes and fonts. |
| `showcase/onboarding/fonts/` | Oxanium and Exo 2 (SIL OFL 1.1, licences beside them); Doto removed. |
| `showcase/tauri/sidecar/e2e/ui-check.cjs`, `voice-settings.mjs` (new) | Browser check of every page, the fonts, the voice picker, sizes, reduced motion and the ask bar; real-sidecar check of the voice settings and that they survive a restart. |

Not changed: layout, page structure, navigation, features and workflows (the panel's boxes measure the same before
and after; text reflows with the new fonts). See `TEST-REPORT.md`.

## 8. CLU 2.0: latency, Hermes, three characters, CLU's face

Details, measurements and screenshots: `REPORT-CLU-2.0.md` (audit and baseline: `AUDIT-PHASE-A-B.md`).

| Area | Files | Change |
| --- | --- | --- |
| Conversation Mode | `sidecar/convo.mjs` (new), `sidekick.mjs`, `local.mjs` | Plain chat goes out with a short, tool-free prompt (about 450 tokens instead of 11,300); anything that needs tools hands off to the full agent (`[[THINK]]`). Recall of earlier turns without a model call; the local chat model kept loaded; first-text time and mode in the request log. |
| Hermes Agent (optional, off by default) | `sidecar/hermes.mjs`, `hermesrun.mjs`, `hermesbridge.mjs` (new), `agents.mjs` | Background agents can run on Hermes when it's installed and switched on. Hermes gets only CLU's file tools over MCP, through `safety.mjs`; Hermes's memory, terminal, code and web tools are off; the key is passed only by environment variable. |
| Characters | `sidecar/companions.mjs` (new), `sidekick.mjs`, `store.mjs`, `roamies/*`, `panel/*`, `onboarding/*` | CLU, MALVEX (Ultren's art) and ISHA (Sarah's art). MALVEX and ISHA only talk: no tools, and every tool refuses while they're active. Each has its own sessions and memory; ISHA hears about the user only from CLU's careful notes (listed and deletable); CLU talks with one of them privately while the user is away. |
| CLU's face | `tools/clu-head-from-reference.py`, `roamies/clu-head-data.js`, `roamies/clu-avatar.js` (new), `roamies/10-dither.js`, `onboarding/onboarding.js` | A symmetric mask of armour plates in particles (WebGL2), lit, with procedural eye apertures; the chart's 20 expressions move the plates and reshape the eyes; it assembles by region and breaks apart outward; the grin only as the scare. The kit leaves the head's entrance and exit to it. References in `CLU-2/art/` (repository only); screenshots in `CLU-2/docs/avatar/`. |
| Tests | `sidecar/test/convo`, `hermes`, `companions` (new), `looks`, `prompt`, `factcheck`; `e2e/latency.mjs` (new), `e2e/run.mjs`, `e2e/mocks/mock_openai.py` | Unit tests for each part; end-to-end latency (LAT01-LAT11), Conversation Mode (CM1-CM4) and character permissions (P1-P4). |
