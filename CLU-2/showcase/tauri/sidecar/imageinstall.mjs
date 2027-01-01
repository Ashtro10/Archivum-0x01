// CLU: installing the image engine, only with the user's yes (it is a large download), into Data/imagegen:
// - stable-diffusion.cpp's sd-cli (MIT), from its latest GitHub release: the Vulkan build on Windows when the computer
//   has a graphics chip with a Vulkan driver (AMD Radeon, Intel, NVIDIA), else the CPU (AVX2) build; each file checked
//   against the SHA-256 digest GitHub publishes for it;
// - Stable Diffusion 1.5, Q4_0 GGUF (CreativeML OpenRAIL-M), LCM-LoRA for SD 1.5 (OpenRAIL++) and TAESD (MIT), at
//   pinned revisions, each checked against a pinned SHA-256.
// Measured on 4 CPU cores with these files: a 512x512 picture in 41 s, its first preview at 11 s, 2.2 GB of memory.
// Nothing is downloaded without the yes; a failed or cancelled download leaves nothing half-written behind.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { cpuFeatures } from './hardware.mjs';
import path from 'node:path';

export const MODEL_FILES = [
  { name: 'model', dest: 'models/sd15-q4_0.gguf', size: 1566768416, sha256: 'b8944e9fe0b69b36ae1b5bb0185b3a7b8ef14347fe0fa9af6c64c4829022261f', licence: 'CreativeML OpenRAIL-M',
    url: 'https://huggingface.co/second-state/stable-diffusion-v1-5-GGUF/resolve/031b5f5df991/stable-diffusion-v1-5-pruned-emaonly-Q4_0.gguf' },
  { name: 'LCM-LoRA', dest: 'lora/lcm-lora-sdv1-5.safetensors', size: 134621556, sha256: '8f90d840e075ff588a58e22c6586e2ae9a6f7922996ee6649a7f01072333afe4', licence: 'OpenRAIL++',
    url: 'https://huggingface.co/latent-consistency/lcm-lora-sdv1-5/resolve/cf2fced511db/pytorch_lora_weights.safetensors' },
  { name: 'TAESD', dest: 'taesd.safetensors', size: 9793292, sha256: 'db169d69145ec4ff064e49d99c95fa05d3eb04ee453de35824a6d0f325513549', licence: 'MIT',
    url: 'https://huggingface.co/madebyollin/taesd/resolve/614f76814bbe/diffusion_pytorch_model.safetensors' },
];
export const RELEASES = 'https://api.github.com/repos/leejet/stable-diffusion.cpp/releases/latest';

/** Which build of sd-cli suits this computer: a release asset's name pattern. */
export function buildFor({ platform = process.platform, arch = process.arch, vulkan = false, cpu = null } = {}) {
  // Several names each, best first (release archives have been named differently over time).
  // The CPU build that suits the CPU (hardware.mjs cpuFeatures): AVX-512, AVX2, AVX or none; unknown: AVX2 first as before.
  if (platform === 'win32' && !vulkan) {
    const order = cpu?.avx512f ? ['avx512', 'avx2', 'avx', 'noavx'] : cpu?.avx2 || !cpu || cpu.source?.startsWith('unknown') ? ['avx2', 'avx', 'noavx'] : cpu.avx ? ['avx', 'noavx'] : ['noavx'];
    return { variant: `cpu-${order[0]}`, res: [...order.map((o) => new RegExp(`win-${o}-x64\\.zip$`, 'i')), /win-cpu-x64\.zip$/i] };
  }
  if (platform === 'win32') return vulkan ? { variant: 'vulkan', res: [/win-vulkan-x64\.zip$/i, /win.*vulkan.*x64.*\.zip$/i] } : { variant: 'cpu', res: [/win-avx2-x64\.zip$/i, /win-cpu-x64\.zip$/i, /win-avx-x64\.zip$/i, /win-noavx-x64\.zip$/i, /win.*(avx2|cpu).*x64.*\.zip$/i] };
  if (platform === 'darwin') return { variant: 'metal', res: [/Darwin-macOS.*arm64.*\.zip$/i, /macos.*arm64.*\.zip$/i] };
  if (platform === 'linux' && arch === 'x64') return { variant: 'cpu', res: [/Linux-Ubuntu.*x86_64\.zip$/i, /linux.*x86_64.*\.zip$/i, /linux.*x64.*\.zip$/i] };
  return null;
}
const run = (cmd, args, ms = 20_000) => new Promise((res) => execFile(cmd, args, { timeout: ms, windowsHide: true, maxBuffer: 4 << 20 }, (e, out) => res(e ? '' : String(out))));
/** Windows: a graphics chip that normally has a Vulkan driver, and the Vulkan loader present. */
export async function hasVulkan({ platform = process.platform, runFn = run, exists = fs.existsSync } = {}) {
  if (platform !== 'win32') return false;
  const sys = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'vulkan-1.dll');
  if (!exists(sys)) return false;
  const gpus = await runFn('powershell', ['-NoProfile', '-NonInteractive', '-Command', '(Get-CimInstance Win32_VideoController).Name']);
  return /radeon|amd|nvidia|geforce|intel.*(arc|iris|uhd)/i.test(gpus) && !/basic (render|display)/i.test(gpus);
}

