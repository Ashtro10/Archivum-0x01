// CLU stage 1b (port of the original CLU's working memory, working.mjs): temporary details found by the original's rules
// (its MemoryFormationTest examples), kept apart from memory, expiring after their lifetime, belonging to their
// conversation, at most five in CLU's request, never a companion's, and never a memory unless kept. Run: npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULT_HOURS, createWorkingNotes, findNotes, hoursOf, notesBlock, procedureIn } from '../working.mjs';
import { chatLive } from '../convo.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const side = readFileSync(fileURLToPath(new URL('../sidekick.mjs', import.meta.url)), 'utf8');

// 1. Found by the original's rules (MemoryFormationTest: its temporary examples and its "not a memory" list).
{
  assert.deepEqual(findNotes("I'm at the airport right now."), ["I'm at the airport right now"]);
  assert.deepEqual(findNotes('I have a dentist appointment tomorrow.'), ['I have a dentist appointment tomorrow']);
  assert.deepEqual(findNotes("I'm at the airport right now, my flight is later today."), ["I'm at the airport right now, my flight is later today"], 'one sentence, one note');
  for (const t of ["What is my sister's name?", "Maybe I prefer tea, I'm not sure.", "I'm going to buy a car.", "I'm tired.", 'I am a bit hungry.',
    'She prefers coffee.', "I always forget to drink water when I'm working", 'Do I live in Pune?', 'If I live in Pune I will need a bike.', 'Hello there, how are you?'])
    assert.deepEqual(findNotes(t), [], t);
  // Facts and preferences aren't working notes (they're the memory pass's, and later the suggestions').
  for (const t of ["My sister's name is Mira.", 'I prefer green tea in the evening.', 'I work at a robotics startup in Pune.']) assert.deepEqual(findNotes(t), [], t);
  // Questions and guesses with a time word: not notes.
  for (const t of ['Is it raining today?', 'Will I need a coat tomorrow?', 'I think I might be late today.', 'Maybe I will go out tonight.']) assert.deepEqual(findNotes(t), [], t);
  // Not first person: not theirs.
  assert.deepEqual(findNotes('The shop closes early today.'), []);
  // A step of a procedure they described is not a note.
  const proc = 'To deploy the website today, first run the tests, then build with make release, and finally rsync the dist folder.';
  assert.ok(procedureIn(proc)); assert.deepEqual(findNotes(proc), []);
  // Several in one message (at most four), each once.
  assert.deepEqual(findNotes("I'm in Pune today. My train leaves tonight. I'm in Pune today."), ["I'm in Pune today", 'My train leaves tonight']);
  assert.equal(findNotes(Array.from({ length: 8 }, (_, i) => `I'm busy today with job ${i}.`).join(' ')).length, 4);
  ok('found by the original\'s rules: its examples and non-examples; questions, guesses, others and procedure steps left out');
}

