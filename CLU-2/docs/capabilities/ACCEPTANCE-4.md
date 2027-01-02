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
| A | Imperium of Man dossier | **Passed its checks on the second run**, after fixes. Weaknesses remain (below) | real-model, CI |
| B | AI 1950–2027 dossier | **Passed its checks on the second run**: 14 sources. One off-topic search fixed after it | real-model, CI |
| C | Mixed document folder | **Passed:** 7 formats, classification, search, duplicates, secrets, folder untouched. OCR: Windows CI | unit (real files) + Windows CI |
| D | Warden, with Scout → Warden → Reviewer | **Not passed.** The handoffs were real, but every step hit the 24-minute agent limit on CI's 4 CPU cores. Warden's "record" was CLU's fallback copy of Scout's source | real-model, CI |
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

## Test A and B: the second live run (CI run 53236062809, commit `ad3ac5c`)

| | A: first run | A: second | B: first run | B: second |
|---|---|---|---|---|
| Sources read | 9 of 18 | 9 of 30 | 7 of 10 | **14 of 36** |
| Relationships | 0 | **41** | 5 | **104** |
| Claims | 10 | 6 | 2 | **13** |
| Timeline events | 11 | 7 | 13 | **31** (1950–2026) |
| False contradictions | 1 | **0** | 0 | 0 |
| First findings | 3 s | 3 s | 3 s | 3 s |
| Complete | 870 s | 662 s | 851 s | 993 s |
| Follow-up | 141 s | 88 s | — | 53 s |

**Provenance, real quotes and read citations:** all yes, both runs.

**A's sources are now all about the fiction:**

- Wikipedia;
- the Warhammer 40k Fandom wiki;
- Wargamer;
- Hammerlore;
- Warhammer Guild.

**A's main entities:** the Imperium, the Emperor of Mankind, Primarch Roboute Guilliman, the Great Crusade, the Horus
Heresy, Terra. **Sample relationships:** "Emperor of Mankind founded Imperium of Man", "Roboute Guilliman leads
Senatorum Imperialis". Each stands on a sentence of source s3.

**B:**

- **Sources** include PubMed Central, Stanford, the BBC, NPR and IBM.
- **Main entities:** John McCarthy, Marvin Minsky, the MIT AI Lab, Alan Turing, the Dartmouth Conference, Shakey the
  Robot.

**Still weak, said plainly:**

- **B's "disputed claims" search** brought in legal arbitration pages ("JAMS Artificial Intelligence Dispute Rules").
  It is now "controversies and debates" (`4620a9d`) and hasn't been re-run since.
- **Lexicanum, the main canon reference wiki, couldn't be read** (three pages). So A stands on Fandom, Wikipedia and
  fan sites. Its claims are all "unverified": there are no two reliable sites, and no official Games Workshop page was
  read.
- **A's timeline has few in-universe dates** (7 events), and its summary's year range shows only the real-world
  dates of publication.
- **No second verified claim on either run.** Verification needs two independent reliable sites to agree.

**Resources during the second run** (4 cores, 15.6 GB, Linux CI):

- **The sidecar:** at most 263 MB.
- **Load:** at most 4.24.
- **Ollama:** the sampler didn't count its model runner (fixed in `4620a9d`), so its memory isn't known for this run.

## Test A and B: the third live run (CI run 53251763885, commit `3724ffb`)

| | A: third | B: third |
|---|---|---|
| Sources read | **11** of 30 | 14 of 41 |
| Relationships | 8 | 28 |
| Claims | 3 | 11 |
| Timeline events | 4 | 24 |
| First findings | 4 s | 4 s |
| Complete | 779 s | 1872 s |
| Follow-up | 282 s | 217 s |

**Both passed the driver's checks:** every item has provenance, every quote is in its source, every citation was
read. The driver now exits 1 when any of these fails.

**B had no legal pages this time.**

**Seen, and fixed after the run (`de1c0ae`):** a Forbes list of AI companies ("CEO: DARIO AMODEI … FOUNDED: 2021")
became one subject, "CEO", "founded" in four years. That was a false contradiction, and "CEO", "PMC" and "Sec" were
kept as entities. List records are no longer events, and role words are no entities.

**Seen, not fixed:**

- The model's yield varies a lot from run to run. A had 41 relationships on the second run and 8 on the third.
- One extraction in B timed out (600 s).
- The follow-up questions took 3–5 minutes while the model was busy.

**Resources, third run:** Ollama at most 13.3 GB, the sidecar 315 MB, the load 4.99 (4 cores, 15.6 GB).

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

**First live run** (CI run 53236062809):

- **What worked:**
  - Warden was created in the chat in 0.3 s, as a "maker", and listed after a restart;
  - the chain was read as three steps (scout, warden, reviewer) with no model call.
- **What failed:** the first step didn't start. The test's settings left "Allow File Edits & Commands" off, which
  agents need, and CLU refused, rightly. The driver then waited 150 minutes and exited 0.
- **The fix** (`3724ffb`):
  - the setting is on;
  - the driver stops waiting when the team can't start;
  - it exits 1 when the work wasn't done;
  - CLU's refusal now speaks to the user.
- **Result: re-run pending.**

**Second live run** (CI run 53251763885, commit `3724ffb`):

- **Warden created:** in 0.3 s. It reads "Warden … who organises research evidence", and was still listed after a
  restart.
- **The chain:** read in 0.3 s, with no model call. Three real agents ran on qwen3-vl:4b-instruct, each handed the
  one before's result:
  - **Scout:** 10 turns, 80,476 tokens read.
  - **Warden:** 7 turns, 35,388 tokens. Scout's sources were in its inputs.
  - **Reviewer:** 10 turns, 88,403 tokens.
  - **The whole team:** 72 minutes.
- **Warden's memory and record** have the run.
- **But every step stopped at the agents' 24-minute limit.** What each passed on was CLU's fallback for a run stopped
  for time, the sources its searches really returned. Scout found one: Wikipedia's ISS page, "The first ISS module
  was launched in 1998 atop a Proton rocket". Warden didn't write an organised record, and the Reviewer didn't check
  one.
- **The driver wrongly passed it:** it counted the fallback file as Warden's record.
- **Fixed after the run:**
  - the driver doesn't count fallback files, and fails when a step was stopped for time;
  - `team.mjs` now says a step stopped for time was cut short, and the team is "partly done", not "done".
- **Resources:** Ollama peaked at 13.9 GB, the sidecar at 180 MB, the load at 2.52 (4 cores, 15.6 GB).
- **What this means:** the family's mechanics work end to end on a real model. Getting the work done needs more
  speed than a 4B model on 4 CI cores gives within the agent limit. On the target laptop, with the Radeon 860M
  through Vulkan, it should be faster, but that is **not measured**.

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
- **Completed, live verification pending:** dossier quality after the list-record fix; Test D with the strict driver.
- **Not passed:** Test D's work. On CI's CPU, agents run out of time before the work is done.
- **Incomplete:**
  - maps and faction comparison in the dossier report. The Primarch network is the entity network, not a
    dedicated view;
  - the model choosing a continuity by itself;
  - CLU changing its own application code, installed end to end;
  - a per-member model;
  - resource-based scheduling beyond the single local-model slot.
- **Unverified on hardware:** everything on an AMD iGPU (Vulkan, DirectML), physical portability, and OCR on the
  user's own PC.
