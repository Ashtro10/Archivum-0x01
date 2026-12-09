# Subsystem 6b: suggestions and speaking first

Ported from the original CLU (branch `claude/clu-android-ai-build-5cspi2`):

- `core/.../proactive/Proactive.kt`: the `ProactivePlanner`.
- `Settings.kt`: `proactive.*`, and `memory.formation` with its suggestions queue.

## What it does now

### Speaking first (Personality → Speaking first, `proactive.mjs`)
CLU may start a conversation itself, under the original's rules:

- never in quiet hours (subsystem 4's window);
- only while switched on;
- at most 2 a day and 4 hours apart by default (adjustable);
- never while it's answering, during setup, or while MALVEX or ISHA is the character.

The candidates, in the original's order and **with its own fixed wording**:

| Kind | When | Says |
|---|---|---|
| Low battery | At 15% or less and not charging (from subsystem 5's battery reading) | "Battery is at 12%. You may want to plug in." |
| Follow-up | A memory dated to a single day, between 2 and 36 hours after that day's noon | "How did it go — …?" |
| Well-being | A memory from the last 3 days that says they were unwell or upset | "You mentioned being … recently. How are you feeling now?" |
| Evening check-in | 6 to 9 pm, once a day, if you haven't talked in 4 hours | "How was your day?" |

- Each memory is followed up at most once.
- Your chosen form of address (subsystem 4) leads the line, as the original's `{owner}` did.
- **No model is called and nothing is sent anywhere.** The line is shown, and spoken if voice replies are on and quiet-hours mute isn't.
- It checks every 15 minutes, starting 2 minutes after CLU starts. The log is kept in `Data/proactive.json`.

### Suggestions (Memory → Suggestions, `suggestions.mjs`)
The original's "Learning facts from conversation" has three choices:

| Choice | What happens |
|---|---|
| **Save what I learn** (default) | CLU's memory passes save as they always have |
| **Suggest, you approve** | What a pass would have saved waits here instead. **Keep** saves it exactly as the pass would have; **No** drops it, unsaved. **Decline all** empties the queue |
| **Off** | Conversations add nothing; you can still add memories yourself |

- In Suggest mode, an update to an existing memory is marked "Updates a memory". Keeping it changes that memory and keeps its earlier text as a revision.
- The same text is queued only once, and nothing in the queue reaches a prompt.

## Deviations from the original, and why
- **"Save what I learn" stays the default.** The original's default was "suggest". CLU has always saved automatically, and switching that silently would change how your memory grows. The choice is one click.
- **No greeting on opening.** The original's first-greeting-of-the-day overlaps CLU's existing Morning briefing (Abilities → Routines), so it isn't duplicated.
- **The evening summary** (the original's `DayBrief`) and **routine recognition** are not ported. Both build on the original's butler and routines modules, which CLU doesn't have.
- **Consolidation** (merging duplicate memories) isn't ported. In the original it ran on its database; CLU's memory pass already updates memories in place, rather than duplicating them.
- **The original's wording is kept as is.** That includes the slightly awkward "You mentioned being flu recently" when the matched word is "flu".

## Tests
- **Unit tests, `test/proactive.test.mjs` (new), covering:**
  - the original's defaults, with limits bounded;
  - each candidate, in order and with its words;
  - each memory followed up only once;
  - nothing in quiet hours, when off, or within the gap;
  - in the sidecar: CLU only, not while busy, quiet hours respected, the fixed text, and **no model call**;
  - the suggestion queue;
  - the three choices wired into the memory pass;
  - "auto" as the default;
  - neither file writable by tools.
- **Full suite:** passes.
- **Panel UI check:** passed, but **against the panel's built-in sample data**.
- **Real sidecar run** (no model involved), with three queued suggestions:
  - **Kept:** one was saved as a new memory.
  - **Kept, an update:** it changed "Likes coffee" to "Likes tea now, not coffee", with the old text kept as a revision.
  - **Declined:** never saved.
  - **The queue** ended empty, and the Suggest choice and the speaking-first switches were saved.

## Not verified
- **A real memory pass in Suggest mode.** It needs a model; the wiring is checked by tests and the approval path ran for real.
- **A proactive message appearing on screen in the real app.** The planner is unit-tested; its timer only fires after 2 minutes, which the short sidecar runs didn't wait for.
