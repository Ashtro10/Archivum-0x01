// CLU: the visual fast path. A drawing request used to go through the full agent: every model call carried all 43
// tools (~8,200 tokens of descriptions, 64% of a 13,000-token prompt), and a 4B model on a CPU spent 14 minutes on a
// timeline and 22 on a savings graph it never drew (measured with a real Qwen3 4B on 4 cores: the prompt read at ~23
// tokens a second, answers written at ~1). Here a request that plainly asks for one kind of visual is recognised first:
// - nothing for the model to decide (a known molecule by name; compound interest from its numbers): no model call,
//   CLU builds the drawing itself;
// - otherwise ONE model call with only that kind's short spec (a few hundred tokens), thinking off, asking for a small
//   JSON object; CLU checks it with the same checks as the draw tool (checkDraw) and draws it with its own renderer.
// A spec that fails its check gets one repair with the exact problem; if that fails too the user is told what went
// wrong. Anything not plainly one of these kinds goes to the full agent as before.
import { smilesFor } from './molecules.mjs';
import { bodiesSceneAsked, solarSystemAsked, spaceTimelineAsked } from './science.mjs';

const num = (s) => Number(String(s).replace(/[,\s]/g, ''));
const MONEY = /\$\s?([\d,]+(?:\.\d+)?)\s*(k|thousand|m|million)?|([\d,]+(?:\.\d+)?)\s*(?:dollars|usd|pounds|euros|rupees)/i;

/** Compound growth from the words: principal, rate and years, or null. */
export function compoundAsked(text) {
  const t = String(text);
  if (!/\b(graph|chart|plot|draw|show|visuali[sz]e)\b/i.test(t) || !/\b(invest\w*|sav\w*|grow\w*|compound\w*|interest)\b/i.test(t)) return null;
  const m = MONEY.exec(t), r = /(\d+(?:\.\d+)?)\s*%/.exec(t), y = /(\d{1,3})\s*(?:years?|yrs?)\b/i.exec(t);
  if (!m || !r || !y) return null;
  let p = num(m[1] ?? m[3]);
  const unit = (m[2] ?? '').toLowerCase();
  if (unit === 'k' || unit === 'thousand') p *= 1e3; else if (unit === 'm' || unit === 'million') p *= 1e6;
  const rate = Number(r[1]) / 100, years = Number(y[1]);
  if (!(p > 0) || !(rate > 0 && rate < 1) || !(years >= 1 && years <= 100)) return null;
  const monthly = /\bmonthly\b/i.test(t), n = monthly ? 12 : 1;
  return { principal: p, rate, years, perYear: n };
}

/** The graph for compound growth, every year computed: value = P × (1 + r/n)^(n·t). */
export function compoundMarks({ principal, rate, years, perYear = 1 }) {
  const pts = Array.from({ length: years + 1 }, (_, t) => [t, Math.round(principal * (1 + rate / perYear) ** (perYear * t) * 100) / 100]);
  const end = pts.at(-1)[1], fmt = (v) => `$${Math.round(v).toLocaleString('en-US')}`;
  const top = Math.ceil(end / 10 ** Math.floor(Math.log10(end))) * 10 ** Math.floor(Math.log10(end));
  return {
    end, points: pts,
    marks: [{ kind: 'graph', title: `${fmt(principal)} at ${+(rate * 100).toFixed(2)}% for ${years} years`, x_range: [0, years], y_range: [0, top], x_label: 'years', y_label: 'value ($)',
      plots: [{ points: pts, tone: 'accent', label: `${perYear === 12 ? 'monthly' : 'yearly'} compounding` }], dots: [{ x: years, y: end, label: fmt(end) }] }],
    say: `${fmt(principal)} growing at ${+(rate * 100).toFixed(2)}% a year becomes ${fmt(end)} after ${years} years.`,
  };
}

