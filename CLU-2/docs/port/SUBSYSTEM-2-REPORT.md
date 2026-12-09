# Subsystem 2: people, timeline and documents

Date: 2026-12-09.

**Source of the port:** the original CLU, branch `claude/clu-android-ai-build-5cspi2` at `5748efb`:

- `core/.../history/Time.kt` (`HistoricalDate`, `DateParser`)
- `Archive.kt` (`ArchivePerson`, `Names`, `ArchivePeopleRepository`)
- `ArchiveService.kt` (`memoriesOf`, `timeline`)
- `Documents.kt` (`TextExtractors`, `DocumentRepository`)
- `memory/TextAnalysis.kt`
- `agent/ConversationContext.kt` (`Phonetics`)
- `api/ArchiveRoutes.kt`
- the desktop shell's People, Timeline and Documents views
- tests: `HistoryArchiveTest.kt`

## What was built

### Dates (`historicaldate.mjs`)

- The original's date reader and labels:
  - an exact day, month or year;
  - "around …";
  - "early / mid / late …" and the seasons;
  - ranges ("between 2018 and 2019", "2018–2019");
  - "date unknown".
- Stored as ISO days (first and last possible day), never as an instant, so no time zone moves a date.
- Text it doesn't understand is kept as written and not guessed.
- The memory editor now says how "When did it happen?" was read ("Read as around March 2018"), or that it wasn't read as a date.

### People (`archive.mjs`, Archive → People)

- **A person is kept as you describe them:** name, other names, relationship, how you met, known since, and notes.
- **Nothing about anyone is worked out.**
- **Name matching is the original's:**
  - 3 for the same name;
  - 2 for a first or last name;
  - 1 for a likely spelling variant: Sara/Sarah, Kristina/Christina (sound classes and edit distance).
  - Never Leah for Riya.
- **Possible duplicates:** "Already in People: …", and both people are kept, as in the original.
- **A person's memories:** those that name them, as a whole word in the text or in the memory's people field, oldest first. "Riyadh" doesn't count as Riya.
- **Deleting a person** leaves their memories alone.

### Timeline (Archive → Timeline)

- Memories with a date, oldest first, grouped by year.
- Filters: a person or a word search.
- Instructions and the legacy diary category aren't events.
- It says how many memories have no date.

### Documents (`documents.mjs`, Archive → Documents)

- **Import:** text, Markdown, CSV, HTML, JSON, source code and config files, PDF (through `unpdf`, already a dependency) and Word (.docx, read straight from the zip).
- **A private copy** in `Data/Documents`. The original file is never changed.
- **Refused, each with the original's message, keeping nothing:**
  - an empty file;
  - over 50 MB;
  - an unsupported type;
  - pictures (no OCR);
  - the same file twice (SHA-256);
  - binary content;
  - unreadable text (under 75% readable characters).
- **Search:** the text is split into passages of about 900 characters, at paragraph and then sentence boundaries, and searched by BM25 with the original's stemmer and stopwords.
- **Delete** removes the record, its passages and the copy.
- **CLU can search them** with the new `search_documents` tool:
  - It is **offered only once at least one document exists**, so requests are unchanged for anyone without documents.
  - On a model on this computer it's deferred, like draw: in full only when the request is about documents.
  - Companions never get it.

### Storage

- `Data/people.json`, `Data/documents.json` and `Data/Documents/`.
- Local only, never synced.
- Tool writes are blocked there, with test cases.

## A real bug found and fixed: tools set after the request had started

This one dates from before this port.

**The bug**

- The request's tools (`toolSet.set`) were chosen just *after* `agent.prompt()` had started.
- The agent library builds its map of tools synchronously as `prompt()` begins, and the request's tool list a moment later.

**Effects**

- **Here:** the model was offered `search_documents` but the agent answered "Unknown tool".
- **Since round 15's tool deferral:** a deferred tool (draw, connections, scheduling, pinning, skills) could be offered in full while its short form ran, costing an extra step.

**The fix**

- The tools are now chosen before the request starts.
- A new agent is made when the set of tools that can be offered changes, as for standing instructions.
- Both are guarded by tests.

## Not ported (and why)

- **Projects, links between records, conflicts, gaps in the timeline, bulk import:** the rest of the original's archive. They need their own screens and decisions; the People and Timeline views here don't depend on them.
- **Person photos:** the original kept a managed photo copy, which needs an image viewer and picker in the panel.
- **Important dates with reminders:** they belong with proactive behaviour (subsystem 6).
- **Pictures as attachments:** the original kept them without text. Here they're refused, since there's nothing to search and no viewer.
- **Documents in memory search, and passages added to prompts automatically:** CLU searches documents only through the tool, when asked. Nothing is added to every request.

## Tests (actual results)

| Test | Ran on | Result |
|---|---|---|
| `test/archive.test.mjs` | real modules; `sidekick.mjs` checked statically; a real .docx (zip) and PDF built in the test | **passed**: dates (the original's `HistoryArchiveTest` inputs and labels, plus every form); names (11 cases); people (aliases, duplicates, resolve, edit, delete); a person's memories and the timeline (filters, order, instructions excluded); documents (each type, every refusal with nothing kept, passages, BM25 order, delete); the tool offered only with documents; tools set before the request |
| `npm test`, the full suite | real code | **passed, exit 0** |
| `safety.test.mjs` | real code | **passed** (people, documents and their copies) |
| `e2e/ui-check.cjs` | real panel in Chromium, **with the preview's stand-in** for the sidecar | **passed**: the Archive page opens without sideways scroll at both sizes; a person's memories; add (no name refused); timeline by year with undated counted; document search; delete |
| Run against the **real sidecar** (`arch/run.mjs`, scratchpad) | real sidecar, a scripted stand-in model | **passed after the fix above**, every point below |

What the real-sidecar run confirmed:

- With no documents, the tool wasn't offered.
- Two people were added, with the duplicate said.
- Riya's memory was found ("March 2015"), with a count of 1.
- A memory dated "around 2010" went onto the timeline, and the editor showed the reading.
- A text file, a real PDF and a real Word file were imported through the panel's chunked upload.
- `.exe` and a duplicate were refused, with the original's messages.
- The panel's search found the PDF's passage.
- The model, asked about "my documents", called `search_documents` and got the right passages.

## Latency

- **With no documents,** requests are **byte-identical** to before: Conversation Mode 2,413 characters, the full agent 35,185.
- **With documents,** the tool adds its definition to the full agent's tool list: in full on a cloud model, or the short form on a local one. That was not measured with the tokenizer this stage.
- **A person's memories, the timeline and document search** run only when the panel is open on them, or the tool is called.
