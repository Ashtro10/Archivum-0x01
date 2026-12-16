# CLU overhaul: project status

The source of truth for what is done. Updated at the end of each batch. Branch `ccr-03679762-4giegx`.

## Stages

| # | Stage | Status | Evidence / note |
|---|---|---|---|
| 0 | Audit, OpenUltron analysis, checkpoints | DONE | This file; comparison below |
| 17 (early) | Durable Windows releases | IN PROGRESS | `clu-dev` release published by CI after every passing build |
| 1 | Model routing (NVIDIA, OpenRouter, local fallback) | PARTIAL | NVIDIA and OpenRouter presets in Model → Another server (OpenUltron's tested defaults); CLU's existing routing, hybrid models and backups unchanged. Not run against the real services (no keys here) |
| 2 | Latency | PARTIAL | Name / who-are-you / who-made-you answered with no model: 5–7 ms in the real sidecar (was up to ~2 min). General first-token latency still depends on the model; not re-measured on the owner's PC |
| 3 | Screenshots, screen understanding | NOT STARTED | |
| 4 | Computer use | NOT STARTED | |
| 5 | Web research | NOT STARTED | |
| 6 | Drawing, images, charts | NOT STARTED | |
| 7 | Coding and commands | NOT STARTED | |
| 8 | Five agents | NOT STARTED | |
| 9 | Speech separation | DONE (unit) | Citations, tool/agent notes, asides and URLs never spoken; cues and real words kept; tests in identity.test.mjs. Not heard on Windows |
| 10–12 | Avatar profiles, CLU Neural, MALVEX neural, icon | DONE (rendered in Chromium) | neural-orb.js on the kit interface; Appearance setting; ~2–3 ms a frame, ~1,900 particles; new hexagonal emblem icon. Not seen on the Radeon 860M |
| 13 | ISHA's avatar | PARTIAL | Built from the owner's references (art/isha-reference.png, art/isha-expression-chart.png) by tools/isha-from-reference.py: the portrait as ~11,600 particles, the chart's 30 expressions as feature changes, blinks, speech, formation and leaving on the kit. Rendered in Chromium (~8–9 ms a frame); a few expressions show smudges where the chart's hair crosses the brows; not seen on Windows |
| 9b | Remarks while working | DONE (real sidecar, stand-in model) | remarks.mjs: context lines for real events only, no model call; settings on Personality; slow research request → 1 remark, chat → 0, quick → 0, off → 0 |
| 14 | Privacy and security | NOT STARTED | |
| 15 | Hardware | NOT STARTED | |
| 16 | Regression | NOT STARTED | |

## OpenUltron, from its source (cloned 2026-12-16, commit d54f138)

**Licence:** Apache-2.0 (`LICENSE`), a derivative of OpenJarvis (Apache-2.0, Stanford Hazy Research / Scaling
Intelligence Lab), per its `NOTICE`. Its humanoid model (`frontend/public/sentinel`) is a third-party scan with its own
licence. Ideas and code may be adapted with attribution; nothing from it is copied into CLU without a NOTICE entry.

**Architecture:** a Python backend (`src/ultron`, FastAPI server, agents, memory, skills, speech, security) with a
Tauri desktop shell and a React frontend. CLU is a Node sidecar with a Tauri shell and plain-JS panel and overlay.

| Area | OpenUltron (what the code does) | CLU now | Verdict |
|---|---|---|---|
| Model routing | OmniRoute (a separate local proxy, `127.0.0.1:20128`) serving a free combo model "ultron-free"; or ONE direct provider via `ULTRON_PROVIDER` (OpenRouter, NVIDIA, Gemini, OpenAI, Claude, GLM, DeepSeek); Ollama `qwen3.5:2b` as the local fallback | Free Claude Code proxy (bundled), Ollama / LM Studio / any OpenAI-compatible server, GLM online with automatic offline fallback, hybrid per-task models, backup models on limits | CLU already routes more finely. Adopt: NVIDIA and OpenRouter presets with OpenUltron's tested defaults; OpenUltron's notes on which models actually act |
| NVIDIA defaults | `nvidia/nemotron-3.5-lightning-30b-a3b` (NVIDIA API), `nvidia/nemotron-3.5-lightning:free` (OpenRouter); its code notes "Nemotron Super only *said* it was acting" (2026-12-15) | none | Adopt the Lightning defaults; don't assume "Nemotron N1" |
| Vision | One frame per question; cloud first (NVIDIA Nemotron 3.5 Super VL, Nemotron 3 Nano Omni, OpenRouter free VL, Gemma 4) then local | Screenshots to the chat model if it sees images | Adopt the "one frame on request" rule; keep screenshots local by default (CLU's rule), cloud only when configured |
| Identity leaks | Rewrites "I am Nemotron" to its own name in replies | none | Worth adopting for NVIDIA models |
| Pilot (computer use) | A cursor that drives the PC, acting on the window behind the HUD | `act_in_app`, screenshots, pointer through the native helper | Compare in stage 4 |
| Safety | Action log, secret redaction, yes/no confirmation parsing (incl. Hindi), owner lock | Safety checks on files/commands, Allow prompts, activity record (hash-chained), companion isolation | CLU is stricter on files; adopt redaction before cloud requests |
| Neural orb | `frontend/src/lib/neuralOrb.ts` with orb states | Particle face (WebGL) for CLU, MALVEX, ISHA | Build CLU's own neural appearance on its particle engine (not a copy) |

## Next
1. Push d7d0c47 and the presets once the `clu-dev` release build finishes; confirm the release download.
2. Stage 3–4: inspect take_screenshot / act_in_app on Windows (the native helper) and add a Windows CI check that
   captures a real screenshot through the installed app.
3. Stage 5–6: real-model runs of research and drawing (ozone, Prime) on a machine where the full prompt is fast.
4. Stage 8: re-run the Scout → Builder → Reviewer → Tidier chain (it ran with a stand-in model in the restoration).
