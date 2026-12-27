# CLU performance overhaul: report (first round)

Not committed or pushed: the brief asks for review first. Everything below was measured in this cloud container unless
it says otherwise. It is not your laptop: 4 virtual cores (Intel Xeon, 2.1 GHz), 15 GB, no GPU, Linux.

Statuses: **PASS** (verified here), **PARTIAL**, **NOT TESTED** (not exercised), **BLOCKED** (needs something this
container doesn't have).

## 1. Stage 0: audit

**The installer matches the audited code.** The current download (`clu-dev`, "CLU development build (3feea56)") was
built from commit `3feea56`, which is the branch head this audit started from. The working tree was clean before this
round. The original code is kept untouched in a separate checkout for comparisons (a `git worktree` at `3feea56`).

**Bottlenecks still there, by class:**

| # | Where | What waits | Class | This round |
| - | ----- | ---------- | ----- | ---------- |
| 1 | A local model reading the prompt on the processor | ~65 tokens/s here: the chat prompt (~550 tokens) takes ~9 s before the first word; a tool request (~9,000 tokens, 38 tools) takes minutes | Model prefill (CPU) | Measured (§3.4–3.5). Flash attention: mixed on this CPU (better on a chat prompt; on a tool prompt slightly sooner first token, slower writing). Conversation Mode already keeps ordinary chat off the tool prompt |
| 2 | One watchdog limit for everything: 10 minutes for a model on this computer, 2 minutes online, whether the model had started or not | A model that stops mid-answer kept the user waiting the whole limit, then the library retried it twice | Retry loop / timeout policy | **Fixed** (§2.1): reading and writing limits. Mid-answer stall 483 s → 60 s |
| 3 | The app's own web search before an answer waited up to 45 s (and 30 s for a correction's second search) | A slow or hanging search engine held the answer | Network / tool execution | **Fixed**: 15 s and 10 s; past that the answer goes ahead and says the search didn't finish (as when a search fails) |
| 4 | Retries counted twice through Free Claude Code: FCC tries a failing provider twice, then the agent retried the whole request up to twice more | Up to 6 provider calls | Provider queue / retry loop | **Fixed**: through FCC the agent retries once (at most 4 calls); one budget |
| 5 | "What time is it?" and "what's the date?" went to the model | A full model call (seconds to minutes on a CPU model) | Prompt construction / model call | **Fixed**: answered from the clock in 4–14 ms; only the plain question |
| 6 | Prompt prefix reuse | Measured, not a bottleneck: each chat request repeats the one before it from the start, and only the new message is new (93–94%); tool requests likewise (97%) | Prompt construction | No change needed (§3.3) |
| 7 | Screenshots for vision are capped at 1,568 px on the long side | On a local vision model that is ~2,000 image tokens | Model prefill | Not changed: a smaller cap for local models needs a vision model to check OCR accuracy (not downloaded: needs your approval) |
| 8 | Whole-request deadline (30 min), per-tool timeouts, background requests yielding to the chat (`localslot.mjs`), the interface never left busy | Already in place | — | Kept as they are |

## 2. Changes (stage 1)

### 2.1 Reading and writing limits (`budget.mjs`, new)

A request now has separate deadlines for what it is waiting for:

