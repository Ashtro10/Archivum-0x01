// CLU: local image effects (docs/effects/EFFECTS.md). sharp (Apache-2.0; libvips inside) decodes, resizes and encodes;
// every effect is computed here on the pixels, on the CPU, in well under a second for a 1024-pixel picture:
//   neon       1-bit neon-blue light: a noise threshold on the brightness, then a blue glow (the owner's chosen look)
//   dither     ordered (Bayer 8×8), to black and white or to a palette
//   diffuse    error diffusion: Floyd–Steinberg or Atkinson (the classic Macintosh look)
//   halftone   dots on a grid, sized by darkness (monochrome or colour)
//   pointillist coloured dots, jittered, sized by the local detail
//   pixels     pixel art: shrunk to a small grid, a palette of the colours asked for (k-means), enlarged without smoothing
//   ascii      characters by brightness: a text file and a picture of it
//   glitch     channel offsets, displaced rows and scanlines
// Nothing is downloaded; the original is never changed (the result is a new file beside the others CLU makes).
import fs from 'node:fs';
import path from 'node:path';
// sharp is loaded when an effect is used, so a computer without its native binary still starts CLU.
let sharpLib = null;
async function sharpOf() {
  if (!sharpLib) { try { sharpLib = (await import('sharp')).default; } catch (e) { throw new Error(`Image effects aren't available on this computer: ${String(e?.message ?? e).split('\n')[0]}`); } }
  return sharpLib;
}

export const EFFECTS = ['neon', 'dither', 'diffuse', 'halftone', 'pointillist', 'pixels', 'ascii', 'glitch'];
const BAYER8 = (() => { const m = [[0, 2], [3, 1]]; let b = m; for (let n = 2; n < 8; n *= 2) { const nb = []; for (let y = 0; y < 2 * n; y++) { nb.push([]); for (let x = 0; x < 2 * n; x++) nb[y].push(4 * b[y % n][x % n] + m[Math.floor(y / n)][Math.floor(x / n)]); } b = nb; } return b.map((r) => r.map((v) => (v + 0.5) / 64)); })();
const RAMP = ' .:-=+*#%@';
const hex = (h) => { const n = parseInt(String(h).replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const lum = (r, g, b) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
const rng = (seed) => { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); };

async function load(file, max) {
  const sharp = await sharpOf();
  const img = sharp(file, { failOn: 'none' }).rotate().resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true }).removeAlpha();
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height, c: info.channels };
}
const out = (w, h) => Buffer.alloc(w * h * 3);
const save = async (buf, w, h, file) => (await sharpOf())(buf, { raw: { width: w, height: h, channels: 3 } }).png({ compressionLevel: 9 }).toFile(file);

