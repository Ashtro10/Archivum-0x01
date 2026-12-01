// CLU 2: web research. web_search (GG Coder's) returns titles and snippets in the search engine's order, and models
// often answered from the snippets alone, or from whichever site ranked first. This wraps it:
//   search → rank (official and reference sources first, spam last) → read the top pages (web_fetch, with its safety
//   checks) → keep the passages that answer the query → hand them to the model with their sources and how to use them.
// It's bounded: at most READ_PAGES pages, read together, within READ_BUDGET_MS; a page that's slow or fails is skipped.
// A side search (Claude Code's, on a Claude sign-in) already reads pages itself, so its answer passes through untouched.

export const READ_PAGES = 3;
export const READ_BUDGET_MS = 12_000;
const PER_SOURCE_CHARS = 1400;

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

/** Results best-first: by tier, then the engine's order. Same page (or site, past two) only once. */
export function rankResults(results) {
  const perSite = new Map(), seen = new Set();
  return results
    .map((r) => ({ ...r, tier: tierOf(r.url) }))
    .sort((a, b) => a.tier - b.tier || a.rank - b.rank)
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
    const h = hostOf(r.url);
    if (sites.has(h)) continue;
    sites.add(h); out.push(r);
  }
  return out;
}

/** The parts of a page (Markdown) that answer the query: paragraphs and table rows scored by the query's words they
 * share, numbers and dates counting a little, best first, back in page order, up to `max` characters. */
export function relevantPassages(markdown, query, max = PER_SOURCE_CHARS) {
  const words = new Set(tokens(query));
  const blocks = String(markdown ?? '')
    .split(/\n\s*\n|\n(?=\s*[-*|#])/)
    .map((b) => b.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[ \t]+/g, ' ').trim())
    .filter((b) => b.length >= 30 && !/^(cookie|subscribe|sign in|log in|share|advertisement)/i.test(b));
  const scored = blocks.map((b, i) => {
    const t = tokens(b), hits = new Set(t.filter((w) => words.has(w)));
    const score = hits.size * 3 + Math.min(3, (b.match(/\b\d[\d,.]*\b/g) ?? []).length * 0.5) - (b.length > 900 ? 1 : 0);
    return { b: b.length > 700 ? `${b.slice(0, 700)}…` : b, i, score, hits: hits.size };
  }).filter((x) => x.hits > 0);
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

export const HOW_TO_USE = 'How to answer from this: use the excerpts (not the snippets), and name the site each fact comes from. '
  + 'Prefer the higher-ranked sources. If sources disagree, say so and give each. Say when something is speculation, rumour, '
  + 'fan theory or non-canon rather than official. If the excerpts don\'t state something, say you couldn\'t confirm it: never fill a gap '
  + 'with a guess or a made-up number. web_fetch (with offset) reads more of a page if you need it.';

/** The final text the model gets. */
export function researchText(query, ranked, read, engineFooter = '') {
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
    out += '\n(No page could be read in time: only the snippets above are known. Read a page with web_fetch before stating facts from it.)\n';
  }
  return `${out}\n${HOW_TO_USE}`;
}

// Reference wikis searched directly (their own MediaWiki search API: free, no key) when the search engines return
// nothing (they often refuse requests from servers, and sometimes from home connections too) or nothing better than
// community pages. Wikipedia always; a specialist wiki when the question is in its field.
export const WIKIS = [
  { name: 'Wikipedia', api: 'https://en.wikipedia.org/w/api.php', page: 'https://en.wikipedia.org/wiki/', topic: null },
  { name: 'Lexicanum', api: 'https://wh40k.lexicanum.com/mediawiki/api.php', page: 'https://wh40k.lexicanum.com/wiki/', topic: /warhammer|40k|40,000|primarch|horus heresy|space marine|adeptus|imperium of man|black library|astartes|chaos god/i },
];
const UA = 'CLU2-desktop-research/1.0 (open-source desktop assistant)';
const stripTags = (h) => String(h ?? '').replace(/<[^>]*>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#0?39;/g, "'").replace(/&[a-z]+;/g, ' ').replace(/\s+/g, ' ').trim();

/** A question's key words for a wiki's search: its longest few content words ("primarchs warhammer"), or ''. */
export const keyTerms = (query, n = 3) => {
  const words = [...new Set(tokens(query))].filter((w) => !/^\d+$/.test(w) && !['list', 'twenty', 'known', 'name', 'find', 'data', 'since'].includes(w));
  return words.sort((a, b) => b.length - a.length).slice(0, n).join(' ');
};

/** Results from the reference wikis for this question: [{ title, url, snippet, rank }]. Failures give none. */
export async function wikiSearch(query, { signal, fetchImpl = fetch, perWiki = 4, guard = async () => null } = {}) {
  const wikis = WIKIS.filter((w) => !w.topic || w.topic.test(query));
  // MediaWiki search wants every word to match: a long question finds nothing, so it's tried again with its key words.
  const key = keyTerms(query);
  const lists = await Promise.all(wikis.map(async (w) => {
    for (const q of key && key !== query ? [query, key] : [query]) {
      const url = `${w.api}?action=query&list=search&format=json&srlimit=${perWiki}&srsearch=${encodeURIComponent(q)}`;
      try {
        if (await guard(url)) return [];
        const res = await fetchImpl(url, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(6000)]) : AbortSignal.timeout(6000), headers: { 'user-agent': UA, accept: 'application/json' } });
        if (!res.ok) return [];
        const hits = (await res.json())?.query?.search ?? [];
        if (hits.length) return hits.map((h) => ({ title: `${h.title} - ${w.name}`, url: `${w.page}${encodeURIComponent(String(h.title).replace(/ /g, '_'))}`, snippet: stripTags(h.snippet) }));
      } catch { return []; }
    }
    return [];
  }));
  return lists.flat().map((r, i) => ({ ...r, rank: 100 + i }));
}

