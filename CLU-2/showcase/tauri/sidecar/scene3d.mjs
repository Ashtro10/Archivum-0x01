// CLU Stage 5: a 3D drawing (draw's model mark) saved as a scene of its own: one HTML file that opens in any browser,
// with CLU's own renderer (roamies/ink3d.js, inlined, so it looks as it does in the overlay), the parts moving as
// drawn (spin, orbit, slide, pulse), and the camera turned by dragging, zoomed with the wheel, and paused with space.
// Nothing is fetched: the file works offline, wherever it is copied.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Beside the bundle (bundle.sh copies it), else in the source tree.
function rendererSource() {
  for (const u of ['./ink3d.js', '../../roamies/ink3d.js']) {
    try { return fs.readFileSync(fileURLToPath(new URL(u, import.meta.url)), 'utf8'); } catch {}
  }
  throw new Error('The 3D renderer (ink3d.js) is not with CLU: the scene could not be saved.');
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'scene';

/** The scene's page: title, parts (the model mark's), and CLU's renderer. */
export function sceneHtml({ title = '3D scene', parts }) {
  if (!Array.isArray(parts) || !parts.length) throw new Error('A scene needs parts.');
  // The parts go in as JSON inside a script: "<" is escaped so no text in a label can end the script.
  const data = JSON.stringify({ title: String(title).slice(0, 80), parts }).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(String(title).slice(0, 80))} · CLU</title>
<meta name="generator" content="CLU scene3d">
<style>
html,body{margin:0;height:100%;background:#05080b;color:#b8f6ff;font:13px ui-monospace,Consolas,monospace;overflow:hidden}
#v{display:block;margin:0 auto;cursor:grab;image-rendering:pixelated}#v:active{cursor:grabbing}
header{position:fixed;top:12px;left:16px;letter-spacing:.12em;text-transform:uppercase}header b{font-size:15px;color:#e8fdff}
footer{position:fixed;bottom:12px;left:16px;opacity:.7}button{background:#0b1a20;color:#b8f6ff;border:1px solid #1f5b66;padding:4px 10px;font:inherit;cursor:pointer}
#err{position:fixed;inset:0;display:none;align-items:center;justify-content:center;text-align:center;padding:2em}
</style></head><body>
<header><b>${esc(String(title).slice(0, 80))}</b><br>CLU · 3D scene</header>
<canvas id="v"></canvas>
<footer>Drag to turn · wheel to zoom · <button id="play">Pause</button> <button id="reset">Reset view</button></footer>
<div id="err">This scene needs WebGL, which this browser has switched off.</div>
<script id="scene" type="application/json">${data}</script>
<script>window.Roamie = window.Roamie || {};</script>
<script>${rendererSource()}</script>
<script>
(() => {
  const S = JSON.parse(document.getElementById('scene').textContent), cv = document.getElementById('v'), c = cv.getContext('2d');
  const CELL = 3, LV = ['', 'rgba(80,200,220,.35)', 'rgba(110,225,240,.6)', 'rgba(160,240,250,.85)', '#e8fdff'];
  let view = null, W = 0, H = 0;
  function size() {
    W = Math.min(innerWidth - 32, 1200); H = Math.min(innerHeight - 110, 800);
    cv.width = W; cv.height = H; cv.style.marginTop = '60px';
    view = window.Roamie.ink3d && window.Roamie.ink3d.create(S.parts, W, H);
    if (!view) document.getElementById('err').style.display = 'flex';
  }
  const home = { yaw: 0.6, pitch: 0.38, dist: 3.4 }, cam = { ...home };
  let playing = true, t = 0, last = performance.now(), drag = null;
  cv.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, yaw: cam.yaw, pitch: cam.pitch }; cv.setPointerCapture(e.pointerId); });
  cv.addEventListener('pointermove', (e) => { if (!drag) return; cam.yaw = drag.yaw + (e.clientX - drag.x) * 0.01; cam.pitch = Math.max(-1.45, Math.min(1.45, drag.pitch + (e.clientY - drag.y) * 0.01)); });
  cv.addEventListener('pointerup', () => { drag = null; });
  cv.addEventListener('wheel', (e) => { e.preventDefault(); cam.dist = Math.max(1.6, Math.min(9, cam.dist * (e.deltaY > 0 ? 1.1 : 0.9))); }, { passive: false });
  const play = document.getElementById('play');
  play.onclick = () => { playing = !playing; play.textContent = playing ? 'Pause' : 'Play'; };
  document.getElementById('reset').onclick = () => Object.assign(cam, home);
  addEventListener('keydown', (e) => { if (e.code === 'Space') { e.preventDefault(); play.onclick(); } });
  addEventListener('resize', size);
  size();
  (function tick(now) {
    if (playing) t += (now - last) / 1000; last = now;
    if (view) {
      const f = view.frame(t, cam);
      c.clearRect(0, 0, W, H);
      for (let y = 0; y < f.gh; y++) for (let x = 0; x < f.gw; x++) { const l = f.lv[y * f.gw + x]; if (l) { c.fillStyle = LV[l]; c.fillRect(x * CELL, y * CELL, CELL - 1, CELL - 1); } }
      c.fillStyle = '#e8fdff'; c.font = '12px ui-monospace,Consolas,monospace';
      // Labels whose parts share a centre (Saturn and its rings) are moved down so neither hides the other.
      const put = [];
      for (const lb of f.labels) { let y = lb.y - 6; while (put.some((q) => Math.abs(q.y - y) < 14 && Math.abs(q.x - lb.x) < 90)) y += 15; put.push({ x: lb.x, y }); c.fillText(lb.text, lb.x + 6, y); }
      window.__clu = { frames: (window.__clu?.frames ?? 0) + 1, lit: f.lv.reduce((a, v) => a + (v > 0), 0), labels: f.labels.map((l) => l.text), cam: { ...cam } };
    }
    requestAnimationFrame(tick);
  })(performance.now());
})();
</script>
</body></html>
`;
}

/** Saves the scene in dir; → its path. */
export function saveScene({ dir, title, parts, now = Date.now() }) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${slug(title)}-${new Date(now).toISOString().slice(0, 19).replace(/[:T]/g, '-')}.html`);
  fs.writeFileSync(file, sceneHtml({ title, parts }));
  return file;
}
