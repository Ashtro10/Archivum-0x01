// CLU 2: CLU's face. Not a cloud of points with lines for eyes: a mechanical mask built of particles. The structure is
// authored (clu-head-data.js, made by tools/clu-head-from-reference.py from Ashtro's references): symmetric armour
// plates (crown, forehead, temple fins, brows, the central ridge, recessed eye sockets, cheeks, muzzle, jaw, chin),
// each a facet of the head with its own depth and surface normal, thin seams between them and lit edges. Every
// particle knows its region, depth, normal and the pivot of its plate. Drawn with WebGL2 as small bevelled cubes,
// depth-tested, lit (a key light, a cool fill from below, specular, a rim of cyan at grazing angles, the reference's lit
// structure lines as emission, and the eyes' own light spilling onto the brows and cheeks), with a controlled glow
// pass on what emits light.
//
// - The eyes are apertures in the sockets, built here: each is a shape (where it starts and ends, a top edge and a
//   bottom edge through five points) filled with particles. An expression is a shape for each eye (they may differ:
//   annoyed, skeptic) and a move for each plate (brows lower and turn, cheeks rise, temple fins flare, the jaw drops),
//   mirrored side to side. Changing expression, the change starts at the eyes and ripples outward; the particles of
//   the moving plates loosen and settle back: CLU reshaping his own face. Each emotion has its own timing (anger
//   snaps, surprise jolts and overshoots, sadness settles slowly). Blinks close the lids, high or low.
// - Formation: fragments stream in from different directions, accelerate and converge: the silhouette first, then the
//   crown and forehead, the ridge and brows, the cheeks, the jaw, the sockets; they settle; the eyes light last.
// - Leaving (the kit's presence goes 'out'): the reverse. The eyes go dark, the plates crack apart and the particles
//   break outward, accelerating, the inner ones first and the silhouette last.
// - Idle: the face holds still and solid. A few fragments drift around the silhouette at their own depths, a particle
//   sometimes detaches and returns, the head breathes and turns a little toward the user.
// - The grin is not an emotion: it's CLU's scare tactic, only for express('menace') (the first time he appears on a
//   computer, and when the user asks): particles break off the lower face into a jagged lit band.
// - Speaking moves the jaw and chin plates slightly and brightens the eyes. There is no mouth or nose.
// - Reduced motion: no flying particles; the face is there, expressions change without the loosening.
// - Without WebGL2: the face drawn once with the 2D canvas, still, with the current expression's eye shapes.
// - Performance: if frames come slower than about 20 a second for a couple of seconds, the glow pass is dropped, then
//   the resolution lowered (stats() shows the frame rate, the cost of drawing and the quality level).
// Used by the sidekick kit (10-dither.js) as the 'cluhead' look; it reads only what the kit says.
(() => {
  const R = window.Roamie;
  if (!R || typeof document === 'undefined') return;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const reduced = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const FORM_SECS = 3.4, LEAVE_SECS = 1.6;
  const EYE_COLS = 44, EYE_ROWS = 24, HALO = 340, BIT_STEP = 4; // BIT_STEP: a 0/1 bit on every 4th cell of the face, both ways
  const REGIONS = ['crown', 'forehead', 'ridge', 'brow', 'temple', 'socket', 'cheek', 'cheekout', 'muzzle', 'jaw', 'chin'];
  // The order the face assembles in (0 first): the silhouette's edge comes before all of these.
  const STAGE = { crown: 0.14, forehead: 0.2, temple: 0.24, ridge: 0.3, brow: 0.36, cheekout: 0.42, cheek: 0.48, muzzle: 0.52, jaw: 0.56, chin: 0.6, socket: 0.66 };

  // ---------- the expressions (Ashtro's chart, CLU-2/art/clu-emotion-chart.jpg) ----------
  // An eye (the one on the right; the left is its mirror unless given): [x inner, x outer, top edge at 5 points from
  // the inner end to the outer, bottom edge at the same 5 points], in face units (y up). Neutral is the reference's:
  // a narrow blade rising outward.
  const eye = (x0, x1, t, b) => [x0, x1, ...t, ...b];
  const NEUTRAL_EYE = eye(0.12, 0.38, [0.01, 0.032, 0.054, 0.077, 0.1], [0.004, 0.012, 0.022, 0.036, 0.062]);
  // A plate's move: [outward, up, turn (+: its inner end up), forward]; mirrored side to side.
  // ease: smooth | snap | jolt (overshoots) | settle (slow both ends); in: seconds; loose: how far the moving plates'
  // particles loosen on the way; eyeLoose: the same for the eyes; glow: the eyes' light.
  const EASES = { smooth: 0, snap: 1, jolt: 2, settle: 3 };
  const X = (eyeR, fx = {}) => ({ eye: eyeR, eyeL: fx.eyeL ?? eyeR, reg: fx.reg ?? {}, regL: fx.regL ?? {}, ease: 'smooth', in: 0.5, loose: 0.012, eyeLoose: 0.035,
    tremble: 0, pitch: 0, glow: 1, flicker: 0, grin: false, ...fx });
  const EXPR = {
    neutral: X(NEUTRAL_EYE, { in: 0.6 }),
    blink_high: X(eye(0.12, 0.38, [0.05, 0.06, 0.07, 0.082, 0.096], [0.05, 0.06, 0.07, 0.082, 0.096]), { ease: 'snap', in: 0.16, loose: 0.004, eyeLoose: 0.008, glow: 0.9,
      reg: { brow: [0, 0.008, 0, 0] } }),
    blink_low: X(eye(0.12, 0.38, [0.0, 0.003, 0.008, 0.016, 0.032], [0.0, 0.003, 0.008, 0.016, 0.032]), { ease: 'snap', in: 0.16, loose: 0.004, eyeLoose: 0.008, glow: 0.9,
      reg: { cheek: [0, 0.008, 0, 0], brow: [0, -0.008, 0, 0] } }),
    happy: X(eye(0.13, 0.37, [0.02, 0.062, 0.078, 0.07, 0.048], [0.006, 0.04, 0.056, 0.048, 0.032]), { ease: 'jolt', in: 0.5, glow: 1.15,
      reg: { cheek: [0.004, 0.024, 0.05, 0.01], cheekout: [0.006, 0.016, 0.03, 0], brow: [0, 0.012, 0.06, 0], jaw: [0, 0.006, 0, 0] } }),
    squintglee: X(eye(0.13, 0.37, [0.004, 0.062, 0.086, 0.062, 0.012], [-0.006, 0.046, 0.07, 0.046, 0.002]), { ease: 'jolt', in: 0.38, glow: 1.3, eyeLoose: 0.05,
      reg: { cheek: [0.006, 0.04, 0.07, 0.015], cheekout: [0.01, 0.03, 0.05, 0], brow: [0, 0.018, 0.08, 0], socket: [0, 0.01, 0, 0], jaw: [0.008, 0.01, 0, 0] } }),
    worried: X(eye(0.13, 0.36, [0.088, 0.072, 0.056, 0.042, 0.03], [0.03, 0.02, 0.012, 0.006, 0.0]), { ease: 'settle', in: 0.85, tremble: 0.15,
      reg: { brow: [-0.004, 0.016, 0.22, 0.005], forehead: [0, 0.008, 0.05, 0], cheek: [-0.004, -0.01, 0, 0], cheekout: [-0.008, -0.004, 0, 0], jaw: [-0.006, -0.008, 0, 0] } }),
    focused: X(eye(0.12, 0.37, [0.02, 0.036, 0.05, 0.062, 0.074], [0.008, 0.016, 0.024, 0.032, 0.042]), { ease: 'snap', in: 0.3, glow: 1.25,
      reg: { brow: [0, -0.016, -0.09, 0.01], cheek: [0, 0.01, 0, 0], temple: [-0.006, 0, 0, 0], forehead: [0, -0.006, -0.03, 0] } }),
    // Annoyed: one side lowers its lid and brow flat, the other stays: asymmetric in a symmetric face.
    annoyed: X(eye(0.12, 0.37, [0.034, 0.039, 0.044, 0.049, 0.054], [0.005, 0.012, 0.02, 0.03, 0.044]), { ease: 'snap', in: 0.4,
      eyeL: eye(0.12, 0.38, [0.012, 0.036, 0.058, 0.08, 0.1], [0.004, 0.012, 0.022, 0.036, 0.062]),
      reg: { brow: [0, -0.026, -0.04, 0.01], cheek: [0, 0.012, 0, 0], forehead: [0, -0.008, -0.02, 0] }, regL: { brow: [0, 0.008, 0.03, 0], cheek: [0, 0, 0, 0], forehead: [0, 0, 0, 0] } }),
    sleepy: X(eye(0.12, 0.37, [0.014, 0.019, 0.024, 0.029, 0.036], [0.0, 0.004, 0.01, 0.016, 0.026]), { ease: 'settle', in: 1.4, glow: 0.7, eyeLoose: 0.015,
      reg: { brow: [0, -0.014, 0.03, 0], forehead: [0, -0.005, 0, 0], jaw: [0, -0.01, 0, 0], chin: [0, -0.008, 0, 0] }, pitch: -0.06 }),
    suspicious: X(eye(0.12, 0.37, [0.03, 0.038, 0.046, 0.054, 0.062], [0.018, 0.024, 0.03, 0.036, 0.044]), { in: 0.5,
      eyeL: eye(0.13, 0.36, [0.032, 0.038, 0.044, 0.05, 0.056], [0.024, 0.029, 0.034, 0.039, 0.044]),
      reg: { brow: [0, -0.018, -0.06, 0.006], cheek: [0, 0.014, 0.02, 0] }, regL: { brow: [0, -0.024, -0.08, 0.008] } }),
    // Skeptic: one brow up, the other down; one eye open, the other narrowed.
    skeptic: X(eye(0.12, 0.38, [0.05, 0.078, 0.094, 0.1, 0.1], [0.0, 0.002, 0.008, 0.016, 0.034]), { in: 0.5,
      eyeL: eye(0.12, 0.37, [0.02, 0.025, 0.03, 0.035, 0.042], [0.006, 0.011, 0.016, 0.022, 0.03]),
      reg: { brow: [0, 0.03, 0.08, 0], forehead: [0, 0.01, 0.03, 0] }, regL: { brow: [0, -0.014, -0.05, 0.006], forehead: [0, 0, 0, 0] } }),
    sad_down: X(eye(0.13, 0.36, [0.05, 0.034, 0.02, 0.01, 0.0], [0.01, 0.0, -0.01, -0.016, -0.022]), { ease: 'settle', in: 1.3, glow: 0.8, eyeLoose: 0.02, pitch: -0.18,
      reg: { brow: [0, 0.0, 0.22, 0], cheek: [0, -0.02, -0.03, 0], cheekout: [0, -0.016, 0, 0], jaw: [0, -0.016, 0, 0], chin: [0, -0.01, 0, 0], forehead: [0, 0, 0.04, 0] } }),
    sad_up: X(eye(0.13, 0.36, [0.112, 0.104, 0.094, 0.08, 0.064], [0.062, 0.056, 0.05, 0.04, 0.03]), { ease: 'settle', in: 1.3, glow: 0.85, eyeLoose: 0.02, pitch: 0.15,
      reg: { brow: [0, 0.02, 0.25, 0], cheek: [0, -0.012, -0.02, 0], jaw: [0, -0.008, 0, 0] } }),
    // Wide eyes are octagons: square ends, cut corners.
    surprised: X(eye(0.13, 0.34, [0.04, 0.124, 0.124, 0.124, 0.04], [0.0, -0.052, -0.052, -0.052, 0.0]), { ease: 'jolt', in: 0.2, glow: 1.45, eyeLoose: 0.06, loose: 0.02,
      reg: { brow: [0, 0.046, 0.05, 0], forehead: [0, 0.02, 0.02, 0], crown: [0, 0.014, 0, 0], temple: [0.02, 0.008, 0.04, 0], cheekout: [0.014, 0, 0, 0],
        cheek: [0, -0.01, 0, 0], muzzle: [0, -0.014, 0, 0], jaw: [0.004, -0.034, 0, 0], chin: [0, -0.046, 0, 0] } }),
    scared: X(eye(0.15, 0.32, [0.03, 0.094, 0.094, 0.094, 0.03], [-0.008, -0.05, -0.05, -0.05, -0.008]), { ease: 'jolt', in: 0.2, glow: 1.3, tremble: 1, eyeLoose: 0.05,
      reg: { brow: [-0.006, 0.034, 0.18, 0], forehead: [0, 0.014, 0.04, 0], temple: [-0.016, 0, -0.04, 0], cheekout: [-0.016, 0, 0, 0], cheek: [-0.006, -0.006, 0, 0],
        jaw: [-0.01, -0.02, 0, 0], chin: [0, -0.024, 0, 0] } }),
    awe: X(eye(0.12, 0.35, [0.05, 0.15, 0.15, 0.15, 0.05], [-0.01, -0.074, -0.074, -0.074, -0.01]), { ease: 'settle', in: 0.95, glow: 1.8, pitch: 0.08, eyeLoose: 0.04,
      reg: { brow: [0, 0.05, 0.08, 0], forehead: [0, 0.024, 0.03, 0], crown: [0, 0.02, 0, 0], temple: [0.024, 0.01, 0.06, 0], cheekout: [0.02, 0, 0, 0],
        jaw: [0.006, -0.03, 0, 0], chin: [0, -0.04, 0, 0], muzzle: [0, -0.012, 0, 0] } }),
    frustrated: X(eye(0.12, 0.37, [0.03, 0.033, 0.036, 0.039, 0.042], [0.012, 0.015, 0.018, 0.021, 0.024]), { ease: 'snap', in: 0.45, glow: 0.95, flicker: 0.25,
      reg: { brow: [0, -0.02, -0.03, 0], cheek: [0, 0.01, 0, 0], jaw: [0.008, 0, 0, 0], temple: [0.008, 0, -0.03, 0] } }),
    unimpressed: X(eye(0.12, 0.37, [0.028, 0.032, 0.036, 0.04, 0.044], [0.004, 0.012, 0.02, 0.03, 0.04]), { in: 0.6, glow: 0.9,
      reg: { brow: [0, -0.01, -0.01, 0] } }),
    angry: X(eye(0.12, 0.38, [-0.008, 0.022, 0.052, 0.082, 0.112], [-0.018, -0.004, 0.012, 0.032, 0.058]), { ease: 'snap', in: 0.18, glow: 1.35, loose: 0.016,
      reg: { brow: [0, -0.03, -0.22, 0.02], forehead: [0, -0.012, -0.06, 0], cheek: [0, 0.012, -0.05, 0], cheekout: [0.004, 0.008, 0, 0], temple: [0.01, 0, -0.08, 0], socket: [0, -0.006, 0, 0] } }),
    furious: X(eye(0.12, 0.38, [-0.03, 0.01, 0.05, 0.09, 0.13], [-0.034, -0.014, 0.012, 0.042, 0.082]), { ease: 'snap', in: 0.12, glow: 1.75, tremble: 0.45, flicker: 0.5, loose: 0.024, eyeLoose: 0.06,
      reg: { brow: [0, -0.04, -0.3, 0.03], forehead: [0, -0.02, -0.1, 0], crown: [0, -0.014, 0, 0], temple: [0.03, 0, -0.15, 0], cheek: [0, 0.02, -0.08, 0],
        cheekout: [0.02, 0.012, 0, 0], jaw: [0.014, -0.01, 0, 0], chin: [0, -0.01, 0, 0], socket: [0, -0.008, 0, 0] } }),
    // The scare: the reference's slant made harsher, and the grin.
    menace: X(eye(0.12, 0.38, [-0.012, 0.02, 0.052, 0.084, 0.116], [-0.02, -0.006, 0.012, 0.034, 0.062]), { ease: 'settle', in: 1.2, glow: 1.5, grin: true,
      reg: { brow: [0, -0.026, -0.18, 0.02], forehead: [0, -0.01, -0.05, 0], temple: [0.012, 0, -0.06, 0], jaw: [0, -0.014, 0, 0], chin: [0, -0.012, 0, 0] } }),
  };
  // Expressions that already close or widen the eyes don't blink.
  const NO_BLINK = new Set(['blink_high', 'blink_low', 'sleepy', 'surprised', 'scared', 'awe', 'squintglee']);
  // The voice's feeling and moods, to an expression.
  const FEELS = [[/furious|rage|livid/, 'furious'], [/angr|\bmad\b|hostile/, 'angry'], [/annoy|irritat/, 'annoyed'], [/frustrat|bored/, 'frustrated'],
    [/scared|afraid|fear|terrif|panic/, 'scared'], [/awe|wonder|amaz|marvel/, 'awe'], [/surpris|shock|startl/, 'surprised'], [/worri|concern|anxious|nervous/, 'worried'],
    [/hope|wistful|longing/, 'sad_up'], [/sad|sorry|gloom|grief|disappoint/, 'sad_down'], [/sleep|tired|drows|yawn/, 'sleepy'], [/suspic|wary/, 'suspicious'],
    [/skeptic|doubt|unsure|unconvinc/, 'skeptic'], [/unimpress|deadpan|dry|sarcas/, 'unimpressed'], [/focus|determin|serious|resolute/, 'focused'],
    [/laugh|excit|delight|playful|glee|amus|thrill/, 'squintglee'], [/happy|glad|pleased|warm|kind|cheer|proud|content/, 'happy']];
  /** The expression the kit's state calls for: the act playing, the pose, the voice's feeling. Never the grin. */
  function wanted(st = {}) {
    if ((st.sleepy ?? 0) > 0.5) return 'sleepy';
    const byAct = { upset: 'angry', hype: 'squintglee', motivate: 'focused', remind: 'surprised' }[st.act];
    if (byAct) return byAct;
    const byBrow = { angry: 'angry', determined: 'focused', raised: 'skeptic', sad: 'sad_down' }[st.brow];
    if (byBrow) return byBrow;
    const f = String(st.feel ?? '').toLowerCase();
    if (f) for (const [re, name] of FEELS) if (re.test(f)) return name;
    if ((st.wide ?? 0) > 0.5) return 'surprised';
    if ((st.happy ?? 0) > 0.6) return 'happy';
    return 'neutral';
  }
  // An expression as the shader takes it: 24 numbers for the eyes (left, right) and 4 for each plate on each side.
  const specs = new Map();
  function spec(name) {
    if (specs.has(name)) return specs.get(name);
    const x = EXPR[name], reg = new Float32Array(REGIONS.length * 8);
    REGIONS.forEach((r, i) => {
      reg.set(x.regL[r] ?? x.reg[r] ?? [0, 0, 0, 0], i * 8);
      reg.set(x.reg[r] ?? [0, 0, 0, 0], i * 8 + 4);
    });
    const s = { eye: Float32Array.from([...x.eyeL, ...x.eye]), reg };
    specs.set(name, s);
    return s;
  }
  const blend = (a, b, k) => ({ eye: a.eye.map((v, i) => v + (b.eye[i] - v) * k), reg: a.reg.map((v, i) => v + (b.reg[i] - v) * k) });
  const easeJS = (mode, x) => {
    x = clamp(x, 0, 1);
    if (mode === 1) return 1 - (1 - x) ** 3;
    if (mode === 2) { const c = 2.38, t = x - 1; return 1 + (c + 1) * t * t * t + c * t * t; }
    if (mode === 3) return 0.5 - 0.5 * Math.cos(Math.PI * x);
    return x * x * (3 - 2 * x);
  };
  // The eye's outline at (u along, 0..1) for an eye of 12 numbers: [x, top, bottom].
  function eyeEdge(e, u) {
    const f = u * 4, i = Math.min(3, Math.floor(f)), t = f - i;
    let top = e[2 + i] + (e[3 + i] - e[2 + i]) * t, bot = e[7 + i] + (e[8 + i] - e[7 + i]) * t;
    if (top < bot) top = bot = (top + bot) / 2;
    return [e[0] + (e[1] - e[0]) * u, top, bot];
  }

  // ---------- the particles ----------
  let parts = null;
  const hash = (i) => ((Math.imul(i + 1, 2654435761) >>> 0) / 4294967296);
  function particles() {
    if (parts) return parts;
    const src = R.CLU_HEAD;
    if (!src || src.stride !== 10) return null;
    const bin = atob(src.data), all = bin.length / src.stride, G = src.grid;
    const B = (i, k) => bin.charCodeAt(i * src.stride + k);
    const regName = src.regions ?? REGIONS;
    // Where each plate turns: the middle of its region on its side.
    const piv = {}, occ = new Uint8Array(G * G);
    for (let i = 0; i < all; i++) {
      if (B(i, 5) >= 20) continue;
      occ[B(i, 1) * G + B(i, 0)] = 1;
      const x = ((B(i, 0) + 0.5) / G) * 2 - 1, y = 1 - ((B(i, 1) + 0.5) / G) * 2, key = `${B(i, 5)}:${x < 0 ? 0 : 1}`;
      const p = (piv[key] ??= [0, 0, 0]); p[0] += x; p[1] += y; p[2]++;
    }
    const empty = (gx, gy) => gx < 0 || gy < 0 || gx >= G || gy >= G || !occ[gy * G + gx];
    const edges = [];
    const isBit = (k) => B(k, 5) < 20 && B(k, 5) !== 5 && Math.min(B(k, 0), G - 1 - B(k, 0)) % BIT_STEP === 1 && B(k, 1) % BIT_STEP === 1;
    let bits = 0; for (let k = 0; k < all; k++) if (isBit(k)) bits++;
    const n = all + bits + 2 * EYE_COLS * EYE_ROWS + HALO;
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), info = new Float32Array(n * 4), geo = new Float32Array(n * 4);
    let i = 0;
    for (let k = 0; k < all; k++, i++) {
      const gx = B(k, 0), gy = B(k, 1), region = B(k, 5), grin = region >= 20;
      const x = ((gx + 0.5) / G) * 2 - 1, y = 1 - ((gy + 0.5) / G) * 2, z = (B(k, 2) / 255) * 0.9 - 0.2;
      pos.set([x, y, z], i * 3); col.set([B(k, 7) / 255, B(k, 8) / 255, B(k, 9) / 255], i * 3);
      // The silhouette's edge: outward of it, nothing for a few cells (a seam is one cell).
      const d = Math.hypot(x, y) || 1, ox = x / d, oy = -y / d;
      const edge = !grin && empty(Math.round(gx + ox * 3), Math.round(gy + oy * 3)) && empty(Math.round(gx + ox * 4), Math.round(gy + oy * 4));
      if (edge) edges.push(k);
      const name = regName[region] ?? 'socket';
      // A particle and its mirror image share one seed: everything random about them is mirrored too.
      const seed = hash((Math.min(gx, G - 1 - gx) * G + gy) * 32 + region);
      const stage = grin ? 0.6 : edge ? 0.02 + seed * 0.06 : STAGE[name] ?? 0.5;
      info.set([grin ? 3 : 0, grin ? 5 : region, seed, stage + B(k, 6) * 10], i * 4);
      const p = piv[`${grin ? 5 : region}:${x < 0 ? 0 : 1}`] ?? [x, y, 1];
      geo.set([(B(k, 3) - 128) / 127, (B(k, 4) - 128) / 127, p[0] / p[2], p[1] / p[2]], i * 4);
    }
    // The bits: 0s and 1s on the surface, every few cells, each a copy of the face particle under it (they move with
    // its plate), drawn as a digit a little in front of it.
    for (let k = 0, f = 0; k < all; k++, f++) {
      if (!isBit(k)) continue;
      pos.set(pos.subarray(f * 3, f * 3 + 3), i * 3); col.set(col.subarray(f * 3, f * 3 + 3), i * 3);
      info.set(info.subarray(f * 4, f * 4 + 4), i * 4); info[i * 4] = 4; geo.set(geo.subarray(f * 4, f * 4 + 4), i * 4); i++;
    }
    // The eyes: a grid per aperture (u along it from the inner end, v up); the shader shapes it.
    for (const side of [-1, 1]) for (let r = 0; r < EYE_ROWS; r++) for (let c = 0; c < EYE_COLS; c++, i++) {
      pos.set([c / (EYE_COLS - 1), r / (EYE_ROWS - 1), side], i * 3); col.set([0.45, 0.92, 1], i * 3);
      const seed = hash(r * EYE_COLS + c + 7777); // the same for both eyes
      info.set([1, 5, seed, 0.8 + hash(r * EYE_COLS + c + 9999) * 0.06], i * 4); geo.set([0, 0, side * 0.25, 0.05], i * 4);
    }
    // Fragments around the silhouette: a little way out from its edge, each at its own depth.
    const leftEdges = edges.filter((e) => B(e, 0) < G / 2);
    for (let k = 0; k < HALO; k++, i++) {
      const e = leftEdges[Math.floor(hash((k >> 1) * 7 + 1) * leftEdges.length)] ?? 0, mir = k & 1; // in mirrored pairs
      const gx = mir ? G - 1 - B(e, 0) : B(e, 0), gy = B(e, 1), x = ((gx + 0.5) / G) * 2 - 1, y = 1 - ((gy + 0.5) / G) * 2, d = Math.hypot(x, y) || 1;
      const kk = k >> 1, out = 0.015 + hash(kk * 5 + 2) ** 2 * 0.17, br = 0.35 + hash(kk * 11 + 3) * 0.65;
      pos.set([x + (x / d) * out, y + (y / d) * out, (B(e, 2) / 255) * 0.9 - 0.2 + (hash(kk * 13 + 4) - 0.5) * 0.35], i * 3);
      col.set([0.16 * br, 0.62 * br, 0.86 * br], i * 3);
      info.set([2, 0, hash(kk * 17 + 5), 0.04 + hash(kk * 19) * 0.08], i * 4); geo.set([0, 0, 0, 0], i * 4);
    }
    return (parts = { n: i, face: all, pos, col, info, geo });
  }

  // ---------- WebGL2 ----------
  const VS = `#version 300 es
  precision highp float;
  layout(location=0) in vec3 aPos; layout(location=1) in vec3 aCol; layout(location=2) in vec4 aInfo; layout(location=3) in vec4 aGeo;
  uniform float uTime, uForm, uLeave, uVoice, uYaw, uPitch, uSize, uStill, uGlowPass, uK, uEase, uLoose, uEyeLoose, uBlink, uTremble, uGlow, uFlicker, uMouth, uMouthOut;
  uniform vec4 uRF[22], uRT[22], uEF[6], uET[6], uEyeC;
  uniform vec4 uView; // where the face is on the canvas: centre (clip space) and size (fraction of the canvas)
  uniform float uWide; // 1: the canvas is the whole screen (forming or breaking apart)
  out vec4 vCol; out vec3 vEm; out float vBit; out float vPx;
  float h(float n) { return fract(sin(n * 127.1) * 43758.5453); }
  float sm(float x) { x = clamp(x, 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }
  float easeK(float x) {
    x = clamp(x, 0.0, 1.0);
    if (uEase < 0.5) return x * x * (3.0 - 2.0 * x);
    if (uEase < 1.5) return 1.0 - pow(1.0 - x, 3.0);
    if (uEase < 2.5) { float c = 2.38, t = x - 1.0; return 1.0 + (c + 1.0) * t * t * t + c * t * t; }
    return 0.5 - 0.5 * cos(3.14159265 * x);
  }
  float eyeV(int sd, int i, float k) { int j = sd * 12 + i; return mix(uEF[j / 4][j % 4], uET[j / 4][j % 4], k); }
  vec2 eyeAt(float u, float v, int sd, float k, float blink) {
    float f = u * 4.0; int i = int(min(floor(f), 3.0)); float t = f - float(i);
    float top = mix(eyeV(sd, 2 + i, k), eyeV(sd, 3 + i, k), t), bot = mix(eyeV(sd, 7 + i, k), eyeV(sd, 8 + i, k), t);
    if (top < bot) { float m = (top + bot) * 0.5; top = m; bot = m; }
    float line = mix(bot, top, 0.35);
    top = mix(top, line, blink); bot = mix(bot, line, blink);
    return vec2((sd == 0 ? -1.0 : 1.0) * mix(eyeV(sd, 0, k), eyeV(sd, 1, k), u), mix(bot, top, v));
  }
  void main() {
    float kind = aInfo.x, s = aInfo.z, edge = floor(aInfo.w / 10.0), stage = aInfo.w - edge * 10.0, rim = step(0.5, edge) * step(edge, 1.5), line = step(1.5, edge);
    int reg = int(aInfo.y + 0.5);
    float still = uStill;
    vec3 p = aPos, col = aCol, em = vec3(0.0); float a = 1.0;
    vec3 n = vec3(0.0, 0.0, 1.0); float eyeK = 1.0, fly = 0.0; // fly: how far a bit is from its place (forming, leaving)
    float sx = (kind == 1.0 ? aPos.z : aPos.x) < 0.0 ? -1.0 : 1.0;
    int sd = sx < 0.0 ? 0 : 1, idx = reg * 2 + sd;
    float eyeLight = uGlow * (1.0 - sm(uLeave * 7.0)) * (still > 0.5 ? 1.0 : sm((uForm - 0.86) / 0.12));
    vBit = kind == 0.0 ? -2.0 : -1.0; // -2: a face pixel (drawn with a gap round it); 0 or 1: a digit
    if (kind == 0.0 || kind == 3.0 || kind == 4.0) {
      // A plate's move, from the eyes outward: each particle in its own moment, loosening on the way and settling back.
      float de = length(vec2(abs(aPos.x) - 0.25, aPos.y - 0.05));
      float kl = still > 0.5 ? 1.0 : clamp(uK * 1.5 - de * 0.38 - h(s * 3.3) * 0.12, 0.0, 1.0), kk = still > 0.5 ? 1.0 : easeK(kl);
      vec4 m = mix(uRF[idx], uRT[idx], kk);
      float ang = -sx * m.z, c = cos(ang), sn = sin(ang);
      vec2 d = p.xy - aGeo.zw;
      p.xy = aGeo.zw + vec2(c * d.x - sn * d.y, sn * d.x + c * d.y) + vec2(sx * m.x, m.y); p.z += m.w;
      vec2 nr = vec2(c * aGeo.x - sn * aGeo.y, sn * aGeo.x + c * aGeo.y);
      n = normalize(vec3(nr, sqrt(max(0.04, 1.0 - dot(nr, nr)))));
      vec4 dm = uRT[idx] - uRF[idx];
      float moving = clamp(length(dm.xy) * 30.0 + abs(dm.z) * 4.0, 0.0, 1.0);
      p += sin(3.14159 * kl) * uLoose * moving * (1.0 - still) * (vec3(h(s * 5.1), h(s * 6.3), h(s * 7.7)) - 0.5) * 2.0 * vec3(sx, 1.0, 1.0);
      if (still < 0.5) {
        // Fear and fury shake the plates, each as one piece; speaking moves the jaw.
        float fi = float(reg); // a plate and its mirror shake as mirror images
        p.xy += uTremble * 0.0045 * vec2(sx * sin(uTime * 41.0 + fi * 2.1), cos(uTime * 37.0 + fi * 1.7));
        p.y -= uVoice * (reg == 9 || reg == 10 ? 0.016 : reg == 8 ? 0.007 : 0.0);
        // Now and then a particle detaches and comes back.
        float det = step(0.9935, h(s * 7.0)) * pow(max(0.0, sin(uTime * (0.16 + h(s * 2.0) * 0.12) + s * 97.0)), 36.0);
        p.xy += normalize(p.xy + 1e-4) * det * 0.13; p.z += det * 0.09;
      }
      // Lit metal: a key light from the upper left, a cool fill from below, a highlight, cyan at grazing angles.
      // Two key lights above, one to each side, so the symmetric face is lit symmetrically.
      vec3 L1 = normalize(vec3(-0.4, 0.6, 0.7)), L2 = normalize(vec3(0.4, 0.6, 0.7));
      vec3 H1 = normalize(L1 + vec3(0.0, 0.0, 1.0)), H2 = normalize(L2 + vec3(0.0, 0.0, 1.0));
      float diff = 0.5 * (max(dot(n, L1), 0.0) + max(dot(n, L2), 0.0)), fill = max(dot(n, normalize(vec3(0.0, -0.7, 0.6))), 0.0);
      float spec = 0.5 * (pow(max(dot(n, H1), 0.0), 34.0) + pow(max(dot(n, H2), 0.0), 34.0)), fres = pow(1.0 - max(n.z, 0.0), 2.0);
      float lum = dot(aCol, vec3(0.299, 0.587, 0.114));
      col = vec3(0.016, 0.024, 0.036) + vec3(0.16, 0.2, 0.25) * pow(diff, 2.2) * 0.8 + aCol * 0.22 * (0.3 + diff)
        + vec3(0.01, 0.05, 0.075) * fill + spec * vec3(0.45, 0.6, 0.75) * 0.4 + fres * vec3(0.04, 0.26, 0.38) * 0.3;
      // The reference's lit lines, the plates' edges, and the fine panel lines inside them.
      em = aCol * smoothstep(0.2, 0.5, lum) * 1.35 + rim * vec3(0.06, 0.3, 0.42) * 0.32 + line * vec3(0.05, 0.36, 0.5) * 0.5;
      // Clean pixels: a small fixed variation, no sparkle.
      col *= 0.9 + 0.2 * h(s * 13.0);
      // The scan: a band of light passing down the face every few seconds.
      float band = 1.15 - fract(uTime / 7.0) * 2.6, scan = exp(-pow((aPos.y - band) / 0.035, 2.0));
      em += vec3(0.05, 0.3, 0.42) * scan * 0.35 * (1.0 - still);
      if (reg == 5) { col *= 0.42; em *= 0.5; }                                       // the recessed sockets
      if (kind == 4.0) {
        // A bit: 0 or 1, now and then flipping; brighter on the lit lines and as the scan passes.
        float rate = 0.08 + h(s * 5.7) * 0.35;
        vBit = step(0.5, h(s * 3.1 + floor(uTime * rate * (1.0 - still) + s * 10.0)));
        col = vec3(0.0); em = vec3(0.12, 0.62, 0.85) * (0.4 + smoothstep(0.2, 0.5, lum) * 0.9 + scan * 1.4 * (1.0 - still)) * (0.7 + 0.6 * h(s * 2.9));
        p.z += 0.045; // in front of the plate it sits on, whatever its tilt
      }
      // The eyes' light on the brows, sockets and cheeks around them.
      vec2 e1 = p.xy - uEyeC.xy, e2 = p.xy - uEyeC.zw;
      em += vec3(0.16, 0.62, 0.9) * eyeLight * 0.42 * (exp(-dot(e1, e1) / 0.007) + exp(-dot(e2, e2) / 0.007)) * (0.5 + 0.5 * max(-n.y, 0.2));
      if (kind == 3.0) {
        // The grin (the scare): particles break off the lower face and gather into the jagged band; it stays unsteady.
        float mm = clamp(uMouth * 1.5 - h(s * 4.0) * 0.5, 0.0, 1.0);
        if (still > 0.5) a *= uMouth;
        else {
          vec3 from = vec3(p.x + sx * (h(s * 6.0) - 0.5) * 0.45, p.y - 0.12 - h(s * 8.0) * 0.28, p.z - 0.1);
          p = mix(from, p, sm(mm));
          p.xy += (1.0 - mm) * 0.04 * vec2(sx * sin(uTime * 23.0 + s * 70.0), cos(uTime * 19.0 + s * 50.0));
          p.x += sx * 0.005 * sin(uTime * 31.0 + s * 80.0) * step(0.6, h(floor(uTime * 9.0) + s * 3.0));
          p.xy += normalize(p.xy - vec2(0.0, -0.4) + 1e-4) * uMouthOut * 0.5 * (0.3 + h(s * 11.0));
          a *= mm * (1.0 - uMouthOut) * step(0.07, h(floor(uTime * 16.0) + s * 13.0));
        }
        col = vec3(0.02, 0.05, 0.07); em = mix(aCol, vec3(0.45, 0.95, 1.0), 0.4) * 1.25; p.z += 0.02;
      }
    } else if (kind == 1.0) {
      // An eye: its particles take the new shape each in its own time, loose in between.
      float kl = still > 0.5 ? 1.0 : clamp(uK * 1.7 - h(s * 3.7) * 0.7, 0.0, 1.0), kk = still > 0.5 ? 1.0 : easeK(kl);
      p.xy = eyeAt(aPos.x, aPos.y, sd, kk, uBlink);
      eyeK = clamp((eyeAt(aPos.x, 1.0, sd, kk, uBlink).y - eyeAt(aPos.x, 0.0, sd, kk, uBlink).y) / 0.06, 1.0, 2.2);
      p.y += mix(uRF[10 + sd].y, uRT[10 + sd].y, kk);
      p.xy += sin(3.14159 * kl) * uEyeLoose * (1.0 - still) * (vec2(h(s * 5.1), h(s * 6.3)) - 0.5) * 2.0 * vec2(sx, 1.0);
      float core = 1.0 - abs(aPos.y * 2.0 - 1.0), endk = smoothstep(0.0, 0.08, min(aPos.x, 1.0 - aPos.x));
      p.z = 0.33 + core * 0.015;
      float flick = 1.0 - uFlicker * 0.35 * step(0.82, h(floor(uTime * 14.0) + s * 2.0));
      // A thin eye is a blade with a hot core; an open one a lens: a bright rim round a deeper cyan.
      float open = (eyeK - 1.0) / 1.2, edgeU = 1.0 - smoothstep(0.0, 0.06, min(aPos.x, 1.0 - aPos.x)), edgeV = 1.0 - smoothstep(0.0, 0.14, min(aPos.y, 1.0 - aPos.y));
      vec3 blade = mix(vec3(0.1, 0.62, 1.0), vec3(0.72, 1.0, 1.0), core * core) * (0.7 + 0.3 * endk);
      vec3 lens = mix(vec3(0.03, 0.3, 0.55) + vec3(0.1, 0.35, 0.4) * core, vec3(0.6, 0.98, 1.0), max(edgeU, edgeV));
      em = mix(blade, lens, clamp(open * 1.6, 0.0, 1.0)) * eyeLight * (0.8 + uVoice * 0.4) * flick;
      col = vec3(0.0); a = eyeLight > 0.01 ? 1.0 : 0.0;
      if (still < 0.5) p.xy += uTremble * 0.0045 * vec2(sx * sin(uTime * 41.0 + 21.0), cos(uTime * 37.0 + 17.0));
    } else {
      // A fragment around the silhouette: drifting slowly round it and in and out, flickering faintly.
      float t = uTime * (0.05 + h(s * 2.0) * 0.07) + s * 40.0;
      float r = 1.0 + 0.04 * sin(uTime * (0.3 + h(s * 3.0) * 0.4) + s * 20.0);
      float ang = sx * 0.05 * sin(t); // mirror images drift as mirror images
      p.xy = mat2(cos(ang), sin(ang), -sin(ang), cos(ang)) * p.xy * r;
      p.z += 0.05 * sin(uTime * 0.4 + s * 30.0);
      col = vec3(0.02, 0.04, 0.06) + aCol * 0.25; em = aCol * (0.6 + 0.4 * sin(uTime * (0.5 + h(s) * 1.0) + s * 60.0));
      a = 0.85; vBit = h(s * 8.3) < 0.55 ? step(0.5, h(s * 3.1 + floor(uTime * 0.3 * (1.0 - still) + s * 10.0))) : -1.0;
      if (still > 0.5) { p = aPos; em = aCol * 0.7; }
    }
    if (still < 0.5) {
      p.xy *= 1.0 + 0.004 * sin(uTime * 0.55); // breathing
      // Formation: streams from different directions, one per plate, accelerating in and converging, then settling.
      if (uForm < 1.0) {
        float d = stage * 0.62 + h(s * 9.0) * 0.1;
        float f = clamp((uForm - d) / 0.26, 0.0, 1.0);
        float gi = kind == 2.0 ? floor(h(s * 4.0) * 8.0) + 30.0 : float(reg) + (kind == 1.0 ? 40.0 : 0.0);
        float an = h(gi * 1.7 + 3.0) * 6.2832;
        vec2 dir = normalize(vec2(sx * cos(an), sin(an)) + normalize(aGeo.zw + p.xy * 0.3 + 1e-3) * 0.9), perp = sx * vec2(-dir.y, dir.x);
        vec3 from = vec3(p.xy + dir * (1.3 + h(s * 1.7) * 1.1) + perp * (h(s * 2.3) - 0.5) * 0.7, p.z + (h(s * 5.1) - 0.5) * 1.6);
        if (uWide > 0.5) {
          // CLU 2: from across the whole screen: each fragment starts just past one of its four edges, anywhere along it.
          float side = floor(h(s * 31.0) * 4.0), t = h(s * 37.0) * 2.4 - 1.2;
          vec2 edge = side < 1.0 ? vec2(-1.12, t) : side < 2.0 ? vec2(1.12, t) : side < 3.0 ? vec2(t, -1.12) : vec2(t, 1.12);
          from.xy = (edge - uView.xy) / (uView.zw * 0.92 * 0.8);
          dir = normalize(from.xy - p.xy + 1e-4); perp = vec2(-dir.y, dir.x);
        }
        float e = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
        vec3 q = mix(from, p, e);
        q.xy += perp * sin(3.14159 * e) * 0.3 * (h(s * 4.4) - 0.5);
        float g = clamp((uForm - d - 0.26) / 0.18, 0.0, 1.0);
        q.xy -= dir * 0.016 * (1.0 - g) * sin(g * 9.42) * step(0.999, f);
        p = q; a *= smoothstep(0.0, 0.1, f); fly = max(fly, 1.0 - f);
        em *= mix(2.2, 1.0, f);       // fragments in flight are lit
      }
      // Leaving: the plates crack apart, then the particles break outward, the inside first and the silhouette last.
      if (uLeave > 0.0) {
        float d = (1.0 - stage) * 0.5 + h(s * 9.0) * 0.12;
        float f = clamp((uLeave - d) / 0.38, 0.0, 1.0), e = f * f * f;
        p.xy += normalize(aGeo.zw + 1e-3) * 0.025 * sm(uLeave * 5.0) * (kind == 0.0 ? 1.0 : 0.0);
        vec2 o2 = normalize(p.xy - vec2(0.0, 0.05) + (vec2(h(s * 3.0), h(s * 4.0)) - 0.5) * vec2(sx, 1.0) * 0.35 + vec2(sx * 1e-3, 1e-3));
        float reach = 2.6;
        if (uWide > 0.5) {
          // CLU 2: across the whole screen, evenly all round (the face's points lie mostly below its centre, which
          // sent most of them down): half from where it sits, half a direction of its own, mirrored left and right.
          float an = h(s * 13.0) * 3.14159;
          o2 = normalize(o2 + vec2(sx * abs(cos(an)), sin(an * 2.0 - 1.5708)) * 1.2);
          reach = (1.4 + h(s * 17.0) * 0.6) * 2.0 / min(uView.z, uView.w); // past the screen's edges
        }
        p.xy += o2 * e * reach + sx * vec2(-o2.y, o2.x) * e * 0.5 * (h(s * 6.0) - 0.5);
        p.z += e * (h(s * 8.0) - 0.3) * 1.2;
        em *= 1.0 + f * 1.5; fly = max(fly, f);
        a *= 1.0 - smoothstep(uWide > 0.5 ? 0.85 : 0.6, 1.0, f);
      }
    } else {
      a *= 1.0 - uLeave;
    }
    // A slight turn toward the user, and down or up with the mood.
    float cy = cos(uYaw), sy = sin(uYaw), cp = cos(uPitch), sp = sin(uPitch);
    p.xz = mat2(cy, -sy, sy, cy) * p.xz; p.yz = mat2(cp, -sp, sp, cp) * p.yz;
    float persp = 1.0 / (1.35 - p.z * 0.45);
    gl_Position = vec4(uView.xy + p.xy * persp * 0.92 * uView.zw, clamp(-p.z * 0.4, -0.99, 0.99), 1.0);
    float size = uSize * persp * (kind == 1.0 ? 0.88 * eyeK : kind == 4.0 ? 3.4 : kind == 2.0 ? (vBit >= 0.0 ? 3.2 : 0.8 + pow(h(s * 21.0), 3.0) * 1.6) : 1.0);
    if (uGlowPass > 0.5) { size *= kind == 4.0 || vBit >= 0.0 ? 1.3 : 3.4; a *= clamp(dot(em, vec3(0.33)) * 1.6, 0.0, 1.0) * (kind == 1.0 ? 0.32 / (eyeK * eyeK) : kind == 4.0 ? 0.1 : 0.12); }
    // Digits only where they can be drawn cleanly (7 px or more); smaller, the face is pixels alone.
    // A bit around the head or in flight is drawn at least 7 px, so the 0s and 1s read at any size.
    if (vBit >= 0.0 && (kind == 2.0 || fly > 0.05)) size = max(size, 7.0 * (kind == 2.0 ? 1.0 : smoothstep(0.05, 0.4, fly)));
    if (vBit >= 0.0 && uGlowPass < 0.5) a *= smoothstep(5.0, 8.0, size);
    gl_PointSize = max(1.0, size); vPx = size;
    vCol = vec4(col + em, a); vEm = em;
  }`;
  const FS = `#version 300 es
  precision highp float;
  in vec4 vCol; in vec3 vEm; in float vBit; in float vPx; out vec4 o;
  uniform float uGlowPass;
  // 5x7 digits: a slashed 0 and a 1 with a base.
  const int ZERO[7] = int[7](14, 17, 19, 21, 25, 17, 14), ONE[7] = int[7](4, 12, 4, 4, 4, 4, 14);
  void main() {
    if (vCol.a <= 0.003) discard;
    vec2 q = gl_PointCoord;
    if (vBit >= 0.0) {
      int ix = int(floor(q.x * 7.0)) - 1, iy = int(floor(q.y * 9.0)) - 1;
      if (ix < 0 || ix > 4 || iy < 0 || iy > 6) discard;
      int row = vBit > 0.5 ? ONE[iy] : ZERO[iy];
      if (((row >> (4 - ix)) & 1) == 0) discard;
      o = vec4(vCol.rgb * vCol.a, vCol.a);
      return;
    }
    if (uGlowPass > 0.5) { float r = length(q - 0.5) * 2.0; float g = max(0.0, 1.0 - r); o = vec4(normalize(vEm + 1e-4) * g * g * vCol.a, 0.0); return; }
    // A small cube: a lit top bevel, a shaded bottom one, a fine dark edge between cubes.
    float e = min(min(q.x, q.y), min(1.0 - q.x, 1.0 - q.y));
    // A clean pixel: flat, a fine highlight on its top edge, a thin dark gap round it.
    if (vBit < -1.5 && vPx >= 4.0 && e < 0.1) discard; // the gap between pixels, where it's wider than a screen pixel
    float bevel = q.y < 0.24 ? 1.18 : q.y > 0.82 ? 0.8 : 1.0; // lit above, shaded below: the same on both sides
    vec3 c = vCol.rgb * bevel;
    o = vec4(c * vCol.a, vCol.a);
  }`;
  const UNIFORMS = ['uView', 'uWide', 'uTime', 'uForm', 'uLeave', 'uVoice', 'uYaw', 'uPitch', 'uSize', 'uStill', 'uGlowPass', 'uK', 'uEase', 'uLoose', 'uEyeLoose', 'uBlink', 'uTremble', 'uGlow',
    'uFlicker', 'uMouth', 'uMouthOut', 'uRF', 'uRT', 'uEF', 'uET', 'uEyeC'];

  function makeGL(canvas) {
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, antialias: false, alpha: true, depth: true, preserveDrawingBuffer: false });
    if (!gl) return null;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    const P = particles();
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    for (const [loc, data, size] of [[0, P.pos, 3], [1, P.col, 3], [2, P.info, 4], [3, P.geo, 4]]) {
      const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    }
    const u = Object.fromEntries(UNIFORMS.map((n) => [n, gl.getUniformLocation(prog, n)]));
    return { gl, prog, vao, u, n: P.n };
  }

  // ---------- one head per canvas it's drawn on (the desktop, the panel's tiles, the setup guide) ----------
  // CLU 2 latency round 11: one WebGL renderer per page, shared by every canvas the head is drawn on (the overlay and the
  // notch lens, the panel's header and tiles). Each new canvas used to make its own context, compile the shaders and
  // upload the 25,000 particles again: a 0.3-0.4 s stall of the page per canvas. Each head keeps its own animation.
  let shared = null; // { canvas, gl } (gl null without WebGL2)
  const said = new Set(); const logOnce = (m) => { if (!said.has(m)) { said.add(m); console.warn(m); } };
  const renderer = () => {
    if (shared) return shared;
    const canvas = document.createElement('canvas');
    let gl = null;
    canvas.addEventListener('webglcontextlost', (e) => e.preventDefault()); // so it can come back; draw() rebuilds
    try { gl = particles() ? makeGL(canvas) : null; } catch (e) { console.warn('clu-avatar: WebGL2 failed, drawing it still', e); gl = null; }
    if (!gl) logOnce('clu-avatar: no WebGL2 here; the head is drawn still (2D)');
    return (shared = { canvas, gl });
  };
  const heads = new WeakMap();
  function headFor(ctx) {
    let h = heads.get(ctx);
    if (h) return h;
    const { canvas, gl } = renderer();
    h = { canvas, gl, flat: null, born: -1, seen: -1, leaveAt: 0, pres: null, nextBlink: 0, blinkAt: -1, blinks: 0,
      cur: 'neutral', from: spec('neutral'), to: spec('neutral'), k: 1, mouth: 0, out: 0, fx: { tremble: 0, pitch: 0, glow: 1, flicker: 0 },
      quality: 2, slow: 0, fps: 0, drawMs: 0 };
    heads.set(ctx, h);
    return h;
  }

  /** A still drawing (no WebGL2): the lit plates as small squares, and the eyes of the expression showing. */
  function flat(h, px) {
    const key = `${px}|${h.cur}`;
    if (h.flat?.key === key) return h.flat.c;
    const P = particles(), c = document.createElement('canvas'), g = c.getContext('2d');
    c.width = c.height = px;
    const at = (x, y) => [(x * 0.46 + 0.5) * px, (0.48 - y * 0.46) * px], sz = Math.max(1, px / 220);
    const ln = Math.hypot(0.4, 0.6, 0.7);
    for (let i = 0; i < P.face; i++) {
      if (P.info[i * 4] !== 0) continue;
      const nx = P.geo[i * 4], ny = P.geo[i * 4 + 1], nz = Math.sqrt(Math.max(0.04, 1 - nx * nx - ny * ny));
      const diff = 0.5 * (Math.max(0, (-0.4 * nx + 0.6 * ny + 0.7 * nz) / ln) + Math.max(0, (0.4 * nx + 0.6 * ny + 0.7 * nz) / ln)), r = P.col[i * 3], gg = P.col[i * 3 + 1], b = P.col[i * 3 + 2];
      const lum = 0.299 * r + 0.587 * gg + 0.114 * b, glow = clamp((lum - 0.2) / 0.3, 0, 1) * 1.35, dark = P.info[i * 4 + 1] === 5 ? 0.42 : 1;
      const ch = (base, lv, cv) => Math.round(clamp(((base + lv * diff ** 2.2 * 0.8 + cv * 0.22 * (0.3 + diff)) * dark + cv * glow) * 255, 0, 255));
      const [x, y] = at(P.pos[i * 3], P.pos[i * 3 + 1]);
      g.fillStyle = `rgb(${ch(0.016, 0.16, r)},${ch(0.024, 0.2, gg)},${ch(0.036, 0.25, b)})`;
      g.fillRect(x, y, sz, sz);
    }
    const e = spec(h.cur).eye;
    g.fillStyle = '#7ef0ff'; g.shadowColor = '#2fd0ff'; g.shadowBlur = px / 40;
    for (const sd of [0, 1]) {
      const ee = e.slice(sd * 12, sd * 12 + 12), sx = sd ? 1 : -1, top = [], bot = [];
      for (let k = 0; k <= 16; k++) { const [x, t, b] = eyeEdge(ee, k / 16); top.push(at(sx * x, t)); bot.push(at(sx * x, Math.min(b, t - 0.006))); }
      g.beginPath(); [...top, ...bot.reverse()].forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.fill();
    }
    h.flat = { key, c };
    return c;
  }

  // An expression change: the plates and eyes go from where they are now to the new expression; the grin breaks up first.
  function stepExpr(h, target, dt, still) {
    if (target !== h.cur) {
      if (EXPR[h.cur].grin && h.mouth > 0.001 && !still) { h.out = clamp(h.out + dt / 0.7, 0, 1); if (h.out < 1) return; h.mouth = 0; h.out = 0; }
      h.from = blend(h.from, h.to, easeJS(EASES[EXPR[h.cur].ease], h.k)); h.to = spec(target); h.k = 0; h.cur = target;
    }
    const x = EXPR[h.cur];
    h.k = still ? 1 : clamp(h.k + dt / Math.max(0.1, x.in), 0, 1);
    h.mouth = x.grin ? clamp(h.mouth + dt / x.in, 0, 1) : clamp(h.mouth - dt / 0.6, 0, 1);
    const ease = still ? 1 : clamp(dt * 3, 0, 1);
    for (const key of ['tremble', 'pitch', 'glow', 'flicker']) h.fx[key] += (x[key] - h.fx[key]) * ease;
  }

  R.cluHead = {
    overlay: true,
    leaveSecs: LEAVE_SECS,
    busy: false, // a request is under way (host.js): rendered at half the frame rate
    /** Whether the head is forming or breaking apart (or about to): the kit then gives it the whole screen to draw on. */
    spreading(jst = {}) { return !!R.cluHead._spread || jst.pres === 'in' || jst.pres === 'out'; },
    body() {}, cursor() {}, // nothing in the LED grid: drawn over it (draw)
    /** The expressions it knows (the chart, and the grin: 'menace'). */
    EXPRESSIONS: Object.keys(EXPR),
    /** Shows an expression for `secs` (default: until another is asked for), whatever the kit's state says. 'menace' is
     * the grin; null hands the face back to the kit's state. */
    express(name, secs = 0) { R.cluHead._forced = EXPR[name] ? name : null; R.cluHead._until = secs ? performance.now() / 1000 + secs : 0; },
    /** Draws the head centred at (x, y), `rad` its radius, on the 2D context ctx, with the kit's state st. */
    draw(ctx, x, y, rad, st = {}, env = {}) {
      const P = particles();
      if (!P) return;
      const t0 = performance.now(), h = headFor(ctx), now = t0 / 1000, still = reduced() || !!env.reduced;
      const gap = h.seen < 0 ? 0 : now - h.seen, dt = clamp(gap, 0, 0.5); // real time: a slow frame rate doesn't slow the face
      if (h.seen >= 0 && gap < 1) { h.fps += (1 / Math.max(gap, 1e-3) - h.fps) * 0.1; h.slow = gap > 0.05 ? h.slow + gap : Math.max(0, h.slow - gap * 0.5); }
      if (h.slow > 2 && h.quality > 0) { h.quality--; h.slow = 0; }
      // Formation when it appears (or comes back after a while away), the reverse when the kit says it's leaving.
      const pres = st.pres ?? 'shown';
      if (h.seen < 0 || gap > 4 || (pres === 'in' && h.pres !== 'in' && h.pres !== null) || (h.leaveAt && pres !== 'out')) {
        h.born = now; h.leaveAt = 0; h.cur = 'neutral'; h.from = h.to = spec('neutral'); h.k = 1; h.mouth = 0; h.out = 0;
      }
      if (pres === 'out' && !h.leaveAt) h.leaveAt = now;
      h.pres = pres; h.seen = now;
      const form = still ? 1 : clamp((now - h.born) / FORM_SECS, 0, 1);
      const leave = h.leaveAt ? clamp((now - h.leaveAt) / (still ? 0.4 : LEAVE_SECS), 0, 1) : 0;
      if (R.cluHead._until && now > R.cluHead._until) { R.cluHead._forced = null; R.cluHead._until = 0; }
      stepExpr(h, R.cluHead._forced ?? wanted(st), dt, still);
      // Blinks: now and then, sometimes twice; not while the eyes are already closed or wide, or changing.
      if (!still && now > h.nextBlink) {
        if (h.nextBlink && !NO_BLINK.has(h.cur) && h.k >= 1 && form >= 1) { h.blinkAt = now; h.blinks = Math.random() < 0.2 ? 2 : 1; }
        h.nextBlink = now + 2.8 + Math.random() * 4.5;
      }
      let blink = 0;
      if (h.blinkAt >= 0) {
        const bt = now - h.blinkAt, one = 0.2;
        const ph = bt % one, b = ph < 0.07 ? ph / 0.07 : Math.max(0, 1 - (ph - 0.07) / 0.13);
        blink = bt < one * h.blinks ? b * b * (3 - 2 * b) : 0;
        if (bt >= one * h.blinks) h.blinkAt = -1;
      }
      const dpr = env.dpr || window.devicePixelRatio || 1;
      const full = Math.max(16, Math.round(rad * 3.1 * dpr)), size = h.quality === 0 ? Math.max(16, Math.round(full * 0.7)) : full;
      const sz = full / dpr, dx = x - sz / 2, dy = y - sz * 0.52;
      // CLU 2 latency round 12: while a request is under way (busy, set by host.js), the head is rendered 30 times a
      // second instead of 60, and its last frame is drawn again in between: on a computer whose model runs on the CPU,
      // rendering every frame slowed the model's writing by about a third. Forming and breaking apart stay smooth.
      if (R.cluHead.busy && !still && form >= 1 && !leave && h.cache?.width === size && t0 - (h.rendered ?? 0) < 1000 / 31) {
        ctx.drawImage(h.cache, 0, 0, size, size, dx, dy, sz, sz);
        return;
      }
      // Lost WebGL (a driver reset, the computer waking): a new renderer is made; meanwhile the still drawing shows.
      // The head keeps its own animation (it doesn't form again); only the renderer is new. Each head sharing the lost one
      // swaps over the same way. If the new one has no WebGL either, the still 2D drawing is what shows.
      if (h.gl && h.gl.gl.isContextLost()) {
        if (shared?.gl === h.gl) shared = null;
        logOnce('clu-avatar: WebGL context lost; rebuilding');
        const r = renderer(); h.canvas = r.canvas; h.gl = r.gl; h.cache = null;
      }
      if (!h.gl) { if (leave < 1) { ctx.save(); ctx.globalAlpha = 1 - leave; ctx.drawImage(flat(h, full), dx, dy, sz, sz); ctx.restore(); } return; }
      const { gl, prog, vao, u, n } = h.gl;
      // CLU 2: forming and breaking apart cover the whole canvas the kit gives it (the whole screen then: spreading()),
      // so fragments come in from, and fly off to, its edges. Otherwise only the square around the face is drawn.
      const wide = !still && (form < 1 || leave > 0) && !!ctx.canvas?.width;
      R.cluHead._spread = wide;
      let vw = size, vh = size, view = [0, 0, 1, 1], ptSize = size;
      if (wide) {
        const m = ctx.getTransform(), cx = dx + sz / 2, cy = dy + sz / 2;
        vw = ctx.canvas.width; vh = ctx.canvas.height;
        const px = m.a * cx + m.c * cy + m.e, py = m.b * cx + m.d * cy + m.f, fs = sz * Math.hypot(m.a, m.b);
        view = [(px / vw) * 2 - 1, 1 - (py / vh) * 2, fs / vw, fs / vh]; ptSize = fs;
      }
      if (h.canvas.width < vw) h.canvas.width = vw; // shared: only grows (resizing every frame for two sizes would cost more)
      if (h.canvas.height < vh) h.canvas.height = vh;
      gl.viewport(0, 0, vw, vh);
      gl.depthMask(true); gl.clearColor(0, 0, 0, 0); gl.clearDepth(1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(prog); gl.bindVertexArray(vao);
      const look = st.look ?? [0, 0], x0 = EXPR[h.cur];
      const ek = easeJS(EASES[x0.ease], h.k), cur = blend(h.from, h.to, ek), e = cur.eye;
      const eyeC = (o, sx) => { let ys = 0; for (let k = 0; k < 5; k++) ys += e[o + 2 + k] + e[o + 7 + k]; return [sx * (e[o] + e[o + 1]) / 2, ys / 10]; };
      gl.uniform1f(u.uTime, now % 3600); gl.uniform1f(u.uForm, form); gl.uniform1f(u.uLeave, leave); gl.uniform1f(u.uVoice, clamp(st.voice ?? 0, 0, 1));
      gl.uniform1f(u.uYaw, still ? 0 : clamp(look[0], -1, 1) * 0.26); gl.uniform1f(u.uPitch, (still ? 0 : clamp(-look[1], -1, 1) * 0.14) + h.fx.pitch);
      gl.uniform1f(u.uSize, ptSize * 0.0049 * 180 / (R.CLU_HEAD.grid || 180)); // one cell of the face grid
      gl.uniform1f(u.uStill, still ? 1 : 0); // (was lost in a comment: reduced motion still animated)
      gl.uniform4f(u.uView, ...view); gl.uniform1f(u.uWide, wide ? 1 : 0);
      gl.uniform1f(u.uK, h.k); gl.uniform1f(u.uEase, EASES[x0.ease]); gl.uniform1f(u.uLoose, x0.loose); gl.uniform1f(u.uEyeLoose, x0.eyeLoose);
      gl.uniform1f(u.uBlink, blink); gl.uniform1f(u.uTremble, h.fx.tremble); gl.uniform1f(u.uGlow, h.fx.glow); gl.uniform1f(u.uFlicker, h.fx.flicker);
      gl.uniform1f(u.uMouth, h.mouth); gl.uniform1f(u.uMouthOut, h.out);
      gl.uniform4fv(u.uRF, h.from.reg); gl.uniform4fv(u.uRT, h.to.reg); gl.uniform4fv(u.uEF, h.from.eye); gl.uniform4fv(u.uET, h.to.eye);
      gl.uniform4f(u.uEyeC, ...eyeC(0, -1), ...eyeC(12, 1));
      gl.enable(gl.BLEND);
      // The cubes, depth-tested; then the glow of what emits light, added on top.
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.uniform1f(u.uGlowPass, 0); gl.drawArrays(gl.POINTS, 0, n);
      if (h.quality >= 2) { gl.disable(gl.DEPTH_TEST); gl.depthMask(false); gl.blendFunc(gl.ONE, gl.ONE); gl.uniform1f(u.uGlowPass, 1); gl.drawArrays(gl.POINTS, 0, n); }
      if (wide) { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(h.canvas, 0, h.canvas.height - vh, vw, vh, 0, 0, vw, vh); ctx.restore(); }
      else ctx.drawImage(h.canvas, 0, h.canvas.height - size, size, size, dx, dy, sz, sz); // the viewport is the bottom-left rectangle
      if (R.cluHead.busy && !wide) { // kept for the frames in between (the shared WebGL canvas is drawn over by other heads)
        h.cache ??= document.createElement('canvas');
        if (h.cache.width !== size) h.cache.width = h.cache.height = size;
        const c2 = h.cache.getContext('2d'); c2.clearRect(0, 0, size, size); c2.drawImage(h.canvas, 0, h.canvas.height - size, size, size, 0, 0, size, size);
      }
      h.rendered = t0;
      h.drawMs += (performance.now() - t0 - h.drawMs) * 0.1;
    },
    /** What it's showing now, for tests: { expression, rebuilt (0-1), grin (0-1), forming (0-1), leaving (0-1), webgl }. */
    state(ctx) {
      const h = heads.get(ctx), now = performance.now() / 1000;
      return h ? { expression: h.cur, rebuilt: h.k, grin: h.mouth, breaking: h.out, forming: clamp((now - h.born) / FORM_SECS, 0, 1),
        leaving: h.leaveAt ? clamp((now - h.leaveAt) / LEAVE_SECS, 0, 1) : 0, webgl: !!h.gl } : null;
    },
    /** How it's running: frames a second, milliseconds of the main thread per frame, quality (2 full, 1 no glow, 0 lower resolution). */
    /** For checks: the shared renderer's WebGL context (null without one). */
    get _gl() { return shared?.gl?.gl ?? null; },
    stats(ctx) { const h = heads.get(ctx); return h ? { fps: Math.round(h.fps), drawMs: +h.drawMs.toFixed(2), quality: h.quality, particles: h.gl?.n ?? particles()?.n } : null; },
    wanted,
  };
})();
