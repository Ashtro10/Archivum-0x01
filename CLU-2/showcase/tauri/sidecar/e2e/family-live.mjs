// CLU, on Linux CI with the open web and a real local model (Ollama): the AI family at work (the brief's Test D).
// Warden is created in the chat; then "Have Scout ..., then Warden ..., then Reviewer ..." runs as a team of real agents
// on the real model; each handoff, each agent's files and Warden's memory and record are printed and checked; CLU is
// restarted and Warden is still there with its record.
// MODEL=<ollama model> node e2e/family-live.mjs --out <result.json>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SIDE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.argv[process.argv.indexOf('--out') + 1];
const MODEL = process.env.MODEL;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-family-')), DATA = path.join(tmp, 'CLU 2', 'Data');
fs.mkdirSync(DATA, { recursive: true }); fs.mkdirSync(path.join(tmp, '.gg'), { recursive: true });
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ onboarded: true, setupVersion: 2, voice: false, sound: false, fccOff: true, provider: 'local', model: `local/ollama/${MODEL}`, routing: 'manual', hybrid: false, allowActions: true,
  localServers: [{ id: 'ollama', label: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1' }] }));
let child = null, buf = '', turn = null;
const send = (o) => child.stdin.write(`${JSON.stringify(o)}\n`);
function start() {
  buf = '';
  child = spawn(process.execPath, ['sidekick.mjs'], { cwd: SIDE, env: { ...process.env, HOME: tmp, USERPROFILE: tmp, ROAMIES_DATA_DIR: tmp, ROAMIES_VERSION: 'e2e-family', CLU2_NO_PRIME: '1' } });
  child.stderr.on('data', () => {});
  child.stdout.on('data', (c) => { buf += c; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(l); } catch { continue; }
    if (m.type === 'ui' && (m.msg?.kind === 'ask' || m.msg?.bar)) { if (m.msg.choices) { send({ type: 'answer', id: m.msg.id, text: m.msg.choices[0] }); continue; } if (turn && !turn.open) { turn.open = true; send({ type: 'answer', id: m.msg.id, text: turn.q }); } continue; }
    const e = m.type === 'ui' && m.msg?.kind === 'agent' ? m.msg.e : null;
    if (turn?.open && e?.type === 'text') turn.reply += e.text;
    if (turn?.open && e && ['done', 'error'].includes(e.type)) turn.done = true; } });
}
async function ask(q, ms = 60_000) { turn = { q, open: false, reply: '', done: false, t0: Date.now() }; send({ type: 'write_tap' }); while (!turn.done && Date.now() - turn.t0 < ms) await sleep(300); return { reply: turn.reply, ms: Date.now() - turn.t0 }; }
const logs = () => { try { return fs.readdirSync(path.join(DATA, 'logs')).flatMap((f) => fs.readFileSync(path.join(DATA, 'logs', f), 'utf8').split('\n')); } catch { return []; } };
const family = () => { try { return JSON.parse(fs.readFileSync(path.join(DATA, 'family', 'members.json'), 'utf8')).members; } catch { return []; } };

