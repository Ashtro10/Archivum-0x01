// CLU 2: the chat goes first on a model on this computer (localslot.mjs). A stand-in model server that, like Ollama on
// a CPU, serves one request at a time: a background request in flight when the chat asks gives way, is sent again
// afterwards, and two requests never run at once. Run: npm test
import assert from 'node:assert/strict';
import http from 'node:http';
import { createSlots, gatedFetch, remoteSlots, serveSlots } from '../localslot.mjs';

// One request at a time; each waits `slowMs` before its first byte (reading the prompt), then streams three chunks.
function singleSlotServer(slowMs) {
  const log = [];
  let busy = 0, maxBusy = 0, queue = Promise.resolve();
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const who = JSON.parse(body || '{}').who;
      log.push({ who, at: Date.now(), ev: 'queued' });
      queue = queue.then(() => new Promise((done) => {
        if (res.closed) { log.push({ who, ev: 'dropped' }); return done(); } // its caller already gave up
        busy++; maxBusy = Math.max(maxBusy, busy);
        log.push({ who, at: Date.now(), ev: 'start' });
        let ended = false;
        const finish = (ev) => { if (ended) return; ended = true; busy--; log.push({ who, at: Date.now(), ev }); done(); };
        res.on('close', () => finish('closed'));
        setTimeout(() => {
          if (ended) return;
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          let n = 0;
          const tick = setInterval(() => {
            if (ended) return clearInterval(tick);
            res.write(`data: ${who} ${n}\n\n`);
            if (++n === 3) { clearInterval(tick); res.end(); finish('done'); }
          }, 100);
        }, slowMs);
      }));
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, log, url: `http://127.0.0.1:${server.address().port}/`, maxBusy: () => maxBusy })));
}
const post = (f, url, who, signal) => f(url, { method: 'POST', body: JSON.stringify({ who }), headers: { 'content-type': 'application/json' }, signal }).then((r) => r.text());

// 1. The memory pass (background) is reading its prompt when the user asks (foreground): the user's request runs next,
//    not after the background one; the background one is sent again and finishes; never two at once.
{
  const s = await singleSlotServer(800);
  const slots = createSlots({ slots: 1 });
  const bg = gatedFetch(fetch, slots, 'background'), fg = gatedFetch(fetch, slots, 'foreground');
  const t0 = Date.now();
  const back = post(bg, s.url, 'memory');
  await new Promise((r) => setTimeout(r, 200));
  const t1 = Date.now();
  const front = await post(fg, s.url, 'chat');
  const fgMs = Date.now() - t1;
  const backText = await back;
  assert.equal(front, 'data: chat 0\n\ndata: chat 1\n\ndata: chat 2\n\n');
  assert.equal(backText, 'data: memory 0\n\ndata: memory 1\n\ndata: memory 2\n\n', 'the background request still completes, whole');
  assert.ok(fgMs < 1600, `the chat's request took ${fgMs} ms; behind the background one it would take ~2000`);
  const starts = s.log.filter((l) => l.ev === 'start').map((l) => l.who);
  assert.deepEqual(starts, ['memory', 'chat', 'memory'], 'background started, gave way, ran again after the chat');
  assert.equal(s.log.filter((l) => l.ev === 'closed' && l.who === 'memory').length, 1, 'the first background attempt was dropped by the server');
  assert.equal(s.maxBusy(), 1, 'never two requests at once');
  console.log(`  ok chat first: ${fgMs} ms with a background request in flight (background resent, finished at ${Date.now() - t0} ms)`);
  s.server.close();
}

// 2. Background requests wait while the chat is running; the chat isn't preempted by anything.
{
  const s = await singleSlotServer(300);
  const slots = createSlots({ slots: 1 });
  const bg = gatedFetch(fetch, slots, 'background'), fg = gatedFetch(fetch, slots, 'foreground');
  const front = post(fg, s.url, 'chat');
  await new Promise((r) => setTimeout(r, 50));
  const back = post(bg, s.url, 'agent');
  await Promise.all([front, back]);
  assert.deepEqual(s.log.filter((l) => l.ev === 'start').map((l) => l.who), ['chat', 'agent']);
  assert.equal(s.log.filter((l) => l.ev === 'closed').length, 0, 'nothing dropped');
  assert.equal(s.maxBusy(), 1);
  console.log('  ok background waits for the chat; the chat is never preempted');
  s.server.close();
}

