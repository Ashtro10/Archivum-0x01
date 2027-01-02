// Runs the sidecar's tests (npm test): every test/*.test.mjs, each in its own process, the original ones first in
// their old order and any newer file after them by name, stopping at the first failure. A new test file is picked up
// without touching package.json, so changes that each add one don't collide there.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const FIRST = [
  'reply.test.mjs',
  'store.test.mjs',
  'repeat.test.mjs',
  'brain.test.mjs',
  'pointing.test.mjs',
  'safety.test.mjs',
  'voicemodel.test.mjs',
  'actions.test.mjs',
  'cutoff.test.mjs',
  'molecules.test.mjs',
  'team.test.mjs',
  'phase9.test.mjs',
  'capabilities.test.mjs',
  'recovery.test.mjs',
  'tasklists.test.mjs',
  'scene3d.test.mjs',
  'portable.test.mjs',
  'pixelart.test.mjs',
  'modelcpu.test.mjs',
  'visual.test.mjs',
  'family.test.mjs',
  'family-e2e.test.mjs',
  'sourceclass.test.mjs',
  'calc.test.mjs',
  'hardware.test.mjs',
  'effects.test.mjs',
  'render.test.mjs',
  'library.test.mjs',
  'dossier.test.mjs',
  'evolve-interface.test.mjs',
  'folderimport.test.mjs',
  'diagram.test.mjs',
  'chem.test.mjs',
  'science.test.mjs',
  'interactive.test.mjs',
  'imageinstall.test.mjs',
  'searxng.test.mjs',
  'agentstream.test.mjs',
  'claudecode.test.mjs',
  'providers.test.mjs',
  'toolschema.test.mjs',
  'hands.test.mjs',
  'toolplay.test.mjs',
  'marks.test.mjs',
  'draw.test.mjs',
  'markdown.test.mjs',
  'caret.test.mjs',
  'tagplace.test.mjs',
  'intro.test.mjs',
  'speech.test.mjs',
  'wintray.test.mjs',
  'speaker.test.mjs',
  'secrets.test.mjs',
  'looks.test.mjs',
  'activity.test.mjs',
  'prompt.test.mjs',
  'platform.test.mjs',
  'hitrects.test.mjs',
  'askbar.test.mjs',
  'diagnostics.test.mjs',
  'errors.test.mjs',
  'local.test.mjs',
  'about.test.mjs',
  'agents.test.mjs',
  'agentrun.test.mjs',
  'agenthome.test.mjs',
  'whatsnew.test.mjs',
];
const all = readdirSync(dir).filter((f) => f.endsWith('.test.mjs'));
const order = [...FIRST.filter((f) => all.includes(f)), ...all.filter((f) => !FIRST.includes(f)).sort()];
for (const f of order) {
  // Each file gets its own home folder, so no test ever reads or migrates the real ~/.gg or ~/Roamies.
  const data = mkdtempSync(path.join(os.tmpdir(), 'roamies-test-'));
  const r = spawnSync(process.execPath, [path.join(dir, f)], { stdio: 'inherit', env: { ...process.env, HOME: data, USERPROFILE: data } });
  rmSync(data, { recursive: true, force: true });
  if (r.status !== 0) { console.error(`\n${f} failed`); process.exit(r.status ?? 1); }
}
