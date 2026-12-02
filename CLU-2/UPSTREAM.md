# Provenance and licence notice

CLU 2 by Ashtro is licensed under the GNU Affero General Public License v3.0 only ([LICENSE](LICENSE)). As that licence
requires, this notice records that CLU 2 is a modified version of earlier AGPL-3.0 software, and what it was
modified from:

| Component | Source | Commit | License |
| --- | --- | --- | --- |
| Desktop app (this folder), modified since November 2026 | https://github.com/KenKaiii/Roamies | `a8f7211a40cc03ff810681cf9479197c63b9e8f6` (v0.1.54) | AGPL-3.0-only |
| AI proxy (downloaded and bundled at build time, not vendored here) | https://github.com/Alishahryar1/free-claude-code | `63490e560fa1439b8297bfab8a8d22256c92708c` | AGPL-3.0-only |

The first commit that adds this folder is that unmodified tree, so `git diff <that commit> -- CLU-2` shows every
modification; [CHANGES.md](CHANGES.md) lists them. Components used as libraries are listed with their licences in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
