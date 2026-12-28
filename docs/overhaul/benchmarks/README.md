# CLU device benchmark

Run it on the computer CLU runs on (the EliteBook), with CLU set up and its model server running:

```
cd CLU-2/showcase/tauri/sidecar
npm ci
npm run bench:device                 # quick: about 23 tasks, one trial
npm run bench:device -- --set full   # the full set: 65 tasks, three trials (long on a CPU model)
npm run bench:device -- --only web,research
```

- **What it uses:** your configured model and model server, on a temporary copy of your CLU folder. Your real memory, conversations and settings are never written to, and the copy is deleted afterwards.
- **What it doesn't do:** it downloads nothing and changes no settings; voice is off in the copy. Confirmation questions get the safe answer ("Don't allow").
- **Results:** `device-<date>.json` (every task, every stage) and `device-<date>.md` (the summary), in this folder.
- **What they contain:** timings, prompt sizes, counts, hardware names and pass/fail checks on the fixed questions. They hold no answers, memory, keys or account details, so they're safe to commit.

## Safety (round 4.1)

- **Local models only:** the configured model must be on a model server on this computer (127.0.0.1, localhost or ::1). A model through Free Claude Code counts only when Free Claude Code passes it to Ollama, LM Studio or llama.cpp. Otherwise the benchmark stops before it starts and says why; nothing is copied or run.
- **The benchmark's settings copy:** it turns off automatic routing, the online model, backups, heavy-job models, sub-agents and automatic delegation, plus voice and sound. The results list what was turned off (`safety.turnedOffInCopy`). Your real settings are never written.
- **Credentials:** the benchmark's sidecar runs with its home folder set to the temporary folder. It gets only the selected local server's own credential, so it can't reach your sign-ins or API keys (`~/.gg/auth.json`). Your real credentials file is never written.
- **What is copied:** only `Data` (without the voice model, logs, backups, caches or pictures) and `Skills`. Never `.git`, `node_modules`, build outputs, your working folder's projects or agents' runs.
- **Web search:** it still uses the normal search engines; only your conversation and memory stay away from hosted models.
- **Cleanup:** the sidecar, the GPU counter reader and the samplers stop, and the temporary folder is removed, however the benchmark ends: finished, an error, or Ctrl+C. If the folder can't be removed, it says so and where it is.
- **Tasks that run out of time** (15 minutes each): the task is closed first, so nothing more counts for it. Then it gets Stop, as you would press it, and is waited for. A sidecar that doesn't end the request is restarted. The result records `timedOut`, how it was ended (`stopped`), and the time limit. Each task's figures come from its own request (`turn`), so a late reply never counts towards the next task.
- **Side effect of the separate home folder:** the tool tasks look in the temporary home folder. "Find files … in my Documents" searches an empty folder, which is safer, and it is still a full tool request for timing.

## What is measured

- **Per task, from CLU's own stage log** (milliseconds from the message):
  - routing (`classified`), context (memory retrieval included), `sent`;
  - the model call's start, its response `headers`, the `firstReasoning` event, the first visible words (`firstText`), and the end;
  - the prompt's parts in characters (system instructions, tool definitions, history, the message) and estimated tokens (characters / 3.6), with the server's own token counts when it reports them;
  - the number of model calls.
- **Web research:** the engines, the reference-wiki fallback, fetching pages, picking passages and building the evidence, each timed (`research_timing`).
- **The whole computer:** CPU and RAM, sampled every 0.5 s. On Windows, GPU engine utilisation (3D and compute) and the GPU's shared and dedicated memory, from Windows performance counters (`typeperf`; the counter names are the English ones).
- **Hardware:**
  - the CPU, RAM and GPUs (`Win32_VideoController`);
  - devices whose names say NPU, IPU or Neural (finding one doesn't mean anything uses it);
  - the Vulkan devices `vulkaninfo` lists, if it is installed;
  - with Ollama: its version, how much of the loaded model is in GPU memory (`gpuShare`), and the Ollama settings in your user environment (flash attention, KV-cache type, parallel slots, Vulkan).
- **Cold and warm:** with Ollama, the first trial of each task set starts with the model unloaded; "warm" figures leave those out.

The task set (`e2e/devbench.mjs`, `TASKS`):

| Task type | Count |
|---|---|
| Greetings and identity | 10 |
| Ordinary questions | 10 |
| Factual questions, checked | 10 |
| Reasoning questions, checked | 10 |
| Web searches | 10 |
| Multi-step research tasks | 5 |
| Read-only tool tasks | 5 |
| Follow-ups in one conversation | 5 |
