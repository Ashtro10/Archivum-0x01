# CLU acceptance: real local model, 2026-12-31

## Where and how this was run

- **Model:** real Qwen3 4B (Q4_K_M), served by real Ollama 0.40.26 on CPU.
- **Machine:** a Linux container with 4 vCPUs, 15 GB RAM and no GPU, slower than the target laptop. Ollama read prompts at about 23 tokens/s and wrote at about 1 token/s.
- **Driver:** CLU's real sidecar (`sidekick.mjs`), driven over its own stdin/stdout protocol by a test runner.
- **Settings:** CLU's defaults, including the default reasoning level and the 30-minute request deadline.
- **Network:** this container blocks the search engines, and there is no browser and no AMD GPU.

**Evidence categories, kept apart:**

- **Real model:** the run above. The model's answer and CLU's code both ran for real; only the overlay window was absent.
- **Overlay render:** each drawing event exactly as the sidecar sent it, replayed through CLU's own overlay code (`desktop.html`, `roamies/ink.js`) in Chromium, and screenshotted. This is CLU's real renderer, but in Chromium on Linux, not the Windows overlay window.
- **Real library check:** files opened with the real third-party library: Excalidraw 0.18.1, Mermaid 11.17.2, RDKit 2026.09.3.
- **Windows CI:** GitHub's Windows runner. It has no model, no GPU and no person.
- **Laptop:** the owner's HP EliteBook (Ryzen AI 7 350, Radeon 860M). **Nothing in this report was run there.**

## Why drawings took hours, and what changed

In the earlier runs:

- the timeline took 14 minutes;
- the savings graph took 22 minutes and was never drawn;
- caffeine took 145 s and came out with the wrong structure;
- an earlier caffeine attempt ran past 30 minutes.

1. **Every drawing went through the full agent.** Each model call carried all 43 tools: about 8,200 tokens of descriptions, 64% of a prompt of about 13,000 tokens. At about 23 tokens/s, each call spent about 9 minutes just reading. Measured with `prompt_parts` and Ollama's own `print_timing`.
2. **The full agent needs several calls.** The savings run took 7. The small model spent some of them on the `capabilities` tool, and sent a graph with no data twice.
3. **Watchdogs ended work in progress.**
   - The fixed reading limit (531 s) stopped Ollama when it was 88% through a prompt.
   - The 5-minute writing gap stopped tool calls that Ollama sends only once complete.
   - The agents' 3-minute stall limit stopped an agent that was still reading.
   - Fixed by checking the model server's CPU use: `modelcpu.mjs`, plus the reading, writing and agent watchdogs.
4. **"Thinking off" never reached the full agent.** Qwen3 reasoned for 30 minutes with no answer. Fixed in `6bdfa52`.
5. **Small checks refused whole drawings:**
   - a wait with nothing to click;
   - a label with no place;
   - the molecule name in the wrong field;
   - dates over 16 characters;
   - a photo card for CLU's own PNG.

   Each is now repaired or accepted where that is safe (`6b2e997`, `8061ca2`, `fe0c9d9`, `49c8908`).

**The architecture change (`fa2d1de` onwards):** a request that plainly asks for one kind of visual or task list skips the full agent.

- **No model call where nothing is left to decide:**
  - a known molecule: RDKit checks it and CLU draws it;
  - compound interest: CLU computes every year;
  - picture requests with no image engine: answered at once;
  - creating or showing a task list.
- **Otherwise one model call** with only that kind's spec: 600 to 960 characters, about 250 tokens, instead of 13,000 tokens. The model writes a small JSON object; CLU checks it with the draw tool's own checks, with one repair at most; then CLU's renderer draws it.
- **Anything else goes to the full agent as before.**

## The brief's eight tests, and the other mandatory cases

Final code. The model time includes waiting for Ollama, which serves one request at a time; CLU's background memory pass took 42 to 85 s of it in some cases. The render time is CLU's own drawing step in the sidecar, from its `fast_visual` and `fast_list` logs.

