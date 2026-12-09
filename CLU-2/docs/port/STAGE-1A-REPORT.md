# Stage 1a: the memory record, editor, pinning, categories, revisions and instructions

Date: 2026-12-08. **Not committed, not pushed.** It builds on the working tree that was preserved in `/home/user/clu-preserve-20261208-213428/`; that backup is untouched.

The source of the port is the original CLU, branch `claude/clu-android-ai-build-5cspi2` at `5748efb`:

- `core/.../memory/Memory.kt`
- `MemoryService.kt`
- `agent/CluAgent.kt`
- `persona/PromptBuilder.kt`
- `desktop/.../shell/index.html`
- `shell.js`

## 1. Checked against the original before building

- **Categories:**
  - **12**, not 13. The plan's "13" was my counting error, and no category was added to match it.
  - In order: core fact, experience, diary (legacy), temporary, insight, manual, preference, project, instruction, decision, knowledge, procedure. The labels are the original's.
  - The editor offers **11**: the original's `selectable` leaves out the legacy diary category.
  - Kinds follow the original's `MemoryKind.of`:
    - Core: core fact, preference, instruction, project, manual, insight;
    - Episodic: experience, decision, diary;
    - Semantic: knowledge;
    - Procedural: procedure;
    - Working: temporary.
- **Editor fields** are the original form's:
  - title;
  - "What happened (your words)";
  - "When did it happen?" (free text, never the entry date);
  - people and places;
  - category;
  - "How sure?" (personal recollection, confirmed fact, uncertain);
  - importance (normal, important, very important).

  Pinning is separate, as in the original. Tags are not in the original form, so they aren't here.
- **Two places where your decisions differ from the original**, implemented as you decided:
  - **Instructions:** the original put them in the system prompt, but **at most 12, each cut to 300 characters**. Here every instruction goes in, whole.
  - **Pinned memories:** the original did *not* always include them; it halved their relevance threshold. Here every pinned memory is always included, on top of the 40 picked by relevance.

## 2. What was built

### `sidecar/memorymodel.mjs` (new)

- the categories, kinds, sources, certainty and importance;
- `view()`, which reads any stored fact as a full record (old facts read as a core fact from a conversation);
- `cleanFields()`, which checks the editor's input and refuses empty text, the legacy diary category and unknown values;
- revisions;
- prompt text;
- the instructions block.

### `sidecar/store.mjs`

- **The 150-memory cap is removed.** Nothing is dropped for age or count. The old code deleted the oldest facts silently.
- `createFact`, `updateFact` and `pinFact`:
  - every change keeps the version before in `memory-revisions.json`, which is local and never synced;
  - an unchanged save writes nothing;
  - forgetting a memory, or Forget everything, removes its revisions too.
- `pickFacts(context, 40)`:
  - the original 40-memory selection, unchanged: same scoring, same stop-word list;
  - instructions are never picked here;
  - every pinned memory is added on top.
