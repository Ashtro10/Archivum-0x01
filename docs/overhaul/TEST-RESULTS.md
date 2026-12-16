# Test results (overhaul)
Statuses: PASS (verified in the required environment), FAIL, PARTIAL, BLOCKED, NOT TESTED.
"Simulated" means a scripted stand-in model or fake input; "real" means the real component.

## 2026-12-16
| Capability | Status | Evidence |
|---|---|---|
| Identity response | PASS (real sidecar, no model) | 5–7 ms for "What's your name?", "Who made you?", "Who are you?"; "Who are you to judge me?" still went to the model |
| Speech filtering | PASS (unit) | 12 cases in test/identity.test.mjs; voice cues and real words kept |
| CLU Original | PASS (unchanged code; UI check) | clu-avatar.js untouched |
| CLU Neural | PARTIAL | Rendered in headless Chromium: formation, idle, busy+voice, leaving; ~2–3 ms a frame; not seen on Windows |
| MALVEX neural | PARTIAL | Same, own profile |
| Third companion (Quorra) | BLOCKED | See BLOCKERS.md |
| App icon | PARTIAL | Generated (ICO 16–256 px, PNGs, ICNS); not yet seen in an installed build |
| Model routing (NVIDIA, OpenRouter) | NOT TESTED | No keys in this environment |
| Screenshot, computer use, camera | NOT TESTED | Needs the Windows desktop |
| Research, drawing (ozone, Prime), coding, agents | NOT TESTED in this batch | Needs a capable model; the local 4B model on this 4-core CPU takes minutes per full-agent request |
| Regression | PASS | Full unit suite and panel UI check pass after the batch |

## 2026-12-16 (later)
| Capability | Status | Evidence |
|---|---|---|
| Remarks while working | PASS (real sidecar, stand-in model) | Slow research request: 1 remark; slow chat line: 0; quick answer: 0; remarks off: 0 (old beats); 6 unit checks in test/remarks.test.mjs |
| Spoken remarks | NOT TESTED by ear | The speaker's remark() is tested to drop once the answer starts; the voice model isn't installed here |
| ISHA face | PARTIAL | Rendered in headless Chromium (evidence/isha-idle.png, isha-happy-speaking.png): formation, idle, happy + speaking, concerned; ~1.5 ms a frame; not seen on Windows |
| File lock on Windows (found by CI) | PASS (unit) | test/filelock.test.mjs: stale lock with a reused pid taken over; a working holder keeps its lock |
