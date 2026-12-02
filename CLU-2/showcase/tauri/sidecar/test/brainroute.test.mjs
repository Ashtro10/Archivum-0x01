// CLU 2: which brain answers (brainroute.mjs): GLM online, the model on this computer offline. Health checks with
// stand-ins for DNS and HTTP: no internet, GLM unreachable, key refused, rate limit, quota, model missing; caching and
// backoff; the decision; the status line. Run: npm test
import assert from 'node:assert/strict';
import { DEFAULT_ONLINE_MODEL, GLM_VISION_MODEL, HEALTH, classifyAnswer, createGlmHealth, decide, probeGlm, retryAfter, statusLabel } from '../brainroute.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const answer = (status, body = '', headers = {}) => async () => new Response(body, { status, headers });
const dnsOk = async () => ({ address: '1.2.3.4' });
const dnsNone = async () => { const e = new Error('getaddrinfo ENOTFOUND'); e.code = 'ENOTFOUND'; throw e; };
const onlyRef = async (h) => { if (h === 'example.com') return {}; return dnsNone(); };
const refused = async () => { const e = new TypeError('fetch failed'); e.cause = { code: 'ECONNREFUSED' }; throw e; };

// 1. Telling the causes apart (no model request: DNS, then GET /models).
{
  assert.deepEqual(await probeGlm({ key: null }), { state: 'nokey' });
  assert.equal((await probeGlm({ key: 'k', lookup: dnsNone })).state, 'offline', 'nothing resolves: no internet');
  assert.equal((await probeGlm({ key: 'k', lookup: onlyRef })).state, 'unreachable', 'the internet works but GLM\'s host doesn\'t resolve');
  assert.equal((await probeGlm({ key: 'k', lookup: dnsOk, fetchImpl: refused })).state, 'unreachable', 'resolves, refuses connections; other names resolve');
  assert.equal((await probeGlm({ key: 'k', lookup: async (h) => (h === 'example.com' ? dnsNone() : {}), fetchImpl: refused })).state, 'offline', 'resolves from cache, but nothing else does');
  const seen = [];
  const good = await probeGlm({ key: 'secret-key', endpoint: 'https://api.z.ai/api/paas/v4/', lookup: dnsOk, fetchImpl: async (url, o) => { seen.push({ url, auth: o.headers.authorization }); return new Response('{"data":[]}', { status: 200 }); } });
  assert.deepEqual(good, { state: 'ok', verified: true });
  assert.deepEqual(seen, [{ url: 'https://api.z.ai/api/paas/v4/models', auth: 'Bearer secret-key' }], 'one GET /models: no chat request, no tokens');
  assert.equal((await probeGlm({ key: 'k', lookup: dnsOk, fetchImpl: answer(401, '{"error":"invalid api key"}') })).state, 'auth', 'a refused key is not an outage');
  assert.equal((await probeGlm({ key: 'k', lookup: dnsOk, fetchImpl: answer(403) })).state, 'auth');
  const limited = await probeGlm({ key: 'k', lookup: dnsOk, fetchImpl: answer(429, '{"error":{"code":"1302","message":"Rate limit reached"}}', { 'retry-after': '20' }), now: () => 1000 });
  assert.equal(limited.state, 'limit'); assert.equal(limited.until, 21_000);
  assert.equal((await probeGlm({ key: 'k', lookup: dnsOk, fetchImpl: answer(429, '{"error":{"code":"1113","message":"Insufficient balance or no resource package"}}') })).state, 'credit', 'quota used up is its own state');
  assert.equal((await probeGlm({ key: 'k', lookup: dnsOk, fetchImpl: answer(402) })).state, 'credit');
  assert.equal((await probeGlm({ key: 'k', lookup: dnsOk, fetchImpl: answer(503) })).state, 'down');
  assert.deepEqual(classifyAnswer(404, ''), { state: 'ok', verified: false, detail: 'HTTP 404 on /models' }, 'no /models route: reachable, the key checked by the first request');
  assert.equal((await probeGlm({ key: 'k', endpoint: 'not a url' })).state, 'unreachable');
  assert.equal(retryAfter('5', 0), 5000); assert.equal(retryAfter(null), null);
  ok('no internet / GLM unreachable / key refused / rate limit / quota / GLM failing are told apart, with no model request');
}

// 2. Caching and backoff: a good result is trusted for a while; failures wait longer each time; a refused key waits
//    until the key changes; concurrent checks share one probe.
{
  let t = 0, calls = 0, next = { state: 'ok', verified: true };
  const h = createGlmHealth({ now: () => t, probe: async () => { calls++; return next; } });
  await h.check(); assert.equal(calls, 1); assert.equal(h.usable(), true);
  t = HEALTH.okFor - 1; await h.check(); assert.equal(calls, 1, 'cached while fresh');
  t = HEALTH.okFor + 1; next = { state: 'unreachable' }; await h.check(); assert.equal(calls, 2); assert.equal(h.usable(), false);
  assert.equal(h.dueIn(), HEALTH.backoff[0]);
  t += 1000; await h.check(); assert.equal(calls, 2, 'not again until the backoff passes');
  t += HEALTH.backoff[0]; await h.check(); assert.equal(calls, 3);
  assert.equal(h.dueIn(), HEALTH.backoff[1], 'longer the second time');
  t += HEALTH.backoff[1]; next = { state: 'auth' }; await h.check(); assert.equal(h.record().state, 'auth');
  assert.equal(h.dueIn(), null, 'a refused key isn\'t checked on a timer');
  t += 60 * 60_000; await h.check({ keyStamp: null }); assert.equal(calls, 4, 'same key: not checked again');
  next = { state: 'ok', verified: true }; await h.check({ keyStamp: 'new-key' }); assert.equal(calls, 5, 'a new key is checked at once');
  assert.equal(h.usable(), true);
  // One probe for several waiting requests.
  let release; next = new Promise((r) => { release = r; });
  t += HEALTH.okFor + 1;
  const both = Promise.all([h.check(), h.check()]); release({ state: 'ok', verified: true }); await both; assert.equal(calls, 6);
  // What real requests find counts too: a 401 from a chat request, a network failure checked at the next request.
  h.noteFailure('auth'); assert.equal(h.record().state, 'auth'); assert.equal(h.usable(), false);
  h.noteFailure('down'); assert.equal(h.dueIn(), 0, 'a network failure: checked again at the next request');
  h.noteFailure('limit', t + 30_000); assert.equal(h.dueIn(), 30_000, 'a limit: not before it resets');
  h.noteSuccess(); assert.equal(h.usable(), true);
  ok('cached when good; growing backoff when not; refused keys wait for a new key; one probe at a time; requests feed it');
}