/** web_search, ranked and read. `searchTool` and `fetchTool`: GG Coder's tools (fetchTool keeps its safety checks). */
export function withResearch(searchTool, fetchTool, { budgetMs = READ_BUDGET_MS, pages = READ_PAGES, wikis = wikiSearch, guard } = {}) {
  return {
    ...searchTool,
    description: `${searchTool.description} Results come ranked (official and reference sources first) with excerpts read from the top pages.`,
    async execute(args, context) {
      const query = String(args?.query ?? '');
      // A wider pool to rank from; the model's own max_results still caps what's shown.
      const shown = Math.min(args?.max_results ?? 6, 10);
      const raw = await searchTool.execute({ ...args, max_results: Math.max(shown, 8) }, context);
      const text = typeof raw === 'string' ? raw : raw?.content;
      let results = parseResults(text);
      // A side search's own answer (Claude Code's) is already researched: as it was.
      if (!results.length && raw && typeof raw === 'object' && !/^No search results/.test(String(text))) return raw;
      let footer = /\n\(\d+ results? from [^\n]*\)\s*$/.exec(text)?.[0]?.trim() ?? '';
      // Nothing from the engines, or nothing better than community pages: the reference wikis too.
      if (!results.length || Math.min(...results.map((r) => tierOf(r.url))) > 2) {
        const extra = await wikis(query, { signal: context?.signal, ...(guard ? { guard } : {}) });
        if (extra.length) { results = [...results, ...extra]; footer = `${footer ? `${footer} ` : ''}(and ${extra.length} from reference wikis' own search)`.trim(); }
      }
      if (!results.length) return raw;
      const ranked = rankResults(results).slice(0, shown);
      const targets = pagesToRead(ranked, pages);
      let read = [];
      if (targets.length && fetchTool) {
        const budget = AbortSignal.timeout(budgetMs);
        const signal = context?.signal ? AbortSignal.any([context.signal, budget]) : budget;
        const urls = targets.map((r) => r.url);
        const got = await Promise.race([
          Promise.resolve(fetchTool.execute({ urls, format: 'markdown', max_length: 40_000 }, { ...context, signal })).catch(() => ''),
          new Promise((res) => setTimeout(() => res(''), budgetMs + 500)),
        ]);
        context?.signal?.throwIfAborted?.();
        const pagesRead = splitPages(typeof got === 'string' ? got : got?.content, urls);
        read = targets.filter((r) => pagesRead.has(r.url)).map((r) => ({ ...r, passages: relevantPassages(pagesRead.get(r.url), query) }));
      }
      return researchText(query, ranked, read, footer);
    },
  };
}
