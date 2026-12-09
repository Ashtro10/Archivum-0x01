// CLU: backups of CLU's own data and the way back, ported from the original CLU's DatabaseBackup.kt to CLU's files.
// - A backup copies the data folder's stores, the activity record, conversations, companion transcripts and imported
//   documents into Data/Backups/clu-<UTC stamp>-<label>/, written under a .part name and renamed only after every JSON
//   file in it parses and the activity record's chain checks out: an interrupted backup never looks valid.
// - The newest `keep` of each label are kept (auto, manual, before-restore).
// - Restoring never deletes anything: the current data is backed up first (label before-restore), and the restore
//   itself is applied at CLU's next start, before any store is read (the original restored with CLU stopped, because
//   swapping data under a running process isn't safe). Logs and the downloadable hand-tracking pack aren't included.
import fs from 'node:fs';
import path from 'node:path';
import { GENESIS, hashOf } from './toolrecord.mjs';

const SKIP = new Set(['Backups', 'logs', 'Gesture']);
const skipFile = (n) => /\.(bak|tmp|part)$|\.corrupt-\d+$|\.\d+\.[0-9a-f]+\.tmp$/.test(n);
export const PENDING = 'restore-pending.json';
const stamp = (t) => new Date(t).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
export const NAME = /^clu-(\d{8}-\d{6})-([a-z-]+)$/;

function copyTree(from, to, top = true) {
  fs.mkdirSync(to, { recursive: true, mode: 0o700 });
  let files = 0, bytes = 0;
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (top && SKIP.has(e.name)) continue;
    if (e.isSymbolicLink()) continue; // never follow a link out of the folder
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) { const r = copyTree(a, b, false); files += r.files; bytes += r.bytes; }
    else if (e.isFile() && !skipFile(e.name)) { fs.copyFileSync(a, b); files++; bytes += fs.statSync(b).size; }
  }
  return { files, bytes };
}
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p, out); else out.push(p); }
  return out;
}

/** Every JSON file parses and the activity record (if any) is an unbroken chain. { ok, problem?, memories, files }. */
export function verifyBackup(folder) {
  let files;
  try { files = walk(folder); } catch (e) { return { ok: false, problem: `can't be read: ${e.message}`, memories: 0, files: 0 }; }
  let memories = 0;
  for (const f of files) {
    if (f.endsWith('.json')) {
      try { const d = JSON.parse(fs.readFileSync(f, 'utf8')); if (path.relative(folder, f) === 'memory.json') memories = Array.isArray(d.facts) ? d.facts.length : 0; }
      catch { return { ok: false, problem: `${path.relative(folder, f)} doesn't parse`, memories, files: files.length }; }
    }
  }
  const rec = path.join(folder, 'activity-record.jsonl');
  if (fs.existsSync(rec)) {
    let prev = GENESIS, n = 0;
    for (const l of fs.readFileSync(rec, 'utf8').split('\n')) {
      if (!l.trim()) continue; n++;
      let e; try { e = JSON.parse(l); } catch { return { ok: false, problem: `activity record line ${n} is damaged`, memories, files: files.length }; }
      if (e.prev !== prev || hashOf(prev, e) !== e.hash) return { ok: false, problem: `activity record #${n} doesn't check out`, memories, files: files.length };
      prev = e.hash;
    }
  }
  return { ok: true, memories, files: files.length };
}

