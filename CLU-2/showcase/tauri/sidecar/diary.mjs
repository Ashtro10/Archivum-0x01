// CLU: the diary, ported from the original CLU (branch claude/clu-android-ai-build-5cspi2 at 5748efb:
// core/.../diary/Diary.kt, agent/IntentRouter.kt's diary phrases, tools/CoreTools.kt DiaryAddTool,
// docs/STAGE1_SEARCH_MEMORY_DIARY.md §3). The user's own diary: plain entries they write, or ask CLU to note.
//
// Apart from memory: an entry never reaches a model by itself. "Keep as memory" copies one into memory (the user
// reviews the text and picks the category first); the entry stays, and remembers the link so it isn't kept twice.
// Deleting an entry erases its text (a memory made from it stays: it's managed in Memory). Search: every word, in the
// title or the text, newest first. Browsing: by month, with counts, grouped by day. Kept in Data/diary.json on this
// computer only (never synced, as in the original's version 1.4).
//
// In chat, only the original's explicit phrases add to it, matched exactly, with no model call (route()):
//   "add to my diary: …", "write in my diary that …", "diary: …", "dear diary, …", "make a diary entry: …",
//   "save this conversation to my diary" (the last exchange, as "Me: … / CLU: …").
import { randomBytes } from 'node:crypto';

// ---------- the phrases (IntentRouter.kt) ----------
const r = (p) => new RegExp(p, 'i');
// Politeness around a command, taken off up to three times: "hey CLU, please …", "can you …", "… please".
const POLITE = /^(?:(?:hey|ok|okay)\s+)?(?:clu|clue)[,!.]?\s+|^(?:please|kindly|can you|could you|would you|will you)\s+|\s+please[.!?]?$|[.!?]+$/gi; // global, as Kotlin's Regex.replace
export function clean(text) {
  let t = String(text ?? '').trim();
  for (let i = 0; i < 3; i++) t = t.replace(POLITE, '').trim();
  return t;
}
const CONVERSATION = r('^(?:save|add|put|write)\\s+(?:this|that|our|the)\\s+(?:conversation|chat|exchange|answer|reply)\\s+(?:to|in|into)\\s+(?:my\\s+)?diary$');
const TEXT = [
  r('^(?:add|write|put|note|save)\\s+(?:this\\s+|it\\s+)?(?:to|in|into|down in)\\s+(?:my\\s+)?diary[:,]?\\s+(?:that\\s+)?([\\s\\S]{2,})$'),
  r('^(?:diary(?:\\s+entry)?|dear diary)[:,]\\s*([\\s\\S]{2,})$'),
  r('^(?:make|write)\\s+a\\s+(?:diary|journal)\\s+(?:entry|note)[:,]?\\s+(?:that\\s+)?([\\s\\S]{2,})$'),
];
/** What a message asks of the diary, or null: { conversation: true } or { text }. Only these exact forms. */
export function route(message) {
  const t = clean(message);
  if (CONVERSATION.test(t)) return { conversation: true };
  for (const re of TEXT) { const m = re.exec(t); if (m) return { text: m[1].trim() }; }
  return null;
}

// ---------- entries (Diary.kt) ----------
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const pad = (n) => String(n).padStart(2, '0');
/** The local day of a time, yyyy-mm-dd. */
export const dayOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
/** A title from the text: the first eight words of its first line, at most 60 characters (the original's rule). */
export const titleFor = (text) => String(text ?? '').trim().split('\n')[0].split(/\s+/).slice(0, 8).join(' ').slice(0, 60) || 'Diary entry';
export const SOURCES = { manual: 'Written by you', conversation: 'Noted from a conversation' };
const validDay = (d) => DATE.test(d) && dayOf(new Date(`${d}T12:00:00`).getTime()) === d;

