// CLU 2: optional Hermes Agent (Nous Research) for background agents (hermesrun.mjs). Off by default; CLU works the
// same without it. Not bundled: when it's on, CLU looks for the `hermes` program where the setting says, else on PATH.
// Used only where it adds something (its tool loop with planning, error recovery and context compression) and only on
// a model it can reach as an OpenAI-compatible endpoint; never for the conversation itself.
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
