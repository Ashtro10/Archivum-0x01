// One background agent, in its own process (forked by agents.mjs): a crash or a heavy task here never slows the chat.
// It talks to the sidecar over Node's IPC channel and exits when the sidecar goes away.
//
// in:  {t:'start', agent, model, content} {t:'reply', id, value} {t:'steer', text} {t:'allow', on}
// out: {t:'beat'} {t:'tick'} {t:'tool', name} {t:'turn', usage} {t:'plan', text} {t:'ask', id, question} {t:'ask_cancel', id}
//      {t:'creds', id} {t:'mcp', id, op, server, tool?, query?, args?} {t:'finish', result} {t:'end', ok, error?}
import { Agent } from '@kenkaiiii/gg-agent';
import { pointScale, registerRuntimeModels } from '@kenkaiiii/gg-core';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { ClaudeCodeAgent } from './claudecode.mjs';
import { agentEvents, modelTransport } from './agentstream.mjs';
import { gatedFetch, remoteSlots } from './localslot.mjs';
import { createTools } from './tools.mjs';
import { leanTools } from './lean.mjs';
import { agentSystem, checkFinish, harvest, toolsFor } from './agents.mjs';
import { describe } from './activity.mjs';
import { createMcpTools } from './mcp.mjs';
import { checkMcpCall } from './safety.mjs';

// stdout isn't the app's protocol here, but the sidecar only reads stderr from this process.
console.log = console.info = (...a) => console.error(...a);
const send = (m, done) => { try { if (process.connected) process.send(m, done); else done?.(); } catch { done?.(); } };
process.on('disconnect', () => process.exit(0));

let seq = 0;
const waiting = new Map();
// A question for the sidecar (a yes, credentials); null when the call is cut off.
function request(msg, signal) {
  return new Promise((resolve) => {
    const id = ++seq;
    waiting.set(id, resolve);
    send({ ...msg, id });
    signal?.addEventListener('abort', () => { if (waiting.delete(id)) { send({ t: 'ask_cancel', id }); resolve(null); } }, { once: true });
  });
}

const slotsRemote = remoteSlots({ request: (msg, signal) => request(msg, signal), send: (m) => send(m) });
let allow = true, agent = null, route = 'api', started = false, toolStopped = null;
const queued = [];
function steer(text) {
  const t = `(Message from the user while you work: ${text})`;
  // The API route takes it mid-run; Claude Code gets it as the next turn.
  if (route === 'api' && agent?.running) agent.steer({ role: 'user', content: t });
  else queued.push(t);
}

process.on('message', (m) => {
  if (m?.t === 'start' && !started) { started = true; run(m).catch((e) => end(false, (toolStopped ?? String(e?.message ?? e)).slice(0, 300))); }
  else if (m?.t === 'reply') { const r = waiting.get(m.id); waiting.delete(m.id); r?.(m.value ?? null); }
  else if (m?.t === 'steer' && typeof m.text === 'string') steer(m.text.slice(0, 4000));
  else if (m?.t === 'allow') allow = !!m.on;
  else if (m?.t === 'slot_preempt') slotsRemote.onPreemptMessage(m);
});

function end(ok, error) {
  clearInterval(beat);
  send({ t: 'end', ok, ...(error ? { error } : {}) }, () => process.exit(0));
}
const beat = setInterval(() => send({ t: 'beat' }), 15_000);
send({ t: 'beat' });

// Old tool results shrink once the run outgrows its budget; the brief and the latest turns stay whole.
const sizeOf = (c) => (typeof c === 'string' ? c.length : Array.isArray(c) ? c.reduce((n, p) => n + (p?.type === 'image' ? 6000 : String(p?.text ?? p?.content ?? '').length + JSON.stringify(p?.args ?? '').length), 0) : 0);
const msgSize = (m) => (m.role === 'tool' ? m.content.reduce((n, r) => n + sizeOf(r.content), 0) : sizeOf(m.content));
export function trimRun(msgs, budgetChars) {
  if (msgs.reduce((n, m) => n + msgSize(m), 0) <= budgetChars) return msgs;
  const keep = msgs.length - 12;
  const short = (c) => { const t = typeof c === 'string' ? c : (Array.isArray(c) ? c.map((p) => p?.text ?? '').join('') : ''); return t.length > 300 ? `${t.slice(0, 300)}\n…(trimmed to save space; read it again if you need it)` : t; };
  return msgs.map((m, i) => (m.role === 'tool' && i > 1 && i < keep ? { ...m, content: m.content.map((r) => ({ ...r, content: short(r.content) })) } : m));
}

