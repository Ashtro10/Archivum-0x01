// CLU: SearXNG as an optional search engine (research.mjs): its JSON results join the engines' before ranking, with
// dates kept; nothing is asked of it unless one is configured; a SearXNG that fails leaves the search as it was.
import assert from 'node:assert/strict';
import { searxngSearch, withResearch } from '../research.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const sx = { results: [{ title: 'International Space Station - NASA', url: 'https://www.nasa.gov/international-space-station/', content: 'The ISS... first module Zarya launched 20 November 1998.', publishedDate: '2024-03-01T00:00:00' }, { title: 'bad', url: 'javascript:alert(1)' }] };
const calls = [];
const fetchSx = async (url) => { calls.push(url); return { ok: true, json: async () => sx }; };
const r = await searxngSearch('ISS first module', { base: 'http://127.0.0.1:8888/', fetchImpl: fetchSx });
assert.deepEqual(r.map((x) => [x.url, x.engine, x.date]), [['https://www.nasa.gov/international-space-station/', 'SearXNG', '2024-03-01T00:00:00']]);
assert.equal(calls[0], 'http://127.0.0.1:8888/search?format=json&q=ISS%20first%20module');
assert.deepEqual(await searxngSearch('x', { base: null, fetchImpl: fetchSx }), []);
assert.deepEqual(await searxngSearch('x', { base: 'http://127.0.0.1:1', fetchImpl: async () => { throw new Error('down'); } }), []);
ok('SearXNG results are read from its JSON API (only http(s) links, dates kept); none configured or down: nothing');

const engines = { name: 'web_search', description: 'Search.', execute: async () => '1. [Zarya - Wikipedia](https://en.wikipedia.org/wiki/Zarya)\n   The first module of the ISS.\n\n(1 results from DuckDuckGo)' };
let n = 0;
const tool = withResearch(engines, null, { wikis: async () => [], searxng: () => 'http://127.0.0.1:8888', searxngFetch: async (u) => { n++; return fetchSx(u); } });
const out = await tool.execute({ query: 'ISS first module' }, {});
const text = typeof out === 'string' ? out : out.content;
assert.match(text, /nasa\.gov\/international-space-station/); assert.match(text, /en\.wikipedia\.org\/wiki\/Zarya/); assert.match(text, /and 1 from SearXNG/); assert.equal(n, 1);
const plain = withResearch(engines, null, { wikis: async () => [], searxngFetch: async () => { throw new Error('should not be called'); } });
assert.doesNotMatch(String((await plain.execute({ query: 'ISS' }, {}))?.content ?? ''), /SearXNG/);
ok('configured, SearXNG runs beside the engines and its results are ranked with theirs; not configured, it is never called');
{
  // Community pages only from the engines: the reference wikis are still asked, though SearXNG found a NASA page.
  let wikiAsked = 0;
  const weak = { name: 'web_search', description: 'Search.', execute: async () => '1. [Some forum](https://forum.example.com/t/1)\n   chatter\n\n(1 results from Bing)' };
  const t2 = withResearch(weak, null, { wikis: async () => { wikiAsked++; return []; }, searxng: () => 'http://127.0.0.1:8888', searxngFetch: fetchSx });
  await t2.execute({ query: 'ISS first module' }, {});
  assert.equal(wikiAsked, 1);
  ok("SearXNG's results don't keep the reference wikis out when the engines found only weak pages (found on the live web)");
}
console.log('SearXNG tests: passed');
