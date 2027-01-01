// CLU Project Evolve, round 3: the execution boundary for generated code (docs/evolve/ARCHITECTURE.md §2).
// Generated code never runs in CLU's process. It runs here, in its own child process, only behind a boundary the
// operating system enforces; when none can be set up, it doesn't run at all (boundary() says why).
//
// Linux: unshare -rn (its own network namespace: no network at all), prlimit (CPU seconds, address space), Node's
// permission model (--permission: files readable only in the candidate's folder, writable only in its data folder, no
// child processes, no worker threads, no native add-ons), a heap cap, an empty environment (no keys, no paths, no
// proxy), the candidate's folder as working directory, and a wall-clock limit after which the whole process group is
// killed. Windows (round 3b): roamies-sandbox.exe (src-tauri/sandbox-win), an AppContainer with no capabilities (no
// network, none of the user's files; the candidate's folder readable, its data folder writable) inside a Job Object
// (one process, memory and CPU-time caps, killed with the launcher, no clipboard or desktop), an environment of
// SystemRoot only, and the same Node permission flags inside. Found through ROAMIES_SANDBOX (the app sets it); without
// it, or if its check fails, generated code is refused there. Other platforms: refused.
//
// The network, when a skill needs it, never comes from inside: the code asks CLU over its stdin/stdout ("fetch"), and
// CLU's broker (passed in) fetches only from the hosts the user granted, through CLU's own URL checks.
// Protocol, one JSON object per line: CLU → child {type:'start', input} | {type:'fetched', id, ok, status, body,
// error}; child → CLU {type:'fetch', id, url, method} | {type:'log', text} | {type:'done', ok, result, error}.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const which = (cmd) => { for (const d of ['/usr/bin', '/bin', '/usr/local/bin', '/usr/sbin', '/sbin']) { const p = path.join(d, cmd); if (fs.existsSync(p)) return p; } return null; };
let cached = null;
// Windows: what the launcher gets (it passes these on, and only these: SystemRoot and the profile paths an app container
// needs to start; Windows points the temp and app-data ones at the container's own folders).
export const WIN_ENV = ['APPDATA', 'LOCALAPPDATA', 'SystemRoot', 'TEMP', 'TMP', 'USERPROFILE'];
const winEnv = () => Object.fromEntries(WIN_ENV.map((k) => [k, process.env[k]]).filter(([, v]) => v));

/** The boundary this computer can enforce: { kind: 'linux-ns' | 'none', reason, tools }. Probed once. */
export function boundary({ platform = process.platform, refresh = false } = {}) {
  if (cached && !refresh && platform === process.platform) return cached;
  let out;
  if (platform === 'linux') {
    const unshare = which('unshare'), prlimit = which('prlimit');
    if (!unshare || !prlimit) out = { kind: 'none', reason: `needs unshare and prlimit (found: ${[unshare && 'unshare', prlimit && 'prlimit'].filter(Boolean).join(', ') || 'neither'})` };
    else {
      const ns = spawnSync(unshare, ['-rn', process.execPath, '-e', "require('net').connect(9,'127.0.0.1').on('error',e=>{process.stdout.write(e.code||'err')}).on('connect',()=>process.stdout.write('OPEN'))"], { timeout: 8000, encoding: 'utf8' });
      const net = String(ns.stdout || '').trim();
      // In an empty namespace even the loopback is down: ENETUNREACH (or ECONNREFUSED on a loopback brought up).
      if (ns.status !== 0 || !/ENETUNREACH|ECONNREFUSED|EADDRNOTAVAIL|ENETDOWN/.test(net)) out = { kind: 'none', reason: `a separate network namespace isn't available here (${net || ns.error?.code || `exit ${ns.status}`})` };
      else out = { kind: 'linux-ns', reason: 'network namespace, resource limits and Node permissions', tools: { unshare, prlimit } };
    }
  } else if (platform === 'win32') {
    const helper = process.env.ROAMIES_SANDBOX || '';
    if (!helper || !fs.existsSync(helper)) out = { kind: 'none', reason: "the Windows sandbox helper (roamies-sandbox.exe) isn't installed, so generated code doesn't run here" };
    else {
      const c = spawnSync(helper, ['check'], { timeout: 15_000, encoding: 'utf8', windowsHide: true });
      let j = null; try { j = JSON.parse(String(c.stdout).trim()); } catch {}
      out = j?.ok ? { kind: 'win-appcontainer', reason: 'AppContainer, Job Object and Node permissions', tools: { helper } }
        : { kind: 'none', reason: `the Windows sandbox couldn't be set up here (${String(j?.error ?? c.error?.code ?? `exit ${c.status}`).slice(0, 160)})` };
    }
  }
  else out = { kind: 'none', reason: `no sandbox for ${platform}` };
  if (platform === process.platform) cached = out;
  return out;
}

