# CLU performance overhaul: report

Round 1 was committed as `a25b8ad` (installer built and published, §10). Round 2 (vision, quantisations, image
generation) follows your go-ahead to continue without waiting; the models it downloaded are listed in §11. Everything below was measured in this cloud container unless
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
| 7 | Screenshots for vision are capped at 1,568 px on the long side | On a local vision model that is ~2,000 image tokens, and its image encoder takes ~100 s of that on this CPU | Model prefill (vision encoder) | **Fixed for models on this computer**: 1,024 px (§3.7); online models keep 1,568 px |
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

### 3.6b Quantisations of the same model: speed and accuracy (stage 3)

Qwen3 4B Instruct 2507 in four GGUF quantisations (three downloaded for this), the current Q4_K_M as the control.
`e2e/quantbench.py` (new): 24 questions with one right answer (arithmetic, units, facts, dates, careful reading) and 8
requests that need a tool call (web search, read a file, a reminder, a screenshot), each checked by a rule, greedy
decoding. The medians are over all 32 prompts.

| Quantisation | File | Questions right | Tool calls right | First token (median) | Writing (median) |
| ------------ | ---: | --------------: | ---------------: | -------------------: | ---------------: |
| **Q4_K_M (control, current)** | 2.50 GB | 19 / 24 | **8 / 8** | 0.94 s | 5.73 tok/s |
| Q8_0 | 4.28 GB | 20 / 24 | 8 / 8 | 0.89 s | 6.27 tok/s |
| IQ4_XS | 2.27 GB | 19 / 24 | 6 / 8 | 0.81 s | 5.69 tok/s |
| Q3_K_M | 2.08 GB | 22 / 24 | **4 / 8** | 1.91 s | 5.51 tok/s |

- **Below 4 bits, tool calls break** (Q3_K_M: half of them wrong or malformed), and CLU runs on tool calls. IQ4_XS
  already loses two of eight.
- Q3_K_M's 22/24 on the questions is within the noise of a 24-question set: one or two answers either way.
- Q8_0 is a little more accurate here and writes 9% faster on this CPU, at 1.8 GB more. On a laptop, where memory
  bandwidth limits writing, a bigger file is usually slower; it needs measuring there.
- **Keep Q4_K_M as the default.** Q8_0 is the option if the laptop shows it isn't slower there.
- AWQ and GPTQ are GPU formats for vLLM and Transformers; Ollama, LM Studio and llama.cpp load GGUF, where the k-quants
  and importance-matrix quants (IQ4_XS above) are the equivalents.
- Every model missed some of the same questions: 17 × 23 (all but Q3_K_M said 401), "3 apples, eat one, buy 4" and
  "Wednesday + 10 days". A 4B model answering in one step gets simple arithmetic wrong; that is a model limit, not a
  quantisation one.

### 3.7 Vision (stage 4): how big a screenshot a local vision model needs

Qwen2.5-VL 3B Instruct (Q4_K_M, with its 8-bit image encoder; downloaded for this), llama-cpp-python, 4 threads, flash
attention, greedy. The screenshot is CLU's own panel at 1,568 × 980, with the true positions of its controls taken from
the page. `e2e/visbench.py` (new). One run per question: greedy decoding gives the same answer every time, and each run
takes up to two minutes here.

Pointing: "Locate the X control", scored a hit when the centre of the box it gives lands inside the control.

