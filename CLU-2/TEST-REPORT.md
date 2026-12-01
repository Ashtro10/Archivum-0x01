# CLU 2 test report

Build tested: commit `907bae8`, GitHub Actions run
[46668808858](https://github.com/Ashtro10/Archivum-0x01/actions/runs/46668808858) (job `142718039034`),
runner image `windows-2025-vs2026` (Windows Server 2025, x64).

Installer: `CLU-2-Setup.exe`, 89.5 MB, artifact **CLU-2-Setup** of that run (kept until 2027-03-01).
SHA-256: `2b285c5fccb4ba98f6e79d1a8fde580903dc2e3c3685da80aac99878f3a2083c`

"Passed" means a check ran and succeeded. "Passed (mock)" means it ran through the real CLU 2 and FCC code, but
against a local stand-in for a provider, because no provider API key was available. "Not tested" means nothing ran it.

## Results by feature

| # | Feature | Result | How it was tested |
| --- | --- | --- | --- |
| 1 | Installation | **Passed** | Silent per-user install (`/S`, exit 0) on the Windows runner: `clu-2.exe` in `%LOCALAPPDATA%\CLU 2`, every part present (Node, voice and hands helpers, sidecar, VC++ runtime, ONNX Runtime, `fcc\python\python.exe`), Start-menu shortcut `CLU 2.lnk`, Apps & features entry "CLU 2" (publisher CLU 2). Not run on Windows 10 or 11 desktops, nor through the installer's interactive pages. |
| 2 | First launch | **Passed** | The installed app started, its sidecar started, and the Windows helpers passed their self-tests from the install folder (hands `--self-test`, voice `--test-ort` and `--perms`). |
| 3 | Free provider configuration | **Partly tested** | Passed: the bundled FCC (6.19.65) starts with the app, answers on `127.0.0.1:8082`, listens on 127.0.0.1 only, the sidecar connects to it, and `local/fcc/claude-sonnet-5-5` is picked as the model. Passed (mock): a provider configured in FCC (a custom OpenAI-style provider). Not tested: a real provider (NVIDIA NIM, OpenRouter…), FCC's Admin page in a browser, the Admin link in the panel. |
| 4 | AI conversation | **Passed (mock)** | Linux: Roamies' own agent layer (gg-agent, as `sidekick.mjs` uses it) → real FCC → mock answered. Windows: a chat request through the FCC the installed app started. Not tested: a conversation typed or spoken in the app's UI, with a real model. |
| 5 | Streaming responses | **Passed (mock)** | Linux: 5 text deltas arrived as separate stream events through the agent layer. Windows: 4 streamed content chunks and `[DONE]` from the app's FCC. |
| 6 | Tool calling | **Passed (mock)** | Linux: the model's tool call reached the agent, the tool ran once, and its result went back to the model (the next request carried it). Windows: the tool call came back through the app's FCC. Not tested: CLU 2's real tools (screen, apps, files) driven by a real model. |
| 7 | Memory persistence | **Partly tested** | Passed: settings, including the picked model, were kept across a restart of the installed app, and the data folder stayed after uninstalling. The sidecar test suite (Windows and Linux) passes its memory, reminder and session storage tests. Not tested in the running app: remembering a fact in one session and recalling it after a restart. |
| 8 | Voice | **Partly tested** | Passed: the voice helper starts and loads ONNX Runtime from the install folder. Not tested: microphone input, speech recognition, the wake word, spoken replies (needs a desktop, a microphone and, for replies, a Fish Audio or Gemini key or VoiceStudio). |
| 9 | Screen awareness | **Not tested** | Needs an interactive desktop and a model that sees images. The hands helper's self-test passed, and the screenshot and pointing logic tests in the sidecar suite pass. |
| 10 | Reminders | **Not tested in the app** | The sidecar suite's reminder, repeat and timer tests pass. A reminder firing in the running app was not tested. |
| 11 | Desktop interactions | **Not tested** | Needs an interactive desktop. The hands helper self-test and the sidecar's safety tests (including new ones for the `~/CLU 2` folder) pass. |
| 12 | Application restart | **Passed** | The app was ended outright (as in a crash). Its FCC process ended with it (0 left, port closed). On the next launch FCC started again and the same model was still picked. Not tested: Quit from the tray menu (the `fcc::stop` path). |
| 13 | Uninstallation | **Passed** | Silent uninstall (exit 0): the app's files and its Apps & features entry are gone. User data in `%USERPROFILE%\CLU 2` is kept, as in Roamies. |

## Other checks

| Check | Result |
| --- | --- |
| Sidecar test suite (`npm test`), Windows runner | Passed (all files, including the Windows-only hands and winopen tests) |
| Sidecar test suite, Linux | Passed |
| Rust tests of the app shell (`cargo test --locked`), Windows | Passed: 16 tests, including `fcc_runs_headless_on_localhost_only` |
| Bundling FCC on Windows (`fetch-fcc.sh`) | Passed: FCC 6.19.65 on CPython 3.14.10, 194 MB before compression |
| FCC ends when its parent process is killed (Linux) | Passed: it exited within 3 s of a `kill -9` on its parent |
| Provider rate limit (HTTP 429) through FCC (Linux, mock) | Passed, slowly. The agent got a clear error ("Provider rate limit reached. Please retry shortly.", status 429), but only after 338 s: FCC retried for about 39 s per request, then the agent library retried FCC. Lowering `PROVIDER_MAX_ATTEMPTS` in FCC's Admin page shortens it. Neither retry policy was changed. |
| No silent fallback to paid providers | By reading the code: backups stay off until the user turns them on, and a local model stays picked while its server is down. Not tested at runtime. |

## Known limits

- Tested on Windows Server 2025 (the GitHub runner), not on Windows 10 or Windows 11 desktops. The installer is
  Tauri's NSIS installer, as Roamies uses for Windows 10 and 11, but that wasn't checked on those systems here.
- The installer is not code-signed, like Roamies' own Windows installer. Windows SmartScreen will warn on first run.
- The in-app update check is off. New versions mean installing a newer `CLU-2-Setup.exe`.
