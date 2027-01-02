// CLU: a dossier as one interactive page (dossier.mjs writes it beside the dossier): the summary, confidence and gaps;
// the source register (provenance, evidence class, canon label); claims with their status and sources; contradictions
// with both sides; a zoomable timeline (vis-timeline); a network of entities (Vega's force layout: drag, hover);
// relationships with their quotes; statistics; follow-up questions. Everything in the page (no network, no CDN), and
// every claim links to the source it came from.
import { inline, vendor } from './vendor.mjs';
import { startOf } from './interactive.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const json = (v) => JSON.stringify(v).replace(/</g, '\\u003c');
const badge = (s) => `<span class="b ${/^verified/.test(s) ? 'ok' : /^disputed/.test(s) ? 'bad' : /^reported/.test(s) ? 'mid' : 'low'}">${esc(s)}</span>`;

export function dossierHtml(d) {
  const src = new Map(d.sources.map((s) => [s.id, s]));
  const ref = (id) => { const s = src.get(id); return s ? `<a href="#${s.id}" title="${esc(s.title)}">[${s.id}]</a>` : ''; };
  const ent = new Map((d.entities ?? []).map((e) => [e.id, e]));
  const items = (d.timeline ?? []).map((e, i) => { const start = e.year ? startOf(String(e.year)) : null; return start ? { id: i + 1, content: esc(e.text.slice(0, 90)), start, title: `${esc(e.when)}: ${esc(e.text)} (source ${esc(e.source)})` } : null; }).filter(Boolean);
  const nodes = (d.entities ?? []).slice(0, 60).map((e, i) => ({ index: i, id: e.id, name: e.name, type: e.type ?? 'other', size: Math.min(900, 60 + e.count * 20) }));
  const idx = new Map(nodes.map((n) => [n.id, n.index]));
  const links = (d.edges ?? []).filter((e) => idx.has(e.a) && idx.has(e.b)).map((e) => ({ source: idx.get(e.a), target: idx.get(e.b), label: e.label, quote: e.evidence[0]?.quote ?? '', src: e.evidence[0]?.source ?? '' }));
  const spec = {
    $schema: 'https://vega.github.io/schema/vega/v5.json', width: 880, height: 520, padding: 0, autosize: 'none', background: '#071016',
    signals: [{ name: 'cx', update: 'width / 2' }, { name: 'cy', update: 'height / 2' }, { name: 'nodeCharge', value: -60 }, { name: 'linkDistance', value: 90 }, { name: 'static', value: false },
      { description: 'State variable for active node fix status.', name: 'fix', value: false, on: [{ events: 'symbol:pointerout[!event.buttons], window:pointerup', update: 'false' }, { events: 'symbol:pointerover', update: 'fix || true' }, { events: '[symbol:pointerdown, window:pointerup] > window:pointermove!', update: 'xy()', force: true }] },
      { description: 'Graph node most recently interacted with.', name: 'node', value: null, on: [{ events: 'symbol:pointerover', update: 'fix === true ? item() : node' }] },
      { description: 'Flag to restart Force simulation upon data changes.', name: 'restart', value: false, on: [{ events: { signal: 'fix' }, update: 'fix && fix.length' }] }],
    data: [{ name: 'node-data', values: nodes }, { name: 'link-data', values: links }],
    scales: [{ name: 'color', type: 'ordinal', domain: ['person', 'organisation', 'place', 'event', 'object', 'work', 'other'], range: ['#5fe8ff', '#ffb347', '#7CFC9A', '#ff6b8b', '#c8a2ff', '#f4f4f0', '#5c7a86'] }],
    marks: [
      { name: 'nodes', type: 'symbol', zindex: 1, from: { data: 'node-data' },
        on: [{ trigger: 'fix', modify: 'node', values: 'fix === true ? {fx: node.x, fy: node.y} : {fx: fix[0], fy: fix[1]}' }, { trigger: '!fix', modify: 'node', values: '{fx: null, fy: null}' }],
        encode: { enter: { fill: { scale: 'color', field: 'type' }, stroke: { value: '#071016' }, tooltip: { signal: "datum.name + ' (' + datum.type + ')'" } }, update: { size: { field: 'size' }, cursor: { value: 'pointer' } } },
        transform: [{ type: 'force', iterations: 300, restart: { signal: 'restart' }, static: { signal: 'static' }, signal: 'force', forces: [{ force: 'center', x: { signal: 'cx' }, y: { signal: 'cy' } }, { force: 'collide', radius: 14 }, { force: 'nbody', strength: { signal: 'nodeCharge' } }, { force: 'link', links: 'link-data', distance: { signal: 'linkDistance' } }] }] },
      { type: 'path', from: { data: 'link-data' }, interactive: true, encode: { update: { stroke: { value: '#1f6b7a' }, strokeWidth: { value: 1 }, tooltip: { signal: "datum.label + (datum.quote ? ': ' + datum.quote : '') + (datum.src ? ' [' + datum.src + ']' : '')" } } },
        transform: [{ type: 'linkpath', require: { signal: 'force' }, shape: 'line', sourceX: 'datum.source.x', sourceY: 'datum.source.y', targetX: 'datum.target.x', targetY: 'datum.target.y' }] },
      { type: 'text', from: { data: 'nodes' }, zindex: 2, interactive: false, encode: { update: { text: { field: 'datum.name' }, x: { field: 'x' }, y: { field: 'y', offset: -10 }, fill: { value: '#cfefff' }, fontSize: { value: 10 }, align: { value: 'center' } } } },
    ],
  };
  const claimRow = (c) => `<li>${badge(c.status)} <b>${esc(ent.get(c.subject)?.name ?? '')}</b> ${esc(c.verb)}: ${c.versions.map((v) => `<span class="v"><b>${esc(v.when)}</b> ${esc(v.text.slice(0, 220))} ${v.sources.map(ref).join(' ')}</span>`).join(' <i>vs</i> ')}</li>`;
  const byType = {}; for (const e of d.entities ?? []) (byType[e.type ?? 'unclassified'] ??= []).push(e);
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(d.subject)}: dossier</title>
<style>${inline(vendor('visTimelineCss'))}</style>
<style>body{background:#03080c;color:#cfefff;font:14px/1.5 system-ui,sans-serif;margin:0;padding:24px 32px}h1{color:#5fe8ff;font-weight:600;margin:0 0 4px}h2{color:#5fe8ff;border-bottom:1px solid #12404c;padding-bottom:4px;margin-top:32px}a{color:#7fdcff}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #12303a;padding:4px 6px;text-align:left;vertical-align:top;font-size:13px}.b{border-radius:3px;padding:0 6px;font-size:11px;white-space:nowrap}.ok{background:#124a2c;color:#8dffb7}.bad{background:#5a1624;color:#ffb3c0}.mid{background:#4a3c12;color:#ffe18d}.low{background:#2a2f33;color:#aab}.v{display:inline}.vis-timeline{background:#071016;border-color:#1f5b66;color:#cfefff}.vis-item{background:#123a44;border-color:#5fe8ff;color:#e6fbff;font-size:11px}.vis-time-axis .vis-text{color:#7fb6c4}small{opacity:.7}ul{padding-left:18px}li{margin:3px 0}</style>
<script>${inline(vendor('visTimeline'))}</script><script>${inline(vendor('vega'))}</script></head><body>
<h1>${esc(d.subject)}</h1><small>Intelligence dossier · ${esc(d.status)} · ${d.sources.length} sources read · ${esc(new Date(d.updatedAt ?? Date.now()).toISOString().slice(0, 16).replace('T', ' '))} UTC${d.universe ? ` · canon rules: ${esc(d.universe)}` : ''}</small>
<h2>Summary</h2><p>${esc(d.summary ?? '')}</p><p><b>Confidence:</b> ${esc(d.confidence ?? 'not assessed')}</p>
${d.missing?.length ? `<p><b>Missing or weak:</b></p><ul>${d.missing.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>` : ''}
<h2>Research questions</h2><ul>${d.questions.map((q) => `<li>${esc(q)}</li>`).join('')}</ul>
<h2>Contradictions (${d.contradictions?.length ?? 0})</h2>${d.contradictions?.length ? `<ul>${d.contradictions.map(claimRow).join('')}</ul>` : '<p>None found among the sources read.</p>'}
<h2>Timeline</h2><div id="tl"></div>
<h2>Network</h2><p><small>People, organisations, places and events; lines are relationships a source states, or names two or more sources mention together. Hover a line for its evidence; drag a node.</small></p><div id="net"></div>
${d.comparison?.length ? `<h2>Comparison: organisations and groups</h2><p><small>From the collected evidence only: how much the sources say about each, their dated events and connections.</small></p><table id="compare"><tr><th>Name</th><th>Mentions</th><th>Sources</th><th>Claims</th><th>Dated span</th><th>Connected to</th><th>A claim</th></tr>${d.comparison.map((c) => `<tr><td>${esc(c.name)}</td><td>${c.mentions}</td><td>${c.sources}</td><td>${c.claims}</td><td>${c.span ? esc(c.span.join(' – ')) : '—'}</td><td>${esc(c.connected.join(', ')) || '—'}</td><td>${c.claim ? `${esc(c.claim.text)} ${ref(c.claim.source)} <small>(${esc(c.claim.status)})</small>` : '—'}</td></tr>`).join('')}</table>` : ''}
<h2>Claims (${d.claims?.length ?? 0})</h2><ul>${(d.claims ?? []).slice(0, 150).map(claimRow).join('')}</ul>
<h2>Entities</h2>${Object.entries(byType).map(([t, es]) => `<p><b>${esc(t)}</b>: ${es.slice(0, 40).map((e) => `${esc(e.name)}${e.aliases.length ? ` <small>(${esc(e.aliases.slice(0, 3).join(', '))})</small>` : ''}`).join(' · ')}</p>`).join('')}
<h2>Relationships</h2><ul>${(d.edges ?? []).filter((e) => e.label !== 'mentioned together').slice(0, 80).map((e) => `<li>${esc(ent.get(e.a)?.name)} <b>${esc(e.label)}</b> ${esc(ent.get(e.b)?.name)}: “${esc(e.evidence[0]?.quote)}” ${ref(e.evidence[0]?.source)}</li>`).join('') || '<li>None stated in the sources (only names mentioned together; see the network).</li>'}</ul>
${d.statistics?.length ? `<h2>Figures</h2><ul>${d.statistics.map((s) => `<li>${esc(s.text)} ${ref(s.source)}</li>`).join('')}</ul>` : ''}
<h2>Sources (${d.sources.length})</h2><table><tr><th>#</th><th>Source</th><th>Evidence</th><th>Published</th><th>Retrieved</th></tr>${d.sources.map((s) => `<tr id="${s.id}"><td>${s.id}</td><td><a href="${esc(s.url)}">${esc(s.title)}</a><br><small>${esc(s.host)}${s.cached ? ' · from the cache' : ''}</small></td><td>${esc(s.evidence)}${s.canon ? `<br><small>canon: ${esc(s.canon)}</small>` : ''}</td><td>${esc(s.published ?? 'not stated')}</td><td>${esc(String(s.retrieved).slice(0, 10))}</td></tr>`).join('')}</table>
${d.followUps?.length ? `<h2>Follow-up questions</h2><ul>${d.followUps.map((q) => `<li>${esc(q)}</li>`).join('')}</ul>` : ''}
<script id="items" type="application/json">${json(items)}</script><script id="spec" type="application/json">${json(spec)}</script>
<script>
const items = JSON.parse(document.getElementById('items').textContent);
let tl = null; if (items.length) tl = new vis.Timeline(document.getElementById('tl'), new vis.DataSet(items), { zoomable: true, moveable: true, stack: true, margin: { item: 8 }, orientation: 'top' }); else document.getElementById('tl').textContent = 'No dated events.';
const view = new vega.View(vega.parse(JSON.parse(document.getElementById('spec').textContent)), { renderer: 'svg', container: '#net', hover: true });
view.runAsync().then(() => { window.__clu = { ok: true, sources: ${d.sources.length}, items: items.length, nodes: view.data('node-data').length, links: view.data('link-data').length }; });
</script></body></html>`;
}