| Long side | Image tokens | Time per question | Pointing (Archive, Speaking, Show list, New chat) | Reading all the text |
| --------: | -----------: | ----------------: | ------------------------------------------------- | -------------------- |
| 1,568 px | 1,960 | 111–141 s (the image encoder alone ~90–105 s) | 4 of 4 | **failed**: it returned "." |
| 1,280 px | 1,334 | 65 s | not run | **failed**: "." |
| 1,024 px | 851 | 40–55 s | 4 of 4 | 41% of the visible words, run together without spaces |
| 768 px | 459 | 24–36 s | 3 of 4 (New chat put on Show list's row) | 65% of the words, with some invented ("v8.9.0", "I don't know what this error means") |

So on a processor, 1,024 px is 2.5× faster than 1,568 px with the same pointing, and the 3B model can't read the
full-size image at all. 768 px is faster again, but it starts pointing at the wrong row and inventing text. **Change:**
screenshots for a model on this computer are 1,024 px on the long side; online models keep 1,568 px (`tools.mjs`
`shotMax`, set in `sidekick.mjs`). Clicks and drawing are mapped from the real image size, so they line up either way.
Linux's screenshot is shrunk in the Rust shell and stays 1,568 px (not rebuilt here).

Reading text with a 3B model on a CPU is poor at any size: OCR for screen text should come from Windows UI Automation
and an OCR engine, with the vision model for what those can't give. That is the next vision step; not done.

### 3.8 Pictures (stage 5): Stable Diffusion 1.5 on this computer

Stable Diffusion 1.5 (GGUF, 8-bit and 4-bit; downloaded for this, CreativeML OpenRAIL-M licence), run by
stable-diffusion.cpp through its Python binding (built here). 512 × 512, 20 steps.

| Run | Time | Notes |
| --- | ---: | ----- |
| 8-bit model, 4 cores, nothing else running | **507 s** | The picture is good (a lighthouse at sunset, as asked) |
| 4-bit model, 2 cores, lower priority, with the chat model running beside it at the start | ~19 min | How CLU runs it (all cores but two, below normal priority) |

The chat model **while a picture is being made** (two cores, lower priority), 10 runs, against the 20 runs alone:

| | Alone | With a picture being made |
| - | ----: | ------------------------: |
| First token (median / p95) | 9.04 / 9.62 s | 10.49 / 11.36 s (+16%) |
| Writing (median) | 7.93 tok/s | 6.79 tok/s (−14%) |

**Through the real sidecar** (stand-in chat model, the real picture maker, `e2e/mocks/mock_openai.py`'s scripted
`make_image` call): the picture request was answered in 0.25 s ("started"); "Hi CLU, how are you?" and "What should I
cook tonight?", asked while the picture was being made, were answered in 0.50 s each; 19.6 minutes later (two cores,
with the full test suite running at the same time) CLU said "Your picture is ready" and the picture was in
Pictures/CLU (`evidence/picture-sidecar-sd15.png`). PASS.

Here the chat model uses all 4 cores, so the two compete; your laptop has 8 cores and 16 threads, so they should
compete less (not measured).

**Change: CLU can make pictures** (`imagegen.mjs`, new; the `make_image` tool):

- It runs stable-diffusion.cpp's `sd` program in its own process, below normal priority, on all cores but two; the
  model loads in that process and leaves with it.
- One picture at a time: a second request is told one is already being made. Stop (`cancel`) ends it, and nothing is
  left behind.
- **It doesn't hold up the conversation**: the tool returns at once; CLU says when the picture is ready (in
  Pictures/CLU) and opens it.
- It is offered to the model only when the program and a model are on this computer (in the data folder's
  `imagegen` folder, or set in settings as `imageGen.bin` and `imageGen.model`). Nothing is downloaded by CLU, and
  for anyone who hasn't set it up nothing changes: no new tool in the prompt.
- Diagrams, charts, molecules and maps stay with `draw` (exact, checked); pictures are for pictures.

