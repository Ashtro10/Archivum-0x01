// CLU 2: the failure modes left after the first fact-check round (TEST-REPORT.md), each from a real reply a model gave
// in CI (qwen3-vl:4b on GitHub's CPU), checked against page text shaped like the live Warhammer 40k Fandom page:
//   1. roles: "Jaghatai Khan is not a Primarch" passed, because only which names go together was checked;
//   2. redacted records: the II and XI Legions are "RECORDS REDACTED" in the table, and no answer said so;
//   3. repeated rows: a list of twenty padded with two names already given;
//   4. unsupported statements: a claim about a name that is in the pages, but not what the pages say about it;
//   5. a text question that ended in "Something went wrong (E20)": draw called with type instead of kind, three times.
// No network, no model. Run: npm test
import assert from 'node:assert/strict';
import { checkEvidence, checkRoles, duplicateRows, insufficient, insufficientText, redactedEntries, redactedNote, withoutUnsourcedRows } from '../evidence.mjs';
import { explain } from '../errors.mjs';
import { DrawArgs } from '../draw.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const ORDER = [['XVIth', 'Horus', 'Luna Wolves / Sons of Horus'], ['VIth', 'Leman Russ', 'Space Wolves'], ['IInd', 'RECORDS REDACTED', 'RECORDS REDACTED'],
  ['Xth', 'Ferrus Manus', 'Iron Hands'], ['IIIrd', 'Fulgrim', "Emperor's Children"], ['XVIIIth', 'Vulkan', 'Salamanders'], ['VIIth', 'Rogal Dorn', 'Imperial Fists'],
  ['XIIIth', 'Roboute Guilliman', 'Ultramarines'], ['XVth', 'Magnus the Red', 'Thousand Sons'], ['IXth', 'Sanguinius', 'Blood Angels'], ['Ist', "Lion El'Jonson", 'Dark Angels'],
  ['IVth', 'Perturabo', 'Iron Warriors'], ['XIVth', 'Mortarion', 'Death Guard'], ['XVIIth', 'Lorgar', 'Word Bearers'], ['Vth', 'Jaghatai Khan', 'White Scars'],
  ['VIIIth', 'Konrad Curze', 'Night Lords'], ['XIIth', 'Angron', 'World Eaters'], ['XIXth', 'Corvus Corax', 'Raven Guard'], ['XIth', 'RECORDS REDACTED', 'RECORDS REDACTED'],
  ['XXth', 'Alpharius Omegon', 'Alpha Legion']];
const KNOWN = ORDER.filter(([, p]) => p !== 'RECORDS REDACTED');
// The excerpt as research.mjs gives it: the sentence before the table, its header, its rows (one per line).
const excerpt = (lines) => `Web search results for: "x" (best sources first)\n\n1. [Primarch - Warhammer 40k Wiki](https://warhammer40k.fandom.com/wiki/Primarch) (community reference)\n\nRead from the top sources:\n\n[warhammer40k.fandom.com: community reference] Primarch - Warhammer 40k Wiki\nhttps://warhammer40k.fandom.com/wiki/Primarch\n${lines.map((l) => `> ${l}`).join('\n')}\n`;
const LIST_PAGE = excerpt(['The following is a definitive list of the order in which the primarchs were rediscovered by the Emperor.',
  'Legion Number | Primarch | Legion Name | World of Rediscovery', ...ORDER.map(([n, p, l]) => `${n} | ${p} | ${l} | World`)]);
// The correction's own search (factcheck.mjs looks up the claimed name): his page.
const KHAN_PAGE = excerpt(['Jaghatai Khan, also called the Warhawk of Chogoris, is the Primarch of the White Scars Legion.',
  'He was found on Chogoris, the world of his upbringing, during the Great Crusade.']);
const WOLVES_PAGE = excerpt(['The Space Wolves were once led by their famed primarch, Leman Russ.',
  'Logan Grimnar, the Great Wolf, is the Chapter Master of the Space Wolves and has accepted the Primaris Marines.']);
const Q_WOLVES = 'Who is the Primarch of the Space Wolves Legion?';
const Q_LIST = 'What are the names of 20 Primarchs from the Warhammer 40,000? What are their legions?';
const check = (reply, question, ...pages) => checkEvidence({ reply, question, calls: pages.map((result) => ({ name: 'web_search', args: { query: question }, result })) });

// 1. Roles: what the answer says a name is, not only which names it puts together.
{
  // The Lite-mode reply in run 46897306491 (shown then; it must not be).
  const said = 'You’re right to point this out — I was mistaken. The *official* Warhammer 40,000 lore, as confirmed by the Wikipedia entries and Warhammer 40k Wiki, clearly states that **Leman Russ** is the Primarch of the Space Wolves. The character **Jaghatai Khan** is not a Primarch — he’s a fictional character from the *Warhammer 40,000* novels, specifically from the short story *Jaghatai Khan: Warhawk of Chogoris*, written by Chris Wraight.';
  const ev = check(said, Q_WOLVES, WOLVES_PAGE, KHAN_PAGE, LIST_PAGE);
  assert.deepEqual(ev.contradictedRoles, ['Jaghatai Khan is not Primarch']);
  assert.equal(insufficient(ev), true, 'a role the pages contradict is never shown');
  assert.match(insufficientText(ev), /Contradicted by the pages read: Jaghatai Khan is not Primarch\./);
  // The same claim against only the list table: its header says the second column is the Primarch.
  assert.deepEqual(check('Jaghatai Khan is not a Primarch.', Q_WOLVES, LIST_PAGE).contradictedRoles, ['Jaghatai Khan is not Primarch'], 'a table row with its header');
  // Right statements of the role pass, as a sentence or as the table states it.
  assert.equal(insufficient(check('Jaghatai Khan is the Primarch of the White Scars, not the Space Wolves. The Space Wolves’ Primarch is Leman Russ.', Q_WOLVES, WOLVES_PAGE, KHAN_PAGE)), false);
  assert.equal(insufficient(check('Leman Russ is the Primarch of the Space Wolves.', Q_WOLVES, LIST_PAGE)), false);
  // A negative the pages do state passes; one they don't is unsupported.
  const NOT = excerpt(['Logan Grimnar is not a primarch: he is the Chapter Master of the Space Wolves.']);
  assert.deepEqual(checkRoles('Logan Grimnar is not a Primarch.', Q_WOLVES, NOT), { checked: 1, failed: [], contradicted: [] });
  assert.deepEqual(checkRoles('Logan Grimnar is not a Primarch.', Q_WOLVES, WOLVES_PAGE).failed, ['Logan Grimnar is not Primarch']);
  ok('"Jaghatai Khan is not a Primarch" refused (the pages say he is); right roles shown; negatives need a source');
}