- **Reading** (until the first token, and again after each tool, while the model reads the tool's result): sized to
  the prompt and this model's measured reading speed: 1.6 × the expected time + 20 s, within 45 s – 10 min on this
  computer and 60 s – 150 s online. The reading speed is learned per model from each first token (`read_rate` log line).
- **Writing**: once the model is writing, 60 s of silence on this computer (45 s online) ends it. A model that has
  started doesn't go quiet for minutes; it has failed.
- A running tool still pauses the watchdog (it may be waiting on you). The whole-request limit (30 min) is unchanged.
- The message says which it was: "started answering, then stopped" for a writing stall.
- Tests that set `CLU2_STALL_MS` / `CLU2_LOCAL_STALL_MS` keep the old single limit, so the existing end-to-end tests
  behave as before.

### 2.2 The pre-answer search: 15 s and 10 s instead of 45 s and 30 s (`sidekick.mjs`, `budget.mjs`)

### 2.3 One retry budget through Free Claude Code (`sidekick.mjs`)

FCC already tries a failing provider twice (`fcc.rs`, `PROVIDER_MAX_ATTEMPTS=2`), so the agent's own retry budget is 1
there instead of 2. Other providers keep 2.

### 2.4 The time and the date without a model call (`identity.mjs`, `sidekick.mjs`)

Same rule as the identity answers: only when that is the whole question. "What time is it in Tokyo?", "what's the date
of the election?", "what day is my meeting?" and "what time does the shop close?" still go to the model.

## 3. Measurements

### 3.1 Stalls, through the real sidecar (stand-in model, not a real model)

A stand-in model that writes three words and goes silent, and one that never starts. Same machine, same settings, the
original code (`3feea56`) against this round's.

| Case | Original | This round |
| ---- | -------: | ---------: |
| Writes "Let me think about", then silence | **483 s**, retried twice, the partial text repeated twice with "(That was cut off; trying again.)" | **60 s**, one clean "started answering, then stopped" message (PASS) |
| Never starts (a ~3,000-token chat prompt) | 600 s (the fixed limit, from the code) | **140 s** (sized to the prompt; PASS) |

One run each: these are timer-driven (the limit is the result), so 20 runs would repeat the same number.

### 3.2 Answers without a model call, through the real sidecar (no model reachable)

| Question | Answered in | Went to the model |
| -------- | ----------: | ----------------- |
| What time is it? | 14 ms ("It's 5:28 PM.") | no |
| What is the date today? | 4–7 ms ("It's Sunday, December 27, 2026.") | no |
| What time is it in Tokyo? | — | yes (correct) |

### 3.3 Prompt reuse between requests, through the real sidecar (recording stand-in)

| Requests | Same as the one before, from the start |
| -------- | -------------------------------------- |
| 3 chat messages (Conversation Mode, no tools, ~2,000 characters) | 93%, 94%: only the new message differs |
| A chat message after a tool request | the chat prompt continues where the last chat request ended (2,192 of 2,494 characters: the rest is the new exchange) |
| 3 tool requests (38 tools, ~33,000 characters) | 97%, 97% |

So a model server that keeps its prompt cache (Ollama, llama.cpp, LM Studio) re-reads only the new message. This was
built in an earlier round (Conversation Mode); measured again here, no change needed.

### 3.4 Inference settings (stage 3), llama.cpp on this processor

Model: Qwen3 4B Instruct 2507, Q4_K_M (the GGUF file already here; nothing downloaded). llama-cpp-python 0.3.20,
4 threads, 8,192 context, greedy decoding, KV cache cleared before every run, a fresh process per setting. 20 runs
each. `e2e/infbench.py` (new) is the script.

Chat-sized prompt (584 tokens):

| Setting | Load | First token median / p95 / max | Prompt reading (median) | Writing median / slowest 5% / max | Peak memory |
| ------- | ---: | -----------------------------: | ----------------------: | --------------------------------: | ----------: |
| Control (f16 KV cache, no flash attention) | 1.4 s | 9.04 / 9.62 / 10.39 s | 64.6 tok/s | 7.93 / 7.15 / 8.57 tok/s | 6.16 GB |
| Flash attention | 1.2 s | **8.52 / 8.80 / 9.04 s** | **68.6 tok/s (+6%)** | **8.93 / 7.98 / 9.19 tok/s (+13%)** | 6.15 GB |
| Flash attention + q8_0 KV cache | 1.0 s | 10.82 / 11.54 / 11.54 s | 54.0 tok/s (−16%) | 7.94 / 6.93 / 8.46 tok/s | **5.63 GB (−0.53 GB)** |
| Flash attention + prompt-lookup speculation (10 draft tokens) | 1.6 s | 12.55 / 13.62 / 14.98 s | 46.7 tok/s | 4.21 / 3.43 / 5.19 tok/s (−53%) | 7.04 GB |

What this says, for this CPU:

- **Flash attention helps on a chat-sized prompt** (faster reading and writing, no memory cost), but with a
  tool-sized prompt it reaches the first token a little sooner and writes 8% slower (§3.5). It is not a clear win on
  this CPU; your laptop needs its own measurement before recommending it.
- **The 8-bit KV cache** saves half a gigabyte but reads slower here. On a 32 GB laptop memory isn't the limit, so
  it isn't worth it for chat; it matters only for very long contexts.
- **Prompt-lookup speculation is slower** for ordinary conversation: replies rarely repeat the prompt, and the
  library has to keep every logit to use it. It helps only when the output copies the input (rewriting a file); not
  measured here.
- **Text**: with flash attention, greedy replies differ from the control's in 18 of 20 runs (different arithmetic
  order). That is not a quality judgement either way; accuracy needs its own test set (not done).
