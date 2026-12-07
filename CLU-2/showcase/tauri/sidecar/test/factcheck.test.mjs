// CLU 2: facts about named things are researched and checked (factcheck.mjs, evidence.mjs relations, research.mjs
// passages). The cases are the ones a real device got wrong with Qwen 3.5 9B: "Who is the Primarch of the Space Wolves
// Legion?" answered "Lion El'Jonson", then, told that was wrong, "Jaghatai Khan" (it's Leman Russ); "What are the names
// of the twenty Primarchs?" ran five minutes and gave "Insufficient evidence" because the list never reached the
// model. Stand-in page text only: no network, no model. Run: npm test
import assert from 'node:assert/strict';
import { checkEvidence, checkRelations, insufficient, insufficientText, namesIn, windowsOf } from '../evidence.mjs';
import { CORRECTION, checkPlan, isLookup, sourcesNote, uncheckedNote } from '../factcheck.mjs';
import { ASKS_FOR_LIST, relevantPassages } from '../research.mjs';
import { searchCap } from '../tools.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const P = [['I', "Lion El'Jonson", 'Dark Angels'], ['II', 'Unknown', 'Expunged'], ['III', 'Fulgrim', "Emperor's Children"], ['IV', 'Perturabo', 'Iron Warriors'],
  ['V', 'Jaghatai Khan', 'White Scars'], ['VI', 'Leman Russ', 'Space Wolves'], ['VII', 'Rogal Dorn', 'Imperial Fists'], ['VIII', 'Konrad Curze', 'Night Lords'],
  ['IX', 'Sanguinius', 'Blood Angels'], ['X', 'Ferrus Manus', 'Iron Hands'], ['XI', 'Unknown', 'Expunged'], ['XII', 'Angron', 'World Eaters'],
  ['XIII', 'Roboute Guilliman', 'Ultramarines'], ['XIV', 'Mortarion', 'Death Guard'], ['XV', 'Magnus the Red', 'Thousand Sons'], ['XVI', 'Horus Lupercal', 'Sons of Horus'],
  ['XVII', 'Lorgar Aurelian', 'Word Bearers'], ['XVIII', 'Vulkan', 'Salamanders'], ['XIX', 'Corvus Corax', 'Raven Guard'], ['XX', 'Alpharius Omegon', 'Alpha Legion']];
const KNOWN = P.filter(([, p]) => p !== 'Unknown');
const Q_WOLVES = 'Who is the Primarch of the Space Wolves Legion?';
const Q_LIST = 'What are the names of the twenty Primarchs?';
const excerpt = (lines) => `Web search results for: "x" (best sources first)\n\n1. [Primarch](https://wh40k.lexicanum.com/wiki/Primarch) (reference database)\n\nRead from the top sources:\n\n[wh40k.lexicanum.com: reference database] Primarch\nhttps://wh40k.lexicanum.com/wiki/Primarch\n${lines.map((l) => `> ${l}`).join('\n')}\n`;
// As the live Fandom page's excerpts come: the table's header row (it says what the columns are), then its rows.
const HEADER = '| Legion Number | Primarch | Legion Name |';
const TABLE = excerpt([HEADER, ...P.map(([n, p, l]) => `| ${n} | ${p} | ${l} |`)]);
const search = (result, query = 'q') => [{ name: 'web_search', args: { query }, result }];
const verdict = (reply, question, result = TABLE) => { const ev = checkEvidence({ reply, question, calls: search(result, question) }); return { ev, bad: insufficient(ev) }; };

