// CLU subsystem 7 (the original CLU's console, CORE_UI.md: hands/console.*, served by hands.mjs): the page and its
// files are served; CLU's data needs the session token; the live event stream takes the token only in ?token= on
// /v1/events (EventSource can't send headers) and nowhere else; ask and stop reach CLU's own queue and stop; empty asks
// are refused; the console's views; events reach open consoles only; the sidecar forwards request events, never audio;
// the page follows CORE_UI's colour rule in its stylesheet. Run: npm test
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHandsServer } from '../hands.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const src = (f) => readFileSync(fileURLToPath(new URL(`../${f}`, import.meta.url)), 'utf8');
const req = (port, p, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { Host: `127.0.0.1:${port}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers } }, (res) => {
    const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(c).toString() }));
  });
  r.on('error', reject); if (body) r.write(JSON.stringify(body)); r.end();
});
const asked = []; let stopped = 0;
const pack = { file: () => null, status: () => ({ installed: false }) };
const srv = createHandsServer({ dir: new URL('../hands/', import.meta.url), pack,
  views: { status: () => ({ state: 'ready' }), agenda: () => ({ items: [] }), device: async () => ({}), conversation: () => ({ turns: [{ role: 'user', text: 'hi' }] }), memory: (q) => ({ q, total: 2, items: [] }), diary: (q) => ({ q, total: 1, items: [] }), tools: () => ({ list: [{ name: 'read_file' }] }) },
  actions: { ask: (t) => asked.push(t), stop: () => { stopped++; } } });
const { url, port } = await srv.start('/console');
assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/console#code=[\w-]{20,}$/);
for (const p of ['/console', '/console.css', '/console.js']) { const r = await req(port, p); assert.equal(r.status, 200, p); assert.match(r.headers['content-security-policy'], /default-src 'none'/); }
const token = JSON.parse((await req(port, '/v1/session', { method: 'POST', body: { code: /#code=([\w-]+)$/.exec(url)[1] } })).body).token;
const auth = { Authorization: `Bearer ${token}` };
ok('the console page, its files and a one-time code, as for Hands');

for (const p of ['/v1/conversation', '/v1/memory', '/v1/tools', '/v1/events']) assert.equal((await req(port, p)).status, 401, p);
assert.equal((await req(port, `/v1/memory?token=${token}`)).status, 401, 'the query token works only for the event stream');
assert.equal((await req(port, '/v1/ask', { method: 'POST', body: { text: 'hi' } })).status, 401);
assert.deepEqual(JSON.parse((await req(port, '/v1/memory?q=tea', { headers: auth })).body), { q: 'tea', total: 2, items: [] });
assert.deepEqual(JSON.parse((await req(port, '/v1/diary?q=demo', { headers: auth })).body).q, 'demo');
assert.equal(JSON.parse((await req(port, '/v1/conversation', { headers: auth })).body).turns.length, 1);
assert.equal(JSON.parse((await req(port, '/v1/tools', { headers: auth })).body).list[0].name, 'read_file');
ok('CLU\'s data only with the session token; views for chat, memory, diary and tools');

assert.equal((await req(port, '/v1/ask', { method: 'POST', headers: auth, body: { text: '   ' } })).status, 400, 'nothing to send');
assert.equal((await req(port, '/v1/ask', { method: 'POST', headers: auth, body: { text: `  ${'x'.repeat(9000)}` } })).status, 202);
assert.equal(asked[0].length, 8000, 'trimmed and capped');
assert.equal((await req(port, '/v1/stop', { method: 'POST', headers: auth })).status, 200); assert.equal(stopped, 1);
assert.equal((await req(port, '/v1/ask', { method: 'POST', headers: { ...auth, Origin: 'http://evil.example' }, body: { text: 'rm' } })).status, 403, 'another site can\'t ask');
ok('ask goes to CLU\'s queue (empty refused, capped), stop to CLU\'s stop; another site\'s page refused');

assert.equal(srv.watching, false); srv.emit({ kind: 'say', text: 'nobody listening' });
const got = await new Promise((resolve, reject) => {
  const r = http.get({ host: '127.0.0.1', port, path: `/v1/events?token=${token}`, headers: { Host: `127.0.0.1:${port}` } }, (res) => {
    let b = ''; res.on('data', (c) => { b += c; if (b.includes('streamed')) { r.destroy(); resolve(b); } });
    setTimeout(() => { assert.equal(srv.watching, true); srv.emit({ kind: 'agent', e: { type: 'text', text: 'streamed' } }); }, 100);
  }); r.on('error', (e) => (e.code === 'ECONNRESET' ? null : reject(e)));
});
assert.match(got, /data: \{"kind":"agent","e":\{"type":"text","text":"streamed"\}\}/);
ok('the live stream: only to open consoles, with the token in its query');

const side = src('sidekick.mjs');
const tap = side.slice(side.indexOf('function consoleTap'), side.indexOf('const ob = '));
assert(!/pcm/.test(tap.replace(/msg\.pcm\)/, '')), 'never the audio');
assert.match(tap, /msg\.kind === 'speech' && msg\.pcm\) handsServer\.emit\(\{ kind: 'speech', state: 'speaking' \}\)/);
assert.match(side, /ask: \(text\) => \{ lastUserAt = Date\.now\(\); enqueue\(text\); \}/);
assert.match(side, /stop: \(\) => onMenu\('stop', 'console'\)/);
ok('the sidecar sends request events (never audio), and asks through its normal queue');

// CORE_UI's colour rule, in the stylesheet: every colour is a blue between hue 170 and 215 (or a grey/near-black).
const css = src('hands/console.css');
const hue = (r, g, b) => { const mx = Math.max(r, g, b), mn = Math.min(r, g, b); if (mx - mn < 12) return null; let h = mx === r ? ((g - b) / (mx - mn)) % 6 : mx === g ? (b - r) / (mx - mn) + 2 : (r - g) / (mx - mn) + 4; h *= 60; return h < 0 ? h + 360 : h; };
const cols = [...css.matchAll(/#([0-9a-f]{6})\b/gi)].map((m) => [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)])
  .concat([...css.matchAll(/rgba?\((\d+), (\d+), (\d+)/g)].map((m) => [+m[1], +m[2], +m[3]]));
for (const c of cols) { const h = hue(...c); assert(h == null || (h >= 170 && h <= 215), `off-blue ${c}`); }
assert.match(css, /\.keyboard\[hidden\] \{ display: none; \}/, 'the keyboard starts hidden on a PC');
assert.match(css, /prefers-reduced-motion: reduce/);
ok('blue only (hue 170–215), keyboard hidden until asked, no motion with reduced motion');

srv.stop();
console.log('console (subsystem 7) tests: passed');
