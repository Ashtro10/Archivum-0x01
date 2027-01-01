// CLU: source authority and canon (sourceclass.mjs), and research's note for fictional universes. Run: npm test
import assert from 'node:assert/strict';
import { canonNote, claimStatus, classify, continuityAsked, universeOf } from '../sourceclass.mjs';
import { withResearch } from '../research.mjs';

const ok = (m) => console.log(`  ok ${m}`);
// Universes
assert.equal(universeOf('Who is the Primarch of the Space Wolves?'), 'warhammer40k');
assert.equal(universeOf('Is Darth Revan canon in Star Wars?'), 'starwars');
assert.equal(universeOf('When did Numenor fall?'), 'tolkien');
assert.equal(universeOf('What is the capital of Australia?'), null);
// Fiction: official, licensed, community wiki, fans, fan fiction, unknown
const W = (u) => classify(u, { universe: 'warhammer40k', reliabilityTier: 4 }).level;
assert.equal(W('https://www.warhammer-community.com/en-gb/articles/x'), 2);
assert.equal(W('https://wh40k.lexicanum.com/wiki/Leman_Russ'), 6);
assert.equal(W('https://warhammer40k.fandom.com/wiki/Space_Wolves'), 6);
assert.equal(W('https://www.reddit.com/r/40kLore/comments/x'), 7);
assert.equal(W('https://archiveofourown.org/works/1'), 8);
assert.equal(W('https://random-blog.example/post'), 9);
const S = (u) => classify(u, { universe: 'starwars' });
assert.equal(S('https://www.starwars.com/databank/revan').level, 2);
assert.equal(S('https://www.disneyplus.com/series/andor').level, 3);
assert.match(S('https://starwars.fandom.com/wiki/Revan/Legends').label, /community/);
ok('fiction: rights holder 2, licensed 3, community wikis 6 (never canon alone), fans 7, fan fiction 8, unknown 9');
// Real world
assert.equal(classify('https://www.nasa.gov/x', { reliabilityTier: 1 }).level, 1);
assert.equal(classify('https://en.wikipedia.org/wiki/X', { reliabilityTier: 3 }).level, 5);
assert.equal(classify('https://www.reddit.com/r/x', { reliabilityTier: 4 }).level, 9);
assert.equal(claimStatus({ support: [{ level: 1 }, { level: 5 }] }), 'verified');
assert.equal(claimStatus({ support: [{ level: 5 }], contradict: [{ level: 1 }] }), 'disputed');
assert.equal(claimStatus({ support: [{ level: 9 }] }), 'unverified (no reliable source)');
assert.equal(claimStatus({ modelOnly: true }), 'model interpretation (no source)');
ok('real world: official 1, encyclopedia 5, social media unverified; verified needs two reliable sources, a reliable contradiction makes it disputed');
// Continuities
assert.match(canonNote('starwars'), /Canon: the films[\s\S]*Legends[\s\S]*labelled as such/);
assert.match(canonNote('starwars', 'legends'), /The user's continuity: Legends/);
assert.match(canonNote('tolkien'), /posthumous/);
assert.deepEqual(continuityAsked('Use Star Wars Legends from now on'), { universe: 'starwars', continuity: 'legends' });
assert.deepEqual(continuityAsked('switch Marvel to the MCU'), { universe: 'marvel', continuity: 'mcu' });
assert.equal(continuityAsked('I watched the MCU films last night'), null);
ok('continuities: the default and the chosen one said, the others labelled; chosen in the user\'s words (not on ordinary sentences)');
// Research output for a fictional question
const search = { name: 'web_search', description: 'Search.', execute: async () => ['1. [Leman Russ - Lexicanum](https://wh40k.lexicanum.com/wiki/Leman_Russ)', '   Primarch of the Space Wolves.', '', '2. [Space Wolves - Warhammer Community](https://www.warhammer-community.com/sw)', '   The VIth Legion.', '', '3. [Russ theory - Reddit](https://www.reddit.com/r/40kLore/x)', '   Fans think.', '', '(3 results from Bing)'].join('\n') };
const fetchTool = { name: 'web_fetch', execute: async () => `# Leman Russ\n\nLeman Russ is the Primarch of the Space Wolves, the VIth Legion. ${'More. '.repeat(40)}` };
const out = String(await withResearch(search, fetchTool, { wikis: async () => [], canon: () => ({}) }).execute({ query: 'Who is the Primarch of the Space Wolves in Warhammer 40k?' }, {}));
assert.match(out, /Source authority \(warhammer40k\):/);
for (const re of [/lexicanum\.com: community-maintained reference/, /warhammer-community\.com: original creator or publisher/, /reddit\.com: fan interpretation/]) assert.match(out, re);
assert.match(out, /label each claim: canon[\s\S]*fanon/);
const real = String(await withResearch({ ...search, execute: async () => '1. [Canberra](https://www.nca.gov.au/x)\n   The capital.\n\n(1 results from Bing)' }, fetchTool, { wikis: async () => [] }).execute({ query: 'capital of Australia' }, {}));
assert.doesNotMatch(real, /Source authority/);
ok("research about a fictional universe ends with each source's authority and the canon rules; real-world research doesn't");
console.log('source authority tests: passed');
