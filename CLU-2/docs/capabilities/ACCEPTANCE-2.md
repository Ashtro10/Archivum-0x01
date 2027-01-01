# CLU acceptance, round 2 (open-source engines): 2027-01-01

## Where and how this was run

- **Real local model:** Qwen3 4B (Q4_K_M) served by Ollama 0.40.26 on CPU, in a Linux container with 4 vCPUs, 15 GB RAM and no GPU.
- **Image engine:** stable-diffusion.cpp `sd-cli` built from source (`400a530`), with SD 1.5 Q4_0, LCM-LoRA and TAESD.
- **Driver:** CLU's real sidecar, over its own stdin/stdout protocol, with default settings.

**Evidence categories, kept apart:**

- **Real model:** the run above.
- **Browser check:** a saved file, or a drawing event exactly as the sidecar sent it, opened in Chromium.
- **Library check:** results compared with the real Astropy 8.0.3, Pint 0.26.2 or RDKit 2026.09.3.
- **Linux CI:** GitHub's runner with the open web, real SearXNG and real Ollama.
- **Windows CI:** GitHub's Windows runner, which has no GPU.
- **Laptop:** the owner's HP EliteBook (Ryzen AI 7 350, Radeon 860M). **Nothing here was run there.**

## The brief's tests

| # | Test | Engine | First useful output | Final | Memory | Output file | Checked by | Result |
| - | ---- | ------ | ------------------- | ----- | ------ | ----------- | ---------- | ------ |
| 1 | Scientific solar-system infographic | Sourced data (`science.mjs`: IAU via Astropy, NASA fact sheets), no model | 3 s (CLU's work 33 ms) | 3 s | negligible | 4 overlay cards; `planet-masses-….html`, `distance-from-the-sun-….html` (Vega-Lite) | Library check: Sun 332,946 and Jupiter 317.83 Earth masses, as Astropy gives them. Browser check: the chart shows the real masses | **Pass.** The earlier Sun-as-1-Earth-mass error can't recur for sourced bodies, and a model-written chart about known bodies is corrected |
| 2 | Space Race timeline (Sputnik, Gagarin, Apollo 11, ISS) | Sourced milestones (NASA), no model | 3 s | 3 s | negligible | overlay card; `the-space-race-….html` (vis-timeline) | Browser check: five events on their dates, **including 1998-11-20, Zarya**, and 2000-11-02, Expedition 1; zoom and adding events work | **Pass** |
| 3 | Caffeine | RDKit (WebAssembly) and CLU's renderer, no model | 3 s | 3 s | ~40 MB | overlay card; `caffeine-….svg` (RDKit depiction) | Library check (RDKit): C8H10N4O2, 14 heavy atoms, 2 rings, identical to PubChem's | **Pass** |
| 4 | Pixel-art cat | One model call (shapes on a 16×16 grid), CLU rasterises | 103 s (the finished picture; there is no earlier preview) | 103 s | | `cat-….png`, shown on a card | Seen: an outlined orange cat, two ears, two eyes, nose, mouth | **Pass** (first useful output is not under 5 s: the model call) |
| 5 | $1,000 at 7% for 30 years | CLU computes it, no model; Vega-Lite | 3 s | 3 s | negligible | overlay card; `1-000-at-7-for-30-years-….html` | Browser check: 31 yearly values; hovering year 20 shows $3,869.68; year 30 is $7,612.26 (1000 × 1.07^t) | **Pass** |
| 6 | Saturn and Titan | Sourced data (NASA), no model; three.js | 3 s | 3 s | browser | overlay card; `saturn-with-titan-not-to-scale-….html` | Browser check: Saturn a lit sphere, its rings a disc outside the planet, Titan on a drawn orbit and moving along it, camera turns and zooms. The reply gives Titan's real size (5,149.5 km), period (15.945 days) and distance (1,221,870 km) | **Pass.** Earlier runs built it from the model and dropped the planet twice; it's now data-driven |
| 7 | Editable flowchart | One model call; Excalidraw and Mermaid files | 66 s | 66 s | | overlay card; `….excalidraw`, `….mmd` | Library check (round 1): the real Excalidraw and Mermaid open the files | **Pass** (first useful output is not under 5 s: the model call) |
| 8 | Local image generation | stable-diffusion.cpp, CPU, LCM-LoRA + TAESD | **Container:** preview at 10.5 s (512×512 alone); 31.5 s (768×512, with Ollama running). **Windows CI:** 16.9 s | **Container:** 40.2 s / 124 s. **Windows CI:** 64.4 s (512×512, 4 cores) | 2.2 GB | `Pictures/CLU/picture-….png`; Windows: `clu-windows-picture` artifact (523,011 bytes) | Container: seen (a red alien landscape). **Windows CI, real install as a user would (`22a0bff`):** asked first, downloaded the official CPU build (checked by the release's SHA-256), the model, LCM-LoRA and TAESD (each pinned by size and SHA-256), unpacked, generated. The Windows picture was not viewed here (the artifact host is blocked from this container) | **Pass on CPU (container and Windows CI).** Three install faults found on Windows and fixed: build name, unzip, a wrong pinned size. **Radeon 860M with Vulkan: not tested** |
| 9 | Real web research | CLU's research plus a real SearXNG (Linux CI) | | about 2 s a query | | | Linux CI: SearXNG added 10 results to every query. Facts found: 18/20 with it, 19/20 without, because it stopped the wiki fallback; fixed in `3220199` | **Works; regression fixed; re-run pending** |
| 10 | Scout, Writer, Reviewer | Real Ollama (qwen3-vl 4B) and sidecar on the open web (Linux CI, 2-core runner) | | about 90 min each run | | Writer's `iss_launch_report.md` | Linux CI, handoffs logged. **Run 1 (`4ffae9e`):** Scout failed after 63 turns and 30 minutes without reporting; the Writer wrote a correct report (Zarya, 20 November 1998, Proton) with no source URLs; the Reviewer timed out. **Run 2 (`1e7de38`):** Scout was stopped at 24 minutes and handed on a real source (the Wikipedia ISS article); the Writer wrote a correct report, then timed out before finishing, so it was lost; the Reviewer finished. In both runs, CLU's own chat answer to the same question (735 to 827 s) was **wrong** (Unity; 'DOS-1 on Columbia') | **Handoffs fixed; accuracy fails.** Fixes: `1e7de38`, then `1004b4f` (a stopped run keeps what it wrote, and the stop doesn't wait on a hung model call). **Run 3 (`22a0bff`):** all three finished, in 54 minutes. Scout was stopped at 24 minutes with one source (an excerpt not about the first module). The Writer finished a report citing a URL, but **named the wrong module** (Unity, 4 December 1998, rather than Zarya, 20 November 1998): with no first-module evidence from Scout, it used the model's own knowledge. The Reviewer found the right pages (the Zarya article, NASA's 4 December 1998 bulletin) but was stopped with sources, not a verdict. **Handoffs: pass. Accuracy: fail.** A 4B model on 2 CPU cores takes 1 to 3 minutes a turn, so a three-agent team runs about 90 minutes |
| 11 | Windows browser | CLU's opener | | 2.7 s | | | Windows CI: `msedge.exe` started with `https://www.youtube.com/` | **Pass (Windows CI)** |
| 12 | Foreground work during the memory pass | the compound-interest fast path | 3 s | 3 s | | chart file | Real model: run right after a conversation switch, while CLU's memory pass for the last one was running | **Pass** (no model needed). A model-needing request waits for the model's one slot |

## What was found and fixed in this round

- **The first request waited 52 s for the model to load.** That includes requests that need no model; the infographic's own work was 33 ms. Fast-path requests no longer wait (`5a6c5a6`).
- **Saturn's planet was missing twice in the model's specs.** Planet-and-moon scenes are now built from the data (`f4e31a5`).
- **The Roman Empire timeline had no interactive file**, because BC dates weren't read. They are now (`f4e31a5`). The re-run saved it with nine correct events, from Rome's founding in 753 BC to Septimius Severus in AD 193.
- **SearXNG stopped the wiki fallback** (`3220199`).
- **The Windows image install didn't recognise the release's file names** (`3373e92`).
- **Scout looped past its search limit without reporting.** A stalled research run now ends with the sources it really read as its result (`1e7de38`).
- **The Writer's finished report was lost at the 30-minute limit.** A stopped run now keeps what it wrote, and the stop doesn't wait on a hung model call (`1004b4f`).
- **Research answered from one off-topic page when the top sites failed.** It now reads the next best pages too (`09fb84d`).
- **The Windows unzip used Git's tar, which can't read zip files** (`cf404f3`).
- **TAESD's pinned size was wrong** (its hash was right). Corrected, and every pin is now checked against the real files (`22a0bff`).
- **Wrong chat answers about the first ISS module** (the 4B model on CI). Not fixed: this is model accuracy. CLU's sourced timeline and the Writer's report, both built from evidence, got it right.
- **The UI check failed on the first of a month,** because of its demo data (`56567dc`).

## Not done or not verified

- **The AI family's accuracy on a 4B model and 2 CPU cores:** the team now always hands on. But the Writer wrote from its own (wrong) knowledge when Scout's evidence didn't cover the question, and the Reviewer ran out of time before it could check the report.

- **Laptop:** nothing was run on it. This includes Vulkan on the Radeon 860M.
- **Five-second target:** met only where no model call is needed (tests 1, 2, 3, 5, 6 and 12). A model call on this 4-core CPU takes 60 to 140 s. Image generation's first preview came at 10.5 s at best.
- **JavaScript-rendered pages:** research doesn't render them (Crawl4AI was not adopted).
- **Image editing:** there is no img2img or inpainting through CLU yet.

## The installer

- **Release:** `clu-dev`, built from `22a0bff` by https://github.com/Ashtro10/Archivum-0x01/actions/runs/53118803295. Windows CI ran 34 installed-app checks, all passing.
- **File:** CLU-Setup.exe, 104,099,981 bytes.
- **SHA-256:** `643666705beb3006877084378b9223ba3f8d6460d843f6dba54e33e3c0b1a474`, checked by downloading the published file.
