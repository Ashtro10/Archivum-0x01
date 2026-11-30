# CLU — handoff audit (for the next build session)

_Written 2026-11-30 at the end of a long build session. Read this first, then the documents it points to._

## 1. What CLU is

CLU is a private, local AI companion. Everything runs on the owner's own devices: a local language model (llama.cpp),
long-term memory in SQLite, web research, voice (speech in/out), reminders, a calendar, documents and a diary.

| Part | Where | Notes |
|---|---|---|
| Core (shared logic) | `core/` (Kotlin/JVM) | agent, memory, search, LLM service, tools, API routes, settings |
| **Windows PC app — the current focus** | `desktop/` | `HostMain.kt` (version constant `Host.VERSION`), local HTTP API (`ApiServer.kt`), resource governor, backups, voice service |
| Android app | `app/` | version in `gradle.properties` (`clu.versionName`); **out of scope for now** (see §6) |
| UI ("shell") | `desktop/src/main/resources/shell/` | `core.js` / `core.css` = the 16:10 console (MAIN / CHAT / MEMORY / RESEARCH / FILES / TOOLS); the same files run in the Android WebView |
| Native engines | `native/` | llama.cpp JNI (`clu_llama`), whisper, voice (sherpa-onnx, LiveKit) |
| Windows installer | `installer/` (`clu.nsi`, `clu_launcher.c`) + `scripts/build_installer.sh` | NSIS installer and a portable zip |
| Shared behaviour contract | `contract/agent_contract.json` | conversations the agent must handle; checked by `AgentContractTest` |

## 2. Rules the owner set (keep following them)