// 3. The decision, at the start of a request.
{
  const glm = (o = {}) => ({ configured: true, usable: true, state: 'ok', runnable: () => true, ...o });
  const local = { provider: 'local', model: 'local/ollama/qwen3-vl:4b' };
  assert.deepEqual(decide({ glm: glm(), offline: local }), { use: 'glm', provider: 'glm', model: DEFAULT_ONLINE_MODEL, why: null });
  assert.equal(decide({ glm: glm({ usable: false, state: 'offline' }), offline: local }).use, 'local', 'no internet: local');
  assert.equal(decide({ glm: glm({ usable: false, state: 'unreachable' }), offline: local }).why, 'unreachable');
  assert.equal(decide({ glm: glm({ usable: false, state: 'auth' }), offline: local }).use, 'local', 'refused key: local');
  assert.equal(decide({ glm: glm({ usable: false, state: 'credit' }), offline: local }).use, 'local', 'quota: local');
  assert.deepEqual(decide({ glm: { configured: false }, offline: local }), { use: 'local', provider: 'local', model: local.model, why: 'nokey' }, 'not set up: never GLM (never a paid provider they didn\'t set up)');
  assert.equal(decide({ glm: glm({ usable: false, state: 'offline' }), offline: null }).use, 'none', 'neither: a clear "none"');
  // Screen work goes to the GLM model that sees images; a key that can't run the picked model uses one that can.
  assert.equal(decide({ glm: glm(), offline: local, needsVision: true, sees: (id) => id === GLM_VISION_MODEL }).model, GLM_VISION_MODEL);
  assert.equal(decide({ glm: glm({ runnable: (id) => id !== 'glm-5.3' }), offline: local }).model, GLM_VISION_MODEL, 'Coding Plan key: GLM-5.3 isn\'t on it');
  assert.equal(decide({ glm: glm({ runnable: () => false }), offline: local }).use, 'local', 'no GLM model runs on this key: local');
  assert.equal(decide({ glm: glm(), online: 'glm-5.2', offline: local }).model, 'glm-5.2', 'another version, picked in settings');
  ok('GLM when set up and usable, else the local model, else none; screen work to the GLM model that sees');
}

// 4. The status line.
{
  assert.equal(statusLabel({ use: 'glm', modelName: 'GLM-5.3' }), 'ONLINE — GLM-5.3');
  assert.equal(statusLabel({ use: 'glm', modelName: 'GLM-5.3-Flash' }), 'ONLINE — GLM-5.3-Flash');
  assert.equal(statusLabel({ use: 'local', modelName: 'qwen3-vl:4b', server: 'Ollama', state: 'offline' }), 'OFFLINE — Ollama / qwen3-vl:4b');
  assert.equal(statusLabel({ use: 'local', modelName: 'qwen3-vl:4b', server: 'Ollama', state: 'auth' }), 'GLM UNAVAILABLE — LOCAL MODE ACTIVE (the GLM key was refused) — Ollama / qwen3-vl:4b');
  assert.equal(statusLabel({ use: 'local', modelName: 'q', server: 'Ollama', state: 'credit' }), 'GLM UNAVAILABLE — LOCAL MODE ACTIVE (GLM quota or balance used up) — Ollama / q');
  assert.equal(statusLabel({ switching: true }), 'SWITCHING PROVIDER');
  assert.equal(statusLabel({ routing: 'manual', use: 'local', modelName: 'q', server: 'Ollama' }), 'LOCAL — Ollama / q (manual)');
  assert.equal(statusLabel({ use: 'none', state: 'offline' }), 'OFFLINE — NO LOCAL MODEL');
  ok('status: ONLINE — GLM-5.3 / OFFLINE — Ollama / … / GLM UNAVAILABLE — LOCAL MODE ACTIVE (why)');
}

// 5. The app: the brain is picked at the start of a request; failures and successes feed GLM's health; manual picks stick.
{
  const { readFileSync } = await import('node:fs');
  const side = readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n'); // Windows checkouts use CRLF
  assert.match(side, /const brainNote = retrying \? null : await autoBrain\(turnWords \|\| String\(text\), image\);\n  const handoff = routeForTurn/);
  assert.match(side, /if \(lim && config\.provider === GLM\) \{ glmHealthOf\(\)\.noteFailure\(lim\.kind, lim\.until\); armBrainTimer\(\); \}/);
  assert.match(side, /config\.routing = 'manual'; config\.manualPick = \{ provider: p, model: config\.model \};/);
  assert.match(side, /if \(config\.routing === 'auto'\) \{\n    const o = offlinePick\(\);/, 'the local model is GLM\'s backup, never a paid one');
  ok('routing happens at the request boundary; GLM failures feed health; manual picks are remembered');
}
console.log('brain routing tests: passed');
