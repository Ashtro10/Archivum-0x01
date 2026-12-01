// CLU 2: the research pipeline on the live web, without a model: for each test question, which sources web_search
// ranks first, which pages it reads, and whether the facts the answer needs are in what the model would be given.
// node e2e/research-probe.mjs --out research.json
import { writeFileSync } from 'node:fs';
import { createWebFetchTool, createWebSearchTool } from '@kenkaiiii/ggcoder/web';
import { guardFetch } from '../tools.mjs';
import { withResearch } from '../research.mjs';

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
  out.push(row);
  console.error(`[research] ${q.test} ${row.seconds}s source=${row.source} engine=${row.engineResults} wiki=${row.wikiResults} read ${row.pagesRead.join(' ')} facts ${JSON.stringify(row.facts)}`);
}
writeFileSync(arg('out', 'research.json'), JSON.stringify(out, null, 2));
