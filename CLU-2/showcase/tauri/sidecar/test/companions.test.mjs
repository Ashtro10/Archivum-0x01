// CLU 2: the three characters (companions.mjs). CLU, MALVEX and ISHA; old looks map onto them; MALVEX and ISHA only
// talk, and that is enforced where tools run (sidekick.mjs), not only by their prompt; their memory is their own; what
// CLU tells ISHA is a short, filtered note, the only thing of CLU's memory she gets; private talks only while the user
// is away, not too often. Run: npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PERSONAS, PERSONA_IDS, companionSystem, createCompanionStore, expressionAsked, isCompanion, parseShare, personaOf, privateChatDue, privateLinePrompt, sharePrompt } from '../companions.mjs';
import { HANDOFF } from '../convo.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const side = readFileSync(fileURLToPath(new URL('../sidekick.mjs', import.meta.url)), 'utf8');

// 1. Who's who, and the looks from before.
{
  assert.deepEqual(PERSONA_IDS, ['clu', 'malvex', 'isha']);
  assert.equal(PERSONAS.clu.chatOnly, false); assert.equal(PERSONAS.malvex.chatOnly, true); assert.equal(PERSONAS.isha.chatOnly, true);
  for (const [old, now] of [['jarvis', 'clu'], ['ultren', 'malvex'], ['sarah', 'isha'], ['classic', 'clu'], ['anime', 'clu'], ['glayos', 'clu'], ['rita', 'clu'], ['adrian', 'clu'], [undefined, 'clu'], ['malvex', 'malvex']]) assert.equal(personaOf(old), now, `${old} → ${now}`);
  assert.ok(!isCompanion('clu') && isCompanion('malvex') && isCompanion('isha') && isCompanion('ultren'));
  ok('CLU, MALVEX, ISHA; saved looks from before map onto them (the rest to CLU)');
}

// 2. A companion's prompt: who it is, that it only talks, its own memory; no handoff to the full agent.
{
  const m = companionSystem('malvex', { user: 'Ashtro', version: '0.9.0', voice: false, notes: ['Calls my sarcasm a feature.'] });
  assert.match(m, /You are MALVEX/); assert.match(m, /You only talk\. You have no tools/); assert.match(m, /never claim to be human or conscious/);
  assert.match(m, /Calls my sarcasm a feature/); assert.ok(!m.includes(HANDOFF), 'no handoff marker: there is no full agent for it');
  assert.doesNotMatch(m, /What CLU has told you/, 'MALVEX gets nothing from CLU');
  const i = companionSystem('isha', { user: 'Ashtro', version: '0.9.0', voice: true, fromClu: ['Likes building things.'] });
  assert.match(i, /You are ISHA/); assert.match(i, /What CLU has told you about Ashtro[\s\S]*Likes building things/); assert.match(i, /out loud/);
  ok('companion prompts: chat only, their own notes, ISHA what CLU told her, MALVEX nothing of CLU\'s');
}

// 3. Their memory, apart from CLU's.
{
  let file = null; const writes = [];
  const store = createCompanionStore({ read: () => file, write: async (d) => { file = JSON.parse(JSON.stringify(d)); writes.push(1); }, now: () => 1000 });
  await store.addNotes('malvex', ['Hates small talk.']);
  await store.addShared(['Into music lately.', 'Building CLU 2.']);
  assert.deepEqual(store.notes('malvex'), ['Hates small talk.']); assert.deepEqual(store.notes('isha'), []);
  assert.deepEqual(store.fromClu('isha'), ['Into music lately.', 'Building CLU 2.']); assert.equal(store.sharedAt(), 1000);
  const id = file.isha.fromClu[0].id;
  assert.equal(await store.forget('isha', id), true); assert.deepEqual(store.fromClu('isha'), ['Building CLU 2.'], 'what CLU told her can be deleted');
  await store.addJournal('isha', [{ who: 'clu', text: 'Hi.' }, { who: 'isha', text: 'Hey.' }], 'Hi.');
  assert.equal(store.talkedAt(), 1000); assert.equal(store.lastPartner(), 'isha'); assert.deepEqual(store.journal('isha'), ['Hi.']);
  assert.deepEqual(Object.keys(store.snapshot()), ['malvex', 'isha']);
  assert.ok(!('clu' in file), 'nothing of CLU\'s in their file');
  ok('their own notes, what CLU told ISHA (deletable), their talks with CLU; nothing of CLU\'s memory in their file');
}

