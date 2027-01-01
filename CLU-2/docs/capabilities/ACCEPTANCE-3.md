# CLU milestone: portable, family, canon, calculation, hardware, effects, web, documents (2027-01-01)

**Evidence categories, kept apart:**

- **Container:** this Linux machine (4 vCPUs, 15 GB, no GPU).
- **Real model:** Ollama 0.40.26 serving Qwen3 4B Q4_K_M on that CPU, driven through CLU's real sidecar.
- **Windows CI:** GitHub's Windows runner (no GPU). Either the test suite, or the installed app's smoke test.
- **Simulated:** inputs stand in for something not available here, such as Windows PowerShell output.
- **Laptop:** the owner's HP EliteBook. **Nothing here was run on it.**

## Phase 0: audit

- **Project Evolve already had** gap detection, planning, code and test generation with repair, an OS-enforced
  sandbox (Linux namespaces; Windows AppContainer and Job Object), versioned activation with integrity locks,
  isolated core patches, and learning.
- **Warden:** no earlier request for it exists in this project's history. Its look and role are left to the owner.
- **Visual references:** the owner's monochrome dithered portraits arrived mid-task. The owner then asked for neon
  blue, "Tron Legacy"-like. An original neon-blue look was made; no film assets.

## Results

| Priority | What was built | Evidence | Result |
| -------- | -------------- | -------- | ------ |
| 1 Self-evolution | Rollback of a first version. Repairs that question the test. Real failure cases. Explicit requests built. CLU's own refusal probe | **Real model**, cycle 7: the full cycle in 12.75 min | **Pass** for a tool. Family members, interfaces and source changes through Evolve: not shown |
| 2 AI family | `family.mjs`: persistent members (identity, rules, relationships, memory, notes, queue, kind of work, tools off), tasks through CLU's agent manager and shared scheduler, handoffs, pause, retire, versions. The Family page. Bodies in 7 styles and 5 shapes with 4 states. Chat phrases and a `family` tool | Container: unit tests; the **real sidecar** creates Warden from a chat message in ~0.1 s with no model call, and Warden is still there after a restart; UI check draws every style and state. **Windows CI:** family and family-e2e tests passed | **Pass.** A member's task on the real model: not yet run |
| 3 Intelligence compilation | Not built this round | | **Not done** |
| 4 Canon | `sourceclass.mjs`: 9 authority levels; profiles for Warhammer 40,000, Star Wars (Canon or Legends), Tolkien, Marvel, DC; continuity chosen in chat; research ends with each source's authority and the canon rules; claim status | Container tests. **Windows CI:** passed | **Pass (deterministic part).** The real model labelling claims: not tested |
| 4 Portable | `portable.rs`: `portable.flag` puts all of CLU's state on the drive, with the host's home kept for the user's files. A CI package run from its folder, under another drive letter, and moved, with a host-unchanged check; published beside the installer | **Windows CI, the real package:** the shell saw the flag; started from its folder, then as `P:\` (subst), then moved to another folder, with the same data and marker each time (3 starts); **nothing of CLU's changed on the host**; the WebView2 profile on the drive | **Pass on Windows CI.** Not yet: a second physical PC, a real external SSD, a restricted account, CLU's own encryption |
| 5 Web | `render.mjs`: JavaScript pages rendered by the computer's own Edge or Chrome (headless, throwaway profile, guarded, closed after). A second round of page reading when the top sites fail | Container: a local server read by a real headless Chromium (static, JS-built in 1.15 s, table, redirect, failing site, blocked URL). Linux CI live web: 17–19 of 20 facts found | **Pass**, except PDFs, OCR and pagination in research |
| 6 Hardware | `hardware.mjs`: instruction sets from the OS, GPUs and dedicated memory from the driver, Vulkan, DirectX 12 runtime, ONNX providers, NPU presence, storage; measured-first backend choice; the CPU build by instruction set | Container: real detection (15 ms). Windows **simulated** for three laptops. **Windows CI:** hardware tests passed | **Pass (simulated for Windows).** Not yet run on a real laptop |
| 7 Calculation | `calc.mjs`: exact fractions and integers, 64 digits, units, matrices, statistics, derivatives, integration, ODEs, minimisation; a fast path with no model call; a `calculate` tool | Against Python `decimal`, `fractions` and `statistics` and closed forms. **Windows CI:** passed | **Pass** |
| 8 Documents | `docmeta.mjs`: secrets removed before indexing, category, dates, totals, correspondent, corrections that teach, Excel, PowerPoint, OCR (Windows OCR or Tesseract), near-duplicates | Container tests. OCR **simulated** (no engine here) | **Pass (OCR simulated)** |
| 9 Effects | `effects.mjs`: neon, dither, diffusion, halftone, pointillist, pixel art, ASCII, glitch | Container: real pictures, 14–404 ms. **Windows CI:** 10–58 ms, ASCII 5.5 s on first use (font scan) | **Pass** |

