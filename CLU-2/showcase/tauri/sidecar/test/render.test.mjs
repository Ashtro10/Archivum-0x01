// CLU: pages that need JavaScript (render.mjs) in research, against a local server: a static page read over HTTP, a
// page its scripts build (the browser renders it), a table, a redirect, a failing site, and a page the guard blocks
// (never rendered). A real headless Chromium stands in for Edge. Run: npm test
import assert from 'node:assert/strict';
import http from 'node:http';
import { findBrowser, htmlToText, needsRender, renderPage } from '../render.mjs';
import { readPage } from '../research.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const filler = 'The station orbits Earth and is crewed by astronauts from several countries, who run experiments there. '.repeat(8);
const pages = {
  '/static': `<html><body><h1>Zarya</h1><p>Zarya, the first module of the International Space Station, launched on 20 November 1998. ${filler}</p></body></html>`,
  '/js': `<html><body><div id="app">Loading…</div><script>setTimeout(() => { document.getElementById('app').innerHTML = '<h1>Unity</h1><p>Unity, the first US module, launched on 4 December 1998 on STS-88. ${filler}</p>'; }, 300);</script></body></html>`,
  '/table': '<html><body><table><tr><th>Module</th><th>Launched</th></tr><tr><td>Zarya</td><td>1998-11-20</td></tr><tr><td>Unity</td><td>1998-12-04</td></tr></table><script>1</script></body></html>',
};
const srv = http.createServer((req, res) => {
  if (req.url === '/redirect') { res.writeHead(302, { location: '/static' }); return res.end(); }
  if (req.url === '/broken') { res.writeHead(500); return res.end('oops'); }
  const p = pages[req.url]; if (!p) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': 'text/html' }); res.end(p);
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
// A plain fetch, as web_fetch does it (no scripts run), to markdown-ish text.
const fetchTool = { execute: async ({ url }) => { const r = await fetch(url); if (!r.ok) return `Error: HTTP ${r.status}`; return htmlToText(await r.text()); } };
const browser = findBrowser({ env: { ...process.env, CLU_BROWSER: process.env.CLU_BROWSER ?? '/opt/pw-browsers/chromium' } });
if (!browser) { console.log('  (no browser on this computer: rendering skipped)'); }
const render = browser ? (url, o) => renderPage(url, { ...o, browser, guard: async (u) => (/blocked/.test(u) ? 'Blocked for safety: test' : null) }) : null;

assert.match(htmlToText(pages['/table']), /Module \| Launched \|[\s\S]*Zarya \| 1998-11-20/);
assert.equal(needsRender('Loading…'), true); assert.equal(needsRender(filler), false);
ok('HTML to text keeps headings and table rows; a near-empty page is recognised as needing a browser');

const st = await readPage(fetchTool, `${base}/static`, {}, 8000, { render });
assert.match(st, /launched on 20 November 1998/);
const rd = await readPage(fetchTool, `${base}/redirect`, {}, 8000, { render });
assert.match(rd, /Zarya, the first module/, 'a redirect followed');
const br = await readPage(fetchTool, `${base}/broken`, {}, 8000, { render });
assert.ok(br === null || !/launched/.test(br), 'a failing site gives nothing, not a made-up page');
ok('a static page and a redirect read over HTTP; a failing site gives nothing');
if (browser) {
  const plain = await fetchTool.execute({ url: `${base}/js` });
  assert.doesNotMatch(plain, /Unity/, 'over HTTP the script-built page is empty');
  const t0 = Date.now();
  const js = await readPage(fetchTool, `${base}/js`, {}, 12000, { render });
  assert.match(js, /Unity, the first US module, launched on 4 December 1998/);
  const ms = Date.now() - t0;
  assert.equal(await renderPage(`${base}/blocked`, { browser, guard: async () => 'Blocked for safety: test' }), null, 'the guard is asked before any browser starts');
  ok(`a page its scripts build: rendered by the computer's browser (${ms} ms), then closed; a blocked URL never rendered`);
}
srv.close();
console.log('render tests: passed');
