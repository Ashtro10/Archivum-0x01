# Using CLU: investigations, the family, building, hardware, portable

Everything below is said to CLU in the chat, or by voice. Where a phrase is given, CLU handles it at once, without
waiting for the model.

## Investigate something

- **"Investigate the history of the Imperium of Man. Distinguish official canon from fan-made information."** CLU
  answers at once and works in the background. It searches several angles side by side and reads the best sources
  (not just their snippets). It tells you when the first findings are in, then builds the dossier. You can keep
  talking meanwhile.
- **The dossier** has:
  - sources with their evidence class or canon label;
  - claims marked verified, reported, unverified or disputed, with both sides kept;
  - people, organisations and places, with their relationships;
  - a timeline, gaps, and follow-up questions.
  The interactive report opens in your browser. Its path is in CLU's message.
- **"According to the dossier, who …?"** It's answered only from the collected evidence, with source ids.
- **Choosing a continuity:** "Use Star Wars Legends", "Switch Marvel to the MCU", "Use Tolkien's own books".
- **Stopping:** an investigation can be cancelled, and it resumes after CLU restarts.

## The AI family

- **"Create a new AI family member called Warden who organises research evidence."** Warden gets an identity,
  memory, a task queue, a neon-blue body on the Family page, and a kind of work inferred from its purpose. Then
  tell CLU Warden's personality, rules and look.
- **"Ask Warden to …"** queues a task for Warden.
- **"Have Scout research X, then Warden organise it, then Reviewer check it."** Each works in turn and gets the one
  before's result.
- **Specialists:** Scout (research), Builder (code), Writer (text), Reviewer (checks), Archivist (organises
  evidence), Tidier (files).
- **Members' records:** each has limits (web, files, commands), responsibilities, and a record of tasks done and
  failed.

## Build something

- **Interfaces:**
  - **"Build a new interactive control interface for managing my AI family."** CLU writes it, checks it in your
    browser, and puts it on the Built page.
  - **Approval:** one that can change things (assign, pause) waits for you to approve it.
  - **"Change the … interface so that …"** makes a new version. You can roll back on the Built page.
- **Tools:** "Make yourself a tool that …". It's built, tested in a sandbox, and switched on. Project Evolve's page
  lists its versions and rollback.

## Calculations, documents, pictures

- **Calculations:** "what is 2^100?", "15% of 240", "convert 5 miles to km", "derivative of x^3". You get the exact
  answer, its precision, and a check.
- **Documents:** import them on the Archive page. CLU reads PDF, Word, Excel, PowerPoint, text and pictures (OCR
  with Windows' own engine). Passwords and keys are removed before anything is indexed.
- **Pictures:** "Generate …" uses the local image engine, after asking before the first download. Effects are
  neon, dither, ASCII, halftone, pointillist, pixel art and glitch.

## Hardware and portable

- **"What hardware does this computer have?"** CPU and instruction sets, GPUs, Vulkan, NPU, free memory, CLU's own
  use, the loaded model, and the image builds in order.
- **Portable:** unzip `CLU-Portable.zip` to an external drive and run `clu-2.exe` there. Everything of CLU's stays on
  the drive. See `docs/portable/PORTABLE.md`, including BitLocker To Go for encrypting the drive.
