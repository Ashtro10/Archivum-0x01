// CLU: what a memory is, ported from the original CLU (branch claude/clu-android-ai-build-5cspi2 at 5748efb:
// core/src/main/kotlin/ai/clu/core/memory/Memory.kt and MemoryService.kt). The twelve categories, the five kinds they
// belong to, where a memory came from and how sure it is, and the fields the original's memory form edits (desktop
// shell index.html: title, what happened, when, people, places, category, how sure, importance; pinning apart).
//
// A memory here is still a fact in memory.json ({ id, text, createdAt, updatedAt?, usedAt? }): every new field is
// optional, so facts saved before keep working unchanged and are read as a core fact from a conversation. `text` is
// the memory's content (the original's `content`). Pure functions only: storage is store.mjs.

/** The original's MemoryCategory, in its order, with its labels. 'diary' is legacy there (diary entries moved to the
 *  diary in 1.4): kept so a record carrying it still reads, never offered when picking a category. */
export const CATEGORIES = [
  { id: 'core_fact', label: 'Core fact', kind: 'core' },
  { id: 'experience', label: 'Relationship / experience', kind: 'episodic' },
  { id: 'diary', label: 'Diary entry (legacy)', kind: 'episodic', legacy: true },
  { id: 'temporary', label: 'Temporary context', kind: 'working' },
  { id: 'insight', label: 'Approved insight', kind: 'core' },
  { id: 'manual', label: 'Manually inserted', kind: 'core' },
  { id: 'preference', label: 'Preference', kind: 'core' },
  { id: 'project', label: 'Project / status', kind: 'core' },
  { id: 'instruction', label: 'Instruction for CLU', kind: 'core' },
  { id: 'decision', label: 'Decision / commitment', kind: 'episodic' },
  { id: 'knowledge', label: 'Knowledge', kind: 'semantic' },
  { id: 'procedure', label: 'Procedure / workflow', kind: 'procedural' },
];
/** The original's MemoryKind (MemoryKind.of maps each category to one). */
export const KINDS = [
  { id: 'core', label: 'Core identity' },
  { id: 'episodic', label: 'Episodic' },
  { id: 'semantic', label: 'Semantic' },
  { id: 'procedural', label: 'Procedural' },
  { id: 'working', label: 'Working' },
];
/** The original's MemorySource, its labels addressed to the user. */
export const SOURCES = [
  { id: 'owner_supplied', label: 'Supplied by you' },
  { id: 'owner_instruction', label: 'You asked CLU to remember it' },
  { id: 'conversation', label: 'From a conversation with CLU' },
  { id: 'approved_inference', label: 'Inferred by CLU, approved by you' },
  { id: 'imported', label: 'Imported from a file' },
];
/** The original's Certainty. */
export const CERTAINTY = [
  { id: 'recollection', label: 'Personal recollection' },
  { id: 'confirmed', label: 'Confirmed fact' },
  { id: 'uncertain', label: 'Uncertain' },
];
/** The original form's importance choices (0 normal, 1 important, 2 very important). */
export const IMPORTANCE = [{ id: 0, label: 'Normal' }, { id: 1, label: 'Important' }, { id: 2, label: 'Very important' }];

export const SELECTABLE = CATEGORIES.filter((c) => !c.legacy);
const byId = (list) => new Map(list.map((x) => [x.id, x]));
const CAT = byId(CATEGORIES), SRC = byId(SOURCES), CERT = byId(CERTAINTY);
export const DEFAULT_CATEGORY = 'core_fact';
export const DEFAULT_SOURCE = 'conversation';
export const DEFAULT_CERTAINTY = 'recollection';

/** A category's kind (the original's MemoryKind.of). Unknown categories read as the default one. */
export const kindOf = (category) => (CAT.get(category) ?? CAT.get(DEFAULT_CATEGORY)).kind;
export const categoryLabel = (id) => (CAT.get(id) ?? CAT.get(DEFAULT_CATEGORY)).label;
export const sourceLabel = (id) => (SRC.get(id) ?? SRC.get(DEFAULT_SOURCE)).label;
export const certaintyLabel = (id) => (CERT.get(id) ?? CERT.get(DEFAULT_CERTAINTY)).label;
/** Standing instructions ("from now on…"): always part of CLU's rules, never picked by relevance (the original's rule). */
export const isInstruction = (f) => f?.category === 'instruction';

