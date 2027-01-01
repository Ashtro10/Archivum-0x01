# Source authority, canon and continuity

Code: `sidecar/sourceclass.mjs`, used by research (`research.mjs`). Tests: `test/sourceclass.test.mjs`.

## What it adds

Research already ranks sources by reliability. Authority is a separate question. Each source gets one of nine
levels:

1. Primary official source.
2. Original creator or publisher.
3. Official licensed material.
4. Official reference or database.
5. Reputable secondary reference.
6. Community-maintained reference.
7. Fan interpretation.
8. Fan fiction and fan-made content.
9. Speculation and unverified claims.

## Fictional universes

When a question is about a universe CLU has a profile for, the research CLU's model reads ends with two things:
each source's authority level, and that universe's canon rules. The model then has to label every claim as one of:
canon (naming the book, film or issue), licensed but another continuity, retconned, disputed (giving both sides),
fanon, fan fiction, or speculation.

- **Community wikis** (Lexicanum, Wookieepedia, Tolkien Gateway, Fandom) are never canon by themselves. They are
  pointers to the original source.
- **Citations:** the model must never cite a source it didn't read.

| Universe | Continuities (default first) |
| -------- | ---------------------------- |
| Warhammer 40,000 | One: everything Games Workshop publishes. Its accounts contradict each other by design, so each claim names its book or codex |
| Star Wars | Canon (since April 2014); Legends (the old Expanded Universe) |
| Tolkien | Tolkien's own works, then Christopher Tolkien's posthumous editions; adaptations (films, series, games) as their own continuity |
| Marvel | The main comics (Earth-616); the MCU |
| DC | The comics, with their resets; films and television |

**Choosing a continuity in chat** (saved in settings as `canon`, no model call): "Use Star Wars Legends", "Switch
Marvel to the MCU", "Use Tolkien's own books".

## Real-world claims

`claimStatus` labels a claim from its sources:

| Sources | Label |
| ------- | ----- |
| Two reliable sources agree | verified |
| Reliable sources disagree | disputed |
| One reliable source | reported |
| Only weak sources | unverified |
| No source | unsupported, or model interpretation |

Estimates and predictions are labelled as such.

## Limits

- **Detection:** the universe is recognised from keywords in the question. An unlisted universe gets the real-world
  rules.
- **Labelling claims:** the model does this from the sources and rules it's given. A small local model may still
  mislabel; no test has checked that yet on the real model.
