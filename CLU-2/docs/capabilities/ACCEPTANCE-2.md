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
| 8 | Local image generation | stable-diffusion.cpp, CPU, LCM-LoRA + TAESD | preview at 31.5 s (768×512, Ollama running beside it); 10.5 s at 512×512 when it ran alone | 124 s (768×512); 40.2 s (512×512 alone) | 2.2 GB | `Pictures/CLU/picture-….png` | Seen: a red alien landscape under a glowing sky | **Pass on this CPU.** **Windows CI: the install failed** on a release file name (fixed in `3373e92`, being re-run). **Radeon 860M with Vulkan: not tested** |
| 9 | Real web research | CLU's research plus a real SearXNG (Linux CI) | | about 2 s a query | | | Linux CI: SearXNG added 10 results to every query. Facts found: 18/20 with it, 19/20 without, because it stopped the wiki fallback; fixed in `3220199` | **Works; regression fixed; re-run pending** |
| 10 | Scout, Writer, Reviewer | Real Ollama (qwen3-vl 4B) and sidecar on the open web (Linux CI, `4ffae9e`) | | 90 min for the team | | `Writer/files/iss_launch_report.md` | Linux CI, handoffs logged: Scout failed after 63 turns and 30 minutes without reporting. Writer: **correct** report (Zarya, 20 November 1998, Proton, then Unity on STS-88) but **no source URLs**. Reviewer timed out. CLU's own chat answer after 827 s was **wrong** (named Unity, 9 December 1998) | **Fail.** Fixed in `1e7de38`: a looping researcher is stopped and hands on its real sources. Re-run pending |
| 11 | Windows browser | CLU's opener | | 2.7 s | | | Windows CI: `msedge.exe` started with `https://www.youtube.com/` | **Pass (Windows CI)** |
| 12 | Foreground work during the memory pass | the compound-interest fast path | 3 s | 3 s | | chart file | Real model: run right after a conversation switch, while CLU's memory pass for the last one was running | **Pass** (no model needed). A model-needing request waits for the model's one slot |

## What was found and fixed in this round

- **The first request waited 52 s for the model to load.** That includes requests that need no model; the infographic's own work was 33 ms. Fast-path requests no longer wait (`5a6c5a6`).
- **Saturn's planet was missing twice in the model's specs.** Planet-and-moon scenes are now built from the data (`f4e31a5`).
- **The Roman Empire timeline had no interactive file**, because BC dates weren't read. They are now (`f4e31a5`). The re-run saved it with nine correct events, from Rome's founding in 753 BC to Septimius Severus in AD 193.
- **SearXNG stopped the wiki fallback** (`3220199`).
- **The Windows image install didn't recognise the release's file names** (`3373e92`).
- **Scout looped past its search limit without reporting.** A stalled research run now ends with the sources it really read as its result (`1e7de38`).
- **The UI check failed on the first of a month,** because of its demo data (`56567dc`).

## Not done or not verified

- **Laptop:** nothing was run on it. This includes Vulkan on the Radeon 860M.
- **Five-second target:** met only where no model call is needed (tests 1, 2, 3, 5, 6 and 12). A model call on this 4-core CPU takes 60 to 140 s. Image generation's first preview came at 10.5 s at best.
- **JavaScript-rendered pages:** research doesn't render them (Crawl4AI was not adopted).
- **Image editing:** there is no img2img or inpainting through CLU yet.
