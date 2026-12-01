# Upstream attribution

CLU 2 is an independent fork of **Roamies** by Ken Kai (KenKaiii).

| Component | Upstream | Commit | License |
| --- | --- | --- | --- |
| Desktop app (everything in this folder) | https://github.com/KenKaiii/Roamies | `a8f7211a40cc03ff810681cf9479197c63b9e8f6` (v0.1.54) | AGPL-3.0-only |
| AI proxy (downloaded and bundled at build time, not vendored here) | https://github.com/Alishahryar1/free-claude-code | `63490e560fa1439b8297bfab8a8d22256c92708c` | AGPL-3.0-only |

The first commit that adds this folder is the unmodified Roamies v0.1.54 tree (`git archive` of the commit above),
so `git diff <that commit> -- CLU-2` shows every change made for CLU 2.

CLU 2 is not affiliated with or endorsed by the Roamies or Free Claude Code authors. Both upstream licenses
(AGPL-3.0) apply to this fork; see `LICENSE` and `THIRD_PARTY_NOTICES.md`.
