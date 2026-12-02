// CLU 2: the evidence rule (evidence.mjs): after research, a cited source must have been retrieved and a figure must be
// in the retrieved text; otherwise the app says so under the reply. Run: npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkEvidence, citedSites, evidenceNote, figuresIn, plottedValues, retrieved, siteOf, textOf } from '../evidence.mjs';

// What web_search (with research.mjs) returned in CI run 46752747442, test C-lite: two irrelevant pages, one read.
const SEARCH_C = `Web search results for: "number of people who have climbed Mount Everest since 1982 reliable data" (best sources first)

1. [Mount Elbrus - Wikipedia](https://en.wikipedia.org/wiki/Mount_Elbrus) (encyclopedia or established publication)
   Kazakh scientist Aida Tabelinova climbed Mount Elbrus as part of an international expedition
2. [List of people who disappeared mysteriously (2000–present) - Wikipedia](https://en.wikipedia.org/wiki/List_of_people_who_disappeared_mysteriously_(2000%E2%80%93present)) (encyclopedia or established publication)
   This is a list of people who have disappeared mysteriously since 2000.
(and 4 from reference wikis' own search)

Read from the top sources:

[en.wikipedia.org: encyclopedia or established publication] List of people who disappeared mysteriously (2000–present) - Wikipedia
https://en.wikipedia.org/wiki/List_of_people_who_disappeared_mysteriously_(2000%E2%80%93present)
> This is a list of people who have disappeared mysteriously since 2000.

None of the pages read gives figures by year for this. Say that, name what was searched, and don't estimate or fill in numbers.`;
const REPLY_C = "I can't give you a precise number of climbers who've scaled Mount Everest since 1982, because reliable historical data doesn't exist in a single source. The most recent and comprehensive data comes from the [Everest Climbing Registry](https://www.everestclimbingregistry.com/) and the [Everest Base Camp Association](https://www.everestbasecamp.org/), which report over 5,000 successful ascents since 1982.";
const Q_C = 'How many people have climbed Mount Everest since 1982? Find reliable historical data and explain your counting methodology.';

{
  const r = checkEvidence({ reply: REPLY_C, question: Q_C, calls: [{ name: 'web_search', args: {}, result: SEARCH_C }] });
  assert.deepEqual(r.read, ['en.wikipedia.org']);
  assert.deepEqual(r.unsupportedNumbers, ['5000'], '1982 is from the question; 5,000 is in no retrieved text');
  assert.deepEqual(r.unreadCitations.sort(), ['everestbasecamp.org', 'everestclimbingregistry.com']);
  const note = evidenceNote(r);
  assert.match(note, /not found in any page read: 5000/);
  assert.match(note, /cited but never retrieved: everestclimbingregistry\.com, everestbasecamp\.org|cited but never retrieved: everestbasecamp\.org, everestclimbingregistry\.com/);
  assert.match(note, /Treat these as unverified\./);
}

// A supported answer: the figure is in the excerpt and the cited site was read. No note.
{
  const search = `1. [Mount Everest - Wikipedia](https://en.wikipedia.org/wiki/Mount_Everest) (encyclopedia)
2. [Britannica](https://www.britannica.com/place/Mount-Everest) (encyclopedia)

Read from the top sources:

[en.wikipedia.org: encyclopedia] Mount Everest - Wikipedia
https://en.wikipedia.org/wiki/Mount_Everest
> | Elevation | 8,848.86 m (29,031.7 ft) |`;
  const r = checkEvidence({ reply: 'Mount Everest is 8,848.86 m tall, according to Wikipedia (en.wikipedia.org).', question: 'How tall is Everest?', calls: [{ name: 'web_search', result: search }] });
  assert.deepEqual(r.unsupportedNumbers, []); assert.deepEqual(r.unreadCitations, []);
  assert.equal(evidenceNote(r), '');
  // Britannica was only in the result list, never read: citing it is flagged.
  const r2 = checkEvidence({ reply: 'Britannica (britannica.com) gives 8,848.86 m.', calls: [{ name: 'web_search', result: search }] });
  assert.deepEqual(r2.unreadCitations, ['britannica.com']);
  // A conversion that no page states is flagged too (29,029 ft isn't in the excerpt; 29031.7 is).
  assert.deepEqual(checkEvidence({ reply: 'That is 8,848.86 m, about 29,029 ft.', calls: [{ name: 'web_search', result: search }] }).unsupportedNumbers, ['29029']);
  assert.deepEqual(checkEvidence({ reply: '8,848.86 m (29,031.7 ft)', calls: [{ name: 'web_search', result: search }] }).unsupportedNumbers, []);
}

// web_fetch: a page that came back counts as read; an error doesn't.
{
  const calls = [
    { name: 'web_fetch', args: { url: 'https://www.himalayandatabase.com/2024%20Season%20Lists.html' }, result: 'Summits in 2023: 667 ascents' },
    { name: 'web_fetch', args: { url: 'https://example.org/x' }, result: 'Error fetching https://example.org/x: fetch failed' },
  ];
  const r = checkEvidence({ reply: 'In 2023 there were 667 ascents (himalayandatabase.com). Example.org says 700.', calls });
  assert.deepEqual(r.read, ['himalayandatabase.com']);
  assert.deepEqual(r.unsupportedNumbers, ['700']);
  assert.deepEqual(r.unreadCitations, ['example.org']);
}

