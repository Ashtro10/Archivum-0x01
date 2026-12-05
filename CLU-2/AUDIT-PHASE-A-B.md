# CLU 2.0: Phase A (architecture audit) and Phase B (latency baseline)

Written 5 December 2026, before any change for this directive. Everything here was read from the code, the repository's
own reports, Hermes Agent's repository docs, or measured; anything else is marked as not verified.

## 0. Repository state

- Branch `ccr-03679762-4giegx`, working tree clean before this audit. **`e975c24` (Supertonic 3), `c24d427` (redesign)
  and `f7e6d0e` (docs) are already pushed**: you approved that push, and CI is running on them now (runs 47520771248,
  Windows installer, and 47520771277, end-to-end). Nothing has been rewritten or reset.
- Added for Phase B and not yet committed: `CLU-2/showcase/tauri/sidecar/e2e/latency.mjs` (the latency harness), the
  LAT01–LAT11 cases and a `doneMs` field in `e2e/run.mjs` (no existing test changed), and this file.

## 1. What CLU is today (and what must stay)

| Part | Where | State |
| ---- | ----- | ----- |
| Desktop shell | Tauri 2 (`src-tauri`), overlay `desktop.html` + `roamies/*.js` (2D canvas), panel and setup guide (HTML/CSS/JS) | Works; installed-app checks pass on Windows CI (31/31 on `b97528f`) |
| Sidecar (the brain's host) | Node 24, `sidekick.mjs` driving GG's agent framework; JSON over stdin/stdout with the shell | Works |
| Models | Free Claude Code proxy (bundled, with CPython 3.14), Ollama/LM Studio/custom servers on this computer, GLM online; automatic GLM-online / Ollama-offline routing (`brainroute.mjs`); per-kind model routing (`route.mjs`); one local slot with chat first (`localslot.mjs`) | Works |
| Modes | **Full** (38 tools, ~11,300-token prompt for "hi") and **Lite** (9 tools, ~2,000 tokens, 12k history, 6 steps) | Works; Full is far too slow on a CPU (§4) |
| Memory | `store.mjs`: facts and commitments in `memory.json` (up to 40 relevant facts per request, picked by word overlap), the conversation in a JSON session file (last 60 kept), old turns folded into a summary; a memory pass after conversations (`brain.mjs`) | Works; one memory system |
| Research | `research.mjs`: search → rank → read the top pages side by side within a time budget → keep the answering passages; claim checks (`evidence.mjs`, `factcheck.mjs`) | Works; known wrong answers remain (§6) |
| Skills | `skills.mjs`: `~/Roamies/Skills/<slug>/SKILL.md` in the agentskills layout; learned (skill pass) or installed from a link; every save goes through `safety.mjs` and loses keys | Works |
| Background work | Background agents as separate processes (`agents.mjs`, `agentrun.mjs`), scheduled jobs (`jobs.mjs`), a specialist crew (`subagents.mjs`), MCP connections (`mcp.mjs`) | Works |
| Safety | `safety.mjs` (risky commands, secrets, paths), `toolguard.mjs`, `filetools.mjs` home-folder boundary, approvals asked in the overlay | Works |
| Voice out | Supertonic 3 on the CPU, offline (`VOICE.md`) | Works (local); CI running |
| Voice in | Parakeet via the Rust voice helper, wake word | Works |
| Looks | 8 looks, all one assistant with the same permissions: Classic, CLU (id `jarvis`), GlayOS, Ultren, Anime Girl, Sarah, Adrian, Rita X | Works |

**Not found:** the name "Clue" appears nowhere (code, UI, docs, tests); the app already says CLU / CLU 2. There is no
ULTRON or ISHA: "Ultren" is an Ultron-styled look with full permissions ("the menace is all style"), and there is no
female persona called ISHA. There is no SQLite and no search across past conversations: only the current session is
in the model's context.

## 2. Hermes Agent: what it is (from its repository docs)

Sources: github.com/NousResearch/hermes-agent README, `pyproject.toml`, and `website/docs/` (api-server, memory,
skills, tools, providers, security). The docs website didn't resolve from here, so the repository copies were used.

- **Python, MIT, v0.23.6 (1–2 Dec 2026).** Supports Python 3.11–3.14 ("we only support 3.14"); exact-pinned dependencies
  (openai, httpx, fastapi, pydantic, …). Native Windows supported (installs to `%LOCALAPPDATA%\hermes`).
- **Runs as** a CLI/TUI, a gateway daemon (Telegram, Discord, Slack, WhatsApp, Signal, Email), and an **API server**
  inside the gateway (`127.0.0.1:8642`, bearer key required): `/v1/chat/completions`, `/v1/responses`, and
  `/v1/runs` with SSE events, stop, **approval** and clarify endpoints, sessions and jobs.
- **Models:** any OpenAI-compatible endpoint, including Ollama and LM Studio, **but it requires a 64,000-token context
  window and rejects smaller ones at startup.**
- **Tools:** 40+ in toolsets (web, terminal, file, browser, memory, session_search, delegation, cronjob, …), terminal
  backends local/Docker/SSH/cloud. Approvals: smart/manual/off, a hardline blocklist, deny rules; headless modes deny by
  default. **The API server runs with its full toolset; no per-request tool restriction was found**, so a locked-down
  profile would have to be configured.
- **Memory:** `MEMORY.md` + `USER.md` (~1,300 tokens, injected each session) and session history in SQLite FTS5;
  built-in memory can be switched off (`memory.memory_enabled: false`, `user_profile_enabled: false`).
- **Skills:** the same agentskills SKILL.md standard as CLU's; hub installs are scanned (exfiltration, prompt injection,
  destructive commands) with trust levels and quarantine; the agent creates skills itself (staged for approval with
  `skills.write_approval: true`; no single off switch found).
