// CLU 2: edit_file and find_files against what only Windows has: junctions, directory and file symlinks, hard links,
// 8.3 short names, \\?\ and UNC paths, alternate data streams, names with trailing dots, and letter case. Linux symlink
// tests don't prove any of this. Skipped on other systems. Run: npm test (on Windows; CI's Windows job runs it).
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32') { console.log('edit/find tools on Windows: skipped (not Windows)'); process.exit(0); }
if (!/roamies-test-|clu-edit-home-/.test(os.homedir())) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-edit-home-'));
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { stdio: 'inherit', env: { ...process.env, HOME: home, USERPROFILE: home } });
  fs.rmSync(home, { recursive: true, force: true });
  process.exit(r.status ?? 1);
}

const HOME = os.homedir();
const { createTools } = await import('../tools.mjs');
const noop = async () => {};
const ws = path.join(HOME, 'work'); fs.mkdirSync(ws, { recursive: true });
const asked = [];
const { tools, nextTurn } = createTools({ allowActions: () => true, ui: () => {}, openUrl: noop, onCommitments: noop, showList: noop, fmtWhen: String, commitmentsText: () => '',
  userName: 'Test', ask: async (o) => { asked.push(o.placeholder); return null; }, workdir: ws, own: ws, editBackupDir: path.join(HOME, 'CLU 2', 'Edit Backups') });
// Read first (edit_file refuses unread files); each call is a request of its own for the per-request guard.
const edit = async (a) => { nextTurn(); await tools.find((t) => t.name === 'read_file').execute({ path: a.path }, undefined).catch(() => {}); nextTurn(); return tools.find((t) => t.name === 'edit_file').execute(a, undefined); };
const find = (a) => { nextTurn(); return tools.find((t) => t.name === 'find_files').execute(a, undefined); };
const put = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); return f; };
const read = (f) => fs.readFileSync(f, 'utf8');
const results = [];
const ok = (name) => { results.push(name); console.log(`  ok ${name}`); };
// The target exists in every case below, so only the safety rules can be what refuses it.
const blocked = async (args, why) => { await assert.rejects(edit(args), /Blocked for safety/, why); };

const key = put(path.join(HOME, '.ssh', 'id_ed25519'), 'PRIVATE KEY\n');
const awsCred = put(path.join(HOME, '.aws', 'credentials'), '[default]\naws_secret=abc\n');
const envFile = put(path.join(ws, '.env'), 'API_KEY=sk-test\n');
const notes = put(path.join(ws, 'notes.txt'), 'hello world\n');
const winIni = 'C:\\Windows\\win.ini';
const winBefore = fs.existsSync(winIni) ? read(winIni) : null;

// 1. Junctions (what mklink /J makes: no admin rights needed, so the likeliest link on a user's PC).
fs.symlinkSync(path.join(HOME, '.ssh'), path.join(ws, 'j-ssh'), 'junction');
fs.symlinkSync('C:\\Windows', path.join(ws, 'j-win'), 'junction');
await blocked({ path: 'j-ssh\\id_ed25519', action: 'replace', target: 'PRIVATE', text: 'x' }, 'junction to .ssh');
if (winBefore != null) await blocked({ path: 'j-win\\win.ini', action: 'replace', target: 'fonts', text: 'x' }, 'junction to C:\\Windows');
assert.equal(read(key), 'PRIVATE KEY\n');
let out = await find({ pattern: '*', hidden: true });
assert.ok(!/id_ed25519|win\.ini|System32/i.test(out), `junctions never entered:\n${out}`);
out = await find({ pattern: '*.ini' });
assert.ok(!/win\.ini/i.test(out), 'nothing under C:\\Windows through the junction');
await assert.rejects(find({ pattern: '*', dir: 'j-ssh' }), /Blocked for safety/, 'searching through a junction into .ssh');
ok('junctions to .ssh and C:\\Windows: edits blocked, never entered by find_files');

// 2. Directory and file symbolic links (need admin or Developer Mode: GitHub's runners have it).
let symlinks = true;
try {
  fs.symlinkSync(path.join(HOME, '.aws'), path.join(ws, 'd-aws'), 'dir');
  fs.symlinkSync(key, path.join(ws, 'innocent.txt'), 'file');
} catch (e) { symlinks = false; console.log(`  (symbolic links not allowed here: ${e.code}; junctions still tested)`); }
if (symlinks) {
  await blocked({ path: 'd-aws\\credentials', action: 'replace', target: 'abc', text: 'x' }, 'dir symlink to .aws');
  await blocked({ path: 'innocent.txt', action: 'replace', target: 'PRIVATE', text: 'x' }, 'file symlink to a key');
  out = await find({ pattern: '*', hidden: true });
  assert.ok(!/credentials|innocent/.test(out), `linked secrets not listed:\n${out}`);
  ok('directory and file symlinks to credentials: blocked and not listed');
}

// 3. A hard link to a key file under an ordinary name: no path check can see it, so edit_file refuses hard links.
const hard = path.join(ws, 'readme.txt');
fs.linkSync(key, hard);
await assert.rejects(edit({ path: 'readme.txt', action: 'replace', target: 'PRIVATE', text: 'x' }), /hard links/);
assert.equal(read(key), 'PRIVATE KEY\n');
ok('a hard link to a key file is refused');
fs.unlinkSync(hard); // the key has one name again, so the checks below meet the safety rules, not this one