start(); await sleep(5000); send({ type: 'menu', id: 'local:connect:ollama' }); await sleep(3000);
const t0 = Date.now();
const made = await ask('Create a new AI family member called Warden who organises research evidence into structured records, with a source for every fact.');
console.log(`create (${made.ms} ms): ${made.reply}`);
const chain = await ask("Have Scout find out when the International Space Station's first module was launched and what it was, reading real sources, then Warden organise Scout's evidence into a structured record with the source of each fact, then Reviewer check Warden's record against the sources and report any mistakes.");
console.log(`chain (${chain.ms} ms): ${chain.reply}`);
// Until the team ends, or it couldn't start (a first step that failed at once ends nothing).
while (Date.now() - t0 < 150 * 60_000 && !logs().some((l) => / team_end /.test(l)) && !logs().some((l) => / team_step /.test(l) && /"step":1/.test(l) && /"failed"/.test(l))) await sleep(10_000);
const lines = logs().filter((l) => / (team_[a-z]+|agent_(start|end)) /.test(l));
console.log('== handoffs (log):'); for (const l of lines) console.log(l.slice(0, 300));
const agentsDir = path.join(tmp, 'CLU 2', 'Agents'), files = {};
for (const d of fs.existsSync(agentsDir) ? fs.readdirSync(agentsDir) : []) { const p = path.join(agentsDir, d); if (!fs.statSync(p).isDirectory()) continue; const walk = (x, rel = '') => { for (const e of fs.readdirSync(x, { withFileTypes: true })) { const f = path.join(x, e.name), r = path.join(rel, e.name); if (e.isDirectory()) walk(f, r); else if (/\.(md|txt|json)$/.test(e.name) && !e.name.startsWith('.')) files[`${d}/${r}`] = fs.readFileSync(f, 'utf8').slice(0, 2500); } }; walk(p); }
for (const [k, v] of Object.entries(files)) console.log(`== ${k}:\n${v}\n`);
const w1 = family().find((m) => m.id === 'warden');
const memory = (() => { try { return fs.readFileSync(path.join(DATA, 'family', 'warden', 'memory.md'), 'utf8'); } catch { return ''; } })();
const end = lines.filter((l) => / team_end /.test(l)).pop() ?? '';
// Restart: Warden is still there, with its record.
child.kill(); await sleep(2000); start(); await sleep(6000);
const listed = await ask('Who is in my family?');
const w2 = family().find((m) => m.id === 'warden');
// Warden's own work: a file it wrote, not CLU's fallback when a run is stopped for time ("CLU stopped this run ...",
// the sources of the run copied); and each step, whether it finished or was stopped for time.
const wardenFiles = Object.entries(files).filter(([k, v]) => /warden/i.test(k) && /files\//.test(k) && !/CLU stopped this run/.test(v));
const stoppedForTime = Object.entries(files).filter(([k, v]) => /history\.md$/.test(k) && /stopped: it was running out of time/.test(v)).map(([k]) => k.split('/')[0].replace(/^.*· /, ''));
const checks = {
  wardenCreated: !!w1, wardenKind: w1?.kind, teamEnded: !!end, steps: /"steps":\[(.*?)\]/.exec(end)?.[1] ?? null,
  scoutDone: /scout:done/.test(end), wardenDone: /warden:done/.test(end), reviewerRan: /reviewer:(done|failed)/.test(end),
  wardenWroteRecord: wardenFiles.length > 0, wardenRecordHasSources: wardenFiles.some(([, v]) => /https?:\/\//.test(v)), wardenRecordHasFacts: wardenFiles.some(([, v]) => /1998/.test(v) && /Zarya/i.test(v)),
  wardenMemoryHasRun: /team step/.test(memory), stoppedForTime, wardenRecord: w1?.stats ?? null, afterRestart: { listed: /Warden/.test(listed.reply), stats: w2?.stats ?? null, memoryKept: fs.existsSync(path.join(DATA, 'family', 'warden', 'memory.md')) },
};
console.log('FAMILY CHECKS', JSON.stringify(checks), 'in', Math.round((Date.now() - t0) / 1000), 's');
fs.writeFileSync(OUT, JSON.stringify({ checks, seconds: Math.round((Date.now() - t0) / 1000), create: made.reply, chain: chain.reply, memory }, null, 1));
child.kill();
// The job fails when the family didn't do the work (CI then shows it).
const passed = checks.wardenCreated && checks.teamEnded && checks.scoutDone && checks.wardenDone && checks.reviewerRan && checks.wardenWroteRecord && checks.wardenRecordHasSources && checks.wardenMemoryHasRun && !stoppedForTime.length && checks.afterRestart.listed;
console.log(passed ? 'FAMILY: PASSED' : 'FAMILY: FAILED');
process.exit(passed ? 0 : 1);
