# Project Evolve: architecture map and plan

Project Evolve lets CLU find what it can't do, build and test new abilities, and propose improvements to itself, under
the controls set out below. This document records the audit of CLU-2 (commit `d8541a1`) it is built on, where each part
fits, and the plan by rounds.

**On Brahma-Ai-Evo:** it is used as inspiration for the idea only (an assistant that grows its own tools through
generate → test → repair). No code, structure or text is taken from it; its licence forbids derivative works. Everything
here is designed for CLU from CLU's own parts. The design this builds on is CLU's own
`docs/port/DESIGN-SELF-DEVELOPMENT-AND-LEARNING.md` (December 2026), written before this project.

## 1. What CLU already has (the audit)

| Need | Already in CLU | Where | Evolve uses it for |
| ---- | -------------- | ----- | ------------------ |
| A model client | One configured model per request (`agentModel`), the provider libraries (gg-ai: Anthropic and OpenAI clients with `maxRetries: 0`; gg-agent's loop owns retries), CLU's counted transport for local models and GLM, the request slot (foreground first, background yields) | `sidekick.mjs`, `agentstream.mjs`, `localslot.mjs`, `budget.mjs` | Every model call Evolve makes: the background slot, never a second client |
| Background work | Background agents, each its own process and folder, with progress, a result (`finish` required) and a Stop | `agents.mjs`, `agentrun.mjs` | The generate → test → repair runs, off the conversation |
| Specialist roles | Scout (research), Builder, Writer, Reviewer, Tidier | `subagents.mjs` | Research (Scout), writing the skill (Builder), review (Reviewer) |
| Tool registry | `createTools` plus `tools.push`; the per-request tool set with deferred large tools and hidden tools; the agent is rebuilt when the tool list changes; switches per tool | `tools.mjs`, `sidekick.mjs` (`toolSet`, `toolsShown`), `tooldefer.mjs`, `toolrecord.mjs` | Generated tools join the same registry (hot registration), never a second one |
| Tool telemetry | Runs, failures, last result per tool; an append-only, hash-chained record with `verify()` | `toolrecord.mjs` | Skill performance and failure history; the evolution journal reuses its chain |
| Skills | How-to instructions (`SKILL.md`), installed with a safety screen and approval | `skills.mjs` | Instruction-only skills (workflows); code skills are new (below) |
| Connections | MCP servers, approved per tool | `mcp.mjs` | Integrations: an existing MCP server is preferred to new code |
| Safety | Every file, command, URL and app action is checked (safe, ask, block); `Data/` and `Skills/` can't be written by tools; the tool-failure guard | `safety.mjs`, `toolguard.mjs` | The protected core; candidates stored under `Data/` so no tool or agent can change them |
| Memory with approval | Memories, their categories and provenance; inferred memories wait as suggestions; working notes; the diary | `store.mjs`, `memorymodel.mjs`, `suggestions.mjs`, `working.mjs`, `diary.mjs` | Learning (round 6): through the same approval, never a new memory store |
| Research | Ranked sources, page reading, evidence checks | `research.mjs`, `factcheck.mjs`, `evidence.mjs` | Finding data sources and libraries (round 2 onward) |
| Scheduling | Scheduled jobs | `jobs.mjs` | Weakness analysis in quiet spells (round 5) |
| Activity | Activity status, agent cards, panel pages (Abilities: tools, agents) | `activity.mjs`, `panel/` | The Evolution view (round 7), inside Abilities |
| Backups | Verified backups and restore | `backup.mjs` | Covered by the existing backup: Evolve's data lives in `Data/` |
| Updates | The signed in-app updater (Tauri) | `src-tauri` | Not touched by Evolve (protected) |
| Android | No Android build in this repository (the original Kotlin app is a separate branch) | — | Nothing here can affect it |

## 2. The isolation boundary (measured, not assumed)

Generated code never runs in CLU's process. A candidate runs in its own child process, and only behind a boundary the
platform actually enforces. If no boundary can be established, it doesn't run at all.

| Platform | Boundary | Measured |
| -------- | -------- | -------- |
| Linux (development and CI) | Its own process; a separate network namespace (`unshare -rn`: no network); Node's permission model (`--permission`: files only in the candidate's folder, no child processes, no worker threads); `prlimit` (memory, CPU time, processes); a time limit; an empty environment | In this container, 2026-12-30: `unshare -rn` works and a connection fails with `ENETUNREACH`; `--permission` refuses reading `/etc/hostname` (`ERR_ACCESS_DENIED`) |
| Windows (the target) | Planned: a small native launcher, an **AppContainer** with no capabilities (no network, no access to the user's files unless granted to the container's SID), inside a **Job Object** (memory, CPU time, process count, kill on close); Node's permission model inside it as a second layer | **Not built.** Until it is built and verified on GitHub's Windows runner, generated code is refused on Windows (tested: `test/evolve-sandbox.test.mjs` asserts the refusal there) |
| Anything else | None | Generated code is refused |

