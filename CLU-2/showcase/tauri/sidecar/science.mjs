// CLU: scientific data CLU draws from and checks against, instead of the model's memory (a real Qwen3 4B gave the Sun
// as 1 Earth mass; it is 332,946). Values:
// - Sun, Earth and Jupiter constants: IAU 2015 nominal values, as Astropy's astropy.constants has them (checked against
//   Astropy 8.0.3 in test/science.test.mjs);
// - planets, the Moon, Pluto and Titan: NASA's Planetary Fact Sheet and Saturnian Satellite Fact Sheet;
// - space milestones: NASA history pages (each with its source).
// Unit conversions are CLU's own (checked against Pint 0.26.2 in the test). Every value carries where it came from.

const FACTSHEET = 'https://nssdc.gsfc.nasa.gov/planetary/factsheet/';
const IAU = 'IAU 2015 Resolution B3 nominal values (astropy.constants)';
// mass kg, mean diameter km, mean distance from the Sun 10^6 km (the Moon: from Earth; Titan: from Saturn), orbital period
// days. Moon counts are left out on purpose: they change as new moons are confirmed.
export const BODIES = {
  sun: { name: 'Sun', kind: 'star', mass: 1.988409870698051e30, diameter: 1391400, source: IAU },
  mercury: { name: 'Mercury', kind: 'planet', mass: 0.330e24, diameter: 4879, distance: 57.9, period: 88.0, source: FACTSHEET },
  venus: { name: 'Venus', kind: 'planet', mass: 4.87e24, diameter: 12104, distance: 108.2, period: 224.7, source: FACTSHEET },
  earth: { name: 'Earth', kind: 'planet', mass: 5.972167867791379e24, diameter: 12756, distance: 149.6, period: 365.2, source: `${FACTSHEET}; mass ${IAU}` },
  moon: { name: 'Moon', kind: 'moon', of: 'earth', mass: 0.07346e24, diameter: 3475, distance: 0.384, period: 27.3, source: `${FACTSHEET}moonfact.html` },
  mars: { name: 'Mars', kind: 'planet', mass: 0.642e24, diameter: 6792, distance: 228.0, period: 687.0, source: FACTSHEET },
  jupiter: { name: 'Jupiter', kind: 'planet', mass: 1.8981245973360505e27, diameter: 142984, distance: 778.5, period: 4331, source: `${FACTSHEET}; mass ${IAU}` },
  saturn: { name: 'Saturn', kind: 'planet', mass: 568e24, diameter: 120536, distance: 1432.0, period: 10747, source: FACTSHEET },
  uranus: { name: 'Uranus', kind: 'planet', mass: 86.8e24, diameter: 51118, distance: 2867.0, period: 30589, source: FACTSHEET },
  neptune: { name: 'Neptune', kind: 'planet', mass: 102e24, diameter: 49528, distance: 4515.0, period: 59800, source: FACTSHEET },
  pluto: { name: 'Pluto', kind: 'dwarf planet', mass: 0.0130e24, diameter: 2376, distance: 5906.4, period: 90560, source: FACTSHEET },
  titan: { name: 'Titan', kind: 'moon', of: 'saturn', mass: 0.13452e24, diameter: 5149.5, distance: 1.22187, period: 15.945, source: `${FACTSHEET}saturniansatfact.html` },
};
const ALIASES = { sol: 'sun', 'the sun': 'sun', luna: 'moon', 'the moon': 'moon', 'earth\'s moon': 'moon' };
/** A body by name ("Jupiter", "the Moon"), or null. */
export function bodyOf(name) {
  const k = String(name ?? '').toLowerCase().replace(/[^a-z' ]/g, '').trim();
  return BODIES[ALIASES[k] ?? k] ?? BODIES[k.replace(/^the /, '')] ?? null;
}

// Units: each to the base unit of its quantity (kg, km, days).
export const UNITS = {
  mass: { kg: 1, 'earth masses': BODIES.earth.mass, 'earth mass': BODIES.earth.mass, 'm⊕': BODIES.earth.mass, 'jupiter masses': BODIES.jupiter.mass, 'solar masses': BODIES.sun.mass, tonnes: 1000, 't': 1000 },
  length: { km: 1, m: 1e-3, mi: 1.609344, miles: 1.609344, au: 149597870.7, 'million km': 1e6, 'earth diameters': BODIES.earth.diameter },
  time: { days: 1, day: 1, years: 365.25, year: 365.25, hours: 1 / 24 },
};
const unitKey = (u) => String(u ?? '').toLowerCase().replace(/\s+/g, ' ').replace(/\(|\)/g, '').trim();
/** Which quantity and factor a unit is: → { quantity, factor } or null. */
export function unitOf(u) {
  const k = unitKey(u);
  for (const [q, table] of Object.entries(UNITS)) if (k in table) return { quantity: q, factor: table[k] };
  if (/earth mass/.test(k)) return { quantity: 'mass', factor: BODIES.earth.mass };
  if (/^(kilomet(er|re)s?)$/.test(k)) return { quantity: 'length', factor: 1 };
  return null;
}
/** A property of a body in a unit: value(jupiter, 'mass', 'Earth masses') → 317.83. Null when not known. */
export function value(body, prop, unit) {
  const b = typeof body === 'string' ? bodyOf(body) : body;
  if (!b) return null;
  const base = prop === 'radius' ? (b.diameter ?? NaN) / 2 : prop === 'distance' ? (b.distance ?? NaN) * 1e6 : b[prop];
  if (!Number.isFinite(base)) return null;
  const u = unitOf(unit);
  const want = { mass: 'mass', diameter: 'length', radius: 'length', distance: 'length', period: 'time' }[prop];
  if (!u || u.quantity !== want) return null;
  return base / u.factor;
}

// Which property a chart is about, from its title and unit.
export function propOf(title = '', unit = '') {
  const t = `${title} ${unit}`.toLowerCase();
  if (/mass|heav|weigh/.test(t) || unitOf(unit)?.quantity === 'mass') return 'mass';
  if (/radius|radii/.test(t)) return 'radius';
  if (/diameter|size|wide|width/.test(t)) return 'diameter';
  if (/distance|from the sun|orbit radius|semi-?major/.test(t)) return 'distance';
  if (/period|year length|orbit time|days to orbit/.test(t)) return 'period';
  return null;
}
const round = (v) => (Math.abs(v) >= 100 ? Math.round(v) : Math.abs(v) >= 1 ? Math.round(v * 100) / 100 : Number(v.toPrecision(3)));

/**
 * Bars about known bodies, checked: each value replaced by the sourced one (in the chart's unit) when it differs by
 * more than 2%. → { bars, unit, fixed: [{ label, was, now }], sources } or null when the chart isn't about known bodies.
 */
export function checkBars({ title, unit, bars }) {
  const prop = propOf(title, unit);
  if (!prop || !Array.isArray(bars) || !bars.length || !bars.every((b) => bodyOf(b.label))) return null;
  let u = unit;
  if (!unitOf(u) || unitOf(u).quantity !== ({ mass: 'mass', period: 'time' }[prop] ?? 'length')) u = prop === 'mass' ? 'Earth masses' : prop === 'period' ? 'days' : 'km';
  const fixed = [], sources = new Set();
  const out = bars.map((b) => {
    const body = bodyOf(b.label), v = value(body, prop, u);
    if (v == null) return b;
    sources.add(body.source);
    if (!(Number.isFinite(Number(b.value)) && Math.abs(Number(b.value) - v) <= Math.abs(v) * 0.02)) fixed.push({ label: body.name, was: b.value, now: round(v) });
    return { ...b, label: body.name, value: round(v) };
  });
  return { bars: out, unit: u, prop, fixed, sources: [...sources] };
}

// ---------------------------------------------------------------- space history
const NASA = 'https://www.nasa.gov/history/';
export const MILESTONES = [
  { id: 'sputnik', when: '1957-10-04', short: '1957', text: 'Sputnik 1, the first artificial satellite', match: /\bsputnik( ?1)?\b(?!.*\b2\b)/i, source: `${NASA}sputnik/` },
  { id: 'sputnik2', when: '1957-11-03', short: '1957', text: 'Sputnik 2 carries Laika into orbit', match: /\bsputnik ?2\b|\blaika\b/i, source: `${NASA}sputnik/` },
  { id: 'explorer1', when: '1958-02-01', short: '1958', text: 'Explorer 1, the first US satellite', match: /\bexplorer ?1\b/i, source: 'https://www.jpl.nasa.gov/missions/explorer-1' },
  { id: 'gagarin', when: '1961-04-12', short: '1961', text: 'Yuri Gagarin, the first human in space (Vostok 1)', match: /\bgagarin\b|\bvostok ?1\b|first (hu)?man in space/i, source: `${NASA}yuri-gagarin/` },
  { id: 'shepard', when: '1961-05-05', short: '1961', text: 'Alan Shepard, the first American in space', match: /\bshepard\b|freedom 7/i, source: 'https://www.nasa.gov/mission/mercury-redstone-3/' },
  { id: 'glenn', when: '1962-02-20', short: '1962', text: 'John Glenn orbits Earth', match: /\bjohn glenn\b|friendship 7/i, source: 'https://www.nasa.gov/mission/mercury-atlas-6/' },
  { id: 'tereshkova', when: '1963-06-16', short: '1963', text: 'Valentina Tereshkova, the first woman in space', match: /tereshkova|first woman in space/i, source: 'https://www.esa.int/' },
  { id: 'leonov', when: '1965-03-18', short: '1965', text: 'Alexei Leonov makes the first spacewalk', match: /leonov|first space ?walk/i, source: `${NASA}` },
  { id: 'apollo8', when: '1968-12-24', short: '1968', text: 'Apollo 8 orbits the Moon', match: /apollo ?8\b/i, source: 'https://www.nasa.gov/mission/apollo-8/' },
  { id: 'apollo11', when: '1969-07-20', short: '1969', text: 'Apollo 11 lands the first humans on the Moon', match: /apollo ?11\b|moon landing|first (humans?|men|people) on the moon|armstrong/i, source: 'https://www.nasa.gov/mission/apollo-11/' },
  { id: 'salyut1', when: '1971-04-19', short: '1971', text: 'Salyut 1, the first space station', match: /salyut/i, source: `${NASA}` },
  { id: 'skylab', when: '1973-05-14', short: '1973', text: 'Skylab, the first US space station', match: /skylab/i, source: 'https://www.nasa.gov/skylab/' },
  { id: 'apollosoyuz', when: '1975-07-17', short: '1975', text: 'Apollo and Soyuz dock in orbit', match: /apollo.?soyuz|handshake in space/i, source: 'https://www.nasa.gov/apollo-soyuz-test-project/' },
  { id: 'shuttle', when: '1981-04-12', short: '1981', text: 'The first Space Shuttle flight (STS-1)', match: /space shuttle|sts-?1\b|columbia.*first/i, source: 'https://www.nasa.gov/mission/sts-1/' },
  { id: 'mir', when: '1986-02-20', short: '1986', text: 'Mir\'s core module is launched', match: /\bmir\b/i, source: `${NASA}` },
  { id: 'hubble', when: '1990-04-24', short: '1990', text: 'The Hubble Space Telescope is launched', match: /hubble/i, source: 'https://science.nasa.gov/mission/hubble/' },
  { id: 'iss-zarya', when: '1998-11-20', short: '1998', text: 'Zarya, the ISS\'s first module, is launched', match: /\b(iss|international space station|zarya)\b/i, source: 'https://www.nasa.gov/international-space-station/space-station-assembly-elements/' },
  { id: 'iss-crew', when: '2000-11-02', short: '2000', text: 'Expedition 1: the ISS\'s first resident crew arrives', match: /\b(iss|international space station)\b.*\b(crew|operational|occupied|resident|expedition)\b|expedition 1\b/i, source: 'https://www.nasa.gov/mission/expedition-1/' },
];

/** The milestones a request names ("with Sputnik, Yuri Gagarin, Apollo 11 and the ISS"), in date order. */
export function milestonesNamed(text) {
  const t = String(text);
  const hit = MILESTONES.filter((m) => m.id !== 'iss-crew' && m.match.test(t));
  // The ISS named: both its first module (1998) and its first crew (2000), the two dates it is known by.
  if (hit.some((m) => m.id === 'iss-zarya')) hit.push(MILESTONES.find((m) => m.id === 'iss-crew'));
  return hit.sort((a, b) => a.when.localeCompare(b.when));
}
/** A request for a space-history timeline: → its events (named ones, or the Space Race's best known), or null. */
export function spaceTimelineAsked(text) {
  const t = String(text);
  if (!/\btime ?line\b/i.test(t) || !/\b(space race|space (history|exploration|age)|moon landing|apollo|sputnik|gagarin|iss|international space station|nasa)\b/i.test(t)) return null;
  const named = milestonesNamed(t);
  const ids = named.length >= 2 ? named.map((m) => m.id) : ['sputnik', 'explorer1', 'gagarin', 'tereshkova', 'leonov', 'apollo8', 'apollo11', 'apollosoyuz'];
  return MILESTONES.filter((m) => ids.includes(m.id));
}
/**
 * A timeline's events checked against the milestones: a known event's year put right when it's wrong; the ISS's first
 * module (1998) added when the ISS is there without it. → { events, fixed: [..], added: [..] }.
 */
export function checkTimeline(events) {
  const fixed = [], added = [];
  let out = (events ?? []).map((e) => {
    const m = MILESTONES.find((x) => x.match.test(String(e.text ?? '')) && !(x.id === 'iss-zarya' && /crew|operational|occupied|resident/i.test(e.text)));
    if (!m) return e;
    const year = /\b(1[89]\d\d|20\d\d)\b/.exec(String(e.when ?? ''))?.[1];
    if (year && year !== m.short) { fixed.push({ text: e.text, was: e.when, now: m.short }); return { ...e, when: m.short }; }
    return e;
  });
  const hasIss = out.some((e) => /\b(iss|international space station)\b/i.test(e.text));
  if (hasIss && !out.some((e) => String(e.when).startsWith('1998'))) {
    const z = MILESTONES.find((m) => m.id === 'iss-zarya');
    out.push({ when: z.short, text: z.text.slice(0, 60) }); added.push(z.text);
  }
  out = out.sort((a, b) => (parseInt(String(a.when).match(/\d{4}/)?.[0] ?? '9999', 10) - parseInt(String(b.when).match(/\d{4}/)?.[0] ?? '9999', 10)));
  return { events: out.slice(0, 10), fixed, added };
}

// ---------------------------------------------------------------- the solar system, drawn from the data
const EM = (k) => value(k, 'mass', 'Earth masses');
/** An infographic of the solar system, every number from the data above: → { title, beats: marks, sources }. */
export function solarSystemInfographic() {
  const planets = ['mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'];
  const sunShare = BODIES.sun.mass / Object.values(BODIES).filter((b) => ['star', 'planet', 'dwarf planet'].includes(b.kind)).reduce((s, b) => s + b.mass, 0);
  const fmt = (v) => v.toLocaleString('en-US', { maximumFractionDigits: v < 10 ? 2 : 0 });
  return {
    title: 'The Solar System',
    sources: [IAU, FACTSHEET],
    beats: [
      { kind: 'card', title: 'The Sun', text: `A star holding ${(sunShare * 100).toFixed(2)}% of the Solar System's mass`, items: [`Mass: ${fmt(EM('sun'))} Earth masses`, `Diameter: ${fmt(BODIES.sun.diameter)} km (${fmt(BODIES.sun.diameter / BODIES.earth.diameter)} Earths)`, '8 planets, 5 recognised dwarf planets'] },
      { kind: 'bars', title: 'Planet masses', unit: 'Earth masses', bars: planets.map((k) => ({ label: BODIES[k].name, value: round(EM(k)) })) },
      { kind: 'bars', title: 'Distance from the Sun', unit: 'AU', bars: planets.map((k) => ({ label: BODIES[k].name, value: round(value(k, 'distance', 'AU')) })) },
      { kind: 'card', title: 'Extremes', text: 'Jupiter is the largest planet; Mercury the smallest', items: [`Jupiter: ${fmt(EM('jupiter'))} Earth masses, ${fmt(BODIES.jupiter.diameter)} km across`, `Saturn's moon Titan (${fmt(BODIES.titan.diameter)} km) is wider than Mercury (${fmt(BODIES.mercury.diameter)} km)`, `Neptune: one orbit takes ${fmt(BODIES.neptune.period / 365.25)} years`] },
    ],
  };
}
export const solarSystemAsked = (t) => /\b(info ?graphic|fact ?sheet|visual (summary|explainer)|explain)\b/i.test(t) && /\bsolar system\b|\bthe planets\b/i.test(t);

// ---------------------------------------------------------------- planets and moons in 3D, from the data
const PLANETS = ['mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto'];
const TONE = { mercury: 'white', venus: 'amber', earth: 'sky', mars: 'coral', jupiter: 'amber', saturn: 'amber', uranus: 'teal', neptune: 'sky', pluto: 'white', moon: 'white', titan: 'coral' };
/** A request for a 3D planet (and its moons): → { planet, moons } by key, or null. */
export function bodiesSceneAsked(text) {
  const t = String(text).toLowerCase();
  if (!/\b(3-?d|model|scene|orbit\w*|revolv\w*|create|make|show|draw|render|build|simulat\w*)\b/.test(t)) return null;
  const planet = PLANETS.find((k) => new RegExp(`\\b${k}\\b`).test(t));
  if (!planet) return null;
  const moons = Object.entries(BODIES).filter(([k, b]) => b.kind === 'moon' && b.of === planet && new RegExp(`\\b${b.name.toLowerCase()}\\b|\\bits moon\\b`).test(t)).map(([k]) => k);
  if (!moons.length && !/\b(3-?d|model|scene)\b/.test(t)) return null;
  return { planet, moons };
}
/**
 * The scene's parts: the planet a sphere, Saturn's rings a flat disc, each moon orbiting it. Sizes and distances are
 * compressed so a small moon stays visible (Titan is 4% of Saturn's width); periods are scaled to 8 to 20 seconds,
 * in their real order. → { title, parts, notes }.
 */
export function bodiesScene({ planet, moons = [] }) {
  const P = BODIES[planet], r = 0.75;
  const parts = [{ shape: 'sphere', at: [0, 0, 0], size: [2 * r, 2 * r, 2 * r], tone: TONE[planet], label: P.name }];
  if (planet === 'saturn') parts.push({ shape: 'torus', at: [0, 0, 0], size: [2.6, 0.2, 2.6], tone: 'white', label: 'rings' }); // in the plane its moons orbit in
  const maxP = Math.max(...moons.map((k) => BODIES[k].period), 1);
  moons.forEach((k, i) => {
    const m = BODIES[k], size = Math.max(0.12, Math.min(0.5, 0.75 * Math.sqrt(m.diameter / P.diameter) * 1.4));
    const dist = 2.0 + i * 0.6 + (planet === 'saturn' ? 0.4 : 0);
    parts.push({ shape: 'sphere', at: [dist, 0, 0], size: [size, size, size], tone: TONE[k] ?? 'white', label: m.name, motion: { do: 'orbit', around: [0, 0, 0], axis: 'y', secs: Math.round(8 + 12 * (m.period / maxP)) } });
  });
  const notes = moons.map((k) => `${BODIES[k].name}: ${BODIES[k].diameter.toLocaleString('en-US')} km across, orbits every ${BODIES[k].period} days at ${(BODIES[k].distance * 1e6).toLocaleString('en-US')} km`);
  return { title: `${P.name}${moons.length ? ` with ${moons.map((k) => BODIES[k].name).join(' and ')}` : ''} (not to scale)`, parts, notes, sources: [P.source, ...moons.map((k) => BODIES[k].source)] };
}