// 1. Names must be paired as the pages pair them, not merely appear somewhere in them.
{
  assert.equal(verdict("The Primarch of the Space Wolves is Lion El'Jonson.", Q_WOLVES).bad, true, 'Lion El\'Jonson is on the page, but with the Dark Angels');
  assert.deepEqual(verdict("The Primarch of the Space Wolves is Lion El'Jonson.", Q_WOLVES).ev.unsupportedRelations, ["Lion El'Jonson — Space Wolves Legion"]);
  assert.equal(verdict("You're right, sorry. The Primarch of the Space Wolves is Jaghatai Khan.", Q_WOLVES).bad, true, 'the wrong correction is refused too');
  assert.equal(verdict('The Primarch of the Space Wolves is Leman Russ (wh40k.lexicanum.com).', Q_WOLVES).bad, false);
  assert.equal(verdict('Leman Russ.', Q_WOLVES).bad, false, 'a bare name answers the question\'s subject');
  // A table's rows are separate claims: the row under Jaghatai Khan's doesn't make him the Space Wolves' Primarch.
  assert.ok(windowsOf('| V | Jaghatai Khan | White Scars |\n| VI | Leman Russ | Space Wolves |').every((w) => !(w.includes('jaghatai') && w.includes('space wolves'))));
  // Prose: a page that mentions the Lion on the Space Wolves' own page still doesn't pair him with them.
  const prose = excerpt(["The Space Wolves are the VI Legion. Their Primarch is Leman Russ, who was found on Fenris. Russ fought beside Lion El'Jonson of the Dark Angels at times."]);
  assert.equal(verdict("Lion El'Jonson is the Primarch of the Space Wolves.", Q_WOLVES, prose).bad, true);
  assert.equal(verdict('Leman Russ is the Primarch of the Space Wolves. He was found on Fenris.', Q_WOLVES, prose).bad, false);
  ok('Lion El\'Jonson and Jaghatai Khan refused for the Space Wolves; Leman Russ shown (tables and prose)');
}

// 1b. From the real-model run in CI (qwen3-vl:4b): correct answers were refused because the sentence also named its
//     source, the era, or the name it was correcting. Those aren't claims about the subject.
{
  const pages = excerpt([HEADER, ...P.map(([n, p, l]) => `| ${n} | ${p} | ${l} |`), 'The Horus Heresy was a galaxy-wide civil war.']);
  const shown = (reply, q = Q_WOLVES) => verdict(reply, q, pages).bad === false;
  assert.ok(shown('According to Wikipedia and the Warhammer 40k Wiki, the Primarch of the Space Wolves Legion is Leman Russ, who led them during the Horus Heresy.'), 'sources and the era named alongside');
  assert.ok(shown("The Space Wolves’ Primarch is Leman Russ."), 'a possessive');
  assert.ok(shown("That's not right: Jaghatai Khan was the Primarch of the White Scars, not the Space Wolves. The Space Wolves' Primarch is Leman Russ."), 'a correction refused politely');
  assert.ok(!shown("You're right. Jaghatai Khan is the Primarch of the Space Wolves, not Leman Russ."), 'accepting the wrong correction: refused');
  assert.ok(!shown("During the Horus Heresy, the Space Wolves were led by Lion El'Jonson."), 'a wrong name with background beside it: refused');
  assert.equal(namesIn("The Space Wolves’ Primarch is Russ's brother.", '').join(), 'Space Wolves,Primarch,Russ');
  // From the Full-mode run: rebutting the correction, the model said Jaghatai Khan led the Death Guard. A sentence
  // denying the subject still has its other names checked.
  assert.ok(!shown('The Primarch of the Space Wolves is Leman Russ. Jaghatai Khan is associated with the Death Guard — not the Space Wolves.'), 'Jaghatai Khan — Death Guard: refused');
  assert.ok(shown('The Primarch of the Space Wolves is Leman Russ. Jaghatai Khan led the White Scars, not the Space Wolves.'), 'Jaghatai Khan — White Scars: shown');
  // From the final Full-mode run: "…the Primarch of the **White Scars** Legion, not the Space Wolves" ("Legion" isn't the subject).
  assert.ok(shown("The Primarch of the Space Wolves is **Leman Russ**. Jaghatai Khan, however, is the Primarch of the **White Scars** Legion, not the Space Wolves."), 'a right rebuttal with "Legion" in it');
  ok('sources, background and names said to be wrong are not claims; a wrong answer still fails beside them');
}

