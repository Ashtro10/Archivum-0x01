// CLU: the questions about who it is, answered at once with no model call (the original CLU's IntentRouter did this
// for its own fixed intents). "What's your name?" took up to two minutes on a slow or cold model; it needs no model:
// the answer is a fact the app already holds (the character's name, its maker). Only the whole question counts, so
// "who are you to judge?" or "what's your name for this file?" still go to the model as before.
const clean = (t) => String(t ?? '').toLowerCase().replace(/[’']/g, "'").replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\s+/g, ' ').trim();
const LEAD = String.raw`(?:(?:hey|hi|hello|ok|okay|so|and|um|uh|please|tell me)\s+)*(?:(?:clu|malvex|isha|buddy|mate)\s+)?`;
const TAIL = String.raw`(?:\s+(?:again|please|then|exactly|by the way|btw|now))*`;
const KINDS = [
  ['name', new RegExp(`^${LEAD}(?:what's|what is|whats|what was|tell me) your name${TAIL}$|^${LEAD}what (?:are you called|should i call you|do i call you|do you call yourself)${TAIL}$|^${LEAD}(?:do you have|have you got) a name${TAIL}$`)],
  ['who', new RegExp(`^${LEAD}who (?:are you|is this|am i (?:talking|speaking) (?:to|with))${TAIL}$|^${LEAD}what are you${TAIL}$|^${LEAD}introduce yourself${TAIL}$`)],
  ['maker', new RegExp(`^${LEAD}who (?:made|created|built|designed|programmed|developed|coded) you${TAIL}$|^${LEAD}who is your (?:creator|maker|developer)${TAIL}$`)],
];

// CLU performance overhaul: the time and the date, from this computer's clock, also without a model call. Only the
// plain question: "what time is it in Tokyo?", "what's the date of the election?" and "what day is my meeting?" go on.
KINDS.push(
  ['time', new RegExp(`^${LEAD}(?:what time is it|what's the time|whats the time|what is the time|(?:do you )?(?:have|know) the time|tell me the time|time check|what time is it right now|what's the time right now)${TAIL}$`)],
  ['date', new RegExp(`^${LEAD}(?:what(?:'s| is|s) (?:the |today's |todays )?date(?: today)?|what day is (?:it|today)(?: today)?|what(?:'s| is|s) today|which day is (?:it|today)|what's today's date|what is today's date)${TAIL}$`)],
);

/** 'name' | 'who' | 'maker' | 'time' | 'date' when the whole of what they said is that question; null otherwise. */
export function identityAsked(text) {
  const t = clean(text);
  if (!t || t.length > 80) return null;
  for (const [kind, re] of KINDS) if (re.test(t)) return kind;
  return null;
}

/**
 * The answer, in the character's own voice. who: { name, character ('clu' | 'malvex' | 'isha'), maker, userName }.
 * Short and true: nothing here is invented, and the full model is there for any follow-up.
 */
export function identityAnswer(kind, { name = 'CLU', character = 'clu', maker = 'Ashtro', userName = '', now = new Date(), locale } = {}) {
  const you = userName ? `, ${userName}` : '';
  if (kind === 'time') return `It's ${now.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })}.`;
  if (kind === 'date') return `It's ${now.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}.`;
  if (character === 'malvex') return kind === 'maker' ? `${maker} made me. Don't hold it against him.` : `MALVEX. Remember it.`;
  if (character === 'isha') return kind === 'maker' ? `${maker} made me.` : `I'm ISHA${you}.`;
  if (kind === 'maker') return `${maker} made me.`;
  if (kind === 'who') return `I'm ${name}, your AI companion${you}. I can talk things through, remember what matters to you, research, work with files and apps, and run agents for bigger jobs.`;
  return `I'm ${name}.`;
}