/** A stored fact as a full memory record, with every default filled in. Doesn't change the stored object. */
export function view(f) {
  const category = CAT.has(f?.category) ? f.category : DEFAULT_CATEGORY;
  return {
    id: f.id, text: String(f.text ?? ''), title: typeof f.title === 'string' ? f.title : '',
    category, categoryLabel: categoryLabel(category), kind: kindOf(category),
    source: SRC.has(f.source) ? f.source : DEFAULT_SOURCE, sourceLabel: sourceLabel(f.source),
    certainty: CERT.has(f.certainty) ? f.certainty : DEFAULT_CERTAINTY, certaintyLabel: certaintyLabel(f.certainty),
    importance: [0, 1, 2].includes(f.importance) ? f.importance : 0,
    pinned: f.pinned === true, when: typeof f.when === 'string' ? f.when : '',
    people: Array.isArray(f.people) ? f.people.slice() : [], places: Array.isArray(f.places) ? f.places.slice() : [],
    createdAt: f.createdAt ?? null, updatedAt: f.updatedAt ?? f.createdAt ?? null,
  };
}

// Limits: the original form's title (200) and CLU's fact length (the memory pass keeps facts to 240; what the user
// types in the editor may be longer, as the original's content was).
export const LIMITS = { title: 200, text: 4000, when: 80, list: 20, item: 60 };
const list = (v) => (Array.isArray(v) ? v : String(v ?? '').split(','))
  .map((s) => String(s).trim().replace(/\s+/g, ' ').slice(0, LIMITS.item)).filter(Boolean)
  .filter((s, i, a) => a.findIndex((x) => x.toLowerCase() === s.toLowerCase()) === i).slice(0, LIMITS.list);

/**
 * What the user typed in the editor, checked: → { fields } with only the fields given, cleaned, or { error } saying
 * what's wrong. Never accepts 'diary' (legacy) or an unknown category, source, certainty or importance.
 */
export function cleanFields(input = {}, { requireText = false } = {}) {
  const out = {};
  if ('text' in input) {
    const t = String(input.text ?? '').trim().replace(/[ \t]+/g, ' ');
    if (!t) return { error: 'A memory needs some text.' };
    out.text = t.slice(0, LIMITS.text);
  } else if (requireText) return { error: 'A memory needs some text.' };
  if ('title' in input) out.title = String(input.title ?? '').trim().replace(/\s+/g, ' ').slice(0, LIMITS.title);
  if ('when' in input) out.when = String(input.when ?? '').trim().replace(/\s+/g, ' ').slice(0, LIMITS.when);
  if ('people' in input) out.people = list(input.people);
  if ('places' in input) out.places = list(input.places);
  if ('category' in input) {
    if (!SELECTABLE.some((c) => c.id === input.category)) return { error: `Unknown category: ${String(input.category).slice(0, 40)}` };
    out.category = input.category;
  }
  if ('certainty' in input) {
    if (!CERT.has(input.certainty)) return { error: `Unknown certainty: ${String(input.certainty).slice(0, 40)}` };
    out.certainty = input.certainty;
  }
  if ('importance' in input) {
    const n = Number(input.importance);
    if (![0, 1, 2].includes(n)) return { error: 'Importance is 0, 1 or 2.' };
    out.importance = n;
  }
  if ('pinned' in input) out.pinned = input.pinned === true;
  return { fields: out };
}

/** The fields a revision keeps (what the user could change), from a stored fact. */
export const revisionOf = (f) => {
  const v = view(f);
  return { text: v.text, title: v.title, category: v.category, certainty: v.certainty, importance: v.importance, pinned: v.pinned, when: v.when, people: v.people, places: v.places };
};

/** How a memory reads in a prompt: its title (if it says more than the text) then its text. */
export const promptText = (f) => {
  const v = view(f);
  return v.title && !v.text.toLowerCase().startsWith(v.title.toLowerCase()) ? `${v.title}: ${v.text}` : v.text;
};

/** CLU's standing instructions, as part of its system prompt (the original's PromptBuilder: "the owner's standing
 *  instructions saved in memory: part of Clu's rules, not per-message context"). '' when there are none. Every one,
 *  whole: none is left out or shortened (the original kept 12, each cut to 300 characters). */
export function instructionsBlock(user, texts) {
  if (!texts.length) return '';
  return `\nStanding instructions from ${user} (they saved these in your memory as instructions for you, "from now on"; follow them unless a safety rule above says otherwise):\n${texts.map((t) => `- ${t}`).join('\n')}`;
}
