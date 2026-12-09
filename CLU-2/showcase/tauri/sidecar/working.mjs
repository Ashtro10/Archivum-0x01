// CLU: working notes, ported from the original CLU (branch claude/clu-android-ai-build-5cspi2 at 5748efb:
// core/.../memory/MemoryService.kt WorkingMemory, MemoryFormation.kt, persona/PromptBuilder.kt, desktop shell's
// Working notes tab). Short-lived context kept apart from long-term memory: today's plans and temporary details
// ("I'm at the airport right now", "I have a dentist appointment tomorrow"). Each note expires after a lifetime set in
// the panel (24 hours unless changed, 1 to 168), and **never becomes a memory by itself**: Keep as a memory opens the
// memory editor with it, and the note goes once that memory is saved.
//
// Notes are found by the original's rules, offline and without a model call (so they cost no time): a first-person
// sentence with a word that makes it temporary, never a question, a guess, or a step of a procedure they described.
// A note belongs to the conversation it came from: only that conversation's notes (at most five, newest first) and
// notes added by hand go into CLU's requests, as "Recent notes (temporary, may be out of date)". Never MALVEX's or
// ISHA's. Kept in Data/working.json on this computer only (never synced).
import { randomBytes } from 'node:crypto';

export const KINDS = ['note', 'task', 'plan', 'context'];
export const KIND_LABELS = { note: 'Note', task: 'Task', plan: 'Plan', context: 'Context' };
export const DEFAULT_HOURS = 24, MIN_HOURS = 1, MAX_HOURS = 168, MAX_TEXT = 2000, IN_PROMPT = 5;
export const hoursOf = (h) => (Number.isInteger(h) && h >= MIN_HOURS && h <= MAX_HOURS ? h : DEFAULT_HOURS);

// ---------- finding them: the original's MemoryFormation rules (the temporary part) ----------
const r = (p) => new RegExp(p, 'i');
const FIRST_PERSON = r("^(?:i|i'm|i’m|i am|i've|i’ve|i have|i'd|my|we|we're|our)\\b");
const QUESTION = r('^(?:what|who|when|where|why|how|which|do|does|did|can|could|would|should|is|are|will)\\b');
const HEDGE = r("\\b(?:maybe|perhaps|might|i think|i guess|not sure|probably|if i|suppose|hypothetically|what if)\\b");
const TEMPORARY = r('\\b(?:right now|at the moment|today|tonight|tomorrow|this (?:morning|afternoon|evening|week|weekend)|later|for now|currently (?:at|in|on|working on)|in a (?:few )?(?:minutes?|hours?))\\b');
const PROCEDURE_LEAD = r("^(?:to |when you want to |the (?:way|process|procedure|steps?) (?:to|for) |how to |here(?:'s| is) how |steps? (?:to|for) |whenever )");
const STEPS = r('\\b(?:first|then|after that|finally|next)\\b.*\\b(?:then|after that|finally|next)\\b');

/** A procedure they described (the original's MemoryFormation.procedure): its text, or null. Sentences inside one
 *  are steps, not notes. */
export function procedureIn(message) {
  const parts = message.split(/(?<=[.!?:])\s+|\n/).filter((x) => x.trim());
  const start = parts.findIndex((x) => PROCEDURE_LEAD.test(x.trim()));
  const t = (start >= 0 ? parts.slice(start).join('\n') : message).trim();
  if (t.length < 25 || t.length > 1500 || t.endsWith('?')) return null;
  const numbered = (t.match(/^\s*(?:\d+[.)]|[-*])\s+\S/gm) ?? []).length;
  const lead = start >= 0;
  if (!(lead && (numbered >= 2 || STEPS.test(t))) && !(numbered >= 3 && /\b(?:how to|steps?|procedure|process|workflow|whenever)\b/i.test(message))) return null;
  return t.slice(0, 1200);
}

/** The temporary details in something they said: sentences, as they said them (at most four). */
export function findNotes(message) {
  const text = String(message ?? '');
  const proc = procedureIn(text);
  const out = [];
  for (const raw of text.split(/(?<=[.!?])\s+|\n+/)) {
    const s = raw.trim().replace(/[.! ]+$/, '');
    if (s.length < 8 || s.length > 300) continue;
    if (s.endsWith('?') || QUESTION.test(s) || HEDGE.test(s)) continue;
    if (proc && proc.includes(s)) continue;
    if (!FIRST_PERSON.test(s)) continue;
    if (TEMPORARY.test(s)) out.push(s);
  }
  return out.filter((s, i) => out.findIndex((x) => x.toLowerCase() === s.toLowerCase()) === i).slice(0, 4);
}

// ---------- keeping them ----------
/**
 * The notes, in Data/working.json ({ version: 1, notes: [{ id, conversationId, kind, text, createdAt, expiresAt }] }).
 * read() / write(data): the file (store.mjs's readJson / writeJson). Expired notes are dropped as they're read: that
 * is what a working note is (the original purges them the same way).
 */
export function createWorkingNotes({ read, write, now = () => Date.now(), hours = () => DEFAULT_HOURS }) {
  let data = null;
  const load = () => {
    if (data) return data;
    const d = read();
    data = d?.version === 1 && Array.isArray(d.notes) ? d : { version: 1, notes: [] };
    return data;
  };
  let dropped = 0;
  const live = () => {
    const d = load(), t = now(), before = d.notes.length;
    d.notes = d.notes.filter((n) => n.expiresAt > t);
    if (d.notes.length !== before) { dropped += before - d.notes.length; write(d); }
    return d.notes;
  };
  const save = () => write(load());
  return {
    /** Adds a note. kind: note, task, plan or context. conversationId: the conversation it came from (none: added by hand). */
    async add(text, { kind = 'note', conversationId = null, ttlHours } = {}) {
      const t = String(text ?? '').trim().replace(/\s+/g, ' ');
      if (!t) return { error: 'A note needs some text.' };
      if (!KINDS.includes(kind)) return { error: `Unknown kind: ${String(kind).slice(0, 20)}` };
      live();
      const at = now();
      const note = { id: `w${randomBytes(4).toString('hex')}`, conversationId: conversationId ?? null, kind, text: t.slice(0, MAX_TEXT), createdAt: at, expiresAt: at + hoursOf(ttlHours ?? hours()) * 3_600_000 };
      load().notes.push(note);
      await save();
      return { note: { ...note } };
    },
    /** Notes that haven't expired, newest first; with a conversation, only its own and those added by hand. */
    list({ conversationId } = {}) {
      return live().filter((n) => conversationId === undefined || n.conversationId === conversationId || n.conversationId === null)
        .slice().sort((a, b) => b.createdAt - a.createdAt).map((n) => ({ ...n }));
    },
    get: (id) => { const n = live().find((x) => x.id === id); return n ? { ...n } : null; },
    async remove(id) {
      const d = load(), before = d.notes.length;
      d.notes = d.notes.filter((n) => n.id !== id);
      if (d.notes.length === before) return false;
      await save();
      return true;
    },
    count: () => live().length,
    /** How many expired since the last call (for the log). */
    takeDropped: () => { const n = dropped; dropped = 0; return n; },
  };
}

/** The lines for CLU's request: this conversation's notes and hand-added ones, at most five, newest first. */
export function notesBlock(notes) {
  const top = notes.slice(0, IN_PROMPT);
  return top.length ? `Recent notes (temporary, may be out of date):\n${top.map((n) => `- ${n.text}`).join('\n')}` : '';
}