- **Not found:** the size of its base prompt per request, memory footprint, latency figures.

## 3. Hermes and CLU: overlap, value, cost

| Hermes capability | CLU already has | Measurable gain from Hermes |
| ----------------- | --------------- | --------------------------- |
| Agent loop with tools | GG agent, 38 tools, Lite mode | None for chat; different tool set |
| Skills (agentskills SKILL.md) | Same format, learned and installed, safety-checked | Its hub scanner, trust levels and quarantine are stronger than CLU's install check |
| Memory (MEMORY.md/USER.md, FTS5 sessions) | facts, commitments, folded sessions | Cross-session search is missing in CLU; using Hermes's would create a **second memory system** (the directive forbids that) |
| Cron / jobs | `jobs.mjs` | None |
| Subagents / delegation | background agents, crew | Isolated terminal backends (Docker/SSH), its larger tool set |
| Messaging gateway (Telegram, …) | none | **Real gain** for the planned remote access (Part 12) |
| MCP client | `mcp.mjs` | None |

**Cost and risk:**

- **Latency.** On this hardware class the bottleneck is the prompt the local model must read (§4). Hermes adds its own
  system prompt, memory block (~1,300 tokens) and skills index (~3,000 tokens), and needs a 64k context: slower than
  CLU's Full mode, which is already too slow on a CPU. Hermes must stay off the conversation path.
- **Footprint.** A second Python process with a gateway; CLU already ships a Python 3.14 for FCC, which helps.
- **Security.** Its API server has the full toolset including terminal; CLU's permission layer and approvals must stay in
  charge.

**Proposed minimal integration (for your approval, not started):** Hermes as an optional, off-by-default executor
for delegated multi-step tasks ("Thinking Mode" work CLU hands off), never in the chat path:
1. CLU starts a pinned Hermes in its own profile only when a delegated task needs it, and stops it when idle.
2. The profile has Hermes memory and user profile switched off (CLU's memory stays the only one), skill writes staged,
   unattended approvals denied, and only the toolsets CLU allows.
3. CLU sends the task to `/v1/runs`, relays progress in its own UI, and answers Hermes's approval requests by asking
   you in CLU's own approval prompt.
4. The model is the one CLU's routing picks (GLM online when available: a local 4B model with a 64k context is not
   practical on a CPU).
5. Later, if wanted: the Telegram gateway for remote access, behind pairing, never exposed publicly.

## 4. Phase B: latency baseline

### 4a. CLU's own overhead (measured here: real sidecar, stand-in model that answers at once)

Host: 4-core Intel Xeon 2.1 GHz cloud VM, 17 GB, Linux. Stand-in = `e2e/mocks/mock_openai.py` (streams 5 words over
~0.25 s). Command: `node e2e/latency.mjs --runs 5`. Web search is blocked in this sandbox, so the web cases measure
CLU's search attempt failing, not research.

| Case | First text (median) | Reply ended (median) | Model calls | Sent to the model (≈ tokens; tool definitions) |
| ---- | ---: | ---: | ---: | --- |
| LAT01 Greeting | 48 ms | 298 ms | 1 | 11,252; 38 tools |
| LAT02 Simple factual question | 1588 ms | 1588 ms | 1 | not matched (the question is sent rewritten with its search result note) |
| LAT03 Follow-up | 14 ms | 267 ms | 1 | 11,542; 38 tools |
| LAT04 Recall a recent answer | 12 ms | 264 ms | 1 | 11,763; 38 tools |
| LAT05 Recall an older conversation | 14 ms | 266 ms | 1 | 11,264; 38 tools |
| LAT06 Diary entry | 12 ms | 264 ms | 1 | 11,268; 38 tools |
| LAT07 Memory question | 11 ms | 264 ms | 1 | 11,258; 38 tools |
| LAT08 Simple web search | 1551 ms | 1551 ms | 1 | 11,330; 38 tools |
| LAT09 Multi-source research | 11 ms | 263 ms | 1 | 11,274; 38 tools |
| LAT10 Reasoning problem | 11 ms | 263 ms | 1 | 11,289; 38 tools |
| LAT11 Multi-step file task | 11 ms | 263 ms | 1 | 11,279; 38 tools |

