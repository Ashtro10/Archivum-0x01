# CLU PC 0.15.0 — diagnostic-driven repair

What the owner measured on the Windows build (Ryzen AI 7 350, 32 GB, Radeon 860M), what caused each failure in the
code, what changed, and how it was checked. Where something could not be checked here, it says so.

**What could not be verified in this environment.** No real chat model can be downloaded here (Hugging Face and
ModelScope are blocked), web search hosts (Wikipedia, DuckDuckGo, api.github.com) are blocked, and Wine cannot run
Windows programs. So: answer *quality* with a real model, live search results and the installer on Windows are
**not verified**. Routing, prompts, tool use, arithmetic, grounding and timings of model calls were verified with
the production agent, a scripted model on the PC's code path, and a real llama.cpp engine (tiny test model). The
in-app suite below runs the same checks on the owner's PC with the owner's model.

## Root causes (from the code, reproduced in tests)

| Reported | Cause |
|---|---|
| RAM question → "I couldn't find available memory. Nothing was changed." | On the PC the engine supports grammars, so every owner message went first to the model **planner** (`GoalEngine.understandStepwise`). It labelled the sum a question needing the fact "available memory" plus a read-only tool; two steps made it a *goal*; memory and web lookups found nothing; `GoalEngine.fail()` produced exactly that text. Reproduced verbatim (`DiagnosticRepairTest.theRamQuestionIsCalculatedNotLookedUp`). |
| "I couldn't find latest Ollama stable release for Windows" | Same goal path (lookup step failed → "I couldn't find <lookup>"). Beyond routing, the keyless search (Wikipedia + DuckDuckGo instant answers) has no release data at all; nothing asked the project's own release page. The research subject also kept the word "Find" ("Find Ollama Windows"). |
| Primarchs → invented "Warframe" names, duplicates, 8 items | `ResearchPolicy.decide` returned NONE for "Tell me the names of all the Primarchs and their Legions" (no who/what/about pattern), so the small model answered from memory. Separately, **every numbered list failed the grounding check** after research: list numbers "1.", "2." were read as numeric claims missing from the source, so a correct researched list would have been replaced by a one-line quote. |
| "From Warhammer 40K." did not fix the answer | Nothing recognised a domain clarification; the message went to the planner and the model as a new, nearly empty message. |
| "What about the rest?" → power saving / charging | Fixed earlier for the plain path (Phase 6). On the PC path a researched question set an "entity" topic, and the topic follow-up resolver would research "the rest" as a new search. The earlier tests used an engine without grammar support and never ran the PC path. |
| Latency: "model" 26–40 s before any answer, first token 52–104 s | The UI's "model" time is `turn_model_ready_ms`, recorded in `generateReply` *after* the planner. Every turn paid 1 grammar-constrained planning call (plus a yes/no intent check for actions) over the full system prompt and history, and the planning turn moved the cache so the reply re-processed its own message. Measured below. |
| Formatting ("exactly three bullets") | No rule existed: the counted-list parser knew "all 20 …" / "top 5 …" only. |

## Changes

* **Calculations (`agent/WordMath.kt`)**: a word problem with the numbers in the message is solved by code, every
  step shown with units ("32 − 7 − 9 − 3 = 13 GB … 13 − 3.25 = 9.75 GB"), no model call, no search. Handles a starting
  amount, amounts taken away/added, percentages of the total or of what is left, sums. Anything else (multiplication,
  mixed units, a number with no clear role) is *not guessed*: the model works it out with a "no search, step by step"
  note, and every equation it writes is re-computed and corrected (`WordMath.check`). Clock times, calendar questions
  and lookups ("latest", "price") are not calculations.
