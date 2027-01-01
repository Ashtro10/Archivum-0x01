// CLU: a 3D drawing saved as a scene of its own (scene3d.mjs, three.js inlined). The file, its escaping and its wiring
// are checked here; the scene in a real browser (sphere, rings, Titan's orbit moving, camera controls) in
// test/interactive.test.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { saveScene, sceneHtml } from '../scene3d.mjs';
import { showcaseBeats } from '../intro.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const saturn = showcaseBeats('Ash', 'CLU').flatMap((b) => b.marks ?? []).find((m) => m.kind === 'model' && /saturn/i.test(m.title));
assert(saturn?.parts.some((p) => p.motion?.do === 'orbit'), "the tutorial's Saturn, with Titan orbiting");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-scene-'));
const file = saveScene({ dir, title: 'Saturn and Titan', parts: saturn.parts, now: Date.UTC(2026, 11, 31, 13, 0, 0) });
assert.equal(path.basename(file), 'saturn-and-titan-2026-12-31-13-00-00.html');
const html = fs.readFileSync(file, 'utf8');
assert.match(html, /^<!DOCTYPE html>/); assert.match(html, /window\.CLU3D\s*=\s*\{\s*THREE:/, 'three.js is inlined'); assert.match(html, /three\.js r188 .* MIT License/, 'with its notice');
assert(!/<script[^>]+src=/.test(html), 'no external script (that nothing is requested is checked in the browser: test/interactive.test.mjs)');
const evil = sceneHtml({ title: '</script><b>x', parts: [{ shape: 'box', label: '</script><img src=x onerror=alert(1)>' }] });
assert(!evil.includes('</script><img'), 'a label cannot end the script'); assert(!evil.includes('<title></script>'), 'the title is escaped');
assert.throws(() => sceneHtml({ parts: [] }), /needs parts/);
ok('saved as one HTML file with three.js inlined (and its licence notice), offline, escaped');
const side = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8'), tl = fs.readFileSync(new URL('../tools.mjs', import.meta.url), 'utf8');
assert.match(side, /saveScene: \(\{ title, parts \}\) => saveScene\(\{ dir: path\.join\(STORE_DIR, 'scenes'\)/);
assert.match(tl, /m\.kind === 'model' && Array\.isArray\(m\.parts\)[^]*?Saved the 3D scene as/);
assert.match(fs.readFileSync(new URL('../bundle.sh', import.meta.url), 'utf8'), /vendor-three\.js --bundle --minify --format=iife/);
ok('every drawn 3D model is saved to Data/scenes, and the installed app carries three.js');
fs.rmSync(dir, { recursive: true, force: true });
console.log('3D scene tests: passed');
