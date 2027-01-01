// CLU round 4: the three searches round 3's live run got wrong, as regression cases (no network: their results as the
// engines gave them, and the wikis' search answered by a stand-in). Run: npm test
import assert from 'node:assert/strict';
import { keyTerms, otherLanguage, pagesToRead, rankResults, wikiSearch, withResearch } from '../research.mjs';

const ok = (m) => console.log(`  ok ${m}`);

// 1. "Jaghatai Khan": French Wikipedia was read for an English question.
const khan = [
  { rank: 1, title: 'Jaghatai Khan — Wikipédia', url: 'https://fr.wikipedia.org/wiki/Jaghatai_Khan' },
  { rank: 2, title: 'Jaghatai Khan | Warhammer 40k Wiki | Fandom', url: 'https://warhammer40k.fandom.com/wiki/Jaghatai_Khan' },
  { rank: 3, title: 'Jaghatai Khan - Lexicanum', url: 'https://wh40k.lexicanum.com/wiki/Jaghatai_Khan' },
  { rank: 4, title: 'Jaghatai Khan', url: 'https://warhammer40k.fandom.com/fr/wiki/Jaghatai_Khan' },
];
const read = pagesToRead(rankResults(khan, 'Jaghatai Khan')).map((r) => new URL(r.url).hostname);
assert.deepEqual(read, ['wh40k.lexicanum.com', 'warhammer40k.fandom.com']);
assert(!read.includes('fr.wikipedia.org'));
assert.equal(otherLanguage('https://fr.wikipedia.org/wiki/X', 'Qui est Jaghatai Khân ?'), false, 'a question in French keeps French pages');
assert.equal(pagesToRead(rankResults([khan[0]], 'Jaghatai Khan')).length, 1, 'still read when it is all there is');
ok('"Jaghatai Khan": English pages read first; French ones only when nothing else is (or the question is French)');

// 2. "how many bones in the adult human body": only dictionary.com was read; the wikis' search found nothing.
const asked = [];
const wikiFetch = async (url) => {
  const q = new URL(url).searchParams.get('srsearch'); asked.push(q);
  const hits = q === 'bones adult' ? [{ title: 'Human skeleton', snippet: 'An adult human skeleton has 206 bones' }] : [];
  return new Response(JSON.stringify({ query: { search: hits } }), { status: 200, headers: { 'content-type': 'application/json' } });
};
const hits = await wikiSearch('how many bones in the adult human body', { fetchImpl: wikiFetch });
assert.deepEqual(asked, ['how many bones in the adult human body', 'bones adult human', 'bones adult']);
assert.equal(hits[0]?.url, 'https://en.wikipedia.org/wiki/Human_skeleton');
assert.equal(keyTerms('how many bones in the adult human body', 2), 'bones adult');
ok('"how many bones": the wiki search tries two key words when three find nothing, and finds "Human skeleton"');

// 3. Nothing from any engine: the reference wikis' results are ranked and read, with their facts.
const engineNone = { name: 'web_search', description: 'search', execute: async () => 'No search results found for: "x". All search engines were unavailable or returned no results.' };
const pages = { 'https://en.wikipedia.org/wiki/Human_skeleton': '# Human skeleton\n\nThe adult human skeleton has 206 bones, though the number varies with age.' };
const fetchTool = { name: 'web_fetch', execute: async ({ url }) => pages[url] ?? (() => { throw new Error('no page'); })() };
const research = withResearch(engineNone, fetchTool, { wikis: (q, o) => wikiSearch(q, { ...o, fetchImpl: wikiFetch }) });
const text = String(await research.execute({ query: 'how many bones in the adult human body' }, { signal: new AbortController().signal }));
assert.match(text, /206 bones/, 'the fact reaches the answer');
assert.match(text, /en\.wikipedia\.org\/wiki\/Human_skeleton/, 'with its source');
ok('no engine results: the wikis answer, and the page read carries the fact and its source');
// Where a research's time went, reported (sidekick.mjs logs it as research_timing).
{
  let got = null;
  const timed = withResearch(engineNone, fetchTool, { wikis: (q, o) => wikiSearch(q, { ...o, fetchImpl: wikiFetch }), onTiming: (t) => { got = t; } });
  await timed.execute({ query: 'how many bones in the adult human body' }, { signal: new AbortController().signal });
  for (const k of ['searchMs', 'wikiMs', 'readMs', 'extractMs', 'buildMs', 'pages', 'read', 'chars']) assert.equal(typeof got?.[k], 'number', k);
  assert.equal(got.read, 1);
  ok('each research reports its engines, wikis, page reading, passage picking and building times');
}
{
  const { readFileSync } = await import('node:fs');
  const side = readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
  assert.match(side, /config\.provider === GLM \? \{ fetch: hostedTransport \}/, 'GLM requests go through the counted transport');
  assert.equal((side.match(/fetch: hostedTransport/g) ?? []).length, 2, 'both the full agent and the conversation agent');
  assert.match(side, /logLine\('prompt_parts'/); assert.match(side, /mark\('headers'\)/); assert.match(side, /mark\('firstReasoning'\)/);
  ok('GLM counted like local models (unreachable: 6 requests and 26 s before; now 3); prompt parts and headers logged');
}
{
  // Two of the three top sites refused (as on the live web): the next best page, on another site, is read as well.
  const search = { name: 'web_search', description: 'Search.', execute: async () => [
    '1. [Canberra, the Seat of Government](https://www.nca.gov.au/canberra)', '   The capital.', '',
    '2. [Australia - Britannica](https://www.britannica.com/place/Australia)', '   Australia.', '',
    '3. [Capital punishment in Australia - Wikipedia](https://en.wikipedia.org/wiki/Capital_punishment_in_Australia)', '   Abolished.', '',
    '4. [List of Australian capital cities - Wikipedia](https://en.wikipedia.org/wiki/List_of_Australian_capital_cities)', '   Canberra, the capital of Australia.', '', '(4 results from Bing)'].join('\n') };
  const asked = [];
  const fetch2 = { name: 'web_fetch', execute: async ({ url }) => { asked.push(url); if (/nca|britannica/.test(url)) throw new Error('HTTP 403 Forbidden'); return /List_of_Australian/.test(url) ? `# Canberra\n\nCanberra is the capital city of Australia, chosen in 1908 as a compromise between Sydney and Melbourne. ${'More about the capital. '.repeat(20)}` : `# Capital punishment in Australia\n\nCapital punishment was abolished in 1985. ${'Law history. '.repeat(30)}`; } };
  let timing = null;
  const r = withResearch(search, fetch2, { wikis: async () => [], onTiming: (t) => { timing = t; } });
  const out = String(await r.execute({ query: 'capital of Australia' }, {}));
  assert.ok(asked.some((u) => /List_of_Australian_capital_cities/.test(u)), `the fourth page, a second page of a site that worked, was read: ${asked.join(', ')}`);
  assert.match(out, /Canberra is the capital city of Australia/);
  assert.equal(timing.secondWave, 1);
  ok('when fewer than two pages could be read, the next best pages are read too, from a site that worked but not one that failed (found on the live web)');
}
console.log('research round 4 tests: passed');