Static checks (parsing, forbidden imports, declared permissions) are filters before the boundary, never the boundary.

## 3. The parts, and where they live

All new code is in `sidecar/evolve*.mjs` (and, from round 3, a Windows launcher). Data is in `Data/evolution/`, which
no tool or agent can write (`safety.mjs` already blocks `CLU 2/Data`).

| Part | Round | File | Notes |
| ---- | ----- | ---- | ----- |
| Evolution history: attempts, their states, the hash-chained journal, autonomy level, pause, recovery after a restart | 1 | `evolve.mjs` | This round |
| Capability gap detector and planner | 2 | `evolve-gap.mjs` | Compares a request with the real tool list, skills, connections and generated skills (no fixed phrases); a structured plan, checked |
| Skill forge, sandbox, verification and repair loop, dependency manager | 3 | `evolve-forge.mjs`, `evolve-sandbox.mjs`, Windows launcher | Code skills: an entry point, a parameter schema, permissions, tests; the repair budget; never promoted on "it ran" |
| Dynamic registry: versions, atomic install, hot registration, enable/disable, rollback, removal | 4 | `evolve-registry.mjs` | Joins CLU's tool registry; the tool record gives telemetry |
| Self-improvement analysis and core patch proposals | 5 | `evolve-improve.mjs` | From the tool record, request stages, corrections; patches tested in a separate working copy; applying needs your approval; the protected core is never patchable |
| Continuous learning | 6 | through `suggestions.mjs`, `store.mjs` | Facts, preferences, procedures, generated capabilities and hypotheses kept apart, with provenance |
| Interface and Windows packaging | 7 | `panel/` (Abilities → Evolution) | No redesign: a section on an existing page |

## 4. Autonomy levels

| Level | Name | What CLU may do |
| ----- | ---- | --------------- |
| 1 | Observe (the default) | Notice gaps and recommend; nothing is generated |
| 2 | Experiment | Generate and test candidates in the sandbox; nothing is activated |
| 3 | Activate | Also activate verified skills that stay within low-risk permissions (no network beyond declared hosts, no files outside their own folder) |
| 4 | Modify core | Also prepare and test changes to CLU itself; applying one always needs your approval |

- **Who can change the level:** only you, from the panel. The model has no tool to change it, to approve anything, or to turn off a safety control.
- **Pause:** stops new work and cancels running work.
- **Always need your permission, at every level:** network access, files outside a skill's folder, credentials, installing software and destructive actions.

## 5. The protected core

Never patchable by Evolve, at any level:

- identity and system instructions;
- `safety.mjs` and the permission chain;
- credential handling;
- memory integrity (`store.mjs`);
- updates and backups;
- Evolve's own sandbox, levels, approvals and journal.

A proposal that touches these files is refused before it's written.

## 6. Rounds and status

| Round | Scope | Status |
| ----- | ----- | ------ |
| 1 | Architecture, persistent history | Done (`eca707a`) |
| 2 | Gap detection, planning | Done (this round, below) |
| 3 | Skill generation, isolated verification (Linux boundary; Windows refused until its launcher exists) | Done for Linux (this round, below); the Windows launcher is round 3b |
| 4 | Registry, versions, rollback | Done (this round, below) |
| 5 | Self-improvement analysis, core patch proposals | Done (this round, below) |
| 6 | Learning, performance evaluation | Done (this round, below) |
| 7 | Interface, Windows packaging | Done (this round, below) |

## Round 2: gap detection and planning (`evolve-gap.mjs`)

| Part | How it works |
| ---- | ------------ |
| **A request to develop an ability** | Recognised by its form, a verb of making or learning with an ability noun or "how to" ("…develop that capability", "make yourself a tool that…"), and answered at once with no model call. Ordinary requests ("write me a script", "what tools do you have?") are not matched. Whether CLU can already do it is decided by the gap detector, not by these words. CLU's own only; companions don't evolve |
| **Duplicates** | An attempt already under way, planned or active for the same goal, or a skill that covers it, is found before anything starts, and said at once |
| **The gap** | CLU's real inventory (tools, skills, activated evolved abilities: names and descriptions) is ranked against the task by shared words, rarer words weighing more. The model judges from the best eight only: an existing tool or skill, a new tool, workflow or integration, an improvement to a skill or to CLU itself, or nothing needed. Names it invents are dropped; "it exists" naming nothing real becomes unknown; without a usable answer nothing is started |
| **Research** | At most two web searches the judgement suggests, through CLU's own `web_search`, passed to the planner marked as untrusted web text |
| **The plan** | Objective, gap, solution, name, reuse, dependencies, permissions (exact hosts, files, commands), parameters, output, tests, rollback, and whether it is a new ability or a change to CLU itself |
| **Plan checks** | At least 3 tests, one of them a failure case; exact host names only (no wildcards or IP addresses); no commands, screen or memory; files only inside its own folder; reuse only of things CLU has. A change to CLU needs level 4, names its files, and never touches the protected core. A refused plan goes back to the model once with its problems; still refused, the attempt fails and is kept for diagnosis |
| **Where it runs** | After the reply, when the chat is idle, through the existing side model call (`brain.mjs` `oneShot` on the side route, which gives way to the chat on a model on this computer); one at a time; cancelled by pause |
| **Controls** | Pause, resume and the level from the app's menu (`evolve:pause`, `evolve:resume`, `evolve:level:1-4`), never from the model. The panel comes in round 7 |

