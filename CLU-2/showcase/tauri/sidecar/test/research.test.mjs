// CLU 2: web research (research.mjs): ranking by source, reading the top pages, keeping what answers. Run: npm test
import assert from 'node:assert/strict';
import { HOW_TO_USE, hasYearlyFigures, keyTerms, pagesToRead, parseResults, rankResults, readable, relevantPassages, splitPages, tierOf, titleScore, wikiSearch, withResearch } from '../research.mjs';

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

// The whole tool: ranked, the top pages read side by side, excerpts with their sources, and how to answer from them.
{
  const asked = [];
  const search = { name: 'web_search', description: 'Search the web.', parameters: {}, execute: async (a) => { asked.push(a); return engine; } };
  const fetched = [];
  const fetchTool = { execute: async (a) => { fetched.push(a); return a.url.includes('lexicanum')
    ? 'The Primarchs were twenty genetically engineered sons of the Emperor of Mankind. The records of two Primarchs, the II and XI, were erased from Imperial records.'
    : 'Warhammer Community: the Primarchs lead the Space Marine Legions in the Horus Heresy.'; } };
  const tool = withResearch(search, fetchTool);
  assert.equal(tool.name, 'web_search');
  const out = await tool.execute({ query: 'primarchs warhammer 40k' }, { signal: new AbortController().signal });
  assert.equal(asked[0].max_results, 8, 'a wider pool to rank from');
  assert.deepEqual(fetched.map((f) => f.url), ['https://www.warhammer-community.com/en-gb/primarchs/', 'https://wh40k.lexicanum.com/wiki/Primarchs', 'https://warhammer40k.fandom.com/wiki/Primarch'], 'each page on its own');
  assert.ok(fetched.every((f) => f.max_length === 60_000), 'deep enough for tables far down a page');
  assert.match(out, /^Web search results for: "primarchs warhammer 40k" \(best sources first\)\n\n1\. \[Primarchs \| Warhammer Community\]/);
  assert.match(out, /\[wh40k\.lexicanum\.com: reference database\][^]*> The Primarchs were twenty[^]*erased from Imperial records/);
  assert.ok(out.endsWith(HOW_TO_USE));
  assert.match(HOW_TO_USE, /never fill a gap/);

  // A slow page doesn't hold the answer up: past the budget, it goes on with the snippets.
  const slow = withResearch(search, { execute: () => new Promise(() => {}) }, { budgetMs: 50, pageMs: 50 });
  const t0 = Date.now();
  const late = await slow.execute({ query: 'primarchs' }, {});
  assert.ok(Date.now() - t0 < 2000, 'within the budget');
  assert.match(late, /No page could be read in time/);
  // CLU: pages not read in time isn't "nothing online": a snippet that states it is enough, named, and it's said plainly.
  assert.match(late, /If a snippet plainly states what was asked, answer from it and name its site/);
  assert.match(late, /doesn't mean the information isn't online: never say it isn't/);
  // CLU: nothing found at all (every engine and the wikis) is said as a search that didn't work this time, not as nothing
  // online (CLU once said there was no readable information about Mount Everest's height).
  const empty = withResearch({ name: 'web_search', execute: async () => 'No search results found.' }, fetchTool, { wikis: async () => [] });
  const none = await empty.execute({ query: 'how tall is mount everest' }, {});
  assert.match(none, /^No search results found\.\n\nNote from CLU: this search found nothing this time/);
  assert.match(none, /never say nothing is online about it/); assert.match(none, /Try once more with fewer, plainer words/);
  // One slow page out of three: the other two are still read (before, all three were lost with it).
  const mixed = withResearch(search, { execute: (a) => (a.url.includes('fandom') ? new Promise(() => {}) : Promise.resolve(fetchTool.execute(a))) }, { pageMs: 100 });
  const part = await mixed.execute({ query: 'primarchs warhammer 40k' }, {});
  assert.match(part, /wh40k\.lexicanum\.com: reference database/);
  assert.match(part, /warhammer-community\.com: official source/);
  assert.ok(!/fandom\.com: community reference\]/.test(part), 'the slow page is left out');

  // A side search's own answer (no numbered results) passes through as it was.
  const side = withResearch({ ...search, execute: async () => ({ content: 'Claude says: …' }) }, fetchTool);
  assert.deepEqual(await side.execute({ query: 'x' }, {}), { content: 'Claude says: …' });
}
// The search engines gave nothing (or only community pages): Wikipedia's own search, and Lexicanum's for Warhammer.
{
  const asked = [];
  const fetchImpl = async (url) => { asked.push(url); return { ok: true, json: async () => ({ query: { search: [{ title: url.includes('lexicanum') ? 'Primarchs' : 'Mount Everest', snippet: 'The <span class="searchmatch">highest</span> &amp; tallest' }] } }) }; };
  const hits = await wikiSearch('warhammer 40k primarchs', { fetchImpl });
  assert.equal(asked.length, 3, 'Wikipedia, Lexicanum and the Warhammer 40k Fandom wiki');
  assert.ok(asked.every((u) => u.includes('action=query&list=search') && u.includes('srsearch=warhammer%2040k%20primarchs')));
  assert.deepEqual(hits.map((h) => h.url), ['https://en.wikipedia.org/wiki/Mount_Everest', 'https://wh40k.lexicanum.com/wiki/Primarchs', 'https://warhammer40k.fandom.com/wiki/Mount_Everest']);
  assert.equal(hits[0].snippet, 'The highest & tallest', 'markup out of the snippet');
  asked.length = 0;
  await wikiSearch('height of mount everest', { fetchImpl });
  assert.equal(asked.length, 1, 'Lexicanum only for its own field');
  assert.deepEqual(await wikiSearch('x', { fetchImpl: async () => { throw new Error('offline'); } }), [], 'a wiki that fails gives nothing');
  assert.deepEqual(await wikiSearch('x', { fetchImpl, guard: async () => 'Blocked for safety' }), [], 'the safety check applies');
  // A long question finds nothing in a wiki's search (every word must match): it's asked again with its key words.
  const tries = [];
  const picky = async (url) => { const q = decodeURIComponent(url.split('srsearch=')[1]); tries.push(q); return { ok: true, json: async () => ({ query: { search: q.split(' ').length > 3 ? [] : [{ title: 'Primarchs', snippet: '' }] } }) }; };
  assert.equal(keyTerms('Warhammer 40k twenty Primarchs list missing Primarchs II and XI'), 'warhammer primarchs 40k');
  const again = await wikiSearch('Warhammer 40k twenty Primarchs list missing Primarchs II and XI', { fetchImpl: picky });
  assert.ok(tries.includes('warhammer primarchs 40k'), 'retried with the key words');
  assert.ok(again.length >= 1);

  const empty = { name: 'web_search', description: 'Search.', parameters: {}, execute: async () => 'No search results found for: "everest". All search engines were unavailable or returned no results.' };
  const fetchTool = { execute: async () => 'In 2020, China and Nepal announced the height of Mount Everest as 8,848.86 m.' };
  const tool = withResearch(empty, fetchTool, { wikis: async () => [{ title: 'Mount Everest - Wikipedia', url: 'https://en.wikipedia.org/wiki/Mount_Everest', snippet: 'Earth\'s highest mountain', rank: 100 }] });
  const out = await tool.execute({ query: 'height of mount everest' }, {});
  assert.match(out, /1\. \[Mount Everest - Wikipedia\]/);
  assert.match(out, /from reference wikis' own search/);
  assert.match(out, /> In 2020, China and Nepal announced the height of Mount Everest as 8,848\.86 m\./);
  const none = withResearch(empty, fetchTool, { wikis: async () => [] });
  assert.match(await none.execute({ query: 'x' }, {}), /^No search results found/, 'nothing anywhere: the engines\' own words');
}
// What the live web showed (CI run 46727870064): Wikipedia's mobile page came back with a raw HTML table, the general
// Warhammer 40,000 page was read for a question about Primarchs, and Seven Summits for one about Everest.
{
  const html = '<table about="#mwt8" id="mwDA"><caption><i>Warhammer 40,000</i></caption><tbody><tr><td colspan="2"><div><a href="https://en.wikipedia.org/wiki/File:WH40K_logo_2020.png"><img src="x.png"></a></div></td></tr><tr><th>Designers</th><td>Rick Priestley</td></tr></tbody></table>';
  const clean = readable(html);
  assert.ok(!/[<>]/.test(clean), 'no HTML left');
  assert.match(clean, /Designers \| Rick Priestley/);
  assert.equal(readable('_**Warhammer 40,000**_ is a wargame.[\\[1\\]](https://en.wikipedia.org/wiki/Warhammer_40,000#cite_note-1) Popular.[2]'), 'Warhammer 40,000 is a wargame. Popular.');
  assert.equal(readable('| Elevation | 8,848.86 m (29,031.7 ft)[\\[note 2\\]](https://en.wikipedia.org/wiki/Mount_Everest#cite_note-2)'), '| Elevation | 8,848.86 m (29,031.7 ft)');
  const page = `${html}\n\nThe Primarchs are the twenty sons of the Emperor; two of them, the II and XI, were expunged from Imperial records.`;
  const got = relevantPassages(page, 'warhammer 40k primarchs II and XI');
  assert.ok(got.length && got.every((p) => !/[<>]/.test(p)), 'passages are readable text');
  assert.match(got.join(' '), /expunged from Imperial records/);

  assert.equal(titleScore('Primarch - Lexicanum', 'Warhammer 40k twenty Primarchs list'), 2, 'plural and singular match; a capitalised word counts double');
  const wh = rankResults([
    { rank: 1, title: 'Warhammer 40,000 - Wikipedia', url: 'https://en.wikipedia.org/wiki/Warhammer_40,000', snippet: '' },
    { rank: 2, title: 'Primarch - Wikipedia', url: 'https://en.wikipedia.org/wiki/Primarch', snippet: '' },
  ], 'name the twenty Primarchs');
  assert.equal(wh[0].title, 'Primarch - Wikipedia', 'the page about Primarchs first, within the same tier');
  const ev = rankResults([
    { rank: 100, title: 'Seven Summits - Wikipedia', url: 'https://en.wikipedia.org/wiki/Seven_Summits', snippet: '' },
    { rank: 101, title: 'Mount Everest - Wikipedia', url: 'https://en.wikipedia.org/wiki/Mount_Everest', snippet: '' },
  ], 'Everest summits per year since 1982 data');
  assert.equal(ev[0].title, 'Mount Everest - Wikipedia');
  // The Everest height result that works stays as it was: Wikipedia first, the 8,848.86 m line kept.
  // The live page's own text (Wikipedia's infobox as web_fetch gave it): the Elevation row is kept, readable.
  const infobox = '|  \nView of Mt. Everest from the west[\\[note 1\\]](https://en.wikipedia.org/wiki/Mount_Everest#cite_note-1)\n| Elevation | 8,848.86 m (29,031.7 ft)[\\[note 2\\]](https://en.wikipedia.org/wiki/Mount_Everest#cite_note-2) \nRanked 1st \nGlobal Positioning System, ground-penetrating radar |\n| Prominence | Ranked 1st \n(Special definition for Everest) |';
  const height = relevantPassages(infobox, 'Mount Everest height metres');
  assert.ok(height.some((p) => /^\| Elevation \| 8,848\.86 m \(29,031\.7 ft\)/.test(p)), 'the Elevation row, without its citation link');
  assert.ok(!height.join(' ').includes('cite_note'));
}
// Counts or yearly figures that the pages don't give are said to be missing, never left for the model to make up.
{
  assert.equal(hasYearlyFigures(['In 1982 there were 9 summits; 1983 saw 23 summits and 1984 17.']), true);
  assert.equal(hasYearlyFigures(['Mount Everest is the highest mountain. It was first climbed in 1953.']), false);
  const search = { name: 'web_search', description: 'Search.', parameters: {}, execute: async () => '1. [Mount Everest - Wikipedia](https://en.wikipedia.org/wiki/Mount_Everest)\n   Earth\'s highest\n\n(1 result from DuckDuckGo)' };
  const fetchTool = { execute: async () => 'Mount Everest is the highest mountain; many climbers attempt the summit of Everest each spring.' };
  const out = await withResearch(search, fetchTool).execute({ query: 'Everest summits per year since 1982 data' }, {});
  assert.match(out, /None of the pages read gives figures by year for this\. Say that, name what was searched, and don't estimate or fill in numbers\./);
  const fine = await withResearch(search, { execute: async () => 'Everest summits by year: 1982 had 18 summits, 1983 had 23 summits, 1984 had 17 summits.' }).execute({ query: 'Everest summits per year since 1982' }, {});
  assert.ok(!/None of the pages read gives figures/.test(fine));
  const plain = await withResearch(search, fetchTool).execute({ query: 'who first climbed Mount Everest' }, {});
  assert.ok(!/None of the pages read gives figures/.test(plain), 'only for questions that ask for figures');
}
// Lexicanum's search API is tried at both of MediaWiki's usual addresses.
{
  const asked = [];
  const fetchImpl = async (url) => { asked.push(url); return url.startsWith('https://wh40k.lexicanum.com/w/api.php') ? { ok: true, json: async () => ({ query: { search: [{ title: 'Primarchs', snippet: '' }] } }) } : { ok: false, status: 404 }; };
  const hits = await wikiSearch('primarchs warhammer', { fetchImpl });
  assert.ok(asked.some((u) => u.startsWith('https://wh40k.lexicanum.com/mediawiki/api.php')) && asked.some((u) => u.startsWith('https://wh40k.lexicanum.com/w/api.php')));
  assert.deepEqual(hits.map((h) => h.url), ['https://wh40k.lexicanum.com/wiki/Primarchs']);
}
// Live run 46737071116: every result came from Wikipedia's own search, and only the first (a list of novels) was read,
// not "Space Marine (Warhammer 40,000)" (the article with the Primarchs section), ranked second on the same site.
{
  const wikiOnly = rankResults([
    { rank: 100, title: 'List of Warhammer 40,000 novels - Wikipedia', url: 'https://en.wikipedia.org/wiki/List_of_Warhammer_40%2C000_novels', snippet: '' },
    { rank: 101, title: 'Space Marine (Warhammer 40,000) - Wikipedia', url: 'https://en.wikipedia.org/wiki/Space_Marine_(Warhammer_40%2C000)', snippet: '' },
  ], 'Warhammer 40k twenty Primarchs list missing Primarchs II and XI');
  assert.equal(titleScore('List of Warhammer 40,000 novels', 'Warhammer 40k twenty Primarchs list'), 2, "'list' in the question doesn't count");
  assert.deepEqual(pagesToRead(wikiOnly).map((r) => r.title), ['List of Warhammer 40,000 novels - Wikipedia', 'Space Marine (Warhammer 40,000) - Wikipedia'], 'both read');
  // With other sites to read, still one page a site first.
  const mixed = rankResults([
    { rank: 1, title: 'A - Wikipedia', url: 'https://en.wikipedia.org/wiki/A', snippet: '' }, { rank: 2, title: 'B - Wikipedia', url: 'https://en.wikipedia.org/wiki/B', snippet: '' },
    { rank: 3, title: 'C - Britannica', url: 'https://www.britannica.com/c', snippet: '' }, { rank: 4, title: 'D', url: 'https://example.com/d', snippet: '' },
  ], 'x');
  assert.deepEqual(pagesToRead(mixed).map((r) => r.title), ['A - Wikipedia', 'C - Britannica', 'D']);
  // An ordinary website never gets a second page.
  assert.equal(pagesToRead(rankResults([{ rank: 1, title: 'a', url: 'https://blog.example/a', snippet: '' }, { rank: 2, title: 'b', url: 'https://blog.example/b', snippet: '' }], 'x')).length, 1);
}
console.log('research tests: passed');

// CLU 2: Wikimedia pages are read through MediaWiki's API with an identifying User-Agent, one request at a time, and
// a 429 (their robot policy, measured from GitHub's runners) waits for Retry-After once.
{
  const { readWikimedia, readPage, wikimediaPage, wikiText } = await import('../research.mjs');
  assert.equal(wikimediaPage('https://example.org/wiki/X'), null);
  assert.deepEqual(wikimediaPage('https://en.m.wikipedia.org/wiki/Mount_Everest'), { api: 'https://en.wikipedia.org/w/api.php', title: 'Mount Everest' });
  const calls = [];
  let inFlight = 0, maxInFlight = 0;
  const fake = (status) => async (url, opts) => {
    calls.push({ url, ua: opts.headers['user-agent'] });
    inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 20));
    inFlight--;
    const s = status.shift() ?? 200;
    if (s !== 200) return new Response('slow down', { status: s, headers: { 'retry-after': '1' } });
    return Response.json({ parse: { text: '<p>Elevation 8,848.86&nbsp;m</p><table><tr><td>2019</td><td>876</td></tr></table>' } });
  };
  const waits = [];
  const text = await readWikimedia('https://en.wikipedia.org/wiki/Mount_Everest', { ms: 5000, fetchImpl: fake([429, 200]), wait: async (t) => { waits.push(t); } });
  assert.match(text, /^# Mount Everest\n\nElevation 8,848\.86 m\n2019 \| 876/);
  assert.deepEqual(waits, [1000], 'Retry-After honoured once');
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /^https:\/\/en\.wikipedia\.org\/w\/api\.php\?action=parse&.*page=Mount%20Everest$/);
  assert.match(calls[0].ua, /^CLU2-desktop-research\//, 'identifies itself, as Wikimedia asks');
  // Two pages at once are read one after the other.
  calls.length = 0; maxInFlight = 0;
  const f2 = fake([200, 200]);
  await Promise.all([readWikimedia('https://en.wikipedia.org/wiki/A', { fetchImpl: f2 }), readWikimedia('https://en.wikipedia.org/wiki/B', { fetchImpl: f2 })]);
  assert.equal(maxInFlight, 1, 'one Wikimedia request at a time');
  // A second refusal, or a refusal with no time left: null, and readPage falls back to web_fetch.
  assert.equal(await readWikimedia('https://en.wikipedia.org/wiki/C', { fetchImpl: fake([429, 429]), wait: async () => {} }), null);
  const viaTool = await readPage({ execute: async () => 'from web_fetch' }, 'https://en.wikipedia.org/wiki/D', {}, 3000, { fetchImpl: fake([500]), wikiApi: true });
  assert.equal(await readPage({ execute: async () => 'tool only' }, 'https://en.wikipedia.org/wiki/F', {}, 3000), 'tool only', 'off unless asked for');
  assert.equal(viaTool, 'from web_fetch');
  // The safety guard sees the API address first.
  const guarded = await readWikimedia('https://en.wikipedia.org/wiki/E', { fetchImpl: fake([200]), guard: async (u) => (u.includes('api.php') ? 'Blocked' : null) });
  assert.equal(guarded, null);
  assert.equal(wikiText('<p>a<sup class="reference">[1]</sup> b</p>'), 'a b');
  // The model's web_fetch: Wikimedia through the API (paged by offset), anything else through the original tool.
  const { withWikimediaFetch } = await import('../research.mjs');
  const orig = { name: 'web_fetch', execute: async (a) => `original ${a.url}` };
  const wf = withWikimediaFetch(orig, { fetchImpl: fake([200, 200]) });
  assert.equal(wf.name, 'web_fetch');
  assert.match(await wf.execute({ url: 'https://en.wikipedia.org/wiki/Mount_Everest' }), /^# Mount Everest\n\nElevation 8,848\.86 m/);
  // "# Mount Everest\n\n" is 17 characters; the whole text 48.
  assert.equal(await wf.execute({ url: 'https://en.wikipedia.org/wiki/Mount_Everest', offset: 17, max_length: 9 }), 'Elevation\n\n[22 more characters: web_fetch with offset 26]');
  assert.equal(await wf.execute({ url: 'https://example.org/x' }), 'original https://example.org/x');
  assert.equal(await withWikimediaFetch(orig, { fetchImpl: fake([500]) }).execute({ url: 'https://en.wikipedia.org/wiki/Z' }), 'original https://en.wikipedia.org/wiki/Z', 'API failed: the original tool');
  console.log('research (Wikimedia pages) tests: passed');
}
