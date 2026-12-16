/*
 * CLU console, ported from the original CLU's core.js (docs/CORE_UI.md): the System column (clock, measured system
 * figures, the current request's stages, today), the Terminal (workspaces, status, Interrupt, a command line and an
 * on-screen keyboard) and the CLU core (rings that turn only while CLU works, segments for the request's real stages,
 * mode, model and session, voice state, modules). Every figure comes from CLU (served by the sidecar on 127.0.0.1);
 * one that isn't known is left out, never invented. Requests go through CLU's normal queue, as if typed in its ask bar.
 */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  let token = null, ws = "main", busy = false, stage = null, streaming = null, status = null;
  const log = []; const history = []; let hist = -1;
  const state = { events: [], statuses: [] };
  window.__cluConsole = { state: () => ({ ws, busy, stage, status: $("status").textContent, events: state.events.slice(-50), statuses: state.statuses.slice(-30), log: log.map((l) => [l.kind, l.text]) }) };

  // ---------------------------------------------------------------- session and API (CLU's own, same origin)
  async function session() {
    const m = /[#&]code=([A-Za-z0-9_-]+)/.exec(location.hash);
    if (m) { window.history.replaceState(null, "", location.pathname);
      const r = await fetch("/v1/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: m[1] }) }).catch(() => null);
      if (r && r.ok) { const t = (await r.json()).token; try { sessionStorage.setItem("clu-token", t); } catch (e) {} return t; } }
    try { return sessionStorage.getItem("clu-token"); } catch (e) { return null; }
  }
  async function api(path, opts) {
    opts = opts || {};
    const r = await fetch(path, { method: opts.method || "GET", headers: Object.assign({ Authorization: "Bearer " + token }, opts.json ? { "Content-Type": "application/json" } : {}), body: opts.json ? JSON.stringify(opts.json) : undefined });
    const d = (r.headers.get("Content-Type") || "").includes("json") ? await r.json() : null;
    if (!r.ok) throw new Error((d && d.error) || "HTTP " + r.status);
    return d;
  }

  // ---------------------------------------------------------------- status, stages, core
  const STAGES = ["input", "analysis", "answer", "output"];
  function setStatus(text, kind) {
    status = text; const s = $("status"); s.textContent = text; s.className = "status" + (kind ? " " + kind : "");
    state.statuses.push(text);
    $("interrupt").disabled = !busy;
    document.body.classList.toggle("working", busy);
    $("rings").classList.toggle("working", busy);
  }
  function setStage(s) {
    stage = s; const i = STAGES.indexOf(s);
    document.querySelectorAll("#stages li").forEach((li, k) => { li.className = i < 0 ? "" : k < i ? "done" : k === i ? "now" : ""; });
    document.querySelectorAll("#segments path").forEach((p, k) => { p.setAttribute("class", "seg" + (i < 0 ? "" : k < i ? " done" : k === i ? " now" : "")); });
  }
  function segments() {
    const g = $("segments"), r = 80, c = 100, gap = 6;
    STAGES.forEach((s, k) => {
      const a0 = (-90 + k * 90 + gap / 2) * Math.PI / 180, a1 = (-90 + (k + 1) * 90 - gap / 2) * Math.PI / 180;
      const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
      p.setAttribute("d", `M ${c + r * Math.cos(a0)} ${c + r * Math.sin(a0)} A ${r} ${r} 0 0 1 ${c + r * Math.cos(a1)} ${c + r * Math.sin(a1)}`);
      p.setAttribute("class", "seg"); p.dataset.stage = s; g.append(p);
    });
  }
  function activity(text) { const ul = $("activity"); ul.prepend(el("li", null, text)); while (ul.children.length > 6) ul.lastChild.remove(); }

  // ---------------------------------------------------------------- the terminal log (MAIN)
  function line(kind, text) {
    const l = { kind, text }; log.push(l); if (log.length > 400) log.shift();
    if (ws === "main") { const w = $("workspace"); const d = el("div", "line " + kind, text); l.node = d; w.append(d); w.scrollTop = w.scrollHeight; }
    return l;
  }
  function onEvent(m) {
    state.events.push(m.kind === "agent" ? m.e.type : m.kind);
    if (m.kind === "agent") {
      const e = m.e;
      if (e.type === "start") { busy = true; setStage("analysis"); setStatus("Processing", "busy"); activity("Request received"); }
      else if (e.type === "thinking") { setStatus("Thinking", "busy"); }
      else if (e.type === "tool") { setStage("analysis"); setStatus("Executing task", "busy"); line("tool", `· ${e.name || "a tool"}`); activity(e.name || "Tool"); }
      else if (e.type === "tool_end") { if (e.isError) line("tool", "· that step failed"); }
      else if (e.type === "trail" && e.steps) { activity(e.head || "Steps"); }
      else if (e.type === "text") {
        setStage("answer"); setStatus("Generating response", "busy");
        if (!streaming) { streaming = line("clu", ""); }
        streaming.text += e.text; if (streaming.node) streaming.node.textContent = streaming.text;
        const w = $("workspace"); if (ws === "main") w.scrollTop = w.scrollHeight;
      }
      else if (e.type === "done") { setStage("output"); busy = false; streaming = null; setStatus("Ready"); activity("Answered"); setTimeout(() => { if (!busy) setStage(null); }, 1500); refresh(); }
      else if (e.type === "error") { busy = false; streaming = null; setStage(null); line("err", e.message || "Something went wrong."); setStatus("Problem", "bad"); refresh(); }
    } else if (m.kind === "remark") { line("sys", m.text); activity(m.text); }
    else if (m.kind === "say") {
      line("sys", m.text);
      // CLU answered without starting a request (no model chosen, a diary phrase…): the request is over.
      if (busy && stage === "input") { busy = false; setStage(null); setStatus("Ready"); }
    }
    else if (m.kind === "speech") { $("voice").textContent = m.state === "speaking" ? "Speaking" : "No signal"; if (m.state === "speaking" && !busy) setStatus("Speaking", "busy"); else if (!busy && status === "Speaking") setStatus("Ready"); }
  }
  function listen() {
    const es = new EventSource(`/v1/events?token=${encodeURIComponent(token)}`);
    es.onmessage = (ev) => { try { onEvent(JSON.parse(ev.data)); } catch (e) {} };
    es.onerror = () => { if (es.readyState === EventSource.CLOSED) { setStatus("Disconnected", "bad"); line("err", "The connection to CLU closed. Open the console again from CLU."); } };
  }

  // ---------------------------------------------------------------- workspaces
  const TITLES = { main: "Main", chat: "Chat", memory: "Memory", diary: "Diary", tools: "Tools" };
  async function show(name) {
    ws = name; $("ws-title").textContent = TITLES[name];
    document.querySelectorAll(".tabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.ws === name)));
    document.querySelectorAll("#modules button").forEach((b) => b.classList.toggle("lit", b.dataset.ws === name));
    const w = $("workspace"); w.replaceChildren(); w.style.animation = "none"; void w.offsetWidth; w.style.animation = "";
    try {
      if (name === "main") { for (const l of log) { const d = el("div", "line " + l.kind, l.text); l.node = d; w.append(d); } w.scrollTop = w.scrollHeight; }
      else if (name === "chat") { const c = await api("/v1/conversation"); if (!c.turns.length) w.append(el("div", "line sys", "No conversation yet."));
        for (const t of c.turns) w.append(el("div", "line " + (t.role === "user" ? "me" : "clu"), `${t.role === "user" ? "You" : "CLU"}: ${t.text}`)); w.scrollTop = w.scrollHeight; }
      else if (name === "memory" || name === "diary") { await search(name, ""); }
      else if (name === "tools") { const t = await api("/v1/tools");
        for (const x of t.list) { const d = el("div", "item"); d.append(el("span", null, `${x.name}${x.on ? "" : " (off)"}`), el("small", null, `${x.desc}${x.runs ? ` · ${x.runs} run${x.runs === 1 ? "" : "s"}${x.failed ? `, ${x.failed} failed` : ""}` : ""}`)); w.append(d); } }
    } catch (e) { w.append(el("div", "line err", e.message)); }
  }
  async function search(kind, q) {
    const w = $("workspace"); w.replaceChildren();
    const d = await api(`/v1/${kind}?q=${encodeURIComponent(q)}`);
    w.append(el("div", "line sys", `${q ? `“${q}”: ${d.items.length} of ` : ""}${d.total} ${kind === "memory" ? "memories" : "diary entries"}. Type /${kind} <words> to search.`));
    for (const x of d.items) { const i = el("div", "item"); if (kind === "memory") i.append(el("span", null, x.title || x.text), el("small", null, [x.category, x.when, x.pinned ? "pinned" : ""].filter(Boolean).join(" · ")));
      else i.append(el("span", null, `${x.date} · ${x.title}`), el("small", null, x.body.slice(0, 200))); w.append(i); }
  }

  // ---------------------------------------------------------------- the command line
  const COMMANDS = ["/help", "/clear", "/stop", "/chat", "/memory", "/diary", "/tools", "/main"];
  async function submit(text) {
    text = text.trim(); if (!text) return;
    history.unshift(text); hist = -1;
    if (text.startsWith("/")) {
      const [cmd, ...rest] = text.split(/\s+/), arg = rest.join(" ");
      if (cmd === "/help") { line("sys", "Type to ask CLU. Commands: /chat /memory [words] /diary [words] /tools /main /clear /stop. Keys: Ctrl+C interrupt, Ctrl+L clear, Alt+←/→ workspace, ↑/↓ history, Tab complete."); if (ws !== "main") show("main"); }
      else if (cmd === "/clear") { log.length = 0; if (ws === "main") $("workspace").replaceChildren(); }
      else if (cmd === "/stop") interrupt();
      else if (cmd === "/memory" || cmd === "/diary") { await show(cmd.slice(1)); if (arg) await search(cmd.slice(1), arg); }
      else if (TITLES[cmd.slice(1)]) show(cmd.slice(1));
      else line("err", `No command ${cmd}. /help lists them.`);
      return;
    }
    if (ws !== "main") show("main");
    line("me", `› ${text}`); setStage("input"); busy = true; setStatus("Processing", "busy");
    try { await api("/v1/ask", { method: "POST", json: { text } }); } catch (e) { busy = false; setStage(null); line("err", e.message); setStatus("Problem", "bad"); }
  }
  async function interrupt() { if (!busy) return; try { await api("/v1/stop", { method: "POST" }); line("sys", "Interrupted."); } catch (e) { line("err", e.message); } busy = false; streaming = null; setStage(null); setStatus("Ready"); }

  // ---------------------------------------------------------------- the on-screen keyboard (CORE_UI: starts hidden on a PC)
  let shift = false, caps = false;
  function keyboard() {
    const k = $("keyboard"), input = $("line");
    const rows = [["Esc", "1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "⌫"], ["Tab", "q", "w", "e", "r", "t", "y", "u", "i", "o", "p"], ["Caps", "a", "s", "d", "f", "g", "h", "j", "k", "l", "Enter"], ["Shift", "z", "x", "c", "v", "b", "n", "m", ",", ".", "?"], ["←", "Space", "→"]];
    const put = (s) => { const a = input.selectionStart ?? input.value.length, b = input.selectionEnd ?? a; input.value = input.value.slice(0, a) + s + input.value.slice(b); input.setSelectionRange(a + s.length, a + s.length); input.dispatchEvent(new Event("input")); };
    for (const r of rows) { const row = el("div", "row"); for (const key of r) {
      const b = el("button", key === "Space" ? "space" : key.length > 1 ? "wide" : "", key); b.type = "button"; b.dataset.key = key;
      b.addEventListener("mousedown", (e) => e.preventDefault());
      b.addEventListener("click", () => {
        if (key === "Esc") { input.value = ""; input.dispatchEvent(new Event("input")); }
        else if (key === "⌫") { const a = input.selectionStart, z = input.selectionEnd; if (a !== z) put(""); else if (a > 0) { input.setSelectionRange(a - 1, a); put(""); } }
        else if (key === "Tab") complete(); else if (key === "Enter") $("cmd").requestSubmit();
        else if (key === "Caps") { caps = !caps; b.classList.toggle("on", caps); } else if (key === "Shift") { shift = !shift; b.classList.toggle("on", shift); }
        else if (key === "←" || key === "→") { const p = Math.max(0, Math.min(input.value.length, (input.selectionStart ?? 0) + (key === "←" ? -1 : 1))); input.setSelectionRange(p, p); }
        else if (key === "Space") put(" ");
        else { put(shift !== caps ? key.toUpperCase() : key); if (shift) { shift = false; k.querySelector('[data-key="Shift"]').classList.remove("on"); } }
        input.focus();
      }); row.append(b); } k.append(row); }
  }
  function complete() { const i = $("line"); if (!i.value.startsWith("/")) return; const m = COMMANDS.filter((c) => c.startsWith(i.value)); if (m.length === 1) { i.value = m[0] + " "; i.dispatchEvent(new Event("input")); } else if (m.length) line("sys", m.join("  ")); }

  // ---------------------------------------------------------------- system column (measured figures only)
  const gb = (mb) => (mb / 1024).toFixed(1) + " GB";
  async function refresh() {
    try {
      const [s, d, a] = await Promise.all([api("/v1/status"), api("/v1/device"), api("/v1/agenda")]);
      $("processing").textContent = `Processing: ${s.where}`;
      $("device").textContent = `This computer · ${d.platform === "win32" ? "Windows" : d.platform === "darwin" ? "macOS" : "Linux"}`;
      $("uptime").textContent = `Up ${d.uptimeHours} h${s.version ? ` · CLU ${s.version}` : ""}`;
      const sys = $("sys"); sys.replaceChildren();
      const row = (k, v, frac) => { sys.append(el("dt", null, k), el("dd", null, v)); if (frac != null) { const m = el("div", "meter"), i = el("i"); i.style.width = Math.round(frac * 100) + "%"; m.append(i); sys.append(m); } };
      row("Memory in use", `${gb(d.memory.totalMB - d.memory.freeMB)} of ${gb(d.memory.totalMB)}`, (d.memory.totalMB - d.memory.freeMB) / d.memory.totalMB);
      if (d.storage) row("Storage free", `${gb(d.storage.freeMB)} of ${gb(d.storage.totalMB)}`, 1 - d.storage.freeMB / d.storage.totalMB);
      if (d.battery) row("Battery", `${d.battery.percent}%${d.battery.charging ? ", charging" : ""}`, d.battery.percent / 100);
      row("Processors", String(d.processors));
      const t = $("today"); t.replaceChildren();
      for (const i of a.items) t.append(el("li", null, `${i.day === "today" ? "" : "Tomorrow "}${new Date(i.dueAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} ${i.title}`));
      if (!a.items.length) t.append(el("li", null, "Nothing due today or tomorrow."));
      $("today-more").textContent = [a.overdue ? `${a.overdue} overdue` : "", a.undated ? `${a.undated} without a date` : ""].filter(Boolean).join(" · ");
      const ci = $("coreinfo"); ci.replaceChildren();
      for (const [k, v] of [["Mode", s.character], ["Model", s.model || "none chosen"], ["Task", s.agents ? `${s.agents} agent${s.agents === 1 ? "" : "s"} working` : "none"], ["Session", s.session || "new"]]) ci.append(el("dt", null, k), el("dd", null, v));
      if (!busy && s.state === "working") { busy = true; setStatus("Processing", "busy"); }
    } catch (e) { $("processing").textContent = "Processing: unknown"; }
  }
  function clock() { const d = new Date(); $("clock").textContent = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); $("date").textContent = d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: "numeric" }); }

  // ---------------------------------------------------------------- start
  async function main() {
    token = await session();
    segments(); keyboard(); clock(); setInterval(clock, 1000 * 15);
    const mods = $("modules");
    for (const [w, label] of [["memory", "Memory"], ["diary", "Diary"], ["chat", "Chat"], ["tools", "Tools"]]) { const b = el("button", null, label); b.type = "button"; b.dataset.ws = w; b.addEventListener("click", () => show(w)); mods.append(b); }
    document.querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => show(b.dataset.ws)));
    for (const [btn, col] of [["drawer-system", "system"], ["drawer-core", "core"]]) $(btn).addEventListener("click", () => { const o = $(col).classList.toggle("open"); $(btn).setAttribute("aria-expanded", String(o)); });
    $("kbd-toggle").addEventListener("click", () => { const k = $("keyboard"); k.hidden = !k.hidden; $("kbd-toggle").setAttribute("aria-expanded", String(!k.hidden)); });
    const input = $("line");
    input.addEventListener("input", () => { $("send").disabled = !input.value.trim(); });
    $("cmd").addEventListener("submit", (e) => { e.preventDefault(); const t = input.value; input.value = ""; $("send").disabled = true; submit(t); });
    $("interrupt").addEventListener("click", interrupt);
    addEventListener("keydown", (e) => {
      if (e.ctrlKey && e.key.toLowerCase() === "c" && busy && !getSelection().toString()) { e.preventDefault(); interrupt(); }
      else if (e.ctrlKey && e.key.toLowerCase() === "l") { e.preventDefault(); submit("/clear"); }
      else if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); const k = Object.keys(TITLES), i = k.indexOf(ws); show(k[(i + (e.key === "ArrowRight" ? 1 : k.length - 1)) % k.length]); }
      else if (document.activeElement === input && e.key === "Tab") { e.preventDefault(); complete(); }
      else if (document.activeElement === input && (e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); hist = Math.max(-1, Math.min(history.length - 1, hist + (e.key === "ArrowUp" ? 1 : -1))); input.value = hist < 0 ? "" : history[hist]; input.dispatchEvent(new Event("input")); }
      else if (document.activeElement === input && e.key === "Escape") { input.value = ""; input.dispatchEvent(new Event("input")); }
    });
    if (!token) { setStatus("Not connected", "bad"); line("err", "Not connected to CLU: open the console from CLU's panel (General → Console)."); return; }
    setStatus("Ready"); line("sys", "CLU console. Type to ask, or /help.");
    listen(); await refresh(); setInterval(refresh, 10_000);
    input.focus();
  }
  main();
})();
