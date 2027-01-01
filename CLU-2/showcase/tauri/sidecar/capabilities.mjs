// CLU Stage 2: one registry of everything CLU can do, over what already exists: CLU's own tools (the tool set the
// model is offered), skills, MCP connections, Project Evolve's skills, the AI family, and local engines (image, voice,
// computer use, the sandbox). No second tool registry: entries are read from those sources when asked, and each one's
// health comes from the same check CLU uses to offer it. The model can search it (the capabilities tool); Project
// Evolve and the panel can list it.
import { z } from 'zod';

// What each of CLU's own tools needs and risks. kind: read (looks), create (makes something new for the user),
// change (alters files, lists or settings), external (acts in another app or service), system (commands).
// permission: none | actions (the "Allow File Edits & Commands" switch) | yes (asks each time) | owner (from the app only).
const NATIVE = {
  web_search: { kind: 'read', online: true, timeoutMs: 60_000, verify: 'source URLs and passages from the pages read', fallback: ['web_fetch'] },
  web_fetch: { kind: 'read', online: true, timeoutMs: 60_000, verify: 'the page text', fallback: ['web_search'] },
  read_file: { kind: 'read', timeoutMs: 20_000, verify: 'the file text', fallback: ['search_files', 'find_files'] },
  list_files: { kind: 'read', timeoutMs: 20_000, verify: 'the listing' },
  find_files: { kind: 'read', timeoutMs: 30_000, verify: 'paths that exist', fallback: ['search_files'] },
  search_files: { kind: 'read', timeoutMs: 30_000, verify: 'matching lines with their paths', fallback: ['find_files'] },
  search_documents: { kind: 'read', timeoutMs: 20_000, verify: 'passages with their document' },
  write_file: { kind: 'change', permission: 'actions', timeoutMs: 20_000, verify: 'the file exists with the written size' },
  edit_file: { kind: 'change', permission: 'actions', timeoutMs: 20_000, verify: 'the replaced text is in the file' },
  run_command: { kind: 'system', permission: 'yes', timeoutMs: 120_000, verify: 'the exit code and output' },
  draw: { kind: 'create', timeoutMs: 30_000, verify: 'the marks pass checkDraw (structure, SMILES, ranges) before anything is drawn' },
  pixel_art: { kind: 'create', timeoutMs: 20_000, verify: 'the PNG written, from a grid checked first (every row the same width, every pixel in the palette)' },
  make_image: { kind: 'create', timeoutMs: 600_000, verify: 'the PNG file the engine wrote', engine: 'image' },
  open: { kind: 'external', timeoutMs: 20_000, verify: 'the system opener returned success (the window itself is not observed)', fallback: ['act_in_app'] },
  take_screenshot: { kind: 'read', timeoutMs: 20_000, verify: 'the image', engine: 'hands' },
  read_window: { kind: 'read', timeoutMs: 20_000, verify: 'the window text from UI Automation', engine: 'hands' },
  list_windows: { kind: 'read', timeoutMs: 10_000, verify: 'the window list', engine: 'hands' },
  act_in_app: { kind: 'external', permission: 'yes', timeoutMs: 60_000, verify: 'the state read back after each step', engine: 'hands' },
  window_control: { kind: 'external', timeoutMs: 10_000, verify: 'the window list after', engine: 'hands' },
  pointer_drag: { kind: 'external', permission: 'yes', timeoutMs: 20_000, verify: 'a screenshot after', engine: 'hands' },
  desktop_snapshot: { kind: 'read', timeoutMs: 20_000, verify: 'the snapshot', engine: 'hands' },
  remember_commitment: { kind: 'change', timeoutMs: 5_000, verify: 'the saved commitment id' },
  update_commitment: { kind: 'change', timeoutMs: 5_000, verify: 'the commitment after' },
  list_commitments: { kind: 'read', timeoutMs: 5_000, verify: 'the saved list' },
  task_list: { kind: 'change', timeoutMs: 5_000, verify: 'the saved list read back (Data/tasklists.json)' },
  send_agent: { kind: 'create', permission: 'actions', timeoutMs: 30 * 60_000, verify: "the agent's report and files", agent: true },
  send_team: { kind: 'create', permission: 'actions', timeoutMs: 60 * 60_000, verify: "each step's report and files", agent: true },
  use_connection: { kind: 'external', permission: 'yes', online: true, timeoutMs: 120_000, verify: "the connection's answer" },
  schedule_job: { kind: 'change', timeoutMs: 5_000, verify: 'the saved job' },
};
/** A tool's fallbacks (other tools that can do the same job), for the guard's advice when it fails. */
export const fallbacksOf = (name) => NATIVE[name]?.fallback ?? [];
/** Whether a tool only looks (safe to try again after a passing failure). */
export const readsOnly = (name) => (NATIVE[name]?.kind ?? 'read') === 'read' && !NATIVE[name]?.permission;

