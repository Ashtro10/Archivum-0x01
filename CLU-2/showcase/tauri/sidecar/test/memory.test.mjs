// CLU stage 1a (port of the original CLU's memory record and browser, memorymodel.mjs and store.mjs): the original's
// twelve categories and five kinds; the editor's fields checked; every memory kept (no cap); edits and pinning keep the
// version before as a revision; forgetting takes the revisions too; instructions never picked by relevance and every one
// in CLU's prompts; pinned memories always picked; background passes bounded; the sidecar wired to all of it; companions
// never given any of it. Runs against a throwaway HOME. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-memory-test-'));
process.env.HOME = TMP; process.env.USERPROFILE = TMP; delete process.env.ROAMIES_DATA_DIR;
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }));
const M = await import('../memorymodel.mjs');
const S = await import('../store.mjs');
assert.ok(S.DIR.startsWith(TMP), 'store under the test HOME');
const ok = (m) => console.log(`  ok ${m}`);
const side = fs.readFileSync(fileURLToPath(new URL('../sidekick.mjs', import.meta.url)), 'utf8');

// 1. The original's MemoryCategory (Memory.kt at 5748efb): twelve, in order, with its labels; MemoryKind.of.
{
  assert.deepEqual(M.CATEGORIES.map((c) => c.id), ['core_fact', 'experience', 'diary', 'temporary', 'insight', 'manual', 'preference', 'project', 'instruction', 'decision', 'knowledge', 'procedure']);
  assert.deepEqual(M.CATEGORIES.map((c) => c.label), ['Core fact', 'Relationship / experience', 'Diary entry (legacy)', 'Temporary context', 'Approved insight', 'Manually inserted', 'Preference', 'Project / status', 'Instruction for CLU', 'Decision / commitment', 'Knowledge', 'Procedure / workflow']);
  const kinds = Object.fromEntries(M.CATEGORIES.map((c) => [c.id, c.kind]));
  assert.deepEqual(kinds, { core_fact: 'core', preference: 'core', instruction: 'core', project: 'core', manual: 'core', insight: 'core', experience: 'episodic', decision: 'episodic', diary: 'episodic', knowledge: 'semantic', procedure: 'procedural', temporary: 'working' });
  assert.deepEqual(M.SELECTABLE.map((c) => c.id).includes('diary'), false, 'the legacy diary category is never offered');
  assert.equal(M.SELECTABLE.length, 11);
  assert.deepEqual(M.KINDS.map((k) => k.id), ['core', 'episodic', 'semantic', 'procedural', 'working']);
  assert.deepEqual(M.IMPORTANCE.map((x) => x.label), ['Normal', 'Important', 'Very important']);
  ok('the original\'s twelve categories (eleven offered), five kinds, certainty and importance');
}

// 2. Old facts read as a full record; the editor's fields are checked.
{
  const v = M.view({ id: 'fabc', text: 'Has a cat', createdAt: 5 });
  assert.deepEqual([v.category, v.kind, v.source, v.certainty, v.importance, v.pinned, v.title, v.updatedAt], ['core_fact', 'core', 'conversation', 'recollection', 0, false, '', 5]);
  assert.equal(M.view({ id: 'x', text: 't', category: 'nonsense' }).category, 'core_fact', 'an unknown category reads as the default');
  assert.deepEqual(M.cleanFields({ text: '  ' }), { error: 'A memory needs some text.' });
  assert.match(M.cleanFields({ text: 'x', category: 'diary' }).error, /Unknown category/, 'diary can\'t be picked');
  assert.match(M.cleanFields({ text: 'x', category: 'made_up' }).error, /Unknown category/);
  assert.match(M.cleanFields({ text: 'x', importance: 7 }).error, /Importance/);
  assert.match(M.cleanFields({ text: 'x', certainty: 'sure' }).error, /certainty/);
  const c = M.cleanFields({ text: ' a  b ', title: 'T', people: 'Riya, riya , Sam,,', places: ['Pune'], when: 'March 2018', category: 'experience', importance: '2', pinned: true });
  assert.deepEqual(c.fields, { text: 'a b', title: 'T', when: 'March 2018', people: ['Riya', 'Sam'], places: ['Pune'], category: 'experience', importance: 2, pinned: true });
  assert.equal(M.promptText({ text: 'Run the tests first', title: 'How to deploy' }), 'How to deploy: Run the tests first');
  assert.equal(M.promptText({ text: 'How to deploy: run tests', title: 'How to deploy' }), 'How to deploy: run tests', 'a title the text starts with isn\'t repeated');
  ok('old facts read as core facts from a conversation; bad fields refused; lists cleaned');
}

// 3. Every memory is kept: no cap, oldest or otherwise.
{
  await S.clearFacts();
  for (let i = 0; i < 400; i++) await S.addFact(`kept fact number ${i}`);
  assert.equal(S.listFacts().length, 400, 'all 400 kept (there used to be a silent cap of 150)');
  assert.ok(S.listFacts().some((f) => f.text === 'kept fact number 0'), 'the oldest too');
  const onDisk = JSON.parse(fs.readFileSync(path.join(S.DIR, 'memory.json'), 'utf8'));
  assert.equal(onDisk.facts.length, 400); assert.equal(onDisk.version, 1, 'the file\'s version is unchanged, so older builds still read it');
  ok('every memory kept: 400 of 400, the oldest included; memory.json still version 1');
}

