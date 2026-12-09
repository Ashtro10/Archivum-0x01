// CLU: people and the timeline, ported from the original CLU (branch claude/clu-android-ai-build-5cspi2 at 5748efb:
// core/.../history/Archive.kt (ArchivePerson, Names, ArchivePeopleRepository), ArchiveService.kt (memoriesOf,
// timeline), agent/ConversationContext.kt (Phonetics), AgentController.kt (editDistance)).
//
// People: someone the user knows, as the user describes them. A catalogue entry grants no access to anything, and only
// what the user supplied is stored: nothing is inferred about anyone. Names match by name or alias, by first or last
// name, or as a likely spelling variant (Sara/Sarah, Kristina/Christina), never Leah for Riya. Adding someone who may
// already be there says so; both are kept. A person's memories: those that name them (in their people, or as a word in
// the title or text), oldest first. The timeline: memories with a date they can be placed at ("when"), oldest first.
// Kept in Data/people.json on this computer only (never synced).
import { randomBytes } from 'node:crypto';
import { known, parse as parseDate } from './historicaldate.mjs';

// ---------- names ----------
export const norm = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();
export function editDistance(a, b) {
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) { const tmp = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = tmp; }
  }
  return d[b.length];
}
/** Rough sound of a word: consonant classes in order (the original's Phonetics.key). */
export function soundKey(word) {
  const w = String(word).toLowerCase().replace(/[^\p{L}]/gu, '');
  let out = '';
  const push = (c) => { if (!out.endsWith(c)) out += c; };
  for (let i = 0; i < w.length; i++) {
    const c = w[i], n = w[i + 1];
    if (c === 'p' && n === 'h') { push('P'); i++; } else if (c === 't' && n === 'h') { push('T'); i++; } else if (c === 'c' && n === 'k') { push('K'); i++; }
    else if (c === 'c' && n && 'eiy'.includes(n)) push('S'); else if (c === 'g' && n && 'ei'.includes(n)) push('J');
    else if ('ckqg'.includes(c)) push('K'); else if (c === 'x') { push('K'); push('S'); } else if ('sz'.includes(c)) push('S');
    else if ('bpfvw'.includes(c)) push('P'); else if ('dt'.includes(c)) push('T'); else if ('lr'.includes(c)) push('L'); else if ('mn'.includes(c)) push('N'); else if (c === 'j') push('J');
  }
  return out;
}
const syllables = (word) => {
  const w = String(word).toLowerCase().replace(/[^\p{L}]/gu, ''), g = (w.match(/[aeiouy]+/g) ?? []).length;
  return Math.max(1, g - (w.endsWith('e') && g > 1 && !w.endsWith('le') ? 1 : 0));
};
const lcs = (a, b) => {
  const d = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = a[i - 1] === b[j - 1] ? d[i - 1][j - 1] + 1 : Math.max(d[i - 1][j], d[i][j - 1]);
  return d[a.length][b.length];
};
/** How alike two words sound, 0..1 (the original's Phonetics.similarity). */
export function soundSimilarity(a, b) {
  if (a.toLowerCase() === b.toLowerCase()) return 1;
  const ka = soundKey(a), kb = soundKey(b);
  if (!ka || !kb) return 0;
  const skeleton = lcs(ka, kb) / Math.max(ka.length, kb.length);
  const first = ka[0] === kb[0] || a[0].toLowerCase() === b[0].toLowerCase() ? 1 : 0;
  const sa = syllables(a), sb = syllables(b);
  return 0.6 * skeleton + 0.2 * first + 0.2 * (1 - Math.abs(sa - sb) / Math.max(sa, sb));
}
/** 3: the same name or alias; 2: one of its words (first or last name); 1: a likely spelling variant; 0: no. */
export function nameScore(query, names) {
  const q = norm(query);
  if (!q) return 0;
  let best = 0;
  for (const n of names.map(norm).filter(Boolean)) {
    if (n === q) return 3;
    const words = n.split(' '), qw = q.split(' ');
    if (qw.length === 1 && words.includes(q) && q.length >= 3) best = Math.max(best, 2);
    if (words.length > 1 && qw.every((w) => words.includes(w))) best = Math.max(best, 2);
    // Sounding alike counts only with the same first letter or a skeleton of 3+ sounds (Sara/Sarah, Kristina/Christina),
    // never for short names that merely share one consonant class (Leah and Riya are different people).
    const soundAlike = q.length >= 4 && soundSimilarity(q, n) >= 0.9 && (q[0] === n[0] || soundKey(q).length >= 3);
    const close = (q.length >= 5 && editDistance(q, n) <= 1) || soundAlike || words.some((w) => w.length >= 5 && q.length >= 5 && editDistance(q, w) <= 1);
    if (close) best = Math.max(best, 1);
  }
  return best;
}
export const allNames = (p) => [p.name, ...(p.aliases ?? [])].filter((x) => x && x.trim()).filter((x, i, a) => a.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i);

// ---------- people ----------
export const PERSON_FIELDS = ['name', 'aliases', 'relation', 'background', 'notes', 'howWeMet', 'lastLeftOff', 'contact', 'firstKnown'];
const clip = (v, n) => String(v ?? '').trim().slice(0, n);
const list = (v) => (Array.isArray(v) ? v : String(v ?? '').split(',')).map((x) => String(x).trim().replace(/\s+/g, ' ').slice(0, 120)).filter(Boolean);

