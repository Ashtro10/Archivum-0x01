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
const failed = (text) => /^\s*(Error|Blocked for safety|Failed to fetch|No search results|Not searched)/i.test(String(text ?? ''));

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
  const plain = String(text ?? '').replace(/\[([^\]]*)\]\([^)]*\)/g, ' ').replace(/https?:\/\/\S+/g, ' ')
    // A possessive ends a name: "the Space Wolves’ Primarch" is Space Wolves, then Primarch; "Russ's" is Russ.
    .replace(/(\p{L})['’]s?(?=[\s,.;:!?)]|$)/gu, '$1 |');
  const asked = new Set(squash(question).split(/[^\p{L}']+/u).filter(Boolean).flatMap((w) => [w, w.replace(/s$/, '')]));
  // Contractions ("You're", "It's", "Don't") start sentences; they name nothing.
  const plainWord = (w) => COMMON.has(squash(w)) || /^\p{L}+'(re|m|ve|ll|d|t)$/u.test(squash(w)) || COMMON.has(squash(w).replace(/'s$/, '')) || /n't$/.test(squash(w))
    || asked.has(squash(w)) || asked.has(squash(w).replace(/s$/, ''));
  const out = new Set();
  for (const m of plain.matchAll(/(?<![\p{L}'’])\p{Lu}[\p{Ll}'’]+(?:[ \-]\p{Lu}[\p{L}'’]+){0,3}/gu)) {
    const words = m[0].split(/[ \-]/);
    // Leading common words drop off ("The Emperor" → Emperor); what remains is a name unless it's the question's own.
    while (words.length && plainWord(words[0])) words.shift();
    while (words.length && plainWord(words.at(-1))) words.pop();
    if (!words.length) continue;
    const name = words.join(' ').replace(/['’]s?$/, ''); // "Wolves’" is Wolves; "Russ's" is Russ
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
  // Names it cites as sources ("according to Wikipedia") are checked as citations, not as claims.
  const text = squash(got.text), names = namesIn(reply, question).filter((n) => !isSource(n, [...got.read, ...got.listed]) && !cited(reply, n));
  // A name is in the pages as written, or (for a longer one) without its last word, that word also being in them:
  // "Blood Angels Legion" when the pages say "Blood Angels" and "Legion"; "Horus Leucotus" is not ("Leucotus" isn't).
  const found = (n) => {
    const q = squash(n).replace(/'s$/, ''), w = q.split(' ');
    return text.includes(q) || (w.length > 1 && text.includes(w.slice(0, -1).join(' ')) && new RegExp(`(^|[^\\p{L}])${w.at(-1)}([^\\p{L}]|$)`, 'u').test(text));
  };
  const unsupportedNames = names.filter((n) => !found(n));
  const supported = [...names.filter((n) => !unsupportedNames.includes(n)), ...figures.filter((f) => !unsupportedNumbers.includes(f))];
  const rel = checkRelations(reply, question, got.text, [...got.read, ...got.listed]);
  const roles = checkRoles(reply, question, got.text);
  return { read: got.read, figures, unsupportedNumbers, unreadCitations, names, unsupportedNames, supported, declines: DECLINES.test(reply),
    nothingRead: got.read.length === 0 && !got.text, researched, relations: rel.checked, unsupportedRelations: rel.failed, unsourcedRows: rel.unsourced,
    roleClaims: roles.checked, unsupportedRoles: roles.failed, contradictedRoles: roles.contradicted,
    redacted: redactedEntries(got.text), duplicateRows: duplicateRows(reply),
    searches: (calls ?? []).filter((c) => c?.name === 'web_search').map((c) => String(c.args?.query ?? '')).filter(Boolean) };
}

// Relations: a name being somewhere in the pages isn't enough. "Lion El'Jonson is the Primarch of the Space Wolves" names
// two things every page about the Primarchs mentions; what it claims is that they go together. So the names an answer
// pairs must be together in the pages too: in one sentence or line (or the next one), not just anywhere.
//   - The direct answer: the question's own subject ("Space Wolves", from "Who is the Primarch of the Space Wolves
//     Legion?") with each name the answer gives for it, in the sentence that answers it (or the first one).
//   - Rows of a list or table ("Fulgrim – Emperor's Children"): the row's first name with the other names in it.
// Narrative sentences beyond those are left to the name check above.
const variantsOf = (name) => {
  const q = squash(name).replace(/'s$/, ''), w = q.split(' ');
  return w.length > 2 ? [q, w.slice(0, -1).join(' ')] : [q];
};
/** Sentences and lines of the retrieved text, each with the one after it (a fact can run over a sentence break). */
export function windowsOf(text) {
  // Within a paragraph, a sentence and the next; never across lines (a table's rows are each their own claim).
  return String(text ?? '').split(/\n+/).flatMap((line) => {
    const parts = line.split(/(?<=[.!?])\s+(?=[\p{Lu}\d(])/u).map(squash).filter(Boolean);
    return parts.map((p, i) => (parts[i + 1] ? `${p} ${parts[i + 1]}` : p));
  });
}
const inWindow = (w, name) => variantsOf(name).some((v) => new RegExp(`(^|[^\\p{L}])${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}]|$)`, 'u').test(w));
const together = (windows, a, b) => windows.some((w) => inWindow(w, a) && inWindow(w, b));
// Sources a reply names as such: not claims about the subject.
const SOURCE_NAMES = /^(?:wikipedia|wiki|wikia|fandom|lexicanum|reddit|google|bing|duckduckgo|youtube|quora|britannica)$/i;
const isSource = (n, sites) => SOURCE_NAMES.test(squash(n).replace(/ wiki$/, '')) || /\bwiki$/i.test(n)
  || sites.some((site) => site.replace(/[^a-z0-9]/g, '').includes(squash(n).replace(/[^a-z0-9]/g, '')) && squash(n).length >= 4);
/** A name the reply cites as where it read something: "according to Wikipedia", "the Warhammer 40k Wiki", "per Lexicanum". */
const cited = (text, n) => {
  const t = squash(text), q = squash(n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:according to|\\bper|\\bfrom|\\bon|\\bsources?:?|\\bcites?|\\bsays?)\\s+(?:the\\s+)?${q}\\b|\\b${q}(?:\\s+\\S+){0,2}\\s+(?:wiki|wikia|fandom|website|site|page|article)\\b`).test(t);
};
/** A name the reply says is not the answer: "not Leman Russ", "rather than the Lion", "it wasn't Horus". */
const negated = (unit, n) => {
  const at = squash(unit).indexOf(squash(n));
  return at > 0 && /(?:\bnot|n't|\bnever|rather than|instead of|but not)\s+(?:the\s+|a\s+)?$/.test(squash(unit).slice(Math.max(0, at - 30), at));
};
const LIST_ROW = /^\s*(?:[-*•|]|\d{1,2}[.)]|[IVXL]{1,5}[.):]?\s)/;
/** The answer's claims that pair names, checked against the retrieved text: { checked, failed: ['A — B', …] }. */
export function checkRelations(reply, question, retrievedText, sites = []) {
  const windows = windowsOf(retrievedText);
  if (!windows.length || !String(reply ?? '').trim()) return { checked: 0, failed: [] };
  const asked = new Set(squash(question).split(/[^\p{L}']+/u).filter(Boolean).flatMap((w) => [w, w.replace(/s$/, '')]));
  // A single word the question itself uses ("Primarch") is the topic, not a claim; the question's longer names are its subject.
  const claimNames = (t) => namesIn(t, '').filter((n) => n.includes(' ') || !(asked.has(squash(n)) || asked.has(squash(n).replace(/s$/, ''))));
  const subjects = namesIn(question, '').filter((n) => n.includes(' '));
  // One word ("Legion") is the subject only if it's the whole of it; longer names may differ by a word ("Space Wolves"
  // for "Space Wolves Legion").
  const isSubject = (n) => subjects.some((s) => variantsOf(s).some((v) => variantsOf(n).some((x) => x === v || (x.includes(' ') && (x.includes(v) || v.includes(x))))));
  // Background: a name in a fifth or more of what was read (the franchise, the era), when enough was read to tell.
  const often = (n) => windows.filter((w) => inWindow(w, n)).length;
  const common = (n) => windows.length >= 10 && often(n) >= windows.length / 5;
  const units = String(reply).replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').split(/\n+|(?<=[.!?])\s+(?=[\p{Lu}\d*(])/u).map((u) => u.trim()).filter(Boolean);
  const failed = [], unsourced = [];
  let checked = 0;
  const text = squash(retrievedText);
  const anywhere = (n) => variantsOf(n).some((v) => text.includes(v)) || (n.includes(' ') && n.split(' ')[0].length >= 5 && text.includes(squash(n.split(' ')[0])));
  units.forEach((u, i) => {
    const names = claimNames(u.replace(/^\s*\|?\s*[IVXL]{1,5}\s*[|.):]/, ''));
    if (!names.length) return;
    // A row of a list whose own name is in no page read at all ("19. Kagor – Unknown"): made up, not just unpaired.
    if (LIST_ROW.test(u) && !anywhere(names[0])) unsourced.push({ row: u, name: names[0] });
    // The direct answer: the sentence that names the subject, or the first sentence when the answer doesn't repeat it.
    // Its claims are the names given for the subject; not the sources it names ("according to Wikipedia"), the
    // background every page has ("Warhammer", "the Horus Heresy": in a fifth of what was read), or names it says
    // are not the answer ("Jaghatai Khan, not Leman Russ"). It fails when none of its names is with the subject in
    // the pages, or more are without it than with it: a single wrong name always fails.
    const own = names.filter((n) => !isSubject(n) && !isSource(n, sites) && !cited(u, n) && !common(n) && !negated(u, n));
    // "Jaghatai Khan led the White Scars, not the Space Wolves": a denial about the subject, not an answer for it.
    // Its other names are still checked against each other ("Jaghatai Khan … is associated with the Death Guard — not
    // the Space Wolves": Jaghatai Khan with the Death Guard).
    if (names.some(isSubject) && names.filter(isSubject).every((n) => negated(u, n))) {
      const rest = names.filter((n) => !isSubject(n) && !isSource(n, sites) && !cited(u, n) && !common(n) && !negated(u, n));
      if (rest.length >= 2) {
        const [anchor, ...others] = rest;
        const multi = others.filter((n) => n.includes(' '));
        if (multi.length) { checked++; const missing = multi.filter((n) => !together(windows, anchor, n)); if (missing.length) failed.push(...missing.map((n) => `${anchor} — ${n}`)); }
      }
      return;
    }
    if (subjects.length && own.length && (names.some(isSubject) || i === 0) && !LIST_ROW.test(u)) {
      for (const s of subjects) {
        checked++;
        const missing = own.filter((n) => !together(windows, s, n));
        if (missing.length && (missing.length === own.length || missing.length * 2 > own.length)) failed.push(...missing.map((n) => `${n} — ${s}`));
      }
      return;
    }
    // A row of a list or table: its first name with each other name in it that's longer than one word; single words
    // (Traitor, Loyal) are attributes, half of them enough.
    // (Only real rows: a bullet, a numbered line, a table row, or a short "Name – Name" line; not a sentence with brackets.)
    if (names.length >= 2 && (LIST_ROW.test(u) || /^[^.!?]{0,90}\s[–—-]\s[^.!?]{0,90}$/.test(u))) {
      const [anchor, ...rest] = names;
      const multi = rest.filter((n) => n.includes(' ')), single = rest.filter((n) => !n.includes(' '));
      checked++;
      // The row's first name as the pages may give it: in full, or by its first word ("Horus Lupercal" where the
      // table says "Horus"; "Lorgar Aurelian", "Lorgar"), when that word is a name on its own (five letters or more).
      const first = anchor.split(' ')[0];
      const pair = (n) => together(windows, anchor, n) || (anchor.includes(' ') && first.length >= 5 && !COMMON.has(squash(first)) && together(windows, first, n));
      const missing = multi.filter((n) => !pair(n));
      const singleOk = single.filter((n) => pair(n)).length;
      if (missing.length || (single.length && !multi.length && singleOk * 2 < single.length)) failed.push(...(missing.length ? missing : single).map((n) => `${anchor} — ${n}`));
    }
  });
  return { checked, failed: [...new Set(failed)], unsourced };
}

/**
 * A list answer without its made-up rows: the rows whose own name no page read mentions (a small model padding a
 * list of twenty with invented names). { text, removed: [names] }; the rest is checked again as it is.
 */
export function withoutUnsourcedRows(reply, ev) {
  const made = ev?.unsourcedRows ?? [], repeats = ev?.duplicateRows ?? [];
  const rows = [...made, ...repeats];
  if (!rows.length) return { text: reply, removed: [] };
  // Repeats go by their line (the first time the name appears stays); made-up rows wherever they are.
  const again = new Set(repeats.map((r) => r.line));
  // The whole line goes (a numbered row is split at its number when checked: "19." and "**Kagor** – Unknown …").
  const text = String(reply).split('\n').filter((line, i) => !again.has(i) && !made.some((r) => line.includes(r.row))).join('\n');
  return { text, removed: rows.map((r) => r.name) };
}

// Roles: "Jaghatai Khan is not a Primarch" names one thing every page about him mentions, and says something about it
// that the pages contradict. A sentence giving a name a role the question is about ("Primarch", "Legion": words of the
// question that the pages use) is checked as that statement:
//   - "X is (a/the …) ROLE": some sentence or table row read has X with the role (a table row counts with its header);
//   - "X is not (a …) ROLE": the pages must say so (X, the role and a "not"/"never" together); where they have X with
//     the role and no "not", the claim is contradicted.
const NEGATION = /\b(?:not|never|no longer|neither|nor)\b|n't\b/;
/** Sentences and lines of the retrieved text for role checks, a table row with its table's header row in front. */
function roleWindows(text) {
  const out = [];
  let header = null;
  for (const raw of String(text ?? '').split(/\n+/)) {
    const line = raw.replace(/^\s*>\s?/, '');
    const row = /\S\s*\|\s*\S/.test(line) && (line.match(/\|/g) ?? []).length >= 2;
    // A role is said of a name in one sentence (the next sentence may be about someone else).
    if (!row) { header = null; for (const w of line.split(/(?<=[.!?])\s+(?=[\p{Lu}\d(])/u).map(squash).filter(Boolean)) out.push(w); continue; }
    if (header == null) { header = squash(line); out.push(header); continue; }
    out.push(`${header} ${squash(line)}`);
  }
  return out;
}
export function checkRoles(reply, question, retrievedText) {
  const text = squash(retrievedText);
  const stem = (w) => w.replace(/(?<=\w{3})s$/, '');
  const roles = [...new Set(squash(question).split(/[^\p{L}']+/u).filter((w) => w.length >= 4 && !COMMON.has(w)).map(stem))]
    .filter((r) => new RegExp(`(^|[^\\p{L}])${r}s?([^\\p{L}]|$)`, 'u').test(text));
  if (!roles.length || !String(reply ?? '').trim()) return { checked: 0, failed: [], contradicted: [] };
  const windows = roleWindows(retrievedText);
  const has = (w, word) => new RegExp(`(^|[^\\p{L}])${word}s?([^\\p{L}]|$)`, 'u').test(w);
  const failed = [], contradicted = [];
  let checked = 0;
  const plain = String(reply).replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, '');
  for (const unit of plain.split(/\n+|(?<=[.!?])\s+(?=[\p{Lu}\d*(])/u)) {
    for (const name of namesIn(unit, '')) {
      const at = unit.indexOf(name);
      if (at < 0) continue;
      const after = unit.slice(at + name.length, at + name.length + 90);
      // "X is/was (not) [a/an/the/one of the] [up to three words] ROLE"
      const m = /^\s*,?\s*(?:however,\s*|though,\s*)?(is|was|are|were|isn't|wasn't|aren't|weren't)\b(\s+not\b|\s+never\b)?\s+(?:(?:a|an|the|one of the|any)\s+)?((?:[\p{L}'-]+\s+){0,3}[\p{L}'-]+)/iu.exec(after);
      if (!m) continue;
      // The role is one of the next few words ("the current Primarch", "a Primarch"): the first that's a role.
      const words = m[3].split(/\s+/);
      const k = words.findIndex((w) => roles.includes(stem(squash(w))));
      if (k < 0) continue;
      const role = stem(squash(words[k]));
      m[4] = words.slice(0, k + 1).join(' ');
      const negative = /n't$/i.test(m[1]) || !!m[2];
      checked++;
      const n = squash(name).replace(/'s$/, '');
      const withRole = windows.filter((w) => variantsOf(name).some((v) => w.includes(v)) && has(w, role));
      const claim = `${name} ${negative ? 'is not' : 'is'} ${m[4]}`;
      if (negative) {
        if (withRole.some((w) => !NEGATION.test(w))) contradicted.push(claim);
        else if (!withRole.length) failed.push(claim);
      } else if (!withRole.length && !text.includes(n)) failed.push(claim);
      else if (!withRole.length) failed.push(claim);
    }
  }
  return { checked, failed: [...new Set(failed)], contradicted: [...new Set(contradicted)] };
}

// Lists: what the pages mark as unknown or redacted ("IInd | RECORDS REDACTED | …"), and an answer's repeated rows.
const REDACTED = /\brecords? redacted\b|\bredacted\b|\bexpunged\b|\bunknown\b|\bstruck from\b/i;
/** Entries the retrieved text lists as unknown or redacted: their labels (a table row's first cell). */
export function redactedEntries(text) {
  const out = [];
  for (const raw of String(text ?? '').split(/\n+/)) {
    const line = raw.replace(/^\s*>\s?/, '').trim();
    const cells = line.split('|').map((c) => c.trim()).filter(Boolean);
    if (cells.length >= 2 && REDACTED.test(cells[1]) && cells[0].length <= 12) out.push(cells[0]);
  }
  return [...new Set(out)];
}
/** The app's line when the pages mark entries as unknown or redacted and a list answer doesn't say so ('' otherwise). */
export function redactedNote(ev, answer) {
  const r = ev?.redacted ?? [];
  if (!r.length || /redact|unknown|expunge|erase|struck|not known|no record/i.test(String(answer ?? ''))) return '';
  return `Note from CLU 2: the pages read list ${r.length === 1 ? 'one entry' : `${r.length} entries`} (${list(r, 6)}) as redacted or unknown, so who ${r.length === 1 ? 'it is' : 'they are'} isn't known, and no name is given for ${r.length === 1 ? 'it' : 'them'} here.`;
}
/** Rows of a list answer that repeat an earlier row's name ("19. Rogal Dorn – Imperial Fists" a second time). */
export function duplicateRows(reply) {
  const seen = new Set(), out = [];
  for (const [at, line] of String(reply ?? '').split('\n').entries()) {
    const t = line.replace(/[*_`]/g, '').trim();
    if (!/^(?:[-*•]|\d{1,3}[.)])\s/.test(t) && !/^\|/.test(t)) continue;
    const name = namesIn(t.replace(/^(?:[-*•]|\d{1,3}[.)])\s*|^\|\s*[IVXL]+\s*\|/, ''), '')[0];
    if (!name) continue;
    const key = squash(name);
    if (seen.has(key)) out.push({ row: line.trim(), name, line: at }); else seen.add(key);
  }
  return out;
}

/** Whether a research answer fails verification: an unsupported figure, a citation never retrieved, or names not in
 *  the retrieved text (two or more, and at least a quarter of those named), or claims when nothing could be read. An
 *  answer that says it couldn't find the information and names no figure or source passes. */
export function insufficient(r) {
  if (!r?.researched) return false;
  if (r.unsupportedNumbers.length || r.unreadCitations.length) return true;
  if (r.declines) return false;
  if (r.nothingRead) return r.names.length > 0;
  // Names paired wrongly ("Lion El'Jonson — Space Wolves"): a short answer with one is wrong; a list fails when a quarter
  // of its rows do (fewer are named in a note under it).
  const bad = r.unsupportedRelations?.length ?? 0;
  if (bad && (r.relations <= 2 || bad / r.relations >= 0.25)) return true;
  // A role the pages contradict ("Jaghatai Khan is not a Primarch"): never shown. One they don't state: as names are.
  if (r.contradictedRoles?.length) return true;
  const roleBad = r.unsupportedRoles?.length ?? 0;
  if (roleBad && (r.roleClaims <= 2 || roleBad / r.roleClaims >= 0.25)) return true;
  return r.unsupportedNames.length >= 2 && r.unsupportedNames.length / Math.max(1, r.names.length) >= 0.25;
}
/** What the app shows instead of a research answer that failed verification: the answer is not given as fact. */
export function insufficientText(r) {
  const lines = [`Insufficient evidence. I checked this answer against what I actually retrieved${r.read.length ? ` (${list(r.read)})` : ' (nothing could be read)'} and it isn't supported, so I'm not giving it.`];
  const missing = [...r.unsupportedNames, ...r.unsupportedNumbers];
  if (r.contradictedRoles?.length) lines.push(`- Contradicted by the pages read: ${list(r.contradictedRoles, 6)}.`);
  if (r.unsupportedRoles?.length) lines.push(`- Not stated in any page read: ${list(r.unsupportedRoles, 6)}.`);
  if (r.unsupportedRelations?.length) lines.push(`- Not stated together in any page read: ${list(r.unsupportedRelations, 8)}.`);
  if (missing.length) lines.push(`- Not found in any page read: ${list(missing, 12)}.`);
  if (r.unreadCitations.length) lines.push(`- Cited, but never retrieved: ${list(r.unreadCitations)}.`);
  if (r.supported.length) lines.push(`- What the pages do support: ${list(r.supported)}.`);
  if (r.searches?.length) lines.push(`- Searched for: ${list(r.searches.map((q) => `"${q}"`), 5)}.`);
  if (!r.read.length) lines.push('- No page could be read: the searches gave only titles and snippets.');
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
  if (r.unsupportedRelations?.length) parts.push(`not stated together in any page read: ${list(r.unsupportedRelations)}`);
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
