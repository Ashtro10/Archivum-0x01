// CLU Stage 5 (scene3d.mjs): a 3D drawing saved as its own scene file. Checked in a real browser (Chromium, when it
// is on this computer): the tutorial's Saturn with Titan orbiting renders with WebGL, moves, turns when dragged and
// zooms with the wheel; nothing is fetched; a label can't break out of the page.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { saveScene, sceneHtml } from '../scene3d.mjs';
import { showcaseBeats } from '../intro.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const saturn = showcaseBeats('Ash', 'CLU').flatMap((b) => b.marks ?? []).find((m) => m.kind === 'model' && /saturn/i.test(m.title));
assert(saturn, "the tutorial's Saturn model");
assert(saturn.parts.some((p) => p.motion?.do === 'orbit'), 'Titan orbits in the tutorial');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-scene-'));
const file = saveScene({ dir, title: 'Saturn and Titan', parts: saturn.parts, now: Date.UTC(2026, 11, 31, 13, 0, 0) });
assert.equal(path.basename(file), 'saturn-and-titan-2026-12-31-13-00-00.html');
const html = fs.readFileSync(file, 'utf8');
assert.match(html, /^<!DOCTYPE html>/); assert.match(html, /R\.ink3d = \{ create \}/, "CLU's renderer is inlined");
assert(!/\bsrc=["']https?:|\bhref=["']https?:|fetch\(/.test(html), 'nothing is fetched');
const evil = sceneHtml({ title: '</script><b>x', parts: [{ shape: 'box', label: '</script><img src=x onerror=alert(1)>' }] });
assert(!evil.includes('</script><img'), 'a label cannot end the script'); assert(!evil.includes('<title></script>'), 'the title is escaped');
assert.throws(() => sceneHtml({ parts: [] }), /needs parts/);
ok('saved as one HTML file with the renderer inlined, offline, escaped');

let chromium = null;
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch {}
if (!chromium) { console.log('  (skipped the browser check: Playwright is not on this computer)'); }
else {
  const args = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
  // Playwright's own browser, else the one installed for this computer (CHROME_PATH, or /opt/pw-browsers/chromium).
  const browser = await chromium.launch({ args }).catch(() => chromium.launch({ args, executablePath: process.env.CHROME_PATH || '/opt/pw-browsers/chromium' })).catch((e) => { console.log(`  (skipped the browser check: no browser for Playwright here: ${String(e.message).split('\n')[0].slice(0, 120)})`); return null; });
  if (browser) try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 760 } });
    const asked = []; page.on('request', (r) => { if (!r.url().startsWith('file:')) asked.push(r.url()); });
    const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`file://${file}`);
    await page.waitForFunction(() => window.__clu?.frames > 5, null, { timeout: 20_000 });
    const a = await page.evaluate(() => window.__clu);
    assert(a.lit > 500, `the model is drawn (${a.lit} cells lit)`);
    assert.deepEqual([...new Set(a.labels)].sort(), ['Saturn', 'Titan', 'rings'], 'Saturn, its rings and Titan are labelled');
    const pos = async () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(JSON.stringify(window.__clu.labels)))));
    // Titan moves (its orbit) while the camera stays put.
    const titanAt = async () => (await page.evaluate(() => window.__clu.labels)).length;
    const before = await page.screenshot(); await page.waitForTimeout(1500); const after = await page.screenshot();
    assert(!before.equals(after), 'the scene moves (Titan orbits)');
    const box = await page.locator('#v').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 200, box.y + box.height / 2 + 60, { steps: 8 }); await page.mouse.up();
    const turned = await page.evaluate(() => window.__clu.cam);
    assert(Math.abs(turned.yaw - 0.6) > 1.5 && turned.pitch > 0.38, `dragging turns the camera (${JSON.stringify(turned)})`);
    await page.mouse.wheel(0, 400); await page.waitForTimeout(200);
    assert((await page.evaluate(() => window.__clu.cam.dist)) > 3.5, 'the wheel zooms');
    await page.click('#play'); const p1 = await page.screenshot(); await page.waitForTimeout(600); const p2 = await page.screenshot();
    assert(p1.equals(p2), 'paused, it stands still');
    await page.screenshot({ path: path.join(dir, 'saturn.png') });
    assert.deepEqual(asked, [], 'nothing was requested from the network'); assert.deepEqual(errors, []);
    void pos; void titanAt;
    ok(`in Chromium: drawn with WebGL (${a.lit} cells), Saturn, rings and Titan labelled, Titan orbits, drag turns, wheel zooms, pause holds it, no network`);
  } finally { await browser.close(); }
}
const side = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8'), tl = fs.readFileSync(new URL('../tools.mjs', import.meta.url), 'utf8');
assert.match(side, /saveScene: \(\{ title, parts \}\) => saveScene\(\{ dir: path\.join\(STORE_DIR, 'scenes'\)/);
assert.match(tl, /m\.kind === 'model' && Array\.isArray\(m\.parts\)[^]*?Saved the 3D scene as/);
assert.match(fs.readFileSync(new URL('../bundle.sh', import.meta.url), 'utf8'), /cp \.\.\/\.\.\/roamies\/ink3d\.js dist\/ink3d\.js/);
ok('every drawn 3D model is saved to Data/scenes, and the installed app carries the renderer');
if (!process.env.KEEP) fs.rmSync(dir, { recursive: true, force: true }); else console.log(dir);
console.log('3D scene tests: passed');
