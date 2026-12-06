// CLU 2: the sidecar starts: loaded as the app loads it, with an empty data folder, it runs for a few seconds without
// an error at start-up (a module-level mistake, such as using something before it's defined, stops it at once and no
// unit test would notice). Run: npm test
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clu2-start-'));
const child = spawn(process.execPath, ['sidekick.mjs'], { cwd: path.dirname(path.dirname(fileURLToPath(import.meta.url))), env: { ...process.env, ROAMIES_DATA_DIR: dir, ROAMIES_VERSION: 'test' }, stdio: ['pipe', 'pipe', 'pipe'] });
let err = '', out = '', code = null;
child.stderr.on('data', (d) => { err += d; });
child.stdout.on('data', (d) => { out += d; });
child.on('exit', (c) => { code = c; });
child.stdin.write(`${JSON.stringify({ type: 'ui_ready' })}\n`);
await new Promise((r) => setTimeout(r, 7000));
const running = code === null;
child.kill();
await new Promise((r) => setTimeout(r, 300));
fs.rmSync(dir, { recursive: true, force: true });
assert.ok(running, `the sidecar stopped at start-up (code ${code}):\n${err.slice(-1500)}`);
assert.doesNotMatch(err, /ReferenceError|TypeError|SyntaxError/, 'no error at start-up');
assert.ok(out.length > 0, 'it talks to the app');
console.log('startup tests: passed');