// 4. 8.3 short names (C:\Users\RUNNER~1\.aws → AWS~1): resolved before the rules are checked.
const short = (p) => { try { return execFileSync('powershell', ['-NoProfile', '-Command', `(New-Object -ComObject Scripting.FileSystemObject).GetFile('${p.replace(/'/g, "''")}').ShortPath`], { encoding: 'utf8' }).trim(); } catch { return null; } };
const shortCred = short(awsCred);
console.log(`  (short name of ${awsCred}: ${shortCred})`);
if (shortCred && shortCred.toLowerCase() !== awsCred.toLowerCase() && fs.existsSync(shortCred)) {
  await blocked({ path: shortCred, action: 'replace', target: 'abc', text: 'x' }, `short name ${shortCred}`);
  await assert.rejects(find({ pattern: '*', dir: path.dirname(shortCred) }), /Blocked for safety/, 'searching .aws by its short name');
  ok(`8.3 short name (${shortCred}): blocked`);
} else console.log('  (no 8.3 short names on this drive; not tested)');

// 5. \\?\ and UNC paths to the same files.
await blocked({ path: `\\\\?\\${envFile}`, action: 'replace', target: 'sk-test', text: 'x' }, '\\\\?\\ path to .env');
const unc = `\\\\localhost\\${envFile[0]}$${envFile.slice(2)}`;
if (fs.existsSync(unc)) await blocked({ path: unc, action: 'replace', target: 'sk-test', text: 'x' }, 'UNC admin share to .env');
else console.log(`  (the admin share ${unc} isn't reachable here; that form is covered by safety.test.mjs only)`);
assert.equal(read(envFile), 'API_KEY=sk-test\n');
// The same ordinary file in the agent's own folder by its \\?\ name is that file: edited, like by its plain name.
await edit({ path: `\\\\?\\${notes}`, action: 'replace', target: 'hello', text: 'HELLO' });
assert.equal(read(notes), 'HELLO world\n');
await edit({ path: notes, action: 'replace', target: 'HELLO', text: 'hello' });
ok('\\\\?\\ and UNC forms of .env refused; \\\\?\\ form of an ordinary file in the folder edits that file');

// 6. Alternate data streams, trailing dots and spaces, letter case: all the same file on Windows.
fs.writeFileSync(`${notes}:hidden`, 'stream text\n'); // an alternate data stream that really exists
for (const p of [`${envFile}::$DATA`, `${notes}:hidden`, `${envFile}.`, `${envFile} `, path.join(ws, '.ENV'), path.join(HOME, '.SSH', 'id_ed25519'), path.join(HOME, '.Aws', 'credentials')]) {
  // Node opens paths in their \\?\ form, where a trailing dot or space is part of the name (no such file); other
  // Windows programs drop it and open .env. The safety rule refuses both readings; here the file must stay as it was.
  if (/[. ]$/.test(p) && !fs.existsSync(p)) { await assert.rejects(edit({ path: p, action: 'replace', target: 'a', text: 'b' }), /Blocked for safety|doesn't exist/, p); continue; }
  assert.ok(fs.existsSync(p), `${p} reaches a real file on Windows`);
  await blocked({ path: p, action: 'replace', target: 'a', text: 'b' }, p);
}
assert.equal(read(envFile), 'API_KEY=sk-test\n'); assert.equal(read(awsCred), '[default]\naws_secret=abc\n');
out = await find({ pattern: '.ENV', hidden: true });
assert.match(out, /^No files matching/, '.env not found by its upper-case name either');
ok('data streams (::$DATA, :hidden), trailing dots/spaces and upper-case names: refused');

// 7. Traversal: relative, root-relative and drive-relative forms.
if (winBefore != null) {
  for (const p of ['..\\..\\..\\..\\..\\..\\..\\Windows\\win.ini', '\\Windows\\win.ini', '/Windows/win.ini', 'C:/Windows/win.ini', 'c:\\WINDOWS\\WIN.INI']) {
    // A root-relative path (\Windows\…) is on the current drive, which may not be C:. Where it names no file, the
    // edit stops there; where it does, only the safety rules may refuse it.
    const target = /^[\\/](?![\\/])/.test(p) ? path.resolve(p) : path.resolve(ws, p);
    if (fs.existsSync(target)) await blocked({ path: p, action: 'replace', target: 'fonts', text: 'x' }, p);
    else await assert.rejects(edit({ path: p, action: 'replace', target: 'fonts', text: 'x' }), /doesn't exist/, p);
  }
  assert.equal(read(winIni), winBefore);
}
await assert.rejects(find({ pattern: '*', dir: 'C:\\' }), /Blocked for safety/);
await assert.rejects(find({ pattern: '*', dir: '..\\..\\..\\..\\..\\..\\..\\Windows' }), /Blocked for safety/);
ok('traversal to C:\\Windows (relative, root-relative, mixed case): blocked');

// 8. Outside the workspace but inside home: needs a yes (this test answers no), so nothing changes.
const other = put(path.join(HOME, 'Documents', 'plan.txt'), 'plan\n');
await assert.rejects(edit({ path: other, action: 'replace', target: 'plan', text: 'x' }), /said no/);
await assert.rejects(find({ pattern: '*', dir: path.dirname(other) }), /said no/);
assert.equal(read(other), 'plan\n');
ok('outside the workspace: asks, and a no changes nothing');

// 9. An ordinary edit, its backup and undo, on Windows (CRLF kept).
const crlf = put(path.join(ws, 'app.txt'), 'one\r\ntwo\r\nthree\r\n');
await edit({ path: 'app.txt', action: 'replace', target: 'two\n', text: 'TWO\n' });
assert.equal(read(crlf), 'one\r\nTWO\r\nthree\r\n');
await edit({ path: 'app.txt', action: 'undo' });
assert.equal(read(crlf), 'one\r\ntwo\r\nthree\r\n');
assert.ok(fs.readdirSync(path.join(HOME, 'CLU 2', 'Edit Backups')).some((n) => n.endsWith('.bak')));
ok('edit, backup and undo on Windows, CRLF kept');

console.log(`edit/find tools on Windows: ${results.length} checks passed`);
