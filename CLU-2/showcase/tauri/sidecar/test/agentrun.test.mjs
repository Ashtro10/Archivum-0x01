// A background agent end to end: the real worker (agentrun.mjs) in its own process, driven by a scripted model
// (test/fakeagent.mjs), managed by agents.mjs in a temp ROAMIES_DATA_DIR. Run: npm test
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'roamies-agentrun-')));
// The worker's home is the temp folder too, so nothing it does can reach the real one.
process.env.HOME = process.env.USERPROFILE = tmp;
process.env.ROAMIES_DATA_DIR = path.join(tmp, 'data');
process.env.ROAMIES_FAKE_AGENT = fileURLToPath(new URL('./fakeagent.mjs', import.meta.url));
process.env.FAKE_LOG = path.join(tmp, 'fake.log');
const { agentsRoot, createAgents } = await import('../agents.mjs');
const { checkOpen, checkRead, checkWrite } = await import('../safety.mjs');

const events = [];
let onEnd = null;
// A connection the agent reaches through the sidecar (#214), off until the last run.
let connections = [];
const calls = [];
const mail = {
  tools: async (server, query) => [{ name: 'list_unread', description: `Unread ${server} mail ${query}`.trim(), schema: {}, annotations: { readOnlyHint: true } }, { name: 'send_email', description: 'Send an email', schema: {}, annotations: null }],
  tool: async (server, name) => ({ annotations: name === 'list_unread' ? { readOnlyHint: true } : null, execute: async (args) => { calls.push([server, name, args]); return `${name} ok`; } }),
};
const mgr = createAgents({
  fork, root: agentsRoot(), userName: 'Ashtro', home: tmp, runner: fileURLToPath(new URL('../agentrun.mjs', import.meta.url)), safety: { checkRead, checkWrite, checkOpen },
  config: { model: async () => ({ provider: 'anthropic', model: 'fake', route: 'api' }), creds: async () => ({}), allowActions: () => true, image: () => null, open: async () => {}, reveal: async () => {},
    connections: { names: () => connections, tools: (s, q) => mail.tools(s, q), tool: (s, n) => mail.tool(s, n), trusted: () => false } },
  ui: ({ e }) => {
    events.push(e);
    // The yes from the row's Allow button.
    if (e.type === 'ask') setTimeout(() => mgr.answer(e.agent.id, true), 50);
    if (e.type === 'done' || e.type === 'fail' || e.type === 'gone') onEnd?.(e);
  },
});
// The next agent's end (done, failed or stopped), within 20 s.
const ended = () => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(`no result in 20 s: ${JSON.stringify(events.map((e) => e.type))}`)), 20_000);
  onEnd = (e) => { clearTimeout(t); onEnd = null; resolve(e); };
});
const done = ended();
const a = await mgr.start({ type: 'maker', title: 'Dog brand landing page', brief: 'Make a landing page for Woof Co.' });
const end = await done;
const log = fs.readFileSync(process.env.FAKE_LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l));