Not done: a download button for the program and the model (they must be put in place by hand for now), a progress
display, Windows testing. The `sd` program couldn't be downloaded here (GitHub refuses that repository from this
session), so the tests used a stand-in `sd` with the same arguments that runs the real model through the binding.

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
| 3: quantisations | DONE (§3.6b) | GGUF Q8_0, Q4_K_M, IQ4_XS and Q3_K_M compared on speed, answers and tool calls. AWQ and GPTQ are GPU formats CLU's model servers don't load |
| 3: LoRA | NOT STARTED | Needs a curated CLU dataset first, as the brief says |
| 3: draft-model speculation | NOT STARTED | Needs a second, small model downloaded |
| 3: Vulkan on the 860M | BLOCKED | No GPU here |
| 4: vision pipeline | PARTIAL | Screenshot size measured with a real local vision model and set per model (§3.7). Not done: OCR plus Windows UI Automation combined, region crops, image-analysis cache, a separate vision model feeding the main one |
| 5: structured drawing | Already in place | The schema check sends problems back to the model to fix; the overlay places labels so they don't overlap other labels or marked areas; repeated failing calls end the request (tool-failure guard). No change |
| 5: raster image generation | PARTIAL (§3.8) | Works through the real sidecar with a real SD 1.5 model; no download button; not tested on Windows |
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
| 13–14 | Image understanding, screenshot pointing | PARTIAL: one real screenshot, real local vision model (§3.7); not photos, not on Windows |
| 15 | Structured drawing | Existing tests pass |
| 16 | Image generation | PARTIAL: real model through the real sidecar (§3.8), with a stand-in chat model |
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
- `CLU-2/showcase/tauri/sidecar/tools.mjs`: the screenshot cap as an option (`shotMax`; helper, Windows and macOS paths).
- `CLU-2/showcase/tauri/sidecar/e2e/visbench.py`, `e2e/quantbench.py` (new): the vision and quantisation benchmarks.
- `CLU-2/showcase/tauri/sidecar/imagegen.mjs` (new), `test/imagegen.test.mjs` (new): the picture maker and its queue.
- `CLU-2/showcase/tauri/sidecar/sidekick.mjs`: the `make_image` tool, offered only when set up.
- `CLU-2/showcase/tauri/sidecar/e2e/mocks/mock_openai.py`: a scripted `make_image` call for tests.
- `docs/overhaul/PERFORMANCE-REPORT.md` (this file).

No installer was built: the brief says after acceptance.

## 10. Release

| Commit | What | Windows build | Download |
| ------ | ---- | ------------- | -------- |
| `a25b8ad` | Round 1: reading and writing limits, bounded pre-answer search, one retry budget, clock answers | Passed, including the silent install, launch and uninstall check on a clean Windows machine; the end-to-end run with real local models also passed | `clu-dev`: https://github.com/Ashtro10/Archivum-0x01/releases/download/clu-dev/CLU-Setup.exe, SHA-256 `9f0b68673073fe4e2e56b57127bf93e07946fc9fdfb9b9807e3f646da14041f4` |
| (this commit) | Round 2: local screenshot size, the picture maker, the benchmarks | Starts on push | `clu-dev` is replaced when it passes |

## 11. Models downloaded for this round (in the cloud container only, not in the app)

| Model | Size | Licence | For |
| ----- | ---: | ------- | --- |
| Qwen2.5-VL 3B Instruct Q4_K_M + its 8-bit image encoder (ggml-org) | 1.9 + 0.8 GB | Qwen Research licence (research use only: not for bundling) | Vision (§3.7) |
| Qwen3 4B Instruct 2507: Q8_0, IQ4_XS, Q3_K_M (unsloth) | 4.3, 2.3, 2.1 GB | Apache-2.0 | Quantisations (§3.6b) |
| Stable Diffusion 1.5, Q8_0 and Q4_0 GGUF (second-state) | 1.8, 1.6 GB | CreativeML OpenRAIL-M | Pictures (§3.8) |

None of them is bundled with CLU or downloaded by it; CLU's default model is unchanged.

---

# Round 3: the latency and web-search bottleneck

Where each number comes from:

- **Stand-in model (simulated):** the real CLU sidecar, driven the way the app drives it, with a stand-in model that
  waits 9 s before its first word (about what the 4B model takes here to read a chat prompt), or fails on purpose.
- **Simulated engines:** web-search engines replaced in the test with hanging, refusing or answering stand-ins.
- **CI, live web:** GitHub's Linux runner, real search engines and pages.
- **Not measured:** anything on your Windows laptop.

## R3.1 Root causes found

| # | Cause | Effect | Evidence |
| - | ----- | ------ | -------- |
| 1 | The instant answers matched only exact wordings: "What is your name, CLU?" (name at the end), "whats ur name", "Your name?", "Who are you, CLU?" went to the model, and greetings and thanks always did | 14 of 20 everyday greeting/identity messages waited for a full model call (9 s with the stand-in; minutes on a slow or busy model) | Stand-in bench, R3.3 |
| 2 | The search library tries its 5 engines **one after another**, each allowed 8 s, the whole search 40 s | A hanging DuckDuckGo plus a hanging Lite page cost 16.3 s before Brave was even tried; all engines hanging ended in an error after 40 s | Simulated engines, measured on the original code |
| 3 | **The model library retries a failing server by itself, out of CLU's sight**: CLU's retry budget only saw the retries after they had happened | A 429: 11 requests in 10 s; a 503: 8 requests over 141 s, ended only by the watchdog; a dropped connection: 6 requests over 23 s | Stand-in model that fails on purpose, R3.5 |
| 4 | My round-1 watchdog took a library retry for the model starting to write | Each retry pushed the limit out by a minute | Found while measuring R3.5; fixed |
| 5 | While a local model read its prompt, and while the library retried, nothing said so: the panel said "Thinking", and the avatar showed nothing | "Is it working, waiting, retrying or stuck?" | Code reading; now shown |