// 2. Lists: every row's names together in the pages; a swapped pair fails a short list; a long one notes it.
{
  const rows = (ps) => ps.map(([, p, l]) => `- ${p} – ${l}`).join('\n');
  const full = `The twenty Primarchs:\n${rows(KNOWN)}\nLegions II and XI were expunged from Imperial records; their Primarchs are unknown.`;
  const good = verdict(full, Q_LIST);
  assert.equal(good.bad, false, 'the correct eighteen'); assert.equal(good.ev.relations, 18); assert.deepEqual(good.ev.unsupportedRelations, []);
  const table = `| Legion | Primarch | Legion name |\n|---|---|---|\n${KNOWN.map(([n, p, l]) => `| ${n} | ${p} | ${l} |`).join('\n')}`;
  assert.equal(verdict(table, Q_LIST).bad, false, 'as a Markdown table');
  const swapped = rows(KNOWN.slice(0, 4).map((r, i, a) => (i === 2 ? [r[0], r[1], a[3][2]] : i === 3 ? [r[0], r[1], a[2][2]] : r)));
  assert.equal(verdict(swapped, Q_LIST).bad, true, 'two of four rows swapped');
  const oneOff = verdict(rows(KNOWN.map((r, i) => (i === 5 ? [r[0], r[1], 'Iron Hands'] : r))), Q_LIST);
  assert.equal(oneOff.bad, false); assert.deepEqual(oneOff.ev.unsupportedRelations, ['Rogal Dorn — Iron Hands'], 'one row of eighteen: named in the note');
  ok('the eighteen pass as a list or a table; swapped rows are caught');
}

// 3. The excerpts keep the list: rows of a table, bullets or sections, plurals matched ("Primarchs" ~ "Primarch").
{
  const filler = Array.from({ length: 12 }, (_, i) => `Paragraph ${i} describes the Administratum of the Imperium at length, unrelated to the question being asked here.`).join('\n\n');
  const pages = {
    table: `# Primarch\n\n${filler}\n\n## List\n\nThe Primarchs and their Legions:\n\n| Legion | Primarch | Legion name |\n|---|---|---|\n${P.map(([n, p, l]) => `| ${n} | ${p} | ${l} |`).join('\n')}\n\n${filler}`,
    sections: `# Primarch\n\nThe Primarchs were the twenty sons of the Emperor.\n\n${P.map(([n, p, l]) => `## ${p}\n\n${p} was the Primarch of the ${l} (Legion ${n}). He led his Legion in the Great Crusade.`).join('\n\n')}`,
    bullets: `# Primarchs\n\n${filler}\n\nThe Primarchs:\n${P.map(([n, p, l]) => `- ${n}: ${p}, ${l}`).join('\n')}`,
  };
  for (const [kind, md] of Object.entries(pages)) {
    const got = relevantPassages(md, Q_LIST).join('\n');
    assert.equal(KNOWN.filter(([, p]) => got.includes(p)).length, 18, `${kind}: all eighteen names reach the model`);
    assert.ok(relevantPassages(md, Q_WOLVES).some((x) => x.includes('Leman Russ') && x.includes('Space Wolves')), `${kind}: Leman Russ with the Space Wolves`);
  }
  assert.ok(ASKS_FOR_LIST.test(Q_LIST) && ASKS_FOR_LIST.test('What are the names of 20 Primarchs from the Warhammer 40,000?') && !ASKS_FOR_LIST.test(Q_WOLVES));
  // And a correct answer checked against those excerpts passes (it used to be "Insufficient evidence").
  const read = excerpt(relevantPassages(pages.sections, Q_LIST));
  assert.equal(verdict(`The Primarchs:\n${KNOWN.map(([, p, l]) => `- ${p} – ${l}`).join('\n')}`, Q_LIST, read).bad, false);
  ok('list questions keep every row; the correct list passes against what was kept');
}

