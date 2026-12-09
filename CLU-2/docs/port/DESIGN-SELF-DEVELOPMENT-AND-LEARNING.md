# Design: supervised self-development, continuous research and learning

**Status:** design only. Nothing here is implemented.

- No implementation starts until the memory, diary and working-notes work (subsystem 1) is reviewed and the next stage is authorised.
- Nothing is committed.
- Written 2026-12-08, after inspecting CLU-2 (the working tree) and the original CLU (branch `claude/clu-android-ai-build-5cspi2` at `5748efb`).

## 0. Principles

These are your requirements, restated as rules the design must keep.

1. **One CLU.**
   - Development and research run under CLU's identity and existing orchestration: the chat, background agents, the five specialists, the request slot and scheduled jobs.
   - They are not a new chatbot or a separate crew.
   - MALVEX and ISHA take no part: they get no add-on tools and no research jobs, and their privacy stays as it is.
2. **Your approval, always.**
   - CLU may develop and test proposals on its own.
   - Installing, activating, updating to more permissions, and anything that touches the protected core need **your approval in the panel**.
   - No model tool can approve.
3. **Isolation and reversibility.**
   - Add-ons never overwrite CLU's files.
   - Each install is a transaction that can be rolled back, configuration included.
4. **A protected core.**
   - Identity, safety rules, permissions, memory controls and the approval mechanism can't be changed by an add-on or by self-development.
5. **Provenance.**
   - What you said, what was researched, what CLU inferred, and speculation are stored apart and labelled.
   - A failed access is recorded as a failure, never as a source.
6. **Local first, no paid services.**
   - Development, testing, add-on management and stored knowledge are local.
   - Research needs the internet and uses the free, keyless engines CLU already has.
7. **Don't disturb what works.**
   - No rewrite of the chat, agents, memory or research.
   - The new parts sit beside them and call them.
   - The latency work from rounds 1–15 is preserved: background work uses the existing idle slot.

## 1. What exists today, and what the original CLU did

### 1.1 In CLU-2 (the base to build on)

| Need | Already there | File |
|---|---|---|
| Background work in its own process and folder, with state, progress, history and asks | Background agents | `agents.mjs`, `agentrun.mjs` (verified end to end this round) |
| Specialist roles | Scout (research), Builder (make), Writer, Reviewer, Tidier | `subagents.mjs` |
| An agent can't claim success without a result | `finish` is required, else "failed: Ended without a result" | `agentrun.mjs` |
| What any tool may touch: safe, ask, or block | Every file, command, URL and app action is checked; tests for every rule | `safety.mjs`, `test/safety.test.mjs` |
| Repeated failures stopped | Tool guard | `toolguard.mjs` |
| Installable extensions, with a screen and the user's yes | Skills (`install_skill` asks first; a safety screen); MCP connections (Allow / Don't allow, per-tool trust, keys in the OS key store) | `skills.mjs`, `mcp.mjs` |
| Background jobs on a schedule | Scheduled jobs | `jobs.mjs` |
| The chat first, housekeeping in quiet spells | The request slot (foreground, background, idle; preemption) | `localslot.mjs` |
| Research that reads pages and ranks sources | Ranked sources (tier 1 official → tier 4 community: Fandom, Reddit, StackExchange → tier 6 low-value, which includes x.com); a Fandom/Lexicanum wiki route; keyless engines (DuckDuckGo, Brave, Bing, Google) | `research.mjs`, `tools.mjs` |
| Answers checked against what was read | The evidence rule: unsupported rows removed, "Insufficient evidence" results, unverified citations flagged | `evidence.mjs`, `factcheck.mjs` |
| Personal memory, apart from companions' | Memory record and editor (stage 1a), companion stores, transcripts | `store.mjs`, `memorymodel.mjs`, `companions.mjs` |
| What CLU is doing, shown | Activity status, agent cards, panel status | `activity.mjs`, agent cards |
| Crash-safe files | Atomic JSON writes, `.bak` copies, corrupt files set aside, newer versions never overwritten | `store.mjs` |

### 1.2 In the original CLU (prior art, with its own honest results)

**`CapabilityDeveloper.kt`** (`docs/CAPABILITIES.md`)

