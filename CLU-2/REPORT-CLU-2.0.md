# CLU 2.0: Hermes, latency, the three characters and CLU's face

Report for the CLU 2.0 directive (5 December 2026). Nothing here is committed or pushed yet: the changes are in the
working tree of `ccr-03679762-4giegx`, waiting for your approval. The audit and the baseline are in
`AUDIT-PHASE-A-B.md`.

How each result was obtained is said every time:
- **unit**: `npm test` (85+ test files, no model, no network);
- **stand-in**: the real sidecar driven as the app drives it, against the scripted model server (`e2e/mocks/mock_openai.py`);
- **real model, here**: the real sidecar against Qwen3-4B-Instruct-2507 (Q4_K_M) on llama.cpp, on this 4-core cloud CPU
  (no GPU);
- **browser**: the panel, setup guide and overlay pages in headless Chromium (software WebGL);
- **CI / installed**: GitHub's runners and the Windows installer (only for what's already pushed);
- **your laptop**: nothing; it isn't connected to this session.

## 1. Existing architecture (audit)

See `AUDIT-PHASE-A-B.md` §1. In short: Tauri shell, Node sidecar on GG's agent framework, Full and Lite agents with 38
and 9 tools, Free Claude Code / local servers / GLM with automatic routing, one memory (facts and commitments) plus
per-session conversations, research with claim checks, skills (SKILL.md), background agents, scheduled jobs, a
specialist crew, MCP, Supertonic 3 voice, Parakeet listening. "Clue" appears nowhere. There were eight looks sharing
one set of permissions; ULTRON and ISHA didn't exist.

## 2. Hermes: what was adopted and how

Assessed against Hermes Agent's own code (`hermes-agent` 0.19.0 from PyPI, Nous Research, MIT) and its repository docs
(GitHub v0.23.6).

