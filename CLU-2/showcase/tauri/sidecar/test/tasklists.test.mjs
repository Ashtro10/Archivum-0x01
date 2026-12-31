// CLU Stage 6 (tasklists.mjs): the brief's four tasks created, shown, edited and completed; every change saved in
// Data/tasklists.json and read back; all of it there again after a restart (a new store on the same file).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cardOf, createTaskLists, taskListTool } from '../tasklists.mjs';
import { createLists } from '../draw.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-tasks-')), file = path.join(dir, 'tasklists.json');
const onDisk = () => JSON.parse(fs.readFileSync(file, 'utf8'));
let shown = [];
const store = createTaskLists({ file });
const tool = taskListTool({ store, show: async (l) => { shown.push(cardOf(l)); return true; } });

let r = await tool.execute({ op: 'create', title: 'This week', items: ['Finish slides Thursday', 'Call dentist', 'Gym Monday', 'Gym Wednesday'] });
assert.match(r, /^Saved: created\. “This week” \(4 items\): 1\. Finish slides Thursday; 2\. Call dentist; 3\. Gym Monday; 4\. Gym Wednesday\. It is on screen\./);
assert.deepEqual(onDisk().lists[0].items.map((i) => i.text), ['Finish slides Thursday', 'Call dentist', 'Gym Monday', 'Gym Wednesday']);
assert.deepEqual(shown.at(-1), { kind: 'list', title: 'This week', items: ['Finish slides Thursday', 'Call dentist', 'Gym Monday', 'Gym Wednesday'], done: [false, false, false, false] });
ok('the four tasks are created, saved to the file, and shown as a card');

r = await tool.execute({ op: 'tick', item: 'call the dentist' });
assert.match(r, /ticked off “Call dentist”.*2\. Call dentist \[done\]/);
r = await tool.execute({ op: 'edit', title: 'this week', item: 'slides', text: 'Finish slides Friday' });
assert.match(r, /changed “Finish slides Thursday” to “Finish slides Friday”/);
r = await tool.execute({ op: 'add', text: ['Buy groceries Friday'] });
assert.match(r, /added “Buy groceries Friday”.*5 items/);
await assert.rejects(tool.execute({ op: 'tick', item: 'gym' }), /matches more than one item: 3\. Gym Monday; 4\. Gym Wednesday\. Say which by its number/);
r = await tool.execute({ op: 'tick', item: 4 }); assert.match(r, /ticked off “Gym Wednesday”/);
await assert.rejects(tool.execute({ op: 'tick', item: 'feed the cat' }), /Nothing on “This week” matches/);
await assert.rejects(tool.execute({ op: 'add', title: 'Shopping', text: 'milk' }), /There is no list called “Shopping”\. The lists: “This week”/);
assert.deepEqual(shown.at(-1).done, [false, true, false, true, false], 'the card follows each change');
ok('edit, complete and add by words or number; ambiguous and unknown items are refused with the choices, never guessed');

const disk = onDisk().lists[0];
assert.deepEqual(disk.items.map((i) => [i.text, i.done]), [['Finish slides Friday', false], ['Call dentist', true], ['Gym Monday', false], ['Gym Wednesday', true], ['Buy groceries Friday', false]]);
assert(fs.existsSync(`${file}.bak`), 'the previous version is kept');
ok('the file on disk holds every change (and a .bak of the one before)');

const again = createTaskLists({ file });
assert.deepEqual(again.find('This week').items.map((i) => [i.text, i.done]), disk.items.map((i) => [i.text, i.done]));
const tool2 = taskListTool({ store: again });
assert.match(await tool2.execute({ op: 'show' }), /“This week” \(5 items\): 1\. Finish slides Friday; 2\. Call dentist \[done\]/);
ok('after a restart (a new store on the same file) the list is all there');

// The card: a saved list drawn again shows its ticks; CLU's own change updates it without telling it as the user's.
const lists = createLists();
lists.set('p1', cardOf(again.find('This week')));
assert.deepEqual(lists.get('p1').done, [false, true, false, true, false]);
assert.equal(lists.byTitle('this week'), 'p1');
lists.replace('p1', ['A', 'B'], [true, false]);
assert.deepEqual(lists.get('p1'), { title: 'This week', items: ['A', 'B'], done: [true, false] });
assert.equal(lists.note(), null, "CLU's change isn't reported as the user's");
lists.change('p1', { op: 'tick', i: 1, done: true });
assert.match(lists.note(), /ticked off “B”/, "the user's tick still is");
ok("the card shows saved ticks, follows CLU's changes, and still reports the user's own");

fs.writeFileSync(file, '{broken');
const fresh = createTaskLists({ file, now: () => 7 });
assert.deepEqual(fresh.lists(), []);
assert(fs.existsSync(`${file}.corrupt-7`), 'a damaged file is kept aside, not overwritten');
ok('a damaged file is kept aside');
const side = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
assert.match(side, /saveCard\(l\?\.title, \{ op: m\.done === true \? 'tick' : 'untick'/); assert.match(side, /tools\.push\(taskListTool\(/);
ok("wired in: the tool, and the card's own ticks, adds and edits saved to the list");
fs.rmSync(dir, { recursive: true, force: true });
console.log('task lists tests: passed');
