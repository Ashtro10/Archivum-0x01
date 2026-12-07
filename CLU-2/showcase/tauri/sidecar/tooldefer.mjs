// CLU 2 latency: the full agent's prompt on a model on this computer. Every request carries every tool's definition,
// and on a CPU the model reads about 65 tokens a second: the 38 tools were ~8,100 of the prompt's ~11,300 tokens, and
// draw alone (its diagram, chart, map and timeline fields) ~3,000 of them, though most requests draw nothing.
//
// So on a model on this computer, draw's full definition is sent only when the request (or the conversation's last
// few turns) is about a drawing. Otherwise a short draw is offered in its place, under the same name: calling it loads
// the full one for the next step, and the model draws then. Nothing is lost, a drawing the words didn't announce costs
// one short extra step, and the rest of the prompt reads ~3,000 tokens sooner. draw is always the last tool, so the
// prompt up to it stays the same either way (what a model server's prompt cache keeps). A model elsewhere (with its
// own prompt cache, and no slow prompt reading) always gets the full list, as before.
import { z } from 'zod';

/** Words that mean a drawing is wanted (the request, or one of the last few turns). */
export const DRAW_WORDS = /\b(draw|drawing|drew|diagram|chart|graph|plot|map|timeline|table|sketch|visuali[sz]e|illustrat\w*|flow ?chart|mind ?map|picture|show (me )?(how|what|where)|explain (it )?visually)\b/i;

/** Whether the conversation's last few messages drew something or asked for a drawing. */
export function drewLately(messages = [], n = 6) {
  for (const m of messages.slice(-n)) {
    if (m?.role === 'assistant' && Array.isArray(m.content) && m.content.some((c) => (c?.type === 'tool_call' || c?.type === 'toolCall') && c.name === 'draw')) return true;
    if (m?.role === 'user') {
      const t = typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.filter((c) => c?.type === 'text').map((c) => c.text).join(' ') : '';
      if (DRAW_WORDS.test(t)) return true;
    }
  }
  return false;
}

/**
 * The tools a request on this computer is offered, as one array kept by the agent (it reads it again every step).
 * all: every tool (draw among them). guard(fn): the wrapper every tool runs through (the characters' rule).
 * set({ words, messages, local }): fills the array for this request. A call to the short draw loads the full one.
 */
export function createToolSet(all, { guard = (fn) => fn, log = () => {} } = {}) {
  const full = all.find((t) => t.name === 'draw');
  const rest = all.filter((t) => t !== full);
  const list = [];
  let loaded = false;
  const stub = full && {
    name: 'draw',
    label: full.label,
    description: 'Draw on screen: diagrams, charts, maps, timelines, sketches, explanations with pictures. This is the short form: call it with what you want to draw, and the full drawing tool is ready on your next step (then call draw again with the drawing).',
    parameters: z.object({ what: z.string().describe('What you want to draw, in a few words') }),
    rawInputSchema: { type: 'object', properties: { what: { type: 'string', description: 'What you want to draw, in a few words' } }, required: ['what'] },
    execute: guard(async ({ what } = {}) => {
      loaded = true;
      fill(true);
      log('draw_loaded', { what: String(what ?? '').slice(0, 80) });
      return 'The full draw tool is ready now. Call draw again with the drawing itself (its full fields).';
    }),
  };
  function fill(withDraw, local = true) { list.length = 0; if (!local) { list.push(...all); return; } list.push(...rest); if (full) list.push(withDraw ? full : stub); }
  fill(true, false); // as before until a request says otherwise
  return {
    tools: list,
    /** For this request: the full draw when it's wanted (or not on this computer), else the short one. */
    set({ words = '', messages = [], local = false } = {}) {
      loaded = false;
      const want = !local || !full || DRAW_WORDS.test(words) || drewLately(messages);
      fill(want, local);
      return want ? 'full' : 'short';
    },
    get loaded() { return loaded; },
  };
}