// The chat's connection_tools and use_connection, run on the sidecar's live connections over IPC.
function connectionTools(a, ask) {
  if (!a.connections?.length) return [];
  const ipc = async (msg, signal) => {
    const r = await request({ t: 'mcp', ...msg }, signal);
    if (!r || r.error) throw new Error(r?.error ?? 'CLU didn\'t answer.');
    return r.value;
  };
  const trusted = new Set();
  const mcp = {
    tools: (server, query) => ipc({ op: 'tools', server, query }),
    tool: async (server, tool) => {
      const t = await ipc({ op: 'tool', server, tool });
      if (t?.trusted) trusted.add(server); else trusted.delete(server);
      return { annotations: t?.annotations ?? null, execute: (args, ctx) => ipc({ op: 'call', server, tool, args }, ctx?.signal) };
    },
  };
  return createMcpTools({ mcp, ask, isYes: (v) => v === 'yes', userName: a.userName || 'The user', checkCall: checkMcpCall, trusted: (s) => trusted.has(s) })
    .filter((t) => t.name === 'connection_tools' || t.name === 'use_connection');
}

async function run({ agent: a, model: md, content }) {
  allow = a.allow !== false;
  route = md.route === 'claude-code' ? 'claude-code' : 'api';
  let result = null;
  const ask = (opts, signal) => request({ t: 'ask', question: String(opts?.placeholder ?? '').slice(0, 300), ...(opts?.always ? { always: true } : {}) }, signal).then((yes) => (yes ? 'yes' : null));
  const { tools: all } = createTools({
    // CLU 2: the tool guard ended the run (too many failed calls, or a refused one repeated): it ends, saying why.
    onToolStop: (reason) => { if (!toolStopped) { toolStopped = reason; ctl?.abort(); } },
    allowActions: () => allow, ui: () => {}, openUrl: () => {}, onCommitments: () => {}, showList: () => {}, fmtWhen: (ms) => new Date(ms).toLocaleString(),
    commitmentsText: () => '', userName: a.userName || 'The user', workdir: a.dir, own: a.dir, pointScale: () => pointScale(md.model ?? ''),
    ask,
    // web_search's side search runs on the same Anthropic sign-in as this agent; other providers use the keyless engines.
    sideSearch: async () => {
      if (md.provider !== 'anthropic') return null;
      if (route === 'claude-code') return { cc: md.cc, cwd: a.dir };
      const c = await request({ t: 'creds' });
      return c?.apiKey ? { apiKey: c.apiKey, baseUrl: md.baseUrl } : null;
    },
  });
  // CLU: tools switched off in Abilities > Tools are not given to agents either.
  const off = new Set(Array.isArray(a.off) ? a.off : []);
  const tools = [
    ...[...toolsFor(a.type, all), ...connectionTools(a, ask)].filter((t) => !off.has(t.name)),
    {
      name: 'plan', description: 'Say what you are doing now, in one short line (under 60 characters). It shows on your row in the corner of their screen. Call it at the start of each new stage.',
      parameters: z.object({ now: z.string().min(1).max(120) }),
      execute: async ({ now }) => { send({ t: 'plan', text: String(now).replace(/\s+/g, ' ').trim().slice(0, 60) }); return 'ok'; },
    },
    {
      name: 'finish', description: `Report the result, once, when the work is done (or can't be done). outcome: one plain sentence under 90 characters. report: what you found or did, plain text under 1,200 characters, answer first${a.returns === 'answer' ? ' (required: it is passed on to them)' : ' (optional)'}. place: the folder, file or http(s) web address you worked on, if any. files: what they should open, paths from your folder (files/…), each with a few words on what it is. needs_you: under 70 characters, only if they must do something. Then stop.`,
      parameters: z.object({ outcome: z.string(), report: z.string().optional(), place: z.string().optional(), files: z.array(z.object({ path: z.string(), what: z.string().optional() })).max(20).optional(), needs_you: z.string().optional() }),
      execute: async (args) => {
        const r = checkFinish(args, { dir: a.dir, deliverTo: a.deliverTo, returns: a.returns });
        if (r.error) throw new Error(r.error);
        result = r.result;
        send({ t: 'finish', result });
        return 'Saved: that is what they see. You are done; stop now and write nothing more.';
      },
    },
  ];
  // CLU: what the research tools really returned (the sources and their excerpts), kept as the run goes. A small model
  // can keep calling tools past the search limit without ever finishing (a real Scout: 63 turns in 30 minutes, no
  // report); then the run is ended with what it found, as its result, so the next step gets the evidence.
  const found = new Map(); let refused = 0, stalled = null, stopNow = () => {};
  const stopP = new Promise((res) => { stopNow = res; });
  const ask_ = typeof content === 'string' ? content : (content?.[0]?.text ?? '');
  const stop = (why) => { if (!stalled) { stalled = why; ctl.abort(); stopNow(); } };
  for (const t of tools) if (t.name === 'web_search' || t.name === 'web_fetch') {
    const run = t.execute;
    t.execute = async (args, ctx) => {
      const out = await run.call(t, args, ctx);
      const text = typeof out === 'string' ? out : out?.content ?? '';
      if (/^Not searched:/.test(text)) { if (++refused >= 4) stop('it kept searching past the limit'); return out; }
      refused = 0;
      for (const h of harvest(t.name, args, text, ask_)) if (!found.has(h.url)) found.set(h.url, h);
      return out;
    };
  }
  leanTools(tools); // short schemas for the model (lean.mjs)
  if (md.modelInfo) registerRuntimeModels([md.modelInfo]);
  const ctl = new AbortController();
  const budget = (md.budget ?? 100_000) * 3.6;
  const common = {
    model: md.model, system: agentSystem(a.type, { dir: a.dir, userName: a.userName, deliverTo: a.deliverTo, returns: a.returns, connections: a.connections ?? [] }), tools, maxTurns: a.maxTurns ?? 80,
    thinking: md.thinking ?? undefined, signal: ctl.signal, priorMessages: [], transformContext: (msgs) => trimRun(msgs, budget),
  };
  const Fake = process.env.ROAMIES_FAKE_AGENT ? (await import(pathToFileURL(process.env.ROAMIES_FAKE_AGENT).href)).default : null;
  if (Fake) agent = new Fake({ ...common, provider: md.provider });
  else if (route === 'claude-code') agent = new ClaudeCodeAgent({ ...common, executable: md.cc.executable, env: md.cc.env, cwd: a.dir });
  else {
    agent = new Agent({
      ...common, provider: md.provider, maxTurnExtensions: 0, baseUrl: md.baseUrl,
      // CLU 2: a model on this computer: each request waits for the slot the main process holds, the chat first.
      ...(md.slot ? { fetch: gatedFetch(modelTransport(), slotsRemote, 'background') } : {}), transportSessionId: a.id ? `roamies-agent-${a.id}` : undefined,
      resolveCredentials: async () => {
        const c = await request({ t: 'creds' });
        if (!c?.apiKey) throw new Error(c?.error || 'No sign-in for this model.');
        return { apiKey: c.apiKey, ...(c.accountId !== undefined ? { accountId: c.accountId } : {}) };
      },
    });
  }

  let lastTick = 0, outOfTurns = false;
  const calls = new Map(); // toolCallId -> [name, args], for the tool_done message
  const tick = () => { const n = Date.now(); if (n - lastTick > 5000) { lastTick = n; send({ t: 'tick' }); } };
  const once = async (input) => {
    for await (const e of agentEvents(agent.prompt(input))) {
      if (e.type === 'text_delta' || e.type === 'thinking_delta' || e.type === 'toolcall_delta') tick();
      else if (e.type === 'tool_call_start') { calls.set(e.toolCallId, [e.name, e.args ?? {}]); send({ t: 'tool', name: e.name }); }
      else if (e.type === 'tool_call_end') {
        tick();
        const [name, args] = calls.get(e.toolCallId) ?? [e.toolName ?? '', {}];
        calls.delete(e.toolCallId);
        let text = ''; try { text = describe(name, args)?.[1] ?? ''; } catch { /* no line for it */ }
        if (name && name !== 'plan' && name !== 'finish') send({ t: 'tool_done', name, ok: !e.isError, ms: e.durationMs ?? 0, text });
      }
      else if (e.type === 'server_tool_call') send({ t: 'tool', name: 'web_search' });
      else if (e.type === 'turn_end') { const u = e.usage ?? {}; send({ t: 'turn', usage: { in: (u.inputTokens ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0), out: u.outputTokens ?? 0 } }); }
      else if (e.type === 'max_turns') outOfTurns = true;
      else if (e.type === 'error') throw e.error;
    }
  };
  // CLU: a run that would reach its 30 minutes ends itself at 24 with what it found (the same as a stalled one).
  const soon = setTimeout(() => { if (!result) stop('it was running out of time'); }, Number(a.stopMs) || Number(process.env.CLU_AGENT_STOP_MS) || 24 * 60_000);
  soon.unref?.();
  // A model call can ignore the abort (waiting on the model server): the stop doesn't wait for it (a real Writer ran on
  // to the 30-minute limit and its finished report was lost).
  await Promise.race([once(content).catch((e) => { if (!toolStopped && !stalled) throw e; }), stopP]);
  clearTimeout(soon);
  if (stalled && !result) return finishWithFound(stalled);
  if (toolStopped) return end(false, toolStopped);
  // Claude Code has no mid-run steering: what was said meanwhile is the next turn.
  while (queued.length && !outOfTurns) await once(queued.splice(0).join('\n'));
  if (!result && !outOfTurns && found.size) return finishWithFound('it stopped without reporting');
  if (!result && !outOfTurns) await once('(You stopped without calling finish. Call finish now with what you made. If you couldn\'t make it, finish with an outcome that says so in plain words.)');
  if (result) return end(true);
  if (found.size) return finishWithFound(outOfTurns ? `it used all its ${common.maxTurns} turns` : 'it ended without reporting');
  end(false, outOfTurns ? `Used all its ${common.maxTurns} turns` : 'Ended without a result');

  // The sources it really read, saved as files/sources.md and given as its result (checked like any finish).
  function finishWithFound(why) {
    // What it wrote in files/ (a Writer's report) is its result first; the sources it read go with it.
    let made = [];
    try { made = fs.readdirSync(path.join(a.dir, 'files'), { withFileTypes: true }).filter((e) => e.isFile() && e.name !== 'sources.md' && fs.statSync(path.join(a.dir, 'files', e.name)).size > 0).map((e) => e.name).slice(0, 10); } catch { /* none */ }
    if (!found.size && !made.length) return end(false, `Stopped: ${why}, and it had found nothing`);
    if (!found.size) {
      const r = checkFinish({ outcome: `Wrote ${made.join(', ')} (stopped: ${why}; not checked by it)`.slice(0, 89), report: made.map((f) => { try { return `${f}:\n${fs.readFileSync(path.join(a.dir, 'files', f), 'utf8').slice(0, 1100)}`; } catch { return f; } }).join('\n\n').slice(0, 1200), files: made.map((f) => ({ path: `files/${f}`, what: 'what it wrote before it was stopped' })) }, { dir: a.dir, deliverTo: a.deliverTo, returns: a.returns });
      if (r.error) return end(false, `Stopped: ${why}`);
      result = r.result; send({ t: 'finish', result }); return end(true);
    }
    const list = [...found.values()].slice(0, 20);
    const md = `# Sources found\n\nCLU stopped this run (${why}) and kept what its searches and reads really returned:\n\n${list.map((h, i) => `${i + 1}. [${h.title.replace(/[[\]]/g, '')}](${h.url})${h.excerpt ? `\n   ${h.excerpt.replace(/\s+/g, ' ').slice(0, 400)}` : ''}`).join('\n')}\n`;
    try { fs.mkdirSync(path.join(a.dir, 'files'), { recursive: true }); fs.writeFileSync(path.join(a.dir, 'files', 'sources.md'), md); } catch { /* reported below */ }
    const r = checkFinish({ outcome: `${made.length ? `Wrote ${made.join(', ')}; ` : ''}found ${list.length} source${list.length === 1 ? '' : 's'} (stopped: ${why})`.replace(/^f/, 'F').slice(0, 89), report: list.map((h) => `${h.title}: ${h.url}${h.excerpt ? ` (${h.excerpt.replace(/\s+/g, ' ').slice(0, 220)})` : ''}`).join('\n').slice(0, 1200), files: [...made.map((f) => ({ path: `files/${f}`, what: 'what it wrote before it was stopped' })), { path: 'files/sources.md', what: 'the sources it found, with excerpts' }] }, { dir: a.dir, deliverTo: a.deliverTo, returns: a.returns });
    if (r.error) return end(false, `Stopped: ${why}`);
    result = r.result; send({ t: 'finish', result });
    return end(true);
  }
}
