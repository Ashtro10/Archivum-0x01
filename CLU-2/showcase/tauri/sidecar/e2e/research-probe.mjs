// CLU 2: the research pipeline on the live web, without a model: for each test question, which sources web_search
// ranks first, which pages it reads, and whether the facts the answer needs are in what the model would be given.
// node e2e/research-probe.mjs --out research.json
import { writeFileSync } from 'node:fs';
import { createWebFetchTool, createWebSearchTool } from '@kenkaiiii/ggcoder/web';
import { guardFetch } from '../tools.mjs';
import { WIKIS, readPage, relevantPassages, wikimediaPage, withResearch } from '../research.mjs';
import { checkEvidence, insufficient, redactedEntries } from '../evidence.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const PRIMARCHS = ['Lion', 'Fulgrim', 'Perturabo', 'Jaghatai', 'Leman Russ', 'Rogal Dorn', 'Konrad Curze', 'Sanguinius', 'Ferrus Manus',
  'Angron', 'Roboute Guilliman', 'Mortarion', 'Magnus', 'Horus', 'Lorgar', 'Vulkan', 'Corvus Corax', 'Alpharius'];
const LIST_ANSWER = ["Lion El'Jonson – Dark Angels", "Fulgrim – Emperor's Children", 'Perturabo – Iron Warriors', 'Jaghatai Khan – White Scars', 'Leman Russ – Space Wolves', 'Rogal Dorn – Imperial Fists',
  'Konrad Curze – Night Lords', 'Sanguinius – Blood Angels', 'Ferrus Manus – Iron Hands', 'Angron – World Eaters', 'Roboute Guilliman – Ultramarines', 'Mortarion – Death Guard',
  'Magnus the Red – Thousand Sons', 'Horus Lupercal – Sons of Horus', 'Lorgar Aurelian – Word Bearers', 'Vulkan – Salamanders', 'Corvus Corax – Raven Guard', 'Alpharius Omegon – Alpha Legion'].map((l) => `- ${l}`).join('\n');
const QUERIES = [
  { test: 'A', query: 'Warhammer 40k twenty Primarchs list missing Primarchs II and XI', facts: (t) => ({ primarchsInExcerpts: PRIMARCHS.filter((n) => t.includes(n)).length, mentionsErased: /expunged|erased|struck from|lost|missing/i.test(t) }) },
  // The device failures: the question as asked, through the same pipeline the app's own lookup search uses.
  { test: 'W1', query: 'Who is the Primarch of the Space Wolves Legion?', facts: (t) => ({ lemanRussWithSpaceWolves: t.split('\n').some((l) => /Leman Russ/.test(l) && /Space Wolves/.test(l)), mentionsRuss: /Leman Russ/.test(t) }),
    answers: { right: 'The Primarch of the Space Wolves is Leman Russ.', lion: "The Primarch of the Space Wolves is Lion El'Jonson.", khan: 'The Primarch of the Space Wolves is Jaghatai Khan.' } },
  // A correction's claimed name, as the app looks it up: the right role shown, the CI model's false one refused.
  { test: 'W2', query: 'Jaghatai Khan', facts: (t) => ({ khanWithWhiteScars: t.split('\n').some((l) => /Jaghatai Khan/.test(l) && /White Scars/.test(l)) }),
    answers: { right: 'Jaghatai Khan is the Primarch of the White Scars, not the Space Wolves.', notPrimarch: 'Jaghatai Khan is not a Primarch; he is a character from the novels.' } },
  { test: 'W3', query: 'What are the names of 20 Primarchs from the Warhammer 40,000? What are their legions?', facts: (t) => ({ primarchsInExcerpts: PRIMARCHS.filter((n) => t.includes(n)).length, missing: PRIMARCHS.filter((n) => !t.includes(n)) }),
    answers: { right: LIST_ANSWER, swapped: LIST_ANSWER.replace('Leman Russ – Space Wolves', 'Leman Russ – White Scars').replace('Jaghatai Khan – White Scars', 'Jaghatai Khan – Space Wolves').replace('Fulgrim – Emperor\'s Children', 'Fulgrim – Iron Warriors').replace('Perturabo – Iron Warriors', 'Perturabo – Emperor\'s Children').replace('Rogal Dorn – Imperial Fists', 'Rogal Dorn – Night Lords').replace('Konrad Curze – Night Lords', 'Konrad Curze – Imperial Fists') } },
  { test: 'B', query: 'Mount Everest height metres', facts: (t) => ({ has8848_86: /8[,.\s]?848[.,]86/.test(t) }) },
  { test: 'C', query: 'Mount Everest number of summits by year Himalayan Database statistics', facts: (t) => ({ mentionsSummitCounts: /\b\d{1,2}[,.]?\d{3}\b[^.]{0,80}(summit|ascent|climb)/i.test(t) }) },
  // CLU round 3: everyday lookups (20 searches in all), each with one fact a correct page carries.
  ...[
    ['G1', 'capital of Australia', /Canberra/], ['G2', 'boiling point of water in Fahrenheit', /212/], ['G3', 'who wrote Pride and Prejudice', /Austen/],
    ['G4', 'speed of light in km per second', /299[,.\s]?792/], ['G5', 'tallest building in the world', /Burj Khalifa/], ['G6', 'chemical formula of ozone', /O3|O₃/],
    ['G7', 'population of Japan', /\b12\d(\.\d)?\s*million|\b12\d[,.]\d{3}[,.]\d{3}/], ['G8', 'when did the Berlin Wall fall', /1989/], ['G9', 'largest planet in the solar system', /Jupiter/],
    ['G10', 'how many bones in the adult human body', /\b206\b/], ['G11', 'what is the currency of Switzerland', /franc/i], ['G12', 'who painted the Mona Lisa', /Leonardo/],
    ['G13', 'deepest point in the ocean', /Mariana|Challenger Deep/],
  ].map(([test, query, re]) => ({ test, query, facts: (t) => ({ found: re.test(t) }) })),
  { test: 'D', query: 'Everest summits per year since 1982 data', facts: (t) => ({ yearsWithNumbers: (t.match(/\b(19[89]\d|20[0-2]\d)\b[^.\n]{0,40}\b\d{2,4}\b/g) ?? []).length }) },
];

