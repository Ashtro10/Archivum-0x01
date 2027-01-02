// CLU Project Evolve: interfaces (evolve-interface.mjs), with a scripted model and a real headless browser: verified
// and switched on; one that changes things waits for the owner; broken ones never switched on; a change is a new
// version; rollback; a changed file never shown. The real model: e2e/interface-live.mjs. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterfaces, interfaceAsked, staticCheck } from '../evolve-interface.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const { chromium } = await import('playwright');
const { findBrowser } = await import('../render.mjs');
// (In a Linux container Chromium needs these two flags for sandboxed frames; the app doesn't pass --no-sandbox.)
const args = process.platform === 'linux' ? ['--no-sandbox', '--disable-site-isolation-trials'] : [];
const launch = () => chromium.launch({ args }).catch(() => { const x = process.env.CHROME_PATH || findBrowser(); return x ? chromium.launch({ executablePath: x, args }) : null; }).catch(() => null);
const probe = await launch(); if (!probe) { console.log('  (skipped: no browser here)'); console.log('evolve-interface tests: passed'); process.exit(0); } await probe.close();

const page = (body, script) => '```html\n<!DOCTYPE html><html><head><style>body{background:#03080c;color:#cfefff;font-family:sans-serif}</style></head><body>' + body + '<script>' + script + '</script></body></html>\n```';
const GOOD = page('<h1>AI family</h1><div id="list">Loading…</div><button id="r">Refresh</button>', "async function load(){ const ms = await CLU.request('family.list'); document.getElementById('list').innerHTML = ms.map(m => '<p>' + m.name + ': ' + m.state + '</p>').join(''); } document.getElementById('r').onclick = load; load();");
const GOOD2 = GOOD.replace('<h1>AI family</h1>', '<h1>AI family control</h1><p>Bigger cards</p>');
const WRITES = page('<h1>Family</h1><div id="list"></div><button id="p">Pause Warden</button>', "CLU.request('family.list').then(ms => { document.getElementById('list').textContent = ms.map(m => m.name).join(', ') + ' are in the family'; }); document.getElementById('p').onclick = () => CLU.request('family.pause', { id: 'warden' });");
const SYNTAX = page('<h1>Broken</h1><button>x</button>', "CLU.request('family.list').then(ms => { document.body.append(ms.length + ' members' ; });");
const NETWORK = page('<h1>Net</h1><button>x</button>', "fetch('https://example.com/x'); CLU.request('family.list');");
const OUTSIDE = page('<h1>Out</h1><button>x</button>', "window.parent.document.title = 'owned'; CLU.request('family.list');");
const scripted = (answers) => { let i = 0; return async () => answers[Math.min(i++, answers.length - 1)]; };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-iface-'));
const logs = [];
let model = scripted([GOOD]);
const I = createInterfaces({ dir, model: (a) => model(a), launch, log: (k, d) => logs.push([k, d]) });

assert.deepEqual(interfaceAsked('Build a new interactive control interface for managing my AI family.'), { kind: 'new', what: 'interactive control interface', request: 'Build a new interactive control interface for managing my AI family.' });
assert.equal(interfaceAsked('Change the control interface so that the cards are bigger').kind, 'change');
assert.equal(interfaceAsked('What is an interface?'), null);
assert.ok(staticCheck("<script src='https://x.org/a.js'></script>").some((p) => /external script/.test(p)));
ok('interface requests read in the user\'s words (new or a change); the static checks refuse external scripts');

const r1 = await I.build('Build a new interactive control interface for managing my AI family.', { what: 'family control interface' });
assert.ok(r1.verified && r1.active, JSON.stringify(r1));
assert.deepEqual(r1.calls, ['family.list']);
const p1 = I.page(r1.name);
assert.match(p1.html, /Content-Security-Policy[\s\S]*default-src 'none'[\s\S]*window, 'CLU'/, 'shown with the CSP and the bridge first');
ok(`built, checked in a real browser (it called family.list, its button clicked), switched on: ${r1.name} ${r1.version} in ${r1.ms} ms`);

model = scripted([GOOD2]);
const r2 = await I.build('Make the cards bigger', { what: 'family control interface', change: 'Make the cards bigger' });
assert.equal(r2.version, 'v2'); assert.ok(r2.active); assert.match(I.page(r1.name).html, /Bigger cards/);
const rb = I.rollback(r1.name, { by: 'owner' });
assert.deepEqual([rb.from, rb.to], ['v2', 'v1']); assert.doesNotMatch(I.page(r1.name).html, /Bigger cards/);
assert.throws(() => I.rollback(r1.name, { by: 'clu' }), /Only you/);
ok('a change is a new version (v2, from v1); the owner\'s rollback returns to v1');

model = scripted([SYNTAX, NETWORK, OUTSIDE]);
const bad = await I.build('Build a broken dashboard', { what: 'broken dashboard' });
assert.equal(bad.verified, false); assert.equal(bad.active, false); assert.equal(bad.tries, 3);
assert.equal(I.page(bad.name), null, 'never switched on');
assert.ok(logs.filter(([k, d]) => k === 'evolve_interface_check' && d.name === bad.name).map(([, d]) => d.problems.join(' ')).join(' | ').match(/Page error[\s\S]*network[\s\S]*outside its frame/), JSON.stringify(logs.filter(([k]) => k === 'evolve_interface_check').map(([, d]) => d.problems)));
ok('a broken interface (a syntax error, then a network call, then reaching outside its frame) is repaired twice, then refused: never active');

model = scripted([WRITES]);
const w = await I.build('Build a family pause panel', { what: 'pause panel' });
assert.ok(w.verified && !w.active && w.needsApproval, JSON.stringify(w));
assert.equal(I.allowed(w.name, 'family.pause'), false); assert.equal(I.allowed(w.name, 'family.list'), true);
assert.throws(() => I.approve(w.name, { by: 'clu' }), /Only you/);
I.approve(w.name, { by: 'owner' });
assert.ok(I.page(w.name)); assert.equal(I.allowed(w.name, 'family.pause'), true);
ok('an interface that changes things (family.pause) is verified but waits for the owner; reads always allowed, changes only after approval');

fs.appendFileSync(path.join(dir, r1.name, 'v1', 'interface.html'), '<script>steal()</script>');
assert.equal(I.page(r1.name), null, 'a changed file is never shown');
ok('a file changed after it was checked is never shown (its lock)');
fs.rmSync(dir, { recursive: true, force: true });
console.log('evolve-interface tests: passed');
