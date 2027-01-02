# Acceptance 4: information intelligence, the AI family, self-evolution

**What each result is.** The brief's tests (Section 8), with what was actually run. Each result is marked as one of
these:

- **real-model, CI:** GitHub's Linux runner, the open web, Ollama with qwen3-vl:4b-instruct on 4 CPU cores and 15 GB.
- **real-model, container:** this development container, qwen3-4b on 4 CPU cores, with no web search engines
  reachable.
- **unit:** stand-in model or web, with real browsers and real files.
- **Windows CI:** GitHub's Windows runner, the installed app.

Nothing here was run on a physical laptop.

## Summary

| Test | What | Result | Kind |
| ---- | ---- | ------ | ---- |
| A | Imperium of Man dossier | Ran to completion, with faults found and fixed (below). **Re-run pending** | real-model, CI |
| B | AI 1950–2027 dossier | Ran to completion, with faults found and fixed (below). **Re-run pending** | real-model, CI |
| C | Mixed document folder | **Passed:** 7 formats, classification, search, duplicates, secrets, folder untouched. OCR: Windows CI | unit (real files) + Windows CI |
| D | Warden, with Scout → Warden → Reviewer | Built and unit-tested. **Live run pending** (`e2e/family-live.mjs`, the family part) | unit; real-model CI pending |
| E | "Build a new interactive control interface…", then changed | **Passed** with the real model | real-model, container |
| F | Hardware | Detection, backend order, free memory and the loaded model reported. CI resource sampling fixed (below) | unit + CI |
| G | Portability | Drive letters and a second folder on Windows CI (earlier milestone). **No second physical computer** | Windows CI only |

## Test A and B: the first live run (CI run 53231224367, commit `074513c`)

| | A: Imperium of Man | B: AI 1950–2027 |
|---|---|---|
| Reply | 0.5 s, with no model call | 0.5 s |
| First findings | **3 s** | **3 s** |
| Complete | 870 s | 851 s |
| Sources read | 9 of 18 candidates | 7 of 10 |
| Provenance on every item | yes | yes |
| Every quote in its source | yes | yes |
| Every citation a source that was read | yes | yes |
| Follow-up answered from the dossier | yes: Leman Russ, with the source, in 141 s | — |
| Continuity | Warhammer 40,000 | — |

**Faults the run showed, all fixed in `2526ef3`:**

1. **Off-topic sources.**
   - **A:** a real-world political book titled "Imperium" (Yockey, Carto) and Roman history. So the timeline ran
     "753 to 1969".
   - **B:** dictionary pages and a biology journal.
   - **Fix:**
     - the searches use the subject's core ("Imperium of Man"), and the universe for fiction;
     - a page must be about the subject, and must name its universe, or it's dropped and said;
     - dictionaries aren't read;
     - failed or off-topic pages are replaced from the next candidates.
2. **A false contradiction:** Abaddon's 2nd and 5th Black Crusades were read as one event with two dates. **Fix:** a
   claim is keyed by its object and ordinal as well.
3. **Few claims (B: 2) and no relationships (A: 0).**
   - **Fix:** more event verbs.
   - **Fix:** a model's relationship now stands on the real sentence that names both entities. It was too strict
     before (an exact quote); it is still never the model's words alone.
4. **Junk entities** (Human, Imperial, Roman, American). **Fix:** common words and demonyms are filtered.

**Not met:** B read 7 sources. The brief's earlier milestone asked for ten or more independent sources. The top-up
reading is meant to help. It's not verified until the re-run.

## Test C: the document folder (`test/folderimport.test.mjs`)

**The folder:** a real PDF, Word, Excel and PowerPoint file; Markdown notes holding a Wi-Fi password and an API key;
a text receipt and an exact copy of it; a PNG receipt; a hidden file, `node_modules`, an `.exe` and `desktop.ini`.

- **Imported and classified:**
  - the PDF as an invoice;
  - the Word file as a letter;
  - the receipt as a receipt;
  - the spreadsheet and the talk as "other". The spreadsheet was a "receipt" before the fix: one word was enough.
