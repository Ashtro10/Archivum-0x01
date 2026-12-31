// CLU: a flowchart is also saved to edit: an Excalidraw file and Mermaid source (diagram.mjs). Their structure is
// checked here; opening both in the real Excalidraw (restoreElements, exportToSvg) and Mermaid (render) was checked
// in Chromium (docs/capabilities/ACCEPTANCE.md).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { excalidrawOf, layers, mermaidOf, saveDiagram } from '../diagram.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const flow = { kind: 'flow', title: 'Make tea', dir: 'down', nodes: [{ id: 'a', text: 'Boil water', shape: 'round' }, { id: 'b', text: 'Hot enough?', shape: 'diamond' }, { id: 'c', text: 'Pour "the" water', shape: 'box' }, { id: 'd', text: 'Done', shape: 'round' }],
  links: [{ from: 'a', to: 'b' }, { from: 'b', to: 'a', label: 'no' }, { from: 'b', to: 'c', label: 'yes' }, { from: 'c', to: 'd' }] };
assert.deepEqual(Object.fromEntries(layers(flow.nodes, flow.links)), { a: 0, b: 1, c: 2, d: 3 }, 'layers follow the links; a loop back is cut');
const ex = excalidrawOf(flow), byId = new Map(ex.elements.map((e) => [e.id, e]));
assert.equal(ex.type, 'excalidraw'); assert.equal(ex.version, 2);
assert.deepEqual(ex.elements.filter((e) => ['rectangle', 'diamond', 'ellipse'].includes(e.type)).map((e) => e.type), ['ellipse', 'diamond', 'rectangle', 'ellipse']);
const arrows = ex.elements.filter((e) => e.type === 'arrow');
assert.equal(arrows.length, 4);
for (const a of arrows) { assert(byId.get(a.startBinding.elementId) && byId.get(a.endBinding.elementId)); assert(byId.get(a.startBinding.elementId).boundElements.some((b) => b.id === a.id)); }
for (const t of ex.elements.filter((e) => e.type === 'text' && e.containerId)) assert(byId.get(t.containerId).boundElements.some((b) => b.id === t.id), 'text is bound to its shape');
assert.equal(new Set(ex.elements.map((e) => e.id)).size, ex.elements.length);
ok('the Excalidraw scene: a shape per node (box, diamond, round), arrows bound at both ends, labels bound to their shapes and arrows, unique ids');
const mm = mermaidOf(flow);
assert.match(mm, /^---\ntitle: Make tea\n---\nflowchart TD\n/); assert.match(mm, /a\(\["Boil water"\]\)/); assert.match(mm, /b\{"Hot enough\?"\}/); assert.match(mm, /c\["Pour #quot;the#quot; water"\]/); assert.match(mm, /b -->\|"no"\| a/);
ok('the Mermaid source: shapes, labels and quotes escaped');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-diag-'));
const f = saveDiagram({ dir, mark: flow, now: Date.UTC(2026, 11, 31, 19, 0, 0) });
assert.equal(path.basename(f.excalidraw), 'make-tea-2026-12-31-19-00-00.excalidraw'); assert(JSON.parse(fs.readFileSync(f.excalidraw, 'utf8')).elements.length > 0); assert(fs.readFileSync(f.mermaid, 'utf8').startsWith('---'));
fs.rmSync(dir, { recursive: true, force: true });
const side = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8'), tl = fs.readFileSync(new URL('../tools.mjs', import.meta.url), 'utf8');
assert.match(side, /saveDiagram: \(\{ mark \}\) => saveDiagram\(\{ dir: path\.join\(STORE_DIR, 'diagrams'\), mark \}\)/); assert.match(tl, /m\.kind === 'flow' && Array\.isArray\(m\.nodes\)[^]*?Saved the flowchart to edit/);
ok('every flowchart drawn is saved to Data/diagrams as both');
console.log('diagram tests: passed');
