// CLU 2: web research (research.mjs): ranking by source, reading the top pages, keeping what answers. Run: npm test
import assert from 'node:assert/strict';
import { HOW_TO_USE, keyTerms, pagesToRead, parseResults, rankResults, relevantPassages, splitPages, tierOf, wikiSearch, withResearch } from '../research.mjs';

// Tiers: official, reference, encyclopedia, community, other, unreliable.
assert.equal(tierOf('https://www.warhammer-community.com/en-gb/articles/x'), 1);
assert.equal(tierOf('https://www.games-workshop.com/en-GB/Home'), 1);
assert.equal(tierOf('https://www.nps.gov/x'), 1, 'a government site');
assert.equal(tierOf('https://wh40k.lexicanum.com/wiki/Primarchs'), 2);
assert.equal(tierOf('https://www.himalayandatabase.com/'), 2);
assert.equal(tierOf('https://en.wikipedia.org/wiki/Mount_Everest'), 3);
assert.equal(tierOf('https://warhammer40k.fandom.com/wiki/Primarchs'), 4);
assert.equal(tierOf('https://random-seo-site.net/top-10-primarchs'), 5);
assert.equal(tierOf('https://www.quora.com/Who-are-the-primarchs'), 6);
assert.equal(tierOf('https://www.pinterest.com/pin/1'), 6);
assert.equal(tierOf('https://mount-everest.org/height/', 'height of mount everest'), 5, 'a site named after the subject is not official for it (found on the live web)');
assert.equal(tierOf('not a url'), 5);

// web_search's own format → results → ranked best first, one page per site past two.
const engine = `Web search results for: "primarchs warhammer 40k"

1. [Top 10 Primarchs RANKED](https://seo-listicles.com/primarchs)
   You won't believe number 7...
2. [Who are the Primarchs? - Quora](https://www.quora.com/Who-are-the-primarchs)
   Answers from users
3. [Primarchs - Warhammer 40k - Lexicanum](https://wh40k.lexicanum.com/wiki/Primarchs)
   The Primarchs were the twenty superhuman sons of the Emperor...
4. [Primarch | Warhammer 40k Wiki | Fandom](https://warhammer40k.fandom.com/wiki/Primarch)
   Fan wiki
5. [Primarchs | Warhammer Community](https://www.warhammer-community.com/en-gb/primarchs/)
   Official articles

(5 results from DuckDuckGo)`;
const results = parseResults(engine);
assert.equal(results.length, 5);
assert.deepEqual(results[2], { rank: 3, title: 'Primarchs - Warhammer 40k - Lexicanum', url: 'https://wh40k.lexicanum.com/wiki/Primarchs', snippet: 'The Primarchs were the twenty superhuman sons of the Emperor...' });
const ranked = rankResults(results);
assert.deepEqual(ranked.map((r) => r.tier), [1, 2, 4, 5, 6]);
assert.equal(ranked[0].url, 'https://www.warhammer-community.com/en-gb/primarchs/');
assert.deepEqual(pagesToRead(ranked).map((r) => r.tier), [1, 2, 4], 'the three best, never the Quora page while better ones are there');
assert.deepEqual(pagesToRead(rankResults([{ rank: 1, title: 'q', url: 'https://www.quora.com/a', snippet: '' }])).length, 1, 'a poor page is read when it is all there is');
assert.equal(rankResults([...results, { ...results[2], rank: 9 }]).filter((r) => r.url.includes('lexicanum')).length, 1, 'the same page once');

// The passages that answer the question, not the menus and cookie banners.
const page = `Cookie settings: we use cookies.

Mount Everest is Earth's highest mountain above sea level.

In 2020, China and Nepal jointly announced a new official height of 8,848.86 m (29,031.7 ft) for Mount Everest.

The mountain lies in the Mahalangur Himal sub-range of the Himalayas.

Share this article on social media`;
const got = relevantPassages(page, 'What is the height of Mount Everest in metres?');
assert.ok(got.some((p) => p.includes('8,848.86')), 'the height is kept');
assert.ok(!got.some((p) => /cookie|share this/i.test(p)), 'no banners');
assert.ok(got.join('').length <= 1400 + 700);

// web_fetch's answer for several pages, split back per URL (failed pages left out).
const pages = splitPages('## https://a.org/x\nPage A text\n\n## https://b.org/y\nError: 404 Not Found\n\n## https://c.org/z\nPage C', ['https://a.org/x', 'https://b.org/y', 'https://c.org/z']);
assert.deepEqual([...pages.keys()], ['https://a.org/x', 'https://c.org/z']);
assert.equal(pages.get('https://a.org/x'), 'Page A text');

