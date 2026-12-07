// CLU 2: a background agent run by Hermes Agent (Nous Research) instead of CLU's own runner (agentrun.mjs), when the
// Hermes setting is on and Hermes is installed. Same protocol with agents.mjs, so CLU keeps the agents corner, the
// folder, the model choice, permissions and the result; Hermes only does the work, with:
// - its own planning (todo) and tool loop, with error recovery and context compression;
// - CLU's file tools over MCP (hermesbridge.mjs: CLU's safety checks; writes only in the agent's folder);
// - no Hermes terminal, code execution, file, web, memory, skills or messaging tools (CLU keeps research, memory and
//   skills; nothing Hermes runs bypasses CLU's checks);
// - its memory, user profile and background skill review off; its own folder (HERMES_HOME) inside the agent's folder.
// The model is the agent's own (a server on this computer, or GLM), told to Hermes as an OpenAI-compatible endpoint;
// a key goes in an environment variable, never in a file.
//
// in:  {t:'start', agent, model, content} {t:'reply', id, value}    out: {t:'tick'} {t:'plan', text} {t:'creds', id}
//      {t:'finish', result} {t:'end', ok, error?}
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const send = (m) => { try { if (process.connected) process.send(m); } catch { /* the sidecar went away */ } };
process.on('disconnect', () => { child?.kill(); process.exit(0); });
let child = null, seq = 0, relay = null; // relay: the output of a Hermes process the sidecar runs (hermes_out, hermes_exit)
const waiting = new Map();
const request = (msg) => new Promise((resolve) => { const id = ++seq; waiting.set(id, resolve); send({ ...msg, id }); });

/** The Hermes config for one run (YAML written by hand: no dependency). */
export function hermesConfig({ model, baseUrl, keyEnv, bridge, node, root, home, contextLength = 65536 }) {
  const q = (s) => JSON.stringify(String(s));
  return [
    'model:',
    `  default: ${q(model)}`,
    '  provider: custom',
    `  base_url: ${q(baseUrl)}`,
    ...(keyEnv ? [`  key_env: ${keyEnv}`] : ['  api_key: "not-needed"']),
    // Hermes refuses to start below 64K of context; what it really uses is far less (about 3,000 tokens a request with
    // these tools, measured), and it compresses its history at 40% of this, so a 32K server is enough.
    `  context_length: ${contextLength}`,
    'compression:',
    '  threshold: 0.4',
    // CLU 2 latency: Hermes probes this computer's Python and pip (several programs run, 1.5 s or more) to describe them
    // to a model with a terminal. Its agents here have no terminal, so the probe is off.
    'agent:',
    '  environment_probe: false',
    // CLU 2 latency round 8: Hermes otherwise downloads and installs tirith (a scanner for terminal commands, from a
    // GitHub release) on every run here, since each agent has its own Hermes home. These agents have no terminal, so
    // there's nothing for it to scan: it's off, and nothing is downloaded or installed.
    'security:',
    '  tirith_enabled: false',
    'memory:',
    '  memory_enabled: false',
    '  user_profile_enabled: false',
    'auxiliary:',
    '  background_review:',
    '    enabled: false',
    'skills:',
    '  write_approval: true',
    'approvals:',
    '  mode: manual',
    'mcp_servers:',
    '  clu:',
    `    command: ${q(node)}`,
    `    args: [${[bridge, '--root', root, '--home', home].map(q).join(', ')}]`,
    '',
  ].join('\n');
}

/** What Hermes is asked: the brief, where it works, and how to end. */
export function hermesPrompt(content, { dir, userName }) {
  const brief = typeof content === 'string' ? content : (content ?? []).filter((p) => p.type === 'text').map((p) => p.text).join('\n');
  return `${brief}

You are a background agent working for ${userName} through CLU 2. Your working folder is ${dir}: read and write files only with the clu tools (read_file, list_files, find_files, write_file); put everything you make in that folder. Plan with todo when the task has several steps. When you're done, reply with one line saying what you did, then the details.`;
}

/** Hermes's quiet output without its session line and its own warnings. */
export function cleanReply(out) {
  return String(out ?? '').replace(/\r/g, '').replace(/\n?session_id:\s*\S+\s*$/i, '').split('\n')
    .filter((l) => !/^\s*(Warning:|⚠|\[warn)/i.test(l)).join('\n').trim();
}

/** The files it made: everything in its folder except CLU's and Hermes's own. */
export function madeFiles(dir) {
  const out = [];
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (!rel && ['.hermes', '.agent.json', 'history.md', 'inputs'].includes(e.name)) continue;
      if (e.isSymbolicLink()) continue; // a link isn't something it made, and it may lead out of the folder
      const p = path.join(d, e.name), r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(p, r); else out.push({ path: fs.realpathSync.native(p), rel: r, name: e.name, what: '' });
      if (out.length >= 50) return;
    }
  };
  try { walk(dir, ''); } catch { /* nothing made */ }
  return out;
}

