# Building CLU 2

CLU 2 is a fork of Roamies v0.1.54 (see `UPSTREAM.md`). It builds the same way as Roamies, plus one extra step,
`fetch-fcc.sh`, which `build.sh` runs for you: it bundles the Free Claude Code (FCC) proxy, the AI backend.

## Windows installer (`CLU-2-Setup.exe`)

### On GitHub Actions (how the published installer is made)

`.github/workflows/clu2-windows.yml` (at the repository root) runs on every push that touches `CLU-2/`, and can be
run by hand (Actions → "CLU 2 Windows installer" → Run workflow). On `windows-latest` it:

1. installs the sidecar's dependencies and runs its tests (`npm test`);
2. builds the release (`./build.sh release --target x86_64-pc-windows-msvc`, NSIS bundle only);
3. copies the installer to `CLU-2-Setup.exe` and writes `CLU-2-Setup.exe.sha256`;
4. uploads both as the **CLU-2-Setup** artifact (on the run's page, under Artifacts);
5. installs the installer silently and smoke-tests it (each check prints `RESULT <name>: PASS|FAIL`);
6. runs the Rust unit tests of the app shell.

The SHA-256 is also shown as an annotation on the run's summary page.

### On your own Windows PC

Needs: Windows 10 or 11 (x64), [Git for Windows](https://git-scm.com/download/win) (for Git Bash), Node.js 22+,
Rust (stable, MSVC toolchain, with the Visual Studio C++ build tools), the Tauri CLI, and uv 0.13.7 or newer.

```bash
# in Git Bash
cargo install tauri-cli --version "^2" --locked
python -m pip install "uv>=0.13.7"          # or: winget install astral-sh.uv

cd CLU-2/showcase/tauri/sidecar && npm ci && npm test
cd .. && TAURI_BUNDLES=nsis ./build.sh release --target x86_64-pc-windows-msvc
cp "src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/CLU 2_0.1.54_x64-setup.exe" CLU-2-Setup.exe
sha256sum CLU-2-Setup.exe
```

`build.sh` also fetches, as Roamies does: the Node.js runtime (`sidecar/fetch-node.sh`), ONNX Runtime
(`fetch-onnxruntime.sh`), and it copies the Visual C++ runtime DLLs from `C:\Windows\System32`.

### What `fetch-fcc.sh` does

- Downloads CPython **3.14.10** (the exact version FCC requires) as a relocatable python-build-standalone build, using uv.
- Clones FCC at the pinned commit `63490e5` (v6.19.65), exports its `uv.lock` and installs exactly those dependency
  versions into that Python, then FCC itself.
- Checks that it imports and reports its version, and puts it in `src-tauri/fcc/` (git-ignored), which Tauri bundles
  as the `fcc/` resource. Re-running is a no-op until the pinned version changes.

To move to a newer FCC, change `FCC_COMMIT` and `FCC_VERSION` in `fetch-fcc.sh` (and the version check in the workflow).

## Development

```bash
cd CLU-2/showcase/tauri/sidecar && npm ci && npm test   # sidecar tests
cd .. && ./build.sh dev                                   # debug build of the app for this OS
cd src-tauri && cargo test --locked                       # Rust tests (after build.sh, which makes dist/ and fcc/)
```

## Where CLU 2 keeps things

| What | Where |
| --- | --- |
| App files (per-user install) | `%LOCALAPPDATA%\CLU 2\` (`clu-2.exe`, helpers, `sidecar\`, `fcc\`) |
| Settings, memory, chats, reminders, logs | `%USERPROFILE%\CLU 2\Data\` (kept when uninstalling) |
| Agents and skills | `%USERPROFILE%\CLU 2\Agents\`, `%USERPROFILE%\CLU 2\Skills\` |
| Sign-ins and keys (Claude, ChatGPT, API keys, unchanged from Roamies) | `%USERPROFILE%\.gg\auth.json` (shared with GG Coder, as in Roamies) |
| Free Claude Code's settings and provider keys | `%USERPROFILE%\.fcc\` (FCC's own folder; set in its Admin page) |
| App and proxy logs | `%USERPROFILE%\CLU 2\Data\logs\` (`fcc.log` is the proxy's output) |

## First run: connecting a provider

CLU 2 starts FCC itself and connects to it; FCC's Claude shortcut model (`claude-sonnet-5-5`) is picked as the
model. FCC still needs one provider to route to:

1. Open the panel → **Model** → **Accounts** → **Free Claude Code** → **Admin** (or browse to
   `http://127.0.0.1:8082/admin`).
2. Under **Providers**, add a key for a provider you choose, then pick its model as `MODEL` and click **Apply**.
3. Pick a model that accepts **images** and **tool calls**: CLU 2 sends screenshots and uses tools on every turn.

Whether a provider is free, and its limits, are set by that provider and change over time; check its own terms.
FCC's README says the same ("Free-tier availability and limits are controlled by each provider and may change").
