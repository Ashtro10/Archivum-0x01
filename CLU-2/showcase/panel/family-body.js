// CLU: the AI family's bodies (family.mjs keeps each member's body: style, shape, palette, seed, reference image).
// Drawn with the 2D canvas, small and cheap: a shaded field (a lit shape with eyes, or a reference image's light and
// dark) is computed on a coarse grid each frame, then rendered in the member's style:
//   particles   points drifting over the shape, brighter where it is lit
//   dither      a 4×4 ordered (Bayer) threshold into two colours
//   ascii       characters by brightness ( .:-=+*#%@)
//   pointillist dots sized by brightness, jittered
//   pixels      a blocky 16×16 grid, quantised to the palette
//   halftone    a grid of circles sized by brightness
//   mono        1-bit neon blue light on black (a faint blue grid behind), glowing, through a noise threshold re-rolled several times a second, so the pixels
//               flicker like an old screen (the owner's references: hooded portraits in a thin double frame,
//               captions typed out letter by letter: body.frame and say())
// States change the motion: idle (slow breathing, a blink now and then), speaking (the lower face pulses, brighter),
// thinking (the light turns around the shape, the eyes look up), working (a scanning band, quicker pulse).
// A canvas that leaves the page stops its loop; reduced motion draws still frames on state changes only.
(() => {
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
  const RAMP = ' .:-=+*#%@';
  const still = () => matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const hex = (h) => { const n = parseInt(String(h).slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const mix = (a, b, t) => a.map((x, i) => Math.round(x + (b[i] - x) * t));
  const rgb = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  const rnd = (seed) => { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); };
  const refs = new Map(); // reference image URL -> { img, data (luminance grid) }

  // Brightness of the shape at (x, y) in -1..1, time t (s), state: 0 outside it.
  function shade(shape, x, y, t, st, blink) {
    const breathe = 1 + 0.02 * Math.sin(t * 1.6);
    let inside = 0, nz = 0;
    if (shape === 'hooded') {
      // A hooded figure (the owner's references): hood, a dark face opening with two faint eyes, shoulders, a robe
      // widening to the bottom; lit at its edges, so it reads as a figure of light.
      const hood = (x * x) / 0.1 + ((y + 0.42) ** 2) / 0.13;
      const face = (x * x) / 0.028 + ((y + 0.36) ** 2) / 0.05;
      const w = 0.2 + Math.max(0, y + 0.2) * 0.5; // the robe's half width at this height
      const robe = y > -0.22 && y < 0.98 && Math.abs(x) < w * breathe;
      if (face < 1) {
        for (const s of [-1, 1]) { const dx = (x - s * 0.055) / 0.03, dy = (y + 0.38) / (blink ? 0.004 : 0.018); if (dx * dx + dy * dy < 1) return st === 'thinking' ? 0.9 : st === 'idle' ? 0.55 : 1.2; }
        return 0;
      }
      if (hood < breathe) { inside = 1; nz = Math.sqrt(Math.max(0, 1 - hood)) * 0.55 + 0.45 * (1 - Math.abs(x) / 0.33); }
      else if (robe) { inside = 1; const e = 1 - Math.abs(x) / w; nz = 0.15 + 0.35 * Math.max(0, Math.sin(x * 14 + Math.sin(y * 5) * 2)) * (0.4 + e * 0.6) + 0.25 * Math.max(0, 1 - (y + 0.2) * 1.4); }
      if (!inside) return 0;
      // Folds and a rim of light at the edges.
      const edge = hood < breathe ? Math.abs(hood - 0.85) < 0.15 : Math.abs(Math.abs(x) - w) < 0.04;
      let v = (hood < breathe ? 0.2 : 0.05) + 0.6 * Math.max(0, nz) + (edge ? 0.55 : 0);
      if (st === 'speaking') v *= 1 + 0.25 * Math.max(0, Math.sin(t * 10)) * (face < 1.8 ? 1 : 0.2);
      if (st === 'working') { const band = ((t * 0.9) % 2) - 1; if (Math.abs(y - band) < 0.05) v = Math.min(1.3, v + 0.5); }
      if (st === 'thinking') v *= 0.85 + 0.15 * Math.sin(t * 2 + y * 4);
      return Math.min(1.3, v);
    }
    if (shape === 'glyph') { const d = Math.abs(x) + Math.abs(y * 0.9); inside = d < 0.82 * breathe ? 1 : 0; nz = 1 - d; }
    else if (shape === 'figure') {
      const hx = x, hy = y + 0.42; const hd = hx * hx / 0.09 + hy * hy / 0.1;
      const bx = x, by = y - 0.35; const bd = (bx * bx) / (0.26 * (1 + by)) + by * by / 0.28;
      if (hd < breathe) { inside = 1; nz = Math.sqrt(Math.max(0, 1 - hd)); } else if (by > -0.2 && bd < 1) { inside = 1; nz = Math.sqrt(Math.max(0, 1 - bd)) * 0.8; }
    } else {
      const ry = shape === 'head' ? 0.9 : 0.8, rx = shape === 'head' ? 0.68 : 0.8;
      const d = (x * x) / (rx * rx) + (y * y) / (ry * ry);
      if (d < breathe * breathe) { inside = 1; nz = Math.sqrt(Math.max(0, 1 - d / (breathe * breathe))); }
    }
    if (!inside) return 0;
    // The light: from the upper left, turning around the shape while thinking.
    const a = st === 'thinking' ? t * 1.8 : -2.3;
    let v = 0.25 + 0.75 * Math.max(0, (Math.cos(a) * x * 0.7 + Math.sin(a) * y * 0.7 + nz * 0.8));
    // Eyes (not on an orb or a glyph): dark sockets, looking up while thinking, shut in a blink.
    if (shape === 'head' || shape === 'figure') {
      const ey = (shape === 'figure' ? -0.48 : -0.12) + (st === 'thinking' ? -0.05 : 0), ex = shape === 'figure' ? 0.11 : 0.26;
      for (const s of [-1, 1]) {
        const dx = (x - s * ex) / (shape === 'figure' ? 0.06 : 0.13), dy = (y - ey) / ((shape === 'figure' ? 0.05 : 0.09) * (blink ? 0.15 : 1));
        if (dx * dx + dy * dy < 1) v = st === 'speaking' || st === 'working' ? 1.2 : 0.05;
      }
      // Speaking: a band where a mouth would be, pulsing.
      const my = shape === 'figure' ? -0.33 : 0.35;
      if (st === 'speaking' && Math.abs(y - my) < 0.05 + 0.05 * Math.abs(Math.sin(t * 11)) && Math.abs(x) < 0.22) v = 1.15;
    }
    if (st === 'working') { const band = ((t * 0.9) % 2) - 1; if (Math.abs(y - band) < 0.06) v = Math.min(1.3, v + 0.5); }
    if (st === 'speaking') v *= 1.08;
    return Math.min(1.3, v);
  }

  function refField(url, n) {
    let r = refs.get(url);
    if (!r) {
      r = { img: new Image(), grid: null, n };
      r.img.onload = () => {
        const c = document.createElement('canvas'); c.width = c.height = n;
        const g = c.getContext('2d'); g.drawImage(r.img, 0, 0, n, n);
        const d = g.getImageData(0, 0, n, n).data;
        r.grid = new Float32Array(n * n);
        for (let i = 0; i < n * n; i++) r.grid[i] = (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]) / 255 * (d[i * 4 + 3] / 255);
      };
      r.img.src = url;
      refs.set(url, r);
    }
    return r.grid && r.n === n ? r.grid : null;
  }

  function frame(cv, body, st, t) {
    const g = cv.getContext('2d'), W = cv.width, H = cv.height;
    const pal = (body.palette?.length ? body.palette : ['#e8f4ff', '#5fd4ff']).map(hex);
    const bg = [8, 10, 14], lo = mix(bg, pal[pal.length - 1], 0.35), hi = pal[0];
    const style = body.style ?? 'particles';
    // Mono (the owner's neon-blue look): near-black with a faint blue grid receding to a horizon, the figure in glowing
    // blue light. Its ink is the member's light colour (neon blue unless they chose another).
    const monoInk = style === 'mono' ? rgb(body.palette?.length ? pal[0] : [95, 232, 255]) : null;
    g.fillStyle = style === 'mono' ? '#01040a' : rgb(bg); g.fillRect(0, 0, W, H);
    if (style === 'mono') {
      g.strokeStyle = 'rgba(0,150,255,0.16)'; g.lineWidth = 1;
      const hz = H * 0.62;
      for (let k = 1; k <= 7; k++) { const y = hz + (H - hz) * (k / 7) ** 2; g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
      for (let k = -6; k <= 6; k++) { g.beginPath(); g.moveTo(W / 2 + k * W * 0.04, hz); g.lineTo(W / 2 + k * W * 0.32, H); g.stroke(); }
      g.shadowColor = 'rgba(0,150,255,0.9)'; g.shadowBlur = Math.max(3, W / 40);
    }
    const N = style === 'pixels' ? 16 : style === 'ascii' ? 24 : style === 'halftone' ? 20 : style === 'mono' ? Math.min(96, Math.floor(Math.min(W, H) / 1.5)) : 48;
    const blink = st === 'idle' && (t % 4.2) < 0.12;
    const ref = body.referenceUrl ? refField(body.referenceUrl, N) : null;
    const field = (i, j) => {
      if (ref) { const v = ref[j * N + i]; const pulse = st === 'speaking' ? 1 + 0.1 * Math.sin(t * 9) : st === 'working' && Math.abs(j / N - ((t * 0.45) % 1)) < 0.04 ? 1.4 : 1; return v * pulse; }
      const xn = (i + 0.5) / N * 2 - 1, yn = (j + 0.5) / N * 2 - 1;
      // The hooded figure fills a tall card; the other shapes keep their proportions within its width.
      return body.shape === 'hooded' ? shade('hooded', xn * (W / H), yn, t, st, blink) : shade(body.shape, xn, yn * (H / W), t, st, blink);
    };
    const cw = W / N, ch = H / N, R = rnd(body.seed ?? 1);
    if (style === 'particles') {
      const count = Math.round(500 * (body.density ?? 0.6));
      for (let k = 0; k < count; k++) {
        const bx = R(), by = R(), sp = 0.3 + R() * (body.speed ?? 1), ph = R() * 6.28;
        const x = bx + 0.012 * Math.sin(t * sp * 2 + ph), y = by + 0.012 * Math.cos(t * sp * 1.7 + ph);
        const v = field(Math.min(N - 1, Math.max(0, Math.floor(x * N))), Math.min(N - 1, Math.max(0, Math.floor(y * N))));
        if (v <= 0.02) continue;
        g.fillStyle = rgb(mix(lo, hi, Math.min(1, v)), Math.min(1, 0.35 + v * 0.65));
        g.fillRect(x * W, y * H, 1.6, 1.6);
      }
      return;
    }
    g.font = `${Math.floor(ch * 1.05)}px ui-monospace, Consolas, monospace`; g.textBaseline = 'top';
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const v = field(i, j);
      if (v <= 0.02) continue;
      const c = mix(lo, hi, Math.min(1, v));
      if (style === 'mono') { const tick = Math.floor(t * 8), h = ((i * 73856093) ^ (j * 19349663) ^ (tick * 83492791) ^ (body.seed ?? 1)) >>> 0; const nz = (h % 1000) / 1000; if (Math.min(1, v * 1.05) > nz * 0.9 + 0.05) { g.fillStyle = v > 1 ? '#e6fbff' : monoInk; g.fillRect(i * cw, j * ch, Math.ceil(cw), Math.ceil(ch)); } }
      else if (style === 'dither') { if (v > BAYER[(j % 4) * 4 + (i % 4)]) { g.fillStyle = rgb(v > 1 ? [255, 255, 255] : hi); g.fillRect(i * cw, j * ch, Math.ceil(cw), Math.ceil(ch)); } }
      else if (style === 'ascii') { g.fillStyle = rgb(c); g.fillText(RAMP[Math.min(RAMP.length - 1, Math.floor(Math.min(1, v) * (RAMP.length - 1)))], i * cw, j * ch); }
      else if (style === 'pointillist') { const r = Math.max(0.4, Math.min(1, v) * cw * 0.55); g.fillStyle = rgb(c, 0.9); g.beginPath(); g.arc(i * cw + cw / 2 + (R() - 0.5) * cw * 0.6, j * ch + ch / 2 + (R() - 0.5) * ch * 0.6, r, 0, 6.283); g.fill(); }
      else if (style === 'pixels') { const q = pal[Math.min(pal.length - 1, Math.floor((1 - Math.min(1, v)) * pal.length))]; g.fillStyle = rgb(v > 1 ? [255, 255, 255] : q); g.fillRect(i * cw, j * ch, Math.ceil(cw), Math.ceil(ch)); }
      else { const r = Math.min(1, v) * cw * 0.5; g.fillStyle = rgb(c); g.beginPath(); g.arc(i * cw + cw / 2, j * ch + ch / 2, r, 0, 6.283); g.fill(); }
    }
    g.shadowBlur = 0;
  }

  // The thin double frame with broken corners, and a caption typed out letter by letter (about 22 a second).
  function overlay(cv, body, caption, since, t) {
    const g = cv.getContext('2d'), W = cv.width, H = cv.height, ink = body.palette?.[0] ?? '#5fe8ff';
    g.shadowColor = 'rgba(0,150,255,0.95)'; g.shadowBlur = Math.max(4, W / 30);
    if (body.frame) {
      g.strokeStyle = ink; g.lineWidth = 1;
      for (const k of [2.5, 6.5]) { g.setLineDash(k < 3 ? [W * 0.3, 3, 2, 3] : []); g.strokeRect(k, k, W - 2 * k, H - 2 * k); }
      g.setLineDash([]);
    }
    if (caption) {
      const shown = caption.slice(0, Math.max(0, Math.floor((t - since) * 22)));
      if (!shown) return;
      const fs = Math.max(8, Math.round(W / 14)); g.font = `${fs}px "Courier New", ui-serif, Georgia, serif`; g.textAlign = 'center'; g.textBaseline = 'top';
      const words = shown.split(' '), lines = []; let line = '';
      for (const w of words) { const next = line ? `${line} ${w}` : w; if (g.measureText(next).width > W * 0.84 && line) { lines.push(line); line = w; } else line = next; }
      lines.push(line);
      g.fillStyle = 'rgba(0,0,0,0.75)'; g.fillRect(W * 0.06, 9, W * 0.88, lines.length * fs * 1.15 + 4);
      g.fillStyle = ink; lines.forEach((l, k) => g.fillText(l, W / 2, 11 + k * fs * 1.15));
      g.textAlign = 'start';
    }
    g.shadowBlur = 0;
  }

  /** Draws `body` in `cv` in state `st`, animated until the canvas leaves the page. Returns { set(state), say(text), stop() }. */
  function mount(cv, body, st = 'idle') {
    let state = st, on = true, caption = '', since = 0;
    const t0 = performance.now();
    const loop = (now) => {
      if (!on || !cv.isConnected) return;
      const t = (now - t0) / 1000;
      frame(cv, body, state, t); overlay(cv, body, caption, since, t);
      if (!still()) requestAnimationFrame(loop);
    };
    frame(cv, body, state, 0);
    if (!still()) requestAnimationFrame(loop);
    return { set(s) { state = s; if (still()) frame(cv, body, state, 0); }, say(text) { caption = String(text ?? ''); since = (performance.now() - t0) / 1000; state = caption ? 'speaking' : 'idle'; if (still()) { frame(cv, body, state, 0); caption && overlay(cv, body, caption, -99, 0); } }, stop() { on = false; } };
  }

  window.FamilyBody = { mount, frame, shade, overlay };
})();