// 4. Editing and pinning keep the version before; forgetting takes the revisions with it.
{
  await S.clearFacts();
  const { fact } = await S.createFact({ text: 'Met Riya at the college fest', title: 'Riya', category: 'experience', people: 'Riya', when: 'March 2018' });
  assert.equal(fact.source, 'owner_supplied'); assert.equal(fact.category, 'experience');
  assert.deepEqual((await S.createFact({ text: '' })).error, 'A memory needs some text.');
  const r1 = await S.updateFact(fact.id, { text: 'Met Riya at the 2018 college fest', importance: 1 });
  assert.equal(r1.fact.text, 'Met Riya at the 2018 college fest');
  assert.equal(S.getFact(fact.id).category, 'experience', 'what wasn\'t changed stays');
  const same = await S.updateFact(fact.id, { text: 'Met Riya at the 2018 college fest' });
  assert.equal(same.unchanged, true, 'nothing changed: no revision');
  await S.pinFact(fact.id, true);
  assert.equal(S.getFact(fact.id).pinned, true);
  const revs = S.factRevisions(fact.id);
  assert.equal(revs.length, 2, 'the edit and the pin');
  assert.equal(revs[0].reason, 'pinned'); assert.equal(revs[0].pinned, false, 'newest first: the version before pinning');
  assert.equal(revs[1].text, 'Met Riya at the college fest'); assert.equal(revs[1].importance, 0);
  assert.deepEqual((await S.updateFact(fact.id, { category: 'diary' })).error.startsWith('Unknown category'), true);
  assert.equal((await S.updateFact('fnope', { text: 'x' })).error, 'That memory is gone.');
  const file = path.join(S.DIR, 'memory-revisions.json');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).byId[fact.id].length, 2, 'revisions on disk, apart from memory.json');
  assert.ok(!JSON.parse(fs.readFileSync(path.join(S.DIR, 'memory.json'), 'utf8')).facts.some((f) => 'revisions' in f), 'never inside memory.json (synced)');
  await S.forgetFact(fact.id);
  assert.deepEqual(S.factRevisions(fact.id), [], 'forgotten: its earlier versions go too');
  assert.ok(!(fact.id in JSON.parse(fs.readFileSync(file, 'utf8')).byId));
  ok('edits and pins keep the version before (local file, never synced); unchanged saves nothing; forgetting takes revisions');
}

// 5. What goes into prompts: pinned always; instructions never picked, every one in the instructions block; passes bounded.
{
  await S.clearFacts();
  for (let i = 0; i < 120; i++) await S.addFact(`filler fact number ${i} about nothing much`);
  const pins = [];
  for (let i = 0; i < 12; i++) pins.push((await S.createFact({ text: `pinned thing ${i} quite unrelated`, pinned: true })).fact.id);
  const ins = [];
  for (let i = 0; i < 15; i++) ins.push((await S.createFact({ text: `From now on, rule number ${i}, with a long tail of words: ${'x'.repeat(400)}`, category: 'instruction' })).fact.id);
  const picked = S.pickFacts('something else entirely', 40);
  for (const id of pins) assert.ok(picked.some((f) => f.id === id), 'every pinned memory is picked');
  assert.equal(picked.length, 40 + 12, 'the 40 picked by relevance, and the 12 pinned on top');
  assert.ok(!picked.some((f) => f.category === 'instruction'), 'instructions are never in the picked memories');
  const all = S.instructionFacts();
  assert.equal(all.length, 15, 'all 15 instructions (the original kept 12)');
  assert.ok(all.every((f) => f.text.length > 300), 'whole (the original cut each to 300 characters)');
  const block = M.instructionsBlock('Ashtro', all.map(M.promptText));
  for (let i = 0; i < 15; i++) assert.ok(block.includes(`rule number ${i},`), `instruction ${i} in the block`);
  assert.equal(M.instructionsBlock('Ashtro', []), '', 'none: nothing added');
  // Background passes see at most 150 (the old maximum), and everything when there are no more than that.
  assert.equal(S.factsForPass('x').length, 132, 'under 150: all of them (instructions apart)');
  for (let i = 0; i < 200; i++) await S.addFact(`more filler ${i}`);
  assert.equal(S.factsForPass('x').length, 150, 'over 150: the 150 most relevant');
  assert.ok(!S.factsForPass('rule').some((f) => f.category === 'instruction'), 'a pass never rewrites an instruction');
  ok('pinned always picked on top of 40; instructions never picked, all of them whole in the block; passes see at most 150');
}

