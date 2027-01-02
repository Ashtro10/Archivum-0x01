// CLU 2: edit_file and find_files, through createTools as the chat and the background agents get them, with
// safety.mjs deciding every path. Run: npm test (each test file gets its own temporary home folder).
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Never touch the real home folder: run again under a temporary one when started on its own.
if (!/roamies-test-|clu-edit-home-/.test(os.homedir())) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-edit-home-'));
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { stdio: 'inherit', env: { ...process.env, HOME: home, USERPROFILE: home } });
  fs.rmSync(home, { recursive: true, force: true });
  process.exit(r.status ?? 1);
}

const HOME = os.homedir();
const { createTools } = await import('../tools.mjs');
const { redactArgs } = await import('../safety.mjs');
const { decodeFile, findFiles, globToRegExp, planEdit, safeWrite } = await import('../filetools.mjs');
const { toolsFor, TYPE_TOOLS } = await import('../agents.mjs');
const { SUBAGENTS } = await import('../subagents.mjs');

const noop = async () => {};
const base = { ui: () => {}, openUrl: noop, onCommitments: noop, showList: noop, fmtWhen: String, commitmentsText: () => '', userName: 'Test' };
const backups = path.join(HOME, 'CLU 2', 'Edit Backups');
/** Tools as a background agent gets them: its own folder is where it works and may change files freely. */
function agentTools(dir, { allow = true, answer = 'Allow' } = {}) {
  const asked = [];
  const ask = async (o) => { asked.push(o.placeholder); return answer; };
  const { tools, nextTurn } = createTools({ ...base, allowActions: () => allow, ask, workdir: dir, own: dir, editBackupDir: backups });
  const t = (n) => tools.find((x) => x.name === n);
  // As an agent does now: the file is read before it's edited (edit_file refuses unread files). Each call is a request of
  // its own, so one section's deliberate failures don't add up in the per-request guard (tested in toolguard.test.mjs).
  const edit = async (a) => { nextTurn(); await t('read_file').execute({ path: a.path }, undefined).catch(() => {}); nextTurn(); return t('edit_file').execute(a, undefined); };
  return { edit, find: (a) => { nextTurn(); return t('find_files').execute(a, undefined); }, asked, tools };
}
const ws = (name) => { const d = path.join(HOME, 'work', name); fs.mkdirSync(d, { recursive: true }); return d; };
const put = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); return f; };
const read = (f) => fs.readFileSync(f, 'utf8');
let passed = 0;
const ok = (name) => { passed++; console.log(`  ok ${name}`); };

