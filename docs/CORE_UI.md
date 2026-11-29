# CLU console: the engineered 16:10 interface (PC 0.13.x, Android 1.16.x)

The main view on the tablet and the PC window. It replaces the earlier fixed 2000 × 1244 vector composition (a copy
of an older reference image that could only scale as a picture) with a grid that adapts from a 1280 × 800 tablet to a
1920 × 1080 laptop while keeping the same identity: cyan line-work on near-black, one chamfer, one line weight,
hexagons only where they mean something. The original Primus core (Chat view background) is unchanged.

Files: `desktop/src/main/resources/shell/core.js`, `core.css` (the same files run in the Android WebView).

## Layout

```
┌ top: CLU mark · devices (this device + paired, real state) · PROCESSING: where answers are computed · all views ┐
│ SYSTEM column          │ TERMINAL                                   │ CLU CORE column                     │
│  clock · date · uptime │  tabs: MAIN CHAT MEMORY RESEARCH FILES TOOLS│  core: rings, segments, CLU mark    │
│  system (measured)     │  workspace title · status · INTERRUPT      │  mode · model · task · session      │
│  activity (pipeline)   │  workspace (log / conversation / …)        │  voice: mic · state · live waveform │
│  today (reminders)     │  CLU› command line · keyboard · send       │  modules: 6 hexagons                │
│                        │ KEYBOARD (lower third)                     │                                     │
└────────────────────────┴────────────────────────────────────────────┴─────────────────────────────────────┘
```

* Columns: 20 % · centre · 21.5 % of the width (16 % / 19 % on 1280-px tablets so keys stay 44 px wide). The
  terminal takes the rest of the height above the keyboard (≈ 60 % / 40 % of the centre at 1440 × 900).
* Under 1180 px the system column becomes a drawer; under 820 px or in portrait the core column too, and the
  terminal with the keyboard fills the screen.
* Sizes are in em of the console, whose font size follows the viewport (13–17 px). Touch targets are ≥ 44 px.

## Every element and where its data comes from

| Element | Function | Source (nothing invented; absent figures are left out) |
|---|---|---|
| Devices | This device, plus each paired device: linked / last seen / paired. Tap: details in the terminal | `/v1/shell/device` → sync peers |
| Processing | "On this PC", "On this device", "Via your PC", "PC offline · on device". Tap: Tools → Processing & privacy | link state of the host |
| All views | The classic navigation rail over the console | — |
| Clock | Time, date, uptime, CLU version | device clock, `/v1/status` |
| System | Memory in use, CLU's own memory (and budget on the PC), storage free, battery (+ charging), thermal state | `/v1/shell/device`: Android ActivityManager / BatteryManager / PowerManager; PC resource governor, data-folder disk; Linux laptop battery from sysfs |
| Activity | The current request's stage (input → analysis → answer → output), inference queue, background tasks and approvals, suggestions, web research | the turn stream, `/v1/inference/status`, `/v1/status`, `/v1/suggestions`, `net.web` |
| Today | Reminders due today and tomorrow; overdue and undated counts | `/v1/agenda` (the owner's butler items) |
| Tabs | MAIN: the terminal (commands, system messages, tool steps, streamed answers, errors). CHAT: the open conversation. MEMORY: search and overview. RESEARCH: the web-research switch, research a topic, last answer's sources, suggestions to keep or drop. FILES: upload, search inside, list. TOOLS: voice volume and rate, interface sound, processing & privacy, views, conversation checks (the 15-case diagnostic suite, `/v1/diagnostics/conversation`), commands | real APIs of each area |
| Status | Ready, Processing, Searching, Executing task, Generating response, Listening, Speaking, Voice on, Loading model, No model, Model problem, Problem | turn stream, voice session, model state |
| Interrupt | Stops the current answer or task (and CLU's speech); enabled only while something runs. Also ctrl+c | `/v1/stop` |
| Keyboard | QWERTY with number row; Esc (clear), Tab (complete a command), Backspace (ctrl: word), Enter, Shift (one key), Caps, Ctrl (ctrl+c interrupt, ctrl+l clear, ctrl+a select), Alt (alt+←/→ switch workspace), arrows (caret, ↑/↓ history), LANG (cycles the real speech-recognition language), MIC (voice session), SEND (disabled when empty) | — |
| Physical keyboard | PC: the on-screen keyboard starts hidden. Touch devices: it hides itself after a few physical keystrokes; the keyboard button brings it back | — |
| CLU core | Segments show the request's real progress; while voice is on, the audio level. Rings turn only while CLU works. Mode, model, task, session | turn stream, voice level, `/v1/status` |
| Voice | Mic button (start/end the voice session), the session's state, a live waveform of CLU's voice or "No signal" | voice session, playback analyser / native level |
| Modules | Memory, Diary (dated memories), Research, Files, Apps (device actions CLU can take; experiences), Tools. The module of the open workspace is lit | the workspaces above |

Removed from the reference because they had no function: the fake CPU/GPU/NPU percentages, network ping and
bandwidth readouts, the decorative "UI core" and network-traffic graphs, the security triangle (its purpose —
where processing happens and what leaves the device — is now the Processing chip and the privacy card), the separate
volume/rate strip (now real voice settings in Tools) and the central decorative symbol.

## Visual rules

* Blue only: `#03070a` background, panels `#061019`, lines `rgba(110,196,232,.34)`, highlights `#7fd8f5`, active `#3fe0ff`,
  text `#cdebf7`. Errors and warnings differ by **pattern and intensity** (bright double border with hatching, dashed
  border), never by hue. The UI test fails on any visible colour outside hue 170–215°.
* One chamfer (top-left and bottom-right corners) and one 1 px line for every panel; a single short bright segment
  where the chamfer meets the top edge. No glass, no blur, no bloom over text, no particles.
* Motion: workspace fade-in (0.22 s), status pulse while busy, core rings turning only while CLU works. All off
  with reduced motion.

## Tests

`desktop/src/test/ui/core.ui.js` (opt-in `-Dclu.shellUi=<node>`, PrimusShellTest.theCoreConsoleWorks) checks on the
live page: four regions; measured system figures only; no off-blue colour; keyboard typing, shift, Esc, history,
disabled Send; a streamed answer with real statuses and Interrupt enabled only while running; a real stop; every tab
and the Diary/Apps modules; a real file upload; the web-research switch; and at 1440 × 900, 1280 × 800, 1920 × 1080
and a 1024 × 640 window: **no overlapping panels, every panel inside the window, every control ≥ 44 px** (36 px wide in
the small mouse window); portrait drawers. `DeviceRoutesTest` covers the agenda and the device snapshot.