Measured in the real sidecar with a stand-in model (not a real model), for the ISS request:

- **The reply:** in 9 ms, with no model call.
- **An ordinary question asked meanwhile:** answered in 34 ms.
- **The plan:** announced 34 s later, most of it web research that fails in this container. It was a new tool, `iss_position`, network only to `api.wheretheiss.at`, passed the plan check and was saved as a planned attempt.
- **The same request again:** "I'm already on that" in 5 ms.

**Not done in round 2:**

- Gaps CLU notices on its own during a task (failed tools, refusals, corrections) are round 5's analysis. A model tool for it would add to every tool request's prompt, so none was added.
- Generating and testing the code is round 3.
- With a real 4B model, the quality of the judgement and plans is untested.

## Round 3: the skill forge and the sandbox (`evolve-forge.mjs`, `evolve-sandbox.mjs`)

**The boundary** (Linux), each part tested with raw escape attempts in `test/evolve-sandbox.test.mjs`, where the static
filters are bypassed on purpose:

| Attempt | Result, measured here |
| ------- | --------------------- |
| Read a file beside the candidate, `/etc/hostname`, the home folder | `ERR_ACCESS_DENIED` (Node's permission model) |
| Write outside the candidate's `data/` folder | `ERR_ACCESS_DENIED`; writing in `data/` works |
| Start a program (`child_process`), a worker thread | `ERR_ACCESS_DENIED` |
| `eval`, `new Function` | refused (`--disallow-code-generation-from-strings`) |
| Read CLU's environment (a secret put in it for the test) | the environment is empty |
| Connect to the internet, to this computer's loopback | `ENETUNREACH` both (its own empty network namespace, `unshare -rn`) |
| Wait forever | killed at the wall-clock limit (1.5 s in the test) |
| Burn the CPU | killed by the kernel at its CPU limit (1 s, `prlimit`) |
| Allocate without end | dies at its heap cap (48 MB in the test) |
| Reach the network | only through CLU's broker over its stdin and stdout, which decides each request; without one, every fetch is refused |

- **Windows:** generated code is refused (no boundary yet).
- **macOS:** refused.

**The forge:**

1. The configured model writes `skill.mjs` (one default async function `(params, clu)`; `clu.fetch` for the network, `clu.log`) and `tests.mjs` (cases with mocked services and a check on each result).
2. **Static filters** come first. They are filters, not the boundary. They reject:
   - files that don't parse (`node --check`, which never runs them);
   - imports, `require`, `process`, `eval`, `Function`, WebAssembly and the global `fetch`;
   - prototype tricks, the global object and Node module names;
   - hosts the plan didn't declare.
3. **The tests** run in the sandbox against mocks only. A version passes only when every case passes, there are at least as many cases as the plan's tests, and a failure case passes.
4. **Repairs:** a failure goes back to the model with the real errors, up to 3 repairs.
5. **Versions:** each is kept under `Data/evolution/candidates/<attempt>/v<n>/`, with its manifest, files and report, failed ones included.
6. **Verified isn't activated:** a verified skill isn't switched on; that is round 4.

**Dependencies:** none in this version. A plan that needs a package stops, recorded as waiting for your approval; nothing
is ever installed automatically. An isolated install after approval (per skill, no install scripts, pinned and
hashed) is part of round 4.

**Tested with a scripted model** (`test/evolve-forge.test.mjs`; not a real model):

- **A correct ISS skill:** verified, its 4 cases run in the sandbox.
- **A skill that makes up a position when the service is down:** its failure case fails; it is repaired with that error and passes as version 2, with version 1 kept.
- **Code that reads `~/.gg/auth.json`:** stopped by the filters on all 3 tries and never run; failed, every version kept.
- **An answer with no code:** rejected.
- **An endless loop:** stopped by the sandbox.
- **A cancelled run:** recorded as cancelled.
- **A plan with a package:** held for your approval.
- **Level 1:** nothing is generated.

**In the real sidecar with a stand-in model**, the ISS request at level 2:

- The reply in 10 ms; a question meanwhile answered in 30 ms.
- "Plan ready" at 36 s, then "Built and tested 'iss_position': 3 tests passed in the sandbox" at 38.5 s.
- The attempt is recorded as verified, version 1, its files in the candidates folder.
- The side model call yielded to the question asked meanwhile and was sent again afterwards, as designed.

**Not done in round 3:**

- The Windows launcher (round 3b).
- A real model writing the code: how well the local 4B model does is untested, and the original CLU measured small models writing little working code.
- Live tests through the broker against the real service.
- Activation, installation and hot registration (round 4).

## Round 4: the registry (`evolve-registry.mjs`; `tooldefer.mjs` `extra()`)

| Part | How it works |
| ---- | ------------ |
| **Installing** | A verified attempt's files are copied to a temporary folder, locked (SHA-256 of each file in `files.lock`) and renamed into `Data/evolution/skills/<name>/<version>/`, then recorded in `registry.json`. If the history refuses the activation, the install is undone (no files, no entry) |
| **Who switches it on** | The owner, from the tray menu: "Switch On New Ability" or "Discard" appear while one is waiting. CLU on its own only at level 3, and only for a new skill with no network. Anything with network access, or replacing a version, needs the owner. A name used by one of CLU's own tools is refused: a built-in can't be shadowed |
| **Hot registration** | Active skills join CLU's own tool set through its new `extra()` (no second registry, no restart). The agent is rebuilt when the set changes. They're offered only where a sandbox exists |
| **Running** | Every call runs in the sandbox. Its network goes through CLU's broker, only to the hosts the owner granted, https only, through CLU's URL safety checks and the system proxy, with no redirects, 10 s and 200 KB |
| **Integrity** | The lock is checked at load and before every run. A changed file switches the skill off and keeps it off until its files match again |
| **Versions and rollback** | A new version keeps the old one; rollback returns to it, and its attempt is marked rolled back; removal deletes every version, and the journal keeps the record. Enable, disable, rollback and removal are owner-only (`evolve:enable`, `disable`, `rollback`, `remove`, from the app) |
| **Telemetry and failure monitoring** | Runs, failures, the last error and the time; three failures in a row switch the skill off, recorded. Calls also go through CLU's usual tool record |
| **Demonstration** | Once switched on, CLU runs the skill once and says the result |
| **Reuse** | The registry survives a restart; active skills are tools in later conversations and are counted by the gap detector, so the same request becomes a duplicate |

**Tested** (`test/evolve-registry.test.mjs`, real sandbox, a stand-in for the network):

- **Approval:** a skill with network access needs the owner; CLU alone only at level 3 and only without network; a refused install leaves nothing behind; a built-in's name is refused.
- **Installing:** atomic, locked, the attempt activated.
- **Running:** as a CLU tool in the sandbox; another host is refused and never requested.
- **Integrity:** a changed file switches the skill off; restored, the owner can switch it on again.
- **Versions:** a new version needs the owner; rollback works.
- **Failures:** three in a row switch the skill off, and it is no longer offered.
- **Removal:** works.
- **Restart:** the installed skills come back.

**In the real sidecar with a stand-in model**, the ISS request at level 2:

- Planned, built and tested, then waiting for the owner, with the menu item "Switch On New Ability "iss_position" (uses api.wheretheiss.at)".
- After approving it from the menu: installed and activated.
- The next request's tool list included `iss_position`.
- **The first run:** its request reached the network through the broker and the system proxy. This container's network refuses `api.wheretheiss.at` (HTTP 403), so the run failed and said so. **A live ISS position has not been seen.**

**Not done in round 4:**

- The panel view of skills, versions and history (round 7); only the tray menu's approvals exist.
- Isolated dependency installs after approval.
- The Windows sandbox (round 3b): until it exists, evolved skills are neither tested nor offered on Windows.

## Round 5: self-improvement (`evolve-improve.mjs`)

### Finding weaknesses

The analysis uses only records CLU already keeps: no new telemetry, no model call.

**Sources:** the tool record's per-tool counts, and the last 7 days of the sidecar log:
- `request_stages`: time to the first words of a reply;
- `prompt_parts`: prompt size;
- `stalled` and `provider_gave_up`;
- `fact_check`: failed web lookups;
- the user's "Wrong" feedback;
- `tool_stop`: requests ended by the tool guard.

**What counts as a weakness** (below these thresholds nothing is claimed):

| Weakness | Threshold |
| -------- | --------- |
| A tool that fails often | 5 or more runs, 30% failed |
| Slow first words | 5 or more conversation replies, p95 over 20 s |
| Very large prompts | half of 5 or more tool requests over 8,000 estimated tokens |
| Stalls | 3 or more |
| Failing lookups | 30% of 5 or more |
| Repeated corrections | 3 or more |
| Repeated guard stops | 3 or more |

**What happens to a weakness:**
- It is recorded once as an observed attempt with its evidence (source `analysis:<id>`), and not again while that attempt is open.
- **When it runs:** quietly every 6 hours while CLU is idle (not while paused, or while a companion is on), and when asked in exact words: "What are your weaknesses?", "Show me your weak spots", "Analyse yourself". These are answered from the records with no model call.

### Changes to CLU itself

| Step | How |
| ---- | --- |
| **When** | Level 4 only, for a plan of kind core-modification. It needs the owner's source checkout: settings `evolveSourceDir` or the `CLU_EVOLVE_SOURCE` variable. The installed app has none, so by default nothing can be changed |
| **Where** | A detached git worktree in the temp folder, made from the checkout's current commit. The owner's working tree and branch are never touched; the worktree is removed afterwards |
| **What the model may write** | One unified diff, only to the plan's files, inside the sidecar's sources |
| **Refused** | The protected core (safety, the evolution engine itself, store, data paths, providers, secrets, tool guard and record, backup, persona and identity, patches, the Tauri app, CI, packages); files elsewhere; non-source files; removing or changing existing test lines (adding tests is allowed); a diff that doesn't apply, or a file that doesn't parse afterwards |
| **Tests** | The tests that import a changed module, plus `safety.test.mjs`, run on the worktree before and after the patch |
| **The boundary for those tests** | Its own user, network and mount namespaces: no network (`ENETUNREACH`); `/home` and `/root` hidden (a tmpfs over them); the dependencies mounted read-only; an environment of only `PATH` and an empty `HOME`; a CPU limit; a time limit |
| **Repairs** | A test that passed before and fails after refuses the patch; the failure goes back to the model for one repair |
| **A proposal** | A patch that passes becomes a proposal: `Data/evolution/proposals/<attempt>/patch.diff` and `report.json` with the before and after results |
| **Apply, owner only** | From the tray menu, "Apply Change to CLU…": the patch is committed on a new branch `clu-evolve/<attempt>` of the checkout. The current branch, the files and the running app are unchanged. Building and installing from that branch stays the owner's step, with the normal build and its tests |
| **Rollback, owner only** | "Roll Back Change to CLU…" deletes the branch. "Discard That Change" rejects a proposal |

**Windows and macOS:** no mount namespace, so changes to CLU are not tested and not proposed there.

### Tests

Run with a scratch git repository and a scripted model (`test/evolve-improve.test.mjs`):

- **Analysis:** finds a failing tool, slow first words, big prompts and failing lookups, each with its evidence; too little evidence claims nothing; each is recorded once.
- **Diff checks:** protected files (safety and the evolution engine itself), files elsewhere and removed test lines are refused.
- **Boundary:** the test runs see no home folder, have no network, and only `HOME` and `PATH` in their environment.
- **Repair:** a patch that breaks a passing test is refused with that test named; the repair passes and becomes a proposal; the checkout is untouched and the worktree removed.
- **Protected core:** a patch to it is refused.
- **Level and source:** below level 4, or with no source checkout, nothing is attempted.
- **Apply and roll back:** only the owner applies, on a new branch (the current branch unchanged); rollback deletes the branch.

**In the real sidecar:** "What are your weaknesses?", with 8 slow replies seeded in the log, was answered in 13 ms from the records, with no model call: "Ordinary replies are slow to start: first words: median 42 s, p95 44 s…". The weakness was recorded as an observed core attempt. "What are your weaknesses in chess openings" went to the model as usual.

### Not done in round 5

- A real model writing patches to CLU (untested).
- The panel's review screen for a diff (round 7). For now, the diff is a file in the proposals folder, and Apply is in the tray menu.

## Round 6: learning and performance evaluation (`evolve-learn.mjs`)

Everything here is worked out from Project Evolve's own records: the attempts with their tests and history, and the registry's runs. There's no model call and no new store; the registry now also keeps each skill's last 200 runs, by version.

**Lessons**
- **What it reads:** the failure messages from the forge and the patch checker, sorted into 11 kinds:
  - imports;
  - undeclared hosts;
  - a missing failure case;
  - too few tests;
  - syntax errors;
  - forbidden globals;
  - limits;
  - wrong results;
  - no code;
  - the protected core;
  - broken tests.
- **What it keeps:** how often each happened, in which attempts, and how many of them a later run fixed.
- **Where they go:** the 4 strongest go into later planning and code prompts as one note of at most 500 characters. The note is only added when there are lessons, never as the whole history.

**Skill evaluation**
- Each evolved skill is judged on its last 30 runs of the active version: healthy (90% or more succeed), degraded (60% or more), failing (less), or no verdict below 5 runs. The median time of successful runs is kept too.
- **Regressions:** a version doing 30 points worse than the one before it, both measured, is a regression. The tray menu then offers "Roll Back "<skill>" to v1 (worse since v2)"; you decide.
- Degraded, failing and regressed skills become improvement attempts, once while open.

**Engine metrics**
- How evolution itself performs: attempts, plans, builds, how many passed their tests (and on the first try), median repairs, median time to a verified skill, activations, proposals, rollbacks, and weaknesses found.

**When it runs:**
- When you ask in exact words: "What have you learned?", "How is your evolution going?" or "How are your abilities doing?". The answer comes from the records, with no model call.
- Before each plan and build, for the lessons.
- Every 6 hours while CLU is idle, for skill evaluation.

**Cost, measured here:** analysing 2,000 attempts and 50 skills with 200 runs each took 3.5 ms. It never runs on the chat path.

**Tested** (`test/evolve-learn.test.mjs`, built records and a scripted model):
- Lessons are grouped correctly, with what fixed them, and the note stays short.
- The lessons reach both the planning and the code prompts.
- Healthy, degraded, failing and no-verdict skills are judged correctly; v2 doing worse than v1 is flagged as a regression.
- Bad skills are recorded once.
- The metrics and report are right.
- The cost stays small.

**In the real sidecar with a stand-in model:**
- After the ISS ability was built, "What have you learned?" was answered in 7 ms: "I've worked on 1 improvement: 1 planned, 1 built, 1 passed their tests (100%; first try 100%), 0 switched on, 0 rolled back…".
- "What have you learned about Roman history?" went to the model as usual.

**Not done in round 6:**
- Whether the lessons make a real model write better code is not measured: that needs a real model and repeated builds.
- No automatic rollback: a regression is a recommendation.
- No panel view yet (round 7).

## Round 7: the interface and Windows packaging

**The panel: Abilities > Evolution.** This is a new tab beside Skills, Connections, Routines, Tools and Activity; nothing else in the panel changed.

| Part | What it shows or does |
| ---- | --------------------- |
| How far CLU may go | The autonomy level: 1 Observe, 2 Experiment, 3 Activate, 4 Change CLU |
| Paused | Stops anything under way and starts nothing new |
| Sandbox status | On Windows: "I can plan and learn, but not build or run new abilities", with the reason |
| Waiting for you | New abilities that passed their tests, with their network hosts and test results (Switch on / Discard). Proposed changes to CLU, with the diff readable in place and Apply asking for confirmation ("Apply on a new branch") / Discard. Applied changes, with Roll back (delete the branch) |
| Abilities I made | Each with its version, runs, health, a regression note, why it was switched off, and its network. Turn on or off, Roll back (with confirmation), Remove (with confirmation) |
| Recent work | Each attempt's state, kind, repairs and last test results |
| Footer | The engine summary (round 6) and whether the evolution journal checks out |

Every button sends one of the owner's `evolve:*` actions to the sidecar, the same handlers as the tray menu. The model can't send them.

**The tray menu (rounds 4 to 6):** offers Switch On, Discard, Apply, Roll Back and Pause while one of them applies.

**Chat (exact wording, no model call):** "What are your weaknesses?" and "What have you learned?". "Develop the capability to…" starts the background work.

**Packaging:**
- The Evolve modules are bundled into the shipped sidecar (`bundle.sh`, esbuild), with no new dependencies or files.
- Checked here: the bundled sidecar starts and sends the Evolution panel state, the same as the source.
- Windows CI runs the unit tests, including `evolve-sandbox.test.mjs`, which asserts that generated code is refused on Windows.
- The installed-app check now also confirms the Evolve store is created by the installed app (`evolution-store-created`).
- The installer is published as `clu-dev` only after every check passes.

**What works where:**

| | Linux | Windows (the installer) | macOS |
| --- | --- | --- | --- |
| Gap detection, planning, research, history, pause, levels | Yes | Yes | Yes |
| Weakness analysis, lessons, engine metrics, skill review | Yes | Yes | Yes |
| Building and testing new abilities (sandbox) | Yes | **No:** refused until the AppContainer and Job Object launcher exists (round 3b) | No |
| Running evolved abilities | Yes | **No** (same reason) | No |
| Proposing changes to CLU | Yes, with a source checkout | **No:** no mount namespace | No |

**Tested:**
- The UI check opens the Evolution tab with sample data: the Windows sandbox message, an ability waiting with its network and tests, Switch on, the diff readable, Apply only after confirming, on a branch, a regressed version rolled back, the level set.
- Full `npm test` and the UI check pass.

**Not done:**
- The Windows sandbox (round 3b): on Windows, Project Evolve plans, analyses and learns but builds and runs nothing.
- A real model writing skills or patches: untested.
- A live run of the ISS skill: this container's network refuses that host.

## Round 3b: the Windows sandbox (`src-tauri/sandbox-win`, `roamies-sandbox.exe`)

A small native launcher, bundled with the app beside the voice and hands helpers. The app passes its path to the sidecar as `ROAMIES_SANDBOX`. It runs one Node process, CLU's harness with the candidate skill.

**What contains the code:**

| Layer | What it does |
| ----- | ------------ |
| **AppContainer** | No capabilities: no internet, no local network, no loopback. None of the user's files (profile, Documents, temp, CLU's data and keys) unless granted to the container. One container per candidate (`CLU.Evolve.<hash of its folder>`), granted read on the candidate's folder and write on its `data` folder only. Node itself is granted read and execute for app containers (ALL APPLICATION PACKAGES), as Windows grants its own programs |
| **Job Object** | One process; child processes also blocked by the child-process policy. A memory cap (heap + 384 MB) and a CPU-time cap. Killed when the launcher ends (`KILL_ON_JOB_CLOSE`), so stopping CLU, cancelling or a crash kills it. No clipboard, desktop, global atoms or system settings |
| **Environment and handles** | `SystemRoot` and the profile paths Windows needs to start an app container (`TEMP`, `TMP`, `LOCALAPPDATA`, `APPDATA`, `USERPROFILE`). Windows points the temp and app-data ones at the container's own folders; without them, starting the process fails with `ERROR_ENVVAR_NOT_FOUND`, as the first CI run showed. No keys, proxies or anything else of CLU's. Only the launcher's stdin, stdout and stderr are passed in (an explicit handle list) |
| **Wall limit** | The launcher ends the job after its wall limit (exit 124); CLU's own timer fires first |
| **Node's permission model** | The same flags as on Linux, as a second layer inside |