// 6. The sidecar: wired to all of the above; nothing of it reaches MALVEX or ISHA.
{
  assert.match(side, /const system = \(\) => \(config\.lite \? litePrompt\(\) : stablePrompt\(\)\) \+ standing\(\);/, 'the full agent and Lite end with the instructions');
  assert.match(side, /chatSystem\(\{ name: lookName\(\)[^\n]*\}\) \+ standing\(\);/, 'Conversation Mode too');
  assert.match(side, /const standing = \(\) => \(persona\(\) === 'clu' \? instructionsBlock\(/, 'only for CLU');
  const chatNow = side.slice(side.indexOf('function chatSystemNow('), side.indexOf('\n}\n', side.indexOf('function chatSystemNow(')));
  assert.match(chatNow, /\? companionSystem\(companion, \{[^\n]*\}\)\n/, 'a companion\'s system prompt gets no standing instructions');
  assert.match(side, /const facts = companion \? \[\] : pickFacts\(words, 8\);/, 'a companion gets none of CLU\'s memories');
  assert.match(side, /listFacts\(\)\.filter\(\(f\) => !isInstruction\(f\)\)\.map\(\(f\) => f\.text\)\.slice\(-30\)/, 'what CLU tells ISHA leaves instructions out');
  assert.ok(!/memoryPrompt\(userName\), text: memoryInput\(\{ facts: listFacts\(\)/.test(side) && /const facts = factsForPass\(turns\);/.test(side), 'the memory pass is bounded');
  assert.ok(!/const facts = listFacts\(\);/.test(side), 'no pass is shown every memory');
  // The memory pass updating a memory keeps what the user set on it (it used to delete and re-add it, bare).
  const learn = side.slice(side.indexOf('async function learnFacts('), side.indexOf('\n}\n', side.indexOf('async function learnFacts(')));
  assert.match(learn, /updateFact\(old\.id, \{ text:/); assert.match(learn, /!isInstruction\(old\)/);
  assert.ok(!/forgetFact/.test(learn), 'never deletes');
  // Found by the run against the real sidecar: the editor's Save sat in the setup guide's handler (never reached), and a
  // new instruction didn't reach a full agent made earlier.
  const guide = side.slice(side.indexOf('async function onGuide('), side.indexOf('\n}\n', side.indexOf('async function onGuide(')));
  assert.ok(!guide.includes("'panel_memory'"), 'the memory editor\'s Save isn\'t in the setup guide\'s handler');
  assert.match(side, /\} else if \(m\.type === 'panel_memory'\) \{/, 'it\'s in the main one');
  assert.match(side, /if \(agent && agentInstructions !== standing\(\)\) \{ agent = null;/, 'an agent made before an instruction changed is made again');
  assert.match(side, /function makeAgent\(cc\) \{\n  agentInstructions = standing\(\);/);
  ok('instructions end every CLU system prompt (full, Lite, Conversation Mode), never a companion\'s; passes bounded; the memory pass edits in place');
}
// 7. Sync: a memory with every field, as long as the editor allows, reaches another computer whole (encrypted file and
// back); an edit afterwards reaches it too. Its revisions stay on the computer they were made on.
{
  const Y = await import('../sync.mjs');
  const key = Buffer.alloc(32, 7), A = 'aaaaaaaaaaaa', B = 'bbbbbbbbbbbb', T = 1_800_000_000_000;
  const full = { id: 'f1a2b3', text: 'y'.repeat(3000), title: 'T'.repeat(200), category: 'experience', source: 'owner_supplied', certainty: 'confirmed', importance: 2, pinned: true,
    when: 'March 2018', people: Array.from({ length: 20 }, (_, i) => `Person ${i}`), places: ['Pune', 'Goa'], createdAt: T - 10, updatedAt: T - 5 };
  const pass = (local, state, from, dev, now) => Y.merge({ local, state, remotes: from ? [Y.cleanRemote(Y.unseal(key, Y.seal(key, from.out, from.dev), from.dev), now)] : [], device: dev, now });
  const a1 = pass({ commitments: [], facts: [full] }, undefined, null, A, T);
  const b1 = pass({ commitments: [], facts: [] }, undefined, { out: a1.out, dev: A }, B, T + 1);
  assert.equal(b1.facts.length, 1, 'arrived'); assert.deepEqual(b1.facts[0], full, 'every field, whole');
  const edited = { ...full, category: 'decision', pinned: false, text: 'z'.repeat(3500), updatedAt: T + 50 };
  const a2 = pass({ commitments: [], facts: [edited] }, a1.state, null, A, T + 100);
  const b2 = pass({ commitments: [], facts: b1.facts }, b1.state, { out: a2.out, dev: A }, B, T + 200);
  assert.deepEqual(b2.facts[0], edited, 'the edit arrived');
  const huge = { ...full, id: 'f9c9c9', text: 'q'.repeat(4001) };
  assert.equal(Y.cleanRemote({ version: 1, device: A, items: { 'f:f9c9c9': { v: huge, at: T } } }, T + 1).items['f:f9c9c9'], undefined, 'longer than the editor allows: refused, as before');
  ok('sync: a full 3,000-character memory arrives whole; an edit to it arrives; revisions are never in the file');
}
console.log('memory (stage 1a) tests: passed');
