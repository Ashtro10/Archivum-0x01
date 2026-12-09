# Subsystem 3: capabilities, tools and agent management

Ported from the original CLU (Kotlin, branch `claude/clu-android-ai-build-5cspi2`):

- **Agents > Tools:** `ToolSwitches` in `Orchestrator.kt`, and the broker's `TOOL_DISABLED` refusal in `Broker.kt`.
- **Agents > Activity:** `AuditLog` in `Audit.kt`, an append-only, hash-chained record with `verify()`.

## What it does now

### Abilities → Tools (new tab)
- Lists every tool CLU has, with:
  - its description;
  - which background agents use it (Scout and Reviewer, Builder and Writer, Tidier);
  - how often it ran, failed or was refused;
  - its last result, in a few words.
- Each tool has an on/off switch, like the original's tool switches.
- A tool that is switched off:
  - isn't offered to the model: not in the full agent, not in the version for models on this computer, not in Lite mode;
  - isn't given to background agents (passed in the agent's start message and filtered in `agentrun.mjs`);
  - is refused if called anyway. The tool guard throws "switched off in Abilities → Tools", the equivalent of the original's `TOOL_DISABLED`.
- Turning a tool on or off rebuilds the cached agent, so the next request already reflects it.
- `plan_steps` and `about_roamies` are always on. CLU needs the first to show steps and the second to describe itself. The original also kept core tools out of the switches.
- Filters: All, Used, Off.

### Abilities → Activity (new tab)
- The record of every tool run by CLU or a background agent, and every switch change, newest first.
- Filters: kind (tool runs, failed or refused, switches) and who (CLU, agents). Plus a search box.
- **Check the record** recomputes the hash chain the way the original's `AuditLog.verify()` does. It names the first record that was changed, removed, reordered or damaged.
- Recomputing a changed line's own hash doesn't hide it, because the next line no longer follows it.

### Capability report
- `about_roamies` now ends with a "What CLU can do now" section, generated from the registered tools and their real usage:
  - how many tools there are, and which are switched off;
  - the most-used tools, with failures;
  - what each kind of agent gets.
- No new tool was added and no prompt changed, so requests are unchanged.

## Storage and privacy
- **Files:**
  - `Data/tool-stats.json`: usage per tool, plus the list of switched-off tools.
  - `Data/activity-record.jsonl`: one JSON line per event, appended, never rewritten.
  - Both are in CLU's data folder, which CLU's own file tools can't write (`safety.mjs`, with a test case for each).
- **What a record line holds:** the tool's name, who ran it, the result kind, and the short past-tense line from `activity.describe()`. That line names at most a file, app or site ("Read plans.md", "Read example.com", "Ran a command").
  - Never kept: arguments, full paths, commands, typed text, query strings, or tool results.
  - The tests check this with a secret path, an SSH key command and a token in a URL. The real-sidecar run checks it with a real file in a private folder.
- **The Recent Activity switch** (General) is respected. While it is off, tool runs are not written to the record.
  - Usage counts are still kept, since they hold no content.
  - Switch changes are still recorded, because they are your own permission changes, as in the original.
- **Nothing from the record reaches a prompt.** The capability report uses only tool names and counts.
- **Companions are unchanged.** ISHA and MALVEX still can't run any tool, and a refused attempt is counted as "refused".

## Deviations from the original, and why
- **Agent folder roots** (the original's Permissions tab: workspace and extra folders, grants, revoke) are **not ported**. CLU's current file permissions:
  - agents write freely in their own folder;
  - overwriting anything elsewhere in the home folder asks you first.

  Porting roots would change that boundary, so it needs your decision.
- **The original's Capabilities view** (self-built experiences) is part of the self-development design, which isn't authorized yet. It is not implemented.
- **Storage format:** the original kept the audit record in SQLite with triggers that refuse UPDATE and DELETE. This is a JSON Lines file, per your storage decision, so the chain is what makes tampering visible.

## Tests

### Unit tests: `test/toolrecord.test.mjs` (new)
- Usage counting, and who ran each tool.
- No path, command, query string or secret in either file.
- The chain check finds every kind of tamper: changed, removed, reordered, damaged and re-hashed lines.
- The chain continues after a restart.
- Switches are kept and recorded as yours; always-on tools refuse to switch off.
- With Recent Activity off, tool runs are not recorded.
- The kind, who and search filters work.
- A switched-off tool is hidden from the full, local and Lite tool lists, refused by the guard, and withheld from agents.
- The record never reaches a request.
- Tools can't write either file.

Existing tests were updated for the manual now listing five Abilities tabs, and for the documents rule now also checking switches. `test/safety.test.mjs` gained two BLOCK cases.

**Result:** the full suite (`npm test`) passes.

### Panel UI check (`e2e/ui-check.cjs`)
- Covers: usage and the last result; always-on tools; the switch; the Off filter; the switch shown as yours in Activity; the who and kind filters; search keeping focus; and Check the record.
- **Result:** passed. **This runs against the panel's built-in sample data, not the real app.**

### Real sidecar with a scripted stand-in model (not a real AI model)
| Check | Result |
|---|---|
| `read_file` of a real file, then a missing one | Counted (2 runs, 1 failed). Recorded as "Read plans.md" and "Read missing.md" by CLU |
| Path or file contents in the record or usage file | None |
| `read_file` switched off | Not in the next request's tools. Called anyway, it isn't run ("Unknown tool") |
| `list_files` off, then a background agent | Not in any of the agent's requests |
| `list_files` back on, another agent | The agent got it, used it, and the run was recorded as `agent:researcher` |
| Switch changes | All four recorded, as yours |
| `about_roamies` | Ends with the capability report, with real counts |
| Check the record | "All 11 records are intact." |
| After one record was hand-edited | "Record #2 was changed." |

## Speed
- With no tool switched off, the tool list, system prompt and every tool description are the same as before. Requests therefore don't change; this follows from the construction and was not separately measured.
- Recording costs one small file append per tool run. Usage counts are saved at most every 0.4 s.
- The newest 500 records are kept in memory for the panel, so it doesn't re-read the file on each update.

## Not verified
- The installed Windows build.
- A real AI model choosing tools with some switched off.
- How the record file behaves over months. It grows by about 200 bytes per tool run, and nothing trims it, by design, as in the original.
