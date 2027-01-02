# Engine decisions

What CLU uses for each capability, and why. The guiding rules:

- **Reuse first.** CLU's own systems are reused before anything new is added.
- **Small additions.** Nothing heavy is added where a small library does the job.
- **Local and lightweight.** No mandatory cloud service. Nothing large runs all the time.

**Licences:** those marked "checked" were read from the project's own LICENSE file in a shallow clone (earlier rounds,
`docs/capabilities/ENGINES.md`). The others are as the projects publish them, and weren't re-fetched this round.

## Intelligence compilation (this milestone)

| Project | What it is | Licence | Decision |
| ------- | ---------- | ------- | -------- |
| Crawl4AI | Crawler and extractor; Python and Playwright | Apache-2.0 | **Not bundled.** CLU reads pages with its own fetch tool; with the computer's own Edge or Chrome, headless, for pages that need JavaScript (`render.mjs`); and with the Wikimedia API. A Python and browser stack in every install isn't justified |
| Browser Use | An LLM drives a browser; Python | MIT | **Not bundled.** It needs a capable model to act in a browser; CLU's computer control and headless rendering cover reading. It could be added as an optional tool later |
| SearXNG | Metasearch service | AGPL-3.0 (checked) | **Supported as an optional local service** (`searxngUrl`), used by research and dossiers. Not bundled, because of its licence and because it's a server |
| OpenHands | Software-development agent platform | MIT (core) | **Reference only.** CLU's Project Evolve already has the pieces it needs: plan, write, sandbox, test, version, roll back. OpenHands needs Docker, which the brief rules out as mandatory |
| Paperless-ngx | Document management server; Django, OCR, workers | GPL-3.0 | **Ideas implemented natively** (`docmeta.mjs`): classification, correspondents, tags, dates, OCR on import, corrections that teach |
| Karakeep | Bookmark and archive server | AGPL-3.0 | **Not used.** CLU's documents, dossiers and page cache cover keeping what was read |
| Langflow | Visual LLM workflow builder; Python server | MIT | **Not used.** CLU's teams, family and Evolve are its workflow layer, without a second server |
| Dify | LLM application platform; server with databases | Dify Open Source License (Apache-2.0 with conditions) | **Not used.** Too heavy, and it would duplicate CLU's orchestration |

The dossier engine itself (`dossier.mjs`) is CLU's own code. It reuses:

- research's search, ranking and page reading;
- the reference wikis and SearXNG;
- `sourceclass.mjs` for authority and canon;
- the documents archive;
- Vega and vis-timeline for the report.

## Self-evolution

- **Tools:** Project Evolve's pipeline (gap, plan, forge, sandbox, registry), with the fixes from real runs
  (`ACCEPTANCE-3.md`).
- **Interfaces** (`evolve-interface.mjs`):
  - **Format:** one HTML file.
  - **Checks:** run in the computer's own browser through `playwright-core` (Apache-2.0, about 14 MB of JavaScript;
    it downloads no browser).
  - **Isolation:** a sandboxed frame with a Content Security Policy (CSP) allowing no network, and a bridge with an
    allowlist of actions. The chosen design, rather than a second app window or a local server.

## Local inference and hardware

| Engine | Licence | Use in CLU |
| ------ | ------- | ---------- |
| Ollama (llama.cpp inside) | MIT | The local model server the user installs. CLU connects to it; it chooses its own backend |
| llama.cpp directly | MIT | **Not bundled yet.** It would make the model portable on the drive; measured backends would be needed first |
| stable-diffusion.cpp | MIT (checked) | Pictures. CPU, Vulkan and CUDA builds; the installer picks by instruction set and GPU (`hardware.mjs`) |
| ONNX Runtime | MIT | Bundled for the voice. The detector reports its providers (CPU; DirectML where the build has it) |
| DirectML | MIT (the repository) | Reported when ONNX Runtime lists it. Nothing runs on it yet |
| Vulkan | — | Detected. stable-diffusion.cpp's Vulkan build is chosen when there's a Vulkan GPU. **Untested on an AMD iGPU** |
| CUDA | — | Never required. Chosen only with an NVIDIA GPU |

**Measured first:** a build's benchmark on this computer ranks it before the rest. Without one, the order comes from
what was detected, and it's marked "not measured here".
