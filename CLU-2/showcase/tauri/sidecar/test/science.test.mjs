// CLU: scientific data and checks (science.mjs). Values against Astropy 8.0.3 (astropy.constants) and unit conversions
// against Pint 0.26.2: recorded here, and checked live when CLU_ASTROPY_PYTHON names a Python with both installed.
// The real Qwen3 4B failures (the Sun as 1 Earth mass, the Moon as 0.045, the ISS without its 1998 first module) are
// put right.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { BODIES, MILESTONES, bodiesScene, bodiesSceneAsked, bodyOf, checkBars, checkTimeline, milestonesNamed, solarSystemInfographic, spaceTimelineAsked, unitOf, value } from '../science.mjs';
import { DrawArgs, checkDraw } from '../draw.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const near = (a, b, rel = 1e-6) => Math.abs(a - b) <= Math.abs(b) * rel;
// Astropy 8.0.3, recorded 2027-01-01: (c.M_sun / c.M_earth), (c.M_jup / c.M_earth), c.M_sun, c.M_earth, c.au.
const ASTROPY = { sunEarth: 332946.07832806994, jupEarth: 317.8284065946748, mSun: 1.988409870698051e30, mEarth: 5.972167867791379e24, auKm: 149597870.7 };
assert(near(value('sun', 'mass', 'Earth masses'), ASTROPY.sunEarth)); assert(near(value('jupiter', 'mass', 'Earth masses'), ASTROPY.jupEarth));
assert(near(BODIES.sun.mass, ASTROPY.mSun)); assert(near(BODIES.earth.mass, ASTROPY.mEarth)); assert(near(unitOf('AU').factor, ASTROPY.auKm));
// Pint 0.26.2: 7.346e22 kg in Earth masses (as 5.9721678e24 kg), 1 AU in km, 1 mile in km.
assert(near(value('moon', 'mass', 'Earth masses'), 7.346e22 / ASTROPY.mEarth)); assert(near(unitOf('miles').factor, 1.609344));
if (process.env.CLU_ASTROPY_PYTHON) {
  const live = JSON.parse(execFileSync(process.env.CLU_ASTROPY_PYTHON, ['-I', '-c', "import json, pint; from astropy import constants as c, units as u; r = pint.UnitRegistry(); print(json.dumps({'sunEarth': (c.M_sun/c.M_earth).decompose().value, 'jupEarth': (c.M_jup/c.M_earth).decompose().value, 'auKm': c.au.to(u.km).value, 'mile': (1*r.mile).to('km').magnitude}))"], { encoding: 'utf8' }));
  assert(near(value('sun', 'mass', 'Earth masses'), live.sunEarth)); assert(near(value('jupiter', 'mass', 'Earth masses'), live.jupEarth)); assert(near(unitOf('AU').factor, live.auKm)); assert(near(unitOf('mi').factor, live.mile));
  ok('checked live against the installed Astropy and Pint');
}
ok('Sun 332,946 and Jupiter 317.83 Earth masses, the AU and the units agree with Astropy and Pint');

const c = checkBars({ title: 'Planet Sizes', unit: 'Earth masses', bars: [{ label: 'Sun', value: 1 }, { label: 'Jupiter', value: 318 }, { label: 'Earth', value: 1 }, { label: 'Moon', value: 0.045 }] });
assert.deepEqual(c.bars.map((b) => b.value), [332946, 318, 1, 0.0123]); assert.deepEqual(c.fixed.map((f) => f.label), ['Sun', 'Moon']);
assert.equal(checkBars({ title: 'Favourite fruit', unit: 'votes', bars: [{ label: 'Apple', value: 3 }] }), null, 'not about known bodies: left alone');
assert.deepEqual(checkBars({ title: 'Planet diameters', unit: 'km', bars: [{ label: 'Earth', value: 12000 }, { label: 'Mars', value: 6792 }] }).fixed.map((f) => [f.label, f.now]), [['Earth', 12756]]);
ok('the real run\'s chart is put right (Sun 1 → 332,946; Moon 0.045 → 0.0123 Earth masses); charts about other things are left alone');

