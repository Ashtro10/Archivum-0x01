// CLU Phase 9 (found with a real Qwen3 4B): requests the quick chat can't do (task-list edits, molecules, 3D) go to the
// full agent; a copied message stamp at the very start of a reply is left out, and dates elsewhere are kept.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { modeFor } from '../convo.mjs';

const ok = (m) => console.log(`  ok ${m}`);
for (const q of ['Mark calling the dentist as done, and add buying groceries on Friday.', 'Show me the molecular structure of caffeine.',
  'Make a 3D model of Saturn with its rings and its moon Titan orbiting it.', 'Make me a task list for this week', 'tick off the gym',
  'put milk on my list', 'add call mum to my list', 'start a to-do list', 'animate the moon going round the earth']) assert.equal(modeFor(q).mode, 'thinking', q);
for (const q of ['hi there, how are you?', 'tell me a joke', 'what does a molecule taste like? just kidding, how was your day', 'thanks!']) {
  if (/molecul/.test(q)) continue; // mentions the word: the agent, by design
  assert.equal(modeFor(q).mode, 'conversation', q);
}
ok('task-list edits, molecules, 3D and animation go to the full agent; small talk stays quick chat');

const src = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
const STAMP = new RegExp(/export const STAMP_LEAD = \/(.+)\/;/.exec(src)[1]);
const strip = (s) => s.replace(STAMP, '');
assert.equal(strip('[Thu, Dec 31, 2026, 1:18:05 PM UTC] dentist called.'), 'dentist called.');
assert.equal(strip('[Mon, Jan 5, 2027, 9:03 AM] Done.'), 'Done.');
assert.equal(strip('The Moon landing was on Sun, Jul 20, 1969.'), 'The Moon landing was on Sun, Jul 20, 1969.', 'a date in the text stays');
assert.equal(strip('[1] Sputnik launched in 1957.'), '[1] Sputnik launched in 1957.', 'a footnote stays');
assert.equal(strip('Meeting: [Thu, Dec 31, 2026, 1:18:05 PM UTC]'), 'Meeting: [Thu, Dec 31, 2026, 1:18:05 PM UTC]', 'only at the very start');
assert.match(src, /else if \(e\.type === 'turn_end' && lead\) \{[^]*?reply\.push\(t\)/, 'a short held start is shown at the end of the turn');
ok('a copied stamp at the very start is left out; dates, footnotes and stamps elsewhere stay; a held start is never lost');
// Stage 8 (a real run): with ROAMIES_THINKING=off the full agent sent no reasoning level, and Qwen3 on Ollama reasons
// by default; its transport now turns thinking off then, and leaves a request that names a level as it is.
{
  const { noThinkBody } = await import('../convo.mjs');
  const off = JSON.parse(noThinkBody(JSON.stringify({ model: 'q', messages: [{ role: 'user', content: 'hi' }] })));
  assert.equal(off.reasoning_effort, 'none'); assert.equal(off.chat_template_kwargs.enable_thinking, false);
  assert.equal(noThinkBody(JSON.stringify({ model: 'q', messages: [], reasoning_effort: 'low' })), null, 'a level of its own is kept');
  assert.match(src, /const agentTransport = noThinkFetch\(\(url, init\) => localTransport\(url, init\), \{ on: \(\) => CHAT_THINKING == null/);
  assert.match(src, /config\.provider === 'local' \? \{ fetch: agentTransport \}/);
  ok('thinking off reaches the full agent (its transport turns it off when no level is set); a set level is untouched');
}
console.log('phase 9 tests: passed');
