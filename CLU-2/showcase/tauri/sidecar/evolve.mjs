// CLU Project Evolve, round 1: the evolution history (docs/evolve/ARCHITECTURE.md).
// Every attempt CLU makes to grow an ability or improve itself is an attempt here: what it wanted, why, what it made,
// with which model, its tests, repairs, dependencies, approval, deployment and rollbacks. Attempts move through fixed
// states (a transition not on the list is refused), and everything that happens is appended to a hash-chained journal
// (the tool record's chain, toolrecord.mjs), so a line changed or removed afterwards is found by verify().
// Settings: the autonomy level (1 observe, 2 experiment, 3 activate, 4 modify core) and pause. Only the owner (the
// panel) can change them; the model gets no way to. After a restart, attempts that were under way are marked
// interrupted (nothing resumes on its own).
// Storage: Data/evolution/ (no tool or agent can write in Data, safety.mjs): attempts.json (atomic, with a backup copy,
// through the sidecar's JSON helpers) and journal.jsonl (append-only).
import fs from 'node:fs';
import path from 'node:path';
import { GENESIS, hashOf } from './toolrecord.mjs';

export const LEVELS = Object.freeze({ 1: 'observe', 2: 'experiment', 3: 'activate', 4: 'core' });
export const KINDS = Object.freeze(['tool', 'workflow', 'integration', 'skill-improvement', 'core']);
// The states, and where each may go next. Terminal: activated, applied, rejected, failed, cancelled, rolled-back (an
// activated or applied attempt can still be rolled back).
export const NEXT = Object.freeze({
  observed: ['planned', 'rejected', 'cancelled', 'failed'],
  planned: ['generating', 'rejected', 'cancelled', 'failed'],
  generating: ['testing', 'failed', 'cancelled', 'interrupted'],
  testing: ['verified', 'repairing', 'failed', 'cancelled', 'interrupted'],
  repairing: ['testing', 'failed', 'cancelled', 'interrupted'],
  verified: ['activated', 'proposed', 'rejected', 'cancelled'],
  proposed: ['applied', 'rejected', 'cancelled'],
  activated: ['rolled-back', 'disabled'],
  disabled: ['activated', 'rolled-back'],
  applied: ['rolled-back'],
  interrupted: ['planned', 'cancelled', 'failed'],
  rejected: [], failed: [], cancelled: [], 'rolled-back': [],
});
export const ACTIVE = new Set(['generating', 'testing', 'repairing']);
// Which level each step needs: generating and testing code needs 2; activating a skill without asking needs 3;
// preparing a core change needs 4 (applying one always needs the owner, at any level).
export const NEEDS = Object.freeze({ planned: 1, generating: 2, testing: 2, repairing: 2, verified: 2, activated: 3, proposed: 2 });
const OWNER_ONLY = new Set(['applied']);
const MAX = { goal: 300, why: 600, text: 400, list: 60 };
const clip = (s, n) => String(s ?? '').replace(/[\u0000-\u0008\u000b-\u001f]+/g, ' ').trim().slice(0, n);

/**
 * dir: Data/evolution. read(file, fallback) / write(file, data): the sidecar's JSON helpers (atomic, with a backup).
 * now(): ms. newId(): an attempt id (tests pass their own).
 */
