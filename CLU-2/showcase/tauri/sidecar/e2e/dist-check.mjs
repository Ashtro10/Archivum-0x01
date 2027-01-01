// node e2e/dist-check.mjs <path to dist>: run after bundle.sh; the bundled sidecar must start with no error and answer.
// The bundled sidecar (dist/), as the installed app runs it: starts, answers a calculation (mathjs in its worker),
// family create works, and no startup error.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const DIST = process.argv[2];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-dist-')); const DATA = path.join(tmp, 'CLU 2', 'Data'); fs.mkdirSync(DATA, { recursive: true });
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ onboarded: true, setupVersion: 2, voice: false }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let buf = '', err = '', turn = null;
const child = spawn(process.execPath, ['sidekick.mjs'], { cwd: DIST, env: { ...process.env, HOME: tmp, USERPROFILE: tmp, ROAMIES_DATA_DIR: tmp, ROAMIES_VERSION: 'dist', CLU2_NO_PRIME: '1' } });
child.stderr.on('data', (d) => { err += d; });
const send = (o) => child.stdin.write(JSON.stringify(o) + '\n');
child.stdout.on('data', (c) => { buf += c; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(l); } catch { continue; }
  if (m.type === 'ui' && (m.msg?.kind === 'ask' || m.msg?.bar) && turn && !turn.open) { turn.open = true; send({ type: 'answer', id: m.msg.id, text: turn.q }); continue; }
  const e = m.type === 'ui' && m.msg?.kind === 'agent' ? m.msg.e : null; if (turn?.open && e?.type === 'text') turn.reply += e.text; if (turn?.open && (e?.type === 'done' || e?.type === 'error')) turn.done = true; } });
const ask = async (q) => { turn = { q, open: false, reply: '', done: false }; send({ type: 'write_tap' }); const t0 = Date.now(); while (!turn.done && Date.now() - t0 < 20000) await sleep(100); return turn.reply; };
await sleep(4000);
console.log('calc:', (await ask('what is 2^100?')).slice(0, 160));
console.log('family:', (await ask('Create a new AI family member called Warden.')).slice(0, 90));
console.log('hardware:', (await ask('What hardware does this computer have?')).split('\n')[0].slice(0, 120));
await sleep(500); child.kill();
console.log('startup errors:', /ReferenceError|TypeError|Could not load|Cannot find/.test(err) ? err.split('\n').filter((l) => /Error|Cannot/.test(l)).slice(0, 3).join(' | ') : 'none');
fs.rmSync(tmp, { recursive: true, force: true });