- `instructionFacts()`: every instruction, oldest first (the original's order).
- `factsForPass(context, 150)`:
  - the memory pass, compaction (folding) and the lessons pass are shown the 150 most relevant memories, instead of all of them;
  - with 150 or fewer memories this is exactly all of them, as before;
  - a pass never sees an instruction to rewrite.

### `sidecar/sidekick.mjs`

**Instructions**

- They end CLU's system prompt in all three modes: full agent, Lite and Conversation Mode.
- They are CLU's only; MALVEX and ISHA never get them.
- They sit in the stable prefix, so they are read once per conversation and then cached.
- A full agent built before an instruction changed is rebuilt. The change can come from the editor, pinning, forgetting or sync.

**The memory pass**

- When the model says a statement updates a memory, that memory's text is edited in place, with a revision. Its pin, category, people and so on stay.
- It used to be deleted and saved again, bare.
- Instructions are never touched by it.

**Other**

- What CLU tells ISHA leaves instructions out.
- The panel gets every memory as a full record, the editor's choices, and the open memory's revisions.
- The actions are `panel_memory` (add and edit), `fact:pin`, `fact:open`, `fact:close` and `forget`.

### `sidecar/sync.mjs`

**Two silent-loss limits found and fixed**

- **Long memories were dropped on other computers.** Another computer dropped any memory longer than 500 characters, or longer than 2,000 characters as serialised. A memory from the editor (up to 4,000 characters) would never have synced. Memories now take 4,000 characters, and 16,000 as serialised. Reminders keep their old limits.
- **Large sync files were ignored without a word.** A computer's sync file over 5 MB (about 21,000 memories) was skipped silently. The limit is now 64 MB, and a file over it is reported in the panel's sync status and the log.

### `panel/panel.js` and `panel.css`

The Memory → What I remember tab is now the browser.

**The list**

- kind chips with counts;
- category filter;
- search (title, text, people and places);
- Add memory;
- each row shows Pin or Unpin, Edit and Forget, with pinned rows marked.

**The editor** has the original's fields and wording ("CLU treats this as your account, not something it witnessed…"), plus:

- the memory's kind;
- where it came from;
- when it was saved and changed;
- its earlier versions, each with its reason ("edited", "pinned", "changed by CLU after a conversation").

A save the sidecar refuses reopens the editor with what was typed.

## 3. Tests: actual results

Every test below ran here. "Stand-in" means a scripted stand-in model or the panel's preview data rather than a real model; it says so where it applies.

| Test | What it ran on | Result |
|---|---|---|
| `npm test` (the full sidecar suite, including the new `memory.test.mjs`) | real code, real files in a temporary home folder | **passed, exit 0** |
| `memory.test.mjs` | real `store.mjs`, `memorymodel.mjs` and `sync.mjs`; `sidekick.mjs` checked statically | **passed** (details below) |
| `sync.test.mjs` | real code | **passed**; reminders' old limits still enforced |
| `companions.test.mjs` | real code | **passed** |
| `safety.test.mjs` | real code | **passed**; new cases block writes to `memory-revisions.json` on macOS, Linux and Windows paths |
| `e2e/ui-check.cjs` | real panel in Chromium, with the **preview's stand-in** for the sidecar | **passed**, including the new memory-browser check |
| Editor run against the **real sidecar** (`panelrun.mjs`, scratchpad) | real sidecar, text stand-in model | **passed after two fixes it found** (below) |

What `memory.test.mjs` checks:

- the 12 categories and 11 offered;
- old facts read correctly;
- bad fields are refused;
- **400 of 400 memories kept**;
- `memory.json` is still version 1;
- edits and pins keep revisions, and forgetting removes them;
- every pinned memory is picked, on top of 40;
- instructions are never picked; **all 15 are in the block, whole**;
- passes see at most 150;
- the sidecar wiring;
- **a full 3,000-character memory crosses sync whole, and an edit to it follows**.

What the real-sidecar run found and confirmed:

- **Found:**
  - the editor's Save message was routed to the setup guide's handler and never arrived;
  - a new instruction didn't reach a full agent built earlier.

  Both were fixed, and unit tests now guard them.
- **Confirmed afterwards:**
  - old facts read as a core fact from a conversation;
  - add, plus refusal of empty text and of the legacy diary category;
  - edit, with the version before kept;
  - pin;
  - the open memory's revisions;
  - `memory.json` holds no revisions;
  - in the next request, the instruction is in the system prompt and not in the memory section, the pinned memory and the edited memory are in the memory section;
  - forget removes the memory and its revisions.

The panel UI was checked only against the preview's stand-in. The panel and the real sidecar together, in the installed app, were **not** run here.

## 4. Prompt cost of pinned memories and instructions

Requests were captured from the real sidecar, both builds. **Before** is HEAD plus the preserved backup, the code as it was before stage 1a; **after** is stage 1a.

Tokens were counted with the **real model's tokenizer** (Qwen3-4B, through its server's `/extras/tokenize`).

The scenarios, each with 60 ordinary memories:

- **S0:** nothing else;
- **S1, typical:** 5 short instructions and 5 pinned memories;
- **S2, stress:** 15 instructions of about 400 characters each and 12 pinned memories.

| | S0 | S1 | S2 |
|---|---|---|---|
| Conversation Mode request, before → after (characters) | 2,413 → **2,413** | 2,683 → 3,267 | 2,685 → 9,547 |
| Conversation Mode tokens (after); change from S0 | 523 | 759 (+236) | 2,067 (+1,544) |
| Full agent request, before → after (characters) | 35,185 → **35,185** | 35,513 → 36,129 | 41,170 → 42,535 |
| Full agent tokens (after); change from S0 | 9,307 | 9,595 (+288) | 10,983 (+1,676) |

- **With no instructions or pins, the request is byte-for-byte the same as before stage 1a.**
- **Full agent, before stage 1a:** long "instructions" were ordinary memories mixed into the memory section. After, they move into the system prompt. In S2 the memory section shrinks by 4,951 characters while the system prompt grows by 6,286.

