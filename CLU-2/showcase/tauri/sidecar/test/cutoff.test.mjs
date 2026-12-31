// CLU: an answer cut off partway (the model stops mid-answer, or Stop is pressed) stays in the conversation, marked as
// cut off, and the next request carries on from it. Before, both lost the words already shown, and the error replaced
// the bubble, so the conversation seemed to vanish. Real sidecar, a stand-in model (not a real one). Run: npm test
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ok = (m) => console.log(`  ok ${m}`);
const asked = [];
const server = http.createServer((req, res) => {
  if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ object: 'list', data: [{ id: 'hm', object: 'model', context_length: 131072 }] })); return; }
  let b = ''; req.on('data', (c) => { b += c; }); req.on('end', async () => {
    const body = JSON.parse(b || '{}'), msgs = body.messages ?? [];
    const lastUser = [...msgs].reverse().find((m) => m.role === 'user'), text = typeof lastUser?.content === 'string' ? lastUser.content : (lastUser?.content ?? []).map((p) => p.text ?? '').join(' ');
    asked.push({ text: text.slice(-80), msgs: msgs.length, all: JSON.stringify(msgs) });
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const ev = (d) => res.write(`data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 0, model: 'hm', choices: [{ index: 0, ...d }] })}\n\n`);
    for (const w of ['The ', 'first ', 'part ', 'of ', 'my ', 'answer. ']) { ev({ delta: { content: w } }); await new Promise((r) => setTimeout(r, 40)); }
    if (/HANG/.test(text)) return; // goes quiet: a stall
    ev({ delta: { content: 'Done.' } }); ev({ delta: {}, finish_reason: 'stop' }); res.end('data: [DONE]\n\n');
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-cutoff-')), D = path.join(data, 'CLU 2', 'Data'); fs.mkdirSync(D, { recursive: true });
fs.writeFileSync(path.join(D, 'settings.json'), JSON.stringify({ onboarded: true, setupVersion: 2, voice: false, sound: false, fccOff: true, provider: 'local', model: 'local/hm1/hm', routing: 'manual', localServers: [{ id: 'hm1', label: 'Ollama', baseUrl: `http://127.0.0.1:${port}/v1`, custom: true }] }));
const child = spawn(process.execPath, ['sidekick.mjs'], { cwd: fileURLToPath(new URL('..', import.meta.url)), env: { ...process.env, HOME: data, USERPROFILE: data, ROAMIES_DATA_DIR: data, ROAMIES_VERSION: 'test', CLU2_NO_PRIME: '1', CLU2_LOCAL_STALL_MS: '3000', CLU2_STALL_MS: '3000' } });
const send = (o) => child.stdin.write(`${JSON.stringify(o)}\n`);
let buf = '', pending = ''; const ui = [];
child.stdout.on('data', (c) => { buf += c; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(l); } catch { continue; }
  if (m.type === 'ui' && (m.msg?.kind === 'ask' || m.msg?.bar)) send({ type: 'answer', id: m.msg.id, text: pending });
  if (m.type === 'ui' && m.msg?.kind === 'agent' && ['error', 'done'].includes(m.msg.e.type)) ui.push({ q: pending, ...m.msg.e }); } });
child.stderr.on('data', () => {});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  await sleep(4000); send({ type: 'menu', id: 'local:connect:hm1' }); await sleep(2500);
  const ask = async (q, ms) => { pending = q; send({ type: 'write_tap' }); await sleep(ms); };
  await ask('Tell me about the moon.', 3000);
  await ask('Explain the tides (HANG).', 7000);
  await ask('Write a poem about rivers (HANG).', 1000); send({ type: 'menu', id: 'stop' }); await sleep(2500);
  await ask('And what did you say about the tides?', 3000);
  const stall = ui.find((e) => e.q.includes('tides (HANG)') && e.type === 'error');
  assert(stall, 'the stall is reported'); assert.equal(stall.partial, 'The first part of my answer.', 'the error carries what was shown');
  const host = fs.readFileSync(new URL('../../../roamies/host.js', import.meta.url), 'utf8');
  assert.match(host, /a\.say\(e\.partial \? `\$\{e\.partial\}\\n\\n\$\{e\.message\}` : e\.message/, 'the bubble keeps it, the error under it');
  const sdir = path.join(D, 'sessions'), f = fs.readdirSync(sdir).filter((x) => x.endsWith('.json')).map((x) => path.join(sdir, x)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
  const msgs = JSON.parse(fs.readFileSync(f, 'utf8')).messages.map((m) => ({ role: m.role, text: (typeof m.content === 'string' ? m.content : m.content.map((p) => p.text ?? '').join(' ')) }));
  assert.deepEqual(msgs.map((m) => m.role), ['user', 'assistant', 'user', 'assistant', 'user', 'assistant', 'user', 'assistant']);
  assert.match(msgs[3].text, /^The first part of my answer\.\n\n\(Cut off: the model stopped answering\.\)$/);
  assert.match(msgs[5].text, /^The first part of my answer\.\n\n\(Cut off: stopped\.\)$/);
  ok('a stalled answer and a stopped one are both kept, marked as cut off; the error carries the partial answer to the bubble');
  const last = asked.at(-1);
  assert.match(last.text, /what did you say about the tides/); assert.match(last.all, /Cut off: the model stopped answering/); assert.match(last.all, /Cut off: stopped/);
  ok(`the next request carries the whole conversation to the model (${last.msgs} messages, both cut-off answers included)`);
} finally { child.kill(); server.close(); fs.rmSync(data, { recursive: true, force: true }); }
console.log('cut-off answers tests: passed');
