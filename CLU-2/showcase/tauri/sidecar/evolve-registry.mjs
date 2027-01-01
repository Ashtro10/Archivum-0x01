// CLU Project Evolve, round 4: the registry of evolved skills (docs/evolve/ARCHITECTURE.md).
// A verified candidate (evolve-forge.mjs) becomes an installed skill version here: copied atomically into
// Data/evolution/skills/<name>/<version>/ with a SHA-256 lock of every file, recorded in registry.json. Then:
// - activation: offered to the model as a tool through CLU's own tool set (sidekick.mjs: toolSet's extra(), so no
//   restart), run behind the sandbox for every call, its network only to the hosts the owner granted;
// - versions: a new version of a skill (or a name already used) needs the owner; the previous version is kept;
//   rollback returns to it; removal deletes the files (the journal keeps the record);
// - integrity: the lock is checked at load and before each run; a changed file disables the skill;
// - telemetry: runs, failures, last error, time; three failures in a row switch it off, said and recorded.
// Built-in tools can never be shadowed: a skill whose name is taken by one of CLU's tools is refused.
// Owner-only: approving (switching on a skill that needs the network, or replacing a version), enabling after an
// automatic stop, rollback and removal come from the app's menu or panel, never from the model.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { runSandboxed } from './evolve-sandbox.mjs';

const FILES = ['skill.mjs', 'tests.mjs', 'harness.mjs', 'manifest.json'];
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const MAX_FAILS = 3;

/**
 * dir: Data/evolution/skills; registryFile: Data/evolution/registry.json; evolution: evolve.mjs;
 * builtins(): names of CLU's own tools; read/write: the sidecar's JSON helpers; fetcher(url) → { ok, status, body }:
 * the broker's network (CLU's checked fetch); now(): ms.
 */
