// CLU 2: which brain answers. Online, GLM (Z.AI) when it's set up, reachable and usable; otherwise the model on this
// computer (Ollama). The choice is made at the start of each request, never in the middle of one.
//
// GLM's health is checked without sending it a model request: a DNS lookup of its host (and of a second name, to tell
// "no internet" from "GLM's host can't be found"), then GET <endpoint>/models with the key (no tokens used). What comes
// back is told apart: no internet, GLM unreachable, key refused, rate limit, quota used up, GLM failing, model not
// offered. A good result is trusted for a while; a bad one is checked again after a growing wait, except a refused
// key, which waits until the key changes. Real requests feed the same record (a 401 from a chat request counts).
// Pure, with every outside call passed in, so each case is tested with stand-ins (test/brainroute.test.mjs).
import dns from 'node:dns/promises';

export const GLM = 'glm';
export const DEFAULT_ONLINE_MODEL = 'glm-5.3';
export const DEFAULT_GLM_ENDPOINT = 'https://api.z.ai/api/paas/v4';
// The GLM models offered in Settings. The first three are in the model library (gg-core) with their own rules; the
// others are accepted as compatible versions, registered at runtime as text models with thinking left to the server.
export const GLM_CHOICES = [
  { id: 'glm-5.3', name: 'GLM-5.3', note: 'Needs a Z.AI API key (pay-per-token); the Coding Plan endpoint stopped serving it on 2026-11-23. Doesn\'t see images.' },
  { id: 'glm-5.3-flash', name: 'GLM-5.3-Flash', note: 'Coding Plan or API key; sees images; cheaper.' },
  { id: 'glm-5.4', name: 'GLM-5.4', note: 'GLM Coding Plan key only.' },
  { id: 'glm-5.2', name: 'GLM-5.2', note: 'Compatible version, not in the model library: its parameters aren\'t verified.' },
  { id: 'glm-5', name: 'GLM-5', note: 'Compatible version, not in the model library: its parameters aren\'t verified.' },
];
// Screen and drawing work needs a model that sees images: this one, when the online model doesn't.
export const GLM_VISION_MODEL = 'glm-5.3-flash';

const SEC = 1000, MIN = 60 * SEC;
export const HEALTH = { okFor: 5 * MIN, backoff: [30 * SEC, MIN, 2 * MIN, 5 * MIN], probeMs: 5 * SEC };
export const WHY = {
  offline: 'no internet connection', unreachable: "GLM's servers can't be reached", auth: 'the GLM key was refused',
  limit: 'GLM rate limit reached', credit: 'GLM quota or balance used up', down: 'GLM is having problems',
  missing: "this GLM model isn't available on your key", nokey: 'no GLM key is set up', busy: 'GLM is busy',
};
const USABLE = new Set(['ok', 'unknown']);

/** Seconds (or a date) in a Retry-After header, as an absolute time; null if there's none. */
export function retryAfter(value, now = Date.now()) {
  if (value == null || value === '') return null;
  const s = Number(value);
  if (Number.isFinite(s)) return now + Math.max(0, s) * SEC;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
}

/** What an HTTP answer from GLM's /models says about using it. */
export function classifyAnswer(status, body = '', headers = {}, now = Date.now()) {
  const text = String(body ?? '').slice(0, 2000);
  const get = (k) => (typeof headers.get === 'function' ? headers.get(k) : headers[k] ?? headers[k.toLowerCase()]);
  if (status >= 200 && status < 300) return { state: 'ok', verified: true };
  if (status === 401 || status === 403) return { state: 'auth', detail: `HTTP ${status}` };
  if (status === 402 || /insufficient[_ ]?(balance|quota)|余额不足|quota (?:has been )?exceeded|out of credits?|arrear/i.test(text)) return { state: 'credit', detail: `HTTP ${status}`, until: retryAfter(get('retry-after'), now) };
  if (status === 429) return { state: 'limit', detail: 'HTTP 429', until: retryAfter(get('retry-after'), now) };
  // No such route: the endpoint answered, so it's reachable; whether the key is good is learnt from the first request.
  if (status === 404 || status === 405) return { state: 'ok', verified: false, detail: `HTTP ${status} on /models` };
  if (status >= 500) return { state: 'down', detail: `HTTP ${status}` };
  return { state: 'down', detail: `HTTP ${status}` };
}

