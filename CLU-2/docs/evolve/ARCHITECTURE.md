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
| 5 | Self-improvement analysis, core patch proposals | Not started |
| 6 | Learning, performance evaluation | Not started |
| 7 | Interface, Windows packaging | Not started |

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
