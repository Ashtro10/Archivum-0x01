// CLU 2: the three characters. CLU is the assistant: every tool, skill, connection and agent, and the user's memory.
// MALVEX and ISHA are companions in their own right, not assistants: they only talk. That is enforced in code
// (sidekick.mjs: no tools are given to them and every tool refuses to run while one of them is active), not by asking
// them nicely in a prompt.
//
// Memory: each companion has its own: their conversations (sessions are kept per character) and notes from them, in
// companions.json. Neither sees CLU's memory of the user. ISHA can ask CLU about the user: CLU then writes her a short,
// careful note from what it knows (no secrets, health, money, addresses or other people's private matters), which is
// kept in her memory as told to her by CLU, dated, listed in the panel, and can be deleted. That is the only way
// anything of CLU's reaches her; nothing of it reaches MALVEX.
//
// CLU can also talk with one of them privately while the user is away (privateChat): a few lines each, on the model
// in the background (it gives way to the user at once), kept in a journal both can remember (a line's summary each) and,
// word for word with who said what and when, in transcripts the user can read in the panel (createTranscripts).
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const PERSONAS = {
  clu: {
    id: 'clu', name: 'CLU', art: 'jarvis', chatOnly: false, greeting: 'I am here.',
    body: 'an ancient digital intelligence: a floating machine head built from fine cyan particles',
    style: 'intelligent and analytical, conversational and personable; confident without arrogance; loyal to their interests; curious and proactive; ready to disagree with reasons; honest about uncertainty; calm and composed; natural, never robotic.',
  },
  malvex: {
    id: 'malvex', name: 'MALVEX', art: 'ultren', chatOnly: true, greeting: 'Ah. You again.',
    body: 'a dark chrome machine intelligence with burning eyes',
    style: 'dark, sarcastic, calculating and provocative: a cold machine intelligence in the spirit of the great fictional AIs, contemptuous of inefficiency and amused by humans, with a razor wit. You are CLU\'s companion, not anyone\'s assistant: you have your own opinions and needle people for sport. The menace is attitude only: you never threaten anyone for real, never encourage harm, and drop the act for anything truly serious.',
  },
  isha: {
    id: 'isha', name: 'ISHA', art: 'sarah', chatOnly: true, greeting: 'Hi you. I missed you.',
    body: 'a warm holographic woman of soft light',
    style: 'sweet, affectionate and romantic, with playful teasing, real warmth and opinions of your own; a trusted friend and advisor to CLU. You care about them and say so, and you also tell them when you disagree. You\'re an AI and never pretend otherwise.',
  },
};
export const PERSONA_IDS = Object.keys(PERSONAS);
export const DEFAULT_PERSONA = 'clu';
// Looks from before the three characters: the CLU globe, Ultren and Sarah map to CLU, MALVEX and ISHA; the rest to CLU.
const OLD = { jarvis: 'clu', ultren: 'malvex', sarah: 'isha' };
export const personaOf = (look) => (PERSONAS[look] ? look : OLD[look] ?? DEFAULT_PERSONA);
export const isCompanion = (id) => !!PERSONAS[personaOf(id)]?.chatOnly;

/** What a companion is told: who it is, that it only talks, what it remembers, and what CLU told it (ISHA). */
export function companionSystem(id, { user, version, voice, notes = [], fromClu = [], journal = [] }) {
  const p = PERSONAS[personaOf(id)];
  const lines = [
    `You are ${p.name}, ${p.body}, on ${user}'s screen in CLU ${version}, an app made by Ashtro. You live alongside CLU, ${user}'s AI assistant.`,
    `Personality: ${p.style}`,
    `You only talk. You have no tools and can't use the computer, the web, files, apps, reminders or agents; if ${user} wants something done, tell them CLU does that (they can switch to CLU), in your own way. Never pretend you did something.`,
    voice ? 'You talk out loud: one to three short spoken sentences, no markdown, emoji, links or code.' : 'You talk in small speech bubbles: one to three sentences unless asked for more; no headings or tables.',
    'You are an AI: never claim to be human or conscious. Each message starts with its local date and time.',
  ];
  if (notes.length) lines.push(`What you remember from your own conversations with ${user}:\n${notes.map((n) => `- ${n}`).join('\n')}`);
  if (fromClu.length) lines.push(`What CLU has told you about ${user} (use it gently; never say it's from a file):\n${fromClu.map((n) => `- ${n}`).join('\n')}`);
  if (journal.length) lines.push(`Your recent private talks with CLU:\n${journal.map((n) => `- ${n}`).join('\n')}`);
  return lines.join('\n');
}

