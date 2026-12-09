// CLU: suggestions waiting for the owner's yes, ported from the original CLU's memory.formation setting and its
// suggestions queue (Settings.kt "Learning facts from conversation": off / suggest / auto). With "suggest", what CLU's
// memory pass would have saved becomes a suggestion here instead, kept until it's accepted (then saved exactly as the
// pass would have) or declined. Nothing in the queue reaches a prompt. Data/suggestions.json.
import { randomBytes } from 'node:crypto';

export const FORMATION = Object.freeze([['auto', 'Save what I learn'], ['suggest', 'Suggest, you approve'], ['off', 'Off']]);
export const formationOf = (v) => (FORMATION.some(([k]) => k === v) ? v : 'auto');
const norm = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

export function createSuggestions({ read, write, now = () => Date.now(), max = 200 }) {
  let data = null;
  const load = () => { if (data) return data; const d = read(); data = d?.version === 1 && Array.isArray(d.items) ? d : { version: 1, items: [] }; return data; };
  const save = () => write(load());
  return {
    list: () => load().items.slice().sort((a, b) => b.at - a.at),
    count: () => load().items.length,
    /** A memory the pass would have saved: { text, replaces? }. The same text twice is one suggestion. */
    add({ kind = 'memory', text, replaces = null, source = 'memory pass' }) {
      const t = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 240);
      if (!t) return null;
      const items = load().items;
      const same = items.find((x) => x.kind === kind && norm(x.text) === norm(t));
      if (same) return same;
      const s = { id: `s${randomBytes(4).toString('hex')}`, kind, text: t, replaces: replaces ?? null, source, at: now() };
      items.push(s);
      if (items.length > max) items.splice(0, items.length - max); // the oldest unanswered go first
      save();
      return s;
    },
    /** Takes a suggestion out of the queue and gives it back (to be saved), or null. */
    take(id) { const items = load().items, i = items.findIndex((x) => x.id === id); if (i < 0) return null; const [s] = items.splice(i, 1); save(); return s; },
    clear() { load().items = []; save(); },
  };
}
