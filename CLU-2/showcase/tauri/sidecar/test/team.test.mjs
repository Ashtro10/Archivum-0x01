// CLU Phase 7: teams of specialists (team.mjs) on the real agent manager (agents.mjs), with a fake process for each
// agent (no model): a step starts when the steps it needs are done and gets their reports and files; independent steps
// run at once; on a local model (one agent at a time) they queue and start in turn; the Reviewer checks the end; a
// failed step stops what needs it; and the family is on the crew with only the chat's model. Run: npm test
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkFinish, createAgents } from '../agents.mjs';
import { checkLink, checkOpen, checkRead, checkWrite } from '../safety.mjs';
import { SUBAGENTS, activeCrew, crewText } from '../subagents.mjs';
import { checkTeam, createTeams } from '../team.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const tick = () => new Promise((r) => setTimeout(r, 120));

// ---- the crew with only the chat's model ----
const crew = activeCrew({}, () => true, null, { chatModel: true });
assert.deepEqual(crew.map((s) => [s.id, s.via]), SUBAGENTS.map((s) => [s.id, 'chat']));
assert.deepEqual(activeCrew({}, () => true, null), [], 'before: nobody without a model of their own');
assert.deepEqual(activeCrew({ scout: 'openai:gpt-x' }, () => true, null, { chatModel: true }).map((s) => s.via), ['own', ...SUBAGENTS.slice(1).map(() => 'chat')], 'a picked model still wins');
assert.match(crewText(crew), /- scout: Web research\. \(on your own model\)/); assert.match(crewText(crew), /use send_team/);
ok('Scout, Builder, Writer, Reviewer and Tidier are on the crew with only the chat\'s model (before: none); a model picked for one still applies');

// ---- plans ----
assert.match(checkTeam([{ who: 'scout', task: 'x' }]).problems.join(' '), /at least 2 steps/);
assert.match(checkTeam([{ who: 'scout', task: 'x' }, { who: 'writer', task: 'y', after: [2] }]).problems.join(' '), /earlier steps/);
assert.match(checkTeam([{ who: 'boss', task: 'x' }, { who: 'writer', task: 'y' }]).problems.join(' '), /who must be one of/);
ok('a plan needs 2+ steps, real specialists, and can only wait on earlier steps (no cycles)');

function setup(provider) {
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'clu-team-')));
  const children = [], logs = [];
  const fork = (runner, args, opts) => {
    const c = new EventEmitter();
    Object.assign(c, { runner, opts, sent: [], connected: true, send(m) { c.sent.push(m); }, kill(sig) { if (sig === 'SIGTERM') setImmediate(() => c.emit('close', null, sig)); } });
    children.push(c); return c;
  };
  const roles = Object.fromEntries(SUBAGENTS.map((s) => [s.id, s]));
  const config = {
    model: async () => ({ provider, model: 'm1', route: 'api' }), creds: async () => ({ apiKey: 'k' }), allowActions: () => true,
    image: () => null, open: async () => {}, reveal: async () => {},
    subagent: (name) => { const s = roles[String(name).toLowerCase()]; return s ? { id: s.id, label: s.label, type: s.type, role: s.role, spec: null, slot: null } : null; },
  };
  const openRule = (p, h, o) => checkOpen(String(p).replace(home, '/Users/ashtro'), '/Users/ashtro', o);
  const agents = createAgents({ fork, ui: () => {}, config, root: path.join(home, 'CLU 2'), userName: 'Ashtro', runner: '/x/agentrun.mjs',
    safety: { checkRead, checkWrite, checkOpen: openRule, checkLink }, home, log: (k, d) => logs.push([k, d]) });
  const teams = createTeams({ agents, log: (k, d) => logs.push([k, d]) });
  const tool = (n) => teams.tools.find((t) => t.name === n);
  const brief = (c) => { const x = c.sent[0].content; return typeof x === 'string' ? x : x[0].text; };
  // A fake agent finishes: a report (answer) or a file it made.
  const finish = async (c, { report, file } = {}) => {
    const dir = c.sent[0].agent.dir;
    if (file) fs.writeFileSync(path.join(dir, 'files', file.name), file.text);
    const r = checkFinish({ outcome: (report ?? `Made ${file.name}.`).slice(0, 80), ...(report ? { report, place: 'https://example.org' } : {}), files: file ? [{ path: `files/${file.name}`, what: 'it' }] : [] }, { dir, returns: report ? 'answer' : 'files' });
    assert(r.result, JSON.stringify(r.error));
    c.emit('message', { t: 'finish', result: r.result }); c.emit('message', { t: 'end', ok: true }); c.emit('close', 0, null);
    for (let i = 0; i < 20; i++) await tick();
  };
  const fail = async (c) => { c.emit('message', { t: 'end', ok: false, error: 'It got stuck' }); c.emit('close', 1, null); for (let i = 0; i < 20; i++) await tick(); };
  return { home, children, logs, agents, teams, tool, brief, finish, fail };
}

