# Third-party notices

CLU 2 is licensed under [AGPL-3.0](LICENSE) (provenance: `UPSTREAM.md`). It builds on the components
below, each under its own license.

| Component | How it's used | License |
| --------- | ------------- | ------- |
| [Tauri](https://tauri.app) 2 (`tauri`, `tauri-build`) and plugins `tauri-plugin-single-instance`, `tauri-plugin-updater` | desktop shell, see `showcase/tauri/src-tauri/Cargo.toml` | MIT OR Apache-2.0 |
| [Node.js](https://nodejs.org) v24.22.2 | bundled runtime for the sidecar (version in `showcase/tauri/sidecar/fetch-node.sh`) | MIT |
| [@kenkaiiii/gg-agent](https://github.com/KenKaiii/gg-framework), gg-ai, gg-core 5.95.0 | agent framework in the sidecar | AGPL-3.0-only |
| [zod](https://zod.dev) 4.6.7 | schema validation in the sidecar | MIT |
| [@anthropic-ai/claude-agent-sdk](https://www.npmjs.com/package/@anthropic-ai/claude-agent-sdk) 0.3.318 | Claude sign-in support in the sidecar | Proprietary: "© Anthropic PBC. All rights reserved. Use is subject to the Legal Agreements outlined here: https://code.claude.com/docs/en/legal-and-compliance." (not open source) |
| Claude Code | downloaded at sign-in with Claude, not bundled | Anthropic's terms |
| [Oxanium](https://github.com/sevmeyer/oxanium), [Exo 2](https://github.com/googlefonts/Exo-2.0), [Martian Mono](https://github.com/evilmartians/mono) and [Readex Pro](https://github.com/ThomasJockin/readexpro) (its Arabic letters, for replies in Arabic) fonts | text in the app | SIL Open Font License 1.1, texts in `showcase/onboarding/fonts/` |
| [Natural Earth](https://www.naturalearthdata.com) 1:110m countries | country outlines for map cards (`showcase/roamies/world.js`) and their names (`showcase/tauri/sidecar/countries.mjs`) | Public domain |
| [NVIDIA Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3), [ONNX export by istupakov](https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx) | Windows speech model, downloaded at setup, not bundled | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Microsoft Visual C++ runtime (`msvcp140.dll`, `msvcp140_1.dll`, `vcruntime140.dll`, `vcruntime140_1.dll`) | installed beside the Windows helpers, which need it | Microsoft Visual Studio redistributable code terms |
| [parakeet-rs](https://github.com/altunenes/parakeet-rs) 0.4.3 | runs the speech model in the Windows voice helper | MIT OR Apache-2.0 |
| [ONNX Runtime](https://onnxruntime.ai) 1.31.0, Microsoft's build (`onnxruntime.dll`, `libonnxruntime.so`, from the `Microsoft.ML.OnnxRuntime` NuGet package; version in `showcase/tauri/fetch-onnxruntime.sh`) | bundled on Windows and Linux; the voice helper loads it to run the speech model | MIT, © Microsoft Corporation |
| [Supertonic 3](https://huggingface.co/supertone-oss-archive/supertonic-3) model, revision `aafc6e32416a594460b32413efc49d7fe4ce6d46`, © 2026 Supertone Inc. | CLU 2's voice; downloaded on first use from Hugging Face, not bundled (see `VOICE.md`) | BigScience OpenRAIL-M, with use restrictions (Attachment A); its `LICENSE` is downloaded with it |
| [Supertonic](https://github.com/supertone-oss-archive/supertonic) example code, © 2025 Supertone Inc. | ported as `showcase/tauri/sidecar/supertonic/engine.mjs` | MIT, `showcase/tauri/sidecar/supertonic/LICENSE-supertonic-code-MIT.txt` |
| [onnxruntime-node](https://www.npmjs.com/package/onnxruntime-node) 1.31.1 (with onnxruntime-common) | runs Supertonic 3 on the CPU; shipped beside the sidecar | MIT, © Microsoft Corporation |
| [Free Claude Code](https://github.com/Alishahryar1/free-claude-code) 6.19.65 (commit `63490e5`) and its Python dependencies, pinned by its `uv.lock` | CLU 2's AI proxy, bundled on Windows in `fcc/` with its license (`fcc/FCC-LICENSE.txt`); see `showcase/tauri/fetch-fcc.sh` | AGPL-3.0-only (dependencies: their own licenses; `fcc/python/Lib/site-packages/*.dist-info`) |
| [CPython](https://www.python.org) 3.14.10, [python-build-standalone](https://github.com/astral-sh/python-build-standalone) build fetched by uv | runtime for the bundled Free Claude Code | PSF License (and the licenses of its bundled libraries, in `fcc/python`) |

## Full dependency list

These are the main components. To see every dependency, including indirect ones:

```bash
cd showcase/tauri/sidecar && npm ls --all
cd showcase/tauri/src-tauri && cargo tree
cd showcase/tauri/src-tauri/voice-win && cargo tree
```
