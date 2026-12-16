// CLU overhaul: brief, natural remarks while CLU works ("Hmm. Let me check a few sources."), in its calm voice,
// replacing the old fixed beats ("One sec."). They cost nothing: chosen here from the task's kind and what really
// happened, never from a model call, and never block anything (speech is made in the background).
// Rules:
// - Only for real events: the request started and nothing has been said for a moment; a tool of a kind actually
//   started (a search only once a search runs); a long wait. Never "checking sources" before a search has begun.
// - Never the user's words back to them: no restating the question.
// - Not for quick exchanges, never once CLU has started its answer (the speaker refuses then), never the same line
//   twice in a row, and at most a few per request, by the Frequency setting.
// - Humour, when on, is dry and occasional.

export const DEFAULTS = Object.freeze({ on: true, spoken: true, frequency: 'balanced', humour: 'subtle' });
export const FREQUENCIES = Object.freeze(['minimal', 'balanced', 'expressive']);
export const HUMOURS = Object.freeze(['off', 'subtle', 'normal']);
export function settingsOf(saved = {}) {
  return { on: saved?.on !== false, spoken: saved?.spoken !== false, frequency: FREQUENCIES.includes(saved?.frequency) ? saved.frequency : DEFAULTS.frequency,
    humour: HUMOURS.includes(saved?.humour) ? saved.humour : DEFAULTS.humour };
}