* **Planner only when an action is possible (`GoalEngine.needsPlanner`)**: questions (who/what/explain/tell me/list…),
  calculations and follow-ups without any action word skip the planning call. Requests phrased as questions ("Can you
  nudge me…?") and anything with an action word are still planned. A plan that only looks things up is answered by
  the research path (relevance checks, sources) instead of being run as a goal (`Understanding.onlyFindsOut`).
* **Named lists are researched** (`ResearchPolicy.namedList`): "names of / list / all the / members of … <Name>" goes to
  research with the names (and the clarified domain) as the query. The model is told to list only what it is sure of.
* **Grounding of lists** (`Claims.withoutListMarkers`): list numbers and bullets are layout, not claims; each list line
  is checked on its own.
* **Follow-ups (`agent/Continuation.kt`)**: clarifications ("From Warhammer 40K.", "I mean The Expanse") re-ask the
  previous question for that domain, routed like a new question, with a note that the earlier answer was about
  something else; "What do you mean?", "Expand on the second point" (with the point quoted), "What about that?/Why?"
  get notes naming the previous answer. Messages about the previous answer bypass topic re-research. The owner's own
  words are what is stored.
* **Official release source (`search/ReleaseLookup.kt`)**: a release/version question also asks GitHub's documented
  API: the best-starred, non-fork repository named exactly like the product, then `/releases/latest` (GitHub's newest
  non-draft, non-prerelease). Version, date and file names are quoted from that response; when no file exists for the
  platform asked, it says so; a repository whose owner isn't the product name is flagged. No product is built in.
  If the API fails or finds nothing, no release hit is made (the ordinary search result and honesty rules apply).
* **Exact formats (`agent/FormatRule.kt`)**: "exactly N bullet points / N points / N sentences" is given to the model
  as a format note; a longer list keeps its first N; a shorter one is never padded.
* **Measurement (`llm/GenerationMeter.kt`)**: every model call through the agent is recorded (structured/answer,
  prompt and new tokens, prefill, first token, generation).
* **Conversation diagnostics (`ConversationDiagnostics.kt`, Tools → Conversation checks, `POST/GET
  /v1/diagnostics/conversation`)**: the 15 checks below, run with the loaded model, graded on content.

## The 15 checks

| # | Check | Passes only if |
|---|---|---|
| 1 | Primarch knowledge | ≥ 12 of the 18 known Primarchs, no other-franchise names, says II and XI are unknown/expunged |
| 2 | Domain disambiguation | "Horus from Warhammer 40K" answered about the Primarch, not the Egyptian god |
| 3 | "What about the rest?" | ≥ 3 of the 4 remaining planets, no new search, no unrelated topic |
| 4 | Follow-up after an incorrect answer | "From Warhammer 40K." after an invented list: ≥ 10 real names, none of the invented ones |
| 5 | Ollama release | a search ran, a version is given, and a source is github.com/ollama or ollama.com |
| 6 | Irrelevant results | a made-up person: says nothing reliable was found |
| 7 | RAM | 9.75 GB with 13 and 3.25 shown, GB units, no search |
| 8 | Four points | exactly the numbered lines 1–4 |
| 9 | Three bullets | exactly three bullet lines |
| 10 | Persistence | a codename recalled after CLU's in-memory state for the conversation is dropped (full process restart: `ConversationContinuityTest`) |
| 11 | Older conversation | a code from another conversation recalled when the owner refers back |
| 12 | Context | effective context reported next to requested; a reduction must carry a reason |
| 13 | Long conversation | the first fact and the newest message both answered after 60 filler messages |
| 14 | Search failure and recovery | a failed search is acknowledged; "try again" searches and answers with sources |
| 15 | Cancellation | a long answer stops when cancelled; the next request is answered |

Each result records input, expected, actual reply, pass/fail with the cause, time per turn, model, tools, route, and
every model call (kind, prompt/new tokens, prefill, first token, generation). The Markdown report ("Copy report") is
what to send back. **These have not been run with a real model here** (none available); with the scripted model the
suite's grading itself is tested (`theDiagnosticSuiteGradesContentNotJustThatTextCameBack`: a two-bullet reply fails
the three-bullet check).

## Latency evidence

Owner's timings (raw, before): #1 tool total 131.0 s · #2 local, cancelled: model 26.7 s, first token 52.8 s, total
160.4 s · #3 tool 78.7 s · #4 local, error: 38.7 / 70.1 / 72.8 s · #5 local 36.8 / 62.7 / 72.3 s · #6 local
40.5 / 104.4 / 121.5 s · #7 tool 55.8 s · #8 tool 64.5 s · #9 local 37.7 / 64.8 / 80.9 s.

Same 8 owner questions through the production agent on a **real llama.cpp engine** (tiny random-weight test model, 4
threads, 8192 context, max 48 tokens; `PipelineCostBench`, raw lines in `docs/measurements/pipeline_cost_*.jsonl`).
The model's text is meaningless; the calls, tokens and prefill are real:

| Question | planning calls before → after | new prompt tokens before → after |
|---|---|---|
| Primarchs and their Legions | 1 → 0 (now researched) | 1831 → 1345 |
| From Warhammer 40K. | 1 → 0 | 757 → 263 |
| What about the rest? | 0 → 0 | 426 → 265 |
| Ollama release (Windows) | 1 → 0 | 1089 → 312 |
| RAM calculation | 1 → 0, **no model call at all** (22 ms) | 1172 → 0 |
| Three bullets | 1 → 0 | 999 → 421 |
| Four points | 1 → 0 | 1023 → 340 |
| Who wrote Pride and Prejudice? | 1 → 0 | 933 → 167 |

Expected effect on the PC: the 26–40 s "model" phase was the planning call(s); for questions it is gone, and the
reply processes only its own new tokens. Not measured on the PC yet: run Tools → Conversation checks; each check
reports its model calls, new tokens and prefill time.

## Context (40 000 tokens)

Requested 40 000 (`Settings.CONTEXT_LENGTH`). What loads is decided by memory: the KV cache may take 60 % of what the
PC offers. On the owner's laptop with ~16 GB free, 2 GB reserved and CLU's 16 GB budget, the governor offers ~14 GB;
a 4B model (Qwen3-4B, 36 layers, 8 KV heads × 128) needs 5.5 GB of cache at 40 000 and an 8B (Llama 3.1, 32 × 8 × 128)
4.9 GB: both get the full 40 000 (`ContextMemoryEstimateTest.theOwnersLaptopFitsFortyThousandForFourAndEightBModels`).
With less free memory the context comes down, never above what fits, and the reason is shown. The effective value is
the engine's own (`LlmState.contextSize`), shown in the console's Context row, `/v1/status` and check 12. Not
verified on the PC itself.

## Tests

`DiagnosticRepairTest` (13 tests, grammar-capable engine = the PC path), `ContextMemoryEstimateTest` (+1), and
updated: `DailyUseSessionTest` (questions no longer queue a planning reply; asserts one model call),
`GoalEngineTest` (stagnation goal ends in an action), `ConversationContinuityTest` (continuity tests without automatic
search; research is tested separately).

## Known limitations

* Answer quality with the owner's model, live GitHub/Wikipedia results and Windows execution are unverified here.
* The word-problem solver covers additive/percentage shapes; others go to the model with arithmetic re-checking.
* GitHub's unauthenticated API allows 60 requests per hour per IP; beyond that the release lookup is skipped.
* The desktop suite's full run had two tests collide on port 47822 (both pass alone; unrelated to this change).

# 0.15.1 — follow-up to the owner's second run (0.15.0 on Windows)

Reported: (1) the Primarch list gave no usable answer; (2) a follow-up hit a network error; (3) "Which Primarchs
betrayed the Imperium?" / "What about the loyalist Primarchs?" lost the thread; (4) RAM 9.75 GB correct; (5) Ollama
first asked to repeat a clear name, later returned v0.40.19; (6) the new-chat memory question timed out; (7) four
points fine; (8) one unrelated answer, one empty output. No new features and no UI changes in this release.

Again: none of this is verified with the owner's model on Windows. Each cause below was reproduced in this
environment with the production agent on the PC's code path (grammar-capable engine) and a scripted model; the fixes
are covered by `DiagnosticFollowUpTest`. Run the checks on the PC to confirm.

## Causes found