## Self-evolution cycles (real model, the real sidecar)

| Cycle | Request | What happened | Result |
| ----- | ------- | ------------- | ------ |
| 1 | A tool that counts vowels | Planned in 2 min. 4 versions: the **code was right**, but the model's own test expected 10 vowels in "Hello, how are you today?" (there are 9) and an error for empty text. Every repair rewrote the correct code | **Refused, correctly** (nothing failing its tests is switched on). Fix: repairs now say the check may be wrong (`264abcc`) |
| 2 | Same | Counting fixed; the plan's "failure case" was "12345", which has a right answer (0), so no correct code could pass it | **Refused, correctly.** Fix: real failure cases (`152e226`) |
| 3 | Same | The model miscounted its expected value again | **Refused, correctly.** A 4B model on CPU can't reliably write tests for counting tasks |
| 4 | A temperature converter | Evolve's gap check found CLU **already has this** (the new `calculate` tool) | **Duplicate refused, correctly** |
| 5 | A palindrome checker | The gap check answered "nothing needed": the model thought it could do it itself | **Nothing built**, though asked for plainly. Fix: an explicit "make yourself a tool" is built anyway (`61ccae2`) |
| 6 | Same | Planned. The model's "failure" tests used a non-palindrome, which has a right answer (false) | **Refused.** Fix: CLU's own probe, where the skill is called with no parameters and the network down and must refuse, replaces the model's failure test (`3f1ac08`) |
| 7 | Same | **Planned in 94 s. Written, all tests and CLU's probe passed on the first version, switched on after 131 s in total.** In a fresh conversation the model called `is_palindrome` itself with `{"text": "A man, a plan, a canal: Panama"}`: `true`, 65 ms, and it answered from that. The owner's rollback switched it off; the journal says "activated → rolled-back". Asked again, the model no longer called it | **Pass: create, test, activate, use, roll back, 12.75 min in all** |

**What the real runs showed:** Evolve never switched on code that failed its tests. Its refusals were right, but four
were caused by weaknesses in the model's tests, not its code. Each was fixed in CLU's own checks, with no weakening:
every normal test must still pass, and refusing bad input is now checked by CLU itself.

**Not shown yet:** CLU building a family member, an interface, a scheduled tool, or a change to its own source
through Evolve. Family members are created directly (Phase 2), and source changes go through the existing isolated
worktree path (`evolve-improve.mjs`), not run with a real model this round.

## Problems found on Windows CI, and fixed

- **The installed app's sidecar didn't start:** "Could not load the sharp module using the win32-x64 runtime". The
  bundle had inlined `sharp` without its native binary. It's now shipped with its Windows binary and loaded only when
  an effect is used (`5fa4538`). The portable package's first failure had the same cause.
- **`mathjs` and `koffi`:** `mathjs` is now shipped for the calculation worker. `koffi` was replaced by PowerShell
  for the CPU check.
- **The ASCII effect:** its picture took 5.5 s, then 15.6 s, while Windows fonts were scanned. It's now drawn from
  built-in glyphs (`889ec3c`).
- **The portable test:** used a path form invalid on Windows (`7912110`).

## The two Windows distributions

Built from `889ec3c` by https://github.com/Ashtro10/Archivum-0x01/actions/runs/53157534391. All 40 installed-app and
portable checks passed. The real image install and picture: first preview 20.5 s, finished 78.1 s (CPU, 4 cores).
Both files were downloaded from the release and their SHA-256 checked. This report's own commit rebuilds the release
once, and the release notes always give the current commit and checksums.