const t = checkTimeline([{ when: '1957', text: 'Sputnik 1 launched' }, { when: '1961', text: 'Yuri Gagarin becomes first human in space' }, { when: '1969', text: 'Apollo 11 lands on Moon' }, { when: '2000', text: 'International Space Station begins construction' }]);
assert.deepEqual(t.events.map((e) => e.when), ['1957', '1961', '1969', '1998']); assert.equal(t.fixed[0].now, '1998', '"begins construction" in 2000 → 1998');
const t2 = checkTimeline([{ when: '1957', text: 'Sputnik' }, { when: '2000', text: 'ISS becomes operational with its first crew' }]);
assert.deepEqual(t2.events.map((e) => e.when), ['1957', '1998', '2000']); assert.match(t2.added[0], /Zarya/);
assert.deepEqual(checkTimeline([{ when: '1969', text: 'Apollo 11' }, { when: '1971', text: 'Salyut 1' }]).fixed, []);
ok('timelines: a wrong year for a known event is put right; the ISS gets its 1998 first module (Zarya) when it is missing');

const named = spaceTimelineAsked('Create a Space Race timeline with Sputnik, Yuri Gagarin, Apollo 11 and the ISS.');
assert.deepEqual(named.map((m) => `${m.when} ${m.id}`), ['1957-10-04 sputnik', '1961-04-12 gagarin', '1969-07-20 apollo11', '1998-11-20 iss-zarya', '2000-11-02 iss-crew']);
assert.equal(spaceTimelineAsked('timeline of the Roman Empire'), null); assert(MILESTONES.every((m) => /^https:\/\//.test(m.source) && /^\d{4}-\d\d-\d\d$/.test(m.when)));
assert.deepEqual(milestonesNamed('apollo 11 and hubble').map((m) => m.id), ['apollo11', 'hubble']);
ok('named milestones come with their dates and NASA sources; the ISS has both 1998 and 2000');

const s = solarSystemInfographic();
const beats = s.beats.map((m) => ({ say: '', marks: [m] }));
assert.deepEqual(checkDraw(DrawArgs.parse({ beats })), []);
assert.match(s.beats[0].items[0], /332,946 Earth masses/); assert.equal(s.beats[1].bars.find((b) => b.label === 'Jupiter').value, 318);
assert(!JSON.stringify(s).match(/moons"/), 'no moon counts (they change)');
ok('the solar-system infographic is built from the data (Sun 332,946 Earth masses; Jupiter 318) and passes the draw checks');
assert.equal(bodyOf('the Moon').name, 'Moon'); assert.equal(bodyOf('Vulcan'), null);
const side = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
assert.match(side, /if \(m\.kind === 'bars'\) \{ const c = checkBars\(m\)/); assert.match(side, /v\.dataset === 'solar' \? solarSystemInfographic\(\)/);
ok('wired in: data-built visuals, and model-written charts and timelines checked and put right');
{
  const b = bodiesSceneAsked('Create Saturn with Titan orbiting it.');
  assert.deepEqual(b, { planet: 'saturn', moons: ['titan'] });
  const sc = bodiesScene(b);
  assert.deepEqual(sc.parts.map((p) => [p.shape, p.label]), [['sphere', 'Saturn'], ['torus', 'rings'], ['sphere', 'Titan']]);
  assert.equal(sc.parts[2].motion.do, 'orbit'); assert.deepEqual(sc.parts[2].motion.around, [0, 0, 0]); assert(sc.parts[2].at[0] > 1.3, 'Titan orbits outside the rings');
  assert.match(sc.title, /not to scale/); assert.match(sc.notes[0], /Titan: 5,149\.5 km across, orbits every 15\.945 days at 1,221,870 km/);
  assert.equal(bodiesSceneAsked('Make a 3D model of a car engine'), null);
  assert.deepEqual(bodiesSceneAsked('Make a 3D model of Earth and the Moon'), { planet: 'earth', moons: ['moon'] });
  ok('Saturn with Titan is built from the data (a real model left the planet out, twice): a sphere, its rings, Titan orbiting outside them; its real size and period said');
}
console.log('science tests: passed');
