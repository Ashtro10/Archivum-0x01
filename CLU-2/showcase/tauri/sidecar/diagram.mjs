// CLU: a flowchart drawn on screen is also saved as diagrams anyone can edit: an Excalidraw file (.excalidraw, the
// open JSON format of Excalidraw, MIT: opens and edits in excalidraw.com, the Excalidraw desktop app or VS Code's
// Excalidraw extension, with boxes, text and arrows bound to them) and Mermaid source (.mmd, text). No library is
// needed to write either: the layout (layers from the links, start to end) and both files are made here.
import fs from 'node:fs';
import path from 'node:path';

/** Layers from the links: each node one below the furthest node that leads to it. A link back to a node still being
 *  walked (a loop: "no → boil again") is set aside, found by a walk from the nodes in their given order. → Map(id → layer). */
export function layers(nodes, links) {
  const ids = nodes.map((n) => n.id), has = new Set(ids), out = new Map(ids.map((i) => [i, []]));
  for (const l of links) if (has.has(l.from) && has.has(l.to) && l.from !== l.to) out.get(l.from).push(l.to);
  const state = new Map(), back = new Set();
  const walk = (id) => { state.set(id, 1); for (const to of out.get(id)) { if (state.get(to) === 1) back.add(`${id}>${to}`); else if (!state.has(to)) walk(to); } state.set(id, 2); };
  for (const i of ids) if (!state.has(i)) walk(i);
  const into = new Map(ids.map((i) => [i, []]));
  for (const [from, tos] of out) for (const to of tos) if (!back.has(`${from}>${to}`)) into.get(to).push(from);
  const depth = new Map();
  const d = (id) => { if (depth.has(id)) return depth.get(id); const v = Math.max(-1, ...into.get(id).map(d)) + 1; depth.set(id, v); return v; };
  for (const i of ids) d(i);
  return depth;
}

const W = 220, H = 70, GAP_X = 60, GAP_Y = 80;
let seq = 0;
const rid = () => `clu${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** The Excalidraw scene for a flow mark { title, dir, nodes: [{id, text, shape}], links: [{from, to, label}] }. */
export function excalidrawOf(m) {
  const nodes = (m.nodes ?? []).filter((n) => n && n.id), links = (m.links ?? []).filter((l) => l && l.from && l.to);
  const depth = layers(nodes, links), right = m.dir === 'right', rows = new Map();
  for (const n of nodes) { const k = depth.get(n.id) ?? 0; rows.set(k, [...(rows.get(k) ?? []), n]); }
  const at = new Map(), els = [];
  const base = { angle: 0, strokeColor: '#1e1e1e', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 2, strokeStyle: 'solid', roughness: 1, opacity: 100, groupIds: [], frameId: null, seed: 1, version: 1, versionNonce: 1, isDeleted: false, updated: 1, link: null, locked: false };
  for (const [k, row] of [...rows.entries()].sort((a, b) => a[0] - b[0])) {
    row.forEach((n, i) => {
      const off = (i - (row.length - 1) / 2) * (right ? H + GAP_Y : W + GAP_X);
      const x = right ? k * (W + GAP_X * 2) : off, y = right ? off : k * (H + GAP_Y);
      const box = { ...base, id: rid(), type: n.shape === 'diamond' ? 'diamond' : n.shape === 'round' ? 'ellipse' : 'rectangle', x, y, width: W, height: H, backgroundColor: n.shape === 'diamond' ? '#ffec99' : n.shape === 'round' ? '#b2f2bb' : '#a5d8ff', roundness: n.shape === 'box' || !n.shape ? { type: 3 } : null, boundElements: [] };
      const text = { ...base, id: rid(), type: 'text', x: x + 10, y: y + H / 2 - 12, width: W - 20, height: 24, text: String(n.text ?? n.id), originalText: String(n.text ?? n.id), fontSize: 16, fontFamily: 1, textAlign: 'center', verticalAlign: 'middle', containerId: box.id, lineHeight: 1.25, autoResize: true, roundness: null, boundElements: [] };
      box.boundElements.push({ type: 'text', id: text.id });
      at.set(n.id, box); els.push(box, text);
    });
  }
  for (const l of links) {
    const a = at.get(l.from), b = at.get(l.to);
    if (!a || !b) continue;
    const sx = a.x + W / 2, sy = a.y + H, ex = b.x + W / 2, ey = b.y;
    const [x0, y0, x1, y1] = right ? [a.x + W, a.y + H / 2, b.x, b.y + H / 2] : [sx, sy, ex, ey];
    const arrow = { ...base, id: rid(), type: 'arrow', x: x0, y: y0, width: Math.abs(x1 - x0), height: Math.abs(y1 - y0), points: [[0, 0], [x1 - x0, y1 - y0]], startBinding: { elementId: a.id, focus: 0, gap: 4 }, endBinding: { elementId: b.id, focus: 0, gap: 4 }, startArrowhead: null, endArrowhead: 'arrow', roundness: { type: 2 }, boundElements: [], lastCommittedPoint: null };
    a.boundElements.push({ type: 'arrow', id: arrow.id }); b.boundElements.push({ type: 'arrow', id: arrow.id });
    els.push(arrow);
    if (l.label) {
      const t = { ...base, id: rid(), type: 'text', x: (x0 + x1) / 2 - 50, y: (y0 + y1) / 2 - 10, width: 100, height: 20, text: String(l.label), originalText: String(l.label), fontSize: 14, fontFamily: 1, textAlign: 'center', verticalAlign: 'middle', containerId: arrow.id, lineHeight: 1.25, autoResize: true, roundness: null, boundElements: [] };
      arrow.boundElements.push({ type: 'text', id: t.id }); els.push(t);
    }
  }
  return { type: 'excalidraw', version: 2, source: 'https://github.com/Ashtro10/Archivum-0x01 (CLU)', elements: els, appState: { viewBackgroundColor: '#ffffff', gridSize: null }, files: {} };
}

const mq = (s) => String(s).replace(/["\n]/g, (c) => (c === '"' ? '#quot;' : ' '));
const mid = (s) => String(s).replace(/[^A-Za-z0-9_]/g, '_') || 'n';
/** The Mermaid source for a flow mark. */
export function mermaidOf(m) {
  const out = [`flowchart ${m.dir === 'right' ? 'LR' : 'TD'}`];
  if (m.title) out.unshift(`---\ntitle: ${mq(m.title)}\n---`);
  for (const n of m.nodes ?? []) { const t = mq(n.text ?? n.id); out.push(`  ${mid(n.id)}${n.shape === 'diamond' ? `{"${t}"}` : n.shape === 'round' ? `(["${t}"])` : `["${t}"]`}`); }
  for (const l of m.links ?? []) out.push(`  ${mid(l.from)} -->${l.label ? `|"${mq(l.label)}"|` : ''} ${mid(l.to)}`);
  return `${out.join('\n')}\n`;
}

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'flowchart';
/** Saves both; → { excalidraw, mermaid } paths. */
export function saveDiagram({ dir, mark, now = Date.now() }) {
  fs.mkdirSync(dir, { recursive: true });
  const base = path.join(dir, `${slug(mark.title ?? 'flowchart')}-${new Date(now).toISOString().slice(0, 19).replace(/[:T]/g, '-')}`);
  fs.writeFileSync(`${base}.excalidraw`, JSON.stringify(excalidrawOf(mark), null, 2));
  fs.writeFileSync(`${base}.mmd`, mermaidOf(mark));
  return { excalidraw: `${base}.excalidraw`, mermaid: `${base}.mmd` };
}
