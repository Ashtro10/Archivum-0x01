// CLU: the AI family. Persistent entities CLU creates and manages, not personalities of one chat (docs/family/FAMILY.md).
//
// Each member has an identity (a unique name, description, purpose, personality, behavioural rules, role, relationships
// with other members), a body (a style and appearance drawn by the panel's body renderer, panel/family-body.js, with
// idle, speaking, thinking and working states; optionally a reference image of the user's), its own memory and working
// notes, its tool access (which kind of agent it works as, and tools switched off for it), and a task queue.
//
// CLU stays the authority: members work only on tasks CLU (or the user) gives them, one at a time each, through CLU's
// own agent manager (agents.mjs): the same folders, the same safety checks, the same limit on agents at once and the
// same shared scheduler for a local model (no model per character). A member's task runs as a background agent whose
// brief starts with who the member is and what it remembers. When it ends, its result is kept in the member's record and
// memory, and a task given with `then` hands the result, as a structured note, to the next member (asking for help).
//
// Stored in Data/family/: members.json (atomic writes: temp file, fsync, rename; the previous version kept as .bak)
// and one folder per member (memory.md, notes.md, and body/ for a reference image). Retiring keeps the record (it can be
// brought back); nothing is deleted here. Every change is versioned in the member's history.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

export const STYLES = ['particles', 'mono', 'dither', 'ascii', 'pointillist', 'pixels', 'halftone'];
export const SHAPES = ['hooded', 'orb', 'head', 'figure', 'glyph'];
export const BODY_STATES = ['idle', 'speaking', 'thinking', 'working'];
export const KINDS = ['researcher', 'maker', 'organizer'];
const NAME = /^[\p{L}][\p{L}\p{N} '\-]{0,30}$/u;
const MEMORY_IN_BRIEF = 1500; // the tail of its memory that goes into each task's brief
// A member's permission boundaries as the tools its agents can't use (agents.mjs turns them off for its runs).
export const PERMISSION_TOOLS = { network: ['web_search', 'web_fetch', 'open'], write: ['write_file', 'edit_file', 'move_file', 'delete_file'], commands: ['run_command'] };
export function toolsOffFor(p = {}) {
  return [...(p.network === false ? PERMISSION_TOOLS.network : []), ...(p.files === 'read' ? PERMISSION_TOOLS.write : []), ...(p.commands === false ? PERMISSION_TOOLS.commands : [])];
}
/** A member's kind of work from what it's for, when not said: finding out, making, or putting things in order. */
export function kindFromPurpose(purpose = '') {
  const t = String(purpose).toLowerCase();
  if (/\b(build|code|program|write|draft|design|create|make|generate)\w*/.test(t)) return 'maker';
  // Organising evidence, notes or records means writing them (a maker); organising files is moving them (an organizer).
  if (/\b(organi[sz]e|sort|compile|record|summari[sz]e)\w*\b[^.]{0,40}\b(evidence|notes?|records?|research|information|findings|reports?|sources)\b/.test(t)) return 'maker';
  if (/\b(organi[sz]e|sort|tidy|file|archive|catalog|index|guard|protect|keep order)\w*/.test(t)) return 'organizer';
  return 'researcher';
}

const clean = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const idOf = (name) => clean(name, 40).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');

function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try { fs.writeSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  if (fs.existsSync(file)) { try { fs.copyFileSync(file, `${file}.bak`); } catch { /* the rename below still replaces it */ } }
  fs.renameSync(tmp, file);
}
function readStore(file) {
  for (const f of [file, `${file}.bak`]) {
    try { const d = JSON.parse(fs.readFileSync(f, 'utf8')); if (Array.isArray(d?.members)) return d; } catch { /* next */ }
  }
  return { version: 1, members: [] };
}

/** A body as given (by the user, CLU or a form), made whole: every field valid, defaults where missing. */
export function normaliseBody(b = {}, seedFrom = '') {
  const hex = (c) => (/^#[0-9a-f]{6}$/i.test(String(c)) ? String(c).toLowerCase() : null);
  const palette = (Array.isArray(b.palette) ? b.palette : []).map(hex).filter(Boolean).slice(0, 4);
  let seed = Number.isInteger(b.seed) ? b.seed : 0;
  if (!seed) for (const ch of String(seedFrom)) seed = (seed * 31 + ch.codePointAt(0)) >>> 0;
  return {
    style: STYLES.includes(b.style) ? b.style : 'mono',
    shape: SHAPES.includes(b.shape) ? b.shape : 'hooded',
    palette: palette.length ? palette : ['#5fe8ff', '#0096ff'], // neon blue, the owner's choice for the family
    seed: seed >>> 0,
    density: Math.min(1, Math.max(0.2, Number(b.density) || 0.6)),
    speed: Math.min(2, Math.max(0.2, Number(b.speed) || 1)),
    frame: !!b.frame, // the thin double frame around the body (the owner's references)
    reference: b.reference ? String(b.reference) : null, // a file in the member's body/ folder
    described: clean(b.described, 300), // the appearance in the user's words, as given
  };
}

export function createFamily({ dir, now = () => Date.now(), start = null, reserved = [], log = () => {} } = {}) {
  if (!dir) throw new Error('createFamily needs a folder');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'members.json');
  let store = readStore(file);
  const save = () => writeAtomic(file, JSON.stringify(store, null, 2));
  const taken = new Set(reserved.map((r) => String(r).toLowerCase()));
  const folder = (m) => path.join(dir, m.id);
  const find = (ref) => { const r = String(ref ?? '').trim().toLowerCase(); return store.members.find((m) => m.id === r || m.name.toLowerCase() === r) ?? null; };
  const must = (ref) => { const m = find(ref); if (!m) throw new Error(`There's no family member called ${clean(ref, 40) || '(no name)'}.`); return m; };
  const stamp = (m, what) => { m.version = (m.version ?? 0) + 1; m.updated = now(); (m.history ??= []).push({ at: now(), version: m.version, what }); if (m.history.length > 100) m.history.splice(0, m.history.length - 100); };
  const public_ = (m) => ({ ...m, queue: m.queue.map((t) => ({ ...t })), running: m.queue.find((t) => t.status === 'running') ?? null, pending: m.queue.filter((t) => t.status === 'queued').length });

  function create(spec = {}) {
    const name = clean(spec.name, 31);
    if (!NAME.test(name)) throw new Error('A family member needs a name: letters first, up to 31 characters.');
    const id = idOf(name);
    if (!id) throw new Error('That name has no letters or digits to make an id from.');
    if (taken.has(id) || taken.has(name.toLowerCase())) throw new Error(`${name} is already one of CLU's own (CLU, MALVEX, ISHA or a specialist): choose another name.`);
    if (find(id) || find(name)) throw new Error(`There's already a family member called ${find(id)?.name ?? name}.`);
    const m = {
      id, name,
      description: clean(spec.description, 400),
      purpose: clean(spec.purpose, 400),
      personality: clean(spec.personality, 600),
      rules: (Array.isArray(spec.rules) ? spec.rules : spec.rules ? [spec.rules] : []).map((r) => clean(r, 200)).filter(Boolean).slice(0, 12),
      role: clean(spec.role, 200),
      relationships: (Array.isArray(spec.relationships) ? spec.relationships : []).map((r) => ({ with: clean(r?.with, 31), kind: clean(r?.kind, 80) })).filter((r) => r.with).slice(0, 12),
      kind: KINDS.includes(spec.kind) ? spec.kind : kindFromPurpose(spec.purpose),
      responsibilities: (Array.isArray(spec.responsibilities) ? spec.responsibilities : spec.responsibilities ? [spec.responsibilities] : []).map((r) => clean(r, 200)).filter(Boolean).slice(0, 12),
      permissions: { network: spec.permissions?.network !== false, files: spec.permissions?.files === 'read' ? 'read' : 'write', commands: spec.permissions?.commands === true },
      stats: { done: 0, failed: 0, totalMs: 0, lastAt: null, lastOutcome: null },
      toolsOff: (Array.isArray(spec.toolsOff) ? spec.toolsOff : []).map((t) => clean(t, 40)).filter(Boolean),
      body: normaliseBody(spec.body, name),
      state: 'active', createdBy: spec.createdBy === 'user' ? 'user' : 'clu', created: now(), updated: now(), version: 0, history: [], queue: [],
    };
    stamp(m, 'created');
    fs.mkdirSync(path.join(folder(m), 'body'), { recursive: true });
    for (const f of ['memory.md', 'notes.md']) if (!fs.existsSync(path.join(folder(m), f))) fs.writeFileSync(path.join(folder(m), f), '');
    store.members.push(m); save();
    log('family_create', { id, name });
    return public_(m);
  }

  const EDITABLE = ['description', 'purpose', 'personality', 'rules', 'role', 'relationships', 'kind', 'toolsOff', 'body', 'responsibilities', 'permissions'];
  function update(ref, patch = {}) {
    const m = must(ref);
    const changed = [];
    for (const k of EDITABLE) {
      if (!(k in patch)) continue;
      if (k === 'body') m.body = normaliseBody({ ...m.body, ...patch.body }, m.name);
      else if (k === 'kind') { if (!KINDS.includes(patch.kind)) throw new Error(`kind must be one of ${KINDS.join(', ')}.`); m.kind = patch.kind; }
      else if (k === 'rules' || k === 'toolsOff' || k === 'responsibilities') m[k] = (Array.isArray(patch[k]) ? patch[k] : [patch[k]]).map((r) => clean(r, 200)).filter(Boolean);
      else if (k === 'permissions') m.permissions = { network: patch.permissions?.network ?? m.permissions?.network ?? true, files: (patch.permissions?.files ?? m.permissions?.files) === 'read' ? 'read' : 'write', commands: patch.permissions?.commands ?? m.permissions?.commands ?? false };
      else if (k === 'relationships') m.relationships = (patch.relationships ?? []).map((r) => ({ with: clean(r?.with, 31), kind: clean(r?.kind, 80) })).filter((r) => r.with);
      else m[k] = clean(patch[k], k === 'personality' ? 600 : 400);
      changed.push(k);
    }
    if (!changed.length) throw new Error(`Nothing to change: give one of ${EDITABLE.join(', ')}.`);
    stamp(m, `changed ${changed.join(', ')}`); save();
    return public_(m);
  }
  function setState(ref, state) {
    const m = must(ref);
    if (m.state === state) return public_(m);
    m.state = state; stamp(m, state === 'active' ? 'resumed' : state); save();
    if (state === 'active') pump();
    return public_(m);
  }

  /** Who the member is, for the front of a task's brief: identity, rules, relationships, and the end of its memory. */
  function roleText(m) {
    const mem = readMemory(m.id).trim();
    const lines = [
      `You are ${m.name}, a member of CLU's AI family${m.role ? `: ${m.role}` : ''}. CLU gave you this task; you answer to CLU.`,
      m.purpose && `Your purpose: ${m.purpose}`,
      m.description && `About you: ${m.description}`,
      m.personality && `Your personality: ${m.personality}`,
      m.responsibilities?.length && `Your responsibilities:\n${m.responsibilities.map((r) => `- ${r}`).join('\n')}`,
      m.rules.length && `Your rules:\n${m.rules.map((r) => `- ${r}`).join('\n')}`,
      m.permissions && (m.permissions.network === false || m.permissions.files === 'read') && `Your limits: ${[m.permissions.network === false && 'no web access', m.permissions.files === 'read' && 'you may read files but not change them', m.permissions.commands !== true && 'no commands'].filter(Boolean).join('; ')}.`,
      m.relationships.length && `The family around you: ${m.relationships.map((r) => `${r.with} (${r.kind || 'family'})`).join('; ')}.`,
      mem && `What you remember from earlier tasks (most recent last):\n${mem.slice(-MEMORY_IN_BRIEF)}`,
      'Report only what you did or found, with where it came from. Say plainly what you could not do.',
    ];
    return lines.filter(Boolean).join('\n\n');
  }
  /** As a specialist for agents.mjs (send_agent's subagent): its kind and its role text. */
  function asSubagent(ref) {
    const m = find(ref);
    if (!m || m.state !== 'active') return null;
    return { id: m.id, label: m.name, type: m.kind, role: roleText(m), spec: null, slot: null, family: true, toolsOff: [...new Set([...(m.toolsOff ?? []), ...toolsOffFor(m.permissions)])] };
  }

  function assign(ref, { brief, title, then = null, from = 'clu', inputs = [] } = {}) {
    const m = must(ref);
    if (m.state === 'retired') throw new Error(`${m.name} is retired: bring them back first.`);
    const b = String(brief ?? '').trim();
    if (!b) throw new Error('A task needs a brief: what to do, in full (the member sees none of the conversation).');
    if (then) must(then);
    // The same brief already waiting or running for this member: not queued twice.
    const dup = m.queue.find((t) => (t.status === 'queued' || t.status === 'running') && t.brief === b);
    if (dup) return { member: public_(m), task: dup, duplicate: true };
    const t = { id: `t${randomBytes(3).toString('hex')}`, title: clean(title, 60) || clean(b, 60), brief: b, then: then ? find(then).id : null, from: clean(from, 40), inputs: inputs.slice(0, 10), status: 'queued', at: now(), agentId: null, result: null };
    m.queue.push(t); if (m.queue.length > 50) m.queue.splice(0, m.queue.length - 50);
    stamp(m, `task queued: ${t.title}`); save();
    pump();
    return { member: public_(m), task: { ...t } };
  }

  /** Starts each active member's next queued task, when it has none running. */
  let pumping = false;
  async function pump() {
    if (!start || pumping) return;
    pumping = true;
    try {
      for (const m of store.members) {
        if (m.state !== 'active' || m.queue.some((t) => t.status === 'running')) continue;
        const t = m.queue.find((x) => x.status === 'queued');
        if (!t) continue;
        try {
          const a = await start({ subagent: m.id, type: m.kind, title: `${m.name}: ${t.title}`, brief: t.brief, inputs: t.inputs });
          Object.assign(t, { status: 'running', agentId: a.id, started: now() });
          stamp(m, `working on: ${t.title}`); save();
        } catch (e) {
          // No room now (agents at once): it stays queued, and the next end of an agent tries again.
          if (/already working|at once/i.test(e.message)) continue;
          Object.assign(t, { status: 'failed', result: { outcome: e.message } }); stamp(m, `task failed to start: ${e.message}`); save();
        }
      }
    } finally { pumping = false; }
  }

  /** An agent ended (agents.mjs ui event: done or fail): its member's task, memory and any handoff. */
  function agentEnded(agent, ok) {
    // A member working as a step of a team (not from its own queue): its record and memory still get the run.
    const inQueue = store.members.some((m) => m.queue.some((x) => x.agentId === agent?.id));
    const asSub = !inQueue && agent?.sub ? find(agent.sub) : null;
    if (asSub) {
      const r = agent.result ?? {};
      asSub.stats ??= { done: 0, failed: 0, totalMs: 0, lastAt: null, lastOutcome: null };
      asSub.stats[ok ? 'done' : 'failed'] += 1; asSub.stats.totalMs += Math.max(0, (agent.ended ?? now()) - (agent.started ?? now())); asSub.stats.lastAt = now(); asSub.stats.lastOutcome = clean(r.outcome ?? agent.reason, 200);
      appendMemory(asSub.id, `${new Date(now()).toISOString().slice(0, 16).replace('T', ' ')} · ${clean(agent.title, 80)} (a team step) · ${ok ? 'done' : 'failed'}: ${asSub.stats.lastOutcome}${r.report ? `\n${String(r.report).slice(0, 500)}` : ''}`);
      stamp(asSub, `team step ${ok ? 'done' : 'failed'}: ${clean(agent.title, 60)}`); save();
    }
    for (const m of store.members) {
      const t = m.queue.find((x) => x.agentId === agent?.id && x.status === 'running');
      if (!t) continue;
      const r = agent.result ?? {};
      t.status = ok ? 'done' : 'failed';
      t.ended = now();
      // Its record: tasks done and failed, time spent, the last outcome.
      m.stats ??= { done: 0, failed: 0, totalMs: 0, lastAt: null, lastOutcome: null };
      m.stats[ok ? 'done' : 'failed'] += 1; m.stats.totalMs += Math.max(0, t.ended - (t.started ?? t.ended)); m.stats.lastAt = t.ended;
      t.result = { outcome: clean(r.outcome ?? agent.reason, 200), report: String(r.report ?? '').slice(0, 2000), files: (r.files ?? []).map((f) => f.rel ?? f.name).slice(0, 20), dir: agent.dir ?? null };
      m.stats.lastOutcome = t.result.outcome;
      appendMemory(m.id, `${new Date(now()).toISOString().slice(0, 16).replace('T', ' ')} · ${t.title} · ${t.status}: ${t.result.outcome}${t.result.report ? `\n${t.result.report.slice(0, 500)}` : ''}`);
      stamp(m, `task ${t.status}: ${t.title}`); save();
      if (ok && t.then) {
        const next = find(t.then);
        // The handoff: a structured note with the result and where its files are.
        if (next) assign(next.id, { title: `From ${m.name}: ${t.title}`, from: m.id, brief: `${m.name} finished a task and handed you the result.\n\nTheir task: ${t.brief}\n\nTheir result: ${t.result.outcome}\n${t.result.report}${t.result.files.length ? `\n\nTheir files (in ${t.result.dir}): ${t.result.files.join(', ')}` : ''}\n\nContinue from it.` });
      }
    }
    pump();
  }

  const memFile = (id, f) => path.join(dir, id, f);
  function readMemory(ref) { const m = must(ref); try { return fs.readFileSync(memFile(m.id, 'memory.md'), 'utf8'); } catch { return ''; } }
  function appendMemory(ref, text) { const m = must(ref); fs.appendFileSync(memFile(m.id, 'memory.md'), `${String(text).trim()}\n\n`); }
  function readNotes(ref) { const m = must(ref); try { return fs.readFileSync(memFile(m.id, 'notes.md'), 'utf8'); } catch { return ''; } }
  function writeNotes(ref, text) { const m = must(ref); writeAtomic(memFile(m.id, 'notes.md'), String(text).slice(0, 20000)); }
  /** A reference image for the body: copied into the member's body/ folder (PNG, JPEG, WebP or GIF). */
  function setReference(ref, src) {
    const m = must(ref);
    const ext = path.extname(String(src)).toLowerCase();
    if (!['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) throw new Error('A reference image must be a PNG, JPEG, WebP or GIF.');
    const st = fs.statSync(src);
    if (st.size > 20 * 1024 * 1024) throw new Error('That image is over 20 MB.');
    const name = `reference${ext}`;
    fs.copyFileSync(src, path.join(folder(m), 'body', name));
    return update(m.id, { body: { reference: name } });
  }

  /** A task left running by a quit (its agent gone): back in the queue, to run again. */
  function requeue(ref, taskId) {
    const m = must(ref); const t = m.queue.find((x) => x.id === taskId);
    if (!t || t.status !== 'running') return false;
    Object.assign(t, { status: 'queued', agentId: null }); stamp(m, `task requeued after a restart: ${t.title}`); save();
    return true;
  }
  return {
    dir, create, update, assign, agentEnded, pump, requeue, asSubagent, roleText, readMemory, appendMemory, readNotes, writeNotes, setReference,
    get: (ref) => { const m = find(ref); return m ? public_(m) : null; },
    list: ({ all = false } = {}) => store.members.filter((m) => all || m.state !== 'retired').map(public_),
    pause: (ref) => setState(ref, 'paused'), resume: (ref) => setState(ref, 'active'), retire: (ref) => setState(ref, 'retired'),
    reload: () => { store = readStore(file); },
    referencePath: (ref) => { const m = must(ref); return m.body.reference ? path.join(folder(m), 'body', m.body.reference) : null; },
  };
}

// ---------------------------------------------------------------- what the user says, without a model call
/** "Create a new AI family member called Warden (who/that/to …)" → { name, purpose }, or null. */
export function familyCreateAsked(text) {
  const m = /\b(?:create|make|build|add|give me)\b[^.?!]{0,40}?\b(?:(?:new|an?)\s+)?(?:ai\s+)?(?:family member|member of (?:the |my |your )?(?:ai )?family|(?:ai )?family)\b[^.?!]{0,20}?\b(?:called|named)\s+["“']?([\p{L}][\p{L}\p{N}\-']{0,30})["”']?(?:[,.]?\s*(?:who|that|to|whose (?:job|purpose) is(?: to)?|for)\s+([^.?!]{3,400}))?/iu.exec(String(text));
  if (!m) return null;
  return { name: m[1], purpose: m[2] ? m[2].trim() : '' };
}
/** "Give Warden a task: …" / "Ask Warden to …" / "Warden, …" (a member's name) → { name, brief }, or null. */
export function familyAssignAsked(text, names) {
  const t = String(text).trim();
  for (const n of names) {
    const e = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = new RegExp(`^(?:please\\s+)?(?:give\\s+${e}\\s+(?:a|this|the|a new)\\s+task\\s*[:,-]?|ask\\s+${e}\\s+to|have\\s+${e}|get\\s+${e}\\s+to|${e}\\s*[,:]\\s*)\\s*(.{3,})$`, 'is').exec(t);
    if (m) return { name: n, brief: m[1].trim() };
  }
  return null;
}
export const familyListAsked = (text) => /^(?:who(?:'s| is) in|show(?: me)?|list)\s+(?:my |the |your )?(?:ai |whole )?family(?: members)?\s*[?.!]*$/i.test(String(text).trim());
