# CLU 2 test report

**Status: not ready.** On a free local model running on CPU only, CLU 2's routing, failover and timeout handling now
work as designed, and the Windows installer passes every smoke check. But the main tasks (research questions, graphs,
file editing) don't finish in Full mode within the time limits, and research retrieval still fails for two of the
four test questions. Everything below was measured; nothing is marked passed because it compiled or because a mock
answered.

## What was tested, where

| | |
| --- | --- |
| Code | `dc74333` (end-to-end tests and installer); research probe also on `3938844` (included in `dc74333`). Research changes in `ad4f769` are **not yet verified on the live web**. |
| End-to-end runner | GitHub Actions `ubuntu-24.04`: 4-core CPU, 16 GB RAM, **no GPU**. Run [46737071116](https://github.com/Ashtro10/Archivum-0x01/actions/runs/46737071116); earlier runs 46727870064 and 46717111041 for comparison. |
| Model | `qwen3-vl:4b` (Q4_K_M, 4.0B parameters) on Ollama, context 32,768; `qwen3-vl:4b-instruct` for one comparison. |
| Routing | Primary: Free Claude Code → Ollama (`local/fcc/ollama/qwen3-vl:4b`, the id FCC exposes). Backup: the same model straight from Ollama (`local/ollama/qwen3-vl:4b`). |
| How | The real sidecar (`sidekick.mjs`), driven as the app shell drives it (`e2e/run.mjs`); each test on its own runner. |
| Installer | Windows Server 2025 runner, run [46737071142](https://github.com/Ashtro10/Archivum-0x01/actions/runs/46737071142). |

Not tested: a real Windows 10 or 11 desktop, a GPU, a cloud provider through FCC, voice, screen reading, desktop
control. See `LAPTOP-BENCHMARK.md` for the plan on your own laptop.

## Tests A–G (run 46737071116, `dc74333`)

"First text" is when the first visible words arrived; "Ollama requests" counts the model calls Ollama logged (so
duplicates and retries show).

| Test | Result | Answer | Model that answered | First text | Total | Ollama requests |
| --- | --- | --- | --- | --- | --- | --- |
| A Primarchs | **Fail: timed out** | none | none (primary cut off at 600 s) | — | 603 s | 1 |
| B Everest height | **Fail: timed out** | none | none | — | 603 s | 1 |
| C Climbers since 1982 | **Fail: timed out** | none | none | — | 603 s | 1 |
| D Graph since 1982 | **Fail: timed out** | none, no graph | none | — | 603 s | 1 |
| E Create, change, read a file | **Fail: timed out** | none, no file | none | — | 603 s | 1 |
| F Failover (primary stopped) | **Pass** (correct; slow) | "51" | backup `local/ollama/qwen3-vl:4b` | 8.1 s (the app's notice) | 708 s | 1 |
| G 17 × 3, Lite mode | **Pass** | "51" | primary `local/fcc/ollama/qwen3-vl:4b` | 101.8 s | 105 s | 1 |
| G 17 × 3, Full mode | **Fail: timed out** | none | none | — | 603 s | 1 |
| G 17 × 3, Full mode, Instruct model | **Pass** (just under the limit) | "51" | primary `local/fcc/ollama/qwen3-vl:4b-instruct` | 574 s | 579 s | 1 |

Why A–E and G (Full) timed out: reading the ~12,250-token Full-mode prompt took about 9.5 minutes on this CPU, and the
default model then reasons (hidden) before writing anything. Through FCC, none of that reasoning reaches CLU 2 (see
"Watchdog and reasoning" below), so CLU 2's 10-minute limit for a model on this computer ended each request with
nothing shown. With the Instruct model (no hidden reasoning) the same request finished at 579 s.

The previous run (46727870064, before the FCC timeout fix) for comparison:

| Test | Result | Notes |
| --- | --- | --- |
| A, C | Fail: timed out | FCC cut every request off at 2m0s (4 times), then the backup ran out of the 10 minutes |
| B | **Correct, slow** | "8848.86 metres … 2020 joint survey by Nepal and China … some sources round it to 8,849 m" in 1,492 s; from the model's own knowledge (no search); 1,164 tokens generated |
| D | Fail: timed out | one web search, with a "last day" time filter the model chose itself; no graph |
| E | Fail: timed out | no tool called |
| F | Pass | "51" by the backup, app's notice first, 711 s |

## Web research: search, retrieval and answers measured separately

The research probe runs the research pipeline on the live web with no model, so search and retrieval are measured on
their own (run 46737071116, `research` job, code `3938844`).

| Query | Search quality (where results came from) | Retrieval quality (what was read) | Facts in the passages |
| --- | --- | --- | --- |
| B: Everest height | **Search engine:** DuckDuckGo, 8 results; Britannica and Wikipedia ranked first | Wikipedia and magicalnepal.com read; clean text (no HTML, no citation links) | **8,848.86 m present** (Wikipedia infobox row and article text) |
| A: Primarchs | **No search engine results**; reference-wiki fallback only (Wikipedia); Lexicanum's search returned nothing | Read "List of Warhammer 40,000 novels"; "Space Marine (Warhammer 40,000)", which has the Primarchs, ranked second but wasn't read | 1 of 18 Primarch names; nothing about the two erased Primarchs |
| C: Climbers since 1982 | **No search engine results**; wiki fallback only | The right pages found (Wikipedia's lists of Everest summiters and records), **none read** within the 8 s per-page limit | none |
| D: Yearly data since 1982 | **No search engine results**; wiki fallback only | Read "Mount Everest" (the right article; it had been "Seven Summits" before the fix) | **no yearly figures**, and the tool output says so: "None of the pages read gives figures by year … don't estimate or fill in numbers" |

The reference-wiki fallback (Wikipedia's and Lexicanum's own search APIs) is a narrower source than general web search.
Where it was the only source, the results above say so.

Answer accuracy: no research answer was produced in the latest run (A–E timed out), so whether answers follow these
passages and cite them correctly is **untested**. The one correct answer about Everest (B, previous run) came from the
model's own knowledge, without a search.

Fixed since the probe and **not yet verified live** (`ad4f769`): when the results all come from one reference site, a
second page from it is read (A would read the Space Marine article); words like "list" no longer count when matching
titles; the probe now times every page on its own and records Lexicanum's API status, so the per-page limit can be set
from evidence for C.

Fixed and verified on the live web (`3938844`): Wikipedia's mobile page came back as a raw HTML table and is now clean
text; "Seven Summits" no longer outranks "Mount Everest"; mount-everest.org is no longer labelled an "official source";
the Everest result (8,848.86 m) is preserved.

## Model routing, failover and timeouts

| Check | Result | Evidence |
| --- | --- | --- |
| FCC's real model ids are listed and used | **Pass** | FCC exposes `ollama/qwen3-vl:4b`; CLU 2 picks `local/fcc/ollama/qwen3-vl:4b` (Linux); the installed Windows app picks FCC's model id, not a `claude-*` alias |
| FCC's running process has the CLU 2 settings | **Pass** | Linux: process environment and FCC's Admin API both show `HTTP_READ_TIMEOUT = 600.0 (process)`, `PROVIDER_MAX_ATTEMPTS = 2 (process)`, `MODEL_FALLBACKS = None (process)`. Windows: the same, read from the FCC the installed app launched |
| FCC no longer cuts slow local requests off at 2 minutes | **Pass** | Before: four `500 \| 2m0s` per test. After: one request per test, running 9m30s–9m50s |
| No duplicate requests or retry loops | **Pass** | 1 Ollama request per test in the latest run (5 per test before the timeout fix, from bounded retries) |
| Failover from FCC to the Ollama backup | **Pass, twice** | FCC stopped: 3 quick connection retries (1, 2, 4 s), FCC marked down, backup 1 answered "51" |
| The switch is announced by the app, not left to the model | **Pass** | The reply's first line, from the app: "ollama/qwen3-vl:4b (Free Claude Code) isn't available (it can't be reached), so qwen3-vl:4b (Ollama) is answering." |
| Selected model never changes silently | **Pass** (by test F and code) | Only the configured backup took over, with the notice; FCC's own fallback list is off |
| Clear error when every model fails | **Untested** (implemented: "I tried X, then Y; none of them answered.") | Not reached in any run; no unit test covers the message |

## Watchdog and reasoning (FCC vs direct Ollama)

Measured with a model that reasons for 5 s before answering:

- FCC forwards reasoning deltas in real time (`reasoning` or `reasoning_content`, field kept). It does **not** treat
  keep-alive pings as progress: they don't renew its read timeout.
- CLU 2's model library drops reasoning deltas for a model it doesn't consider a reasoning model. CLU 2 lists FCC's
  models that way, so through FCC the watchdog sees nothing until the visible text. Straight from Ollama, the same
  model is a reasoning model, its reasoning arrives as events, and the watchdog sees the model working: that's why the
  direct backup ran 11m30s without being cut off while every FCC request stopped at 600 s.
- Inherited Roamies behaviour: reasoning that does arrive is **shown** in the companion's thought bubble. So simply
  treating FCC's models as reasoning models would expose hidden reasoning. Not changed; options are under "Outstanding
  issues".
- Timeouts now: FCC 600 s of read inactivity (real upstream events only); CLU 2 10 minutes of inactivity for a model on
  this computer and 2 minutes for a cloud model (paused while a tool runs); no overall deadline per request.

## Performance (4-core CPU, no GPU)

### What CLU 2 sends

A fresh "17 × 3" request in Full mode: about **12,100 tokens** (cl100k count; Qwen counted 12,235–12,354).

| Part | Tokens |
| --- | --- |
| 36 tool definitions | 9,009 (`draw` alone 3,608; drawing tools 3,889; jobs, skills and connections 1,615; memory and reminders 1,143) |
| System prompt | 2,695 |
| The question with the live state | 235 |
| History, tool output, retrieved text | none (a fresh conversation) |

Lite mode (the existing setting for small or local models): **2,069 tokens** (9 tools, 1,345 tokens; system prompt
395), but no drawing or file tools.

### Ollama's own timings (benchmark job and test logs)

| | Load | Prompt reading | Generation | Time to first token |
| --- | --- | --- | --- | --- |
| Short prompt, first call | 5.7 s | 16 tokens in 0.5 s | 64 tokens, **13.8 tokens/s** | 6.2 s |
| Short prompt, warm | 0 | 16 tokens in 0.07 s (229 tokens/s) | **14.1 tokens/s** | 0.07 s |
| ~12k-token prompt (benchmark) | 0 | 11,911 tokens in 795.6 s (**15 tokens/s**) | **1.5 tokens/s** | 795.6 s |
| Full-mode request (test F) | 0 | 12,353 tokens in 517.5 s (23.9 tokens/s) | 235 tokens in 179 s (1.3 tokens/s) | after ~517 s |
| Full-mode request, Instruct model (G) | 0 | 12,235 tokens in 568.6 s (21.5 tokens/s) | 3 tokens in 1.5 s | 574 s |
| Lite-mode request (G) | 0 | 2,069 tokens in 37.5 s (55.2 tokens/s) | 257 tokens in 59.6 s (4.3 tokens/s) | 101.8 s |
| A cached prompt (test B, previous run) | 0 | 136 new tokens in 14.2 s (12,205 reused) | 1,164 tokens in 921 s (1.26 tokens/s) | — |

- Prompt reading, not loading, dominates: CLU 2's Full-mode prompt takes 8.5–13 minutes on this CPU.
- Generation slows from ~14 tokens/s with a short context to ~1.3–1.5 tokens/s at 12k tokens of context.
- The default 4B model generates hundreds to over a thousand hidden reasoning tokens for a one-line answer (235,
  257, 1,164); the Instruct edition generated 3.
- Through FCC adds about 3 s (841 s vs 838 s for the long benchmark prompt).
- Tool execution: 0 ms in the latest run (no tool was reached); 3.3 s for one web search in the previous run's test D.

### Memory

| Process | Peak |
| --- | --- |
| Ollama model runner | **8.0 GB** (`ollama ps`, 100% CPU, context 32,768) |
| Whole system while answering | 9.3–11.0 GB used (of 15.7 GB) |
| CLU 2 sidecar (Node) | 166–374 MB |
| Free Claude Code (Python) | 215–218 MB |

## Windows installer

`CLU-2-Setup.exe` from `dc74333`, run [46737071142](https://github.com/Ashtro10/Archivum-0x01/actions/runs/46737071142),
artifact **CLU-2-Setup** (until 2027-03-01), 89.5 MB.

SHA-256: `f63ffcad5a7030b0596e281149f13579e463d128f138d9e6360f012843653724`

All 21 smoke checks passed on Windows Server 2025: silent install; every part in place; Start-menu shortcut; Apps &
features entry; hands and voice helpers start; bundled FCC 6.19.65; first launch starts the sidecar and FCC;
FCC on 127.0.0.1 only; **FCC running with `HTTP_READ_TIMEOUT=600`**; the sidecar connects FCC and picks its model;
a streamed chat and a tool call through FCC (to a stand-in provider, no API key); FCC ends with the app; restart keeps
settings and model; silent uninstall; user data kept. Rust unit tests: 16 passed.

It doesn't include the research changes in `ad4f769`. Unsigned, like Roamies' Windows installer: SmartScreen warns.

## Outstanding issues and the smallest fixes proposed

1. **Full mode doesn't finish on a 4-core CPU** (12k-token prompt read at 15–24 tokens/s). Measured options: Lite mode
   (2k tokens, finished in 105 s), the Instruct model (no hidden reasoning, finished in 579 s), faster hardware (see
   `LAPTOP-BENCHMARK.md`), or a cloud model through FCC.
2. **Watchdog doesn't see reasoning through FCC.** Proposed: receive FCC models' reasoning so it counts as activity,
   never pass its text to the screen, add an overall request deadline separate from the inactivity limits, and test
   direct and FCC routes side by side. Whether reasoning should also stop being shown for direct Ollama models (as
   Roamies does today) is your call.
3. **Dynamic tool selection** (investigated, not built): a calculation doesn't need the 3,889 tokens of drawing tools
   or 1,615 of jobs and connections; selecting tools per request could save ~6,600 tokens. But the tool list sits in
   front of the conversation in the model's prompt cache (test B reused 12,205 cached tokens), so changing it per
   request would lose that reuse. The gg-ai library only loads tools on demand for Anthropic's API and OpenAI's
   Responses API, not for local models.
4. **Research retrieval**: Primarchs (second page, Lexicanum) and climbers since 1982 (pages not read in time) need the
   `ad4f769` changes verified live; yearly Everest figures weren't found on the pages read.
5. **Search engines often return nothing** from GitHub's servers (A, C, D); only the reference-wiki fallback answered.
   Whether they work from a home connection is untested.
6. The model in D chose a "last day" time filter for historical data; not corrected by CLU 2.
