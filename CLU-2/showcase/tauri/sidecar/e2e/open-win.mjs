// CLU Stage 7, on Windows CI: "Open YouTube." through CLU's own path (actionAsked, the deterministic fast path, then
// winOpen, the open tool's Windows opener), and the result observed: a browser process whose command line has the
// YouTube address. Routing alone isn't counted: the browser has to start. Exit 0 only when it did.
import { execFileSync } from 'node:child_process';
import { actionAsked } from '../actions.mjs';
import { winOpen } from '../tools.mjs';

const BROWSERS = /^(msedge|chrome|firefox|brave|opera)\.exe$/i;
const procs = () => {
  const out = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', "Get-CimInstance Win32_Process | ForEach-Object { $_.ProcessId.ToString() + '|' + $_.Name + '|' + $_.CommandLine }"], { encoding: 'utf8', maxBuffer: 64 << 20 });
  return out.split(/\r?\n/).filter(Boolean).map((l) => { const [pid, name, ...cmd] = l.split('|'); return { pid: Number(pid), name, cmd: cmd.join('|') }; });
};
const asked = actionAsked('Open YouTube.');
console.log('routed:', JSON.stringify(asked));
if (!asked || !/youtube\.com/i.test(JSON.stringify(asked))) { console.error('FAIL: "Open YouTube." was not routed to youtube.com'); process.exit(1); }
const target = asked.target ?? asked.url ?? Object.values(asked).find((v) => typeof v === 'string' && /youtube\.com/i.test(v));
const before = new Set(procs().map((p) => p.pid));
const t0 = Date.now();
const r = await winOpen(target);
console.log('winOpen:', JSON.stringify({ err: r?.err ?? null, stderr: String(r?.stderr ?? '').slice(0, 300) }), `${Date.now() - t0} ms`);
let seen = null;
for (let i = 0; i < 40 && !seen; i++) {
  await new Promise((res) => setTimeout(res, 750));
  seen = procs().find((p) => !before.has(p.pid) && BROWSERS.test(p.name) && /youtube\.com/i.test(p.cmd));
}
if (!seen) {
  const any = procs().filter((p) => !before.has(p.pid) && BROWSERS.test(p.name));
  console.error(`FAIL: no browser started with youtube.com in 30 s (new browser processes: ${any.length}${any[0] ? `, e.g. ${any[0].name}: ${any[0].cmd.slice(0, 200)}` : ''})`);
  process.exit(1);
}
console.log(`PASS: ${seen.name} (pid ${seen.pid}) started with: ${seen.cmd.slice(0, 240)} — ${Date.now() - t0} ms after the request`);
try { execFileSync('taskkill', ['/F', '/T', '/PID', String(seen.pid)]); } catch {}
