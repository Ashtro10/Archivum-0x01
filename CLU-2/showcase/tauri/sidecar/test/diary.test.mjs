// CLU stage 1c (port of the original CLU's diary, diary.mjs): only the original's exact phrases add to it, with no
// model call, and ordinary talk about diaries never does; entries by day and month; every-word search; edit (the date
// too); deleting erases; Keep as memory links the entry (kept once); never in any model request; CLU's only. Run: npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { clean, createDiary, dayOf, lastExchange, route, titleFor } from '../diary.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const side = readFileSync(fileURLToPath(new URL('../sidekick.mjs', import.meta.url)), 'utf8');

// 1. The phrases (IntentRouter.kt): exactly these, with politeness around them; nothing else.
{
  const yes = [
    ['Add to my diary: finished the thesis draft', 'finished the thesis draft'],
    ['add to my diary that we won the match.', 'we won the match'],
    ['Hey CLU, please write in my diary: lunch with Riya', 'lunch with Riya'],
    ['note down in my diary: the boiler was fixed', 'the boiler was fixed'],
    ['diary: rainy day', 'rainy day'], ['Dear diary, today was long', 'today was long'], ['Diary entry: met Sam', 'met Sam'],
    ['Make a diary entry: started guitar', 'started guitar'], ['Write a journal note that I slept well', 'I slept well'],
  ];
  for (const [t, text] of yes) assert.deepEqual(route(t), { text }, t);
  for (const t of ['Save this conversation to my diary', 'Can you save our chat to my diary please?', 'save that answer in diary', 'Put the exchange into my diary.'])
    assert.deepEqual(route(t), { conversation: true }, t);
  // Ordinary talk about a diary, or anything else, never adds to it.
  for (const t of ['What did I write in my diary?', 'I keep a diary', 'my diary: is private', 'Tell me about diary apps', 'add milk to my shopping list',
    'Do you keep a diary?', 'diary', 'Show me my diary', 'Search my diary for Riya', 'I wrote in my diary yesterday', 'Should I start a diary?', 'Remember that I keep a diary'])
    assert.equal(route(t), null, t);
  assert.equal(clean('Hey CLU, can you please add to my diary: x please.'), 'add to my diary: x', 'politeness taken off, up to three times');
  ok('the original\'s exact phrases (with politeness); ordinary talk about diaries never matches');
}

// 2. Entries (Diary.kt / DiaryTest): add, title, dates, edit, browse, search, delete.
{
  let file = null, t = new Date('2026-12-09T10:00:00').getTime();
  const D = createDiary({ read: () => file, write: (d) => { file = JSON.parse(JSON.stringify(d)); }, now: () => t });
  assert.equal(D.today(), '2026-12-09');
  const a = (await D.add('Finished the first draft of the thesis and sent it to Dr Rao for comments tonight')).entry;
  assert.equal(a.title, 'Finished the first draft of the thesis and', 'title: the first eight words');
  assert.equal(a.date, '2026-12-09'); assert.equal(a.source, 'manual');
  assert.equal(titleFor(''), 'Diary entry'); assert.equal(titleFor('x'.repeat(100)).length, 60);
  assert.equal((await D.save({ title: ' ', body: ' ' })).error, 'A diary entry needs a title or text.');
  assert.match((await D.save({ body: 'x', date: '2026-02-30' })).error, /real day/);
  assert.match((await D.save({ body: 'x', date: '9 Dec' })).error, /real day/);
  t += 1000;
  const b = (await D.add('Me: How was the demo?\nCLU: It went well.', { source: 'conversation', conversationId: 's1' })).entry;
  const c = (await D.save({ title: 'Lunch', body: 'Lunch with Riya in Pune', date: '2026-11-20' })).entry;
  // Edit, the date included; created time kept.
  t += 1000;
  const c2 = (await D.save({ id: c.id, title: 'Lunch with Riya', body: c.body, date: '2026-11-21' })).entry;
  assert.equal(c2.date, '2026-11-21'); assert.equal(c2.createdAt, c.createdAt); assert.equal(c2.title, 'Lunch with Riya');
  assert.equal((await D.save({ id: 'dnope', body: 'x' })).error, 'That diary entry is gone.');
  // Browse: newest first, by day or month; months with counts.
  assert.deepEqual(D.list().map((e) => e.id), [b.id, a.id, c.id], 'newest day first, newest first within a day');
  assert.deepEqual(D.list({ day: '2026-11-21' }).map((e) => e.id), [c.id]);
  assert.deepEqual(D.list({ month: '2026-12' }).map((e) => e.id), [b.id, a.id]);
  assert.deepEqual(D.months(), [{ month: '2026-12', count: 2 }, { month: '2026-11', count: 1 }]);
  // Search: every word, title or text, case and edge punctuation ignored.
  assert.deepEqual(D.search('riya PUNE').map((e) => e.id), [c.id]);
  assert.deepEqual(D.search('"thesis," draft?').map((e) => e.id), [a.id]);
  assert.deepEqual(D.search('thesis riya'), [], 'every word must match');
  assert.deepEqual(D.search('   '), []);
  // Keep as memory: linked, so it isn't kept twice.
  assert.equal(await D.linkMemory(a.id, 'f123'), true); assert.equal(D.get(a.id).memoryId, 'f123');
  // Delete: erased, text and all.
  assert.equal(await D.remove(b.id), true); assert.equal(D.get(b.id), null);
  assert.ok(!JSON.stringify(file).includes('How was the demo'), 'the text is gone from the file');
  assert.equal(await D.remove(b.id), false);
  assert.deepEqual(Object.keys(file), ['version', 'entries']); assert.equal(file.version, 1);
  assert.equal(dayOf(new Date('2026-01-05T23:30:00').getTime()), '2026-01-05', 'the local day');
  ok('add (title from the first eight words), dates checked, edit with the date, by day and month, every-word search, linked once kept, deleted means erased');
}

