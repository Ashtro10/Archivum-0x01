// CLU performance overhaul, stage 1: a request's deadlines in one place, by what is being waited for.
// - Reading: a model must start (its first token, or reasoning) within a limit sized to the prompt it is reading and how
//   fast this model has read before (measured here, per model), instead of one fixed limit for everything (ten minutes
//   on this computer, two online). After a tool runs the model reads again (the tool's result), so the limit is set again.
// - Writing: once it is writing, a gap with nothing new is a stall after a short limit (a model that has started
//   doesn't go quiet for minutes; it has failed).
// - The app's own search before the answer (factcheck): short, bounded waits; when they pass, the model answers without
//   the search and the answer says so (as when a search fails).
// - The whole request: requestDeadlineMinutes, unchanged (agentstream.mjs deadlineMs).
// - Retries: one budget (agentstream.mjs retryBudget) for the agent; FCC's own upstream retries are not added to it.

export const PREFLIGHT = Object.freeze({ searchMs: 15_000, alsoMs: 10_000 });
// CLU Phase 9: Ollama sends a tool call whole when it is finished, not piece by piece, so while a model on this
// computer writes a long one (a drawing's JSON: hundreds of tokens) nothing arrives at all. 60 s stopped real drawings
// partway (a real Qwen3 4B on a CPU); a request that has really hung still ends at the request deadline, or with Stop.
export const WRITING_GAP_MS = Object.freeze({ local: 300_000, online: 45_000 });
const READ = Object.freeze({ local: { min: 45_000, max: 600_000 }, online: { min: 60_000, max: 150_000 } });
// What a model reads per second before its first token, when nothing has been measured yet: this computer's processor
// (a 4-bit 4B model on 4 cores reads ~60 tokens/s, e2e/infbench.py) and a hosted provider.
const DEFAULT_TPS = Object.freeze({ local: 40, online: 400 });

/** How long to wait for a model to start, reading `tokens`: 1.6x the expected time plus 20 s, within [min, max]. */
export function readLimit({ local, tokens, tps }) {
  const kind = local ? 'local' : 'online', r = READ[kind];
  // CLU: on this computer, never faster than the default: a small request read from the model's cache measured as
  // thousands of tokens a second, and the next request (12,450 tokens, mostly new) got 61 s and "stopped answering"
  // (measured with a real Qwen3 4B). The limit only matters when something has really hung, so erring long is cheap.
  const learned = Number.isFinite(tps) && tps > 0 ? tps : DEFAULT_TPS[kind];
  const rate = local ? Math.min(learned, DEFAULT_TPS.local) : learned;
  const expect = (Math.max(0, Number(tokens) || 0) / rate) * 1000;
  return Math.round(Math.min(r.max, Math.max(r.min, expect * 1.6 + 20_000)));
}

/** Learned reading speed per model: an average of what each first token took, given the prompt's size. */
export function createReadRates({ weight = 0.4 } = {}) {
  const rates = new Map();
  return {
    get: (model) => rates.get(model) ?? null,
    /** A first token came `ms` after sending `tokens`: update the model's rate (ignored when either is too small to say). */
    seen(model, tokens, ms) {
      if (!model || !(tokens > 200) || !(ms > 200)) return null;
      const tps = tokens / (ms / 1000), old = rates.get(model);
      const next = old ? old + (tps - old) * weight : tps;
      rates.set(model, next);
      return next;
    },
  };
}

/**
 * The watchdog with phases. readMs(): the limit while the model reads (called each time reading starts again, after
 * a tool); gapMs: once it writes. A running tool pauses it (it may be waiting on the user). onFirst(ms): the first
 * model event of each reading phase (for the learned rate). onStall(phase): when a limit passes.
 */
// CLU Stage 8: when a limit passes (reading, or the silent gap once writing) and busy() (a model server on this
// computer still using the processor) says it is still working, the limit is extended EXTEND.stepMs at a time, at
// most EXTEND.maxMs in all; idle, or unknown, it has stalled as before. onExtend(ms so far, phase) is told each time.
// Writing too: Ollama sends a tool call whole when it's finished, so a long one (a drawing) is minutes of silence on
// a CPU while the model is still writing it (a real Qwen3 4B, thinking off: 5 minutes of quiet ended a timeline).
export const EXTEND = Object.freeze({ stepMs: 60_000, maxMs: 15 * 60_000 });
export function phasedWatch({ readMs, gapMs, onStall, onFirst = () => {}, busy = null, onExtend = () => {}, extend = EXTEND, now = () => Date.now() }) {
  const tools = new Set();
  let timer = null, done = false, phase = 'reading', since = now(), extra = 0, gen = 0;
  const fire = async (g) => {
    if (done || g !== gen) return;
    if (busy && extra < extend.maxMs) {
      let b = null; try { b = await busy(); } catch {}
      if (done || g !== gen) return;
      if (b === true) { extra += extend.stepMs; onExtend(extra, phase); timer = setTimeout(() => fire(g), extend.stepMs); return; }
    }
    done = true; onStall(phase);
  };
  const arm = () => {
    clearTimeout(timer); timer = null; gen++;
    if (done || tools.size) return;
    const ms = phase === 'reading' ? readMs() : gapMs;
    extra = 0; // each new reading or writing stretch gets its own extensions
    const g = gen;
    timer = setTimeout(() => fire(g), ms);
  };
  arm();
  return {
    get phase() { return phase; },
    event(e) {
      // A retry is the model library trying again, not the model writing: it neither starts writing nor resets a limit
      // (the provider budget counts retries).
      if (done || e?.type === 'retry') return;
      if (e?.type === 'tool_call_start') tools.add(e.toolCallId);
      else if (e?.type === 'tool_call_end') { tools.delete(e.toolCallId); if (!tools.size) { phase = 'reading'; since = now(); } }
      else if (phase === 'reading') { phase = 'writing'; onFirst(now() - since); }
      arm();
    },
    stop() { done = true; clearTimeout(timer); },
    /** CLU: the reading limit again, from readMs() now (the request's real size is known once it's sent). */
    reread() { if (!done && phase === 'reading') arm(); },
  };
}

// CLU round 3: failed responses from the model's server, counted as they happen (the model library retries by itself,
// out of CLU's sight: a 429 eleven times in 10 s, a 503 for minutes). A request gives up after `maxFails` failed
// responses (the first try and two retries); a 503 from a server on this computer is often a model still loading, so
// those get `loadingMs` from the first one. → { failed(what) → null while within budget, else the error; count }.
const FAIL_WORDS = { 429: ['rate_limit', 'rate limit reached (429 too many requests)'], 529: ['overloaded', 'provider overloaded (529)'], drop: ['stream_stall', 'network error: the connection to the model server dropped'] };
export function providerBudget({ local = false, maxFails = 3, loadingMs = 45_000, now = () => Date.now() } = {}) {
  let n = 0, first503 = null, last = null;
  const error = (what) => {
    const [reason, words] = FAIL_WORDS[what] ?? ['provider_error', `provider error (${what} from the model server)`];
    const err = new Error(`Gave up after ${n} tries: ${words}`);
    err.retryGaveUp = true; err.reason = reason;
    return err;
  };
  return {
    get count() { return n; },
    /** The error for the failures so far (a watchdog that fires meanwhile reports these, not "no answer"). */
    error: () => (last == null ? null : error(last)),
    failed(what) {
      n++; last = what;
      if (local && what === 503) { first503 ??= now(); if (now() - first503 < loadingMs && n < 12) return null; }
      else if (n < maxFails) return null;
      return error(what);
    },
  };
}