/** A network error's kind: no internet, GLM unreachable, or something else. */
const NET = /ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ECONNREFUSED|ECONNRESET|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|TimeoutError|AbortError|fetch failed|socket hang up/i;

/**
 * One health check of GLM, with no model request: { state, detail?, until?, verified? }.
 * lookup(host): DNS; fetchImpl: HTTP; reference: a second name to look up, telling "no internet" from "GLM's host".
 */
export async function probeGlm({ endpoint = DEFAULT_GLM_ENDPOINT, key, fetchImpl = fetch, lookup = (h) => dns.lookup(h), reference = 'example.com', timeoutMs = HEALTH.probeMs, now = Date.now } = {}) {
  if (!key) return { state: 'nokey' };
  let host;
  try { host = new URL(endpoint).hostname; } catch { return { state: 'unreachable', detail: 'the endpoint address is not valid' }; }
  try { await lookup(host); } catch (e) {
    const online = await lookup(reference).then(() => true, () => false);
    return online ? { state: 'unreachable', detail: `${host} not found (${e?.code ?? 'DNS'})` } : { state: 'offline', detail: 'DNS lookups fail' };
  }
  try {
    const res = await fetchImpl(`${endpoint.replace(/\/+$/, '')}/models`, {
      headers: { authorization: `Bearer ${key}`, accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await res.text().catch(() => '');
    return classifyAnswer(res.status, body, res.headers, now());
  } catch (e) {
    const msg = `${e?.name ?? ''} ${e?.message ?? ''} ${e?.cause?.code ?? ''}`;
    if (!NET.test(msg)) return { state: 'down', detail: msg.trim().slice(0, 120) };
    // Its host resolves but doesn't answer: GLM unreachable, unless nothing answers at all.
    const online = await lookup(reference).then(() => true, () => false);
    return { state: online ? 'unreachable' : 'offline', detail: (e?.cause?.code ?? e?.name ?? 'network error').toString() };
  }
}

/**
 * GLM's health over time. check() probes when the last result is out of date (cached otherwise, one at a time);
 * noteFailure()/noteSuccess() take what real requests found. keyStamp: changes when the key does (a refused key is
 * checked again only then).
 */
export function createGlmHealth({ probe, now = Date.now, limits = HEALTH, log = () => {} } = {}) {
  let s = { state: 'unknown', detail: '', checkedAt: 0, nextAt: 0, fails: 0, until: null, verified: false, stamp: null };
  let inflight = null;
  const later = (state, until) => {
    const t = now();
    if (state === 'ok') return t + limits.okFor;
    if (state === 'auth' || state === 'nokey') return Infinity; // until the key changes
    if ((state === 'limit' || state === 'credit') && until) return Math.max(until, t + limits.backoff[0]);
    return t + limits.backoff[Math.min(Math.max(0, s.fails - 1), limits.backoff.length - 1)]; // the first failure waits the first step
  };
  function set(r, source) {
    const before = s.state;
    s = { ...s, state: r.state, detail: r.detail ?? '', until: r.until ?? null, verified: !!r.verified, checkedAt: now() };
    s.fails = r.state === 'ok' ? 0 : s.fails + (USABLE.has(r.state) ? 0 : 1);
    s.nextAt = later(r.state, r.until);
    if (before !== s.state) log('glm_health', { state: s.state, was: before, source, detail: s.detail, retryIn: Number.isFinite(s.nextAt) ? Math.round((s.nextAt - now()) / 1000) : null });
    return s;
  }
  return {
    /** Probes if the cached result is out of date (or force); returns the record. */
    async check({ force = false, keyStamp = null } = {}) {
      if (keyStamp !== s.stamp) { s = { ...s, stamp: keyStamp, nextAt: 0, fails: 0 }; }
      if (!force && now() < s.nextAt) return s;
      inflight ??= probe().then((r) => set(r, 'probe'), (e) => set({ state: 'down', detail: String(e?.message ?? e).slice(0, 120) }, 'probe')).finally(() => { inflight = null; });
      return inflight;
    },
    /** A real request to GLM failed: kind as limits.mjs names it (limit, credit, auth, missing, busy, down). */
    noteFailure(kind, until = null) {
      // busy (overloaded, or a stream that broke off) is passing: checked again at the next request, like down.
      const state = { limit: 'limit', credit: 'credit', auth: 'auth', missing: 'missing', busy: 'down', down: 'down' }[kind] ?? 'down';
      set({ state, until, detail: `a request failed (${kind})` }, 'request');
      // A network failure is checked again at the next request: no internet and GLM down look alike from here.
      if (state === 'down') s.nextAt = now();
      return s;
    },
    noteSuccess() { if (s.state !== 'ok' || !s.verified) set({ state: 'ok', verified: true }, 'request'); else s.nextAt = now() + limits.okFor; return s; },
    usable: () => USABLE.has(s.state),
    record: () => ({ ...s }),
    /** When the next check is due (ms from now), for a timer that brings GLM back. */
    dueIn: () => (Number.isFinite(s.nextAt) ? Math.max(0, s.nextAt - now()) : null),
  };
}

/**
 * Which brain answers this request, in automatic mode: { use: 'glm' | 'local' | 'none', provider, model, why }.
 * glm: { configured, usable, state, runnable(id) }; online: the GLM model picked; offline: { provider, model } or null;
 * needsVision: the request is about the screen or a picture (GLM_VISION_MODEL then, when the online model can't see).
 * sees(id): whether a GLM model sees images.
 */
export function decide({ glm, online = DEFAULT_ONLINE_MODEL, offline = null, needsVision = false, sees = () => false }) {
  if (glm?.configured && glm.usable) {
    let model = glm.runnable(online) ? online : glm.runnable(GLM_VISION_MODEL) ? GLM_VISION_MODEL : null;
    if (model && needsVision && !sees(model) && glm.runnable(GLM_VISION_MODEL)) model = GLM_VISION_MODEL;
    if (model) return { use: 'glm', provider: GLM, model, why: model === online ? null : needsVision ? 'vision' : 'key' };
  }
  if (offline) return { use: 'local', provider: offline.provider, model: offline.model, why: glm?.configured ? (glm.usable ? 'key' : glm.state) : 'nokey' };
  return { use: 'none', provider: null, model: null, why: glm?.configured ? glm.state : 'nokey' };
}

/** The status line: ONLINE — GLM-5.3, OFFLINE — Ollama / qwen3, GLM UNAVAILABLE — LOCAL MODE ACTIVE … */
export function statusLabel({ routing = 'auto', use, modelName = '', server = '', state = 'unknown', switching = false }) {
  if (switching) return 'SWITCHING PROVIDER';
  const local = `${server ? `${server} / ` : ''}${modelName}`;
  if (routing !== 'auto') return use === 'glm' ? `ONLINE — ${modelName} (manual)` : use === 'local' ? `LOCAL — ${local} (manual)` : `${modelName} (manual)`;
  if (use === 'glm') return `ONLINE — ${modelName}`;
  if (use === 'local') {
    if (state === 'offline') return `OFFLINE — ${local}`;
    if (state === 'nokey') return `LOCAL — ${local} (no GLM key set up)`;
    return `GLM UNAVAILABLE — LOCAL MODE ACTIVE (${WHY[state] ?? state}) — ${local}`;
  }
  return state === 'offline' ? 'OFFLINE — NO LOCAL MODEL' : `GLM UNAVAILABLE (${WHY[state] ?? state}) — NO LOCAL MODEL`;
}

/** What a request found when GLM failed: the kind a real request's error means for GLM's health. */
export const isGlm = (provider) => provider === GLM;