| Hermes capability | CLU already has it | Adopted? |
| --- | --- | --- |
| Agent tool loop with planning (todo), error classification, retries, context compression | Partly (CLU's loop, retry budget, stall watch; no todo planner, no mid-task compression) | **Yes**, as an optional runner for background agents |
| Its own file, terminal, code-execution and browser tools | CLU's tools with `safety.mjs` | **No**: its own docs say its read rules are "NOT a security boundary"; it gets CLU's file tools instead (below) |
| Web search | CLU's research (owns research, as you asked) | No |
| Memory (MEMORY.md, USER.md, FTS5 sessions) | CLU's memory | No (switched off in the Hermes profile): one memory |
| Skills and skill hub | CLU's skills (same SKILL.md format) | No: one skill registry |
| Cron, delegation, messaging gateway | CLU's jobs, agents; no gateway | No for now (the gateway is the candidate for later remote access) |

**The integration** (`hermes.mjs`, `hermesrun.mjs`, `hermesbridge.mjs`, a hook in `agents.mjs`):
- Off by default (`hermes` setting). When on and the `hermes` program is found, a **background agent** runs on Hermes
  instead of CLU's own runner; the chat never does. If it's off, missing, or the model doesn't suit it, CLU's runner
  runs as before (`hermes_skip` is logged).
- Hermes gets only its `todo` planner and **CLU's file tools served over MCP** (`hermesbridge.mjs`): every read goes
  through CLU's `checkRead`/`checkFind`, writes only into the agent's own folder (`checkWrite`, links can't lead out),
  and anything that would need your yes is refused. No terminal, code, web, memory or skills of Hermes's.
- Hermes's memory, user profile and background review are off; its home folder is inside the agent's folder; the model
  is the agent's (a server on this computer or GLM) as an OpenAI-compatible endpoint; a key goes by environment
  variable, never into a file.
- **The 64K context.** Hermes refuses to start below a *declared* 64K window, but that's a check on what it's told, not
  on what it uses. Measured: about **1,965 tokens per request** with this tool set (15,550 with Hermes's default 28
  tools). CLU declares 64K and sets Hermes's compression threshold to 40%, so its history is compressed before about
  26K: a 32K local server is enough. Isolated in the Hermes runner; nothing else in CLU changed its context.
- **Cost**: about 3 s to start a Hermes run (Python and the MCP bridge), only for background agents.

**Tested**: unit (bridge rules, config, prompt, file list, when it's used); **stand-in**: Hermes → bridge → CLU's
checks → a real file (`tips.md`, 54 bytes) written in the agent's folder; an attempt to write `../../escaped.txt`
refused ("outside your working folder"), nothing written; reading `~/.ssh/id_rsa` refused ("holds passwords or keys").
**Real model, here**: Hermes reached the model and planned, but the llama.cpp server used here doesn't turn Qwen's
tool calls into structured calls, so it wrote the call as text: **tool use by a real model through Hermes is not yet
verified** (Ollama and LM Studio parse Qwen's tool calls; to be tried on your laptop). Not installed by CLU: Hermes has
to be installed separately (`pip install hermes-agent==0.19.0 mcp==1.26.0`, Python 3.11–3.13) and its path set or on
PATH. **CLU without Hermes**: the whole suite and the end-to-end checks run with it off.

## 3. Latency

### What was slow, and what changed

On a model on this computer, nearly all the time is the model reading the prompt, and every request, even "hi",
carried about **11,300 tokens** (38 tool definitions and the full instructions).

1. **Conversation Mode** (`convo.mjs`). Greetings, chat, diary lines, memory questions, recall and simple researched
   lookups go to a tool-free prompt of about **350–550 tokens** (the same character, the few relevant facts, recent
   turns as plain text). Anything that needs a tool, a file, the screen, the web, an agent, a setting, a drawing or
   several steps goes to **Thinking Mode**, the full agent, unchanged. Chosen from the request, without a model call; if
   the chat model finds it needs a tool after all, it answers `[[THINK]]` and the request goes to the full agent at once.
   Both write to the same conversation.
2. **Recall without a model**: "what did you tell me…" / "what did we talk about last time" finds the turns by shared
   words in this conversation and earlier ones (each character's own), in milliseconds, and hands them to the model.
3. **Keeping the model loaded**: Ollama's chat model is kept loaded for 30 minutes after use (Ollama unloads it after 5;
   loading took 5.7 s on CI).
4. **Timings in one log line** per request (`request_done`: first words, total, mode, handoff, model calls, tokens);
   research (`fact_check`), tools and the voice's first audio have their own.

### Before and after (real model here: Qwen3-4B on llama.cpp, 4-core cloud CPU, 1 run each)

| Case | Path after | First words before → after | Reply done before → after |
| --- | --- | ---: | ---: |
| LAT01 greeting (new conversation) | Conversation | 92.3 s → **6.1 s** | 100.4 s → **8.2 s** |
| LAT03 follow-up ("how many people live there?") | Conversation | 10.8 s → **1.2 s** | 30.1 s → **5.9 s** |
| LAT04 recall a recent answer | Conversation | 9.7 s → **1.2 s** | 26.6 s → **2.2 s** |
| LAT05 recall the previous conversation | Conversation (+ recall) | 92.9 s → **15.8 s** | 101.5 s → **21.6 s** |
| LAT06 diary entry (new conversation) | Conversation | 99.2 s → **8.8 s** | 108.9 s → **18.8 s** |
| LAT07 memory question (new conversation) | Conversation | 84.3 s → **7.6 s** | 88.5 s → **16.1 s** |
| LAT10 reasoning problem | Thinking (full agent) | 89.5 s → 69.2 s | 251 s → 110 s |

Within a conversation (the model has the start of the prompt cached), the first words now come in about **1.2 s even
on this CPU**. The first message of a new conversation takes 6–16 s here, almost all of it the model reading its
short prompt from scratch at ~40 tokens/s. One run each: no medians or 95th percentiles yet (the harness gives them
with `--runs 20`). A request that goes from Conversation to Thinking Mode re-reads the full agent's prompt (seen once in
an earlier run: 89 s), the cost of switching modes on a single-slot local server.

### Round 2 (latency)

What was still slow, from the model server's own log, and what changed:

1. **A new conversation's first message read the chat prompt from scratch** (6–12 s here). CLU now reads it ahead:
   - when the app starts;
   - after the full agent or housekeeping has used the model;
   - when the prompt changes (another character, voice on or off).

   It's background work that gives way to the chat. The first message then only adds its own words (about 30 tokens).
2. **Housekeeping evicted that cached prompt.** The memory pass, lessons and compaction started the moment a
   conversation changed, at the same time as the user's message. A local server on a CPU can't stop reading a prompt
   it has started, and it keeps only one prompt cached, so the message waited for the housekeeping and then read its
   own prompt again (the log showed "4 prefix-match hit, remaining 412 tokens"). Housekeeping now waits for 20 s
   without the chat (`localslot.mjs`, kind `idle`), still gives way to it, and the chat prompt is read ahead again
   afterwards.
3. **Quick chat never "thinks":** reasoning is switched off for Conversation Mode requests (Ollama, llama.cpp, LM
   Studio). If a server refuses that, the request is sent again without it.
4. **A greeting gets one short sentence back** (about ten words): on a CPU the words written are most of the total time.
5. **Hermes start-up:**
   - Its environment probe is off: it ran `file`, `uname` and pip, for a terminal these agents don't have.
   - Its model catalogue and update check are kept once for all agents instead of being fetched on every run.
   - While Hermes is on, CLU keeps one Hermes process ready with its libraries loaded (`hermeswarm.py`, about 100 MB),
     and an agent's job goes to it. If none is ready, Hermes starts as before.
   - Hermes's runner, bridge and that script were missing from the app bundle, so Hermes couldn't have run in the
     installed app. They're now bundled.

Same CPU and model as above (Qwen3-4B on llama.cpp, 4 cores, no GPU); 3 fresh app starts, the model's cache cleared
before each:

| Case | Before (round 1) first words / done | After round 2: first words | Done |
| --- | --- | ---: | ---: |
| LAT01 "Hi CLU!" (new conversation) | 6.1 s / 8.2 s | **1.03–1.14 s** | **2.98–3.90 s** (median 3.5 s) |
| LAT03 follow-up | 1.2 s / 5.9 s | 1.72–1.88 s | 4.56–4.84 s |
| LAT04 recall a recent answer | 1.2 s / 2.2 s | 2.68–3.19 s | 3.73–4.29 s |
| LAT06 diary entry (new conversation) | 8.8 s / 18.8 s | **1.06–1.09 s** | 3.7–13.0 s (reply length varies) |
| LAT07 memory question (new conversation) | 7.6 s / 16.1 s | **0.48–0.57 s** | 7.4–12.0 s (it lists what it knows) |

The prime on/off comparison (3 rounds each, same day) put LAT01's first words at 5.8–6.3 s without the read-ahead and
0.94–0.96 s with it. LAT03 and LAT04 run later in the same conversation and are a little slower to the first word
than in round 1 (single runs, within noise on this machine).

**Hermes**, a background agent through CLU's agent manager and runner on the stand-in model (3 runs each):

| | Agent start to Hermes's first model request | Whole run |
| --- | ---: | ---: |
| Round 1 | about 3 s | |
| Cold, after these fixes | 1.47–1.48 s (8.1 s the very first time, when Hermes downloads its catalogue) | 1.86–1.91 s |
| Warm (the process kept ready) | **0.71–0.79 s** | 1.11–1.16 s |

Against the targets you gave, on this CPU:
- "Hi CLU!" first words: target 2 s, now about 1.0–1.1 s. Met.
- "Hi CLU!" total: target 3 s, now 3.0–3.9 s. Not quite; the rest is the model writing at about 7 tokens a second here.
- Hermes start-up: target 1 s, now 0.7–0.8 s. Met.

Your laptop isn't measured.

### Round 3 (comprehensive latency pass)

**How it was measured.** Every request now logs its stages (`request_stages`):
- what's in front, the app's own fact search, classification, memory and prompt built, sent;
- the model's first output, its first words, time in tools, characters written and writing speed;
- whether the chat prompt was primed, and which `draw` definition was sent.

A spoken reply logs its first audio. `e2e/latency.mjs` now gives median, p95 and maximum for each test and each stage.

The setup was the same for the baseline and after the changes:
- Model: real Qwen3-4B on llama.cpp, on this 4-core cloud CPU with no GPU.
- Starts: a fresh app start for each run, the model's cache cleared first, 40 s after start-up before the first question.
- Runs: LAT01–07 × 5, LAT08–11 × 2.
- Code: each run used a frozen copy of the code.

With 2–5 samples, p95 is close to the maximum.

**The five largest bottlenecks found:**
1. **Each full-agent request re-read its whole prompt.** It took about 60 s here: about 3,300 tokens on this server, about 11,300 on Ollama, where the 38 tool definitions are rendered. The app re-primed the chat prompt right after every task, evicting the task's prompt from the server's single cache.
2. **Reply length on a CPU** (30–37 characters a second). The diary acknowledgement was about 224 characters, around 8 s.
3. **`draw`'s definition was about 3,000 tokens**, a third of all tool definitions, and went out with every full-agent request.
4. **A web search ran first** for file and code questions that read like lookups ("In calc.js … which line?").
5. **The voice model loaded on first use** (14.9 s here). The first audio also waited for the whole first sentence (about 3 s of writing for 90 characters).

**Changes** (nothing removed; all behind the existing paths):
- **After a task, the task's prompt stays cached.** The chat prompt is re-primed only after 45 s without a task, so a follow-up task reuses the cache. Chat after a task pays the short chat prompt once (about 5 s here).
- **`draw` deferred on a model on this computer.** Its full definition goes out only when the request, or one of the last turns, is about a drawing. Otherwise a short `draw` under the same name loads the full one when it's called, so capability is kept at the cost of one extra step. It's always the last tool, so the prompt before it stays cacheable. Cloud models are unchanged.
- **No web search for file or code questions** (a file name like `calc.js`, or "function", "line", "code", "project").
- **One-sentence acknowledgements** for diary lines and "remember this", as for greetings. Questions are answered fully.
- **Recall keeps the part that answers:** the sentences sharing the question's words, up to 320 characters a turn, instead of the first 500.
- **Voice:**
  - The model loads in the background about 15 s after start-up when spoken replies are on. It used to load on first use; the memory cost is the same.
  - The first spoken chunk ends at the first comma, semicolon, colon or spaced dash 30+ characters in. It's never cut mid-phrase, and the rest goes sentence by sentence.
- **Instrumentation:**
  - per-stage logging;
  - median, p95 and maximum in the harness;
  - `e2e/hwbench.mjs` for the laptop: Ollama CPU against GPU, load time, prompt-reading and writing speed, and how much of the model sits in GPU memory.

**Before → after** (seconds; median / p95):

| Test | First words before | First words after | Done before | Done after |
| --- | --- | --- | --- | --- |
| LAT01 greeting | 0.97 / 0.99 | 0.94 / 0.97 | 2.83 / 7.69 | 3.51 / 4.14 |
| LAT03 follow-up | 1.01 / 1.07 | 1.10 / 1.15 | 4.82 / 6.17 | 4.94 / 6.62 |
| LAT04 recall recent | 0.98 / 1.08 | 1.00 / 1.08 | 2.34 / 2.63 | **1.45 / 2.44** |
| LAT05 recall older | 4.48 / 4.53 | 4.49 / 4.80 | 9.99 / 11.32 | 11.70 / 17.48 |
| LAT06 diary | 0.57 / 0.63 | 0.59 / 0.65 | 7.68 / 9.06 | **3.15 / 3.79** |
| LAT07 memory question | 0.50 / 0.50 | 0.45 / 0.47 | 7.93 / 9.46 | 7.73 / 8.82 |
| LAT08 task after chat | 74.4 / 77.8 | 59.8 / 60.6 | 74.4 / 77.8 | 69.7 / 72.9 |
| LAT09 next task | 60.8 / 61.5 | **0.97 / 1.01** | 92.7 / 95.5 | **47.7 / 50.3** |
| LAT10 reasoning (next task) | 62.0 / 62.8 | **1.72 / 1.74** | 115.2 / 118.1 | 107.0 / 107.0 |
| LAT11 multi-step file task (next task) | 61.7 / 61.9 | **1.48 / 1.50** | 75.2 / 80.1 | **20.4 / 23.0** |

Notes:
- **LAT02, LAT08 and LAT09 aren't research measurements here:** this sandbox's network refuses the web (DuckDuckGo and Wikipedia were refused by the proxy), so they measure a failed search.
- **Research on the live web, from CI** (GitHub runner, `research` job): finding and reading sources took 0.9–3.2 s per question, with pages fetched in parallel. The model's reading and writing is the rest. Ordinary and multi-source research end to end weren't measured on a real model with real web here.
- **The local model here makes no structured tool calls** (llama.cpp's function-calling format with Qwen), so LAT11 shows prompt and cache behaviour, not tool execution.

**Other measurements:**

| Area | Result | Where measured |
| --- | --- | --- |
| Voice (Supertonic 3 on this CPU) | Cold load 14.9 s. Warm synthesis 0.42–0.54 s for a 36-character clause, 0.66–0.69 s for 91 characters, 1.13–1.15 s for 181. The first audio now comes after the first clause (about 1.2 s of writing for 36 characters) instead of the whole first sentence (about 3 s for 90). | Here |
| Hermes, whole handoff (round 2) | Agent start through CLU's agent manager to Hermes's first model request: 0.71–0.79 s warm. Whole run 1.11–1.16 s. | Stand-in model |
| Start-up | Bundled sidecar's first message to the app: 282–315 ms (5 runs). The model and voice warm up afterwards in the background. | Here |
| Avatar | 60 fps idle and 60 fps while the model generates on all 4 cores. Main-thread time per frame 10.4 → 13.6 ms, quality unchanged (software WebGL). | Here |

**Targets, on this CPU:**

| Target | Status |
| --- | --- |
| Initial response and simple chat, 1–3 s to first words | Met: 0.45–1.1 s |
| Back-and-forth chat, 1–3 s complete | Met for short replies (LAT04 1.45 s) |
| Diary acknowledgement, 1–3 s | First words met; total 3.15 s median, just over |
| Memory acknowledgement, 1–3 s | Not met for "what do you remember about me" (a full answer, 7.7 s) |
| Thoughtful 2–5 s, reflective 3–8 s | First words met within a conversation; totals depend on length at about 30 characters a second |
| Complex reasoning, 5–15 s | Not met here: 107 s, almost all writing a ~1,300-character answer at 13 characters a second |
| Research, 2–5 and 5–15 min | Not measurable here (no web); retrieval on CI is seconds |
| Hermes start-up | Met |

The remaining misses are the model's writing speed on this CPU. The laptop's speed isn't measured. Run `node e2e/hwbench.mjs` there (it needs Ollama), then `node e2e/latency.mjs --runs 5` with `E2E_PRIMARY` set to your model. Whether Ollama uses the Radeon 860M at all, and whether that's faster than the 8 Zen 5 cores, is unknown until then. The XDNA 2 NPU isn't used by Ollama, and nothing here claims it is.

**Costs and regressions:**
- A chat message right after a task, within 45 s, re-reads the chat prompt (about 5 s here, once).
- A drawing the words didn't announce takes one extra short step.
- The voice model's memory is taken at start-up instead of on first use, when voice is on.
- **LAT05** (recalling an older conversation) didn't improve: first words 4.49 s either way. Its totals rose (9.99 → 11.70 s median) with longer replies (181 → 250 characters).
- **LAT01** total moved 2.83 → 3.51 s median (replies 50 → 66 characters), with a better p95 (7.69 → 4.14 s). Within the noise of reply length.
- The full test suite passes.

### Round 4 (model inference, measured on this CPU)

Qwen3-4B Q4_K_M on llama.cpp (llama-cpp-python), 4-vCPU Xeon, no GPU. Two runs each, with the cache reset in between. Prompt tokens are read per second; output tokens are written per second.

| Threads, batch | ~450-token prompt: read / write | ~3,350-token prompt: read / write |
| --- | --- | --- |
| 4, 512 | 62–67 / 4.2 | 46–48 / 3.1–3.6 |
| 3, 512 | 68–69 / 3.6–3.8 | 48–49 / 2.7–2.8 |
| 2, 512 | 65 / 2.6–3.0 | 48–49 / 2.2–2.7 |
| 4, 128 | 62–63 / 3.6–4.0 | 46–48 / 3.0–5.1 |
| 4, 2048 | 64–66 / 3.9–4.6 | 45–46 / 2.9–3.5 |

What this shows:
- **Reading the prompt barely changes with thread count**, so on this machine it's limited by memory bandwidth. Writing speed does scale with threads.
- **Batch size makes no difference.**
- **Longer prompts are slower per token.** At about 3,350 tokens, both reading and writing are 20–30% slower per token than at about 450. That's a measured reason to keep the prompt small (the deferred tools) and to keep history lean, rather than an argument for a bigger context.
- **Loading the model takes 1.1–1.3 s** from the OS file cache. Keeping it loaded (round 1) matters most after a cold start, when the file isn't cached.

Not measured here:
- The laptop (GPU, Vulkan, NPU).
- Other quantisations (they need model downloads, which aren't authorised).
- Speculative decoding (it needs a second, draft model).

`e2e/hwbench.mjs` measures CPU against GPU on Ollama with Ollama's own timings. The XDNA 2 NPU isn't used by Ollama or llama.cpp, and nothing here claims it is.

### Round 5 (prompt and context)

- **The task prompt is read while you type.** The ask bar sends its draft. A draft that reads like a task has the model read the full agent's prompt before Enter, built by the agent library itself, so it's byte-identical. This was checked on the stand-in: same system message and tools; a greeting doesn't trigger it.
  - On the real model (chat, then a task, 2 runs each): with 8 s of typing first, the first words came after 69.7 and 69.8 s; without, 80.1 and 80.1 s. That's about 10.4 s saved, bounded here by how long the typing takes against a full prompt read that's longer on this CPU.
- **More tools deferred on a model on this computer:** `add_connection`, `schedule_job`, `pin_avatar`, `install_skill` and `save_skill`, as well as `draw`. Together they're about 16,500 characters of definitions (about 4,000 tokens, roughly 70 s of reading on this CPU). Each is sent in full only when the request is about it. Otherwise it's sent in a short form of about 300 characters that loads the full tool.

### Round 6 (conversation and memory)

- **Classifier accuracy.** Checked on 47 labelled everyday requests: talk, advice, diary, memory, recall and lookups on one side; files, screen, apps, reminders, web, drawings, agents, settings and connections on the other.
  - It was 95.7% (45/47). "How should I prepare for a job interview?" went to the full agent because of the word "job". That trigger is now only for scheduled, recurring or background jobs.
  - It's now 47/47, kept as `test/classify.test.mjs`.
  - Plain arithmetic ("What is 17 times 23?") stays in conversation, as decided in round 1.
- **Memory retrieval.** CLU's memory is a JSON file capped at 150 facts, picked by shared words (there's no SQLite or BM25 to tune). At the cap, `pickFacts` takes 0.2 ms a call, so it isn't a bottleneck.
- **Background memory work.** The memory pass runs when a conversation ends, and lessons only after tool use. Both wait for 20 s without the chat and give way to it (round 2), so there's no memory-model call after every message.

### Round 7 (voice)

What's already in place (rounds 3 and earlier):
- Supertonic 3 speaks sentence by sentence, each made in a worker while the one before plays.
- A reply stopping cancels its queued sentences.
- The model loads in the background at start-up when voice is on.
- The first chunk ends at the first clause.

Measured here (Supertonic 3 on this CPU, voice M1, 5 steps):
- **A throwaway warm-up line doesn't help.** I tested whether making a short line right after loading speeds up the first real sentence. Over 3 fresh loads each, the first sentence took 504–531 ms cold and 541–572 ms after a warm-up line, so there isn't one.
- **The beats are made ahead.** The "One sec." phrases are now made after loading, in the voice picked, so the first beat plays at once rather than after about 0.4 s of synthesis. A reply starting cancels this background work.

Time to first audio, from the measured parts (not timed end to end with voice on):

| Version | First chunk | Breakdown | First audio |
| --- | --- | --- | --- |
| Before round 3 | Whole first sentence (~90 characters) | ~1 s to the first words + ~3 s of writing + 0.66–0.69 s of synthesis | about 4.7 s |
| Now | First clause (~36 characters) | ~1 s + ~1.2 s + 0.42–0.54 s | about 2.7 s |

Total speech time is the reply's length at about 2–2.5 characters per 100 ms of audio, played while the rest is made, so it isn't held back by synthesis (real-time factor about 0.1–0.2 here). Pronunciation, voices and languages are unchanged.

### Round 8 (Hermes)

The whole warm handoff was traced on the stand-in, with the job handed to a process kept ready, 3 runs:

| Part | Time |
| --- | --- |
| Loading the libraries ahead (before the job; not waited for) | 0.7–1.0 s |
| Hermes's own modules once the job arrives | 0.03–0.04 s |
| CLU's MCP file bridge, started and answering its handshake and tool list | 30–38 ms |
| Job handed over → Hermes's first model request | 0.78–0.98 s |
| Whole run | 1.4–1.8 s |

The rest is Hermes's own start-up (configuration, its state database, plugin discovery).

**Found and fixed:** on every agent run, Hermes downloaded and installed tirith, a scanner for terminal commands, from a GitHub release. It did this on a background thread, because each agent has its own Hermes home. These agents have no terminal, so there was nothing for it to scan. It's now off (`security: tirith_enabled: false`). Nothing is downloaded or installed, and the network and CPU it used no longer compete with the agent.

The only request left is Hermes's own version check on PyPI: 0.03–0.07 s, on a background thread, and it's skipped while the shared result is under 6 hours old.

CLU's safety checks are unchanged. The bridge still sends every file operation through `safety.mjs`, writes still stay in the agent's folder, and Hermes's own memory, terminal, code and web tools are still off.

### Round 9 (research)

What's already in place:
- The app's own search and its page reads run in parallel. On CI's live web, finding and reading sources took 0.9–3.2 s per question.
- A "searching" indicator shows at once.
- Sources are deduplicated by URL.
- The answer is checked against the sources before it's shown.

Fixed: when you correct a researched answer ("That's wrong. It's Jaghatai Khan."), the question and your claim were searched one after the other. They don't depend on each other, so they're now searched at the same time, which saves one search's time (about 1–3 s on the live web). Both are used and checked as before.

Not measured end to end: this sandbox can't reach the web (the proxy refuses DuckDuckGo and Wikipedia). Ordinary and multi-source research timings on a real model need the laptop or CI.

The full test suite passes.

### Round 10 (start-up and responsiveness)

Measured, with nothing to change:
- **First message to the app:** the bundled sidecar sends its first message 0.3–0.46 s after launch (5 runs).
- **CPU during start-up:** a CPU profile of its first 8 s shows it busy for about 0.6 s and idle the rest. Of the busy time, about 165 ms is reading the 9 MB bundle and about 146 ms compiling it.
- **Compile cache:** Node's compile cache was tried (`NODE_COMPILE_CACHE`) and made no measurable difference: 0.31–0.46 s without, 0.35–0.47 s with. It isn't used.
- **Background start-up work:** the model's chat prompt (6 s after start), the voice model (15 s) and Hermes's spare process (8 s) all start in the background. None of them blocks the interface, and a request that arrives first takes priority over them.

### Round 11 (avatar)

First-frame cost per canvas, measured in headless Chromium with software WebGL (3 pages each):

| | Before | After |
| --- | --- | --- |
| First canvas's first frame | 330–720 ms | 367–426 ms |
| Each further canvas's first frame | 362–378 ms | **7.8–9.1 ms** |
| Frames after the first | 8–14 ms | 7–8 ms |

Each canvas the head was drawn on (the overlay and its notch lens, the panel's header and tiles) used to create its own WebGL context, compile the shaders and upload the 25,000 particles. That blocked the page for about 0.36 s per canvas. Now one renderer per page is shared, and each head keeps its own animation. The first canvas still pays the one-time set-up.

Already in place:
- per-frame data is only uniforms, with no buffers re-uploaded;
- bloom only on what emits light;
- quality drops automatically when frames slow down (the glow pass, then the resolution);
- 60 fps while the model writes on all 4 cores (round 3).

Rendering is unchanged (checked visually), and the looks test and UI check pass.

### Round 12 (concurrency)

The model's writing speed on this CPU (Qwen3-4B, 120 tokens, 2 runs each) with other work running alongside:

| Running alongside | Before | After |
| --- | --- | --- |
| Nothing | 4.5–4.9 tokens/s | 4.5–4.9 tokens/s |
| The voice engine making speech nonstop | 1.9 tokens/s | **3.2 tokens/s** |
| The avatar (software WebGL) | 3.35–3.39 tokens/s | 3.54–3.60 tokens/s while a request runs |

- **The voice engine now uses half the cores.** ONNX Runtime took every core, and speech is made while the model is still writing the rest of the reply, which slowed the model by about 60%.
  - With 2 of 4 cores: a 36-character first clause takes 480–586 ms (unchanged), and a 91-character sentence 0.94–1.08 s instead of 0.66–0.69 s. That's still more than 5 times faster than it plays (6.25 s), so playback never waits.
  - The model writes about 70% faster meanwhile.
- **The avatar draws at half the frame rate while a request runs** (30 fps, reusing its last frame in between). Formation, break-up and idle stay at 60 fps. The gain here is about 6%, because the rest of the page's drawing costs CPU too. On the laptop the avatar renders on the GPU, so this matters mainly if Ollama uses the same iGPU.
- Already in place: the chat comes first for the model, housekeeping waits for a quiet spell, background agents give way, and only one model is kept loaded.

### Round 13 (test coverage)

The latency harness covers the remaining cases asked for, as LAT12–18 through the real app:

| Case | What it covers |
| --- | --- |
| LAT12 | A thoughtful question |
| LAT13 | Back-and-forth: a follow-up to LAT12 |
| LAT14 | A long reflective answer |
| LAT15 | A message right after a conversation ended, while its memory pass is pending (it must not get in the way) |
| LAT16 | Switching to MALVEX |
| LAT17 | Back to CLU |
| LAT18 | Recall of an earlier conversation after the switch |

They're checked on the stand-in for routing only (the times there aren't model performance). Each case went to the right mode: MALVEX to its own tool-free path, and the recall carried the earlier conversation (about 630 tokens).

Already covered:
- new conversation, cached follow-up, greeting, diary, memory question, reasoning, research and the multi-step file task (LAT01–11);
- the Hermes background agent (rounds 2 and 8);
- voice (rounds 3, 7 and 12);
- typing a task (D1–D4, round 5).

### Round 14 (verification) and round 15 (acceptance)

**A bug found by verification.** Since round 2, priming the chat prompt restarted itself about every 1.4 s. A prime's own release of the model counted as background work having used it, which scheduled another prime. Each one was cheap, but one landing between turns cut the conversation's cached tail, so a follow-up re-read its history.
- Fixed in round 14: primes have their own slot kind.
- Checked by `e2e` D5: at most one prime over 12 quiet seconds; there are now none.
- The round-14 push failed CI on a test that still expected the old slot kind. That test is updated, and the full suite passes.

**A/B under the same conditions.** The host had become about 30% slower than when the round-3 baseline ran (writing 4.5–4.9 against about 7 tokens/s), so old and new numbers from different times can't be compared. Instead, the round-3 code and the current code were run alternately, 3 times each, on the same real model (Qwen3-4B, llama.cpp, 4-core CPU). Each run was a fresh start with the model cache cleared first. Medians, in seconds:

| Test | First words, round-3 code | First words, now | Done, round-3 code | Done, now |
| --- | --- | --- | --- | --- |
| LAT01 greeting | 1.09 | 1.10 | 3.40 | 4.58 (reply 39 → 65 characters) |
| LAT03 follow-up | 1.93 | **1.17** | 5.36 | 4.32 |
| LAT04 recall recent | 3.20 | **1.14** | 4.58 | **2.78** |
| LAT05 recall older | 5.04 | 4.25 | 7.95 | 10.12 (reply 76 → 158 characters) |
| LAT06 diary | 0.67 | 0.70 | 9.80 | **4.62** |
| LAT07 memory question | 0.58 | 0.58 | 10.05 | 10.41 |

**The full matrix on the current code**, at today's host speed. Medians (p95), in seconds:

| Group | Tests: first words, done |
| --- | --- |
| Conversation | LAT01 1.21, 5.06 · LAT03 1.23, 5.39 · LAT04 2.00, 6.56 · LAT06 0.72, 4.77 · LAT07 0.65, 11.89 |
| Thoughtful and reflective | LAT12 0.66, 7.06 · LAT13 back-and-forth 1.25, 9.29 · LAT14 reflective 1.48, 11.73 |
| During pending housekeeping | LAT15 0.66, 3.69 |
| Switching characters | LAT16 to MALVEX 5.96, 14.99 · LAT17 back to CLU 9.27, 11.77 · LAT18 recall after switching 8.94, 17.03 |
| Tasks | LAT10 reasoning 74.8, 188.7 · LAT11 file task after another task 1.71, 34.8 |

The tasks ran twice each. From round 3 (same day, before the host slowed down), the next task's first words went from 61.7 s to 1.5 s.

**Acceptance: what improved** (this CPU, real model unless noted):

| Area | Change |
| --- | --- |
| First words, new conversation | 92 s originally → about 1 s |
| First words, a task after a task | about 61 s → 1.5–1.9 s |
| First words, a task typed in the ask bar | about 10 s sooner for 8 s of typing |
| Follow-ups and recall within a conversation | about 1.1–1.2 s to the first words |
| Diary acknowledgement | roughly halved (9.8 → 4.6 s) |
| Voice | first audio after the first clause; the model writes about 70% faster while CLU speaks |
| Hermes handoff (stand-in) | about 3 s → 0.8 s; no binary downloaded on every run |
| Avatar | further canvases' set-up 0.36 s → 9 ms |
| Research | a correction's searches run in parallel |

**What didn't improve:**
- Reply writing speed on a CPU, which most totals depend on: 3.5–5 tokens a second here.
- The first task after chatting (about 60–75 s here): it reads the full agent's prompt once.
- Recalling an older conversation (4–5 s to the first words).
- The first message after switching characters (6–9 s): the other character's prompt has to be read.
- Complex reasoning totals: minutes, almost all writing.

**Targets:**

| Status | Targets |
| --- | --- |
| Met on this CPU | First words within 1–3 s for chat, follow-ups, diary, memory, thoughtful and reflective questions; back-and-forth within 3 s for short replies; Hermes start-up |
| Not met on this CPU | Totals for longer replies (diary 4.6 s, memory 10–12 s, reflective 12 s); complex reasoning (minutes); the first task after chatting; character switches |
| Not measurable here | Research (no web in this sandbox; retrieval on CI's live web is 0.9–3.2 s per question) |

**Where the measurements came from:**
- All real-model numbers are from this cloud CPU, not your laptop.
- Hermes timings are from the stand-in model.
- CI's live-web research timings come from GitHub's runners.
- Nothing is measured on the Ryzen AI 7 350 or the Radeon 860M. GPU and NPU acceleration aren't claimed. Run `node e2e/hwbench.mjs` and `node e2e/latency.mjs --runs 5` there.

**New costs:**
- A chat message right after a task re-reads the chat prompt once (about 5 s here).
- A deferred tool that wasn't announced takes one extra short step.
- With voice on, the voice model is loaded at start-up rather than on first use.
- Full sentences take about 1.5 times longer to synthesise (still more than 5 times faster than they play).
- One drawing-cache canvas per head while a request runs.

No regressions remain in the full test suite or the UI check.

### Targets

| Target | Here (4-core cloud CPU) | Your laptop |
| --- | --- | --- |
| Greeting, chat, diary, memory: 1–3 s to the first words | **Met within a conversation (1.2 s); not for a new conversation's first message (6–16 s)** | **Not measured** |
| Thoughtful 2–5 s, reflective 3–8 s, complex 5–15 s | Not met here for the full agent (minutes on this CPU) | Not measured |
| Research 2–15 min | Not measured (no web search in this sandbox) | Not measured |

Why not here: this CPU reads a prompt at about 40 tokens a second and writes about 5 a second. A Ryzen AI 7 350 (8
Zen 5 cores) with the Radeon 860M should be several times faster, but that is a guess until it's measured: run
`node e2e/latency.mjs --runs 5` there with `E2E_PRIMARY` set to your Ollama or LM Studio model.

## 4. The three characters

- **CLU** (the assistant): every tool, skill, connection and agent; your memory.
- **MALVEX** (was ULTRON, renamed as you asked) and **ISHA**: companions, chat only.
- **Enforced in code**: their turns get a tool-free agent with no handoff, no web research, no agents, no morning
  brief; and **every one of CLU's tools refuses to run** while either is active (wrapped where tools execute, after the
  last tool is added).
- **Their own memory**: conversations are kept per character; their memory pass writes to their own notes
  (`companions.json`), never to CLU's memory; they never see CLU's facts.
- **ISHA and CLU**: after ISHA talks with you (at most twice a day), CLU writes her a short note from what it knows,
  told not to include keys, accounts, addresses, health, money, legal matters or others' private matters. It's kept in
  her memory, listed in the panel (Memory → Companions) and can be deleted. That's the only path from CLU's memory to
  her; nothing reaches MALVEX.
- **Their private talks**: after you've been away 20 minutes, at most every 6 hours, CLU talks with one of them (in
  turn) for four short lines, in the background (gives way to you at once); kept in a journal both can remember;
  switchable in the panel.
- Looks saved before map over: the CLU globe → CLU, Ultren → MALVEX, Sarah → ISHA, the rest → CLU. Classic, GlayOS,
  Anime Girl, Adrian and Rita X are removed (art, greetings, labels, tests). MALVEX and ISHA use Ultren's and Sarah's
  art as placeholders.

**Tested**: unit (`companions.test.mjs`, `looks.test.mjs`); **stand-in** (real sidecar, a fact seeded in CLU's memory):
CLU's request contained it, **MALVEX's didn't**; MALVEX's requests carried **0 tools** and asking for one ran nothing;
back with CLU, CLU's conversation had none of MALVEX's turns. **Not tested with a real model**: the companions'
personalities, the ISHA note's actual content, a private talk.

## 5. CLU's face

**What was wrong (your correction).** The first version sampled the reference image's brightness into a cloud of
points on a dome and laid two bright eye strips over it. Nothing in it knew what a forehead, brow, cheek or jaw was,
so there was no mask: the angular plates, the central structure and the recessed apertures were lost, and every
expression could only change the two strips. Constant noise, band glitches and the debris sampled with the face made
it look unstable.

**What it is now.**
- **A structure, not a picture.** `tools/clu-head-from-reference.py` builds the mask from 16 authored, symmetric
  armour plates (crown, forehead, temple fins, brows, central ridge, recessed sockets, cheeks, muzzle, jaw, chin).
  Each plate is a facet of the head with its own depth and surface normal. The brows overhang the sockets, the fins
  stand out, and dark one-cell seams separate the plates. The left half is computed and mirrored, so the face is
  exactly symmetric (tested: region, depth and mirrored normal of every particle). Only the outline and the lit
  structure lines come from your reference; the floating debris is left out. It generates 14,142 face particles (2,136
  on plate edges) and 348 for the grin, 10 bytes each: position, depth, normal, region, edge, colour.
- **Renderer** (`roamies/clu-avatar.js`, WebGL2):
  - It draws every particle as a small bevelled cube, depth-tested.
  - Lighting is symmetric: two key lights above, a cool fill from below, a specular highlight and cyan at grazing
    angles.
  - The reference's structure lines and the plate edges are emissive. The eyes' light spills onto the brows and
    cheeks.
  - Bloom is a separate pass, applied only to what emits light.
  - The sockets are darkened recesses.
  - Each cube's brightness varies slightly, so the surface reads as particles; the variation is fixed and does not
    flicker.
- **Made of pixels and bits (second pass).**
  - The grid is finer: 220 particles across instead of 180, so there are 21,150 face particles.
  - Each larger plate now has a fine panel line inset along its outline.
  - Plates are drawn as clean square pixels with a thin gap between them and no random sparkle.
  - A layer of glowing 0s and 1s (5x7 digits) sits over the surface and moves with the plates. A digit flips now and
    then, and they brighten on the lit lines and as a scan line sweeps down the face every 7 s.
  - The debris around the head and the fragments that stream in and break away are 0s and 1s too.
  - Digits are drawn only where there's room for them to read (7 px or more). On the face at the small in-app size
    the plates are pixels alone; around the head and in flight, the bits are kept at least 7 px.
  - The test page shows 25,378 particles in all: 21,150 face, 510 grin, about 1,300 bits, 2,112 eye and 340 debris.
- **Eyes are apertures.** Each eye is a shape: an inner and an outer end, plus a top and a bottom edge through five
  points, filled with 1,056 particles. A thin eye is a blade with a hot core; an open eye is an octagonal lens with a
  bright rim. Blinks bring the lids together.
- **Expressions are the face's own geometry.** Each one sets a shape for each eye and a move for each plate (shift,
  rotation about the plate's centre, depth), mirrored by default. Examples:
  - Angry: the brows turn inner-end down and drop, the cheeks rise, the temple fins angle.
  - Surprised: the brows lift, the fins flare, the jaw and chin drop and open the seams.
  - Annoyed and skeptic: one brow and one eye differ from the other side; the structure stays symmetric.

  The change starts at the eyes and ripples outward. The particles of the moving plates loosen and settle back, which
  is CLU reshaping himself. Each emotion has its own timing:
  - anger snaps (0.12–0.18 s);
  - surprise jolts and overshoots;
  - sadness and awe settle slowly (about 1–1.3 s).
- **All 20 chart expressions plus the grin:** neutral, blink high, blink low, happy, squint-glee, worried,
  focused/determined, annoyed, sleepy, suspicious, skeptic, sad looking down, sad looking up, surprised, scared, awe,
  frustrated/bored, unimpressed, angry and furious. Menace (the grin) is only the scare tactic. No mood produces it
  (tested). It appears the first time CLU meets you and when you ask. There is no mouth, lips or nose at any other
  time, and no expression is just two lines (tested: every expression except neutral moves plates).
- **Formation:**
  1. Fragments stream in from different directions, one stream per plate, accelerating and converging.
  2. The silhouette edge arrives first, then the crown and forehead, fins, ridge and brows, cheeks, muzzle and jaw,
     and finally the sockets.
  3. The particles settle with a small damped overshoot.
  4. The eyes light last (3.4 s in total).
- **Disassembly** happens when the kit sends CLU away:
  1. The eyes go dark.
  2. The plates crack apart along the seams.
  3. The particles break outward, accelerating, starting from the inside, with the silhouette last (1.6 s).

  It never simply fades. The kit now leaves the entrance and exit to the head: there is no CRT squash and no
  materialise spray over it, and it holds the "leaving" state until the break-up has played. The setup guide waits
  1.35 s, not 0.62 s, before CLU re-forms.
- **Idle:**
  - The face holds solid.
  - About 460 debris cubes drift slowly around the silhouette, each at its own depth.
  - Now and then a single particle detaches and returns.
  - The face breathes slightly and turns toward the cursor.
  - It blinks every 3–7 s, sometimes twice.
  - There are no band glitches.
  - Fear and fury shake each plate as one piece.
  - Speech moves the jaw and chin plates and brightens the eyes.
- **Fallbacks:**
  - With reduced motion, the face is already formed, nothing flies and expressions change at once.
  - Without WebGL2, the face is drawn once in 2D with the same lighting and the current expression's eye shapes.
  - If frames come slower than 20 per second for 2 s, it drops the bloom pass, then the resolution. `stats()` reports
    the frame rate, the main-thread time and the quality level.

**Screenshots.** These are in `CLU-2/docs/avatar/`, captured with headless Chromium and software WebGL, not by hand:
- `app-expressions.jpg` and `app-expressions-more.jpg`: the actual setup guide, every expression, cropped to the
  head.
- `app-form-leave.jpg`: the setup guide's formation at 0.5, 1.1, 1.7, 2.3 and 3.0 s, and the break-up after "Let's go".
- `neutral-vs-reference.jpg`, `closeups.jpg` and `closeup-form-leave.jpg`: the same renderer at a large size on a
  test page, for comparison with your reference.
- `fallbacks.jpg`: reduced motion and no-WebGL.
- `detail-pixels-and-bits.jpg`: a close crop showing the pixels, panel lines and 0/1 digits.

**Compared with your reference:** the plate architecture, the symmetric structure, the forehead and crown lines, the
recessed eye band, the cheek and jaw line work and the slanted blade eyes are there. It is still less dramatic than
your image:
- the metal is greyer and less contrasted;
- the temple fins are smaller;
- the silhouette edge is stepped at this resolution (a grid of 180 particles across);
- the debris is sparser.

I'm not claiming visual acceptance: that is your call from the screenshots and the running app.

**Performance (measured here, software WebGL on a 4-core cloud CPU, no GPU):**

| Where | Frame rate | Main-thread time per frame | Particles | Drawing size |
| --- | --- | --- | --- | --- |
| Setup guide | 56–60 fps | 12.6–13.8 ms | 25,378 | about 300 px |
| Close-up test page | 21–25 fps | 35–42 ms | 25,378 | 2,046 px at 2x |

On a GPU the per-particle work moves off the CPU. **Not measured:** the Radeon 860M, WebView2 and the installed app.
MALVEX and ISHA still use the old characters' art as placeholders.

## 6. Voice

Supertonic 3 unchanged. **CI on `f7e6d0e`**: Windows installer 32/32 installed-app checks, including the installed
app speaking (M1, F1, F2 Hindi; 0.42–0.72 s a sentence; RTF 0.2–0.33; load 1.4 s; 528 MB); the real-model test on
Windows; voice settings kept across a restart. End-to-end jobs all passed. The new modes don't touch the voice
pipeline (`speaker.mjs` unchanged).

## 7. Tests

- **unit**: all pass (`npm test`), with new `convo`, `hermes` and `companions` tests. Changed: `looks` (three
  characters instead of eight), `prompt` and `factcheck` (four source patterns now include the companion guards: same checks),
  `agenthome`/`arabic` earlier. The known `edittools` lock-timeout flake failed once and passed on rerun.
- **stand-in**: Conversation Mode CM1–CM4 (paths, handoff, shared history), companions P1–P4, Hermes bridge (write,
  escape refused, key refused), voice settings.
- **browser**: `e2e/ui-check.cjs` passes (all pages at 560×560 and 420×520, fonts, voice picker, reduced motion, ask
  bar); the head's states.
- **real model, here**: the latency runs above; Hermes reached the model (tool use not verified, §2).
- **CI**: only the pushed voice/redesign commits (all green). None of this round has run on CI.
- **Not verified**: anything on your laptop; the installed app with these changes; Hermes with a real model using tools;
  the companions' quality; research latency; GLM.

## 8. Research correctness

Unchanged code. Known wrong answers stay listed in `TEST-REPORT.md` (W2's "not a Primarch" claim shown; Full W2
denying Jaghatai Khan is a Primarch; W3 naming 0 of 18). A lookup can now be answered in Conversation Mode after the
app's own research: the sources still ride along and the same evidence check runs on the answer.

## 9. Changed files

New: `convo.mjs`, `companions.mjs`, `hermes.mjs`, `hermesrun.mjs`, `hermesbridge.mjs`, `roamies/clu-avatar.js`,
`roamies/clu-head-data.js`, `tools/clu-head-from-reference.py`, `art/clu-reference-*.png`, `art/clu-emotion-chart.jpg`, `e2e/latency.mjs`, tests
`convo`, `companions`, `hermes`; `AUDIT-PHASE-A-B.md`, this report.
Changed: `sidekick.mjs`, `store.mjs`, `agents.mjs`, `local.mjs`, `e2e/run.mjs`, `e2e/mocks/mock_openai.py`,
`roamies/10-dither.js`, `core.js`, `host.js`, `notch.js`, `people.js`, `panel/panel.js`, `panel.css`, `index.html`,
`onboarding/onboarding.js`, `index.html`, `desktop.html`, tests `looks`, `prompt`.

## 10. Still to do or decide

- Measure on the laptop; tune Conversation Mode's prompt and the model there.
- Hermes with a real model's tool calls (Ollama/LM Studio); an installer step for it, if you want one.
- MALVEX's and ISHA's own avatars (placeholders now); their own voices (they share CLU's).
- Telegram or other remote access (not started).