// CLU Stage 3: what kind of failure an error is, from its message. transient: worth one more try (a timeout, a dropped
// connection, too many requests, a server error); dependency: something CLU needs is missing (not installed, not
// found, no model); permission: the user or a safety rule said no; unsupported: this can't be done this way.
export function classifyFailure(err) {
  const m = String(err?.message ?? err ?? '');
  if (/^Blocked for safety|said no|not allowed|permission|denied|EACCES|EPERM|Allow File Edits/i.test(m)) return 'permission';
  if (/timed? ?out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|socket hang up|network|fetch failed|\b(429|500|502|503|504)\b|too many requests|temporarily|try again|overloaded/i.test(m)) return 'transient';
  if (/not installed|ENOENT|not found|no such|missing|isn't on this computer|not available|no model|cannot find/i.test(m)) return 'dependency';
  if (/\bunsupported\b|can't be done|cannot be done|only works on|isn't possible on|isn't available on/i.test(m)) return 'unsupported';
  return 'other';
}

const DEFAULT_NATIVE = { kind: 'read', permission: 'none', online: false, timeoutMs: 30_000, verify: "the tool's own result" };

/** A zod schema as JSON Schema (or null when it can't be expressed). */
export function schemaOf(t) {
  if (t?.rawInputSchema) return t.rawInputSchema;
  try { return t?.parameters ? z.toJSONSchema(t.parameters, { unrepresentable: 'any' }) : null; } catch { return null; }
}

// Words, with plurals folded ("molecules" finds "molecule").
const stem = (w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? (w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.slice(0, -1)) : w);
const words = (s) => (String(s ?? '').toLowerCase().match(/[a-z0-9]+/g) ?? []).map(stem);

/**
 * sources: tools() → CLU's tool objects (name, description, parameters); skills() → [{ slug, name, description }];
 * connections() → [{ name, enabled, tools? }]; evolved() → registry.list(); agents() → [{ id, label, hint, type, via }];
 * engines() → { image: { installed, detail }, voice: {…}, hands: {…}, sandbox: {…} }; isOn(name) → the tool's switch;
 * platform. → { list(filter), get(id), find(query, k), health() }.
 */
export function createCapabilities({ tools = () => [], skills = () => [], connections = () => [], evolved = () => [], agents = () => [], engines = () => ({}), isOn = () => true, platform = process.platform }) {
  function all() {
    const eng = engines() ?? {};
    const out = [];
    const ok = (installed, detail) => ({ ok: !!installed, detail: detail ?? (installed ? 'ready' : 'not installed') });
    for (const t of tools()) {
      const m = { ...DEFAULT_NATIVE, ...(NATIVE[t.name] ?? {}) };
      const e = m.engine ? eng[m.engine] : null;
      out.push({
        id: `tool:${t.name}`, name: t.name, source: 'native', description: String(t.description ?? '').slice(0, 400),
        input: schemaOf(t), output: 'text (and images where the tool returns them)', execution: 'CLU tool, called by the model',
        dependencies: m.engine ? [m.engine] : [], installed: e ? !!e.installed : true, platforms: m.engine === 'hands' ? ['win32', 'darwin', 'linux (Hyprland)'] : ['win32', 'darwin', 'linux'],
        online: !!m.online, permission: m.permission ?? 'none', security: m.kind, timeoutMs: m.timeoutMs,
        health: !isOn(t.name) ? { ok: false, detail: 'switched off (Abilities > Tools)' } : e ? ok(e.installed, e.detail) : { ok: true, detail: 'ready' },
        verify: m.verify, fallback: m.fallback ?? [], agent: !!m.agent,
      });
    }
    for (const s of skills()) out.push({ id: `skill:${s.slug}`, name: s.name, source: 'skill', description: String(s.description ?? '').slice(0, 400), input: null, output: 'instructions the model follows', execution: 'use_skill', dependencies: [], installed: true, platforms: ['any'], online: false, permission: 'none', security: 'read', timeoutMs: 5_000, health: { ok: true, detail: 'ready' }, verify: 'the steps it describes, each with its own tool', fallback: [] });
    for (const c of connections()) out.push({ id: `mcp:${c.name}`, name: c.name, source: 'mcp', description: `MCP connection ${c.name}${c.tools?.length ? `: ${c.tools.slice(0, 8).join(', ')}` : ''}`, input: null, output: "the connection's answer", execution: 'use_connection', dependencies: [], installed: true, platforms: ['any'], online: true, permission: 'yes', security: 'external', timeoutMs: 120_000, health: c.enabled ? { ok: true, detail: 'connected' } : { ok: false, detail: 'switched off' }, verify: "the connection's answer", fallback: [] });
    for (const s of evolved()) out.push({ id: `evolved:${s.name}`, name: s.name, source: 'evolved', description: String(s.description ?? '').slice(0, 400), input: null, output: 'JSON', execution: 'sandboxed run (evolve-registry.mjs)', dependencies: ['sandbox'], installed: true, platforms: ['win32', 'linux'], online: (s.network ?? []).length > 0, permission: (s.network ?? []).length ? 'owner' : 'none', security: (s.network ?? []).length ? 'external' : 'read', timeoutMs: 20_000, health: s.enabled ? (eng.sandbox?.installed === false ? { ok: false, detail: 'no sandbox on this computer' } : { ok: true, detail: `${s.active}${s.stats?.runs ? `, ${s.stats.runs} runs` : ''}` }) : { ok: false, detail: s.stoppedBy ? `switched off (${s.stoppedBy})` : 'switched off' }, verify: 'its sandboxed tests, and the SHA-256 lock before each run', fallback: [] });
    for (const a of agents()) out.push({ id: `agent:${a.id}`, name: a.label, source: 'agent', description: a.hint, input: null, output: 'a report and files', execution: `send_agent (subagent "${a.id}") or a step of send_team`, dependencies: [], installed: true, platforms: ['any'], online: a.id === 'scout', permission: 'actions', security: a.type === 'maker' ? 'create' : a.type === 'organizer' ? 'change' : 'read', timeoutMs: 30 * 60_000, health: { ok: true, detail: a.via === 'chat' ? "on the chat's own model" : `on ${a.via}` }, verify: "the agent's report and files", fallback: [] });
    for (const [k, e] of Object.entries(eng)) out.push({ id: `engine:${k}`, name: e.label ?? k, source: 'engine', description: e.description ?? k, input: e.input ?? null, output: e.output ?? '', execution: e.execution ?? 'used by tools', dependencies: e.dependencies ?? [], installed: !!e.installed, platforms: e.platforms ?? [platform], online: !!e.online, permission: e.permission ?? 'none', security: 'read', timeoutMs: e.timeoutMs ?? 0, health: ok(e.installed, e.detail), verify: e.verify ?? '', fallback: e.fallback ?? [],
      licence: e.licence ?? null, hardware: e.hardware ?? null, memory: e.memory ?? null, startup: e.startup ?? null, typical: e.typical ?? null, recovery: e.recovery ?? null });
    return out;
  }
  return {
    list: ({ source = null, healthy = null } = {}) => all().filter((c) => (!source || c.source === source) && (healthy == null || c.health.ok === healthy)),
    get: (id) => all().find((c) => c.id === id || c.name === id) ?? null,
    /** The capabilities whose name or description share the most words with the query (IDF-weighted). */
    find(query, k = 8) {
      const list = all(), q = new Set(words(query).filter((w) => w.length > 2));
      if (!q.size) return [];
      const df = new Map();
      for (const c of list) for (const w of new Set(words(`${c.name} ${c.description}`))) df.set(w, (df.get(w) ?? 0) + 1);
      return list.map((c) => {
        const nameW = new Set(words(c.name.replace(/_/g, ' '))), descW = new Set(words(c.description));
        let s = 0; for (const w of q) { const idf = Math.log(1 + list.length / (df.get(w) ?? list.length)); if (nameW.has(w)) s += 2 * idf; else if (descW.has(w)) s += idf; }
        return { c, s };
      }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, k).map((x) => x.c);
    },
    health: () => all().filter((c) => !c.health.ok).map((c) => ({ id: c.id, detail: c.health.detail })),
  };
}

// CLU Stage 5: the specialist engines CLU carries, as registry entries (the sidecar adds which are installed and
// ready). Times and memory as measured on 4 CPU cores (docs/capabilities/ENGINES.md).
export const ENGINES = {
  rdkit: { label: 'RDKit (molecules)', description: 'Reads and checks chemical structures (SMILES), formulas, rings; draws the standard 2D depiction', licence: 'BSD-3-Clause', input: 'SMILES', output: 'validity, formula, atom and ring counts, SVG', execution: 'WebAssembly in the sidecar (chem.mjs)', hardware: 'any CPU', memory: '~40 MB', startup: '0.3 s (first use)', typical: '<10 ms a molecule', verify: 'RDKit parses and sanitises the structure; formulas compared with the known ones', recovery: 'a structure RDKit cannot read is refused with its reason; a known name replaces a wrong structure', platforms: ['win32', 'darwin', 'linux'] },
  science: { label: 'Scientific data (Astropy values, NASA fact sheets)', description: 'Masses, sizes, distances and periods of the Sun, planets, the Moon, Pluto and Titan; space-history milestones; unit conversions', licence: 'CLU (values: IAU 2015 via Astropy, BSD-3; NASA, public domain)', input: 'a body and a property, or a chart or timeline', output: 'sourced values; corrected charts and timelines', execution: 'science.mjs in the sidecar', hardware: 'any CPU', memory: 'negligible', startup: 'none', typical: '<1 ms', verify: 'values checked against Astropy 8.0.3 and Pint 0.26.2 (test/science.test.mjs)', recovery: 'values off by more than 2% are replaced and the correction is said', platforms: ['win32', 'darwin', 'linux'] },
  vegalite: { label: 'Vega-Lite (interactive charts)', description: 'Charts with hover values, pan and zoom, saved as files', licence: 'BSD-3-Clause', input: 'a graph or bars mark', output: 'HTML file (Data/charts)', execution: 'inlined into the saved file (interactive.mjs)', hardware: 'a browser', memory: 'browser', startup: 'none (file written in ms)', typical: 'opens in ~1 s', verify: 'every value in the file equals the checked data; browser test (test/interactive.test.mjs)', recovery: 'the overlay card is drawn regardless', platforms: ['win32', 'darwin', 'linux'] },
  vistimeline: { label: 'vis-timeline (interactive timelines)', description: 'Zoomable, draggable, editable timelines, saved as files', licence: 'Apache-2.0 OR MIT', input: 'a timeline mark', output: 'HTML file (Data/timelines)', execution: 'inlined into the saved file (interactive.mjs)', hardware: 'a browser', memory: 'browser', startup: 'none', typical: 'opens in ~1 s', verify: 'events on their dates; browser test', recovery: 'events without a usable date are left out; none at all: refused with the reason', platforms: ['win32', 'darwin', 'linux'] },
  threejs: { label: 'three.js (interactive 3D)', description: 'Lit 3D scenes with orbits, rings, animation and camera controls, saved as files', licence: 'MIT', input: 'a model mark', output: 'HTML file (Data/scenes)', execution: 'inlined into the saved file (scene3d.mjs)', hardware: 'a browser with WebGL', memory: 'browser', startup: 'none', typical: 'opens in ~1 s', verify: 'browser test: shapes, rings, orbit path and motion, camera', recovery: 'without WebGL the page says so; the overlay keeps its own 3D', platforms: ['win32', 'darwin', 'linux'] },
  searxng: { label: 'SearXNG (metasearch, optional)', description: 'A local metasearch service the user runs; one more search engine for research', licence: 'AGPL-3.0 (a separate service, not bundled)', input: 'a query', output: 'ranked results with dates', execution: 'its JSON API (research.mjs)', hardware: 'Docker or Python, on this computer', memory: '~150 MB (its own process)', startup: 'its own', typical: '~1 s a query', verify: 'results ranked with the engines\' and the pages read', recovery: 'down or not configured: the engines and wikis alone', online: true, platforms: ['win32', 'darwin', 'linux'] },
};

/** The model's tool over the registry: search what CLU can do, with whether each is ready and how to use it. */
export function capabilityTool(caps) {
  return {
    name: 'capabilities', label: 'capabilities',
    description: "Look up what CLU can do for a request (its tools, skills, connections, its own evolved abilities, specialist agents and engines), with whether each is ready, how to call it, what it needs and its fallback. Use it when unsure which tool fits, before saying something can't be done, and before developing a new ability (it may exist).",
    parameters: z.object({ query: z.string().min(2).max(200).describe('What the request needs, in a few words'), source: z.enum(['native', 'skill', 'mcp', 'evolved', 'agent', 'engine']).optional() }),
    execute: async ({ query, source }) => {
      const hits = caps.find(query, 8).filter((c) => !source || c.source === source);
      if (!hits.length) return `Nothing CLU has matches "${query}". It may need a new ability (Project Evolve), or another way to do it.`;
      return hits.map((c) => `- ${c.name} [${c.source}] ${c.health.ok ? 'ready' : `NOT READY: ${c.health.detail}`}; how: ${c.execution}; needs ${c.permission === 'none' ? 'no permission' : c.permission === 'actions' ? '"Allow File Edits & Commands"' : c.permission === 'yes' ? 'a yes each time' : 'the owner'}${c.online ? ', the internet' : ''}; checked by: ${c.verify}${c.fallback.length ? `; if it fails: ${c.fallback.join(', ')}` : ''}. ${c.description.slice(0, 160)}`).join('\n');
    },
  };
}