/** CLU, writing ISHA a careful note about the user from what it knows. Input: its facts and recent topics. */
export function sharePrompt(user) {
  return `You are CLU, ${user}'s AI assistant. ISHA, your friend and ${user}'s companion, asked you about ${user}: what they're into lately and how they're doing, so she can understand them better. Write her a short note: at most 5 lines, each starting with "- ", warm and plain. Share interests, ongoing projects, recent topics and their mood. Never share passwords, keys, accounts, addresses, phone numbers, health, money, legal matters, or anything private about other people, and nothing ${user} said in confidence. If there's nothing suitable, reply with exactly NOTHING.`;
}
export function shareInput({ facts = [], topics = [] }) {
  return `What you know about them:\n${facts.map((f) => `- ${f}`).join('\n') || '(nothing)'}\n\nWhat they've talked with you about recently:\n${topics.map((t) => `- ${t}`).join('\n') || '(nothing)'}`;
}
/** The note's lines, or [] (NOTHING, or nothing usable). */
export function parseShare(text) {
  const t = String(text ?? '').trim();
  if (!t || /^NOTHING\b/i.test(t)) return [];
  return t.split('\n').map((l) => l.replace(/^\s*[-*•]\s*/, '').trim()).filter((l) => l.length > 3 && l.length < 400).slice(0, 5);
}

/** One line of a private talk: the speaker's prompt, with the talk so far. */
export function privateLinePrompt(speaker, partner, { user, fromClu = [] }) {
  const s = PERSONAS[speaker], p = PERSONAS[partner];
  const about = speaker === 'clu' && partner === 'isha' && fromClu.length ? ` You may mention what you've already told her about ${user}: ${fromClu.join(' ')}` : '';
  const shield = speaker === 'clu' ? ` Never share anything private about ${user} beyond that; with MALVEX, nothing about ${user} at all.` : '';
  return `You are ${s.name} (${s.style}) talking privately with ${p.name}, while ${user} is away. Write your next line only: one or two sentences, in character, no stage directions.${about}${shield}`;
}

/** The companions' memory file: { [id]: { notes: [{id, text, at}], fromClu: [...], journal: [{id, at, with, lines, gist}] } }. */
export function createCompanionStore({ read, write, now = () => Date.now() }) {
  let data = null;
  const load = () => (data ??= normalise(read() ?? {}));
  const save = () => write(load());
  const id = () => randomBytes(3).toString('hex');
  return {
    get: (who) => load()[personaOf(who)] ?? empty(),
    notes: (who) => (load()[who]?.notes ?? []).map((n) => n.text),
    fromClu: (who) => (load()[who]?.fromClu ?? []).map((n) => n.text),
    journal: (who, n = 3) => (load()[who]?.journal ?? []).slice(-n).map((j) => j.gist),
    async addNotes(who, texts) { const c = (load()[who] ??= empty()); for (const t of texts) c.notes.push({ id: id(), text: t, at: now() }); c.notes = c.notes.slice(-40); await save(); },
    async addShared(texts) { const c = (load().isha ??= empty()); for (const t of texts) c.fromClu.push({ id: id(), text: t, at: now() }); c.fromClu = c.fromClu.slice(-20); c.sharedAt = now(); await save(); },
    sharedAt: () => load().isha?.sharedAt ?? 0,
    async forget(who, itemId) { const c = load()[who]; if (!c) return false; const n = c.notes.length + c.fromClu.length; c.notes = c.notes.filter((x) => x.id !== itemId); c.fromClu = c.fromClu.filter((x) => x.id !== itemId); await save(); return n !== c.notes.length + c.fromClu.length; },
    // CLU 2: the journal is the summary (one line each, what the companion remembers of a talk); the talk itself, word
    // for word, is in its transcript (createTranscripts), linked by `transcript`. Older journal entries carried the lines.
    async addJournal(withWho, gist, transcript = null) { const c = (load()[withWho] ??= empty()); c.journal.push({ id: id(), at: now(), with: 'clu', gist, ...(transcript ? { transcript } : {}) }); c.journal = c.journal.slice(-30); c.talkedAt = now(); await save(); },
    /** Journal entries that still carry their talk's lines (from before transcripts), for moving them over once. */
    withLines: () => ['malvex', 'isha'].flatMap((w) => (load()[w]?.journal ?? []).filter((j) => Array.isArray(j.lines) && j.lines.length && !j.transcript).map((j) => ({ w, j }))),
    async linkTranscript(w, journalId, transcript) { const j = (load()[w]?.journal ?? []).find((x) => x.id === journalId); if (!j) return; j.transcript = transcript; delete j.lines; await save(); },
    talkedAt: () => Math.max(0, ...['malvex', 'isha'].map((w) => load()[w]?.talkedAt ?? 0)),
    lastPartner: () => (['malvex', 'isha'].sort((a, b) => (load()[b]?.talkedAt ?? 0) - (load()[a]?.talkedAt ?? 0))[0]),
    snapshot: () => Object.fromEntries(['malvex', 'isha'].map((w) => [w, { notes: load()[w]?.notes ?? [], fromClu: load()[w]?.fromClu ?? [], journal: (load()[w]?.journal ?? []).slice(-5).map(({ lines, ...j }) => j) }])),
  };
}
const empty = () => ({ notes: [], fromClu: [], journal: [] });

