// CLU: the visual libraries inlined into saved files (charts, timelines, 3D scenes), so every file works offline, on
// its own. Beside the bundle (bundle.sh copies them to vendor/), else from node_modules (three.js bundled once by
// esbuild into node_modules/.cache). Licences: vega, vega-lite, vega-embed BSD-3-Clause; vis-timeline Apache-2.0 OR
// MIT; three.js MIT (their notices are kept at the top of each file).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const FILES = {
  vega: ['vega.min.js', 'vega/build/vega.min.js'],
  vegaLite: ['vega-lite.min.js', 'vega-lite/build/vega-lite.min.js'],
  vegaEmbed: ['vega-embed.min.js', 'vega-embed/build/vega-embed.min.js'],
  visTimeline: ['vis-timeline-graph2d.min.js', 'vis-timeline/standalone/umd/vis-timeline-graph2d.min.js'],
  visTimelineCss: ['vis-timeline-graph2d.min.css', 'vis-timeline/styles/vis-timeline-graph2d.min.css'],
};
export const THREE_NOTICE = '/*! three.js r188 (with OrbitControls) | MIT License | Copyright 2010-2026 three.js authors | https://threejs.org */';
const cache = new Map();
/** A library's source text by name (vega, vegaLite, vegaEmbed, visTimeline, visTimelineCss, three). */
export function vendor(name) {
  if (cache.has(name)) return cache.get(name);
  let text;
  const near = path.join(here, 'vendor', name === 'three' ? 'three-bundle.js' : FILES[name][0]);
  if (fs.existsSync(near)) text = fs.readFileSync(near, 'utf8');
  else if (name === 'three') {
    const out = path.join(here, 'node_modules', '.cache', 'clu-three-bundle.js');
    if (!fs.existsSync(out)) {
      const esbuild = createRequire(import.meta.url)('esbuild');
      esbuild.buildSync({ entryPoints: [path.join(here, 'vendor-three.js')], bundle: true, minify: true, format: 'iife', outfile: out, logLevel: 'error', legalComments: 'inline', banner: { js: THREE_NOTICE } });
    }
    text = fs.readFileSync(out, 'utf8');
  } else text = fs.readFileSync(path.join(here, 'node_modules', FILES[name][1]), 'utf8'); // (their exports don't list the builds)
  cache.set(name, text);
  return text;
}
/** For a <script> or <style>: nothing in the library can end the tag. */
export const inline = (s) => String(s).replace(/<\/(script|style)/gi, '<\\/$1');
