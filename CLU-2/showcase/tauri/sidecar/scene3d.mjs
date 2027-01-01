// CLU: a 3D drawing (draw's model mark) saved as a scene of its own, rendered by three.js (MIT, inlined: vendor.mjs):
// lit spheres, boxes, cylinders and cones; a flat torus drawn as planetary rings (a ring disc); every orbit's path
// drawn; parts moving as drawn (spin, orbit, slide, pulse); labels; OrbitControls to turn, zoom and pan; space pauses.
// Built from the checked parts of the drawing (no model-written code). One HTML file that works offline.
import fs from 'node:fs';
import path from 'node:path';
import { inline, vendor } from './vendor.mjs';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'scene';
export const TONE_HEX = { accent: '#5ee0f0', teal: '#3cc9b0', amber: '#e8b45c', coral: '#ff8a7a', lilac: '#b79cff', sky: '#8fd0ff', lime: '#a8e06a', red: '#ff5a5a', white: '#f2f4f5' };

/** The scene's page: title, parts (the model mark's). */
export function sceneHtml({ title = '3D scene', parts }) {
  if (!Array.isArray(parts) || !parts.length) throw new Error('A scene needs parts.');
  const data = JSON.stringify({ title: String(title).slice(0, 80), parts, tones: TONE_HEX }).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(String(title).slice(0, 80))} · CLU</title>
