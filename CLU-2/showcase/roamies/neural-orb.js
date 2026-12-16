// CLU overhaul: the neural appearances (an original design, the idea of a "neural orb" credited to OpenUltron,
// Apache-2.0; none of its code or art is used). A second renderer on the same kit interface as CLU's particle head
// (clu-avatar.js: overlay, leaveSecs, busy, spreading, express, draw), so the kit's presence lifecycle (forming from
// the screen's edges, idling, breaking apart) is shared and there is no third engine. Each character is a profile:
// its geometry (shell, rings, plates), particle density, colours, motion and how it shows work and speech.
//
// The orb: a shell of particles on a Fibonacci lattice, two or three inner rings turning on their own axes,
// segmented dark plates with lit edges around it (the mechanical part), neural filaments between nearby shell
// particles that carry travelling pulses (more of them while a request is under way), and a dense core that pulses
// with the voice. Formation: particles stream in from the screen's edges, the plates and rings first, the core last.
// Leaving: the reverse, outward. Reduced motion: no flying particles, no pulses. Drawn with the 2D canvas in additive
// light ('lighter'): a few thousand points stay well under a frame's budget on an integrated GPU (stats() reports it).
(() => {
  const R = window.Roamie;
  if (!R || typeof document === 'undefined') return;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const ease = (u) => 1 - Math.pow(1 - clamp(u, 0, 1), 3);
  const reduced = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const rnd = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

  /** The profiles. Colours as [r, g, b]; counts are particles. */
  const PROFILES = {
    clu: {
      name: 'CLU', shell: 900, rings: [{ n: 160, r: 0.78, tilt: 0.35, speed: 0.35 }, { n: 140, r: 0.62, tilt: -0.9, speed: -0.5 }, { n: 110, r: 0.46, tilt: 1.3, speed: 0.8 }],
      plates: 12, plateGap: 0.05, core: 260, coreR: 0.2, links: 180,
      shellCol: [63, 224, 255], ringCol: [127, 216, 245], plateCol: [10, 22, 34], edgeCol: [63, 224, 255], coreCol: [215, 248, 255], pulseCol: [150, 240, 255],
      wobble: 0.015, spin: 0.12, jitter: 0, formSecs: 3.0, leaveSecs: 1.6,
    },
    malvex: {
      name: 'MALVEX', shell: 760, rings: [{ n: 150, r: 0.8, tilt: 0.9, speed: -0.7 }, { n: 120, r: 0.58, tilt: -0.4, speed: 1.1 }],
      plates: 7, plateGap: 0.11, core: 300, coreR: 0.24, links: 230, spikes: 28,
      shellCol: [255, 72, 60], ringCol: [255, 140, 90], plateCol: [24, 8, 8], edgeCol: [255, 90, 60], coreCol: [255, 226, 200], pulseCol: [255, 170, 120],
      wobble: 0.03, spin: -0.2, jitter: 0.006, formSecs: 2.4, leaveSecs: 1.2,
    },
  };
  // What an expression does to the orb: brightness, pulse rate, core size, spin.
  const MOODS = { neutral: [1, 1, 1, 1], happy: [1.2, 1.4, 1.08, 1.3], angry: [1.25, 2, 0.92, 2], annoyed: [1.1, 1.5, 0.95, 1.4], sad: [0.75, 0.6, 0.9, 0.5],
    surprised: [1.3, 1.8, 1.15, 1.6], thinking: [1, 1.7, 1, 0.8], menace: [1.4, 2.4, 0.85, 2.2], sleepy: [0.6, 0.4, 0.9, 0.3] };

  function build(p, seed) {
    const r = rnd(seed), pts = [];
    const add = (x, y, z, kind, stage, col, size) => pts.push({ x, y, z, kind, stage, col, size, sx: 0, sy: 0, ph: r() * 6.283, from: null });
    const ga = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < p.shell; i++) { // the shell: an even lattice on a sphere
      const y = 1 - (i / (p.shell - 1)) * 2, rad = Math.sqrt(1 - y * y), th = ga * i;
      add(Math.cos(th) * rad, y, Math.sin(th) * rad, 'shell', 0.25 + r() * 0.2, p.shellCol, 1.3);
    }
    if (p.spikes) for (let s = 0; s < p.spikes; s++) { // MALVEX: jagged spines through the shell
      const th = r() * 6.283, ph = Math.acos(2 * r() - 1), len = 0.18 + r() * 0.22;
      for (let k = 0; k < 9; k++) { const d = 1 + (k / 8) * len; add(Math.sin(ph) * Math.cos(th) * d, Math.cos(ph) * d, Math.sin(ph) * Math.sin(th) * d, 'spike', 0.4, p.edgeCol, 1.1); }
    }
    p.rings.forEach((g, gi) => { for (let i = 0; i < g.n; i++) { const a = (i / g.n) * 6.283; add(Math.cos(a) * g.r, 0, Math.sin(a) * g.r, `ring${gi}`, 0.1 + gi * 0.06, p.ringCol, 1.6); } });
    const plates = [];
    for (let k = 0; k < p.plates; k++) { // the mechanical band: dark arc plates around the equator, lit at their edges
      const a0 = (k / p.plates) * 6.283 + p.plateGap / 2, a1 = ((k + 1) / p.plates) * 6.283 - p.plateGap / 2;
      plates.push({ a0, a1, stage: 0.05 + (k / p.plates) * 0.1 });
      for (let i = 0; i <= 14; i++) { const a = a0 + ((a1 - a0) * i) / 14; for (const rr of [1.1, 1.18]) add(Math.cos(a) * rr, (r() - 0.5) * 0.02, Math.sin(a) * rr, 'plate', 0.05, p.edgeCol, 1.2); }
    }
    for (let i = 0; i < p.core; i++) { // the core: dense near the centre
      const d = Math.pow(r(), 2.2) * p.coreR, th = r() * 6.283, ph = Math.acos(2 * r() - 1);
      add(Math.sin(ph) * Math.cos(th) * d, Math.cos(ph) * d, Math.sin(ph) * Math.sin(th) * d, 'core', 0.7 + r() * 0.15, p.coreCol, 1.8);
    }
    const shell = pts.filter((q) => q.kind === 'shell'), links = [];
    for (let i = 0; i < p.links; i++) { // filaments between near neighbours on the shell
      const a = shell[Math.floor(r() * shell.length)];
      let best = null, bd = 9;
      for (let k = 0; k < 24; k++) { const b = shell[Math.floor(r() * shell.length)]; const d = (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2; if (b !== a && d > 0.01 && d < bd) { bd = d; best = b; } }
      if (best) links.push({ a, b: best, ph: r(), rate: 0.3 + r() * 0.9 });
    }
    return { pts, links, plates };
  }

  function make(key) {
    const prof = PROFILES[key];
    const H = { born: -1, seen: -1, leaveAt: 0, pres: null, model: null, mood: 'neutral', moodUntil: 0, fps: 60, ms: 0, frames: 0 };
    const api = {
      overlay: true, leaveSecs: prof.leaveSecs, busy: false, profile: key,
      spreading(jst = {}) { return jst.pres === 'in' || jst.pres === 'out' || (H.born >= 0 && performance.now() / 1000 - H.born < prof.formSecs); },
      body() {}, cursor() {},
      EXPRESSIONS: Object.keys(MOODS),
      express(name, secs = 0) { H.mood = MOODS[name] ? name : 'neutral'; H.moodUntil = secs ? performance.now() / 1000 + secs : 0; },
      stats() { return { fps: Math.round(H.fps), ms: +H.ms.toFixed(2), particles: H.model?.pts.length ?? 0, frames: H.frames }; },
      draw(ctx, x, y, rad, st = {}, env = {}) {
        const t0 = performance.now(), now = t0 / 1000, still = reduced() || !!env.reduced;
        H.model ??= build(prof, key === "clu" ? 0xc1 : 0x3a1);
        const gap = H.seen < 0 ? 0 : now - H.seen;
        if (H.seen >= 0 && gap < 1) H.fps += (1 / Math.max(gap, 1e-3) - H.fps) * 0.1;
        const pres = st.pres ?? 'shown';
        if (H.seen < 0 || gap > 4 || (pres === 'in' && H.pres !== 'in' && H.pres !== null)) { H.born = now; H.leaveAt = 0; for (const q of H.model.pts) q.from = null; }
        if (pres === 'out' && !H.leaveAt) H.leaveAt = now;
        if (pres !== 'out' && H.leaveAt && pres !== H.pres) H.leaveAt = 0;
        H.pres = pres; H.seen = now; H.frames++;
        if (H.moodUntil && now > H.moodUntil) { H.mood = 'neutral'; H.moodUntil = 0; }
        const mood = MOODS[st.brow === 'angry' ? 'angry' : H.mood] ?? MOODS.neutral;
        const form = still ? 1 : clamp((now - H.born) / prof.formSecs, 0, 1);
        const leave = H.leaveAt ? clamp((now - H.leaveAt) / (still ? 0.3 : prof.leaveSecs), 0, 1) : 0;
        const working = api.busy || R.cluHead?.busy;
        const voice = clamp(st.voice ?? (st.open ?? 0) * 0.6, 0, 1);
        const W = ctx.canvas.width, Hh = ctx.canvas.height;
        // Turning: the whole orb slowly, toward where the kit looks; the rings on their own axes.
        const yaw = now * prof.spin * mood[3] + (st.look?.[0] ?? 0) * 0.3, pitch = 0.25 + (st.look?.[1] ?? 0) * 0.2;
        const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
        const breathe = 1 + Math.sin(now * 1.3) * prof.wobble + voice * 0.04;
        const project = (q, ringTurn) => {
          let { x: px, y: py, z: pz } = q;
          if (ringTurn) { const g = ringTurn; const ca = Math.cos(g.a), sa = Math.sin(g.a); const rx = px * ca - pz * sa, rz = px * sa + pz * ca; px = rx; pz = rz;
            const ct = Math.cos(g.tilt), stt = Math.sin(g.tilt); const ry = py * ct - pz * stt; pz = py * stt + pz * ct; py = ry; }
          const scale = q.kind === 'core' ? 1 + (voice * 0.5 + (working ? 0.1 : 0)) * mood[2] : 1;
          px *= scale * breathe; py *= scale * breathe; pz *= scale * breathe;
          if (prof.jitter && !still) { px += Math.sin(now * 9 + q.ph) * prof.jitter; py += Math.cos(now * 7 + q.ph) * prof.jitter; }
          const x1 = px * cy - pz * sy, z1 = px * sy + pz * cy, y1 = py * cp - z1 * sp, z2 = py * sp + z1 * cp;
          const persp = 2.6 / (2.6 + z2);
          return [x + x1 * rad * 0.82 * persp, y - y1 * rad * 0.82 * persp, z2];
        };
        const turns = prof.rings.map((g) => ({ a: now * g.speed * mood[3], tilt: g.tilt }));
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        // The plates: dark arcs under the light.
        ctx.globalCompositeOperation = 'source-over';
        for (const pl of H.model.plates) {
          const u = ease((form - pl.stage) / 0.35) * (1 - ease(leave * 1.4));
          if (u <= 0) continue;
          ctx.beginPath();
          for (let i = 0; i <= 10; i++) { const a = pl.a0 + ((pl.a1 - pl.a0) * i) / 10; const [px, py] = project({ x: Math.cos(a) * 1.14, y: 0, z: Math.sin(a) * 1.14, kind: 'plate', ph: 0 }); if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py); }
          ctx.strokeStyle = `rgba(${prof.plateCol.join(',')},${0.85 * u})`; ctx.lineWidth = Math.max(2, rad * 0.07); ctx.stroke();
        }
        ctx.globalCompositeOperation = 'lighter';
        const glow = mood[0] * (working ? 1.15 : 1) * (0.85 + voice * 0.4);
        for (const q of H.model.pts) {
          const ri = q.kind.startsWith('ring') ? +q.kind.slice(4) : -1;
          let [px, py, pz] = project(q, ri >= 0 ? turns[ri] : null);
          // Formation: from a point on the screen's edge to its place; leaving: outward past the edge.
          const u = still ? 1 : ease((form - q.stage * 0.6) / 0.4);
          if (u < 1) {
            if (!q.from) { const side = Math.floor((q.ph / 6.283) * 4); const f = (q.ph * 97) % 1; q.from = side === 0 ? [f * W, -20] : side === 1 ? [W + 20, f * Hh] : side === 2 ? [f * W, Hh + 20] : [-20, f * Hh]; }
            px = q.from[0] + (px - q.from[0]) * u; py = q.from[1] + (py - q.from[1]) * u;
          }
          if (leave > 0) { const k = ease(leave * (q.kind === 'core' ? 1.6 : 1.1)); const dx = px - x, dy = py - y, d = Math.hypot(dx, dy) || 1; px += (dx / d) * k * Math.max(W, Hh) * 0.6; py += (dy / d) * k * Math.max(W, Hh) * 0.6; }
          const depth = clamp(0.55 + (1 - pz) * 0.35, 0.25, 1.1);
          const a = clamp(depth * glow * (q.kind === 'core' ? 1 : 0.7) * (u < 1 ? 0.4 + u * 0.6 : 1) * (1 - leave * 0.8), 0, 1);
          const s = q.size * (rad / 120) * depth;
          ctx.fillStyle = `rgba(${q.col[0]},${q.col[1]},${q.col[2]},${a})`;
          ctx.fillRect(px - s / 2, py - s / 2, s, s);
          q.sx = px; q.sy = py;
        }
        // Filaments and their pulses: neural activity, busier while working; none during formation or leaving.
        if (form >= 1 && !leave) {
          const rate = (working ? 2.2 : 0.8) * mood[1];
          ctx.lineWidth = Math.max(0.6, rad / 220);
          for (const L of H.model.links) {
            const lit = still ? 0.25 : 0.5 + 0.5 * Math.sin(now * L.rate * rate + L.ph * 6.283);
            ctx.strokeStyle = `rgba(${prof.shellCol.join(',')},${0.08 + 0.22 * lit * glow})`;
            ctx.beginPath(); ctx.moveTo(L.a.sx, L.a.sy); ctx.lineTo(L.b.sx, L.b.sy); ctx.stroke();
            if (!still) { const f = (now * L.rate * rate * 0.5 + L.ph) % 1; const px = L.a.sx + (L.b.sx - L.a.sx) * f, py = L.a.sy + (L.b.sy - L.a.sy) * f, s = Math.max(1.5, rad / 70);
              ctx.fillStyle = `rgba(${prof.pulseCol.join(',')},${0.9 * glow})`; ctx.fillRect(px - s / 2, py - s / 2, s, s); }
          }
        }
        // The core's light.
        const cr = rad * prof.coreR * (1.3 + voice * 0.8);
        const g = ctx.createRadialGradient(x, y, 0, x, y, Math.max(1, cr * 2.2));
        g.addColorStop(0, `rgba(${prof.coreCol.join(',')},${clamp(0.35 * glow * form * (1 - leave), 0, 0.6)})`); g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, cr * 2.2, 0, 6.283); ctx.fill();
        ctx.restore();
        H.ms += (performance.now() - t0 - H.ms) * 0.1;
      },
    };
    return api;
  }
  R.neural = { PROFILES, MOODS, make };
  R.cluNeural = make('clu');
  R.malvexNeural = make('malvex');
  // Which art each character uses (core.js R.ART): set from the app's Appearance setting.
  R.setAppearance = ({ clu, malvex } = {}) => {
    if (clu) R.ART.clu = clu === 'neural' ? 'cluneural' : 'cluhead';
    if (malvex) R.ART.malvex = malvex === 'classic' ? 'ultren' : 'malvexneural';
  };
  R.setAppearance({ malvex: 'neural' }); // MALVEX's primary appearance is the neural one
})();