/**
 * Runs `entry` (in `dir`) behind the boundary. input: passed to the child at start. broker(url, { method }) →
 * { ok, status, body } for the child's fetches (omit: every fetch is refused). limits: { ms, cpuS, heapMB }.
 * → { ok, result, error, exit, signal, ms, timedOut, refused, logs, fetches }.
 */
export function runSandboxed({ dir, entry, input = null, broker = null, limits = {}, signal = null }) {
  const b = boundary();
  if (b.kind === 'none') return Promise.resolve({ ok: false, refused: true, error: `Not run: ${b.reason}.`, logs: [], fetches: [] });
  if (signal?.aborted) return Promise.resolve({ ok: false, refused: false, cancelled: true, error: 'cancelled before it started', logs: [], fetches: [] });
  const { ms = 20_000, cpuS = 10, heapMB = 96 } = limits;
  // The folder's full real path: on Windows a temp folder can come as a short 8.3 name (RUNNER~1), and Node's permission
  // model compares paths as given, so a grant under the short name refused writes under the full one (Windows CI).
  fs.mkdirSync(path.join(path.resolve(dir), 'data'), { recursive: true }); // must exist before start for the grant
  const abs = fs.realpathSync.native(path.resolve(dir)), data = path.join(abs, 'data');
  // --preserve-symlinks(-main): Node doesn't resolve the real path of each folder from the drive's root (in a Windows
  // app container, looking at C:\ itself is refused, which stopped Node before it ran anything).
  const nodeArgs = [`--max-old-space-size=${heapMB}`, '--preserve-symlinks', '--preserve-symlinks-main', '--permission', `--allow-fs-read=${abs}`, `--allow-fs-write=${data}`, '--disallow-code-generation-from-strings', path.join(abs, entry)];
  const win = b.kind === 'win-appcontainer';
  // Windows: the launcher's own wall limit sits a little past CLU's timer, so CLU's says what happened first.
  const cmd = win ? b.tools.helper : b.tools.unshare;
  const args = win ? ['run', '--dir', abs, '--write', data, '--wall-ms', String(ms + 2000), '--cpu-ms', String(cpuS * 1000), '--mem-mb', String(heapMB + 384), '--', process.execPath, ...nodeArgs]
    : ['-rn', b.tools.prlimit, `--cpu=${cpuS}`, `--as=${4 * 2 ** 30}`, process.execPath, ...nodeArgs];
  const t0 = Date.now();
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: abs, env: win ? winEnv() : {}, stdio: ['pipe', 'pipe', 'pipe'], detached: !win, windowsHide: true });
    const logs = [], fetches = [];
    let buf = '', err = '', done = null, timedOut = false, settled = false;
    // Linux: the whole process group. Windows: the launcher (its job is closed with it, which kills the process).
    const kill = () => { if (win) { try { child.kill(); } catch {} return; } try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch {} } };
    const timer = setTimeout(() => { timedOut = true; kill(); }, ms);
    const onAbort = () => kill();
    signal?.addEventListener('abort', onAbort, { once: true });
    const send = (o) => { try { child.stdin.write(`${JSON.stringify(o)}\n`); } catch {} };
    child.stdout.on('data', (c) => {
      buf += c;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const l = buf.slice(0, i); buf = buf.slice(i + 1);
        let m; try { m = JSON.parse(l); } catch { logs.push(l.slice(0, 300)); continue; }
        if (m.type === 'log') logs.push(String(m.text).slice(0, 300));
        else if (m.type === 'done') done = m;
        else if (m.type === 'fetch') {
          fetches.push({ url: String(m.url).slice(0, 300), method: m.method ?? 'GET' });
          if (!broker) { send({ type: 'fetched', id: m.id, ok: false, error: 'no network for this run' }); continue; }
          Promise.resolve().then(() => broker(String(m.url), { method: m.method ?? 'GET' }))
            .then((r) => send({ type: 'fetched', id: m.id, ok: !!r?.ok, status: r?.status ?? 0, body: String(r?.body ?? '').slice(0, 200_000) }),
              (e) => send({ type: 'fetched', id: m.id, ok: false, error: String(e?.message ?? e).slice(0, 200) }));
        }
      }
    });
    child.stderr.on('data', (c) => { err = (err + c).slice(-4000); });
    child.on('error', (e) => finish({ ok: false, error: `couldn't start the sandbox: ${e.message}` }));
    child.on('close', (code, sig) => finish(done ? { ok: !!done.ok, result: done.result, error: done.error ?? null } : { ok: false, error: timedOut ? `stopped after ${ms} ms` : `ended without a result (exit ${code}${sig ? `, ${sig}` : ''})${err ? `: ${err.trim().split('\n').slice(-3).join(' ').slice(0, 300)}` : ''}` }, code, sig));
    function finish(r, exit = null, sig = null) {
      if (settled) return; settled = true;
      clearTimeout(timer); signal?.removeEventListener('abort', onAbort);
      resolve({ ...r, exit, signal: sig, ms: Date.now() - t0, timedOut, refused: false, logs, fetches, stderr: err.slice(-1000) });
    }
    send({ type: 'start', input });
  });
}