<meta name="generator" content="CLU scene3d (three.js)">
<style>
html,body{margin:0;height:100%;background:#03060a;color:#cfefff;font:13px system-ui,Segoe UI,sans-serif;overflow:hidden}
canvas{display:block}header{position:fixed;top:12px;left:16px;letter-spacing:.06em}header b{font-size:16px;color:#e8fdff}
footer{position:fixed;bottom:12px;left:16px;opacity:.8}button{background:#0b1a20;color:#cfefff;border:1px solid #1f5b66;padding:4px 10px;font:inherit;cursor:pointer}
.lbl{position:fixed;pointer-events:none;color:#e8fdff;font-size:12px;text-shadow:0 0 4px #000;transform:translate(8px,-50%)}
#err{position:fixed;inset:0;display:none;align-items:center;justify-content:center;text-align:center;padding:2em}
</style></head><body>
<header><b>${esc(String(title).slice(0, 80))}</b><br>CLU · 3D scene</header>
<footer>Drag to turn · right-drag to pan · wheel to zoom · <button id="play">Pause</button> <button id="reset">Reset view</button></footer>
<div id="err">This scene needs WebGL, which this browser has switched off.</div>
<script id="scene" type="application/json">${data}</script>
<script>${inline(vendor('three'))}</script>
<script>
(() => {
  const S = JSON.parse(document.getElementById('scene').textContent), { THREE, OrbitControls } = window.CLU3D;
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ antialias: true }); } catch (e) { document.getElementById('err').style.display = 'flex'; return; }
  renderer.setPixelRatio(Math.min(2, devicePixelRatio)); document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#03060a');
  const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 1000);
  scene.add(new THREE.AmbientLight(0xffffff, 0.35)); const sun = new THREE.DirectionalLight(0xffffff, 2.2); sun.position.set(5, 3, 4); scene.add(sun);
  const v3 = (a, d = [0, 0, 0]) => new THREE.Vector3(...(Array.isArray(a) && a.length === 3 ? a.map(Number) : d));
  const items = [], labels = [], orbits = [];
  const AX = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };
  for (const p of S.parts.slice(0, 40)) {
    const size = v3(p.size, [1, 1, 1]), color = new THREE.Color(S.tones[p.tone] ?? S.tones.accent);
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.05, side: THREE.DoubleSide });
    let geo, scale = size.clone();
    const flatRing = p.shape === 'torus' && size.y < Math.min(size.x, size.z) * 0.5;
    if (p.shape === 'sphere') geo = new THREE.SphereGeometry(0.5, 48, 32);
    else if (p.shape === 'box') geo = new THREE.BoxGeometry(1, 1, 1);
    else if (p.shape === 'cylinder') geo = new THREE.CylinderGeometry(0.5, 0.5, 1, 40);
    else if (p.shape === 'cone') geo = new THREE.ConeGeometry(0.5, 1, 40);
    else if (flatRing) {
      // Rings start outside the planet they circle (a sphere at the same place): a real model's rings began inside it.
      const planet = S.parts.find((q) => q !== p && q.shape === 'sphere' && JSON.stringify(q.at ?? [0, 0, 0]) === JSON.stringify(p.at ?? [0, 0, 0]));
      const pr = planet ? Math.max(...(Array.isArray(planet.size) ? planet.size : [1, 1, 1]).map(Number)) / 2 : 0, R = Math.max(size.x, size.z) / 2;
      const inner = Math.max(R * 0.6, pr * 1.2), outer = Math.max(R, inner * 1.5);
      geo = new THREE.RingGeometry(inner, outer, 128); geo.rotateX(-Math.PI / 2); scale = new THREE.Vector3(1, 1, 1); mat.transparent = true; mat.opacity = 0.85;
    }
    else geo = new THREE.TorusGeometry(0.36, 0.14, 24, 96);
    const mesh = new THREE.Mesh(geo, mat); mesh.scale.copy(scale);
    const at = v3(p.at); mesh.position.copy(at);
    if (Array.isArray(p.rot)) mesh.rotation.set(...p.rot.map((d) => (Number(d) * Math.PI) / 180));
    scene.add(mesh);
    const it = { mesh, at, motion: p.motion, base: scale.clone() };
    const m = p.motion;
    if (m?.do === 'orbit') {
      const c = v3(m.around), axis = AX[m.axis] ?? AX.y, r = at.clone().sub(c), rad = r.length();
      it.c = c; it.r = r; it.axis = axis;
      const pts = []; for (let k = 0; k <= 128; k++) pts.push(r.clone().applyAxisAngle(axis, (k / 128) * Math.PI * 2).add(c));
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: color.clone().lerp(new THREE.Color('#ffffff'), 0.4), transparent: true, opacity: 0.55 }));
      scene.add(line); orbits.push({ label: p.label ?? '', radius: rad });
    }
    items.push(it);
    if (p.label) { const d = document.createElement('div'); d.className = 'lbl'; d.textContent = p.label; document.body.appendChild(d); labels.push({ d, it }); }
  }
  // Fit the camera to everything, wherever it moves.
  const box = new THREE.Box3(); for (const it of items) { box.expandByObject(it.mesh); if (it.r) box.expandByPoint(it.c.clone().add(new THREE.Vector3(it.r.length(), it.r.length(), it.r.length()))).expandByPoint(it.c.clone().sub(new THREE.Vector3(it.r.length(), it.r.length(), it.r.length()))); }
  const centre = box.getCenter(new THREE.Vector3()), radius = Math.max(0.5, box.getSize(new THREE.Vector3()).length() / 2);
  const home = () => { camera.position.copy(centre).add(new THREE.Vector3(0.9, 0.55, 1.35).normalize().multiplyScalar(radius * 2.6)); controls.target.copy(centre); controls.update(); };
  const controls = new OrbitControls(camera, renderer.domElement); controls.enableDamping = true; home();
  const size = () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); };
  addEventListener('resize', size); size();
  let playing = true, t = 0, last = performance.now();
  const play = document.getElementById('play'); play.onclick = () => { playing = !playing; play.textContent = playing ? 'Pause' : 'Play'; };
  document.getElementById('reset').onclick = home;
  addEventListener('keydown', (e) => { if (e.code === 'Space') { e.preventDefault(); play.onclick(); } });
  const CYCLE = { spin: 6, orbit: 8, slide: 3, pulse: 2 };
  (function tick(now) {
    if (playing) t += (now - last) / 1000; last = now;
    for (const it of items) {
      const m = it.motion; if (!m) continue;
      const secs = Math.max(0.3, Math.min(60, Number(m.secs) || CYCLE[m.do] || 6)), ph = (t / secs) * Math.PI * 2;
      if (m.do === 'orbit' && it.r) it.mesh.position.copy(it.r.clone().applyAxisAngle(it.axis, ph).add(it.c));
      else if (m.do === 'spin') it.mesh.rotation[m.axis ?? 'y'] = ph;
      else if (m.do === 'slide') it.mesh.position.lerpVectors(it.at, v3(m.to, it.at.toArray()), (1 - Math.cos(ph)) / 2);
      else if (m.do === 'pulse') it.mesh.scale.copy(it.base).multiplyScalar(1 + 0.15 * Math.sin(ph));
    }
    controls.update(); renderer.render(scene, camera);
    const put = [];
    for (const l of labels) {
      const q = l.it.mesh.position.clone().project(camera), x = ((q.x + 1) / 2) * innerWidth; let y = ((1 - q.y) / 2) * innerHeight;
      while (put.some((o) => Math.abs(o[0] - x) < 80 && Math.abs(o[1] - y) < 16)) y += 17; // parts at one place: labels apart
      put.push([x, y]); l.d.style.left = x + 'px'; l.d.style.top = y + 'px'; l.d.style.display = q.z < 1 ? '' : 'none';
    }
    window.__clu = { frames: (window.__clu?.frames ?? 0) + 1, meshes: items.length, orbits, labels: labels.map((l) => l.d.textContent), cam: camera.position.toArray(), t,
      positions: items.map((it) => it.mesh.position.toArray()), rings: items.filter((it) => it.mesh.geometry.type === 'RingGeometry').length, ringInner: items.find((it) => it.mesh.geometry.type === 'RingGeometry')?.mesh.geometry.parameters.innerRadius ?? null, spheres: items.filter((it) => it.mesh.geometry.type === 'SphereGeometry').length };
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