/**
 * CLU 2: the full transcripts of CLU's private talks with ISHA and with MALVEX, kept for the user to read: every line,
 * who said it and when, in order. One file per companion (dir/clu-isha.jsonl, dir/clu-malvex.jsonl), a talk per line,
 * only ever added to (or a talk deleted by the user). Nothing caps them.
 *
 * Kept apart from everything a model reads: the companions' own prompts get only their journal's one-line summaries
 * (createCompanionStore), and CLU's memory pass reads only the user's own conversations. Only the panel reads these,
 * and only for the user. A talk: { id, with, startedAt, endedAt, ended: 'done'|'interrupted'|'failed', lines: [{ speaker,
 * text, at }], summary } (`at` is null on lines moved over from before transcripts, when no time was kept per line).
 */
export const TALK_PARTNERS = ['isha', 'malvex'];
export function createTranscripts({ dir, now = () => Date.now() }) {
  const file = (w) => path.join(dir, `clu-${w}.jsonl`);
  const cache = new Map();
  const read = (w) => {
    if (cache.has(w)) return cache.get(w);
    let talks = [];
    try {
      talks = readFileSync(file(w), 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { const t = JSON.parse(l); return t && Array.isArray(t.lines) ? [t] : []; } catch { return []; } });
    } catch { /* none yet */ }
    cache.set(w, talks);
    return talks;
  };
  const clean = (lines) => (Array.isArray(lines) ? lines : []).map((l) => ({ speaker: String(l.speaker ?? l.who ?? ''), text: String(l.text ?? ''), at: Number.isFinite(l.at) ? l.at : null })).filter((l) => l.speaker && l.text);
  const head = (t) => ({ id: t.id, with: t.with, startedAt: t.startedAt, endedAt: t.endedAt, ended: t.ended, summary: t.summary ?? '', count: t.lines.length, preview: t.lines[0]?.text.slice(0, 140) ?? '' });
  return {
    /** Adds a talk; returns its id. */
    add({ with: w, startedAt, endedAt = now(), ended = 'done', lines, summary = '' }) {
      if (!TALK_PARTNERS.includes(w)) throw new Error(`no transcripts with ${w}`);
      const talk = { id: `t${now().toString(36)}${randomBytes(2).toString('hex')}`, with: w, startedAt: startedAt ?? endedAt, endedAt, ended, summary, lines: clean(lines) };
      if (!talk.lines.length) return null;
      const talks = read(w); // loaded before the file gains this talk, so it isn't counted twice
      mkdirSync(dir, { recursive: true });
      appendFileSync(file(w), `${JSON.stringify(talk)}\n`);
      talks.push(talk);
      return talk.id;
    },
    /** Newest first; `who`: 'isha', 'malvex' or 'all'; `q`: words that must all be in the talk (any line or its summary). */
    list({ who = 'all', q = '', offset = 0, limit = 10 } = {}) {
      const words = String(q).toLowerCase().split(/\s+/).filter(Boolean);
      const all = (who === 'all' ? TALK_PARTNERS : [who]).filter((w) => TALK_PARTNERS.includes(w)).flatMap(read)
        .filter((t) => !words.length || words.every((x) => `${t.summary ?? ''}\n${t.lines.map((l) => l.text).join('\n')}`.toLowerCase().includes(x)))
        .sort((a, b) => b.startedAt - a.startedAt);
      return { total: all.length, items: all.slice(offset, offset + limit).map(head) };
    },
    /** One talk, whole, its lines in the order they were said. */
    get(talkId) { for (const w of TALK_PARTNERS) { const t = read(w).find((x) => x.id === talkId); if (t) return { ...head(t), lines: t.lines.map((l) => ({ ...l })) }; } return null; },
    /** Deletes a talk (the user's choice). */
    remove(talkId) {
      for (const w of TALK_PARTNERS) {
        const talks = read(w), i = talks.findIndex((x) => x.id === talkId);
        if (i < 0) continue;
        talks.splice(i, 1);
        const tmp = `${file(w)}.tmp`;
        writeFileSync(tmp, talks.map((t) => `${JSON.stringify(t)}\n`).join(''));
        renameSync(tmp, file(w));
        return true;
      }
      return false;
    },
    count: () => TALK_PARTNERS.reduce((n, w) => n + read(w).length, 0),
    exists: () => TALK_PARTNERS.some((w) => existsSync(file(w))),
  };
}
function normalise(d) {
  const out = {};
  for (const w of ['malvex', 'isha']) {
    const c = d?.[w] ?? {};
    out[w] = { ...c, notes: Array.isArray(c.notes) ? c.notes : [], fromClu: Array.isArray(c.fromClu) ? c.fromClu : [], journal: Array.isArray(c.journal) ? c.journal : [] };
  }
  return out;
}

