// CLU subsystem 3 (port of the original CLU's Agents > Tools and Activity, toolrecord.mjs): usage per tool; the
// append-only, hash-chained activity record and its check (a changed, removed or reordered line is found); tool
// switches (never offered, never run, for CLU or agents; always-on tools can't be switched off; each change recorded);
// nothing but a tool name and describe()'s words is kept; Recent activity off stops tool runs being recorded. Run: npm test
import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALWAYS_ON, createToolRecord, GENESIS, hashOf } from '../toolrecord.mjs';
import { describe } from '../activity.mjs';
import { createToolSet } from '../tooldefer.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const src = (f) => readFileSync(fileURLToPath(new URL(`../${f}`, import.meta.url)), 'utf8');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-toolrec-'));
const files = new Map();
let clock = 1_700_000_000_000, keepOn = true;
const make = () => createToolRecord({
  paths: { stats: path.join(dir, 'tool-stats.json'), record: path.join(dir, 'activity-record.jsonl') },
  now: () => clock, keep: () => keepOn,
  read: (f) => files.get(f) ?? {}, write: (f, d) => files.set(f, JSON.parse(JSON.stringify(d))),
});

// 1. Usage per tool and the record.
let r = make();
r.ran('read_file', { ok: true, ms: 12, text: describe('read_file', { path: '/home/me/secret/plans.md' })[1] });
clock += 1000;
r.ran('run_command', { ok: false, ms: 900, text: describe('run_command', { command: 'cat ~/.ssh/id_rsa' })[1] });
clock += 1000;
r.ran('web_fetch', { ok: true, actor: 'agent:Scout', text: describe('web_fetch', { url: 'https://example.com/a?token=abc' })[1] });
r.flush();
assert.deepEqual({ ...r.stats('read_file'), lastAt: 0 }, { runs: 1, failed: 0, refused: 0, lastAt: 0, lastOk: true, lastMs: 12, lastText: 'Read plans.md', lastBy: 'clu' });
assert.equal(r.stats('run_command').failed, 1);
assert.equal(r.count(), 3);
assert.deepEqual(r.list().map((e) => [e.seq, e.kind, e.subject, e.actor]), [[3, 'tool.ok', 'web_fetch', 'agent:Scout'], [2, 'tool.failed', 'run_command', 'clu'], [1, 'tool.ok', 'read_file', 'clu']]);
ok('each run counted per tool and recorded, newest first, with who ran it');

// 2. Privacy: only the tool name and describe()'s words: no path, command, query string or secret.
const raw = readFileSync(path.join(dir, 'activity-record.jsonl'), 'utf8') + JSON.stringify([...files.values()]);
for (const bad of ['/home/me', 'secret/', 'id_rsa', '.ssh', 'token=abc', 'cat ']) assert(!raw.includes(bad), bad);
assert(raw.includes('Read plans.md') && raw.includes('Ran a command') && raw.includes('Read example.com'));
ok('the record and the usage file hold no path, command, query or secret: only a file, app or site name');

// 3. The chain: intact; a changed, removed or reordered line is found, at the right place.
assert.deepEqual(r.verify(), { ok: true, records: 3, firstBad: null, message: 'All 3 records are intact.' });
const rec = path.join(dir, 'activity-record.jsonl');
const good = readFileSync(rec, 'utf8');
const lines = good.trim().split('\n');
assert.equal(JSON.parse(lines[0]).prev, GENESIS);
assert.equal(JSON.parse(lines[1]).hash, hashOf(JSON.parse(lines[0]).hash, JSON.parse(lines[1])));
fs.writeFileSync(rec, good.replace('Ran a command', 'Did nothing'));
assert.deepEqual([make().verify().ok, make().verify().firstBad, make().verify().message], [false, 2, 'Record #2 was changed.']);
fs.writeFileSync(rec, `${[lines[0], lines[2]].join('\n')}\n`);
assert.deepEqual([make().verify().ok, make().verify().firstBad], [false, 2]);
fs.writeFileSync(rec, `${[lines[1], lines[0], lines[2]].join('\n')}\n`);
assert.equal(make().verify().firstBad, 1);
fs.writeFileSync(rec, `${lines[0]}\n{not json\n${lines[2]}\n`);
assert.match(make().verify().message, /damaged/);
fs.writeFileSync(rec, good);
// Recomputing a changed line's own hash doesn't hide it: the next line no longer follows it.
const forged = JSON.parse(lines[1]); forged.text = 'Did nothing'; forged.hash = hashOf(forged.prev, forged);
fs.writeFileSync(rec, `${[lines[0], JSON.stringify(forged), lines[2]].join('\n')}\n`);
assert.deepEqual([make().verify().ok, make().verify().firstBad], [false, 3]);
fs.writeFileSync(rec, good);
assert(make().verify().ok);
ok('the check finds a changed, removed, reordered, damaged or re-hashed line; the untouched record passes');