/** The people catalogue, in Data/people.json ({ version: 1, people: [...] }). */
export function createPeople({ read, write, now = () => Date.now() }) {
  let data = null;
  const load = () => {
    if (data) return data;
    const d = read();
    data = d?.version === 1 && Array.isArray(d.people) ? d : { version: 1, people: [] };
    return data;
  };
  const save = () => write(load());
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  const api = {
    list: () => load().people.slice().sort(byName).map((p) => ({ ...p, aliases: [...p.aliases] })),
    get: (id) => { const p = load().people.find((x) => x.id === id); return p ? { ...p, aliases: [...p.aliases] } : null; },
    /** Adds or changes someone. A name is required; aliases equal to the name, or repeated, are dropped. "firstKnown"
     *  is kept as typed and read as a date where it can be. → { person, possibleDuplicates } or { error }. */
    async save(input) {
      const name = clip(input.name, 120).replace(/\s+/g, ' ');
      if (!name) return { error: 'A person needs a name.' };
      const people = load().people, old = input.id ? people.find((x) => x.id === input.id) : null;
      if (input.id && !old) return { error: 'That person is gone.' };
      const t = now();
      const row = {
        id: old?.id ?? `p${randomBytes(4).toString('hex')}`, name,
        aliases: list(input.aliases ?? old?.aliases).filter((a) => a.toLowerCase() !== name.toLowerCase()).filter((a, i, all) => all.findIndex((b) => b.toLowerCase() === a.toLowerCase()) === i),
        relation: clip(input.relation ?? old?.relation, 120), background: clip(input.background ?? old?.background, 4000), notes: clip(input.notes ?? old?.notes, 4000),
        howWeMet: clip(input.howWeMet ?? old?.howWeMet, 2000), lastLeftOff: clip(input.lastLeftOff ?? old?.lastLeftOff, 2000), contact: clip(input.contact ?? old?.contact, 300),
        firstKnown: clip(input.firstKnown ?? old?.firstKnown, 80), createdAt: old?.createdAt ?? t, updatedAt: t,
      };
      const possibleDuplicates = old ? [] : api.duplicatesOf(row).map((p) => p.name);
      if (old) Object.assign(old, row); else people.push(row);
      await save();
      return { person: { ...row }, possibleDuplicates };
    },
    /** Deletes a profile (memories that name them are untouched). */
    async remove(id) {
      const d = load(), before = d.people.length;
      d.people = d.people.filter((p) => p.id !== id);
      if (d.people.length === before) return false;
      await save();
      return true;
    },
    /** People matching a name (name, alias, first or last name, spelling variant), best first. */
    find: (name) => api.list().map((p) => [p, nameScore(name, allNames(p))]).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]),
    /** The person a name refers to, or the candidates when it could be more than one (equally good matches). */
    resolve(name) { const f = api.find(name); return f.length ? f.filter(([, s]) => s === f[0][1]).map(([p]) => p) : []; },
    /** Profiles that may be the same person (same or similar names or aliases). */
    duplicatesOf: (p) => api.list().filter((o) => o.id !== p.id && allNames(p).some((n) => nameScore(n, allNames(o)) >= 2 || (nameScore(n, allNames(o)) === 1 && n.length >= 5))),
  };
  return api;
}

// ---------- memories and the timeline (ArchiveService.kt) ----------
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** When a memory happened, from its "when" (a date read as the original does), or null. */
export const dateOf = (f) => { const h = f?.when ? parseDate(f.when) : null; return known(h) ? h : null; };
/** In event order: dated first by their first possible day, then the rest, each by when it was saved. */
export const chronological = (facts) => facts.slice().sort((a, b) => ((dateOf(a)?.start ?? '9999') < (dateOf(b)?.start ?? '9999') ? -1 : (dateOf(a)?.start ?? '9999') > (dateOf(b)?.start ?? '9999') ? 1 : (a.createdAt ?? 0) - (b.createdAt ?? 0)));
/** A person's memories: those naming any of their names (in the memory's people, or as a word in its title or text). */
export function memoriesOf(person, facts) {
  const names = allNames(person);
  const words = names.map((n) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(n)}(?![\\p{L}\\p{N}])`, 'iu'));
  return chronological(facts.filter((f) => (f.people ?? []).some((x) => nameScore(x, names) >= 2) || words.some((re) => re.test(`${f.title ?? ''} ${f.text}`))));
}
/**
 * The timeline: dated memories in event order (instructions and the legacy diary category aren't events), filtered by a
 * person, a keyword (every word), a period (yyyy-mm-dd, overlapping) or a category.
 */
export function timeline(facts, { person = null, keyword = '', from = null, to = null, category = null } = {}) {
  let out = person ? memoriesOf(person, facts) : facts.slice();
  const words = String(keyword).toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length) out = out.filter((f) => words.every((w) => `${f.title ?? ''}\n${f.text}`.toLowerCase().includes(w)));
  if (category) out = out.filter((f) => (f.category ?? 'core_fact') === category);
  out = out.filter((f) => f.category !== 'instruction' && f.category !== 'diary').map((f) => ({ f, d: dateOf(f) })).filter(({ d }) => d);
  if (from || to) out = out.filter(({ d }) => !((d.end ?? d.start) < (from ?? '0000-01-01')) && !(d.start > (to ?? '9999-12-31')));
  return chronological(out.map(({ f }) => f));
}
