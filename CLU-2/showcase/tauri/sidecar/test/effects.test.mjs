// CLU's local image effects (effects.mjs), on a generated picture: every effect makes a new file; the 1-bit ones
// have exactly two colours; pixel art has at most the palette asked for; ASCII follows the brightness; the original
// is untouched; each is fast. Run: npm test
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { EFFECTS, applyEffect } from '../effects.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-fx-'));
const src = path.join(dir, 'gradient.png');
const W = 320, H = 200, px = Buffer.alloc(W * H * 3);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 3; px[i] = (x / W) * 255; px[i + 1] = (y / H) * 255; px[i + 2] = ((x - 160) ** 2 + (y - 100) ** 2 < 2500) ? 255 : 40; }
await sharp(px, { raw: { width: W, height: H, channels: 3 } }).png().toFile(src);
const hashOf = (f) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const before = hashOf(src);
const colours = async (f) => { const { data, info } = await sharp(f).raw().toBuffer({ resolveWithObject: true }); const s = new Set(); for (let i = 0; i < data.length; i += info.channels) s.add(`${data[i]},${data[i + 1]},${data[i + 2]}`); return s; };
const times = {};
for (const e of EFFECTS) {
  const r = await applyEffect(src, e, { outDir: dir, options: e === 'pixels' ? { colours: 8 } : {} });
  assert.ok(fs.existsSync(r.file) && fs.statSync(r.file).size > 100, `${e}: a file`);
  times[e] = r.ms;
  if (e === 'dither') assert.deepEqual([...(await colours(r.file))].sort(), ['0,0,0', '255,255,255'], 'ordered dither: black and white only');
  if (e === 'diffuse') assert.equal((await colours(r.file)).size, 2, 'error diffusion: two colours');
  if (e === 'pixels') assert.ok((await colours(r.file)).size <= 8, 'pixel art: at most the palette asked for');
  if (e === 'ascii') { const t = fs.readFileSync(r.text, 'utf8'); assert.match(t, /@/); assert.match(t.split('\n')[0], /^[ .:]/, 'the dark top-left corner is light characters'); }
  if (e === 'neon') { const cs = [...(await colours(r.file))].map((c) => c.split(',').map(Number)); assert.ok(cs.some(([r, g, b]) => b > 200 && g > 150 && r < 140), 'neon blue pixels'); }
}
assert.equal(hashOf(src), before, 'the original untouched');
// ASCII draws its picture as SVG text: on Windows the first use scans the fonts (5.5 s on CI); the rest are pixels.
assert.ok(Object.entries(times).every(([e, ms]) => ms < (e === 'ascii' ? 15000 : 3000)), JSON.stringify(times));
ok(`all ${EFFECTS.length} effects, each a new file; 1-bit ones two colours, pixel art within its palette, ASCII by brightness, neon blue; original untouched (${JSON.stringify(times)} ms)`);
await assert.rejects(applyEffect(src, 'oil-paint', { outDir: dir }), /effect must be one of/);
await assert.rejects(applyEffect(path.join(dir, 'nope.png'), 'neon', { outDir: dir }), /No picture/);
ok('an unknown effect or a missing picture is refused');
fs.rmSync(dir, { recursive: true, force: true });
console.log('image effects tests: passed');