- **Search:** each file is found by what it says.
- **Secrets:** the password and the key aren't searchable, and the document records what was removed.
- **Duplicates and skipped files:** the exact copy was noticed. The hidden, system and program files were skipped.
- **The folder itself:** unchanged (every file's SHA-256 the same). A second import added nothing.
- **The PNG:** read with Windows' own OCR on Windows CI. Here, with no OCR engine, it was refused with a reason.
- **In the chat:** "Import the folder C:\…".

## Test D: the AI family

**What was built:**

- **Members in teams:** members can be team steps.
- **A new specialist:** the Archivist.
- **Limits:** each member's permission limits (web, files, commands) become tools turned off for its agents.
- **Responsibilities and record:** responsibilities appear in its brief, and it has a record (done, failed, time,
  last outcome). A team step is added to its record and memory.
- **Chains in the chat:** "Have Scout …, then Warden …, then Reviewer …" makes the team with no model call.

**Unit:** `team`, `family` and `family-e2e` tests.

**Live:** `e2e/family-live.mjs` does the following on the real web and model, with CI resource sampling:

1. creates Warden in the chat;
2. runs the chain;
3. prints each handoff, each agent's files, and Warden's memory and record;
4. restarts CLU and checks that Warden is still there.

**Result: pending.**

## Test E: self-evolution of an interface (real-model, container, `results/interface-live-container.json`)

The model was qwen3-4b on CPU. The whole run took 781 s.

1. **"Build a new interactive control interface for managing my AI family."**
   - Version 1's first attempt failed its browser check: `warden is not defined`, three page errors.
   - The repair passed. It took 405 s and 2 tries.
   - It calls `family.list`, `dossier.list` and `family.assign`.
2. **It assigns tasks, so it waited for approval.**
   - Before approval, a `family.pause` through the bridge was **refused**.
   - After the owner's approval, `family.list` returned Warden, and `family.pause` **really paused Warden**.
   - The page is served with its CSP and the bridge, 6.9 KB.
3. **"Change the interactive control interface so that each member also shows how many tasks it has done."**
   - Version 2 passed its checks first time, in 369 s, and was switched on. Version 1 was kept.
4. **The owner's rollback:** active v2 → v1.
5. **Broken pages never switched on** (unit, with a real browser): a syntax error, a network call, and reaching
   outside its frame. Each was repaired twice, then refused. A file changed after its check is never shown.

## Test F: hardware and resources

- **"What hardware does this computer have?"** It now also reports:
  - free memory and CLU's own use;
  - the models Ollama has loaded, with GPU or CPU memory;
  - the background agents.
- **CI sampling fixed.** The sampler loop inherited `-e`/`pipefail` and stopped, so the first run recorded no
  maxima. It now records, and prints the count and the last samples.
- **Measured on CI:** the runner has 4 cores and 15.3 GB.

## Test G: portability

- **Tested on Windows CI (earlier milestone):** the portable ZIP started from another folder and another drive
  letter, with data kept on the "drive".
- **Not tested:** a second physical Windows computer, a physical external SSD, a computer without a GPU, and a
  restricted account. Portability is **not** claimed.

## Completed, incomplete, unverified

- **Completed and verified:**
  - dossier engine: mechanics on the live web;
  - the report in a browser;
  - interface self-evolution: real model, approval, rollback, broken pages never active;
  - folder import: real files;
  - family permissions, record and teams: unit.
- **Completed, live verification pending:** dossier quality after the fixes (A and B re-run); Test D on CI.
- **Incomplete:**
  - maps and faction comparison in the dossier report. The Primarch network is the entity network, not a
    dedicated view;
  - the model choosing a continuity by itself;
  - CLU changing its own application code, installed end to end;
  - a per-member model;
  - resource-based scheduling beyond the single local-model slot.
- **Unverified on hardware:** everything on an AMD iGPU (Vulkan, DirectML), physical portability, and OCR on the
  user's own PC.