// ---- 1. Successful edits: replace, insert before/after, delete; the rest of the file untouched. ----
{
  const dir = ws('edits'), f = put(path.join(dir, 'app.js'), 'const a = 1;\nconst b = 2;\n\nfunction add() {\n  return a + b;\n}\n');
  const { edit } = agentTools(dir);
  let out = await edit({ path: 'app.js', action: 'replace', target: 'const b = 2;', text: 'const b = 40;' });
  assert.match(out, /Edited .*app\.js: replace 1 line at line 2/);
  assert.equal(read(f), 'const a = 1;\nconst b = 40;\n\nfunction add() {\n  return a + b;\n}\n');
  await edit({ path: f, action: 'insert_before', target: 'function add() {', text: '// adds them\n' });
  await edit({ path: f, action: 'insert_after', target: '  return a + b;\n}\n', text: '\nexport { add };\n' });
  await edit({ path: f, action: 'delete', target: 'const a = 1;\n' });
  assert.equal(read(f), 'const b = 40;\n\n// adds them\nfunction add() {\n  return a + b;\n}\n\nexport { add };\n');
  ok('replace, insert_before, insert_after and delete change only the target');

  // Encoding, byte-order mark, Windows line endings and permissions stay as they were.
  const bom = put(path.join(dir, 'bom.txt'), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('naïve café\r\nsecond line\r\n')]));
  fs.chmodSync(bom, 0o640);
  await edit({ path: bom, action: 'replace', target: 'second line\n', text: 'line two ✓\nline three\n' });
  const b = fs.readFileSync(bom);
  assert.deepEqual([...b.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'UTF-8 BOM kept');
  assert.equal(b.subarray(3).toString('utf8'), 'naïve café\r\nline two ✓\r\nline three\r\n', 'CRLF kept, new lines in CRLF too');
  if (process.platform !== 'win32') assert.equal(fs.statSync(bom).mode & 0o777, 0o640, 'permissions kept'); // Windows has no POSIX modes
  const u16 = put(path.join(dir, 'u16.txt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Hello wörld\n', 'utf16le')]));
  await edit({ path: u16, action: 'replace', target: 'wörld', text: 'world' });
  assert.equal(decodeFile(fs.readFileSync(u16)).encoding, 'utf16le');
  assert.equal(fs.readFileSync(u16).subarray(2).toString('utf16le'), 'Hello world\n');
  const latin1 = put(path.join(dir, 'latin1.txt'), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]));
  await assert.rejects(edit({ path: latin1, action: 'replace', target: 'caf', text: 'x' }), /isn't UTF-8/);
  assert.deepEqual([...fs.readFileSync(latin1)], [0x63, 0x61, 0x66, 0xe9, 0x0a], 'a file in another encoding is left alone');
  await assert.rejects(edit({ path: put(path.join(dir, 'bin.dat'), Buffer.from([1, 0, 2])), action: 'replace', target: '\u0001', text: 'x' }), /binary/);
  ok('encoding, BOM, CRLF and permissions preserved; other encodings and binaries refused');

  // A symlink to a file in the workspace: the real file is edited and the link stays a link.
  const link = path.join(dir, 'link.js');
  fs.symlinkSync(f, link);
  await edit({ path: link, action: 'replace', target: 'const b = 40;', text: 'const b = 41;' });
  assert.ok(fs.lstatSync(link).isSymbolicLink(), 'the link is still a link');
  assert.match(read(f), /const b = 41;/);
  ok('editing through a symlink inside the workspace edits the real file');

  // Undo puts back the last edit; it refuses when the file changed since.
  await edit({ path: f, action: 'replace', target: 'const b = 41;', text: 'const b = 99;' });
  assert.match(await edit({ path: f, action: 'undo' }), /Undid/);
  assert.match(read(f), /const b = 41;/);
  await edit({ path: f, action: 'replace', target: 'const b = 41;', text: 'const b = 7;' });
  fs.appendFileSync(f, '// someone else\n');
  await assert.rejects(edit({ path: f, action: 'undo' }), /changed since/);
  assert.match(read(f), /const b = 7;[\s\S]*someone else/);
  ok('undo restores the backup, and refuses once the file changed again');
}