**How CLU decides:** `boundary()` on Windows runs `roamies-sandbox check` (it makes a container and a job). If the helper is missing or the check fails, generated code is refused, as before, and the reason is shown in the panel.

**How it's verified:** a "Windows sandbox (real boundary)" step on GitHub's Windows runner:
1. Builds the launcher.
2. Runs the escape probes through it with Node's permission flags off, so only Windows stands in the way:
   - a file beside the candidate, the home folder, Documents;
   - writing beside the candidate and to temp;
   - a child process (`cmd.exe`);
   - the environment;
   - the internet and the loopback.
3. Runs the same probes as on Linux with both layers, plus the time, CPU and memory limits and the broker.
4. Runs the forge and registry tests with real sandboxed runs.
5. Asserts that `boundary()` reports `win-appcontainer`.

The installed-app check also requires `roamies-sandbox.exe` to be installed and its `check` to pass.

**Checked here:**
- `cargo check --target x86_64-pc-windows-msvc` type-checks the launcher against the real Windows API bindings.
- The Linux tests are unchanged and pass.

The Windows results are whatever that CI step reports; nothing about Windows isolation is claimed from this container.

**Verified on GitHub's Windows runner (run 52915059553, commit `e4262fc`, all checks passed):**

*Windows' isolation alone (Node's permission flags off):*

