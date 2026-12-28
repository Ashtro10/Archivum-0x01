// CLU round 3: patches to dependencies, applied after `npm ci` (package.json postinstall), so the bundle the app ships
// (bundle.sh) is built from patched code. Each patch names the exact text it replaces (by SHA-256) and stops the
// install if that text isn't there, so a dependency update can't silently undo or mangle a fix. Idempotent.
//
// websearch-race: GG Coder's web_search tried its five engines one after another, each allowed 8 s (and the whole
// search 40 s): an engine that hung or answered with a block page cost seconds before the next was even tried. Now the
// engines are raced with a stagger: the first starts at once, the next when one fails or after 1.5 s without an
// answer; the first with results wins and the others are cancelled. Same engines, order, parsers, network policy and
// per-engine limit; the whole search has 12 s; cancelling the request cancels every engine.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MARK = '/* CLU patch: websearch-race v2 */';
const OURS = '/* CLU patch: websearch-race'; // any version of ours: replaced by the current one
const FILE = path.join(HERE, '..', 'node_modules', '@kenkaiiii', 'ggcoder', 'dist', 'tools', 'web-search.js');
const sha = (s) => createHash('sha256').update(s).digest('hex');

const RACE = `async function performSearch(query, maxResults, filters, signal, getNetworkPolicy) {
    ${MARK}
    const HEDGE_MS = 1500, FUSE_MS = 1200;
    // v2 (CLU round 4): a first answer with few results waits up to FUSE_MS for one more engine and the two are merged
    // (duplicates dropped), so a thin or poor first answer isn't all the ranking gets; a full one returns at once.
    const keyOf = (u) => { try { const x = new URL(String(u)); return (x.hostname.replace(/^www[.]/, "") + x.pathname.replace(/[/]+$/, "") + x.search).toLowerCase(); } catch { return String(u).toLowerCase(); } };
    const merge = (a, b) => {
        const seen = new Set(a.results.map((r) => keyOf(r.url)));
        const more = b.results.filter((r) => !seen.has(keyOf(r.url)));
        return more.length ? { ...a, results: [...a.results, ...more].slice(0, Math.max(maxResults, 8)), engine: \`\${a.engine} + \${b.engine}\` } : a;
    };
    const unavailableEngines = [];
    const stop = new AbortController();
    const all = AbortSignal.any([signal, stop.signal]);
    // One engine: its results, or null (blocked, rate-limited, nothing found); throws when it fails.
    const attempt = async (engine) => {
        const startedAt = Date.now();
        try {
            const { url, headers, method, body } = buildRequest(engine, query, filters);
            const blocked = checkUrlPolicy(url, getNetworkPolicy);
            if (blocked) {
                unavailableEngines.push(engine);
                log("DEBUG", "web-search", "Search engine blocked by network allowlist", { engine });
                return null;
            }
            const attemptSignal = AbortSignal.any([all, AbortSignal.timeout(ENGINE_ATTEMPT_TIMEOUT_MS)]);
            const { data: html, statusCode } = await withNetworkPolicy(url, getNetworkPolicy, attemptSignal, (guardSignal) => fetchWithRetry(url, headers, guardSignal, method, body));
            if (isRateLimited(statusCode, html)) {
                unavailableEngines.push(engine);
                log("DEBUG", "web-search", "Search engine unavailable", { engine, status: String(statusCode), reason: "rate-limited", duration: \`\${Date.now() - startedAt}ms\` });
                return null;
            }
            const results = parseSearchResults(engine, html);
            const filteredResults = filterSearchResults(results, maxResults, filters, query);
            log("INFO", "web-search", "Search engine attempt completed", { engine, status: String(statusCode), parser: results.length > 0 ? "dom-or-regex" : "none", results: String(filteredResults.results.length), duration: \`\${Date.now() - startedAt}ms\` });
            return filteredResults.results.length > 0 ? { results: filteredResults.results, engine, stats: filteredResults.stats } : null;
        }
        catch (error) {
            unavailableEngines.push(engine);
            log("DEBUG", "web-search", "Search engine attempt failed", { engine, error: error instanceof Error ? error.message : String(error), duration: \`\${Date.now() - startedAt}ms\` });
            throw error;
        }
    };
    return await new Promise((resolve, reject) => {
        let next = 0, live = 0, settled = false, timer = null, got = null, fuseTimer = null, none = null;
        const end = (fn, v) => { if (settled) return; settled = true; clearTimeout(timer); clearTimeout(fuseTimer); signal.removeEventListener("abort", none); stop.abort(); fn(v); };
        const found = (r) => {
            if (got) return end(resolve, merge(got, r));
            got = r;
            if (r.results.length >= Math.min(maxResults, 4)) return end(resolve, got);
            fuseTimer = setTimeout(() => end(resolve, got), FUSE_MS);
            if (live === 0) launch();
        };
        const launch = () => {
            clearTimeout(timer);
            if (settled) return;
            if (next >= ENGINES.length) {
                if (live === 0 && got) return end(resolve, got);
                if (live === 0) {
                    if (unavailableEngines.length === ENGINES.length) log("WARN", "web-search", "All search engines unavailable", { engines: unavailableEngines.join(",") });
                    end(resolve, { results: [], engine: "DuckDuckGo", stats: emptyFilterStats() });
                }
                return;
            }
            const engine = ENGINES[next++];
            live++;
            attempt(engine).then((r) => { live--; if (r) found(r); else launch(); }, () => { live--; if (!signal.aborted) launch(); });
            if (next < ENGINES.length) timer = setTimeout(launch, HEDGE_MS);
        };
        // signal is the whole search's deadline (cachedSearch; the caller's own Stop is handled there): when it passes,
        // the search ends with what it has, nothing, and says so, instead of an "aborted" error.
        // (Only while the search is still going: v1 logged this 12 s after every search, finished or not.)
        none = () => { if (settled) return; if (got) return end(resolve, got); log("WARN", "web-search", "Search deadline passed", { engines: unavailableEngines.join(",") }); end(resolve, { results: [], engine: "DuckDuckGo", stats: emptyFilterStats() }); };
        if (signal.aborted) return none();
        signal.addEventListener("abort", none, { once: true });
        launch();
    });
}
`;
const PATCHES = [
  { name: 'websearch-race', file: FILE, from: 'async function performSearch(', to: 'async function cachedSearch(', sha: '6f0636ca7e260e5138b4fb1331086592b6cee51b25aa6d1049de851176d6e596', text: RACE },
  { name: 'websearch-deadline', file: FILE, exact: 'const sharedSignal = AbortSignal.timeout(ENGINES.length * ENGINE_ATTEMPT_TIMEOUT_MS);', text: 'const sharedSignal = AbortSignal.timeout(12_000); /* CLU patch: websearch-deadline (was 40 s) */' },
];

let src = {};
for (const p of PATCHES) {
  const s = src[p.file] ??= fs.readFileSync(p.file, 'utf8');
  if (s.includes(p.text)) { console.log(`patch ${p.name}: already applied`); continue; }
  if (p.exact) {
    if (s.split(p.exact).length !== 2) throw new Error(`patch ${p.name}: the text it replaces isn't in ${p.file} exactly once (the dependency changed): not applied`);
    src[p.file] = s.replace(p.exact, p.text);
  } else {
    const a = s.indexOf(p.from), b = s.indexOf(p.to);
    const ours = a >= 0 && b > a && s.slice(a, b).includes(OURS); // an earlier version of this patch: replaced
    if (a < 0 || b < a || (!ours && sha(s.slice(a, b)) !== p.sha)) throw new Error(`patch ${p.name}: the code it replaces in ${p.file} has changed (the dependency was updated): not applied`);
    src[p.file] = s.slice(0, a) + p.text + s.slice(b);
  }
  console.log(`patch ${p.name}: applied`);
}
for (const [f, s] of Object.entries(src)) fs.writeFileSync(f, s);
