# Subsystem 7: the original interface (the CLU console)

Ported from the original CLU's `docs/CORE_UI.md` and its console (`shell/core.js`, `core.css`). No new design specification was invented: the layout, the palette and the rules are the original's.

![The console at 1440 × 900](console-1440.png)

## What it does now
**General → Console → Open console** opens the console in your browser. It is served by CLU's local server on 127.0.0.1, the same server Hands uses:

- a one-time code in the address;
- a session token kept only in that tab;
- Host and Origin checks;
- a strict Content-Security-Policy.

It is a page in your browser rather than a CLU window, so no change to the desktop app or its installer identity was needed.

### Layout, as `CORE_UI.md`

| Area | What it shows |
|---|---|
| **Top bar** | The CLU mark, this computer, and **Processing** (on this computer, or online with the provider). Every value is real |
| **System column** | The clock, date and uptime with CLU's version; the **measured** memory in use, storage free, battery and processors (no invented figures); **Activity**, the current request's stages from the real request stream; **Today**, commitments due today and tomorrow, with overdue and undated counts |
| **Terminal** | Tabs **Main, Chat, Memory, Diary, Tools**; the status line; **Interrupt**; the workspace; the `CLU›` command line with Send; an on-screen keyboard behind the ⌨ button |
| **CLU core** | Rings that turn **only while CLU works**; four segments lit by the request's real stages; mode, model, task (agents working) and session; voice state; and modules for the workspaces, with the open one lit |

The status line shows Processing, Thinking, Executing task, Generating response, Speaking, Ready, Problem or Disconnected, each taken from CLU's own events.

The Terminal tabs:

| Tab | What it holds |
|---|---|
| Main | Your lines, CLU's streamed answers, tool steps, system messages and errors |
| Chat | The open conversation |
| Memory and Diary | Searchable |
| Tools | Each tool, whether it's on, and its use |

### How the terminal works
- **Asking:** what you type goes through **CLU's normal request queue**, exactly as if typed in its ask bar: same memory, same tools, same model routing, same permissions.
- **Interrupt** uses CLU's own stop. It's enabled only while something runs; Ctrl+C also works.
- **Commands:** `/help`, `/chat`, `/memory <words>`, `/diary <words>`, `/tools`, `/main`, `/clear`, `/stop`.
- **Keys:** Tab completes a command; ↑ and ↓ step through history; Esc clears; Ctrl+L clears the log; Alt+← and → switch workspace.
- **On-screen keyboard:** starts hidden on a PC, as the original specified. It has a number row, Esc, Tab, Backspace, Caps, a one-key Shift, Enter, the arrows and Space.

### Visual rules, as `CORE_UI.md`
- **Blue only, in the original's exact colours.** Warnings and errors differ by pattern (a double border, hatching, a dashed outline), never by hue.
- **One chamfer and one 1 px line** per panel, with the short bright segment at the top edge. No glass, blur or particles.
- **Motion:** the workspace fades in, the status pulses while busy, and the rings turn only while working. All of it is off with reduced motion.
- **Narrow windows:** under 1180 px the System column becomes a drawer; under 820 px, or in portrait, the core column does too.

## Bugs found and fixed while testing
1. **A request that never starts** (for example with no model chosen) left the console stuck on "Processing". It now ends when CLU answers directly.
2. **Long questions:** the local server dropped request bodies over 4 KB, so a question longer than about 4,000 characters would hang. The limit is now 64 KB; the text is still capped at 8,000 characters.
3. **The keyboard** didn't start hidden: CSS `display: grid` overrode the `hidden` attribute.
4. **The Chat view** showed the timestamp CLU stores in front of each of your messages. It's stripped for display.

## Deviations from the original, and why
- **Devices and Processing:** the original listed paired devices from its own sync service. CLU has no device pairing, so the bar shows this computer and where processing happens.
- **Tabs:** the original had RESEARCH and FILES. CLU's web research runs inside a request rather than as a switch, and imported documents live on the Archive page, so those two tabs aren't included rather than shown as empty placeholders. Diary has its own tab instead (the original reached it through a module).
- **Modules:** only the four with a workspace (Memory, Diary, Chat, Tools). The original's Apps module listed self-built experiences, which aren't authorized.
- **Voice:** the waveform needs the audio. The console receives request events but never audio, so it shows the voice state ("Speaking" or "No signal") instead.
- **Classic navigation rail:** the original's "all views" button opened its own window rail. CLU's pages are in its panel, which stays open beside the console.

## Tests
- **Unit tests, `test/console.test.mjs` (new), covering:**
  - the page and its files, the CSP and the one-time code;
  - CLU's data available only with the token;
  - the query-string token accepted only on the event stream;
  - ask going to the queue (empty refused, capped at 8,000 characters), and stop;
  - another site's page refused;
  - events sent only to open consoles;
  - the sidecar forwarding request events, never audio, through the normal queue;
  - every colour in the stylesheet within hue 170–215;
  - the keyboard hidden on start;
  - reduced motion respected.

  `test/device.test.mjs` was updated for the bundle line.
- **Full suite:** passes. **Panel UI check:** passes against the panel's built-in sample data.
- **Real sidecar and console in Chromium** (the answers come from a scripted stand-in, not an AI model):
  - **Opening:** from the panel's menu. The code was gone from the address once the page loaded.
  - **A quick question:**
    - the status went Processing, then Generating response, then Ready;
    - the events were start, text and done;
    - "Okay." was streamed into Main.
  - **A slow answer:**
    - Interrupt was enabled while it ran;
    - pressing it stopped the answer after "The quick", disabled itself and returned to Ready.
  - **Workspaces:**
    - Chat showed the real conversation;
    - `/memory tea` found 1 of 2 memories;
    - the Diary module lit and listed the entry;
    - Tools listed 41 tools.
  - **Real figures:** Today, System, Processing ("On this computer"), and the core's model and session.
  - **Keyboard:** on-screen Shift then h, i typed "Hi"; Esc cleared; ↑ recalled; Tab completed `/too` to `/tools `.
  - **`CORE_UI.md`'s layout test**, at 1440 × 900, 1280 × 800, 1920 × 1080 and 1024 × 640:
    - no overlapping panels;
    - every panel inside the window;
    - every control at least 44 px;
    - no visible colour outside hue 170–215.

    The System drawer opens at 1024 px, and there were no page errors.

## Not verified
- The console in the installed Windows build, opened in its default browser.
- A real AI model answering through the console. The request path is CLU's normal one, which has been tested with real models before.
- A touch screen.
