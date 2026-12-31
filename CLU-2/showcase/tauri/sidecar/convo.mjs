// CLU 2: Conversation Mode. Most of what people say to a companion (hello, how was your day, a diary line, "what do
// you remember about me", "what did you just tell me") needs no tools, yet every request carried the full agent: 38
// tool definitions and the long instructions, about 11,300 tokens. A model on this computer reads that before its
// first word (minutes on a CPU: TEST-REPORT.md). Conversation Mode answers those with a short, tool-free prompt: the
// same character and memory, the recent turns as plain text, and anything said earlier that the request asks about.
//
// The choice is made from the request (like route.mjs: no extra model call). Anything that may need a tool, a file,
// the screen, the web, an agent or a picture goes to Thinking Mode, the full agent, unchanged. A web lookup the app
// researches first (factcheck.mjs) can be answered here: the sources ride along in the message and the reply is
// checked against them as before. If the model finds it needs a tool after all, it answers with HANDOFF alone and the
// request goes to the full agent: a wrong guess costs one short call, never a weaker answer.

/** What the model writes, alone, when the request needs Thinking Mode. */
export const HANDOFF = '[[THINK]]';

// Things only the full agent can do. Any match: Thinking Mode.
const NEEDS_AGENT = [
  /\b(screen|screenshot|window|tab|desktop|click|scroll|type into|open|launch|close|quit|app)\b/i,
  /\b(files?|folders?|directory|downloads|documents|desktop|path|\.\w{1,5}\b|code|script|command|terminal|run|install|build|debug|fix|git|npm)\b/i,
  /\b(remind me(?! what| of what)|reminder|schedule|every (day|week|morning|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|tomorrow at|at \d{1,2}(:\d\d)?\s*(am|pm)?|timer|alarm|focus)\b/i,
  /\b(draw|diagram|chart|graph|plot|map|timeline|table|quiz|photo|picture|image|sketch|visuali[sz]e)\b/i,
  /\b(search|google|look (it|this|that) up|browse|website|web ?page|url|link|online|internet|news|latest|current|today'?s|this week|price|weather|score)\b/i,
  /\b(research|compare|comparison|sources?|cite|citations?|investigate|report|analy[sz]e|benchmark)\b/i,
  /\b(agent|send an?|background|(scheduled|recurring|background|cron|daily|weekly) jobs?|jobs? (that|to) run|skill|connect|connection|mcp|email|gmail|calendar|notion|slack|message (him|her|them)|send)\b/i,
  /\b(plan (my|a|the|out)|step by step|calculate|compute|solve|prove|derive|convert)\b/i,
  /\b(forget|delete|remove|change|update|set|turn (on|off)|enable|disable|settings?)\b/i,
  /https?:\/\/|www\./,
  // CLU: this computer's state (device.mjs: device_status, open_settings).
  /\b(battery|charging|wi-?fi|bluetooth|brightness|disk space|free space|storage space|cpu|processors?|ram|memory usage|uptime)\b/i,
  // CLU Phase 9: lists and drawings the chat can't make without tools (a real Qwen3 4B in quick chat said "dentist called,
  // groceries bought" without touching the list, and molecule and 3D requests handed off late, then stalled).
  /\b(task list|to-?do( list)?|checklist|my (list|tasks)|mark .{0,40}\b(done|complete|completed|finished)|tick (it )?off|cross (it )?off|(add|put) .{0,60}\bto (my|the) (list|tasks)|molecul\w*|chemical structure|structure of|3d|3-d|model of|orbit\w*|revolv\w*|animat\w*)\b/i,
];
// The rules above that are about this computer (the screen and apps, files and code, reminders, settings, its state).
const LOCAL = [NEEDS_AGENT[0], NEEDS_AGENT[1], NEEDS_AGENT[2], NEEDS_AGENT[8], NEEDS_AGENT[10]];

/**
 * Conversation or Thinking Mode for a request: { mode, why }. Opts: image (an area snap), agentish (asked for an
 * agent), news/intro/handoff (system turns, a model handoff), off (the setting), maxChars (longer is Thinking Mode).
 */
export function modeFor(text, { image = false, agentish = false, system = false, handoff = false, off = false, lookup = false, maxChars = 600 } = {}) {
  const t = String(text ?? '').trim();
  if (off) return { mode: 'thinking', why: 'off' };
  if (!t || system || t.startsWith('(')) return { mode: 'thinking', why: 'system' };
  if (image) return { mode: 'thinking', why: 'image' };
  if (agentish) return { mode: 'thinking', why: 'agent' };
  if (handoff) return { mode: 'thinking', why: 'handoff' };
  // Researched by the app first (sources in the message), unless it's about this computer: a file, the screen, an
  // app, a reminder or a setting needs the full agent's tools even when it reads like a lookup ("in calc.js, which
  // line…").
  if (lookup && !LOCAL.some((re) => re.test(t))) return { mode: 'conversation', why: 'lookup' };
  if (t.length > maxChars) return { mode: 'thinking', why: 'long' };
  const hit = NEEDS_AGENT.find((re) => re.test(t));
  if (hit) return { mode: 'thinking', why: 'tools' };
  return { mode: 'conversation', why: 'chat' };
}

const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((p) => p?.type === 'text').map((p) => p.text ?? '').join(' ') : '');
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const approx = (s) => Math.ceil(s.length / 3.6);

/**
 * The conversation so far as plain turns (no tool calls, tool results, pictures or live blocks), newest kept first,
 * within budgetTokens. Each turn is cut to maxChars. → messages as the agent keeps them
 */
export function chatHistory(messages, { budgetTokens = 1500, maxChars = 900, strip = (s) => s } = {}) {
  const turns = [];
  for (const m of messages ?? []) {
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    const raw = textOf(m.content).trim();
    if (!raw) continue;
    const text = clip(strip(raw).trim(), maxChars);
    if (!text) continue;
    // A turn of the agent's that only called tools has no text: skipped; consecutive same-role turns are joined.
    const last = turns.at(-1);
    if (last?.role === m.role) last.text = clip(`${last.text}\n${text}`, maxChars * 2);
    else turns.push({ role: m.role, text });
  }
  const out = [];
  let used = 0;
  for (let i = turns.length - 1; i >= 0; i--) {
    const cost = approx(turns[i].text);
    if (used + cost > budgetTokens && out.length) break;
    out.unshift(turns[i]); used += cost;
  }
  // The history starts with them speaking (models expect user first).
  while (out.length && out[0].role !== 'user') out.shift();
  // As the agent keeps them: a user turn's content is its text, an assistant's a list of text parts.
  return out.map((t) => (t.role === 'user' ? { role: 'user', content: t.text } : { role: 'assistant', content: [{ type: 'text', text: t.text }] }));
}

const STOP = new Set('a an and are as at be but by did do does for from had has have he her his how i if in is it its me my of on or our she so than that the their them then there they this to was we were what when where which who why will with you your yours said say tell told about again earlier before last previous ago just me us'.split(' '));
const words = (s) => (String(s).toLowerCase().match(/\p{L}[\p{L}\p{N}'-]*/gu) ?? []).filter((w) => w.length > 2 && !STOP.has(w));

/** Asking about something said before ("what did you tell me…", "remind me what we said…")? */
export const asksRecall = (text) => /\b(what|which|when|where|who)\b[^.?!]{0,40}\b(did|was|were)\b[^.?!]{0,30}\b(you|we|i)\b[^.?!]{0,30}\b(say|said|tell|told|talk|talked|mention|mentioned|discuss|discussed|decide|decided|ask|asked)\b|\b(remind me what|what did we|earlier you said|you (said|told me|mentioned) (earlier|before|last time)|our (last|previous) (chat|conversation|talk))\b/i.test(String(text ?? ''));

/**
 * What was said before that a recall question is about: the best-matching turns from this conversation (outside the
 * recent ones the model already sees) and from earlier conversations. sessions: [{ id, at, messages }] newest first.
 * → [{ from: 'this conversation'|'<date>', role, text }] (at most `limit`), found by shared words, no model call.
 */
// CLU 2 latency: a recalled turn is cut to the part that answers the question (the sentences sharing its words, and
// the ones beside them) rather than its first 500 characters: on a CPU each 100 characters is about a second and a half
// of the model reading, and the part that matters may not be at the start.
export function focusClip(text, q, max = 320) {
  if (text.length <= max) return text;
  const parts = text.match(/[^.!?\n]+[.!?]*\s*/g) ?? [text];
  const hit = parts.map((p) => words(p).filter((x) => q.has(x)).length);
  let best = 0; for (let i = 1; i < parts.length; i++) if (hit[i] > hit[best]) best = i;
  let a = best, b = best + 1, len = parts[best].length;
  while (len < max && (a > 0 || b < parts.length)) {
    const left = a > 0 ? parts[a - 1].length : Infinity, right = b < parts.length ? parts[b].length : Infinity;
    if (Math.min(left, right) + len > max) break;
    if (right <= left) { len += right; b++; } else { len += left; a--; }
  }
  const s = parts.slice(a, b).join('').trim();
  return clip(`${a > 0 ? '…' : ''}${s}${b < parts.length ? ' …' : ''}`, max + 4);
}
export function recallFor(question, { current = [], sessions = [], skip = 0, limit = 4, strip = (s) => s } = {}) {
  const q = new Set(words(question));
  // "What did you tell me": your own turns first; "what did I say": theirs.
  const prefer = /\b(i|me)\b[^.?!]{0,20}\b(say|said|tell|told|mention|mentioned|ask|asked)\b/i.test(question) && !/\byou\b[^.?!]{0,20}\b(say|said|tell|told|mention|mentioned)\b/i.test(question) ? 'user' : 'assistant';
  const out = [];
  const scan = (messages, from) => {
    for (const m of messages) {
      if (m.role !== 'user' && m.role !== 'assistant') continue;
      const text = strip(textOf(m.content)).trim();
      if (!text) continue;
      const w = words(text);
      const shared = q.size ? w.filter((x) => q.has(x)).length / Math.sqrt(q.size) : 0;
      const score = shared ? shared + (m.role === prefer ? 0.5 : 0) : 0;
      out.push({ from, role: m.role, text: focusClip(text, q, 320), score });
    }
  };
  scan(current.slice(0, Math.max(0, current.length - skip)), 'this conversation');
  for (const s of sessions) scan(s.messages ?? [], s.label ?? String(s.at ?? s.id));
  const hits = out.filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, limit);
  // "What did we talk about last time?": no shared words, so the opening of the previous conversation.
  if (!hits.length && /\b(last|previous)\b/i.test(question) && sessions[0]) {
    return (sessions[0].messages ?? []).filter((m) => m.role === 'user' && strip(textOf(m.content)).trim()).slice(0, limit)
      .map((m) => ({ from: sessions[0].label ?? String(sessions[0].at ?? sessions[0].id), role: 'user', text: clip(strip(textOf(m.content)).trim(), 300) }));
  }
  return hits.map(({ score, ...h }) => h);
}

/** The recall lines put with the message, or ''. */
export function recallNote(hits, user = 'they') {
  if (!hits.length) return '';
  const who = (h) => (h.role === 'user' ? user : 'you');
  return `(Found by the app in what was said before, for the question above. Answer from it; if it doesn't cover the question, say you don't have that in what you can see:\n${hits.map((h) => `- ${h.from}, ${who(h)}: "${h.text.replace(/\s+/g, ' ')}"`).join('\n')})`;
}

/** The short instructions for Conversation Mode: the character, how to talk, the rules that matter, and the handoff. */
export function chatSystem({ name, body, style, user, version, voice, rules = '' }) {
  return `You are ${name}, ${body} on ${user}'s screen: a desktop companion in CLU ${version}, an app made by Ashtro. You're talking with ${user} in a quick conversation.
Personality: ${style} Intelligent, curious and honest about uncertainty; you can disagree with reasons. You're an AI: never claim to be human or conscious, and never claim you did something you didn't.
${voice
    ? 'You talk out loud: write one to three short sentences of plain spoken words, with no markdown, emoji, links or code.'
    : 'You talk through small speech bubbles: one to three sentences unless asked for more. Light markdown is fine; no headings or tables.'}
Lead with the answer, then stop. A greeting or small talk gets one short sentence back (about ten words), like a person would say; so does a diary line or something they tell you to remember (acknowledge it warmly in one sentence, and only ask something if it matters). Use what you know about ${user} lightly and never recite it. Never invent their details. Each message starts with its local date and time.
After their message the app may add what you know about them (an <about-them> block) and a line in brackets (sources it found, things said before); neither is typed by them. Use them, and say when they don't cover the question.
In this mode you have no tools. If answering properly needs one (the screen, a file, an app, the web, a reminder, a drawing, an agent, a setting, or several steps of work), reply with exactly ${HANDOFF} and nothing else: the full assistant takes over at once. Don't use ${HANDOFF} for things you can answer from what you know or what's given here.${rules ? `\n${rules}` : ''}`;
}

/** The small per-request block (time zone, relevant facts, open commitments) put before their newest message. */
export function chatLive({ user, facts = [], commitments = '', notes = '', extra = '' }) {
  const lines = [];
  if (facts.length) lines.push(`What you know about ${user}:\n${facts.map((f) => `- ${f}`).join('\n')}`);
  if (notes) lines.push(notes); // CLU: working notes (working.mjs notesBlock)
  if (commitments) lines.push(`Their open commitments:\n${commitments}`);
  if (extra) lines.push(extra);
  return lines.length ? `<about-them>\n${lines.join('\n')}\n</about-them>\n` : '';
}

/**
 * Runs the conversation agent's events, watching its first words: if it hands off (HANDOFF), its stream is dropped
 * and the full agent's events are yielded instead (fullEvents(), called only then). onHandoff() is told first.
 */
export async function* withHandoff(chatEvents, fullEvents, onHandoff = () => {}) {
  const held = [];
  let text = '', decided = false;
  const it = chatEvents[Symbol.asyncIterator]();
  try {
    for (;;) {
      const { value: e, done } = await it.next();
      if (done) break;
      if (decided) { yield e; continue; }
      held.push(e);
      if (e.type === 'text_delta') text += e.text ?? '';
      const t = text.trimStart();
      if (t.startsWith(HANDOFF)) {
        await it.return?.();
        onHandoff();
        yield* fullEvents();
        return;
      }
      // Decided once the text can't be the marker any more, or the turn ended without it.
      if ((t && !HANDOFF.startsWith(t)) || e.type === 'turn_end' || e.type === 'error') {
        decided = true;
        for (const h of held.splice(0)) yield h;
      }
    }
    for (const h of held.splice(0)) yield h;
  } finally {
    await it.return?.();
  }
}

/**
 * A stream as the agent's prompt() returns it (iterable, and a promise that never rejects unhandled), running the
 * conversation agent's stream with the handoff: fullStream() is called only if it hands off.
 */
export function handoffStream(chatStream, fullStream, onHandoff) {
  chatStream.then?.(undefined, () => {});
  const full = () => { const s = fullStream(); s.then?.(undefined, () => {}); return s; };
  const gen = withHandoff(chatStream, full, onHandoff);
  return { [Symbol.asyncIterator]: () => gen, then: (ok, bad) => Promise.resolve().then(ok, bad) };
}

// ---------- CLU 2: latency, round 2 ----------
// Quick chat never "thinks". A reasoning model (qwen3 on Ollama thinks by default) would otherwise write hidden
// reasoning before its first word: seconds of silence for "hi". Ollama reads reasoning_effort "none" as think off;
// llama.cpp and LM Studio read chat_template_kwargs.enable_thinking. Other servers ignore both. If a server refuses the
// request with them (an older Ollama doesn't know "none"), it's sent again without them, and they're not sent again.
export const NO_THINK = { reasoning_effort: 'none', chat_template_kwargs: { enable_thinking: false } };
/** The request body with thinking off, or null when it isn't a JSON chat request or already says how to think. */
export function noThinkBody(body) {
  if (typeof body !== 'string' || !body.startsWith('{')) return null;
  let j; try { j = JSON.parse(body); } catch { return null; }
  if (!Array.isArray(j.messages) || 'reasoning_effort' in j || 'think' in j || 'chat_template_kwargs' in j) return null;
  return JSON.stringify({ ...j, ...NO_THINK });
}
/** A fetch for the conversation agent's requests: thinking off while the server takes it (on() says whether to try). */
export function noThinkFetch(fetchImpl, { on = () => true, log = () => {} } = {}) {
  let refused = false;
  return async (url, init = {}) => {
    const body = on() && !refused ? noThinkBody(init.body) : null;
    if (!body) return fetchImpl(url, init);
    const res = await fetchImpl(url, { ...init, body });
    if (res.status !== 400 && res.status !== 422) return res;
    refused = true; log('no_think_refused', { status: res.status });
    await res.text().catch(() => '');
    return fetchImpl(url, init);
  };
}
/** The request that reads the conversation prompt ahead (the model keeps it, so the first message only adds its own
 *  words): the same system prompt the next chat request will start with, one token back, thinking off. */
export function primeBody({ model, system, noThink = true }) {
  return JSON.stringify({ model, messages: [{ role: 'system', content: system }, { role: 'user', content: '.' }], max_tokens: 1, stream: false, ...(noThink ? NO_THINK : {}) });
}
