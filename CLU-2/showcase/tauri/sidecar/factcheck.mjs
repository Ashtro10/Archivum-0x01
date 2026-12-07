// CLU 2: questions whose answers are facts about named things ("Who is the Primarch of the Space Wolves Legion?",
// "What are the names of the twenty Primarchs?") are researched by the app before the model answers, and the answer is
// checked against what was found (evidence.mjs). A small model otherwise answers them from memory with confidence and
// gets them wrong, and a model that's told "that's wrong" agrees with whatever it's told next.
//   - A lookup: a question (who/what/which/when/where, or "name/list …") about something with a proper name, not about
//     this computer, its screen or files, or the person asking.
//   - A correction: "that's wrong", "no, it's …" right after a lookup: the same question is researched again, and the
//     new answer is checked like the first; their word isn't taken, and neither is the model's.
// Pure; the search itself is the app's web_search tool (research.mjs), run by sidekick.mjs.

const POLITE = /^\s*(?:(?:hey|hi|ok(?:ay)?|so|and|also|please)[,\s]+)*(?:(?:can|could|would|will) you\s+(?:please\s+)?(?:tell me|say|list|name|give me|find out)?\s*|(?:please\s+)?(?:tell me|i(?:'d| would) like to know|i want to know|do you know)\s*)/i;
const ASKS = /^\s*(?:who|whom|whose|which|what|when|where|name|list|how (?:many|old|tall|long|big|far))\b/i;
// About them, this computer, or what's on screen: not a lookup of a fact in the world.
const PERSONAL = /\b(?:i|me|my|mine|we|our|ours|us|you|your|yours)\b/i;
const LOCAL = /\b(?:screen|window|file|files|folder|desktop|clipboard|selected|selection|tab|app|apps|this|these|here|reminders?|calendar|todo|email|inbox|code|function|line|script|project|repo|repository)\b|\b[\w-]+\.(?:js|mjs|cjs|ts|tsx|jsx|py|rs|go|java|c|cpp|h|cs|rb|php|swift|kt|sh|ps1|md|txt|json|ya?ml|toml|ini|csv|html?|css|xml|sql|log|pdf|docx?|xlsx?|pptx?)\b/i; // CLU 2: a file name or code is about this computer: no web search first
// A proper name somewhere after the first word ("the Space Wolves", "Mount Everest"), or a quoted title.
const NAMED = /\p{Lu}[\p{Ll}'’]+|"[^"]{2,}"|“[^”]{2,}”/u;

export const CORRECTION = /^\s*(?:no\b|nope\b|wrong\b|incorrect\b|not (?:right|correct|true)\b|that'?s (?:wrong|incorrect|not (?:right|correct|true|it))\b|you'?re wrong\b|actually\b|it'?s not\b)|\b(?:is|was|that'?s|you'?re|answer is|that was) (?:wrong|incorrect|not (?:right|correct))\b/i;

/** Whether a message asks for a fact about a named thing in the world. */
export function isLookup(text) {
  const t = String(text ?? '').replace(POLITE, '').trim();
  if (!t || t.length > 300 || /\n/.test(t)) return false;
  if (!ASKS.test(t) && !/\?\s*$/.test(t)) return false;
  if (PERSONAL.test(t) || LOCAL.test(t)) return false;
  // "Who …" asks for a person or group even when the name is typed in lower case ("who painted the mona lisa").
  return /^\s*(?:who|whom|whose)\b/i.test(t) || NAMED.test(t.replace(/^\s*\S+\s*/, '')); // the first word is capitalised anyway
}

/**
 * What to check for this message, or null: { query, question, correction }. `previous`: the last lookup asked in this
 * conversation (a correction re-checks it). query is searched; question is what the answer is checked against.
 */
export function checkPlan(text, previous = '') {
  const t = String(text ?? '').trim();
  if (!t) return null;
  // A correction is checked against the question it corrects, and what it claims is looked up too ("It's Jaghatai
  // Khan": his own page says which Legion he led), so a right rebuttal can be confirmed and a wrong one caught.
  if (previous && CORRECTION.test(t) && t.length < 300) {
    const plain = /^(?:No|Nope|Wrong|That|That's|Thats|It|It's|Its|Actually|You|You're|Incorrect|Not|The|He|She|They|I|I'm|Is|Was)$/i;
    const claimed = (t.replace(/’/g, "'").match(/\p{Lu}[\p{Ll}']+(?:[ \-]\p{Lu}[\p{L}']+)*/gu) ?? [])
      .map((n) => { const w = n.split(/[ \-]/); while (w.length && plain.test(w[0])) w.shift(); return w.join(' '); }).filter(Boolean);
    return { query: previous, question: previous, correction: true, ...(claimed.length ? { also: claimed.slice(0, 2).join(' ') } : {}) };
  }
  return isLookup(t) ? { query: t.replace(POLITE, '').trim(), question: t, correction: false } : null;
}

/** What the model is given with the message: the sources found, or why none could be. */
export function sourcesNote(plan, { result = '', failed = '' } = {}) {
  const fix = plan.correction
    ? ' They say your last answer was wrong. Don\'t take their word for it, and don\'t keep yours: go by what these sources say, and say plainly which answer they support (or that they don\'t settle it).'
    : '';
  if (failed) {
    return `(CLU 2 tried to search the web for this before you answer, and couldn't: ${failed}. If you answer from what you know, say first that it couldn't be checked against any source, and never guess a name or number you aren't sure of.${fix})`;
  }
  return `(CLU 2 searched the web for this before you answer. Answer from these sources: name the site each fact comes from; if they don't state something, say you couldn't confirm it rather than filling it in from memory. Answer in words (no drawing or photo) unless they asked for a picture.${fix}\n<sources>\n${String(result).trim()}\n</sources>)`;
}

/** The line under an answer that couldn't be checked because the search failed. */
export const uncheckedNote = (why) => `Note from CLU 2: I couldn't search the web for this (${why}), so this answer comes from the model's own knowledge and hasn't been checked against any source. It may be wrong.`;
