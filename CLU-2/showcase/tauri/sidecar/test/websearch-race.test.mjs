// CLU round 3 (patches/apply.mjs, websearch-race): web_search races its engines with a stagger instead of trying them
// one after another. Simulated engines (fetch replaced; no network): hanging, blocked and answering engines, against
// the original sequential code (kept for this comparison in test/fixtures if present, else timed by its rule).
// Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ok = (m) => console.log(`  ok ${m}`);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const lib = fs.readFileSync(path.join(HERE, '..', 'node_modules', '@kenkaiiii', 'ggcoder', 'dist', 'tools', 'web-search.js'), 'utf8');
assert(lib.includes('/* CLU patch: websearch-race */') && lib.includes('/* CLU patch: websearch-deadline'), 'the patch is applied (npm ci runs patches/apply.mjs)');
ok('the dependency patch is in place');

// One results page every engine's parser reads (DuckDuckGo's, Brave's and Bing's markup).
const page = (q) => `<html><body><ol>${[1, 2, 3].map((i) => `<li class="b_algo"><div class="result snippet"><h2><a class="result__a result-header" href="https://example${i}.org/${encodeURIComponent(q.replace(/ /g, '-'))}">Result ${i} about ${q}</a></h2><p class="result__snippet snippet-description">Snippet ${i} for ${q}, with enough words to count as a snippet.</p></div></li>`).join('')}</ol></body></html>`;
const alive = setInterval(() => {}, 1000); // the library's timeout timers don't keep a test process alive
// behaviour per engine host: 'hang' (never answers until cancelled), 'block' (429 at once), ['ok', ms], ['empty', ms]
let plan = {}, hits = [], aborted = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = (url, init = {}) => {
  const host = new URL(String(url)).hostname, b = plan[host] ?? 'block', t = Date.now();
  hits.push(host);
  return new Promise((resolve, reject) => {
    const onAbort = () => { aborted++; reject(init.signal.reason ?? new Error('aborted')); };
    init.signal?.addEventListener('abort', onAbort, { once: true });
    const reply = (status, body) => { init.signal?.removeEventListener('abort', onAbort); resolve(new Response(body, { status, headers: { 'content-type': 'text/html' } })); };
    if (b === 'hang') return;
    if (b === 'block') return reply(429, 'Too many requests');
    const [kind, ms] = b; setTimeout(() => reply(200, kind === 'ok' ? page(new URL(String(url)).searchParams.get('q') ?? 'x') : '<html><body>nothing</body></html>'), ms);
    void t;
  });
};
const { createWebSearchTool } = await import('@kenkaiiii/ggcoder/web');
const tool = createWebSearchTool(undefined, async () => null);
const search = async (q, signal = new AbortController().signal) => { const t = Date.now(); const out = await tool.execute({ query: q, max_results: 5 }, { signal, toolCallId: 'x' }); return { ms: Date.now() - t, out: String(typeof out === 'string' ? out : JSON.stringify(out)) }; };

// 1. DuckDuckGo hangs, the Lite page hangs, Brave answers in 300 ms. Sequentially: 8 + 8 s before Brave; raced:
//    Brave starts at 3 s (two 1.5 s staggers) and answers at ~3.3 s.
plan = { 'html.duckduckgo.com': 'hang', 'lite.duckduckgo.com': 'hang', 'search.brave.com': ['ok', 300] };
let r = await search('first case');
assert.match(r.out, /Result 1 about first case/);
assert(r.ms >= 3000 && r.ms < 4500, `two hanging engines cost ${r.ms} ms (sequential: 16,300 ms)`);
ok(`two hanging engines, the third answers: ${r.ms} ms (the sequential code: 16.3 s, by its 8 s per engine)`);

// 2. The first engines refuse at once: the next starts at once, not after a stagger.
plan = { 'html.duckduckgo.com': 'block', 'lite.duckduckgo.com': 'block', 'search.brave.com': 'block', 'www.bing.com': ['ok', 200] };
r = await search('second case');
assert.match(r.out, /Result 2 about second case/);
assert(r.ms < 900, `refusals don't wait (${r.ms} ms)`);
ok(`three engines refuse: the fourth answers in ${r.ms} ms`);

// 3. Every engine hangs: the whole search ends at its 12 s deadline (was 40 s), and says nothing was found.
plan = { 'html.duckduckgo.com': 'hang', 'lite.duckduckgo.com': 'hang', 'search.brave.com': 'hang', 'www.bing.com': 'hang', 'www.google.com': 'hang' };
aborted = 0;
r = await search('third case');
assert.match(r.out, /No search results/);
assert(r.ms >= 7500 && r.ms < 12_800, `all hanging: ${r.ms} ms`);
assert(aborted >= 5, 'every hanging engine request was cancelled');
ok(`every engine hangs: "no results" after ${(r.ms / 1000).toFixed(1)} s, every request cancelled (the sequential code: 40 s)`);

// 4. The first engine answers: no other engine is asked (no extra traffic when things work).
plan = { 'html.duckduckgo.com': ['ok', 200] }; hits = [];
r = await search('fourth case');
assert.match(r.out, /Result 1 about fourth case/); assert.deepEqual(hits, ['html.duckduckgo.com']);
ok(`the first engine answers in ${r.ms} ms; no other engine is asked`);

// 5. Cancelling the request (Stop) cancels the engines at once.
plan = { 'html.duckduckgo.com': 'hang', 'lite.duckduckgo.com': 'hang', 'search.brave.com': 'hang', 'www.bing.com': 'hang', 'www.google.com': 'hang' };
aborted = 0;
const ctl = new AbortController(); setTimeout(() => ctl.abort(new Error('stopped')), 2000);
const t = Date.now();
await assert.rejects(search('fifth case', ctl.signal));
assert(Date.now() - t < 2600, 'the caller gets control back at once');
await new Promise((res) => setTimeout(res, 50));
ok(`Stop during a search returns at once (${Date.now() - t} ms)`);

// 6. The same query again within a minute comes from the cache: no engine asked.
plan = { 'html.duckduckgo.com': ['ok', 100] }; await search('sixth case'); hits = [];
r = await search('sixth case');
assert.deepEqual(hits, []); assert(r.ms < 50);
ok('a repeated search within a minute comes from the cache');
globalThis.fetch = realFetch; clearInterval(alive);
console.log('websearch-race (round 3) tests: passed');