| Attempt | Result |
| ------- | ------ |
| Read a file beside the candidate, the home folder, Documents | `EPERM` |
| Write beside the candidate, or to temp | `EPERM` |
| Start `cmd.exe` | `EPERM` |
| Reach the internet | `EACCES` |
| Reach a service outside the container on loopback | `ETIMEDOUT`; the service saw no connection |
| Read the environment | the six paths only; TEMP and LOCALAPPDATA pointed into `…\Packages\clu.evolve.<hash>\AC` |
| Write its own data folder | allowed |

*Both layers:*

| Check | Result |
| ----- | ------ |
| Files, child processes, worker threads, code from strings, the environment | all refused |
| Time limit | stopped at 1,519 ms |
| CPU limit | stopped by the job at 7,984 ms wall time for a 1 s CPU allowance; it holds, but stops later than on Linux (1,003 ms) |
| Heap cap | died at 262 ms |
| The broker | the only way out |

*Real sandboxed runs:* the forge tests (correct, repaired, malicious, garbage, endless loop, cancel, dependency gate) and the registry tests (approval, install, run with its host only, integrity, versions, rollback, failure stop, removal, restart) passed.

*The installed app:* `installed-sandbox-check` passed (`{"ok":true,"kind":"win-appcontainer"}`), and so did `evolution-store-created`. The installer is published as `clu-dev`.