## 5. Latency on the real model

Measured with Qwen3-4B Q4_K_M on llama-cpp-python, 4 CPU threads, in Conversation Mode.

| Run | Tokens read | Prompt reading time | First words after |
|---|---|---|---|
| S1, after (2 runs) | 410 | 9.0 / 9.6 s | 9.0 / 9.7 s |
| S2, after (2 runs) | 1,692 | 41.1 / 39.5 s | 41.2 / 39.5 s |
| S0, after, round 1 (nothing cached) | 566 | 10.7 s | 10.7 s |
| S0, round 2, before / after (prefix cached by the server) | 153 / 128 | 3.6 / 2.5 s | 3.6 / 2.6 s |
| S2, two messages in one conversation | 440, then 486 | 11.1, then 11.7 s | — |

- **The model reads 41–53 tokens a second** here (19–25 ms per token).
- **A cold first reply costs** about +5 s for typical use (S1) and about +35–40 s for the stress case (S2).
- **After that, the instructions are cached.** In S2, the second message of the conversation read only 486 new tokens, not the whole prompt again.
- **Round 1, before, S0 failed** with "Can't reach Srv on this computer" while the server was warming up. It is reported as a failure, not counted. The before/after comparison for S0 rests on the byte-identical requests in §4, not on that run.
- **Problem to note:** on a CPU-only local model, many long instructions make the first reply of each conversation much slower. Nothing is left out to avoid it, as you asked. A cloud model reads that prompt in well under a second.

## 6. Sync and memory size

Measured with the real `sync.mjs` and `store.mjs` on this machine (Xeon at 2.3 GHz, 4 cores). Synced memories are real-looking: some have a title, people and places.

The benchmark is `e2e/syncbench.mjs`, for re-running.

| Memories | Sync file | Pass, this computer (merge, encrypt, write) | Pass, other computer (read, decrypt, merge) | Pass with nothing changed (every minute) | Pick for a request | Save one memory | `memory.json` |
|---|---|---|---|---|---|---|---|
| 150 | 0.03 MB | 7 ms | 2 ms | 3 ms | 0.6 ms | 3 ms | 0.02 MB |
| 1,000 | 0.23 MB | 17 ms | 11 ms | 15 ms | 2.8 ms | 3 ms | 0.15 MB |
| 5,000 | 1.16 MB | 74 ms | 61 ms | 78 ms | 8.9 ms | 12 ms | 0.75 MB |
| 20,000 | 4.65 MB | 317 ms | 366 ms | 344 ms | 29 ms | 33 ms | 3.0 MB |
| 50,000 | 11.65 MB | 822 ms | 912 ms | 1,115 ms | 70 ms | 56 ms | 7.5 MB |

- Every memory arrived at every size.
- **Cost grows linearly.** At 50,000 memories a sync pass takes about a second, and it runs on the sidecar's main thread. A request that starts during a pass waits up to that long.
- Nothing is truncated to avoid this.
- Under 5,000 memories every cost is below 0.1 s.

## 7. Preserved behaviour

- Latency work from rounds 1–15: requests with no instructions or pins are byte-identical.
- The 40-memory selection: same scoring and stop words; the restored stop-word list is byte-identical to the original.
- Companion privacy: no instructions, memories or pins reach MALVEX or ISHA, and what CLU tells ISHA leaves instructions out.
- Permissions: the new file sits in the protected data folder, with test cases added.
- Sessions, sync tombstones and memory file version 1: unchanged.

## 8. Not in stage 1a

- working notes (stage 1b);
- the diary (stage 1c);
- relations, documents and the person filter (subsystem 2);
- suggestions, tidy-up, learning and health (subsystem 6);
- parsing "when" into dates; it is kept exactly as typed.

## 9. Files

**Changed:**

- `sidecar/store.mjs`
- `sidecar/sidekick.mjs`
- `sidecar/sync.mjs`
- `panel/panel.js`
- `panel/panel.css`
- `sidecar/e2e/ui-check.cjs`
- `sidecar/test/safety.test.mjs`
- `docs/port/PLAN-1-MEMORY-DIARY-WORKING.md` (category count and the pinned and instruction wording corrected)

**New:**

- `sidecar/memorymodel.mjs`
- `sidecar/test/memory.test.mjs`
- `sidecar/e2e/syncbench.mjs`
- this report