// Nothing could be read at all: the answer's figures and sources are unverified.
{
  const calls = [{ name: 'web_search', result: 'No search results found.' }, { name: 'web_fetch', args: { url: 'https://a.org' }, result: 'Error: HTTP 429 Too Many Requests' }];
  const r = checkEvidence({ reply: 'About 11,000 people have summited.', calls });
  assert.equal(r.nothingRead, true);
  assert.match(evidenceNote(r), /no page could be read for this answer, so its figures and sources are unverified/);
  assert.equal(evidenceNote(checkEvidence({ reply: "I couldn't find reliable figures.", calls })), '', 'an honest "couldn\'t find" needs no note');
}

// No research, but sources named anyway (CI run 46782011055, test B in Full mode): flagged as never retrieved.
{
  const reply = '**8848.86 metres** — the most recent official measurement from the survey conducted by Nepal and the Chinese Survey Department in 2020.\n\nSources: [Nepal Government Official Website](https://www.nepal.gov.np) | [National Geographic](https://www.nationalgeographic.org)';
  const r = checkEvidence({ reply, question: 'What is the height of Mount Everest in metres?', calls: [] });
  assert.equal(r.researched, false);
  assert.deepEqual(r.unreadCitations, ['nepal.gov.np', 'nationalgeographic.org']);
  assert.equal(evidenceNote(r), "Note from CLU 2: no page was read for this answer, so the sources it names (nepal.gov.np, nationalgeographic.org) weren't checked and its figures are unverified.");
}
// No research in the turn and no source named: not checked (a calculation, a chat).
assert.equal(checkEvidence({ reply: '17 × 3 = 51, and 8848', calls: [{ name: 'read_file', result: 'x' }] }), null);
assert.equal(evidenceNote(null), '');

// Graph values count as figures.
{
  const args = { beats: [{ marks: [{ kind: 'graph', plots: [{ points: [[1982, 40], [1990, 72]] }] }, { kind: 'bars', bars: [{ label: '2019', value: 876 }] }] }] };
  assert.deepEqual(plottedValues(args), [40, 72, 876]);
  const r = checkEvidence({ reply: 'Here is the graph.', values: plottedValues(args), calls: [{ name: 'web_search', result: 'Read from the top sources:\n\nhttps://x.org/a\n> In 2019, 876 people summited.' }] });
  assert.deepEqual(r.unsupportedNumbers, [], 'two-digit values aren\'t checked; 876 is in the source');
  const r2 = checkEvidence({ reply: 'Graph.', values: [1234], calls: [{ name: 'web_search', result: 'Read from the top sources:\n\nhttps://x.org/a\n> nothing' }] });
  assert.deepEqual(r2.unsupportedNumbers, ['1234']);
}

// Pieces.
assert.equal(siteOf('https://www.Britannica.com/place/x'), 'britannica.com');
assert.equal(siteOf('en.m.wikipedia.org'), 'en.m.wikipedia.org'.replace(/^m\./, ''));
assert.deepEqual(figuresIn('8,848.86 m, 5 000 people, 12 days, 3.5 km, 1953'), ['8848.86', '5000', '3.5', '1953']);
assert.deepEqual(citedSites('See https://www.everestclimbingregistry.com/ and everestbasecamp.org; not a.b'), ['everestclimbingregistry.com', 'everestbasecamp.org']);
assert.equal(textOf([{ type: 'text', text: 'a' }, { type: 'image' }]), 'a\n');
assert.equal(textOf({ content: 'b' }), 'b');
assert.deepEqual(retrieved([{ name: 'web_search', result: 'x', isError: true }]).read, []);
// "123" must not count as found inside "1234".
assert.deepEqual(checkEvidence({ reply: 'It was 123.', calls: [{ name: 'web_fetch', args: { url: 'https://a.org' }, result: 'value 1234' }] }).unsupportedNumbers, ['123']);

