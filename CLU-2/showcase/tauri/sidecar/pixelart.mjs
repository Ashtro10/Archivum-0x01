// CLU Stage 5: pixel art as a real image. The model gives a palette (one character a colour) and the rows of the
// picture; CLU checks the grid (every row the same width, every character in the palette) and writes a PNG: each
// pixel a square block, so it stays crisp. No image engine is needed, so it works on any computer, offline.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { z } from 'zod';

export const PIXEL = { min: 4, max: 64, out: 512 };
const HEX = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i;
const rgb = (h) => { let x = h.replace('#', ''); if (x.length === 3) x = [...x].map((c) => c + c).join(''); return [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16)); };

/**
 * Rows a pixel or two off the most common width (a small model miscounts: a real Qwen3 4B wrote a 16-wide cat with a
 * 15-wide row) are padded or trimmed at the right end with the see-through colour (or the first colour when the
 * palette has none). Rows further off are left alone, for the check to refuse. → { rows, fixed: number of rows changed }.
 */
export function evenRows(rows, palette, slack = 2) {
  if (!Array.isArray(rows) || !rows.length) return { rows, fixed: 0 };
  const widths = rows.map((r) => [...String(r)].length), count = new Map();
  for (const w of widths) count.set(w, (count.get(w) ?? 0) + 1);
  const w = [...count.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
  const pad = Object.entries(palette ?? {}).find(([, v]) => v === 'clear' || v === 'transparent' || v === '')?.[0] ?? Object.keys(palette ?? {})[0] ?? '.';
  let fixed = 0;
  const out = rows.map((r, i) => {
    const cs = [...String(r)], d = w - widths[i];
    if (!d || Math.abs(d) > slack) return r;
    fixed++;
    return d > 0 ? cs.join('') + pad.repeat(d) : cs.slice(0, w).join('');
  });
  return { rows: out, fixed };
}

/** Checks the grid; → { w, h, colours: Map(char → [r,g,b] | null for clear) } or throws with what is wrong. */
export function checkGrid({ palette, rows }) {
  if (!Array.isArray(rows) || !rows.length) throw new Error('Give the rows of the picture.');
  const colours = new Map();
  for (const [k, v] of Object.entries(palette ?? {})) {
    if ([...k].length !== 1) throw new Error(`Palette keys are single characters: “${k}” isn't.`);
    if (v === 'clear' || v === 'transparent' || v === '') colours.set(k, null);
    else if (HEX.test(String(v))) colours.set(k, rgb(String(v)));
    else throw new Error(`The colour for “${k}” is “${v}”: use #rrggbb, or "clear".`);
  }
  if (!colours.size) throw new Error('Give a palette: a character for each colour, like {"k": "#000000", ".": "clear"}.');
  const h = rows.length, w = [...rows[0]].length;
  if (h < PIXEL.min || w < PIXEL.min || h > PIXEL.max || w > PIXEL.max) throw new Error(`The picture is ${w}×${h}: it should be ${PIXEL.min} to ${PIXEL.max} pixels each way.`);
  rows.forEach((r, y) => {
    const cs = [...r];
    if (cs.length !== w) throw new Error(`Row ${y + 1} is ${cs.length} pixels wide; the first row is ${w}. Every row must be the same width.`);
    const bad = cs.find((c) => !colours.has(c));
    if (bad !== undefined) throw new Error(`Row ${y + 1} uses “${bad}”, which isn't in the palette (${[...colours.keys()].join(' ')}).`);
  });
  // CLU: a blank picture isn't a picture (a real Qwen3 4B sent a "cat" whose every pixel was see-through).
  const used = new Set(rows.flatMap((r) => [...r]).map((ch) => JSON.stringify(colours.get(ch))));
  if (used.size < 2) throw new Error(`The picture is blank: every pixel is ${used.has('null') ? 'see-through' : 'the same colour'}. Draw the subject with at least two colours (an outline and a fill), on a "clear" background.`);
  return { w, h, colours };
}

const CRC = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
const crc32 = (buf) => { let c = -1; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]), crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** The PNG: each pixel a scale×scale block (RGBA, clear where the palette says so). → { png, width, height, scale }. */
export function pixelPng({ palette, rows, scale = null }) {
  const { w, h, colours } = checkGrid({ palette, rows });
  const k = scale ?? Math.max(1, Math.floor(PIXEL.out / Math.max(w, h)));
  const W = w * k, H = h * k, raw = Buffer.alloc((W * 4 + 1) * H);
  const grid = rows.map((r) => [...r]);
  for (let y = 0; y < H; y++) {
    const o = y * (W * 4 + 1); raw[o] = 0;
    for (let x = 0; x < W; x++) { const c = colours.get(grid[Math.floor(y / k)][Math.floor(x / k)]), p = o + 1 + x * 4; if (c) { raw[p] = c[0]; raw[p + 1] = c[1]; raw[p + 2] = c[2]; raw[p + 3] = 255; } }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 6;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  return { png, width: W, height: H, scale: k, grid: [w, h] };
}

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'pixel-art';

/** The model's tool. dir: where pictures go. show(file, title) → shows it (or false). */
export function pixelArtTool({ dir, show = async () => false, now = () => Date.now() }) {
  return {
    name: 'pixel_art', label: 'pixel art',
    description: `Make pixel art: a real PNG picture, drawn pixel by pixel. palette maps one character to a colour (#rrggbb, or "clear" for see-through), and rows are the picture, top to bottom: every row the same width, ${PIXEL.min} to ${PIXEL.max} pixels (16×16 or 32×32 suits most). Use it for "pixel art", sprites, icons and retro game pictures; it's saved on this computer and shown.`,
    parameters: z.object({
      title: z.string().min(1).max(60),
      palette: z.record(z.string(), z.string()).describe('One character → #rrggbb or "clear"'),
      rows: z.array(z.string().min(PIXEL.min).max(PIXEL.max)).min(PIXEL.min).max(PIXEL.max).describe('The picture, one string a row, one character a pixel'),
    }),
    execute: async ({ title, palette, rows: given }, ctx) => {
      const { rows, fixed } = evenRows(given, palette);
      const r = pixelPng({ palette, rows });
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${slug(title)}-${new Date(now()).toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`);
      fs.writeFileSync(file, r.png);
      const shown = await show(file, title, ctx).catch(() => false);
      return `Saved the pixel art as ${file}: ${r.grid[0]}×${r.grid[1]} pixels, each a ${r.scale}-pixel block (${r.width}×${r.height} image).${fixed ? ` ${fixed} row${fixed === 1 ? ' was' : 's were'} a pixel or two off and evened at the right edge.` : ''}${shown ? ' It is on screen.' : ' Open it with the open tool to show it.'}`;
    },
  };
}
