// CLU: the hand-tracking runtime, ported from the original CLU's GesturePack.kt. Google MediaPipe Tasks Vision 0.10.14
// (Apache-2.0) and its hand landmark model, about 17.5 MB, so not shipped inside CLU: downloaded once, only when the
// owner presses Download, from the official sources (the npm registry tarball, checked against npm's published SHA-512
// integrity; the model from Google's model storage), every file checked against the SHA-256 pinned here, kept in CLU's
// data folder and served by CLU from then on, so hand tracking works offline. Nothing unverified is kept or served.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export const VERSION = '0.10.14';
export const TARBALL = 'https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-0.10.14.tgz';
export const TARBALL_SHA512 = 'vOifgZhkndgybdvoRITzRkIueWWSiCKuEUXXK6Q4FaJsFvRJuwgg++vqFUMlL0Uox62U5aEXFhHxlhV7Ja5e3Q==';
export const MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
export const FROM_TARBALL = Object.freeze({ 'package/vision_bundle.mjs': 'vision_bundle.mjs', 'package/wasm/vision_wasm_internal.js': 'vision_wasm_internal.js', 'package/wasm/vision_wasm_internal.wasm': 'vision_wasm_internal.wasm' });
export const FILES = Object.freeze([
  { name: 'vision_bundle.mjs', sha256: 'e77f281f9619150d937023c355bae170e9120e3b9e43f1e23a2a7bee07197669', size: 136_870 },
  { name: 'vision_wasm_internal.js', sha256: '9440cf0cc0cea21800e31581ec32aeedcc5fbf9df4509796bbc7d3f99e52ab9c', size: 209_826 },
  { name: 'vision_wasm_internal.wasm', sha256: 'f82a8e6c05e08a44cc9f9e7ec5f845935bcbb1b1500ebe8c2f4812fb4e2917dc', size: 9_423_986 },
  { name: 'hand_landmarker.task', sha256: 'fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1', size: 7_819_105 },
]);
export const TOTAL_BYTES = FILES.reduce((n, f) => n + f.size, 0);
export const LICENCE = 'Apache-2.0 (Google MediaPipe)';
export const TYPES = Object.freeze({ mjs: 'text/javascript', js: 'text/javascript', wasm: 'application/wasm', task: 'application/octet-stream' });
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

/** Reads the named entries out of a gzipped ustar archive (npm's tarballs); nothing else is kept. */
export function untar(tgz, names) {
  const tar = zlib.gunzipSync(tgz), out = new Map(), want = new Set(names);
  for (let off = 0; off + 512 <= tar.length && out.size < want.size;) {
    const h = tar.subarray(off, off + 512);
    if (h.every((b) => b === 0)) break;
    const str = (a, n) => h.subarray(a, a + n).toString('utf8').replace(/\0.*$/s, '');
    const prefix = str(345, 155), name = prefix ? `${prefix}/${str(0, 100)}` : str(0, 100);
    const size = parseInt(str(124, 12).trim() || '0', 8);
    if (!Number.isFinite(size) || size < 0) throw new Error('the archive is damaged');
    const body = off + 512;
    if (want.has(name)) out.set(name, tar.subarray(body, body + size));
    off = body + Math.ceil(size / 512) * 512;
  }
  return out;
}

export function createGesturePack({ dir, fetchImpl = fetch, log = () => {} }) {
  let progress = '', installing = null;
  const fileOf = (n) => path.join(dir(), n);
  /** Each file present at its pinned size and SHA-256. */
  function verified() {
    return FILES.every((f) => { try { const p = fileOf(f.name); return fs.statSync(p).size === f.size && sha256(fs.readFileSync(p)) === f.sha256; } catch { return false; } });
  }
  let checked = null; // the last verified() result, so status() doesn't hash 17 MB each time the panel draws
  function accept(name, bytes) {
    const pin = FILES.find((f) => f.name === name);
    const got = sha256(bytes);
    if (!pin || got !== pin.sha256 || bytes.length !== pin.size) throw new Error(`${name} does not match its pinned hash`);
    fs.mkdirSync(dir(), { recursive: true });
    const tmp = `${fileOf(name)}.part`;
    fs.writeFileSync(tmp, bytes);
    fs.renameSync(tmp, fileOf(name));
  }
  async function get(url, what) {
    const r = await fetchImpl(url, { redirect: 'follow', signal: AbortSignal.timeout(5 * 60_000) });
    if (!r.ok) throw new Error(`${what} answered HTTP ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  }
  return {
    status() {
      if (checked === null) checked = verified();
      return { installed: checked, installing: !!installing, version: VERSION, bytes: TOTAL_BYTES, progress, sources: [TARBALL, MODEL], licence: LICENCE, folder: dir() };
    },
    recheck() { checked = verified(); return checked; },
    /** Downloads and verifies; resolves to null on success or why it failed (nothing unverified is kept). */
    install() {
      installing ??= (async () => {
        try {
          progress = 'Downloading the MediaPipe runtime (npm, about 6 MB)…';
          const tgz = await get(TARBALL, 'The npm registry');
          if (crypto.createHash('sha512').update(tgz).digest('base64') !== TARBALL_SHA512) throw new Error("the runtime package does not match npm's published integrity");
          const files = untar(tgz, Object.keys(FROM_TARBALL));
          for (const [p, name] of Object.entries(FROM_TARBALL)) { if (!files.has(p)) throw new Error(`${p} is missing from the package`); accept(name, files.get(p)); }
          progress = 'Downloading the hand model (Google, about 7.8 MB)…';
          accept('hand_landmarker.task', await get(MODEL, "Google's model storage"));
          checked = verified();
          progress = checked ? 'Installed.' : 'Incomplete.';
          log('gesture_pack', { ok: checked });
          return checked ? null : 'Some files are missing after the download.';
        } catch (e) {
          progress = `Failed: ${e.message}`; log('gesture_pack', { ok: false, error: String(e.message).slice(0, 200) });
          for (const f of FILES) { try { fs.rmSync(`${fileOf(f.name)}.part`, { force: true }); } catch { /* none */ } }
          checked = verified();
          return e.message;
        } finally { installing = null; }
      })();
      return installing;
    },
    /** Installs from a folder that already holds the four files (a copy made elsewhere); each one is verified. */
    installFrom(source) { for (const f of FILES) accept(f.name, fs.readFileSync(path.join(source, f.name))); checked = verified(); return checked; },
    /** A pack file for the Hands page: only a pinned name, at its pinned size; null otherwise. */
    file(name) {
      const pin = FILES.find((f) => f.name === name);
      if (!pin) return null;
      try { const b = fs.readFileSync(fileOf(pin.name)); return b.length === pin.size ? { bytes: b, type: TYPES[name.split('.').pop()] } : null; } catch { return null; }
    },
    remove() { for (const f of FILES) fs.rmSync(fileOf(f.name), { force: true }); checked = false; progress = ''; },
  };
}
