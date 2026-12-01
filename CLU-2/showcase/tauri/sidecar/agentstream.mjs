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