// 2. Kept apart, expiring, by conversation (MemoryM4SettingsTest#workingHours, workingNotesReachThePromptOnlyForTheirConversation).
{
  let file = null, t = 1_000_000_000;
  const hours = { v: DEFAULT_HOURS };
  const W = createWorkingNotes({ read: () => file, write: (d) => { file = JSON.parse(JSON.stringify(d)); }, now: () => t, hours: () => hours.v });
  assert.equal(DEFAULT_HOURS, 24, 'the original\'s default lifetime');
  const a = (await W.add("I'm at the airport right now", { conversationId: 's1' })).note;
  t += 1000;
  const b = (await W.add('Parked on level 3', { kind: 'task' })).note; // added by hand: no conversation
  t += 1000;
  await W.add('My train leaves tonight', { conversationId: 's2' });
  assert.equal(a.expiresAt - a.createdAt, 24 * 3_600_000);
  assert.deepEqual(W.list({ conversationId: 's1' }).map((n) => n.text), ['Parked on level 3', "I'm at the airport right now"], 'its own and hand-added, newest first');
  assert.ok(!W.list({ conversationId: 's2' }).some((n) => n.id === a.id), 'a note belongs to the conversation it came from');
  assert.equal(W.list().length, 3, 'the panel sees them all');
  assert.equal((await W.add('   ')).error, 'A note needs some text.');
  assert.match((await W.add('x', { kind: 'reminder' })).error, /Unknown kind/);
  assert.deepEqual(Object.keys(file), ['version', 'notes']); assert.equal(file.version, 1);
  // Lifetime: the setting (1 to 168 hours), else 24.
  hours.v = 2; const short = (await W.add('I have a call in a few minutes', { conversationId: 's1' })).note;
  assert.equal(short.expiresAt - short.createdAt, 2 * 3_600_000);
  for (const bad of [0, 169, 2.5, 'x', undefined]) assert.equal(hoursOf(bad), 24, String(bad));
  assert.equal(hoursOf(168), 168); assert.equal(hoursOf(1), 1);
  // Expired: gone as they're read, and counted for the log.
  t += 2 * 3_600_000 + 1;
  assert.ok(!W.list().some((n) => n.id === short.id), 'expired after its lifetime');
  assert.equal(W.list().length, 3); assert.equal(W.takeDropped(), 1);
  t += 24 * 3_600_000;
  assert.equal(W.count(), 0, 'all expired a day later'); assert.equal(file.notes.length, 0, 'and gone from the file');
  // Dismiss.
  const c = (await W.add('Parked on level 2')).note;
  assert.equal(await W.remove(c.id), true); assert.equal(await W.remove(c.id), false); assert.equal(W.count(), 0);
  void b;
  ok('kept apart; 24 h unless set (1–168); expire as read; by conversation, plus hand-added; dismissed on request');
}

// 3. In CLU's requests: at most five, the original's wording; the chat block carries them.
{
  const notes = Array.from({ length: 7 }, (_, i) => ({ text: `note ${i}` }));
  const block = notesBlock(notes);
  assert.equal(block, 'Recent notes (temporary, may be out of date):\n- note 0\n- note 1\n- note 2\n- note 3\n- note 4');
  assert.equal(notesBlock([]), '');
  assert.match(chatLive({ user: 'A', facts: ['f'], notes: block }), /<about-them>\nWhat you know about A:\n- f\nRecent notes \(temporary, may be out of date\):\n- note 0/);
  assert.equal(chatLive({ user: 'A' }), '', 'nothing: no block');
  ok('at most five in a request, newest first, with the original\'s wording');
}

// 4. The sidecar: notes only from what they say to CLU (never a companion), only when on; only CLU's request carries
// them; never a memory unless kept, and the kept note goes once the memory is saved.
{
  assert.match(side, /if \(turnWords && persona\(\) === 'clu' && !companionOn\(\) && config\.workingNotes !== false\) \{\n\s+const found = findNotes\(turnWords\);/);
  assert.match(side, /const notesNow = \(\) => \(persona\(\) === 'clu' && !companionOn\(\) \? notesBlock\(working\.list\(\{ conversationId: session\?\.id \?\? null \}\)\) : ''\);/);
  assert.match(side, /chatLive\(\{ user: userName, facts: facts\.map\(promptText\), commitments: commitmentsText\(\), notes: notesNow\(\) \}\)/);
  assert.match(side, /const about = companion \? '' : chatLive\(/, 'a companion\'s turn gets no block at all');
  assert.match(side, /You don't know anything lasting about \$\{userName\} yet\.`\}\$\{notesNow\(\) \?/, 'the full agent\'s memory section');
  assert.match(side, /if \(m\.op === 'add' && typeof m\.fromWorking === 'string' && await working\.remove\(m\.fromWorking\)\)/);
  assert.ok(!/working\.\w+\([^)]*\)[^\n]*addFact|addFact\([^)]*working/.test(side), 'a note never becomes a memory by itself');
  assert.match(side, /path\.join\(STORE_DIR, 'working\.json'\)/, 'in the data folder (writes blocked for tools there)');
  ok('only from what they say to CLU, only when on; only CLU\'s requests; kept only through the memory editor');
}
console.log('working notes (stage 1b) tests: passed');
