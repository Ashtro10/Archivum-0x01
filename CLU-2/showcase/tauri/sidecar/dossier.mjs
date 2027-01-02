// CLU: intelligence dossiers (docs/intelligence/DOSSIERS.md). An investigation of a subject: questions, searches run
// side by side, sources actually read (never a search snippet taken for the source), each kept with its provenance,
// passages and authority; events, entities, relationships and claims extracted; entities resolved; contradictions kept
// with both sides; claims given a verification status; a dossier and an interactive report; questions answered from
// the collected evidence.
//
// Search, reading and the model are CLU's own (research.mjs's search, ranking and page reading, with the browser for
// pages that need JavaScript; the background model slot), passed in. Pages are cached by URL, so a resumed or repeated
// investigation reads nothing twice. Progress is saved after every step: an investigation interrupted by a quit carries
// on from where it was. It runs in the background; the first findings are reported as soon as the first sources are in.
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { classify, evidenceClass, universeOf } from './sourceclass.mjs';

const sha = (s) => createHash('sha256').update(String(s)).digest('hex');
const clean = (s, n = 400) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
export const normUrl = (u) => { try { const x = new URL(u); x.hash = ''; for (const k of [...x.searchParams.keys()]) if (/^(utm_|fbclid|gclid|ref$)/i.test(k)) x.searchParams.delete(k); return x.toString().replace(/\/$/, ''); } catch { return String(u); } };
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
function writeAtomic(file, text) { const tmp = `${file}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`; fs.writeFileSync(tmp, text); fs.renameSync(tmp, file); }

// ---------------------------------------------------------------- relevance
const STOP = new Set(['the', 'and', 'for', 'from', 'with', 'into', 'its', 'their', 'what', 'who', 'how']);
const DICTIONARY = /(^|\.)(dictionary\.[a-z.]+|merriam-webster\.com|thesaurus\.com|wiktionary\.org|vocabulary\.com|collinsdictionary\.com|dictionary\.com|britannica\.com\/dictionary)$/i;
/** Words that show a page is about a fictional universe (sourceclass.mjs's continuities), the first used in searches. */
export const UNIVERSE_WORDS = {
  warhammer40k: ['Warhammer 40,000', 'Warhammer', '40k', 'Primarch', 'Astartes', 'Games Workshop', 'Horus Heresy'],
  starwars: ['Star Wars', 'Jedi', 'Sith', 'Lucasfilm'],
  tolkien: ['Tolkien', 'Middle-earth', 'Silmarillion'],
  marvel: ['Marvel'],
  dc: ['DC Comics', 'DC Universe', 'Batman', 'Superman'],
};
/** The core of a subject, for searches and the relevance check: "the history of the Imperium of Man" → "Imperium of
 *  Man"; "the development of artificial intelligence from 1950 to 2027" → "artificial intelligence". */
export function coreOf(subject) {
  return String(subject).replace(/^(?:the\s+)?(?:history|development|evolution|story|origins?|rise|timeline|background)\s+of\s+/i, '').replace(/^the\s+/i, '')
    .replace(/\s+(?:from|between|since|in)\s+\d{3,4}(?:\s*(?:to|and|-|–)\s*\d{3,4})?\s*$/i, '').replace(/\s+\d{3,4}\s*(?:-|–|to)\s*\d{3,4}\s*$/, '').replace(/\s+(?:history|timeline|overview|background)$/i, '').trim() || String(subject).trim();
}
/** A relationship's evidence: the model's quote when it is in the passages, or else the one real sentence that holds
 *  both names and most of the quote's words; never the model's words alone. → the real text, or null. */
