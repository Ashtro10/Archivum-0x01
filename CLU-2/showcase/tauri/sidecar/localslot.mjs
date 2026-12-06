// CLU 2: one model on this computer, many callers. Ollama on a CPU answers one request at a time, so a background
// request (a memory pass after a conversation, a background agent) made the user's next question wait in Ollama's
// queue: in CI it sat there for 60 s with nothing coming back and was cut off as stalled.
//
// The slot: every request to a model on this computer asks for it first. The chat's own requests ("foreground") go
// first; background requests wait while one is waiting or running, and one already running gives way: it is aborted
// before it answers (the model server drops it) and sent again, whole, once the chat is done. So a background request
// is delayed, never lost and never run twice at the same time. One already answering (its text arriving) is ended
// instead, and the library that made it retries it; that retry waits for the slot like any other.
//
// The main process holds the slot (createSlots); background agents are separate processes and ask for it over IPC
// (remoteSlots / serveSlots). Agent concurrency limits (agents.mjs) are unchanged: this only orders model requests.

const PREEMPTED = 'yielded to the chat';

/** The slot(s) for this computer's model: acquire(kind, signal) resolves a lease { release, onPreempt, kind }. */
// CLU 2 latency: 'idle' requests (the memory pass, lessons, compaction: housekeeping nobody waits for) also wait for a
// quiet spell, quietMs without the chat using the model. On a CPU a local server can't stop reading a prompt it has
// started, and it keeps only one prompt read: housekeeping started just before the user's next message made that
// message wait for it and then read the conversation prompt again from scratch (seconds each time).
export function createSlots({ slots = 1, log = () => {}, onIdle = () => {}, quietMs = 0, now = () => Date.now() } = {}) {
  const active = new Set();
  const waiting = [];
  let seq = 0, lastChat = -Infinity, quietTimer = null;
  const rank = (k) => (k === 'foreground' ? 0 : k === 'idle' ? 2 : 1);
  const quietLeft = () => (active.size || waiting.some((w) => w.kind === 'foreground') ? quietMs : Math.max(0, lastChat + quietMs - now()));
  function pump() {
    waiting.sort((a, b) => rank(a.kind) - rank(b.kind) || a.seq - b.seq);
    // Housekeeping waits for its quiet spell (and checks again when it should be over).
    if (waiting[0]?.kind === 'idle' && active.size < slots && quietLeft() > 0) {
      if (!quietTimer && !active.size) quietTimer = setTimeout(() => { quietTimer = null; pump(); }, quietLeft() + 5);
      return;
    }
    // A background request doesn't start while the chat is waiting for the model.
    while (active.size < slots && waiting.length && !(waiting[0].kind !== 'foreground' && [...active].some((l) => l.kind === 'foreground')) && !(waiting[0].kind === 'idle' && quietLeft() > 0)) {
      const w = waiting.shift();
      const lease = makeLease(w.kind);
      active.add(lease);
      w.resolve(lease);
    }
    // The chat is waiting and the slots are taken by background work: that work gives way.
    if (waiting.some((w) => w.kind === 'foreground')) {
      for (const l of active) if (l.kind !== 'foreground' && !l.preempted) { l.preempted = true; log('slot_preempt', { kind: l.kind }); l.fire(); }
    }
  }
  function makeLease(kind) {
    let onPre = null, done = false;
    const lease = {
      kind, preempted: false,
      onPreempt(fn) { onPre = fn; if (lease.preempted) fn(); },
      fire() { onPre?.(); },
      release() {
        if (done) return; done = true; active.delete(lease); if (kind === 'foreground') lastChat = now(); pump();
        // CLU 2: nothing running or waiting: told which kind of request was last (sidekick.mjs reads the chat prompt ahead).
        if (!active.size && !waiting.length) { try { onIdle(kind); } catch { /* the listener's problem */ } }
      },
    };
    return lease;
  }
  return {
    acquire(kind = 'background', signal = null) {
      return new Promise((resolve, reject) => {
        const w = { kind, seq: ++seq, resolve };
        if (kind === 'foreground') lastChat = now();
        if (signal?.aborted) return reject(signal.reason ?? new Error('aborted'));
        signal?.addEventListener('abort', () => { const i = waiting.indexOf(w); if (i >= 0) { waiting.splice(i, 1); reject(signal.reason ?? new Error('aborted')); } }, { once: true });
        waiting.push(w);
        pump();
      });
    },
    state: () => ({ active: [...active].map((l) => l.kind), waiting: waiting.map((w) => w.kind) }),
  };
}