Not bottlenecks, measured:

- **The live searches themselves on CI:** 1.2–8.2 s each, pages included (`2d8952e`'s CI run, 7 queries).
- **Duplicate searches:** already merged while in flight and cached for 60 s by the library.
- **Stop:** it already ends the model request at once. With a stand-in that streams a word every 0.5 s, the request ended on screen in 9 ms and the server saw the connection close at its next write.
- **Lookups:** they already go through the short Conversation Mode prompt with CLU's own search, so one search and one model call.

## R3.2 Changes

- **`identity.mjs`:**
  - the name at the end ("…, CLU?"; speech-to-text's "clue"), "ur"/"u"/"r", "Your name?";
  - **greetings and thanks** answered at once in each character's voice (CLU calm, MALVEX curt, ISHA warm), and only when that is the whole message: "hello, can you check my email?" still goes to the model.
- **`sidekick.mjs`:**
  - **answered beside a running request, not queued behind it:** an instant-answer message that doesn't interrupt (typed messages do) is answered at once as a bubble;
  - **every response from the model server checked as it arrives:** the library's own retries are counted by the **provider budget** (`budget.mjs`):
    - 3 failed responses (429, 5xx, a dropped connection) end the request;
    - a 503 from this computer (a model loading) gets 45 s, ended on time;
    - the request then fails with the same messages and backup-model switching as before;
  - **"reading your request" and "retrying: rate limit reached" shown beside the avatar** (and in the panel), until the first word.
- **`budget.mjs`:**
  - `providerBudget`;
  - the watchdog ignores the library's retry events.
- **`patches/apply.mjs` (new; run by `npm ci` as `postinstall`):**
  - **web search races its engines with a stagger:** the first starts at once, the next when one fails or after 1.5 s without an answer; the first with results wins and the rest are cancelled;
  - the whole search has 12 s (was 40 s) and says "no results" instead of an "aborted" error;
  - the patch checks the exact library code it replaces (SHA-256) and refuses to apply if the library changes;
  - the bundle the app ships contains it (checked in `dist/sidekick.mjs`).
- **`e2e/research-probe.mjs`:** 20 live searches (13 everyday ones added), with the engines' time apart from page reading; the CI log prints the median, p95 and max.

## R3.3 Greetings and identity: 20 messages (stand-in model, 9 s to its first word)

| | Baseline (`2d8952e`) | This round |
| - | -: | -: |
| Messages that needed the model | 14 of 20 | **0 of 20** |
| Time to the answer: median / p95 / max | 9.01 / 9.02 / 9.04 s | **1 / 2 / 7 ms** |

Per message:

| Message | Baseline `2d8952e` | This round |
| ------- | -------: | ---------: |
| "What is your name?", "Who are you?", "Who made you?", "What should I call you?" | 0–6 ms | 0–7 ms |
| "What is your name, CLU?", "whats ur name", "Your name?", "Who are you, CLU?" | 9.0 s | 1–2 ms |
| "Hello", "Hello.", "Hi CLU", "Hey there", "Good morning", "Good evening, CLU" | 9.0 s | 0–2 ms |
| "Thank you.", "Thanks!", "Thanks so much", "Cheers" | 9.0 s | 0–2 ms |
| "What time is it?", "What's the date today?" | instant (since round 1, `a25b8ad`) | 1 ms |

## R3.4 Ordinary conversation: 20 questions (stand-in model, 9 s)

| | Before round 1 (`3feea56`) | This round |
| - | -: | -: |
| First words: median / p95 / max | 9.01 / 11.98 / 11.99 s | 9.01 / 9.02 / 9.05 s |
| Model calls | 20 | 20 |

These need the model, and they get exactly one call each, as before. The 9 s is the stand-in's own delay. Two of the
older build's answers took 3 s longer; I haven't traced why, so it isn't claimed as a gain. (This run used the copy
from before round 1, `3feea56`, not `2d8952e`.)

## R3.5 Failing providers (stand-in model that fails on purpose)

| Failure | Baseline `2d8952e`: time until it gave up / requests | This round | Shown to the user |
| ------- | ------------------------------------------: | ---------: | ------------------------ |
| 429 rate limit | 9.6 s / 11 | **1.9 s / 3** | both: "I've hit this model's usage limit. Pick another model…" |
| 503 (a model on this computer) | 141 s / 8 | **45.5 s / 5** | before: "Flaky stopped answering for 2 minutes"; now: "Flaky is having trouble right now. Try again soon." |
| Connection dropped | 23.4 s / 6 | **3.4 s / 3** | both: "Can't reach Flaky on this computer." |
| Never starts | 600 s (round 1: sized to the prompt, 140 s for 3,000 tokens) | unchanged from round 1 | |
| Stops mid-answer | 483 s (round 1: 60 s) | unchanged from round 1 | |

While it retries, "retrying: rate limit reached" (or "model loading", "connection dropped") shows beside the avatar.

## R3.6 Web search

Simulated engines (`test/websearch-race.test.mjs`; the same simulated engines run against the original library code
too):

| Case | Original | This round |
| ---- | -------: | ---------: |
| DuckDuckGo and its Lite page hang, Brave answers | 16.3 s | **3.3 s** |
| Three engines refuse at once, the fourth answers | 0.2 s | 0.2 s |
| Every engine hangs | an "aborted due to timeout" error (at its 40 s deadline) | **"no results" after 12.0 s**, every engine request cancelled |
| The first engine answers | (one engine asked) | 0.2 s, no other engine asked |
| Stop during a search | — | returns at once (2.05 s, at the moment of Stop) |
| The same search again within a minute | cache | cache (no engine asked) |

Live web (CI, GitHub's Linux runner, real engines and pages):

| | `2d8952e` (7 queries) | `219af8c`, with the patch (20 queries) |
| - | -: | -: |
| The whole research, pages read: median / p95 / max | 2.9 / 8.2 / 8.2 s | 4.2 / 8.2 / 8.3 s |
| The engines alone: median / p95 / max | not measured | **1.2 / 1.4 / 2.4 s** |
| Under 10 s | 7 of 7 | **20 of 20** |
| The expected fact in what was read | 7 of 7 | 17 of 20 |

On CI's network the engines weren't hanging, so the race changes little there: it matters when an engine hangs or
blocks (R3.6 above). The page reading is now the larger part (1–7 s). The three misses are about the results, not
speed: "Jaghatai Khan" read the French Wikipedia page; "how many bones" read dictionary.com only; and three queries
got nothing from any engine, so only the reference wikis answered them. Ranking and engine quality: next.

## R3.7 Not done this round, and why

| Item | Why |
| ---- | --- |
| 20 multi-step research tasks, 10 tool-use tasks with a real model | The 4B model here takes minutes per tool request; needs the laptop or CI's slow runs |
| Online providers' own retries (GLM, OpenAI, Anthropic sign-ins) | They don't go through CLU's transport; only models on this computer and Free Claude Code are covered by the provider budget |
| Smaller search-result notes for CPU models | Reading the results is likely the larger cost of a lookup on a CPU model (about 1,500 tokens of excerpts); shrinking them risks the answers' accuracy checks, so it needs measuring with a real model first |
| Windows OCR and UI Automation, region screenshots, vision caching | Need Windows to build and test |
| Vulkan on the Radeon 860M, thread allocation on the laptop | No GPU here; the laptop isn't connected |
| CPU and RAM per request | Not recorded by these drivers |

## R3.8 Tests and builds

| Check | Result |
| ----- | ------ |
| Full unit suite (`npm test`), with the new `websearch-race`, provider-budget and fast-path tests | PASS |
| Panel and overlay UI check | PASS |
| Windows installer build (`219af8c`), with the patch applied and the new tests passing there; silent install, launch and uninstall on a clean Windows machine | PASS (CI) |
| End-to-end run with real local models (CI) | PASS |
| Live web search, 20 queries, with the patch (CI) | PASS: all under 10 s; 17 of 20 found the expected fact |
| On your Windows laptop | NOT TESTED |

Release: `clu-dev`, "CLU development build (219af8c)":
https://github.com/Ashtro10/Archivum-0x01/releases/download/clu-dev/CLU-Setup.exe, SHA-256
`6b9471657309f4e9178f55ee7c2a60d8f978722d46de5a92a55f056142464ea9`.

## R3.9 Files changed

- `CLU-2/showcase/tauri/sidecar/identity.mjs`, `sidekick.mjs`, `budget.mjs`
- `CLU-2/showcase/tauri/sidecar/patches/apply.mjs` (new), `package.json` (postinstall)
- `CLU-2/showcase/tauri/sidecar/test/websearch-race.test.mjs` (new), `test/budget.test.mjs`, `test/identity.test.mjs`
- `CLU-2/showcase/tauri/sidecar/e2e/research-probe.mjs`, `.github/workflows/clu2-e2e.yml` (search times in the log)
- `docs/overhaul/PERFORMANCE-REPORT.md`

---

# Round 4: profiling, search quality, hosted retries

**Not measured on the EliteBook.** It isn't connected to this session: no computer folders are shared with it. So no
result below comes from your laptop. What exists for that is `npm run bench:device` (`docs/overhaul/benchmarks/README.md`),
which measures every stage on your computer, with your model, and writes its results to `docs/overhaul/benchmarks/`.

## R4.1 Root causes found this round

| # | Cause | Effect | Category |
| - | ----- | ------ | -------- |
| 1 | French Wikipedia ranked the same as English Wikipedia (one "wikipedia.org" rule) | "Jaghatai Khan" was answered from French Wikipedia | Live web (CI), round 3 |
| 2 | The reference-wiki search tried the full question, then three key words, and gave up | "how many bones in the adult human body" found nothing there, and only dictionary.com was read | Live web (CI), round 3 |
| 3 | The first engine to answer won, however few its results | A thin answer (1–2 results) was all the ranking got | Code |
| 4 | Round 3's 12 s deadline listener stayed after a search finished | "Search deadline passed" logged 12 s after every successful search | Simulated engines |
| 5 | GLM's requests didn't go through CLU's transport, so its retries were out of the budget | An unreachable GLM: 6 requests and 26.1 s before the switch to the model on this computer | Simulated GLM |
| 6 | The full agent's prompt | About 9,000 estimated tokens per tool request: 38 tool definitions are 19,554 characters (~5,400 tokens) and the system prompt 11,672 (~3,200). A chat request is ~510 tokens | Real sidecar, recording stand-in |

On cause 6: the largest tool definitions are `send_agent` (2,125 characters), `remember_commitment` (1,311),
`web_search` (1,103), `plan_steps` (925) and `edit_file` (897). The system prompt's largest parts are the drawing
walkthrough guidance (1,550) and the reply style (1,326). Taking parts out of the system prompt per request would break
the model server's prompt cache, which matters more on a CPU than the text: rounds 1 and 3 measured that each request
repeats the one before it from the start (93–97%). **Not changed this round:** cutting them needs answer-quality tests
with a real model, and the device benchmark will show how much the 9,000 tokens actually cost on the laptop.

The hosted SDKs don't retry on their own: gg-ai creates its Anthropic and OpenAI clients with `maxRetries: 0`, and the
agent loop (gg-agent) owns the retries. ChatGPT and Claude sign-ins keep that loop; GLM now also goes through CLU's
counted transport.

## R4.2 Changes

- **Device benchmark** (`e2e/devbench.mjs`, `npm run bench:device`; the sidecar logs `prompt_parts`, `research_timing`
  and the `modelStart`, `headers` and `firstReasoning` stages for it, and for any request).
- **Search** (`patches/apply.mjs` v2): a first answer with fewer than 4 results waits up to 1.2 s for one more engine
  and the two are merged, duplicates dropped; a full first answer still returns at once. No deadline warning after a
  finished search. An earlier version of the patch is upgraded in place.
- **Ranking** (`research.mjs`): a wiki page in another language than an English question's ranks two tiers lower, and
  is read only when nothing else is (a question with non-English letters keeps them); the wiki search tries two key
  words after three.
- **GLM** (`sidekick.mjs`): its requests go through the same counted transport as local models (the provider budget;
  timings).
- **Tests:** `test/research-r4.test.mjs` (the three round-3 misses, the timing report, the GLM wiring), and more
  `websearch-race` cases (merging, a thin answer, no false warning). The GLM routing tests that started with
  "Hello" use questions now, since greetings are answered without a model.

## R4.3 Results, by where they were measured

### A. CI (GitHub's runners)

See R4.5 for this round's runs: the Windows installer, the full test suite on Windows, the end-to-end run, and the
live-web research (20 searches, including the three round-3 misses).

### B. Simulated (stand-in models and engines, the real sidecar)

| Test | Before | After |
| ---- | -----: | ----: |
| GLM unreachable (automatic routing): requests to GLM, time until the model on this computer answered | 6, 26.1 s | **3, 6.1 s** (same handover message) |
| A thin first engine answer (2 results) and a second engine with 3 (one of them the same) | 2 results | **4 different results**, in 0.4 s |
| A thin answer and every other engine hanging | (returned at once) | after 1.3 s, the thin answer |
| "Search deadline passed" logged after a finished search | yes, 12 s later | **no** (tested: waits out the 12 s) |
| "Jaghatai Khan" pages read, from its round-3 results | fr.wikipedia.org | **Lexicanum, then the Fandom wiki** (French only if nothing else) |
| "How many bones": the wikis' search | full question, 3 words: nothing | **then 2 words: "Human skeleton"** (stand-in wiki) |
| No engine results | the wikis answer | the wikis answer, the fact (206) and its source reach the answer (regression test) |
| Device benchmark itself, with the 2 s stand-in on this container | — | runs: 16 tasks, stages and prompt parts recorded; chat prompt ~507–555 tokens, tool requests ~9,200–9,700 |

### C. The EliteBook

**Nothing measured.** Still to measure there with `npm run bench:device`:

| What | How the benchmark reports it |
| ---- | ---------------------------- |
| The model, quantisation and server | from your settings; `ollama.loaded` |
| Radeon 860M use | `gpuShare` (the share of the model in GPU memory, from Ollama) and GPU utilisation from Windows counters |
| Vulkan | the devices `vulkaninfo` lists; whether the server uses it shows in `gpuShare` and GPU utilisation |
| Flash attention, KV-cache type, parallel slots | the Ollama settings in your user environment (not changed by the benchmark) |
| XDNA 2 NPU | whether Windows lists an NPU device. Ollama and llama.cpp don't use it; nothing here claims they do |
| Prompt tokens, time to first words, writing speed, total time, CPU, RAM | per task |
| Search and page-reading times | per web and research task |
| Answer quality | right or wrong on the 20 checked questions and the follow-up memory check |

Then, one at a time and only if the measurements point to it: flash attention, Vulkan offload, thread count, the KV
cache, and a second Ollama slot so the chat prompt and the tool prompt stay cached together. None of it has been
changed on your computer.

## R4.4 Files changed

- `CLU-2/showcase/tauri/sidecar/e2e/devbench.mjs` (new), `package.json` (`bench:device`)
- `CLU-2/showcase/tauri/sidecar/sidekick.mjs`: stage marks, prompt parts, research timing, the counted transport for GLM
- `CLU-2/showcase/tauri/sidecar/research.mjs`: language-aware ranking, the two-word wiki search, timing
- `CLU-2/showcase/tauri/sidecar/tools.mjs`: passes the research timing on
- `CLU-2/showcase/tauri/sidecar/patches/apply.mjs`: v2 (merging, no false warning, upgrade in place)
- `CLU-2/showcase/tauri/sidecar/test/research-r4.test.mjs` (new), `test/websearch-race.test.mjs`, `test/watchdog.test.mjs`
- `CLU-2/showcase/tauri/sidecar/e2e/run.mjs`: GLM routing tests ask questions, not greetings
- `docs/overhaul/benchmarks/README.md` (new), `docs/overhaul/PERFORMANCE-REPORT.md`

## R4.5 Builds and CI (A: GitHub's runners)

| Check | Result |
| ----- | ------ |
| Full unit suite, here and on Windows CI | PASS |
| Panel and overlay UI check | PASS |
| Windows installer (`3582890`): built, the patch applied, silent install, launch and uninstall on a clean Windows machine | PASS |
| End-to-end run with real local models | PASS |
| Live web, 20 searches (Linux runner) | engines median 0.9 s, p95 1.0 s, max 1.2 s; whole research median 3.0 s, p95 7.5 s, max 10.7 s; the expected fact in 17 of 20; no false deadline warning |

The three round-3 misses on the live web this time:

| Query | Round 3 | Round 4 |
| ----- | ------- | ------- |
| "how many bones in the adult human body" | dictionary.com only, fact missing | English Wikipedia and the Cleveland Clinic, **fact found** |
| "Jaghatai Khan" | French Wikipedia | English Wikipedia (no engine answered; the wikis did), **fact still missing** |
| A search with no engine results | the wikis answered | the same (W2 above) |

Why "Jaghatai Khan" still misses: asked bare, with no Warhammer word, it doesn't bring in the Warhammer wikis, and
English Wikipedia's page under that name is likely the historical Chagatai Khan. In a conversation, the question
before it ("the Primarch of the Space Wolves") carries the context; the probe asks it alone. Not fixed: telling which
Jaghatai is meant needs that context, not a ranking rule. The Everest-summits query also missed this run, depending on
which results the engines returned.

Release: `clu-dev`, "CLU development build (3582890)":
https://github.com/Ashtro10/Archivum-0x01/releases/download/clu-dev/CLU-Setup.exe, SHA-256
`734a2d8da0348c9234ca255de0edd1a889fcc59a164621f4638cbe9fe7f0679a`.

---

# Round 4.1: the device benchmark made safe to run

No performance change and no hardware measurement in this round: it fixes the benchmark (`e2e/devbench.mjs`) before
it runs on the EliteBook.

| Problem in round 4's benchmark | Fixed |
| ------------------------------ | ----- |
| It used whatever model was configured, hosted ones included, and the copy kept automatic routing, the online model, backups, heavy-job models and sub-agents, so a request could have reached a hosted model | Local only (`e2e/devbench-safety.mjs`): the model must be on a server on this computer (loopback), and through Free Claude Code only to Ollama, LM Studio or llama.cpp; otherwise it stops before starting and says why. The copy turns all of those off; manual routing |
| Its sidecar ran with your real home folder, so it could read your sign-ins and API keys (`~/.gg/auth.json`), and its "connect" step wrote to that file | The sidecar's home folder is the temporary folder, with only the local server's own credential; the real file is never read by the sidecar or written |
| It copied the whole `~/CLU 2`, which is also the agent's working folder (projects, `.git`, `node_modules`) | Only `Data` (without the voice model, logs, backups, caches, pictures) and `Skills`; never `.git`, `node_modules` or build outputs |
| An error or Ctrl+C left the sidecar, `typeperf` and the temporary copy of your data behind | `try`/`finally` and signal handlers: all stopped and removed (with retries for Windows file locks; it says so if the folder can't be removed) |
| A task that ran out of time was left running, and its late output could count towards the next task | Closed, then Stop (and a restart if the request doesn't end), recorded as `timedOut` with `stopped` and `timeoutMs`; events count only while their own task is open; each task's stages are matched to its own request (`turn`) |

Unchanged: the task wording and categories, the prompt and timing measurements, search timing, CPU and GPU sampling,
the output schema (new fields only: `safety`, `stopped`, `timeoutMs`, `turn`), estimated tokens still marked as estimates.

Tests (`test/devbench.test.mjs`; the real benchmark against a stand-in model server written in the test, a fake home
folder):

- **Local-only rules:** hosted providers, a server elsewhere on the network and FCC forwarding to a hosted service are refused; Ollama, LM Studio, FCC to Ollama and localhost servers pass.
- **The copy:** the settings copy, the filtered credentials file, and what is and isn't copied.
- **A hosted model configured:** the benchmark stops before launching, copies nothing and sends no request.
- **A task out of time, then a normal one:** the first is stopped and recorded; the second's answer and timing are its own (1,027 ms, after the stand-in's 1 s delay); no secrets or answers in the results.
- **Cleanup:** after normal completion, an unexpected error and Ctrl+C (not on Windows, which has no POSIX signal to send), the temporary folder is removed and no sidecar is left; your real settings and credentials files are byte-for-byte unchanged.