export function createRegistry({ dir, registryFile, evolution, builtins = () => [], read, write, fetcher = null, now = () => Date.now(), onChange = () => {} }) {
  fs.mkdirSync(dir, { recursive: true });
  let db = read(registryFile, null);
  if (!db || typeof db !== 'object' || typeof db.skills !== 'object') db = { version: 1, skills: {} };
  const save = () => { write(registryFile, db); onChange(); };
  const vdir = (name, v) => path.join(dir, name, v);
  const lockOk = (s, v) => {
    const ver = s.versions.find((x) => x.version === v);
    if (!ver) return false;
    try { return FILES.every((f) => sha(path.join(vdir(s.name, v), f)) === ver.hashes[f]); } catch { return false; }
  };
  const journal = (kind, name, text, by = 'clu') => { try { evolution.note?.(kind, { actor: by, subject: name, text }); } catch {} };

  // At load: any active version whose files changed is disabled, said in the journal.
  for (const s of Object.values(db.skills)) if (s.active && s.enabled && !lockOk(s, s.active)) { s.enabled = false; s.stoppedBy = 'integrity'; journal('skill.integrity', s.name, `files of ${s.active} changed: disabled`); }

  const api = {
    list: () => Object.values(db.skills).map((s) => ({ name: s.name, active: s.active, enabled: s.enabled, versions: s.versions.map((v) => v.version), network: s.network, stats: s.stats, recent: s.recent ?? [], stoppedBy: s.stoppedBy ?? null, description: s.versions.find((v) => v.version === s.active)?.manifest.description ?? '' })),
    get: (name) => (db.skills[name] ? JSON.parse(JSON.stringify(db.skills[name])) : null),
    /** What installing this verified attempt needs: { ok, needsOwner, reason, network }. */
    check(attemptId) {
      const a = evolution.get(attemptId);
      if (!a || a.status !== 'verified' || !a.generated?.dir) return { ok: false, reason: 'Only a verified attempt can be installed.' };
      const name = a.plan?.name;
      if (!name || !/^[a-z][a-z0-9_]{2,47}$/.test(name)) return { ok: false, reason: 'The skill has no valid name.' };
      if (builtins().includes(name)) return { ok: false, reason: `"${name}" is one of CLU's own tools: a skill can't replace it.` };
      const network = a.plan.permissions?.network ?? [];
      const existing = db.skills[name];
      const needsOwner = network.length > 0 || !!existing;
      return { ok: true, name, network, needsOwner, reason: existing ? `replaces "${name}" ${existing.active ?? ''}` : network.length ? `uses the network (${network.join(', ')})` : '' };
    },
    /**
     * Installs and activates a verified attempt. by: 'owner' (the menu or panel) or 'clu' (only at level 3, only a new
     * skill with no network). Atomic: copied to a temporary folder, locked, then renamed into place.
     */
    install(attemptId, { by = 'clu' } = {}) {
      const c = api.check(attemptId);
      if (!c.ok) throw new Error(c.reason);
      if (c.needsOwner && by !== 'owner') throw new Error(`Switching this on needs your approval: it ${c.reason}.`);
      if (by !== 'owner') { const why = evolution.blocked('activated'); if (why) throw new Error(why); } // before anything is written
      const a = evolution.get(attemptId), name = c.name;
      const s = db.skills[name] ?? (db.skills[name] = { name, active: null, enabled: false, versions: [], network: [], stats: { runs: 0, failed: 0, inARow: 0, lastAt: null, lastError: null, lastMs: null } });
      const version = `v${s.versions.length + 1}`;
      const tmp = path.join(dir, name, `.tmp-${version}-${process.pid}`), dest = vdir(name, version);
      fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
      const hashes = {};
      for (const f of FILES) { fs.copyFileSync(path.join(a.generated.dir, f), path.join(tmp, f)); hashes[f] = sha(path.join(tmp, f)); }
      fs.mkdirSync(path.join(tmp, 'data'), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'files.lock'), JSON.stringify(hashes, null, 2));
      fs.renameSync(tmp, dest);
      const manifest = JSON.parse(fs.readFileSync(path.join(dest, 'manifest.json'), 'utf8'));
      s.versions.push({ version, attempt: attemptId, installedAt: now(), hashes, manifest, by });
      const previous = s.active, was = { active: s.active, enabled: s.enabled, network: s.network, stoppedBy: s.stoppedBy };
      try { evolution.move(attemptId, 'activated', { by, deployment: { name, version, previous }, note: previous ? `replaces ${previous}` : 'installed' }); }
      catch (e) { // the history refused: undo the install (files and registry), as if it never happened
        fs.rmSync(dest, { recursive: true, force: true }); s.versions.pop();
        if (!s.versions.length) delete db.skills[name]; else Object.assign(s, was);
        throw e;
      }
      s.active = version; s.enabled = true; s.network = c.network; s.stoppedBy = null; s.stats.inARow = 0;
      save();
      return { name, version, previous };
    },
    /** The owner: switch a skill off or on (on again re-checks its files). */
    setEnabled(name, on, { by }) {
      if (by !== 'owner') throw new Error('Only you can switch an evolved skill on or off.');
      const s = db.skills[name]; if (!s?.active) throw new Error(`No skill "${name}".`);
      if (on && !lockOk(s, s.active)) throw new Error(`The files of "${name}" ${s.active} changed: it can't be switched on.`);
      s.enabled = !!on; if (on) { s.stoppedBy = null; s.stats.inARow = 0; } save();
      journal(on ? 'skill.enable' : 'skill.disable', name, `${s.active} ${on ? 'on' : 'off'}`, by);
      return true;
    },
    /** The owner: back to the version before the active one. */
    rollback(name, { by }) {
      if (by !== 'owner') throw new Error('Only you can roll back an evolved skill.');
      const s = db.skills[name]; if (!s?.active) throw new Error(`No skill "${name}".`);
      const i = s.versions.findIndex((v) => v.version === s.active);
      // Its only version: back to before it existed. Switched off (no longer offered as a tool), its files and record kept.
      if (i === 0) {
        s.enabled = false; s.stoppedBy = 'rolled-back'; save();
        journal('skill.rollback', name, `${s.active} off (no earlier version: back to before it existed)`, by);
        try { evolution.move(s.versions[0].attempt, 'rolled-back', { by, note: 'switched off: no earlier version' }); } catch {}
        return { name, from: s.active, to: null };
      }
      if (i < 0) throw new Error(`"${name}" has no active version.`);
      const from = s.versions[i], to = s.versions[i - 1];
      if (!lockOk(s, to.version)) throw new Error(`The files of "${name}" ${to.version} changed: can't roll back to it.`);
      s.active = to.version; s.enabled = true; s.stoppedBy = null; s.network = to.manifest.permissions?.network ?? []; s.stats.inARow = 0; save();
      try { evolution.move(from.attempt, 'rolled-back', { by, note: `back to ${to.version}` }); } catch {}
      return { name, from: from.version, to: to.version };
    },
    /** The owner: remove a skill and all its versions (the journal keeps the record). */
    remove(name, { by }) {
      if (by !== 'owner') throw new Error('Only you can remove an evolved skill.');
      const s = db.skills[name]; if (!s) throw new Error(`No skill "${name}".`);
      fs.rmSync(path.join(dir, name), { recursive: true, force: true });
      for (const v of s.versions) { const a = evolution.get(v.attempt); if (a && ['activated', 'disabled'].includes(a.status)) { try { evolution.move(v.attempt, 'rolled-back', { by, note: 'removed' }); } catch {} } }
      delete db.skills[name]; save();
      journal('skill.remove', name, `removed (${s.versions.length} version(s))`, by);
      return true;
    },
    /** The tools to offer now: each enabled skill whose files are intact. makeTool(skill, run) builds CLU's tool object. */
    active: () => Object.values(db.skills).filter((s) => s.enabled && s.active),
    /** Runs a skill's active version behind the sandbox, its network only to its granted hosts. → the result, or throws. */
    async run(name, params = {}, { signal = null } = {}) {
      const s = db.skills[name];
      if (!s?.enabled || !s.active) throw new Error(`"${name}" isn't switched on.`);
      if (!lockOk(s, s.active)) { s.enabled = false; s.stoppedBy = 'integrity'; save(); journal('skill.integrity', name, `files of ${s.active} changed: disabled`); throw new Error(`The files of "${name}" changed, so it was switched off.`); }
      const hosts = new Set(s.network);
      const broker = async (url) => {
        let u; try { u = new URL(url); } catch { throw new Error('not a valid address'); }
        if (u.protocol !== 'https:') throw new Error('only https');
        if (!hosts.has(u.hostname.toLowerCase())) throw new Error(`${u.hostname} isn't one of this skill's allowed hosts`);
        if (!fetcher) throw new Error('no network for evolved skills here');
        return fetcher(u.href);
      };
      const t0 = now();
      const r = await runSandboxed({ dir: vdir(name, s.active), entry: 'harness.mjs', input: { mode: 'run', params, callMs: 15_000 }, broker, limits: { ms: 20_000, cpuS: 10, heapMB: 96 }, signal });
      s.stats.runs++; s.stats.lastAt = now(); s.stats.lastMs = now() - t0;
      s.recent = [...(s.recent ?? []), { at: now(), v: s.active, ok: !!r.ok, ms: s.stats.lastMs }].slice(-200); // round 6: per-version evaluation
      if (r.ok) { s.stats.inARow = 0; s.stats.lastError = null; save(); return r.result; }
      s.stats.failed++; s.stats.inARow++; s.stats.lastError = String(r.error ?? 'failed').slice(0, 200);
      if (s.stats.inARow >= MAX_FAILS) { s.enabled = false; s.stoppedBy = 'failures'; journal('skill.auto-disable', name, `${MAX_FAILS} failures in a row: switched off (${s.stats.lastError})`); }
      save();
      throw new Error(r.refused ? r.error : `"${name}" failed: ${r.error}`);
    },
  };
  return api;
}