// The whole tool: ranked, the top pages read in one go, excerpts with their sources, and how to answer from them.
{
  const asked = [];
  const search = { name: 'web_search', description: 'Search the web.', parameters: {}, execute: async (a) => { asked.push(a); return engine; } };
  const fetched = [];
  const fetchTool = { execute: async (a) => { fetched.push(a); return a.urls.map((u) => `## ${u}\n${u.includes('lexicanum')
    ? 'The Primarchs were twenty genetically engineered sons of the Emperor of Mankind. The records of two Primarchs, the II and XI, were erased from Imperial records.'
    : 'Warhammer Community: the Primarchs lead the Space Marine Legions in the Horus Heresy.'}`).join('\n\n'); } };
  const tool = withResearch(search, fetchTool);
  assert.equal(tool.name, 'web_search');
  const out = await tool.execute({ query: 'primarchs warhammer 40k' }, { signal: new AbortController().signal });
  assert.equal(asked[0].max_results, 8, 'a wider pool to rank from');
  assert.equal(fetched.length, 1, 'the pages are read together');
  assert.deepEqual(fetched[0].urls, ['https://www.warhammer-community.com/en-gb/primarchs/', 'https://wh40k.lexicanum.com/wiki/Primarchs', 'https://warhammer40k.fandom.com/wiki/Primarch']);
  assert.match(out, /^Web search results for: "primarchs warhammer 40k" \(best sources first\)\n\n1\. \[Primarchs \| Warhammer Community\]/);
  assert.match(out, /\[wh40k\.lexicanum\.com: reference database\][^]*> The Primarchs were twenty[^]*erased from Imperial records/);
  assert.ok(out.endsWith(HOW_TO_USE));
  assert.match(HOW_TO_USE, /never fill a gap/);

  // A slow page doesn't hold the answer up: past the budget, it goes on with the snippets.
  const slow = withResearch(search, { execute: () => new Promise(() => {}) }, { budgetMs: 50 });
  const t0 = Date.now();
  const late = await slow.execute({ query: 'primarchs' }, {});
  assert.ok(Date.now() - t0 < 2000, 'within the budget');
  assert.match(late, /No page could be read in time/);

  // A side search's own answer (no numbered results) passes through as it was.
  const side = withResearch({ ...search, execute: async () => ({ content: 'Claude says: …' }) }, fetchTool);
  assert.deepEqual(await side.execute({ query: 'x' }, {}), { content: 'Claude says: …' });
}
// The search engines gave nothing (or only community pages): Wikipedia's own search, and Lexicanum's for Warhammer.
{
  const asked = [];
  const fetchImpl = async (url) => { asked.push(url); return { ok: true, json: async () => ({ query: { search: [{ title: url.includes('lexicanum') ? 'Primarchs' : 'Mount Everest', snippet: 'The <span class="searchmatch">highest</span> &amp; tallest' }] } }) }; };
  const hits = await wikiSearch('warhammer 40k primarchs', { fetchImpl });
  assert.equal(asked.length, 2, 'Wikipedia and Lexicanum');
  assert.ok(asked.every((u) => u.includes('action=query&list=search') && u.includes('srsearch=warhammer%2040k%20primarchs')));
  assert.deepEqual(hits.map((h) => h.url), ['https://en.wikipedia.org/wiki/Mount_Everest', 'https://wh40k.lexicanum.com/wiki/Primarchs']);
  assert.equal(hits[0].snippet, 'The highest & tallest', 'markup out of the snippet');
  asked.length = 0;
  await wikiSearch('height of mount everest', { fetchImpl });
  assert.equal(asked.length, 1, 'Lexicanum only for its own field');
  assert.deepEqual(await wikiSearch('x', { fetchImpl: async () => { throw new Error('offline'); } }), [], 'a wiki that fails gives nothing');
  assert.deepEqual(await wikiSearch('x', { fetchImpl, guard: async () => 'Blocked for safety' }), [], 'the safety check applies');
  // A long question finds nothing in a wiki's search (every word must match): it's asked again with its key words.
  const tries = [];
  const picky = async (url) => { const q = decodeURIComponent(url.split('srsearch=')[1]); tries.push(q); return { ok: true, json: async () => ({ query: { search: q.split(' ').length > 3 ? [] : [{ title: 'Primarchs', snippet: '' }] } }) }; };
  assert.equal(keyTerms('Warhammer 40k twenty Primarchs list missing Primarchs II and XI'), 'warhammer primarchs missing');
  const again = await wikiSearch('Warhammer 40k twenty Primarchs list missing Primarchs II and XI', { fetchImpl: picky });
  assert.ok(tries.includes('warhammer primarchs missing'), 'retried with the key words');
  assert.ok(again.length >= 1);

  const empty = { name: 'web_search', description: 'Search.', parameters: {}, execute: async () => 'No search results found for: "everest". All search engines were unavailable or returned no results.' };
  const fetchTool = { execute: async (a) => a.urls.map((u) => `## ${u}\nIn 2020, China and Nepal announced the height of Mount Everest as 8,848.86 m.`).join('\n\n') };
  const tool = withResearch(empty, fetchTool, { wikis: async () => [{ title: 'Mount Everest - Wikipedia', url: 'https://en.wikipedia.org/wiki/Mount_Everest', snippet: 'Earth\'s highest mountain', rank: 100 }] });
  const out = await tool.execute({ query: 'height of mount everest' }, {});
  assert.match(out, /1\. \[Mount Everest - Wikipedia\]/);
  assert.match(out, /from reference wikis' own search/);
  assert.match(out, /> In 2020, China and Nepal announced the height of Mount Everest as 8,848\.86 m\./);
  const none = withResearch(empty, fetchTool, { wikis: async () => [] });
  assert.match(await none.execute({ query: 'x' }, {}), /^No search results found/, 'nothing anywhere: the engines\' own words');
}
console.log('research tests: passed');