// 4. Unsupported statements about names that are in the pages: a role the pages never give that name.
{
  // The Lite-mode W1 reply in run 46897306491 ended with "The current Primarch is … Logan Grimnar".
  const ev = check('The Primarch of the Space Wolves is Leman Russ. Logan Grimnar is the current Primarch of the Space Wolves.', Q_WOLVES, WOLVES_PAGE);
  assert.deepEqual(ev.unsupportedRoles, ['Logan Grimnar is current Primarch']);
  assert.equal(insufficient(ev), true, 'Logan Grimnar is in the page, as Chapter Master; not as Primarch');
  assert.equal(insufficient(check('Logan Grimnar is the Chapter Master of the Space Wolves.', Q_WOLVES, WOLVES_PAGE)), false, 'what the page does say: shown');
  ok('a role the pages never give a name is refused, though the name is in them');
}

// 2 and 3. Lists: redacted entries said as such; repeated rows taken out.
{
  assert.deepEqual(redactedEntries(LIST_PAGE), ['IInd', 'XIth']);
  // The Lite-mode W3 reply in run 46888739559: all eighteen right, then two repeated to make twenty, nothing on II and XI.
  const rows = [...KNOWN.map(([n, p, l]) => `- **${p} (${n})** — ${l}`), "- **Rogal Dorn (VIIth)** — Imperial Fists", "- **Ferrus Manus (Xth)** — Iron Hands"];
  const said = `Here are 20 Primarchs from Warhammer 40,000 along with their legions:\n\n${rows.join('\n')}`;
  const ev = check(said, Q_LIST, LIST_PAGE);
  assert.deepEqual(duplicateRows(said).map((r) => r.name), ['Rogal Dorn', 'Ferrus Manus']);
  const cut = withoutUnsourcedRows(said, ev);
  assert.deepEqual(cut.removed, ['Rogal Dorn', 'Ferrus Manus']);
  assert.equal(cut.text.split('\n').filter((l) => /Rogal Dorn/.test(l)).length, 1, 'the first stays, the repeat goes');
  const after = check(cut.text, Q_LIST, LIST_PAGE);
  assert.equal(insufficient(after), false, 'the eighteen pass');
  assert.match(redactedNote(after, cut.text), /list 2 entries \(IInd, XIth\) as redacted or unknown, so who they are isn't known, and no name is given for them here\./);
  assert.equal(redactedNote(after, `${cut.text}\nThe II and XI Legions' records were redacted.`), '', 'an answer that says so needs no note');
  // Names invented for the redacted slots are rows no page mentions: taken out as before.
  const invented = check(`${said}\n- **Kagor (IInd)** — Unknown`, Q_LIST, LIST_PAGE);
  assert.deepEqual(invented.unsourcedRows.map((r) => r.name), ['Kagor']);
  ok('II and XI reported as redacted; repeated rows taken out; invented names for them taken out');
}

// 5. A text question ending in "Something went wrong (E20)": the drawing tool's kind sent as "type".
{
  // The arguments from the Full-mode W3 run (46897306491), refused three times before.
  const args = { target: 'screen', beats: [{ marks: [{ query: 'Primarch - Warhammer 40k Wiki', type: 'photo' }], say: 'Here are 20 Primarchs from Warhammer 40,000 with their legions, based on official sources.' }] };
  const p = DrawArgs.safeParse(args);
  assert.equal(p.success, true); assert.deepEqual(p.data.beats[0].marks[0], { kind: 'photo', query: 'Primarch - Warhammer 40k Wiki' });
  assert.equal(DrawArgs.safeParse({ beats: [{ say: '', marks: [{ type: 'not-a-kind' }] }] }).success, false, 'an unknown kind is still refused');
  // If a model still gets a tool wrong three times, the line says what happened (the area's code, E20, unchanged).
  const err = Object.assign(new Error('The model repeatedly issued invalid arguments for tool `draw`. This is usually an upstream model/tool-calling bug. Your conversation is preserved; send another message or switch models to continue.'), { name: 'GGAIError' });
  const x = explain('reply', err);
  assert.equal(x.code, 'E20'); assert.equal(x.text, 'The model kept misusing the draw tool (E20). Ask again.'); assert.ok(x.text.length <= 60);
  assert.match(x.raw, /repeatedly issued invalid arguments for tool `draw`/, 'the raw error is kept for Copy details');
  assert.equal(explain('reply', new Error('something new')).text, 'Something went wrong (E20). Ask me again.', 'the unknown line is unchanged');
  ok('draw accepts the kind as "type"; a tool misused three times is named, still E20');
}
console.log('fact check (roles, lists, tool errors) tests: passed');
