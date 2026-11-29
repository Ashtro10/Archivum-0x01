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