// What a request is about, from its words (no model).
const KINDS = [
  ['debug', /\b(debug|bug|broken|crash(?:es|ed|ing)?|error|exception|stack ?trace|not working|doesn'?t work|fails?|failing)\b/i],
  ['code', /\b(code|script|function|class|refactor|compile|build|repo|commit|python|javascript|typescript|rust|unit tests?|program)\b/i],
  ['chart', /\b(chart|graph|plot|bar chart|line chart|histogram|visuali[sz]e|statistics|trend)\b/i],
  ['molecule', /\b(molecule|molecular|chemical structure|structure of|lewis|bond(?:s|ing)?|compound|ozone|benzene)\b/i],
  ['draw', /\b(draw|diagram|sketch|flowchart|illustrat\w*|map out)\b/i],
  ['image', /\b(image|picture|render|generate an? (?:photo|image|picture)|artwork|wallpaper)\b/i],
  ['cook', /\b(recipe|cook|bake|dinner|lunch|breakfast|burger|pasta|curry|meal)\b/i],
  ['screen', /\b(screen|window|click|tab|open the|on my (?:screen|desktop)|this app)\b/i],
  ['research', /\b(search|look up|research|find out|latest|news|sources?|compare|who won|when did|how many|statistics)\b/i],
  ['reason', /\b(why|explain|prove|solve|calculate|reason|derive|think through|work out)\b/i],
];
export function kindOf(words) {
  const t = String(words ?? '');
  for (const [k, re] of KINDS) if (re.test(t)) return k;
  return 'general';
}
// What a tool's start means for the remarks.
const TOOL_KIND = { web_search: 'research', web_fetch: 'research', search_documents: 'research', read_file: 'code', edit_file: 'code', write_file: 'code', run_command: 'code',
  find_files: 'code', search_files: 'code', list_files: 'code', draw: 'draw', take_screenshot: 'screen', read_window: 'screen', act_in_app: 'screen', list_windows: 'screen',
  see_photo: 'screen', send_agent: 'agents' };
export const toolKind = (name) => TOOL_KIND[name] ?? null;

// The lines. start: the request began; tool: a tool of that kind started; wait: a long one. dry: the humour lines.
const LINES = {
  start: {
    research: ['Hmm, let me look into that.', 'Let me check a few things.', 'Interesting. Let me see what holds up.'],
    code: ['Alright, let me take a look.', 'Let me get into it.', 'Right. Let me look at the code.'],
    debug: ["Something's not behaving. I'll trace it.", 'Let me find where it goes wrong.', 'Hmm. Let me see what it is doing.'],
    chart: ["Let's see what the numbers say.", 'Let me get the numbers first.'],
    molecule: ["Let's put that molecule together.", 'Let me build that structure.'],
    draw: ["Alright, let's put this together.", 'Let me sketch that out.'],
    image: ["Let's give that a visual form.", 'Let me see how this turns out.'],
    cook: ['Planning something good?', "Let's see what makes it worth eating.", 'Food. A worthy cause.'],
    screen: ["I'll take a look at the screen.", 'Let me see what you see.'],
    reason: ['Hmm. This needs a little thought.', 'Let me work through it.', 'Give me a second to think this through.'],
    general: ['Give me a moment.', 'Let me see.', 'Hmm.', 'One moment.'],
    dry: ['A small task. I shall try to contain my excitement.', 'Leave it with me.', 'Already on it.'],
  },
  tool: {
    research: ["I'm looking at a few sources.", 'Let me check what reliable sources say.', 'Checking a couple of sources.'],
    code: ['Looking through the files.', 'Let me read the relevant part.', 'Getting my hands dirty.'],
    draw: ['Drawing it now.', 'A little construction work, then.'],
    screen: ['Looking at your screen.', 'Let me see what is there.'],
    agents: ["I'm handing part of this to an agent.", 'An agent will take this part.'],
    dry: ['The internet, as ever, has opinions.', 'Reading so you do not have to.'],
  },
  wait: {
    any: ['Still on it.', 'Nearly there.', 'This one takes a little longer.', 'Still working. It is worth getting right.'],
    dry: ['Patience. Good answers are rarely fast.', 'Still here. Still thinking.'],
  },
};
// How much each frequency allows: whether to open, which tool kinds speak, the wait before a "still on it", and the cap.
const PLAN = {
  minimal: { open: false, tools: 0, waitMs: 15_000, cap: 1 },
  balanced: { open: 'heavy', tools: 1, waitMs: 12_000, cap: 2 },
  expressive: { open: 'all', tools: 2, waitMs: 8_000, cap: 3 },
};
const HEAVY = new Set(['research', 'code', 'debug', 'chart', 'molecule', 'draw', 'image', 'screen', 'reason', 'cook']);
const DRY_CHANCE = { off: 0, subtle: 0.15, normal: 0.35 };

/**
 * One request's remarks. settings(): the saved setting; say(text): speak/show it (the speaker refuses once the answer
 * has begun); rand(): a number in [0, 1). recent: lines said lately, shared between requests (no repeats).
 */
export function createRemarks({ settings = () => ({}), rand = Math.random, recent = [] } = {}) {
  const pick = (list, dry) => {
    const s = settingsOf(settings());
    const pool = rand() < DRY_CHANCE[s.humour] && dry?.length ? dry : list;
    const fresh = pool.filter((l) => !recent.includes(l));
    const line = (fresh.length ? fresh : pool)[Math.floor(rand() * (fresh.length ? fresh : pool).length)];
    recent.push(line); if (recent.length > 8) recent.shift();
    return line;
  };
  return {
    /** For one request, with its words. → { opening(), tool(name), waiting(), count } */
    begin(words, { quick = false } = {}) {
      const s = settingsOf(settings()), plan = PLAN[s.frequency], kind = kindOf(words);
      let count = 0; const toolsSaid = new Set();
      const ok = () => s.on && !quick && count < plan.cap;
      return {
        kind,
        get count() { return count; },
        /** The request has run a moment with nothing said: an opening line, or null. */
        opening() {
          if (!ok() || !plan.open || (plan.open === 'heavy' && !HEAVY.has(kind))) return null;
          count++; return pick(LINES.start[kind] ?? LINES.start.general, LINES.start.dry);
        },
        /** A tool started: a line for its kind (once per kind), or null. */
        tool(name) {
          const k = toolKind(name);
          if (!ok() || !k || toolsSaid.has(k) || toolsSaid.size >= plan.tools || !LINES.tool[k]) return null;
          toolsSaid.add(k); count++; return pick(LINES.tool[k], LINES.tool.dry);
        },
        /** Nothing said for waitMs while it still works. */
        waiting() { if (!ok()) return null; count++; return pick(LINES.wait.any, LINES.wait.dry); },
        waitMs: plan.waitMs,
        spoken: s.spoken,
      };
    },
  };
}