async function run({ agent, model, content }) {
  const exe = process.env.CLU_HERMES_BIN;
  if (!exe) throw new Error('Hermes isn\'t installed.');
  const raw = model.provider === 'local' ? String(model.model).split('/').slice(2).join('/') : String(model.model);
  if (!model.baseUrl) throw new Error('This model has no OpenAI-compatible address for Hermes.');
  const creds = model.provider === 'local' ? null : await request({ t: 'creds' });
  if (creds?.error) throw new Error(creds.error);
  const home = path.join(agent.dir, '.hermes');
  fs.mkdirSync(home, { recursive: true });
  const bridge = fileURLToPath(new URL('./hermesbridge.mjs', import.meta.url));
  const userHome = process.env.HOME || process.env.USERPROFILE || agent.dir;
  // CLU 2 latency: each agent has its own Hermes home, so Hermes would download the models.dev catalogue and check
  // PyPI for its own updates on every run (and wait for them to fail when offline). One copy of each is kept for all
  // agents and handed to each run (Hermes trusts its update check for 6 hours by its own date inside); the catalogue
  // is refreshed by a run at most once a week (older than that it isn't handed over, Hermes fetches it, and that's kept).
  const sharedDir = path.join(path.dirname(agent.dir), '.hermes-shared');
  const SHARED = ['models_dev_cache.json', '.update_check'];
  for (const f of SHARED) { try { if (Date.now() - fs.statSync(path.join(sharedDir, f)).mtimeMs < 7 * 86400_000) fs.copyFileSync(path.join(sharedDir, f), path.join(home, f)); } catch { /* no copy yet */ } }
  fs.writeFileSync(path.join(home, 'config.yaml'), hermesConfig({ model: raw, baseUrl: model.baseUrl, keyEnv: creds?.apiKey ? 'CLU_HERMES_KEY' : null, bridge, node: process.execPath, root: agent.dir, home: userHome }));
  send({ t: 'plan', text: 'Hermes is working on it' });
  // The MCP server's toolset is named after it (clu); --toolsets keeps Hermes to it and its planner.
  const args = ['chat', '-q', hermesPrompt(content, agent), '-Q', '-t', 'todo,clu', '--max-turns', String(agent.maxTurns ?? 40), '--ignore-rules'];
  const env = { ...process.env, HERMES_HOME: home, HERMES_WRITE_SAFE_ROOT: agent.dir, ...(creds?.apiKey ? { CLU_HERMES_KEY: creds.apiKey } : {}) };
  const t0 = Date.now();
  // CLU 2 latency: the sidecar keeps a Hermes process ready with its libraries loaded (hermeswarm.py) and runs the job
  // there; without one, Hermes is started here as before.
  const warm = process.env.CLU_HERMES_WARM === '1' ? await request({ t: 'hermes_run', job: { argv: ['hermes', ...args], cwd: agent.dir, env } }) : null;
  const out = await new Promise((resolve, reject) => {
    let stdout = '', stderr = '';
    const o = (d) => { stdout += d; send({ t: 'tick' }); };
    const e = (d) => { stderr += d; send({ t: 'tick' }); if (stderr.length > 20000) stderr = stderr.slice(-10000); };
    const beat = setInterval(() => send({ t: 'tick' }), 15_000);
    const done = (code) => { clearInterval(beat); code === 0 ? resolve(stdout) : reject(new Error(`Hermes stopped (${code}): ${stderr.trim().split('\n').slice(-3).join(' ').slice(0, 300)}`)); };
    if (warm?.warm) { relay = { o, e, done }; return; }
    child = spawn(exe, args, { cwd: agent.dir, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    child.stdout.on('data', o);
    child.stderr.on('data', e);
    child.on('error', (err) => { clearInterval(beat); reject(err); });
    child.on('close', done);
  });
  for (const f of SHARED) {
    try {
      const mine = fs.statSync(path.join(home, f));
      let kept = null; try { kept = fs.statSync(path.join(sharedDir, f)); } catch { /* none yet */ }
      if (mine.size > 2 && (!kept || mine.mtimeMs > kept.mtimeMs + 1000)) { fs.mkdirSync(sharedDir, { recursive: true }); fs.copyFileSync(path.join(home, f), path.join(sharedDir, f)); }
    } catch { /* Hermes kept none */ }
  }
  // Quiet mode prints the reply, then "session_id: …"; Hermes's own warnings (a missing scanner, …) aren't the reply.
  const reply = cleanReply(out);
  if (!reply) throw new Error('Hermes finished without a reply.');
  const outcome = reply.split('\n').find((l) => l.trim())?.trim().slice(0, 200) ?? 'Done.';
  send({ t: 'finish', result: { outcome, report: reply.slice(0, 6000), place: null, needs_you: null, files: madeFiles(agent.dir) } });
  console.error(`[hermes] done in ${Date.now() - t0} ms`);
}

process.on('message', (m) => {
  if (m?.t === 'reply') { const r = waiting.get(m.id); if (r) { waiting.delete(m.id); r(m.value); } return; }
  if (m?.t === 'hermes_out') { relay?.[m.s === 'e' ? 'e' : 'o'](m.d); return; }
  if (m?.t === 'hermes_exit') { relay?.done(m.code); relay = null; return; }
  if (m?.t !== 'start') return;
  run(m).then(() => send({ t: 'end', ok: true }), (e) => send({ t: 'end', ok: false, error: String(e?.message ?? e).slice(0, 500) }))
    .finally(() => setTimeout(() => process.exit(0), 50));
});
