// CLU subsystem 6b (port of the original CLU's ProactivePlanner and memory.formation suggestions: proactive.mjs,
// suggestions.mjs): never in quiet hours or when off; at most N a day and H hours apart; the original's candidates in
// its order (battery, follow-up on a dated event, well-being, evening check-in) and its wording; each memory followed
// up once; CLU only, not while busy. Suggestions: "suggest" queues what the memory pass would save, nothing saved until
// kept; "off" keeps nothing; "auto" (the default) as before; the same text once. Run: npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULTS, createProactive, eventAt, settingsOf } from '../proactive.mjs';
import { createSuggestions, formationOf } from '../suggestions.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const side = readFileSync(fileURLToPath(new URL('../sidekick.mjs', import.meta.url)), 'utf8');
const H = 3_600_000;
const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime();
const make = () => { const store = { d: null }; return { store, p: createProactive({ read: () => store.d, write: (d) => { store.d = JSON.parse(JSON.stringify(d)); } }) }; };

// 1. The original's defaults; settings bounded.
assert.deepEqual({ ...DEFAULTS }, { on: true, maxPerDay: 2, gapHours: 4, battery: true, followUps: true, wellbeing: true, checkIns: true });
assert.deepEqual([settingsOf({ maxPerDay: 99 }).maxPerDay, settingsOf({ gapHours: 0 }).gapHours, settingsOf({ on: 'yes' }).on], [12, 1, true]);
ok('the original\'s defaults (on, 2 a day, 4 hours apart, every kind); limits bounded');

// 2. Candidates, in the original's order and words.
let { p } = make();
const exam = { id: 'f1', text: 'Has a chemistry exam', when: '8 December 2026', createdAt: at(1, 9) };
const flu = { id: 'f2', text: 'Has the flu', createdAt: at(9, 8) };
assert.equal(eventAt(exam), at(8, 12)); assert.equal(eventAt({ when: 'March 2015' }), null, 'only a single day');
const base = { settings: {}, quiet: false, facts: [exam, flu], lastUserAt: 0 };
assert.deepEqual(p.plan({ ...base, now: at(9, 10), battery: { percent: 12, charging: false } }), { kind: 'battery', text: 'Battery is at 12%. You may want to plug in.' });
({ p } = make());
assert.deepEqual(p.plan({ ...base, now: at(9, 10), battery: { percent: 12, charging: true }, address: 'boss' }), { kind: 'followup', ref: 'f1', text: 'boss, how did it go — Has a chemistry exam?' });
assert.equal(p.plan({ ...base, now: at(9, 15) }).kind, 'wellbeing', 'next, after the gap');
assert.equal(p.plan({ ...base, now: at(9, 20) }), null, 'two today: the cap');
const w = make(); assert.equal(w.p.plan({ ...base, facts: [flu], now: at(9, 10) }).text, 'You mentioned being flu recently. How are you feeling now?');
const c = make(); assert.deepEqual(c.p.plan({ ...base, facts: [], now: at(9, 19), lastUserAt: at(9, 12) }), { kind: 'checkin', text: 'How was your day?' });
assert.equal(make().p.plan({ ...base, facts: [], now: at(9, 19), lastUserAt: at(9, 17) }), null, 'talked in the last 4 hours: no check-in');
assert.equal(make().p.plan({ ...base, facts: [], now: at(9, 14), lastUserAt: 0 }), null, 'check-ins only 6 to 9 pm');
ok('battery ≤15% and not charging, follow-up (1 day after, once), well-being, evening check-in: the original\'s order and words');

// 3. Never twice for the same memory; never in quiet hours or when off; the gap.
({ p } = make());
assert.equal(p.plan({ ...base, facts: [exam], now: at(9, 10) }).kind, 'followup');
assert.equal(p.plan({ ...base, facts: [exam], now: at(9, 16) }), null, 'each memory followed up once');
assert.equal(make().p.plan({ ...base, quiet: true, now: at(9, 10) }), null, 'quiet hours');
assert.equal(make().p.plan({ ...base, settings: { on: false }, now: at(9, 10) }), null, 'off');
assert.equal(make().p.plan({ ...base, settings: { followUps: false, wellbeing: false }, now: at(9, 10) }), null, 'kinds switched off');
({ p } = make());
p.plan({ ...base, now: at(9, 10) });
assert.equal(p.plan({ ...base, now: at(9, 13) }), null, 'within 4 hours');
ok('once per memory; never in quiet hours, switched off, or within the gap');

// 4. In the sidecar: CLU only, not busy, quiet hours passed in, fixed text shown (no model call), muted speech kept.
const tick = side.slice(side.indexOf('async function proactiveTick'), side.indexOf('setInterval(() => { proactiveTick(); }'));
assert.match(tick, /if \(busy \|\| onboarding \|\| persona\(\) !== 'clu'\) return;/);
assert.match(tick, /quiet: inQuiet\(config\.quiet\)/);
assert.match(tick, /say\(m\.text,/);
assert(!/oneShot|agent\.prompt|enqueue\(/.test(tick), 'no model call');
assert.match(tick, /VOICE_ON\(\) && !quietMuted\(\)/);
ok('in the sidecar: CLU only, not while busy, quiet hours respected, the fixed text shown, no model call');

// 5. Suggestions.
const box = { d: null };
const sg = createSuggestions({ read: () => box.d, write: (d) => { box.d = JSON.parse(JSON.stringify(d)); }, now: () => 5 });
const a = sg.add({ text: '  Likes   tea ' }); assert.equal(a.text, 'Likes tea');
assert.equal(sg.add({ text: 'likes TEA' }).id, a.id, 'the same text once');
sg.add({ text: 'Moved to Pune', replaces: 'f9' });
assert.equal(sg.count(), 2);
assert.deepEqual(sg.take(a.id), { id: a.id, kind: 'memory', text: 'Likes tea', replaces: null, source: 'memory pass', at: 5 });
assert.equal(sg.take(a.id), null); assert.equal(sg.count(), 1);
assert.equal(sg.add({ text: '   ' }), null);
assert.deepEqual(['auto', 'suggest', 'off', 'nonsense', undefined].map(formationOf), ['auto', 'suggest', 'off', 'auto', 'auto']);
assert.match(side, /proactive: \{\}, formation: 'auto',/, 'auto by default: CLU saves as it did');
const learn = side.slice(side.indexOf('async function learnFacts'), side.indexOf('const added = [];', side.indexOf('async function learnFacts')));
assert.match(learn, /const mode = approved \? 'auto' : formationOf\(config\.formation\);/);
assert.match(learn, /if \(mode === 'off'\) \{[^\n]*return \[\]; \}/);
assert.match(learn, /if \(mode === 'suggest'\) \{\s*for \(const f of facts\) suggestions\.add\(\{ text: f\.text, replaces: f\.replaces \?\? null \}\);[^]*?return \[\];/);
assert.match(side, /suggest:yes:[^\n]*learnFacts\(\[\{ text: sg\.text, replaces: sg\.replaces \}\], \{ approved: true \}\)/);
ok('suggestions: one per text; kept → saved as the pass would; declined → gone; off keeps nothing; auto by default');

// 6. Their files are CLU's own.
const { checkWrite, BLOCK } = await import('../safety.mjs');
for (const f of ['suggestions.json', 'proactive.json']) assert.equal(checkWrite(`~/CLU 2/Data/${f}`, '/home/u').level, BLOCK, f);
ok('no tool can write the queue or the log');

console.log('proactive and suggestions (subsystem 6b) tests: passed');