export function groundQuote(r, passages) {
  const norm = (x) => String(x ?? '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  const all = passages.join(' ').replace(/\s+/g, ' '), q = String(r.quote ?? '').replace(/\s+/g, ' ').trim();
  if (q.length > 8 && all.includes(q)) return q.slice(0, 300);
  const a = norm(r.a), b = norm(r.b); if (!a || !b) return null;
  const words = norm(q).split(' ').filter((w) => w.length > 3);
  for (const sen of sentences(all)) {
    const n = norm(sen);
    if (!n.includes(a.split(' ').pop()) || !n.includes(b.split(' ').pop())) continue;
    if (!words.length || words.filter((w) => n.includes(w)).length / words.length >= 0.6) return sen.slice(0, 300);
  }
  return null;
}

// ---------------------------------------------------------------- extraction (no model needed)
const MONTHS = 'january|february|march|april|may|june|july|august|september|october|november|december';
const EVENT_WORDS = /\b(founded|established|created|formed|born|died|killed|launched|released|published|invented|introduced|discovered|began|started|ended|won|defeated|signed|announced|acquired|merged|elected|appointed|declared|built|opened|closed|destroyed|betrayed|returned|arrived|invaded|captured|developed|proposed|coined|demonstrated|held|organi[sz]ed|beat|became|led|wrote|described|achieved|unveiled|funded|trained|fought|waged|conquered|ruled|united|fell|crowned|ascended|rebelled|reunited|reorgani[sz]ed|split)\b/i;
/** Sentences of a passage. */
export const sentences = (text) => String(text ?? '').replace(/\s+/g, ' ').split(/(?<=[.!?])\s+(?=[A-Z0-9"“(])/).map((s) => s.trim()).filter((s) => s.length > 20 && s.length < 600);
/** Dated events: a sentence with a year (or a full date) and something that happened. → [{ when, year, text }] */
export function eventsIn(text) {
  const out = [];
  for (const s of sentences(text)) {
    // A record in a list ("- CEO: DARIO AMODEI - HQ: SAN FRANCISCO - FOUNDED: 2021") is not a sentence about an event.
    if ((s.match(/\b[A-Z][A-Za-z]{1,12}(?: [A-Z][A-Za-z]{1,12})?:\s/g) ?? []).length >= 2) continue;
    const full = new RegExp(`\\b(\\d{1,2})\\s+(${MONTHS})\\s+(\\d{3,4})\\b|\\b(${MONTHS})\\s+(\\d{1,2}),?\\s+(\\d{3,4})\\b`, 'i').exec(s);
    const m40k = /\b(\d{3})\.?(M\d{2})\b|\b(M\d{2})\b/.exec(s); // Warhammer's millennia (e.g. M31, 005.M31)
    const y = /\b(1[0-9]{3}|20[0-9]{2})\b/.exec(s);
    if (!EVENT_WORDS.test(s) && !full && !m40k) continue;
    if (full) { const yy = full[3] ?? full[6]; out.push({ when: full[0], year: Number(yy), text: clean(s, 400) }); }
    else if (y) out.push({ when: y[1], year: Number(y[1]), text: clean(s, 400) });
    else if (m40k) out.push({ when: m40k[0], year: null, era: m40k[2] ?? m40k[3], text: clean(s, 400) });
  }
  return out;
}
const STOPNAME = new Set(['The', 'A', 'An', 'In', 'On', 'At', 'Of', 'And', 'But', 'It', 'This', 'That', 'These', 'Those', 'He', 'She', 'They', 'We', 'His', 'Her', 'Their', 'Its', 'After', 'Before', 'During', 'When', 'While', 'However', 'Although', 'Because', 'Since', 'Also', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday', 'See', 'References', 'Retrieved', 'Wikipedia', 'Edit', 'Main', 'Contents', 'Category', 'External', 'Notes']);
/** Names in one sentence with their places: capitalised sequences (Leman Russ, the Space Wolves, Alan Turing, John
 *  McCarthy), not a lone sentence opener. → [{ name, index, end }] */
export function namePositions(sen) {
  const out = [];
  for (const m of String(sen).matchAll(/\b((?:[A-Z][\p{Ll}'’-]+(?:[A-Z][\p{Ll}]+)*|[A-Z]{2,}[\p{Ll}]*)(?:\s+(?:of|the|de|von|van|al|bin|da|du|la|le)?\s*(?:[A-Z][\p{Ll}'’-]+(?:[A-Z][\p{Ll}]+)*|[A-Z]{2,}[\p{Ll}]*|[IVX]{1,4}\b))*)/gu)) {
    let n = m[1].trim().replace(/['’]s$/, '');
    const words = n.split(/\s+/), single = words.length === 1;
    let start = m.index;
    while (words.length && STOPNAME.has(words[0])) { start += words[0].length + 1; words.shift(); }
    n = words.join(' ');
    if (!n || n.length < 3 || STOPNAME.has(n) || /^[IVX]+$/.test(n)) continue;
    if (single && m.index === 0) continue; // a lone capitalised first word is usually just the sentence opener
    out.push({ name: n, index: start, end: m.index + m[0].length });
  }
  return out;
}
/** Names in a passage, with how often each appears. */
export function namesIn(text) {
  const out = new Map();
  for (const s of sentences(text)) for (const { name } of namePositions(s)) out.set(name, (out.get(name) ?? 0) + 1);
  return out;
}
const TITLES = /^(?:the|dr|mr|mrs|ms|sir|lord|lady|saint|st|king|queen|prince|princess|emperor|empress|general|admiral|captain|president|professor|prof|primarch|warmaster|chapter master)\.?\s+/i;
/** A name's comparison key: no titles, diacritics, punctuation or case. */
export const keyOf = (name) => String(name).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(TITLES, '').replace(/['’]s\b/g, '').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
/** Entity resolution: names that are the same entity merged (same key; a declared alias; a longer form of a name that
 *  only one entity has); names that could be several entities kept apart. → [{ id, name, aliases, type, count }] */
export function resolveEntities(mentions, { aliases = [] } = {}) {
  // mentions: [{ name, type?, count }]; aliases: [[a, b]] the model or the user said are the same.
  const by = new Map();
  for (const m of mentions) {
    const k = keyOf(m.name); if (!k || k.length < 3) continue;
    const e = by.get(k) ?? { key: k, names: new Map(), type: null, count: 0 };
    e.names.set(m.name, (e.names.get(m.name) ?? 0) + (m.count ?? 1)); e.count += m.count ?? 1; if (m.type && !e.type) e.type = m.type;
    by.set(k, e);
  }
  const parent = new Map([...by.keys()].map((k) => [k, k]));
  const find = (k) => { while (parent.get(k) !== k) k = parent.get(k); return k; };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra === rb) return; const ea = by.get(ra), eb = by.get(rb); if (ea.type && eb.type && ea.type !== eb.type) return; if (eb.count > ea.count) parent.set(ra, rb); else parent.set(rb, ra); };
  for (const [a, b] of aliases) { const ka = keyOf(a), kb = keyOf(b); if (by.has(ka) && by.has(kb)) union(ka, kb); }
  // A shorter name that is the start or end of exactly one longer name is that entity ("Russ" → "Leman Russ"; not
  // "Smith" when there are "Adam Smith" and "John Smith").
  const keys = [...by.keys()];
  for (const k of keys) {
    const t = k.split(' '); if (t.length > 2) continue;
    const longer = keys.filter((o) => o !== k && o.split(' ').length > t.length && (o.startsWith(`${k} `) || o.endsWith(` ${k}`)));
    if (longer.length === 1) union(k, longer[0]);
  }
  const groups = new Map();
  for (const k of keys) { const r = find(k); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(by.get(k)); }
  return [...groups.values()].map((g) => {
    const names = g.flatMap((e) => [...e.names]).sort((a, b) => b[0].split(' ').length - a[0].split(' ').length || b[1] - a[1]);
    const name = names[0][0];
    return { id: `e${sha(keyOf(name)).slice(0, 8)}`, name, aliases: [...new Set(names.map(([n]) => n))].filter((n) => n !== name).slice(0, 12), type: g.find((e) => e.type)?.type ?? null, count: g.reduce((a, e) => a + e.count, 0), keys: g.map((e) => e.key) };
  }).sort((a, b) => b.count - a.count);
}

/** Claims from dated events, grouped by what they're about: the same event given different years is a contradiction. */
export function claimsFrom(events, entities) {
  const keyIndex = new Map(entities.flatMap((e) => e.keys.map((k) => [k, e])));
  const claims = new Map();
  for (const ev of events) {
    // The main verb, not a participle ("built by IBM, defeated Kasparov": defeated).
    const verbs = [...ev.text.matchAll(new RegExp(EVENT_WORDS.source, 'gi'))].filter((m) => !/^\s+by\b/i.test(ev.text.slice(m.index + m[0].length, m.index + m[0].length + 4)));
    const verb = (verbs[0] ?? EVENT_WORDS.exec(ev.text))?.[1]?.toLowerCase() ?? 'event';
    const pos = namePositions(ev.text).map((p) => ({ ...p, e: keyIndex.get(keyOf(p.name)) })).filter((p) => p.e);
    const ents = [...new Set(pos.map((p) => p.e.id))];
    // The subject: the first name that isn't a possessor ("IBM's Deep Blue": Deep Blue) or inside a by/of phrase
    // ("built by IBM"), so two sources saying the same thing make one claim.
    const subj = pos.find((p) => !/^['’]s\b/.test(ev.text.slice(p.end, p.end + 2)) && !/\b(?:by|of|with|from|to|for|against)\s+(?:the\s+)?$/i.test(ev.text.slice(Math.max(0, p.index - 12), p.index)));
    const subject = subj?.e.id ?? ents[0] ?? null;
    if (!subject) continue;
    // What it was done to: the first name after the verb, with an ordinal or number before it ("his 2nd Black
    // Crusade" and "his 5th Black Crusade" are different events, not one event with two dates).
    const vAt = verbs[0]?.index ?? -1;
    const objP = vAt >= 0 ? pos.find((p) => p.index > vAt && p.e.id !== subject) : null;
    const ord = objP ? /\b(\d+(?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last|final)\s+(?:\w+\s+)?$/i.exec(ev.text.slice(Math.max(0, objP.index - 24), objP.index))?.[1]?.toLowerCase() : null;
    const object = objP ? `${ord ? `${ord} ` : ''}${objP.e.id}` : '';
    const k = `${subject}|${verb}|${object}`;
    const c = claims.get(k) ?? { id: `c${sha(k).slice(0, 8)}`, subject, verb, object: object || null, entities: new Set(), versions: new Map() };
    ents.forEach((x) => c.entities.add(x));
    const when = ev.year ?? ev.era ?? ev.when;
    const v = c.versions.get(when) ?? { when, text: ev.text, sources: new Set() };
    v.sources.add(ev.source); c.versions.set(when, v); claims.set(k, c);
  }
  return [...claims.values()].map((c) => ({ id: c.id, subject: c.subject, verb: c.verb, object: c.object, entities: [...c.entities], versions: [...c.versions.values()].map((v) => ({ ...v, sources: [...v.sources] })) }));
}

/** A claim's standing from its sources' classes and hosts: verified needs two independent reliable sites agreeing. */
export function statusOf(claim, sourceById) {
  if (claim.versions.length > 1) {
    // Two or more dates for the same event: disputed, unless one is backed by reliable sources and the others aren't.
    const rel = claim.versions.map((v) => v.sources.filter((s) => (sourceById.get(s)?.reliability ?? 9) <= 3).length);
    const strong = rel.filter((n) => n > 0).length;
    return strong > 1 ? 'disputed' : strong === 1 ? 'disputed (one version better sourced)' : 'disputed (no reliable source)';
  }
  const v = claim.versions[0];
  const hosts = new Set(v.sources.map((s) => sourceById.get(s)).filter((s) => s && s.reliability <= 3).map((s) => s.host));
  if (hosts.size >= 2) return 'verified';
  if (hosts.size === 1) return 'reported (one reliable source)';
  return 'unverified';
}

// ---------------------------------------------------------------- the dossiers
export function createDossiers({ dir, search, read, model = null, docs = null, now = () => Date.now(), log = () => {}, onProgress = () => {}, concurrency = 3 }) {
  fs.mkdirSync(path.join(dir, 'cache'), { recursive: true });
  const fileOf = (id) => path.join(dir, id, 'dossier.json');
  const load = (id) => { try { return JSON.parse(fs.readFileSync(fileOf(id), 'utf8')); } catch { return null; } };
  const save = (d) => { fs.mkdirSync(path.join(dir, d.id), { recursive: true }); d.updatedAt = now(); writeAtomic(fileOf(d.id), JSON.stringify(d, null, 1)); };
  const running = new Map(); // id -> AbortController

  // The page cache: a URL read once, its text kept (by the URL's hash), for this and later investigations.
  async function readCached(url, signal) {
    const f = path.join(dir, 'cache', `${sha(normUrl(url)).slice(0, 24)}.json`);
    try { const c = JSON.parse(fs.readFileSync(f, 'utf8')); if (c.text) return { ...c, cached: true }; } catch { /* not read yet */ }
    const t0 = now();
    const text = await read(url, { signal }).catch(() => null);
    const rec = { url, text: text ? String(text).slice(0, 200_000) : null, retrieved: new Date(now()).toISOString(), ms: now() - t0 };
    if (rec.text) writeAtomic(f, JSON.stringify(rec));
    return rec;
  }

  /** The questions an investigation starts from: the subject and a few angles on it (more from the model if it has one). */
  function questionsFor(topic) {
    const t = clean(topic, 200).replace(/^(?:investigate|research|look into|find out about|compile|build a dossier on)\s+/i, '').replace(/[.?!]+$/, '');
    const subject = t.split(/[.;:]|\b(?:distinguish|separate|compare|and build|build)\b/i)[0].trim() || t;
    const c = coreOf(subject), u = UNIVERSE_WORDS[universeOf(topic)]?.[0];
    const q = (x) => (u && !x.toLowerCase().includes(u.toLowerCase()) ? `${x} ${u}` : x);
    return { subject, core: c, questions: [q(c), q(`history of ${c}`), q(`${c} timeline`), q(`${c} key events`), q(`${c} key people and organisations`), q(`${c} milestones`), q(`${c} controversies and debates`)] };
  }

  /** Is this page about the subject? Its core words in it more than in passing, and (fiction) its universe named. */
  function onTopic(text, d) {
    const t = String(text).toLowerCase().replace(/\s+/g, ' ');
    const core = keyOf(d.core ?? coreOf(d.subject)), terms = core.split(' ').filter((w) => w.length > 2 && !STOP.has(w));
    const count = (w) => t.split(w).length - 1;
    // The phrase (or its acronym: "AI") at least twice, or in the page's title; or every word of it twice.
    const acro = terms.length > 1 ? terms.map((w) => w[0]).join('').toUpperCase() : null;
    const acroN = acro ? (String(text).match(new RegExp(`\\b${acro}\\b`, 'g')) ?? []).length : 0;
    const title = String(text).split('\n').find((l) => l.trim())?.toLowerCase() ?? '';
    const phrase = core.length > 3 && (count(core) + acroN >= 2 || title.includes(core));
    const allTerms = terms.length > 0 && terms.every((w) => count(w) >= 2);
    const uw = UNIVERSE_WORDS[d.universe];
    const universeOk = !uw || uw.some((w) => t.includes(w.toLowerCase()));
    return (phrase || allTerms) && universeOk;
  }
  /** Starts (or resumes) an investigation. → the dossier's id at once; the work continues in the background. */
  function investigate(topic, { maxSources = 14, id = null } = {}) {
    let d = id ? load(id) : null;
    if (!d) {
      const q = questionsFor(topic);
      d = { id: `d${now().toString(36)}${randomBytes(2).toString('hex')}`, topic: clean(topic, 600), subject: q.subject, core: q.core, universe: universeOf(topic), questions: q.questions,
        status: 'running', stage: 'searching', createdAt: now(), startedAt: now(), maxSources, candidates: [], sources: [], events: [], mentions: {}, aliases: [], relations: [], timings: {}, errors: [] };
      save(d);
    }
    const ctl = new AbortController(); running.set(d.id, ctl);
    run(d, ctl.signal).catch((e) => { d.status = ctl.signal.aborted ? 'cancelled' : 'failed'; d.errors.push(clean(e?.message ?? e, 300)); save(d); onProgress(d.id, { kind: d.status, dossier: summary(d) }); })
      .finally(() => running.delete(d.id));
    return d.id;
  }

  async function pool(items, n, fn) { const out = []; let i = 0; await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } })); return out; }

  async function run(d, signal) {
    const t0 = d.startedAt ?? now();
    // 1. Searches, side by side: candidates ranked and deduplicated by URL.
    if (d.stage === 'searching') {
      const seen = new Set(d.candidates.map((c) => normUrl(c.url)));
      await pool(d.questions, concurrency, async (q) => {
        if (signal.aborted) return;
        const rs = await search(q, { signal }).catch((e) => { d.errors.push(`search "${q}": ${clean(e?.message, 160)}`); return []; });
        for (const r of rs) { const u = normUrl(r.url); if (!u || seen.has(u)) continue; seen.add(u); d.candidates.push({ url: r.url, title: clean(r.title, 200), snippet: clean(r.snippet, 300), query: q, tier: r.tier ?? 5, rank: r.rank ?? 99 }); }
      });
      // Local documents the user imported, when any match.
      for (const h of (await Promise.resolve(docs?.(d.subject)).catch(() => [])) ?? []) { const u = `document:${h.document.id}`; if (!seen.has(u)) { seen.add(u); d.candidates.push({ url: u, title: h.document.name, snippet: clean(h.text, 300), query: 'your documents', tier: 2, rank: 0, local: h }); } }
      d.candidates.sort((a, b) => a.tier - b.tier || a.rank - b.rank);
      d.stage = 'reading'; d.timings.searchedMs = now() - t0; save(d);
      onProgress(d.id, { kind: 'searched', candidates: d.candidates.length });
    }
    // 2. Reading: the best candidates, one site at most twice, side by side; the first findings reported at once.
    if (d.stage === 'reading') {
      const done = new Set(d.sources.map((s) => normUrl(s.url)));
      const perHost = new Map(); for (const s of d.sources) perHost.set(s.host, (perHost.get(s.host) ?? 0) + 1);
      const todo = d.candidates.filter((c) => !done.has(normUrl(c.url)) && !c.failed && !DICTIONARY.test(hostOf(c.url))).filter((c) => { const h = hostOf(c.url) || 'documents'; const n = perHost.get(h) ?? 0; if (n >= 2) return false; perHost.set(h, n + 1); return true; }).slice(0, Math.max(0, d.maxSources - d.sources.length));
      await pool(todo, concurrency, async (c) => {
        if (signal.aborted) return;
        const rec = c.local ? { text: c.local.text, retrieved: new Date(now()).toISOString(), cached: true } : await readCached(c.url, signal);
        if (!rec.text || rec.text.length < 200) { c.failed = true; d.errors.push(`couldn't read ${c.url}`); return; }
        if (!c.local && !onTopic(rec.text, d)) { c.failed = true; (d.offTopic ??= []).push(c.url); return; }
        addSource(d, c, rec);
        save(d);
        if (d.sources.length === 3 || (d.sources.length === 1 && todo.length === 1)) { d.timings.firstFindingsMs = now() - t0; onProgress(d.id, { kind: 'first-findings', dossier: summary(d), ms: d.timings.firstFindingsMs }); }
      });
      // Pages that failed or were off topic: the next candidates, until the dossier has its sources or none are left.
      for (let round = 0; round < 3 && d.sources.length < d.maxSources && !signal.aborted; round++) {
        const have = new Set(d.sources.map((s) => normUrl(s.url))); const ph = new Map(); for (const s of d.sources) ph.set(s.host, (ph.get(s.host) ?? 0) + 1);
        const more = d.candidates.filter((c) => !have.has(normUrl(c.url)) && !c.failed && !c.tried && !DICTIONARY.test(hostOf(c.url))).filter((c) => { const h = hostOf(c.url) || 'documents'; const n = ph.get(h) ?? 0; if (n >= 2) return false; ph.set(h, n + 1); return true; }).slice(0, d.maxSources - d.sources.length);
        if (!more.length) break;
        await pool(more, concurrency, async (c) => { c.tried = true; if (signal.aborted) return; const rec = await readCached(c.url, signal); if (!rec.text || rec.text.length < 200) { c.failed = true; d.errors.push(`couldn't read ${c.url}`); return; } if (!onTopic(rec.text, d)) { c.failed = true; (d.offTopic ??= []).push(c.url); return; } addSource(d, c, rec); save(d); });
      }
      if (signal.aborted) throw new Error('cancelled');
      d.stage = 'compiling'; d.timings.readMs = now() - t0; save(d);
    }
    // 3. The model, where there is one: entities with their types and aliases, and relationships, from each source's
    // passages (in the background slot; a failure leaves the deterministic extraction as it is).
    if (d.stage === 'compiling') {
      if (model) {
        for (const s of d.sources.filter((x) => !x.modelDone)) {
          if (signal.aborted) throw new Error('cancelled');
          try {
            const txt = await model({ system: 'You extract structured facts from source passages. Answer with JSON only.', text: `Subject: ${d.subject}\nSource: ${s.title} (${s.host})\nPassages:\n${s.passages.join('\n\n').slice(0, 5000)}\n\nJSON: {"entities":[{"name":"...","type":"person|organisation|place|event|object|work|group","aliases":["..."]}],"relations":[{"a":"name","rel":"short verb phrase","b":"name","quote":"exact words from the passages"}]}. Only what the passages say. At most 25 entities and 20 relations.` });
            const j = JSON.parse(String(txt).replace(/^[^{]*/, '').replace(/[^}]*$/, ''));
            for (const e of (j.entities ?? []).slice(0, 25)) { const n = clean(e.name, 80); if (!n) continue; const m = d.mentions[n] ?? { count: 0, sources: [] }; m.type = m.type ?? ({ person: 'person', organisation: 'organisation', organization: 'organisation', place: 'place', event: 'event', object: 'object', work: 'work', group: 'organisation' }[String(e.type).toLowerCase()] ?? null); m.count += 1; if (!m.sources.includes(s.id)) m.sources.push(s.id); d.mentions[n] = m; for (const a of (e.aliases ?? []).slice(0, 6)) d.aliases.push([n, clean(a, 80)]); }
            // A relationship is kept only with words that are really in the source (no invented evidence).
            for (const r of (j.relations ?? []).slice(0, 20)) { const q = groundQuote(r, s.passages); if (q) d.relations.push({ a: clean(r.a, 80), rel: clean(r.rel, 60), b: clean(r.b, 80), quote: q, source: s.id }); }
          } catch (e) { d.errors.push(`extraction from ${s.host}: ${clean(e?.message, 120)}`); }
          s.modelDone = true; save(d);
          onProgress(d.id, { kind: 'compiling', done: d.sources.filter((x) => x.modelDone).length, of: d.sources.length });
        }
      }
      compile(d);
      d.status = 'complete'; d.stage = 'done'; d.timings.completeMs = now() - t0; save(d);
      writeReport(d);
      onProgress(d.id, { kind: 'complete', dossier: summary(d), ms: d.timings.completeMs });
      log('dossier', { id: d.id, sources: d.sources.length, firstMs: d.timings.firstFindingsMs ?? null, completeMs: d.timings.completeMs, entities: d.entities?.length ?? 0, claims: d.claims?.length ?? 0 });
    }
  }

  function addSource(d, c, rec) {
    const text = rec.text;
    const id = `s${d.sources.length + 1}`;
    const host = hostOf(c.url) || 'your documents';
    const cls = classify(c.url, { universe: d.universe, reliabilityTier: c.tier });
    const ev = evidenceClass(c.url, { tier: c.tier, universe: d.universe, text: text.slice(0, 20000) });
    // The passages that bear on the subject (research.mjs's picker, given by the caller's read) or the opening.
    const passages = relevant(text, d.core ?? coreOf(d.subject));
    const published = publishedDate(text);
    const src = { id, url: c.url, title: c.title || (/^#\s+(.+)$/m.exec(text)?.[1] ?? host), host, publisher: host, published, retrieved: rec.retrieved, query: c.query,
      reliability: c.tier, authority: cls.level, authorityLabel: cls.label, evidence: ev.label, canon: ev.canon ?? null, passages, chars: text.length, cached: !!rec.cached };
    d.sources.push(src);
    for (const p of passages) { for (const e of eventsIn(p)) d.events.push({ ...e, source: id }); for (const [n, k] of namesIn(p)) { const m = d.mentions[n] ?? { count: 0, sources: [] }; m.count += k; if (!m.sources.includes(id)) m.sources.push(id); d.mentions[n] = m; } }
  }

  function relevant(text, subject) {
    const terms = keyOf(subject).split(' ').filter((w) => w.length > 2);
    const paras = String(text).split(/\n{2,}/).map((p) => p.replace(/\s+/g, ' ').trim()).filter((p) => p.length > 30);
    const scored = paras.map((p, i) => ({ p, i, s: terms.filter((t) => p.toLowerCase().includes(t)).length + (/\b\d{3,4}\b/.test(p) ? 0.5 : 0) + (EVENT_WORDS.test(p) ? 0.5 : 0) }));
    const keep = scored.filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 12).sort((a, b) => a.i - b.i).map((x) => x.p.slice(0, 1200));
    return keep.length ? keep : paras.slice(0, 4).map((p) => p.slice(0, 1200));
  }
  const publishedDate = (text) => {
    const head = String(text).slice(0, 3000);
    const m = /\b(?:published|posted|updated|last (?:edited|modified)|date)\s*:?\s*(?:on\s+)?(\d{4}-\d{2}-\d{2}|\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{4}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4})/i.exec(head);
    return m ? m[1] : null;
  };

  /** The compiled picture: entities, claims with status, contradictions, relationships, timeline, gaps. */
  function compile(d) {
    const mentions = Object.entries(d.mentions).filter(([, m]) => m.sources.length >= 1 && m.count >= 2).map(([name, m]) => ({ name, type: m.type ?? null, count: m.count }));
    // A single capitalised word that the sources also use in lower case ("Human", "Imperial", "Millennium") or a
    // demonym ("Roman", "American") is not an entity, unless the model typed it as one.
    const lower = new Set(d.sources.flatMap((x) => x.passages.join(' ').match(/\b[a-z][a-z-]{3,}\b/g) ?? []));
    const ROLES = /^(?:ceo|cto|cfo|coo|cio|hq|inc|ltd|llc|plc|pmc|sec|usd|eur|gbp|ph\.?d|vp|svp|md|dr|mr|mrs|ms|founder|president|chairman|director)$/i;
    const common = (m) => !m.type && !/\s/.test(m.name) && (lower.has(m.name.toLowerCase()) || ROLES.test(m.name) || /^[A-Z][a-z]+(?:an|ian|ean|ese|ish)$/.test(m.name));
    const entities = resolveEntities(mentions.filter((m) => !common(m)), { aliases: d.aliases }).slice(0, 80);
    const keyIndex = new Map(entities.flatMap((e) => e.keys.map((k) => [k, e])));
    for (const e of entities) e.sources = [...new Set(e.keys.flatMap((k) => Object.entries(d.mentions).filter(([n]) => keyOf(n) === k).flatMap(([, m]) => m.sources)))];
    const byId = new Map(d.sources.map((s) => [s.id, s]));
    const claims = claimsFrom(d.events, entities).map((c) => ({ ...c, status: statusOf(c, byId) }));
    // Relationships: the model's (with their quotes), and names that appear in the same sentence in two or more sources.
    const rel = new Map();
    const addEdge = (a, b, label, ev) => { if (!a || !b || a === b) return; const k = [a, b].sort().join('|') + `|${label}`; const e = rel.get(k) ?? { a, b, label, evidence: [] }; if (e.evidence.length < 6) e.evidence.push(ev); rel.set(k, e); };
    for (const r of d.relations) addEdge(keyIndex.get(keyOf(r.a))?.id, keyIndex.get(keyOf(r.b))?.id, r.rel, { source: r.source, quote: r.quote });
    const co = new Map();
    for (const s of d.sources) for (const p of s.passages) for (const sen of sentences(p)) {
      const ids = [...new Set([...namesIn(sen).keys()].map((n) => keyIndex.get(keyOf(n))?.id).filter(Boolean))].slice(0, 6);
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) { const k = [ids[i], ids[j]].sort().join('|'); const c = co.get(k) ?? { srcs: new Set(), quote: sen, source: s.id }; c.srcs.add(s.id); co.set(k, c); }
    }
    for (const [k, c] of co) if (c.srcs.size >= 2 || d.sources.length <= 3) { const [a, b] = k.split('|'); addEdge(a, b, 'mentioned together', { source: c.source, quote: clean(c.quote, 300) }); }
    d.entities = entities; d.claims = claims; d.edges = [...rel.values()].slice(0, 300);
    d.contradictions = claims.filter((c) => c.status.startsWith('disputed'));
    d.timeline = d.events.filter((e) => e.year || e.era).sort((a, b) => (a.year ?? 0) - (b.year ?? 0)).slice(0, 200);
    const stats = []; for (const s of d.sources) for (const p of s.passages) for (const m of p.matchAll(/([^.]{0,80}?\b(\d[\d,.]*\s?(?:%|per cent|million|billion|thousand|km|kg|years?|soldiers|legions?|worlds|people))\b[^.]{0,60})/gi)) if (stats.length < 40) stats.push({ text: clean(m[1], 200), source: s.id });
    d.statistics = stats;
    // A comparison of the main organisations and groups (factions, companies, institutions), from the evidence alone:
    // how much the sources say about each, their dated events, their connections, and a claim with its source.
    const groupish = entities.filter((e) => ['organisation', 'group'].includes(e.type)).slice(0, 8);
    d.comparison = groupish.map((e) => {
      const cs = claims.filter((c) => c.entities.includes(e.id));
      const whens = cs.flatMap((c) => c.versions.map((v) => v.when)).filter(Boolean);
      const years = whens.filter((w) => typeof w === 'number' || /^-?\d+$/.test(String(w))).map(Number);
      const links = d.edges.filter((x) => x.a === e.id || x.b === e.id);
      const top = cs.find((c) => c.status === 'verified') ?? cs[0];
      return { id: e.id, name: e.name, type: e.type, mentions: e.count, sources: e.sources.length, claims: cs.length,
        span: years.length ? [Math.min(...years), Math.max(...years)] : whens.length ? [whens[0], whens[whens.length - 1]] : null,
        connected: links.map((x) => (x.a === e.id ? x.b : x.a)).map((id) => entities.find((y) => y.id === id)?.name).filter(Boolean).slice(0, 6),
        claim: top ? { text: top.versions[0].text.slice(0, 220), source: top.versions[0].sources[0], status: top.status } : null };
    });
    const types = new Set(entities.map((e) => e.type).filter(Boolean));
    d.missing = [...(d.sources.length < 5 ? [`Only ${d.sources.length} sources could be read: the picture is thin.`] : []), ...(!d.timeline.length ? ['No dated events found.'] : []), ...(['person', 'organisation', 'place'].filter((t) => model && !types.has(t)).map((t) => `No ${t === 'person' ? 'people' : `${t}s`} identified.`)), ...(d.sources.every((s) => s.reliability > 3) ? ['No reliable (official, reference or established) source was read.'] : []), ...(d.universe && !d.sources.some((s) => s.authority === 2) ? ["No source from the rights holder or publisher was read: nothing here is confirmed canon."] : [])];
    const verified = claims.filter((c) => c.status === 'verified').length;
    d.confidence = d.sources.length >= 8 && verified >= 3 && d.sources.some((s) => s.reliability <= 2) ? 'moderate' : d.sources.length >= 4 ? 'low to moderate' : 'low';
    const top = entities.slice(0, 6).map((e) => e.name);
    const years = d.timeline.map((e) => e.year).filter(Boolean);
    d.summary = `${d.sources.length} sources read on ${d.subject} (${[...new Set(d.sources.map((s) => s.evidence))].join(', ')}). ${years.length ? `Dated events from ${Math.min(...years)} to ${Math.max(...years)}. ` : ''}${top.length ? `Most connected: ${top.join(', ')}. ` : ''}${claims.length} claims: ${verified} verified by two or more reliable sites, ${d.contradictions.length} disputed. Confidence: ${d.confidence}.`;
    d.followUps = [...d.contradictions.slice(0, 3).map((c) => `Which date is right for ${entities.find((e) => e.id === c.subject)?.name ?? 'this'} (${c.verb})? Sources disagree.`), ...entities.slice(0, 3).filter((e) => e.sources.length === 1).map((e) => `Confirm ${e.name} from a second source.`)].slice(0, 6);
  }

  /** The interactive report: summary, sources, claims, contradictions, a timeline (vis-timeline), a network (Vega). */
  let reportWriter = null;
  function writeReport(d) { if (!reportWriter) return null; const f = path.join(dir, d.id, 'dossier.html'); fs.writeFileSync(f, reportWriter(d)); d.report = f; save(d); return f; }

  /** Questions across the collected evidence: the best passages, claims and relationships, each with its source. */
  function ask(id, question) {
    const d = load(id); if (!d) throw new Error(`No dossier ${id}.`);
    const q = keyOf(question).split(' ').filter((w) => w.length > 2 && !['what', 'who', 'when', 'where', 'which', 'were', 'does', 'did', 'the', 'and', 'with', 'from'].includes(w));
    const score = (t) => { const s = t.toLowerCase(); return q.reduce((a, w) => a + (s.includes(w) ? 1 : 0), 0); };
    const passages = d.sources.flatMap((s) => s.passages.map((p) => ({ s, p, n: score(p) }))).filter((x) => x.n > 0).sort((a, b) => b.n - a.n).slice(0, 6);
    const claims = (d.claims ?? []).map((c) => ({ c, n: score(c.versions.map((v) => v.text).join(' ')) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n).slice(0, 5);
    return { dossier: summary(d), passages: passages.map(({ s, p }) => ({ source: s.id, title: s.title, url: s.url, evidence: s.evidence, canon: s.canon, text: p.slice(0, 900) })), claims: claims.map(({ c }) => ({ status: c.status, versions: c.versions.map((v) => ({ when: v.when, text: v.text, sources: v.sources })) })) };
  }

  const summary = (d) => ({ id: d.id, topic: d.topic, subject: d.subject, status: d.status, stage: d.stage, universe: d.universe, sources: d.sources.length, candidates: d.candidates.length, entities: d.entities?.length ?? null, claims: d.claims?.length ?? null, contradictions: d.contradictions?.length ?? null, summary: d.summary ?? null, report: d.report ?? null, timings: d.timings, updatedAt: d.updatedAt });
  function list() { try { return fs.readdirSync(dir).filter((x) => /^d/.test(x)).map(load).filter(Boolean).map(summary).sort((a, b) => b.updatedAt - a.updatedAt); } catch { return []; } }
  /** Investigations left running by a quit carry on. */
  function resumeAll() { for (const s of list()) if (s.status === 'running' && !running.has(s.id)) investigate(null, { id: s.id }); }

  return { investigate, ask, list, get: load, summary: (id) => { const d = load(id); return d ? summary(d) : null; }, cancel: (id) => { running.get(id)?.abort(); return running.has(id); }, resumeAll, running: () => [...running.keys()], setReportWriter: (fn) => { reportWriter = fn; }, writeReport: (id) => { const d = load(id); return d ? writeReport(d) : null; } };
}
