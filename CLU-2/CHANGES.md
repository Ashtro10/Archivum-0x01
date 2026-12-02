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
