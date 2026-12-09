// CLU subsystem 6a (port of the original CLU's MemoryHealth and DatabaseBackup to CLU's JSON stores, health.mjs and
// backup.mjs): the check finds unreadable stores, set-aside damaged copies, duplicate ids, orphan revisions, diary links
// to forgotten memories, expired working notes, missing and orphan document copies, a changed activity record; only
// derived data and links are repairable. Backups are verified before they count, pruned per kind, never follow links
// out of the folder; a damaged one is refused; a restore is staged, applied at the next start, and backs up what was
// there first, so nothing is lost. Run: npm test
import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkHealth, healthLine } from '../health.mjs';
import { applyPendingRestore, createBackups, verifyBackup } from '../backup.mjs';
import { createToolRecord } from '../toolrecord.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const side = readFileSync(fileURLToPath(new URL('../sidekick.mjs', import.meta.url)), 'utf8');
const D = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-care-'));
const put = (f, d) => { fs.mkdirSync(path.dirname(path.join(D, f)), { recursive: true }); fs.writeFileSync(path.join(D, f), typeof d === 'string' ? d : JSON.stringify(d)); };
const NOW = 1_800_000_000_000;
const rec = createToolRecord({ paths: { stats: path.join(D, 'tool-stats.json'), record: path.join(D, 'activity-record.jsonl') }, read: () => ({}), write: (f, d) => fs.writeFileSync(f, JSON.stringify(d)) });

// 1. A healthy folder.
put('memory.json', { version: 1, facts: [{ id: 'f1', text: 'Likes tea' }, { id: 'f2', text: 'Met Riya in 2015' }], commitments: [{ id: 'c1', text: 'Dentist', status: 'open' }] });
put('memory-revisions.json', { version: 1, byId: { f1: [{ at: 1, text: 'Likes coffee' }] } });
put('diary.json', { version: 1, entries: [{ id: 'd1', title: 'A day', body: 'x', memoryId: 'f2' }] });
put('working.json', { version: 1, notes: [{ id: 'w1', text: 'At the airport', expiresAt: NOW + 1000 }] });
put('documents.json', { version: 1, documents: [{ id: 'doc1', stored: 'doc1.pdf' }], chunks: [] });
put('Documents/doc1.pdf', 'pdf');
rec.ran('read_file', { ok: true, text: 'Read a.md' }); rec.flush();
let r = checkHealth(D, { now: NOW, recordCheck: () => rec.verify() });
assert.deepEqual([r.ok, r.issues, r.counts], [true, [], { memories: 2, commitments: 1, diary: 1, documents: 1, working: 1 }]);
assert.match(healthLine(r), /^All good: 2 memories, 1 diary entries, 1 documents checked\.$/);
ok('a healthy folder: no issues, with what was checked');

// 2. Every kind of issue, and which are repairable (derived data and links only).
put('memory.json', { version: 1, facts: [{ id: 'f1', text: 'Likes tea' }, { id: 'f1', text: 'dup' }, { id: 'f3', text: '' }], commitments: [] });
put('memory-revisions.json', { version: 1, byId: { f1: [], gone1: [], gone2: [] } });
put('diary.json', { version: 1, entries: [{ id: 'd1', memoryId: 'f2' }, { id: 'd2', memoryId: 'f1' }] });
put('working.json', { version: 1, notes: [{ id: 'w1', expiresAt: NOW - 1 }, { id: 'w2', expiresAt: NOW + 1 }] });
put('documents.json', { version: 1, documents: [{ id: 'doc1', stored: 'doc1.pdf' }, { id: 'doc2', stored: 'doc2.txt' }], chunks: [] });
put('Documents/stray.bin', 'x');
put('people.json', '{ broken');
put('diary.json.corrupt-123', 'old');
fs.appendFileSync(path.join(D, 'activity-record.jsonl'), '{"seq":9}\n');
r = checkHealth(D, { now: NOW, recordCheck: () => rec.verify() });
const by = Object.fromEntries(r.issues.map((i) => [i.code, [i.count, i.repairable, i.ids]]));
assert.deepEqual(by, {
  unreadable: [1, false, ['people.json']], set_aside: [1, false, ['diary.json.corrupt-123']], duplicate_ids: [1, false, ['f1']], empty_memories: [1, false, ['f3']],
  orphan_revisions: [2, true, ['gone1', 'gone2']], dangling_links: [1, true, ['d1']], expired: [1, true, ['w1']],
  missing_documents: [1, false, ['doc2']], orphan_files: [1, true, ['stray.bin']], record_changed: [1, false, undefined],
});
assert.equal(r.ok, false, 'records at risk: not ok');
ok('finds unreadable and set-aside stores, duplicate ids, empty memories, orphan revisions, dangling diary links, expired notes, missing and stray document copies, a changed record');

// 3. The sidecar repairs only the repairable ones, through the live stores, then checks again.
const repair = side.slice(side.indexOf('async function runHealth'), side.indexOf('// Once a day:'));
for (const code of ['orphan_revisions', 'dangling_links', 'expired', 'orphan_files']) assert(repair.includes(`'${code}'`), code);
assert.match(repair, /r\.issues\.filter\(\(x\) => x\.repairable\)/);
assert.match(repair, /dropRevisions\(i\.ids\)/); assert.match(repair, /diary\.linkMemory\(id, null\)/);
assert.match(repair, /fs\.rename\(path\.join\(STORE_DIR, 'Documents', f\), path\.join\(to, f\)\)/, 'stray copies are moved aside, not deleted');
const { dropRevisions } = await import('../store.mjs');
assert.equal(typeof dropRevisions, 'function');
ok('repair: only derived data and links, through the live stores; stray document copies moved aside, never deleted');

