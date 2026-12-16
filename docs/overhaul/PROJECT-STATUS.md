# CLU overhaul: project status

The source of truth for what is done. Updated at the end of each batch. Branch `ccr-03679762-4giegx`.

## Stages

| # | Stage | Status | Evidence / note |
|---|---|---|---|
| 0 | Audit, OpenUltron analysis, checkpoints | DONE | This file; comparison below |
| 17 (early) | Durable Windows releases | IN PROGRESS | `clu-dev` release published by CI after every passing build |
| 1 | Model routing (NVIDIA, OpenRouter, local fallback) | NOT STARTED | |
| 2 | Latency | NOT STARTED | |
| 3 | Screenshots, screen understanding | NOT STARTED | |
| 4 | Computer use | NOT STARTED | |
| 5 | Web research | NOT STARTED | |
| 6 | Drawing, images, charts | NOT STARTED | |
| 7 | Coding and commands | NOT STARTED | |
| 8 | Five agents | NOT STARTED | |
| 9 | Speech separation | NOT STARTED | |
| 10–12 | Avatar profiles, CLU Neural, MALVEX neural, icon | NOT STARTED | Original designs |
| 13 | Third companion avatar | BLOCKED (scope) | See BLOCKERS.md: no film-character likeness; reference not supplied |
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
1. Publish the first `clu-dev` release (this push) and confirm the download link.
2. Stage 1–2: NVIDIA/OpenRouter presets; measure the identity-question path and fix its latency.
3. Stage 9: speech separation. Stage 10–12: avatar profiles and icon.