/** The plan: what will be downloaded (names, sizes, licences), for the user's yes. fetchImpl: for tests. */
export async function plan({ fetchImpl = fetch, platform = process.platform, arch = process.arch, vulkan = null } = {}) {
  const b = buildFor({ platform, arch, vulkan: vulkan ?? await hasVulkan({ platform }), cpu: platform === process.platform ? await cpuFeatures({ platform }).catch(() => null) : null });
  if (!b) throw new Error(`There is no stable-diffusion.cpp build for ${platform} ${arch}.`);
  const r = await fetchImpl(RELEASES, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'CLU' } });
  if (!r.ok) throw new Error(`Couldn't read stable-diffusion.cpp's latest release (HTTP ${r.status}).`);
  const rel = await r.json(), names = (rel.assets ?? []).map((a) => a.name);
  const asset = b.res.map((re) => (rel.assets ?? []).find((a) => re.test(a.name))).find(Boolean);
  if (!asset) throw new Error(`stable-diffusion.cpp's latest release (${rel.tag_name}) has no ${b.variant} build for this computer (its files: ${names.join(', ').slice(0, 600)}).`);
  const digest = /^sha256:([0-9a-f]{64})$/i.exec(asset.digest ?? '')?.[1];
  if (!digest) throw new Error(`stable-diffusion.cpp's ${asset.name} has no published SHA-256, so it can't be checked: not installed.`);
  const program = { name: `stable-diffusion.cpp ${rel.tag_name} (${b.variant})`, dest: `download/${asset.name}`, size: asset.size, sha256: digest.toLowerCase(), licence: 'MIT', url: asset.browser_download_url, unzip: true };
  const files = [program, ...MODEL_FILES];
  return { variant: b.variant, release: rel.tag_name, files, bytes: files.reduce((n, f) => n + f.size, 0) };
}
export const describe = (p) => `${(p.bytes / 1e9).toFixed(2)} GB: ${p.files.map((f) => `${f.name} (${f.size >= 1e9 ? `${(f.size / 1e9).toFixed(2)} GB` : `${Math.round(f.size / 1e6)} MB`}, ${f.licence})`).join(', ')}`;

