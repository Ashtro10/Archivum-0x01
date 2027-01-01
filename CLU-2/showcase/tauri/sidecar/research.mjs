// CLU 2: web research. web_search (GG Coder's) returns titles and snippets in the search engine's order, and models
// often answered from the snippets alone, or from whichever site ranked first. This wraps it:
//   search → rank (official and reference sources first, spam last) → read the top pages (web_fetch, with its safety
//   checks) → keep the passages that answer the query → hand them to the model with their sources and how to use them.
// It's bounded: at most READ_PAGES pages, read side by side, each within PAGE_MS and all within READ_BUDGET_MS; a page
// that's slow or fails is skipped without losing the others.
// A side search (Claude Code's, on a Claude sign-in) already reads pages itself, so its answer passes through untouched.

import { canonNote, classify, universeOf } from './sourceclass.mjs';
import { needsRender } from './render.mjs';

export const READ_PAGES = 3;
export const PAGE_MS = 8_000;
export const READ_BUDGET_MS = 20_000;
const PER_SOURCE_CHARS = 1400;
const LIST_CHARS = 5000; // a question for a list: room for its rows (twenty, and a second table's)
const PAGE_CHARS = 60_000; // deep enough for a long article's tables, which sit far down the page

// Tier 1: official, primary sources. Tier 2: established reference databases and specialist references.
// Tier 3: encyclopedias and well-known publications. Tier 4: community references. Tier 5: everything else.
// Tier 6: sites that rarely carry a reliable answer (SEO pages, Q&A farms, aggregators): read only when nothing else is.
const TIERS = [
  [1, [/(^|\.)gov(\.[a-z]{2})?$/, /(^|\.)gov\.uk$/, /(^|\.)gouv\.fr$/, /(^|\.)europa\.eu$/, /(^|\.)who\.int$/, /(^|\.)un\.org$/, /(^|\.)nasa\.gov$/,
    /(^|\.)games-workshop\.com$/, /(^|\.)warhammer-community\.com$/, /(^|\.)warhammer\.com$/, /(^|\.)blacklibrary\.com$/]],
  [2, [/(^|\.)lexicanum\.com$/, /(^|\.)himalayandatabase\.com$/, /(^|\.)ourworldindata\.org$/, /(^|\.)worldbank\.org$/, /(^|\.)oecd\.org$/,
    /(^|\.)imf\.org$/, /(^|\.)ncbi\.nlm\.nih\.gov$/, /(^|\.)edu$/, /(^|\.)ac\.uk$/, /(^|\.)arxiv\.org$/, /(^|\.)doi\.org$/, /(^|\.)nature\.com$/, /(^|\.)science\.org$/]],
  [3, [/(^|\.)wikipedia\.org$/, /(^|\.)britannica\.com$/, /(^|\.)nationalgeographic\.com$/, /(^|\.)reuters\.com$/, /(^|\.)apnews\.com$/, /(^|\.)bbc\.(co\.uk|com)$/,
    /(^|\.)smithsonianmag\.com$/, /(^|\.)scientificamerican\.com$/, /(^|\.)newscientist\.com$/, /(^|\.)theguardian\.com$/, /(^|\.)nytimes\.com$/, /(^|\.)economist\.com$/,
    /(^|\.)outsideonline\.com$/, /(^|\.)explorersweb\.com$/, /(^|\.)alpinist\.com$/]],
  [4, [/(^|\.)fandom\.com$/, /(^|\.)reddit\.com$/, /(^|\.)stackexchange\.com$/, /(^|\.)stackoverflow\.com$/, /(^|\.)github\.com$/, /(^|\.)wikia\.org$/]],
  [6, [/(^|\.)pinterest\./, /(^|\.)quora\.com$/, /(^|\.)answers\.com$/, /(^|\.)ehow\.com$/, /(^|\.)coursehero\.com$/, /(^|\.)chegg\.com$/,
    /(^|\.)scribd\.com$/, /(^|\.)slideshare\.net$/, /(^|\.)tiktok\.com$/, /(^|\.)facebook\.com$/, /(^|\.)instagram\.com$/, /(^|\.)x\.com$/, /(^|\.)twitter\.com$/]],
];
const TIER_WORDS = { 1: 'official source', 2: 'reference database', 3: 'encyclopedia or established publication', 4: 'community reference', 5: 'other website', 6: 'low-reliability site' };

const STOP = new Set(['the', 'a', 'an', 'of', 'and', 'or', 'in', 'on', 'to', 'for', 'is', 'are', 'was', 'were', 'what', 'who', 'how', 'many', 'much',
  'which', 'when', 'where', 'why', 'does', 'do', 'did', 'with', 'from', 'by', 'at', 'as', 'it', 'its', 'be', 'since', 'their', 'there', 'that', 'this', 'about']);
export const tokens = (text) => String(text ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w));

export function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; }
}

/** 1 (official) … 6 (unreliable) for a URL, from the lists above only: a site isn't called official because its name
 * matches the subject (mount-everest.org isn't an authority on Everest). */
export function tierOf(url) {
  const host = hostOf(url);
  if (!host) return 5;
  for (const [tier, pats] of TIERS) if (pats.some((p) => p.test(host))) return tier;
  return 5;
}