- **Peak memory** includes the model file mapped into memory (2.5 GB).

### 3.5 Tool-sized prompt (2,926 tokens), 20 runs each

| Setting | Load | First token median / p95 / max | Prompt reading (median) | Writing median / slowest 5% / max | Peak memory |
| ------- | ---: | -----------------------------: | ----------------------: | --------------------------------: | ----------: |
| Control | 1.6 s | 60.9 / 71.1 / 73.7 s | 48.0 tok/s | 5.92 / 5.08 / 6.90 tok/s | 6.34 GB |
| Flash attention | 1.5 s | 58.6 / 63.4 / 65.9 s (−4%, p95 −11%) | 49.8 tok/s | 5.44 / 4.46 / 6.46 tok/s (−8%) | 6.15 GB |

The real full-agent prompt is about 9,000 tokens (33,000 characters with 38 tools, §3.3): at ~48 tokens/s that is about
three minutes before the first word on this CPU, whatever the setting. That is why ordinary chat goes through
Conversation Mode (~550 tokens) and only tool requests carry the full prompt.

### 3.6 CLU's own overhead per request, original against this round (stand-in model, 20 runs each)

`e2e/latency.mjs`, same machine, one build after the other. Milliseconds: first text median / p95, end median / p95.

| Test | Original (`3feea56`) | This round |
| ---- | -------------------: | ---------: |
| LAT01 greeting | 49 / 60, 300 / 311 | 62 / 74, 312 / 323 |
| LAT01 again, run 2 | 65 / 91, 318 / 340 | 58 / 62, 308 / 312 |
| LAT02 simple factual question (search attempt fails here) | 1,590 / 1,605 | 1,613 / 1,626 |
| LAT03 follow-up | 17 / 19, 269 / 270 | 21 / 29, 273 / 281 |
| LAT07 memory question | 12 / 14, 264 / 266 | 14 / 18, 266 / 270 |

The two LAT01 runs show the noise between runs (±15 ms) is larger than any difference between the builds: this round
adds no measurable overhead. The stand-in streams for ~250 ms, which is most of "end".

## 4. Hardware compatibility

| Hardware | Status |
| -------- | ------ |
| This container: 4 Xeon cores, no GPU | Measured (§3) |
| Your EliteBook: Ryzen AI 7 350 CPU | **NOT TESTED**: not connected to this session. `e2e/infbench.py` and `e2e/hwbench.mjs` are ready to run there |
| Radeon 860M through Vulkan | **BLOCKED**: no GPU here. Not assumed to be faster; `e2e/hwbench.mjs` measures Ollama's CPU against its default (GPU when it can) on the laptop |
| ROCm, CUDA | Not assumed; not used |
| NPU (XDNA 2) | Not used by Ollama or llama.cpp; nothing here claims otherwise |

What CLU can set and what it can't: CLU talks to Ollama, LM Studio or a llama.cpp server that you run; it doesn't
start them with its own settings. Flash attention is a server setting (Ollama: the `OLLAMA_FLASH_ATTENTION=1`
environment variable before Ollama starts; llama.cpp: `--flash-attn`). I haven't changed anything on your computer.

## 5. Failure and recovery

