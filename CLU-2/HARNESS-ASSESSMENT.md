# DeepSeek Harness as an optional specialist for CLU 2: assessment

Decision requested: whether to add DeepSeek Harness as an optional worker that CLU 2 can delegate to. **No code has
been changed.** CLU 2's own agent stays the primary system in every option below.

What was examined: CLU 2's code at `f8636c3`; DeepSeek Harness's repository at commit `841f76d` (2026-11-28) and its
published npm package `@deepseek-ai/dsh@0.2.2-rc.5`, installed and run in a scratch folder (headless mode, through
CLU 2's bundled Free Claude Code, with a stand-in model). Measurements below come from that run, not from documentation.

## 1. CLU 2's existing agent architecture

CLU 2 is Roamies' custom agent, not a third-party framework:

| Part | Implementation |
| --- | --- |
| Model calls and providers | Ken Kai's gg-framework (`@kenkaiiii/gg-ai`, `gg-core`): Anthropic, OpenAI, Gemini, local servers (Ollama, LM Studio, Free Claude Code, any OpenAI-compatible server) |
| Agent loop | `@kenkaiiii/gg-agent` (`Agent`), driven by `sidekick.mjs`; with a Claude sign-in, Claude Code runs the loop instead (`claudecode.mjs`, Anthropic's Agent SDK) with CLU 2's tools served over MCP |
| Tools | `tools.mjs`: 36 tools (screen, apps, drawing, files, commands, web research, memory, reminders, jobs, skills, MCP connections); every tool that touches files, commands, links or other apps goes through `safety.mjs` |
| Model routing | `route.mjs`, `limits.mjs`: one selected model, up to two backups (free, local models only), per-job "hybrid" models; failover announced by the app |
| Delegation today | **Background agents** (`agents.mjs`, `agentrun.mjs`): each runs as its own forked Node process in its own folder, with read/list/search/write files, run commands, web search and fetch; **subagents** (`subagents.mjs`): five specialists (Scout, Builder, Writer, Reviewer, Tidier) that run as background agents on models the user picks |
| Agent limits already enforced | 3 agents at once, **only 1 on a local model**, 30 minutes and 80 turns each, a heartbeat every minute, stopped when stuck 3 minutes |
| Agent safety | The agent's tools run through `safety.mjs` in its own process; anything outside its folder, deleting, installing or risky asks the user; model credentials are requested from the sidecar over IPC when needed (the agent process otherwise inherits the sidecar's environment) |
| Tasks | Commitments and reminders (`store.mjs`), scheduled jobs that run background agents (`jobs.mjs`), learned and installed skills (`skills.mjs`) |

Actual limitations, from this project's tests and code:

- **Speed on a local CPU model**: every Full-mode request carries ~12,100 tokens (9,009 of them tool definitions); on a
  4-core CPU that took 8.5–13 minutes to read before any answer (`TEST-REPORT.md`). This is a model and hardware
  limit; no agent framework removes it.
- **File editing is whole-file**: `write_file` creates or overwrites; there is no targeted edit (replace a passage),
  no glob search, no language-server help. Large code changes are clumsy for a model.
- **Planning is light**: `plan_steps` shows steps; there's no persistent goal, to-do list or multi-step workflow that
  survives across turns of a long task, and no compaction tuned for long coding sessions beyond fitting the window.
- **Research retrieval** (open issues in `TEST-REPORT.md`) is a search and reading problem, not an agent-loop one.

## 2. What DeepSeek Harness actually provides

| | Finding | Source |
| --- | --- | --- |
| What it is | An open-source agent harness by DeepSeek AI, "everything is a plugin", built on Cordis | README |
| Maturity | **Developer preview**: "THERE WILL BE COMPATIBILITY-BREAKING CHANGES"; npm version 0.2.2-rc.5, 49 releases, 0.2.3 alphas already out | README, npm |
| Safety status | "experimental developer-preview software … has not undergone a security audit and must not be treated as secure"; recommends "a disposable virtual machine, container, or dedicated environment" | SAFETY.md |
| License | MIT (third-party licenses listed in its notices) | LICENSE |
| Ways to run it | Web UI (`dsh web`), terminal UI, **headless** (`dsh --profile headless --json "<task>"`: one task, events on stdout, then exits), **ACP** server over stdio (`dsh --profile acp`), Python/TypeScript SDK | docs/cli-help.md |
| Tools in a headless run | 22 tools: `bash`, `read`, `write`, `edit`, `glob`, `grep`, `read_image`, `subagent`, `subagent_fork`, `workflow`, `todo_write`, goals, background jobs, skills, `working_directory`, messaging between agents | measured (request body) |
| Model providers | Its own DeepSeek API-key and DeepSeek-account routes, or any provider through pi-ai, including OpenAI-compatible gateways. Free Claude Code ships a launcher (`fcc-dsh`) that points it at FCC and switches off the DeepSeek-only plugins and Harness's own web tools | packages/llm, FCC `dsh_config.py` |
| Sandbox | Governs **file writes only**: "network and process visibility are outside" it. Linux bubblewrap/Landlock, macOS Seatbelt, **Windows: ACL restricted token with partial enforcement** (reads are unconfined, hard-link gaps, extra directory grants ignored by subprocesses) | docs/subsystems/sandbox.md |
| Permissions | Presets (`read-only`, `workspace-write`, `danger-full-access`), approval policy `ask` or `never`; over ACP, each permission prompt goes to the client to answer. ACP does **not** support client-side files or terminals: Harness does its own file and shell work | packages/acp |
| Telemetry | **On by default** where the profile includes it (OpenTelemetry export); any `DSH_TELEMETRY_DISABLED` value turns it off; its exporter ignores proxy settings | app-boot, docs |
| Official DeepSeek route | Adds `x-deepseek-harness-` headers and the list of installed plugin packages to requests sent to DeepSeek's API (not used through FCC) | packages/llm |

## 3. Capabilities CLU 2 would gain

Real, for coding-type tasks only:

- A targeted `edit` tool, `glob` and `grep`, and an optional language-server plugin: better at changing existing code
  than `write_file`.
- Long-task structure: goals, a to-do list, workflows, background jobs, and its own subagents and context compaction.
- A second, independently developed agent loop to hand a coding task to.

Not gained: anything about the screen, apps, drawing, voice, memory or reminders (those stay CLU 2's); speed on a local
model (the model is the bottleneck; see section 5); better research (its web tools are switched off through FCC, and
the research problems are in search and page reading).

## 4. Integration complexity and compatibility

| | Assessment |
| --- | --- |
| Model access | **Compatible, verified.** Headless Harness ran through CLU 2's FCC (OpenAI Responses route) with FCC's own launcher config: one task, one model request, `final` event, exit 0 |
| Runtime | Node ≥ 24.9.0 for the npm package (the repository asks for ≥ 24.22.3); CLU 2 bundles Node 24.22.2: fine for the package today, not for the source tree |
| Install size | **1.3 GB** (`node_modules`, 1,413 packages; 933 MB of it Harness's own plugins), against CLU 2's 89.5 MB installer; native modules (`node-pty`, a speech engine) |
| Dependency health | `npm audit`: **75 known vulnerabilities (74 moderate, 1 high)** in that tree |
| Interface churn | Pre-1.0 with breaking changes announced: the adapter would need re-testing on every Harness update and a pinned version |
| Hook in CLU 2 | Small: a new "runner" beside `agentrun.mjs`, launched by the existing agents manager, so it inherits its limits, folder, corner row and stop button. CLU 2's own agent loop, tools and routing stay as they are |
| Estimated work | Adapter (ACP client, permission bridge, event mapping) ~1–2 weeks with tests; on-demand install and version pinning ~2–3 days; Windows resource limits (Job Object in the Rust shell) ~2–3 days; then ongoing upkeep per Harness release |

## 5. Local resource consumption (measured)

| | Harness | For comparison |
| --- | --- | --- |
| Disk | 1.3 GB once installed | CLU 2: 89.5 MB installer; its bundled FCC alone is 194 MB unpacked |
| Memory while running a one-step task | ~250 MB peak (Node), no model on the laptop | CLU 2 sidecar 166–374 MB; a local 4B model 8.0 GB |
| Start-up to finished (one step, stand-in model) | 3.0 s | — |
| Tokens per request | **~5,800** (22 tools: 4,874; system prompt 527) | CLU 2 Full ~12,100; Lite ~2,070 |
| When idle | nothing, if started per task and ended after it | — |

On your laptop with a local model, a Harness request would take roughly half of a CLU 2 Full-mode request to read
(5,800 vs 12,100 tokens), but tasks take many steps, and it shares the same model: running it beside CLU 2's own local
model work would compete for the same CPU, GPU and the 8 GB the model occupies. It has to take CLU 2's single local
agent slot, not add a second.

## 6. Operating and API costs

- Software: free (MIT).
- Models: whatever provider it is pointed at. **Through CLU 2's FCC (the only route this design allows), it costs what
  that FCC model costs**: a local model is free (electricity, time); a free cloud tier is free within that provider's
  limits; a paid key in FCC is paid. Long agent tasks make many requests, so they reach free-tier limits sooner.
- Harness's own DeepSeek routes (DeepSeek API key or account) are a separate, paid-per-use service and must stay
  switched off in the adapter's configuration (FCC's launcher config already disables them).
- No mandatory paid dependency is introduced if the adapter only ever uses FCC.

## 7. Security implications

- **Its file and shell work bypasses CLU 2's `safety.mjs`.** CLU 2's agents check every tool call against its rules;
  Harness's `bash`, `write` and `edit` would run under Harness's own approvals and sandbox instead.
- **On Windows its sandbox can't stop reads**: a command it runs could read anything the user can, including
  `~/.gg/auth.json` (CLU 2's sign-ins and keys) and `~/.fcc/.env` (FCC's provider keys), and the sandbox doesn't govern
  network access, so it could send what it read anywhere.
- Unaudited, by its own statement; third-party plugins are a further risk (its plugin market should stay off).
- Telemetry is on unless disabled.
- Mitigations available: answer every permission prompt from CLU 2 (ACP) with `safety.mjs` and the user's yes/no;
  run in a workspace folder only; strip the environment of keys (pass only FCC's local token); disable Harness's
  `bash` tool, or run it as a separate low-privilege Windows user. None of these closes the unconfined-read gap
  completely while Harness runs commands as the user.

## 8. Recommended adapter design (if approved)

```
CLU 2 chat (gg-agent, the master)
  └─ send_agent (existing tool) ── CLU 2 decides to delegate a coding task
       └─ agents manager (existing: limits, folder, corner row, stop)
            ├─ agentrun.mjs            (default: CLU 2's own agent)
            └─ harnessrun.mjs (new)    only if Harness is enabled and installed
                 └─ dsh --profile acp  (child process, started per task, ended after)
                      ├─ model: CLU 2's FCC only (Responses route), DeepSeek routes and web tools off
                      ├─ workspace: the agent's own folder; no other directories
                      ├─ permission prompts → CLU 2: safety.mjs, then the user's yes/no
                      ├─ optional: CLU 2's research and safe file tools offered over MCP
                      └─ env: only FCC's address and local token; DSH_TELEMETRY_DISABLED=1
```

- **Off by default**: a setting under the Model page's Subagents, "Use DeepSeek Harness for coding tasks", off until
  turned on; turning it on downloads a pinned version into `~/CLU 2/Tools/dsh` (not part of the installer).
- **CLU 2 decides**: only `send_agent` with a coding brief, when the setting is on, goes to Harness; everything else,
  and every case where Harness is missing, fails or times out, uses CLU 2's own agent (the fallback is the existing
  path, unchanged).
- **Resources**: counts against the existing agent limits (3 at once, 1 on a local model); its own limits on top,
  configurable: time (default 30 minutes), memory (Node heap cap, plus a Windows Job Object memory and CPU cap set by
  the Rust shell), and steps; ended when the task finishes, idles, is stopped, or CLU 2 quits.
- **Results**: the ACP final message and the files in its folder come back as an ordinary agent result; CLU 2's chat
  model reads it and answers the user, saying it came from the Harness specialist.

## 9. Disabling or removing it

- Turn the setting off: CLU 2 stops sending tasks to Harness at once; its own agent takes every task, as today.
- Remove: delete `~/CLU 2/Tools/dsh` (or a "Remove" button beside the setting); nothing else in CLU 2 depends on it.
- In code, the adapter is one runner file plus a setting; removing those restores today's behaviour exactly. No change
  to CLU 2's agent loop, tools, routing, FCC, Ollama, Lite/Full modes, memory or research.

## Recommendation

**Not worthwhile now.** Revisit when Harness reaches a stable 1.0 with an audited sandbox.

The one real gain is better tools for long coding tasks (targeted edits, glob and grep, goals and workflows). Against
it, measured:

1. It doesn't address CLU 2's actual bottlenecks: local-model speed and research retrieval.
2. Its file and shell work would run outside CLU 2's safety checks, under a sandbox its authors call unaudited and that
   can't confine reads on Windows, next to the files that hold CLU 2's and FCC's keys.
3. 1.3 GB, 1,413 packages and 75 known vulnerabilities for one optional feature, in a pre-1.0 project that announces
   breaking changes: a maintenance cost on every update.
4. CLU 2 already has the delegation pattern (background agents and subagents in their own processes, with limits).

The cheaper way to get the same benefit: give CLU 2's own background agents the two tools they lack, a targeted
`edit_file` (replace an exact passage) and a `find_files` glob, inside `safety.mjs` and the existing agent limits.
That is small, keeps every safety check, adds no dependencies, and can be measured with the existing end-to-end
harness. If you still want Harness after that, the adapter design above is the way to do it, behind a setting that is
off by default.

Waiting for your decision before changing any code.