// 3. A background request already streaming its answer when the chat asks: it is ended (its caller's own retry takes
//    the slot later), the chat goes next.
{
  const s = await singleSlotServer(100);
  const slots = createSlots({ slots: 1 });
  const bg = gatedFetch(fetch, slots, 'background'), fg = gatedFetch(fetch, slots, 'foreground');
  const res = await bg(s.url, { method: 'POST', body: JSON.stringify({ who: 'agent' }) });
  const reader = res.body.getReader();
  await reader.read(); // its answer has started arriving
  const front = post(fg, s.url, 'chat');
  await assert.rejects(async () => { for (;;) { const { done } = await reader.read(); if (done) throw new Error('finished instead of giving way'); } });
  assert.equal(await front, 'data: chat 0\n\ndata: chat 1\n\ndata: chat 2\n\n');
  console.log('  ok a background answer already streaming is ended for the chat (its caller retries)');
  s.server.close();
}

// 4. Background agents are separate processes: the same, over their IPC messages (remoteSlots ↔ serveSlots).
{
  const s = await singleSlotServer(600);
  const slots = createSlots({ slots: 1 });
  let toAgent = null;
  const pending = new Map();
  let id = 0;
  const server = serveSlots(slots, { reply: (rid, value) => pending.get(rid)?.(value), notify: (m) => toAgent(m) });
  const remote = remoteSlots({
    request: (msg) => new Promise((resolve) => { const rid = ++id; pending.set(rid, resolve); server.onMessage({ ...msg, id: rid }); }),
    send: (m) => server.onMessage(m),
  });
  toAgent = (m) => { if (m.t === 'slot_preempt') remote.onPreemptMessage(m); };
  const agentFetch = gatedFetch(fetch, remote, 'background'), chatFetch = gatedFetch(fetch, slots, 'foreground');
  const back = post(agentFetch, s.url, 'agent');
  await new Promise((r) => setTimeout(r, 150));
  const t1 = Date.now();
  await post(chatFetch, s.url, 'chat');
  const fgMs = Date.now() - t1;
  await back;
  assert.ok(fgMs < 1100, `chat took ${fgMs} ms with an agent's request in flight`);
  assert.deepEqual(s.log.filter((l) => l.ev === 'start').map((l) => l.who), ['agent', 'chat', 'agent']);
  assert.equal(s.maxBusy(), 1);
  assert.deepEqual(slots.state(), { active: [], waiting: [] }, 'everything released');
  console.log(`  ok an agent process's request gives way over IPC (chat ${fgMs} ms)`);
  s.server.close();
}

// 5. A cancelled waiter leaves the queue; a stopped agent's slots are freed.
{
  const slots = createSlots({ slots: 1 });
  const held = await slots.acquire('foreground');
  const ctl = new AbortController();
  const w = slots.acquire('background', ctl.signal);
  ctl.abort(new Error('stop'));
  await assert.rejects(w, /stop/);
  assert.deepEqual(slots.state(), { active: ['foreground'], waiting: [] });
  held.release();
  const srv = serveSlots(slots, { reply: () => {}, notify: () => {} });
  await srv.onMessage({ t: 'slot', op: 'acquire', id: 1 });
  assert.deepEqual(slots.state().active, ['background']);
  srv.releaseAll();
  assert.deepEqual(slots.state(), { active: [], waiting: [] });
  console.log('  ok cancelled waiters and ended agents free the slot');
}
// CLU 2 latency: housekeeping ('idle') waits for a quiet spell after the chat; other background work doesn't; the
// chat always goes first; the listener hears when the model is free again.
{
  let t = 1000; const idleKinds = [];
  const slots = createSlots({ quietMs: 200, now: () => t, onIdle: (k) => idleKinds.push(k) });
  const chat = await slots.acquire('foreground');
  let houseGot = null; const house = slots.acquire('idle').then((l) => { houseGot = l; return l; });
  chat.release(); // the chat just finished: housekeeping waits
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(houseGot, null, 'not straight after the chat');
  const bg = await slots.acquire('background'); // an agent's request isn't held back
  bg.release();
  assert.equal(houseGot, null);
  t += 250; // quiet long enough
  const l = await house;
  assert.equal(l.kind, 'idle');
  let chatGot = null; const preempted = new Promise((r) => l.onPreempt(r));
  slots.acquire('foreground').then((c) => { chatGot = c; });
  await preempted; l.release(); await new Promise((r) => setImmediate(r));
  assert.ok(chatGot, 'the chat still goes first: housekeeping gives way');
  chatGot.release();
  assert.deepEqual(idleKinds, ['foreground'], 'told once, when nothing is running or waiting any more');
  // With no chat yet, housekeeping runs at once.
  const fresh = createSlots({ quietMs: 200, now: () => 0 });
  assert.equal((await fresh.acquire('idle')).kind, 'idle');
  console.log('  ok housekeeping waits for a quiet spell after the chat, gives way to it, and others don\'t wait');
}
console.log('local slot tests: passed');
