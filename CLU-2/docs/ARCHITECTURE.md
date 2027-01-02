# CLU architecture (as of this milestone)

CLU is a Windows-first desktop app:

- **The shell** is Tauri (Rust): tray, windows, hotkeys, helpers, portable mode.
- **The sidecar** is Node (`sidecar/sidekick.mjs`), the brain, behind a stdin/stdout JSON protocol.
- **The panel and overlay** are web views.
- **Intelligence:** a local model through Ollama by default, or any provider the user configures. Nothing in the cloud
  is mandatory.

## The parts that matter for this milestone

```
chat / voice ──► prompt()  ── deterministic fast paths (no model call): identity, calculations, hardware, family,
                 │            chains of work, continuity, dossier start, interface builds, visuals, task lists …
                 └──► the agent (model + tools) ── tools: files, web_search (research.mjs), dossier, family,
                                                  calculate, image_effect, draw, send_agent, send_team, …
background:  agents.mjs (one process per agent, a shared model slot, limits) ◄── family.mjs (members' queues)
                                                                              ◄── team.mjs (steps, handoffs)
             dossier.mjs (investigations) ── research.mjs (search, rank, read) ── render.mjs (Edge/Chrome, headless)
             Project Evolve: evolve-gap / forge / sandbox / registry (tools) · evolve-interface.mjs (interfaces)
             documents.mjs + docmeta.mjs (library) · sourceclass.mjs (authority, canon) · calc.mjs · effects.mjs
             hardware.mjs (detection, backend order) · imageinstall / imagegen (stable-diffusion.cpp)
storage:     Data/ (JSON, atomic writes with a backup copy): family/, dossiers/ (+ page cache), evolution/
             (skills, interfaces, journal), documents, memory, conversations … ; portable: all under the drive
```

## Principles the code follows

- **Nothing simulated.** Agents, team steps and family tasks are real processes on the real model. Dossier claims
  come from sources actually read.
- **Deterministic first.** What needs no model gets none: calculations, starting investigations, creating members,
  chains of work, interface requests.
- **One scheduler.** Every background agent (specialists, family members, team steps) goes through `agents.mjs`:
  the same limits, and the local model's single slot, with the chat first.
- **Evidence kept with its source.** Dossier claims, relationships and statistics each point to a source id. A
  relationship is dropped if its quote isn't in the source.
- **Generated code never runs unchecked.**
  - **Skills** run behind the OS sandbox: Linux namespaces, or a Windows AppContainer with a Job Object.
  - **Interfaces** run in a sandboxed frame with a Content Security Policy (CSP) allowing no network, reaching CLU
    through allowlisted actions.
  - **Both** are verified before they're switched on, are versioned, and can be rolled back.
- **Owner-only.** Some actions never come from the model:
  - approving generated code that changes things;
  - rollback and removal;
  - core source changes, which need autonomy level 4 and a source checkout, and are applied only by the owner.

## What is not yet built

- CLU changing its own application code end to end, from a chat request to an installed update.
  `evolve-improve.mjs` prepares core patches in an isolated worktree and tests them. Applying them and rebuilding
  the installer is not automatic.
- A per-member model for the family. Members share the configured model.
- Live resource-based scheduling beyond the agents' limits and the single local-model slot.
