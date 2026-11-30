/*
 * CLU Core: the main console on the tablet (16:10 landscape) and the PC window.
 *
 * Four regions on one grid: system and the day (left), the terminal with its workspaces and the keyboard (centre), the
 * CLU core with voice and modules (right), devices and processing location (top). Nothing is decorative-only: every
 * control does what its label says, every figure is read from CLU or the device, and a figure the device can't provide
 * is left out rather than shown as an invented number. The keyboard is a working keyboard (shift, caps, ctrl/alt
 * shortcuts, history, caret keys); with a physical keyboard it steps aside.
 *
 * Public API (used by shell.js): CluCore.init(api, show), open(), close(), turn(stage, data), presence(state), log(kind, text).
 */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const now = () => performance.now();
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ANDROID = /CLU-Android/.test(navigator.userAgent);
  const TOUCH = (window.matchMedia && matchMedia("(pointer: coarse)").matches) || ANDROID;

  // ------------------------------------------------------------------------------------------ state (one store)
  const state = {
    stage: "idle", stagesDone: [], stageNote: "", stageAt: 0, answer: "", sources: [], suggestions: 0,
    voice: false, presence: "idle", research: null, processing: false, tab: "main", status: null, device: null, inference: null,
  };
  const subs = [];
  function set(patch) { Object.assign(state, patch); subs.forEach((f) => { try { f(state, patch); } catch (e) { /* one view's failure must not stop the others */ } }); }
  const on = (f) => subs.push(f);

  let api = null, show = null, root = null, built = false, visible = false;
  const reduced = () => (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) || (window.CluFx && CluFx.prefs && CluFx.prefs.motion === false);

  // ------------------------------------------------------------------------------------------ sound engine
  const Sound = (() => {
    const KEY = "clu-core-audio";
    const prefs = Object.assign({ volume: 0.6, ui: true, ambient: false, voice: true, mute: false }, (() => { try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch (e) { return {}; } })());
    if (window.CluFx && CluFx.prefs && CluFx.prefs.sounds === false && !localStorage.getItem(KEY)) prefs.ui = false; // follow Settings → Interface sounds
    let ac = null, master = null, verb = null, unlocked = false, hum = null;
    const save = () => { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch (e) { /* private mode */ } };
    function impulse(c) { // short metallic room: decaying stereo noise
      const len = Math.floor(c.sampleRate * 0.9), b = c.createBuffer(2, len, c.sampleRate);
      for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2); }
      return b;
    }
    function ctx() {
      if (!unlocked) return null; // browsers allow audio only after the user did something
      if (!ac) {
        try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; }
        master = ac.createGain(); master.connect(ac.destination);
        verb = ac.createConvolver(); verb.buffer = impulse(ac); const vg = ac.createGain(); vg.gain.value = 0.16; verb.connect(vg); vg.connect(master);
        apply();
      }
      if (ac.state === "suspended") ac.resume().catch(() => {});
      return ac;
    }
    function apply() { if (master) master.gain.value = prefs.mute ? 0 : prefs.volume * 0.5; }
    const unlock = () => { unlocked = true; document.removeEventListener("pointerdown", unlock, true); document.removeEventListener("keydown", unlock, true); };
    document.addEventListener("pointerdown", unlock, true); document.addEventListener("keydown", unlock, true);

    function voice({ type = "sine", f0 = 880, f1 = f0, dur = 0.08, gain = 0.25, pan = 0, delay = 0, wet = 0.3, attack = 0.004 }) {
      const c = ctx(); if (!c) return;
      const t = c.currentTime + delay, o = c.createOscillator(), g = c.createGain(), p = c.createStereoPanner ? c.createStereoPanner() : null;
      o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); let out = g; if (p) { p.pan.value = clamp(pan, -1, 1); g.connect(p); out = p; }
      out.connect(master); if (wet > 0) { const w = c.createGain(); w.gain.value = wet; out.connect(w); w.connect(verb); }
      o.start(t); o.stop(t + dur + 0.05);
    }
    function noise({ dur = 0.03, gain = 0.12, freq = 4000, q = 2, pan = 0, delay = 0 }) {
      const c = ctx(); if (!c) return;
      const t = c.currentTime + delay, len = Math.max(1, Math.floor(c.sampleRate * dur)), b = c.createBuffer(1, len, c.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
      const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), p = c.createStereoPanner ? c.createStereoPanner() : null;
      s.buffer = b; f.type = "bandpass"; f.frequency.value = freq; f.Q.value = q; g.gain.value = gain;
      s.connect(f); f.connect(g); let out = g; if (p) { p.pan.value = pan; g.connect(p); out = p; } out.connect(master); s.start(t);
    }
    // Short, clean, restrained; each synchronised with the animation that calls it.
    const LIB = {
      click: (p) => { noise({ dur: 0.018, gain: 0.10, freq: 5200, q: 6, pan: p }); voice({ type: "square", f0: 2400, f1: 1900, dur: 0.025, gain: 0.03, pan: p, wet: 0.1 }); },
      chirp: (p) => voice({ f0: 1800, f1: 2900, dur: 0.06, gain: 0.08, pan: p }),
      confirm: (p) => { voice({ f0: 1320, dur: 0.06, gain: 0.08, pan: p }); voice({ f0: 1760, dur: 0.09, gain: 0.07, pan: p, delay: 0.06 }); },
      activate: (p) => { voice({ type: "triangle", f0: 420, f1: 880, dur: 0.12, gain: 0.10, pan: p }); voice({ f0: 1320, f1: 1760, dur: 0.08, gain: 0.06, pan: p, delay: 0.1 }); noise({ dur: 0.02, gain: 0.05, freq: 900, pan: p, delay: 0.1 }); },
      materialize: (p) => { voice({ type: "sawtooth", f0: 300, f1: 1400, dur: 0.22, gain: 0.035, pan: p, wet: 0.45 }); for (let i = 0; i < 4; i++) noise({ dur: 0.012, gain: 0.05, freq: 6000 + i * 600, pan: p, delay: 0.06 + i * 0.045 }); },
      dissolve: (p) => voice({ type: "sawtooth", f0: 1300, f1: 220, dur: 0.2, gain: 0.03, pan: p, wet: 0.45 }),
      tick: (p) => noise({ dur: 0.008, gain: 0.05, freq: 7000, q: 8, pan: p }),
      listen: (p) => { voice({ f0: 660, dur: 0.07, gain: 0.08, pan: p }); voice({ f0: 990, dur: 0.1, gain: 0.08, pan: p, delay: 0.07 }); },
      record: (p) => voice({ type: "triangle", f0: 1500, dur: 0.05, gain: 0.07, pan: p }),
      processing: (p) => voice({ type: "triangle", f0: 220, f1: 330, dur: 0.18, gain: 0.05, pan: p, wet: 0.5 }),
      ready: (p) => { voice({ f0: 990, dur: 0.06, gain: 0.07, pan: p }); voice({ f0: 1485, dur: 0.12, gain: 0.06, pan: p, delay: 0.07, wet: 0.5 }); },
      warn: (p) => { voice({ type: "square", f0: 330, f1: 300, dur: 0.12, gain: 0.04, pan: p }); voice({ type: "square", f0: 330, f1: 300, dur: 0.12, gain: 0.04, pan: p, delay: 0.16 }); },
      error: (p) => voice({ type: "sawtooth", f0: 220, f1: 110, dur: 0.32, gain: 0.05, pan: p, wet: 0.35 }),
      success: (p) => { [880, 1175, 1568].forEach((f, i) => voice({ f0: f, dur: 0.12, gain: 0.06, pan: p, delay: i * 0.06, wet: 0.4 })); voice({ type: "triangle", f0: 3136, dur: 0.5, gain: 0.015, pan: p, delay: 0.18, wet: 0.7 }); },
      celebrate: (p) => { for (let i = 0; i < 7; i++) voice({ f0: 660 * Math.pow(1.26, i % 4), dur: 0.14, gain: 0.05, pan: (i % 3 - 1) * 0.6, delay: i * 0.09, wet: 0.5 }); },
    };
    const VOICE_SOUNDS = new Set(["listen", "record", "ready"]);
    /** Plays [name] panned to where it happens on screen ([x] = 0..1 across the window). */
    function play(name, x) {
      if (prefs.mute || !LIB[name]) return false;
      const isVoice = VOICE_SOUNDS.has(name);
      if (isVoice ? !prefs.voice : !prefs.ui) return false;
      if (!isVoice && window.CluVoice && CluVoice.active && CluVoice.active()) return false; // never over a spoken conversation
      LIB[name](x == null ? 0 : clamp(x * 2 - 1, -1, 1) * 0.7); return true;
    }
    /** The quiet processing hum: on only while CLU is working and Ambient is on. */
    function ambient(onNow) {
      const c = ctx();
      if (!onNow || !prefs.ambient || prefs.mute || !c) { if (hum) { const h = hum; hum = null; h.g.gain.setTargetAtTime(0.0001, h.c.currentTime, 0.3); setTimeout(() => { try { h.o1.stop(); h.o2.stop(); h.lfo.stop(); } catch (e) { /* stopped */ } }, 1200); } return; }
      if (hum) return;
      const o1 = c.createOscillator(), o2 = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain(), lfo = c.createOscillator(), lg = c.createGain();
      o1.frequency.value = 55; o2.frequency.value = 55.6; o2.type = "triangle"; f.type = "lowpass"; f.frequency.value = 240;
      lfo.frequency.value = 0.6; lg.gain.value = 0.006; lfo.connect(lg); lg.connect(g.gain);
      g.gain.value = 0.0001; g.gain.setTargetAtTime(0.018, c.currentTime, 0.5);
      o1.connect(f); o2.connect(f); f.connect(g); g.connect(master); const w = c.createGain(); w.gain.value = 0.4; g.connect(w); w.connect(verb);
      o1.start(); o2.start(); lfo.start(); hum = { c, o1, o2, g, lfo };
    }
    return { prefs, play, ambient, set: (k, v) => { prefs[k] = v; save(); apply(); if (k === "ambient" || k === "mute") ambient(state.processing); } };
  })();
  const xOf = (node) => { const r = node && node.getBoundingClientRect ? node.getBoundingClientRect() : null; return r ? (r.left + r.width / 2) / innerWidth : 0.5; };

  // ------------------------------------------------------------------------------------------ icons (one stroke set)
  const ICON = {
    memory: '<rect x="6" y="6" width="12" height="12"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3M10 10h4v4h-4z"/>',
    diary: '<path d="M6 3h11a2 2 0 0 1 2 2v16H8a2 2 0 0 1-2-2z"/><path d="M6 17a2 2 0 0 1 2-2h11M10 7h6M10 10h4"/>',
    research: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5.5 5.5M8 10.5h5"/>',
    files: '<path d="M3 6h6l2 2h10v11H3z"/><path d="M3 10h18"/>',
    apps: '<rect x="4" y="4" width="6.5" height="6.5"/><rect x="13.5" y="4" width="6.5" height="6.5"/><rect x="4" y="13.5" width="6.5" height="6.5"/><path d="M16.75 13.5v6.5M13.5 16.75H20"/>',
    tools: '<path d="M14.5 5.5a4 4 0 0 0 4.9 4.9l-8.2 8.2a2.3 2.3 0 0 1-3.3-3.3z"/><path d="M5 5l3 3"/>',
    mic: '<path d="M12 3.5a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0v-5a3 3 0 0 1 3-3z"/><path d="M6 11a6 6 0 0 0 12 0M12 17v3.5M9 20.5h6"/>',
    views: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    keyboard: '<rect x="2.5" y="6.5" width="19" height="11"/><path d="M6 10h1M9 10h1M12 10h1M15 10h1M18 10h1M7 14h10"/>',
    system: '<rect x="4" y="4" width="16" height="16"/><path d="M9 4v16M12 9h5M12 13h5"/>',
    core: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
    left: '<path d="M15 6l-6 6 6 6"/>', right: '<path d="M9 6l6 6-6 6"/>', up: '<path d="M6 15l6-6 6 6"/>', down: '<path d="M6 9l6 6 6-6"/>',
    back: '<path d="M9 6h11v12H9l-6-6z"/><path d="M12 10l4 4M16 10l-4 4"/>', enter: '<path d="M19 5v7H6"/><path d="M10 8l-4 4 4 4"/>',
  };
  const icon = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[n] || ""}</svg>`;
  const MARK = '<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M20 3l14.7 8.5v17L20 37 5.3 28.5v-17z" fill="none" stroke="#7fd8f5" stroke-width="1.4"/><path d="M20 10l8.7 5v10L20 30l-8.7-5V15z" fill="#06121b" stroke="#3fe0ff" stroke-width="1.2"/><circle cx="20" cy="20" r="2.4" fill="#dff7ff"/></svg>';

  // ------------------------------------------------------------------------------------------ terminal log
  const TAGS = { you: "YOU", clu: "CLU", ok: "SYS", sys: "SYS", warn: "NOTE", err: "ERR", tool: "RUN", trace: "TRC" };
  let logEl = null, streamLine = null;
  function log(kind, text) {
    if (!logEl) return null;
    const k = kind === "" || kind === "cdim" ? "sys" : (TAGS[kind] ? kind : "sys");
    const row = el("div", "ln " + k); row.append(el("span", "tg", TAGS[k]), el("span", "tx", String(text)));
    const stick = logEl.parentElement && (logEl.parentElement.scrollHeight - logEl.parentElement.scrollTop - logEl.parentElement.clientHeight < 60);
    logEl.append(row); while (logEl.childElementCount > 500) logEl.firstChild.remove();
    if (stick) logEl.parentElement.scrollTop = logEl.parentElement.scrollHeight;
    return row;
  }
  function stream(delta) {
    if (!streamLine) { streamLine = log("clu", ""); if (!streamLine) return; streamLine.classList.add("cursor"); }
    const tx = streamLine.querySelector(".tx"); tx.textContent += delta;
    const p = logEl.parentElement; if (p.scrollHeight - p.scrollTop - p.clientHeight < 120) p.scrollTop = p.scrollHeight;
  }
  function endStream(final, sources) {
    if (!streamLine && final) streamLine = log("clu", final);
    if (streamLine) {
      if (final) streamLine.querySelector(".tx").textContent = final;
      streamLine.classList.remove("cursor");
      if (sources && sources.length) { const s = el("span", "src", "sources: " + sources.map((x) => x.title || x.url).slice(0, 4).join(" · ")); streamLine.querySelector(".tx").append(s); }
    }
    streamLine = null;
  }

  // ------------------------------------------------------------------------------------------ layout
  const TABS = [["main", "Main"], ["chat", "Chat"], ["memory", "Memory"], ["research", "Research"], ["files", "Files"], ["tools", "Tools"]];
  const MODS = [["memory", "Memory"], ["diary", "Diary"], ["research", "Research"], ["files", "Files"], ["apps", "Apps"], ["tools", "Tools"]];
  const WS_TITLE = { main: "CLU terminal", chat: "Conversation", memory: "Memory", research: "Research", files: "Files", tools: "Tools & settings", diary: "Diary", apps: "Applications" };

  function build() {
    root.classList.add("core-view");
    root.innerHTML = `