// ---- 2. Missing and ambiguous targets, whole-file rewrites: nothing is changed. ----
{
  const dir = ws('targets'), f = put(path.join(dir, 'notes.md'), '# Notes\n- item\n- item\n- other\n');
  const { edit } = agentTools(dir);
  const before = read(f);
  await assert.rejects(edit({ path: f, action: 'replace', target: '- missing', text: 'x' }), /isn't in the file, so nothing was changed/);
  await assert.rejects(edit({ path: f, action: 'replace', target: '-  other', text: 'x' }), /isn't in the file/);
  await assert.rejects(edit({ path: path.join(dir, 'nope.md'), action: 'replace', target: 'a', text: 'b' }), /doesn't exist\. Don't guess paths: find_files looks in your working folder .* Nothing was changed/);
  assert.ok(!fs.existsSync(path.join(dir, 'nope.md')), 'edit_file never creates a file');
  ok('missing target text and missing file: refused, nothing created');
  await assert.rejects(edit({ path: f, action: 'replace', target: '- item', text: '- thing' }), /2 times \(lines 2, 3\).*ambiguous/);
  await assert.rejects(edit({ path: f, action: 'delete', target: '- item\n' }), /ambiguous/);
  ok('ambiguous target (two matches): refused with the lines it is on');
  await assert.rejects(edit({ path: f, action: 'replace', target: before, text: 'all new' }), /whole file.*write_file/);
  await assert.rejects(edit({ path: f, action: 'delete', target: before }), /whole file/);
  await assert.rejects(edit({ path: f, action: 'replace', target: '', text: 'x' }), /not empty/);
  await assert.rejects(edit({ path: f, action: 'replace', target: '# Notes' }), /needs text/);
  await assert.rejects(edit({ path: f, action: 'delete', target: '# Notes', text: 'x' }), /delete takes no text/);
  await assert.rejects(edit({ path: dir, action: 'replace', target: 'a', text: 'b' }), /isn't a file/);
  assert.equal(read(f), before, 'every refused edit left the file as it was');
  ok('whole-file replacement, empty target, missing text, a folder: refused');
}

// ---- 3. find_files: patterns, several matches, exclusions, limits, metadata. ----
{
  const dir = ws('proj');
  for (const p of ['README.md', 'docs/guide.md', 'docs/api/ref.md', 'src/a.test.js', 'src/lib/b.test.js', 'src/lib/b.js', 'Report.PDF',
    'node_modules/pkg/README.md', '.git/HEAD.md', 'dist/out.md', 'build/x.md', '.cache/c.md', '__pycache__/m.md', '.hidden/h.md', '.notes.md'])
    put(path.join(dir, p), 'x'.repeat(10));
  const { find } = agentTools(dir);
  let out = await find({ pattern: '*.md' });
  assert.match(out, /^3 matches for "\*\.md"/);
  for (const p of ['README.md', 'docs/guide.md', 'docs/api/ref.md']) assert.match(out, new RegExp(`^${p.replace('.', '\\.')}\\tfile\\t10 B\\t\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d$`, 'm'));
  for (const p of ['node_modules', '.git', 'dist/', 'build/', '.cache', '__pycache__', '.hidden', '.notes']) assert.ok(!out.includes(p), `excluded: ${p}`);
  ok('several files match "*.md": all listed with type, size and modified time');
  ok('node_modules, .git, dist, build, caches and hidden entries excluded by default');
  out = await find({ pattern: 'src/**/*.test.js' });
  assert.match(out, /^2 matches/); assert.match(out, /src\/a\.test\.js/); assert.match(out, /src\/lib\/b\.test\.js/);
  assert.match(await find({ pattern: 'report.pdf' }), /^1 match for/, 'case is ignored');
  assert.match(await find({ pattern: '*.{js,PDF}' }), /^4 matches/);
  assert.match(await find({ pattern: 'lib', dir: 'src' }), /^lib\/\tdir/m, 'folders are found too');
  assert.match(await find({ pattern: '*.md', include: ['node_modules'] }), /node_modules\/pkg\/README\.md/, 'include searches an excluded folder');
  assert.match(await find({ pattern: '*.md', hidden: true }), /\.notes\.md[\s\S]*|\.hidden\/h\.md/);
  assert.match(await find({ pattern: '*.zip' }), /^No files matching/);
  out = await find({ pattern: '*', limit: 2 });
  assert.equal(out.split('\n').filter((l) => /\t(file|dir)/.test(l)).length, 2);
  assert.match(out, /Stopped early: reached the limit of 2/);
  ok('glob patterns (**, {a,b}, case), folder scope, include, hidden, limit');
  // The walk stops at its entry budget too (bounded memory and time).
  const f2 = await findFiles(dir, '*', { maxEntries: 3 });
  assert.ok(f2.truncated && f2.visited <= 4 && f2.results.length <= 3);
  assert.equal(globToRegExp('a/**/b.js').test('a/b.js'), true);
  assert.equal(globToRegExp('*.js').test('a/b.js'), false, '* stays within one folder name');
  ok('the walk is bounded by entries as well as results');
}

// ---- 4. Path traversal, outside the workspace, outside home. ----
{
  const dir = ws('trav'), other = ws('other');
  const secretish = put(path.join(other, 'plan.txt'), 'other project\n');
  const { edit, find, asked } = agentTools(dir, { answer: null });
  await assert.rejects(edit({ path: '../../../../../../etc/hostname', action: 'replace', target: 'a', text: 'b' }), /Blocked for safety|doesn't exist/);
  if (fs.existsSync('/etc/hostname')) await assert.rejects(edit({ path: '../../../../../../etc/hostname', action: 'replace', target: 'a', text: 'b' }), /Blocked for safety: .*only write files inside your home folder/);
  await assert.rejects(find({ pattern: '*', dir: '../../../../../../etc' }), /Blocked for safety: .*outside your home folder/);
  await assert.rejects(find({ pattern: '*', dir: '/' }), /Blocked for safety/);
  await assert.rejects(find({ pattern: '*', dir: '~' }), /Blocked for safety/, 'never the whole home folder');
  // Elsewhere in home: a yes is needed for both. With no yes, nothing is searched or changed.
  await assert.rejects(edit({ path: '../other/plan.txt', action: 'replace', target: 'other', text: 'mine' }), /said no/);
  assert.equal(read(secretish), 'other project\n');
  await assert.rejects(find({ pattern: '*.txt', dir: '../other' }), /said no/);
  assert.equal(asked.length, 2);
  assert.match(asked[0], /Edit plan\.txt \(replace 1 line at line 1\)\?/);
  assert.match(asked[1], /outside the folder I'm working in/);
  const yes = agentTools(dir);
  await yes.edit({ path: '../other/plan.txt', action: 'replace', target: 'other', text: 'mine' });
  assert.equal(read(secretish), 'mine project\n', 'with the yes, it goes ahead');
  ok('path traversal out of home is blocked; elsewhere in home needs the user\'s yes');
}

// ---- 5. Symlink escapes and credential files. ----
{
  const dir = ws('links');
  const key = put(path.join(HOME, '.ssh', 'id_ed25519'), 'PRIVATE KEY\n');
  const env = put(path.join(dir, '.env'), 'API_KEY=sk-secret\n');
  put(path.join(HOME, '.aws', 'credentials'), '[default]\n');
  fs.symlinkSync(key, path.join(dir, 'innocent.txt'));
  fs.symlinkSync(path.join(HOME, '.ssh'), path.join(dir, 'keys'));
  fs.symlinkSync('/etc', path.join(dir, 'sys'));
  const { edit, find } = agentTools(dir);
  await assert.rejects(edit({ path: 'innocent.txt', action: 'replace', target: 'PRIVATE', text: 'x' }), /Blocked for safety: .*protected file/);
  await assert.rejects(edit({ path: 'keys/id_ed25519', action: 'replace', target: 'PRIVATE', text: 'x' }), /Blocked for safety/);
  await assert.rejects(edit({ path: '.env', action: 'replace', target: 'sk-secret', text: 'x' }), /Blocked for safety/);
  await assert.rejects(edit({ path: '~/.aws/credentials', action: 'replace', target: 'default', text: 'x' }), /Blocked for safety/);
  if (fs.existsSync('/etc/hostname')) await assert.rejects(edit({ path: 'sys/hostname', action: 'replace', target: 'a', text: 'b' }), /Blocked for safety/);
  assert.equal(read(key), 'PRIVATE KEY\n'); assert.equal(read(env), 'API_KEY=sk-secret\n');
  ok('symlink to a key file, through a linked folder, .env, ~/.aws, /etc: edits blocked, files intact');
  let out = await find({ pattern: '*', hidden: true });
  assert.ok(!/innocent\.txt|\.env/.test(out), 'links to keys and .env files are not listed');
  assert.ok(!/^keys/m.test(out), 'a link into ~/.ssh is not listed either');
  assert.match(out, /^sys\tlink/m, 'a link to a folder is listed as a link');
  assert.ok(!/id_ed25519|hostname|passwd/.test(out), 'linked folders are never entered');
  assert.match(out, /protected or unreadable entries were skipped/);
  out = await find({ pattern: 'id_*', hidden: true });
  assert.match(out, /^No files matching/);
  await assert.rejects(find({ pattern: '*', dir: '~/.ssh' }), /Blocked for safety: .*passwords or keys/);
  await assert.rejects(find({ pattern: '*', dir: 'keys' }), /Blocked for safety/, 'nor through a link to it');
  ok('find_files skips credential files, never follows linked folders, and refuses key folders');
}

// ---- 6. Unauthorized writes and policies kept. ----
{
  const dir = ws('policy'), f = put(path.join(dir, 'a.txt'), 'one\n');
  const off = agentTools(dir, { allow: false });
  await assert.rejects(off.edit({ path: f, action: 'replace', target: 'one', text: 'two' }), /Allow File Edits/i);
  assert.equal(read(f), 'one\n');
  assert.match(await off.find({ pattern: '*.txt' }), /a\.txt/, 'finding files reads only, like list_files: allowed with edits off');
  const rc = put(path.join(HOME, '.bashrc'), 'export A=1\n');
  await assert.rejects(agentTools(dir).edit({ path: rc, action: 'replace', target: 'A=1', text: 'A=2' }), /Blocked for safety: .*protected/);
  assert.equal(read(rc), 'export A=1\n');
  // The chat (no folder of its own): every edit of an existing file asks, as write_file's overwrite does.
  const asked = [];
  const { tools } = createTools({ ...base, allowActions: () => true, ask: async (o) => { asked.push(o.placeholder); return 'Allow'; }, workdir: HOME, editBackupDir: backups });
  await tools.find((t) => t.name === 'read_file').execute({ path: f });
  await tools.find((t) => t.name === 'edit_file').execute({ path: f, action: 'replace', target: 'one', text: 'two' });
  assert.equal(asked.length, 1); assert.equal(read(f), 'two\n');
  assert.deepEqual(redactArgs('edit_file', { path: f, action: 'replace', target: 'sk-secret-value', text: 'hunter2' }), { path: f, action: 'replace', target: '[15 chars]', text: '[7 chars]' });
  ok('edits off, startup files, the chat\'s yes, and logs without file text');
}

// ---- 7. Rollback after a failed write; a file changed mid-edit. ----
{
  const dir = ws('rollback'), f = put(path.join(dir, 'data.txt'), 'original contents\n');
  const before = fs.readFileSync(f);
  const boom = async (p, bytes) => { fs.writeFileSync(p, bytes.subarray(0, 3)); throw new Error('disk full'); };
  await assert.rejects(safeWrite(f, before, Buffer.from('new contents\n'), { backupDir: backups, writeHook: boom }), /disk full/);
  assert.equal(read(f), 'original contents\n', 'a failed temp-file write leaves the original');
  assert.deepEqual(fs.readdirSync(dir), ['data.txt'], 'and no temporary file behind');
  // A file with a hard link is written in place; a failure there is put back from the backup.
  fs.linkSync(f, path.join(dir, 'hard.txt'));
  await assert.rejects(safeWrite(f, before, Buffer.from('new contents\n'), { backupDir: backups, writeHook: boom }), /disk full/);
  assert.equal(read(f), 'original contents\n', 'a failed in-place write is rolled back');
  await safeWrite(f, before, Buffer.from('new contents\n'), { backupDir: backups });
  assert.equal(read(path.join(dir, 'hard.txt')), 'new contents\n', 'hard links stay linked');
  await assert.rejects(safeWrite(f, before, Buffer.from('x'), { backupDir: backups }), /changed while the edit was being made/);
  assert.equal(read(f), 'new contents\n');
  const baks = fs.readdirSync(backups).filter((n) => n.endsWith('.bak'));
  assert.ok(baks.some((n) => fs.readFileSync(path.join(backups, n), 'utf8') === 'original contents\n'), 'the original is in the backups');
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(backups, baks[0])).mode & 0o777, 0o600, 'backups are private to the user');
  // Through the tool, a hard-linked file is refused (its other name could be a key file).
  await assert.rejects(agentTools(dir).edit({ path: f, action: 'replace', target: 'new', text: 'x' }), /hard links/);
  assert.equal(read(f), 'new contents\n');
  // Windows: a rename over a file another process has open fails with EPERM for a moment; it's tried again.
  {
    const { renameRetrying } = await import('../filetools.mjs');
    let n = 0;
    await renameRetrying('a', 'b', { waitMs: 1, rename: async () => { if (++n < 4) { const e = new Error('EPERM: operation not permitted, rename'); e.code = 'EPERM'; throw e; } } });
    assert.equal(n, 4, 'succeeded on the 4th try');
    n = 0;
    await assert.rejects(renameRetrying('a', 'b', { tries: 3, waitMs: 1, rename: async () => { n++; const e = new Error('EPERM'); e.code = 'EPERM'; throw e; } }), /EPERM/);
    assert.equal(n, 3, 'gives up after its tries');
    n = 0;
    await assert.rejects(renameRetrying('a', 'b', { waitMs: 1, rename: async () => { n++; const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e; } }), /ENOENT/);
    assert.equal(n, 1, 'other errors aren\'t retried');
  }
  ok('rollback after a failed modification; a file changed mid-edit is not overwritten');
  assert.equal(planEdit('a\nb\n', { action: 'insert_after', target: 'a\n', text: 'x\n' }).text, 'a\nx\nb\n');
}

// ---- 8. Parallel agents: separate processes (as background agents are) editing the same and different files. ----
{
  const dir = ws('parallel'), shared = put(path.join(dir, 'shared.txt'), 'START\n');
  for (let i = 0; i < 4; i++) put(path.join(dir, `own${i}.txt`), `file ${i}\nEND\n`);
  const script = path.join(os.tmpdir(), `clu-edit-agent-${process.pid}.mjs`);
  fs.writeFileSync(script, `import { createTools } from ${JSON.stringify(pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../tools.mjs')).href)};
const [dir, i, backups] = process.argv.slice(2);
const { tools } = createTools({ allowActions: () => true, ui: () => {}, openUrl: () => {}, onCommitments: () => {}, showList: () => {}, fmtWhen: String, commitmentsText: () => '', userName: 'T', ask: async () => 'Allow', workdir: dir, own: dir, editBackupDir: backups });
const edit = tools.find((t) => t.name === 'edit_file');
const read = tools.find((t) => t.name === 'read_file');
await read.execute({ path: 'shared.txt' }); await read.execute({ path: 'own' + i + '.txt' });
const out = [];
for (let k = 0; k < 5; k++) out.push(await edit.execute({ path: 'shared.txt', action: 'insert_after', target: 'START\\n', text: 'agent ' + i + ' line ' + k + '\\n' }).then(() => 'ok', (e) => e.message));
out.push(await edit.execute({ path: 'own' + i + '.txt', action: 'insert_before', target: 'END', text: 'by agent ' + i + '\\n' }).then(() => 'ok', (e) => e.message));
console.log(JSON.stringify(out));`);
  const runs = await Promise.all([0, 1, 2, 3].map((i) => new Promise((res) => {
    const c = spawn(process.execPath, [script, dir, String(i), backups], { env: process.env });
    let o = '', e = ''; c.stdout.on('data', (d) => (o += d)); c.stderr.on('data', (d) => (e += d));
    c.on('close', (code) => res({ code, o, e }));
  })));
  fs.rmSync(script, { force: true });
  for (const r of runs) { assert.equal(r.code, 0, r.e); assert.deepEqual(JSON.parse(r.o), ['ok', 'ok', 'ok', 'ok', 'ok', 'ok']); }
  const lines = read(shared).split('\n').filter(Boolean);
  assert.equal(lines[0], 'START'); assert.equal(lines.length, 21, '20 edits from 4 processes, none lost');
  for (let i = 0; i < 4; i++) for (let k = 0; k < 5; k++) assert.ok(lines.includes(`agent ${i} line ${k}`));
  for (let i = 0; i < 4; i++) assert.equal(read(path.join(dir, `own${i}.txt`)), `file ${i}\nby agent ${i}\nEND\n`);
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.includes('.clu-edit-')), [], 'no temporary files left');
  assert.deepEqual(fs.readdirSync(path.join(backups, 'locks')), [], 'no locks left');
  // Within one process too (the chat's tools run sequentially, but two agents' calls may overlap).
  const { edit } = agentTools(dir);
  await Promise.all([0, 1, 2, 3, 4].map((k) => edit({ path: 'shared.txt', action: 'insert_before', target: 'START', text: `same ${k}\n` })));
  assert.equal(read(shared).split('\n').filter(Boolean).length, 26);
  ok('4 agent processes x 5 edits to one file plus their own files: all applied, nothing corrupted');
}

// ---- 8b. Interrupted writes: an editing process killed at random moments. ----
{
  const dir = ws('killed');
  const oldText = `HEADER\n${'a'.repeat(3 << 20)}\nFOOTER\n`, newText = oldText.replace('HEADER', 'HEADER2');
  const f = put(path.join(dir, 'big.txt'), oldText);
  const script = path.join(os.tmpdir(), `clu-edit-kill-${process.pid}.mjs`);
  fs.writeFileSync(script, `import { createTools } from ${JSON.stringify(pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../tools.mjs')).href)};
const [dir, backups] = process.argv.slice(2);
const { tools, nextTurn } = createTools({ allowActions: () => true, ui: () => {}, openUrl: () => {}, onCommitments: () => {}, showList: () => {}, fmtWhen: String, commitmentsText: () => '', userName: 'T', ask: async () => 'Allow', workdir: dir, own: dir, editBackupDir: backups });
const edit = tools.find((t) => t.name === 'edit_file');
await tools.find((t) => t.name === 'read_file').execute({ path: 'big.txt' });
process.stdout.write('ready\\n');
for (;;) {
  nextTurn(); await edit.execute({ path: 'big.txt', action: 'replace', target: 'HEADER\\n', text: 'HEADER2\\n' }).catch(() => {});
  nextTurn(); await edit.execute({ path: 'big.txt', action: 'replace', target: 'HEADER2\\n', text: 'HEADER\\n' }).catch(() => {});
}`);
  const states = { old: 0, new: 0 };
  for (let i = 0; i < 12; i++) {
    const c = spawn(process.execPath, [script, dir, backups], { env: process.env });
    await new Promise((r) => c.stdout.once('data', r));
    await new Promise((r) => setTimeout(r, 20 + Math.floor(Math.random() * 400)));
    c.kill('SIGKILL');
    await new Promise((r) => c.once('exit', r));
    const now = read(f);
    assert.ok(now === oldText || now === newText, `after kill ${i + 1}, the file is whole (old or new), never partial`);
    states[now === oldText ? 'old' : 'new']++;
  }
  fs.rmSync(script, { force: true });
  // The next edit goes ahead at once (a dead process's lock doesn't block it) and clears its leftover temporary files.
  const t0 = Date.now();
  const { edit } = agentTools(dir);
  const target = read(f).startsWith('HEADER2') ? 'HEADER2\n' : 'HEADER\n';
  await edit({ path: f, action: 'replace', target, text: 'DONE\n' });
  assert.ok(Date.now() - t0 < 5000, `edit after the kills took ${Date.now() - t0} ms`);
  assert.ok(read(f).startsWith('DONE\n') && read(f).endsWith('FOOTER\n'));
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.includes('.clu-edit-')), [], 'leftover temporary files from killed writes are removed');
  ok(`12 editing processes killed mid-edit (${states.old} left old, ${states.new} new): never a partial file; no stuck lock`);
}