*The development history:* the CI runs exposed, in turn:
1. `ERROR_ENVVAR_NOT_FOUND` with no profile paths.
2. `0xC0000142` with a hidden console.
3. `EPERM` on `lstat C:\` from Node resolving real paths.
4. A test escape.
5. A blocked connection that hung.
6. A test flaw (a self-connection inside the container).
7. 8.3 short names breaking Node's path grants.

Each was fixed in the commits after `8b5d11d`.

Not run on a real laptop yet.

## Phase 8: verified with a real local model

The rounds above were tested with scripted model answers. Phase 8 ran Project Evolve in the real sidecar against **real Ollama 0.40.26 serving Qwen3 4B (Q4_K_M, 32k context) on 4 CPU cores** (no GPU). This is the same family as the owner's local model; the laptop has more cores, so it should be somewhat faster. Each run below asked, in the chat, "CLU, you don't currently know how to convert … Develop that capability." at autonomy level 3. Every failure was traced to a cause and fixed, not worked around. The sandbox and the approval rules were never relaxed.

| Run | What happened | Cause | Fix |
| --- | ------------- | ----- | --- |
| 1 | "I couldn't make a plan I'd trust: No plan." | One-off model calls had a fixed 120 s limit; the plan took 155 s on this CPU | `oneShot` takes a time limit, and Evolve uses the local allowance (10 min). A call cut off by its deadline says "took longer than N s" instead of handing back a cut-off answer. A failed plan call records its real reason; an unparseable answer records its start and length |
| 2–3 | Plan accepted; writing the code ran past 10 minutes | Qwen3 thinks by default: thousands of tokens of reasoning before the code | Thinking is off for Evolve's calls on a model on this computer (Conversation Mode's own `noThinkFetch`, sent with no inherited thinking level). Code writing went from over 600 s to about 60–90 s per version |
| 4 | 4 versions "skill.mjs is empty" | The model writes each file's name in a code block of its own, then the code in the next block | `parseFiles` reads that layout, and tells unlabelled blocks apart by content. Each version now keeps the model's raw answer (`answer.txt`) |
| 5–6 | The tests ran in the sandbox; "Assignment to constant variable" in all 4 versions | The repair feedback gave only the error message | The harness reports the line in `skill.mjs` and the repair quotes it; the commonest JavaScript errors also get a one-line fix hint |
| 7 | Plan refused twice: no failure-case test | The check missed wordings like "out of range" or "negative" | Broader wording, and the refusal shows an example failure-case test |
| 8 | Roman numerals: no version passed a single test (wrong algorithm as well as the const bug) | The limit of a 4B model with thinking off on that task | None: CLU correctly refused to switch on code that fails its tests |
| T1 | Plan refused: "Reuse names things CLU doesn't have: JSON, Math" | Built-ins listed as reuse and as dependencies; the prompt's example host was copied | Built-ins are dropped from reuse and dependencies, placeholder hosts from network, and the prompt examples are empty lists |
| T2 | Correct skill, every test "check failed on 212" | The model wrote its checks as `(value, error)`; the harness passes `({ value, error })` | The harness reads either form. A check still passes only if it says so; a wrong check still fails |
| T3 | The failure case failed | My line-number change had altered the error message the check compares | The check gets the original message; the line goes only into the repair feedback |
| T4 | **Built, 3 sandboxed tests passed, switched on (level 3, no network)**; the demo run failed | The demo ran with empty parameters | The demo uses the plan's first test input |
| T4, reuse | In a fresh conversation the model **chose the new tool by itself**, but sent `{"param": "100 Celsius"}`; the request had also first stopped with "stopped answering for 2 minutes" | (a) The tool's parameter description came from the plan's placeholder, while the code read `temperature` and `unit`. (b) CLU's reading limit estimated the conversation plus a flat 3,000 tokens; the real request was 9,542 (the system prompt and 41 tool definitions), so it allowed 140 s | (a) The tool's parameters come from the ones its passing tests used. (b) The reading limit is set again from the request's real size once it is sent (`phasedWatch.reread`): 402 s for that request. **This is very likely a cause of the "Ollama timeout" on a laptop's processor** |
| T5 | **Clean, start to finish in 2 min 14 s**: planned, written, 3 sandboxed tests passed, switched on, first run `{"converted": 77}` for 25 °C; parameters `temperature` (number, e.g. 25), `unit` (text, e.g. "Celsius") | | |

**What a 4B model can and can't do here:** small, self-contained abilities (a unit converter) are built and verified within minutes. Harder ones (a full Roman numeral converter) failed every version. CLU refused them, kept every version for a look, and said why. No code that failed its own tests was ever switched on.
