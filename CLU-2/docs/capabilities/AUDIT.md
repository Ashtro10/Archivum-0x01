# CLU capability audit (Stage 1)

Each status rests on evidence, not on the code existing:

- **WORKING:** seen working end to end, in the real sidecar or on Windows CI.
- **PARTIALLY WORKING:** works, but a stated part is missing.
- **BROKEN:** fails today.
- **MISSING:** no implementation.
- **UNVERIFIED:** code exists, but no run in this work has shown it working.

"Real model" means the real sidecar with real Ollama serving Qwen3 4B (Q4_K_M) on a 4-core CPU in a Linux container, not Windows and not the owner's laptop. "Windows CI" means GitHub's Windows runner.

| # | Capability | Implementation, entry point | Callable today | Windows | Offline | Output verifiable | Tests | Status | What's wrong or missing |
| - | ---------- | --------------------------- | -------------- | ------- | ------- | ----------------- | ----- | ------ | ----------------------- |
| 1 | Image generation and editing | `imagegen.mjs` (stable-diffusion.cpp `sd`, one process per picture, queued, cancellable), tool `make_image` | Only if `sd` and a model file are already in `Data/imagegen`: hidden otherwise. Nothing installs them | `sd.exe` supported | Yes, once installed | The image file | `imagegen.test.mjs` (stand-in program) | **PARTIALLY WORKING** | No way to install the engine from CLU, so for a normal user it doesn't exist. No editing (img2img) path |
| 2 | Pixel art | None | No | | | | | **MISSING** | No pixel-art output. Drawings are dithered into the overlay's LED style, but that isn't an image the user gets |
| 3 | Graphs and charts | `draw` marks `graph`, `bars`, `table` (`draw.mjs`, `roamies/ink.js`) | Yes | Same overlay | Yes | The marks are validated (`checkDraw`), and plotted values checked against research (`plottedValues`) | `draw.test.mjs`, `intro.test.mjs` | **UNVERIFIED** with a real model in conversation (Phase 9's runs stalled before drawing; the cause, the 60 s writing limit, is fixed in `a591bbd`) | Re-run with the real model |
| 4 | Scientific diagrams, molecules | `draw` mark `molecule` (SMILES parsed and laid out), 32 named structures (`molecules.mjs`) | Yes | Same | Yes | Parsed atoms and bonds; formulas checked (caffeine C8H10N4O2) | `molecules.test.mjs`, `draw.test.mjs` | **UNVERIFIED** in conversation with a real model (as 3) | Re-run |
| 5 | Interactive 3D | `draw` mark `model` (`roamies/ink3d.js`, WebGL, `spin`/`orbit`/`slide`/`pulse`), the tutorial's Saturn with Titan orbiting | Yes | Same | Yes | Parts and motions validated | `draw.test.mjs`, `intro.test.mjs` | **PARTIALLY WORKING** | Animated in the overlay, but no camera control and no way to open it in a viewer or save it as a scene |
| 6 | Interactive checklists, task editing | List cards (`draw` mark `list`, `createLists`: tick, add, edit from the card); commitments and reminders (`remember_commitment`, `update_commitment`, `list_commitments`, `show_list`: saved) | Yes | Same | Yes | Commitments: their store. List cards: memory only | `listcard.test.mjs`, `commitments` tests | **BROKEN** for the brief's test | A list card is kept in memory only (a `Map`): it's gone after a restart. The model can't edit a list card by name. In quick chat a real model claimed edits it never made (routing fixed in `a591bbd`) |
| 7 | Web research, sources | `research.mjs` (search engines raced, wikis, pages read, ranked, passages), `factcheck.mjs` (claims checked) | Yes | Yes | Needs the internet | Source URLs and passages | `research.test.mjs`, `research-r4.test.mjs`; live-web CI (e2e research part) | **WORKING** on CI's live web (Everest 8,848.86 m from Wikipedia in 3.1 s). **BLOCKED** in this container: its network refuses the search engines, so CLU answered "unchecked" | Verify on the owner's laptop |
| 8 | Maps | `draw` mark `map` (regions from `countries.mjs`, pins, routes between named places) | Yes | Same | Yes | Region and pin names resolved | `draw.test.mjs` | **PARTIALLY WORKING** | Country shapes and pins only: no street-level map, no real routing service |
| 9 | Documents: reading and creating | Reading: `documents.mjs` (text, Markdown, CSV, HTML, JSON, code, PDF, .docx) with `search_documents`. Creating: `write_file` (text formats); agents (Writer) | Yes | Yes | Yes | Files on disk | `documents.test.mjs`, file-tool tests (also on Windows CI, installed app) | **PARTIALLY WORKING** | Creates text and Markdown only: no .docx or PDF output |
| 10 | Browser and computer use | `open` (and the deterministic fast path `actions.mjs`), `take_screenshot`, `read_window`, `act_in_app` (Windows UI Automation, `hands-win`), `pointer_drag`, `window_control` | Yes | `roamies-hands --smoke` drives Notepad on Windows CI | Yes | Screenshots and UI Automation read-back | `actions.test.mjs`; hands smoke on CI | **UNVERIFIED** on a real desktop: "Open YouTube" is routed and runs the `open` tool in 8 ms, but this container has no browser, and CI doesn't check the browser opened | Verify that `open` really starts the browser on Windows |
| 11 | AI family | `agents.mjs` (one process and folder per agent, own tools), `subagents.mjs` (roles), `team.mjs` (steps that build on each other) | Yes, on the chat's model since Phase 7 | Yes | Yes | Each agent's report and files | `agents.test.mjs`, `team.test.mjs`, `subagents.test.mjs` | **PARTIALLY WORKING** | A real model called `send_team` correctly (Scout, then Writer after step 1). A whole team run with a real model hasn't finished yet: it needs "Allow File Edits & Commands" on, as designed |
| 12 | Project Evolve, skill discovery | `evolve*.mjs`: gap, plan, forge, sandbox, registry, learn, improve | Yes | Sandbox verified on Windows CI | Yes | Sandboxed tests; SHA-256 locked files | `evolve*.test.mjs` | **WORKING** with a real model: a converter built, tested, switched on, reused in a fresh conversation, removed (Phase 8) | Harder abilities fail (and are correctly refused) with a 4B model |
| 13 | Voice in and out | `roamies-voice` (Parakeet, Ctrl+Alt), `voicemodel.mjs`; Supertonic 3 voice | Yes | Real Windows helper transcribed "One, two, three." on CI | Yes, once the model is downloaded | Transcript | `voicemodel.test.mjs`, Supertonic tests, Windows CI | **PARTIALLY WORKING** | The model download is fixed (`f279750`). The live path (holding Ctrl+Alt on a real microphone) hasn't been seen on a laptop |
| 14 | Memory and diary | Memory editor, pins, revisions, diary, working notes, people and timeline (Stage 1a–2) | Yes | Yes | Yes | Stores with backups | memory, diary, notes and archive tests | **WORKING** (automated and UI tests) | |
| 15 | File operations and document management | `filetools.mjs` (read, write, edit, find, search, list), `safety.mjs`; Tidier | Yes, file changes behind "Allow File Edits & Commands" | Installed-app file tests pass on Windows CI | Yes | Files on disk | file-tool tests, safety tests, Windows CI | **WORKING** | |

## What the stages fix

| Stage | Fixes |
| ----- | ----- |
| 2 | One capability registry over all of these (`capabilities.mjs`), with health from the real checks above |
| 3 | Failures classified (transient, dependency, permission, unsupported) and offered alternatives |
| 5 | Installing the image engine from CLU (1); pixel art (2); a 3D scene saved as a file that opens in a browser, with camera control (5) |
| 6 | Task lists that persist, can be edited by name and come back after a restart (6) |
| 7 | Checking on Windows CI that `open` really starts the browser (10) |
| 8 | Real-model runs of 3, 4, 5, 6 and 11 |
