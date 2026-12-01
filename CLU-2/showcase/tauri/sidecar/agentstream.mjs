import { Agent as UndiciAgent, EnvHttpProxyAgent, fetch as undiciFetch } from 'undici';
// gg-agent also rejects a stream's result promise when a request fails. Nothing awaits it while we iterate,
// so Node treats it as unhandled and exits. The error still reaches the caller through the events.
export function agentEvents(stream) {
  const events = stream[Symbol.asyncIterator](); // claim the events first so then() doesn't drain them
  stream.then(undefined, () => {});
  return events;
}

/** Calls onStall once nothing has arrived for `ms`. A tool running (it may be waiting on the user) pauses it. */
export function stallWatch(ms, onStall) {
  const tools = new Set();
  let timer = null, done = false;
  const arm = () => {
    clearTimeout(timer); timer = null;
    if (!done && !tools.size) timer = setTimeout(() => { done = true; onStall(); }, ms);
  };
  arm();
  return {
    event(e) {
      if (e?.type === 'tool_call_start') tools.add(e.toolCallId);
      else if (e?.type === 'tool_call_end') tools.delete(e.toolCallId);
      arm();
    },
    stop() { done = true; clearTimeout(timer); },
  };
}

// CLU 2: the agent retries a rate-limited, overloaded or failing provider up to 10 times, waiting up to 30 s between
// tries, and through Free Claude Code each try is retried again upstream: minutes of silence before anything is said.
// This caps it: after `max` retries, or once the waits add up to `budgetMs`, the request gives up with an error that
// says why (limits.mjs and errors.mjs read it), so the next model they set up answers, or they're told.
// stream_stall is also what a refused or dropped connection looks like (the model's server isn't running).
const RETRY_WORDS = { rate_limit: 'rate limit reached (429 too many requests)', overloaded: 'provider overloaded (529)', provider_error: 'provider error (503 service unavailable)', stream_stall: 'network error: no response from the model server' };
export function retryBudget({ max = 2, budgetMs = 30_000 } = {}) {
  let n = 0, waited = 0;
  return (e) => {
    if (e?.type !== 'retry') return null;
    n++; waited += Number(e.delayMs) || 0;
    if (n <= max && waited <= budgetMs) return null;
    const err = new Error(`Gave up after ${n - 1} retr${n - 1 === 1 ? 'y' : 'ies'}: ${RETRY_WORDS[e.reason] ?? `provider failing (${e.reason})`}`);
    err.retryGaveUp = true; err.reason = e.reason;
    return err;
  };
}

// CLU 2: is the model working? A reasoning model (Qwen3 on Ollama, many behind Free Claude Code) can reason for minutes
// before it writes a word, and when thinking isn't switched on for it, the model library keeps that reasoning to itself:
// the watchdog saw nothing and gave up on a model that was busy. This tells, from the streamed response itself, that a
// streamed event carries reasoning: the bytes pass through unchanged, only the fact is reported, and the reasoning text
// is never kept, shown or saved. Keep-alive pings (SSE comments, "ping" events) and empty deltas aren't model work.
const nonEmpty = (v) => (typeof v === 'string' ? v.length > 0 : Array.isArray(v) ? v.length > 0 : false);
/** Whether one SSE data payload (the JSON after "data:") carries model reasoning. */
export function reasoningIn(payload) {
  let d;
  try { d = JSON.parse(payload); } catch { return false; }
  if (!d || typeof d !== 'object' || d.type === 'ping') return false;
  // OpenAI Chat Completions (Ollama, LM Studio, Free Claude Code): reasoning or reasoning_content on the delta.
  const delta = d.choices?.[0]?.delta;
  if (delta && (nonEmpty(delta.reasoning) || nonEmpty(delta.reasoning_content) || nonEmpty(delta.reasoning_details) || nonEmpty(delta.thinking))) return true;
  // OpenAI Responses: response.reasoning_text.delta, response.reasoning_summary_text.delta.
  if (typeof d.type === 'string' && /reasoning/.test(d.type) && nonEmpty(d.delta)) return true;
  // Anthropic Messages: a thinking delta.
  if (d.type === 'content_block_delta' && d.delta?.type === 'thinking_delta' && nonEmpty(d.delta.thinking)) return true;
  return false;
}

/** fetch → fetch: streamed responses pass through byte for byte; onReasoning() is called for each event with reasoning. */
export function watchReasoning(fetchImpl, onReasoning) {
  return Object.assign(async (input, init) => {
    const res = await fetchImpl(input, init);
    if (!res.body || !res.headers.get('content-type')?.includes('text/event-stream')) return res;
    const dec = new TextDecoder();
    let carry = '';
    const scan = (text) => {
      carry += text;
      const lines = carry.split('\n');
      carry = lines.pop() ?? '';
      if (carry.length > 1_000_000) carry = ''; // never hold an unbounded line
      for (const raw of lines) {
        const line = raw.trim();
        if (!line.startsWith('data:')) continue; // comments (": ping"), event names, blank lines
        const payload = line.slice(5).trim();
        if (payload && payload !== '[DONE]' && reasoningIn(payload)) { try { onReasoning(); } catch { /* the watch is gone */ } }
      }
    };
    const tap = new TransformStream({
      transform(chunk, controller) { scan(dec.decode(chunk, { stream: true })); controller.enqueue(chunk); },
      flush() { scan(`${dec.decode()}\n`); },
    });
    return new Response(res.body.pipeThrough(tap), { status: res.status, statusText: res.statusText, headers: res.headers });
  }, { Response: globalThis.Response });
}

// The same transport gg-ai uses by default for model calls (its providerFetch isn't exported): undici with the
// 300 s header and body limits lifted (a model on a processor can take longer than that to answer), and the
// environment's proxy when Node is told to use it.
const TRANSPORT_MS = 45 * 60_000;
let dispatcher = null;
export function modelTransport() {
  const useEnvProxy = process.env.NODE_USE_ENV_PROXY === '1' || [...process.execArgv, ...(process.env.NODE_OPTIONS ?? '').split(/\s+/)].includes('--use-env-proxy');
  dispatcher ??= (() => { const t = { headersTimeout: TRANSPORT_MS, bodyTimeout: TRANSPORT_MS, keepAliveTimeout: 30_000 }; return useEnvProxy ? new EnvHttpProxyAgent(t) : new UndiciAgent(t); })();
  return (input, init) => (input instanceof Request || init?.body instanceof FormData ? globalThis.fetch(input, init) : undiciFetch(input, { ...init, dispatcher }));
}

/** The longest a request may take in all (tool time included), apart from the inactivity limits. Minutes → ms. */
export const DEFAULT_DEADLINE_MIN = 30;
export const deadlineMs = (minutes) => {
  const n = Number(minutes);
  return (Number.isFinite(n) && n >= 1 && n <= 240 ? n : DEFAULT_DEADLINE_MIN) * 60_000;
};