/** The diary, in Data/diary.json ({ version: 1, entries: [...] }). read() / write(data): store.mjs's readJson/writeJson. */
export function createDiary({ read, write, now = () => Date.now() }) {
  let data = null;
  const load = () => {
    if (data) return data;
    const d = read();
    data = d?.version === 1 && Array.isArray(d.entries) ? d : { version: 1, entries: [] };
    return data;
  };
  const save = () => write(load());
  const order = (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.createdAt - a.createdAt);
  const copy = (e) => ({ ...e });
  const api = {
    today: () => dayOf(now()),
    /** Creates or changes an entry. Refuses one with neither title nor text, and a date that isn't a real day. */
    async save(entry) {
      const title = String(entry.title ?? '').trim().replace(/\s+/g, ' ').slice(0, 200), body = String(entry.body ?? '').trim().slice(0, 20000);
      if (!title && !body) return { error: 'A diary entry needs a title or text.' };
      const date = entry.date ?? dayOf(now());
      if (!validDay(date)) return { error: 'The date must be a real day (yyyy-mm-dd).' };
      const list = load().entries, old = entry.id ? list.find((e) => e.id === entry.id) : null;
      if (entry.id && !old) return { error: 'That diary entry is gone.' };
      const t = now();
      const row = { id: old?.id ?? `d${randomBytes(4).toString('hex')}`, date, title: title || titleFor(body), body, source: SOURCES[entry.source] ? entry.source : old?.source ?? 'manual',
        conversationId: entry.conversationId ?? old?.conversationId ?? null, memoryId: entry.memoryId ?? old?.memoryId ?? null, createdAt: old?.createdAt ?? t, updatedAt: t };
      if (old) Object.assign(old, row); else list.push(row);
      await save();
      return { entry: copy(row) };
    },
    /** A note dated today (or `date`); its title the first words of the text unless given. */
    add: (text, { title, source = 'manual', conversationId = null, date } = {}) => api.save({ title: title || titleFor(text), body: text, source, conversationId, date }),
    get: (id) => { const e = load().entries.find((x) => x.id === id); return e ? copy(e) : null; },
    /** Deleting erases the entry, text and all (a memory kept from it stays). */
    async remove(id) {
      const d = load(), before = d.entries.length;
      d.entries = d.entries.filter((e) => e.id !== id);
      if (d.entries.length === before) return false;
      await save();
      return true;
    },
    /** Newest first; one day (yyyy-mm-dd) or one month (yyyy-mm). */
    list({ day, month } = {}) {
      return load().entries.filter((e) => (!day || e.date === day) && (!month || e.date.startsWith(`${month}-`))).sort(order).map(copy);
    },
    /** Months with entries, newest first, with how many. */
    months() {
      const m = new Map();
      for (const e of load().entries) m.set(e.date.slice(0, 7), (m.get(e.date.slice(0, 7)) ?? 0) + 1);
      return [...m].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([month, count]) => ({ month, count }));
    },
    /** Entries with every word of the query (case ignored) in the title or text, newest first (at most eight words). */
    search(query) {
      const words = String(query ?? '').toLowerCase().split(/\s+/).map((w) => w.replace(/^["',.?!]+|["',.?!]+$/g, '')).filter(Boolean).slice(0, 8);
      if (!words.length) return [];
      return load().entries.filter((e) => { const h = `${e.title}\n${e.body}`.toLowerCase(); return words.every((w) => h.includes(w)); }).sort(order).map(copy);
    },
    count: () => load().entries.length,
    /** Records that an entry was kept as a memory (so it isn't kept twice). */
    async linkMemory(id, memoryId) {
      const e = load().entries.find((x) => x.id === id);
      if (!e) return false;
      e.memoryId = memoryId; await save();
      return true;
    },
  };
  return api;
}

/** "Save this conversation to my diary": the last exchange (their message and CLU's reply), as "Me: … / CLU: …".
 *  messages: [{ role, text }] already cleaned, oldest first. → text, or null when there's nothing yet. */
export function lastExchange(messages) {
  const two = messages.filter((m) => (m.role === 'user' || m.role === 'assistant') && m.text?.trim()).slice(-2);
  return two.length ? two.map((m) => `${m.role === 'user' ? 'Me' : 'CLU'}: ${m.text.trim()}`).join('\n') : null;
}
