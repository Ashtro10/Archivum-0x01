// CLU: ISHA's face, built from the owner's references (art/isha-reference.png, her portrait, and
// art/isha-expression-chart.png, 30 expressions) by tools/isha-from-reference.py into isha-face-data.js, and drawn
// with particles on the same kit interface as CLU's head and the neural orbs (overlay, leaveSecs, busy, spreading,
// express, draw), so forming from the screen's edges, idling and breaking apart are the kit's shared lifecycle.
// - Every bright cell of the portrait's 160 x 160 grid is a particle with its brightness, coloured from deep blue
//   through cyan to icy white: the face, the code-rain hair, the forehead mark and the circuit lines.
// - Expressions: the chart's 30, each a change to the face (eyes, brows, nose, mouth, cheeks) from the neutral one,
//   crossfaded smoothly. The kit's feelings map to them (happy, sad, surprised…), and express(name) shows any.
// - Blinks close the eyes (the chart's closed eyes); speaking opens the mouth with the voice's level (the chart's
//   open mouth); the hair's bits flicker downward like falling code.
// - Reduced motion: no flying particles, no flicker. Performance: stats() reports the draw time and particle count.
(() => {
  const R = window.Roamie, D = window.ISHA_FACE;
  if (!R || !D || typeof document === 'undefined') return;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const ease = (u) => 1 - Math.pow(1 - clamp(u, 0, 1), 3);
  const reduced = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const FORM_SECS = 3.2, LEAVE_SECS = 1.5, G = D.G;
  const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const base = Float32Array.from(bytes(D.base), (v) => v / 255);
  const idxB = bytes(D.idx), idx = new Uint16Array(idxB.buffer, idxB.byteOffset, idxB.length / 2);
  const deltas = {};
  for (const [name, b64] of Object.entries(D.deltas)) { const b = bytes(b64); deltas[name] = Int8Array.from(b, (v) => (v > 127 ? v - 256 : v)); }
  const NAMES = D.names;
  // The kit's feelings and the app's expression names → the chart's.
  const ALIAS = { warm: 'smile', excited: 'excited', concerned: 'hurt', frustrated: 'annoyed', serious: 'serious', sleepy: 'tired', menace: 'teasing', thinking: 'thinking', worried: 'scared' };
  // Regions in grid rows, for the blink (eyes) and speech (mouth).
  const EYES = [Math.round(G * 0.36), Math.round(G * 0.52)], MOUTH = [Math.round(G * 0.6), Math.round(G * 0.8)];
  const inRows = (i, [a, b]) => { const r = Math.floor(idx[i] / G); return r >= a && r <= b; };
  const masked = new Int16Array(G * G).fill(-1); idx.forEach((cell, i) => { masked[cell] = i; });
  // The particles: every cell bright enough in the portrait or touched by an expression.
  const P = [];
  for (let c = 0; c < G * G; c++) {
    if (base[c] < 0.05 && masked[c] < 0) continue;
    const x = (c % G) / (G - 1) - 0.5, y = Math.floor(c / G) / (G - 1) - 0.5;
    const r = Math.hypot(x, y);
    const h = Math.sin(c * 12.9898) * 43758.5453, q = h - Math.floor(h);
    P.push({ c, x, y, m: masked[c], hair: masked[c] < 0, stage: clamp(0.15 + r * 0.9, 0, 0.75), q, from: null });
  }
  const ramp = (b) => (b < 0.35 ? [10 + b * 60, 40 + b * 260, 130 + b * 330] : b < 0.7 ? [31 + (b - 0.35) * 300, 131 + (b - 0.35) * 260, 245 + (b - 0.35) * 25] : [136 + (b - 0.7) * 390, 222 + (b - 0.7) * 110, 254]);

  const H = { born: -1, seen: -1, leaveAt: 0, pres: null, w: Object.fromEntries(NAMES.map((n) => [n, n === 'neutral' ? 1 : 0])), forced: null, until: 0, nextBlink: 0, blinkAt: -1, frames: 0, ms: 0, drawn: 0 };
  const api = {
    overlay: true, leaveSecs: LEAVE_SECS, busy: false,
    EXPRESSIONS: NAMES.slice(),
    spreading(jst = {}) { return jst.pres === 'in' || jst.pres === 'out' || (H.born >= 0 && performance.now() / 1000 - H.born < FORM_SECS); },
    body() {}, cursor() {},
    express(name, secs = 0) { const n = NAMES.includes(name) ? name : ALIAS[name]; H.forced = n ?? null; H.until = secs ? performance.now() / 1000 + secs : 0; },
    stats() { return { frames: H.frames, ms: +H.ms.toFixed(2), particles: P.length, drawn: H.drawn, expression: Object.entries(H.w).sort((a, b) => b[1] - a[1])[0][0] }; },
    draw(ctx, x, y, rad, st = {}, env = {}) {
      const t0 = performance.now(), now = t0 / 1000, still = reduced() || !!env.reduced;
      const gap = H.seen < 0 ? 0 : now - H.seen, dt = clamp(gap || 0.016, 0, 0.1);
      const pres = st.pres ?? 'shown';
      if (H.seen < 0 || gap > 4 || (pres === 'in' && H.pres !== 'in' && H.pres !== null)) { H.born = now; H.leaveAt = 0; for (const p of P) p.from = null; }
      if (pres === 'out' && !H.leaveAt) H.leaveAt = now;
      if (pres !== 'out' && H.leaveAt && pres !== H.pres) H.leaveAt = 0;
      H.pres = pres; H.seen = now; H.frames++;
      if (H.until && now > H.until) { H.forced = null; H.until = 0; }
      // The expression wanted: forced, else the kit's feeling, else neutral; crossfaded.
      const feel = st.feel && (NAMES.includes(st.feel) ? st.feel : ALIAS[st.feel]);
      const want = H.forced ?? feel ?? (st.happy > 0.5 ? 'happy' : st.sleepy > 0.6 ? 'tired' : st.brow === 'angry' ? 'angry' : 'neutral');
      const k = clamp(dt * 6, 0, 1);
      for (const n of NAMES) H.w[n] += ((n === want ? 1 : 0) - H.w[n]) * k;
      if (!still && now > H.nextBlink) { H.blinkAt = now; H.nextBlink = now + 3.2 + Math.random() * 3.5; }
      const bu = (now - H.blinkAt) / 0.18, blink = bu >= 0 && bu <= 1 ? Math.sin(bu * Math.PI) : 0;
      const mouth = clamp(st.voice ?? (st.open ?? 0), 0, 1);
      const active = NAMES.filter((n) => n !== 'neutral' && H.w[n] > 0.01);
      const form = still ? 1 : clamp((now - H.born) / FORM_SECS, 0, 1);
      const leave = H.leaveAt ? clamp((now - H.leaveAt) / (still ? 0.3 : LEAVE_SECS), 0, 1) : 0;
      const W = ctx.canvas.width, Hh = ctx.canvas.height, sc = rad * 2.3, cell = sc / G;
      const glow = (api.busy ? 1.08 : 1) * (1 + mouth * 0.08);
      const bob = Math.sin(now * 1.1) * cell * 0.6;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      let drawn = 0;
      for (const p of P) {
        let b = base[p.c];
        if (p.m >= 0) {
          let d = 0;
          for (const n of active) d += deltas[n][p.m] * H.w[n];
          if (blink && inRows(p.m, EYES)) d += deltas.affectionate[p.m] * blink;
          if (mouth && inRows(p.m, MOUTH)) d += deltas.excited[p.m] * mouth * 0.8;
          b += d / 127;
        } else if (!still && b > 0.2) b *= 0.78 + 0.32 * Math.max(0, Math.sin(now * 2.6 - p.y * 18 + p.q * 9)); // falling bits in the hair
        b = clamp(b * glow, 0, 1);
        if (b < 0.06) continue;
        let px = x + p.x * sc, py = y + p.y * sc + bob;
        const u = still ? 1 : ease((form - p.stage * 0.55) / 0.42);
        if (u < 1) {
          p.from ??= (() => { const side = Math.floor(p.q * 4), g = (p.q * 7.3) % 1; return side === 0 ? [g * W, -20] : side === 1 ? [W + 20, g * Hh] : side === 2 ? [g * W, Hh + 20] : [-20, g * Hh]; })();
          px = p.from[0] + (px - p.from[0]) * u; py = p.from[1] + (py - p.from[1]) * u;
        }
        if (leave > 0) { const kk = ease(leave * (p.hair ? 1.0 : 1.3)); const dx = px - x, dy = py - y, dd = Math.hypot(dx, dy) || 1; px += (dx / dd) * kk * Math.max(W, Hh) * 0.6; py += (dy / dd) * kk * Math.max(W, Hh) * 0.6; }
        const [r, g, bl] = ramp(b);
        const a = clamp((0.25 + b) * (u < 1 ? 0.35 + u * 0.65 : 1) * (1 - leave * 0.85), 0, 1);
        const s = cell * (0.55 + b * 0.6);
        ctx.fillStyle = `rgba(${r | 0},${g | 0},${bl | 0},${a})`;
        ctx.fillRect(px - s / 2, py - s / 2, s, s);
        drawn++;
      }
      ctx.restore();
      H.drawn = drawn;
      H.ms += (performance.now() - t0 - H.ms) * 0.1;
    },
  };
  R.ishaFace = api;
  const prev = R.setAppearance;
  R.setAppearance = (o = {}) => { prev?.(o); if (o.isha) R.ART.isha = o.isha === 'classic' ? 'sarah' : 'ishaface'; };
  R.setAppearance({ isha: 'face' });
})();
