// CLU 2: the voice settings, through the real sidecar: a voice, language, speed and quality picked in the panel are
// shown at once (no restart), saved, and still picked after the sidecar restarts; a voice or language that doesn't
// exist is refused; no old voice service (Fish Audio, Gemini TTS, VoiceStudio) or voice key appears in the state.
// No model files are needed (the folder is empty, so the model shows as missing). Run: node e2e/voice-settings.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SIDE = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'clu2-voice-'));
const ttsDir = path.join(data, 'voice');
fs.mkdirSync(ttsDir);

function start() {
  const child = spawn(process.execPath, ['sidekick.mjs'], { cwd: SIDE, env: { ...process.env, ROAMIES_DATA_DIR: data, ROAMIES_VERSION: 'e2e' }, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '', last = null;
  const waiters = [];
  child.stdout.on('data', (c) => {
    buf += c; let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      let m; try { m = JSON.parse(line); } catch { continue; }
      if (m.type === 'panel' && m.msg?.kind === 'state') { last = m.msg.state; for (const w of waiters.splice(0)) w(last); }
    }
  });
  const send = (o) => child.stdin.write(`${JSON.stringify(o)}\n`);
  const next = (ms = 20000) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('no panel state')), ms); waiters.push((s) => { clearTimeout(t); res(s); }); });
  const stop = () => new Promise((res) => { child.once('exit', res); child.kill(); });
  return { send, next, stop, get last() { return last; } };
}
const until = async (sc, ok, ms = 8000) => { const end = Date.now() + ms; for (;;) { if (sc.last && ok(sc.last.tts)) return sc.last.tts; if (Date.now() > end) throw new Error(`state never matched: ${JSON.stringify(sc.last?.tts)}`); await sc.next(ms).catch(() => {}); } };

let sc = start();
sc.send({ type: 'panel_open' });
let tts = (await sc.next()).tts;
assert.ok(tts, 'the panel state has the voice');
assert.equal(tts.voices.length, 10);
sc.send({ type: 'panel_ttsdir', dir: ttsDir });
tts = await until(sc, (t) => t.model.dir === ttsDir);
assert.equal(tts.model.state, 'missing', 'an empty folder: the model shows as missing');
for (const id of ['tts:voice:F3', 'tts:lang:hi', 'tts:speed:1.2', 'tts:steps:8', 'tts:voice:Z9', 'tts:lang:xx']) sc.send({ type: 'menu', id });
tts = await until(sc, (t) => t.voice === 'F3' && t.lang === 'hi' && t.speed === 1.2 && t.steps === 8);
console.log('  ok picks show at once, without a restart');
await new Promise((r) => setTimeout(r, 500));
assert.equal(sc.last.tts.voice, 'F3', 'a voice that does not exist is refused'); assert.equal(sc.last.tts.lang, 'hi', 'so is a language');
const text = JSON.stringify(sc.last);
for (const old of ['fish', 'Fish Audio', 'gemini-tts', 'Gemini TTS', 'VoiceStudio', 'voicestudio', 'ttsProvider']) assert.ok(!text.includes(old), `no ${old} in the panel state`);
console.log('  ok unknown voice and language refused; no old voice service in the state');
await sc.stop();

sc = start();
sc.send({ type: 'panel_open' });
tts = (await sc.next()).tts;
assert.deepEqual([tts.voice, tts.lang, tts.speed, tts.steps, tts.model.dir], ['F3', 'hi', 1.2, 8, ttsDir], 'all still picked after a restart');
console.log('  ok saved: still picked after the sidecar restarts');
await sc.stop();
fs.rmSync(data, { recursive: true, force: true });
console.log('voice settings (real sidecar): passed');
process.exit(0);
