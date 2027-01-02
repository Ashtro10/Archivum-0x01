// CLU's AI family (family.mjs): identity, body, memory, a task queue through CLU's agent manager, handoffs between
// members, pause/retire, and persistence across a restart. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createFamily, familyAssignAsked, familyCreateAsked, familyListAsked, normaliseBody } from '../family.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-family-'));
let clock = 1_800_000_000_000;
const started = [];
const start = async (o) => { if (o.title.includes('BUSY')) throw new Error('3 agents are already working, and 3 at once is the most'); const a = { id: `a${started.length + 1}`, ...o }; started.push(a); return a; };
const fam = createFamily({ dir, now: () => clock, start, reserved: ['clu', 'malvex', 'isha', 'scout', 'builder', 'writer', 'reviewer', 'tidier'] });

// Identity
const w = fam.create({ name: 'Warden', purpose: 'watch the research sources I choose', personality: 'terse, watchful', rules: ['Never delete anything'], kind: 'researcher', body: { style: 'dither', shape: 'head', palette: ['#ffffff', '#ff3344'] } });
assert.equal(w.id, 'warden'); assert.equal(w.state, 'active'); assert.equal(w.version, 1);
assert.deepEqual([w.body.style, w.body.shape, w.body.palette], ['dither', 'head', ['#ffffff', '#ff3344']]);
assert.throws(() => fam.create({ name: 'warden' }), /already a family member called Warden/);
assert.throws(() => fam.create({ name: 'Scout' }), /already one of CLU's own/);
assert.throws(() => fam.create({ name: '' }), /needs a name/);
assert.ok(fs.existsSync(path.join(dir, 'warden', 'memory.md')) && fs.statSync(path.join(dir, 'warden', 'body')).isDirectory());
assert.deepEqual(normaliseBody({ style: 'nope', palette: ['red'] }).style, 'mono', 'an unknown style falls back to the neon-blue default');
assert.deepEqual([normaliseBody({}).shape, normaliseBody({}).palette], ['hooded', ['#5fe8ff', '#0096ff']], 'the default body: a hooded figure in neon blue');
ok('a member: unique name (not CLU, MALVEX, ISHA or a specialist), identity, a body (style, shape, palette), its own folder');

// Role text and agent spec
const sub = fam.asSubagent('Warden');
assert.equal(sub.type, 'researcher'); assert.match(sub.role, /^You are Warden, a member of CLU's AI family/); assert.match(sub.role, /Never delete anything/);

// Tasks, memory, handoff
const e = fam.create({ name: 'Echo', purpose: 'write up findings', kind: 'maker' });
const r1 = fam.assign('warden', { brief: 'Check the three sources for changes', then: 'echo' });
assert.equal(r1.task.status, 'queued');
await new Promise((r) => setTimeout(r, 10));
assert.equal(started.length, 1); assert.equal(started[0].subagent, 'warden'); assert.equal(started[0].type, 'researcher');
assert.equal(fam.get('warden').running.agentId, 'a1');
assert.equal(fam.assign('warden', { brief: 'Check the three sources for changes' }).duplicate, true, 'the same brief is not queued twice');
clock += 60_000;
fam.agentEnded({ id: 'a1', dir: '/x/agent', result: { outcome: 'Two sources changed', report: 'NASA page updated on 1 Jan', files: [{ rel: 'files/changes.md' }] } }, true);
await new Promise((r) => setTimeout(r, 10));
assert.equal(fam.get('warden').queue[0].status, 'done');
assert.match(fam.readMemory('warden'), /Check the three sources for changes · done: Two sources changed/);
assert.equal(started.length, 2, 'the handoff started Echo'); assert.equal(started[1].subagent, 'echo');
assert.match(started[1].brief, /Warden finished a task and handed you the result[\s\S]*Two sources changed[\s\S]*files\/changes\.md/);
assert.match(fam.asSubagent('warden').role, /What you remember from earlier tasks[\s\S]*Two sources changed/, 'its memory goes into its next brief');
ok("tasks run as the member through the agent manager; the result goes into its memory and, with then, to the next member");

// No room: stays queued; pause; retire
const busy = fam.assign('echo', { brief: 'BUSY task', title: 'BUSY' });
assert.equal(fam.get('echo').queue.find((t) => t.title === 'BUSY').status, 'queued', 'no room now: still queued');
fam.pause('warden');
assert.equal(fam.asSubagent('warden'), null, 'a paused member takes no work');
fam.assign('warden', { brief: 'Later task' });
await new Promise((r) => setTimeout(r, 10));
assert.equal(started.length, 2, 'not started while paused');
fam.resume('warden'); await new Promise((r) => setTimeout(r, 10));
assert.equal(started.length, 3, 'resumed: its queue runs');
fam.retire('echo'); assert.equal(fam.list().some((m) => m.id === 'echo'), false); assert.equal(fam.list({ all: true }).find((m) => m.id === 'echo').state, 'retired');
assert.throws(() => fam.assign('echo', { brief: 'x y z' }), /retired/);
ok('no room: queued until an agent ends; paused: no new work until resumed; retired: kept, not deleted, takes no tasks');

// Update and versions
const u = fam.update('warden', { personality: 'calm', body: { style: 'ascii' } });
assert.equal(u.personality, 'calm'); assert.equal(u.body.style, 'ascii'); assert.equal(u.body.shape, 'head', 'the rest of the body kept');
assert.ok(u.history.at(-1).what.includes('personality, body') && u.version > 3);
// Reference image
const img = path.join(dir, 'ref.png'); fs.writeFileSync(img, Buffer.from('89504e470d0a1a0a', 'hex'));
fam.setReference('warden', img);
assert.ok(fs.existsSync(fam.referencePath('warden')));
assert.throws(() => fam.setReference('warden', path.join(dir, 'members.json')), /PNG, JPEG/);
ok('changes are versioned in its history; a reference image is copied into its body folder');

// Restart: a new instance on the same folder
const again = createFamily({ dir, now: () => clock, start: async () => ({ id: 'z' }) });
const w2 = again.get('Warden');
assert.equal(w2.personality, 'calm'); assert.equal(w2.body.reference, 'reference.png'); assert.equal(w2.version, u.version + 1);
assert.match(again.readMemory('warden'), /Two sources changed/);
assert.equal(again.list({ all: true }).length, 2);
fs.writeFileSync(path.join(dir, 'members.json'), '{broken');
assert.equal(createFamily({ dir }).get('warden').name, 'Warden', 'a damaged file: the .bak copy is read');
ok('after a restart: every member, its body, memory, queue and version as they were (a damaged file falls back to its backup)');

// What the user says
assert.deepEqual(familyCreateAsked('Create a new AI family member called Warden.'), { name: 'Warden', purpose: '' });
assert.deepEqual(familyCreateAsked('make a family member named Echo who writes up what Warden finds'), { name: 'Echo', purpose: 'writes up what Warden finds' });
assert.equal(familyCreateAsked('Create a family tree of the Tudors'), null);
assert.equal(familyCreateAsked('My family member called me'), null);
assert.deepEqual(familyAssignAsked('Ask Warden to check the NASA page', ['Warden']), { name: 'Warden', brief: 'check the NASA page' });
assert.deepEqual(familyAssignAsked('Warden, look at the logs', ['Warden']), { name: 'Warden', brief: 'look at the logs' });
assert.equal(familyAssignAsked('The warden of the prison', ['Warden']), null);
assert.ok(familyListAsked('Who is in my family?') && familyListAsked('show the AI family') && !familyListAsked('show me family photos'));
ok('create, assign and list, in the user\'s words, without a model call (and not on ordinary sentences)');

{
  // Boundaries, responsibilities, reliability; a team step run as a member.
  const { kindFromPurpose, toolsOffFor } = await import('../family.mjs');
  assert.equal(kindFromPurpose('organise research evidence'), 'maker'); assert.equal(kindFromPurpose('tidy my downloads folder'), 'organizer'); assert.equal(kindFromPurpose('build small tools'), 'maker'); assert.equal(kindFromPurpose('watch the news'), 'researcher');
  assert.deepEqual(toolsOffFor({ network: false, files: 'read', commands: false }).sort(), ['delete_file', 'edit_file', 'move_file', 'open', 'run_command', 'web_fetch', 'web_search', 'write_file']);
  const g = again.create({ name: 'Gate', purpose: 'keep the archive in order', responsibilities: ['File every report'], permissions: { network: false, files: 'read' } });
  assert.equal(g.kind, 'organizer');
  const sg = again.asSubagent('Gate');
  assert.ok(sg.toolsOff.includes('web_search') && sg.toolsOff.includes('write_file') && sg.toolsOff.includes('run_command'), 'its limits are tools turned off for its agents');
  assert.match(sg.role, /Your responsibilities:\n- File every report[\s\S]*Your limits: no web access; you may read files but not change them; no commands/);
  again.agentEnded({ id: 'team1', sub: 'gate', title: 'Archive: step 2', started: 1, ended: 61, result: { outcome: 'Filed 3 reports' } }, true);
  const g2 = again.get('Gate');
  assert.equal(g2.stats.done, 1); assert.equal(g2.stats.lastOutcome, 'Filed 3 reports'); assert.match(again.readMemory('gate'), /\(a team step\) · done: Filed 3 reports/);
  ok('boundaries (no web, read-only, no commands) become tools off for its agents; responsibilities in its brief; kind inferred; a team step goes into its record and memory');
}
fs.rmSync(dir, { recursive: true, force: true });
console.log('family tests: passed');
