// CLU: installing the image engine (imageinstall.mjs) and making pictures with it (imagegen.mjs). With a stand-in
// server: nothing is downloaded without a yes; each file is checked against its SHA-256 and a wrong one leaves
// nothing behind; a release build with no published digest is refused; the right build is chosen per computer. With
// the real program and model (CLU_SD_DIR: a folder laid out as Data/imagegen), a real picture, its preview and timing.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MODEL_FILES, buildFor, describe, download, findProgram, install, plan } from '../imageinstall.mjs';
import { createImageGen, find, sdArgs } from '../imagegen.mjs';

const ok = (m) => console.log(`  ok ${m}`);
assert.deepEqual([buildFor({ platform: 'win32', vulkan: true }).variant, buildFor({ platform: 'win32', vulkan: false }).variant, buildFor({ platform: 'linux', arch: 'x64' }).variant], ['vulkan', 'cpu-avx2', 'cpu']);
assert.deepEqual(['avx512', 'avx', 'noavx'].map((k, i) => buildFor({ platform: 'win32', cpu: [{ avx512f: true, avx2: true }, { avx: true }, {}][i] }).variant), ['cpu-avx512', 'cpu-avx', 'cpu-noavx'], 'the CPU build that suits the CPU');
assert(buildFor({ platform: 'win32', vulkan: true }).res.some((re) => re.test('sd-master-400a530-bin-win-vulkan-x64.zip'))); assert(!buildFor({ platform: 'win32', vulkan: false }).res.some((re) => re.test('sd-master-400a530-bin-win-vulkan-x64.zip')));
assert(buildFor({ platform: 'win32', vulkan: false }).res.some((re) => re.test('sd-master-1352-400a530-bin-win-cpu-x64.zip')), 'other names for the CPU build');
assert(MODEL_FILES.every((f) => /^[0-9a-f]{64}$/.test(f.sha256) && f.size > 0 && /\/resolve\/[0-9a-f]{12}\//.test(f.url)), 'models pinned by revision and SHA-256');
ok('the build fits the computer (Vulkan on Windows with a Vulkan graphics chip, else the CPU build); models pinned by revision and SHA-256');

// A stand-in for GitHub and Hugging Face.
const zipBytes = Buffer.from('PK-stand-in'), body = (b) => ({ ok: true, status: 200, body: (async function* () { yield b; })() });
const sha = (b) => createHash('sha256').update(b).digest('hex');
const files = new Map(MODEL_FILES.map((f) => [f.url, Buffer.alloc(16, f.name)]));
const realSizes = MODEL_FILES.map((f) => f.size);
MODEL_FILES.forEach((f) => { const b = files.get(f.url); f.size = b.length; f.sha256 = sha(b); }); // (the stand-in's bytes, for this test only)
const release = (digest = `sha256:${sha(zipBytes)}`) => ({ tag_name: 'master-400a530', assets: [{ name: 'sd-master-400a530-bin-Linux-Ubuntu-24.04-x86_64.zip', size: zipBytes.length, digest, browser_download_url: 'https://example/sd.zip' }] });
let asked = 0;
const fetchFor = (rel) => async (url) => (url.includes('api.github.com') ? { ok: true, status: 200, json: async () => rel } : url === 'https://example/sd.zip' ? body(zipBytes) : files.has(url) ? body(files.get(url)) : { ok: false, status: 404 });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-imginst-'));
const p = await plan({ fetchImpl: fetchFor(release()), platform: 'linux', arch: 'x64' });
assert.equal(p.files.length, 4); assert.match(describe(p), /stable-diffusion\.cpp master-400a530 \(cpu\).*MIT.*model.*CreativeML OpenRAIL-M.*LCM-LoRA.*OpenRAIL\+\+.*TAESD.*MIT/);
const no = await install({ dataDir: dir, confirm: async (t) => { asked++; assert.match(t, /^Download the image engine/); return false; }, fetchImpl: fetchFor(release()), platform: 'linux', arch: 'x64' });
assert.deepEqual(no, { installed: false, why: 'declined' }); assert.equal(asked, 1); assert(!fs.existsSync(path.join(dir, 'imagegen')), 'nothing downloaded on a no');
ok('the user is asked first, with every file, its size and licence; on a no nothing is downloaded');
await assert.rejects(plan({ fetchImpl: fetchFor(release('')), platform: 'linux', arch: 'x64' }), /no published SHA-256/);
await assert.rejects(plan({ fetchImpl: fetchFor({ tag_name: 't', assets: [{ name: 'odd.tar' }] }), platform: 'linux', arch: 'x64' }), /its files: odd\.tar/, 'no matching build: the release\'s files are named');
const bad = { ...MODEL_FILES[2], sha256: '0'.repeat(64) };
await assert.rejects(download(bad, path.join(dir, 'x', 't.safetensors'), { fetchImpl: fetchFor(release()) }), /didn't match its published checksum/);
assert.deepEqual(fs.readdirSync(path.join(dir, 'x')), [], 'nothing half-written left');
ok('a program with no published SHA-256 is refused; a file that doesn\'t match its checksum is removed');
const got = await download(MODEL_FILES[2], path.join(dir, 'y', 'taesd.safetensors'), { fetchImpl: fetchFor(release()) });
assert(fs.readFileSync(got).equals(files.get(MODEL_FILES[2].url)));
MODEL_FILES.forEach((f, i) => { f.size = realSizes[i]; });
fs.mkdirSync(path.join(dir, 'z', 'build', 'bin'), { recursive: true }); fs.writeFileSync(path.join(dir, 'z', 'build', 'bin', 'sd-cli'), '');
assert.equal(findProgram(path.join(dir, 'z')), path.join(dir, 'z', 'build', 'bin', 'sd-cli'));
ok('a matching file is kept; the program is found inside the unpacked release (two levels down)');

const a = sdArgs({ model: 'm.gguf', prompt: 'a cat', out: 'o.png', threads: 4, loraDir: '/l', taesd: '/t.safetensors', preview: 'o.preview.png' });
assert.deepEqual([a[a.indexOf('-p') + 1], a[a.indexOf('--steps') + 1], a[a.indexOf('--cfg-scale') + 1], a[a.indexOf('--sampling-method') + 1], a[a.indexOf('--preview') + 1]], ['a cat<lora:lcm-lora-sdv1-5:1>', '4', '1', 'lcm', 'tae']);
const slow = sdArgs({ model: 'm.gguf', prompt: 'a cat', out: 'o.png', threads: 4 });
assert.deepEqual([slow[slow.indexOf('--steps') + 1], slow.includes('--preview')], ['20', false]);
ok('with LCM-LoRA and TAESD: 4 steps, no guidance, the LCM sampler, previews; without them, 20 steps as before');

if (process.env.CLU_SD_DIR) {
  const data = path.dirname(process.env.CLU_SD_DIR), g = find({ dataDir: data });
  assert(g?.loraDir && g?.taesd, `the fast setup is found (${JSON.stringify(g)})`);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-imgout-')), gen = createImageGen({ where: () => find({ dataDir: data }), outDir: out, threads: Math.max(1, os.cpus().length) });
  const t0 = Date.now(); let previewAt = null, steps = [];
  const r = await gen.make({ prompt: 'a cinematic science-fiction scene, a lone astronaut on a red desert planet, two moons in a violet sky, dramatic light', width: 512, height: 512, seed: 42 },
    { onProgress: (s) => steps.push(s.step), onPreview: () => { previewAt ??= Date.now() - t0; } });
  const png = fs.readFileSync(r.file);
  assert.deepEqual([...png.subarray(1, 4)].map((c) => String.fromCharCode(c)).join(''), 'PNG'); assert.equal(png.readUInt32BE(16), 512);
  assert(previewAt != null && previewAt < r.ms, 'a preview came before the picture'); assert.deepEqual([...new Set(steps)], [1, 2, 3, 4]);
  assert(!fs.existsSync(r.file.replace(/\.png$/, '.preview.png')), 'the preview file is removed after');
  console.log(`  real picture: ${path.basename(r.file)} ${png.length} bytes, first preview ${(previewAt / 1000).toFixed(1)} s, finished ${(r.ms / 1000).toFixed(1)} s`);
  ok('with the real program and model: a 512x512 PNG, a preview before it, 4 steps');
  if (process.env.KEEP) console.log(r.file);
}
fs.rmSync(dir, { recursive: true, force: true });
{
  const { unzipTries } = await import('../imageinstall.mjs');
  const w = unzipTries('D:\\a\\x.zip', 'D:\\a\\out', 'win32', { SystemRoot: 'C:\\Windows' });
  assert.deepEqual(w.map((t) => t[0]), ['C:\\Windows\\System32\\tar.exe', 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe']);
  assert.deepEqual(w[1][1].slice(-2), ['D:\\a\\x.zip', 'D:\\a\\out'], 'the paths as arguments, not in the command text');
  ok("on Windows, Windows' own tar.exe by full path, then Expand-Archive (Git's tar on PATH can't read zip: found on Windows CI)");
}
if (process.env.CLU_SD_MODELS) {
  // The pinned sizes and checksums against the real files (a wrong size stopped the real install on Windows CI).
  // (Read from the source: this test replaced MODEL_FILES' values with its stand-in's above.)
  const { sha256File } = await import('../imageinstall.mjs');
  const src = fs.readFileSync(new URL('../imageinstall.mjs', import.meta.url), 'utf8');
  const pinned = [...src.matchAll(/\{ name: '([^']+)', dest: '([^']+)', size: (\d+), sha256: '([0-9a-f]{64})'/g)].map((m) => ({ name: m[1], dest: m[2], size: +m[3], sha256: m[4] }));
  assert.equal(pinned.length, 3);
  for (const f of pinned) {
    const local = path.join(process.env.CLU_SD_MODELS, f.dest.replace(/^models\//, ''));
    assert.equal(fs.statSync(local).size, f.size, `${f.name}: size`); assert.equal(await sha256File(local), f.sha256, `${f.name}: SHA-256`);
  }
  ok(`each pinned model file's size and SHA-256 match the real file (${pinned.length} checked)`);
}
console.log('image engine install tests: passed');
