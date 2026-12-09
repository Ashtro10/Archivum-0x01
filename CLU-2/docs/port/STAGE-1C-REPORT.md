# Stage 1c: the diary

Date: 2026-12-09.

**Source of the port:** the original CLU, branch `claude/clu-android-ai-build-5cspi2` at `5748efb`:

- `core/.../diary/Diary.kt` (`DiaryRepository`)
- `agent/IntentRouter.kt` (the diary phrases and the politeness rule)
- `tools/CoreTools.kt` (`DiaryAddTool`: CLU only, read back, "Me: … / Clu: …")
- `docs/STAGE1_SEARCH_MEMORY_DIARY.md` §3

## What it does (the original's behaviour)

**In chat, only the original's exact phrases add to the diary, and no model is asked.**

- **Adding text:**
  - "add / write / put / note / save … to / in / into / down in my diary: …" (also "… that …");
  - "diary: …", "diary entry: …", "dear diary, …";
  - "make / write a diary / journal entry / note: …".
- **Saving the conversation:** "save / add / put / write this / that / our / the conversation / chat / exchange / answer / reply to / in / into my diary" saves the last exchange as "Me: … / CLU: …".
- **Politeness** around the phrase is taken off first: "hey CLU,", "please", "can you", "could you", a trailing "please", and final punctuation.
- **Ordinary talk about a diary never matches.** Tested: "What did I write in my diary?", "I keep a diary", "Show me my diary", "Search my diary for Riya", "Should I start a diary?", a bare "diary", and others.
- **The entry is read back** before CLU says `Saved to your diary for <date>: "<title>"`. The voice says "Added to your diary."
- **CLU's only.** With MALVEX or ISHA active, the phrase gets "<name> has no access to your diary. Switch to CLU to write in it." Nothing is written and no model is asked.

**Entries**

- day, title, text, source ("Written by you" or "Noted from a conversation");
- the title defaults to the first eight words, at most 60 characters;
- a date that isn't a real day is refused, and so is an entry with neither title nor text;
- **edit**, the date included;
- **delete** erases the entry, text and all.

**Browsing and search**

- by month, with counts, grouped by day, newest first;
- **search**: every word must be in the title or text; case and edge punctuation are ignored; up to eight words.

**Keep as memory**

- Opens the memory editor with the entry: its title and text, category "Relationship / experience", and the entry's day as "when".
- The memory is saved as "Supplied by you", or "From a conversation with CLU" for a noted conversation.
- **The entry stays** and shows "Kept as a memory", with "Open the memory" in place of Keep, so it isn't kept twice.

**Never in a request to a model**

- The diary is read only by the panel and the phrase handler; a test checks this.
- Not shared with ISHA or MALVEX.

**Storage:** `Data/diary.json`, local and never synced (the original's 1.4 default). Writes from tools are blocked there, with a test case added.

**The panel:** Memory → Diary.

## Not in stage 1c

- **The original's "Diary mode"** (end-of-conversation summaries into the diary). Its default is *propose*, which needs the suggestions queue (subsystem 6); *automatic* needs a model call. It belongs with subsystem 6.
- **Long-press a chat message → Save to diary** (Android): CLU-2's speech bubbles have no long-press. "Save this conversation to my diary" covers the last exchange.
- **The conversation history:** a diary phrase and CLU's "Saved…" reply aren't added to it, since no model took part.

## Two porting bugs found by the tests and fixed

1. **Politeness:** Kotlin's `Regex.replace` replaces every match, but JavaScript's `replace` replaced only the first, so "… please." kept its "please". The pattern is now global, as in the original.
2. **Search in the panel:** the list wasn't redrawn while the search field had focus, the same deferral as the transcripts' search. The field now lets go for the redraw and takes focus back.

## Tests (actual results)

| Test | Ran on | Result |
|---|---|---|
| `test/diary.test.mjs` | real `diary.mjs`; `sidekick.mjs` checked statically | **passed**: every phrase form, with politeness; 12 ordinary sentences that must not match; titles; dates (Feb 30 refused); edit with the date; by day and month; months with counts; every-word search; linking once kept; deleted entries erased from the file; "Me: … / CLU: …"; handled before any model, read back, CLU only; the diary read only by the panel and handlers; Keep as memory linked, with the source |
| `npm test`, the full suite | real code | **passed, exit 0** |
| `safety.test.mjs` | real code | **passed**: tool writes to `diary.json` blocked |
| `e2e/ui-check.cjs` | real panel in Chromium, **with the preview's stand-in** for the sidecar | **passed**: grouped by day; every-word search (and its "no entry" message); an empty entry refused; written and titled from its words; Keep as memory (editor with category and day, then marked kept); deleted |
| Run against the **real sidecar** (`diaryrun.mjs`, scratchpad) | real sidecar, text stand-in model | **passed**, every point below |

What the real-sidecar run confirmed:

- "Add to my diary: finished the thesis draft" saved an entry with **0 model requests** and said `Saved to your diary for 2026-12-09: "finished the thesis draft"`.
- "What did I write in my diary?" went to the model (1 request) and wrote nothing.
- "Save this conversation to my diary" saved "Me: How was the demo today?\nCLU: …" with 0 model requests.
- With ISHA active: refused, 0 requests, nothing written.
- The panel wrote an entry and edited its date.
- Search "riya pune" found it.
- Months were listed with counts.
- Keep as memory made an "experience" memory, source "conversation", with the entry's day as when. The entry stayed, linked and shown as kept.
- Delete erased the entry, text gone from the file.
- **No diary text appeared in any request the model received.**

## Latency

- **With no diary phrase,** requests are **byte-identical to stages 1a and 1b**: 2,413 characters for Conversation Mode, 35,185 for the full agent.
- **The phrase check** runs on every message: 0.7–1.2 µs for a normal message, 45 µs for a 4,000-character one.
- **A diary phrase needs no model call,** so it is answered as soon as the file is written.
