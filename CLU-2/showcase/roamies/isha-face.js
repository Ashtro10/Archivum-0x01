// CLU overhaul: ISHA's face, an original design (her own shapes and colours, not a copy of any character or image),
// drawn with particles on the same kit interface as CLU's head and the neural orbs (overlay, leaveSecs, busy,
// spreading, express, draw), so forming from the screen's edges, idling and breaking apart are the kit's shared
// lifecycle. Every feature is a curve filled with particles, so expressions move the curves and the particles follow:
// - eyes: calm almond lids with a lit lower lid and a slit iris that catches the light; blinks every few seconds;
// - brows: thin, swept, rising toward the temples; they lift (surprise), knit (concern) or settle;
// - nose: a fine bridge line and a soft tip;
// - lips: a fuller lower lip and an upper lip with a soft bow; they part with her voice and curve with a smile;
// - a partial contour of cheek and jaw, and a faint lattice over the forehead and temples for depth.
// Lilac and rose light with icy white highlights. Reduced motion: no flying particles, no blinking drift.
(() => {
  const R = window.Roamie;
  if (!R || typeof document === 'undefined') return;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const ease = (u) => 1 - Math.pow(1 - clamp(u, 0, 1), 3);
  const lerp = (a, b, u) => a + (b - a) * u;
  const reduced = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const COL = { line: [196, 160, 255], rose: [255, 150, 205], ice: [236, 240, 255], iris: [170, 230, 255], dim: [120, 96, 170] };
  const FORM_SECS = 3.0, LEAVE_SECS = 1.5;
  // Expressions: brow lift and knit, eye openness, smile, lip fullness, glow.
  const EXPR = {
    neutral: { lift: 0, knit: 0, open: 1, smile: 0.1, glow: 1 },
    happy: { lift: 0.04, knit: 0, open: 0.82, smile: 0.75, glow: 1.15 },
    surprised: { lift: 0.14, knit: 0, open: 1.3, smile: 0, glow: 1.2 },
    sad: { lift: 0.02, knit: 0.5, open: 0.8, smile: -0.45, glow: 0.8 },
    concerned: { lift: 0.04, knit: 0.6, open: 0.95, smile: -0.15, glow: 0.95 },
    annoyed: { lift: -0.05, knit: 0.7, open: 0.7, smile: -0.2, glow: 1 },
    thinking: { lift: 0.06, knit: 0.25, open: 0.85, smile: 0, glow: 1 },
    sleepy: { lift: -0.02, knit: 0, open: 0.35, smile: 0.05, glow: 0.7 },
  };
  const FEEL = { happy: 'happy', excited: 'happy', warm: 'happy', sad: 'sad', concerned: 'concerned', serious: 'concerned', surprised: 'surprised', frustrated: 'annoyed' };

  // A curve as points: fn(u) → [x, y] for u in [0, 1], n samples, with its role and colour. Face units: x right, y up,
  // the face about 2 tall and 1.5 wide, centred.
  const curve = (fn, n) => Array.from({ length: n }, (_, i) => fn(i / (n - 1)));

  function features(e, blink, mouth, t) {
    const out = [];
    const add = (pts, col, size, role, stage) => { for (const [x, y] of pts) out.push({ x, y, col, size, role, stage }); };
    for (const s of [-1, 1]) {
      // Brow: from the inner end up and out toward the temple; knit lowers the inner end.
      const bi = [s * 0.14, 0.42 + e.lift - e.knit * 0.06], bo = [s * 0.62, 0.52 + e.lift * 0.8];
      // Brows: several strands, full at the inner end and tapering to a fine point at the temple.
      for (let k = 0; k < 4; k++) {
        const off = (k - 1.5) * 0.011;
        add(curve((u) => [lerp(bi[0], bo[0], u), lerp(bi[1], bo[1], u) + Math.sin(u * Math.PI) * 0.08 - u * u * 0.04 + off * (1 - u)], 44 - k * 6), k === 1 ? COL.ice : COL.line, 1.4 - k * 0.15, 'brow', 0.35 + k * 0.01);
      }
      // Eye: an almond, its height from the expression and the blink; the lower lid lit, the iris a slit.
      const h = 0.085 * e.open * (1 - blink), cx = s * 0.33, cy = 0.22, w = 0.2;
      add(curve((u) => [cx + (u - 0.5) * 2 * w, cy + Math.sin(u * Math.PI) * h + (u - 0.5) * s * 0.03], 34), COL.line, 1.3, 'lid', 0.55);
      // The upper lid's line carried out past the corner, and a crease above it.
      add(curve((u) => [cx + s * (w + u * 0.07), cy + 0.012 * s * 0 + u * 0.03], 10), COL.line, 1.2, 'lid', 0.56);
      add(curve((u) => [cx + (u - 0.5) * 2 * w * 0.8, cy + Math.sin(u * Math.PI) * (h + 0.05) + 0.02], 26), COL.dim, 0.9, 'lid', 0.5);
      // A cheekbone highlight.
      add(curve((u) => [s * (0.3 + u * 0.28), -0.02 - u * 0.1 + Math.sin(u * Math.PI) * 0.02], 22), COL.dim, 1, 'contour', 0.3);
      add(curve((u) => [cx + (u - 0.5) * 2 * w * 0.92, cy - Math.sin(u * Math.PI) * h * 0.55 + (u - 0.5) * s * 0.03], 30), COL.ice, 1.6, 'lid', 0.58);
      if (h > 0.02) add(curve((u) => [cx + (u - 0.5) * 0.03, cy + (u - 0.5) * h * 1.2], 9), COL.iris, 2, 'iris', 0.9);
      // Cheek and jaw contour, on one side broken (it is light, not an outline).
      const gap = s > 0 ? 0.25 : 0.55;
      add(curve((u) => { const a = lerp(0.05, 1.15, u); return [s * (0.72 - 0.15 * Math.pow(u, 1.6)) * Math.cos(a * 0.3), 0.1 - u * 0.95]; }, 60).filter((_, i) => i / 60 < gap || i / 60 > gap + 0.12), COL.dim, 1.1, 'contour', 0.15);
    }
    // Nose: the bridge and a soft tip.
    add(curve((u) => [0.03 * Math.sin(u * 2), 0.12 - u * 0.3], 18), COL.dim, 1, 'nose', 0.45);
    add(curve((u) => [(u - 0.5) * 0.16, -0.2 - Math.sin(u * Math.PI) * 0.035], 16), COL.line, 1.3, 'nose', 0.48);
    // Lips: upper with a soft bow, lower fuller; they part by `mouth` and curve by the smile.
    const my = -0.47, ww = 0.26, gapM = mouth * 0.07, sm = e.smile * 0.05;
    add(curve((u) => { const x = (u - 0.5) * 2 * ww; return [x, my + gapM / 2 + 0.035 * Math.sin(u * Math.PI) - 0.018 * Math.exp(-((u - 0.5) ** 2) / 0.01) + sm * (Math.abs(x) / ww) ** 2]; }, 44), COL.rose, 1.7, 'lip', 0.65);
    add(curve((u) => { const x = (u - 0.5) * 2 * ww * 0.96; return [x, my - gapM / 2 - 0.06 * Math.sin(u * Math.PI) + sm * (Math.abs(x) / ww) ** 2]; }, 44), COL.rose, 1.9, 'lip', 0.68);
    add(curve((u) => { const x = (u - 0.5) * 2 * ww * 0.8; return [x, my - gapM / 2 - 0.032 * Math.sin(u * Math.PI) + sm * (Math.abs(x) / ww) ** 2]; }, 26), COL.ice, 1.2, 'lip', 0.7);
    // Fullness: the lower lip's body and the upper lip's line, filled in a little.
    add(curve((u) => { const x = (u - 0.5) * 2 * ww * 0.85; return [x, my - gapM / 2 - 0.045 * Math.sin(u * Math.PI) + sm * (Math.abs(x) / ww) ** 2]; }, 34), COL.rose, 1.4, 'lip', 0.69);
    add(curve((u) => { const x = (u - 0.5) * 2 * ww * 0.9; return [x, my + gapM / 2 + 0.02 * Math.sin(u * Math.PI) + sm * (Math.abs(x) / ww) ** 2]; }, 30), COL.rose, 1.3, 'lip', 0.66);
    // A faint lattice over the forehead and temples: depth, drifting slowly.
    for (let i = 0; i < 160; i++) { const a = i * 2.399, r = Math.sqrt(i / 160) * 0.72; out.push({ x: Math.cos(a) * r, y: 0.75 + Math.sin(a) * r * 0.35 + Math.sin(t * 0.4 + i) * 0.01, col: COL.dim, size: 0.9, role: 'lattice', stage: 0.05 }); }
    return out;
  }

  const H = { born: -1, seen: -1, leaveAt: 0, pres: null, mood: 'neutral', until: 0, cur: { ...EXPR.neutral }, nextBlink: 0, blinkAt: -1, from: [], frames: 0, ms: 0 };
  const api = {
    overlay: true, leaveSecs: LEAVE_SECS, busy: false,
    spreading(jst = {}) { return jst.pres === 'in' || jst.pres === 'out' || (H.born >= 0 && performance.now() / 1000 - H.born < FORM_SECS); },
    body() {}, cursor() {},
    EXPRESSIONS: Object.keys(EXPR),
    express(name, secs = 0) { H.mood = EXPR[name] ? name : 'neutral'; H.until = secs ? performance.now() / 1000 + secs : 0; },
    stats() { return { frames: H.frames, ms: +H.ms.toFixed(2) }; },
    draw(ctx, x, y, rad, st = {}, env = {}) {
      const t0 = performance.now(), now = t0 / 1000, still = reduced() || !!env.reduced;
      const gap = H.seen < 0 ? 0 : now - H.seen;
      const pres = st.pres ?? 'shown';
      if (H.seen < 0 || gap > 4 || (pres === 'in' && H.pres !== 'in' && H.pres !== null)) { H.born = now; H.leaveAt = 0; H.from = []; }
      if (pres === 'out' && !H.leaveAt) H.leaveAt = now;
      if (pres !== 'out' && H.leaveAt && pres !== H.pres) H.leaveAt = 0;
      H.pres = pres; H.seen = now; H.frames++;
      if (H.until && now > H.until) { H.mood = 'neutral'; H.until = 0; }
      const want = EXPR[FEEL[st.feel] ?? (st.happy > 0.5 ? 'happy' : st.sleepy > 0.6 ? 'sleepy' : H.mood)] ?? EXPR.neutral;
      const k = clamp((gap || 0.016) * 5, 0, 1);
      for (const key of Object.keys(H.cur)) H.cur[key] += (want[key] - H.cur[key]) * k;
      // Blinks: every 3.5-6.5 s, 0.16 s long.
      if (!still && now > H.nextBlink) { H.blinkAt = now; H.nextBlink = now + 3.5 + Math.random() * 3; }
      const bu = (now - H.blinkAt) / 0.16, blink = bu >= 0 && bu <= 1 ? Math.sin(bu * Math.PI) : 0;
      const mouth = clamp(st.voice ?? (st.open ?? 0), 0, 1);
      const pts = features(H.cur, blink, mouth, now);
      const form = still ? 1 : clamp((now - H.born) / FORM_SECS, 0, 1);
      const leave = H.leaveAt ? clamp((now - H.leaveAt) / (still ? 0.3 : LEAVE_SECS), 0, 1) : 0;
      const W = ctx.canvas.width, Hh = ctx.canvas.height, sc = rad * 0.62;
      const tilt = Math.sin(now * 0.5) * 0.02 + (st.look?.[0] ?? 0) * 0.04, breathe = 1 + Math.sin(now * 1.2) * 0.006;
      const glow = H.cur.glow * (api.busy ? 1.1 : 1) * (0.9 + mouth * 0.25);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      pts.forEach((p, i) => {
        let px = x + (p.x * Math.cos(tilt) - p.y * Math.sin(tilt)) * sc * breathe, py = y - (p.x * Math.sin(tilt) + p.y * Math.cos(tilt)) * sc * breathe;
        const u = still ? 1 : ease((form - p.stage * 0.6) / 0.4);
        if (u < 1) {
          const f = H.from[i] ??= (() => { const r = Math.sin(i * 12.9898) * 43758.5453, q = r - Math.floor(r), side = Math.floor(q * 4), g = (q * 7) % 1;
            return side === 0 ? [g * W, -20] : side === 1 ? [W + 20, g * Hh] : side === 2 ? [g * W, Hh + 20] : [-20, g * Hh]; })();
          px = f[0] + (px - f[0]) * u; py = f[1] + (py - f[1]) * u;
        }
        if (leave > 0) { const kk = ease(leave * (p.role === 'lattice' ? 1.4 : 1.1)); const dx = px - x, dy = py - y, d = Math.hypot(dx, dy) || 1; px += (dx / d) * kk * Math.max(W, Hh) * 0.6; py += (dy / d) * kk * Math.max(W, Hh) * 0.6; }
        const shimmer = still ? 1 : 0.85 + 0.15 * Math.sin(now * 3 + i * 0.7);
        const a = clamp(glow * shimmer * (p.role === 'lattice' ? 0.35 : p.role === 'contour' ? 0.55 : 0.9) * (u < 1 ? 0.35 + u * 0.65 : 1) * (1 - leave * 0.8), 0, 1);
        const s = p.size * (rad / 110);
        ctx.fillStyle = `rgba(${p.col[0]},${p.col[1]},${p.col[2]},${a})`;
        ctx.fillRect(px - s / 2, py - s / 2, s, s);
      });
      // A soft light under the eyes and lips.
      for (const [fx, fy, r, c] of [[-0.33, 0.22, 0.28, COL.iris], [0.33, 0.22, 0.28, COL.iris], [0, -0.48, 0.34, COL.rose]]) {
        const cx = x + fx * sc, cy = y - fy * sc, rr = r * sc;
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rr);
        g.addColorStop(0, `rgba(${c.join(',')},${clamp(0.12 * glow * form * (1 - leave), 0, 0.25)})`); g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, rr, 0, 6.283); ctx.fill();
      }
      ctx.restore();
      H.ms += (performance.now() - t0 - H.ms) * 0.1;
    },
  };
  R.ishaFace = api;
  const prev = R.setAppearance;
  R.setAppearance = (o = {}) => { prev?.(o); if (o.isha) R.ART.isha = o.isha === 'classic' ? 'sarah' : 'ishaface'; };
  R.setAppearance({ isha: 'face' }); // her new face by default; the old hologram stays selectable
})();
