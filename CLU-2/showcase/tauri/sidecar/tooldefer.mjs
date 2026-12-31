// CLU 2 latency: the full agent's prompt on a model on this computer. Every request carries every tool's definition,
// and on a CPU the model reads about 65 tokens a second: the 38 tools were ~8,100 of the prompt's ~11,300 tokens, and
// draw alone (its diagram, chart, map and timeline fields) ~3,000 of them, though most requests draw nothing.
//
// So on a model on this computer, a few large tools that are used only when asked for by what they do (draw; adding a
// connection; scheduling a job; pinning the avatar; installing or saving a skill) go out in full only when the request
// (or the conversation's last few turns) is about that. Otherwise a short version is offered in its place, under the
// same name: calling it loads the full one for the next step, and the model uses it then. Nothing is lost, a use the
// words didn't announce costs one short extra step, and the prompt reads that much sooner. The deferred tools always
// come last, in a fixed order, so the prompt up to them stays the same either way (what a model server's prompt cache
// keeps). A model elsewhere (with its own prompt cache, and no slow prompt reading) always gets the full list, as before.
import { z } from 'zod';

/** Words that mean a drawing is wanted (the request, or one of the last few turns). */
// CLU: also molecules and structures, 3D models and motion, and planning lists (the tutorial's demos), so a local model
// is offered the full draw tool for them instead of its short form.
export const DRAW_WORDS = /\b(draw|drawing|drew|diagram|chart|graph|plot|map|timeline|table|sketch|visuali[sz]e|illustrat\w*|flow ?chart|mind ?map|picture|show (me )?(how|what|where)|explain (it )?visually|molecul\w*|chemical structure|structure of|3d|3-d|model of|orbit\w*|revolv\w*|animat\w*|task list|to-?do( list)?|checklist|weekly plan|plan (my|the|this) week)\b/i;

/** The tools that wait to be asked for, in the order they go last, each with the words that ask for it. */
export const DEFERRED = [
  { name: 'add_connection', words: /\b(connect\w*|connection|integrat\w*|mcp|plug-?in|server|link (up|my)|add (a |an )?(app|service|account))\b/i, what: 'Connect a new service or app to CLU (an MCP connection).' },
  { name: 'schedule_job', words: /\b(schedul\w*|every (day|week|weekday|morning|evening|night|hour|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|daily|weekly|monthly|recurring|each (day|week|morning)|jobs?|cron)\b/i, what: 'Schedule a job that runs by itself at set times.' },
  { name: 'pin_avatar', words: /\b(pin|unpin|stay (here|there|put|in|at)|corner|move (yourself|over|away|aside|left|right|up|down)|out of the way|stop following|follow (me|the (cursor|mouse))|where you (sit|stay))\b/i, what: 'Pin CLU\'s avatar to a place on screen, or let it follow the cursor again.' },
  { name: 'install_skill', words: /\bskills?\b/i, what: 'Install a skill from a link or file.' },
  { name: 'save_skill', words: /\bskills?\b|\b(remember how|learn (how|this|to)|next time do)\b/i, what: 'Save a reusable skill: how to do something, for next time.' },
  { name: 'search_documents', words: /\b(documents?|docs?|pdfs?|my (files?|notes|report|papers?|contract|manual|warranty)|imported|the (report|contract|manual|warranty|paper))\b/i, what: 'Search the documents the user imported into CLU (their PDFs, Word files, notes) for passages.' },
  { name: 'draw', words: DRAW_WORDS, what: 'Draw on screen: diagrams, charts, maps, timelines, sketches, explanations with pictures.' },
  // CLU: teams of specialists (team.mjs): only offered in full when a request talks about agents or the family.
  { name: 'send_team', words: /\b(team|agents?|scout|builder|writer|reviewer|tidier|specialists?|delegat\w*|in the background|hand (it|this) off)\b/i, what: 'Split a job into steps for specialist agents (Scout, Builder, Writer, Reviewer, Tidier) that build on each other.' },
  { name: 'team_status', words: /\b(team|agents?|scout|builder|writer|reviewer|tidier|how is it going|progress)\b/i, what: 'How a team job of specialist agents is going.' },
  // CLU Stage 6 and 2: saved task lists, and the capability registry.
  { name: 'task_list', words: /\b(task ?lists?|tasks?|to-?dos?|checklists?|lists?|tick|untick|cross (it )?off|mark .{0,40}\b(done|complete|finished)|weekly plan|errands?)\b/i, what: "The user's saved task lists: create, add, edit, tick, remove, show." },
  { name: 'pixel_art', words: /\b(pixel|pixels|8-?bit|16-?bit|sprites?|retro|icon)\b/i, what: 'Make pixel art: a real PNG drawn pixel by pixel.' },
  { name: 'capabilities', words: /\b(capabilit\w*|abilit\w*|can you|are you able|do you know how|what can you|tools?|possible for you|develop|evolve)\b/i, what: 'Look up what CLU can do for a request, and whether it is ready.' },
];

const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x?.type === 'text').map((x) => x.text).join(' ') : '');
/** Whether the conversation's last few messages used this tool or asked for what it does. */
export function usedLately(messages = [], d, n = 6) {
  for (const m of messages.slice(-n)) {
    if (m?.role === 'assistant' && Array.isArray(m.content) && m.content.some((c) => (c?.type === 'tool_call' || c?.type === 'toolCall') && c.name === d.name)) return true;
    if (m?.role === 'user' && d.words.test(textOf(m.content))) return true;
  }
  return false;
}
/** draw, as before (kept for callers and tests). */
export const drewLately = (messages = [], n = 6) => usedLately(messages, DEFERRED.find((d) => d.name === 'draw'), n);