export function createBackups({ dataDir, now = () => Date.now(), log = () => {} }) {
  const root = () => path.join(dataDir(), 'Backups');
  function list() {
    let names = [];
    try { names = fs.readdirSync(root()).filter((n) => NAME.test(n)); } catch { return []; }
    return names.sort().reverse().map((name) => {
      const [, s, label] = NAME.exec(name), p = path.join(root(), name);
      let meta = {}; try { meta = JSON.parse(fs.readFileSync(path.join(p, '.backup.json'), 'utf8')); } catch { /* older or damaged */ }
      return { name, label, createdAt: meta.createdAt ?? Date.parse(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(9, 11)}:${s.slice(11, 13)}:${s.slice(13, 15)}Z`), files: meta.files ?? null, bytes: meta.bytes ?? null, memories: meta.memories ?? null };
    });
  }
  function prune(label, keep) { for (const b of list().filter((x) => x.label === label).slice(keep)) fs.rmSync(path.join(root(), b.name), { recursive: true, force: true }); }
  /** Makes a verified backup; throws (leaving nothing) if it doesn't verify. */
  function create(label = 'manual', keep = 7) {
    if (!/^[a-z-]{1,20}$/.test(label)) throw new Error('bad label');
    fs.mkdirSync(root(), { recursive: true, mode: 0o700 });
    for (const n of fs.readdirSync(root())) if (n.endsWith('.part')) fs.rmSync(path.join(root(), n), { recursive: true, force: true }); // an interrupted one
    let t = now(), name = `clu-${stamp(t)}-${label}`;
    while (fs.existsSync(path.join(root(), name))) { t += 1000; name = `clu-${stamp(t)}-${label}`; }
    const part = path.join(root(), `${name}.part`);
    const { files, bytes } = copyTree(dataDir(), part);
    const v = verifyBackup(part);
    if (!v.ok) { fs.rmSync(part, { recursive: true, force: true }); throw new Error(`the backup didn't pass its check: ${v.problem}`); }
    fs.writeFileSync(path.join(part, '.backup.json'), JSON.stringify({ createdAt: t, label, files, bytes, memories: v.memories }));
    fs.renameSync(part, path.join(root(), name));
    prune(label, keep);
    log('backup', { label, files, bytes });
    return { name, label, createdAt: t, files, bytes, memories: v.memories };
  }
  /** Once a day at most (label auto): when the newest auto backup is over a day old. */
  function daily() {
    const last = list().find((b) => b.label === 'auto');
    return !last || now() - last.createdAt > 24 * 3_600_000 ? create('auto') : null;
  }
  /** Stages a restore for the next start. The backup must still verify. */
  function stage(name) {
    if (!NAME.test(name) || !fs.existsSync(path.join(root(), name))) throw new Error('No such backup.');
    const v = verifyBackup(path.join(root(), name));
    if (!v.ok) throw new Error(`That backup doesn't check out: ${v.problem}`);
    fs.writeFileSync(path.join(root(), PENDING), JSON.stringify({ name, at: now() }));
    log('restore_staged', { name });
  }
  function pending() { try { return JSON.parse(fs.readFileSync(path.join(root(), PENDING), 'utf8')).name ?? null; } catch { return null; } }
  function cancel() { fs.rmSync(path.join(root(), PENDING), { force: true }); }
  return { list, create, daily, stage, pending, cancel, verify: (name) => verifyBackup(path.join(root(), name)), root };
}

/**
 * At start, before any store is read: applies a staged restore. The current data is backed up first (before-restore,
 * so nothing is lost), then everything a backup holds is replaced by the backup's copy. → { restored, from, aside } or null.
 */
export function applyPendingRestore(dataDir, { now = () => Date.now(), log = () => {} } = {}) {
  const b = createBackups({ dataDir: () => dataDir, now, log });
  const name = b.pending();
  if (!name) return null;
  b.cancel();
  const from = path.join(b.root(), name);
  const v = verifyBackup(from);
  if (!v.ok) { log('restore_refused', { name, problem: v.problem }); return { restored: false, from: name, problem: v.problem }; }
  const aside = b.create('before-restore', 5);
  for (const e of fs.readdirSync(dataDir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    fs.rmSync(path.join(dataDir, e.name), { recursive: true, force: true });
  }
  copyTree(from, dataDir);
  fs.rmSync(path.join(dataDir, '.backup.json'), { force: true });
  log('restored', { from: name, aside: aside.name });
  return { restored: true, from: name, aside: aside.name };
}