const fetchTool = createWebFetchTool(undefined, { guardUrl: guardFetch });
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
/** One page requested directly, redirects not followed: what the server answered, or why the request failed. */
async function diagnose(url) {
  const t = Date.now();
  try {
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20_000), headers: { 'user-agent': BROWSER_UA, accept: 'text/markdown,text/plain;q=0.9,text/html;q=0.8,*/*;q=0.5' } });
    const body = Buffer.from(await res.arrayBuffer());
    const h = (k) => res.headers.get(k);
    return { status: res.status, statusText: res.statusText, location: h('location'), contentType: h('content-type'), contentLength: h('content-length'),
      bytes: body.length, retryAfter: h('retry-after'), server: h('server'), cache: h('x-cache'), ms: Date.now() - t, bodyStart: body.subarray(0, 200).toString('utf8') };
  } catch (e) {
    return { error: String(e?.message ?? e), cause: String(e?.cause?.code ?? e?.cause?.message ?? ''), ms: Date.now() - t };
  }
}
const raw = createWebSearchTool(undefined, async () => null);
const tool = withResearch(raw, fetchTool, { guard: guardFetch, wikiApi: true, searxng: () => process.env.CLU_SEARXNG_URL || null }); // CLU: a local SearXNG too, when CI starts one
const out = [];
for (const q of QUERIES) {
  const t0 = Date.now();
  let text = '', error = null;
  // The engine search alone first (timed), then the whole research, which reuses it from the search cache: the two
  // times are the engines' and the page reading's.
  let searchMs = null;
  try { const t1 = Date.now(); await raw.execute({ query: q.query, max_results: 6 }, { signal: AbortSignal.timeout(60_000) }); searchMs = Date.now() - t1; } catch {}
  try {
    const r = await tool.execute({ query: q.query, max_results: 6 }, { signal: AbortSignal.timeout(60_000) });
    text = typeof r === 'string' ? r : r?.content ?? '';
  } catch (e) { error = String(e?.message ?? e); }
  const excerpts = text.includes('Read from the top sources:') ? text.split('Read from the top sources:')[1] : '';
  // Where the results came from: the general search engines, or only the reference wikis' own search (the fallback).
  const engineCount = Number(/\((\d+) results? from ([^)]*)\)/.exec(text)?.[1] ?? 0), engineName = /\(\d+ results? from ([^)]*)\)/.exec(text)?.[1] ?? null;
  const wikiCount = Number(/\(and (\d+) from reference wikis/.exec(text)?.[1] ?? 0);
  const searxngCount = Number(/\(and (\d+) from SearXNG\)/.exec(text)?.[1] ?? 0); // CLU: a local SearXNG's share, when CI starts one
  const row = { test: q.test, query: q.query, seconds: Math.round((Date.now() - t0) / 100) / 10, searchSeconds: searchMs == null ? null : Math.round(searchMs / 100) / 10, error,
    source: engineCount ? (wikiCount ? 'search engine + wiki fallback' : 'search engine') : wikiCount ? 'wiki fallback only (no search engine results)' : 'nothing',
    engineResults: engineCount, engine: engineName, wikiResults: wikiCount, searxngResults: searxngCount,
    ranked: text.split('\n').filter((l) => /^\d+\. \[/.test(l)), pagesRead: (excerpts.match(/^\[[^\]]+\]/gm) ?? []),
    facts: q.facts(excerpts), excerptChars: excerpts.length,
    // The evidence rule on fixed answers against what was really retrieved: the right one shown, wrong ones refused.
    verdicts: q.answers ? Object.fromEntries(Object.entries(q.answers).map(([k, a]) => { const ev = checkEvidence({ reply: a, question: q.query, calls: [{ name: 'web_search', args: { query: q.query }, result: text }] });
      return [k, { verdict: insufficient(ev) ? 'insufficient' : 'shown', relations: ev.relations, unsupportedRelations: ev.unsupportedRelations, unsupportedNames: ev.unsupportedNames,
        contradictedRoles: ev.contradictedRoles, unsupportedRoles: ev.unsupportedRoles }]; })) : undefined,
    // Entries the pages mark redacted or unknown (the II and XI Legions), as the app finds them.
    redacted: redactedEntries(text), head: text.slice(0, 300), sample: excerpts.slice(0, 1500) };
  // How long each ranked page takes to read on its own (30 s allowed), to set the per-page limit from evidence. A page
  // that fails is diagnosed: what web_fetch itself said, then the same request made directly (status, redirect, type,
  // size, server's Retry-After, or the network error's cause), and once more after a 3 s pause.
  row.pageTimes = [];
  for (const line of row.ranked.slice(0, 4)) {
    const url = /\]\((\S+)\)/.exec(line)?.[1];
    if (!url) continue;
    const t = Date.now();
    // The app's own way of reading the page (Wikimedia through its API, other sites through web_fetch).
    const page = await readPage(fetchTool, url, { signal: AbortSignal.timeout(30_000) }, 30_000, { guard: guardFetch, wikiApi: true });
    const entry = { url, ms: Date.now() - t, chars: page?.length ?? 0, ok: page != null, via: wikimediaPage(url) ? 'Wikimedia API' : 'web_fetch' };
    if (!page) {
      const said = await fetchTool.execute({ url, format: 'markdown', max_length: 20000 }, { signal: AbortSignal.timeout(30_000) }).catch((e) => `THREW ${e?.message ?? e}`);
      entry.webFetchSaid = (typeof said === 'string' ? said : said?.content ?? '').slice(0, 300);
      entry.direct = await diagnose(url);
      await new Promise((r) => setTimeout(r, 3000));
      const again = await readPage(fetchTool, url, { signal: AbortSignal.timeout(30_000) }, 30_000);
      entry.after3s = { ok: again != null, chars: again?.length ?? 0 };
    }
    row.pageTimes.push(entry);
  }
  out.push(row);
  // What it ranked and kept, in the log (the artifact can't always be downloaded).
  // The top page as the app reads it, around the list (its layout decides what the excerpts keep).
  if (q.test === 'W3') {
    const top = 'https://warhammer40k.fandom.com/wiki/Primarch';
    const page = top ? await readPage(fetchTool, top, { signal: AbortSignal.timeout(30_000) }, 30_000, { guard: guardFetch, wikiApi: true }) : null;
    const at = page ? Math.max(0, page.indexOf('definitive list')) : 0;
    console.error(`[research] W3 TOP PAGE ${top} (${page?.length ?? 0} chars) from "definitive list":\n${JSON.stringify(page?.slice(at, at + 5000) ?? '')}`);
    console.error(`[research] W3 PASSAGES ${JSON.stringify(page ? relevantPassages(page, q.query) : [])}`);
  }
  if (q.answers) console.error(`[research] ${q.test} RANKED\n${row.ranked.join('\n')}\n[research] ${q.test} EXCERPTS\n${excerpts.slice(0, 6000)}`);
  console.error(`[research] ${q.test} ${row.seconds}s source=${row.source} engine=${row.engineResults} wiki=${row.wikiResults} read ${row.pagesRead.join(' ')} facts ${JSON.stringify(row.facts)}${row.verdicts ? ` verdicts ${JSON.stringify(row.verdicts)} redacted ${JSON.stringify(row.redacted)}` : ''}`);
}
// Lexicanum's search API at both addresses, and the Fandom wiki's: the status and the start of what came back (it has found nothing so far).
const lex = [];
for (const api of [...[].concat(WIKIS.find((w) => w.name === 'Lexicanum').api), WIKIS.find((w) => w.name === 'Warhammer 40k Wiki').api]) {
  const url = `${api}?action=query&list=search&format=json&srlimit=3&srsearch=Primarchs`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { 'user-agent': 'CLU2-desktop-research/1.0 (open-source desktop assistant)', accept: 'application/json' } });
    lex.push({ url, status: res.status, type: res.headers.get('content-type'), body: (await res.text()).slice(0, 300) });
  } catch (e) { lex.push({ url, error: String(e?.cause?.code ?? e?.message ?? e) }); }
}
console.error('[research] lexicanum', JSON.stringify(lex));
writeFileSync(arg('out', 'research.json'), JSON.stringify({ queries: out, lexicanum: lex }, null, 2));