// 4. Backups: verified, then renamed; pruned per kind; a damaged store isn't backed up as if good.
fs.rmSync(D, { recursive: true, force: true });
put('memory.json', { version: 1, facts: [{ id: 'f1', text: 'Likes tea' }], commitments: [] });
put('diary.json', { version: 1, entries: [{ id: 'd1', title: 't', body: 'b' }] });
put('sessions/20261209-010101-abcdef.json', { messages: [] });
put('Documents/doc1.pdf', 'pdf');
put('logs/2026-12-09.log', 'log'); put('Gesture/hand_landmarker.task', 'big'); put('memory.json.bak', '{}');
put('Companions/isha/t1.json', { lines: [] });
const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-outside-')); fs.writeFileSync(path.join(outside, 'secret.txt'), 'nope');
fs.symlinkSync(outside, path.join(D, 'linked'));
let t = NOW;
const B = createBackups({ dataDir: () => D, now: () => t });
const b1 = B.create('manual');
const inB = (n) => fs.existsSync(path.join(B.root(), b1.name, n));
assert.deepEqual(['memory.json', 'diary.json', 'sessions/20261209-010101-abcdef.json', 'Documents/doc1.pdf', 'Companions/isha/t1.json'].map(inB), [true, true, true, true, true]);
assert.deepEqual(['logs', 'Gesture', 'memory.json.bak', 'linked', 'Backups'].map(inB), [false, false, false, false, false], 'no logs, pack, leftovers, links out, or backups of backups');
assert.equal(b1.memories, 1); assert.match(b1.name, /^clu-\d{8}-\d{6}-manual$/);
for (let i = 0; i < 9; i++) { t += 86_400_001; B.create('auto'); }
assert.equal(B.list().filter((b) => b.label === 'auto').length, 7, 'the newest 7 automatic ones');
assert.equal(B.list().filter((b) => b.label === 'manual').length, 1, 'yours kept apart');
assert.equal(B.daily(), null, 'not twice in a day'); t += 86_400_001; assert.ok(B.daily());
put('people.json', '{ broken');
assert.throws(() => B.create('manual'), /didn't pass its check: people\.json doesn't parse/);
assert.equal(fs.readdirSync(B.root()).filter((n) => n.endsWith('.part')).length, 0, 'nothing half-made left');
fs.rmSync(path.join(D, 'people.json'));
ok('backups: what CLU holds (not logs, the pack, leftovers or links out); verified first; newest 7 a kind; a damaged store refused');

// 5. Restore: staged, applied at the next start, what was there backed up first; a damaged backup refused.
put('memory.json', { version: 1, facts: [{ id: 'f9', text: 'Something new since' }], commitments: [] });
put('working.json', { version: 1, notes: [] });
B.stage(b1.name);
assert.equal(B.pending(), b1.name);
assert.match(side, /restoreResult = applyPendingRestore\(STORE_DIR\);[^]*?let config = \{ \.\.\.DEFAULTS \};/, 'applied before settings and stores are read');
const res = applyPendingRestore(D, { now: () => t + 5000 });
assert.equal(res.restored, true);
assert.deepEqual(JSON.parse(readFileSync(path.join(D, 'memory.json'), 'utf8')).facts.map((f) => f.id), ['f1'], 'the backup\'s memories');
assert.equal(fs.existsSync(path.join(D, 'working.json')), false, 'files added since are gone from the live folder…');
const aside = path.join(B.root(), res.aside);
assert.deepEqual(JSON.parse(readFileSync(path.join(aside, 'memory.json'), 'utf8')).facts.map((f) => f.id), ['f9'], '…but kept in the before-restore backup');
assert(fs.existsSync(path.join(aside, 'working.json')));
assert.equal(B.pending(), null, 'once');
assert.equal(applyPendingRestore(D), null);
assert(fs.existsSync(path.join(D, 'logs/2026-12-09.log')) && fs.existsSync(path.join(D, 'Gesture/hand_landmarker.task')), 'logs and the pack untouched');
fs.writeFileSync(path.join(B.root(), b1.name, 'diary.json'), '{ damaged');
assert.throws(() => B.stage(b1.name), /doesn't check out/);
assert.equal(verifyBackup(path.join(B.root(), b1.name)).ok, false);
assert.throws(() => B.stage('../../etc'), /No such backup/);
ok('restore: staged, applied at the next start before anything is read, the current data backed up first; damaged or unknown backups refused');

// 6. A backup with a changed activity record doesn't verify.
const R = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-rec-'));
const r2 = createToolRecord({ paths: { stats: path.join(R, 's.json'), record: path.join(R, 'activity-record.jsonl') }, read: () => ({}), write: () => {} });
r2.ran('a', { ok: true }); r2.ran('b', { ok: true });
assert.equal(verifyBackup(R).ok, true);
fs.writeFileSync(path.join(R, 'activity-record.jsonl'), readFileSync(path.join(R, 'activity-record.jsonl'), 'utf8').replace('"a"', '"z"'));
assert.match(verifyBackup(R).problem, /activity record #1 doesn't check out/);
ok('a backup whose activity record was changed doesn\'t verify');

// 7. Backups live in CLU's data folder, which no tool can write.
const { checkWrite, BLOCK } = await import('../safety.mjs');
assert.equal(checkWrite('~/CLU 2/Data/Backups/clu-20261209-010101-auto/memory.json', '/home/u').level, BLOCK);
assert.equal(checkWrite('~/CLU 2/Data/Backups/restore-pending.json', '/home/u').level, BLOCK);
ok('no tool can write a backup or stage a restore');

for (const d of [D, outside, R]) fs.rmSync(d, { recursive: true, force: true });
console.log('health and backups (subsystem 6a) tests: passed');