assert.equal(end.type, 'done', `${end.agent.reason}\n${JSON.stringify(log, null, 1)}`);
assert.deepEqual(log.filter((l) => l.isError), [], 'every tool call worked');
assert.equal(a.dir, path.join(tmp, 'data', 'CLU 2', 'Agents', a.folder), 'its folder is under ROAMIES_DATA_DIR');
// What the model was given: its brief, only its tools, a prompt about its folder.
assert.match(log[0].prompt, /Brief from Ashtro:\nMake a landing page for Woof Co\./);
assert.deepEqual([...log[0].tools].sort(), ['edit_file', 'find_files', 'finish', 'list_files', 'plan', 'read_file', 'run_command', 'search_files', 'web_fetch', 'web_search', 'write_file']);
assert.ok(log[0].system.includes(`Your folder is ${a.dir}.`));
// It asked once (the command), not for overwriting its own file.
const asks = events.filter((e) => e.type === 'ask');
assert.equal(asks.length, 1);
assert.match(asks[0].agent.ask.question, /^Run `node -e "require\('fs'\)\.writeFileSync\('work\/scratch/);
assert.ok(events.some((e) => e.type === 'update' && e.agent.step === 'Writing the page'), 'its progress line reached the row');
// The folder: what it made, its scratch, its record.
assert.equal(fs.readFileSync(path.join(a.dir, 'files', 'index.html'), 'utf8'), '<h1>Woof Co</h1>');
assert.ok(fs.existsSync(path.join(a.dir, 'work', 'scratch.txt')), 'run_command ran in its folder');
assert.ok(fs.statSync(path.join(a.dir, 'inputs')).isDirectory());
assert.deepEqual(end.agent.result.files, [{ name: 'index.html', rel: 'files/index.html', what: 'the page', dir: false }]);
assert.equal(end.agent.result.outcome, 'Made a one-page site for Woof Co.');
assert.match(fs.readFileSync(path.join(a.dir, 'history.md'), 'utf8'), /^## Run 1 · \d{4}-\d\d-\d\d \d\d:\d\d · done\nAsked: Make a landing page for Woof Co\.\nOutcome: Made a one-page site for Woof Co\.\nFiles: files\/index\.html \(the page\)\n/);
const state = JSON.parse(fs.readFileSync(path.join(a.dir, '.agent.json'), 'utf8'));
assert.equal(state.state, 'done');
assert.deepEqual(state.tokens, { in: 500, out: 50 });
assert.equal(state.turns, 5);
assert.match(fs.readFileSync(path.join(agentsRoot(), 'Agents', 'index.md'), 'utf8'), / · Dog brand landing page · .+ · asked: Make a landing page for Woof Co\. · done: Made a one-page site for Woof Co\.\n$/);
assert.ok(!fs.existsSync(path.join(tmp, 'work')), 'nothing landed in the home folder');
assert.deepEqual(mgr.news().map((n) => [n.id, n.kind]), [[a.id, 'done']], 'its result is news for the chat');

// Asked to find something out: a report back to the chat, where it looked, and no files.
process.env.FAKE_LOG = path.join(tmp, 'fake-answer.log');
const doneB = ended();
const b = await mgr.start({ type: 'researcher', title: 'Latest LLM releases', brief: 'Find out the latest LLM releases.' });
const endB = await doneB;
const logB = fs.readFileSync(process.env.FAKE_LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
assert.equal(endB.type, 'done', `${endB.agent.reason}\n${JSON.stringify(logB, null, 1)}`);
assert.match(logB[0].system, /Ashtro wants an answer, not a file/);
assert.deepEqual(logB.filter((l) => l.isError).map((l) => l.result), ['report is missing: they asked for an answer, so write what you found or did (answer first, plain text, under 1,200 characters).'], 'told what it got wrong, once');
assert.deepEqual(endB.agent.result.files, []);
assert.deepEqual(endB.agent.result.place, { kind: 'url', name: 'example.com' });
assert.deepEqual(fs.readdirSync(path.join(b.dir, 'files')), [], 'no file made just to have one');
assert.ok(fs.existsSync(path.join(b.dir, 'work', 'notes.md')), 'its notes stay in work/');
assert.match(fs.readFileSync(path.join(b.dir, 'history.md'), 'utf8'), /Outcome: GPT-6 and Claude 6 came out this week\.\nReport: GPT-6 and Claude 6 both came out this week\.\nSources: https:\/\/example\.com\/news\nPlace: https:\/\/example\.com\/news\n/);
assert.match(await mgr.report(b.id), /Report: GPT-6 and Claude 6/, 'agent_report has the report');
assert.equal(mgr.news().find((n) => n.id === b.id).report, 'GPT-6 and Claude 6 both came out this week.\nSources: https://example.com/news');

// With a connection: it sees the connection's tools, reads without a yes, and asks before sending (#214).
connections = ['mail'];
process.env.FAKE_LOG = path.join(tmp, 'fake-connection.log');
const asksBefore = events.filter((e) => e.type === 'ask').length;
const doneC = ended();
await mgr.start({ type: 'researcher', title: 'Check my inbox', brief: 'Check my mail for anything new.' });
const endC = await doneC;
const logC = fs.readFileSync(process.env.FAKE_LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
assert.equal(endC.type, 'done', `${endC.agent.reason}\n${JSON.stringify(logC, null, 1)}`);
assert.deepEqual(logC.filter((l) => l.isError), [], 'every connection call worked');
assert.ok(logC[0].tools.includes('connection_tools') && logC[0].tools.includes('use_connection'));
assert.ok(!logC[0].tools.includes('add_connection'), 'it can use connections, not add them');
assert.match(logC[0].system, /Ashtro's connections \(apps and services, through their MCP servers\): mail\./);
assert.match(logC.find((l) => l.name === 'connection_tools').result, /- list_unread \[read-only\]: Unread mail/);
assert.deepEqual(calls, [['mail', 'list_unread', { max: 5 }], ['mail', 'send_email', { to: 'ashtro@example.com' }]]);
const connAsks = events.filter((e) => e.type === 'ask').slice(asksBefore);
assert.equal(connAsks.length, 1, 'only sending asked');
assert.match(connAsks[0].agent.ask.question, /^mail: send_email/);

// A researcher that keeps searching past the limit and never finishes: CLU ends it after four refused searches, with
// what its searches really returned as its result (or, with nothing found, says so), instead of 30 minutes of turns.
{
  const { harvest } = await import('../agents.mjs');
  const text = '1. [Zarya - NASA](https://www.nasa.gov/zarya)\n   The first module, launched 20 November 1998.\n\n2. [ISS - Wikipedia](https://en.wikipedia.org/wiki/ISS)\n   The station.\n\n(2 results from Bing)';
  assert.deepEqual(harvest('web_search', {}, text).map((h) => [h.url, h.excerpt]), [['https://www.nasa.gov/zarya', 'The first module, launched 20 November 1998.'], ['https://en.wikipedia.org/wiki/ISS', 'The station.']]);
  assert.equal(harvest('web_fetch', { url: 'https://x.org/a' }, 'Error: 404').length, 0);
  assert.equal(harvest('web_fetch', { url: 'https://x.org/a' }, '# A page\n' + 'text '.repeat(60))[0].title, 'A page');
  const t0 = Date.now();
  const loopEnd = new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error('the looping researcher was not stopped in 120 s')), 120_000); onEnd = (e) => { clearTimeout(t); onEnd = null; resolve(e); }; });
  const lw = await mgr.start({ type: 'researcher', title: 'ISS module', brief: 'LOOP SEARCH: find out when the first ISS module launched' });
  const e = await loopEnd;
  const said = e.type === 'done' ? e.agent.result.outcome : e.agent.reason;
  assert.match(said, /kept searching past the limit/, `${e.type}: ${said}`);
  if (e.type === 'done') assert.ok(fs.readFileSync(path.join(lw.dir, 'files', 'sources.md'), 'utf8').includes('](http'), 'its sources, saved');
  console.log(`  ok a researcher looping past the search limit is stopped after 4 refusals (${Math.round((Date.now() - t0) / 1000)} s; ${e.type}: ${said.slice(0, 90)})`);
}

{
  // A Writer stopped while its model call hangs (ignoring the abort): ended at the stop time, not the 30-minute limit,
  // with the report it had written as its result.
  process.env.CLU_AGENT_STOP_MS = '3000';
  const t0 = Date.now();
  const hangEnd = new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error('the hung writer was not stopped in 60 s')), 60_000); onEnd = (e) => { clearTimeout(t); onEnd = null; resolve(e); }; });
  const hw = await mgr.start({ type: 'maker', title: 'ISS report', brief: 'HANG WRITE: a short report on the first ISS module' });
  const e = await hangEnd;
  delete process.env.CLU_AGENT_STOP_MS;
  assert.equal(e.type, 'done', `${e.type}: ${e.agent.reason}`);
  assert.match(e.agent.result.outcome, /^Wrote report\.md \(stopped: it was running out of time/);
  assert.deepEqual(e.agent.result.files.map((f) => f.rel), ['files/report.md']);
  assert.match(fs.readFileSync(path.join(hw.dir, 'files', 'report.md'), 'utf8'), /Zarya, launched on 20 November 1998/, 'its report kept');
  assert.ok(Date.now() - t0 < 30_000, 'stopped at its stop time');
  console.log(`  ok a run whose model call hangs is ended at its stop time (${Math.round((Date.now() - t0) / 1000)} s) with what it wrote as its result`);
}

mgr.stopAll();
fs.rmSync(tmp, { recursive: true, force: true });
console.log('agentrun tests: passed');
