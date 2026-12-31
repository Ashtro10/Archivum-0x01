// CLU: deterministic actions (actions.mjs): only exact, unambiguous requests to open a known site, a web address or a
// known app skip the model; anything else goes to it. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { actionAsked } from '../actions.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const yes = [
  ['Open YouTube', 'site', 'https://www.youtube.com', 'YouTube'], ['open youtube please', 'site', 'https://www.youtube.com', 'YouTube'],
  ['CLU, can you open YouTube?', 'site', 'https://www.youtube.com', 'YouTube'], ['Could you open Gmail for me', 'site', 'https://mail.google.com', 'Gmail'],
  ['go to github', 'site', 'https://github.com', 'GitHub'], ['take me to wikipedia.', 'site', 'https://www.wikipedia.org', 'Wikipedia'],
  ['open bbc.co.uk/news', 'url', 'https://bbc.co.uk/news', 'bbc.co.uk'], ['go to https://example.com', 'url', 'https://example.com', 'example.com'],
  ['Open Notepad', 'app', 'notepad', 'Notepad'], ['launch calculator', 'app', 'calc', 'Calculator'], ['open the calculator app', 'app', 'calc', 'Calculator'],
  ['please open VS Code', 'app', 'code', 'VS Code'], ['start Spotify', 'app', 'spotify', 'Spotify'], ['Open the YouTube website', 'site', 'https://www.youtube.com', 'YouTube'],
];
for (const [q, kind, target, label] of yes) assert.deepEqual(actionAsked(q), { kind, target, label }, q);
ok(`${yes.length} exact requests (sites, web addresses, apps, with politeness) are deterministic`);
const no = [
  'open the file I was working on', 'open my documents folder', 'open a new tab', 'can you open up about your feelings', 'open it again',
  'open YouTube and search for cats', 'what is YouTube?', 'I want to open a bakery', 'open this', 'go to sleep', 'start the timer for 5 minutes',
  'open the door', 'open command prompt', 'open powershell', 'run regedit', 'open task manager', 'open settings', 'go to notepad',
  'search YouTube for the moon landing', 'open youtube.com and play music', '',
];
for (const q of no) assert.equal(actionAsked(q), null, q);
ok(`${no.length} other requests go to the model (more than opening, ambiguous, unknown names, or programs that change the system: command prompt, PowerShell, Task Manager, Settings)`);
const side = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
// actionTurn alone: from its start to the next top-level function (other fast paths follow it).
const at = side.indexOf('async function actionTurn('), next = side.slice(at + 1).search(/\n(?:async )?function |\n\/\/ CLU: (?:task lists|the visual fast path)/);
const fn = side.slice(at, at + 1 + next);
assert.match(fn, /tools\.find\(\(x\) => x\.name === 'open'\)/, 'the real open tool'); assert.match(fn, /toolRecord\.isOn\('open'\)/, 'its switch');
assert.match(fn, /toolRecord\.ran\('open'/, 'recorded'); assert.doesNotMatch(fn, /oneShot|streamFn|agent\.prompt|runAgent/, 'no model call');
assert.match(side, /!companionOn\(\) && persona\(\) === 'clu' \? actionAsked\(turnWords\)/, 'CLU only, never a companion');
ok('carried out with the real open tool (its checks, its switch, the record), no model call, CLU only');
console.log('actions tests: passed');
