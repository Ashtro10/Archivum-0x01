# CLU

<p align="center">
  <img src="showcase/panel/assets/ashtro-avatar.png" width="128" alt="Ashtro, as a Bit-inspired pixel-art avatar">
</p>

<p align="center"><strong>CLU by Ashtro: a desktop companion that lives on your screen.</strong></p>

CLU stays by your cursor, answers what you ask by text or voice, keeps track of what you said you'd do, draws on
your screen to show you things, and, when you allow it, works with your files and apps. Its AI runs through a bundled
[Free Claude Code](https://github.com/Alishahryar1/free-claude-code) proxy, a model on your own computer (Ollama or
LM Studio), or GLM online, chosen automatically at each request.

- How to build it: [BUILD.md](BUILD.md)
- Its voice (Supertonic 3, offline, on your computer): [VOICE.md](VOICE.md)
- What was tested, and what still isn't right: [TEST-REPORT.md](TEST-REPORT.md)
- What changed, file by file: [CHANGES.md](CHANGES.md)
- Privacy: [PRIVACY.md](PRIVACY.md) · Security: [SECURITY.md](SECURITY.md)
- License: [AGPL-3.0](LICENSE) · Provenance and third-party notices: [UPSTREAM.md](UPSTREAM.md), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)

## Get started (Windows)

1. Download **[CLU-Setup.exe](https://github.com/Ashtro10/Archivum-0x01/releases/download/clu-dev/CLU-Setup.exe)**
   (the latest development build that passed every Windows check; its release page lists the commit and SHA-256)
   and run it. Stable versions, when there are any, are on the [Releases](https://github.com/Ashtro10/Archivum-0x01/releases)
   page. The installer isn't code-signed, so Windows SmartScreen may ask you to confirm (More info, then Run anyway).
2. Open the panel from the tray icon → Model. Connect a provider in Free Claude Code's Admin page
   (Model → Accounts → Free Claude Code → Admin), or a model on this computer (Ollama, LM Studio), or a GLM key.
3. Local models: load them with a context of 32k tokens or more. CLU's requests don't fit in a smaller one.

The wake phrase is "Hey Roamies" for now (see [CHANGES.md](CHANGES.md)); a wake name of your own can be set in
Listening → Wake Word Name.

## Facts and sources

A question about a named thing is searched before the model answers, and the answer is checked against what was
actually read: names must be paired the way the sources pair them, rows of a list that no source mentions are
taken out, and an answer that isn't supported is replaced by an "Insufficient evidence" result saying what was
searched and what wasn't found. Details and limits: [TEST-REPORT.md](TEST-REPORT.md).

## Updates

Update checks are off: CLU doesn't have its own signed update feed yet. New versions are built on this
repository's GitHub Actions.

## Installing over "CLU 2" (Windows)

The app used to install as "CLU 2". It now installs as "CLU", in `%LOCALAPPDATA%\CLU`, with its own Start menu entry
and its own Apps & Features entry. The installer doesn't recognise the old "CLU 2" install as the same app, so it
doesn't replace it: the two sit side by side until you uninstall "CLU 2" from Settings > Apps.

- Both use the same data, so your settings, memory, chats, skills and agents carry over. The data folder keeps its
  old name, `%USERPROFILE%\CLU 2`, until a safe migration exists.
- Don't run both at once: they would share that data and the same proxy port.
- If "Open at login" was on in "CLU 2", turn it off there before uninstalling it, and turn it on again in CLU.
- Uninstalling "CLU 2" leaves the data folder alone, so CLU keeps working.

## Uninstall (Windows)

1. Turn off **Open at login** (panel > Behavior), then uninstall CLU from Settings > Apps.
2. Delete the `%USERPROFILE%\CLU 2` folder (settings, memory, chats, skills and what agents made). Keep
   `%USERPROFILE%\.gg\auth.json` if you use GG Coder.
3. Delete the speech and voice model folder, `%LOCALAPPDATA%\CLU 2\models` (Supertonic 3 is in `supertonic-3`, or
   in the folder you picked under Speaking → Voice files).

## Contributing

Bug reports and ideas: [open an issue](https://github.com/Ashtro10/Archivum-0x01/issues).
