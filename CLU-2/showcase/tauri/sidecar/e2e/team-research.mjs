// CLU, on Linux CI with the open web: a real research job through the real sidecar and its AI family, on a real local
// model (Ollama). Scout searches and reads the sources, Writer writes a cited report from what Scout found, Reviewer
// checks the report's claims against the sources. Every handoff (the team's log lines) and the agents' own files are
// printed, and the report checked: it has sources (URLs) and the facts the question needs.
// MODEL=<ollama model> node e2e/team-research.mjs --out <result.json>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SIDE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.argv[process.argv.indexOf('--out') + 1];
const MODEL = process.env.MODEL;
const Q = process.env.TEAM_QUESTION || 'Have your team research when the International Space Station\'s first module was launched and what it was: the Scout should find and read sources, the Writer should write a short report citing them, and the Reviewer should check the report against the sources.';
const WANT = [/1998/, /Zarya/i];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-team-')), DATA = path.join(tmp, 'CLU 2', 'Data');
fs.mkdirSync(DATA, { recursive: true }); fs.mkdirSync(path.join(tmp, '.gg'), { recursive: true });
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ onboarded: true, setupVersion: 2, voice: false, sound: false, fccOff: true, provider: 'local', model: `local/ollama/${MODEL}`, routing: 'manual', hybrid: false, allowActions: true,
  localServers: [{ id: 'ollama', label: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1' }] }));
const child = spawn(process.execPath, ['sidekick.mjs'], { cwd: SIDE, env: { ...process.env, HOME: tmp, USERPROFILE: tmp, ROAMIES_DATA_DIR: tmp, ROAMIES_VERSION: 'e2e-team', CLU2_NO_PRIME: '1' } });
let buf = '', asked = false, reply = '', done = false; const t0 = Date.now();
const send = (o) => child.stdin.write(`${JSON.stringify(o)}\n`);
child.stderr.on('data', () => {});
child.stdout.on('data', (c) => { buf += c; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(l); } catch { continue; }
  if (m.type === 'ui' && (m.msg?.kind === 'ask' || m.msg?.bar)) { if (m.msg.choices) { send({ type: 'answer', id: m.msg.id, text: m.msg.choices[0] }); continue; } if (!asked) { asked = true; send({ type: 'answer', id: m.msg.id, text: Q }); } continue; }
  const e = m.type === 'ui' && m.msg?.kind === 'agent' ? m.msg.e : null;
  if (e?.type === 'text') reply += e.text;
  if (e?.type === 'draw') { send({ type: 'draw_started', id: e.id, seg: e.seg ?? 0 }); if (e.last) send({ type: 'draw_done', id: e.id }); }
  if (e && ['done', 'error'].includes(e.type)) done = true; } });
const logs = () => { try { return fs.readdirSync(path.join(DATA, 'logs')).flatMap((f) => fs.readFileSync(path.join(DATA, 'logs', f), 'utf8').split('\n')); } catch { return []; } };
await sleep(5000); send({ type: 'menu', id: 'local:connect:ollama' }); await sleep(3000); send({ type: 'write_tap' });
while (!done && Date.now() - t0 < 40 * 60_000) await sleep(2000);
console.log(`chat reply after ${Math.round((Date.now() - t0) / 1000)} s: ${reply.slice(0, 400)}`);
// The team runs on: wait for its end.
while (Date.now() - t0 < 150 * 60_000 && !logs().some((l) => / team_end /.test(l))) await sleep(10_000);
const lines = logs().filter((l) => / (team_[a-z]+|agent_[a-z]+|tool) /.test(l));
console.log('== handoffs (log):'); for (const l of lines.filter((l) => / (team_|agent_)/.test(l))) console.log(l.slice(0, 300));
const agentsDir = path.join(tmp, 'CLU 2', 'Agents'), files = [];
const walk = (d) => { for (const e of fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }) : []) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else files.push(f); } };
walk(agentsDir);
const tools = lines.filter((l) => / tool /.test(l)).map((l) => { try { return JSON.parse(l.split(' tool ')[1]).name; } catch { return null; } }).filter(Boolean);
const texts = Object.fromEntries(files.filter((f) => /\.(md|txt)$/.test(f) && !/index\.md$/.test(f)).map((f) => [path.relative(agentsDir, f), fs.readFileSync(f, 'utf8').slice(0, 6000)]));
for (const [f, t] of Object.entries(texts)) console.log(`\n== ${f}:\n${t.slice(0, 2500)}`);
const report = Object.entries(texts).filter(([f]) => /Writer\/files\//.test(f)).map(([, t]) => t).join('\n');
const all = Object.values(texts).join('\n');
const result = { model: MODEL, question: Q, seconds: Math.round((Date.now() - t0) / 1000), reply: reply.slice(0, 2000), handoffs: lines.filter((l) => / (team_|agent_)/.test(l)).map((l) => l.slice(25, 400)),
  chatTools: tools, files: Object.keys(texts), report: report.slice(0, 4000),
  checks: { teamEnded: lines.some((l) => / team_end /.test(l)), scoutDone: lines.some((l) => / agent_end /.test(l) && /"state":"done"/.test(l) && /researcher/.test(lines.find((x) => x.includes(JSON.parse(l.split(' agent_end ')[1]).id) && / agent_start /.test(x)) ?? '')),
    reportHasUrl: /https?:\/\/\S+/.test(report), reportHasFacts: WANT.every((w) => w.test(report)), anyAgentFacts: WANT.every((w) => w.test(all)), reviewerRan: lines.some((l) => / team_step /.test(l) && /"who":"reviewer"/.test(l)) } };
console.log(`\n== checks: ${JSON.stringify(result.checks)}`);
fs.writeFileSync(OUT, JSON.stringify(result, null, 2));
try { child.kill(); } catch {}
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(0);