// 3. "Save this conversation to my diary": the last exchange, as "Me: … / CLU: …" (DiaryAddTool).
{
  assert.equal(lastExchange([{ role: 'user', text: 'Hi' }, { role: 'assistant', text: 'Hello' }, { role: 'user', text: 'How was the demo?' }, { role: 'assistant', text: 'It went well.' }]),
    'Me: How was the demo?\nCLU: It went well.');
  assert.equal(lastExchange([{ role: 'user', text: 'Q' }, { role: 'assistant', text: '' }, { role: 'toolResult', text: 'x' }, { role: 'assistant', text: 'A' }]), 'Me: Q\nCLU: A', 'tool steps and empty steps left out');
  assert.equal(lastExchange([]), null, 'nothing to save yet');
  ok('the last exchange, as "Me: … / CLU: …"; nothing yet: said so');
}

// 4. The sidecar: handled before any model, CLU's only; never in a request; kept as a memory through the editor.
{
  const p = side.slice(side.indexOf('async function prompt('), side.indexOf('const brainNote', side.indexOf('async function prompt(')));
  assert.match(p, /const d = turnWords && !news && !intro && !image \? diaryRoute\(turnWords\) : null; if \(d\) return diaryTurn\(d, text\);/, 'before the model is chosen or asked');
  const turn = side.slice(side.indexOf('async function diaryTurn('), side.indexOf('\n}\n', side.indexOf('async function diaryTurn(')));
  assert.ok(!/oneShot|agent\.prompt|chatTurn|readyAgent/.test(turn), 'no model call');
  assert.match(turn, /if \(persona\(\) !== 'clu' \|\| companionOn\(\)\) \{ say\(`\$\{lookName\(\)\} has no access to your diary/, 'a companion has no access');
  assert.match(turn, /const check = r\.entry \? diary\.get\(r\.entry\.id\) : null;/, 'read back before it says it\'s saved');
  // The diary is read only for the panel and these handlers: never in a prompt.
  const uses = [...side.matchAll(/\bdiary\.(\w+)\(/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(uses)].sort(), ['add', 'count', 'get', 'linkMemory', 'list', 'months', 'remove', 'save', 'search', 'today']);
  for (const fn of ['livePrompt', 'chatTurn', 'memoryPass', 'companionNotesPass', 'shareWithIsha', 'stablePrompt']) {
    const i = side.indexOf(`${fn} = (`) >= 0 ? side.indexOf(`${fn} = (`) : side.indexOf(`function ${fn}(`);
    if (i < 0) continue;
    assert.ok(!/\bdiary\.|diaryState\(/.test(side.slice(i, side.indexOf('\n}\n', i))), `${fn} doesn't read the diary`);
  }
  assert.match(side, /if \(fromDiary && await diary\.linkMemory\(fromDiary\.id, r\.fact\.id\)\)/, 'kept as a memory: linked');
  assert.match(side, /createFact\(fields, \{ source: fromDiary\?\.source === 'conversation' \? 'conversation' : 'owner_supplied' \}\)/, 'a conversation entry\'s memory says so');
  assert.match(side, /path\.join\(STORE_DIR, 'diary\.json'\)/);
  ok('handled before any model, read back, CLU\'s only; never in a request; Keep as memory links it');
}
console.log('diary (stage 1c) tests: passed');
