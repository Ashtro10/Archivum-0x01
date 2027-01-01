// CLU: interactive files (interactive.mjs, scene3d.mjs) checked in a real browser (Chromium, where one starts): the
// compound-interest chart (Vega-Lite) with its 31 values and tooltips; the Space Race timeline (vis-timeline) with the
// ISS's 1998 module, zoom and editing; Saturn and Titan (three.js) with a sphere, rings, Titan's drawn orbit moving,
// and camera controls. Nothing is fetched; a label can't break out of the page.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { chartHtml, saveInteractive, startOf, timelineHtml, vegaSpec } from '../interactive.mjs';
import { saveScene, sceneHtml } from '../scene3d.mjs';
import { compoundAsked, compoundMarks } from '../visual.mjs';
import { spaceTimelineAsked } from '../science.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-interactive-'));
const g = compoundMarks(compoundAsked('Graph a $1,000 investment growing at 7% annual compound interest over 30 years.')).marks[0];
const chart = saveInteractive({ dir, kind: 'chart', title: g.title, html: chartHtml(g), now: Date.UTC(2027, 0, 1) });
assert.equal(vegaSpec(g).data.values.length, 31); assert.equal(vegaSpec(g).data.values[30].y, 7612.26);
const events = spaceTimelineAsked('Create a Space Race timeline with Sputnik, Yuri Gagarin, Apollo 11 and the ISS.').map((m) => ({ when: m.short, date: m.when, text: m.text, source: m.source }));
const tl = saveInteractive({ dir, kind: 'timeline', title: 'The Space Race', html: timelineHtml({ title: 'The Space Race', events }), now: Date.UTC(2027, 0, 1) });
const saturn = [{ shape: 'sphere', at: [0, 0, 0], size: [1.5, 1.5, 1.5], tone: 'amber', label: 'Saturn' }, { shape: 'torus', at: [0, 0, 0], size: [2.2, 0.3, 2.2], tone: 'white', label: 'Rings' },
  { shape: 'sphere', at: [1.6, 0, 0], size: [0.2, 0.2, 0.2], tone: 'coral', label: 'Titan', motion: { do: 'orbit', around: [0, 0, 0], axis: 'y', secs: 8 } }];
