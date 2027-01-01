// CLU portable mode (src-tauri/src/portable.rs, docs/portable/PORTABLE.md): the shell points HOME at the drive's data
// folder and passes the host's home as CLU_HOST_HOME. CLU's own state follows os.homedir() (the drive); the user's
// files and the file tools' boundary are the host's home. Run: npm test
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ok = (m) => console.log(`  ok ${m}`);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-portable-'));
const drive = path.join(tmp, 'CLU-Portable', 'data'), host = path.join(tmp, 'host-home');
fs.mkdirSync(drive, { recursive: true }); fs.mkdirSync(host, { recursive: true });
const env = { ...process.env, HOME: drive, USERPROFILE: drive, CLU_HOST_HOME: host, CLU_PORTABLE_ROOT: path.dirname(drive) };
delete env.ROAMIES_DATA_DIR;
const run = (code) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { env, cwd: path.dirname(path.dirname(fileURLToPath(import.meta.url))), encoding: 'utf8' }).trim().split('\n').pop());
const got = run(`
  const d = await import('./datadir.mjs'); const t = await import('./tools.mjs');
  console.log(JSON.stringify({ root: d.ROAMIES_DIR, data: d.DATA_DIR, tilde: t.expand('~/Documents/a.txt') }));`);
assert.equal(got.root, path.join(drive, 'CLU 2'), "CLU's folder is on the drive");
assert.equal(got.data, path.join(drive, 'CLU 2', 'Data'));
assert.equal(got.tilde, path.join(host, 'Documents', 'a.txt'), "the user's ~ is the host's home");
assert.ok(!fs.existsSync(path.join(host, 'CLU 2')), 'nothing of CLU written in the host home');
ok("portable: CLU's data on the drive (the same layout as an installed CLU), the user's ~ on the host, nothing written there");
fs.rmSync(tmp, { recursive: true, force: true });
console.log('portable tests: passed');
