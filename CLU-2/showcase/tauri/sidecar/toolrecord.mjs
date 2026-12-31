// CLU: what CLU's tools have done, ported from the original CLU's Agents view (Agents > Tools, Agents > Activity):
// - usage per tool: runs, failures, last run and its result (Data/tool-stats.json);
// - the activity record: append-only, hash-chained like the original's AuditLog (Data/activity-record.jsonl), so a line
//   changed or removed by hand is found by verify();
// - tool switches: a tool switched off is neither offered to the model nor run (the original's ToolSwitches), and
//   each change is itself recorded.
// Privacy: a record names the tool and says what it did in the words of activity.describe() (a file, app or site name
// at most), never the arguments, paths, commands, typed text or results. Nothing here ever reaches a prompt.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const GENESIS = '0'.repeat(64);
// Tools CLU needs to work at all, or that only describe CLU: never switched off.
export const ALWAYS_ON = new Set(['plan_steps', 'about_roamies', 'plan', 'finish']);
const KINDS = new Set(['tool.ok', 'tool.failed', 'tool.refused', 'permission.tool-switch']);
const MAX_TEXT = 160;
const RECENT = 500;

/** The same chain as the original: SHA-256 of the previous hash and this line's own fields. */
export function hashOf(prev, { ts, actor, kind, subject, text }) {
  return crypto.createHash('sha256').update(`${prev}|${ts}|${actor}|${kind}|${subject}|${text}`).digest('hex');
}

const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

/**
 * paths: { stats, record } files. now(): ms. keep(): false while Recent activity is off (no tool run is written to the
 * record then; usage counts still are, since they hold no content). write(file, data) / read(file, fallback): the
 * sidecar's JSON helpers.
 */
export function createToolRecord({ paths, now = () => Date.now(), keep = () => true, read, write }) {
  let stats = read(paths.stats, {}) ?? {};
  if (typeof stats !== 'object' || Array.isArray(stats)) stats = {};
  let off = new Set(Array.isArray(stats.__off) ? stats.__off.filter((n) => typeof n === 'string' && !ALWAYS_ON.has(n)) : []);
  let tail = null; // { seq, hash } of the last line, read once
  let recent = null; // the newest lines, newest first (at most RECENT), read once then kept up to date
  let saveTimer = null;
  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = null; write(paths.stats, { ...stats, __off: [...off] }); }, 400);
    saveTimer.unref?.();
  };
  const flush = () => { if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; } write(paths.stats, { ...stats, __off: [...off] }); };

  const lines = () => {
    let raw = '';
    try { raw = fs.readFileSync(paths.record, 'utf8'); } catch { return []; }
    const out = [];
    for (const l of raw.split('\n')) { if (!l.trim()) continue; try { out.push(JSON.parse(l)); } catch { out.push({ broken: l }); } }
    return out;
  };
  const last = () => {
    if (tail) return tail;
    const all = lines(); const l = all.at(-1);
    tail = l && !l.broken ? { seq: l.seq, hash: l.hash } : { seq: all.length, hash: GENESIS };
    return tail;
  };

  function append(kind, { actor = 'clu', subject = '', text = '' } = {}) {
    if (!KINDS.has(kind)) throw new Error(`unknown record kind ${kind}`);
    const prev = last();
    const e = { seq: prev.seq + 1, ts: now(), actor: clean(actor, 40), kind, subject: clean(subject, 60), text: clean(text, MAX_TEXT), prev: prev.hash };
    e.hash = hashOf(prev.hash, e);
    fs.mkdirSync(path.dirname(paths.record), { recursive: true });
    fs.appendFileSync(paths.record, `${JSON.stringify(e)}\n`);
    tail = { seq: e.seq, hash: e.hash };
    if (recent) { recent.unshift(e); recent.length = Math.min(recent.length, RECENT); }
    return e;
  }

  return {
    /** A tool finished (ok true/false) or was refused (switched off, companion on). text: activity.describe()'s past line. */
    ran(name, { ok, refused = false, ms = 0, text = '', actor = 'clu' } = {}) {
      name = clean(name, 60);
      if (!name) return;
      const s = stats[name] ?? (stats[name] = { runs: 0, failed: 0, refused: 0 });
      if (refused) s.refused++;
      else { s.runs++; if (!ok) s.failed++; s.lastAt = now(); s.lastOk = !!ok; s.lastMs = Math.max(0, Math.round(ms)); s.lastText = clean(text, MAX_TEXT); s.lastBy = clean(actor, 40); }
      save();
      if (keep()) append(refused ? 'tool.refused' : ok ? 'tool.ok' : 'tool.failed', { actor, subject: name, text });
    },
    isOn: (name) => !off.has(name),
    off: () => [...off],
    /** Switch a tool on or off (the owner, from Abilities > Tools). Recorded whatever Recent activity says. */
    set(name, on) {
      name = clean(name, 60);
      if (ALWAYS_ON.has(name)) throw new Error(`${name} is always on`);
      if (on === !off.has(name)) return false;
      if (on) off.delete(name); else off.add(name);
      flush();
      append('permission.tool-switch', { actor: 'owner', subject: name, text: on ? 'switched on' : 'switched off' });
      return true;
    },
    stats: (name) => stats[name] ?? null,
    /** Every tool's counts (a copy), for Project Evolve's weakness analysis. */
    allStats: () => JSON.parse(JSON.stringify(stats)),
    /** Newest first, from the newest 500 lines. filter: { kind ('tool' | 'failed' | 'switch'), actor ('clu' | 'agents'), q }. */
    list({ kind = '', actor = '', q = '', limit = 200 } = {}) {
      const want = clean(q, 80).toLowerCase();
      const out = [];
      if (!recent) recent = lines().filter((e) => !e.broken).reverse().slice(0, RECENT);
      for (const e of recent) {
        if (out.length >= limit) break;
        if (kind === 'tool' && !e.kind.startsWith('tool.')) continue;
        if (kind === 'failed' && e.kind !== 'tool.failed' && e.kind !== 'tool.refused') continue;
        if (kind === 'switch' && e.kind !== 'permission.tool-switch') continue;
        if (actor === 'clu' && e.actor !== 'clu') continue;
        if (actor === 'agents' && (e.actor === 'clu' || e.actor === 'owner')) continue;
        if (want && !`${e.subject} ${e.text} ${e.actor}`.toLowerCase().includes(want)) continue;
        out.push({ seq: e.seq, ts: e.ts, actor: e.actor, kind: e.kind, subject: e.subject, text: e.text });
      }
      return out;
    },
    count: () => lines().length,
    /** Recomputes the whole chain; stops at the first line that doesn't match its own hash or follow the one before. */
    verify() {
      let prev = GENESIS, n = 0;
      for (const e of lines()) {
        n++;
        if (e.broken) return { ok: false, records: n, firstBad: n, message: `Line ${n} of the record is damaged.` };
        if (e.prev !== prev || e.seq !== n) return { ok: false, records: n, firstBad: n, message: `The record before #${n} is missing or changed.` };
        if (hashOf(prev, e) !== e.hash) return { ok: false, records: n, firstBad: n, message: `Record #${n} was changed.` };
        prev = e.hash;
      }
      return { ok: true, records: n, firstBad: null, message: n ? `All ${n} records are intact.` : 'The record is empty.' };
    },
    flush,
  };
}
