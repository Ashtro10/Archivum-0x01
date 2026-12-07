import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULT_VOICE, VOICES } from '../supertonic.mjs';

// CLU 2: the three characters (companions.mjs) are the looks; each has art, a greeting and its own way of talking; the
// setup guide and Settings offer the same three and show the same greetings.
const src = (p) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const side = src('../sidekick.mjs'), guide = src('../../../onboarding/onboarding.js');
const { PERSONAS, PERSONA_IDS } = await import('../companions.mjs');
const looks = PERSONA_IDS.map((id) => [null, id, PERSONAS[id].name]);
assert.deepEqual(looks.map((m) => m[1]), ['clu', 'malvex', 'isha']);
assert.deepEqual(looks.map((m) => m[2]), ['CLU', 'MALVEX', 'ISHA']);
assert.match(side, /const LOOKS = PERSONA_IDS\.map\(\(id\) => \[id, PERSONAS\[id\]\.name\]\);/);
// CLU 2: every look speaks in the one voice picked on the Speaking page (Supertonic 3's presets); no service's voice
// ids are kept per look any more.
assert.ok(VOICES.some((v) => v.id === DEFAULT_VOICE), 'the default voice is one of the presets');
assert.ok(!/config\.(fishVoices|geminiVoices|studioVoices)\b|lookVoice\(|geminiVoice\(|studioVoice\(/.test(side), 'no per-look voices of the old services are read');
for (const [, id, label] of looks) assert.ok(guide.includes(`['${id}', '${label}']`), `the setup guide offers ${label}`);
// Each look greets you in its voice when picked, with the words Settings and the setup guide show.
{
  const obj = (text, name) => new Function(`return ${text.match(new RegExp(`const ${name} = (\\{[^}]*\\})`))[1]}`)();
  const said = Object.fromEntries(PERSONA_IDS.map((id) => [id, PERSONAS[id].greeting]));
  assert.deepEqual(obj(src('../../../panel/panel.js'), 'QUIPS'), said, 'Settings shows the spoken greeting');
  assert.deepEqual(obj(guide, 'LOOK_QUIPS'), said, 'the setup guide shows the spoken greeting');
  const set = side.slice(side.indexOf('function setLook('), side.indexOf('\n}\n', side.indexOf('function setLook(')));
  assert.match(set, /if \(changed && VOICE_ON\(\) && !busy\)/, 'only for a new look, with voice on, and not over a reply');
  assert.match(set, /v\.say\(LOOK_GREETINGS\[l\]\)/);
  // Each talks its own way, in the full prompt, Lite mode and Conversation Mode.
  for (const id of PERSONA_IDS) assert.ok(PERSONAS[id].style.length > 40 && PERSONAS[id].body, `${id} has a way of talking and a body`);
  assert.match(side, /Personality: \$\{LOOK_STYLE\[persona\(\)\]\}/);
  assert.match(side, /style: LOOK_STYLE\[persona\(\)\]/);
  assert.match(side, /your name and your voice: \$\{LOOKS\.slice\(0, -1\)/);
  // Their art (core.js R.ART): CLU his particle head (clu-avatar.js), MALVEX Ultren's, ISHA Sarah's (placeholders).
  const core = src('../../../roamies/core.js');
  assert.match(core, /R\.ART = \{ clu: 'cluhead', malvex: 'ultren', isha: 'sarah' \};/);
  // The head is a structure of plates (generated from the references by tools/clu-head-from-reference.py, 10 bytes a
  // particle: position, depth, normal, region, rim, colour): every region of the mask is there, with depth and normals
  // that vary (facets, not a flat picture), and it's symmetric: each particle has a mirror image in the same region,
  // at the same depth, with the mirrored normal. The eyes aren't in it: the renderer builds them.
  globalThis.window = { Roamie: {} };
  new Function(src('../../../roamies/clu-head-data.js'))();
  const H = window.Roamie.CLU_HEAD, bin = Buffer.from(H.data, 'base64'), at = new Map(), mid = (H.grid - 1) / 2;
  assert.equal(H.stride, 10); assert.equal(bin.length % H.stride, 0);
  assert.deepEqual(H.regions, ['crown', 'forehead', 'ridge', 'brow', 'temple', 'socket', 'cheek', 'cheekout', 'muzzle', 'jaw', 'chin']);
  const per = new Map(), depths = new Set(), normals = new Set(); let face = 0, grin = 0, rims = 0;
  for (let i = 0; i < bin.length; i += H.stride) {
    const [x, y, z, nx, ny, reg, rim] = bin.subarray(i, i + 7);
    assert.ok(x < H.grid && y < H.grid);
    if (reg === 20) { grin++; continue; }
    assert.ok(reg < H.regions.length); face++; rims += rim; per.set(reg, (per.get(reg) ?? 0) + 1); depths.add(z); normals.add(`${nx},${ny}`);
    at.set(`${x},${y}`, `${z},${nx},${ny},${reg}`);
  }
  assert.ok(face > 10000 && grin > 200 && rims > 1000, `thousands of particles: face ${face} (${rims} on plate edges), grin ${grin}`);
  for (let r = 0; r < H.regions.length; r++) assert.ok(per.get(r) > 100, `${H.regions[r]} is built: ${per.get(r)}`);
  assert.ok(depths.size > 40 && normals.size > 20, 'facets at many depths and angles');
  let unmatched = 0;
  for (const [k, v] of at) {
    const [x, y] = k.split(',').map(Number), [z, nx, ny, reg] = v.split(',').map(Number), m = at.get(`${2 * mid - x},${y}`);
    if (!m) { unmatched++; continue; }
    const [mz, mnx, mny, mreg] = m.split(',').map(Number);
    if (mz !== z || mreg !== reg || mny !== ny || Math.abs(mnx - (256 - nx)) > 1) unmatched++;
  }
  assert.equal(unmatched, 0, 'symmetric: every particle has its mirror image (region, depth, mirrored normal)');
  // Expressions (Ashtro's chart): in the eyes; the grin only as the scare ('menace'), never from a mood.
  globalThis.document = { createElement: () => ({}) };
  window.matchMedia = () => ({ matches: false });
  new Function(src('../../../roamies/clu-avatar.js'))();
  const C = window.Roamie.cluHead;
  for (const e of ['neutral', 'happy', 'squintglee', 'worried', 'focused', 'annoyed', 'sleepy', 'suspicious', 'skeptic', 'sad_down', 'sad_up', 'surprised', 'scared', 'awe', 'frustrated', 'unimpressed', 'angry', 'furious', 'menace']) assert.ok(C.EXPRESSIONS.includes(e), e);
  for (const e of ['blink_high', 'blink_low']) assert.ok(C.EXPRESSIONS.includes(e), e);
  const head = src('../../../roamies/clu-avatar.js'), kit = src('../../../roamies/10-dither.js');
  assert.equal((head.match(/grin: true/g) ?? []).length, 1, 'only menace has the grin');
  assert.match(head, /menace: X\(eye\([^)]*\), \{[^}]*grin: true/);
  // Expressions are the face's own geometry: every one but neutral moves plates (not only the eyes), and the eyes are
  // shapes with a top and bottom edge, never two lines drawn on the face.
  const exprBlock = head.slice(head.indexOf('const EXPR = {'), head.indexOf('const NO_BLINK'));
  for (const e of C.EXPRESSIONS.filter((e) => e !== 'neutral')) assert.match(exprBlock, new RegExp(`\\b${e}: X\\(eye\\([^]*?reg: \\{`), `${e} moves the plates`);
  // Built of pixels and bits: clean square pixels on the plates, 0s and 1s over the surface, around it and in flight.
  assert.match(head, /const int ZERO\[7\] = int\[7\]\([^)]*\), ONE\[7\] = int\[7\]\(/, 'the digits 0 and 1');
  assert.match(head, /info\[i \* 4\] = 4;/, 'a layer of bits on the face'); assert.match(head, /size = max\(size, 7\.0/, 'legible in flight and around the head');
  assert.ok(Buffer.from(H.data, 'base64').filter((_, i) => i % H.stride === 6).some((v) => v === 2), 'panel lines inside the plates');
  assert.match(head, /uRF\[22\], uRT\[22\]/, 'a move per region and side');
  // Rounds 11-12: one renderer per page; half the frame rate while a request is under way (host.js sets busy).
  assert.match(head, /let shared = null;/); assert.match(head, /R\.cluHead\.busy && !still && form >= 1 && !leave/);
  assert.match(src('../../../roamies/host.js'), /Roamie\.cluHead\.busy = e\.type !== 'done' && e\.type !== 'error'/); assert.match(head, /leaveSecs: LEAVE_SECS/);
  assert.match(kit, /presVariant = \(variant\) => \(drawn\(look\)\?\.overlay \? 'self'/, 'the kit leaves the head\'s entrance and exit to it');
  const states = [{}, { act: 'upset' }, { act: 'hype' }, { act: 'motivate' }, { act: 'remind' }, { act: 'wave' }, { happy: 1 }, { wide: 1 }, { sleepy: 1 }, { brow: 'raised' }, { brow: 'sad' },
    ...['happy', 'angry', 'furious', 'sad', 'scared', 'awe', 'surprised', 'excited', 'sarcastic', 'bored', 'worried', 'menacing', 'evil'].map((feel) => ({ feel }))];
  for (const st of states) assert.notEqual(C.wanted(st), 'menace', `no mood grins: ${JSON.stringify(st)}`);
  assert.equal(C.wanted({}), 'neutral'); assert.equal(C.wanted({ act: 'upset' }), 'angry'); assert.equal(C.wanted({ feel: 'furious' }), 'furious');
  assert.equal(C.wanted({ feel: 'sad' }), 'sad_down'); assert.equal(C.wanted({ act: 'hype' }), 'squintglee'); assert.equal(C.wanted({ feel: 'scared' }), 'scared');
  assert.match(head, /prefers-reduced-motion: reduce/); assert.match(head, /getContext\('webgl2'/); assert.match(head, /function flat\(/, 'a still 2D fallback');
  assert.match(kit, /l === 'cluhead' \? Roamie\.cluHead/); assert.match(kit, /if \(drawn\(look\)\?\.overlay\) sig = NaN;/);
  for (const page of ['../../../desktop.html', '../../../panel/index.html', '../../../onboarding/index.html']) assert.ok(/clu-head-data\.js[\s\S]*clu-avatar\.js/.test(src(page)), `${page} loads the head`);
  for (const old of ['Anime Girl', 'GlayOS', 'Rita X', "'adrian'", "'anime'", "'glayos'", "'rita'"]) {
    for (const [f, t] of [['sidekick', side], ['setup guide', guide], ['panel', src('../../../panel/panel.js')], ['people.js', src('../../../roamies/people.js')], ['host.js', src('../../../roamies/host.js')]]) {
      assert.ok(!t.includes(old), `${old} is gone from ${f}`);
    }
  }
}

// The characters draw at every size without throwing, inside their area, and the sprites are well formed.
const warns = [];
globalThis.window = { Roamie: {} };
const warn = console.warn; console.warn = (m) => warns.push(m);
new Function(src('../../../roamies/people.js'))();
console.warn = warn;
assert.deepEqual(warns, [], 'every sprite row is half or whole width');
const P = window.Roamie.people;
assert.deepEqual(Object.keys(P).sort(), ['sarah', 'ultren'], 'only the companions\' art is kept');
const th = () => 0.5;
for (const who of ['sarah', 'ultren']) for (const size of ['default', 'small', 'cursor']) for (const state of [{}, { mode: 'talk', voice: 0.9 }, { happy: 1 }, { open: 0 }, { dizzy: 1 }, { sleepy: 1 }, { act: 'hype', actA: 0.2 }, { act: 'upset', actA: 0.1 }]) {
  const cells = [];
  const k = { put: (x, y, l) => { assert.ok(Number.isInteger(x) && Number.isInteger(y) && l >= 0 && l <= 4, `${who} ${size} cell`); cells.push([x, y]); }, L: 4, th };
  const st = { t: 1, mode: null, voice: null, act: null, actA: 0, open: 1, look: [0.5, -0.3], vx: 0, sq: 0, wide: 0, dizzy: 0, happy: 0, sleepy: 0, mouth: null, brow: null, ...state };
  if (size === 'cursor') P[who].cursor(k, 50, 50, 46, 43, st); else P[who].body(k, 50, 50, size === 'small' ? 6.4 : 12.75, st);
  assert.ok(cells.length > 40, `${who} ${size} draws`);
  const span = Math.max(...cells.map(([x]) => x)) - Math.min(...cells.map(([x]) => x));
  assert.ok(span < (size === 'default' ? 40 : 24), `${who} ${size} stays its size (${span})`);
}
assert.equal(P.ken, undefined, 'no figure of the old creator: the About page shows CREATOR\'s picture (panel/creator.js)');
console.log('looks tests: passed');

// Regression: a selected stage canvas showed as a grey box around the Roamie (WebKit tints selected canvases).
assert.match(src('../../../desktop.html'), /canvas \{[^}]*-webkit-user-select: none; user-select: none;[^}]*\}/);

// Regression: after a drawing the Sidekick stopped following the cursor and hopped away from it instead.
{
  const agent = src('../../../roamies/agent.js'), rel = agent.slice(agent.indexOf('async release()'), agent.indexOf('place: (x, y) =>'));
  assert.match(agent, /pen\.follow = !!station\.byCursor/, 'take() remembers whether it was following the cursor');
  assert.match(rel, /if \(pen\.follow && presence\.ptr\) station\.byCursor = presence\.ptr\.slice\(\)/, 'release() goes back to following');
}

// The bubbles, tags and step list draw with glass.js, so the overlay loads it before them.
{
  const page = src('../../../desktop.html'), at = (f) => page.indexOf(`roamies/${f}`);
  assert.ok(at('glass.js') > 0 && at('glass.js') < at('agent.js') && at('glass.js') < at('agent-cards.js'), 'desktop.html loads glass.js before agent.js and agent-cards.js');
}

// Regression: the hands trailed behind the body when it moved fast (they sprang after screen points, not body ones).
{
  const kit = src('../../../roamies/10-dither.js');
  assert.match(kit, /spring\(h\.o, tg\[0\] \* R, tg\[1\] \* R/, 'hands spring in the body\'s own space');
  assert.match(kit, /h\.y = m\.y \+ oy \+ h\.o\.y/, 'and ride its hop once');
  assert.match(kit, /lerp\(sx, bx \+ h\.o\.x, arms\)/, 'hands are drawn from where the body is drawn');
}

// Regression: the cheer (hype) stuttered on the characters: the kit's hop plus one of their own at another rate.
for (const who of ['sarah', 'ultren']) {
  const tops = new Set();
  for (const actA of [0, 0.1, 0.2, 0.3, 0.45]) {
    let top = Infinity;
    const st = { t: 1, mode: null, voice: null, act: 'hype', actA, open: 1, look: [0, 0], vx: 0, sq: 0, wide: 0, dizzy: 0, happy: 1, sleepy: 0, mouth: null, brow: null };
    P[who].body({ put: (x, y) => { top = Math.min(top, y); }, L: 4, th }, 50, 50, 12.75, st);
    tops.add(top);
  }
  assert.equal(tops.size, 1, `${who} doesn't hop on its own while cheering (the kit moves it)`);
}