<div class="os" id="os">
  <header class="os-top">
    <button class="iconbtn os-drawer-btn left" id="osDrawerL" aria-label="System panel">${icon("system")}</button>
    <div class="os-brand">${MARK}<b>CLU</b><span class="sep">//</span><span class="sub">Personal AI system</span></div>
    <span class="grow"></span>
    <div class="os-devices" id="osDevices" role="group" aria-label="Devices"></div>
    <button class="chip" id="osProc" aria-label="Where CLU's answers are processed (opens privacy settings)"><span class="k">Processing</span><span id="osProcTx">…</span></button>
    <button class="iconbtn" id="osViews" aria-label="All views">${icon("views")}</button>
    <button class="iconbtn os-drawer-btn right" id="osDrawerR" aria-label="CLU core panel">${icon("core")}</button>
  </header>

  <aside class="os-left" aria-label="System">
    <section class="pnl clock" aria-label="Clock and session">
      <div class="t" id="osTime">--:--<span class="s">--</span></div><div class="d" id="osDate"></div>
      <div class="meta"><span>Uptime <b id="osUptime">n/a</b></span><span>CLU <b id="osVersion">…</b></span></div>
    </section>
    <section class="pnl sys"><h3 class="ph">System<span class="r" id="osDevName"></span></h3><div class="sysrows" id="osSys"><div class="sysnote">Reading this device…</div></div></section>
    <section class="pnl act"><h3 class="ph">Activity<span class="r" id="osActNote">idle</span></h3>
      <div class="act">
        <div class="stages" id="osStages" aria-label="Current request">${["input", "analysis", "synthesis", "output"].map((s) => `<div class="stage" data-s="${s}">${s === "synthesis" ? "answer" : s}</div>`).join("")}</div>
        <div class="kv"><span>Inference</span><span id="osInfer">n/a</span><span>Background</span><span id="osBg">n/a</span><span>Suggestions</span><span id="osSugg">n/a</span><span>Web research</span><span id="osWeb">n/a</span><span>Memory</span><span id="osMem">n/a</span></div>
      </div>
    </section>
    <section class="pnl agenda" aria-label="Today"><h3 class="ph">Today<span class="r" id="osAgendaDay"></span></h3><ol id="osAgenda"><li class="none">Loading…</li></ol><div class="foot" id="osAgendaFoot"></div></section>
  </aside>

  <main class="os-center">
    <section class="pnl term" aria-label="Terminal">
      <nav class="tabs" role="tablist">${TABS.map(([k, t]) => `<button class="tab" role="tab" data-tab="${k}" aria-selected="false">${t}</button>`).join("")}</nav>
      <div class="term-head"><span class="ws" id="osWs">CLU terminal</span><span class="grow"></span>
        <span class="status" id="osStatus" role="status"><span class="led"></span><span id="osStatusTx">Ready</span></span>
        <button class="ibtn stop" id="osStop" disabled aria-label="Interrupt: stop the current answer or task">Interrupt</button></div>
      <div class="term-body">
        <div class="ws-pane" data-ws="main"><div class="log" id="osLog" role="log" aria-live="polite"></div></div>
        ${["chat", "memory", "research", "files", "tools", "diary", "apps"].map((k) => `<div class="ws-pane hidden" data-ws="${k}" id="ws-${k}"></div>`).join("")}
      </div>
      <div class="term-input">
        <span class="prompt">CLU›</span>
        <input id="coreCmd" autocomplete="off" spellcheck="false" aria-label="Command or question" placeholder="Ask CLU, or type help">
        <span class="exec" id="coreExec" aria-hidden="true"></span>
        <button class="iconbtn" id="osKbdBtn" aria-label="On-screen keyboard" aria-pressed="false">${icon("keyboard")}</button>
        <button class="ibtn" id="osSend" aria-label="Send">Send</button>
      </div>
    </section>
    <section class="pnl kbd hidden" id="coreKeyboard" aria-label="Keyboard"></section>
  </main>

  <aside class="os-right" aria-label="CLU core">
    <section class="pnl core"><h3 class="ph">CLU core<span class="r" id="osCoreState">…</span></h3>
      <div class="core-vis" id="osCoreVis"></div>
      <dl class="core-info"><dt>Mode</dt><dd id="osMode">idle</dd><dt>Model</dt><dd id="osModel">…</dd><dt>Context</dt><dd id="osCtx">…</dd><dt>Task</dt><dd id="osTask">none</dd><dt>Session</dt><dd id="osSession">…</dd></dl>
    </section>
    <section class="pnl voice"><h3 class="ph">Voice<span class="r" id="osVoiceLang"></span></h3>
      <div class="vrow"><button class="micbtn" id="osMic" aria-label="Start or end a voice conversation">${icon("mic")}</button>
        <div class="vinfo"><div class="vstate" id="osVoiceState">Voice off</div><canvas id="osWave" aria-hidden="true"></canvas><div class="lbl" id="coreWaveLabel">No signal</div></div></div>
    </section>
    <section class="pnl mods"><h3 class="ph">Modules</h3>
      <div class="hexes">${MODS.map(([k, t]) => `<button class="hex" data-mod="${k}" aria-label="${t}">${icon(k)}<span>${t}</span></button>`).join("")}</div>
    </section>
  </aside>