const scene = saveScene({ dir, title: 'Saturn with Titan', parts: saturn, now: Date.UTC(2027, 0, 1) });
assert.deepEqual([startOf('1998'), startOf('1998-11-20'), startOf('1969-07'), startOf('when?')], ['1998-01-01', '1998-11-20', '1969-07-01', null]);
assert.deepEqual([startOf('753 BC'), startOf('27 BCE'), startOf('476 AD'), startOf('AD 117'), startOf('c. 800')], ['-000752-01-01', '-000026-01-01', '0476-01-01', '0117-01-01', '0800-01-01'], 'BC as ISO negative years (1 BC = year 0), AD and bare years'); // a real run: the Roman Empire's dates
for (const f of [chart, tl, scene]) { const h = fs.readFileSync(f, 'utf8'); assert(!/<script[^>]+src=|<link[^>]+href=["']https?:|\bimport\(["']https?:/.test(h), `${path.basename(f)}: nothing fetched`); }
assert(!sceneHtml({ parts: [{ shape: 'box', label: '</script><img src=x onerror=1>' }] }).includes('</script><img'));
assert(!timelineHtml({ events: [{ when: '2000', text: '<img src=x onerror=1>' }] }).includes('<img src=x'));
ok('chart, timeline and scene files written with their libraries inlined (no network), labels escaped');

let chromium = null; try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch {}
const args = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
const browser = chromium ? await chromium.launch({ args }).catch(() => chromium.launch({ args, executablePath: process.env.CHROME_PATH || '/opt/pw-browsers/chromium' })).catch(() => null) : null;
if (!browser) console.log('  (skipped the browser checks: no browser for Playwright here)');
else try {
  const open = async (f) => { const p = await browser.newPage({ viewport: { width: 1100, height: 760 } }); const asked = []; p.on('request', (r) => { if (!r.url().startsWith('file:') && !r.url().startsWith('data:')) asked.push(r.url()); }); const errors = []; p.on('pageerror', (e) => errors.push(String(e))); await p.goto(`file://${f}`); return { p, asked, errors }; };
  { const { p, asked, errors } = await open(chart);
    await p.waitForFunction(() => window.__clu, null, { timeout: 30000 });
    const r = await p.evaluate(() => ({ ok: window.__clu.ok, error: window.__clu.error, points: window.__clu.points })); assert(r.ok, r.error); assert.equal(r.points, 31);
    const pt = await p.locator('#chart [aria-label*="years: 20;"]').first().boundingBox(); // Vega labels each point with its values
    await p.mouse.move(pt.x + pt.width / 2, pt.y + pt.height / 2); await p.waitForTimeout(500);
    const tip = await p.evaluate(() => document.querySelector('#vg-tooltip-element')?.textContent ?? '');
    assert.match(tip, /3,869\.68/, `tooltip shows the value (${tip})`);
    await p.screenshot({ path: path.join(dir, 'chart.png') }); assert.deepEqual(asked, []); assert.deepEqual(errors, []);
    ok('Vega-Lite chart: 31 values (year 30: $7,612.26); hovering year 20 shows $3,869.68; nothing fetched'); }
  { const { p, asked, errors } = await open(tl);
    await p.waitForFunction(() => window.__clu, null, { timeout: 30000 });
    const items = await p.evaluate(() => window.__clu.tl.itemsData.get().map((i) => { const d = new Date(i.start); return [`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, i.content]; }));
    assert.deepEqual(items.map((i) => i[0]), ['1957-10-04', '1961-04-12', '1969-07-20', '1998-11-20', '2000-11-02']); assert.match(items[3][1], /Zarya/);
    const w0 = await p.evaluate(() => { const w = window.__clu.tl.getWindow(); return w.end - w.start; });
    const box = await p.locator('#tl .vis-center').boundingBox(); await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await p.mouse.wheel(0, -600); await p.waitForTimeout(500);
    const w1 = await p.evaluate(() => { const w = window.__clu.tl.getWindow(); return w.end - w.start; });
    assert(w1 < w0, 'the wheel zooms in');
    await p.mouse.dblclick(box.x + 30, box.y + box.height - 12); await p.waitForTimeout(300);
    assert.equal(await p.evaluate(() => window.__clu.tl.itemsData.length), 6, 'double-clicking adds an event');
    await p.screenshot({ path: path.join(dir, 'timeline.png') }); assert.deepEqual(asked, []); assert.deepEqual(errors, []);
    ok('vis-timeline: the five milestones on their dates (1998-11-20 Zarya included); wheel zooms; double-click adds an event'); }
  { const { p, asked, errors } = await open(scene);
    await p.waitForFunction(() => window.__clu?.frames > 10, null, { timeout: 30000 });
    const a = await p.evaluate(() => window.__clu); await p.waitForTimeout(1000); const b = await p.evaluate(() => window.__clu);
    assert.deepEqual([a.meshes, a.spheres, a.rings], [3, 2, 1], 'Saturn a sphere, its rings a ring disc, Titan a sphere');
    assert(a.ringInner > 0.75, `the rings start outside Saturn (inner ${a.ringInner}, planet radius 0.75)`);
    assert.equal(a.orbits.length, 1); assert.equal(a.orbits[0].label, 'Titan'); assert(Math.abs(a.orbits[0].radius - 1.6) < 1e-9);
    assert.notDeepEqual(a.positions[2], b.positions[2], 'Titan moves'); assert(Math.abs(Math.hypot(b.positions[2][0], b.positions[2][2]) - 1.6) < 1e-6, 'along its orbit');
    const cam0 = b.cam; await p.mouse.move(500, 380); await p.mouse.down(); await p.mouse.move(700, 420, { steps: 8 }); await p.mouse.up(); await p.waitForTimeout(300);
    assert.notDeepEqual((await p.evaluate(() => window.__clu.cam)), cam0, 'dragging turns the camera');
    await p.screenshot({ path: path.join(dir, 'scene.png') }); assert.deepEqual(asked, []); assert.deepEqual(errors.filter((e) => !/GPU stall/.test(e)), []);
    ok('three.js scene: spherical Saturn, ring disc, Titan on a drawn 1.6-unit orbit and moving along it, camera turns when dragged'); }
} finally { await browser.close(); }
const side = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8'), tl2 = fs.readFileSync(new URL('../tools.mjs', import.meta.url), 'utf8');
assert.match(side, /saveInteractive: \(\{ mark \}\) => \(mark\.kind === 'timeline'/); assert.match(tl2, /\['graph', 'bars', 'timeline'\]\.includes\(m\.kind\)/);
ok('every chart and timeline drawn is also saved interactive (Data/charts, Data/timelines)');
if (process.env.KEEP) console.log(dir); else fs.rmSync(dir, { recursive: true, force: true });
console.log('interactive visuals tests: passed');