// 4. What CLU tells ISHA: careful, short, optional.
{
  const p = sharePrompt('Ashtro');
  for (const word of ['passwords', 'keys', 'addresses', 'health', 'money', 'other people', 'NOTHING']) assert.ok(p.includes(word), word);
  assert.deepEqual(parseShare('NOTHING'), []);
  assert.deepEqual(parseShare('- Into music.\n- Building CLU 2.\n* Tired this week.\n- a'), ['Into music.', 'Building CLU 2.', 'Tired this week.'], 'lines, without bullets or scraps');
  assert.ok(parseShare('- line one\n- line two\n- line three\n- line four\n- line five\n- line six\n- line seven').length === 5, 'at most five lines');
  assert.match(privateLinePrompt('clu', 'malvex', { user: 'Ashtro', fromClu: ['Likes music.'] }), /with MALVEX, nothing about Ashtro at all/);
  assert.doesNotMatch(privateLinePrompt('clu', 'malvex', { user: 'Ashtro', fromClu: ['Likes music.'] }), /Likes music/, 'MALVEX never hears what CLU told ISHA');
  assert.match(privateLinePrompt('clu', 'isha', { user: 'Ashtro', fromClu: ['Likes music.'] }), /Likes music/);
  ok('the note to ISHA leaves out secrets, health, money, addresses and others\' matters; MALVEX hears none of it');
}

// 5. Private talks: only after 20 minutes away, at most every 6 hours.
{
  const H = 3600_000;
  assert.equal(privateChatDue({ idleMs: 5 * 60_000, lastAt: 0, now: 10 * H }), false);
  assert.equal(privateChatDue({ idleMs: 25 * 60_000, lastAt: 9 * H, now: 10 * H }), false);
  assert.equal(privateChatDue({ idleMs: 25 * 60_000, lastAt: 3 * H, now: 10 * H }), true);
  ok('private talks: only when they\'ve been away 20 minutes, and not again for 6 hours');
}

// 6. The sidecar enforces it: every tool refuses while a companion talks; their turns take no tools, no research, no
// agents, no CLU memory; their conversations and memory pass are their own.
{
  const guard = side.slice(side.indexOf('const COMPANION_REFUSAL'), side.indexOf('const COMPANION_REFUSAL') + 800);
  assert.match(guard, /for \(const t of tools\) \{[\s\S]*t\.execute = function guarded[\s\S]*if \(companionOn\(\)\)[\s\S]*throw new Error\(COMPANION_REFUSAL\)/);
  assert.ok(side.indexOf('const COMPANION_REFUSAL') > side.indexOf('leanTools(tools);'), 'wrapped after every tool is in the list');
  assert.ok(side.indexOf('const COMPANION_REFUSAL') > side.lastIndexOf('tools.push('), 'no tool is added after the guard');
  assert.match(side, /const mode = companionOn\(\) \? \{ mode: 'companion', why: persona\(\) \}/);
  assert.match(side, /const stream = convo\?\.companion \? convo\.agent\.prompt\(convo\.content\)/, 'a companion never hands off to the full agent');
  assert.match(side, /turnWords && !companionOn\(\) \? checkPlan\(/, 'companions don\'t search');
  assert.match(side, /const agentish = !intro && !news && !companionOn\(\) && wantsAgent\(text\)/);
  assert.match(side, /const facts = companion \? \[\] : pickFacts\(words, 8\);/, 'none of CLU\'s memory in a companion\'s turn');
  assert.match(side, /tools: \[\], maxTurns: 1/, 'the conversation agent has no tools');
  assert.match(side, /if \(isCompanion\(s\.persona\)\) return companionNotesPass\(s, turns, why\);/, 'their memory pass goes to their own notes');
  assert.match(side, /persona: persona\(\) \};/, 'conversations are kept per character');
  assert.match(side, /loadLatestSession\(\{ persona: persona\(\) \}\)/);
  assert.match(side, /recentSessions\(\{ limit: 10, except: session\?\.id, persona: persona\(\) \}\)/, 'recall stays in the character\'s own conversations');
  assert.match(side, /busy: busy \|\| companionOn\(\)/, 'CLU\'s agents\' news waits for CLU');
  ok('enforced in the sidecar: tools refuse while a companion talks; no tools, research, agents or CLU memory in their turns');
}
// 7. CLU's face on request: the grin (the scare) when asked for, or an expression by name; nothing otherwise.
{
  for (const q of ['Smile for them', 'Scare them, CLU', 'be menacing', 'show them your teeth', 'Show me your grin', 'make a scary face']) assert.equal(expressionAsked(q), 'menace', q);
  for (const [q, e] of [['show me your angry face', 'angry'], ['look surprised', 'surprised'], ['be furious', 'furious'], ['make a sad face', 'sad_down'], ['do your sleepy look', 'sleepy']]) assert.equal(expressionAsked(q), e, q);
  for (const q of ['What is the weather?', 'I feel sad today', 'Write a happy birthday message', 'I smiled at that']) assert.equal(expressionAsked(q), null, q);
  assert.match(side, /const face = !companionOn\(\) && turnWords \? expressionAsked\(turnWords\) : null;/);
  assert.match(side, /!config\.cluGrinned\) \{ config\.cluGrinned = true; saveConfig\(\); setTimeout\(\(\) => ui\(\{ kind: 'expression', name: 'menace'/, 'the first time: once');
  ok('the grin when asked for (or the first time), an expression by name; not from ordinary words');
}
console.log('companions (CLU, MALVEX, ISHA) tests: passed');