| Failure | What happens now | Evidence |
| ------- | ---------------- | -------- |
| Model stops mid-answer | Ended after 60 s (45 s online), one message, no duplicated partial text | Real sidecar, stand-in (§3.1) |
| Model never starts | Ended after a limit sized to the prompt (140 s for 3,000 tokens here) | Real sidecar, stand-in |
| A tool runs long | Watchdog paused while it runs; reading limit starts again after it | Unit test (`test/budget.test.mjs`) |
| Pre-answer search hangs | Given up after 15 s; the answer says the search didn't finish | Unit test; not run against a hanging engine |
| 429 / 5xx through FCC | FCC tries twice, the agent once more, then the backup model or a clear message | Unit test for the budget; no live 429 here |
| Whole request too long | 30-minute deadline, unchanged | Existing tests |

## 6. Stages not done this round

| Stage | Status | Why |
| ----- | ------ | --- |
| 3: AWQ, GPTQ | NOT STARTED | They are GPU formats for vLLM and Transformers, not what Ollama, LM Studio or llama.cpp load. For GGUF, the equivalents are the k-quants and importance-matrix quants. Comparing them means downloading other quantisations of the model (needs your approval) |
| 3: LoRA | NOT STARTED | Needs a curated CLU dataset first, as the brief says |
| 3: draft-model speculation | NOT STARTED | Needs a second, small model downloaded |
| 3: Vulkan on the 860M | BLOCKED | No GPU here |
| 4: vision pipeline | NOT STARTED | No vision model here; downloading one needs your approval. Screenshots are already shrunk to 1,568 px before sending |
| 5: structured drawing | Already in place | The schema check sends problems back to the model to fix; the overlay places labels so they don't overlap other labels or marked areas; repeated failing calls end the request (tool-failure guard). No change |
| 5: raster image generation | NOT STARTED | Needs a Stable Diffusion model downloaded (approval) |
| 6: voice concurrency | NOT TESTED | The Supertonic voice model isn't installed in this container |
| 7: acceptance tests | PARTIAL | §7 |

## 7. Acceptance tests (stage 7)

| # | Test | Status |
| - | ---- | ------ |
| 1 | Greetings and identity | PASS (real sidecar; earlier round + time/date now) |
| 2–4 | Conversation, long conversations, follow-ups | PARTIAL: prompt reuse measured with a stand-in; no real-model quality run this round |
| 5 | Memory and recall | Existing tests pass (full suite, §8) |
| 6 | Complex reasoning | NOT TESTED with a real model this round |
| 7–8 | Web search, failed search engines | Bound unit-tested; live search is blocked in this container |
| 9–10 | HTTP 429/5xx, provider unavailable | Budget unit-tested; existing watchdog and routing tests pass |
| 11 | Local model unavailable | PASS (real sidecar: "isn't running" message at once) |
| 12 | Tool-call failures | Existing tool-failure guard tests pass |
| 13–14 | Image understanding, screenshot pointing | NOT TESTED (no vision model) |
| 15 | Structured drawing | Existing tests pass |
| 16 | Image generation | NOT STARTED |
| 17 | Voice during inference | NOT TESTED |
| 18 | Concurrent background agents | Existing slot tests pass |

## 8. Regression

| Check | Result |
| ----- | ------ |
| Full unit suite (`npm test`), including the new `budget` and time/date tests | PASS |
| Panel and overlay UI check (`e2e/ui-check.cjs`, Chromium) | PASS |
| The existing watchdog, agent-stream, fact-check and research tests | PASS |
| Installed Windows app | NOT TESTED this round: no installer built (the brief says after acceptance) |

## 9. Files changed

- `CLU-2/showcase/tauri/sidecar/budget.mjs` (new): reading and writing limits, learned reading speed, the phased watchdog, the pre-answer search bounds.
- `CLU-2/showcase/tauri/sidecar/sidekick.mjs`: uses them; one retry budget through FCC; time and date answers.
- `CLU-2/showcase/tauri/sidecar/identity.mjs`: the time and date questions and answers.
- `CLU-2/showcase/tauri/sidecar/test/budget.test.mjs` (new), `test/identity.test.mjs` (time and date).
- `CLU-2/showcase/tauri/sidecar/e2e/infbench.py` (new): the inference benchmark.
- `docs/overhaul/PERFORMANCE-REPORT.md` (this file).

No installer was built: the brief says after acceptance.