// 3b. The Warhammer 40k Fandom wiki's Primarch page as the app reads it (its API's HTML, measured from CI): a table whose
//     cells each end in a paragraph, so each cell came out on a line of its own and no excerpt held a name with its
//     Legion; and thirty paragraphs about primarchs and Legions came before the table and filled the room. Rebuilt here.
{
  const { wikiText } = await import('../research.mjs');
  const order = [['XVIth', 'Horus', 'Luna Wolves / Sons of Horus'], ['VIth', 'Leman Russ', 'Space Wolves'], ['IInd', 'RECORDS REDACTED', 'RECORDS REDACTED'], ['Xth', 'Ferrus Manus', 'Iron Hands'],
    ['IIIrd', 'Fulgrim', "Emperor's Children"], ['XVIIIth', 'Vulkan', 'Salamanders'], ['VIIth', 'Rogal Dorn', 'Imperial Fists'], ['XIIIth', 'Roboute Guilliman', 'Ultramarines'],
    ['XVth', 'Magnus the Red', 'Thousand Sons'], ['IXth', 'Sanguinius', 'Blood Angels'], ['Ist', "Lion El'Jonson", 'Dark Angels'], ['IVth', 'Perturabo', 'Iron Warriors'],
    ['XIVth', 'Mortarion', 'Death Guard'], ['XVIIth', 'Lorgar', 'Word Bearers'], ['Vth', 'Jaghatai Khan', 'White Scars'], ['VIIIth', 'Konrad Curze', 'Night Lords'],
    ['XIIth', 'Angron', 'World Eaters'], ['XIXth', 'Corvus Corax', 'Raven Guard'], ['XIth', 'RECORDS REDACTED', 'RECORDS REDACTED'], ['XXth', 'Alpharius Omegon', 'Alpha Legion']];
  const cell = (x) => `<td><p>${x}\n</p></td>`;
  const html = `<p>The primarchs were the 20 genetically-engineered sons of the Emperor.</p>${Array.from({ length: 25 }, (_, i) => `<p>Paragraph ${i + 1}: the primarchs of the Legions were scattered across the galaxy by the Chaos Gods, and the Emperor of Mankind searched for His primarchs during the Great Crusade, finding each primarch grown to adulthood on a distant world. ${'More about the primarch and his Legion. '.repeat(8)}</p>\n`).join('')}
<p>The following is a definitive list of the order in which the primarchs were rediscovered by the Emperor of Mankind during the Great Crusade.</p>
<table class="wikitable"><tbody><tr><th><p>Legion Number\n</p></th><th><p>Primarch\n</p></th><th><p>Legion Name\n</p></th></tr>
${order.map(([n, p, l]) => `<tr>${cell(n)}${cell(p)}${cell(l)}</tr>`).join('\n')}</tbody></table><h3>Horus Heresy</h3><p>At the height of the Great Crusade, Horus fell.</p>`;
  const text = wikiText(html);
  assert.match(text, /^VIth \| Leman Russ \| Space Wolves$/m, 'one row, one line');
  for (const q of [Q_LIST, 'What are the names of 20 Primarchs from the Warhammer 40,000? What are their legions?']) {
    const kept = relevantPassages(`# Primarch\n\n${text}`, q).join('\n');
    assert.equal(KNOWN.filter(([, p]) => kept.includes(p.split(' ')[0])).length, 18, 'all eighteen in the excerpts');
    const read = excerpt(relevantPassages(`# Primarch\n\n${text}`, q));
    const answer = `The Primarchs:\n${order.filter(([, p]) => p !== 'RECORDS REDACTED').map(([, p, l]) => `- ${p} – ${l.split(' / ').at(-1)}`).join('\n')}\nThe II and XI Legions' records are redacted.`;
    const v = verdict(answer, q, read);
    assert.equal(v.bad, false, `the right list is shown (${v.ev.unsupportedRelations.join('; ')})`);
    assert.equal(verdict(answer.replace('Leman Russ – Space Wolves', 'Leman Russ – White Scars').replace('Jaghatai Khan – White Scars', 'Jaghatai Khan – Space Wolves').replace('Fulgrim – Emperor', 'Fulgrim – Iron Warriors x').replace('Perturabo – Iron Warriors', "Perturabo – Emperor's Children").replace('Vulkan – Salamanders', 'Vulkan – Raven Guard').replace('Corvus Corax – Raven Guard', 'Corvus Corax – Salamanders'), q, read).bad, true, 'six rows swapped: refused');
  }
  assert.equal(verdict("The Primarch of the Space Wolves is Lion El'Jonson.", Q_WOLVES, excerpt(relevantPassages(`# Primarch\n\n${text}`, Q_WOLVES))).bad, true);
  assert.equal(verdict('The Primarch of the Space Wolves is Leman Russ.', Q_WOLVES, excerpt(relevantPassages(`# Primarch\n\n${text}`, Q_WOLVES))).bad, false);
  // The table says "Horus" and "Lorgar"; an answer's "Horus Lupercal – Sons of Horus" still pairs (not "Horus Lupercal – Dark Angels").
  const rows = excerpt(relevantPassages(`# Primarch\n\n${text}`, Q_LIST));
  assert.deepEqual(checkRelations('- Horus Lupercal – Sons of Horus\n- Lorgar Aurelian – Word Bearers', Q_LIST, rows).failed, []);
  assert.deepEqual(checkRelations('- Horus Lupercal – Dark Angels', Q_LIST, rows).failed, ['Horus Lupercal — Dark Angels']);
  // From the real-model run (qwen3-vl:4b, CI): all eighteen right, padded to twenty with two invented names. Those two
  // rows are taken out (no page mentions them); the eighteen stay, and pass.
  const padded = `Here are 20 Primarchs from Warhammer 40,000 along with their legions, based on official sources:\n\n${order.filter(([, p]) => p !== 'RECORDS REDACTED').map(([, p, l], i) => `${i + 1}. **${p}** – ${l.split(' / ').at(-1)} (${i % 2 ? 'Loyal' : 'Traitor'})`).join('\n')}\n19. **Kagor** – Unknown (Loyal) — *Note: Some sources list “Kagor” as a Primarch, though this is not officially confirmed.*\n20. **Lorn** – Unknown (Loyal) — *Note: Some sources list “Lorn” as a Primarch, though this is not officially confirmed.*`;
  const { withoutUnsourcedRows } = await import('../evidence.mjs');
  const Q_USER = 'What are the names of 20 Primarchs from the Warhammer 40,000? What are their legions?';
  const pv = verdict(padded, Q_USER, rows);
  assert.deepEqual(pv.ev.unsourcedRows.map((r) => r.name), ['Kagor', 'Lorn']);
  const cut = withoutUnsourcedRows(padded, pv.ev);
  assert.deepEqual(cut.removed, ['Kagor', 'Lorn']);
  assert.ok(!/Kagor|Lorn/.test(cut.text) && /Leman Russ\*\* – Space Wolves/.test(cut.text), 'the two rows go, the rest stays');
  { const after = verdict(cut.text, Q_USER, rows); assert.equal(after.bad, false, `and what stays passes: ${JSON.stringify({ rel: after.ev.unsupportedRelations, names: after.ev.unsupportedNames })}`); }
  // The live page also has long bullet notes about the primarchs and a second table: the list still reaches the model.
  const notes = Array.from({ length: 20 }, (_, i) => `- Primarch ${i} of the Legion - ${'a long note about how this primarch died in the Horus Heresy and what his Legion did afterwards. '.repeat(3)}`).join('\n');
  const second = `Number | Primarch | Legion | Allegiance | Current Status\n\n${Array.from({ length: 18 }, (_, i) => `I${i} | Name${i} | Legion${i} | Loyalist | Unknown`).join('\n\n')}`;
  const crowded = relevantPassages(`# Primarch\n\n${notes}\n\n${second}\n\n${text}`, 'What are the names of 20 Primarchs from the Warhammer 40,000? What are their legions?').join('\n');
  assert.equal(KNOWN.filter(([, p]) => crowded.includes(p.split(' ')[0])).length, 18, 'notes and a second table don\'t crowd the list out');
  ok('the Fandom Primarch table: one line per row, all eighteen kept, the right list shown, swapped rows refused');
}