5 runs each (too few for a 95th percentile; the harness gives one from 20 runs). The stand-in calls no tools, so
LAT11 doesn't exercise the file tools here; LAT02 and LAT08 include CLU's web search attempt (~1.5 s, failing in this sandbox).

**What this shows:** CLU's own work before the model starts is 10–60 ms per request (about 1.5 s when a question
triggers a web search that fails here). The cost is what each request asks the model to read: **every request,
including "Hi CLU!", carries about 11,300 tokens, 38 tool definitions included**.

### 4b. Real local model on a CPU (measured earlier on GitHub's 4-core runners; `TEST-REPORT.md`)

Qwen3-VL 4B on Ollama, no GPU:

| | Time to first token | Generation |
| - | - | - |
| Short prompt, model loaded | 0.07 s | 14 tokens/s |
| Short prompt, model not loaded | 6.2 s (5.7 s load) | 14 tokens/s |
| Lite mode (~2,000 tokens) | 37.5 s reading the prompt | 4.3 tokens/s (plus hidden reasoning) |
| Full mode (~12,000 tokens) | 8.5–13 minutes reading the prompt | 1.3–1.5 tokens/s |
| Follow-up with 12,205 tokens reused from the cache | 14 s for the 136 new tokens | 1.3 tokens/s |

Also: the default (thinking) 4B model writes 235–1,164 hidden tokens before a one-line answer; the Instruct edition 3.
Ollama unloads an idle model after 5 minutes (its default; CLU doesn't set `keep_alive`).

### 4c. The ~4-minute "retrieve a previous answer"

Not reproduced: no record of it is in the repository (source not found). In the code, a previous answer in the same
conversation is answered by the model from its context, so on a local CPU model it costs a full prompt read
(minutes in Full mode), not a database lookup. An answer from an earlier conversation can't be retrieved at all today
(only the current session is loaded; LAT05 measures this case).

### 4d. Not measured

- **Your EliteBook** (Ryzen AI 7 350, Radeon 860M, NPU): nothing has been measured there (`LAPTOP-BENCHMARK.md` is a
  plan with no results). It isn't connected to this session. The targets can't be judged until it is.
- Real web research latency (blocked here; CI's end-to-end run measures it).
- GLM online latency (no key).

## 5. Where the time goes, and the plan (Phase D, for approval)

1. **Conversation Mode (largest gain).** Greetings, chat, diary lines, memory questions and recall of what was said:
   a short, tool-free prompt (persona, the few relevant facts, recent turns), its fixed part first so the model server
   reuses it from its cache, and an Instruct (non-thinking) model. Expected on the CI CPU from 4b: seconds instead of
   minutes. Requests that need tools, files, the screen, the web or several steps go to Thinking Mode (today's Full
   agent, unchanged, with progress messages). The choice is made from the request (as `route.mjs` already does, no
   extra model call). If the chat model finds it needs a tool, it hands the request up to Thinking Mode instead of
   answering.
2. **Keep the chat model loaded** (`keep_alive`) while CLU is running, within the 32 GB budget; one model at a time.
3. **Recall:** recent answers come from the stored conversation directly (no model call for a verbatim recall), and
   older conversations become searchable through an index of CLU's own session files (no second memory system).
4. **Research:** keep its depth; measure search and page-read times separately (logs exist), read pages concurrently
   (already), reuse connections and cache pages with an expiry.
5. **Structured timings:** one `timing` log line per request with first text, completion, model, prompt tokens and
   cache reuse, tool and research time, and voice first-audio time.

## 6. Known wrong answers that stay visible

From CI on `b97528f`: research W2 shows a wrong "not a Primarch" claim next to the right answer; Full-mode W2 says
Jaghatai Khan is not a Primarch; W3 names 0 of 18 Primarchs in both modes.

## 7. Characters and avatar (Phases E–F): what changes, what's needed

- Keep only **CLU, ULTRON, ISHA**; remove Classic, GlayOS, Anime Girl, Sarah, Adrian, Rita X (art, labels, greetings,
  tests). "CLU" today is the light globe (`jarvis` id; kept as an internal id for saved settings).
- **ULTRON and ISHA chat-only, enforced in code:** for them the agent gets no tools at all, background agents, jobs,
  skills, MCP and drawing aren't reachable, and the switch is checked where tools run, not in the prompt.
- **Avatar:** the overlay draws on a 2D canvas today. The particle head needs WebGL2 (available in the Windows
  WebView2), as instanced cubes built from your reference image, with formation, assembly, idle drift, glitch and
  reduced-motion/fallback paths, measured for CPU/GPU cost before it replaces anything.
