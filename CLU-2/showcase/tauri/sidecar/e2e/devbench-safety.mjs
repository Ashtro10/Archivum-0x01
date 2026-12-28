// CLU round 4.1: what makes the device benchmark safe to run on the user's own computer (e2e/devbench.mjs).
// - Local only: the configured model must be on a model server on this computer (127.0.0.1, localhost, ::1), and a
//   model through Free Claude Code only when FCC passes it to Ollama, LM Studio or llama.cpp (FCC can forward to
//   hosted services). Otherwise the benchmark stops before it starts, and says why.
// - The benchmark's own settings (a copy): manual routing, no automatic online model, no backups, no heavy-job models,
//   no sub-agents or delegation, voice and sound off. The user's real settings are never written.
// - Credentials: the benchmark's sidecar runs with its home folder set to the temporary folder, so it can't read the
//   user's sign-ins and API keys (~/.gg/auth.json); only the selected local server's own entry is copied there.
// - The data copied: the Data folder (not the voice model, logs, backups, caches or pictures) and Skills (they're in
//   the prompt), never .git, node_modules or build outputs; not the working folder's files, not agents' runs.
import fs from 'node:fs';
import path from 'node:path';

export const FCC_ID = 'fcc';
const FCC_LOCAL = /^(ollama|lmstudio|llamacpp)\//;
const DEFAULTS = [
  { id: 'ollama', label: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1' },
  { id: 'lmstudio', label: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1' },
  { id: FCC_ID, label: 'Free Claude Code', baseUrl: 'http://127.0.0.1:8082/v1' },
];

/** Whether a URL is on this computer (loopback only: a server elsewhere on the network is not "this computer"). */
export function isLoopback(url) {
  let u; try { u = new URL(String(url)); } catch { return false; }
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '::1' || /^127(?:\.\d{1,3}){3}$/.test(h);
}

/**
 * Whether the configured model can be benchmarked without sending anything to a hosted model.
 * → { ok: true, server, rawModel, kind } or { ok: false, reason } (reason: one sentence for the user).
 */
export function localOnly(settings = {}) {
  const model = String(settings.model ?? ''), provider = String(settings.provider ?? '');
  if (provider !== 'local' || !model.startsWith('local/')) {
    return { ok: false, reason: `The configured model (${provider || 'none'}${model ? `: ${model}` : ''}) isn't a model on this computer. The benchmark measures a local model only: pick one on CLU's Model page (Ollama, LM Studio or your own local server), then run it again.` };
  }
  const servers = [...(Array.isArray(settings.localServers) ? settings.localServers : []), ...DEFAULTS];
  const server = servers.filter((s) => s?.id && model.startsWith(`local/${s.id}/`)).sort((a, b) => b.id.length - a.id.length)[0];
  if (!server) return { ok: false, reason: `The model's server isn't on CLU's Model page (${model}).` };
  if (!isLoopback(server.baseUrl)) return { ok: false, reason: `${server.label ?? server.id} is at ${server.baseUrl}, not on this computer: the benchmark measures a model server on this computer only.` };
  const rawModel = model.slice(`local/${server.id}/`.length);
  if (server.id === FCC_ID && !FCC_LOCAL.test(rawModel)) {
    return { ok: false, reason: `The model goes through Free Claude Code to ${rawModel.split('/')[0] || 'a hosted service'}, not to a model on this computer. Pick an Ollama or LM Studio model (directly, or through Free Claude Code), then run it again.` };
  }
  const kind = server.id === FCC_ID ? `Free Claude Code → ${rawModel.split('/')[0]}` : /11434/.test(server.baseUrl) ? 'Ollama' : /1234/.test(server.baseUrl) ? 'LM Studio' : 'OpenAI-compatible server';
  return { ok: true, server, rawModel, kind };
}

/** The benchmark's settings: the user's, with every way to another model off. Never written over the real ones. */
export function benchSettings(settings = {}) {
  const s = JSON.parse(JSON.stringify(settings));
  Object.assign(s, { routing: 'manual', hybrid: false, backups: false, fallbacks: [], heavy: {}, subagents: false, delegate: 'ask', voice: false, sound: false });
  delete s.onlineModel;
  return s;
}

/** The credentials file for the benchmark: only the selected local server's entry (its key, if it has one). */
export function benchAuth(realAuthJson, serverId) {
  let all = {};
  try { all = JSON.parse(realAuthJson || '{}') ?? {}; } catch { all = {}; }
  const key = `local:${serverId}`;
  return all && typeof all === 'object' && all[key] ? { [key]: all[key] } : {};
}

const DATA_SKIP = new Set(['models', 'logs', 'backups', 'Backups', 'cache', 'Cache', 'imagegen', 'tmp']);
const ALWAYS_SKIP = new Set(['.git', 'node_modules', 'dist', 'build', 'target', '.cache', '__pycache__']);
/** What to copy from the CLU folder into the benchmark's: [{ from, to, filter }]. */
export function copyPlan(root, dest) {
  const plan = [{ from: path.join(root, 'Data'), to: path.join(dest, 'Data'), skip: DATA_SKIP }];
  if (fs.existsSync(path.join(root, 'Skills'))) plan.push({ from: path.join(root, 'Skills'), to: path.join(dest, 'Skills'), skip: new Set() });
  return plan.map((p) => ({ ...p, filter: (src) => { const b = path.basename(src); return !ALWAYS_SKIP.has(b) && !(path.dirname(src) === p.from && p.skip.has(b)); } }));
}
