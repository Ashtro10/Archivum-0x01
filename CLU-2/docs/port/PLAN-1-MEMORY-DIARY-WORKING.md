# Port plan, subsystem 1: memory browser, diary and working notes

**Status:** a plan only. Nothing is ported yet. Nothing is committed.

- **Source:** branch `claude/clu-android-ai-build-5cspi2` (`5748efb`), read from git, not checked out.
- **Target:** CLU-2 (`CLU-2/showcase`): Node sidecar, panel JS, JSON stores.

## 1. What the original does

### 1.1 Files read

| File | Lines | What it holds |
|---|---|---|
| `core/.../memory/Memory.kt` | 485 | `Memory` record, categories, sources, certainty, `MemoryRepository` (save with revisions, soft delete, pin, term index, rank, timeline), `ProposalRepository` |
| `core/.../memory/MemoryService.kt` | 430 | The five kinds, per-record metadata (kind, confidence, access count, reinforcement, approval), recall and ranking, relations, detail, overview, `VectorIndex`, **`WorkingMemory`** |
| `core/.../memory/MemoryFormation.kt` | 143 | Rule-based extraction from what the owner says: temporary → working notes; facts, preferences, procedures → saved or suggested by policy; repeats reinforce; conflicts become suggestions |
| `core/.../diary/Diary.kt` | 159 | **`DiaryRepository`**: entries by day, add, edit, soft delete, list by day or month, months with counts, word search, promote to memory |
| `core/.../api/MemoryRoutes.kt` | 236 | HTTP API: overview, recall, detail, relate, working notes (list, add, delete), consolidation, learning, health, backups, maintenance |
| `core/.../db/Schema.kt` | — | Tables `memories`, `memory_terms`, `memory_meta`, `record_revisions`, `working_memory`, `diary_entries` (with migrations) |
| `core/.../persona/PromptBuilder.kt` | — | Working notes go into CLU's prompt (CLU only, at most 5, this conversation's) |
| `app/.../ui/MemoryScreens.kt`, `DiaryScreens.kt` | 290 + 121 | Android screens |
| `desktop/.../shell/index.html`, `shell.js` | — | PC memory view, with tabs Browse, Working notes, Tidy-up, Learning, Health & backups |
| `docs/STAGE1_SEARCH_MEMORY_DIARY.md`, `docs/convergence/M4_MEMORY_KNOWLEDGE.md` | — | Behaviour and the tests that prove it |

### 1.2 Data models

**Memory**

| Field | Meaning |
|---|---|
| `id` | |
| `category` | 12 categories; see below |
| `title`, `content`, `summary`, `retainMode` | the text, and whether the full text, a summary or both are kept |
| `eventAt`, `eventHasTime`, `eventDate` | when it happened, from a known time to "unknown" |
| `source` | `OWNER_SUPPLIED`, `OWNER_INSTRUCTION`, `CONVERSATION`, `APPROVED_INFERENCE`, `IMPORTED` |
| `people`, `tags`, `places` | lists |
| `pinned`, `importance` (0–3), `certainty` | |
| `scope` | `clu`, or a character's private scope |
| `expiresAt` | |
| `createdAt`, `updatedAt` | |
| `deleted` | soft delete, kept for sync |
| `links`, `mergedInto` | relations and merges |
| `hlc`, `origin` | sync versioning |

- **Categories:** 12 (verified against `Memory.kt` at `5748efb`): core fact, experience, diary (legacy), temporary, insight, manual, preference, project, instruction, decision, knowledge, procedure. The editor offers 11: every one except the legacy diary entry.
- **Kinds**, from the category:
  - Core: facts, preferences, instructions, projects, manual, insights;
  - Episodic: experiences, decisions;
  - Semantic: knowledge;
  - Procedural: procedures;
  - Working: temporary.
- **Instructions** ("from now on…") always go into the prompt; they are never ranked by relevance.
- **Metadata** (local only): kind, confidence, last accessed, access count, reinforced, review date, source reference, approval.
- **Revisions:** every edit keeps the previous version (`record_revisions`), shown in the detail view.

**Working note**

