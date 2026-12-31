// CLU Stage 8: whether a model server on this computer is still working. While a model reads a long prompt nothing
// is sent back, so a fixed limit can't tell a slow model from a hung one: measured with a real Qwen3 4B on a 4-core
// CPU, Ollama was 88% through a 12,792-token prompt (23 tokens a second, slowing as it grew) when CLU's 531 s limit
// ended it. A server that's working uses the processor; a hung or idle one doesn't. So when the reading limit passes,
// the CPU time of the model server's processes over the last stretch decides: busy, wait on; idle, it has stalled.
import { execFile } from 'node:child_process';
import fs from 'node:fs';

// Process names of model servers (Ollama and its runner, llama.cpp, LM Studio, LocalAI, KoboldCpp, vLLM-style Python).
export const SERVER_NAMES = /^(ollama|ollama_llama_server|ollama-runner|llama-server|llama-cli|llama|lms|lm-studio|LM Studio|local-ai|koboldcpp|llamafile)(\.exe)?$/i;

const run = (cmd, args, ms = 8000) => new Promise((res) => execFile(cmd, args, { timeout: ms, windowsHide: true, maxBuffer: 8 << 20 }, (e, out) => res(e ? null : String(out))));

/** Seconds of CPU the model server's processes have used so far, or null when it can't be told. */
export async function serverCpuSeconds({ platform = process.platform, names = SERVER_NAMES, proc = '/proc', runFn = run } = {}) {
  try {
    if (platform === 'linux') {
      const hz = 100; let sum = 0, found = 0;
      for (const pid of fs.readdirSync(proc)) {
        if (!/^\d+$/.test(pid)) continue;
        let st; try { st = fs.readFileSync(`${proc}/${pid}/stat`, 'utf8'); } catch { continue; }
        const name = st.slice(st.indexOf('(') + 1, st.lastIndexOf(')')), rest = st.slice(st.lastIndexOf(')') + 2).split(' ');
        if (!names.test(name)) continue;
        sum += (Number(rest[11]) + Number(rest[12])) / hz; found++;
      }
      return found ? sum : null;
    }
    if (platform === 'win32') {
      const out = await runFn('powershell', ['-NoProfile', '-NonInteractive', '-Command', "Get-Process | ForEach-Object { $_.ProcessName + '|' + $_.TotalProcessorTime.TotalSeconds }"]);
      if (out == null) return null;
      let sum = 0, found = 0;
      for (const l of out.split(/\r?\n/)) { const [n, s] = l.split('|'); if (n && names.test(n.trim()) && Number.isFinite(Number(s))) { sum += Number(s); found++; } }
      return found ? sum : null;
    }
    const out = await runFn('ps', ['-Ao', 'comm=,time=']);
    if (out == null) return null;
    let sum = 0, found = 0;
    for (const l of out.split('\n')) {
      const m = /^\s*(.*\S)\s+(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)\s*$/.exec(l);
      if (!m || !names.test(m[1].split('/').pop())) continue;
      sum += (Number(m[2] ?? 0) * 86400) + (Number(m[3] ?? 0) * 3600) + Number(m[4]) * 60 + Number(m[5]); found++;
    }
    return found ? sum : null;
  } catch { return null; }
}

/**
 * A busy check for the watchdog: busy() → true when the server used at least `minCores` of a core since the last
 * call (or since it was made), false when it didn't, null when it can't be told.
 */
export function cpuBusyCheck({ sample = serverCpuSeconds, minCores = 0.25, now = () => Date.now() } = {}) {
  let last = null;
  const take = async () => { const s = await sample(); const t = now(); const prev = last; last = s == null ? null : { s, t }; return { prev, cur: last }; };
  take();
  return {
    async busy() {
      const { prev, cur } = await take();
      if (!prev || !cur) return null;
      const secs = (cur.t - prev.t) / 1000;
      return secs > 0 ? (cur.s - prev.s) / secs >= minCores : null;
    },
  };
}
