// CLU 2: the research pipeline on the live web, without a model: for each test question, which sources web_search
// ranks first, which pages it reads, and whether the facts the answer needs are in what the model would be given.
// node e2e/research-probe.mjs --out research.json
import { writeFileSync } from 'node:fs';
import { createWebFetchTool, createWebSearchTool } from '@kenkaiiii/ggcoder/web';
import { guardFetch } from '../tools.mjs';
import { WIKIS, readPage, wikimediaPage, withResearch } from '../research.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const PRIMARCHS = ['Lion', 'Fulgrim', 'Perturabo', 'Jaghatai', 'Leman Russ', 'Rogal Dorn', 'Konrad Curze', 'Sanguinius', 'Ferrus Manus',
  'Angron', 'Roboute Guilliman', 'Mortarion', 'Magnus', 'Horus', 'Lorgar', 'Vulkan', 'Corvus Corax', 'Alpharius'];
const QUERIES = [
  { test: 'A', query: 'Warhammer 40k twenty Primarchs list missing Primarchs II and XI', facts: (t) => ({ primarchsInExcerpts: PRIMARCHS.filter((n) => t.includes(n)).length, mentionsErased: /expunged|erased|struck from|lost|missing/i.test(t) }) },
  { test: 'B', query: 'Mount Everest height metres', facts: (t) => ({ has8848_86: /8[,.\s]?848[.,]86/.test(t) }) },
  { test: 'C', query: 'Mount Everest number of summits by year Himalayan Database statistics', facts: (t) => ({ mentionsSummitCounts: /\b\d{1,2}[,.]?\d{3}\b[^.]{0,80}(summit|ascent|climb)/i.test(t) }) },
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
const tool = withResearch(raw, fetchTool, { guard: guardFetch, wikiApi: true });
const out = [];
for (const q of QUERIES) {
  const t0 = Date.now();
  let text = '', error = null;
  try {
    const r = await tool.execute({ query: q.query }, { signal: AbortSignal.timeout(60_000) });
    text = typeof r === 'string' ? r : r?.content ?? '';
  } catch (e) { error = String(e?.message ?? e); }
  const excerpts = text.includes('Read from the top sources:') ? text.split('Read from the top sources:')[1] : '';
  // Where the results came from: the general search engines, or only the reference wikis' own search (the fallback).
  const engineCount = Number(/\((\d+) results? from ([^)]*)\)/.exec(text)?.[1] ?? 0), engineName = /\(\d+ results? from ([^)]*)\)/.exec(text)?.[1] ?? null;
  const wikiCount = Number(/\(and (\d+) from reference wikis/.exec(text)?.[1] ?? 0);
  const row = { test: q.test, query: q.query, seconds: Math.round((Date.now() - t0) / 100) / 10, error,
    source: engineCount ? (wikiCount ? 'search engine + wiki fallback' : 'search engine') : wikiCount ? 'wiki fallback only (no search engine results)' : 'nothing',
    engineResults: engineCount, engine: engineName, wikiResults: wikiCount,
    ranked: text.split('\n').filter((l) => /^\d+\. \[/.test(l)), pagesRead: (excerpts.match(/^\[[^\]]+\]/gm) ?? []),
    facts: q.facts(excerpts), excerptChars: excerpts.length, head: text.slice(0, 300), sample: excerpts.slice(0, 1500) };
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
  console.error(`[research] ${q.test} ${row.seconds}s source=${row.source} engine=${row.engineResults} wiki=${row.wikiResults} read ${row.pagesRead.join(' ')} facts ${JSON.stringify(row.facts)}`);
}
// Lexicanum's search API at both addresses: the status and the start of what came back (it has found nothing so far).
const lex = [];
for (const api of [].concat(WIKIS.find((w) => w.name === 'Lexicanum').api)) {
  const url = `${api}?action=query&list=search&format=json&srlimit=3&srsearch=Primarchs`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { 'user-agent': 'CLU2-desktop-research/1.0 (open-source desktop assistant)', accept: 'application/json' } });
    lex.push({ url, status: res.status, type: res.headers.get('content-type'), body: (await res.text()).slice(0, 300) });
  } catch (e) { lex.push({ url, error: String(e?.cause?.code ?? e?.message ?? e) }); }
}
console.error('[research] lexicanum', JSON.stringify(lex));
writeFileSync(arg('out', 'research.json'), JSON.stringify({ queries: out, lexicanum: lex }, null, 2));