/** A fetch that holds the slot for each model request, for as long as its answer streams. A background request that
 *  gives way before any of its answer arrived is sent again once the slot is free. */
export function gatedFetch(fetchImpl, slots, kind) {
  return async function slotFetch(url, init = {}) {
    for (let attempt = 0; ; attempt++) {
      const lease = await slots.acquire(kind, init.signal ?? null);
      const ctl = new AbortController();
      const signal = init.signal ? AbortSignal.any([init.signal, ctl.signal]) : ctl.signal;
      lease.onPreempt(() => ctl.abort(new Error(PREEMPTED)));
      let res, reader, first;
      try {
        res = await fetchImpl(url, { ...init, signal });
        if (!res.body) { lease.release(); return res; }
        // Up to the first piece of the answer (the slow part on a CPU: reading the prompt), giving way means sending
        // the same request again later: nothing has reached the caller yet.
        reader = res.body.getReader();
        first = await reader.read();
      } catch (e) {
        lease.release();
        if (ctl.signal.aborted && !init.signal?.aborted && attempt < 20) continue;
        throw e;
      }
      if (first.done) { lease.release(); return new Response(null, { status: res.status, statusText: res.statusText, headers: res.headers }); }
      let pending = first.value;
      const body = new ReadableStream({
        async pull(c) {
          if (pending) { c.enqueue(pending); pending = null; return; }
          try {
            const { done, value } = await reader.read();
            if (done) { lease.release(); c.close(); return; }
            c.enqueue(value);
          } catch (e) { lease.release(); c.error(e); }
        },
        cancel(reason) { lease.release(); return reader.cancel(reason); },
      });
      return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
    }
  };
}

/** In a background agent's process: the slot, asked of the main process. request(msg) is the agent's IPC call (it
 *  resolves with the reply); preempts arrive as { t: 'slot_preempt', lease } through onPreemptMessage. */
export function remoteSlots({ request, send }) {
  const leases = new Map();
  return {
    async acquire(kind, signal) {
      const id = await request({ t: 'slot', op: 'acquire', kind }, signal);
      if (id == null) throw signal?.reason ?? new Error('no model slot');
      let onPre = null, done = false, pre = false;
      const lease = {
        kind,
        onPreempt(fn) { onPre = fn; if (pre) fn(); },
        release() { if (done) return; done = true; leases.delete(id); send({ t: 'slot', op: 'release', lease: id }); },
      };
      leases.set(id, { preempt: () => { pre = true; onPre?.(); } });
      return lease;
    },
    onPreemptMessage(m) { leases.get(m.lease)?.preempt(); },
  };
}

/** In the main process: answers an agent's slot messages. reply(id, value) answers a request; notify(msg) sends one. */
export function serveSlots(slots, { reply, notify }) {
  const held = new Map();
  let next = 0;
  return {
    async onMessage(m) {
      if (m?.t !== 'slot') return false;
      if (m.op === 'acquire') {
        const lease = await slots.acquire('background');
        const id = ++next;
        held.set(id, lease);
        lease.onPreempt(() => notify({ t: 'slot_preempt', lease: id }));
        reply(m.id, id);
      } else if (m.op === 'release') { held.get(m.lease)?.release(); held.delete(m.lease); }
      return true;
    },
    /** The agent's process ended: whatever it held is free again. */
    releaseAll() { for (const l of held.values()) l.release(); held.clear(); },
  };
}