- Self-development as a recorded, step-by-step run: understand → existing → memory → research → plan → modules → implement (in `capabilities/workspaces/<run>/out`) → build check → test (headless browser, self-tests against live services) → inspect (screenshot, pixel checks) → install only if it passes.
- Registry with enable, disable, rollback and uninstall.
- Instructions were recognised **deterministically before the model**, and only when a capability noun was present, so ordinary chat never triggered it.
- **Generation was composition on a tested kit, not free-form code,** because "the local models available measurably cannot write working applications": Qwen3-0.6B scored 3/9 on its coding benchmark.
- Requests outside what it could build were "declined and recorded, never faked".

**`SOFTWARE_AUTHORING.md`, `SELF_REPAIR.md`**

- General authoring with `AppServices` permissions.
- Self-repair in a separate git worktree, with honest limits.

**`M7_AGENTS_PERMISSIONS.md`**

- A permission broker.
- Approvals, including "Approve this once" and "for this task".
- An **append-only, hash-chained audit log** (`audit_events`).
- Agent roots as the only folders agent tools may touch.
- Task history kept apart from memory.

**Lessons this design keeps**

- deterministic triggers;
- composition and templates over free-form code where possible;
- a real test before any offer;
- a hash-chained record;
- honest declines;
- **a capable model is needed to write code:** development is offered only when one is configured, and says so otherwise.

## 2. Part A: add-ons (supervised self-development)

### 2.1 What an add-on can be (version 1)

| Kind | What it is | How it runs | Built on |
|---|---|---|---|
| **Skill add-on** | Instructions and how-tos, with no code | Read by the chat, like a skill | `skills.mjs` (a packaged skill with a manifest) |
| **Tool add-on** | New tools, as JavaScript | **In its own sandboxed process** (§2.4); CLU calls its tools over IPC | new |
| **Connection add-on** | An MCP server CLU sets up for itself | `mcp.mjs`, with the add-on's manifest and permissions | `mcp.mjs` |
| **Routine add-on** | A scheduled job definition, plus optionally a tool add-on | `jobs.mjs` | `jobs.mjs` |

UI add-ons (new panel pages) are left for later. They need a separate sandbox (an isolated iframe with no page APIs) and their own review.

### 2.2 On disk

```
~/CLU 2/Add-ons/                      (visible, beside Agents and Skills; the data path stays "CLU 2" until a migration exists)
  <addon-id>/<version>/               an installed version: read-only to everything but the add-on manager
    manifest.json  src/  tests/  README.md  files.lock (sha256 of every file)
  <addon-id>/data/                    the add-on's own data: the only place it may write
  .proposals/<proposal-id>/           CLU's work in progress: workspace/, out/ (the packaged candidate), report.json
~/CLU 2/Data/addons.json              registry: installed add-ons, versions, state, granted permissions, config namespaces
~/CLU 2/Data/addons-journal.jsonl     append-only, hash-chained record of every proposal, approval, install, change, uninstall, rollback
~/CLU 2/Data/addons-snapshots/<txn>/  known-good copy before each transaction (registry, config namespace, previous version link)
```

- Writes use `store.mjs`'s conventions: atomic, `.bak`, versioned. The add-on manager is the only writer of `addons.json` and the journal.
- `safety.mjs` gains rules, tested like the others:
  - BLOCK writes to `Add-ons/` installed versions, `addons.json`, the journal and snapshots, from any tool and any agent;
  - a development agent may write only inside its own `.proposals/<id>/workspace`.

### 2.3 The manifest

Checked by a schema; any unknown field is refused.

```json
{
  "id": "weather-brief", "name": "Weather brief", "version": "1.0.0", "kind": "tool",
  "summary": "…what it does…", "why": "…why CLU made it (the request or the limitation, with its date)…",
  "madeBy": { "proposal": "p-…", "model": "…the model that wrote it…", "at": "…" },
  "entry": "src/index.mjs",
  "tools": [{ "name": "weather_brief", "description": "…", "input": { "…JSON Schema…" }, "level": "ask" }],
  "permissions": {
    "network": ["api.open-meteo.com"],
    "files": { "read": [], "write": [] },
    "memory": "none",
    "screen": false, "commands": false
  },
  "dependencies": [{ "name": "…", "version": "1.2.3", "integrity": "sha512-…" }],
  "limits": { "memoryMB": 128, "callMs": 15000 },
  "config": [{ "key": "units", "default": "metric" }],
  "minClu": "0.9.0",
  "files": "files.lock"
}
```