// The harness every candidate runs under (written by CLU, never by the model): reads the start message, loads the
// skill, gives it `clu` (fetch through CLU's broker or the test's mocks; log), runs it or its tests, reports, exits.
export const HARNESS = `import { createInterface } from 'node:readline';
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
const rl = createInterface({ input: process.stdin });
const waiting = new Map(); let n = 0, start = null;
rl.on('line', (l) => { let m; try { m = JSON.parse(l); } catch { return; } if (m.type === 'start') start?.(m.input); else if (m.type === 'fetched') { const w = waiting.get(m.id); if (w) { waiting.delete(m.id); w(m); } } });
const input = await new Promise((r) => { start = r; });
const response = (m) => ({ ok: !!m.ok, status: m.status ?? 0, text: async () => { if (m.error) throw new Error(m.error); return m.body ?? ''; }, json: async () => { if (m.error) throw new Error(m.error); return JSON.parse(m.body ?? 'null'); } });
const brokered = (url, init = {}) => new Promise((r, j) => { const id = ++n; waiting.set(id, (m) => (m.error ? j(new Error(m.error)) : r(response(m)))); out({ type: 'fetch', id, url: String(url), method: init.method ?? 'GET' }); });
const mocked = (mock) => async (url) => {
  if (mock === 'down') throw new Error('network error: the service is down');
  const key = Object.keys(mock || {}).find((k) => String(url).startsWith(k));
  if (!key) throw new Error('network error: no answer for ' + url);
  const r = mock[key]; if (r === 'down') throw new Error('network error: the service is down');
  return response({ ok: (r.status ?? 200) < 400, status: r.status ?? 200, body: typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? null) });
};
// CLU: where in skill.mjs an error was thrown ("at skill.mjs line 30"), so a repair can be told the line, not only the message.
const lineOf = (e) => { const m = /skill\\.mjs:(\\d+):\\d+/.exec(String(e && e.stack || '')); return m ? ' [at skill.mjs line ' + m[1] + ']' : ''; };
const timeout = (p, ms, what) => Promise.race([p, new Promise((_, j) => setTimeout(() => j(new Error(what + ' took longer than ' + ms + ' ms')), ms))]);
try {
  const skill = (await import('./skill.mjs')).default;
  if (typeof skill !== 'function') throw new Error('skill.mjs has no default export function');
  const clu = (fetch) => ({ fetch, log: (t) => out({ type: 'log', text: String(t).slice(0, 300) }) });
  if (input?.mode === 'run') {
    const result = await timeout(Promise.resolve(skill(input.params ?? {}, clu(brokered))), input.callMs ?? 15000, 'the skill');
    out({ type: 'done', ok: true, result });
  } else {
    const cases = (await import('./tests.mjs')).default;
    if (!Array.isArray(cases) || !cases.length) throw new Error('tests.mjs exports no test cases');
    const results = [];
    for (const c of cases) {
      // CLU: the check gets the error's own message; where it was thrown goes only into why (for the repair).
      let value, error = null, at = '';
      try { value = await timeout(Promise.resolve(skill(c.params ?? {}, clu(mocked(c.mock)))), 5000, 'the skill'); } catch (e) { error = String(e && e.message || e); at = lineOf(e); }
      let passed = false, why = '';
      // CLU: a check written as (value, error) instead of ({ value, error }) is read as written (a real Qwen3 4B wrote
      // that, so every test of a correct skill failed). A test still passes only if its own check says so.
      try { passed = !!(await c.check({ value, error })); if (!passed && c.check.length >= 1 && !/^\\s*(?:async\\s*)?\\(\\s*\\{/.test(String(c.check))) passed = !!(await c.check(value, error)); if (!passed) why = error ? 'check failed (it threw: ' + error + at + ')' : 'check failed on ' + JSON.stringify(value)?.slice(0, 200); } catch (e) { why = 'the check threw: ' + String(e && e.message || e); }
      // CLU: the parameters it was called with (names and plain example values), so the tool's description matches the code.
      const ex = (v) => (typeof v === 'string' ? v.slice(0, 40) : typeof v === 'number' || typeof v === 'boolean' ? v : Array.isArray(v) ? 'a list' : v === null ? null : typeof v);
      const params = c.params && typeof c.params === 'object' && !Array.isArray(c.params) ? Object.fromEntries(Object.entries(c.params).slice(0, 12).map(([k, v]) => [String(k).slice(0, 40), ex(v)])) : {};
      results.push({ name: String(c.name || 'case').slice(0, 120), failureCase: !!c.failure, passed, why: why.slice(0, 300), params, ...(c.failure && !passed && error === null ? { returnedNormally: true } : {}) });
    }
    // CLU's own failure probe, not the model's: no parameters at all, and the network down. A skill must refuse that
    // (throw, or return an error) rather than make up a result.
    if (input?.probe) {
      let value, error = null;
      try { value = await timeout(Promise.resolve(skill({}, clu(mocked('down')))), 5000, 'the skill'); } catch (e) { error = String(e && e.message || e); }
      const refused = error !== null || (value && typeof value === 'object' && (value.error || value.ok === false));
      results.push({ name: 'CLU probe: no parameters, network down', failureCase: true, probe: true, passed: !!refused, why: refused ? '' : 'it returned a result with no parameters at all: ' + JSON.stringify(value).slice(0, 120), params: {} });
    }
    out({ type: 'done', ok: true, result: results });
  }
} catch (e) { out({ type: 'done', ok: false, error: String(e && e.message || e).slice(0, 400) }); }
process.exit(0);
`;
