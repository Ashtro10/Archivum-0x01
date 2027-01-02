#!/bin/bash
# Bundles the sidekick brain into dist/ so the app ships one JS file instead of node_modules.
# Optional voice deps stay external (never loaded).
set -euo pipefail
cd "$(dirname "$0")"
# esbuild: $ESBUILD, then PATH, then the one `npm ci` installs here (a devDependency).
ES="${ESBUILD:-}"
if [ -z "$ES" ]; then
  ES="$(command -v esbuild || true)"
  [ -n "$ES" ] || { [ -x node_modules/.bin/esbuild ] && ES=node_modules/.bin/esbuild; } || true
fi
[ -x "$ES" ] || { echo "esbuild not found; set ESBUILD=/path/to/esbuild" >&2; exit 1; }
rm -rf dist && mkdir -p dist/node_modules
# web_fetch (GG Coder's) loads its page and PDF readers by dynamic import, which a bundler can't follow: they stay
# external and are copied below. linkedom is also bundled, because web_search imports it directly.
# CLU: sharp (native: libvips), mathjs (calc.mjs loads it into a worker by path) and playwright-core (Project Evolve
# checks the interfaces it builds in the computer's own browser; it downloads no browser) stay external and are copied.
WEB_EXT=(--external:@mozilla/readability --external:turndown --external:turndown-plugin-gfm --external:unpdf --external:sharp --external:mathjs --external:playwright-core)
"$ES" sidekick.mjs --bundle --platform=node --format=esm --target=node22 --outfile=dist/sidekick.mjs \
  --external:@huggingface/transformers --external:ogg-opus-decoder --external:onnxruntime-node "${WEB_EXT[@]}" \
  --banner:js="import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" \
  --log-level=warning
# CLU 2: the voice engine's worker thread (supertonic.mjs starts it from the same folder). ONNX Runtime is a native
# module: it stays external and is copied below.
"$ES" supertonic-worker.mjs --bundle --platform=node --format=esm --target=node22 --outfile=dist/supertonic-worker.mjs \
  --external:onnxruntime-node --log-level=warning
# Each background agent runs in its own process (agents.mjs forks it from the same folder).
"$ES" agentrun.mjs --bundle --platform=node --format=esm --target=node22 --outfile=dist/agentrun.mjs \
  --external:@huggingface/transformers --external:ogg-opus-decoder "${WEB_EXT[@]}" \
  --banner:js="import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" \
  --log-level=warning
# CLU 2: optional Hermes Agent (hermes.mjs): its runner (forked per agent like agentrun.mjs), CLU's file tools for it
# over MCP (started by Hermes with this Node), and the script that keeps a Hermes process ready (run by Hermes's Python).
for f in hermesrun hermesbridge; do
  "$ES" "$f.mjs" --bundle --platform=node --format=esm --target=node22 --outfile="dist/$f.mjs" \
    --banner:js="import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" \
    --log-level=warning
done
cp hermeswarm.py dist/hermeswarm.py
# CLU Stage 5: the 3D renderer, inlined into saved scenes (scene3d.mjs).
cp ../../roamies/ink3d.js dist/ink3d.js
# CLU: RDKit (chem.mjs), loaded beside the bundle: its JavaScript and WebAssembly.
cp node_modules/@rdkit/rdkit/dist/RDKit_minimal.js node_modules/@rdkit/rdkit/dist/RDKit_minimal.wasm dist/
# CLU: the visual libraries inlined into saved charts, timelines and 3D scenes (vendor.mjs): Vega-Lite (BSD-3-Clause),
# vis-timeline (Apache-2.0 OR MIT), three.js with OrbitControls (MIT, bundled into one script).
mkdir -p dist/vendor
cp node_modules/vega/build/vega.min.js node_modules/vega-lite/build/vega-lite.min.js node_modules/vega-embed/build/vega-embed.min.js node_modules/vis-timeline/standalone/umd/vis-timeline-graph2d.min.js node_modules/vis-timeline/styles/vis-timeline-graph2d.min.css dist/vendor/
"$ES" vendor-three.js --bundle --minify --format=iife --legal-comments=inline --banner:js='/*! three.js r188 (with OrbitControls) | MIT License | Copyright 2010-2026 three.js authors | https://threejs.org */' --outfile=dist/vendor/three-bundle.js
# CLU: the Hands page (hands.mjs serves it from beside the bundle): the original CLU's camera gesture interface.
mkdir -p dist/hands && cp hands/hands.html hands/hands.css hands/hands.js hands/gestures.cjs hands/console.html hands/console.css hands/console.js dist/hands/
# The readers and their dependencies, laid out as npm installed them (a nested copy travels with its parent).
# One that's missing only costs web_fetch its Markdown: it falls back to plain text.
node - linkedom @mozilla/readability turndown turndown-plugin-gfm unpdf sharp mathjs playwright-core <<'EOF'
const fs = require('node:fs'), path = require('node:path');
const done = new Set();
function copy(name, from) {
  for (let dir = from; ; dir = path.dirname(dir)) {
    const src = path.join(dir, 'node_modules', name);
    if (fs.existsSync(path.join(src, 'package.json'))) {
      if (dir !== process.cwd() || done.has(name)) return; // nested ones travel with their parent
      done.add(name);
      fs.cpSync(src, path.join('dist/node_modules', name), { recursive: true, dereference: true });
      const pkg = JSON.parse(fs.readFileSync(path.join(src, 'package.json'), 'utf8'));
      for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })) copy(dep, src);
      return;
    }
    if (dir === process.cwd()) return console.error(`bundle: ${name} isn't installed (an optional part for another platform, or web_fetch will read pages as plain text)`);
  }
}
for (const name of process.argv.slice(2)) copy(name, process.cwd());
EOF
# ONNX Runtime for the voice (onnxruntime-node and onnxruntime-common), with only this build's platform binaries:
# ORT_PLATFORM (win32/x64, linux/x64, darwin/arm64 …; default: the machine building). The others (and CUDA's) are
# left out: CLU 2's voice runs on the CPU.
ORT_PLATFORM="${ORT_PLATFORM:-$(node -p 'process.platform + "/" + process.arch')}"
for m in onnxruntime-node onnxruntime-common; do
  [ -f "node_modules/$m/package.json" ] || { echo "bundle: $m isn't installed (npm ci); the voice won't work" >&2; exit 1; }
  mkdir -p "dist/node_modules/$m"
  (cd "node_modules/$m" && tar cf - --exclude=./bin --exclude='*.ts' --exclude='*.map' .) | (cd "dist/node_modules/$m" && tar xf -)
done
BIN="node_modules/onnxruntime-node/bin/napi-v6/$ORT_PLATFORM"
[ -d "$BIN" ] || { echo "bundle: no ONNX Runtime binaries for $ORT_PLATFORM" >&2; exit 1; }
mkdir -p "dist/$BIN" && cp "$BIN"/* "dist/$BIN/"
rm -f "dist/$BIN"/libonnxruntime_providers_cuda* "dist/$BIN"/libonnxruntime_providers_tensorrt* 2>/dev/null || true
echo '{"type":"module"}' > dist/package.json
