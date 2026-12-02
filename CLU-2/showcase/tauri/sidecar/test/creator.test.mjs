// CLU 2: the creator is Ashtro, everywhere the project names its creator, and the old creator identity doesn't come
// back. Scans every text file in CLU-2/ for it, with the few exceptions that are needed (listed below, each with why),
// and checks the places that state the creator. Run: npm test
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..'); // CLU-2/
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');
const ok = (m) => console.log(`  ok ${m}`);

// 1. Nowhere: the old creator's name, handle, sites, social accounts, email, referral code or repository as the
//    project's own.
const OLD = /Ken ?Kai\b|\bKen\b|kenkais\.com|kenkaidoesai|ggkenkai|skool\.com\/kenkai|fpr=o3gtlu|KenKaiii\/Roamies/;
// Needed exceptions: the AGPL provenance notice (the licence requires naming what CLU 2 was modified from), and this
// test. Package names (@kenkaiiii/gg-agent and the rest) are code dependencies and don't match OLD; nor does the
// keychain service id kept so saved keys still open (com.kenkai.roamies).
const ALLOWED = new Map([
  ['UPSTREAM.md', /^\| Desktop app \(this folder\)[^\n]*https:\/\/github\.com\/KenKaiii\/Roamies[^\n]*AGPL-3\.0-only \|$/],
  ['showcase/tauri/sidecar/test/creator.test.mjs', null],
]);
// The project's own files: what git tracks. Downloaded and built things (the bundled Python, node_modules, dist) are
// third-party or generated, and keep their own authors' credits.
const TEXT = /\.(m?js|cjs|ts|json|md|html|css|rs|toml|swift|ya?ml|sh|py|txt|nsi|nsh|xml|plist|desktop)$/i;
const tracked = execFileSync('git', ['ls-files', '-z', '--', '.'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 }).split('\0').filter(Boolean);
const files = tracked.filter((f) => TEXT.test(f) && !f.endsWith('package-lock.json')).map((f) => path.join(ROOT, f));
assert.ok(files.length > 200, `scanned the project (${files.length} files)`);
const found = [];
for (const f of files) {
  const rel = path.relative(ROOT, f).replaceAll('\\', '/');
  const allowed = ALLOWED.get(rel);
  if (allowed === null) continue;
  readFileSync(f, 'utf8').split(/\r?\n/).forEach((line, i) => {
    if (OLD.test(line) && !(allowed && allowed.test(line))) found.push(`${rel}:${i + 1}: ${line.trim().slice(0, 120)}`);
  });
}
assert.deepEqual(found, [], 'the old creator identity appears nowhere outside the provenance notice');
ok(`no old creator identity in ${files.length} files`);

// 2. The creator, in one place (panel/creator.js), and the panel reads it.
{
  const ctx = { module: { exports: {} } };
  vm.runInNewContext(read('showcase/panel/creator.js'), ctx);
  const C = ctx.module.exports.CREATOR;
  assert.equal(C.name, 'Ashtro'); assert.equal(C.role, 'Creator of CLU 2');
  assert.ok(Object.isFrozen(C), 'not changed at run time');
  // The avatar: the supplied picture, as it was given (a PNG; its checksum recorded in TEST-REPORT.md).
  const png = readFileSync(path.join(ROOT, 'showcase/panel', C.avatar));
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], 'a PNG');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1332, 1332], 'square, 1332 × 1332');
  assert.deepEqual(Object.keys(C.sizes), ['card', 'small']);
  const html = read('showcase/panel/index.html'), js = read('showcase/panel/panel.js'), css = read('showcase/panel/panel.css');
  assert.ok(html.indexOf('creator.js') < html.indexOf('panel.js'), 'creator.js loads before the panel');
  assert.match(html, /<p class="by" id="by">By Ashtro<\/p>/);
  assert.match(js, /el\('img', \{ className: `creator-avatar \$\{size\}`, src: CREATOR\.avatar, alt: CREATOR\.avatarAlt/, 'the picture comes from CREATOR');
  assert.match(js, /img\.addEventListener\('error', \(\) => img\.replaceWith\(tile\(\)\)/, 'a missing picture shows the placeholder');
  assert.match(js, /if \(!CREATOR\.avatar\) return tile\(\);/);
  assert.match(js, /el\('span', \{\}, CREATOR\.name, el\('small', \{ textContent: CREATOR\.role \}\)\)/);
  assert.match(css, /\.creator-avatar \{[^}]*object-fit: contain;[^}]*image-rendering: pixelated;/, 'pixel art kept sharp and in proportion');
  assert.ok(!/creatorAvatar|CREATOR\./.test(read('showcase/roamies/people.js')), 'drawn looks are separate from the creator');
  ok('creator.js: Ashtro, the supplied avatar, read by the About card and the by-line');
}

// 3. What the app and its metadata say about who made it.
{
  const side = read('showcase/tauri/sidecar/sidekick.mjs'), about = read('showcase/tauri/sidecar/about.mjs'), lite = read('showcase/tauri/sidecar/lite.mjs');
  assert.match(side, /an app made by Ashtro \(Mac, Windows and Linux\)/);
  assert.match(lite, /a desktop app made by Ashtro\./);
  assert.match(about, /By Ashtro under the name/); assert.match(about, /CLU 2 is made by Ashtro \(github\.com\/Ashtro10\/Archivum-0x01\)/);
  const conf = JSON.parse(read('showcase/tauri/src-tauri/tauri.conf.json'));
  assert.equal(conf.bundle.copyright, 'CLU 2 by Ashtro. AGPL-3.0-only.');
  assert.ok(conf.plugins.updater.endpoints.every((u) => u.startsWith('https://github.com/Ashtro10/')), 'no feed of the original app');
  assert.match(side, /const UPDATES_ON = false;/, 'update checks off until CLU 2 has its own signed feed');
  assert.match(read('showcase/tauri/src-tauri/Cargo.toml'), /repository = "https:\/\/github\.com\/Ashtro10\/Archivum-0x01"/);
  assert.match(read('README.md'), /CLU 2 by Ashtro/);
  ok('prompts, About text, installer copyright, repository links and README name Ashtro');
}
console.log('creator identity tests: passed');
