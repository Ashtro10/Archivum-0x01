# CLU 2 test report

**Status: not ready.** On a free local model running on CPU only, CLU 2's routing, failover and timeout handling work
as designed, the watchdog now counts reasoning as activity without showing or saving it, and the agents have two new
file tools (`edit_file`, `find_files`) that pass every security test. But the main tasks (research questions, graphs,
file editing) don't finish in Full mode within the time limits, and research still fails for three of the four test
questions: retrieval finds the wrong pages, and the small model answers from memory or invents sources. Everything
below was measured; nothing is marked passed because it compiled or because a mock answered.

How each result was obtained is marked:

- **Live**: the real sidecar, a real model and/or the live web, on a CI runner.
- **Mocked e2e**: the real sidecar and the real bundled FCC, with a stand-in model server in place of a real model.
- **Unit**: the module's own code in `npm test`, with no model and no network.
- **Untested**: not run at all.

## What was tested, where

| | |
| --- | --- |
| Code | `dc74333` (Full-mode tests A–G, benchmark, installer); `a749009` (watchdog, deadline, Lite-mode A–C, live research probe of the `ad4f769` changes, installer); the file tools on top of `a749009` (unit and security tests only, see "Agent file tools"). |
| End-to-end runner | GitHub Actions `ubuntu-24.04`: 4-core CPU, 16 GB RAM, **no GPU**. Runs [46737071116](https://github.com/Ashtro10/Archivum-0x01/actions/runs/46737071116) (`dc74333`) and [46752747442](https://github.com/Ashtro10/Archivum-0x01/actions/runs/46752747442) (`a749009`); earlier runs 46727870064 and 46717111041 for comparison. |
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

Answer accuracy in run 46737071116: no research answer was produced (A–E timed out in Full mode), so whether answers follow these
passages and cite them correctly is **untested**. The one correct answer about Everest (B, previous run) came from the
model's own knowledge, without a search.

### Live verification of `ad4f769` (run 46752747442, `research` job, code `a749009`)

The same probe on the live web, after the `ad4f769` changes. **Retrieval** (what was read) is separate from **answer
accuracy** (below). Every source listed was actually fetched; "failed" means the fetch returned no text.

| Query | Search | Pages actually retrieved | Pages that failed | Facts in retrieved text | Retrieval |
| --- | --- | --- | --- | --- | --- |
| A: Primarchs | Bing 1 result + wiki fallback 4 | en.m.wikipedia.org "Warhammer 40,000" (20,167 chars) | "Space Marine (Warhammer 40,000)" (the page with the Primarchs: failed in 4 ms, no text) and "Warhammer 40,000: Space Marine 2" | 0 Primarch names; nothing about the erased two | **Fail** |
| B: Everest height | DuckDuckGo 8 results + wiki 4 | en.wikipedia.org "Mount Everest" (20,165 chars), magicalnepal.com | britannica.com (2 pages, no text) | **8,848.86 m present** | **Pass** |
| C: Summits by year | **no search engine results**; wiki fallback only | none | "List of Mount Everest summiteers by frequency", "List of Mount Everest records" (both failed in 4 ms, no text) | none | **Fail** |
| D: Summits per year since 1982 | **no search engine results**; wiki fallback only | en.wikipedia.org "Mount Everest" | "Timeline of Mount Everest expeditions" (4 ms, no text) | no yearly figures; tool output says so | **Fail** (no data), honest note |
| Lexicanum API | | | both `/mediawiki/api.php` and `/w/api.php`: **HTTP 403** (an HTML block page) from the runner | | **Fail** |

What `ad4f769` changed, as observed: the second page from a reference site is now chosen (A picked the Space Marine
article, C and D picked the right list pages), and "List of Warhammer 40,000 novels" is no longer read. But those
second pages came back empty in about 4 ms, every time, while the first page from the same site read normally. The
probe doesn't record the HTTP status of a page read, so **the cause is not known**: it is consistent with Wikipedia
refusing a quick second request from the runner, but that is not verified. It could not be reproduced here either:
this development container's network doesn't let Node's direct fetch out at all. Lexicanum refuses GitHub's runners
outright (403). **So the `ad4f769` retrieval changes are not verified to work; the GitHub runner prevented it.**

### Answer accuracy (live, Lite mode, `qwen3-vl:4b-instruct` through FCC, run 46752747442)

Full mode doesn't finish on this runner (see Tests A–G), so the research questions were asked in Lite mode, whose
only research tool is `web_search`. Each number in the reply was checked against the text the tool returned.

| Test | Time | Did it search? | Sources actually retrieved | Answer | Supported by retrieved text? | Result |
| --- | --- | --- | --- | --- | --- | --- |
| A-lite: twenty Primarchs | 86 s | **No** | none | Names 2 of 18 ("Roboute Guilliman", "Sanguinius"); says Sanguinius and "Torn" are the erased two (wrong: the erased are II and XI, unnamed) | No: nothing retrieved; wrong from memory | **Fail** |
| B-lite: Everest height | 115 s | **No** | none | "8,848.86 metres … about 29,029 feet" | Correct, but from the model's own knowledge; not from any source | **Correct answer, research not exercised** |
| C-lite: climbers since 1982 | 189 s | Yes, 1 search | "Mount Elbrus" and "List of people who disappeared mysteriously (2000–present)" (Wikipedia); the second was read | Says no single reliable source; then cites "Everest Climbing Registry" and "Everest Base Camp Association" with links, and "over 5,000 successful ascents since 1982" | **No.** Neither site was retrieved, and 5,000 is in no retrieved text. The tool output said "None of the pages read gives figures by year … don't estimate or fill in numbers"; the model ignored it | **Fail (fabricated sources and figure)** |
| D: yearly Everest data | not run this time | | | | | **Untested** with `a749009` |

So: the one correct answer (B) didn't use research, and the one answer that did use research (C) invented its
sources after the retrieval found nothing relevant. A 4-billion-parameter model doesn't reliably follow the "don't
fill in numbers" instruction. Whether a larger model does is untested.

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
| Clear error when every model fails | **Pass (mocked e2e)** | Test J (`e2e/watchdog-checks.sh`): FCC and the backup both stopped; reply: "Can't reach Mock backup on this computer. I tried …(Free Claude Code), then mock-vision (Mock backup); none of them answered.", with the switch notice shown first. Not run with a real model |

## Watchdog and reasoning (FCC vs direct Ollama), `a749009`

What was found before the change: FCC forwards a model's reasoning in real time, but CLU 2's model library dropped it
for FCC models, so the watchdog saw nothing until the visible text and cut slow models off; straight from Ollama the
reasoning arrived and was **shown** in the companion's thought bubble (inherited from Roamies).

What CLU 2 does now:

- **Reasoning counts as activity.** For every model on the "local" provider (FCC and direct Ollama, LM Studio,
  llama.cpp), the model's HTTP stream passes through a watcher that passes the bytes through unchanged and only
  signals "the model is working" when an event carries reasoning (`reasoning`, `reasoning_content`, Responses
  reasoning deltas, Anthropic `thinking_delta`). The watcher never gets the reasoning text.
- **Keep-alive pings don't count**: SSE comments, `ping` events and empty deltas are ignored.
- **Reasoning is never shown**: the thought bubble gets the "thinking" signal with no text, for every provider.
- **Reasoning is never saved**: thinking blocks are removed from the conversation before it's written to disk and from
  archived history; the reply text stays.
- **An overall deadline per request**, separate from the inactivity limits: `requestDeadlineMinutes` in settings,
  30 minutes by default, 1–240 allowed. It stops the request with its own message ("…was still working after N
  minutes, the longest a request may take, so I stopped it").
- Inactivity limits unchanged: 10 minutes for a model on this computer, 2 minutes for a cloud model; FCC's own read
  timeout 600 s.

| Check | How tested | Result |
| --- | --- | --- |
| Reasoning keeps the watchdog alive (FCC, `reasoning` field) | Mocked e2e (H), 3 s limit, model reasons 8 s | **Pass**: answered in 11 s, not cut off |
| Same, `reasoning_content` field | Mocked e2e (H) | **Pass** |
| Same, direct Ollama-style provider | Mocked e2e (H) | **Pass** |
| Control: the same model silent for 8 s | Mocked e2e, FCC and direct | **Pass**: cut off at 3 s, as it should be |
| Keep-alive pings don't count | Unit (`watchdog.test.mjs`): ping comments and ping events in the stream | **Pass** |
| The stream reaches the model library byte for byte | Unit | **Pass** |
| Hidden reasoning never reaches the screen | Mocked e2e (H): no thinking text in any message to the app; unit: source check of the handler | **Pass**, but in the mocked runs the reasoning was dropped by the model library before the handler (thinking off), so the handler path is covered **only by the unit/source check** |
| Hidden reasoning never saved | Mocked e2e (H): saved session has no reasoning text; unit: `forDisk` strips thinking blocks | **Pass** |
| Overall deadline | Mocked e2e (I): model reasons for 90 s, deadline 1 minute | **Pass**: stopped at 63 s with the deadline message |
| Same behaviour for FCC and direct Ollama | Mocked e2e (H, both routes) | **Pass** |
| Failover notice and "I tried X, then Y" message | Mocked e2e (J) | **Pass** |
| All of the above with a real reasoning model | | **Untested** (the CI runs used `qwen3-vl:4b-instruct`, which doesn't reason) |
| Resuming a saved Claude sign-in conversation without its thinking blocks | | **Untested** (a possible risk: Anthropic may expect earlier thinking blocks when resuming tool use) |

## Agent file tools: `edit_file` and `find_files`

Two tools added to CLU 2's own agents (no new model, framework or dependency; no background process). Code:
`sidecar/filetools.mjs` (the walk, the edit and the safe write) and the two tool definitions in `sidecar/tools.mjs`.
Every path goes through `safety.mjs`, the same checks the existing file tools use.

- **`edit_file`** changes part of an existing text file: `replace`, `insert_before`, `insert_after` or `delete` one
  exact piece of text that must occur exactly once, or `undo` the last edit. It never creates a file and never
  rewrites a whole file (that stays `write_file`'s job, with its own yes).
- **`find_files`** finds files and folders by name or glob (`*.md`, `src/**/*.test.js`, `{a,b}`), in one folder
  (default: where the agent works), and returns each path with its type, size and modified time, up to a limit
  (100 by default, 500 at most).

Who gets them:

| Agent | `find_files` | `edit_file` |
| --- | --- | --- |
| The chat (primary agent), Full mode | yes | yes |
| The chat, Lite mode | no (Lite's tool list unchanged) | no |
| Builder, Writer (agent type `maker`) | yes | yes |
| Scout, Reviewer (`researcher`) | yes | no: they report, they don't rewrite |
| Tidier (`organizer`) | yes | no: it moves and renames, never edits |

The five specialists, the primary agent, the agent types and the limits (3 agents at once, 1 on a local model) are
unchanged.

### Security: how each requirement is met

| Requirement | How | Test |
| --- | --- | --- |
| Through `safety.mjs`, no separate mechanism | `edit_file` uses `checkWrite` (as `write_file` does), with the agent's own folder as `own`; `find_files` uses a new `checkFind` in `safety.mjs`, which is `checkRead` (recursive) plus the workspace rule; each folder entered and each result goes through `checkRead` | all below |
| "Allow File Edits & Commands" off | `edit_file` refuses, as `write_file` does; `find_files` only reads, like `list_files`, so it still works | **Pass** (unit) |
| No credentials or secrets | Key, password and token files (`.ssh`, `.env`, `.aws`, `auth.json`, keychains…) are blocked for edits; `find_files` leaves them out of results and refuses to search their folders | **Pass**: `.env`, `~/.aws/credentials`, `~/.ssh/id_ed25519` |
| No path traversal | Paths are resolved before checking; outside the home folder is blocked | **Pass**: `../../../../etc/hostname`, `/`, `~` (whole home) |
| No writes outside authorized workspaces | Unchanged policy: an agent edits freely only in its own folder; any other file in the home folder needs the user's yes; startup files and system folders never | **Pass**: other folder with "no" → unchanged; with "Allow" → edited; `~/.bashrc` blocked |
| Symlinks and resolved paths | Both the path and where it really leads are checked; the real file is written (the link stays a link); `find_files` never follows a symlink into a folder | **Pass**: a link named `innocent.txt` → `~/.ssh/id_ed25519` blocked; a linked folder to `~/.ssh` blocked and not listed; a link to `/etc` listed as a link, never entered |
| User approval for sensitive operations | Edits outside the agent's folder and searches outside the workspace ask, with what will change ("Edit plan.txt (replace 1 line at line 1)?") | **Pass** |
| Logging without secret contents | The activity log records `edit_file`'s path and action, and only the length of the target and new text | **Pass** (unit) |

### Correctness: edits that can't corrupt a file

| Requirement | How | Test |
| --- | --- | --- |
| Target exists and is unambiguous | Missing text: refused, with a hint if it's there with different spacing. Two or more matches: refused, with their line numbers. Empty target: refused | **Pass** |
| No silent whole-file overwrite | A target that is the whole file is refused ("use write_file") | **Pass** |
| Encoding preserved | UTF-8 with or without BOM, UTF-16 LE/BE with BOM; `\r\n` files keep `\r\n` (new text converted); permissions kept. Other encodings (e.g. Latin-1) and binaries refused, unchanged | **Pass** |
| Backup and rollback | The old bytes are copied to `CLU 2/Edit Backups` (private to the user; newest 200 kept) before writing; the new file is written to a temporary file and renamed over the old; then read back. A failure leaves the original (or puts it back) and no temporary file. `undo` restores the backup unless the file changed since | **Pass**: simulated disk-full during the write, for a normal file and a hard-linked one |
| A file changed by someone else mid-edit | Compared just before writing; refused if it changed | **Pass** |
| Parallel agents | A lock per file across processes (background agents are separate processes), plus the compare-before-write | **Pass**: 4 agent processes × 5 edits to one file at once, plus each its own file: all 20 edits present, nothing corrupted, no locks or temporary files left; 5 overlapping edits within one process also all applied |
| Discover before editing, verify after | `find_files` → `read_file` → `edit_file`; the result says the new size and asks the agent to read it back | **Unit only**: no live model has used the tools yet |

### Test results

- `test/edittools.test.mjs`: **18 groups of checks, all passed** (run with `npm test` in a temporary home folder).
- Updated expectations in `test/agents.test.mjs` and `test/agentrun.test.mjs` (the maker's tool list now includes the
  two tools; `agentrun` checks it in a real forked agent process): passed.
- Full regression suite (`npm test`, 79 test files): **passed** (exit 0).
- **Untested**: a live model choosing and using these tools; Windows paths (drive letters, `\`) on a real Windows
  machine; files on network drives.

### Performance

`find_files` on this repository (42,782 files, 4-core container): 376 ms to visit 13,284 entries with the default
exclusions (node_modules and the rest skipped), 15 MB more memory, then released; 270 ms to the 500-result limit with
`node_modules` included. The walk stops at 500 results, 50,000 entries, 10 seconds or 32 folders deep, so time and
memory stay bounded. `edit_file` handles files up to 5 MB and reads each file twice (to plan and to compare before
writing). Each tool adds a few hundred tokens to the tool list the model receives in Full mode (Lite mode unchanged).

### Limitations

- `undo` works within the running session (agent or chat) only; older backups stay in `CLU 2/Edit Backups` and can be
  restored by hand.
- Backups are copies of the files edited, kept on this computer; credential files can't be edited, so none are copied.
- Patterns ignore letter case on every system.
- A file with hard links is written in place (a rename would break the link), so that one case isn't atomic; a failure
  there is put back from the backup (tested).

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

Latest: `CLU-2-Setup.exe` from `a749009` (watchdog, deadline, hidden reasoning, research changes of `ad4f769`), run
[46752747559](https://github.com/Ashtro10/Archivum-0x01/actions/runs/46752747559), artifact **CLU-2-Setup** (until
2027-03-01), 89.5 MB.

SHA-256: `04fa6f62892e0319d60acc78d48ce428809fb04ac6951c431a0350b127416c80`

Previous: from `dc74333`, run 46737071142, SHA-256 `f63ffcad5a7030b0596e281149f13579e463d128f138d9e6360f012843653724`.
Both passed the same checks below.

All 21 smoke checks passed on Windows Server 2025: silent install; every part in place; Start-menu shortcut; Apps &
features entry; hands and voice helpers start; bundled FCC 6.19.65; first launch starts the sidecar and FCC;
FCC on 127.0.0.1 only; **FCC running with `HTTP_READ_TIMEOUT=600`**; the sidecar connects FCC and picks its model;
a streamed chat and a tool call through FCC (to a stand-in provider, no API key); FCC ends with the app; restart keeps
settings and model; silent uninstall; user data kept. Rust unit tests: 16 passed.

It doesn't include the agent file tools (`edit_file`, `find_files`, commit `bd61c4f` and later): those are tested by `npm test` only, not in an installed build yet. Unsigned, like Roamies' Windows installer: SmartScreen warns.

## Outstanding issues and the smallest fixes proposed

1. **Full mode doesn't finish on a 4-core CPU** (12k-token prompt read at 15–24 tokens/s). Measured options: Lite mode
   (2k tokens, finished in 105 s), the Instruct model (no hidden reasoning, finished in 579 s), faster hardware (see
   `LAPTOP-BENCHMARK.md`), or a cloud model through FCC.
2. **Watchdog**: done in `a749009` (see above). Still untested with a real reasoning model and with a resumed Claude
   sign-in conversation.
3. **Dynamic tool selection** (investigated, not built): a calculation doesn't need the 3,889 tokens of drawing tools
   or 1,615 of jobs and connections; selecting tools per request could save ~6,600 tokens. But the tool list sits in
   front of the conversation in the model's prompt cache (test B reused 12,205 cached tokens), so changing it per
   request would lose that reuse. The gg-ai library only loads tools on demand for Anthropic's API and OpenAI's
   Responses API, not for local models.
4. **Research retrieval**: the `ad4f769` changes pick the right second pages, but on GitHub's runners those reads come
   back empty in ~4 ms (cause unknown; the probe should record the HTTP status) and Lexicanum returns 403. Not
   verified to work. Yearly Everest figures weren't found on any page read.
7. **The small model ignores "don't fill in numbers"** (C-lite invented two sources and a figure). A fix in the app
   could check each number and source in a reply against the retrieved text and flag the ones not found, as the test
   harness already does. Not built.
5. **Search engines often return nothing** from GitHub's servers (A, C, D); only the reference-wiki fallback answered.
   Whether they work from a home connection is untested.
6. The model in D chose a "last day" time filter for historical data; not corrected by CLU 2.
