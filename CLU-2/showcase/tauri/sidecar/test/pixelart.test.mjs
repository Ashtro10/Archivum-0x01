// CLU Stage 5 (pixelart.mjs): pixel art as a real PNG. The grid is checked first; the PNG is decoded here and every
// block compared with the grid it came from; it's shown from its own file, with nothing fetched.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { checkGrid, evenRows, pixelArtTool, pixelPng } from '../pixelart.mjs';

const ok = (m) => console.log(`  ok ${m}`);
// A 16×16 heart: k outline, r red, w highlight, . clear.
const rows = [
  '................', '..kkk......kkk..', '.krrrk....krrrk.', 'krwrrrk..krrrrrk', 'krwrrrrkkrrrrrrk', 'krrrrrrrrrrrrrrk',
  'krrrrrrrrrrrrrrk', '.krrrrrrrrrrrrk.', '..krrrrrrrrrrk..', '...krrrrrrrrk...', '....krrrrrrk....', '.....krrrrk.....',
  '......krrk......', '.......kk.......', '................', '................'];
const palette = { k: '#1a0b10', r: '#e0283c', w: '#ffd0d8', '.': 'clear' };

function decode(png) {
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], 'a PNG signature');
  let o = 8, W, H; const idat = [];
  while (o < png.length) { const len = png.readUInt32BE(o), type = png.toString('ascii', o + 4, o + 8), data = png.subarray(o + 8, o + 8 + len); if (type === 'IHDR') { W = data.readUInt32BE(0); H = data.readUInt32BE(4); assert.equal(data[9], 6, 'RGBA'); } if (type === 'IDAT') idat.push(data); o += 12 + len; }
  const raw = zlib.inflateSync(Buffer.concat(idat)), px = (x, y) => { const p = y * (W * 4 + 1) + 1 + x * 4; return [raw[p], raw[p + 1], raw[p + 2], raw[p + 3]]; };
  return { W, H, px };
}
const r = pixelPng({ palette, rows });
assert.deepEqual([r.width, r.height, r.scale, r.grid], [512, 512, 32, [16, 16]]);
const d = decode(r.png);
assert.deepEqual([d.W, d.H], [512, 512]);
const want = { k: [26, 11, 16, 255], r: [224, 40, 60, 255], w: [255, 208, 216, 255], '.': [0, 0, 0, 0] };
for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) for (const [dx, dy] of [[0, 0], [31, 31], [16, 7]]) assert.deepEqual(d.px(x * 32 + dx, y * 32 + dy), want[rows[y][x]], `pixel ${x},${y}`);
ok('a 16×16 heart becomes a 512×512 PNG; decoded, every 32-pixel block is exactly its grid colour, clear where clear');

assert.throws(() => checkGrid({ palette, rows: [...rows.slice(0, 5), 'kkk', ...rows.slice(6)] }), /Row 6 is 3 pixels wide; the first row is 16/);
assert.throws(() => checkGrid({ palette, rows: rows.map((x, i) => (i === 2 ? x.replace('r', 'z') : x)) }), /Row 3 uses “z”, which isn't in the palette/);
assert.throws(() => checkGrid({ palette: { k: 'red' }, rows }), /use #rrggbb/);
assert.throws(() => checkGrid({ palette, rows: ['kk', 'kk'] }), /should be 4 to 64/);
assert.throws(() => checkGrid({ palette: { kk: '#000' }, rows }), /single characters/);
ok('a ragged row, an unknown character, a named colour or a wrong size is refused with exactly what is wrong');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-pixel-')); let shown = null;
const tool = pixelArtTool({ dir, now: () => Date.UTC(2026, 11, 31, 13, 0, 0), show: async (f, t) => { shown = [f, t]; return true; } });
const out = await tool.execute({ title: 'Red heart', palette, rows });
const file = path.join(dir, 'red-heart-2026-12-31-13-00-00.png');
assert.equal(out, `Saved the pixel art as ${file}: 16×16 pixels, each a 32-pixel block (512×512 image). It is on screen.`);
assert(fs.readFileSync(file).equals(r.png)); assert.deepEqual(shown, [file, 'Red heart']);
ok('the tool saves the PNG and shows it');
const side = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8'), tl = fs.readFileSync(new URL('../tools.mjs', import.meta.url), 'utf8');
assert.match(side, /pixelArtTool\(\{\s*dir: path\.join\(STORE_DIR, 'images'\)/);
assert.match(tl, /m\.kind === 'photo' && typeof m\.localSrc === 'string' && \/\^data:image\\\/png;base64,/);
ok("wired in: saved to Data/images, shown on a photo card from its own PNG (only a PNG data URL, nothing fetched)");
fs.rmSync(dir, { recursive: true, force: true });
const ragged = ['kkkk', 'kkk', 'kkkkk', 'kkkk', 'k'];
assert.deepEqual(evenRows(ragged, { k: '#000', '.': 'clear' }), { rows: ['kkkk', 'kkk.', 'kkkk', 'kkkk', 'k'], fixed: 2 });
assert.throws(() => checkGrid({ palette: { k: '#000', '.': 'clear' }, rows: evenRows(ragged, { k: '#000', '.': 'clear' }).rows }), /Row 5 is 1 pixels wide/);
ok('rows a pixel or two off the common width are evened with the see-through colour; rows further off are still refused (found with a real model)');
assert.throws(() => checkGrid({ palette: { '.': 'clear', k: '#000' }, rows: Array(16).fill('.'.repeat(16)) }), /blank: every pixel is see-through/);
assert.throws(() => checkGrid({ palette: { k: '#000', j: '#000000' }, rows: Array(4).fill('kjkj') }), /blank: every pixel is the same colour/);
assert.match(fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8'), /toolCallId: ctx\?\.toolCallId \?\? `pixel-/);
ok('a blank picture (all see-through, or one colour) is refused (a real model sent an all-clear cat); showing it passes the request on to draw');
console.log('pixel art tests: passed');
// A real run: the picture was never shown, because the draw check wanted a query or url on the photo card; a picture
// CLU made itself (a PNG data URL) now passes it.
{
  const { checkDraw } = await import('../draw.mjs');
  assert.deepEqual(checkDraw({ beats: [{ say: 'x', marks: [{ kind: 'photo', title: 'Cat', localSrc: 'data:image/png;base64,AAAA', text: 'Cat' }] }] }), []);
  assert.match(checkDraw({ beats: [{ say: 'x', marks: [{ kind: 'photo', title: 'Cat', localSrc: 'https://x/y.png' }] }] }).join(' '), /query/);
  console.log('  ok a picture CLU made passes the photo card\'s check (only a PNG data URL); anything else still needs a query or url');
}
