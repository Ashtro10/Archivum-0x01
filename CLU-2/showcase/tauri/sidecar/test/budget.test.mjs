// CLU performance overhaul (stage 1): deadlines by what is being waited for (budget.mjs). The reading limit follows the
// prompt's size and the model's measured speed, within bounds; writing has a short gap limit; a tool pauses the
// watchdog and reading starts again after it; the app's search before the answer is bounded. Run: npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PREFLIGHT, WRITING_GAP_MS, createReadRates, phasedWatch, providerBudget, readLimit } from '../budget.mjs';

const ok = (m) => console.log(`  ok ${m}`);
// Reading limits: a 600-token chat on this computer at 60 tok/s waits ~36 s (min 45 s); a 12k-token agent prompt at
// 60 tok/s ~340 s; at 40 tok/s (nothing measured) 500 s; never past 10 min; online 60-150 s.
assert.equal(readLimit({ local: true, tokens: 600, tps: 60 }), 45_000);
// CLU Phase 9: on this computer a learned rate faster than the default doesn't shorten the limit (a cached request
// measured thousands of tokens a second, and the next long one got 61 s); a slower one still lengthens it.
assert.equal(readLimit({ local: true, tokens: 12_000, tps: 60 }), 500_000);
assert.equal(readLimit({ local: true, tokens: 12_450, tps: 5000 }), 518_000);
assert.equal(readLimit({ local: true, tokens: 12_000, tps: 20 }), 600_000, 'a slower model still gets longer');
assert.equal(readLimit({ local: false, tokens: 12_450, tps: 5000 }), 60_000, 'online is unchanged');
assert.equal(readLimit({ local: true, tokens: 12_000 }), 500_000);
assert.equal(readLimit({ local: true, tokens: 50_000, tps: 20 }), 600_000);
assert.equal(readLimit({ local: false, tokens: 12_000 }), 68_000);
assert.equal(readLimit({ local: false, tokens: 200_000, tps: 400 }), 150_000);
// CLU Phase 9: a model on this computer gets 5 minutes of quiet once writing (Ollama sends a tool call whole); online stays 45 s.
assert.deepEqual([WRITING_GAP_MS.local, WRITING_GAP_MS.online, PREFLIGHT.searchMs, PREFLIGHT.alsoMs], [300_000, 45_000, 15_000, 10_000]);
ok('reading limits follow the prompt and the measured speed, bounded; writing gaps and the pre-answer search are short');

// Learned rates: an average per model; tiny samples ignored.
const rates = createReadRates();
assert.equal(rates.seen('m', 6000, 100_000), 60);
assert.equal(Math.round(rates.seen('m', 6000, 50_000)), 84);
assert.equal(rates.seen('m', 50, 1000), null);
assert.equal(rates.get('other'), null);
ok('the reading speed is learned per model from each first token');

// The watchdog's phases, on a fake clock.
const fired = []; const firsts = [];
let t = 0; const timers = [];
const realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout;
globalThis.setTimeout = (fn, ms) => { const h = { fn, at: t + ms }; timers.push(h); return h; };
globalThis.clearTimeout = (h) => { const i = timers.indexOf(h); if (i >= 0) timers.splice(i, 1); };
const tick = (ms) => { t += ms; for (const h of timers.slice()) if (h.at <= t) { timers.splice(timers.indexOf(h), 1); h.fn(); } };
const w = phasedWatch({ readMs: () => 100_000, gapMs: 10_000, onStall: (p) => fired.push(p), onFirst: (ms) => firsts.push(ms), now: () => t });
tick(90_000); assert.deepEqual(fired, [], 'still reading');
w.event({ type: 'text_delta' }); assert.equal(w.phase, 'writing'); assert.deepEqual(firsts, [90_000]);
tick(9_000); w.event({ type: 'text_delta' }); tick(9_000); assert.deepEqual(fired, [], 'writing, tokens arriving');
w.event({ type: 'tool_call_start', toolCallId: 'a' }); tick(500_000); assert.deepEqual(fired, [], 'a tool pauses it');
w.event({ type: 'tool_call_end', toolCallId: 'a' }); assert.equal(w.phase, 'reading', 'reading the tool result');
tick(50_000); assert.deepEqual(fired, [], 'the reading limit again, not the writing gap');
w.event({ type: 'model_activity' }); assert.deepEqual(firsts, [90_000, 50_000]);
tick(10_001); assert.deepEqual(fired, ['writing'], 'a writing model quiet past the gap: stalled');
const w2 = phasedWatch({ readMs: () => 30_000, gapMs: 10_000, onStall: (p) => fired.push(p), now: () => t });
tick(30_001); assert.deepEqual(fired, ['writing', 'reading']);
w2.stop();
globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear;
ok('watchdog: reading until the first token (and after a tool), writing gaps after; tools pause it; each limit fires');

