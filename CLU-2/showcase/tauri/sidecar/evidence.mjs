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

// Capitalised words that start sentences or name nothing in particular: not claims to check.
const COMMON = new Set(('the a an this that these those here there in on at of and or but if when while so as to for with by from i it its they ' +
  'their them we you he she his her our your my me us one two three four five six seven eight nine ten first second third last also however both ' +
  'each all some most many several other others another according note sources source yes no not unknown known official overall total today ' +
  'currently later earlier after before during since until about above below between among including include includes based see read let ' +
  'what which who whom whose why how where then than thus therefore although though because instead even still just only very much more less ' +
  'january february march april may june july august september october november december monday tuesday wednesday thursday friday saturday sunday').split(' '));
const squash = (x) => String(x ?? '').toLowerCase().replace(/[’‘`]/g, "'").replace(/[\s\-‐‑–—_]+/g, ' ').trim();
/** Proper names in a reply: runs of capitalised words (Roboute Guilliman, Lion El'Jonson, Horus), not counting words
 *  that start sentences, common words, or the question's own words. */
export function namesIn(text, question = '') {
  // Links and their labels name sources, which the citation check covers.
  const plain = String(text ?? '').replace(/\[([^\]]*)\]\([^)]*\)/g, ' ').replace(/https?:\/\/\S+/g, ' ');
  const asked = new Set(squash(question).split(/[^\p{L}']+/u).filter(Boolean).flatMap((w) => [w, w.replace(/s$/, '')]));
  const plainWord = (w) => COMMON.has(squash(w)) || asked.has(squash(w)) || asked.has(squash(w).replace(/s$/, ''));
  const out = new Set();
  for (const m of plain.matchAll(/(?<![\p{L}'’])\p{Lu}[\p{Ll}'’]+(?:[ \-]\p{Lu}[\p{L}'’]+){0,3}/gu)) {
    const words = m[0].split(/[ \-]/);
    // Leading common words drop off ("The Emperor" → Emperor); what remains is a name unless it's the question's own.
    while (words.length && plainWord(words[0])) words.shift();
    while (words.length && plainWord(words.at(-1))) words.pop();
    if (!words.length) continue;
    const name = words.join(' ');
    if (words.length === 1 && name.length < 3) continue;
    out.add(name);
  }
  return [...out];
}
const DECLINES = /couldn'?t (find|confirm|verify)|could not (find|confirm|verify)|wasn'?t able to (find|confirm)|no (reliable |specific )?(data|figures|information|statistics)|didn'?t find|not (able|possible) to (find|confirm)|don'?t contain/i;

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
  const text = squash(got.text), names = namesIn(reply, question);
  // A name is in the pages as written, or (for a longer one) without its last word, that word also being in them:
  // "Blood Angels Legion" when the pages say "Blood Angels" and "Legion"; "Horus Leucotus" is not ("Leucotus" isn't).
  const found = (n) => {
    const q = squash(n).replace(/'s$/, ''), w = q.split(' ');
    return text.includes(q) || (w.length > 1 && text.includes(w.slice(0, -1).join(' ')) && new RegExp(`(^|[^\\p{L}])${w.at(-1)}([^\\p{L}]|$)`, 'u').test(text));
  };
  const unsupportedNames = names.filter((n) => !found(n));
  const supported = [...names.filter((n) => !unsupportedNames.includes(n)), ...figures.filter((f) => !unsupportedNumbers.includes(f))];
  return { read: got.read, figures, unsupportedNumbers, unreadCitations, names, unsupportedNames, supported, declines: DECLINES.test(reply),
    nothingRead: got.read.length === 0 && !got.text, researched };
}

/** Whether a research answer fails verification: an unsupported figure, a citation never retrieved, or names not in
 *  the retrieved text (two or more, and at least a quarter of those named), or claims when nothing could be read. An
 *  answer that says it couldn't find the information and names no figure or source passes. */
export function insufficient(r) {
  if (!r?.researched) return false;
  if (r.unsupportedNumbers.length || r.unreadCitations.length) return true;
  if (r.declines) return false;
  if (r.nothingRead) return r.names.length > 0;
  return r.unsupportedNames.length >= 2 && r.unsupportedNames.length / Math.max(1, r.names.length) >= 0.25;
}
/** What the app shows instead of a research answer that failed verification: the answer is not given as fact. */
export function insufficientText(r) {
  const lines = [`Insufficient evidence. I checked this answer against what I actually retrieved${r.read.length ? ` (${list(r.read)})` : ' (nothing could be read)'} and it isn't supported, so I'm not giving it.`];
  const missing = [...r.unsupportedNames, ...r.unsupportedNumbers];
  if (missing.length) lines.push(`- Not found in any page read: ${list(missing, 12)}.`);
  if (r.unreadCitations.length) lines.push(`- Cited, but never retrieved: ${list(r.unreadCitations)}.`);
  if (r.supported.length) lines.push(`- What the pages do support: ${list(r.supported)}.`);
  lines.push('Ask me to search again, or point me to a source to read.');
  return lines.join('\n');
}
const list = (xs, n = 8) => xs.slice(0, n).join(', ') + (xs.length > n ? ` and ${xs.length - n} more` : '');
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