export function createEvolution({ dir, read, write, now = () => Date.now(), newId = () => `ev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}` }) {
  const files = { attempts: path.join(dir, 'attempts.json'), journal: path.join(dir, 'journal.jsonl') };
  fs.mkdirSync(dir, { recursive: true });
  let db = read(files.attempts, null);
  if (!db || typeof db !== 'object' || !Array.isArray(db.attempts)) db = { version: 1, settings: { level: 1, paused: false }, attempts: [] };
  db.settings = { level: LEVELS[db.settings?.level] ? db.settings.level : 1, paused: !!db.settings?.paused };
  const save = () => write(files.attempts, db);

  // ---- the journal: the tool record's chain (seq, ts, actor, kind, subject, text, prev, hash) ----
  let tail = null;
  const lines = () => {
    let raw = '';
    try { raw = fs.readFileSync(files.journal, 'utf8'); } catch { return []; }
    return raw.split('\n').filter((l) => l.trim()).map((l) => { try { return JSON.parse(l); } catch { return { broken: l }; } });
  };
  const last = () => {
    if (tail) return tail;
    const all = lines(), l = all.at(-1);
    tail = l && !l.broken ? { seq: l.seq, hash: l.hash } : { seq: all.length, hash: GENESIS };
    return tail;
  };
  function journal(kind, { actor = 'clu', subject = '', text = '' } = {}) {
    const prev = last();
    const e = { seq: prev.seq + 1, ts: now(), actor: clip(actor, 40), kind: clip(kind, 40), subject: clip(subject, 80), text: clip(text, MAX.text), prev: prev.hash };
    e.hash = hashOf(prev.hash, e);
    fs.appendFileSync(files.journal, `${JSON.stringify(e)}\n`);
    tail = { seq: e.seq, hash: e.hash };
    return e;
  }

  const find = (id) => db.attempts.find((a) => a.id === id) ?? null;
  const need = (id) => { const a = find(id); if (!a) throw new Error(`No evolution attempt ${id}.`); return a; };
  const level = () => db.settings.level;

  /** Whether `step` may happen now: not while paused, and only at the level it needs. → null, or the reason. */
  function blocked(step) {
    if (db.settings.paused && step !== 'observed') return 'Evolution is paused.';
    const n = NEEDS[step];
    if (n && level() < n) return `That needs autonomy level ${n} (${LEVELS[n]}); it is at ${level()} (${LEVELS[level()]}).`;
    return null;
  }

  // Recovery: attempts that were under way when CLU stopped are interrupted, said in the journal. Nothing resumes.
  const stale = db.attempts.filter((a) => ACTIVE.has(a.status));
  for (const a of stale) {
    a.history.push({ at: now(), from: a.status, to: 'interrupted', by: 'clu', note: 'CLU stopped while this was under way' });
    a.status = 'interrupted'; a.updatedAt = now();
  }
  if (stale.length) { save(); journal('recovery', { subject: 'restart', text: `${stale.length} attempt(s) under way were marked interrupted: ${stale.map((a) => a.id).join(', ')}` }); }

  return {
    files,
    level,
    paused: () => db.settings.paused,
    settings: () => ({ ...db.settings, name: LEVELS[db.settings.level] }),
    blocked,
    /** The owner only (the panel): set the autonomy level 1-4. */
    setLevel(n, { by }) {
      if (by !== 'owner') throw new Error('Only you can change the evolution level, from the panel.');
      if (!LEVELS[n]) throw new Error('The level is 1 (observe), 2 (experiment), 3 (activate) or 4 (modify core).');
      if (db.settings.level === n) return false;
      const was = db.settings.level; db.settings.level = n; save();
      journal('settings.level', { actor: 'owner', subject: 'level', text: `${was} (${LEVELS[was]}) → ${n} (${LEVELS[n]})` });
      return true;
    },
    /** The owner only: pause (running attempts are cancelled) or resume. */
    setPaused(on, { by }) {
      if (by !== 'owner') throw new Error('Only you can pause or resume evolution, from the panel.');
      on = !!on;
      if (db.settings.paused === on) return [];
      db.settings.paused = on;
      const cancelled = [];
      if (on) for (const a of db.attempts) if (ACTIVE.has(a.status) || a.status === 'planned') { a.history.push({ at: now(), from: a.status, to: 'cancelled', by: 'owner', note: 'evolution paused' }); a.status = 'cancelled'; a.updatedAt = now(); cancelled.push(a.id); }
      save();
      journal(on ? 'settings.pause' : 'settings.resume', { actor: 'owner', subject: 'paused', text: on ? `paused; cancelled: ${cancelled.join(', ') || 'none'}` : 'resumed' });
      return cancelled;
    },
    /** A new attempt, observed: what CLU wants to improve and why. */
    open({ kind, goal, why, gap = '', source = 'request', by = 'clu' }) {
      if (!KINDS.includes(kind)) throw new Error(`Unknown kind ${kind}.`);
      if (!clip(goal, MAX.goal)) throw new Error('An attempt needs a goal.');
      const a = { id: newId(), kind, goal: clip(goal, MAX.goal), why: clip(why, MAX.why), gap: clip(gap, MAX.why), source: clip(source, 40), status: 'observed',
        createdAt: now(), updatedAt: now(), plan: null, model: null, generated: null, tests: [], repairs: 0, deps: [], approval: null, deployment: null, rollbacks: [], ms: 0, history: [] };
      db.attempts.push(a); save();
      journal('attempt.open', { actor: by, subject: a.id, text: `${kind}: ${a.goal}` });
      return { ...a };
    },
    /** Move an attempt to `to` (fixed transitions; levels and pause enforced; applying a core change: the owner only). */
    move(id, to, { by = 'clu', note = '', ...fields } = {}) {
      const a = need(id);
      if (!(NEXT[a.status] ?? []).includes(to)) throw new Error(`An attempt can't go from ${a.status} to ${to}.`);
      if (OWNER_ONLY.has(to) && by !== 'owner') throw new Error('Only you can apply a change to CLU, from the panel.');
      if (to === 'activated' && a.kind === 'core') throw new Error('A core change is applied, not activated.');
      if (to === 'applied' && a.kind !== 'core') throw new Error('Only a core change is applied.');
      if (to === 'rejected' && a.status === 'proposed' && by !== 'owner') throw new Error('Only you can reject a proposal.');
      if (by !== 'owner') { const why = blocked(to); if (why) throw new Error(why); }
      for (const k of ['plan', 'model', 'generated', 'approval', 'deployment']) if (fields[k] !== undefined) a[k] = fields[k];
      if (Array.isArray(fields.deps)) a.deps = fields.deps.slice(0, MAX.list);
      if (Number.isFinite(fields.ms)) a.ms += Math.max(0, fields.ms);
      if (to === 'repairing') a.repairs++;
      if (to === 'rolled-back') a.rollbacks.push({ at: now(), by, note: clip(note, MAX.text) });
      a.history.push({ at: now(), from: a.status, to, by: clip(by, 40), ...(note ? { note: clip(note, MAX.text) } : {}) });
      a.status = to; a.updatedAt = now(); save();
      journal('attempt.move', { actor: by, subject: id, text: `${a.history.at(-1).from} → ${to}${note ? `: ${note}` : ''}` });
      return { ...a };
    },
    /** A journal entry for events outside an attempt's states (the registry: integrity, disable, remove). */
    note(kind, { actor = 'clu', subject = '', text = '' } = {}) {
      if (!/^skill\.[a-z-]+$/.test(kind)) throw new Error(`Unknown journal entry ${kind}.`);
      return journal(kind, { actor, subject, text });
    },
    /** A test's result on an attempt (what was tested, passed or not, a short detail). */
    test(id, { name, ok, detail = '', ms = 0 }) {
      const a = need(id);
      const t = { at: now(), name: clip(name, 80), ok: !!ok, detail: clip(detail, MAX.text), ms: Math.max(0, Math.round(ms)) };
      a.tests.push(t); a.tests = a.tests.slice(-MAX.list); a.updatedAt = now(); save();
      journal(ok ? 'test.pass' : 'test.fail', { subject: id, text: `${t.name}${t.detail ? `: ${t.detail}` : ''}` });
      return t;
    },
    get: (id) => { const a = find(id); return a ? JSON.parse(JSON.stringify(a)) : null; },
    /** Newest first. filter: { status, kind, q } (status may be a list). */
    list({ status = null, kind = null, q = '' } = {}) {
      const st = status == null ? null : new Set([].concat(status)), want = clip(q, 80).toLowerCase();
      return db.attempts.filter((a) => (!st || st.has(a.status)) && (!kind || a.kind === kind) && (!want || `${a.goal} ${a.why} ${a.gap}`.toLowerCase().includes(want)))
        .sort((x, y) => y.updatedAt - x.updatedAt).map((a) => JSON.parse(JSON.stringify(a)));
    },
    /** The journal, newest first (at most `limit`). */
    log: (limit = 100) => lines().filter((e) => !e.broken).reverse().slice(0, limit),
    /** Recomputes the journal's chain: the first line that doesn't match, or all intact. */
    verify() {
      let prev = GENESIS, n = 0;
      for (const e of lines()) {
        n++;
        if (e.broken) return { ok: false, records: n, firstBad: n, message: `Line ${n} of the evolution journal is damaged.` };
        if (e.prev !== prev || e.seq !== n) return { ok: false, records: n, firstBad: n, message: `The journal entry before #${n} is missing or changed.` };
        if (hashOf(prev, e) !== e.hash) return { ok: false, records: n, firstBad: n, message: `Journal entry #${n} was changed.` };
        prev = e.hash;
      }
      return { ok: true, records: n, firstBad: null, message: n ? `All ${n} journal entries are intact.` : 'The journal is empty.' };
    },
  };
}
