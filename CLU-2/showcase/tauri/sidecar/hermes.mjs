// CLU 2: optional Hermes Agent (Nous Research) for background agents (hermesrun.mjs). Off by default; CLU works the
// same without it. Not bundled: when it's on, CLU looks for the `hermes` program where the setting says, else on PATH.
// Used only where it adds something (its tool loop with planning, error recovery and context compression) and only on
// a model it can reach as an OpenAI-compatible endpoint; never for the conversation itself.
import { spawn as nodeSpawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** The hermes program to run, or null: the path given (a file), else the first `hermes` on PATH. */
export function findHermes(given = '', env = process.env, { exists = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } } } = {}) {
  if (given) return exists(given) ? given : null;
  const names = process.platform === 'win32' ? ['hermes.exe', 'hermes.cmd', 'hermes'] : ['hermes'];
  for (const dir of String(env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean)) {
    for (const n of names) { const p = path.join(dir, n); if (exists(p)) return p; }
  }
  return null;
}

/** Whether a background agent on this model runs on Hermes: the setting on, Hermes found, an API route (not Claude
 * Code) with an OpenAI-compatible address (a server on this computer, or GLM). */
export function useHermes({ on, bin, model, glm = 'glm' }) {
  return !!(on && bin && model && model.route === 'api' && model.baseUrl && (model.provider === 'local' || model.provider === glm));
}

// ---------- CLU 2 latency: a Hermes process started ahead (hermeswarm.py) ----------
/** The Python that runs this Hermes (its virtual environment's), or null: on Windows the python.exe next to
 *  hermes.exe; elsewhere the interpreter in the hermes script's first line, else a python3 or python beside it. */
export function hermesPython(bin, { platform = process.platform, exists = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } }, head = (p) => fs.readFileSync(p, 'latin1').slice(0, 400) } = {}) {
  if (!bin) return null;
  const dir = path.dirname(bin);
  if (platform === 'win32') { const p = path.join(dir, 'python.exe'); return exists(p) ? p : null; }
  try { const m = head(bin).match(/^#!\s*(\S*python[\d.]*)\s*$/m); if (m && exists(m[1])) return m[1]; } catch { /* not a script */ }
  for (const n of ['python3', 'python']) { const p = path.join(dir, n); if (exists(p)) return p; }
  return null;
}
/** One Hermes process kept ready with its libraries loaded. take(job) hands it a job ({ argv, cwd, env }) and returns
 *  the running process (its output and exit as a normal child's), or null when none is ready (the caller starts Hermes
 *  itself); either way the next spare starts. A spare that died is replaced on the next take(). */
export function createHermesWarm({ python, script, spawn = nodeSpawn, log = () => {} }) {
  let spare = null, closed = false;
  const start = () => {
    if (closed || spare) return;
    try {
      const c = spawn(python, [script], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, PYTHONUNBUFFERED: '1' } });
      c.on('error', (e) => { log('hermes_warm_failed', { error: String(e?.message ?? e).slice(0, 200) }); if (spare === c) spare = null; });
      c.on('exit', () => { if (spare === c) spare = null; });
      c.stdin.on('error', () => {});
      spare = c;
    } catch (e) { log('hermes_warm_failed', { error: String(e?.message ?? e).slice(0, 200) }); spare = null; }
  };
  return {
    warm: start,
    take(job) {
      const c = spare; spare = null;
      const ready = c && c.exitCode === null && c.signalCode === null && !c.killed;
      if (ready) c.stdin.end(`${JSON.stringify(job)}\n`);
      setTimeout(start, 50);
      return ready ? c : null;
    },
    close() { closed = true; try { spare?.stdin.end(); spare?.kill(); } catch { /* gone */ } spare = null; },
    get ready() { return !!spare; },
  };
}
