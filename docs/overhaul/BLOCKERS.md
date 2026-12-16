# Blockers

| Item | Blocker | What would unblock it |
|---|---|---|
| Windows desktop tests (screenshots, computer use, camera, avatars on the Radeon 860M) | This environment is Linux in the cloud; the Windows CI runner has no camera or GPU and no user at the desktop | Testing on the owner's PC; the CI smoke test covers install, launch, tools and voice only |
| Real NVIDIA / OpenRouter calls | No keys here (and none should be committed) | The owner adds a key in CLU's Model page |
| Downloading build artifacts from this session | The artifact storage host is not allowed by this session's network policy | Not needed: releases are checked through the GitHub API |
| A Quorra (TRON: Legacy) likeness for the third companion | Reproducing a film character's (and actor's) face is not something I'll build | An original face and name for the companion; ISHA's data stays as is |
| The reference image for the third companion | Not supplied in this session | — (see above) |
| Code-signing the installer | Needs a code-signing certificate (usually paid) | The owner obtains one; until then SmartScreen asks to confirm |
