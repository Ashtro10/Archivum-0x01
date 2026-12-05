# CLU 2

<p align="center">
  <img src="showcase/panel/assets/ashtro-avatar.png" width="128" alt="Ashtro, as a Bit-inspired pixel-art avatar">
</p>

<p align="center"><strong>CLU 2 by Ashtro: a desktop companion that lives on your screen.</strong></p>

CLU 2 stays by your cursor, answers what you ask by text or voice, keeps track of what you said you'd do, draws on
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

1. Download `CLU-2-Setup.exe` from the latest successful **CLU 2 Windows installer** run on
   [GitHub Actions](https://github.com/Ashtro10/Archivum-0x01/actions) (the `CLU-2-Setup` artifact), and run it.
2. Open the panel from the tray icon → Model. Connect a provider in Free Claude Code's Admin page
   (Model → Accounts → Free Claude Code → Admin), or a model on this computer (Ollama, LM Studio), or a GLM key.
3. Local models: load them with a context of 32k tokens or more. CLU 2's requests don't fit in a smaller one.

The wake phrase is "Hey Roamies" for now (see [CHANGES.md](CHANGES.md)); a wake name of your own can be set in
Listening → Wake Word Name.

## Facts and sources

A question about a named thing is searched before the model answers, and the answer is checked against what was
actually read: names must be paired the way the sources pair them, rows of a list that no source mentions are
taken out, and an answer that isn't supported is replaced by an "Insufficient evidence" result saying what was
searched and what wasn't found. Details and limits: [TEST-REPORT.md](TEST-REPORT.md).

## Updates

Update checks are off: CLU 2 doesn't have its own signed update feed yet. New versions are built on this
repository's GitHub Actions.

## Uninstall (Windows)

1. Turn off **Open at login** (panel > Behavior), then uninstall CLU 2 from Settings > Apps.
2. Delete the `%USERPROFILE%\CLU 2` folder (settings, memory, chats, skills and what agents made). Keep
   `%USERPROFILE%\.gg\auth.json` if you use GG Coder.
3. Delete the speech and voice model folder, `%LOCALAPPDATA%\CLU 2\models` (Supertonic 3 is in `supertonic-3`, or
   in the folder you picked under Speaking → Voice files).

## Contributing

Bug reports and ideas: [open an issue](https://github.com/Ashtro10/Archivum-0x01/issues).
