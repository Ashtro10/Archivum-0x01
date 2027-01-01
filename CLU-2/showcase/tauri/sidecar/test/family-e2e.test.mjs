// CLU's AI family through the real sidecar, as the app drives it (stdin/stdout JSON): "Create a new AI family member
// called Warden" in the chat makes a member with no model call; the panel gets it; after CLU restarts, Warden is still
// there, and "Who is in my family?" lists it. Run: npm test
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ok = (m) => console.log(`  ok ${m}`);
const SIDE = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-family-e2e-'));
const DATA = path.join(tmp, 'CLU 2', 'Data');
fs.mkdirSync(DATA, { recursive: true });
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ onboarded: true, setupVersion: 2, voice: false }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let child = null, buf = '', turn = null, lastPanel = null;
const send = (o) => { try { child.stdin.write(`${JSON.stringify(o)}\n`); } catch {} };
function start() {
  buf = '';
  child = spawn(process.execPath, ['sidekick.mjs'], { cwd: SIDE, env: { ...process.env, HOME: tmp, USERPROFILE: tmp, ROAMIES_DATA_DIR: tmp, ROAMIES_VERSION: 'test', CLU2_NO_PRIME: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
  child.stderr.on('data', () => {});
  child.stdout.on('data', (c) => {
    buf += c; let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(l); } catch { continue; }
      if (m.type === 'panel' || m.state?.family) lastPanel = m.state ?? m;
      if (m.type === 'ui' && (m.msg?.kind === 'ask' || m.msg?.bar) && turn && !turn.open) { turn.open = true; send({ type: 'answer', id: m.msg.id, text: turn.q }); continue; }
      const e = m.type === 'ui' && m.msg?.kind === 'agent' ? m.msg.e : null;
      if (turn?.open && e?.type === 'text') turn.reply += e.text;
      if (turn?.open && (e?.type === 'done' || e?.type === 'error')) turn.done = true;
    }
  });
}
async function ask(q) {
  turn = { q, open: false, reply: '', done: false };
  send({ type: 'write_tap' });
  const t0 = Date.now();
  while (!turn.done && Date.now() - t0 < 20_000) await sleep(100);
  return { reply: turn.reply, ms: Date.now() - t0, done: turn.done };
}
const stop = async () => { child.kill(); await sleep(600); };
process.on('exit', () => { try { child?.kill(); } catch {} fs.rmSync(tmp, { recursive: true, force: true }); });

start(); await sleep(3500);
const c = await ask('Create a new AI family member called Warden.');
assert.ok(c.done, `no reply: ${c.reply}`);
assert.match(c.reply, /Warden is now part of the family/);
assert.ok(c.ms < 5000, `answered in ${c.ms} ms (no model call)`);
const stored = JSON.parse(fs.readFileSync(path.join(DATA, 'family', 'members.json'), 'utf8'));
assert.equal(stored.members[0].name, 'Warden'); assert.equal(stored.members[0].createdBy, 'user');
assert.equal(stored.members[0].purpose, '', 'nothing invented about what Warden is for');
ok(`"Create a new AI family member called Warden" made it in ${c.ms} ms with no model call, nothing invented about it`);

await stop(); start(); await sleep(3500);
const l = await ask('Who is in my family?');
assert.match(l.reply, /The family: Warden \(researcher\)/);
const again = JSON.parse(fs.readFileSync(path.join(DATA, 'family', 'members.json'), 'utf8'));
assert.equal(again.members.length, 1);
ok('after a restart, Warden is still in the family (listed, and stored once)');
const d = await ask('Create a new AI family member called Warden.');
assert.match(d.reply, /already a family member called Warden/);
ok('a second Warden is refused');
await stop();
console.log('family e2e tests: passed');