/** Downloads one file to dest (via a .part file), checking size and SHA-256. onBytes(n) as it arrives. */
export async function download(f, dest, { fetchImpl = fetch, signal, onBytes = () => {} } = {}) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (fs.existsSync(dest) && fs.statSync(dest).size === f.size && (await sha256File(dest)) === f.sha256) return dest; // already there
  const part = `${dest}.part`;
  const r = await fetchImpl(f.url, { signal, headers: { 'user-agent': 'CLU' } });
  if (!r.ok || !r.body) throw new Error(`Downloading ${f.name} failed (HTTP ${r.status}).`);
  const h = createHash('sha256'), out = fs.createWriteStream(part);
  let n = 0;
  try {
    for await (const chunk of r.body) { h.update(chunk); n += chunk.length; if (!out.write(chunk)) await new Promise((res) => out.once('drain', res)); onBytes(n); }
    await new Promise((res, rej) => out.end((e) => (e ? rej(e) : res())));
  } catch (e) { out.destroy(); fs.rmSync(part, { force: true }); throw e; }
  const sum = h.digest('hex');
  if (n !== f.size || sum !== f.sha256) { fs.rmSync(part, { force: true }); throw new Error(`${f.name} didn't match its published checksum (${n} bytes, sha256 ${sum.slice(0, 12)}…): not installed.`); }
  fs.renameSync(part, dest);
  return dest;
}
export async function sha256File(file) {
  const h = createHash('sha256');
  for await (const c of fs.createReadStream(file)) h.update(c);
  return h.digest('hex');
}
/** The program in dir, or in a folder up to two levels down (release archives differ), or null. */
export function findProgram(dir, names = ['sd-cli.exe', 'sd.exe', 'sd-cli', 'sd']) {
  const walk = (d, depth) => {
    for (const n of names) { const f = path.join(d, n); try { if (fs.statSync(f).isFile()) return f; } catch {} }
    if (depth <= 0) return null;
    let ents = []; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch {}
    for (const e of ents) if (e.isDirectory() && !['models', 'lora', 'download'].includes(e.name)) { const f = walk(path.join(d, e.name), depth - 1); if (f) return f; }
    return null;
  };
  return walk(dir, 2);
}
/** How a zip is unpacked here, best first. On Windows, its own tar.exe by full path (reads zip; a "tar" found first on
 *  PATH can be Git's GNU tar, which doesn't: found on Windows CI), then PowerShell's Expand-Archive. */
export function unzipTries(zip, dir, platform = process.platform, env = process.env) {
  if (platform === 'win32') {
    const sys = path.win32.join(env.SystemRoot || env.windir || 'C:\\Windows', 'System32');
    return [[path.win32.join(sys, 'tar.exe'), ['-xf', zip, '-C', dir]],
      [path.win32.join(sys, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', 'Expand-Archive -LiteralPath $args[0] -DestinationPath $args[1] -Force', zip, dir]]];
  }
  return [['unzip', ['-o', '-q', zip, '-d', dir]], ['python3', ['-I', '-c', 'import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])', zip, dir]]];
}
async function unzip(zip, dir, platform = process.platform) {
  fs.mkdirSync(dir, { recursive: true });
  const why = [];
  for (const [cmd, args] of unzipTries(zip, dir, platform)) {
    const err = await new Promise((res) => execFile(cmd, args, { timeout: 300_000, windowsHide: true }, (e, _o, se) => res(e ? `${path.basename(cmd)}: ${String(se || e.message).trim().slice(0, 200)}` : null)));
    if (!err) return;
    why.push(err);
  }
  throw new Error(`Couldn't unpack the image program (${why.join('; ')}).`);
}

/**
 * Installs into <dataDir>/imagegen, only after confirm(text) says yes. onProgress({ file, done, of }) as it goes.
 * → { installed: true, variant, release, bin } or { installed: false, why }.
 */
export async function install({ dataDir, confirm, onProgress = () => {}, signal, fetchImpl = fetch, platform = process.platform, arch = process.arch, vulkan = null, log = () => {} }) {
  const p = await plan({ fetchImpl, platform, arch, vulkan });
  if (!(await confirm(`Download the image engine for pictures made on this computer? ${describe(p)}.`))) return { installed: false, why: 'declined' };
  const dir = path.join(dataDir, 'imagegen');
  let done = 0;
  for (const f of p.files) {
    if (signal?.aborted) return { installed: false, why: 'cancelled' };
    const dest = path.join(dir, f.dest), base = done;
    await download(f, dest, { fetchImpl, signal, onBytes: (n) => onProgress({ file: f.name, done: base + n, of: p.bytes }) });
    done += f.size;
    if (f.unzip) { await unzip(dest, dir, platform); fs.rmSync(dest, { force: true }); }
    log('image_install_file', { file: f.name, bytes: f.size });
  }
  const bin = findProgram(dir);
  if (!bin) return { installed: false, why: "the program wasn't in the release's archive" };
  if (platform !== 'win32') { try { fs.chmodSync(bin, 0o755); } catch {} }
  return { installed: true, variant: p.variant, release: p.release, bin };
}
