# Subsystem 6a: health and backups

Ported from the original CLU (branch `claude/clu-android-ai-build-5cspi2`):

- `core/.../memory/MemoryHealth.kt`: the integrity check and repair.
- `desktop/.../DatabaseBackup.kt`: verified backups and restore.

The original kept everything in one SQLite database. CLU keeps JSON files, per your storage decision, so the same ideas were mapped onto those files.

## What it does now (General → Health and backups)

### Health check (`health.mjs`)
Runs once a day, or with **Check now**. It reads the files as they are on disk, not CLU's live copies, and looks for:

| Problem | Repairable? |
|---|---|
| A store that can't be read; damaged copies CLU set aside earlier | No |
| Memories or commitments sharing an id; memories with no text | No |
| Earlier versions of memories that no longer exist | Yes: removed |
| Diary entries linked to a forgotten memory | Yes: the link is cleared, the entry stays |
| Expired working notes | Yes: cleared |
| Imported documents whose stored copy is gone | No (their text is still searchable) |
| Stored document copies with no document | Yes: **moved aside** to `Backups/orphans-…`, not deleted |
| A changed activity record (hash chain) | No |

As in the original:
- **Repair only ever fixes derived data and broken links. It never changes or removes a record.**
- Repairs go through the live stores, so what CLU holds in memory stays right. The check then runs again.

### Backups (`backup.mjs`)
- **What a backup holds:** the stores, the activity record, conversations, companion transcripts and imported documents. It is written to `Data/Backups/clu-<time>-<kind>/`.
- **Verified before it counts.** It is written under a `.part` name and renamed only once every JSON file in it parses and the activity record's chain checks out. An interrupted or damaged backup is never left looking valid.
- **Left out:** logs, the downloadable hand-tracking pack, leftover temporary files, and anything a link points to outside the folder.
- **When:** a daily backup (the newest 7 kept), plus **Back up now**. Yours and the before-restore ones are kept separately.
- **Protected:** backups live inside CLU's data folder, which CLU's own tools can't write.

### Restore
- **Restore** on any backup asks for a confirm and then waits for CLU's next start, as in the original, because swapping data under a running process isn't safe.
- At that start, before any setting or store is read, CLU:
  1. checks the backup again;
  2. **backs up what you have now** (a "before restore" backup);
  3. only then puts the backup's files in place.
- **Nothing is lost.** A damaged or unknown backup is refused. A waiting restore can be cancelled.

## Deviations from the original
- **JSON files instead of SQLite.** "Integrity" here means each file parses and the links between files hold. SQLite's own page-level check has no equivalent.
- **The original's re-index job** isn't needed: CLU builds its search index from the records each time.
- **Cleanup on restore:** the original's restore was a separate command-line step with CLU stopped. Here it is staged from the panel and applied on the next start. The effect is the same: the current data is set aside first.

## Tests
- **Unit tests, `test/care.test.mjs` (new), covering:**
  - every issue kind, and which are repairable;
  - that repair goes through the live stores, and stray copies are moved aside rather than deleted;
  - what a backup holds and leaves out, including a link pointing outside the folder;
  - verification before the rename, pruning per kind, at most one daily backup a day, and refusal of a damaged store;
  - the restore staged, applied before anything is read, and backing up the current data first;
  - refusal of a damaged backup and an unknown name;
  - a changed activity record failing verification;
  - backups being unwritable by tools.
- **Full suite:** passes.
- **Panel UI check:** passed, but **against the panel's built-in sample data**.
- **Real sidecar run** (no AI model involved):
  - **Back up now:** made and verified.
  - **Breakage planted by hand:** a revision of a forgotten memory and a stray document copy, then Check now. Both were found and both are repairable.
  - **Repair:** fixed both. All 3 memories were untouched, and the stray copy was moved aside.
  - **Restore, then a restart:**
    - the backup's 2 memories were back, in the file and in the panel;
    - the memory added after the backup is kept in the before-restore backup;
    - nothing was left waiting.

## Not verified
- Backup time and disk use with a large data folder. The copy runs at most once a day and not while CLU is answering, but it does block the sidecar while it runs.
- The installed Windows build.
