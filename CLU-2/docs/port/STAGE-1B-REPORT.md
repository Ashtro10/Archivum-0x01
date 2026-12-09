# Stage 1b: working notes

Date: 2026-12-09.

**Source of the port:** the original CLU, branch `claude/clu-android-ai-build-5cspi2` at `5748efb`:

- `core/.../memory/MemoryService.kt` (`WorkingMemory`)
- `MemoryFormation.kt` (the temporary-detail rules)
- `config/Settings.kt` (`memory.workingHours`: 24, 1–168)
- `persona/PromptBuilder.kt` ("Recent notes (temporary, may be out of date):")
- the desktop shell's Working notes tab (`index.html`, `shell.js`)
- `MemoryFormationTest.kt`, `MemoryM4SettingsTest.kt` (the examples ported as tests)

## What it does (the original's behaviour)

**Finding notes**

- A note comes from a **first-person sentence with a time word**: right now, at the moment, today, tonight, tomorrow, this morning, afternoon, evening, week or weekend, later, for now, currently at/in/on, in a few minutes or hours.
- These never make a note: questions, guesses (maybe, I think, probably…), other people's statements, and steps of a procedure you describe.
- **The original's rules exactly:** offline, no model call, at most four notes per message.
- They come only from what you say to **CLU**: never in a conversation with MALVEX or ISHA, and not when "Notice short-lived details" is off.

**Lifetime**

- A note lasts **24 hours** unless set otherwise: 4 hours, 12 hours, 1 day, 2 days, 3 days or 1 week, within the original's range of 1 to 168 hours.
- An expired note is dropped as notes are read, as in the original. Working notes are short-lived context, not memories, so this is their defined behaviour. **No memory expires.**

**Which conversation sees a note**

- A note **belongs to its conversation.** That conversation's notes, plus notes you added by hand, go into CLU's requests: at most five, newest first, in the original's wording.
- They go in the per-message part of the request (Conversation Mode's block, the full agent's memory section), not the cached part.
- A new conversation doesn't see an earlier conversation's notes.

**Never a memory by itself**

- **"Keep as a memory"** opens the memory editor with the note.
- The note is removed **only once that memory is saved.**
- **"Dismiss"** removes a note.

**The panel tab** (Memory → Working notes):

- the note, its kind (Note, Task, Plan) and time left;
- add a note by hand;
- the on/off setting, and how long notes last.

**Storage:** `Data/working.json`, local and never synced. Writes from tools are blocked there, as for the rest of the data folder, with a test case added.

## Tests (actual results)

| Test | Ran on | Result |
|---|---|---|
| `test/working.test.mjs` | real `working.mjs` and `convo.mjs`; `sidekick.mjs` checked statically | **passed**: the original's temporary examples; its full "not a memory" list; questions, guesses, other people and procedure steps; four at most, no duplicates; 24 h default, custom and invalid lifetimes; expiry with a fixed clock (gone from the file too); by conversation plus hand-added; dismiss; at most five in a request, with the original's wording; the sidecar wiring |
| `npm test`, the full suite | real code | **passed, exit 0** |
| `safety.test.mjs` | real code | **passed**: tool writes to `working.json` blocked |
| `e2e/ui-check.cjs` | real panel in Chromium, **with the preview's stand-in** for the sidecar | **passed**: listed with kind and time left, added by hand, Keep as a memory (editor, then the note is gone), Dismiss |
| Run against the **real sidecar** (`workrun.mjs`, scratchpad) | real sidecar, text stand-in model | **passed**, every point below |

What the real-sidecar run confirmed:

- "I'm at the airport right now. What's a good snack?" made one 24-hour note of that conversation.
- That request didn't carry it; the next request of the same conversation did.
- A question ("Is it raining today?") made no note.
- After New conversation, the note wasn't in the request.
- A note added by hand was.
- Keep as a memory saved the memory and removed the note.
- Dismiss removed one.
- A message to MALVEX made no note.
- With the setting off, no note was made.
- The lifetime setting saved.

## Latency

- **With no notes**, the requests are **byte-identical to stage 1a's**: Conversation Mode 2,413 characters, full agent 35,185.
- **Detection** takes 2.7–3.3 µs for a normal message and 38 µs for a 4,000-character one. There is no model call.
- **With notes,** the request grows by each note's text, at most five. That's estimated at under 100 tokens for five short notes, not measured with the tokenizer this stage. At this machine's measured 41–53 tokens a second on Qwen3-4B, that's under about 2.5 s on a cold request.

## Not in stage 1b

- The diary (stage 1c).
- Suggestions for facts and preferences: the original's other formation outcomes belong to subsystem 6. CLU-2's memory pass still saves facts as before.
