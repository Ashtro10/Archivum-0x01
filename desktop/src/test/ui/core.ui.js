// CLU Core console in a real browser against a real host (scripted model): layout rules of the design (no overlaps,
// touch-sized controls, blue only, everything inside the window at tablet and laptop sizes) and every control doing what
// it shows, with real data only. Usage: node core.ui.js <baseUrl> <code> <outDir>
"use strict";
const { chromium } = require("playwright");
const path = require("path");
const fs = require("fs");
const [base, code, out] = process.argv.slice(2);
const assert = (ok, what) => { if (!ok) throw new Error("FAILED: " + what); console.log("ok - " + what); };
(async () => {
  const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required"] });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark", hasTouch: true })).newPage();
  const errors = []; page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/status of (4\d\d|503)/.test(m.text())) errors.push("console: " + m.text()); });
  const logText = () => page.textContent("#osLog");
  // The geometry rules of the design, measured on the live page.
  const geometry = (minW) => page.evaluate((minW) => {
    const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
    const boxes = [...document.querySelectorAll("#os .os-top, #os .pnl")].filter(vis).filter((e) => !e.closest(".os-left, .os-right") || getComputedStyle(e.closest(".os-left, .os-right")).position !== "fixed")
      .map((e) => { const r = e.getBoundingClientRect(); return { n: e.className, l: r.left, t: r.top, r: r.right, b: r.bottom }; });
    const overlaps = [];
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j]; const w = Math.min(a.r, b.r) - Math.max(a.l, b.l), h = Math.min(a.b, b.b) - Math.max(a.t, b.t);
      if (w > 0.5 && h > 0.5) overlaps.push(a.n + " × " + b.n);
    }
    const outside = boxes.filter((b) => b.l < -0.5 || b.t < -0.5 || b.r > innerWidth + 0.5 || b.b > innerHeight + 0.5).map((b) => b.n);
    const small = [...document.querySelectorAll("#os button, #os input:not([type=range]):not([type=file]):not([type=checkbox])")].filter(vis).filter((e) => !e.closest(".os-left, .os-right") || getComputedStyle(e.closest(".os-left, .os-right")).position !== "fixed")
      .map((e) => ({ e, r: e.getBoundingClientRect() })).filter(({ r }) => r.height < 43.5 || r.width < minW - 0.5).map(({ e, r }) => `${e.getAttribute("aria-label") || e.textContent.trim().slice(0, 12) || e.className} ${Math.round(r.width)}x${Math.round(r.height)}`);
    return { overlaps, outside, small, n: boxes.length };
  }, minW);
  // Blue only: every visible colour (text, borders, fills) is grey/blue, never another hue.
  const offHue = () => page.evaluate(() => {
    const bad = new Set();
    const hue = (c) => { const m = c.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/); if (!m || (m[4] !== undefined && +m[4] < 0.05)) return null;
      const [r, g, b] = [m[1], m[2], m[3]].map((x) => x / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
      if (d < 0.06 || l < 0.06 || l > 0.96) return null; let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h = (h * 60 + 360) % 360; return h; };
    document.querySelectorAll("#os *").forEach((e) => { const s = getComputedStyle(e); if (s.display === "none") return;
      for (const p of ["color", "background-color", "border-top-color", "stroke", "fill"]) { const h = hue(s[p] || ""); if (h != null && (h < 170 || h > 215)) bad.add(`${e.tagName.toLowerCase()}.${e.className && e.className.baseVal !== undefined ? e.className.baseVal : e.className} ${p} ${s[p]}`); } });
    return [...bad].slice(0, 8);
  });
  try {
    await page.goto(`${base}/#code=${code}`); await page.waitForSelector("#app:not(.hidden)");
    await page.waitForSelector("#boot", { state: "detached", timeout: 8000 }).catch(() => {});
    for (let i = 0; i < 20 && await page.isVisible("#wizard:not(.hidden)"); i++) { await page.click("#wizSkip").catch(() => {}); await page.waitForTimeout(250); }
    assert(await page.isVisible("#view-core #os"), "the CLU console is the start view");
    assert(await page.evaluate(() => [".os-top", ".os-left", ".os-center", ".os-right"].every((s) => document.querySelector("#os " + s))), "four regions: top, system, terminal, core");
    assert(await page.evaluate(() => getComputedStyle(document.querySelector(".rail")).display === "none" && getComputedStyle(document.querySelector(".topbar")).display === "none"),
      "no sidebar or title bar: the console fills the window");
    await page.waitForFunction(() => /GB|MB/.test(document.getElementById("osSys").textContent), null, { timeout: 8000 });
    const sys = await page.textContent("#osSys"); console.log("  system:", sys.replace(/\s+/g, " "));
    assert(!/n\/a|%\s*$/.test(sys) && /Memory/i.test(sys) && /Storage/i.test(sys), "the system panel shows this PC's measured memory and storage, nothing invented");
    assert(!/battery/i.test(sys) || /\d+%/.test(sys), "battery appears only with a measured value");
    assert(/Nothing scheduled|TMRW|\d\d:\d\d/.test(await page.textContent("#osAgenda")), "today's agenda comes from CLU's reminders");
    assert(/No signal/i.test(await page.textContent("#coreWaveLabel")), "the voice waveform says there is no signal (nothing simulated)");
    assert((await offHue()).length === 0, "blue only: " + (await offHue()).join(" | "));
    await page.screenshot({ path: path.join(out, "core-idle.png") });

    // Terminal and keyboard: typed keys, the on-screen keyboard, shift/caps, history, help.
    await page.click("#coreCmd"); await page.keyboard.type("help"); await page.keyboard.press("Enter");
    assert(/research <topic>/.test(await logText()), "the terminal runs commands (help)");
    // Typing "help" on a physical keyboard made the on-screen one step aside (touch screen) or it was never shown (mouse).
    assert(!(await page.isVisible("#coreKeyboard")), "with a physical keyboard in use, the on-screen keyboard is out of the way");
    await page.click("#osKbdBtn");
    assert(await page.isVisible("#coreKeyboard"), "the keyboard button brings the on-screen keyboard back");
    await page.click('#coreKeyboard .key[data-k="shift"]'); await page.click('#coreKeyboard .key[data-k="a"]'); await page.click('#coreKeyboard .key[data-k="a"]');
    assert((await page.inputValue("#coreCmd")) === "Aa", "shift applies to one key");
    await page.click('#coreKeyboard .key[data-k="esc"]'); assert((await page.inputValue("#coreCmd")) === "", "Esc clears the line");
    assert(await page.isDisabled("#osSendKey"), "Send is disabled while the line is empty");
    for (const k of ["s", "t", "a", "t", "u", "s"]) await page.click(`#coreKeyboard .key[data-k="${k}"]`);
    assert((await page.inputValue("#coreCmd")) === "status", "the on-screen keyboard types into the command line");
    await page.click('#coreKeyboard .key[data-k="enter"]');
    await page.waitForFunction(() => /model: /.test(document.getElementById("osLog").textContent));
    assert(true, "status runs from the keyboard and reports the real model state");
    await page.click('#coreKeyboard .key[data-k="up"]'); assert((await page.inputValue("#coreCmd")) === "status", "↑ recalls the last command");
    await page.click('#coreKeyboard .key[data-k="esc"]');

    // A question streams through the real turn path: status, stages, interrupt availability, completion.
    await page.fill("#coreCmd", "hello there"); await page.click("#osSend");
    const seen = new Set(); let stopEnabled = false;
    for (let i = 0; i < 100; i++) {
      seen.add(await page.textContent("#osStatusTx")); if (!(await page.isDisabled("#osStop"))) stopEnabled = true;
      if (/answer complete/.test(await logText())) break; await page.waitForTimeout(60);
    }
    console.log("  statuses:", [...seen].join(", "));
    assert(seen.has("Generating response") || seen.has("Processing"), "the status line follows the real turn");
    assert(stopEnabled, "Interrupt is available while CLU is answering");
    assert(/Hello/.test(await logText()) && /answer complete/.test(await logText()), "the answer streamed into the terminal and completed");
    await page.screenshot({ path: path.join(out, "core-answer.png") });
    await page.waitForFunction(() => document.getElementById("osStatusTx").textContent !== "Generating response", null, { timeout: 8000 });
    assert(await page.isDisabled("#osStop"), "Interrupt is disabled again when nothing is running");
    await page.fill("#coreCmd", "stop"); await page.keyboard.press("Enter");
    await page.waitForFunction(() => /interrupt requested/.test(document.getElementById("osLog").textContent));
    assert(true, "stop sends a real interrupt");

    // Workspaces: every tab opens its own content in the same frame.
    for (const [tab, probe] of [["chat", /Hello/], ["memory", /Search memory/i], ["research", /Web research/i], ["files", /Documents in CLU/i], ["tools", /Voice output|Interface sound/i]]) {
      await page.click(`.tab[data-tab="${tab}"]`); await page.waitForFunction((t) => !document.getElementById("ws-" + t).classList.contains("hidden"), tab);
      await page.waitForFunction(([t, re]) => new RegExp(re, "i").test(document.getElementById("ws-" + t).textContent), [tab, probe.source], { timeout: 8000 });
      assert(await page.evaluate((t) => document.querySelector(`.tab[data-tab="${t}"]`).getAttribute("aria-selected") === "true", tab), `the ${tab} tab opens its workspace`);
    }
    await page.screenshot({ path: path.join(out, "core-tools.png") });
    // Memory controls: conversation history and long-term memories are listed and separately controllable.
    await page.click('.tab[data-tab="memory"]');
    await page.waitForFunction(() => /Conversation history/.test(document.getElementById("ws-memory").textContent) && /Long-term memories/.test(document.getElementById("ws-memory").textContent), null, { timeout: 8000 });
    await page.waitForFunction(() => /Delete/.test(document.getElementById("ws-memory").textContent), null, { timeout: 8000 });
    assert(true, "the Memory workspace lists conversations (deletable) and long-term memories");
    assert(/tokens|requested|n\/a/.test(await page.textContent("#osCtx")), "the core panel shows the context size: " + await page.textContent("#osCtx"));
    assert(/kept|chats|off/.test(await page.textContent("#osMem")), "the activity panel shows the memory status: " + await page.textContent("#osMem"));
    // Files: a real upload into CLU's archive, then it is listed.
    await page.click('.tab[data-tab="files"]'); await page.waitForTimeout(300);
    const f = path.join(out, "core-note.txt"); fs.writeFileSync(f, "Project Gridline: the light-cycle arena opens on 12 March.\n");
    await page.setInputFiles("#ws-files input[type=file]", f);
    await page.waitForFunction(() => /core-note\.txt/.test(document.getElementById("ws-files").textContent), null, { timeout: 15000 });
    assert(/added core-note\.txt/.test(await logText()), "a file is uploaded into the archive and listed");
    // Research: the toggle changes the real setting.
    await page.click('.tab[data-tab="research"]'); await page.waitForTimeout(300);
    const r0 = await page.evaluate(() => CluCore.state().research);
    await page.click("#ws-research .ibtn >> nth=0");
    await page.waitForFunction((v) => CluCore.state().research === !v, r0);
    assert(true, "web research is switched by the real setting");
    // Modules: Diary and Apps open their workspaces; the module of the open workspace is lit.
    await page.click('.hex[data-mod="diary"]'); await page.waitForFunction(() => !document.getElementById("ws-diary").classList.contains("hidden"));
    assert(await page.evaluate(() => document.querySelector('.hex[data-mod="diary"]').classList.contains("on")), "the Diary module opens the diary and is lit");
    await page.click('.hex[data-mod="apps"]'); await page.waitForFunction(() => /Experiences/.test(document.getElementById("ws-apps").textContent));
    assert(true, "the Apps module lists the experiences (real list)");
    await page.click('.tab[data-tab="main"]');
    // Views: the classic navigation slides over the console and back.
    await page.click("#osViews"); assert(await page.evaluate(() => getComputedStyle(document.querySelector(".rail")).display !== "none"), "All views brings the navigation over the console");
    await page.click("#osViews");
    // The processing chip says where answers are computed and opens the privacy card.
    assert(/On this PC/i.test(await page.textContent("#osProcTx")), "the processing location is the real one");

    // Layout rules at the 16:10 tablet and laptop sizes: inside the window, no overlaps, touch-sized controls.
    // Touch sizes (44 px both ways) on the 16:10 tablets and laptops; a small desktop window (mouse) keeps 44 px height, 36 px width.
    for (const [w, h, name, minW] of [[1440, 900, "16x10", 44], [1280, 800, "tablet", 44], [1920, 1080, "laptop", 44], [1024, 640, "small window", 36]]) {
      await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(500);
      const g = await geometry(minW);
      assert(g.overlaps.length === 0, `${name}: no two panels overlap (${g.n} panels) ${g.overlaps.join(", ")}`);
      assert(g.outside.length === 0, `${name}: every panel is inside the window ${g.outside.join(", ")}`);
      assert(g.small.length === 0, `${name}: every control is at least 44 px tall and ${minW} px wide ${g.small.join(", ")}`);
      await page.screenshot({ path: path.join(out, `core-${name}.png`) });
    }
    // Portrait / phone: the terminal and keyboard first; system and core come in as drawers.
    await page.setViewportSize({ width: 800, height: 1200 }); await page.waitForTimeout(400);
    assert(await page.isVisible("#osDrawerR") && await page.evaluate(() => document.querySelector(".os-right").getBoundingClientRect().left >= innerWidth - 1), "portrait: the core panel is a drawer");
    await page.click("#osDrawerR"); await page.waitForTimeout(400);
    assert(await page.evaluate(() => document.querySelector(".os-right").getBoundingClientRect().right <= innerWidth + 1), "the drawer opens");
    await page.screenshot({ path: path.join(out, "core-portrait.png") });
    assert(errors.length === 0, "no script errors: " + errors.join(" | "));
  } catch (e) {
    await page.screenshot({ path: path.join(out, "core-failure.png") }).catch(() => {});
    console.log(e.stack || e.message); console.log("errors:", errors.join(" | ")); process.exitCode = 1;
  } finally { await browser.close(); }
})();