</div>`;
    logEl = $("osLog");
    buildCore(); buildKeyboard(); wire(); built = true;
  }

  // ------------------------------------------------------------------------------------------ the CLU core (SVG, 200×200)
  /** Stages during which something is actually running (output = finished, shown for a moment). */
  const RUNNING = new Set(["input", "analysis", "synthesis"]);
  const SEGS = 24, BARS = 60; let segEls = [], barEls = [];
  function buildCore() {
    const C = 100, ns = "http://www.w3.org/2000/svg";
    const s = document.createElementNS(ns, "svg"); s.setAttribute("viewBox", "0 0 200 200"); s.setAttribute("role", "img"); s.setAttribute("aria-label", "CLU core activity");
    const add = (tag, attrs, parent) => { const e = document.createElementNS(ns, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); (parent || s).append(e); return e; };
    const pt = (r, a) => [C + r * Math.cos(a), C + r * Math.sin(a)];
    // outer graduation: 72 ticks, every sixth long
    for (let i = 0; i < 72; i++) { const a = i / 72 * Math.PI * 2 - Math.PI / 2, major = i % 6 === 0; const [x1, y1] = pt(97, a), [x2, y2] = pt(major ? 89 : 93, a); add("line", { x1, y1, x2, y2, class: "cv-tick" + (major ? " major" : "") }); }
    add("circle", { cx: C, cy: C, r: 86, class: "cv-line faint" });
    // segmented processing ring (rotates slowly only while CLU works)
    const g1 = add("g", { class: "cv-spin" }); const r1 = 78, circ = 2 * Math.PI * r1, seg = circ / SEGS;
    for (let i = 0; i < SEGS; i++) segEls.push(add("circle", { cx: C, cy: C, r: r1, class: "cv-seg", "stroke-dasharray": `${(seg - 2.2).toFixed(2)} ${(circ - seg + 2.2).toFixed(2)}`, "stroke-dashoffset": (-i * seg).toFixed(2), transform: `rotate(-90 ${C} ${C})` }, g1));
    // four brackets on the middle ring
    const g2 = add("g", { class: "cv-spin rev" });
    for (let q = 0; q < 4; q++) { const a0 = q * Math.PI / 2 + 0.25, a1 = a0 + Math.PI / 2 - 0.5; const [x0, y0] = pt(68, a0), [x1, y1] = pt(68, a1); add("path", { d: `M${x0} ${y0} A68 68 0 0 1 ${x1} ${y1}`, class: "cv-line" }, g2); }
    // activity bars (real audio level, or the pipeline's progress)
    for (let i = 0; i < BARS; i++) { const a = i / BARS * Math.PI * 2 - Math.PI / 2; const [x1, y1] = pt(54, a); barEls.push(add("line", { x1, y1, x2: x1, y2: y1, class: "cv-bar", "data-a": a })); }
    add("circle", { cx: C, cy: C, r: 50, class: "cv-line faint" });
    // identity mark
    const hx = (r) => Array.from({ length: 6 }, (_, i) => pt(r, i * Math.PI / 3 - Math.PI / 2).map((v) => v.toFixed(2)).join(",")).join(" ");
    add("polygon", { points: hx(34), class: "cv-mark" }); add("polygon", { points: hx(27), class: "cv-line" });
    const t = add("text", { x: C, y: C + 1, class: "cv-text" }); t.textContent = "CLU";
    $("osCoreVis").append(s);
  }
  function drawCore(level) {
    // segments: the pipeline's real progress; while speaking or listening, the audio level
    const st = state.stage, busy = RUNNING.has(st);
    let lit = 0; if (state.voice && level > 0.02) lit = Math.round(clamp(level * 1.6, 0, 1) * SEGS); else if (busy || st === "output") lit = { input: 6, analysis: 12, synthesis: 18, output: 24 }[st] || 0;
    segEls.forEach((e, i) => { e.classList.toggle("on", i < lit); e.classList.toggle("hi", busy && i === lit - 1); });
    const t = now() / 1000;
    barEls.forEach((b, i) => {
      const a = +b.dataset.a; let len = 0;
      if (level > 0.01) len = clamp(level * (0.55 + 0.45 * Math.abs(Math.sin(i * 1.7 + t * 6))), 0, 1) * 10;
      else if (busy) len = (Math.sin(i / BARS * Math.PI * 4 - t * 3) * 0.5 + 0.5) * 3;
      const x2 = 100 + (54 + len) * Math.cos(a), y2 = 100 + (54 + len) * Math.sin(a);
      b.setAttribute("x2", x2.toFixed(2)); b.setAttribute("y2", y2.toFixed(2));
    });
  }

  // ------------------------------------------------------------------------------------------ keyboard
  const SHIFTED = { "1": "!", "2": "@", "3": "#", "4": "$", "5": "%", "6": "^", "7": "&", "8": "*", "9": "(", "0": ")", "-": "_", "=": "+", "[": "{", "]": "}", "\\": "|", ";": ":", "'": "\"", ",": "<", ".": ">", "/": "?", "`": "~" };
  const ROWS = [
    [["esc", "Esc", 2, "fn"], ..."1234567890-=".split("").map((c) => [c, c]), ["back", "back", 4, "fn"]],
    [["tab", "Tab", 3, "fn"], ..."qwertyuiop[]".split("").map((c) => [c, c]), ["\\", "\\", 3]],
    [["caps", "Caps", 4, "fn"], ..."asdfghjkl;'".split("").map((c) => [c, c]), ["enter", "enter", 4, "fn"]],
    [["shift", "Shift", 5, "fn"], ..."zxcvbnm,./".split("").map((c) => [c, c]), ["shift", "Shift", 3, "fn"], ["up", "up", 2, "fn"]],
    [["ctrl", "Ctrl", 3, "fn"], ["alt", "Alt", 2, "fn"], ["lang", "Lang", 3, "fn"], [" ", "Space", 10, "fn"], ["mic", "mic", 3, "fn"], ["send", "Send", 3, "fn send"], ["left", "left", 2, "fn"], ["down", "down", 2, "fn"], ["right", "right", 2, "fn"]],
  ];
  const mods = { shift: false, caps: false, ctrl: false, alt: false };
  let kbdShown = false, hwKeys = 0;
  function buildKeyboard() {
    const k = $("coreKeyboard");
    ROWS.forEach((row) => {
      const r = el("div", "krow");
      row.forEach(([key, label, span = 2, cls = ""]) => {
        const b = el("button", "key " + cls); b.type = "button"; b.dataset.k = key; b.style.flexGrow = String(span);
        if (ICON[label]) { b.innerHTML = icon(label); b.setAttribute("aria-label", { back: "Backspace", enter: "Enter", up: "Up: previous command", down: "Down: next command", left: "Left", right: "Right", mic: "Microphone" }[label] || label); }
        else { b.textContent = label.length === 1 ? label.toUpperCase() : label; if (SHIFTED[key]) { const a = el("span", "alt", SHIFTED[key]); b.append(a); } }
        if (key === " ") b.setAttribute("aria-label", "Space");
        if (key === "lang") b.id = "osLangKey"; if (key === "mic") b.id = "osMicKey"; if (key === "send") b.id = "osSendKey";
        b.addEventListener("pointerdown", (e) => e.preventDefault()); // the command line keeps focus and caret
        b.addEventListener("click", () => press(key, b));
        r.append(b);
      });
      k.append(r);
    });
  }
  function caretInsert(text) {
    const i = $("coreCmd"), s = i.selectionStart ?? i.value.length, e = i.selectionEnd ?? s;
    i.value = i.value.slice(0, s) + text + i.value.slice(e); const p = s + text.length; i.setSelectionRange(p, p); syncSend();
  }
  function press(key, b) {
    const i = $("coreCmd"); Sound.play("click", xOf(b)); if (b) { b.classList.add("lit"); setTimeout(() => b.classList.remove("lit"), 110); }
    if (document.activeElement !== i) i.focus({ preventScroll: true });
    const ctrl = mods.ctrl, alt = mods.alt; let keepMods = false;
    switch (key) {
      case "shift": mods.shift = !mods.shift; keepMods = true; break;
      case "caps": mods.caps = !mods.caps; keepMods = true; break;
      case "ctrl": mods.ctrl = !mods.ctrl; keepMods = true; break;
      case "alt": mods.alt = !mods.alt; keepMods = true; break;
      case "esc": if (i.value) { i.value = ""; syncSend(); } else closeOverlays(); break;
      case "tab": complete(); break;
      case "back": {
        const s = i.selectionStart ?? i.value.length, e = i.selectionEnd ?? s;
        if (s !== e) caretInsert("");
        else if (s > 0) { const from = ctrl ? i.value.slice(0, s).replace(/\S+\s*$/, "").length : s - 1; i.value = i.value.slice(0, from) + i.value.slice(s); i.setSelectionRange(from, from); syncSend(); }
        break;
      }
      case "enter": case "send": run(i.value); break;
      case "up": recall(1); break; case "down": recall(-1); break;
      case "left": case "right": {
        if (alt) { stepTab(key === "left" ? -1 : 1); break; }
        const p = clamp((i.selectionStart ?? 0) + (key === "left" ? -1 : 1), 0, i.value.length); i.setSelectionRange(p, p); break;
      }
      case "lang": cycleLanguage(); break;
      case "mic": talk(b); break;
      default: {
        if (ctrl) { shortcut(key); break; }
        let ch = key; const upper = mods.shift !== mods.caps;
        if (mods.shift && SHIFTED[key]) ch = SHIFTED[key]; else if (upper) ch = key.toUpperCase();
        caretInsert(ch);
      }
    }
    if (!keepMods) { mods.shift = false; mods.ctrl = false; mods.alt = false; }
    syncMods();
  }
  function shortcut(key) {
    if (key === "c") { interrupt(); } else if (key === "l") { logEl.replaceChildren(); log("sys", "terminal cleared"); }
    else if (key === "a") { const i = $("coreCmd"); i.setSelectionRange(0, i.value.length); }
    else log("sys", `ctrl+${key}: no shortcut (ctrl+c interrupt, ctrl+l clear, ctrl+a select all, alt+←/→ switch workspace)`);
  }
  function syncMods() { document.querySelectorAll("#coreKeyboard .key").forEach((b) => { const k = b.dataset.k; b.classList.toggle("latched", !!mods[k]); }); }
  function complete() {
    const i = $("coreCmd"), w = i.value.trim().toLowerCase(); if (!w || /\s/.test(w)) return;
    const hit = VERBS.filter((v) => v.startsWith(w)); if (hit.length === 1) { i.value = hit[0] + " "; i.setSelectionRange(i.value.length, i.value.length); syncSend(); }
    else if (hit.length > 1) log("sys", hit.join("  "));
  }
  function showKeyboard(onNow, why) {
    kbdShown = onNow; $("coreKeyboard").classList.toggle("hidden", !onNow); $("osKbdBtn").setAttribute("aria-pressed", String(onNow)); $("osKbdBtn").classList.toggle("on", onNow);
    // with the on-screen keyboard the system keyboard stays closed (Android), without it typing uses the system or physical keyboard
    $("coreCmd").setAttribute("inputmode", onNow && TOUCH ? "none" : "text");
    try { localStorage.setItem("clu-os-kbd", onNow ? "1" : "0"); } catch (e) { /* private mode */ }
    if (why) log("sys", why);
  }
  function syncSend() { const empty = !$("coreCmd").value.trim(); $("osSend").disabled = empty; const sk = $("osSendKey"); if (sk) sk.disabled = empty; }

  // ------------------------------------------------------------------------------------------ wiring
  function wire() {
    document.querySelectorAll("#os .tab").forEach((t) => t.addEventListener("click", () => openTab(t.dataset.tab, t)));
    document.querySelectorAll("#os .hex").forEach((h) => h.addEventListener("click", () => { Sound.play("activate", xOf(h)); openTab(h.dataset.mod, h); }));
    const input = $("coreCmd");
    input.addEventListener("keydown", (e) => {
      if (e.isTrusted && kbdShown && TOUCH && !e.ctrlKey && e.key.length === 1 && ++hwKeys >= 3) showKeyboard(false, "physical keyboard detected: on-screen keyboard hidden (the keyboard button brings it back)");
      lightKey(e.key);
      if (e.key === "Enter") { e.preventDefault(); run(input.value); }
      else if (e.key === "ArrowUp") { e.preventDefault(); recall(1); } else if (e.key === "ArrowDown") { e.preventDefault(); recall(-1); }
      else if (e.key === "Tab") { e.preventDefault(); complete(); } else if (e.key === "Escape") { if (input.value) input.value = ""; else closeOverlays(); }
      else if (e.ctrlKey && (e.key === "l" || e.key === "L")) { e.preventDefault(); shortcut("l"); }
      else if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); stepTab(e.key === "ArrowLeft" ? -1 : 1); }
    });
    input.addEventListener("input", syncSend);
    $("osSend").addEventListener("click", () => run(input.value));
    $("osKbdBtn").addEventListener("click", () => { hwKeys = 0; showKeyboard(!kbdShown); Sound.play("tick"); });
    $("osStop").addEventListener("click", () => interrupt());
    $("osMic").addEventListener("click", (e) => talk(e.currentTarget));
    $("osViews").addEventListener("click", () => { document.body.classList.toggle("core-nav"); Sound.play("activate"); });
    $("osProc").addEventListener("click", () => openTab("tools"));
    $("osDrawerL").addEventListener("click", () => $("os").classList.toggle("drawer-left"));
    $("osDrawerR").addEventListener("click", () => $("os").classList.toggle("drawer-right"));
    addEventListener("keydown", (e) => { if (visible && e.ctrlKey && (e.key === "c" || e.key === "C") && state.processing && !getSelection().toString()) interrupt(); });
    let pref = null; try { pref = localStorage.getItem("clu-os-kbd"); } catch (e) { /* private mode */ }
    showKeyboard(pref == null ? TOUCH : pref === "1"); syncSend();
    selectTab("main");
  }
  function lightKey(k) { const b = document.querySelector(`#coreKeyboard .key[data-k="${CSS.escape(k === " " ? " " : k.length === 1 ? k.toLowerCase() : ({ Backspace: "back", Enter: "enter", Escape: "esc", Tab: "tab", ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" }[k] || "-none-"))}"]`); if (b) { b.classList.add("lit"); setTimeout(() => b.classList.remove("lit"), 110); } }
  function closeOverlays() { $("os").classList.remove("drawer-left", "drawer-right"); document.body.classList.remove("core-nav"); }
  function stepTab(d) { const keys = TABS.map((t) => t[0]); const i = keys.indexOf(state.tab); openTab(keys[(i < 0 ? 0 : i + d + keys.length) % keys.length]); }

  // ------------------------------------------------------------------------------------------ workspaces
  function selectTab(k) {
    set({ tab: k });
    document.querySelectorAll("#os .tab").forEach((t) => t.setAttribute("aria-selected", String(t.dataset.tab === k)));
    document.querySelectorAll("#os .hex").forEach((h) => h.classList.toggle("on", h.dataset.mod === k));
    document.querySelectorAll("#os .ws-pane").forEach((p) => { const shown = p.dataset.ws === k; p.classList.toggle("hidden", !shown); if (shown && !reduced()) { p.classList.remove("enter"); void p.offsetWidth; p.classList.add("enter"); } });
    $("osWs").textContent = WS_TITLE[k] || k;
  }
  function openTab(k, src) {
    if (src && src.classList) { src.classList.add("press"); setTimeout(() => src.classList.remove("press"), 140); }
    if (state.tab !== k) Sound.play("tick", src ? xOf(src) : 0.5);
    selectTab(k); closeOverlays();
    const loader = { chat: wsChat, memory: wsMemory, research: wsResearch, files: wsFiles, tools: wsTools, diary: wsDiary, apps: wsApps }[k];
    if (loader) loader().catch((e) => { const p = $("ws-" + k); p.replaceChildren(el("div", "wnote", "Not available: " + e.message)); });
  }
  const sec = (pane, title, right) => { const s = el("div", "wsec"); const h = el("div", "ph", title); if (right) h.append(el("span", "r", right)); s.append(h); pane.append(s); return s; };
  const note = (t) => el("div", "wnote", t);
  const btn = (label, fn, cls) => { const b = el("button", "ibtn" + (cls ? " " + cls : ""), label); b.type = "button"; b.addEventListener("click", (e) => { b.classList.add("press"); setTimeout(() => b.classList.remove("press"), 140); fn(e); }); return b; };
  const fmtTime = (ms) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const kb = (n) => n == null ? "?" : n < 1024 ? n + " B" : n < 1048576 ? Math.round(n / 1024) + " KB" : (n / 1048576).toFixed(1) + " MB";

  async function wsChat() {
    const p = $("ws-chat"); const id = window.CluShell && CluShell.conversation && CluShell.conversation();
    p.replaceChildren(note("Loading the conversation…"));
    const top = el("div", "wrow"); top.append(btn("New conversation", () => { const nb = $("newConversation"); if (nb) { nb.click(); setTimeout(() => wsChat(), 400); } }), btn("Open full chat view", () => show("chat")));
    if (!id) { p.replaceChildren(top, note("No conversation open yet. Ask something below.")); return; }
    const msgs = await api(`/v1/conversations/${encodeURIComponent(id)}/messages`);
    p.replaceChildren(top);
    if (!msgs.length) p.append(note("This conversation is empty."));
    msgs.slice(-60).forEach((m) => {
      const d = el("div", "chat-msg " + m.role); d.append(el("div", "who", m.role === "user" ? "You · " + fmtTime(m.createdAt) : "CLU · " + fmtTime(m.createdAt)));
      const body = el("div", "body");
      String(m.content || "").split(/```/).forEach((part, i) => { if (i % 2) { const pre = el("pre"); pre.textContent = part.replace(/^[a-z]*\n/, ""); body.append(pre); } else body.append(document.createTextNode(part)); });
      d.append(body); if (m.error) d.append(el("div", "wnote", "Problem: " + m.error));
      if (m.sources && m.sources.length) d.append(el("div", "wnote", "Sources: " + m.sources.map((s) => s.title || s.url).join(" · ")));
      p.append(d);
    });
    p.scrollTop = p.scrollHeight;
  }
  async function wsMemory() {
    const p = $("ws-memory"); p.replaceChildren();
    const s = sec(p, "Search memory"); const row = el("div", "wrow"); const f = el("input", "wfield"); f.placeholder = "words to look for"; f.setAttribute("aria-label", "Search memory");
    const out = el("div"); row.append(f, btn("Search", () => go())); s.append(row, out);
    async function go() {
      const q = f.value.trim(); if (!q) return; out.replaceChildren(note("Searching…"));
      const r = await api("/v1/memory/search?" + new URLSearchParams({ q, docs: "0", limit: "12" })).catch((e) => ({ error: e.message }));
      const hits = Array.isArray(r) ? r : (r.results || r.hits || []); out.replaceChildren();
      if (r.error) out.append(note("Search failed: " + r.error)); else if (!hits.length) out.append(note("Nothing in memory matches."));
      hits.forEach((h) => { const m = h.memory || h; const it = el("div", "witem"); it.append(el("span", null, m.title || (m.content || "").slice(0, 80)), el("span", "lbl", (m.category || m.kind || "").toString().toLowerCase())); if (m.content && m.title) it.append(el("span", "s", m.content.slice(0, 200))); out.append(it); });
    }
    f.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
    const ov = await api("/v1/memory/overview").catch(() => null);
    const o = sec(p, "What CLU remembers");
    if (ov && ov.kinds) { const g = el("div", "wgrid"); Object.entries(ov.kinds).forEach(([k, v]) => { const c = el("div", "wcard"); c.append(el("h4", null, k.replace(/_/g, " ")), el("div", "v", String(v.count ?? 0))); g.append(c); }); o.append(g);
      o.append(note(`Merge suggestions waiting: ${ov.consolidation ?? 0} · questions about your preferences: ${ov.learning ?? 0} · working notes: ${ov.working ?? 0}`)); }
    else o.append(note("The memory overview isn't available here."));
    const a = el("div", "wrow"); a.append(btn("Memory manager", () => show("memory")), btn("People", () => show("people")), btn("Suggestions", () => show("suggestions"))); o.append(a);
    // Long-term memories: edit or delete one at a time.
    const lm = sec(p, "Long-term memories", "…"); const lmList = el("div"); lm.append(lmList);
    async function memList() {
      const list = await api("/v1/memories").catch(() => null); lmList.replaceChildren();
      if (!Array.isArray(list)) { lmList.append(note("Not available here.")); return; }
      lm.querySelector(".r").textContent = String(list.length);
      if (!list.length) lmList.append(note("No long-term memories yet."));
      list.slice(0, 40).forEach((m) => {
        const it = el("div", "witem"); const t = el("span", null, m.title || (m.content || "").slice(0, 80)); const b = el("span", "wrow");
        b.append(btn("Edit", () => {
          const f = el("input", "wfield"); f.value = m.content || m.title || ""; f.setAttribute("aria-label", "Edit memory");
          const save = btn("Save", async () => { try { await api(`/v1/memories/${m.id}`, { method: "PUT", json: { content: f.value, title: f.value.slice(0, 60) } }); log("ok", "memory updated"); memList(); } catch (e) { log("err", "memory: " + e.message); } });
          it.replaceChildren(f, save); f.focus();
        }), btn("Delete", async () => { try { await api(`/v1/memories/${m.id}`, { method: "DELETE" }); log("ok", "memory deleted"); memList(); } catch (e) { log("err", "memory: " + e.message); } }));
        it.append(t, b); if (m.category) it.append(el("span", "s", String(m.category).toLowerCase().replace(/_/g, " "))); lmList.append(it);
      });
    }
    memList();
    // Conversation history: separate from long-term memory. Clearing it keeps every memory.
    const cs = sec(p, "Conversation history", "…"); const csList = el("div");
    let armed = false; const clear = btn("Clear conversation history", async () => {
      if (!armed) { armed = true; clear.textContent = "Tap again to delete all conversations (memories are kept)"; setTimeout(() => { armed = false; clear.textContent = "Clear conversation history"; }, 5000); return; }
      try { const r = await api("/v1/conversations/clear", { method: "POST", json: { confirm: true } }); log("ok", `${r.deleted} conversations deleted; ${r.memoriesKept} long-term memories kept`); armed = false; clear.textContent = "Clear conversation history"; convList(); }
      catch (e) { log("err", "clear: " + e.message); }
    });
    const cr = el("div", "wrow"); cr.append(clear); cs.append(cr, csList);
    async function convList() {
      const list = await api("/v1/conversations").catch(() => null); csList.replaceChildren();
      if (!Array.isArray(list)) { csList.append(note("Not available here.")); return; }
      cs.querySelector(".r").textContent = String(list.length);
      if (!list.length) csList.append(note("No stored conversations."));
      list.slice(0, 50).forEach((c) => {
        const it = el("div", "witem"); const b = el("span", "wrow");
        b.append(btn("Delete", async () => { try { await api(`/v1/conversations/${c.id}`, { method: "DELETE" }); log("ok", `conversation deleted: ${c.title}`); convList(); } catch (e) { log("err", "delete: " + e.message); } }));
        it.append(el("span", null, c.title || "Untitled"), b, el("span", "s", "last used " + new Date(c.updatedAt).toLocaleString())); csList.append(it);
      });
    }
    convList();
  }
  async function wsResearch() {
    const p = $("ws-research"); p.replaceChildren();
    const s = sec(p, "Web research", state.research == null ? "n/a" : state.research ? "on" : "off");
    s.append(note("When on, CLU may search the web for current or unfamiliar topics and shows its sources. Questions about you are never sent to the web."));
    const r = el("div", "wrow"); r.append(btn(state.research ? "Turn web research off" : "Turn web research on", async () => {
      try { await api("/v1/settings", { method: "PUT", json: { key: "net.web", value: !state.research } }); set({ research: !state.research }); log("ok", "web research " + (state.research ? "on" : "off")); wsResearch(); }
      catch (e) { log("err", "research setting: " + e.message); Sound.play("error"); }
    }));
    const q = el("input", "wfield"); q.placeholder = "research a topic"; q.setAttribute("aria-label", "Research a topic");
    r.append(q, btn("Research", () => { if (q.value.trim()) { run("research " + q.value.trim()); } })); s.append(r);
    q.addEventListener("keydown", (e) => { if (e.key === "Enter" && q.value.trim()) run("research " + q.value.trim()); });
    const l = sec(p, "Last answer", state.sources.length ? state.sources.length + " sources" : "");
    l.append(el("div", state.answer ? "chat-msg" : "wnote", state.answer || "Nothing answered in this session yet."));
    state.sources.forEach((x) => { const it = el("div", "witem"); const a = el("a", null, x.title || x.url); a.href = x.url; a.target = "_blank"; a.rel = "noopener noreferrer"; it.append(a); l.append(it); });
    const sugg = await api("/v1/suggestions").catch(() => null);
    const g = sec(p, "Suggestions waiting for you", Array.isArray(sugg) ? String(sugg.length) : "n/a");
    if (!Array.isArray(sugg)) g.append(note("Not available right now.")); else if (!sugg.length) g.append(note("None waiting."));
    else sugg.slice(0, 12).forEach((x) => {
      const it = el("div", "witem"); const b = el("span", "wrow"); it.append(el("span", null, x.text), b); g.append(it);
      const act = async (verb) => { try { await api(`/v1/suggestions/${x.id}/${verb}`, { method: "POST", json: {} }); it.remove(); log("ok", `suggestion ${verb === "approve" ? "kept" : "dropped"}: ${x.text.slice(0, 60)}`); refresh(); } catch (e) { log("err", "suggestion: " + e.message); } };
      b.append(btn("Keep", () => act("approve")), btn("Drop", () => act("reject")));
    });
  }
  let docs = [];
  async function wsFiles() {
    const p = $("ws-files"); p.replaceChildren();
    const s = sec(p, "Documents in CLU's archive"); const row = el("div", "wrow");
    const pick = el("input"); pick.type = "file"; pick.className = "hidden"; pick.setAttribute("aria-label", "Choose a file to add");
    const f = el("input", "wfield"); f.placeholder = "search inside the documents"; f.setAttribute("aria-label", "Search documents");
    row.append(btn("Add a file", () => pick.click()), f, btn("Search", () => find())); s.append(row, pick);
    const out = el("div"); s.append(out);
    pick.addEventListener("change", async () => {
      const file = pick.files && pick.files[0]; if (!file) return; log("tool", `adding ${file.name} (${kb(file.size)})`);
      try {
        const r = await fetch("/v1/documents", { method: "POST", body: file, headers: { Authorization: "Bearer " + sessionStorage.getItem("clu-token"), "X-File-Name": encodeURIComponent(file.name) } });
        const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "HTTP " + r.status);
        log("ok", `added ${file.name}`); Sound.play("success"); wsFiles();
      } catch (e) { log("err", `${file.name}: ${e.message}`); Sound.play("error"); }
    });
    async function find() {
      const q = f.value.trim(); if (!q) return; out.replaceChildren(note("Searching…"));
      const r = await api("/v1/documents/search?" + new URLSearchParams({ q })).catch((e) => ({ error: e.message }));
      const hits = Array.isArray(r) ? r : (r.results || []); out.replaceChildren();
      if (r.error) out.append(note("Search failed: " + r.error)); else if (!hits.length) out.append(note("No passage matches."));
      hits.slice(0, 10).forEach((h) => { const it = el("div", "witem"); it.append(el("span", null, h.document || h.name || h.title || "document"), el("span", "s", (h.text || h.passage || "").slice(0, 240))); out.append(it); });
    }
    f.addEventListener("keydown", (e) => { if (e.key === "Enter") find(); });
    const list = el("div"); s.append(list);
    try { docs = await api("/v1/documents"); } catch (e) { list.append(note("Documents: " + e.message)); return; }
    if (!docs.length) list.append(note("No documents yet. Add one, or ask CLU to write one."));
    docs.slice(0, 80).forEach((d) => { const it = el("div", "witem"); it.append(el("span", null, d.name), el("span", "lbl", `${kb(d.sizeBytes)} · ${d.textStatus || ""}`)); list.append(it); });
    const a = el("div", "wrow"); a.append(btn("Open documents view", () => show("documents"))); p.append(a);
  }
  async function wsDiary() {
    const p = $("ws-diary"); p.replaceChildren(note("Loading…"));
    const t = await api("/v1/timeline"); const items = Array.isArray(t) ? t : (t.items || t.memories || []);
    p.replaceChildren(); const s = sec(p, "Dated memories, newest first", String(items.length));
    if (!items.length) s.append(note("Nothing dated yet. Tell CLU about things that happened, with when they happened."));
    items.slice().reverse().slice(0, 80).forEach((m) => { const it = el("div", "witem"); it.append(el("span", null, m.title || (m.content || "").slice(0, 90)), el("span", "lbl", (m.when && (m.when.text || m.when.label)) || m.date || "")); if (m.content && m.title) it.append(el("span", "s", m.content.slice(0, 200))); s.append(it); });
    const a = el("div", "wrow"); a.append(btn("Open timeline", () => show("timeline"))); p.append(a);
  }
  async function wsApps() {
    const p = $("ws-apps"); p.replaceChildren();
    const plat = state.platform || {};
    if (Array.isArray(plat.deviceTools) && plat.deviceTools.length) {
      const s = sec(p, "On this device", String(plat.deviceTools.length));
      s.append(note("Things CLU can do on this device when you ask. Tap one to start the request; finish it in your own words."));
      const EX = { "alarm.set": "set an alarm for ", "timer.set": "start a timer for ", "device.flashlight": "turn the flashlight ", "device.volume": "set the volume to ", "device.brightness": "set the brightness to ",
        "device.settings": "open the settings for ", "device.status": "how is the battery", "media.control": "pause the music", "app.open": "open the app ", "maps.open": "show on the map ", "web.open": "open the website ",
        "browser.open": "open the browser at ", "browser.search": "search the web for ", "phone.dial": "call ", "notifications.read": "read my notifications", "notifications.missed": "what did I miss" };
      const g = el("div", "wgrid"); plat.deviceTools.forEach((t) => { const c = el("div", "wcard"); c.append(el("h4", null, t.replace(".", " · ")), btn("Use", () => { const i = $("coreCmd"); i.value = EX[t] || t + " "; i.focus(); syncSend(); })); g.append(c); }); s.append(g);
    }
    const caps = await api("/v1/capabilities").catch(() => null);
    const c = sec(p, "Experiences you built with CLU", Array.isArray(caps) ? String(caps.length) : "n/a");
    if (!Array.isArray(caps)) c.append(note("Not available here."));
    else if (!caps.length) c.append(note(ANDROID ? "Experiences live on your PC." : "None yet. Ask CLU to build one (Capabilities view)."));
    else caps.slice(0, 30).forEach((x) => { const it = el("div", "witem"); it.append(el("span", null, x.name || x.title || x.id), el("span", "lbl", x.status || "")); c.append(it); });
    if (!ANDROID) { const a = el("div", "wrow"); a.append(btn("Capabilities view", () => show("capabilities")), btn("Agents", () => show("agents"))); p.append(a); }
  }
  async function wsTools() {
    const p = $("ws-tools"); p.replaceChildren(); const g = el("div", "wgrid"); p.append(g);
    const card = (title) => { const c = el("div", "wcard"); c.append(el("h4", null, title)); g.append(c); return c; };
    const row = (c, label, ctl, val) => { const r = el("div", "row"); r.append(el("span", "lbl", label), ctl); if (val) r.append(val); c.append(r); return r; };
    // voice output: real settings of whichever host speaks
    const v = card("Voice output"); const vs = await voiceSettings();
    if (!vs) v.append(note("Voice settings are not available here."));
    else {
      const mk = (key, min, max, step, cur, fmt) => { const r = el("input"); r.type = "range"; r.min = min; r.max = max; r.step = step; r.value = cur; r.setAttribute("aria-label", key); const o = el("span", "v", fmt(cur));
        r.addEventListener("input", () => { o.textContent = fmt(+r.value); }); r.addEventListener("change", async () => { try { await saveVoice({ [key]: +r.value }); log("ok", `voice ${key} ${fmt(+r.value)}`); } catch (e) { log("err", `voice ${key}: ${e.message}`); } }); return [r, o]; };
      const [vol, vo] = mk("volume", vs.limits.volume[0], vs.limits.volume[1], 0.05, vs.volume, (x) => Math.round(x * 100) + "%"); row(v, "Volume", vol, vo);
      const [sp, so] = mk("speed", vs.limits.speed[0], vs.limits.speed[1], 0.05, vs.speed, (x) => x.toFixed(2) + "×"); row(v, "Rate", sp, so);
      v.append(note("Spoken language: " + (vs.language || "n/a").toUpperCase() + " (the LANG key changes it)."));
    }
    // interface sounds (this window)
    const s = card("Interface sound");
    const vol = el("input"); vol.type = "range"; vol.min = 0; vol.max = 100; vol.value = Math.round(Sound.prefs.volume * 100); vol.setAttribute("aria-label", "Interface volume");
    vol.addEventListener("input", () => Sound.set("volume", vol.value / 100)); row(s, "Volume", vol);
    [["ui", "Interface sounds"], ["ambient", "Processing hum"], ["voice", "Voice cues"], ["mute", "Mute all"]].forEach(([k, t]) => {
      const c = el("input"); c.type = "checkbox"; c.checked = !!Sound.prefs[k]; c.setAttribute("aria-label", t); 
      c.addEventListener("change", () => { Sound.set(k, c.checked); Sound.play("click"); }); row(s, t, c);
    });
    // processing and privacy: where answers come from, what leaves the device
    const pr = card("Processing & privacy"); const st = state.status || {}, m = st.model || {};
    pr.append(note(procText(true)), note(`Model: ${m.name || "none"} · ${String(m.status || "unknown").toLowerCase()}${m.backend ? " · " + m.backend : ""}`),
      note(`Web research: ${state.research == null ? "n/a" : state.research ? "on (searches are sent to the search service)" : "off (nothing is looked up online)"}`));
    const pa = el("div", "wrow"); if (!ANDROID) pa.append(btn("Permissions", () => show("agents"))); pa.append(btn("All settings", () => show("settings"))); pr.append(pa);
    // views and commands
    const w = card("Views"); const wr = el("div", "wrow");
    (ANDROID ? [["chat", "Chat"], ["memory", "Memory"], ["people", "People"], ["timeline", "Timeline"], ["documents", "Documents"], ["settings", "Settings"]]
      : [["models", "Models"], ["agents", "Agents"], ["capabilities", "Capabilities"], ["status", "Status"], ["settings", "Settings"], ["hands", "Hands"]]).forEach(([k, t]) => wr.append(btn(t, () => show(k))));
    w.append(wr);
    // conversation checks: the 15-case diagnostic suite, run with the loaded model (ConversationDiagnostics)
    const dg = card("Conversation checks"); dg.classList.add("wide");
    dg.append(note("Runs 26 checks (knowledge, follow-ups, search, arithmetic, logic, coding, planning, formatting, memory, context, failures, self-assessment) through CLU with the loaded model, and grades what the answers say. Takes several minutes on a laptop; its test conversations are deleted afterwards."));
    const dgOut = el("div", "cmdlist"); const dgRow = el("div", "wrow"); let dgMd = "";
    const dgShow = (r) => {
      if (!r) return; if (r.error) { dgOut.textContent = "The checks failed: " + r.error; return; }
      dgOut.textContent = `Model ${r.model} · context requested ${r.contextRequested} / effective ${r.contextEffective} · passed ${r.passed} of ${r.total}\n` +
        (r.results || []).map((x) => `${x.id}. ${x.pass ? "PASS" : "FAIL"} ${x.name} — ${(x.turns || []).map((t) => (t.ms / 1000).toFixed(1) + " s, " + t.modelCalls + " model call(s), " + t.newTokens + " new tokens").join(" + ")}${x.cause ? " — " + x.cause : ""}${x.note ? " (" + x.note + ")" : ""}`).join("\n");
    };
    const dgPoll = async () => { try { const g = await api("/v1/diagnostics/conversation");
      if (g.running) { dgOut.textContent = "Running: " + g.progress; setTimeout(dgPoll, 3000); } else if (g.report) { dgMd = g.markdown || ""; dgShow(g.report); } } catch (e) { dgOut.textContent = "Checks: " + e.message; } };
    dgRow.append(btn("Run checks", async () => { try { await api("/v1/diagnostics/conversation", { method: "POST", json: {} }); log("ok", "conversation checks started"); dgPoll(); } catch (e) { log("err", "checks: " + e.message); } }),
      btn("Copy report", async () => { if (!dgMd) { log("err", "no report yet"); return; } try { await navigator.clipboard.writeText(dgMd); log("ok", "report copied (Markdown)"); } catch (e) { dgOut.textContent = dgMd; } }));
    dg.append(dgRow, dgOut); dgPoll();
    const h = card("Terminal commands"); h.classList.add("wide"); h.append(el("div", "cmdlist", HELP.concat(["", "keyboard: ctrl+c interrupt · ctrl+l clear · alt+←/→ switch workspace · tab completes a command · ↑/↓ history"]).join("\n")));
  }
  async function voiceSettings() {
    if (!ANDROID) { const v = await api("/v1/voice/settings").catch(() => null); if (v) return { volume: v.volume, speed: v.speed, language: v.language, limits: { volume: [0.2, 1.5], speed: [0.7, 1.4] }, pc: true, whisper: v.whisperInstalled }; }
    const s = await api("/v1/settings").catch(() => null); if (!s || !s.settings) return null;
    const g = (k) => { const x = s.settings.find((y) => y.key === k); return x ? x.value : null; };
    if (g("voice.volume") == null) return null;
    return { volume: +g("voice.volume"), speed: +g("voice.speed"), language: g("voice.sttLanguage"), limits: { volume: [0, 1], speed: [0.5, 2] }, pc: false };
  }
  async function saveVoice(patch) {
    if (!ANDROID && (await api("/v1/voice/settings").catch(() => null))) return api("/v1/voice/settings", { method: "PUT", json: patch });
    for (const [k, val] of Object.entries(patch)) await api("/v1/settings", { method: "PUT", json: { key: { volume: "voice.volume", speed: "voice.speed", language: "voice.sttLanguage" }[k] || k, value: val } });
  }
  async function cycleLanguage() {
    const vs = await voiceSettings(); if (!vs) { log("warn", "speech language: voice settings are not available here"); return; }
    const order = vs.pc ? (vs.whisper ? ["en", "auto", "hi"] : ["en"]) : ["auto", "en", "hi", "mixed"];
    if (order.length < 2) { log("sys", "speech language: English only (install the optional Whisper model for Hindi and automatic detection)"); return; }
    const next = order[(order.indexOf(vs.language) + 1) % order.length];
    try { await saveVoice({ language: next }); setLang(next); log("ok", "spoken language: " + next.toUpperCase()); } catch (e) { log("err", "speech language: " + e.message); }
  }
  function setLang(code) { const t = (code || "").toUpperCase().replace("MIXED", "MIX"); const k = $("osLangKey"); if (k) k.firstChild.nodeValue = t ? "Lang " + t : "Lang"; $("osVoiceLang").textContent = t ? "speech " + t : ""; }

  // ------------------------------------------------------------------------------------------ commands
  const history = (() => { try { return JSON.parse(localStorage.getItem("clu-core-history") || "[]"); } catch (e) { return []; } })(); let hIdx = -1;
  function recall(dir) { const input = $("coreCmd"); if (!history.length) return; hIdx = clamp(hIdx + dir, -1, history.length - 1); input.value = hIdx < 0 ? "" : history[history.length - 1 - hIdx]; input.setSelectionRange(input.value.length, input.value.length); syncSend(); }
  const HELP = [
    "<question>          ask CLU (same conversation as Chat)", "research <topic>    look a topic up on the web, with sources", "stop                interrupt CLU (also ctrl+c)",
    "status              model, host and memory figures", "memory <words>      search CLU's memory", "docs                the archive's documents", "open <view>         chat, memory, people, timeline, documents, settings…",
    "history             commands you typed", "clear               clear the terminal (also ctrl+l)", "sound on|off|mute|volume N   interface sounds", "help                this list",
  ];
  const VERBS = ["help", "ask", "research", "stop", "status", "memory", "docs", "open", "history", "clear", "sound"];
  function execInd(cls) { const i = $("coreExec"); if (i) i.className = "exec" + (cls ? " " + cls : ""); }
  async function run(raw) {
    const input = $("coreCmd"); const cmd = (raw || "").trim(); if (!cmd) return;
    input.value = ""; hIdx = -1; syncSend(); history.push(cmd); if (history.length > 50) history.shift(); try { localStorage.setItem("clu-core-history", JSON.stringify(history)); } catch (e) { /* private mode */ }
    const [verb, ...rest] = cmd.split(/\s+/); const arg = rest.join(" "); const v = verb.toLowerCase();
    const question = !["help", "clear", "history", "stop", "status", "memory", "docs", "open", "sound"].includes(v) || (v === "memory" && !arg);
    if (!question) { log("you", cmd); Sound.play("confirm", 0.5); }
    if (state.tab !== "main" && state.tab !== "chat") selectTab("main");
    execInd("run");
    try {
      if (v === "help") HELP.forEach((h) => log("sys", h));
      else if (v === "clear") logEl.replaceChildren();
      else if (v === "history") history.slice(-15).forEach((h, i) => log("sys", `${i + 1}  ${h}`));
      else if (v === "stop") await interrupt();
      else if (v === "status") { const s = await api("/v1/status"); const m = s.model || {}; log("sys", `model: ${m.name || "none"} · ${String(m.status || "?").toLowerCase()}${m.backend ? " · " + m.backend : ""}`); log("sys", `host: ${s.host === "device" ? "this device" : "PC"} · version ${s.version} · conversations ${s.conversations} · suggestions ${s.pendingSuggestions}`); const d = state.device || {}; if (d.memory) log("sys", `memory: ${(d.memory.availableMB / 1024).toFixed(1)} GB free of ${(d.memory.totalMB / 1024).toFixed(1)} GB`); else log("sys", "memory figures: n/a on this host"); }
      else if (v === "memory") { const r = await api("/v1/memory/search?" + new URLSearchParams({ q: arg, docs: "0", limit: "8" })); const hits = r.results || r.hits || r; (Array.isArray(hits) ? hits : []).slice(0, 8).forEach((h) => { const m = h.memory || h; log("sys", `· ${m.title || m.content || ""}`); }); if (!Array.isArray(hits) || !hits.length) log("sys", "no matches"); }
      else if (v === "docs") { docs = await api("/v1/documents"); docs.slice(0, 20).forEach((d) => log("sys", `· ${d.name} (${kb(d.sizeBytes)}, ${d.textStatus})`)); if (!docs.length) log("sys", "no documents"); }
      else if (v === "open") { const views = ["chat", "memory", "people", "timeline", "documents", "suggestions", "status", "settings", "models", "agents", "capabilities"]; if (!views.includes(arg)) throw new Error("open one of: " + views.join(", ")); show(arg); }
      else if (v === "sound") {
        const [a, b] = rest;
        if (a === "on" || a === "off") Sound.set("ui", a === "on"); else if (a === "mute") Sound.set("mute", !Sound.prefs.mute);
        else if (a === "volume" && !isNaN(+b)) Sound.set("volume", clamp(+b / 100, 0, 1)); else throw new Error("sound on|off|mute|volume N");
        log("ok", `sound: interface ${Sound.prefs.ui ? "on" : "off"}, volume ${Math.round(Sound.prefs.volume * 100)}${Sound.prefs.mute ? ", muted" : ""}`);
      } else { // a question for CLU: the same conversation, model and history as the Chat view ("research …" asks for sources)
        const q = v === "ask" ? arg : cmd; if (!q) throw new Error("ask <question>");
        if (!window.CluShell) throw new Error("the conversation is not ready");
        if (CluShell.busy()) throw new Error("CLU is still answering: interrupt first, or wait");
        CluShell.send(q); execInd(""); return;
      }
      execInd("");
    } catch (e) { execInd("fail"); log("err", e.message); Sound.play("error", 0.5); setTimeout(() => execInd(""), 1500); }
  }
  async function interrupt() {
    try { await api("/v1/stop", { method: "POST", json: {} }); if (state.voice) { const vs = $("voiceStop"); if (vs && !vs.disabled) vs.click(); } log("warn", "interrupt requested"); Sound.play("confirm"); }
    catch (e) { log("err", "interrupt: " + e.message); Sound.play("error"); }
  }
  function talk(b) {
    const vb = $("voiceBtn"); if (!vb || vb.disabled) { log("warn", "voice is not available here"); return; }
    vb.click(); Sound.play("listen", xOf(b)); log("ok", "voice: " + (state.voice ? "ending" : "starting"));
  }

  // ------------------------------------------------------------------------------------------ live data
  let statusAt = 0, agendaAt = 0;
  async function refresh() {
    if (!api) return;
    const devicePath = "/v1/shell/device";
    const [st, inf, dev, sugg, settings] = await Promise.all([api("/v1/status").catch(() => null), api("/v1/inference/status").catch(() => null),
      api(devicePath).catch(() => null), api("/v1/suggestions").catch(() => null), state.research == null ? api("/v1/settings").catch(() => null) : Promise.resolve(null)]);
    if (st) { statusAt = now(); set({ status: st }); }
    api("/v1/memory/status").then((m) => { const e = $("osMem"); if (e) e.textContent = m.enabled === false ? "off" : `${m.memories} kept · ${m.conversations} chats`; e.title = `${m.messages} messages stored`; }).catch(() => {});
    set({ inference: inf, device: dev });
    if (Array.isArray(sugg)) set({ suggestions: sugg.length });
    if (settings && settings.settings) { const s = settings.settings.find((x) => x.key === "net.web"); if (s) set({ research: s.value === true || s.value === "true" }); }
    renderSystem(); renderDevices(); renderActivity(); renderCoreInfo();
    if (now() - agendaAt > 60000 || !agendaAt) { agendaAt = now(); loadAgenda(); }
  }
  async function loadAgenda() {
    const a = await api("/v1/agenda").catch(() => null); const ol = $("osAgenda"); ol.replaceChildren();
    if (!a) { ol.append(el("li", "none", "Your agenda isn't available here.")); $("osAgendaFoot").textContent = ""; return; }
    $("osAgendaDay").textContent = new Date().toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
    if (!a.items.length) ol.append(el("li", "none", "Nothing scheduled for today or tomorrow."));
    a.items.forEach((i) => { const li = el("li", i.day); li.append(el("span", "h", i.day === "today" ? fmtTime(i.dueAt) : "TMRW"), el("span", null, i.title)); ol.append(li); });
    $("osAgendaFoot").textContent = [a.overdue ? `${a.overdue} overdue` : "", a.undated ? `${a.undated} open without a date` : ""].filter(Boolean).join(" · ");
  }
  const gb = (mb) => (mb / 1024).toFixed(mb >= 10240 ? 0 : 1);
  function renderSystem() {
    const d = state.device, box = $("osSys"); if (!box) return; box.replaceChildren();
    if (!d) { box.append(el("div", "sysnote", "Device figures are not available from this host.")); return; }
    $("osDevName").textContent = (d.device || "").slice(0, 22);
    const row = (label, value, frac, low) => { const r = el("div", "mrow"); const t = el("div", "top"); t.append(el("span", "lbl", label), el("span", "v", value)); r.append(t);
      if (frac != null) { const m = el("div", "meter" + (low ? " low" : "")); const i = el("i"); i.style.width = (clamp(frac, 0, 1) * 100).toFixed(1) + "%"; m.append(i); r.append(m); } box.append(r); };
    let n = 0;
    if (d.memory) { const used = d.memory.totalMB - d.memory.availableMB; row("Memory", `${gb(used)} / ${gb(d.memory.totalMB)} GB`, used / d.memory.totalMB, d.memory.low || d.memory.availableMB < 600); n++; }
    if (d.clu && d.clu.processMB != null) { row("CLU uses", d.clu.budgetMB ? `${d.clu.processMB} / ${d.clu.budgetMB} MB` : `${d.clu.processMB} MB`, d.clu.budgetMB ? d.clu.processMB / d.clu.budgetMB : null); n++; }
    if (d.storage) { const used = d.storage.totalMB - d.storage.freeMB; row("Storage", `${gb(d.storage.freeMB)} GB free`, used / d.storage.totalMB, d.storage.freeMB < 2048); n++; }
    if (d.battery) { row("Battery", `${d.battery.percent}%${d.battery.charging ? " · charging" : ""}`, d.battery.percent / 100, d.battery.percent <= 15 && !d.battery.charging); n++; }
    if (d.thermal) { row("Thermal", d.thermal, null); n++; }
    if (!n) box.append(el("div", "sysnote", "This host reports no memory, storage or battery figures."));
  }
  function procText(long) {
    const st = state.status || {}, link = (state.device && state.device.link) || st.link || (st.host === "device" ? "device" : "pc");
    if (ANDROID) return link === "pc" ? (long ? "Answers come from your PC over your local network; nothing goes to a cloud AI." : "Via your PC")
      : link === "offline" ? (long ? "Your PC can't be reached: this device answers on its own." : "PC offline · on device") : (long ? "Answers are computed on this device; nothing goes to a cloud AI." : "On this device");
    return long ? "Answers are computed on this PC; nothing goes to a cloud AI." : "On this PC";
  }
  function renderDevices() {
    const box = $("osDevices"), d = state.device; if (!box) return; box.replaceChildren();
    const self = el("button", "chip on self"); self.type = "button"; self.append(el("span", "dot"), el("span", null, "This " + (ANDROID ? ((state.platform && state.platform.tablet) || (d && d.tablet) ? "tablet" : "phone") : "PC")));
    self.addEventListener("click", () => log("sys", `this device: ${(d && d.device) || "?"}${d && d.processors ? " · " + d.processors + " processors" : ""}`)); box.append(self);
    ((d && d.peers) || []).forEach((p) => {
      const seen = p.lastSeen ? Date.now() - p.lastSeen : null, linked = ANDROID && p.role === "pc" && d.link === "pc", recent = seen != null && seen < 5 * 60000;
      const c = el("button", "chip " + (linked || recent ? "on" : "off")); c.type = "button";
      c.append(el("span", "dot"), el("span", null, (p.name || p.role || "device").slice(0, 16)), el("span", "k", linked ? "linked" : seen == null ? "paired" : ago(seen)));
      c.addEventListener("click", () => log("sys", `${p.name || "device"} (${p.role || "?"}): ${linked ? "answering for this device" : seen == null ? "paired, not seen yet" : "last seen " + ago(seen) + " ago"}${p.lastSync ? " · last sync " + ago(Date.now() - p.lastSync) + " ago" : ""}`));
      box.append(c);
    });
    $("osProcTx").textContent = procText(false);
  }
  const ago = (ms) => ms < 60000 ? "now" : ms < 3600000 ? Math.round(ms / 60000) + "m" : ms < 86400000 ? Math.round(ms / 3600000) + "h" : Math.round(ms / 86400000) + "d";
  const qtext = (r, q) => !r && !q ? "idle" : `${r} running${q ? " · " + q + " queued" : ""}`;
  function renderActivity() {
    const inf = state.inference, st = state.status || {};
    let infer = "n/a";
    if (inf && (inf.running !== undefined || inf.queued !== undefined)) infer = qtext(inf.running ? 1 : 0, Array.isArray(inf.queued) ? inf.queued.length : inf.queued || 0);
    else if (st.model && st.model.running !== undefined) infer = qtext(st.model.running ? 1 : 0, st.model.queued || 0);
    $("osInfer").textContent = infer;
    $("osBg").textContent = st.activeTasks != null ? `${st.activeTasks} task${st.activeTasks === 1 ? "" : "s"}${st.pendingApprovals ? " · " + st.pendingApprovals + " to approve" : ""}` : "n/a";
    $("osSugg").textContent = String(state.suggestions ?? "n/a"); $("osWeb").textContent = state.research == null ? "n/a" : state.research ? "on" : "off";
  }
  function uptimeText() { const st = state.status; if (!st || st.uptimeMs == null) return "n/a"; const ms = st.uptimeMs + (now() - statusAt); const m = Math.floor(ms / 60000); return m < 60 ? m + "m" : Math.floor(m / 60) + "h " + (m % 60) + "m"; }
  let lastNote = "";
  function renderCoreInfo() {
    const st = state.status || {}, m = st.model || {};
    $("osModel").textContent = m.name ? `${m.name} · ${String(m.status).toLowerCase().replace("_", " ")}` : m.status === "NO_MODEL" ? "none installed" : m.status ? String(m.status).toLowerCase() : "n/a";
    const ctxEl = $("osCtx"), eff = m.contextSize, req = m.requestedContext, fmtK = (n) => n >= 1000 ? (n / 1000).toFixed(n % 1000 ? 1 : 0) + "k" : String(n);
    if (ctxEl) {
      ctxEl.textContent = eff ? (req && req !== eff ? `${fmtK(eff)} of ${fmtK(req)}` : fmtK(eff)) + " tokens" : req ? `${fmtK(req)} requested` : "n/a";
      ctxEl.title = m.note || (eff && req && eff < req ? "The model's trained length limits the context." : "");
      if (m.note && m.note !== lastNote) { lastNote = m.note; log("warn", m.note); }
    }
    $("osVersion").textContent = st.version ? "v" + st.version : "…"; $("osSession").textContent = uptimeText(); $("osUptime").textContent = uptimeText();
    renderStatus();
  }
  /** One status from real state only: voice phase, the turn's stage, or the model's availability. */
  function statusOf() {
    const s = state, vs = ($("voiceState") && $("voiceState").textContent || "").toLowerCase(), m = (s.status && s.status.model) || {};
    if (s.stage === "error") return ["Problem", "problem"];
    if (s.stage === "input" || s.stage === "analysis") return [/search|look|web/i.test(s.stageNote) ? "Searching" : /run|tool|task|step|setting|remind|sav/i.test(s.stageNote) ? "Executing task" : "Processing", "busy"];
    if (s.stage === "synthesis") return ["Generating response", "busy"];
    if (s.voice && /speak/.test(s.presence + vs)) return ["Speaking", "busy"];
    if (s.voice && /listen|hear/.test(s.presence + vs)) return ["Listening", ""];
    if (s.voice) return ["Voice on", ""];
    if (m.status === "LOADING") return ["Loading model", "busy"];
    if (m.status === "NO_MODEL") return ["No model", "problem"];
    if (m.status === "ERROR") return ["Model problem", "problem"];
    return ["Ready", ""];
  }
  function renderStatus() {
    const [t, cls] = statusOf(); const s = $("osStatus"); s.className = "status " + cls; $("osStatusTx").textContent = t; $("osCoreState").textContent = t.toLowerCase();
    $("osMode").textContent = state.voice ? "voice" : "text"; $("osTask").textContent = RUNNING.has(state.stage) ? (state.stageNote || state.stage).slice(0, 40) : "none";
    const busy = RUNNING.has(state.stage); root.dataset.busy = busy || (state.voice && /speak/.test(state.presence)) ? "1" : "";
    $("osStop").disabled = !(busy || (state.voice && /speak|think/.test(state.presence)));
  }

  // ------------------------------------------------------------------------------------------ voice level and waveform (real signals only)
  let waveCanvas = null, waveCtx = null, playAnalyser = null, playStream = null;
  function playbackAnalyser() {
    const a = document.getElementById("cluVoiceAudio");
    if (!a || !a.srcObject) { playAnalyser = null; playStream = null; return null; }
    if (playStream === a.srcObject && playAnalyser) return playAnalyser;
    try { const c = new (window.AudioContext || window.webkitAudioContext)(); playAnalyser = c.createAnalyser(); playAnalyser.fftSize = 1024; c.createMediaStreamSource(a.srcObject).connect(playAnalyser); playStream = a.srcObject; } catch (e) { playAnalyser = null; }
    return playAnalyser;
  }
  const waveBuf = new Uint8Array(1024);
  function frame() {
    let level = 0;
    if (!waveCtx) { waveCanvas = $("osWave"); waveCtx = waveCanvas && waveCanvas.getContext("2d"); }
    if (waveCtx) {
      const w = waveCanvas.clientWidth, h = waveCanvas.clientHeight; if (waveCanvas.width !== w || waveCanvas.height !== h) { waveCanvas.width = w; waveCanvas.height = h; }
      const g = waveCtx; g.clearRect(0, 0, w, h); const label = $("coreWaveLabel"); const an = state.voice ? playbackAnalyser() : null;
      if (an) {
        an.getByteTimeDomainData(waveBuf); g.strokeStyle = "#3fe0ff"; g.lineWidth = 1.3; g.beginPath(); let peak = 0;
        for (let i = 0; i < waveBuf.length; i += 8) { const x = i / waveBuf.length * w, y = waveBuf[i] / 255 * h; peak = Math.max(peak, Math.abs(waveBuf[i] - 128) / 128); i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke();
        level = peak; label.textContent = "CLU voice · live";
      } else if (ANDROID && typeof window.CluNativeLevel === "number" && state.voice) {
        level = clamp(window.CluNativeLevel, 0, 1); const mic = window.CluNativeMic === true;
        g.strokeStyle = "#3fe0ff"; g.lineWidth = 1.3; g.beginPath(); for (let x = 0; x <= w; x += 3) { const y = h / 2 + Math.sin(x / 7 + now() / 90) * level * h * 0.45; x ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke();
        label.textContent = (level > 0.02 ? "voice" : mic ? "listening" : "voice on") + " · level " + Math.round(level * 100);
      } else {
        g.strokeStyle = "rgba(93,132,150,0.7)"; g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke(); label.textContent = state.voice ? "Voice on · no signal" : "No signal";
      }
    }
    drawCore(level);
  }
  function tickClock() {
    const d = new Date(); const t = $("osTime"); if (!t) return;
    t.firstChild.nodeValue = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false }); t.lastChild.textContent = ":" + String(d.getSeconds()).padStart(2, "0");
    const M = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"], W = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
    $("osDate").replaceChildren(document.createTextNode(W[d.getDay()]), el("br"), document.createTextNode(`${d.getDate()} ${M[d.getMonth()]} ${d.getFullYear()}`));
    $("osUptime").textContent = uptimeText(); $("osSession").textContent = uptimeText();
  }

  // ------------------------------------------------------------------------------------------ rendering from state
  function render(s, patch) {
    if (!built) return;
    if ("stage" in patch || "stagesDone" in patch || "stageNote" in patch) {
      root.dataset.stage = s.stage;
      document.querySelectorAll("#osStages .stage").forEach((e) => { e.classList.toggle("active", e.dataset.s === s.stage); e.classList.toggle("done", s.stagesDone.includes(e.dataset.s) && e.dataset.s !== s.stage); });
      $("osActNote").textContent = s.stage === "idle" ? "idle" : s.stage === "error" ? "problem" : s.stage === "synthesis" ? "answering" : s.stage;
      const busy = RUNNING.has(s.stage); if (busy !== s.processing) { set({ processing: busy }); Sound.ambient(busy); }
      renderStatus();
    }
    if ("voice" in patch || "presence" in patch) {
      $("osMic").classList.toggle("on", s.voice); const mk = $("osMicKey"); if (mk) mk.classList.toggle("on", s.voice);
      const vs = $("voiceState"); $("osVoiceState").textContent = s.voice ? (vs && vs.textContent ? vs.textContent : "Voice on") : "Voice off";
      const vb = $("voiceBtn"); const avail = !!(vb && !vb.disabled); $("osMic").disabled = !avail; if (mk) mk.disabled = !avail;
      renderStatus();
    }
    if ("research" in patch || "suggestions" in patch) renderActivity();
  }
  on(render);

  // ------------------------------------------------------------------------------------------ public API
  let timers = [], stageIdle = 0, raf = 0;
  function loop() { if (!visible) { raf = 0; return; } frame(); raf = requestAnimationFrame(loop); }
  window.CluCore = {
    /** Called once by shell.js after the session is established. */
    init(apiFn, showFn) {
      api = apiFn; show = showFn; root = $("view-core"); if (!root) return;
      build(); root.classList.toggle("reduced", !!reduced());
      render(state, { stage: 1, voice: 1, research: 1 });
      log("ok", `CLU online · ${ANDROID ? "Android" : "PC"} interface · type help for commands`);
      api("/v1/shell/platform").then((p) => set({ platform: p })).catch(() => set({ platform: { platform: ANDROID ? "android" : "pc" } }));
      voiceSettings().then((v) => v && setLang(v.language)).catch(() => {});
      document.addEventListener("visibilitychange", () => { if (!document.hidden && visible && !raf) raf = requestAnimationFrame(loop); });
    },
    /** The Core became the visible view (shell.js navigation): the window's rail and title bar step aside. */
    open() {
      if (!built) return; visible = true; document.body.classList.add("core-mode"); document.body.classList.remove("core-nav");
      refresh(); tickClock(); if (!raf) raf = requestAnimationFrame(loop);
      timers.forEach(clearInterval);
      timers = [setInterval(() => { if (visible && !document.hidden) refresh(); }, 5000), setInterval(() => { if (visible && !document.hidden) tickClock(); }, 1000)];
      if (state.tab === "chat") wsChat().catch(() => {});
    },
    close() { visible = false; document.body.classList.remove("core-mode", "core-nav"); timers.forEach(clearInterval); timers = []; Sound.ambient(false); },
    /** A turn's real progress, from shell.js's stream: input → analysis → synthesis → output (or error), then idle. */
    turn(stage, data) {
      clearTimeout(stageIdle);
      if (stage === "input") { endStream(); set({ stage: "input", stagesDone: [], stageAt: now(), stageNote: "", answer: "", sources: [] }); log("you", data.text || ""); Sound.play("processing", 0.45); }
      else if (stage === "analysis") { if (state.stage === "input") set({ stagesDone: ["input"] }); set({ stage: "analysis", stageNote: data.text || "Analysing" }); if (data.text) log(/search|look|run|tool|step|setting|remind|sav|open|calc/i.test(data.text) ? "tool" : "sys", data.text); }
      else if (stage === "synthesis") { if (state.stage !== "synthesis") { set({ stagesDone: ["input", "analysis"], stage: "synthesis" }); Sound.play("tick", 0.45); } set({ answer: state.answer + (data.delta || "") }); stream(data.delta || ""); }
      else if (stage === "output") {
        const ms = Math.round(now() - state.stageAt);
        set({ stagesDone: ["input", "analysis", "synthesis"], stage: "output", answer: data.text || state.answer, sources: data.sources || [], stageNote: data.error ? "finished with a problem" : data.interrupted ? "stopped" : "complete" });
        endStream(data.text || state.answer, data.sources);
        if (data.error) log("err", data.error); else if (data.interrupted) log("warn", "stopped"); else log("ok", `answer complete (${(ms / 1000).toFixed(1)} s${(data.sources || []).length ? ", " + data.sources.length + " sources" : ""})`);
        Sound.play(data.error ? "error" : "ready", 0.45);
        if (state.tab === "chat") wsChat().catch(() => {});
      }
      else if (stage === "error") { endStream(); set({ stage: "error", stageNote: data.text || "Error" }); log("err", data.text || "error"); Sound.play("error", 0.45); }
      else if (stage === "suggestion") { log("ok", "new suggestion: " + (data.text || "").slice(0, 80)); set({ suggestions: (state.suggestions || 0) + 1 }); }
      else if (stage === "action") log("tool", "capability action: " + (data.type || data.kind || "update"));
      if (stage === "idle" || stage === "output" || stage === "error") stageIdle = setTimeout(() => set({ stage: "idle", stagesDone: state.stage === "error" ? [] : ["input", "analysis", "synthesis", "output"] }), stage === "idle" ? 1400 : 2600);
    },
    /** CLU's presence (voice states included), from shell.js. */
    presence(st) {
      const voice = !!(window.CluVoice && CluVoice.active && CluVoice.active());
      if (voice !== state.voice) { Sound.play(voice ? "listen" : "dissolve", 0.8); log("sys", voice ? "voice session on" : "voice session off"); }
      set({ voice, presence: st || "idle" });
    },
    log, sound: Sound, state: () => Object.assign({}, state),
  };
})();