- `id`, `conversationId?`, `kind` (`TASK`, `PLAN`, `NOTE`, `CONTEXT`), `text` (≤ 2000), `createdAt`, `expiresAt`.
- It expires after the setting `memory.workingHours`, and expired notes are purged.
- It **never becomes persistent memory by itself**. "Keep" opens the memory form, prefilled, and the note goes once that memory is saved.

**Diary entry**

- `id`, `date` (`yyyy-MM-dd`, local), `title` (the first 8 words if none is given), `body`, `source` (`manual` or `conversation`), `conversationId?`, `memoryId?` (once promoted), created and updated times, `deleted`, `hlc`, `origin`.
- Deleting erases the text; a promoted memory stays.
- **Diary entries never reach the model's prompt.**
- "Keep as memory" copies an entry into memory. It shows the text for editing first, the owner picks the category (experience by default), and the entry keeps the link, so it isn't promoted twice.
- Sync with a paired device only when "Sync diary" is on, which is off by default.
- Search: every word, in the title or text, newest first.
- Browsing: by month, with counts.

### 1.3 Behaviour

**Memory browser** (PC Browse tab)

- kind chips;
- category filter;
- search;
- person filter, from and to dates, "include documents";
- Add memory;
- a form with title, content, category, date, people, tags, pinned and importance;
- a detail view with source, provenance, revisions and related records;
- delete.

**Working notes tab**

- the notes that haven't expired, with a count badge;
- Keep (into the memory form) or Drop.

**Diary** (Android: Menu → Diary)

- write, edit and delete;
- browse by month;
- search;
- Keep as memory;
- in chat: "add to my diary: …", "diary: …", "save this conversation to my diary" (saves the last exchange as "Me: … / Clu: …"), and long-press a message → Save to diary.

**Formation**, rule-based, offline and with no model call:

- first-person temporary statements ("I'm at the airport right now") → working note;
- stated facts and preferences → suggested or saved directly, by the `memory.formation` policy (off, suggest, or auto);
- a repeat reinforces the memory instead of saving it again;
- a conflict is never saved over the existing memory.

### 1.4 What the original depends on

| Dependency | What it is | Needed for subsystem 1? |
|---|---|---|
| `CluStore` (SQLite) | storage, transactions, HLC sync stamps | storage: yes (mapped to JSON, §2); HLC: no (CLU-2 has its own sync) |
| `SettingsStore` | `memory.enabled`, `memory.formation`, `memory.workingHours`, diary sync | yes: 3 settings |
| `memory_terms` index, `rank` | BM25-like word ranking | yes, for search (simple version, §2) |
| `VectorIndex` (embeddings) | semantic recall | no: optional in the original too; later |
| Archive links, documents, people | relations, "include documents", person filter | **no:** subsystem 2 |
| `ProposalRepository` (suggestions) | approval queue for inferred memories | **no:** subsystem 6 |
| Consolidation, PreferenceLearner, MemoryHealth | Tidy-up, Learning, Health tabs | **no:** subsystem 6 |
| Persona scopes | character-private memory | already covered by CLU-2's companions (their own store) |

## 2. How it maps onto CLU-2