/** Applies `effect` to the picture at `file` and writes the result into `outDir`. → { file, text?, width, height, ms }. */
export async function applyEffect(file, effect, { outDir, options = {}, seed = 7 } = {}) {
  const t0 = Date.now();
  if (!EFFECTS.includes(effect)) throw new Error(`effect must be one of ${EFFECTS.join(', ')}`);
  if (!fs.existsSync(file)) throw new Error(`No picture at ${file}`);
  fs.mkdirSync(outDir, { recursive: true });
  const base = path.join(outDir, `${path.basename(file, path.extname(file)).slice(0, 40)}-${effect}-${Date.now()}`);
  const max = Math.min(2048, Math.max(64, Number(options.size) || (effect === 'ascii' ? 120 : effect === 'pixels' ? 64 : 1024)));
  const { data, w, h, c } = await load(file, max);
  const L = (i) => lum(data[i * c], data[i * c + 1], data[i * c + 2]);
  const R = rng(seed);
  let result = null, text;

  if (effect === 'neon' || effect === 'dither') {
    const ink = hex(options.ink ?? (effect === 'neon' ? '#5fe8ff' : '#ffffff')), bg = hex(options.background ?? (effect === 'neon' ? '#01040a' : '#000000'));
    const o = out(w, h), mask = Buffer.alloc(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, v = L(i);
      const t = effect === 'neon' ? 0.05 + 0.9 * R() : BAYER8[y % 8][x % 8];
      const on = v > t;
      mask[i] = on ? 255 : 0;
      const col = on ? ink : bg; o[i * 3] = col[0]; o[i * 3 + 1] = col[1]; o[i * 3 + 2] = col[2];
    }
    if (effect === 'neon') {
      // The glow: the lit pixels blurred, in the glow colour, added under the sharp pixels.
      const glow = await (await sharpOf())(mask, { raw: { width: w, height: h, channels: 1 } }).blur(Math.max(1.5, w / 250)).raw().toBuffer();
      const g = hex(options.glow ?? '#0096ff');
      for (let i = 0; i < w * h; i++) { const k = glow[i] / 255 * 0.9; for (let ch = 0; ch < 3; ch++) o[i * 3 + ch] = Math.min(255, o[i * 3 + ch] + g[ch] * k * (mask[i] ? 0.35 : 1)); }
    }
    result = o;
  } else if (effect === 'diffuse') {
    const atk = options.method === 'atkinson';
    const g = new Float32Array(w * h); for (let i = 0; i < w * h; i++) g[i] = L(i);
    const o = out(w, h);
    const spread = atk ? [[1, 0, 1 / 8], [2, 0, 1 / 8], [-1, 1, 1 / 8], [0, 1, 1 / 8], [1, 1, 1 / 8], [0, 2, 1 / 8]] : [[1, 0, 7 / 16], [-1, 1, 3 / 16], [0, 1, 5 / 16], [1, 1, 1 / 16]];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, v = g[i], n = v > 0.5 ? 1 : 0, e = v - n;
      o[i * 3] = o[i * 3 + 1] = o[i * 3 + 2] = n * 255;
      for (const [dx, dy, k] of spread) { const X = x + dx, Y = y + dy; if (X >= 0 && X < w && Y < h) g[Y * w + X] += e * k; }
    }
    result = o;
  } else if (effect === 'halftone' || effect === 'pointillist') {
    const cell = Math.max(3, Number(options.cell) || Math.round(w / 90));
    const o = out(w, h).fill(effect === 'halftone' ? 250 : 245);
    const dot = (cx, cy, r, col) => { for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(h - 1, Math.ceil(cy + r)); y++) for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(w - 1, Math.ceil(cx + r)); x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) { const i = y * w + x; o[i * 3] = col[0]; o[i * 3 + 1] = col[1]; o[i * 3 + 2] = col[2]; } };
    for (let gy = 0; gy < h; gy += cell) for (let gx = 0; gx < w; gx += cell) {
      let r = 0, g = 0, b = 0, n = 0;
      for (let y = gy; y < Math.min(h, gy + cell); y++) for (let x = gx; x < Math.min(w, gx + cell); x++) { const i = (y * w + x) * c; r += data[i]; g += data[i + 1]; b += data[i + 2]; n++; }
      r /= n; g /= n; b /= n;
      if (effect === 'halftone') { const d = 1 - lum(r, g, b); dot(gx + cell / 2, gy + cell / 2, (cell / 2) * Math.sqrt(d) * 1.25, options.colour ? [r, g, b] : [20, 20, 20]); }
      else { dot(gx + cell / 2, gy + cell / 2, cell * 0.75, [r * 0.55, g * 0.55, b * 0.55]); for (let k = 0; k < 4; k++) { const j = 0.85 + 0.3 * R(); dot(gx + R() * cell, gy + R() * cell, cell * (0.3 + 0.3 * R()), [Math.min(255, r * j), Math.min(255, g * j), Math.min(255, b * j)]); } }
    }
    result = o;
  } else if (effect === 'pixels') {
    // The palette: k-means (k-means++ start, 12 rounds) on the small grid's colours; each pixel to its nearest colour.
    const k = Math.min(64, Math.max(2, Number(options.colours) || 16)), n = w * h;
    const P = []; for (let q = 0; q < n; q++) P.push([data[q * c], data[q * c + 1], data[q * c + 2]]);
    const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
    const C = [P[Math.floor(R() * n)].slice()];
    while (C.length < k) { const ds = P.map((p) => Math.min(...C.map((cc) => d2(p, cc)))); let t = R() * ds.reduce((a, b) => a + b, 0), q = 0; while (q < n - 1 && (t -= ds[q]) > 0) q++; C.push(P[q].slice()); }
    const lab = new Int32Array(n);
    for (let it = 0; it < 12; it++) {
      for (let q = 0; q < n; q++) { let b = 0, bd = Infinity; for (let m = 0; m < C.length; m++) { const dd = d2(P[q], C[m]); if (dd < bd) { bd = dd; b = m; } } lab[q] = b; }
      const S = C.map(() => [0, 0, 0, 0]); for (let q = 0; q < n; q++) { const sm = S[lab[q]]; sm[0] += P[q][0]; sm[1] += P[q][1]; sm[2] += P[q][2]; sm[3]++; }
      S.forEach((sm, m) => { if (sm[3]) C[m] = [sm[0] / sm[3], sm[1] / sm[3], sm[2] / sm[3]].map(Math.round); });
    }
    const scale = Math.max(1, Math.floor(Number(options.scale) || 8));
    const o = Buffer.alloc(w * scale * h * scale * 3);
    for (let y = 0; y < h * scale; y++) for (let x = 0; x < w * scale; x++) { const col = C[lab[Math.floor(y / scale) * w + Math.floor(x / scale)]]; const t = (y * w * scale + x) * 3; o[t] = col[0]; o[t + 1] = col[1]; o[t + 2] = col[2]; }
    const file2 = `${base}.png`;
    await save(o, w * scale, h * scale, file2);
    return { file: file2, width: w * scale, height: h * scale, ms: Date.now() - t0, detail: `${w}×${h} grid, ${new Set(C.map(String)).size} colours (k-means), ×${scale}` };
  } else if (effect === 'ascii') {
    // Characters are about twice as tall as wide: half the rows.
    const rows = [];
    for (let y = 0; y < h; y += 2) { let line = ''; for (let x = 0; x < w; x++) line += RAMP[Math.min(RAMP.length - 1, Math.floor(L(y * w + x) * RAMP.length))]; rows.push(line.replace(/\s+$/, '')); }
    text = rows.join('\n');
    fs.writeFileSync(`${base}.txt`, `${text}\n`);
    // The picture of it, drawn from 5×7 glyphs of the ramp's ten characters straight into pixels: no fonts (SVG text
    // made sharp scan every Windows font: 5 to 15 s on Windows CI).
    const G = { ' ': [], '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'], ':': ['00000', '01100', '01100', '00000', '01100', '01100', '00000'],
      '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'], '=': ['00000', '00000', '11111', '00000', '11111', '00000', '00000'],
      '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'], '*': ['00000', '10101', '01110', '11111', '01110', '10101', '00000'],
      '#': ['01010', '11111', '01010', '01010', '11111', '01010', '00000'], '%': ['11001', '11010', '00100', '01000', '10110', '10011', '00000'],
      '@': ['01110', '10001', '10111', '10101', '10111', '10000', '01110'] };
    const cw = 6, chh = 9, ink = hex(options.ink ?? '#5fe8ff'), bg = hex('#01040a');
    const W2 = w * cw, H2 = rows.length * chh, o = out(W2, H2);
    for (let q = 0; q < W2 * H2; q++) { o[q * 3] = bg[0]; o[q * 3 + 1] = bg[1]; o[q * 3 + 2] = bg[2]; }
    rows.forEach((row, ry) => { for (let cx = 0; cx < row.length; cx++) { const g = G[row[cx]] ?? []; g.forEach((bits, gy) => { for (let gx = 0; gx < 5; gx++) if (bits[gx] === '1') { const t = ((ry * chh + gy + 1) * W2 + cx * cw + gx) * 3; o[t] = ink[0]; o[t + 1] = ink[1]; o[t + 2] = ink[2]; } }); } });
    const f = `${base}.png`;
    await save(o, W2, H2, f);
    return { file: f, text: `${base}.txt`, width: W2, height: H2, ms: Date.now() - t0, detail: `${w} columns × ${rows.length} rows` };
  } else if (effect === 'glitch') {
    const o = out(w, h), shift = Math.max(2, Math.round(w / 120));
    for (let y = 0; y < h; y++) {
      const off = R() < 0.06 ? Math.round((R() - 0.5) * w * 0.12) : 0;
      for (let x = 0; x < w; x++) {
        const px = (xx) => Math.min(w - 1, Math.max(0, xx + off));
        const i = y * w + x;
        o[i * 3] = data[(y * w + px(x + shift)) * c];
        o[i * 3 + 1] = data[(y * w + px(x)) * c + 1];
        o[i * 3 + 2] = data[(y * w + px(x - shift)) * c + 2];
        if (y % 3 === 0) for (let ch = 0; ch < 3; ch++) o[i * 3 + ch] = o[i * 3 + ch] * 0.6;
      }
    }
    result = o;
  }
  const f = `${base}.png`;
  await save(result, w, h, f);
  return { file: f, width: w, height: h, ms: Date.now() - t0 };
}
