// CLU 2: the file tools a Hermes agent gets, served by CLU over MCP (stdio, JSON-RPC 2.0), so every read and write it
// makes goes through CLU's own checks (safety.mjs) instead of Hermes's (whose own docs say its read rules are not a
// security boundary). Hermes runs with only these and its web tools: no terminal, no code execution, no Hermes file
// tools. Started by Hermes itself, as configured by hermesrun.mjs:
//   node hermesbridge.mjs --root <the agent's folder> --home <the user's home>
// - read_file, list_files, find_files: CLU's checkRead/checkFind; what CLU blocks is refused, and what would need the
//   user's yes is refused too (a background agent can't ask), with the reason.
// - write_file: only inside the agent's own folder, and only what checkWrite allows there.
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { findFiles } from './filetools.mjs';
import { checkFind, checkRead, checkWrite } from './safety.mjs';

export const PROTOCOL = '2025-03-26';
const MAX_READ = 200_000, MAX_WRITE = 2 << 20;

export const TOOLS = [
  { name: 'read_file', description: 'Read a text file. A relative path is in your working folder. Some files are refused for safety (keys, passwords, other apps\' data).',
    inputSchema: { type: 'object', properties: { path: { type: 'string' }, offset: { type: 'integer', description: 'First line (1-based)' }, limit: { type: 'integer', description: 'How many lines' } }, required: ['path'] } },
  { name: 'list_files', description: 'List the files and folders in a folder (default: your working folder).',
    inputSchema: { type: 'object', properties: { path: { type: 'string' } } } },
  { name: 'find_files', description: 'Find files by name or glob pattern ("*.md") under a folder (default: your working folder).',
    inputSchema: { type: 'object', properties: { pattern: { type: 'string' }, root: { type: 'string' } }, required: ['pattern'] } },
  { name: 'write_file', description: 'Create or overwrite a text file in your working folder (the only place you can write).',
    inputSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } },
];

const inside = (p, dir) => { const r = path.relative(dir, p); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
const real = (p) => { try { return fs.realpathSync.native(p); } catch { return p; } };
// The deepest existing folder on the way to p, resolved (so a link inside the folder can't lead out of it).
const realParent = (p) => { let d = path.dirname(p); while (!fs.existsSync(d) && path.dirname(d) !== d) d = path.dirname(d); return path.join(real(d), path.relative(d, path.dirname(p)), path.basename(p)); };

/** The tools, for one agent folder. Each returns text; a refusal throws with the reason. */
export function bridgeTools({ root, home }) {
  const at = (p) => path.resolve(root, String(p ?? '.').replace(/^~(?=$|[\\/])/, home));
  const allowed = (v) => {
    if (v.level === 'block') throw new Error(v.reason);
    if (v.level === 'ask') throw new Error(`${v.reason} That needs the user's yes, which a background agent can't ask for, so it isn't done.`);
    return v.path;
  };
  return {
    async read_file({ path: p, offset, limit }) {
      const file = allowed(checkRead(at(p), home));
      const st = await fs.promises.stat(file);
      if (!st.isFile()) throw new Error(`${p} isn't a file.`);
      let text = (await fs.promises.readFile(file, 'utf8'));
      if (offset || limit) { const lines = text.split('\n'); const from = Math.max(1, offset ?? 1) - 1; text = lines.slice(from, limit ? from + limit : undefined).join('\n'); }
      return text.length > MAX_READ ? `${text.slice(0, MAX_READ)}\n[cut at ${MAX_READ} characters: read on with offset]` : text;
    },
    async list_files({ path: p } = {}) {
      const dir = allowed(checkRead(at(p ?? '.'), home));
      const items = await fs.promises.readdir(dir, { withFileTypes: true });
      return items.map((d) => `${d.name}${d.isDirectory() ? '/' : ''}`).sort().join('\n') || '(empty)';
    },
    async find_files({ pattern, root: r }) {
      const dir = allowed(checkFind(at(r ?? '.'), home, { workspace: root }));
      const found = await findFiles(dir, String(pattern), { limit: 100 });
      return found.results.map((f) => (typeof f === 'string' ? f : f.path)).join('\n') || 'No files match.';
    },
    async write_file({ path: p, content }) {
      const target = at(p), where = realParent(target);
      if (!inside(where, real(root))) throw new Error(`${p} is outside your working folder; you can only write there.`);
      if (String(content ?? '').length > MAX_WRITE) throw new Error('That file is over 2 MB.');
      allowed(checkWrite(target, home, { exists: fs.existsSync(target), own: root }));
      await fs.promises.mkdir(path.dirname(target), { recursive: true });
      await fs.promises.writeFile(target, String(content ?? ''));
      return `Wrote ${(path.relative(root, target) || path.basename(target)).split(path.sep).join('/')} (${Buffer.byteLength(String(content ?? ''))} bytes).`;
    },
  };
}

/** One JSON-RPC message in, the reply out (null for notifications). */
export async function handle(msg, tools, log = () => {}) {
  const { id, method, params } = msg ?? {};
  const reply = (result) => ({ jsonrpc: '2.0', id, result });
  if (method === 'initialize') return reply({ protocolVersion: params?.protocolVersion ?? PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: 'clu-files', version: '1.0.0' } });
  if (method === 'ping') return reply({});
  if (method === 'tools/list') return reply({ tools: TOOLS });
  if (method === 'tools/call') {
    const fn = tools[params?.name];
    if (!fn) return { jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown tool ${params?.name}` } };
    try {
      const text = await fn(params.arguments ?? {});
      log({ tool: params.name, ok: true });
      return reply({ content: [{ type: 'text', text }] });
    } catch (e) {
      log({ tool: params.name, ok: false, error: String(e?.message ?? e).slice(0, 200) });
      return reply({ content: [{ type: 'text', text: String(e?.message ?? e) }], isError: true });
    }
  }
  if (id === undefined || id === null) return null; // a notification (initialized, cancelled)
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown method ${method}` } };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const arg = (k) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : null; };
  const root = path.resolve(arg('root') ?? process.cwd()), home = path.resolve(arg('home') ?? process.env.HOME ?? process.env.USERPROFILE ?? root);
  const tools = bridgeTools({ root, home });
  const log = (d) => process.stderr.write(`[clu-files] ${JSON.stringify(d)}\n`);
  const rl = createInterface({ input: process.stdin });
  rl.on('line', async (line) => {
    if (!line.trim()) return;
    let msg; try { msg = JSON.parse(line); } catch { return; }
    const out = await handle(msg, tools, log);
    if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
  });
  rl.on('close', () => process.exit(0));
}