// ---- 9. Which agents get which tools. ----
{
  const all = ['read_file', 'list_files', 'search_files', 'write_file', 'run_command', 'web_search', 'web_fetch', 'find_files', 'edit_file', 'draw', 'take_screenshot'].map((name) => ({ name }));
  const names = (type) => toolsFor(type, all).map((t) => t.name);
  const by = Object.fromEntries(SUBAGENTS.map((s) => [s.id, names(s.type)]));
  for (const id of ['builder', 'writer', 'archivist']) { assert.ok(by[id].includes('edit_file')); assert.ok(by[id].includes('find_files')); }
  for (const id of ['scout', 'reviewer', 'tidier']) { assert.ok(!by[id].includes('edit_file'), `${id} has no edit_file`); assert.ok(by[id].includes('find_files')); }
  assert.equal(SUBAGENTS.length, 6);
  assert.deepEqual(Object.keys(TYPE_TOOLS).sort(), ['maker', 'organizer', 'researcher']);
  const { tools } = createTools({ ...base, allowActions: () => true, ask: noop });
  assert.ok(tools.some((t) => t.name === 'edit_file') && tools.some((t) => t.name === 'find_files'), 'the chat (primary agent) has both');
  const { LITE_TOOLS } = await import('../lite.mjs');
  assert.ok(!LITE_TOOLS.has('edit_file') && !LITE_TOOLS.has('find_files'), 'Lite mode is unchanged');
  ok('Builder and Writer edit; Scout, Reviewer and Tidier only find; the chat has both; Lite unchanged');
}

console.log(`edit/find tools: ${passed} checks passed`);
