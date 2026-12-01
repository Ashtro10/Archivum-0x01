# Benchmark plan: Qwen3-VL 4B on your laptop

**Hardware:** Ryzen AI 7 350 (8 cores / 16 threads), 32 GB RAM shared with a Radeon 860M iGPU, and an XDNA 2 NPU.

**Goal:** decide, from measurements on this laptop, whether Qwen3-VL 4B is usable as CLU 2's local model. The
GitHub runner numbers in `TEST-REPORT.md` come from a 4-core server CPU with no GPU. They show how CLU 2 behaves, not
how fast this laptop is.

## What decides "suitable"

CLU 2 sends a large prompt on every request: about 12,000 tokens in Full mode (9,000 of them are tool definitions)
and about 2,000 in Lite mode. When a conversation continues, Ollama and LM Studio reuse the part of the prompt they
have already read, so the first request is the slow one.

| Measure | Usable for chat | Too slow |
| --- | --- | --- |
| Reading a fresh 12k-token prompt (Full mode) | under ~60 s (≥ 200 tokens/s) | over ~3 min |
| Generation speed | ≥ 10 tokens/s | under ~4 tokens/s |
| Hidden "thinking" tokens before a one-line answer | under ~300 | over ~1,000 |
| Memory while answering | leaves ≥ 8 GB free | swapping or fewer than 4 GB free |

These are suggested thresholds for a speaking desktop assistant, not hard limits: adjust them to what you can tolerate.

## Setup (once)

1. Quit CLU 2, so its own Free Claude Code and models aren't using the machine during the tests.
2. Install [Ollama for Windows](https://ollama.com/download) and [LM Studio](https://lmstudio.ai/) (both free).
3. Plug the laptop in and set Windows to **Best performance**: battery mode lowers the CPU and GPU clocks.
4. In PowerShell:

```powershell
ollama pull qwen3-vl:4b
ollama pull qwen3-vl:4b-instruct   # the edition that answers without "thinking" first, if Ollama has it
$env:OLLAMA_CONTEXT_LENGTH = "32768"   # CLU 2 needs at least 32k tokens of context
```

5. Restart Ollama from the tray (Quit, then open it again) so it picks up the context length.

## Test 1: Ollama's own timings (CPU or GPU, whichever Ollama picks)

Run these in PowerShell. The `--verbose` flag makes Ollama print each part separately: `load duration` (loading the
model), `prompt eval` (reading the prompt), and `eval` (generation, tokens/s).

```powershell
# Short prompt, twice: the first includes loading the model, the second doesn't.
ollama run qwen3-vl:4b --verbose "What is 17 multiplied by 3? Answer with just the number."
ollama run qwen3-vl:4b --verbose "What is 17 multiplied by 3? Answer with just the number."

# A prompt the size of CLU 2's Full mode (~12,000 tokens).
$long = (1..600 | ForEach-Object { "Line ${_}: the quick brown fox jumps over the lazy dog near the river bank." }) -join "`n"
"$long`n`nHow many lines were there? Answer in one sentence." | Set-Content -Encoding utf8 long.txt
Get-Content long.txt -Raw | ollama run qwen3-vl:4b --verbose

# Which processor ran it: "100% GPU", "100% CPU" or a split, and the memory it took.
ollama ps
```

Repeat with `qwen3-vl:4b-instruct` and compare the `eval count` (tokens generated) for the one-line answer: the
difference is the hidden thinking.

## Test 2: the Radeon 860M through LM Studio (Vulkan)

If `ollama ps` shows **100% CPU**, Ollama isn't using the iGPU. LM Studio's llama.cpp runs on AMD integrated graphics
through Vulkan:

1. In LM Studio, download **Qwen3-VL 4B** (a Q4_K_M build, the same size as Ollama's).
2. Settings → Runtime: pick the **Vulkan** llama.cpp engine.
3. Load the model with **GPU offload at the maximum** and **context length 32768**.
4. Paste the contents of `long.txt` into a chat, then the short question. LM Studio shows **time to first token** and
   **tokens/s** under each reply.
5. Note the GPU and memory use in Task Manager → Performance while it reads the long prompt.

## Test 3: CLU 2 itself (what you'll actually experience)

1. Start CLU 2. In the panel: **Model → Accounts** → Connect **Ollama** (or **LM Studio**, whichever was faster), and
   pick `qwen3-vl:4b` as the model.
2. Ask, by typing (Ctrl+Shift): "What is 17 multiplied by 3? Answer with just the number." Time it with a stopwatch:
   from Enter to the first words, and to the end.
3. Ask the same question again (the prompt is now cached), and note the time again.
4. Turn on **Model → Lite mode**, start a new conversation, and ask once more.
5. Ask "What is the height of Mount Everest in metres?" and check the answer says 8,848.86 m.
6. The exact numbers are in the logs: **Settings → About → Show Logs** opens `%USERPROFILE%\CLU 2\Data\logs`. The day's
   `.log` file has a `request_done` line per question with the tokens sent (`in`), tokens reused (`cacheRead`) and
   tokens generated (`out`).

## Record

| | Ollama 4b | Ollama 4b-instruct | LM Studio Vulkan | CLU 2 Full | CLU 2 Lite |
| --- | --- | --- | --- | --- | --- |
| Load time (s) | | | | | |
| Prompt reading, short (tokens/s) | | | | | |
| Prompt reading, 12k (tokens/s and total s) | | | | | |
| Generation (tokens/s) | | | | | |
| Tokens generated for "17 × 3" | | | | | |
| Time to first words (s) | | | | | |
| Total time (s) | | | | | |
| Processor (`ollama ps`, Task Manager) | | | | | |
| Memory used (GB) | | | | | |

## Reading the results

- **Prompt reading is the problem** (Full mode's first answer takes minutes): use Lite mode for everyday questions,
  try LM Studio on the iGPU, or use a cloud model through Free Claude Code for the heavy jobs.
- **Generation is the problem**, and the 4b edition generates hundreds of tokens for a one-line answer: use the
  Instruct edition, or set the model's **Effort** to Off on the Model page.
- **Both are fast enough** (within the table at the top): Qwen3-VL 4B is suitable on this laptop.
- **Neither is**: a smaller vision model (Qwen3-VL 2B) is the next thing to measure, the same way.

The NPU isn't used by Ollama or LM Studio. AMD's own Ryzen AI software can run some models on it, but CLU 2 doesn't
connect to that, so it isn't part of this plan.
