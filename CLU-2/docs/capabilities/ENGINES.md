# CLU visual and execution engines: evaluation and decisions

Checked on 2026-12-31.

- **npm packages:** versions, release dates and licences come from the npm registry.
- **RDKit:** also checked on PyPI.
- **Projects with no package metadata:** licences come from the projects' own repositories as last known. Each one is marked **"not re-checked here"**.

**Principle:** CLU's model interprets the request and writes a compact spec, and a deterministic engine does the work. CLU already has its own renderers for cards, charts, timelines, molecules, flowcharts and 3D, in its LED look (`roamies/ink.js`, `ink3d.js`). An external engine is added only where it brings something CLU lacks: chemical validation, editable files, or image generation.

## Decisions

| # | Project | Version, date | Licence | What it would add | Decision | Status in CLU |
| - | ------- | ------------- | ------- | ----------------- | -------- | ------------- |
| 1 | OpenFlowKit | npm `openflowkit` 0.3.0 (2026-11-07), a 3 KB package | MIT (npm) | An agent-operated diagram canvas | **Not adopted.** The npm package is a stub, the canvas is a separate web app, and CLU needs an editable *file* the user owns. | Not used |
| 2 | Excalidraw | `@excalidraw/excalidraw` 0.18.1 (2026-04-20), 45.7 MB unpacked | MIT | Editable diagrams | **Adopted as a file format, not as a dependency.** CLU writes `.excalidraw` files itself (`diagram.mjs`); they open and edit in excalidraw.com, the Excalidraw desktop app or VS Code. The 45 MB library isn't bundled. | **Working.** Every flowchart is saved as `.excalidraw`, verified by loading it in the real Excalidraw 0.18.1 (`restoreElements`, `exportToSvg`): 7 shapes, 8 arrows bound at both ends, all labels |
| 3 | Mermaid | `mermaid` 13.0.0 (2026-12-16); verified with 11.17.2 | MIT | Text-to-diagram | **Adopted as a file format.** Every flowchart is also saved as `.mmd` source. Not bundled (16 MB). | **Working.** Verified rendering in the real Mermaid 11.17.2: 7 nodes, 8 links |
| 4 | Vega-Lite | 6.6.0 (2026-12-31), 5.9 MB | BSD-3-Clause | Charts | **Not adopted now.** CLU's own `graph` and `bars` marks draw correct charts, and the values come from CLU's own maths where possible (compound interest). Vega-Lite would add pie charts, histograms and interactive tooltips. | CLU's own charts. Pie, histogram and scatter are not available |
| 5 | RDKit | `@rdkit/rdkit` 2026.9.3 (2026-11-26), 7.4 MB | BSD-3-Clause | Real chemistry | **Adopted and integrated** (`chem.mjs`). Every molecule is checked by RDKit before drawing, and RDKit's 2D depiction is saved as SVG. | **Working.** All 32 named structures are valid; caffeine is identical to PubChem's (canonical form); broken structures are refused |
| 6 | vis-timeline | 8.8.6 (2026-12-30), 73 MB | Apache-2.0 OR MIT | Zoomable timelines | **Not adopted now.** CLU's timeline card is correct for 3 to 10 events, and vis-timeline's size isn't justified for that. A zoomable timeline file is a candidate next step. | CLU's own timeline. Not zoomable |
| 7 | three.js | 0.188.0 (2026-12-21), 18.8 MB | MIT | 3D | **Not adopted now.** CLU's own WebGL renderer (`ink3d.js`) already draws spheres, boxes, cylinders, cones and tori with spin, orbit, slide and pulse motion. Saved scenes open in any browser with drag-to-turn and wheel zoom (`scene3d.mjs`). | **Working** (verified in Chromium with WebGL). Textures and lighting beyond CLU's look are not available |
| 8 | ComfyUI | Python app | GPL-3.0 (not re-checked here) | Local image generation | **Not adopted.** It is a large Python application, and GPL-3.0 bundling would place obligations on CLU's distribution. CLU's existing image engine, stable-diffusion.cpp (MIT, `imagegen.mjs`), is one native program with a Vulkan backend, which is the route for AMD integrated GPUs on Windows. | See "Image generation on the target laptop" |
| 9 | Blender MCP | PyPI `blender-mcp` 2.0.0 | MIT (not re-checked here) | Real 3D modelling in Blender | **Optional, not bundled.** It needs Blender installed. It can be connected as an MCP server through CLU's existing connections page (Abilities > Connections) without code changes. | Not tested here (no Blender) |
| 10 | Open Interpreter | PyPI `open-interpreter` 0.4.3 | AGPL-3.0 (not re-checked here) | A local code-running agent | **Not adopted.** It would be a second agent loop beside CLU's, and AGPL-3.0 is incompatible with bundling into CLU. CLU already runs commands with a yes each time, plus file safety rules and the Windows AppContainer sandbox for generated code (Project Evolve). | Not used |

## Image generation on the target laptop

Target hardware: AMD Ryzen AI 7 350, Radeon 860M, 32 GB RAM, Windows 11.

- **Not tested on that hardware, so unverified.** This container has no AMD GPU, and GitHub's Windows runner has none either.
- **PyTorch and ROCm on Windows:** official support for the Radeon 860M (RDNA 3.5, gfx1152) is not established. CLU does not claim it works.
- **stable-diffusion.cpp:** its Vulkan backend needs only a Vulkan driver, which AMD's Windows driver provides. With an SD 1.5-class model at 512×512, it is the expected working route. CLU's `make_image` already uses it, but nothing installs the engine yet: the program and a model must be placed in `Data/imagegen`.
- **Missing on the laptop:** "Generate a cinematic science-fiction image" is therefore answered as not installed, and the capability registry reports `make_image: NOT READY: not installed`.
- **To verify on the laptop:** put `sd.exe` (Vulkan build) and a model in `Data/imagegen`, then ask CLU for a picture. Its log records the time per step.

## The architecture as built

```
request
  → fast paths: identity, actions (open), visuals (visual.mjs), Project Evolve
      visuals: built by CLU where nothing is left to decide (known molecule, compound interest)
               or ONE small model call with that kind's spec only → JSON → draw checks (+ RDKit) → CLU's renderer
  → otherwise the full agent with its tools (capability registry, recovery, AI family)
  → artifacts: Data/scenes (3D, HTML), Data/diagrams (.excalidraw, .mmd), Data/images (pixel art PNG, RDKit SVG),
               Data/tasklists.json
```
