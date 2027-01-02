// CLU Project Evolve with a real local model (the brief's Test E), through the real sidecar as the app drives it:
// "Build a new interactive control interface for managing my AI family" in the chat; CLU writes it, checks it in the
// computer's browser and switches it on (or says why not); then a change request makes a version 2; the bridge is
// called as the panel would (a read allowed, a change refused before approval); then the owner's rollback.
// MODEL=<local model id, e.g. local/ollama/qwen3-4b-clu:latest> OLLAMA_URL=http://127.0.0.1:11434/v1 node e2e/interface-live.mjs --out <result.json>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SIDE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.argv[process.argv.indexOf('--out') + 1];
const MODEL = process.env.MODEL?.startsWith('local/') ? process.env.MODEL : `local/ollama/${process.env.MODEL}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-iface-')), DATA = path.join(tmp, 'CLU 2', 'Data');
fs.mkdirSync(DATA, { recursive: true }); fs.mkdirSync(path.join(tmp, '.gg'), { recursive: true });
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ onboarded: true, setupVersion: 2, voice: false, sound: false, fccOff: true, provider: 'local', model: MODEL, routing: 'manual', hybrid: false,
  localServers: [{ id: 'ollama', label: 'Ollama', baseUrl: process.env.OLLAMA_URL || 'http://127.0.0.1:11434/v1' }] }));
const child = spawn(process.execPath, ['sidekick.mjs'], { cwd: SIDE, env: { ...process.env, HOME: tmp, USERPROFILE: tmp, ROAMIES_DATA_DIR: tmp, ROAMIES_VERSION: 'e2e-iface', CLU2_NO_PRIME: '1' } });
let buf = '', turn = null; const says = [], replies = new Map();
const send = (o) => child.stdin.write(`${JSON.stringify(o)}\n`);
child.stderr.on('data', () => {});
child.stdout.on('data', (c) => { buf += c; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(l); } catch { continue; }
  if (m.type === 'ui' && m.msg?.kind === 'say') says.push({ t: Date.now(), text: m.msg.text });
  if (m.type === 'panel' && m.msg?.kind === 'iface' && m.msg.op === 'reply') replies.set(m.msg.id, m.msg);
  if (m.type === 'panel' && m.msg?.kind === 'iface' && m.msg.op === 'page') replies.set(`page:${m.msg.name}`, m.msg);
  if (m.type === 'ui' && (m.msg?.kind === 'ask' || m.msg?.bar)) { if (m.msg.choices) { send({ type: 'answer', id: m.msg.id, text: m.msg.choices[0] }); continue; } if (turn && !turn.open) { turn.open = true; send({ type: 'answer', id: m.msg.id, text: turn.q }); } continue; }
  const e = m.type === 'ui' && m.msg?.kind === 'agent' ? m.msg.e : null;
  if (turn?.open && e?.type === 'text') turn.reply += e.text;
  if (turn?.open && e && ['done', 'error'].includes(e.type)) turn.done = true; } });
async function ask(q, ms = 60_000) { turn = { q, open: false, reply: '', done: false, t0: Date.now() }; send({ type: 'write_tap' }); while (!turn.done && Date.now() - turn.t0 < ms) await sleep(300); return { reply: turn.reply, ms: Date.now() - turn.t0 }; }
const logs = () => { try { return fs.readdirSync(path.join(DATA, 'logs')).flatMap((f) => fs.readFileSync(path.join(DATA, 'logs', f), 'utf8').split('\n')); } catch { return []; } };
const registry = () => { try { return JSON.parse(fs.readFileSync(path.join(DATA, 'evolution', 'interfaces', 'registry.json'), 'utf8')); } catch { return null; } };
const built = (n) => logs().filter((l) => / evolve_interface \{/.test(l)).length >= n;
async function waitBuilt(n, ms = 45 * 60_000) { const t0 = Date.now(); while (!built(n) && Date.now() - t0 < ms) await sleep(5000); return Date.now() - t0; }
async function bridge(name, action, args = {}) { const id = Math.floor(Math.random() * 1e9); send({ type: 'panel_iface', op: 'request', name, id, action, args }); const t0 = Date.now(); while (!replies.has(id) && Date.now() - t0 < 10000) await sleep(100); return replies.get(id) ?? null; }

await sleep(5000); send({ type: 'menu', id: 'local:connect:ollama' }); await sleep(3000);
const T0 = Date.now();
await ask('Create a new AI family member called Warden who organises research evidence into structured records.');
const r1 = await ask('Build a new interactive control interface for managing my AI family.');
const ms1 = await waitBuilt(1);
const reg1 = registry(); const name = reg1 ? Object.keys(reg1.interfaces)[0] : null; const rec1 = name ? reg1.interfaces[name] : null;
const checks1 = logs().filter((l) => / evolve_interface_check /.test(l)).map((l) => l.slice(25, 400));
// A change through the bridge before the owner approves: refused. Then the owner approves (as the Built page does).
const verifiedV1 = !!rec1?.versions?.some((v) => v.verified);
const write = verifiedV1 ? await bridge(name, 'family.pause', { id: 'warden' }) : null;
if (verifiedV1 && !rec1.active) { send({ type: 'panel_iface', op: 'approve', name }); await sleep(1500); }
let v1Page = null;
if (verifiedV1) { send({ type: 'panel_iface', op: 'open', name }); await sleep(1500); v1Page = replies.get(`page:${name}`); }
const read = verifiedV1 ? await bridge(name, 'family.list') : null;
const writeAfter = verifiedV1 ? await bridge(name, 'family.pause', { id: 'warden' }) : null;
const wardenPaused = (() => { try { return JSON.parse(fs.readFileSync(path.join(DATA, 'family', 'members.json'), 'utf8')).members.find((m) => m.id === 'warden')?.state; } catch { return null; } })();
const r2 = rec1 ? await ask(`Change the ${rec1.title} so that each member also shows how many tasks it has done.`) : null;
const ms2 = rec1 ? await waitBuilt(2) : null;
const reg2 = registry(); const rec2 = name ? reg2?.interfaces[name] : null;
const activeBefore = rec2?.active ?? null;
if (rec2?.active) send({ type: 'panel_iface', op: 'rollback', name });
await sleep(1500);
const rec3 = name ? registry()?.interfaces[name] : null;
const result = {
  model: MODEL, totalS: Math.round((Date.now() - T0) / 1000),
  build: { reply: r1.reply.slice(0, 300), s: Math.round(ms1 / 1000), name, versions: rec1?.versions.map((v) => ({ version: v.version, verified: v.verified, tries: v.tries, ms: v.ms, writes: v.writes, problems: v.problems })), active: rec1?.active ?? null, checks: checks1, saidAfter: says.filter((s) => /ready|passed its checks|couldn't make/i.test(s.text)).map((s) => s.text) },
  opened: v1Page ? { version: v1Page.version, hasBridge: /window, 'CLU'/.test(v1Page.html ?? ''), hasCsp: /Content-Security-Policy/.test(v1Page.html ?? ''), bytes: (v1Page.html ?? '').length } : null,
  bridge: { readOk: !!read && !read.error && Array.isArray(read.value), readMembers: read?.value?.map?.((m) => m.name) ?? null, writeRefusedBeforeApproval: !!write?.error && /approval/.test(write.error), writeReply: write ?? null, writeAfterApproval: writeAfter ?? null, wardenStateAfter: wardenPaused },
  change: rec2 ? { reply: r2?.reply.slice(0, 300), s: Math.round((ms2 ?? 0) / 1000), versions: rec2.versions.map((v) => ({ version: v.version, verified: v.verified, tries: v.tries, problems: v.problems })), activeBefore } : null,
  rollback: rec3 ? { activeAfter: rec3.active, from: activeBefore } : null,
  files: name ? fs.readdirSync(path.join(DATA, 'evolution', 'interfaces', name)) : [],
};
console.log('INTERFACE RESULT', JSON.stringify(result, null, 1));
fs.writeFileSync(OUT, JSON.stringify(result, null, 1));
child.kill(); process.exit(0);
