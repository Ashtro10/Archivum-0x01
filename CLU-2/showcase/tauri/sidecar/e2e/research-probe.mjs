// CLU 2: the research pipeline on the live web, without a model: for each test question, which sources web_search
// ranks first, which pages it reads, and whether the facts the answer needs are in what the model would be given.
// node e2e/research-probe.mjs --out research.json
import { writeFileSync } from 'node:fs';
import { createWebFetchTool, createWebSearchTool } from '@kenkaiiii/ggcoder/web';
import { guardFetch } from '../tools.mjs';
import { WIKIS, readPage, withResearch } from '../research.mjs';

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
const raw = createWebSearchTool(undefined, async () => null);
const tool = withResearch(raw, fetchTool);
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
  // How long each ranked page takes to read on its own (30 s allowed), to set the per-page limit from evidence.
  row.pageTimes = [];
  for (const line of row.ranked.slice(0, 4)) {
    const url = /\]\((\S+)\)/.exec(line)?.[1];
    if (!url) continue;
    const t = Date.now();
    const page = await readPage(fetchTool, url, { signal: AbortSignal.timeout(30_000) }, 30_000);
    row.pageTimes.push({ url, ms: Date.now() - t, chars: page?.length ?? 0, ok: page != null });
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