| Need | CLU-2 today | Plan |
|---|---|---|
| **Storage** | `memory.json` (facts, commitments), written with a `.bak` copy, versioned (a newer file is never overwritten) | **Keep JSON**: no native SQLite dependency in the sidecar or the installer. New fields on facts are optional. New files `diary.json` and `working.json` in the same `Data` folder. Revisions in `memory-revisions.json` (local, never synced) |
| **The memory record** | a fact is `{ id, text, createdAt, updatedAt?, usedAt? }` | Add optional fields: `category`, `title`, `pinned`, `importance`, `people`, `tags`, `eventAt`, `source`, `certainty`. **Existing facts are read as category "core fact", source "conversation".** The kind comes from the category, as in the original |
| **Storage cap** | **`FACT_CAP = 150`: the oldest facts are dropped silently** | The original never drops a memory. **Decision needed (§5)** |
| **Sync** | encrypted folder sync merges facts by id over whole-object hashes (`sync.mjs`) | The new fields sync as they are, with no change. Diary: not synced in this stage (the original's default is off) |
| **The prompt** | `pickFacts(context, 40)`: the newest 8, then those sharing words, then recently used | Unchanged, except: pinned memories and **instructions always go in** (your decision, 2026-12-08). The original included every instruction but at most 12, each cut to 300 characters, and gave pinned memories half the relevance threshold rather than always including them: see STAGE-1A-REPORT.md; working notes for this conversation (≤ 5) go in the **dynamic** part of the prompt, so the cached stable part and the round 1–15 latency work are untouched; **the diary never goes in** |
| **Formation** | after a conversation, a model memory pass (`brain.mjs`) saves facts directly | Kept as it is. Port the original's **rule-based temporary-detail detection** only for working notes: no model call, so no latency cost. Suggested-for-approval formation belongs to subsystem 6 (Suggestions) |
| **Panel** | Memory: What I remember (list, search, Forget), Commitments, Companions | Memory tabs: **What I remember** (the browser: kind chips, category filter, search, Add, an Edit form, detail with source and revisions, Pin, Forget), **Working notes**, **Diary**, Commitments, Companions. Tidy-up, Learning and Health come with subsystem 6 |
| **The diary in chat** | nothing | A deterministic phrase handler in the sidecar, before the model (no model call): "add to my diary: …", "diary: …", "save this conversation to my diary". Only for CLU, never while a companion is active. It answers with what was saved |
| **Companion privacy** | companions get none of CLU's facts | Unchanged. Diary and working notes are never given to ISHA or MALVEX. A static test, like the transcripts', checks it |
| **Permissions and safety** | `safety.mjs` blocks writes to `CLU 2/Data` from file tools | The new files sit in `Data`, so they're covered by the existing rule. The test gets a case for each new file |

## 3. Stages, each small and testable on its own

**Stage 1a: the memory record and browser**

- **Build:**
  - store: optional fields, `updateFact`, `pinFact`, revisions file, category list, `kindOf`;
  - prompt: pinned and instructions always included;
  - panel: browser, form, detail.
- **Tests:**
  - store: old facts read unchanged, edit keeps a revision, sync round-trip keeps the new fields;
  - prompt: instructions and pinned always present;
  - ui-check: browse, filter, add, edit and detail in the panel preview;
  - full suite.

**Stage 1b: working notes**

- **Build:**
  - `working.json`: add, list (unexpired, this conversation or none), remove, purge on load;
  - TTL setting (default from the original's `memory.workingHours`);
  - rule-based temporary detection on the user's message;
  - ≤ 5 notes in the dynamic prompt;
  - panel tab with Keep (into the memory form) and Drop.
- **Tests:**
  - expiry with a fixed clock;
  - detection on the original's examples and non-examples (questions, hedges, third person);
  - never promoted without Keep;
  - real sidecar with a stand-in model: the note is in the request and gone after expiry;
  - prompt-cache check: the stable prompt is identical with and without notes.

**Stage 1c: the diary**

- **Build:**
  - `diary.json`: entries, month index, word search;
  - delete erases the text;
  - promote with editable text and a category, linked so it isn't promoted twice;
  - chat phrases;
  - panel page: write, edit, delete, months, search, Keep as memory.
- **Tests:**
  - the original's `DiaryTest` cases rewritten for the JSON store;
  - **the diary is never in a prompt** (static and run-time checks);
  - real sidecar: the phrases save with no model request;
  - ui-check.

Each stage runs the full unit suite, the UI check and the companion privacy tests before the next one starts. Latency: one stand-in run per stage, comparing request size and time to first byte against the current build.

## 4. Not in subsystem 1 (left for their own subsystems)

- relations;
- documents in search;
- the person filter (subsystem 2);
- suggestions, consolidation and learning;
- health and backups (subsystem 6);
- embeddings;
- diary sync between devices.

## 5. Decisions needed before stage 1a

1. **The 150-fact cap.**
   - Option A: keep every memory, as the original does. The prompt still takes at most 40, and the panel pages through them.
   - Option B: keep the cap.
   - Recommendation: A.
   - Effect of A: `memory.json` grows. It syncs whole each pass, so sync takes longer with thousands of memories.
2. **Storage.** JSON files (recommended: no new native dependency) or SQLite through Node's built-in `node:sqlite`, which is still experimental in the bundled Node.
3. **Diary in chat.** Phrase handler only (recommended: no model call, exact), or also a model tool so free wording works ("note in my diary that…").