const side = readFileSync(fileURLToPath(new URL('../sidekick.mjs', import.meta.url)), 'utf8');
assert.match(side, /AbortSignal\.timeout\(PREFLIGHT\.searchMs\)/); assert.match(side, /AbortSignal\.timeout\(PREFLIGHT\.alsoMs\)/);
assert(!/AbortSignal\.timeout\(45_000\)/.test(side), 'the 45 s pre-answer search wait is gone');
assert.match(side, /watch = phasedWatch\(\{/);
assert.match(side, /started answering, then stopped for/, 'a writing stall says so');
ok('wired: the pre-answer search is bounded; the request watchdog has phases; the message tells reading from writing');
assert.match(side, /const retries = viaFcc\(\) \? retryBudget\(\{ max: 1 \}\) : retryBudget\(\);/);
ok('one retry budget: through Free Claude Code (which tries twice itself) the agent retries once');
// Stage 4: the screenshot cap follows where the model runs (1024 px on this computer, 1568 online).
const toolsSrc = readFileSync(fileURLToPath(new URL('../tools.mjs', import.meta.url)), 'utf8');
assert.match(side, /shotMax: \(\) => \(onThisComputer\(\) \? 1024 : 1568\)/);
assert.match(toolsSrc, /hands\('capture', file, spec, String\(max\)\)/);
assert.match(toolsSrc, /\$\{Number\(shotMax\(\)\) \|\| 1568\}\.0\/\[Math\]::Max/, 'the Windows capture uses the cap');
assert(!/'1568'\)/.test(toolsSrc), 'no fixed 1568 for the helper');
ok('screenshots: 1024 px for a model on this computer, 1568 px online (helper, Windows and macOS paths)');
// Round 3: the provider budget (failed responses counted as they come, the library's own retries included).
{
  const b = providerBudget();
  assert.equal(b.failed(429), null); assert.equal(b.failed(429), null);
  const e = b.failed(429); assert.equal(e.retryGaveUp, true); assert.equal(e.reason, 'rate_limit'); assert.match(e.message, /Gave up after 3 tries: rate limit reached/);
  const d = providerBudget(); d.failed('drop'); d.failed('drop'); assert.equal(d.failed('drop').reason, 'stream_stall');
  let t = 0; const l = providerBudget({ local: true, now: () => t });
  for (const at of [0, 2000, 6000, 14000, 30000]) { t = at; assert.equal(l.failed(503), null, `a model loading: ${at} ms`); }
  t = 46_000; assert.equal(l.failed(503).reason, 'provider_error', 'past 45 s of 503s: given up');
  assert.equal(providerBudget().error(), null); const x = providerBudget(); x.failed(502); assert.match(x.error().message, /502/);
  ok('provider budget: 3 failed responses (429, 5xx, a dropped connection); a local 503 (loading) gets 45 s');
}
{
  const fired = []; let t2 = 0; const timers = [];
  const rs = globalThis.setTimeout, rc = globalThis.clearTimeout;
  globalThis.setTimeout = (fn, ms) => { const h = { fn, at: t2 + ms }; timers.push(h); return h; };
  globalThis.clearTimeout = (h) => { const i = timers.indexOf(h); if (i >= 0) timers.splice(i, 1); };
  const tick = (ms) => { t2 += ms; for (const h of timers.slice()) if (h.at <= t2) { timers.splice(timers.indexOf(h), 1); h.fn(); } };
  const w = phasedWatch({ readMs: () => 45_000, gapMs: 60_000, onStall: (p) => fired.push(p), now: () => t2 });
  tick(20_000); w.event({ type: 'retry' }); assert.equal(w.phase, 'reading', 'a retry is not the model writing');
  tick(25_001); assert.deepEqual(fired, ['reading'], 'and it does not reset the reading limit');
  globalThis.setTimeout = rs; globalThis.clearTimeout = rc;
  ok('watchdog: the library retrying neither counts as writing nor resets the limit');
}
const side3 = readFileSync(fileURLToPath(new URL('../sidekick.mjs', import.meta.url)), 'utf8');
assert.match(side3, /if \(r\.status === 429 \|\| r\.status >= 500\) onProviderFail\?\.\(r\.status\)/, 'every response from the model server is checked');
assert.match(side3, /if \(gaveUp\) throw gaveUp;/, 'a request the budget ended fails with its message');
ok('wired: responses checked in the transport; a give-up shows its own message');
console.log('budget (performance stage 1) tests: passed');