/**
 * The tools a request is offered, as one array kept by the agent (it reads it again every step).
 * all: every tool. guard(fn): the wrapper every tool runs through (the characters' rule).
 * set({ words, messages, local }): fills the array for this request; returns { full: [...], short: [...] } names.
 * A call to a short tool loads the full one.
 */
// extra(): tools that come and go while CLU runs (Project Evolve's activated skills, evolve-registry.mjs), added on
// each fill, after the fixed ones.
export function createToolSet(all, { guard = (fn) => fn, log = () => {}, deferred = DEFERRED, hidden = () => false, extra = () => [] } = {}) {
  const defs = deferred.map((d) => ({ ...d, full: all.find((t) => t.name === d.name) })).filter((d) => d.full);
  const fullOf = new Set(defs.map((d) => d.full));
  const rest = all.filter((t) => !fullOf.has(t));
  const list = [];
  const loaded = new Set(), want = new Set();
  let local = false, words = '', messages = [];
  const shortOf = (d) => ({
    name: d.name,
    label: d.full.label,
    description: `${d.what} This is the short form: call it with what you want, and the full tool is ready on your next step (then call ${d.name} again with its full fields).`,
    parameters: z.object({ what: z.string().describe('What you want it to do, in a few words') }),
    rawInputSchema: { type: 'object', properties: { what: { type: 'string', description: 'What you want it to do, in a few words' } }, required: ['what'] },
    execute: guard(async ({ what } = {}) => {
      loaded.add(d.name); want.add(d.name); fill();
      log('tool_loaded', { tool: d.name, what: String(what ?? '').slice(0, 80) });
      return `The full ${d.name} tool is ready now. Call ${d.name} again with its full fields.`;
    }),
  });
  const shorts = new Map(defs.map((d) => [d.name, shortOf(d)]));
  function fill() {
    list.length = 0;
    // CLU: a tool with nothing to work on yet (search_documents with no documents) isn't offered at all.
    // CLU: hidden(name, words, messages): also told this request's words (the device tools are offered only when it's
    // about this computer).
    const hide = (n) => hidden(n, words, messages);
    const more = () => { const names = new Set(list.map((t) => t.name)); for (const t of extra()) if (!names.has(t.name) && !hide(t.name)) list.push(t); };
    if (!local) { list.push(...all.filter((t) => !hide(t.name))); more(); return; }
    list.push(...rest.filter((t) => !hide(t.name)));
    for (const d of defs) if (!hide(d.name)) list.push(want.has(d.name) ? d.full : shorts.get(d.name));
    more();
  }
  fill();
  return {
    tools: list,
    /** For this request: each deferred tool in full when it's wanted (or not on this computer), else its short form. */
    set({ words: w = '', messages: ms = [], local: here = false } = {}) {
      local = here; words = w; messages = ms; loaded.clear(); want.clear();
      for (const d of defs) if (!local || d.words.test(words) || usedLately(messages, d)) want.add(d.name);
      fill();
      return { full: defs.filter((d) => want.has(d.name)).map((d) => d.name), short: defs.filter((d) => !want.has(d.name)).map((d) => d.name) };
    },
    /** The tools a short form loaded during this request. */
    get loaded() { return [...loaded]; },
    /** Rebuild the list now (the extra tools changed). */
    refresh: () => fill(),
  };
}