const MOLE_OF = /\b(?:molecul\w*\s+|chemical\s+)?(?:structure|formula|molecule|diagram)\s+(?:of|for)\s+(?:an?\s+|the\s+)?([a-z][a-z0-9 ,'-]{1,40}?)(?:\s+molecule)?\s*$/i;
const MOLE_X = /\b([a-z][a-z0-9'-]{2,30})\s+(?:molecule|molecular structure|structure)\b/gi;
const FILLER = /^(the|a|an|its|this|that|molecular|chemical|show|draw|me)$/i;
/** The kind of visual a request plainly asks for, or null. */
export function visualAsked(text) {
  const t = String(text).trim();
  if (t.length > 400 || /\b(on (my|the) screen|this (page|window|app)|here|that|it)\b.*\b(point|circle|highlight|click)\b/i.test(t)) return null;
  if (!/\b(draw|show|make|create|graph|chart|plot|visuali[sz]e|generate|render|build|give me|what does|structure|paint|imagine)\b/i.test(t)) return null;
  const c = compoundAsked(t);
  if (c) return { kind: 'compound', ...c };
  // Built from sourced data (science.mjs), no model call: the solar system; space-history timelines.
  if (solarSystemAsked(t)) return { kind: 'infographic', dataset: 'solar' };
  { const ev = spaceTimelineAsked(t); if (ev) return { kind: 'timeline', dataset: 'space', events: ev }; }
  { const b = bodiesSceneAsked(t); if (b) return { kind: 'model', dataset: 'bodies', ...b }; }
  const bare = t.replace(/[.?!]+$/, ''), of = MOLE_OF.exec(bare);
  const names = [of?.[1], ...[...bare.matchAll(MOLE_X)].map((x) => x[1])].filter((n) => n && !FILLER.test(n.trim()));
  for (const n of names) { const name = n.replace(/\b(the|a|an|molecular|chemical)\b/gi, '').trim(); if (smilesFor(name)) return { kind: 'molecule', name }; }
  // A picture from an image model (a painting, a photo-like scene), not a diagram: the image engine, or plainly not.
  if (/\b(generate|make|create|paint|render|draw)\b.{0,40}\b(image|picture|painting|photo|illustration|artwork|wallpaper|concept art)\b/i.test(t) && !/\bpixel\b|diagram|chart|graph|time ?line|molecul|\b3-?d\b/i.test(t)) return { kind: 'image' };
  if (/\bpixel[- ]?art\b|\b(8|16)-?bit (picture|sprite|art|image)\b|\bsprite\b/i.test(t)) return { kind: 'pixel' };
  if (/\binfo ?graphic\b|\bfact ?sheet\b|\bvisual (summary|explainer)\b/i.test(t)) return { kind: 'infographic' };
  if (/\btime ?line\b/i.test(t)) return { kind: 'timeline' };
  if (/\b(flow ?chart|flow diagram|process diagram|decision tree)\b/i.test(t)) return { kind: 'flow' };
  if ((/\b3-?d\b|\bthree[- ]dimensional\b/i.test(t) || /\b(orbit\w*|revolv\w*)\b/i.test(t)) && /\b(model|scene|draw|show|make|create|render|build|simulat\w*)\b/i.test(t)) return { kind: 'model' };
  if (/\b(bar (chart|graph)|bars comparing|compare .{0,40} (in|as) a (bar )?chart)\b/i.test(t)) return { kind: 'bars' };
  if (/\b(line (graph|chart)|graph|plot)\b/i.test(t) && !/\b(knowledge|social|dependency|network) graph\b/i.test(t)) return { kind: 'graph' };
  return null;
}

// What the model writes for each kind: one small JSON object (and nothing else).
const SPECS = {
  timeline: `{"title": "short title", "events": [{"when": "1957", "text": "what happened, under 60 characters"}, ...]}  (3 to 10 events, in order; "when" a year or short date)`,
  graph: `{"title": "short title", "x_label": "...", "y_label": "...", "x_range": [min, max], "y_range": [min, max], "plots": [{"label": "...", "points": [[x, y], [x, y], ...]}]}  (1 to 4 plots, 2 to 60 points each, real values; ranges cover every point)`,
  bars: `{"title": "short title", "unit": "...", "bars": [{"label": "...", "value": 12.5}, ...]}  (2 to 12 bars, real values)`,
  flow: `{"title": "short title", "dir": "down", "nodes": [{"id": "a", "text": "step, under 60 characters", "shape": "box"}, ...], "links": [{"from": "a", "to": "b", "label": "optional"}, ...]}  (3 to 16 nodes; shape box, round (start or end) or diamond (a decision); every link's ends are node ids)`,
  model: `{"title": "short title", "parts": [{"shape": "sphere", "at": [x, y, z], "size": [x, y, z], "tone": "amber", "label": "...", "motion": {"do": "orbit", "around": [0, 0, 0], "axis": "y", "secs": 8}}, ...]}  (1 to 20 parts; shape sphere, box, cylinder, cone or torus; tone accent, teal, amber, coral, lilac, sky, lime, red or white; motion optional: spin, orbit (around a point), slide (to a point) or pulse). A planet is a sphere at [0, 0, 0]; its rings a flat torus there (size [2.2, 0.3, 2.2]); a moon a small sphere away from it (at [1.6, 0, 0], size [0.2, 0.2, 0.2]) with motion orbit around [0, 0, 0]. Only things that move get a motion.`,
  infographic: `{"title": "short title", "sections": [{"kind": "card", "title": "...", "text": "one key idea, under 80 characters", "items": ["short fact", ...]}, {"kind": "bars", "title": "...", "unit": "...", "bars": [{"label": "...", "value": 1.0}, ...]}, {"kind": "timeline", "title": "...", "events": [{"when": "1610", "text": "under 60 characters"}, ...]}]}  (2 to 4 sections; kind card, bars or timeline; real facts and numbers; "when" under 16 characters)`,
  pixel: `{"title": "short title", "outline": "#1a1a1a", "shapes": [{"type": "circle", "x": 8, "y": 9, "r": 5, "color": "#ff9933"}, {"type": "triangle", "points": [[3, 6], [5, 1], [7, 5]], "color": "#ff9933"}, {"type": "triangle", "points": [[9, 5], [11, 1], [13, 6]], "color": "#ff9933"}, {"type": "rect", "x": 6, "y": 8, "w": 1, "h": 1, "color": "#000000"}, {"type": "rect", "x": 10, "y": 8, "w": 1, "h": 1, "color": "#000000"}, {"type": "line", "from": [9, 11], "to": [12, 11], "color": "#cc3366"}, {"type": "pixel", "x": 8, "y": 10, "color": "#ff6699"}, ...]}  (a 16 by 16 grid, x 0 to 15 left to right, y 0 to 15 top to bottom; shapes drawn in order, later ones on top; big shapes for the body first, then the details: eyes, nose, stripes; colours #rrggbb)`,

};
export const specKinds = Object.keys(SPECS);

/** The model's instructions for one kind: short, so a model on this computer reads them in seconds. */
export function specSystem(kind) {
  return `You turn a request into the data for one ${kind === 'pixel' ? 'pixel-art picture' : kind === 'model' ? '3D model' : kind}. Answer with ONE JSON object in this shape and nothing else (no words before or after, no code fence):
${SPECS[kind]}
Use correct facts and numbers. Keep text short.`;
}

/** The first JSON object in an answer (code fences and words around it allowed), or null. */
export function jsonIn(text) {
  const s = String(text ?? '').replace(/<think>[\s\S]*?<\/think>/g, '');
  const start = s.indexOf('{');
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true; else if (c === '{') depth++; else if (c === '}' && --depth === 0) { try { return JSON.parse(s.slice(start, i + 1)); } catch { return null; } }
  }
  return null;
}

/**
 * Pixel art from shapes on a 16×16 grid (a small model draws shapes far better than it counts characters: a real Qwen3
 * 4B sent 16 rows of nothing, twice). Circles, rectangles, triangles, lines and single pixels are filled in order;
 * then every empty pixel next to a filled one gets the outline colour. → { palette, rows } for the pixel_art tool.
 */
export function rasterize(j, N = 16) {
  const shapes = Array.isArray(j?.shapes) ? j.shapes.slice(0, 60) : [];
  if (!shapes.length) throw new Error('Give the shapes of the picture.');
  const HEXC = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i, col = (c) => (typeof c === 'string' && HEXC.test(c) ? (c.startsWith('#') ? c : `#${c}`).toLowerCase() : null);
  const g = Array.from({ length: N }, () => Array(N).fill(null)), put = (x, y, c) => { x = Math.round(x); y = Math.round(y); if (c && x >= 0 && y >= 0 && x < N && y < N) g[y][x] = c; };
  const inTri = (px, py, [[ax, ay], [bx, by], [cx, cy]]) => { const d = (x1, y1, x2, y2, x3, y3) => (x1 - x3) * (y2 - y3) - (x2 - x3) * (y1 - y3); const d1 = d(px, py, ax, ay, bx, by), d2 = d(px, py, bx, by, cx, cy), d3 = d(px, py, cx, cy, ax, ay); return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0)); };
  for (const sh of shapes) {
    const c = col(sh?.color ?? sh?.colour ?? sh?.fill); if (!c) continue;
    const n = (v) => Number(v);
    if (sh.type === 'circle' || sh.type === 'ellipse') { const r = n(sh.r ?? sh.radius ?? 1), rx = n(sh.rx ?? r), ry = n(sh.ry ?? r); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (((x - n(sh.x)) / (rx + 0.5)) ** 2 + ((y - n(sh.y)) / (ry + 0.5)) ** 2 <= 1) put(x, y, c); }
    else if (sh.type === 'rect' || sh.type === 'square') { for (let y = n(sh.y); y < n(sh.y) + Math.max(1, n(sh.h ?? sh.height ?? 1)); y++) for (let x = n(sh.x); x < n(sh.x) + Math.max(1, n(sh.w ?? sh.width ?? 1)); x++) put(x, y, c); }
    else if (sh.type === 'triangle' && Array.isArray(sh.points) && sh.points.length === 3) { for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (inTri(x, y, sh.points.map((p) => p.map(Number)))) put(x, y, c); }
    else if (sh.type === 'line') { const [x0, y0] = (sh.from ?? [sh.x1, sh.y1]).map(Number), [x1, y1] = (sh.to ?? [sh.x2, sh.y2]).map(Number), steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1); for (let k = 0; k <= steps; k++) put(x0 + ((x1 - x0) * k) / steps, y0 + ((y1 - y0) * k) / steps, c); }
    else if (sh.type === 'pixel' || sh.type === 'dot') put(n(sh.x), n(sh.y), c);
  }
  const out = col(j.outline);
  if (out) { const filled = g.map((r) => r.map(Boolean)); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (!filled[y][x] && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => filled[y + dy]?.[x + dx])) g[y][x] = out; }
  const keys = '#abcdefghijlmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', palette = { '.': 'clear' }, byCol = new Map();
  const rows = g.map((r) => r.map((c) => { if (!c) return '.'; if (!byCol.has(c)) { const k = keys[byCol.size] ?? '?'; byCol.set(c, k); palette[k] = c; } return byCol.get(c); }).join(''));
  return { palette, rows };
}
/** A date shortened to fit (16 characters): "4.5 billion years ago" → "4.5 bn yrs ago". */
export const shortWhen = (w) => String(w ?? '').replace(/\bbillion\b/gi, 'bn').replace(/\bmillion\b/gi, 'm').replace(/\bthousand\b/gi, 'k').replace(/\byears?\b/gi, 'yrs').replace(/\bcentury\b/gi, 'c.').replace(/\s+/g, ' ').trim().slice(0, 16);
/** A spec → the draw marks (or, for pixel art, the pixel_art tool's arguments). */
export function marksFrom(kind, j) {
  if (!j || typeof j !== 'object') throw new Error('The answer had no JSON object.');
  const title = String(j.title ?? '').slice(0, 60) || undefined;
  if (kind === 'pixel') return { pixel: j.rows && j.palette ? { title: title ?? 'pixel art', palette: j.palette, rows: j.rows } : { title: title ?? 'pixel art', ...rasterize(j) } };
  if (kind === 'timeline') return { marks: [{ kind: 'timeline', title, events: (j.events ?? []).slice(0, 10).map((e) => ({ when: shortWhen(e.when), text: String(e.text ?? '').slice(0, 60) })) }] };
  if (kind === 'graph') return { marks: [{ kind: 'graph', title, x_label: j.x_label && String(j.x_label).slice(0, 24), y_label: j.y_label && String(j.y_label).slice(0, 24), x_range: j.x_range, y_range: j.y_range, plots: (j.plots ?? []).slice(0, 4).map((p) => ({ label: p.label && String(p.label).slice(0, 30), points: p.points })) }] };
  if (kind === 'bars') return { marks: [{ kind: 'bars', title, unit: j.unit && String(j.unit).slice(0, 20), bars: (j.bars ?? []).slice(0, 12).map((b) => ({ label: String(b.label ?? '').slice(0, 30), value: Number(b.value) })) }] };
  if (kind === 'flow') return { marks: [{ kind: 'flow', title, dir: j.dir === 'right' ? 'right' : 'down', nodes: j.nodes, links: j.links }] };
  if (kind === 'model') return { marks: [{ kind: 'model', title, parts: j.parts }] };
  if (kind === 'infographic') {
    // Each section is a card of its own (a beat each, so they draw one after another), through the same builders.
    const secs = (Array.isArray(j.sections) ? j.sections : []).filter((x) => x && ['card', 'bars', 'timeline'].includes(x.kind)).slice(0, 4);
    if (secs.length < 2) throw new Error('An infographic needs 2 to 4 sections (card, bars or timeline).');
    return { beats: secs.map((x) => (x.kind === 'card'
      ? { kind: 'card', title: String(x.title ?? '').slice(0, 60) || undefined, text: String(x.text ?? x.title ?? '').slice(0, 80), items: (x.items ?? []).slice(0, 8).map((v) => String(v).slice(0, 120)) }
      : marksFrom(x.kind, x).marks[0])), title };
  }
  throw new Error(`Unknown kind ${kind}.`);
}