* Develop on branch **`claude/clu-android-ai-build-5cspi2`** of `Ashtro10/Archivum-0x01`; push only there; never force-push.
* Commit trailer on every commit:
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: <the session URL>
  ```
  No model identifiers in commits or code.
* Never commit secrets, keys, databases, models or private exports. Keep the owner's personal details out of the repo and out of requests to outside services.
* Don't purchase anything or take irreversible external actions.
* Be honest: **don't claim something is fixed because it compiles or passes scripted tests.** Say what was verified and how; say plainly what wasn't. The owner explicitly asked for this: "Do not claim a fix is complete without testing it with the actual configured model on Windows."
* Don't weaken or disable tests. When an intended behaviour change makes an old expectation wrong, change it and say so in the report.
* Don't redesign the original CLU UI or remove capabilities unless asked. "Do not add new features or change the UI" applied to the last diagnostic round.
* Android: never silently generate a new release key; never publish an APK signed with a different key as an update.

## 3. The owner's setup

* **Windows laptop**: Ryzen AI 7 350, 32 GB RAM, Radeon 860M iGPU. CLU data in `%LOCALAPPDATA%\CLU` (`clu.db`, `backups\`, `logs\launcher.log`).
* **Tablet**: Xiaomi Pad 6 (Android).
* **Smart App Control blocks the installer**: it is not code-signed. Options were explained: turn SAC off (may be permanent), or buy signing (e.g. Microsoft Trusted Signing). The owner decides; nothing was bought.
* **Delivering builds**: the 414 MB installer is too big for one chat download. What worked: `split -b 200m` into `.001`/`.002` + a `PARTS.sha256`, sent with SendUserFile from the scratchpad. The owner joins them with:
  ```
  copy /b CLU-Setup-X.exe.001 + CLU-Setup-X.exe.002 CLU-Setup-X.exe
  ```
  Google Drive uploads from the session are limited to 10 MB per file (4.2 MB per connector call), so they don't work for installers.

## 4. Current state (PC 0.15.2, commit `3691fee`)

| Version | What it did | Verified how |
|---|---|---|
| 0.14.0 (`e74b74d`) | Persistent memory, conversation history controls, 40 000-token context (memory-fitted), console redesign | scripted tests; installer built |
| 0.15.0 (`6e3bbfa`) | Diagnostic-driven repair. Questions skip the model planner (it cost 1–3 calls/turn). Word problems are solved by code (`WordMath`). Lists of named things are researched. Clarifications ("From Warhammer 40K.") re-ask the previous question. Numbered lists no longer fail grounding. Official GitHub release lookup (`ReleaseLookup`). Exact formats (`FormatRule`). `GenerationMeter`. The 15-check conversation diagnostic suite (Tools → Conversation checks, `/v1/diagnostics/conversation`). | scripted model on the PC path (grammar engine); real llama.cpp with a tiny test model for call/token counts |
| 0.15.1 (`f015bcc`) | From the owner's real run of 0.15.0. Enumerations are grounded per name (the Primarch list had been replaced by a one-line quote). An earlier search no longer hijacks later questions. "Which ones betrayed?" / "What about the loyalists?" are researched with the prior subject. Typed names are never asked for again. Failed searches say what was tried. Dropped connections are retried once. Preference questions no longer route to the weather. More "remember" phrasings. Stage-by-stage timings on every reply (`TurnTimeline`). Empty replies record why. | scripted model + `DiagnosticFollowUpTest` |
| **0.15.2** (`3691fee`) | CLU refused to start after updating: "database did not pass its integrity check (SQLITE_CANTOPEN)". Cause, reproduced: a read-only open of a WAL database fails when `-wal` exists and `-shm` can't be opened (a CLU still closing). Fixes: `--quit` waits for exit; the start-up check retries, then checks a copy; "in use" is not "damaged" (exit code 4, no backup suggested). | reproduced on Linux with the same sqlite-jdbc; `MemoryReliabilityTest` |

**Not verified anywhere yet:** behaviour with the owner's real model on Windows, live web search, and the 0.15.1/0.15.2 installers on Windows. The owner hasn't sent a diagnostic report from 0.15.1 or 0.15.2.

Full write-ups:
* `docs/mission/DIAGNOSTIC_REPAIR.md`: 0.15.0 / 0.15.1 / 0.15.2 root causes, fixes, latency analysis.
* `docs/mission/ENGINEERING_REPORT.md`: Phases 4–5.

## 5. Owner-reported results so far (0.15.0 run, before the 0.15.1 fixes)

1. Primarch list unusable → fixed in 0.15.1 (grounding).
2. Follow-up network error → retry added; exact error unknown.
3. Follow-up continuity → fixed in 0.15.1.
4. RAM arithmetic 9.75 GB → **worked**.
5. Ollama asked to repeat a clear name; a later attempt returned v0.40.19 → fixed in 0.15.1.
6. Memory across conversations: the new-chat question timed out → routing fixed; latency is open.
7. Four-point format → **worked**.
8. One unrelated answer (the hijack) and one empty output → fixed / explained in 0.15.1.

Timings the owner reported: "model" 22–806 ms but 55–110 s total. The "model" figure was only model selection. The time goes to search (each source up to 15 s, up to 3 queries), CPU prefill of 2–4k-token prompts, and generation.

**The installer ships no GPU engine** (the Vulkan build is optional, never built or tested), so the Radeon iGPU is unused. 0.15.1 records `stage_*` timings per reply to confirm this on the PC.

## 6. Open items / next steps (suggested order)

1. **Get the owner's diagnostic report from 0.15.2.**
   * Steps: install, Tools → Conversation checks → Run checks → Copy report.
   * Also the restart check: restart CLU, then in a new chat ask "What is my diagnostic test preference?".
   * Fix failures from that evidence. Each report turn includes stage timings, tools, route and errors.
2. **Latency**:
   * The likely big win is a GPU (Vulkan) build of llama.cpp for the Radeon 860M: `scripts/build_windows_native.sh --vulkan` (needs `glslc libvulkan-dev spirv-headers`). Untested on a GPU.
   * Also: search time budget, prompt size after search, avoiding extra generations (grounding repair, continuations).
   * Measure with the stage timings before claiming anything.
3. **Code signing** (owner's decision; costs money): needed for Smart App Control.
4. **Android**: out of focus.
   * The owner does **not** have the original release key, so APK updates can't install over the existing app. Data would need export/uninstall/reinstall.
   * The owner previously asked for a new permanent key; it was not generated. Confirm with the owner before doing anything (see `docs/SIGNING_AND_BACKUP.md`).
5. **Abandoned by the owner**: the ChatGPT-history importer and the "learn from ChatGPT in the browser" automation. Don't resume unless asked.
6. **Known test flakiness** (not caused by recent changes; both pass alone):
   * `TabletShellTest` / `RemoteApiTest`: port 47822 collision in a full desktop run.
   * `SpeechEnginesTest`: wake-word recognition with synthesized speech, intermittent.

## 7. Building and testing

```bash
./gradlew :core:test                                   # 825 tests, 20 skipped (opt-in benches) — all pass at 3691fee
./gradlew :desktop:test -Dclu.shellUi=$(which node)    # 147 tests incl. the UI script tests — all pass at 3691fee
./gradlew :core:test --tests 'ai.clu.core.PipelineCostBench' -Dclu.pipelineBench=out.jsonl   # model calls/tokens per turn on real llama.cpp (tiny model)
bash scripts/build_installer.sh                        # -> dist/installer/CLU-Setup-<ver>.exe + portable zip + SHA256SUMS.txt
```

Installer prerequisites (fresh container):
* `scripts/build_native.sh host` (tests) and `scripts/build_windows_native.sh` (mingw `clu_llama.dll`).
* `scripts/build_voice_native.sh` and `scripts/prepare_voice_models.sh` (voice models cached in `CLU_VOICE_CACHE`; earlier downloaded from the k2-fsa GitHub releases).
* NSIS (`makensis`), the mingw toolchain, and the jdk4py runtime.
* `dist/installer/` is git-ignored except `SHA256SUMS.txt`. Update it with each release.

Test notes:
* Bump `Host.VERSION` for each PC release.
* **Test the PC path**: `ScriptedEngine(grammar = true)` behaves like llama.cpp (planner, grammars). `ScriptedEngine()` without grammar skips the planner and once hid real PC bugs.
* Useful test files: `DiagnosticRepairTest`, `DiagnosticFollowUpTest`, `ConversationContinuityTest`, `StepwiseGoalTest`, `DailyUseSessionTest`, `AgentContractTest`, `MemoryReliabilityTest`.

Environment limits seen in the cloud container (may differ next time):
* Hugging Face, ModelScope, Wikipedia, DuckDuckGo and api.github.com were blocked, so no real chat model and no live search.
* Wine aborts, so Windows execution can't be tested. Packaged jars were checked by unzipping and running classes on the Linux JVM.

## 8. Key code map (where things happen)

* `core/.../agent/CluAgent.kt`, the turn pipeline:
  * `handleTurn`: context, recall, routing.
  * `handleStandalone`: calculation, then planner (only if `GoalEngine.needsPlanner`), then tasks, explicit commands (`IntentRouter`), hazards, `ResearchPolicy`, model reply.
  * `research()` → `ResearchRunner`.
  * `generateReply`: prompt, generation, grounding (`Claims`), format and arithmetic checks, `finish()`.
  * `turnNotes`: per-turn notes such as continuation, reference, list count, calculation, format.
* `agent/AgentController.kt`: `ResearchPolicy` (when to search, query, subject), `ResearchRunner` (attempts, relevance, retry), `HazardPolicy`, `Grounding`, `AnswerStyle`.
* `agent/Evidence.kt` (`Claims`): checks each answer sentence against the sources.
* `agent/Continuation.kt`: "the rest", clarifications, "what do you mean", "expand on point N".
* `agent/GoalEngine.kt`: model planner and durable goals.
* `agent/WordMath.kt`, `agent/FormatRule.kt`, `agent/TurnTimeline.kt`.
* `search/Search.kt`: providers (keyless Wikipedia + DuckDuckGo, Brave, SearXNG) and page reading. `search/ReleaseLookup.kt`.
* `llm/LlmService.kt`, `Models.kt`: model loading and context fitting (KV cache share 60 % of available memory). `llm/LlamaEngine.kt`: reasoning handling. `llm/GenerationMeter.kt`.
* `ConversationDiagnostics.kt`: the 15 checks. `api/ConversationRoutes.kt`: history controls and the diagnostics endpoint.
* `desktop/.../DatabaseBackup.kt`: backups, start-up check, restore. `HostMain.kt`: CLI (`--quit`, `--backup`, `--restore-backup`), single instance.
