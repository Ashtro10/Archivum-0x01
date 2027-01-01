// CLU Stage 2 (capabilities.mjs): one registry over CLU's tools, skills, connections, evolved skills, agents and
// engines, each with the standard description and a health from its real check; search by need; the model's tool.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { z } from 'zod';
import { capabilityTool, createCapabilities, schemaOf } from '../capabilities.mjs';
import { SUBAGENTS, activeCrew } from '../subagents.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const tools = [
  { name: 'web_search', description: 'Search the web for current information.', parameters: z.object({ query: z.string() }) },
  { name: 'draw', description: 'Draw on screen: diagrams, charts, graphs, timelines, molecules, 3D models, maps.', parameters: z.object({ beats: z.array(z.any()) }) },
  { name: 'make_image', description: 'Make a picture with the image model on this computer.', parameters: z.object({ prompt: z.string() }) },
  { name: 'write_file', description: 'Write a file.', parameters: z.object({ path: z.string(), content: z.string() }) },
  { name: 'act_in_app', description: 'Do things in another app: click, type.', parameters: z.object({ steps: z.array(z.any()) }) },
];
let off = new Set(), image = false;
const caps = createCapabilities({
  tools: () => tools, skills: () => [{ slug: 'weekly-report', name: 'Weekly report', description: 'How to write the weekly status report' }],
  connections: () => [{ name: 'gmail', enabled: true }], evolved: () => [{ name: 'temperature_converter', active: 'v1', enabled: true, network: [], description: 'Convert temperatures between Celsius and Fahrenheit', stats: { runs: 3 } }],
  agents: () => activeCrew({}, () => true, null, { chatModel: true }), isOn: (n) => !off.has(n),
  engines: () => ({ image: { installed: image, detail: image ? 'ready' : 'not installed' }, hands: { installed: true }, sandbox: { installed: true } }),
});
const list = caps.list();
const keys = ['id', 'name', 'source', 'description', 'input', 'output', 'execution', 'dependencies', 'installed', 'platforms', 'online', 'permission', 'security', 'timeoutMs', 'health', 'verify', 'fallback'];
for (const c of list) for (const k of keys) assert(k in c, `${c.id}: ${k}`);
assert.deepEqual([...new Set(list.map((c) => c.source))].sort(), ['agent', 'engine', 'evolved', 'mcp', 'native', 'skill']);
assert.equal(list.filter((c) => c.source === 'agent').length, SUBAGENTS.length);
assert.equal(new Set(list.map((c) => c.id)).size, list.length, 'no duplicates');
ok(`${list.length} capabilities from six sources, each with all ${keys.length} fields, no duplicates`);

assert.deepEqual(schemaOf(tools[0]).properties.query, { type: 'string' }, 'the input schema as JSON Schema');
assert.equal(caps.get('write_file').permission, 'actions'); assert.equal(caps.get('write_file').security, 'change');
assert.equal(caps.get('web_search').online, true); assert.deepEqual(caps.get('web_search').fallback, ['web_fetch']);
assert.equal(caps.get('act_in_app').permission, 'yes');
ok('input schemas, permission, risk, online and fallbacks are described');

assert.deepEqual([caps.get('make_image').installed, caps.get('make_image').health.ok], [false, false]);
image = true; assert.equal(caps.get('make_image').health.ok, true, 'health follows the real check');
off.add('web_search'); assert.match(caps.get('web_search').health.detail, /switched off/); off.clear();
assert.match(caps.health().map((h) => h.id).join(' '), /^$|engine/, 'health lists what is not ready');
ok('health comes from the same checks that offer them: an engine not installed, a tool switched off');

assert.equal(caps.find('molecule diagram chart')[0].name, 'draw');
assert.equal(caps.find('convert celsius to fahrenheit')[0].name, 'temperature_converter');
assert.equal(caps.find('write the weekly status report')[0].source, 'skill');
assert.deepEqual(caps.find(''), []);
const t = capabilityTool(caps);
assert.match(await t.execute({ query: 'make a picture' }), /make_image \[native\] ready/);
image = false; assert.match(await t.execute({ query: 'make a picture' }), /NOT READY: not installed/);
assert.match(await t.execute({ query: 'zzzz qqqq' }), /Nothing CLU has matches/);
ok('found by what a request needs (a skill, an evolved ability, a tool); the model\'s tool says what is ready and what is not');

const side = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
assert.match(side, /tools\.push\(capabilityTool\(capabilities\)\)/); assert.match(side, /installed: !!img/);
ok('wired into the sidecar, over its real tool list and engine checks');
{
  const { ENGINES } = await import('../capabilities.mjs');
  const c2 = createCapabilities({ tools: () => [], engines: () => Object.fromEntries(Object.entries(ENGINES).map(([k, e]) => [k, { ...e, installed: true }])) });
  const e = c2.list({ source: 'engine' });
  assert.deepEqual(e.map((x) => x.id).sort(), ['engine:rdkit', 'engine:science', 'engine:searxng', 'engine:threejs', 'engine:vegalite', 'engine:vistimeline']);
  for (const x of e) for (const k of ['licence', 'hardware', 'memory', 'startup', 'typical', 'verify', 'recovery', 'input', 'output', 'execution']) assert(x[k], `${x.id}: ${k}`);
  assert.equal(c2.find('interactive timeline zoom')[0].id, 'engine:vistimeline'); assert.equal(c2.find('molecule formula structure')[0].id, 'engine:rdkit');
  assert.match(side, /capabilities\.list\(\{ source: 'engine' \}\)\.map\(\(c\) => \(\{ name: c\.name/, "Project Evolve's inventory has the engines");
  ok('the specialist engines are registry entries with licence, hardware, memory, start-up and typical time, verification and recovery; found by need; Project Evolve sees them');
}
console.log('capabilities tests: passed');
