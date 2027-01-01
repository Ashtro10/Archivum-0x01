// CLU: interactive versions of charts and timelines, saved as files that open offline in any browser:
// - charts with Vega-Lite (BSD-3-Clause): hover for each value, drag to pan, wheel to zoom, a data table;
// - timelines with vis-timeline (Apache-2.0 OR MIT): zoom and scroll through time, drag, edit and add events.
// Built from the same checked data CLU drew on screen (no model-written code); the libraries are inlined (vendor.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { inline, vendor } from './vendor.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const json = (v) => JSON.stringify(v).replace(/</g, '\\u003c');
const slug = (s, d) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || d;
const stamp = (now) => new Date(now).toISOString().slice(0, 19).replace(/[:T]/g, '-');
const page = (title, head, body) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="generator" content="CLU">
<title>${esc(title)} · CLU</title>
<style>html,body{margin:0;background:#05080b;color:#cfefff;font:14px system-ui,Segoe UI,sans-serif}header{padding:14px 18px}header b{font-size:18px;color:#e8fdff}header span{opacity:.7;margin-left:8px}main{padding:0 18px 18px}footer{padding:0 18px 14px;opacity:.6;font-size:12px}</style>
${head}</head><body><header><b>${esc(title)}</b><span>CLU</span></header><main>${body}</main></body></html>
`;

/** The Vega-Lite spec for a graph mark (x, y points per plot) or a bars mark. */
export function vegaSpec(m) {
  const base = { $schema: 'https://vega.github.io/schema/vega-lite/v6.json', width: 'container', height: 420, background: '#05080b',
    config: { axis: { labelColor: '#9fd8e8', titleColor: '#cfefff', gridColor: '#15303a', domainColor: '#2a5563' }, legend: { labelColor: '#cfefff', titleColor: '#cfefff' }, view: { stroke: null } } };
  if (m.kind === 'bars') {
    const values = (m.bars ?? []).map((b) => ({ label: String(b.label), value: Number(b.value) }));
    return { ...base, data: { values }, mark: { type: 'bar', tooltip: true, cornerRadiusEnd: 3 },
      encoding: { x: { field: 'label', type: 'nominal', sort: null, title: null }, y: { field: 'value', type: 'quantitative', title: m.unit ?? null }, color: { value: '#5ee0f0' }, tooltip: [{ field: 'label', title: 'what' }, { field: 'value', title: m.unit ?? 'value', format: ',.4~g' }] } };
  }
  const values = (m.plots ?? []).flatMap((p, k) => (p.points ?? []).map(([x, y]) => ({ x, y, series: p.label ?? `series ${k + 1}` })));
  return { ...base, data: { values },
    layer: [
      { mark: { type: 'line', point: { filled: true, size: 60 }, strokeWidth: 2.5, tooltip: true }, params: [{ name: 'zoom', select: 'interval', bind: 'scales' }],
        encoding: { x: { field: 'x', type: 'quantitative', title: m.x_label ?? null }, y: { field: 'y', type: 'quantitative', title: m.y_label ?? null, axis: { format: ',.4~s' } }, color: { field: 'series', type: 'nominal', title: null, scale: { range: ['#5ee0f0', '#ffb347', '#c39bff', '#7dff9a'] } },
          tooltip: [{ field: 'series', title: 'series' }, { field: 'x', title: m.x_label ?? 'x' }, { field: 'y', title: m.y_label ?? 'y', format: ',.2f' }] } },
    ] };
}

/** A chart's page: the Vega-Lite chart and a table of every value. */
export function chartHtml(m) {
  const spec = vegaSpec(m), rows = spec.data.values;
  const cols = m.kind === 'bars' ? ['label', 'value'] : ['series', 'x', 'y'];
  const table = `<details style="margin-top:12px"><summary>Every value (${rows.length})</summary><table style="border-collapse:collapse;margin-top:8px">${rows.map((r) => `<tr>${cols.map((c) => `<td style="padding:2px 12px;border-bottom:1px solid #15303a">${esc(typeof r[c] === 'number' ? r[c].toLocaleString('en-US', { maximumFractionDigits: 2 }) : r[c])}</td>`).join('')}</tr>`).join('')}</table></details>`;
  return page(m.title ?? 'Chart', `<script>${inline(vendor('vega'))}</script><script>${inline(vendor('vegaLite'))}</script><script>${inline(vendor('vegaEmbed'))}</script>`,
    `<div id="chart" style="width:100%"></div><p style="opacity:.7">Hover a point for its value · drag to pan · wheel to zoom · double-click to reset</p>${table}
<script id="spec" type="application/json">${json(spec)}</script>
<script>vegaEmbed('#chart', JSON.parse(document.getElementById('spec').textContent), { actions: { export: true, source: false, compiled: false, editor: false }, renderer: 'svg' }).then((r) => { window.__clu = { ok: true, points: r.view.data('source_0').length, view: r.view }; }).catch((e) => { window.__clu = { ok: false, error: String(e) }; document.body.append(String(e)); });</script>`);
}

/** A date for vis-timeline from a timeline event's "when": a full date, a year and month, a year (BC/BCE as negative
 *  years: "753 BC"; AD/CE or bare years from 1 to 9999). ISO with an extended year, which vis-timeline reads. Else null. */
export function startOf(when) {
  const w = String(when ?? '').trim();
  const iso = (y, m = 1, d = 1) => `${y < 0 ? '-' : y > 9999 ? '+' : ''}${String(Math.abs(y)).padStart(y < 0 || y > 9999 ? 6 : 4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  let m;
  if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(w))) return iso(+m[1], +m[2], +m[3]);
  if ((m = /^(\d{4})-(\d{2})$/.exec(w))) return iso(+m[1], +m[2]);
  if ((m = /\b(\d{1,4})\s*(BC|BCE|B\.C\.)(?![a-z])/i.exec(w))) return iso(-(+m[1]) + 1); // 1 BC is year 0 in ISO
  if ((m = /\b(\d{1,4})\s*(AD|CE|A\.D\.)(?![a-z])|\b(?:AD|A\.D\.)\s*(\d{1,4})\b/i.exec(w))) return iso(+(m[1] ?? m[3]));
  if ((m = /\b(\d{3,4})\b/.exec(w))) return iso(+m[1]);
  return null;
}
/** A timeline's page: vis-timeline, zoomable, movable, editable. events: [{ when, text, date? }] */
export function timelineHtml({ title, events }) {
  const items = (events ?? []).map((e, i) => ({ id: i + 1, content: esc(e.text), start: e.date ?? startOf(e.when), title: `${esc(e.when)}: ${esc(e.text)}${e.source ? ` (source: ${esc(e.source)})` : ''}` })).filter((x) => x.start);
  if (!items.length) throw new Error('No event has a date CLU can place.');
  return page(title ?? 'Timeline', `<style>${inline(vendor('visTimelineCss'))}</style><style>.vis-timeline{background:#0b141a;border-color:#1f5b66;color:#cfefff}.vis-item{background:#123a44;border-color:#5ee0f0;color:#e8fdff}.vis-item.vis-selected{background:#1e6a78}.vis-time-axis .vis-text{color:#9fd8e8}</style><script>${inline(vendor('visTimeline'))}</script>`,
    `<div id="tl"></div><p style="opacity:.7">Scroll to zoom · drag to move through time · double-click empty space to add an event · select one to drag or delete it</p>
<script id="items" type="application/json">${json(items)}</script>
<script>const items = new vis.DataSet(JSON.parse(document.getElementById('items').textContent));
const tl = new vis.Timeline(document.getElementById('tl'), items, { editable: true, zoomable: true, moveable: true, stack: true, margin: { item: 12 }, orientation: 'top' });
window.__clu = { ok: true, items: items.length, tl };</script>`);
}

/** Saves a page; → its path. */
export function saveInteractive({ dir, kind, title, html, now = Date.now() }) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${slug(title, kind)}-${stamp(now)}.html`);
  fs.writeFileSync(file, html);
  return file;
}