| # | Request | Result | Total | Model | CLU render | Verification |
| - | ------- | ------ | ----- | ----- | ---------- | ------------ |
| 1 | Draw a pixel-art cat. | **Pass** | 73 s (earlier runs on the same code: 34 s) | 69.7 s, 1 call | 29 ms | Real model. A 512×512 PNG made from 16×16 shapes: two ears, two eyes, nose, mouth, outlined (`acceptance/t1-pixel-cat.png`). Shown on its card (`t1-pixel-cat-overlay.png`, overlay render). Earlier the 4B model sent blank grids; it now describes shapes, which it can do |
| 2 | Draw the molecular structure of caffeine. | **Pass** | 3 s | none | 331 ms (incl. RDKit) | Real model. RDKit: C8H10N4O2, 14 heavy atoms, 2 rings, identical to PubChem's canonical form. RDKit's depiction saved (`t2-caffeine-rdkit.svg`); CLU's card shows the purine rings, 4 N, 2 O, 3 methyls (`t2-caffeine-overlay.png`) |
| 3 | Create a Space Race timeline with Sputnik, Yuri Gagarin, Apollo 11 and the ISS. | **Pass** | 169 s (was 14 min) | 166 s, 1 call | 5 ms | Real model. 1957 Sputnik 1; 1961 Gagarin; 1969 Apollo 11; 2000 ISS becomes operational (first crew, Nov 2000). The overlay render shows all four (`t3-timeline-overlay.png`). An earlier run dated the ISS wrongly ("2000 begins construction"); this one is right |
| 4 | Graph a $1,000 investment growing at 7% annual compound interest over 30 years. | **Pass** | 3 s | none | 2 ms | Real model. CLU computed 31 yearly points, each equal to 1000 × 1.07^t: $1,967.15 at year 10, $7,612.26 at year 30. The curve ends at the $7,612 label (`t4-compound-overlay.png`). Not an interactive chart: no hover values |
| 5 | Create Saturn with Titan orbiting it. | **Pass** | 159 s | 156 s, 1 call | 4 ms | Real model. A planet sphere, a flat ring torus, and a small Titan orbiting Saturn's centre every 8 s. Overlay render (`t5-saturn-overlay.png`). The saved scene file (`t5-saturn-scene.html`) opens in Chromium with WebGL (6,602 cells lit, labels Saturn, Rings, Titan), and dragging turns the camera (`t5-saturn-scene.png`) |
| 6 | Create a futuristic scientific infographic explaining the solar system. | **Pipeline passes; content partly wrong** | 166 s (was a 30-min failure) | 163 s, 1 call | 15 ms | Real model, three cards. Correct: the Sun holds 99.86% of the mass; Pluto is a dwarf planet; Neptune is the farthest planet; Jupiter is 318 Earth masses. **Wrong:** the Sun given as 1 Earth mass (it is about 333,000) and the Moon as 0.045 (it is 0.0123); the "Future discoveries" timeline is invented. The 4B model's facts are not reliable for this |
| 7 | Create an editable flowchart explaining how CLU processes a request and delegates it to specialist agents. | **Pass** | 164 s | 161 s, 1 call | 5 ms | Real model: 7 steps with labelled links (`t7-flowchart-overlay.png`). Saved as `t7-flowchart.excalidraw` and `.mmd`. Real library check: Excalidraw 0.18.1 restored 7 shapes, 6 arrows bound at both ends and 13 labels; Mermaid 11.17.2 rendered 7 nodes and 6 links (`t7-flowchart-excalidraw-mermaid.png`) |
| 8 | Generate a cinematic science-fiction image. | **Correctly reported as unavailable** | 3 s (was 21 min of model work, then questions as if it could) | none | none | Real model. No image engine is installed; the answer says so and how to add one. Generation itself is unverified (no engine, no GPU) |
| | Graph $1,000 at 5% for 30 years | **Pass** | 3 s | none | 1 ms | $4,321.94 at year 30, computed by CLU |
| | Make a task list (finish slides Thursday, call dentist, gym Monday, gym Wednesday) | **Pass** | 3 s | none | | `Data/tasklists.json` holds all four, read back from the file |
| | Mark the dentist done, change the slides to Friday | **Pass** | 129 s (was ~15 min) | 126 s, 1 call | | The file shows "Call dentist" done and "Finish slides Friday" |
| | After a restart, show my list | **Pass** | 3 s | none | | Exactly as edited |
| | Open YouTube. | **Pass on Windows CI**; no browser here | 3 s | none | | Windows CI (`b071317`): `msedge.exe` started with `https://www.youtube.com/`, 2.2 s after the request. Here CLU said honestly that it couldn't open it |
| | Team (Hubble), "Allow File Edits & Commands" **off** | **Pass** (refused as designed) | 601 s | | | Real model chose `send_team` (Scout, then Writer); CLU refused to start the agents and named the setting |
| | Team (Hubble), the setting **on** | **Partly done** | 31 min | | | Real model and real agents. The agent watchdog fix let both keep working (3 and 5 one-minute extensions). Scout failed (web search is blocked in this container). Writer wrote `summary.txt`: launched 1990, mirror repaired 1993, five servicing missions, universe age 13.8 billion years. Correct, but from the model's knowledge, not research. CLU reported "partly done" |
| | Everest elevation | **Blocked** (network) | 25 s | | | No search engine reachable here. CLU marked its answer "not checked against any source" (8,848 m, credited to the wrong survey). Live-web research is covered by the Linux CI research probe |

## Windows CI

From `b071317`. A Windows run of the final commit is in progress when this is written; see the release section of the final report.

- **Full sidecar test suite:** passed, including the capability registry, recovery, task-list, pixel-art and watchdog tests.
- **The real browser opening for "Open YouTube.":** passed.
- **Installed-app checks, 33 of 33:** passed.
  - silent install, Start menu shortcut, Apps & features entry;
  - sandbox, hands and voice helpers, first launch;
  - file tools and safety refusals;
  - uninstall, with the user's data kept.

## Not done or not verified

- **Laptop:** nothing here was run on the owner's laptop. The Windows overlay window showing these cards on a real desktop is unverified. The renders above are CLU's overlay code in Chromium.
- **Image generation:** unverified. No engine is installed, and there is no AMD GPU here or on CI.
- **Charts:** not interactive (no hover values); there are no pie charts or histograms; timelines can't zoom. See `ENGINES.md`.
- **Facts from a 4B model:** they can be wrong (the infographic). CLU computes numbers where the request gives them (compound interest) and checks chemistry with RDKit, but it doesn't fact-check other content.
- **Speed on this container:** drawings that need the model take 2 to 3 minutes here. Measuring on the target laptop would show its real speed. Prompt reading there should be several times faster, but that is not measured.
- **The full agent:** still about 13,000 tokens a call on a model on this computer. Requests outside the fast paths are as slow as before.
