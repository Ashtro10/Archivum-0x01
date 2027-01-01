// CLU, on Windows CI: the image engine installed the way CLU does it for a user (imageinstall.mjs: the latest
// stable-diffusion.cpp release checked against its published SHA-256, the pinned models checked against theirs; the
// runner has no GPU, so the CPU build), then a real picture made through CLU's adapter (imagegen.mjs), with its first
// preview and its timing. node e2e/image-win.mjs <data dir> <out dir>
import fs from 'node:fs';
import os from 'node:os';
import { hasVulkan, install, plan, describe } from '../imageinstall.mjs';
import { createImageGen, find } from '../imagegen.mjs';

const [dataDir, outDir] = process.argv.slice(2);
const vulkan = await hasVulkan();
console.log(`Vulkan graphics on this computer: ${vulkan}`);
const rel = await (await fetch('https://api.github.com/repos/leejet/stable-diffusion.cpp/releases/latest', { headers: { 'user-agent': 'CLU' } })).json();
console.log(`release ${rel.tag_name} files: ${(rel.assets ?? []).map((x) => `${x.name} (${x.digest ? 'digest' : 'no digest'})`).join(', ')}`);
const p = await plan({ vulkan: false });
console.log(`plan: ${p.variant} build of ${p.release}; ${describe(p)}`);
const t0 = Date.now();
const r = await install({ dataDir, vulkan: false, confirm: async (t) => { console.log(`asked: ${t}`); return true; }, onProgress: ((last = -1) => (x) => { const pct = Math.floor((x.done / x.of) * 10) * 10; if (pct !== last) { last = pct; console.log(`  ${x.file}: ${pct}%`); } })() });
console.log(`install: ${JSON.stringify(r)} in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
if (!r.installed) process.exit(1);
const g = find({ dataDir });
console.log(`found: ${JSON.stringify(g)}`);
const gen = createImageGen({ where: () => find({ dataDir }), outDir, threads: os.cpus().length });
const t1 = Date.now(); let previewAt = null;
const out = await gen.make({ prompt: 'a cinematic science-fiction scene, a lone astronaut on a red desert planet, two moons in a violet sky, dramatic light', width: 512, height: 512, seed: 42 },
  { onProgress: (s) => console.log(`  step ${s.step} of ${s.of}`), onPreview: () => { if (previewAt == null) { previewAt = Date.now() - t1; console.log(`  first preview at ${(previewAt / 1000).toFixed(1)} s`); } } });
const png = fs.readFileSync(out.file);
if (png.toString('latin1', 1, 4) !== 'PNG' || png.readUInt32BE(16) !== 512) { console.error('FAIL: not a 512-wide PNG'); process.exit(1); }
console.log(`PASS: ${out.file}, ${png.length} bytes, first preview ${previewAt == null ? 'none' : `${(previewAt / 1000).toFixed(1)} s`}, finished ${(out.ms / 1000).toFixed(1)} s on ${os.cpus().length} cores (${os.cpus()[0]?.model})`);
