# Subsystem 5: device control and hand tracking

Ported from the original CLU (Kotlin and desktop shell, branch `claude/clu-android-ai-build-5cspi2`):

- **Hand tracking:**
  - `desktop/.../GesturePack.kt`: the verified MediaPipe download.
  - `shell/hand-gestures.js`: the gesture engine.
  - `shell/hands.html`, `hands.js` and `hands.css`: the camera page.
  - `desktop/src/test/ui/hand-gestures.test.js`: its tests.
- **Device control:**
  - `core/.../api/DeviceRoutes.kt`: the device snapshot and the agenda.
  - `app/.../tools/AndroidTools.kt`: `device.settings`, which opens a system settings screen; an app can't flip Wi-Fi itself.

## What it does now

### Hand tracking
- **General → Hand tracking** says plainly what will happen before anything is downloaded:
  - 17.6 MB;
  - from npm and Google;
  - MediaPipe 0.10.14, Apache-2.0;
  - every file checked against a pinned SHA-256;
  - the camera picture never leaves the computer.
- Nothing installs until you press **Download**. **Remove** deletes the files.
- **The download** (`gesturepack.mjs`):
  - The npm tarball must match npm's published SHA-512 integrity; otherwise it stops there and the model is never fetched.
  - Three files are read out of the tarball, then the model is fetched from Google.
  - Each file must match **the original's own SHA-256 pins**. Nothing unverified is kept or served.
  - The files live in `CLU 2/Data/Gesture`, which CLU's own tools can't write.
- **Open Hands** opens the camera page in your browser, served by CLU (`hands.mjs`):
  - on 127.0.0.1 only, and only while it's open; it stops after 30 minutes unused;
  - the address carries a one-time code, exchanged for a token that only that tab holds;
  - the Host and Origin headers are checked, so another website can't reach it through DNS rebinding or a form;
  - strict Content-Security-Policy.

  The original likewise served its pages from its own local server with a one-time code.
- **The page** (`hands/hands.js`, the original's, adapted):
  - The gesture engine is **the original's, unchanged** (`hands/gestures.cjs`):
    - pinch with hysteresis and debounce;
    - poses;
    - adaptive smoothing;
    - tap, drag, and two-hand resize;
    - calibration.
  - The widgets show real CLU data:

    | Widget | Shows |
    |---|---|
    | CLU | state, model, character, agents working, open commitments |
    | Agenda | the original's agenda: commitments due today and tomorrow, overdue and undated counts |
    | This computer | the original's snapshot: battery, memory, storage, processors, uptime |
    | Time | the time and date |

  - **Calibrate** maps the reach of your hand to the whole screen. **Debug** draws the landmarks.
  - Widget positions, sizes and the calibration are kept in that browser.

### Device control
- **`device_status`:** the original's snapshot.
  - Battery from `/sys/class/power_supply` on Linux (as the original), `pmset` on macOS, and `Win32_Battery` on Windows.
  - Memory, storage of CLU's data drive, processors and uptime.
- **`open_settings`:** the desktop version of the original's `device.settings`.
  - Opens a fixed panel for Wi-Fi, Bluetooth, network, sound, display, battery, notifications, privacy, camera, microphone, storage or date and time, with the original's aliases ("wi fi", "brightness", "screen", "volume", …).
  - It uses Windows `ms-settings:`, macOS System Settings and GNOME Settings.
  - **It never changes a setting.** It tells you to switch it there, as the original did.
  - Only the fixed panel addresses can be opened: nothing from the request reaches a command.
- **Both tools are offered only when a request is about this computer** (battery, Wi-Fi, Bluetooth, disk space and the like), and for a few messages after one, so follow-ups work. Otherwise the tool list is unchanged.
- Conversation Mode now hands such requests to the full agent instead of answering without the tool.

## A bug in the original, fixed in the port
- The original's widget hit test used `document.elementsFromPoint`. That **skips elements with `pointer-events: none`**, and the widget layer has exactly that, so the page never takes the mouse.
- I confirmed this in Chromium: the call returns only `BODY` and `HTML` over a widget.
- So in the original, **tapping, grabbing and dragging a widget never did anything**. The original's UI test didn't cover dragging.
- The port tests each widget's own rectangle, topmost first.

## Not ported, and why
- **The original's Weather widget:** it needs a weather service and a home location, neither of which CLU has. I didn't add a new online service on my own.
- **The original's Applications widget:** it lists the self-built Capabilities, which belong to the self-development design you haven't authorized yet.
- **Flashlight, phone volume and dialling:** Android-only, with no desktop counterpart. CLU's own speech volume already exists on the Speaking page.
- **Moving the system cursor or clicking in other apps by hand gesture:** the original's Hands controlled only its own widgets. CLU's existing desktop control (`act_in_app` and the screen tools) is unchanged.

## Tests

### Unit tests
- **`test/gestures.test.mjs`:** **the original's own 11 gesture-engine tests**, unchanged except for the header. All pass.
- **`test/device.test.mjs` (new):**
  - settings panels by name and alias on all three platforms, with nothing else opening;
  - the battery on Linux, macOS and Windows, and no battery;
  - the snapshot, including this computer;
  - device tools only for device requests;
  - the Conversation Mode routing;
  - the gesture pack refuses a bad tarball, refuses a bad file, keeps nothing and never fetches the model after a failed tarball;
  - only pinned names are served;
  - the agenda;
  - the Hands server: wrong Host, wrong Origin, a wrong code that also burns the right one, a single-use code, a token needed for data, the CSP, only its own files, and that it stops;
  - the page is in the bundle, and the pack is in the protected data folder.

**Result:** the full suite (`npm test`) passes.

### Panel UI check
- Covers: the download is explained in full, and there is no Open Hands before installing.
- **Result:** passed. **This runs against the panel's built-in sample data, not the real app.**

### Real run, not simulated
- **The real install** through `gesturepack.mjs`, from npm and Google:
  - installed in 0.5 s;
  - npm's SHA-512 integrity and all four SHA-256 pins matched.
- **The real Hands page** from `hands.mjs`, in headless Chromium with a **fake camera** playing MediaPipe's own sample photo, which shows two hands:
  - it reached "tracking" in 1.8 s on the CPU path (no GPU here);
  - **both hands were detected in every processed frame (8 of 8), as open palms**;
  - the cursor ring followed the fingertip, and the hovered widget lit up;
  - all four widgets showed live data;
  - the one-time code was gone from the address;
  - no page errors; the only console line is MediaPipe's own startup notice.
- **Dragging:**
  - this was driven through the page's real gesture handler with engine-shaped events, because a still photo can't pinch;
  - the widget moved by exactly the hand's movement (−400, +100 px) and the layout was saved.
- **The real sidecar with a stand-in model:**
  - "Hello" was offered the same 38 tools as before;
  - "How is my battery doing?" and "Open the wifi settings" were offered 40.

## Not verified
- **A real camera and a real moving hand.** The detection ran on a photo through a fake camera; pinch and drag from a live hand weren't seen.
- **The installed Windows build**, including Windows opening the page in the default browser and the camera permission prompt there.
- **The settings panels and battery commands on macOS and Windows.** Their outputs were tested from fixed readings; the panels weren't opened on real systems.