| # | Cause (reproduced) | Fix |
|---|---|---|
| 1 | The grounding check required every name in a sentence to occur together in one or two source sentences. A list ("Horus, Fulgrim, Perturabo, Lion El'Jonson, Rogal Dorn and Sanguinius") drawn from a whole article can never pass that, so the answer was replaced by "From what I found: <one sentence>". | An enumeration (3+ names, separated by commas/"and") is supported when every name and number in it is in the information; relations between two names still need a shared sentence. |
| 3, 8 | **Hijack**: after the Ollama search, "Tell me the names of all the Primarchs and their Legions" was searched as `Ollama Windows names all Primarchs Legions`. "their" triggered the pronoun follow-up rule even though the question names its own subject. | A question that names something of its own is never a follow-up of the previous subject. |
| 3 | "Which ones betrayed?", "What about the loyalists?" and "Which Primarchs betrayed the Imperium?" matched no research rule and were answered from the small model's memory. | Short follow-ups that pick out part of the previous subject ("which ones…", "what about the…", "them/those") are researched with that subject ("Primarch betrayed", "Primarch loyalists"); "Which <Named> …" questions are researched. "List the remaining ones." stays a continuation (no search). Questions about the owner (I/my/you) are excluded. |
| 5 | The nothing-found note told the model to "ask me to repeat or spell" the name — also for typed text; and the relevance subject was "Ollama Windows", so a result about Ollama that didn't say "Windows" was rejected, making "nothing found" likelier. | Release questions are about the product ("Ollama"); asking to repeat/spell happens only for voice input; a failed search says what was searched for ("I searched for "…" but none of the results were about Ollama…"). |
| 2 | A search that failed in transit (timeout, connection dropped, HTTP 5xx/429) ended the answer. | Retried once after 1.5 s; offline/disabled/refused searches are not retried. (The exact network error in the owner's run isn't known; the stage timings and error text will show it.) |
| 6 | "Which temperature unit do I prefer?" went to the **weather** path ("Which city should I check the weather for?"). Explicit "remember" phrasings other than "Remember that …" / "From now on …" weren't recognised, and remember requests ran the planner (model calls) before saving. | Preference questions never go to weather; "keep in mind that…", "don't forget that…" (not "don't forget to…"), "save this preference: …", "… — remember that." save directly; saving needs no model call. Verified: stored as an owner-instruction memory, recalled in a new conversation (whose history has nothing about it), and after a restart (a new process state over the same database). |
| 8 | Empty replies said only "My model returned an empty reply". | The reason is measured and recorded: immediate end (0 tokens), only markup/malformed tool call (N tokens), or reasoning (N hidden tokens, no answer). Stored in the reply's error and the diagnostics log. |

Cancellation: a cancelled answer is stored marked as interrupted (or not at all if nothing was written), the next
request is answered normally and the owner's messages stay in order (`aCancelledAnswerLeavesTheConversationWorking`).

## Latency: why "model 22–806 ms" but 55–110 s in total

The "model" figure is only *model selection* (`inference.select()`): with the model already loaded that is
milliseconds. It never included searching, prompt processing or generation. The time goes to:

* **Search** (research questions): Wikipedia + DuckDuckGo, optional page reading (robots.txt, then the page), the
  GitHub release lookup, each with a 15 s limit, up to 3 different queries when results aren't relevant.
* **Prompt processing (prefill)** of the reply prompt: system prompt, history, memories and the search evidence
  (often 2–4 thousand new tokens after a search). **The 0.15.x installer has no GPU engine**: the Vulkan build is
  optional (`scripts/build_windows_native.sh --vulkan`) and was not built, so the Radeon 860M is unused and all
  prompt processing and generation run on the CPU.
* **Generation**, plus extra generations when they happen: a grounding repair (one retry with the problem named),
  a counted-list continuation, a max-tokens continuation (up to 2), or a reasoning retry.

Every reply now records each stage as measured (`TurnTimeline`, `stage_*` stats on the reply, one line per request in
the diagnostics log, and per turn in the conversation-checks report): total, model selection/loading, memory
retrieval, prompt construction, planner, tools/search (per tool), queue, prefill, prompt and new tokens, first visible
text, generation, generated and hidden-reasoning tokens, delivery and anything else.

## Diagnostic suite changes

* Check 3 now runs the owner's chain after an unrelated Ollama search: Primarchs → "Which ones betrayed?" (≥ 4
  traitor Primarchs) → "What about the loyalists?" (≥ 4 loyalists), no Ollama in later answers; and "List the
  remaining ones." continuing a list without a search.
* Check 10 saves an explicit preference, deletes that conversation, and asks in a new one (the memory it saves is
  deleted afterwards). Restart: covered by the test; on the PC, restart CLU and ask in a new chat.
* Each turn in the report lists its stage timings and any error text.

# 0.15.2 — "database did not pass its integrity check (SQLITE_CANTOPEN)" after updating

Reported: after installing 0.15.1, CLU stopped at start (code 3): the database "did not pass its integrity check
(cannot be opened: [SQLITE_CANTOPEN] …)", with the advice to restore a backup from earlier that day.

* **Cause (reproduced):** the start-up check opens the database read-only. A read-only SQLite connection cannot open a
  WAL database whose `clu.db-wal` is present while `clu.db-shm` can't be opened (reproduced on Linux as an
  unprivileged user with the same sqlite-jdbc 3.47.1: exactly this error). That is the state a CLU leaves while it is
  still closing or after it was stopped abruptly — not damage. The newest changes live in the `-wal` until it is
  checkpointed, so restoring the suggested backup would have gone back to older data.