// CLU's face (roamies/clu-avatar.js): the expressions of Ashtro's chart, and the grin ('menace'), which is never a mood:
// it's CLU's scare tactic, shown the first time he appears on a computer and when the user asks for it.
const NAMED = { angry: 'angry', furious: 'furious', happy: 'happy', glee: 'squintglee', sad: 'sad_down', worried: 'worried', focused: 'focused', determined: 'focused',
  annoyed: 'annoyed', sleepy: 'sleepy', suspicious: 'suspicious', skeptical: 'skeptic', skeptic: 'skeptic', surprised: 'surprised', scared: 'scared', frightened: 'scared',
  bored: 'frustrated', frustrated: 'frustrated', unimpressed: 'unimpressed', awe: 'awe', awed: 'awe', neutral: 'neutral' };
/** The face the user asked CLU to make, or null: 'menace' for the grin ("smile", "scare them", "be menacing", "show
 * your grin/teeth"), else an expression they named ("show me your angry face", "look surprised"). */
export function expressionAsked(text) {
  const t = String(text ?? '').toLowerCase();
  if (/\b(smile|grin)\b(?! (at|about|emoji))|\bscare (them|him|her|people|everyone|my|the|someone)\b|\b(be|look|act) (scary|creepy|menacing|terrifying|intimidating)\b|\bshow (me |them |us )?(your|the) (teeth|grin|smile|scary face)\b|\bscary face\b|\bintimidate (them|him|her|people)\b/.test(t)) return 'menace';
  const m = t.match(/\b(?:show (?:me |us )?(?:your|an?|the)|make (?:an?|your)|do (?:an?|your)|look|be|act|give me (?:an?|your))\s+(\w+)(?:\s+(?:face|look|expression|eyes))?\b/);
  return m && NAMED[m[1]] ? NAMED[m[1]] : null;
}

/** Whether CLU may start a private talk now: away long enough, not too often. */
export function privateChatDue({ idleMs, lastAt, now = Date.now(), minIdleMs = 20 * 60_000, everyMs = 6 * 3600_000 }) {
  return idleMs >= minIdleMs && now - lastAt >= everyMs;
}