/** Fills in ranges a graph left out, from its points (a missing range only; a wrong one is the check's to refuse). */
export function fillRanges(m) {
  if (m.kind !== 'graph' || !Array.isArray(m.plots)) return m;
  const pts = m.plots.flatMap((p) => (Array.isArray(p.points) ? p.points : [])).filter((q) => Array.isArray(q) && q.length === 2 && q.every(Number.isFinite));
  if (!pts.length) return m;
  const span = (i) => { const v = pts.map((q) => q[i]); const lo = Math.min(...v), hi = Math.max(...v); return [Math.min(0, lo), hi === lo ? hi + 1 : hi]; };
  return { ...m, x_range: Array.isArray(m.x_range) ? m.x_range : span(0), y_range: Array.isArray(m.y_range) ? m.y_range : span(1) };
}

// ---------------------------------------------------------------- task lists: the same idea (CLU, after a real run)
// "Make me a task list called This week: a, b, c" is read here (no model call); a change to a saved list ("mark the
// dentist as done, and change the slides to Friday") is one small model call given that list's own items, answering
// with operations as JSON, applied through the task-list store (tasklists.mjs). The full agent took ~15 minutes a turn
// for these with a real Qwen3 4B on a CPU (its 13,000-token prompt).
const LIST_WORDS = /\b(task ?list|to-?do(?: list)?|checklist|list)\b/i;
/** A new list asked for with its items in the words, or null. → { title, items }. */
export function listCreateAsked(text) {
  const t = String(text).trim();
  const m = /^(?:please\s+)?(?:make|create|start|set up)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:new\s+)?(?:task ?list|to-?do(?: list)?|checklist|list)(?:\s+(?:called|named|titled)\s+["“]?([^:"”]{1,60}?)["”]?)?(?:\s+for\s+([^:]{1,40}?))?\s*[:\-–]\s*(.+)$/i.exec(t);
  if (!m) return null;
  const items = m[3].replace(/[.!]+$/, '').split(/\s*(?:,|;|\band\b)\s*/i).map((x) => x.trim()).filter(Boolean);
  if (items.length < 1 || items.length > 30) return null;
  const title = (m[1] ?? m[2] ?? 'Tasks').trim();
  return { title: title.replace(/^\w/, (c) => c.toUpperCase()).slice(0, 60), items: items.map((x) => x.replace(/^\w/, (c) => c.toUpperCase()).slice(0, 120)) };
}
/** A change to a saved list (it names the list, or it is about ticking, adding, changing or removing items). */
export function listChangeAsked(text, titles = []) {
  const t = String(text);
  const named = titles.find((x) => new RegExp(`\\b${x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(t));
  const verb = /\b(mark|tick|untick|cross (?:it )?off|done|finished|complete|add|put|change|rename|move|remove|delete|take off)\b/i.test(t);
  if (!verb || (!named && !LIST_WORDS.test(t))) return null;
  if (/^\s*(show|what'?s on|read|list)\b/i.test(t)) return null;
  return { title: named ?? null };
}
/** The model's instructions for a change, given the list's items. */
export function listChangeSystem(list) {
  return `The user's task list "${list.title}" has these items: ${list.items.map((it, k) => `${k + 1}. ${it.text}${it.done ? ' [done]' : ''}`).join('; ')}.
Turn their message into changes to this list. Answer with ONE JSON object and nothing else:
{"ops": [{"op": "tick", "item": 2}, {"op": "edit", "item": 1, "text": "new words"}, {"op": "add", "text": "new item"}, {"op": "untick", "item": 3}, {"op": "remove", "item": 4}]}
"item" is the item's number from the list above. Only the changes they asked for.`;
}
export const LIST_OPS = new Set(['tick', 'untick', 'edit', 'add', 'remove']);
/** "Show me my This week list": the saved list by its title (or the latest one), or null. */
export function listShowAsked(text, titles = []) {
  const t = String(text);
  if (!/^\s*(?:please\s+)?(show|open|display|bring up|what'?s on|read( me)?)\b/i.test(t) || !LIST_WORDS.test(t)) return null;
  const named = titles.find((x) => new RegExp(`\\b${x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(t));
  return named || /\bmy\b/i.test(t) ? { title: named ?? null } : null;
}
