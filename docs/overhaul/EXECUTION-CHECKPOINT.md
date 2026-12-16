# Execution checkpoint (CLU overhaul)

Read this first when resuming. Then `git log --oneline -15` on branch `ccr-03679762-4giegx` and the latest
"CLU Windows installer" run.

- **Branch:** `ccr-03679762-4giegx` (push only here). Code lives in `CLU-2/showcase/` (sidecar: `tauri/sidecar`,
  panel: `panel`, overlay: `overlay`, Rust shell: `tauri/src-tauri`). Tests: `cd CLU-2/showcase/tauri/sidecar && npm test`;
  panel check: `node e2e/ui-check.cjs`.
- **Current stage:** see PROJECT-STATUS.md (the table is the source of truth).
- **Latest pushed commit / installer:** see RELEASE-STATUS.md.
- **Rules carried over:** user data paths (`~/CLU 2/Data`), the program file `clu-2.exe` and the app identifier stay
  as they are (shared data with the older install). Companions (MALVEX, ISHA) stay chat-only and isolated from CLU's
  memory. No paid API made mandatory, no keys in Git. Avatars and the icon are original designs (no reproduction of
  film characters or props). Report simulated vs real results separately.

## Exact next actions
Kept up to date at the end of each batch in PROJECT-STATUS.md → "Next".
