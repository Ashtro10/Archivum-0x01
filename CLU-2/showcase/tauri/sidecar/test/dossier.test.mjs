// CLU's intelligence dossiers (dossier.mjs, dossier-report.mjs), with a stand-in web (search and pages) and a stand-in
// model; the report opened in a real Chromium. The real web and the real model: e2e/dossier-live.mjs. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDossiers, eventsIn, keyOf, namesIn, resolveEntities } from '../dossier.mjs';
import { dossierHtml } from '../dossier-report.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-dossier-'));
const PAGES = {
  'https://en.wikipedia.org/wiki/History_of_artificial_intelligence': '# History of artificial intelligence\n\nAlan Turing published "Computing Machinery and Intelligence" in 1950, which proposed the imitation game.\n\nThe Dartmouth workshop, organised by John McCarthy and Marvin Minsky, was held in 1956 and founded the field of AI research.\n\nIn 1997 IBM\'s Deep Blue defeated Garry Kasparov at chess.\n\nTuring also worked at Bletchley Park during the war.',
  'https://www.britannica.com/technology/artificial-intelligence': '# Artificial intelligence\n\nThe Dartmouth workshop of 1956, led by John McCarthy, is often said to have founded artificial intelligence as a discipline. Marvin Minsky and Claude Shannon attended.\n\nDeep Blue, built by IBM, defeated Garry Kasparov in 1997.',
  'https://someblog.example/ai-history': '# My AI history notes\n\nThe Dartmouth workshop founded AI in 1955, according to my notes from an old lecture I attended years ago. John McCarthy coined the term artificial intelligence for it.\n\nAdam Smith wrote about markets long before computers existed. John Smith blogs about AI every week.',
  'https://www.nature.com/articles/ai-review': '# A review of deep learning\n\nDeep learning is the branch of artificial intelligence (AI) behind most recent progress.\n\nIn 2012 AlexNet, built by Alex Krizhevsky and Geoffrey Hinton at the University of Toronto, won the ImageNet challenge.\n\nDeep learning was introduced into mainstream use after 2012.',
};
let reads = 0, slow = false;
const search = async (q) => Object.keys(PAGES).map((url, i) => ({ url, title: /^#\s+(.+)$/m.exec(PAGES[url])[1], snippet: 'a snippet', tier: /wikipedia|britannica/.test(url) ? 3 : /nature/.test(url) ? 2 : 5, rank: i + 1 }));
const read = async (url) => { reads++; if (slow) await new Promise((r) => setTimeout(r, 800)); return PAGES[url] ?? null; };
const model = async ({ text }) => JSON.stringify({ entities: [{ name: 'Alan Turing', type: 'person', aliases: ['Turing'] }, { name: 'John McCarthy', type: 'person' }, { name: 'Dartmouth workshop', type: 'event' }, { name: 'IBM', type: 'organisation' }],
  relations: [{ a: 'John McCarthy', rel: 'organised', b: 'Dartmouth workshop', quote: 'organised by John McCarthy and Marvin Minsky' }, { a: 'Alan Turing', rel: 'founded', b: 'IBM', quote: 'Turing founded IBM in 1911' }] });
const events = [];
const D = createDossiers({ dir, search, read, model, onProgress: (id, e) => events.push(e), concurrency: 2 });
D.setReportWriter(dossierHtml);

// Extraction pieces
assert.deepEqual(eventsIn('The Dartmouth workshop was held in 1956 and founded the field.').map((e) => e.year), [1956]);
assert.ok(eventsIn('In 005.M31 the Horus Heresy began.').some((e) => e.era === 'M31'), 'Warhammer millennia dates');
assert.ok(namesIn('Alan Turing published a paper. Later, Alan Turing worked at Bletchley Park.').has('Alan Turing'));
const ents = resolveEntities([{ name: 'Alan Turing', count: 3 }, { name: 'Turing', count: 2 }, { name: 'Adam Smith', count: 1 }, { name: 'John Smith', count: 1 }, { name: 'Smith', count: 1 }]);
assert.ok(ents.find((e) => e.name === 'Alan Turing').aliases.includes('Turing'), 'Turing is Alan Turing');
assert.ok(ents.some((e) => e.name === 'Smith'), '"Smith" stays apart: it could be Adam or John');
assert.equal(keyOf('Primarch Leman Russ'), 'leman russ');
ok('extraction: dated events (years and Warhammer millennia), names; entity resolution joins Turing to Alan Turing, keeps an ambiguous Smith apart');

// An investigation
const t0 = Date.now();
const id = D.investigate('Investigate the development of artificial intelligence from 1950 to 2027');
while (D.summary(id).status === 'running') await new Promise((r) => setTimeout(r, 50));
const d = D.get(id);
assert.equal(d.status, 'complete', d.errors.join('; '));
assert.equal(d.sources.length, 4);
for (const s of d.sources) { assert.ok(s.url && s.title && s.retrieved && s.passages.length && s.evidence && s.host, `provenance of ${s.url}`); }
assert.deepEqual(Object.fromEntries(d.sources.map((s) => [s.host, s.evidence])), { 'en.wikipedia.org': 'reputable secondary source', 'britannica.com': 'reputable secondary source', 'someblog.example': 'unverified claim', 'nature.com': 'peer-reviewed research' });
assert.ok(events.some((e) => e.kind === 'first-findings'), 'first findings reported before the end');
ok(`the sources read, each with URL, title, publisher, retrieval date, passages and evidence class (${Date.now() - t0} ms)`);
// Claims, contradictions, verification
const dart = d.claims.find((c) => d.entities.find((e) => e.id === c.subject)?.name === 'Dartmouth workshop' && c.verb === 'founded');
assert.ok(dart, JSON.stringify(d.claims.map((c) => [d.entities.find((e) => e.id === c.subject)?.name, c.verb])));
assert.deepEqual(dart.versions.map((v) => v.when).sort(), [1955, 1956]);
assert.equal(dart.status, 'disputed (one version better sourced)', 'the blog says 1955, two reliable sources 1956');
assert.ok(d.contradictions.some((c) => c.id === dart.id));
const deepblue = d.claims.find((c) => c.verb === 'defeated'); if (!deepblue || deepblue.status !== 'verified') console.log(JSON.stringify(d.claims.map((c) => [d.entities.find((e) => e.id === c.subject)?.name, c.verb, c.status, c.versions.map((v) => [v.when, v.sources])])), JSON.stringify(d.entities.map((e) => e.name)));
assert.equal(deepblue?.status, 'verified', 'Deep Blue 1997: Wikipedia and Britannica');
ok('claims: the Dartmouth date disputed (1956 from two reliable sites, 1955 from a blog), kept with both sides; Deep Blue verified by two');
// Relationships: the model's only with a real quote
assert.ok(d.edges.some((e) => e.label === 'organised' && /organised by John McCarthy/.test(e.evidence[0].quote)));
assert.ok(!d.edges.some((e) => e.label === 'founded' && /Turing founded IBM/.test(e.evidence[0].quote)), 'an invented quote is dropped');
assert.ok(d.edges.some((e) => e.label === 'mentioned together'));
ok("relationships: the model's kept only with words really in the source (an invented one dropped); names mentioned together by two sources");
// Questions across the dossier
const a = D.ask(id, 'Who organised the Dartmouth workshop?');
assert.ok(a.passages[0].text.includes('McCarthy') && a.passages[0].url.startsWith('https://'), 'answered from a passage, with its source');
ok('questions answered from the collected passages and claims, each with its source');
// Cache, then resume after an interruption
const before = reads;
const id2 = D.investigate('Investigate the development of artificial intelligence');
while (D.summary(id2).status === 'running') await new Promise((r) => setTimeout(r, 50));
assert.equal(reads, before, 'nothing read twice (the cache)'); assert.ok(D.get(id2).sources.every((s) => s.cached));
fs.rmSync(path.join(dir, 'cache'), { recursive: true, force: true }); fs.mkdirSync(path.join(dir, 'cache'));
slow = true;
const id3 = D.investigate('Investigate artificial intelligence history');
await new Promise((r) => setTimeout(r, 500));
D.cancel(id3);
await new Promise((r) => setTimeout(r, 1500));
const mid = D.get(id3);
assert.ok(mid.status === 'cancelled' && mid.sources.length < 4, `cancelled part-way: ${mid.status}, ${mid.sources.length}`);
mid.status = 'running'; fs.writeFileSync(path.join(dir, id3, 'dossier.json'), JSON.stringify(mid)); // as if CLU had quit mid-way
slow = false;
const D2 = createDossiers({ dir, search, read, model: null });
D2.resumeAll();
while (D2.summary(id3).status === 'running') await new Promise((r) => setTimeout(r, 50));
assert.equal(D2.get(id3).status, 'complete'); assert.equal(D2.get(id3).sources.length, 4, 'resumed: the rest read, none twice');
ok('the page cache: a second investigation reads nothing again; cancelled part-way, then resumed after a restart, it completes');
// The report, in a real browser
const html = fs.readFileSync(d.report, 'utf8');
// The comparison of organisations and groups: every row from sources that were read (the stand-in has the University
// of Toronto and IBM typed as organisations by the model).
assert.ok(d.comparison.length >= 1, JSON.stringify(d.entities.filter((e) => e.type === 'organisation').map((e) => e.name)));
assert.ok(d.comparison.every((c) => c.sources >= 1 && (!c.claim || d.sources.some((x) => x.id === c.claim.source))), 'each row backed by sources that were read');
assert.match(html, /id="compare"/);
assert.ok(!/<script[^>]+src=|<link[^>]+stylesheet/i.test(html), 'everything inline: no external scripts or stylesheets');
const { chromium } = await import('playwright');
const { findBrowser } = await import('../render.mjs');
// Playwright's own browser, else the computer's (Edge on Windows), else the check is skipped (said).
const b = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}).catch(() => { const x = findBrowser(); return x ? chromium.launch({ executablePath: x }) : null; }).catch(() => null);
if (!b) { console.log('  (skipped the report in a browser: none found)'); fs.rmSync(dir, { recursive: true, force: true }); console.log('dossier tests: passed'); process.exit(0); }
const p = await b.newPage(); const errs = [], net = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('request', (r) => { if (!/^(file|data|blob):/.test(r.url())) net.push(r.url()); });
await p.goto(`file://${d.report}`); await p.waitForFunction(() => window.__clu?.ok, null, { timeout: 15000 });
const c = await p.evaluate(() => window.__clu);
assert.ok(c.items >= 3 && c.nodes >= 4 && c.links >= 1, JSON.stringify(c)); assert.deepEqual(errs, []); assert.deepEqual(net, [], 'no network requests');
assert.match(await p.innerText('body'), /Contradictions \(1\)[\s\S]*1956[\s\S]*vs[\s\S]*1955/);
await b.close();
ok(`the report in Chromium: ${c.items} timeline events, a network of ${c.nodes} entities and ${c.links} links, the contradiction with both dates, no page errors`);
fs.rmSync(dir, { recursive: true, force: true });
{
  // The faults seen on the live web (CI, case A): a real-world book called "Imperium" and Roman history read for the
  // Imperium of Man; a dictionary page. Off-topic pages are dropped (and said), dictionaries never read.
  const P = {
    'https://warhammer40k.fandom.com/wiki/Imperium_of_Man': '# Imperium of Man\n\nThe Imperium of Man is the galactic empire of humanity in Warhammer 40,000, ruled by the Emperor of Mankind from Terra. During the Great Crusade the Emperor and his Primarchs reunited the scattered worlds of humanity. The Imperium of Man endured the Horus Heresy.',
    'https://en.wikipedia.org/wiki/Imperium_(Yockey_book)': '# Imperium (Yockey book)\n\nImperium: The Philosophy of History and Politics is a book by Francis Parker Yockey, published in 1948. Willis Carto later promoted the book. The book argues for an imperium of the West. Critics described the imperium it imagined.',
    'https://dictionary.cambridge.org/dictionary/english/imperium': '# imperium\n\nImperium of man: absolute power. The imperium of man over nature.',
  };
  let readsX = 0;
  const DX = createDossiers({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'clu-dossier-x-')), search: async () => Object.keys(P).map((url, i) => ({ url, title: url, snippet: '', tier: 3, rank: i + 1 })), read: async (u) => { readsX++; return P[u] ?? null; }, concurrency: 2 });
  const idx = DX.investigate('Investigate the history of the Imperium of Man. Distinguish official canon from fan-made information.');
  for (let i = 0; i < 100 && DX.get(idx).status !== 'complete'; i++) await new Promise((r) => setTimeout(r, 50));
  const dx = DX.get(idx);
  assert.equal(dx.core, 'Imperium of Man'); assert.ok(dx.questions.every((q) => /Warhammer 40,000/.test(q)), dx.questions.join(' | '));
  assert.deepEqual(dx.sources.map((x) => x.host), ['warhammer40k.fandom.com']);
  assert.deepEqual(dx.offTopic, ['https://en.wikipedia.org/wiki/Imperium_(Yockey_book)']);
  assert.equal(readsX, 2, 'the dictionary page is never read');
  assert.ok(!dx.entities.some((e) => /Yockey|Carto/.test(e.name)));
  ok('searches use the subject\'s core and its universe ("Imperium of Man Warhammer 40,000"); a real-world book called "Imperium" dropped as off topic; a dictionary never read');
}
{
  // Two different events by the same subject are two claims, not one with two dates (CI, case A: Abaddon's 2nd and
  // 5th Black Crusades were reported as a contradiction).
  const { claimsFrom, resolveEntities, eventsIn } = await import('../dossier.mjs');
  const ents = resolveEntities([{ name: 'Abaddon the Despoiler', count: 3 }, { name: 'Black Crusade', count: 3 }, { name: 'Eye of Terror', count: 2 }]);
  const evs = [...eventsIn('In 597.M32, the Warmaster of Chaos, Abaddon the Despoiler, launched his 2nd Black Crusade against the Imperium.'), ...eventsIn('Abaddon the Despoiler launched his 5th Black Crusade out of the Eye of Terror in 723.M36, one of his largest.')].map((e, i) => ({ ...e, source: `s${i + 1}` }));
  const cs = claimsFrom(evs, ents);
  assert.equal(cs.length, 2, JSON.stringify(cs.map((c) => [c.verb, c.object])));
  assert.ok(cs.every((c) => c.versions.length === 1), 'no contradiction');
  const { groundQuote } = await import('../dossier.mjs');
  const pass = ['Leman Russ was the Primarch of the Space Wolves. He fought beside Horus during the Great Crusade.'];
  assert.equal(groundQuote({ a: 'Leman Russ', b: 'Space Wolves', quote: 'Leman Russ was Primarch of the Space Wolves' }, pass), 'Leman Russ was the Primarch of the Space Wolves.');
  assert.equal(groundQuote({ a: 'Leman Russ', b: 'Ultramarines', quote: 'Leman Russ led the Ultramarines' }, pass), null);
  ok('the 2nd and the 5th Black Crusade are two claims (no false contradiction); a relationship stands on a real sentence holding both names (the model\'s near-quote replaced by it), never on the model\'s words alone');
}
{
  // CI, third run, case B: a list of companies ("- CEO: DARIO AMODEI - HQ: SAN FRANCISCO - FOUNDED: 2021", four rows)
  // became one subject "CEO" founded in four years: a false contradiction. Records in a list aren't event sentences.
  const { eventsIn } = await import('../dossier.mjs');
  const rows = 'Top AI startups. - CEO: DARIO AMODEI - HQ: SAN FRANCISCO - FUNDING: $60 BIL - FOUNDED: 2021. - CEO: MINNA SONG - HQ: NEW YORK - FUNDING: $392 MIL - FOUNDED: 2017. Anthropic was founded in 2021 by former OpenAI staff.';
  const evs = eventsIn(rows);
  assert.deepEqual(evs.map((e) => e.year), [2021], JSON.stringify(evs));
  assert.match(evs[0].text, /^Anthropic was founded/);
  ok('records in a list ("CEO: … FOUNDED: 2021") are not events (no false contradiction from a table of companies); the sentence beside them still is');
}
console.log('dossier tests: passed');
