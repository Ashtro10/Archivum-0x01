# CLU portable (external drive)

CLU can run from an external SSD or USB drive, carrying its memory, conversations, AI family, agents, skills,
Project Evolve versions, documents and settings with it to another Windows computer.

## Using it

1. Download `CLU-Portable.zip` from the release and check its SHA-256 against `CLU-Portable.zip.sha256`.
2. Unzip it onto the drive, for example to `E:\CLU-Portable\`.
3. Run `clu-2.exe` from that folder. Keep `portable.flag` beside it: that file is what makes CLU portable.

Nothing needs installing, and no administrator rights are needed. The executable keeps its existing name
(`clu-2.exe`); renaming it needs your approval first.

## What goes where

All paths are worked out from where `clu-2.exe` is, each time it starts. Nothing depends on the drive letter, the
Windows user name, the computer's name or the original folder.

| On the drive | What it holds |
| ------------ | ------------- |
| `clu-2.exe`, `portable.flag`, `sidecar\`, `fcc\`, `roamies-*.exe` | The program, as the installer lays it out |
| `data\CLU 2\Data\` | Settings, memory, conversations, diary, people, documents, logs, the image engine and voice models, Project Evolve (`evolution\`) |
| `data\CLU 2\Agents\` | The AI family's and the agents' folders, identities and histories |
| `data\.gg\` | Sign-ins (the same file an installed CLU keeps in your home folder) |
| `cache\webview\` | The panel's browser profile (an installed CLU keeps it in AppData) |
| `cache\tmp\` | Temporary files |
| `exports\Pictures\` | Pictures CLU makes |

The brief's suggested layout (`data\database`, `data\memory`, …) is met by this existing layout rather than a new one.
An installed CLU uses exactly the same structure in your home folder, so moving between the two needs no conversion,
and no existing data path changed.

**Your own files stay on the host computer.** CLU's file tools work in that computer's home folder, under the same
safety rules as an installed CLU. CLU's own state never goes there.

## On another computer

- **At start:** CLU detects the machine again and uses what that computer has.
- **Local models:** a local model server such as Ollama is a separate program installed on each computer, so its
  models don't travel with the drive. Without one, CLU falls back to a cloud provider you've configured, or says so.
- **Image and voice engines:** the ones CLU downloads itself travel on the drive. The image engine's Vulkan build
  only works where the computer supports it; otherwise it uses the CPU build.
- **WebView2:** required. It's part of Windows 11. If a computer lacks it, the panel can't open.

## Safety of the data

- **Writes:** every file is written atomically (a temporary file, flushed to disk, then renamed), with a backup
  copy read if the main one is damaged. Unplugging the drive mid-write leaves the previous version, not a corrupted
  file. CLU uses JSON files, not SQLite, so there is no database journal to checkpoint.
- **Before unplugging:** quit CLU from its tray menu first.
- **If the drive can't be written** (read-only, or blocked by a policy), CLU says so and closes. It never falls back
  to saving on the host.

## Limits (not hidden)

- **School and work computers:** policies (AppLocker, WDAC, blocked removable-drive execution) may stop
  `clu-2.exe` running from a drive. CLU doesn't try to get around that. If Windows refuses to start it, that
  computer doesn't allow portable programs.
- **Encryption:** the drive's data is not encrypted by CLU yet. Use BitLocker To Go on the drive (it unlocks with a
  password on any Windows PC) until CLU's own master-password encryption exists.
- **Passwords:** keep them in an encrypted password manager (KeePass or Bitwarden), not in CLU's memory.
- **What was tested:** Windows CI ran the package from its own folder, under a different drive letter (`subst`), and
  after moving the whole folder, and checked that nothing of CLU's changed on the host. It has **not** been tested on
  a second physical computer, a real external SSD, or a restricted non-administrator account.
