// CLU 2: the evidence rule for answers that used web research. After a turn that searched or fetched pages, the
// reply's cited sources and numbers are checked against what was actually retrieved in that turn:
//   - a cited site must be one whose page was read (web_search's excerpts) or fetched (web_fetch) successfully;
//   - a number must appear in the retrieved text (search snippets included: the engine did return that text);
//   - when nothing was retrieved, the answer's figures and sources are unverified, and the app says so.
//   - a reply that names sources without any research in its turn: every source and figure in it is unverified.
// The model can't be made to obey this (a small one ignores "don't fill in numbers"), so the app checks the reply
// itself and adds a line, in its own voice, naming what isn't backed by a source. Pure functions; no network.

const RESEARCH_TOOLS = new Set(['web_search', 'web_fetch']);
export const isResearchTool = (name) => RESEARCH_TOOLS.has(name);

/** A site's name for comparison: lowercase, without www./m./mobile. */
export function siteOf(urlOrHost) {
  let h = String(urlOrHost ?? '').trim().toLowerCase();
  try { if (/^[a-z]+:\/\//.test(h)) h = new URL(h).hostname; } catch { /* as written */ }
  return h.replace(/^(www|m|mobile)\./, '').replace(/\.$/, '');
}
const sameSite = (a, b) => a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
/** A tool result as text: a string, { content: string }, or content parts [{ type: 'text', text }]. */
export function textOf(res) {
  if (res == null) return '';
  if (typeof res === 'string') return res;
  const c = res.content ?? res;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((p) => (typeof p === 'string' ? p : p?.type === 'text' ? p.text ?? '' : '')).join('\n');
  return JSON.stringify(res);
}
const failed = (text) => /^\s*(Error|Blocked for safety|Failed to fetch|No search results)/i.test(String(text ?? ''));

/**
 * What a turn retrieved, from its research tool calls ([{ name, args, result, isError }]):
 * { read: [sites whose page text was retrieved], listed: [sites only in result lists], text: all retrieved text }.
 */
export function retrieved(calls) {
  const read = new Set(), listed = new Set(), text = [];
  for (const c of calls ?? []) {
    if (!isResearchTool(c?.name) || c.isError) continue;
    const r = textOf(c.result);
    if (!r || failed(r)) continue;
    if (c.name === 'web_fetch') {
      // One URL per call (or a multi-page answer with "## url" headings): each page that came back counts as read.
      const urls = [].concat(c.args?.url ?? [], c.args?.urls ?? []);
      const heads = [...r.matchAll(/^## (https?:\/\/\S+)/gm)].map((m) => m[1]);
      for (const u of heads.length ? heads : urls) read.add(siteOf(u));
      text.push(r);
      continue;
    }
    // web_search (with research.mjs's excerpts): pages after "Read from the top sources:" were read; the ranked list
    // above them is only the search engine's results.
    const [list, excerpts = ''] = r.split('Read from the top sources:');
    for (const m of excerpts.matchAll(/^(https?:\/\/\S+)\s*$/gm)) read.add(siteOf(m[1]));
    for (const m of list.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)) listed.add(siteOf(m[1]));
    text.push(r);
  }
  for (const s of read) listed.delete(s);
  return { read: [...read], listed: [...listed], text: text.join('\n\n') };
}

const plainNumber = (s) => String(s).replace(/(\d)[,   ](?=\d{3}\b)/g, '$1');
/** Figures worth checking: 3+ digits, or with decimals ("8,848.86", "5,000", "1953"), as written in plain digits. */
export function figuresIn(text) {
  return [...new Set(plainNumber(text).match(/\b\d{3,}(?:\.\d+)?\b|\b\d+\.\d+\b/g) ?? [])];
}
/** Sites a reply cites: links and bare domain names (everestclimbingregistry.com). */
export function citedSites(text) {
  const t = String(text ?? '');
  const out = new Set();
  for (const m of t.matchAll(/https?:\/\/[^\s)\]>"']+/g)) out.add(siteOf(m[0]));
  for (const m of t.replace(/https?:\/\/[^\s)\]>"']+/g, ' ').matchAll(/\b((?:[a-z0-9-]+\.)+(?:com|org|net|gov|edu|int|info|io|co\.uk|org\.uk|ac\.uk|de|fr|np|in|au|ca))\b/gi)) out.add(siteOf(m[1]));
  return [...out];
}

/**
 * The check for one turn. `reply`: the text shown; `values`: numbers it plotted (graphs); `question`: what was asked
 * (figures from the question itself aren't claims); `calls`: the turn's research tool calls.
 * Returns null when the turn did no research and cites no source; otherwise
 * { read, figures, unsupportedNumbers, unreadCitations, nothingRead, researched }.
 */
export function checkEvidence({ reply = '', values = [], question = '', calls = [] }) {
  const researched = (calls ?? []).some((c) => isResearchTool(c?.name));
  if (!researched && !citedSites(reply).length) return null;
  const got = retrieved(calls), ev = plainNumber(got.text), asked = new Set(figuresIn(question));
  const figures = [...new Set([...figuresIn(reply), ...values.flatMap((v) => figuresIn(String(v)))])].filter((n) => !asked.has(n));
  const unsupportedNumbers = figures.filter((n) => !new RegExp(`(^|[^\\d.])${n.replace('.', '\\.')}(?![\\d])`).test(ev));
  const unreadCitations = citedSites(reply).filter((s) => !got.read.some((r) => sameSite(r, s)));
  return { read: got.read, figures, unsupportedNumbers, unreadCitations, nothingRead: got.read.length === 0 && !got.text, researched };
}

const list = (xs) => xs.slice(0, 8).join(', ') + (xs.length > 8 ? ` and ${xs.length - 8} more` : '');
/** The app's line under a reply that breaks the rule, or '' when everything checks out. */
export function evidenceNote(r) {
  if (!r) return '';
  const parts = [];
  if (!r.researched) return `Note from CLU 2: no page was read for this answer, so the sources it names (${list(r.unreadCitations)}) weren't checked and its figures are unverified.`;
  if (r.nothingRead && (r.figures.length || r.unreadCitations.length)) return 'Note from CLU 2: no page could be read for this answer, so its figures and sources are unverified.';
  if (r.unsupportedNumbers.length) parts.push(`not found in any page read: ${list(r.unsupportedNumbers)}`);
  if (r.unreadCitations.length) parts.push(`cited but never retrieved: ${list(r.unreadCitations)}`);
  return parts.length ? `Note from CLU 2, checked against the pages read for this answer: ${parts.join('; ')}. Treat these as unverified.` : '';
}

/** Numbers plotted by a draw call's graphs and bar charts (draw.mjs marks), to check like the reply's own figures. */
export function plottedValues(args) {
  const out = [];
  const marks = [].concat(args?.marks ?? [], (args?.beats ?? []).flatMap((b) => b?.marks ?? []));
  for (const m of marks) {
    for (const p of m?.plots ?? []) for (const pt of p?.points ?? []) if (Array.isArray(pt) && pt.length > 1) out.push(pt[1]);
    for (const b of m?.bars ?? []) if (b?.value != null) out.push(b.value);
  }
  return out;
}