// 4. Appending after a restart continues the chain.
r = make(); clock += 1000;
r.ran('list_files', { ok: true, text: 'Looked in Documents' });
assert.deepEqual([r.verify().ok, r.verify().records, r.list({ limit: 1 })[0].seq], [true, 4, 4]);
ok('a new run after a restart continues the same chain');

// 5. Switches: off is kept, recorded by the owner, and always-on tools refuse.
assert.equal(r.isOn('run_command'), true);
assert.equal(r.set('run_command', false), true);
assert.equal(r.set('run_command', false), false); // no change, no record
assert.deepEqual([r.isOn('run_command'), r.off()], [false, ['run_command']]);
assert.deepEqual(r.list({ kind: 'switch' }).map((e) => [e.actor, e.subject, e.text]), [['owner', 'run_command', 'switched off']]);
assert.equal(make().isOn('run_command'), false, 'kept across a restart');
for (const n of ALWAYS_ON) assert.throws(() => r.set(n, false), /always on/);
r.ran('run_command', { refused: true });
assert.equal(r.stats('run_command').refused, 1);
assert.equal(r.list({ kind: 'failed' })[0].kind, 'tool.refused');
r.set('run_command', true);
assert.equal(make().isOn('run_command'), true);
assert(r.verify().ok);
ok('a switch is kept, recorded as the owner\'s, refusals counted; plan_steps and about_roamies stay on');

// 6. Recent activity off: tool runs aren't recorded (counts still are); switch changes still are.
keepOn = false; r = make(); const before = r.count();
r.ran('read_file', { ok: true, text: 'Read a.md' });
assert.equal(r.count(), before);
assert.equal(r.stats('read_file').runs, 2);
r.set('web_search', false); r.set('web_search', true);
assert.equal(r.count(), before + 2);
keepOn = true;
ok('with Recent activity off, no tool run is recorded; switch changes are');

// 7. Filters.
r = make();
assert(r.list({ actor: 'agents' }).every((e) => e.actor.startsWith('agent:')));
assert(r.list({ actor: 'clu' }).every((e) => e.actor === 'clu'));
assert.deepEqual(r.list({ q: 'example' }).map((e) => e.subject), ['web_fetch']);
ok('filters: kind, who, search');

// 8. A switched-off tool is never offered (tooldefer's hidden) and never run (the guard), for CLU and agents.
const offSet = new Set(['run_command', 'draw']);
const fake = ['read_file', 'run_command', 'draw', 'web_search'].map((name) => ({ name, description: name, parameters: {}, execute: async () => 'x' }));
const ts = createToolSet(fake, { hidden: (n) => offSet.has(n) });
for (const local of [false, true]) { ts.set({ words: 'draw me a chart and run a command', messages: [], local }); assert(!ts.tools.some((t) => offSet.has(t.name)), `local=${local}`); }
const side = src('sidekick.mjs');
assert.match(side, /if \(!toolRecord\.isOn\(t\.name\)\) \{[^\n]*throw new Error\(toolOffText\(t\.name\)\)/, 'the guard refuses a switched-off tool');
assert.match(side, /hidden: \(name, words = '', msgs = \[\]\) => [^\n]*\|\| !toolRecord\.isOn\(name\)/);
assert.match(side, /LITE_TOOLS\.has\(t\.name\) && toolRecord\.isOn\(t\.name\)/);
assert.match(side, /const toolsShown = \(\) => `[^`]*toolRecord\.off\(\)/, 'a switch change rebuilds the cached agent');
assert.match(src('agentrun.mjs'), /\.filter\(\(t\) => !off\.has\(t\.name\)\)/);
// The owner's turned-off tools reach every agent; a family member's own limits are added to them, never instead.
assert.match(src('agents.mjs'), /off: \[\.\.\.\(config\.toolsOff\?\.\(\) \?\? \[\]\), \.\.\.\(a\.toolsOff \?\? \[\]\)\]/);
ok('switched off: hidden from every tool list (full, local, lite), refused at run time, withheld from agents');

// 9. The record never reaches a prompt: only the panel and about_roamies (counts and names) read it.
for (const f of ['convo.mjs', 'lite.mjs', 'memorymodel.mjs']) assert(!/toolRecord|activity-record/.test(src(f)), f);
assert(!/toolRecord\.list\(/.test(side.slice(side.indexOf('function capabilityReport'), side.indexOf('function capabilityReport') + 1200)), 'the capability report holds no record lines');
ok('the activity record is never in a request; the capability report uses counts and tool names only');

// 10. The record and usage files are CLU's own: no tool can write them (safety.mjs Data rule).
const { checkWrite, BLOCK } = await import('../safety.mjs');
for (const f of ['tool-stats.json', 'activity-record.jsonl']) assert.equal(checkWrite(`~/CLU 2/Data/${f}`, '/home/u').level, BLOCK, f);
ok('a tool can\'t write the record or the usage file');

fs.rmSync(dir, { recursive: true, force: true });
console.log('toolrecord: all ok');