// ---- research, then writing, then the Reviewer (a hosted model: up to 3 at once) ----
{
  const t = setup('anthropic');
  const out = await t.tool('send_team').execute({ title: 'Everest brief', review: true, steps: [
    { who: 'scout', task: 'Find Mount Everest\'s height and who measured it, with sources.' },
    { who: 'writer', task: 'Write a one-page brief on Everest\'s height from the research.', after: [1] },
  ] });
  assert.match(out, /Started team T\w+ "Everest brief": 3 steps; working now: Scout \(\w+\)/);
  assert.equal(t.children.length, 1, 'only the Scout starts: the Writer needs its results');
  assert.match(t.brief(t.children[0]), /^You are the Scout/m); assert.match(t.brief(t.children[0]), /step 1 of 3 of a team job: "Everest brief"/);
  await t.finish(t.children[0], { report: 'Everest is 8,848.86 m (Nepal and China, 2020 survey). Sources: https://en.wikipedia.org/wiki/Mount_Everest' });
  assert.equal(t.children.length, 2, 'the Writer starts by itself');
  const wb = t.brief(t.children[1]);
  assert.match(wb, /^You are the Writer/m); assert.match(wb, /## Step 1: Scout \(\w+\)\nEverest is 8,848\.86 m/); assert.match(wb, /don't redo their work/);
  await t.finish(t.children[1], { file: { name: 'everest-brief.md', text: '# Everest\n8,848.86 m' } });
  assert.equal(t.children.length, 3, 'then the Reviewer');
  const rb = t.brief(t.children[2]);
  assert.match(rb, /^You are the Reviewer/m); assert.match(rb, /## Step 1: Scout/); assert.match(rb, /## Step 2: Writer[^]*Files \(copied into your inputs\/ folder\): everest-brief\.md/);
  assert(fs.existsSync(path.join(t.children[2].sent[0].agent.dir, 'inputs', 'everest-brief.md')), 'the Writer\'s file is in the Reviewer\'s inputs');
  await t.finish(t.children[2], { report: 'Checked: the height and survey year match the source. Ready to hand over.' });
  const team = t.teams.list()[0];
  assert.equal(team.state, 'done'); assert.deepEqual(team.steps.map((s) => s.state), ['done', 'done', 'done']);
  assert.match(await t.tool('team_status').execute({}), /1\. Scout: done as \w+: Everest is 8,848\.86 m[^]*2\. Writer \(after 1\): done[^]*3\. Reviewer \(after 1, 2\): done/);
  ok('Scout researches, the Writer starts by itself with the Scout\'s report, the Reviewer gets both reports and the Writer\'s file: each a real agent with its role');
  fs.rmSync(t.home, { recursive: true, force: true });
}

// ---- independent steps at once; a failure stops what needs it ----
{
  const t = setup('anthropic');
  await t.tool('send_team').execute({ title: 'Two sites', steps: [
    { who: 'builder', task: 'Build page A.' }, { who: 'builder', task: 'Build page B.' }, { who: 'reviewer', task: 'Check both pages.', after: [1, 2] },
  ] });
  assert.equal(t.children.length, 2, 'the two Builders run at once');
  await t.fail(t.children[0]);
  await t.finish(t.children[1], { file: { name: 'b.html', text: '<p>B</p>' } });
  const team = t.teams.list()[0];
  assert.equal(t.children.length, 2, 'the Reviewer never starts'); assert.deepEqual(team.steps.map((s) => s.state), ['failed', 'done', 'skipped']);
  assert.equal(team.state, 'partly done'); assert.match(team.steps[2].reason, /a step it needed failed/);
  ok('steps that need nothing run at once; a failed step stops only what needs it (the team ends "partly done", said in its status)');
  fs.rmSync(t.home, { recursive: true, force: true });
}

// ---- on a local model: one agent at a time, the rest wait their turn ----
{
  const t = setup('local');
  await t.tool('send_team').execute({ title: 'Tidy and note', steps: [{ who: 'tidier', task: 'Sort the downloads.' }, { who: 'writer', task: 'Write a note of what moved.' }] });
  assert.equal(t.children.length, 1, 'one at a time on a local model');
  assert.deepEqual(t.teams.list()[0].steps.map((s) => s.state), ['working', 'queued']);
  await t.finish(t.children[0], { report: 'Moved 12 files into Documents/Invoices.' });
  assert.equal(t.children.length, 2, 'the queued step starts when the first ends');
  await t.finish(t.children[1], { file: { name: 'moves.md', text: '12 files moved' } });
  assert.equal(t.teams.list()[0].state, 'done');
  ok('on a local model (one agent at a time) the next step waits its turn and starts by itself');
  fs.rmSync(t.home, { recursive: true, force: true });
}
{
  // CLU: a team step can be an active AI family member (by id), and only then.
  const { checkTeam } = await import('../team.mjs');
  assert.ok(checkTeam([{ who: 'scout', task: 'find' }, { who: 'warden', task: 'organise', after: [1] }], { members: ['warden'] }).ok);
  assert.ok(!checkTeam([{ who: 'scout', task: 'find' }, { who: 'warden', task: 'organise', after: [1] }]).ok, 'not a member: refused');
  assert.ok(checkTeam([{ who: 'scout', task: 'find' }, { who: 'archivist', task: 'organise', after: [1] }]).ok, 'the Archivist is a specialist');
  console.log('  ok a team can include AI family members and the Archivist');
}
{
  // CI, Test D: each step hit its time limit, its fallback (the sources it found) passed on, and the team said "done".
  // A step stopped for time is now said to be cut short; the team is "partly done".
  const logs = []; const ended = [];
  const fakeAgents = { start: async ({ title }) => ({ id: `a${ended.length + logs.length}`, title }), onEnd: (f) => ended.push(f), running: () => 0 };
  const T = createTeams({ agents: fakeAgents, log: (k, d) => logs.push([k, d]) });
  await T.tools.find((x) => x.name === 'send_team').execute({ title: 'ISS', steps: [{ who: 'scout', task: 'find' }, { who: 'writer', task: 'write', after: [1] }] });
  const a1 = logs.find(([k, d]) => k === 'team_step' && d.step === 1)[1].agent;
  await ended[0]({ id: a1, state: 'done', result: { outcome: 'Found 1 source (stopped: it was running out of time)', report: 'x' } });
  const a2 = logs.find(([k, d]) => k === 'team_step' && d.step === 2)?.[1].agent;
  assert.ok(a2, 'the next step still starts with what it found');
  await ended[0]({ id: a2, state: 'done', result: { outcome: 'Wrote notes.md', report: 'y' } });
  const end = logs.find(([k]) => k === 'team_end')[1];
  assert.equal(end.state, 'partly done'); assert.deepEqual(end.steps, ['scout:done (it was running out of time)', 'writer:done']);
  ok('a step stopped for time passes on what it found, but is said to be cut short, and the team is "partly done", not "done"');
}
console.log('team tests: passed');