/** web_search's numbered results ("1. [title](url)" then an indented snippet) → [{ title, url, snippet, rank }]. */
export function parseResults(text) {
  const out = [];
  const lines = String(text ?? '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\d+)\. \[(.*)\]\((\S+)\)\s*$/.exec(lines[i]);
    if (!m) continue;
    const snip = lines[i + 1] && /^ {3}\S/.test(lines[i + 1]) ? lines[i + 1].trim() : '';
    out.push({ rank: Number(m[1]), title: m[2], url: m[3], snippet: snip });
  }
  return out;
}

/** How many of the question's key words a result's title has: "Primarchs" over "Warhammer 40,000" for a question about
 * Primarchs, "Mount Everest" over "Seven Summits" for one about Everest. */
export function titleScore(title, query) {
  const t = new Set(tokens(title).map(stem)), seen = new Set();
  // A capitalised word in the question (Everest, Primarchs, Horus) names its subject: it counts double.
  const proper = new Set(tokens(String(query ?? '').match(/\b\p{Lu}[\p{L}\d'-]*/gu)?.join(' ') ?? '').map(stem));
  return tokens(query).filter((w) => !GENERIC.has(w)).map(stem).filter((w) => !seen.has(w) && seen.add(w) && t.has(w)).reduce((n, w) => n + (proper.has(w) ? 2 : 1), 0);
}
const stem = (w) => w.replace(/(ies|es|s)$/, '');
// Words a question uses that say nothing about its subject ("list", "name", "since"): not counted in title matches.
const GENERIC = new Set(['list', 'twenty', 'known', 'name', 'names', 'find', 'data', 'since', 'missing', 'number', 'statistics', 'many', 'reliable', 'explain']);

/**
 * CLU round 4: a page in another language than the question's. An English question ("Jaghatai Khan") was answered from
 * French Wikipedia: fr.wikipedia.org counted the same as en.wikipedia.org. Wikis in another language (Wikipedia,
 * Wiktionary and the like by subdomain, Fandom by its /fr/-style path) rank two tiers lower for a question written in
 * plain English letters; they are still read when nothing else is there.
 */
const WIKI_LANG = /^([a-z]{2,3}(?:-[a-z]+)?)\.(?:m\.)?(?:wikipedia|wiktionary|wikiquote|wikibooks|wikivoyage)\.org$/;
export function otherLanguage(url, query) {
  if (/[^\x00-\x7F‘’“”–—…·]/.test(String(query ?? ''))) return false; // not plain English letters: no guess
  let u; try { u = new URL(url); } catch { return false; }
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const m = WIKI_LANG.exec(host);
  if (m) return !['en', 'simple'].includes(m[1]);
  if (/(^|\.)fandom\.com$/.test(host)) return /^\/(?!wiki\/)[a-z]{2}(?:-[a-z]{2})?\/wiki\//.test(u.pathname);
  return false;
}
/** Results best-first: by tier (two lower for another language's wiki), then by how well the title matches the question,
 * then the engine's order. Same page (or site, past two) only once. */
export function rankResults(results, query = '') {
  const perSite = new Map(), seen = new Set();
  return results
    .map((r) => { const tier = tierOf(r.url), foreign = otherLanguage(r.url, query); return { ...r, tier: foreign ? Math.min(6, tier + 2) : tier, ...(foreign ? { foreign } : {}), match: titleScore(r.title, query) }; })
    .sort((a, b) => a.tier - b.tier || b.match - a.match || a.rank - b.rank)
    .filter((r) => {
      const key = r.url.replace(/#.*$/, '').replace(/\/$/, '');
      if (seen.has(key)) return false;
      seen.add(key);
      const h = hostOf(r.url), n = (perSite.get(h) ?? 0) + 1;
      perSite.set(h, n);
      return n <= 2;
    });
}

/** The pages to read: the best READ_PAGES, never a tier-6 page while a better one is there, one page per site. */
export function pagesToRead(ranked, n = READ_PAGES) {
  const sites = new Set(), out = [];
  const good = ranked.some((r) => r.tier < 6);
  for (const r of ranked) {
    if (out.length >= n) break;
    if (good && r.tier >= 6) continue;
    if (r.foreign && out.length) continue; // another language's page only when it's the first there is (round 4)
    const h = hostOf(r.url);
    if (sites.has(h)) continue;
    sites.add(h); out.push(r);
  }
  // Too few other sites (results that all came from one wiki's search): a second page from a reference site, so the
  // page about the subject (a section-level article ranked second) isn't left unread behind a broader one.
  for (const r of ranked) {
    if (out.length >= n) break;
    if (out.includes(r) || r.foreign || r.tier > 3 || out.filter((x) => hostOf(x.url) === hostOf(r.url)).length >= 2) continue;
    out.push(r);
  }
  return out;
}

/** The parts of a page (Markdown) that answer the query: paragraphs and table rows scored by the query's words they
 * share, numbers and dates counting a little, best first, back in page order, up to `max` characters. */
// Words a page uses for what the question asks (an infobox says "Elevation", not "height").
const SYNONYMS = { height: ['elevation', 'altitude', 'tall'], tall: ['height', 'elevation'], metres: ['m', 'meters', 'metre'], meters: ['m', 'metres'],
  climbed: ['summit', 'summits', 'ascent', 'ascents', 'summited'], climbers: ['summiters', 'summiteers', 'climber'], people: ['climbers', 'summiters', 'summiteers'],
  died: ['deaths', 'fatalities'], deaths: ['died', 'fatalities'] };
/** A word's stem for passage matching: "primarchs" and "primarch", "legions" and "legion", "wolves" and "wolf". */
const wordStem = (w) => (w.length > 4 ? w.replace(/ves$/, 'f').replace(/(?<=[^s])s$/, '') : w);
/** A question asking for a list of things (names of, list, all the twenty …): its answer is rows of a list or table. */
export const ASKS_FOR_LIST = /\b(names|list|all (?:the|of)|every|each of|who (?:are|were) the|what are the|which are the|(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|\d{1,3})\s+\p{L}+s)\b/iu;
// A row: a bullet, a numbered line, or a table row (cells between bars, as wikiText and Markdown tables give them).
const isRow = (b) => /^\s*(?:[-*•|]|\d{1,3}[.)]\s)/.test(b) || /^[^\n|]{1,40}(?:\s\|\s[^\n|]+){2,}\s*\|?$/.test(b);
const capitalisedRuns = (b) => (b.match(/(?<![\p{L}'’])\p{Lu}[\p{Ll}'’]+(?:[ \-]\p{Lu}[\p{L}'’]+)*/gu) ?? []).length;
export function relevantPassages(markdown, query, max = PER_SOURCE_CHARS) {
  const listing = ASKS_FOR_LIST.test(query);
  // A list's rows are long and many: more room for them, and a row's own words seldom repeat the question's.
  if (listing) max = Math.max(max, LIST_CHARS);
  const cut = listing ? 1500 : 700;
  const words = new Set(tokens(query).filter((w) => !GENERIC.has(w) && !GENERIC.has(wordStem(w))).flatMap((w) => [w, ...(SYNONYMS[w] ?? [])]).map(wordStem));
  const blocks = String(markdown ?? '')
    .split(/\n\s*\n|\n(?=\s*[-*|#•]|\s*\d{1,3}[.)]\s)/)
    .map(readable)
    .filter((b) => b.length >= (isRow(b) || /^#|:\s*$/.test(b) ? 12 : 30) && !/^(cookie|subscribe|sign in|log in|share|advertisement)/i.test(b) && mostlyWords(b) && !/^\|?[\s|:-]+\|?$/.test(b));
  // A question word in most of the page ("warhammer" on a Warhammer page) says what the page is about, not where the
  // answer is: it doesn't count.
  const bags = blocks.map((b) => new Set(tokens(b).map(wordStem)));
  // The question's own subject stays when it's the only word left ("primarch" on the Primarch page).
  if (blocks.length >= 8) {
    const spread = [...words].map((w) => [w, bags.filter((x) => x.has(w)).length]).sort((a, b) => b[1] - a[1]);
    // (A number left over, "20" in "20 Primarchs", is a count, not a subject: it doesn't keep the subject out.)
    const present = (x) => !/^\d+$/.test(x) && bags.filter((b) => b.has(x)).length >= 2;
    for (const [w, n] of spread) if (n > blocks.length / 2 && [...words].some((x) => x !== w && present(x))) words.delete(w);
  }
  const hitsOf = (b, i) => [...bags[i]].filter((w) => words.has(w)).length;
  const own = blocks.map((b, i) => hitsOf(b, i));
  // Rows of a list or table under a matching heading, caption or row carry its match (the run of rows goes on until
  // a block that isn't a row); likewise a row of figures right under a matching block (an infobox under its caption).
  let carry = false;
  // For a list question, the page's lists are kept whole and first: runs of five or more short rows that each name two
  // or more things (a Primarch and his Legion), under a heading or row that matches the question. Other rows (long
  // notes, a reading list) and prose come after them, as room allows.
  const best = new Set();
  if (listing) {
    for (let i = 0; i < blocks.length; i++) {
      if (!isRow(blocks[i])) continue;
      let j = i;
      while (j < blocks.length && isRow(blocks[j])) j++;
      const run = [];
      for (let k = i; k < j; k++) if (blocks[k].length <= 300 && capitalisedRuns(blocks[k]) >= 2) run.push(k);
      const headed = (i > 0 && own[i - 1] > 0) || own[i] > 0;
      if (run.length >= 5 && headed) for (const k of run) best.add(k);
      i = j - 1;
    }
  }
  const scored = blocks.map((b, i) => {
    const row = isRow(b);
    let hits = own[i];
    if (!hits && row && carry) hits = 1;
    // A block right after a matching one that announces a list ("The following is a definitive list of the
    // primarchs…", "The Primarchs:") is that list, however it's laid out (a gallery of names, lines without bullets).
    if (!hits && i > 0 && own[i - 1] > 0 && /(?:\bfollowing\b|\blist of\b|\bbelow\b|:\s*$)/i.test(blocks[i - 1])) hits = 1;
    carry = row ? carry || own[i] > 0 : own[i] > 0;
    const names = listing ? Math.min(3, Math.floor(capitalisedRuns(b) / 2)) : 0;
    // For a list question, a list's rows come first: prose that mentions the subject would otherwise fill the room
    // before them (the Fandom Primarch page: thirty paragraphs about primarchs, then the table of them).
    if (best.has(i) && !hits) hits = 1;
    // A list's rows go first, shortest first: a short table (name, Legion) whole before a long one's rows with notes.
    const score = best.has(i) ? 100 - b.length / 100
      : hits * 3 + names + (listing && row ? 6 : 0) + Math.min(3, (b.match(/\b\d[\d,.]*\b/g) ?? []).length * 0.5) - (b.length > 900 ? 1 : 0);
    return { b: b.length > cut ? `${b.slice(0, cut)}…` : b, i, score, hits };
  }).filter((x) => x.hits > 0);
  // A list's rows stay in page order, as many as fit; other blocks best-first.
  scored.sort((a, b) => b.score - a.score || a.i - b.i);
  const keep = [];
  let used = 0;
  for (const x of scored) {
    if (used + x.b.length > max && keep.length) continue;
    keep.push(x); used += x.b.length;
    if (used >= max) break;
  }
  return keep.sort((a, b) => a.i - b.i).map((x) => x.b);
}

/** A block of a page as plain reading text: no HTML (some pages come back with raw tables), images, link targets,
 * citation markers ("[1]", "[note 2]") or Markdown emphasis. */
export function readable(block) {
  return String(block ?? '')
    .replace(/<(script|style)[^>]*>[^]*?<\/\1>/gi, ' ')
    .replace(/<\/(td|th)>/gi, ' | ').replace(/<br\s*\/?>|<\/(p|div|tr|li|caption)>/gi, '\n').replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&[a-z]+;/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[\\?\[(?:note )?[\w ]{1,12}\\?\]\]\([^)]*\)/g, '') // [\[1\]](…) and [\[note 2\]](…)
    .replace(/\[(?:\d{1,3}|note \d{1,3}|citation needed)\]/gi, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|(?<!\w)_(?=\S)|(?<=\S)_(?!\w)/g, '')
    .replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{2,}/g, '\n').trim();
}
/** Whether a block is reading text rather than leftover markup or a list of links: most of it is letters and spaces. */
const mostlyWords = (b) => (b.match(/[\p{L}\p{N} ,.;:'"()%\-|–—’]/gu) ?? []).length / b.length > 0.8; // table rows' bars count

/** Whether the passages give figures by year (for "how many … since 1982", "per year", a graph of a series). */
export const hasYearlyFigures = (texts) => (texts.join('\n').match(/\b(?:1[89]\d\d|20\d\d)\b[^\n.;]{0,60}?\b(?!(?:1[89]|20)\d\d\b)\d[\d,]*\b/g) ?? []).length >= 3;
const ASKS_FOR_FIGURES = /\b(how many|number of|statistics?|stats|per year|each year|by year|since (1[89]|20)\d\d|graph|chart|data|figures|trend)\b/i;

/** web_fetch's answer for several URLs ("## url" then the page) → Map url → page text (pages that failed are left out). */
export function splitPages(text, urls) {
  const pages = new Map();
  const s = String(text ?? '');
  urls.forEach((u, i) => {
    const head = `## ${u}\n`, at = s.indexOf(head);
    if (at < 0) return;
    const next = urls.slice(i + 1).map((v) => s.indexOf(`## ${v}\n`, at + head.length)).filter((x) => x > at);
    const body = s.slice(at + head.length, next.length ? Math.min(...next) : undefined).trim();
    if (body && !/^(Error|Blocked for safety|Failed to fetch)/i.test(body)) pages.set(u, body);
  });
  return pages;
}

// CLU: what the model is told when a search finds nothing at all.
export const NOTHING_FOUND = 'Note from CLU: this search found nothing this time (the search engines may be slow, limited or unreachable from here). '
  + 'That is not evidence the information doesn\'t exist: never say nothing is online about it. Try once more with fewer, plainer words; '
  + 'if that finds nothing too, say the web search didn\'t work right now, and answer from what you know only if you say plainly it is unchecked.';
export const HOW_TO_USE = 'How to answer from this: use the excerpts (not the snippets), and name the site each fact comes from. '
  + 'Prefer the higher-ranked sources. If sources disagree, say so and give each. Say when something is speculation, rumour, '
  + 'fan theory or non-canon rather than official. If the excerpts don\'t state something, say you couldn\'t confirm it: never fill a gap '
  + 'with a guess or a made-up number. web_fetch (with offset) reads more of a page if you need it.';

/** The final text the model gets. */
export function researchText(query, ranked, read, engineFooter = '', { figures = null } = {}) {
  let out = `Web search results for: "${query}" (best sources first)\n\n`;
  ranked.forEach((r, i) => {
    out += `${i + 1}. [${r.title}](${r.url}) (${TIER_WORDS[r.tier]})\n`;
    if (r.snippet) out += `   ${r.snippet}\n`;
  });
  if (engineFooter) out += `${engineFooter}\n`;
  if (read.length) {
    out += '\nRead from the top sources:\n';
    for (const r of read) {
      out += `\n[${hostOf(r.url)}: ${TIER_WORDS[r.tier]}] ${r.title}\n${r.url}\n`;
      out += r.passages.length ? r.passages.map((p) => `> ${p.replace(/\n/g, '\n> ')}`).join('\n') : '(nothing on this page matched the question)';
      out += '\n';
    }
  } else {
    // CLU: the pages were slow or refused, not missing: a snippet that plainly states the fact is enough, named as such.
    out += '\n(No page could be read in time, so only the snippets above are known. If a snippet plainly states what was asked, answer from it and name its site; otherwise read the top page with web_fetch. Pages not read in time doesn\'t mean the information isn\'t online: never say it isn\'t.)\n';
  }
  // A question for counts or yearly figures that the pages read don't give: said outright, so none are made up.
  if (figures === false) out += '\nNone of the pages read gives figures by year for this. Say that, name what was searched, and don\'t estimate or fill in numbers.\n';
  return `${out}\n${HOW_TO_USE}`;
}

// Reference wikis searched directly (their own MediaWiki search API: free, no key) when the search engines return
// nothing (they often refuse requests from servers, and sometimes from home connections too) or nothing better than
// community pages. Wikipedia always; a specialist wiki when the question is in its field.
export const WIKIS = [
  { name: 'Wikipedia', api: 'https://en.wikipedia.org/w/api.php', page: 'https://en.wikipedia.org/wiki/', topic: null },
  { name: 'Lexicanum', api: ['https://wh40k.lexicanum.com/mediawiki/api.php', 'https://wh40k.lexicanum.com/w/api.php'], page: 'https://wh40k.lexicanum.com/wiki/', topic: /warhammer|40k|40,000|primarch|horus heresy|space marine|adeptus|imperium of man|black library|astartes|chaos god/i, franchise: /\b(?:warhammer|wh40k|40k|40,?000)\b/gi },
  // Lexicanum sits behind a browser check (HTTP 403 "Just a moment…" to automated requests, measured from GitHub's
  // runners); the Warhammer 40k Fandom wiki's API answers them.
  { name: 'Warhammer 40k Wiki', api: 'https://warhammer40k.fandom.com/api.php', page: 'https://warhammer40k.fandom.com/wiki/', topic: /warhammer|40k|40,000|primarch|horus heresy|space marine|adeptus|imperium of man|black library|astartes|chaos god/i, franchise: /\b(?:warhammer|wh40k|40k|40,?000)\b/gi },
];
const UA = 'CLU2-desktop-research/1.0 (open-source desktop assistant)';
const stripTags = (h) => String(h ?? '').replace(/<[^>]*>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#0?39;/g, "'").replace(/&[a-z]+;/g, ' ').replace(/\s+/g, ' ').trim();

/** A question's key words for a wiki's search: its longest few content words ("primarchs warhammer"), or ''. */
export const keyTerms = (query, n = 3) => {
  const words = [...new Set(tokens(query))].filter((w) => !/^\d+$/.test(w) && !GENERIC.has(w));
  return words.sort((a, b) => b.length - a.length).slice(0, n).join(' ');
};

/** Results from the reference wikis for this question: [{ title, url, snippet, rank }]. Failures give none. */
export async function wikiSearch(query, { signal, fetchImpl = fetch, perWiki = 4, guard = async () => null } = {}) {
  const wikis = WIKIS.filter((w) => !w.topic || w.topic.test(query));
  // MediaWiki search wants every word to match: a long question finds nothing, so it's tried again with its key words.
  const lists = await Promise.all(wikis.map(async (w) => {
    // A wiki about one franchise: its name says nothing there ("warhammer" is on every page), so it's left out of the
    // key words ("primarchs legions", not "primarchs warhammer legions").
    const key = keyTerms(w.franchise ? query.replace(w.franchise, ' ') : query);
    // The full question, then its key words; each on the wiki's API (Lexicanum's has two possible addresses).
    // CLU round 4: and its two longest words, when three still found nothing ("bones adult human" → "bones adult").
    const key2 = keyTerms(w.franchise ? query.replace(w.franchise, ' ') : query, 2);
    const tries = [query, ...(key && key !== query ? [key] : []), ...(key2 && key2 !== key && key2 !== query ? [key2] : [])];
    for (const [api, q] of [].concat(w.api).flatMap((a) => tries.map((x) => [a, x]))) {
      const url = `${api}?action=query&list=search&format=json&srlimit=${perWiki}&srsearch=${encodeURIComponent(q)}`;
      try {
        if (await guard(url)) return [];
        const res = await fetchImpl(url, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(6000)]) : AbortSignal.timeout(6000), headers: { 'user-agent': UA, accept: 'application/json' } });
        if (!res.ok) continue;
        const hits = (await res.json().catch(() => null))?.query?.search ?? [];
        if (hits.length) return hits.map((h) => ({ title: `${h.title} - ${w.name}`, url: `${w.page}${encodeURIComponent(String(h.title).replace(/ /g, '_'))}`, snippet: stripTags(h.snippet) }));
      } catch { /* the next address or query */ }
    }
    return [];
  }));
  return lists.flat().map((r, i) => ({ ...r, rank: 100 + i }));
}

// CLU: SearXNG (AGPL-3.0), when the user runs one (a separate local service, e.g. its Docker image: CLU only calls
// its JSON API, and none of its code is in CLU): its results join the search engines' before ranking, as one more
// engine that queries many. Settings: searxngUrl (e.g. http://127.0.0.1:8888), or CLU_SEARXNG_URL. → results or [].
export async function searxngSearch(query, { base, signal, fetchImpl = fetch, guard = async () => null, limit = 10 } = {}) {
  if (!base) return [];
  const url = `${String(base).replace(/\/+$/, '')}/search?format=json&q=${encodeURIComponent(query)}`;
  try {
    if (await guard(url)) return [];
    const res = await fetchImpl(url, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000), headers: { accept: 'application/json', 'user-agent': UA } });
    if (!res.ok) return [];
    const j = await res.json().catch(() => null);
    return (j?.results ?? []).filter((r) => /^https?:\/\//.test(r.url ?? '')).slice(0, limit).map((r, i) => ({ rank: 50 + i, title: String(r.title ?? r.url), url: r.url, snippet: String(r.content ?? '').replace(/\s+/g, ' ').trim().slice(0, 300), ...(r.publishedDate ? { date: r.publishedDate } : {}), engine: 'SearXNG' }));
  } catch { return []; }
}

// CLU 2: Wikimedia's servers refuse quick, browser-looking page requests from automated clients (HTTP 429, "please
// respect our robot policy", Retry-After 10: measured from GitHub's runners). Their policy asks for an identifying
// User-Agent and one request at a time, so their pages are read through MediaWiki's own API that way, not web_fetch.
const WIKIMEDIA = /(^|\.)(wikipedia|wiktionary|wikivoyage|wikibooks|wikisource|wikiquote|wikinews|wikiversity)\.org$/i;
/** A Wikimedia article's API address and title, or null for any other page. */
export function wikimediaPage(url) {
  try {
    const u = new URL(url);
    // A specialist wiki searched directly (WIKIS): its pages are read through its own API too (Fandom's answers it).
    const own = WIKIS.find((w) => w.name !== 'Wikipedia' && url.startsWith(w.page));
    if (own) { const title = decodeURIComponent(u.pathname.replace(/^\/wiki\//, '')).replace(/_/g, ' '); return title ? { api: [].concat(own.api)[0], title } : null; }
    if (!WIKIMEDIA.test(u.hostname) || !u.pathname.startsWith('/wiki/')) return null;
    const host = u.hostname.replace(/\.m\./, '.');
    const title = decodeURIComponent(u.pathname.slice(6)).replace(/_/g, ' ');
    return title ? { api: `https://${host}/w/api.php`, title } : null;
  } catch { return null; }
}
const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', ndash: '–', mdash: '—', minus: '−', thinsp: ' ' };
/** A MediaWiki page's HTML as plain text: paragraphs and headings on their own lines, table rows as "a | b | c",
 *  footnote markers, styles and edit links left out. */
export function wikiText(html) {
  return String(html ?? '')
    .replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<sup[^>]*class="[^"]*reference[^"]*"[^>]*>[\s\S]*?<\/sup>/gi, '')
    .replace(/<span[^>]*class="[^"]*mw-editsection[^"]*"[^>]*>[\s\S]*?<\/span>\s*<\/span>/gi, '')
    .replace(/<\/t[dh]>\s*/gi, ' | ').replace(/<\/tr>/gi, '\n').replace(/<(br|\/p|\/li|\/h[1-6]|\/div|\/caption|\/dd|\/dt)[^>]*>/gi, '\n')
    .replace(/<h([1-6])[^>]*>/gi, (m, n) => `\n${'#'.repeat(Number(n))} `)
    .replace(/<li[^>]*>/gi, '- ').replace(/<[^>]+>/g, '')
    .replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITY[n.toLowerCase()] ?? ' ')
    .replace(/[ \t]*\|[ \t]*\n/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n[ \t]+/g, '\n')
    // A cell whose content ends a line (a paragraph inside it) left the row's next cell on a line of its own
    // ("VIth\n| Leman Russ\n| Space Wolves"): one row, one line ("VIth | Leman Russ | Space Wolves").
    .replace(/\n+\|[ \t]*/g, ' | ')
    .replace(/\n{3,}/g, '\n\n').trim();
}
let wikiLine = Promise.resolve(); // one Wikimedia request at a time
/** A Wikimedia article through the API (identifying User-Agent, one request at a time, Retry-After honoured once
 *  when it fits in the time left). Returns the text, or null. */
export async function readWikimedia(url, { signal, ms = 8000, fetchImpl = fetch, guard = async () => null, wait = (t) => new Promise((r) => setTimeout(r, t)) } = {}) {
  const w = wikimediaPage(url);
  if (!w) return null;
  const api = `${w.api}?action=parse&format=json&formatversion=2&redirects=1&disableeditsection=1&prop=text&page=${encodeURIComponent(w.title)}`;
  if (await guard(api)) return null;
  const end = Date.now() + ms;
  const go = async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const left = end - Date.now();
      if (left <= 0) return null;
      const res = await fetchImpl(api, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(left)]) : AbortSignal.timeout(left), headers: { 'user-agent': UA, accept: 'application/json' } }).catch(() => null);
      if (!res) return null;
      if (res.status === 429 && attempt === 0) {
        const after = Math.min(Number(res.headers.get('retry-after')) || 5, 5) * 1000;
        if (after < end - Date.now()) { await wait(after); continue; }
        return null;
      }
      if (!res.ok) return null;
      const html = (await res.json().catch(() => null))?.parse?.text;
      const text = typeof html === 'string' ? wikiText(html) : '';
      return text ? `# ${w.title}\n\n${text}`.slice(0, PAGE_CHARS) : null;
    }
    return null;
  };
  const mine = wikiLine.then(go, go);
  wikiLine = mine.catch(() => null);
  return mine.catch(() => null);
}

/** The web_fetch the model calls, with Wikimedia pages read through their API (readWikimedia) like research's own
 *  reads; offset and max_length page through the text as web_fetch does. Any other page, or an API failure, goes
 *  to the original tool unchanged. */
export function withWikimediaFetch(fetchTool, { guard, fetchImpl, ms = 15_000 } = {}) {
  return {
    ...fetchTool,
    async execute(args, context) {
      const url = typeof args?.url === 'string' ? args.url : null;
      if (url && wikimediaPage(url) && args?.follow === undefined) {
        const text = await readWikimedia(url, { signal: context?.signal, ms, ...(guard ? { guard } : {}), ...(fetchImpl ? { fetchImpl } : {}) });
        if (text) {
          const from = Math.max(0, Number(args.offset) || 0), len = Math.min(Number(args.max_length) || 10_000, 20_000);
          const part = text.slice(from, from + len);
          return from + len < text.length ? `${part}\n\n[${text.length - from - len} more characters: web_fetch with offset ${from + len}]` : part;
        }
      }
      return fetchTool.execute(args, context);
    },
  };
}

/** web_search, ranked and read. `searchTool` and `fetchTool`: GG Coder's tools (fetchTool keeps its safety checks). */
/** One page as Markdown, or null if it failed or took longer than `ms`. Wikimedia pages go through their API. */
export async function readPage(fetchTool, url, context, ms, { guard, fetchImpl, wikiApi = false, render = null } = {}) {
  if (wikiApi && wikimediaPage(url)) {
    const text = await readWikimedia(url, { signal: context?.signal, ms, ...(guard ? { guard } : {}), ...(fetchImpl ? { fetchImpl } : {}) });
    if (text) return text;
  }
  const signal = AbortSignal.any([context.signal, AbortSignal.timeout(ms)].filter(Boolean));
  const got = await Promise.race([
    Promise.resolve(fetchTool.execute({ url, format: 'markdown', max_length: PAGE_CHARS }, { ...context, signal })).catch(() => null),
    new Promise((res) => setTimeout(() => res(null), ms + 300)),
  ]);
  const text = typeof got === 'string' ? got : got?.content;
  const blocked = text && /^Blocked for safety/i.test(text.trim());
  const plain = !text || /^(Error|Blocked for safety|Failed to fetch)/i.test(text.trim()) ? null : text.replace(/^## \S+\n/, '');
  // CLU: almost no text over HTTP (a page its scripts build, or a failed fetch that isn't a safety block): the
  // computer's browser renders it (render.mjs), within what's left of the page's time.
  if (render && !blocked && (!plain || needsRender(plain))) {
    const r = await render(url, { ms: Math.max(4000, ms), signal: context?.signal }).catch(() => null);
    if (r && (!plain || r.length > plain.length * 1.5)) return r;
  }
  // A single-page fetch can come back as "## url" then the page, like a multi-page one.
  return plain;
}

// wikiApi: read Wikimedia pages through their API (the app and the probe turn it on; tests stay offline without it).
// CLU round 4: onTiming({ searchMs, wikiMs, readMs, extractMs, buildMs, pages, read, chars }) after each research: where
// its time went (the engines, the wikis' search, fetching pages, picking passages, building the text for the model).
export function withResearch(searchTool, fetchTool, { render = null, canon = () => ({}), budgetMs = READ_BUDGET_MS, pageMs = PAGE_MS, pages = READ_PAGES, wikis = wikiSearch, guard, wikiApi = false, onTiming = null, searxng = () => null, searxngFetch = fetch } = {}) {
  return {
    ...searchTool,
    description: `${searchTool.description} Results come ranked (official and reference sources first) with excerpts read from the top pages.`,
    async execute(args, context) {
      const query = String(args?.query ?? '');
      // A wider pool to rank from; the model's own max_results still caps what's shown.
      const shown = Math.min(args?.max_results ?? 6, 10);
      const T = { searchMs: 0, wikiMs: 0, readMs: 0, extractMs: 0, buildMs: 0 }; let t = Date.now();
      // The search engines and, when there is one, SearXNG, side by side.
      const sx = searxng?.();
      const [raw, sxResults] = await Promise.all([searchTool.execute({ ...args, max_results: Math.max(shown, 8) }, context), sx ? searxngSearch(query, { base: sx, signal: context?.signal, fetchImpl: searxngFetch }) : [] /* the user's own configured service: not the public-web guard */]);
      T.searchMs = Date.now() - t;
      const text = typeof raw === 'string' ? raw : raw?.content;
      let results = parseResults(text);
      // Whether the reference wikis are wanted is judged on the engines' own results: SearXNG adds to a search, it doesn't
      // stand in for the fallback (on the live web its results kept the wikis out and a Warhammer query lost 12 of 18 names).
      const engineOnly = results;
      if (sxResults.length) { const seen = new Set(results.map((r) => r.url.replace(/\/$/, ''))); results = [...results, ...sxResults.filter((r) => !seen.has(r.url.replace(/\/$/, '')))]; }
      // A side search's own answer (Claude Code's) is already researched: as it was.
      if (!results.length && raw && typeof raw === 'object' && !/^No search results/.test(String(text))) return raw;
      let footer = /\n\(\d+ results? from [^\n]*\)\s*$/.exec(text)?.[0]?.trim() ?? '';
      if (sxResults.length) footer = `${footer ? `${footer} ` : ''}(and ${sxResults.length} from SearXNG)`;
      // Nothing from the engines, or nothing better than community pages: the reference wikis too.
      if (!engineOnly.length || Math.min(...engineOnly.map((r) => tierOf(r.url))) > 2) {
        t = Date.now();
        const extra = await wikis(query, { signal: context?.signal, ...(guard ? { guard } : {}) });
        T.wikiMs = Date.now() - t;
        if (extra.length) { results = [...results, ...extra]; footer = `${footer ? `${footer} ` : ''}(and ${extra.length} from reference wikis' own search)`.trim(); }
      }
      // CLU: nothing from the engines nor the wikis. Said as what it is, a search that didn't work this time, so the
      // model doesn't tell them the information isn't online (it said that for Mount Everest's height).
      if (!results.length) return `${typeof raw === 'string' ? raw : String(text ?? 'No search results.')}\n\n${NOTHING_FOUND}`;
      const ranked = rankResults(results, query).slice(0, shown);
      const targets = pagesToRead(ranked, pages);
      let read = [];
      if (targets.length && fetchTool) {
        // Each page on its own, side by side, with its own time limit: one slow page no longer loses the others.
        const all = AbortSignal.timeout(budgetMs);
        t = Date.now(); const t0Read = t;
        const got = await Promise.all(targets.map((r) => readPage(fetchTool, r.url, { ...context, signal: context?.signal ? AbortSignal.any([context.signal, all]) : all }, pageMs, { ...(guard ? { guard } : {}), wikiApi, render })));
        T.readMs = Date.now() - t;
        context?.signal?.throwIfAborted?.();
        t = Date.now();
        read = targets.map((r, i) => ({ ...r, ok: got[i] != null, passages: got[i] != null ? relevantPassages(got[i], query) : [] })).filter((r) => r.ok);
        T.extractMs = Date.now() - t;
        // Fewer than two pages read (refused, timed out) and time left: the next best pages, from sites not yet tried. On
        // the live web a government page timed out and two Britannica pages were refused, and "capital of Australia" was
        // answered from the one page left, about capital punishment, with "Australia - Wikipedia" unread.
        const left = budgetMs - (Date.now() - t0Read);
        if (read.length < 2 && left > 2500 && !context?.signal?.aborted) {
          // Not a page already tried, nor a site that failed (refused or timed out); a site that worked may give another page
          // (on the live web the right page was a second Wikipedia article, and skipping every tried site lost it).
          const triedUrls = new Set(targets.map((r) => r.url)), okUrls = new Set(read.map((r) => r.url));
          const failedHosts = new Set(targets.filter((r) => !okUrls.has(r.url)).map((r) => hostOf(r.url)));
          const more = pagesToRead(ranked.filter((r) => !triedUrls.has(r.url) && !failedHosts.has(hostOf(r.url))), pages - read.length);
          if (more.length) {
            const all2 = AbortSignal.timeout(left);
            const got2 = await Promise.all(more.map((r) => readPage(fetchTool, r.url, { ...context, signal: context?.signal ? AbortSignal.any([context.signal, all2]) : all2 }, Math.min(pageMs, left), { ...(guard ? { guard } : {}), wikiApi, render })));
            read = read.concat(more.map((r, i) => ({ ...r, ok: got2[i] != null, passages: got2[i] != null ? relevantPassages(got2[i], query) : [] })).filter((r) => r.ok));
            T.secondWave = more.length;
            targets.push(...more);
          }
        }
      }
      t = Date.now();
      const figures = ASKS_FOR_FIGURES.test(query) ? hasYearlyFigures(read.flatMap((r) => r.passages)) : null;
      let out = researchText(query, ranked, read, footer, { figures });
      // CLU: a question about a fictional universe: each source's authority (sourceclass.mjs) and the canon rules, in
      // the user's chosen continuity, so canon, other continuities, fanon and speculation are kept apart.
      const universe = universeOf(query);
      if (universe) {
        const lines = ranked.slice(0, 8).map((r) => { const c = classify(r.url, { universe, reliabilityTier: r.tier }); return `- ${hostOf(r.url)}: ${c.label} (${c.why})`; });
        const block = `Source authority (${universe}):\n${lines.join('\n')}\n\n${canonNote(universe, canon()?.[universe])}`;
        // Before the closing instructions, which stay last.
        out = out.endsWith(HOW_TO_USE) ? `${out.slice(0, -HOW_TO_USE.length).trimEnd()}\n\n${block}\n\n${HOW_TO_USE}` : `${out}\n\n${block}`;
      }
      T.buildMs = Date.now() - t;
      try { onTiming?.({ ...T, pages: targets.length, read: read.length, chars: String(out).length }); } catch {}
      return out;
    },
  };
}