// 4. Which messages are researched first, and corrections re-checked.
{
  for (const q of [Q_WOLVES, Q_LIST, 'What are the names of 20 Primarchs from the Warhammer 40,000? What are their legions?', 'Can you tell me who wrote Dune?', 'How tall is Mount Everest?', 'who painted the mona lisa?'])
    assert.ok(isLookup(q), q);
  for (const q of ['What is 17 multiplied by 3?', 'What is on my screen?', 'What time is it?', 'Hello there.', 'Find calc.js for me.', 'What does this file do?', 'Tell me a short story.', 'What is my name?'])
    assert.ok(!isLookup(q), q);
  for (const c of ['That is wrong', "No, it's Jaghatai Khan.", "That's incorrect, the answer is Leman Russ", 'Actually it was Leman Russ', 'You are wrong.'.replace('You are', "You're")])
    assert.deepEqual({ ...checkPlan(c, Q_WOLVES), also: undefined }, { query: Q_WOLVES, question: Q_WOLVES, correction: true, also: undefined }, c);
  assert.equal(checkPlan("That's wrong. It's Jaghatai Khan.", Q_WOLVES).also, 'Jaghatai Khan', 'what the correction claims is looked up too');
  assert.equal(checkPlan('That is wrong', Q_WOLVES).also, undefined);
  assert.equal(checkPlan('That is wrong', ''), null, 'nothing to correct');
  assert.equal(checkPlan('Thanks!', Q_WOLVES), null);
  assert.ok(!CORRECTION.test('Nothing is wrong with Mars.'.replace('Nothing is wrong', 'Nothing seems off')));
  assert.match(sourcesNote({ correction: true }, { result: 'R' }), /Don't take their word for it, and don't keep yours/);
  assert.match(sourcesNote({ correction: false }, { failed: 'no search engine returned results' }), /couldn't: no search engine returned results/);
  assert.match(uncheckedNote('the search took too long'), /hasn't been checked against any source/);
  ok('lookups and corrections are researched first; personal, screen and arithmetic questions are not');
}

// 5. A small model searching over and over: at most four searches in one request, then told to answer.
{
  let turn = 1, ran = 0;
  const capped = searchCap({ name: 'web_search', execute: async () => { ran++; return 'results'; } }, () => turn);
  for (let i = 0; i < 4; i++) assert.equal(await capped.execute({ query: String(i) }), 'results');
  assert.match(await capped.execute({ query: 'again' }), /^Not searched: this request has already searched 4 times/);
  assert.equal(ran, 4);
  turn = 2; assert.equal(await capped.execute({ query: 'new request' }), 'results', 'a new request starts again');
  assert.deepEqual(checkEvidence({ reply: 'x', calls: [{ name: 'web_search', args: {}, result: 'Not searched: this request has already searched 4 times.' }] }).nothingRead, true, 'a refused search retrieved nothing');
  ok('four searches per request, then "answer from what you found"');
}

// 6. The app: lookups researched before the model answers; the answer checked against the lookup's own question.
{
  const { readFileSync } = await import('node:fs');
  const side = readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.match(side, /const plan = !agentish && !intro && !news && !image && !handoff && turnWords && !companionOn\(\) \? checkPlan\(turnWords, lastLookup\) : null;/);
  assert.match(side, /const factNote = plan \? await researchFirst\(plan, research, controller\.signal, turn\) : '';/);
  // Round 9: a correction's claim is searched at the same time as the question, not after it.
  assert.ok(side.indexOf('const alsoP = plan.also ? search.execute({ query: plan.also') > 0 && side.indexOf('const alsoP = plan.also') < side.indexOf("result = textOf(await search.execute({ query: plan.query"), 'both searches start together');
  assert.match(side, /const more = await alsoP;/);
  assert.match(side, /question: research\.plan\?\.question \?\? text, calls: research\.calls/);
  assert.match(side, /research\.holding = true; research\.plan = plan;/, 'a lookup\'s answer is held until checked');
  assert.match(side, /let answer = research\.holding \? \(research\.lastTurn\.trim\(\) \|\| research\.turnText\.trim\(\) \|\| research\.held\.trim\(\)\)/, 'a held answer is the last turn\'s, not every turn\'s');
  const tools = readFileSync(new URL('../tools.mjs', import.meta.url), 'utf8');
  assert.match(tools, /none of its text was read\. To read a page, use web_fetch\./, 'open says it read nothing');
  ok('wired: research first, held, checked against the question it answers');
}
assert.equal(namesIn("You're right, it's Leman Russ.", '').join(), 'Leman Russ', 'contractions are not names');
console.log('fact check tests: passed');