- **Permissions an add-on can't get in version 1:**
  - `commands` (running programs);
  - `screen` (screen and apps);
  - `memory` other than `none`;
  - writing outside its own data folder;
  - changing any CLU setting outside its namespace (`addons.<id>.*`).

  Those stay with CLU's own tools, under their existing approvals.
- **`files.lock`:** a hash per file. The manager checks every hash at activation and at each start, and refuses an add-on whose files changed.
- **Dependencies:**
  - pinned, with integrity hashes;
  - vendored into the add-on's folder at packaging;
  - **no install scripts run**;
  - installing never fetches anything.

### 2.4 The sandbox (tool add-ons)

Each active tool add-on runs as **its own child process**, on the Node that CLU ships (Node 24 in the Windows build; verified on Node 22 here). It's started like this:

```
node --permission --allow-fs-read=<addon>/<version> --allow-fs-read=<addon>/data --allow-fs-write=<addon>/data <loader> <entry>
```

**What that enforces** (Node's permission model). Checked on Node 22.23 here, 2026-12-08:

- reading `/etc/hostname`: refused (`ERR_ACCESS_DENIED`);
- writing outside the granted folder: refused;
- `child_process`: refused;
- `worker_threads`: refused;
- writing inside the granted data folder: allowed, **if the folder exists before the process starts**. The manager creates it at install, before launch.

In general:

- no reading or writing outside the granted folders;
- no child processes;
- no worker threads;
- no native add-ons;
- no WASI.

**What it does not enforce: network.**

- Node's permission model in these versions doesn't restrict sockets. **Checked here: a raw `net.connect` succeeded under `--permission`.** This design doesn't pretend otherwise. Three layers instead:
  1. The add-on's only supported way out is CLU's broker, a `fetch` over IPC. The broker applies `safety.mjs`'s URL checks and allows **only the hosts the user granted**.
  2. At packaging and at activation, any import of `net`, `tls`, `dgram`, `http`, `https`, `http2`, `child_process`, `worker_threads`, `vm`, `inspector` or `node:` internals, and any dynamic `import()`, `require` built from strings, `eval` or `Function`, is **refused**.
  3. The process gets a proxy environment pointing at the broker.
- Layers 2 and 3 can be bypassed by determined code. They are defence in depth, not a guarantee.
- **The residual risk is stated on every approval card:** "This add-on could reach the network directly if its code were written to evade the checks."
- An OS-level sandbox per platform is a later step:
  - AppContainer (Windows);
  - bubblewrap / Landlock (Linux);
  - the App Sandbox (macOS).

**Limits and isolation**

- memory via `--max-old-space-size`;
- a time limit per call;
- the process is killed on breach.
- A crash disables the add-on and tells you; it never affects the chat.

**The IPC surface**

- An add-on can:
  - register its tools (the manifest's only; extras are refused);
  - answer calls;
  - call the broker (`fetch` to granted hosts; read and write its own data; log).
- **It cannot:**
  - call CLU's tools;
  - call the add-on manager;
  - read memory, settings or secrets;
  - change permissions.

**Calls go through CLU's existing chain**

- `toolguard`;
- the characters' guard (companions get no add-on tools);
- the per-tool level, like MCP tools: `ask` by default, and a tool can be marked "always allow" only by you;
- activity status: "Using Weather brief".

### 2.5 Lifecycle and transactions

```
draft ─► testing ─► proposed ─┬─► rejected ─► purged (workspace, temp files and resources removed; journal keeps the record)
                              ├─► changes requested ─► draft
                              └─► approved ─► installed (active) ◄─► disabled
installed ─► update proposed ─► (approved) ─► new version active, previous kept as known-good
installed ─► uninstalled (optionally with its data) ;  any transaction ─► rollback ─► the state before it
```

**Every transaction** (install, update, enable/disable, uninstall, rollback) runs these steps:

1. Write a **snapshot**:
   - the registry entry;
   - the add-on's config namespace;
   - which version was active;
   - the hash of its data folder.
2. Append a journal entry: **intent**.
3. Apply the change.
4. **Verify**: hashes, the process starts, the self-test passes.
5. Append a journal entry: **done**, or **failed** (and roll back automatically).

The journal is hash-chained, as the original's `audit_events` was, so a change from outside is detectable. A crash between steps is recovered at start-up from the journal.

**Rollback restores**

- the add-on's files to the previous version (kept until you remove it);
- the registry;
- its config namespace;
- its data folder, if you choose.

Add-ons can't change core settings, so rollback can never leave CLU's own configuration changed.

**Uninstall**

- stops the process;
- removes the version folders;
- removes the config namespace;
- removes the data, on your choice;
- keeps the snapshot until you clear it, so even an uninstall can be undone.

### 2.6 Approval

**The card**, shown in a new panel page, Abilities → Add-ons, and announced in chat:

- what it does;
- why CLU created it (the request or limitation, with the date);
- every file it adds;
- the systems it touches;
- the permissions it asks for, in plain words, with the network caveat;
- its dependencies;
- its tests and their results;
- known limitations;
- measured cost: process memory and per-call time, measured during testing; privacy and security notes;
- a diff against the installed version, for an update.

**The buttons:** Approve, Reject, Request changes (with a note).

**Who can approve**

- **Approval exists only as a panel action you take.** There is no model tool for it, and the chat can only open the card.
- A "yes" typed in chat opens the card; it doesn't approve.
- An update that asks for **any new permission** needs a new approval.
- An add-on cannot grant itself, or another add-on, anything.

### 2.7 How CLU develops an add-on

This is the original's workflow, on CLU-2's existing parts.

**Triggers** (deterministic, before the model, as in the original):

- **Your request**, e.g. "make yourself a tool that…". It's recognised only with an explicit capability noun or verb pattern, so chat can't trigger it by accident.
- **A limitation CLU hits:** no tool for a step, or a tool that keeps failing. CLU **proposes** developing one, in one line, and starts only if:
  - you say yes; or
  - you turned on a setting, "Develop add-ons on its own", which is **off by default**. Even then it only develops and tests; installing still waits for you.

**The run**, as a background agent: one card in the corner, with steps, progress and a stop button.

1. **Understand:** requirements from the request.
2. **Check what exists:** an existing skill, connection or add-on may already do it. An existing MCP server is preferred to new code.
3. **Research:** Scout, using CLU's research with sources (Part B), looks for docs and possible approaches.
4. **Plan:** files, tools, permissions and tests. The plan is validated: no forbidden permission, no forbidden module.
5. **Implement:** Builder writes in `.proposals/<id>/workspace`, the only place it may write.
6. **Test:**
   - the add-on's own tests;
   - the manifest contract;
   - a run in the real sandbox (§2.4), including denied-access checks;
   - a resource measurement.
7. **Review:** Reviewer reads the code and the test output, and lists concerns.
8. **Package:** manifest, `files.lock`, vendored dependencies, `report.json`.
9. **Present** the card (§2.6).

A step that fails ends the run with the failure stated: it is never presented as working.

**Models**

- Code generation needs a capable model, per the original's measurement.
- Development is offered only when a model is configured for coding (Hybrid models → Coding, or a crew model for Builder). Otherwise CLU says it can't build it with the models available.
- The card names the model that wrote the add-on.

**Resources**

- The run uses the background slot (`localslot.mjs`), so the chat always comes first.
- Budgets: time, model turns, disk.
- Quiet hours are respected.

### 2.8 The protected core

**These can't be written by add-ons or development agents:**

- the app's install folder and `sidecar/` sources;
- `safety.mjs`'s rules;
- `settings.json`;
- memory, diary, transcripts and companion stores;
- secrets;
- the add-on registry, journal and snapshots;
- the prompts that define identity and rules.

**This is enforced in three places:** `safety.mjs` (BLOCK, with tests), the sandbox's file permissions, and the IPC surface.

**Changes to CLU itself** (core code, not add-ons) are **out of scope** for automatic development. CLU can write a proposal document for you to apply, as the original's self-repair did, but it never applies it.

## 3. Part B: continuous research and learning

### 3.1 The knowledge store, separate from personal memory

The store is `~/CLU 2/Data/knowledge/`: JSON with atomic writes and `.bak` copies, local only, and **never synced** unless you turn that on later.

| Record | Fields |
|---|---|
| **Topic** | id, title, aliases, the first and last time discussed, links to research runs |
| **Claim** | id, topic, statement; **status** (established/official, supported, disputed, inferred, speculative, unverified); **confidence** (high, medium, low, with a reason); evidence [source, passage, supports or contradicts, retrieved at]; first researched; last checked; volatility (how fast it goes out of date); history (each earlier version, and why it changed) |
| **Source** | id, URL, title, site, **class** (official, reference, docs, encyclopedia, fan wiki, forum, Reddit, X, news); accessed at; **access result** (read, blocked, failed, needs login, paywalled); a content hash; the passage used |
| **Research run** | id, the question, **trigger** (your question, a gap CLU found, a follow-up, scheduled), queries, **every source tried, including failures**, outcome, duration, model |

**Provenance classes, never mixed:**

| Class | Where it lives |
|---|---|
| **What you told CLU** | Personal memory (stage 1a), source "Supplied by you" |
| **Researched from outside** | Knowledge claims, with sources |
| **CLU's inferences** | Claims with status "inferred", stating what they're inferred from |
| **Unverified claims and speculation** | Claims with status "speculative" or "unverified" |

- **Research never becomes a personal fact.** The memory pass already keeps facts about you; it gains a rule and a test that claims about the world from research are never saved there.
- A research finding can be *linked* to a memory. It is never copied into one.

### 3.2 Research: many sources, honest access

This is built on `research.mjs` and `evidence.mjs`; their existing ranking and checks stay.

**A query plan by source class**

- For a question like "What is the real name of the Emperor in Warhammer 40,000?":
  - official and publisher sources (Games Workshop, Black Library, Warhammer Community; already tier 1);
  - reference wikis (Lexicanum, already tier 2, with its citations to books; the Warhammer 40k Fandom wiki);
  - community discussion (Reddit threads, specialist forums);
  - X posts, where reachable.
- At least two independent classes are required before anything is called established.

**Access, honestly**

- Pages are fetched through the existing `web_fetch` with its safety checks.
- Reddit: its public pages; when blocked or rate-limited, the run records "Reddit: blocked (HTTP 429)".
- X: public posts generally need a login. When a fetch fails it's recorded as "X: needs login, not read".
- **A source counts only if its content was actually retrieved.** The evidence rule already enforces this for answers, and it's extended to stored claims.
- No paid APIs, and no logins.

**Classification rules** (deterministic first, the model only to extract statements):

| Status | When |
|---|---|
| **Official / established** | A tier-1 source states it, or a reference wiki states it **with a citation** to an official source that was read or is named precisely |
| **Supported** | Several independent reference sources agree without an official one |
| **Disputed** | Sources disagree, with both sides kept |
| **Inferred** | CLU's own conclusion from read sources, with the chain stated |
| **Speculative** | Fan theories, Reddit or X discussion with no source behind it; always worded as "fans suggest…, not confirmed" |

**The answer says what it found and how sure.** For the Emperor example, if the sources read support it: his true name is not given in official lore; names discussed by fans (each named, with where it was seen) are speculation; disagreements and dates are listed.

### 3.3 Reuse and freshness

- Before researching, CLU looks in the knowledge store.
  - **A fresh, established claim** is reused, citing the earlier research and its date.
  - **A stale claim is checked again:** volatility sets how soon. Lore and history are slow; prices, versions and news are fast.
- New evidence updates a claim with its history kept: "corrected on …, because …". Nothing is overwritten without a trace.
- Retrieval: claims relevant to a question are put in the request as a labelled "researched notes" block, with status and date. It goes in the per-message section like facts, not the stable prompt, so the latency work is kept.

### 3.4 Finding gaps

These signals already exist in CLU-2:

- the evidence rule's "Insufficient evidence";
- the fact-check failing to confirm;
- the model saying it isn't sure;
- you saying you don't know either;
- a topic coming up again.

**What happens with them**

- They queue **research jobs**, which run in the idle slot when you're not using CLU, within a daily budget (runs, minutes) and outside quiet hours.
- They're shown as Scout's work under CLU's name, never as a separate assistant.
- You can see, cancel and turn off background research: **Research on my own**, off by default until you decide.

## 4. Part C: the daily learning journal, "What I learned today"

**The record**

- `~/CLU 2/Data/learning/<yyyy-mm-dd>.jsonl`, append-only.
- One event per topic discussed, research run, new finding, corrected finding, or open question.
- Each event carries its provenance: **from our conversation** or **researched on my own**.

**The report** is put together from those events.

- **Deterministically:**
  - sections and lists come straight from the events;
  - "new" means first recorded today, and "updated" means its claim changed today;
  - old findings are never shown as new;
  - trivial lookups (one search, nothing stored) are left out.
- **A model only words it,** with every sentence tied to event ids, and a check that no claim appears that isn't in the events.
- **Sections:**
  - Subjects we discussed;
  - Questions I researched;
  - New findings;
  - Interesting discoveries;
  - Updated or corrected;
  - Still disputed or unanswered;
  - Sources consulted (read, and failed to read).
- Learned in conversation and researched on its own are kept apart.

**Where it appears**

- a Learning page in the panel;
- "what did you learn today?" in chat;
- optionally at a time you set, through the existing scheduled jobs, never in quiet hours.

## 5. How it fits the existing architecture

| Existing system | What it gains | Unchanged |
|---|---|---|
| Agents and specialists | Development runs and research jobs are ordinary background agents: Scout researches, Builder implements, Reviewer reviews. A development run writes only in its proposal folder | process isolation, `finish` rule, cards, history, limits (3 at once) |
| Memory and diary | A rule and test: research never becomes a personal fact. Optional links from memories to knowledge topics | the stage 1a record, the diary's separation, the memory pass |
| Research and evidence | Source classes, access results, stored claims and runs; at least two classes before "established" | ranking tiers, page reading, the evidence rule |
| Add-on manager | New `addons.mjs` (registry, journal, transactions), `addonhost.mjs` (sandbox launcher and IPC broker) | skills and MCP stay as they are; add-ons can package them |
| Permissions and safety | New BLOCK rules (add-on files, registry, journal, snapshots, proposal workspaces); the broker uses `safety.mjs`'s URL checks; per-tool levels like MCP | every existing rule and its tests |
| Background tasks and scheduling | Research jobs and development runs use the idle and background slots; daily budgets; quiet hours; the optional report time via `jobs.mjs` | the chat-first slot, priming, latency work |
| UI and activity | Abilities → Add-ons (proposals, approval cards, installed, history, rollback); a Learning page (journal, knowledge by topic, sources); activity lines ("Researching…", "Testing an add-on…") | panel structure, agent cards |
| Companions | Nothing: MALVEX and ISHA get no add-on tools, no knowledge, no research | their privacy, as tested |

**Offline:**

- add-on management, sandboxed tools that need no network, the knowledge store, the journal and reports all work offline;
- research and development research need the internet, and say so when it's absent.

## 6. Risks and honest limits

- **Network isolation is not complete** without an OS sandbox (§2.4). It's stated on every card, and the platform sandboxes are a later stage.
- **Small local models can't write working code reliably** (the original's 3/9). Development needs a capable model, and it is declined otherwise.
- **Reddit and X access varies and often fails** without accounts. It's recorded honestly, and research doesn't depend on any one source.
- **The knowledge store grows.** Like memory, nothing is deleted silently. A size and timing measurement, like stage 1a's, is part of its stage.
- **Background research uses model time:** money on a paid model, and CPU on a local one. It's off by default, budgeted and visible.

## 7. Staged plan and tests

Each stage is small and testable on its own, and leaves CLU working. **None starts before subsystem 1 is reviewed and you authorise it.**

### Add-ons

| Stage | Builds | Tests |
|---|---|---|
| **SD1: registry and transactions** (no generation, hand-made fixture add-ons) | `addons.mjs`: manifest schema, `files.lock`, registry, hash-chained journal, snapshots; install, disable, enable, update, uninstall, rollback; recovery at start-up | **Installation:** a valid fixture installs, invalid manifests and tampered files are refused. **Uninstall:** files, namespace and (optionally) data removed, snapshot kept. **Rollback:** after install, update, uninstall and a failed install, the registry, files and config namespace equal the snapshot byte for byte. **Crash recovery:** killed mid-transaction, restored at start-up. **Journal:** an edit from outside is detected |
| **SD2: sandbox and broker** | `addonhost.mjs`: child process with `--permission`, IPC tools, the fetch broker, limits, crash handling, static module checks | **Isolation:** a fixture trying to read memory, write outside its folder, spawn a process, start a worker, load a native module, call an ungranted host through the broker, or register an extra tool is refused, each a test. **Limits:** memory and time breaches kill and disable it. **Crash:** the chat keeps working. **Companions:** no add-on tools while one talks. **Documented gap:** a raw-socket fixture is **shown to reach the network** in the test report, as the stated limit |
| **SD3: approval** | Abilities → Add-ons: card, Approve, Reject, Request changes, permission diff on updates | **Approval enforcement:** no model tool and no chat text installs or activates; an update asking for a new permission stays pending without a new approval; an add-on can't call the manager. **Rejection:** workspace, temporary files and resources removed; the journal keeps the record. UI check in the browser |
| **SD4: development pipeline** | Triggers, the run (§2.7), proposal workspace, Builder, Reviewer and Scout, packaging, measurements, `report.json` | **With a scripted stand-in model:** the full run to a card; a failing test ends the run as failed and nothing is presented; the workspace is the only place written. **With a real model, where one is available:** a small real add-on, end to end, reported separately from the stand-in. **Declined** when no capable model is set |

### Research and learning

| Stage | Builds | Tests |
|---|---|---|
| **KL1: knowledge store and provenance** | `knowledge.mjs`: topics, claims, sources, runs; existing research runs recorded; the "research never becomes a personal fact" rule | **Research provenance:** every stored claim has sources that were actually retrieved; a failed fetch is recorded as failed and never cited; the memory pass doesn't save research claims as personal facts; nothing synced |
| **KL2: many sources, classification** | Query plan by source class; access results; deterministic status rules | Recorded fixtures for the Emperor question (official page, Lexicanum with a citation, a Fandom page, a Reddit thread, an X page that needs login): the result is "not given in official lore" with the fan names as speculation, Reddit never called established, X recorded as not read. Blocked or rate-limited fixtures are never claimed as read |
| **KL3: reuse, freshness, updates** | Lookup before research; volatility; updates with history | A fresh claim is reused with its date; a stale one is checked again; a contradicting source makes it disputed or corrected, with the history kept; nothing is lost |
| **KL4: gaps and background research** | Signals → a research queue; idle slot; budgets; quiet hours; a switch (off by default) | Runs only when idle; the chat preempts it; budgets stop it; off means nothing runs; the activity status shows it |
| **KL5: daily journal and report** | Events; the report; the panel page; optional schedule | **Daily reporting:** only today's new or changed items; conversation and own research kept apart; trivial lookups left out; failed sources listed as failed; a generated report with a sentence not backed by an event is rejected |

**Order:** SD1 → SD2 → SD3 → SD4, and KL1 → KL2 → KL3 → KL4 → KL5. The two tracks are independent, except that SD4 uses KL2's research.

## 8. Decisions for you, when this stage comes

1. **Add-on kinds for version 1:** tool add-ons and skill add-ons first (recommended), or also connection and routine add-ons from the start?
2. **The network gap:** accept add-ons with the stated residual network risk until an OS sandbox stage, or allow only add-ons with **no network permission** until then (recommended: safer, but fewer add-ons possible)?
3. **"Develop add-ons on its own" and "Research on my own":** off by default (recommended), and what daily budgets?
4. **Syncing knowledge** between your computers: never (recommended for now), or later as an option?