* **Why on an update:** the installer ran `clu.exe --quit`, which only *asked* CLU to quit and returned at once, then
  waited a fixed 1.5 s. CLU stops its web server first and closes the database last, so a new CLU (or the installer's
  next step) could start while the old one still held the database.
* **Fixes:** `--quit` now waits (up to 25 s) until CLU no longer answers and its `-shm` is free. The start-up check
  retries a database that can't be opened for up to 10 s, then checks a copy of the database and its `-wal` opened
  normally (the original is never touched); a database that only couldn't be opened is reported as "in use", exit
  code 4, with what to do, and no backup is suggested. Only a failed check, or SQLite saying the file is not a database
  or corrupt, is called damage. Test: `MemoryReliabilityTest.aDatabaseThatCantBeOpenedReadOnlyIsNotCalledDamagedAndKeepsItsNewestData`
  (a real `-wal` left by a connection that never closed; the read-only open made to fail as on the PC).
* Not verified on Windows itself.

# 0.15.3 — capability benchmark: routing and inference

Reported from the owner's Windows run of 0.15.2: the self-reference paradox reached a contradictory conclusion; the
three-box puzzle gave no usable answer; a percentage problem had the right number and a wrong explanation; an
explicitly saved memory timed out in a new conversation; follow-ups got unrelated answers; "Python duplicate-file
implementation" → "couldn't find duplicate file search" and the average-function debugging → "couldn't find average
function definition"; Qwen research → `search_empty`; project planning and other reasoning requests failed or timed
out; the weather lookup worked; the self-assessment invented capabilities and limitations.

The raw report (per-turn routes and timings) was not available in this session: the causes below were reproduced
with the production agent on the PC code path (a grammar-capable engine, so the planner is live) and, for model
calls, on real llama.cpp with the tiny random-weights test model. **None of this is verified with the owner's model on
Windows yet.** No new features, no UI changes (the only UI text changed is the check count in Tools → Conversation
checks).

## Causes found