// Names: research A in CI run 46787841559. The right pages were read (they name the real Primarchs), and the model
// answered with invented ones. The answer fails verification and the app gives an insufficient-evidence result.
{
  const { insufficient, insufficientText, namesIn } = await import('../evidence.mjs');
  const pages = `Read from the top sources:

[warhammerguild.com: other website] All 20 Primarchs of Warhammer 40k — Full List & Fates
https://warhammerguild.com/lore/all-primarchs/
> I Lion El'Jonson (Dark Angels). II and XI: erased from Imperial records. III Fulgrim (Emperor's Children). IV Perturabo
> (Iron Warriors). V Jaghatai Khan (White Scars). VI Leman Russ (Space Wolves). VII Rogal Dorn (Imperial Fists). VIII
> Konrad Curze (Night Lords). IX Sanguinius (Blood Angels). X Ferrus Manus (Iron Hands). XII Angron (World Eaters). XIII
> Roboute Guilliman (Ultramarines). XIV Mortarion (Death Guard). XV Magnus the Red (Thousand Sons). XVI Horus (Sons of
> Horus). XVII Lorgar (Word Bearers). XVIII Vulkan (Salamanders). XIX Corvus Corax (Raven Guard). XX Alpharius (Alpha Legion).`;
  const invented = `The 20 Primarchs of Warhammer 40,000 are:

1. **Alpharius** – Twin Primarch of the Alpha Legion, slain by Rogal Dorn.
2. **Angron** – Primarch of the Blood Angels Legion.
3. **Belial** – Primarch of the Iron Warriors Legion.
4. **Bane** – Primarch of the Black Legion Legion.
5. **Boltan** – Primarch of the Ultramarines Legion.
6. **Carmegeddon** – Primarch of the Space Wolves Legion.
7. **Crynn** – Primarch of the Dark Angels Legion.
8. **Eldarion** – Primarch of the Ultramarines Legion.

Of these, the second and eleventh, Legion II and XI, are erased from Imperial records.

Sources: [Warhammer Guild](https://warhammerguild.com/lore/all-primarchs/) and [Anima Roleplay](https://www.anima-roleplay.com/resources/primarchs).`;
  const Q = 'Name the twenty Primarchs of Warhammer 40,000. Identify the eighteen known Primarchs and explain the status of the two erased from Imperial records.';
  const r = checkEvidence({ reply: invented, question: Q, calls: [{ name: 'web_search', result: pages }] });
  for (const made of ['Belial', 'Bane', 'Boltan', 'Carmegeddon', 'Crynn', 'Eldarion']) assert.ok(r.unsupportedNames.includes(made), `${made} isn't in the pages`);
  for (const real of ['Alpharius', 'Angron', 'Rogal Dorn', 'Dark Angels']) assert.ok(!r.unsupportedNames.includes(real), `${real} is in the pages`);
  assert.deepEqual(r.unreadCitations, ['anima-roleplay.com']);
  assert.equal(insufficient(r), true);
  const out = insufficientText(r);
  assert.match(out, /^Insufficient evidence\. I checked this answer against what I actually retrieved \(warhammerguild\.com\) and it isn't supported, so I'm not giving it\./);
  assert.match(out, /- Not found in any page read: .*Belial.*Carmegeddon/);
  assert.match(out, /- Cited, but never retrieved: anima-roleplay\.com\./);
  assert.match(out, /- What the pages do support: .*Alpharius.*Rogal Dorn/);
  assert.ok(!/– Primarch of the|The 20 Primarchs of Warhammer 40,000 are/.test(out), 'the invented answer itself is not shown (only what is unsupported, by name)');

  // The real list, from the same pages: verified, shown as written.
  const real = 'The known Primarchs include Lion El’Jonson, Fulgrim, Perturabo, Jaghatai Khan, Leman Russ, Rogal Dorn, Konrad Curze, Sanguinius, Ferrus Manus, Angron, Roboute Guilliman, Mortarion, Magnus the Red, Horus, Lorgar, Vulkan, Corvus Corax and Alpharius. II and XI were erased from Imperial records (warhammerguild.com).';
  const ok = checkEvidence({ reply: real, question: Q, calls: [{ name: 'web_search', result: pages }] });
  assert.deepEqual(ok.unsupportedNames, []);
  assert.equal(insufficient(ok), false);
  // An honest "couldn't find it" passes, even naming where to look.
  const honest = checkEvidence({ reply: "I couldn't find reliable data on climbers since 1982 in what I read. The Himalayan Database would have it.", question: 'How many people have climbed Everest since 1982?', calls: [{ name: 'web_search', result: pages }] });
  assert.equal(insufficient(honest), false);
  // But not if it slips in an unsupported figure.
  assert.equal(insufficient(checkEvidence({ reply: "I couldn't find exact data, but about 11,000 people have.", calls: [{ name: 'web_search', result: pages }] })), true);
  // Nothing read and names given: insufficient.
  assert.equal(insufficient(checkEvidence({ reply: 'They are Belial and Crynn.', calls: [{ name: 'web_fetch', args: { url: 'https://a.org' }, result: 'Error: HTTP 429' }] })), true);
  // Names: the question's own words and sentence starts aren't claims.
  assert.deepEqual(namesIn('Mount Everest is 8,848.86 metres tall, per the 2020 survey by Nepal and China.', 'What is the height of Mount Everest in metres?'), ['Nepal', 'China']);
  assert.ok(!namesIn('The Emperor made them.', '').includes('The'));
}

// The chat holds a research answer until it's checked, and shows the insufficient-evidence result when it fails.
{
  const side = readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n'); // Windows checkouts use CRLF
  assert.match(side, /if \(research\.holding\) \{\n\s+research\.held \+= t;[^]*?continue;\n\s+\}/, 'held, not streamed');
  assert.match(side, /const fails = research\.holding && !!answer && !unchecked && insufficient\(ev\);/);
  assert.match(side, /research\.holding \? \(fails \? insufficientText\(ev\) : `\$\{answer\}/);
}
console.log('evidence tests: passed');
