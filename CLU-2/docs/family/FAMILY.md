# CLU's AI family

Persistent members CLU creates and manages, beside the five built-in specialists (Scout, Builder, Writer, Reviewer,
Tidier). Code: `sidecar/family.mjs` (records, memory, queue), `panel/family-body.js` (bodies), the panel's Family page,
and the chat's `family` tool.

## Making one

- **In the chat, with no model call:** "Create a new AI family member called Warden" (optionally: "… who watches my
  research sources"). CLU makes the member and asks for what you didn't say. It invents nothing about them.
- **By hand:** Family → New family member (name, purpose, role, personality, rules, kind of work, body style, shape,
  colours, an optional reference image).
- **Through CLU's model:** the `family` tool (create, update, assign, pause, resume, retire, list).

**Warden:** no earlier description of Warden exists in this project's history. Its look and role are whatever you tell
CLU.

## What each member has

| Part | What it is |
| ---- | ---------- |
| Identity | A unique name (not CLU, MALVEX, ISHA or a specialist), description, purpose, personality, rules, role, relationships |
| Body | A style: **mono** (the default: 1-bit neon-blue light, glowing, on a faint blue grid, from the owner's references), particles, dither, ASCII, pointillist, pixels or halftone. A shape: **hooded** (the default), orb, head, figure or glyph. Colours, an optional double frame, and an optional reference image drawn in the chosen style. States: idle (breathing, blinking), speaking (pulsing, with a typed caption), thinking (shifting light, the eyes look up), working (a scanning band) |
| Memory | `Data/family/<id>/memory.md`: each finished task's outcome, the recent part given to the member with every new task |
| Notes | `Data/family/<id>/notes.md` |
| Work | A kind (researcher, maker, organizer: the same tool sets as CLU's agents), tools switched off for it, and a task queue |
| History | Every change, versioned |

## How they work

- **CLU stays in charge.** Members work only on tasks given by you or CLU, one at a time each.
- **Each task runs through CLU's agent manager.** It gets the same folders, safety checks, limit on agents at once,
  and shared local-model scheduler. There is no model per character.
- **Handoffs:** a task given with `then` passes its result, as a structured note with its files, to the next member.
- **Giving work:** "Ask Warden to …", the Give task field, or `send_agent` with the member's name.
- **Restarts:** members, queues and memory are files. A task cut off by a quit is queued again.
- **Pause and retire:** a paused member takes no work. Retiring keeps the member and its memory, and it can be
  brought back.

## Tested

- `test/family.test.mjs`: identity rules, queue and handoff, pause and retire, versions, a restart, a damaged file.
- `test/family-e2e.test.mjs`: the real sidecar creates Warden from a chat message in about 0.1 s with no model call,
  and after a restart Warden is still listed.
- `e2e/ui-check.cjs`: bodies draw in every style and state, and tasks and new members are sent.

**Not yet tested:** a member's task on the real local model end to end.