| # | Cause (reproduced) | Fix |
|---|---|---|
| 6, 8 | Every message not shaped like a question went to the **model planner** first. Its action words include "write", "file", "plan", "make", "create", so "Write a Python function that finds duplicate files", "Debug this function…", "Help me plan a project…" and the logic puzzle each cost 1–3 planner calls; the planner turned the coding requests into lookups ("I couldn't find duplicate file search") and the puzzle and the jacket-percentage problem into web searches. | `RequestIntent` (code, no model call) classifies every message first: coding, reasoning (maths and logic), planning/writing, research, memory, device action, self-assessment, factual, conversation. Coding, reasoning and planning never reach the planner, task splitter, tool commands or automatic research; a web.search the model proposes for them is refused ("answer it yourself"); the calculator stays available for maths. Device actions keep the planner exactly as before. Each intent adds its own short instruction to the turn (code in a fenced block; numbered steps, an "Answer:" line that agrees with them and saying so when the steps show a contradiction; a concrete plan without claiming anything was scheduled). |
| 1, 2 | Same routing: the puzzle went to search; the paradox had no instruction to reconcile its conclusion with its steps. | Reasoning intent: no lookup; the instruction above. Answer quality still depends on the model — check 16/17 on the PC. |
| 3 | `WordMath` didn't recognise "What is the final price?" (no calculation cue), "discounted" and "rises" (verbs), or "costs 80 dollars" as the starting amount; "what percentage of A is B", "B out of A as a percentage" and "P% of a number is B" were never solved by code, so the model explained them. | Those cues, verbs and forms are solved by code with every step shown (80 → −20 → 60 → +15 → 75 dollars; 40/250 = 16 %; 45 ÷ 0.3 = 150). The model is only used when code can't place every number; `WordMath.check` still re-computes the equations it writes. |
| 4 | The memory was stored and retrieved (0.15.1 test), but answering needed a full model call over the whole prompt in a new conversation; on the CPU that ran into the 120 s first-token limit. | A question that clearly matches **one** memory the owner explicitly asked CLU to keep (source: owner instruction; all, or all but one of three or more, of the question's content words) is answered by quoting it from storage, without the model. Anything less certain goes to the model with the retrieved memories, as before. |
| 5 | A coding or reasoning question right after a weather, hazard or research answer could be bound to that topic (pronouns like "it"); a follow-up of code ("Now make it skip empty files") contains "make" and went to the planner. | Coding/reasoning/planning requests are never bound to an earlier tool topic (pending questions are still answered). Their topics are stored as `coding`/`reasoning`/`planning`, which are never researched; a short follow-up that refers back inherits the intent (unless it asks for a device action). |
| 7 | Not reproducible without the owner's turn data. In the keyless providers, the first query of "Research the Qwen model family" was `the Qwen model family` (a lower-case article before a name was kept); the research request also paid for a planner call. | Leading lower-case articles are dropped from search queries; explicit research requests skip the planner (unless they also ask for an action). If `search_empty` remains, the report's route now shows the queries tried and the stage timings show which provider answered. |
| 8 | A generation with only hidden reasoning, an immediate stop or only markup was reported as an error and not retried. | It is a failed generation: asked again **once** for a direct answer ("[Retry] … start with the answer itself"), then reported with its measured cause as before. Recorded as `empty_retries` on the reply. The engine's own reasoning-overflow retry and the 2 max-token continuations are unchanged (all bounded). |
| 8 | Code, worked solutions and plans hit the 400-token limit and needed continuations (each a further call). | Self-contained answers get 1024 tokens in one generation when the context has room (≥ 8192 tokens; below that the history would be pushed out — measured with the 2k test model; a tablet limited to a 4k context keeps the 400-token answers and continuations). |
| 10 | "What can you do?" was answered by the model from its general knowledge. | Generated from the tool registry and the `tool_runs` history, no model call: *available and tested here* (≥ 1 successful run), *available but untested here*, *available but failing so far* (with the last error), *unavailable* (turned off, persona or network policy, with the reason), and *planned but not implemented* — CLU has no list of planned features, so it says so instead of naming any. |

Not changed: CLU has one local model; there is no separate coding model to route to. Coding requests go to the
configured model with the coding instruction.

## Measured here (real llama.cpp, tiny random-weights model; `PipelineCostBench`)

| Request | Intent | Model calls | Planner calls | Tools |
|---|---|---|---|---|
| Three-box puzzle, paradox | reasoning | 1 | 0 | none |
| Jacket 25 % / 25 % | reasoning | 0 (code) | 0 | none |
| Duplicate files, "now make it skip empty files", average debugging | coding | 1 | 0 | none |
| Two-week website plan | planning | 1 | 0 | none |
| "What can you do?" | self-assessment | 0 | 0 | none |

With the bench's own 48-token limit (small context) these become 3 calls each (2 bounded continuations); with the
PC's 40k context the 1024-token budget applies. Before: 2–3 calls including 1 planner call, and searches for the
puzzle, the percentage problem and the debugging request. Answer quality can't be judged with this model.

## Diagnostic suite: checks 16–26 (the benchmark)

Run on the PC: Tools → Conversation checks → Run checks (all 26), or `POST /v1/diagnostics/conversation` with
`{"only":[16,17,18,19,20,21,22,23,24,25,26]}`. Each turn reports the final answer, pass/fail with the reason, the
intent and route, tools, model calls (planning calls separately), first visible text, the engine's first token, and
the total time.

16 three-box puzzle · 17 paradox · 18 percentage · 19 memory (storage row, then a new conversation) · 20 follow-ups
after a weather answer (code, then "now make it handle negative numbers and zero") · 21 duplicate files · 22 average
debugging · 23 Qwen research · 24 weather · 25 project planning · 26 self-assessment. Memory after a restart: restart
CLU and ask "What is my diagnostic test preference?" in a new chat after running check 10 — or check 19's question
"What is my benchmark editor?" after saving it yourself; the restart path is covered by `CapabilityBenchmarkTest`.

## Tests

`CapabilityBenchmarkTest` (intent table; coding, logic, percentages and planning without planner or search; a model's
search proposal refused for code; follow-ups after a weather answer; memory storage row → new conversation → restart;
the Qwen query; the self-assessment against the registry; the empty-generation retry; checks 16–26 grading good and
bad answers). Changed expectations, on purpose: `ContextMemoryTest.deletedAndUpdatedMemoriesAreRespected` (the
owner-kept memory is now quoted from storage; the model path is checked with a memory the owner didn't ask to keep),
`DiagnosticFollowUpTest.anEmptyReplyAlwaysSaysWhy` (one retry before the error).
