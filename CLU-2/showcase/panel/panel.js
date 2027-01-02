// The panel that opens from the menu bar or tray icon: a sidebar of pages. Home (what's going on) and Memory,
// then a page per group of settings: Model, Appearance, Voice, Behavior and About, and What's new.
// The sidecar owns every value: it sends the whole state when the panel opens and after each change, and the
// panel sends back the same actions the menu used ({type:'menu', id}). Opened in a plain browser it shows a
// labelled preview with sample data instead.
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const TAURI = window.__TAURI__?.core?.invoke;
  const invoke = TAURI ?? preview();
  const send = (msg) => invoke('sidecar_send', { msg }).catch(() => {});
  const hide = () => invoke('panel_hide').catch(() => {});
  // The scale the page really draws at (Windows' text size and zoom count too), so the window fits it (#215).
  let dprSent = 0;
  const sendScale = () => { if (TAURI && devicePixelRatio !== dprSent) { dprSent = devicePixelRatio; invoke('panel_scale', { dpr: dprSent }).catch(() => { dprSent = 0; }); } };
  sendScale();
  addEventListener('resize', sendScale);
  // An action from the menu's list. away: it happens on the desktop, so the panel steps aside first.
  const act = (id, away = false) => { if (away) hide(); send({ type: 'menu', id }); };

  let state = null, tab = 'home', deferred = false;
  // What's open in the panel itself: a key field (provider id, 'fish' or 'gemini'), the row action waiting for its
  // Confirm, each long list's page (pg) and how many rows fit on one (per, measured), Memory's tab and its search.
  const ui = { key: null, kind: {}, arm: null, add: { label: '', url: '', key: '', images: false }, addSent: null, pg: {}, per: {}, base: {}, rec: null, mtab: 'facts', tabs: {}, q: '', bindShown: new Set() };
  let armTimer = 0;
  const disarm = () => { clearTimeout(armTimer); if (ui.arm) { ui.arm = null; return true; } return false; };

  const el = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'on') for (const [ev, f] of Object.entries(v)) n.addEventListener(ev, f);
      else if (k.startsWith('aria-') || k === 'role' || k.startsWith('data-')) n.setAttribute(k, String(v));
      else n[k] = v;
    }
    n.append(...kids.flat().filter((c) => c != null && c !== false));
    return n;
  };
  const btn = (label, onclick, { kind = 'ghost', k, disabled, wide, aria, title } = {}) =>
    el('button', { className: `px btn ${kind}${wide ? ' wide' : ''}`, type: 'button', textContent: label, disabled, title, 'data-k': k, 'aria-label': aria, on: { click: onclick } });
  const link = (label, onclick, { k, danger, aria, disabled } = {}) =>
    el('button', { className: `link${danger ? ' danger' : ''}`, type: 'button', textContent: label, 'data-k': k, 'aria-label': aria, disabled, on: { click: onclick } });
  // A row's action, played out: the row steps out, then the action goes. Re-rendering brings the list in line.
  // A block opening in place grows into its room and fades in; closing, the reverse. Marked with data-anim (its id).
  const shown = (n) => !n.hidden && n.getClientRects().length > 0;
  function grow(n, open) {
    if (REDUCED.matches || !shown(n)) return Promise.resolve();
    const h = n.offsetHeight, gap = parseFloat(getComputedStyle(n.parentElement).rowGap) || 0;
    n.classList.remove('appear', 'vanish'); void n.offsetWidth; n.classList.add(open ? 'appear' : 'vanish');
    const shut = { height: '0px', marginTop: `${-gap}px` }, full = { height: `${h}px`, marginTop: '0px' };
    n.style.overflow = 'hidden';
    return n.animate(open ? [shut, full] : [full, shut], { duration: open ? 200 : 160, easing: 'cubic-bezier(.2, .8, .2, 1)', fill: open ? 'none' : 'forwards' })
      .finished.catch(() => {}).then(() => { n.style.overflow = ''; if (open) n.classList.remove('appear'); });
  }
  // Closes the open block `id` (animated), then runs then().
  const shutBlock = (id, then) => { const n = document.querySelector(`.pane [data-anim="${CSS.escape(id)}"]`); return n && shown(n) ? grow(n, false).then(then) : then(); };
  // The key field under a row: opens (closing another first), or closes if it's the one open.
  function toggleKey(id) {
    const prev = ui.key;
    if (prev === id) return closeKey();
    const open = () => { ui.key = id; render(`key-${id}`); };
    return prev ? shutBlock(`key-${prev}`, open) : open();
  }
  function closeKey() {
    const id = ui.key;
    if (!id) return;
    shutBlock(`key-${id}`, () => { if (ui.key === id) { ui.key = null; render(`addkey:${id}`); } });
  }
  // A row being removed dissolves out, then leaves the list at once (the rows below step up as it goes, so no empty
  // gap waits for the sidecar). Until the new state drops it, every redraw keeps it out, so it never blinks back; if
  // the removal didn't happen after a few seconds, it returns.
  const gone = new Map(); // the row's action key → when to give up on it
  const rowOf = (k) => document.querySelector(`.pane [data-k="${CSS.escape(k)}"]`)?.closest('li');
  const keepGone = () => { for (const [k, until] of gone) { if (Date.now() > until) gone.delete(k); else rowOf(k)?.classList.add('gone'); } };
  const leave = (from, id) => {
    const k = from.dataset.k, row = from.closest('li');
    if (k) gone.set(k, Date.now() + 4000);
    row?.classList.add('leaving');
    setTimeout(() => { row?.classList.add('gone'); act(id); }, REDUCED.matches ? 0 : 190);
    setTimeout(() => { if (k && gone.delete(k) && rowOf(k)) render(); }, 4100);
  };
  // Asks first in the same spot: the first press turns it into Confirm (for 4 s), the second does it.
  const armed = (label, yes, k, id, aria) => {
    const on = ui.arm === k;
    const b = el('button', { className: 'link danger arm', type: 'button', 'data-k': k, 'aria-pressed': String(on), 'aria-label': on ? `Confirm: ${aria}` : aria },
      el('span', { className: 'no', textContent: label, 'aria-hidden': 'true' }), el('span', { className: 'yes', textContent: yes, 'aria-hidden': 'true' }));
    b.addEventListener('click', () => {
      if (ui.arm === k) { disarm(); b.setAttribute('aria-pressed', 'false'); return leave(b, id); }
      clearTimeout(armTimer); ui.arm = k; render(k);
      armTimer = setTimeout(() => { if (ui.arm === k) { ui.arm = null; render(); } }, 4000);
    });
    return b;
  };
  // A row's tick (done) or X (forget, drop) asks first, like Quit: pressed, it turns into Confirm in place while the
  // row's other button steps aside; pressed again it goes, left alone for 4 s it goes back.
  const PIX = {
    tick: [[0, 3], [1, 4], [2, 5], [3, 4], [4, 3], [5, 2], [6, 1]],
    x: [[0, 0], [1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6], [6, 0], [5, 1], [4, 2], [2, 4], [1, 5], [0, 6]],
  };
  const pix = (name) => `<svg viewBox="0 0 14 14" width="14" height="14" shape-rendering="crispEdges" fill="currentColor">${PIX[name].map(([x, y]) => `<rect x="${x * 2}" y="${y * 2}" width="2" height="2"/>`).join('')}</svg>`;
  // Asking, it has no tooltip: the word on it says what it does.
  const armIcon = (b, on) => { b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', on ? `Confirm: ${b.dataset.aria}` : b.dataset.aria); if (on) b.removeAttribute('data-tip'); else b.dataset.tip = b.dataset.name; };
  const calmIcons = () => { for (const o of document.querySelectorAll('.pane .ibtn[aria-pressed="true"]')) armIcon(o, false); };
  function iconArmed(icon, tip, k, id, aria) {
    const no = el('span', { className: 'no', 'aria-hidden': 'true' });
    no.innerHTML = pix(icon);
    const b = el('button', { className: `link ibtn${icon === 'x' ? ' danger' : ''}`, type: 'button', 'data-k': k, 'data-name': tip, 'data-aria': aria },
      no, el('span', { className: 'yes', textContent: 'Confirm', 'aria-hidden': 'true' }));
    armIcon(b, ui.arm === k);
    b.addEventListener('click', () => {
      if (ui.arm === k) { disarm(); return leave(b, id); }
      const text = document.querySelector('.pane .arm[aria-pressed="true"]');
      disarm(); calmIcons(); if (text) render(k);
      const me = document.querySelector(`.pane [data-k="${CSS.escape(k)}"]`) ?? b;
      ui.arm = k; armIcon(me, true); hideTip();
      armTimer = setTimeout(() => { if (ui.arm !== k) return; ui.arm = null; const n = document.querySelector(`.pane [data-k="${CSS.escape(k)}"]`); if (n) armIcon(n, false); }, 4000);
    });
    return b;
  }
  // No title: the section is alone in its tab, which names it.
  const group = (title, desc, n, ...kids) => el('div', { className: 'group' },
    el('div', { className: 'ghead' }, title ? el('h2', {}, title, n != null ? el('span', { className: 'n', textContent: String(n) }) : null) : null, desc ? el('p', { textContent: desc }) : null),
    ...kids);
  // A page's tabs (Memory, Model, Appearance, Listening): one part of the page at a time. tabs: [id, label]; pick(id) switches.
  const tabRow = (label, panel, tabs, on, pick) => el('div', { className: 'tabs', role: 'tablist', 'aria-label': label }, tabs.map(([id, text]) => el('button', {
    className: 'tab', type: 'button', role: 'tab', id: `tab-${id}`, 'aria-selected': String(on === id), 'aria-controls': panel, tabIndex: on === id ? 0 : -1, 'data-k': `tab-${id}`,
    on: { click: () => { if (on !== id) { pick(id); disarm(); render(`tab-${id}`); } } },
  }, text)));
  // The tab picked on a page: the one kept from before when it's still offered, else the first.
  const pageTab = (page, tabs, first = tabs[0][0]) => (tabs.some(([id]) => id === ui.tabs[page]) ? ui.tabs[page] : first);
  const tabPanel = (id, on, ...kids) => el('div', { className: 'tabpanel', role: 'tabpanel', id, 'aria-labelledby': `tab-${on}` }, ...kids);
  const toggle = (label, hint, on, onflip, k) => el('div', { className: 'setting' },
    el('span', { id: `lbl-${k}` }, label, hint ? el('small', { textContent: hint, className: hint.length > 52 ? 'wrap' : '' }) : null), // a long hint wraps instead of running off the row
    el('button', { className: 'px switch', type: 'button', role: 'switch', 'aria-checked': String(!!on), 'aria-labelledby': `lbl-${k}`, 'data-k': k, on: { click: onflip } }));
  // tips: { value: text } shown in a tooltip on hover or keyboard focus, and read out as the option's description.
  const picks = (label, list, value, pick, k, tips = null) => el('div', { className: 'picks', role: 'radiogroup', 'aria-label': label },
    list.map(([v, text]) => el('button', {
      className: 'px chord', type: 'button', role: 'radio', 'aria-checked': String(v === value), tabIndex: v === value ? 0 : -1, 'data-k': `${k}:${v}`,
      'data-tip': tips?.[v] ?? null, 'aria-describedby': tips?.[v] ? `tip-${k}-${v}` : null,
      on: { click: () => v !== value && pick(v) },
    }, el('span', { className: 'px cap', textContent: text }), tips?.[v] ? el('span', { className: 'sr-only', id: `tip-${k}-${v}`, textContent: tips[v] }) : null)));

  // ---- tooltip: one box, by whatever has a data-tip under the pointer or keyboard focus ----
  // It can be hovered (it sits right against its control), Esc closes it, and it never covers its control.
  let tipFor = null, tipTimer = 0;
  const tipBox = () => $('tip');
  function showTip(target, own = null) {
    clearTimeout(tipTimer);
    const t = tipBox(), text = own ?? target.dataset.tip;
    if (!text) return;
    if (tipFor !== target) { t.textContent = text; t.classList.remove('in'); void t.offsetWidth; t.classList.add('in'); }
    tipFor = target; t.hidden = false;
    const r = target.getBoundingClientRect(), gut = 12;
    // Fit the text, up to 300px (or the window): a one-word tip gets a small card.
    t.style.maxWidth = `${Math.min(300, innerWidth - gut * 2)}px`;
    const w = t.offsetWidth, h = t.offsetHeight, below = r.bottom + 6 + h <= innerHeight - 8;
    const x = Math.round(Math.min(Math.max(r.left, gut), innerWidth - gut - w)), y = Math.round(below ? r.bottom + 6 : r.top - 6 - h);
    t.style.left = `${x}px`; t.style.top = `${y}px`;
    // The frame can be what "fixed" is measured from (its open/close effects): correct by where it actually landed.
    const at = t.getBoundingClientRect();
    t.style.left = `${x + (x - Math.round(at.left))}px`; t.style.top = `${y + (y - Math.round(at.top))}px`;
  }
  function hideTip(soon = false) {
    clearTimeout(tipTimer);
    if (soon) { tipTimer = setTimeout(() => hideTip(), 120); return; }
    tipFor = null; const t = tipBox(); if (t) t.hidden = true;
  }
  // A description cut to one line ("…") shows in full: on hover, and when its row's control has keyboard focus.
  const clipped = (n) => (n && n.scrollWidth > n.clientWidth ? n.textContent : null);
  document.addEventListener('pointerover', (e) => {
    const d = e.target.closest?.('.setting > span small, .ghead p');
    if (d) { const full = clipped(d); if (full) d.dataset.tip = full; else delete d.dataset.tip; }
  }, true);
  document.addEventListener('pointerover', (e) => { const x = e.target.closest?.('[data-tip]'); if (x) showTip(x); else if (e.target.closest?.('#tip')) clearTimeout(tipTimer); });
  document.addEventListener('pointerout', (e) => { if (e.target.closest?.('[data-tip], #tip') && !e.relatedTarget?.closest?.('[data-tip], #tip')) hideTip(true); });
  document.addEventListener('focusin', (e) => {
    const x = e.target.closest?.('[data-tip]');
    if (x && x.matches(':focus-visible')) return showTip(x);
    const full = !x && e.target.matches?.(':focus-visible') ? clipped(e.target.closest?.('.setting')?.querySelector(':scope > span small')) : null;
    if (full) showTip(e.target, full); else hideTip();
  });
  document.addEventListener('focusout', () => hideTip(true));

  const ago = (at) => {
    const s = Math.max(0, (Date.now() - at) / 1000);
    if (s < 45) return 'now';
    if (s < 3600) return `${Math.round(s / 60)}m`;
    if (s < 86400) return `${Math.round(s / 3600)}h`;
    return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  };
  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)');
  const tokens = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
  const where = () => (state?.os === 'mac' ? 'your Keychain' : state?.os === 'win' ? 'Windows, encrypted for your account' : state?.os === 'linux' ? 'your keyring' : 'this computer');

  // ---------------------------------------------------------------- header
  function head() {
    const s = state.status;
    $('led').className = `led${s.state === 'ready' ? ' on' : s.state === 'busy' ? ' busy' : ''}`;
    const now = $('now');
    now.replaceChildren(el('b', { textContent: s.text }), state.hybrid?.active ? ` · ${modelName(state.hybrid.active)} (for this job)` : state.model ? ` · ${state.model.name}` : s.state === 'off' ? ' · Sign in on the Model page' : '');
    now.title = now.textContent;
    $('ver').textContent = `v${state.version}`;
    updateButton();
    react();
    // The sidebar marks a page that needs you: no account to answer with.
    mark('model', s.state === 'off' ? 'not signed in' : null);
  }
  // One button for updates, updated in place (not rebuilt) so it keeps focus: Check for updates, then Update to x
  // (it downloads, installs and restarts), then Done. "Up to date" shows for a few seconds after a check.
  const FRESH = 6000;
  let freshTimer = 0;
  function updateButton() {
    const u = state.update, b = $('head-update'), v = u.available;
    const fresh = u.result?.ok && Date.now() - (u.result.at ?? 0) < FRESH;
    const [label, aria, kind, off] =
      u.done ? ['Done', `CLU ${u.done} is installed. Restarting`, 'ghost', true]
      : u.installing ? ['Updating…', `Installing CLU ${v}`, 'ghost', true]
      : v ? (u.page ? [`Get ${v}`, `Open the download page for CLU ${v}`, 'primary', false] : [`Update to ${v}`, `Install CLU ${v} and restart`, 'primary', false])
      : u.checking ? ['Checking…', 'Checking for updates', 'ghost', true]
      : fresh ? ['Up to date', `CLU ${state.version} is up to date`, 'ghost', true]
      : u.result ? ['Check again', "Couldn't check for updates. Check again", 'ghost', false]
      : ['Check for updates', 'Check for updates', 'ghost', false];
    b.hidden = false; b.textContent = label; b.disabled = off;
    b.className = `px btn mini ${kind}`;
    b.setAttribute('aria-label', aria);
    b.title = u.result && !u.result.ok && !v && !u.checking ? u.result.error ?? "Couldn't check for updates." : '';
    clearTimeout(freshTimer);
    if (fresh) freshTimer = setTimeout(() => state && updateButton(), FRESH - (Date.now() - u.result.at) + 50);
  }
  $('head-update').addEventListener('click', () => act(state?.update?.available ? 'install_update' : 'update'));
  // Quit asks first: the first press turns it into Confirm for 4 s, the second quits.
  const quitB = $('head-quit');
  let quitTimer = 0;
  const unarmQuit = () => { clearTimeout(quitTimer); quitB.setAttribute('aria-pressed', 'false'); quitB.setAttribute('aria-label', 'Quit CLU'); };
  quitB.addEventListener('click', () => {
    if (quitB.getAttribute('aria-pressed') === 'true') { unarmQuit(); act('quit'); return; }
    quitB.setAttribute('aria-pressed', 'true'); quitB.setAttribute('aria-label', 'Confirm: quit CLU');
    quitTimer = setTimeout(unarmQuit, 4000);
  });
  const closeB = $('head-close');
  closeB.innerHTML = pix('x');
  closeB.addEventListener('click', hide);
  function mark(page, why) {
    const b = $(`nav-${page}`);
    b.classList.toggle('flag', !!why);
    let sr = b.querySelector('.sr-only');
    if (why && !sr) b.append(sr = el('span', { className: 'sr-only' }));
    if (sr) { if (why) sr.textContent = ` (${why})`; else sr.remove(); }
  }

  // ---------------------------------------------------------------- live Roamies
  // The same LED renderer as on the desktop and in the setup guide, drawn small: one in the header (the Roamie
  // you have, reacting to what's going on) and one per look on the Appearance page. One loop draws them all,
  // only while the panel is up and each canvas is on screen.
  const LED = [[2, 8, 16], [12, 62, 98], [26, 168, 214], [96, 234, 255], [228, 251, 255]];
  const live = new Set();
  let pointer = null; // the cursor in page px, for their eyes
  addEventListener('pointermove', (e) => { pointer = [e.clientX, e.clientY]; }, { passive: true });
  document.addEventListener('mouseleave', () => { pointer = null; });
  const ACT_SECS = { hype: 2.8, upset: 3.4, wave: 3.1, remind: 3.1, motivate: 3.1 };
  const POSES = {
    think: (t) => ({ arms: 1, tl: [-0.08, 0.5 + Math.sin(t * 2) * 0.03], tr: [0.98, 0.34], mouth: Math.sin(t * 0.9) > 0.6 ? 'o' : 'flat', brow: 'raised' }),
    concerned: () => ({ arms: 0.7, tl: [-0.45, 0.95], tr: [0.45, 0.95], mouth: 'frown', brow: 'raised' }),
  };
  // A Roamie on a canvas of w×h CSS px: the one on screen at half scale (the app's unit, every dot half size), so
  // each size shows its own art (the full face, the small one, the pointer) at its real size next to the others.
  const ZOOM = 0.5, UNIT = 340;
  function liveRoamie(canvas, w, h, { look = 'clu', y = 0.56, form = 'default' } = {}) {
    if (!window.Roamie?.ditherKit) return null;
    const dpr = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
    const ctx = canvas.getContext('2d');
    const z = ZOOM, unit = UNIT;
    w /= z; h /= z;
    const env = {
      w, h, dpr, t: 0, unit, transparent: true, spawn: { x: w / 2, y: h * y },
      safe: { left: 0, right: 0, top: 0, bottom: 0 }, mouse: { x: w / 2, y: h * y, inside: false, active: false }, sleepy: 0, reduced: REDUCED.matches,
    };
    let K = null, clock = 0, actUntil = 0;
    const me = {
      pose: null, look, form,
      kit: Roamie.ditherKit({
        id: 'panel', label: 'Panel', matrix: true, pixel: 1.3, glow: 0.55, speed: 80, pal: LED,
        // busy: no acts of its own; pose: whatever's going on, except while it's acting something out.
        plugin: (kit) => { K = kit; return { busy: () => true, pose: () => (clock < actUntil ? null : POSES[me.pose]?.(clock) ?? null) }; },
      }).create(env),
      act(name) { if (!K || REDUCED.matches) return; K.startAct(name); actUntil = clock + (ACT_SECS[name] ?? 3); },
      setLook(l) { if (l === me.look) return; me.look = l; me.kit.setLook(l); },
      setForm(f) { if (f === me.form) return; me.form = f; me.kit.setForm(f); },
      appear(v = 'materialize') { me.kit.appear(REDUCED.matches ? 'crt' : v, w / 2, h * y); },
      step(dt) {
        clock += dt; env.t += dt; env.reduced = REDUCED.matches;
        // Eyes on the cursor, wherever it is in the panel; looking ahead when it's away.
        const r = canvas.getBoundingClientRect();
        if (pointer) Object.assign(env.mouse, { x: (pointer[0] - r.left) / z, y: (pointer[1] - r.top) / z, inside: true, active: true });
        else Object.assign(env.mouse, { x: w * 1.6, y: h * y, inside: true, active: true });
        me.kit.update(dt, env);
        ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.setTransform(dpr * z, 0, 0, dpr * z, 0, 0);
        ctx.save(); me.kit.draw(ctx, env); ctx.restore();
      },
    };
    me.kit.setLook(look); me.kit.setForm(form); me.kit.resize(env);
    me.kit.mover.anchor = { x: w / 2, y: h * y, r: 1.5 };
    me.kit.vanish(null, true);
    live.add({ me, canvas });
    return me;
  }
  let lastFrame = 0;
  function loop(now) {
    requestAnimationFrame(loop);
    const dt = Math.min(1 / 30, (now - (lastFrame || now)) / 1000); lastFrame = now;
    if (document.hidden || $('frame').classList.contains('shut')) return;
    for (const { me, canvas } of live) if (canvas.isConnected && canvas.offsetParent) me.step(dt);
  }
  requestAnimationFrame(loop);

  // The header's Roamie: your look, reacting to what's going on. A short line beside it when something changes.
  // The same size and detail as the look tiles (fewer dots than that and the faces turn to noise).
  const avatar = liveRoamie($('avatar'), 100, 74, { y: 0.55 });
  const QUIPS = { clu: 'I am here.', malvex: 'Ah. You again.', isha: 'Hi you. I missed you.' }; // companions.mjs greetings
  let quipTimer = 0, seen = { look: null, update: null, opened: 0 };
  function quip(text, secs = 2.6) {
    const q = $('saying'), n = $('by');
    clearTimeout(quipTimer);
    q.textContent = text; q.classList.add('on'); n.classList.add('quiet');
    quipTimer = setTimeout(() => { q.classList.remove('on'); n.classList.remove('quiet'); }, secs * 1000);
  }
  function react() {
    if (!avatar) return;
    avatar.pose = state.busy ? 'think' : state.status.state === 'off' ? 'concerned' : null;
    if (seen.look && state.look !== seen.look) { avatar.setLook(state.look); avatar.act('wave'); quip(QUIPS[state.look] ?? 'Hi!'); }
    else avatar.setLook(state.look);
    avatar.setForm(state.size);
    if (state.update.available && state.update.available !== seen.update && seen.look) { avatar.act('hype'); quip(`CLU ${state.update.available} is here!`); }
    seen.look = state.look; seen.update = state.update.available;
  }

  // ---------------------------------------------------------------- Home
  function home() {
    const u = state.update;
    const mac = state.os === 'mac';
    return [
      el('div', { className: 'group' },
        el('h2', { className: 'sr-only', textContent: 'Actions' }),
        el('div', { className: 'actions' },
          // askKeys: the type-to-ask shortcut (a tap of two modifier keys), so it can be learnt from the button.
          btn('Ask', () => act('ask', true), { kind: u.available ? 'ghost' : 'primary', k: 'ask', disabled: state.busy,
            aria: state.askKeys ? `Ask ${state.name}, or tap ${state.askKeys} anywhere` : `Ask ${state.name}`, title: state.askKeys ? `Or tap ${state.askKeys} anywhere` : null }),
          btn('Show list', () => act('list', true), { k: 'list' }),
          state.snap ?? mac ? btn('Ask about an area', () => act('snap', true), { k: 'snap' }) : null,
          state.busy ? btn('Stop', () => act('stop'), { k: 'stop' }) : btn('New chat', () => act('new'), { k: 'new', disabled: !state.canNew, aria: 'Start a new conversation' }),
          mac ? null : btn(`Show ${state.name}`, () => act('show', true), { k: 'show' }))),
      state.recentActivity === false ? null : recentList(),
      usageGroup(),
    ].flat();
  }
  // Tokens used over time: today's input, output and cache hits, the last week as bars, and the 7- and 30-day
  // totals. From usage.jsonl in the data folder, which only ever holds counts and timings.
  function usageGroup() {
    const u = state.usage ?? state.usageTotals?.month;
    if (!u || (!u.requests && !u.tokens)) return null;
    const card = (name, value) => el('div', { className: 'usage-card' },
      el('span', { className: 'k', textContent: name }),
      el('span', { className: 'v', textContent: value }));
    const days = (state.usageHistory ?? []).slice(-7);
    const max = Math.max(1, ...days.map((d) => d.tokens));
    const week = state.usageTotals?.week, month = state.usageTotals?.month;
    const totals = week && month ? `7 days ${tokens(week.tokens)} · 30 days ${tokens(month.tokens)}` : state.usage ? 'Today' : '30 days';
    // The week as one row of short columns, so Recent keeps its room on Home; each day's count is in its tooltip.
    const day = (d) => {
      const name = new Date(`${d.day}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short' }), said = `${name}: ${tokens(d.tokens)} tokens`;
      const bar = el('span', { className: 'usage-bar' });
      bar.style.height = d.tokens ? `${Math.max(8, Math.round((d.tokens / max) * 100))}%` : '0';
      return el('li', { className: 'usage-day', 'data-tip': said },
        el('span', { className: 'usage-track', 'aria-hidden': 'true' }, bar),
        el('span', { className: 'd', 'aria-hidden': 'true', textContent: name.slice(0, 2) }),
        el('span', { className: 'sr-only', textContent: said }));
    };
    return el('div', { className: 'group usage-group' },
      el('div', { className: 'usage-row' },
        el('div', { className: 'ghead' }, el('h2', { textContent: 'Tokens' }), el('p', { textContent: totals })),
        days.some((d) => d.tokens) ? el('ul', { className: 'usage-week', 'aria-label': 'Tokens used each day, last 7 days' }, days.map(day)) : null),
      el('div', { className: 'usage-cards' },
        card('Input', tokens(u.input)),
        card('Output', tokens(u.out)),
        card('Cache hits', tokens(u.cacheRead)),
        card('Requests', String(u.requests))));
  }
  function recentList() {
    const { box, nav } = paged('recent', state.recent, (r) => el('li', { className: `item ${r.kind}` },
      el('span', { className: 'mark', 'aria-hidden': 'true' }),
      el('span', { className: 'text', dir: 'auto', textContent: r.kind === 'ask' ? `“${r.text}”` : r.text, title: r.text }),
      el('span', { className: 'meta', textContent: ago(r.at) })), { label: 'Recent' });
    return [
      el('div', { className: 'group paged' }, el('div', { className: 'ghead' }, el('h2', { textContent: 'Recent' })), box),
      foot(null, nav),
    ];
  }

  // ---------------------------------------------------------------- pages of a long list
  // As many rows as fit (measured after drawing, see fit()), the rest a page away with the arrows in the footer.
  const EMPTY = 'Nothing yet…';
  // pin: the index of a row that must stay in view (an open key field), whatever page that puts it on.
  function paged(key, items, row, { label, empty = EMPTY, id, pin = -1 } = {}) {
    const per = ui.per[key] ?? 8, pages = Math.max(1, Math.ceil(items.length / per));
    if (pin >= 0) ui.pg[key] = Math.floor(pin / per);
    const pg = ui.pg[key] = Math.min(Math.max(0, ui.pg[key] ?? 0), pages - 1);
    const shown = items.slice(pg * per, pg * per + per);
    const box = el('div', { className: 'pagebox', 'data-pager': key, id },
      shown.length ? el('ul', { className: 'list', 'aria-label': label }, shown.map(row)) : el('p', { className: 'empty', textContent: empty }));
    return { box, nav: pages > 1 ? pager(key, pg, pages, label) : null };
  }
  function pager(key, pg, pages, label) {
    const go = (d) => {
      ui.pg[key] = pg + d; disarm();
      // Keep focus on an arrow that still works at the end of the list.
      const edge = pg + d === 0 || pg + d === pages - 1;
      refresh(`${key}:${edge ? (d < 0 ? 'next' : 'prev') : d < 0 ? 'prev' : 'next'}`);
    };
    return el('div', { className: 'pager', role: 'group', 'aria-label': `${label}: page ${pg + 1} of ${pages}` },
      btn('‹', () => go(-1), { kind: 'ghost mini', k: `${key}:prev`, disabled: pg === 0, aria: 'Previous page' }),
      el('span', { className: 'pnum', textContent: `${pg + 1} / ${pages}`, 'aria-hidden': 'true' }),
      btn('›', () => go(1), { kind: 'ghost mini', k: `${key}:next`, disabled: pg === pages - 1, aria: 'Next page' }));
  }
  // The page's footer: something about the whole list on the left, the arrows on the right; none when both are empty.
  const foot = (left, nav, id) => (left || nav ? el('div', { className: 'pfoot', id }, el('div', { className: 'pfoot-l' }, left), nav) : null);
  // How many rows fit in each list's box now; true when that changed (so it's drawn again). A plain row sets the
  // size; a taller one (an open key field, a note under the row) takes its extra room off the page.
  function fit() {
    let changed = false;
    for (const box of document.querySelectorAll(`#pane-${tab} .pagebox`)) {
      const rows = [...box.querySelectorAll('.list > li')].filter((r) => r.offsetHeight > 0); // not one being removed (hidden)
      if (!rows.length || !box.clientHeight) continue;
      const open = (r) => r.classList.contains('open');
      const shut = rows.filter((r) => !open(r));
      const unit = Math.min(...(shut.length ? shut : rows).map((r) => r.offsetHeight));
      const over = (list) => list.reduce((n, r) => n + Math.max(0, r.offsetHeight - unit), 0);
      // Regression: a taller row on one page (Ollama's note) made that page smaller, which moved every page and showed
      // rows twice. For the same box, the size without open rows only ever shrinks, so the pages hold still.
      const k = box.dataset.pager, h = box.clientHeight, seen = ui.base[k];
      let base = Math.floor((h - over(shut)) / unit);
      if (seen?.h === h && seen.unit === unit) base = Math.min(base, seen.n);
      ui.base[k] = { h, unit, n: base };
      const per = Math.max(3, base - Math.ceil(over(rows.filter(open)) / unit));
      if (per !== ui.per[box.dataset.pager]) { ui.per[box.dataset.pager] = per; changed = true; }
    }
    return changed;
  }

  // ---------------------------------------------------------------- Memory
  // Two tabs, What I remember and Commitments, each a page at a time; Get to know me at the end of the tab row.
  function memory() {
    const on = ['commits', 'companions', 'working', 'diary', 'suggest'].includes(ui.mtab) ? ui.mtab : 'facts';
    const ns = state.suggest?.count ?? 0;
    const nw = state.workingNotes?.notes.length ?? 0;
    return [
      el('div', { className: 'mhead' },
        tabRow('Memory', 'mem-panel', [['facts', 'What I remember'], ['working', nw ? `Working notes ${nw}` : 'Working notes'], ['diary', 'Diary'], ['suggest', ns ? `Suggestions ${ns}` : 'Suggestions'], ['commits', 'Commitments'], ['companions', 'Companions']], on, (id) => { ui.mtab = id; }),
        link('Get to know me', () => act('intro', true), { k: 'intro', disabled: state.intro })),
      ...(on === 'commits' ? commitList() : on === 'suggest' ? suggestList() : on === 'companions' ? companionList() : on === 'working' ? workingList() : on === 'diary' ? diaryPage() : factList()),
    ];
  }
  // ---------------------------------------------------------------- Abilities
  // What I can do beyond talking, a tab each: skills I know, apps I'm connected to, and what I do on my own.
  const ABILITY_TABS = [['skills', 'Skills'], ['connections', 'Connections'], ['routines', 'Routines'], ['tools', 'Tools'], ['activity', 'Activity'], ['evolution', 'Evolution']];
  function abilitiesPage() {
    const t = pageTab('abilities', ABILITY_TABS);
    const head = el('div', { className: 'mhead' }, tabRow('Abilities', 'ab-panel', ABILITY_TABS, t, (id) => { ui.tabs.abilities = id; }));
    const { body, foot: end } = t === 'connections' ? connectionsTab() : t === 'routines' ? routinesTab() : t === 'tools' ? toolsTab() : t === 'activity' ? activityTab() : t === 'evolution' ? evolutionTab() : skillList();
    return [head, tabPanel('ab-panel', t, ...body), end];
  }
  // CLU: every tool I have (the original's Agents > Tools): what it does, who uses it, how it has gone, and a switch.
  // A tool switched off is neither offered to the model nor run, for CLU or for agents (the sidecar enforces it).
  function toolsTab() {
    const all = state.tools?.list ?? [];
    const k = ui.toolShow === 'off' ? all.filter((x) => !x.on) : ui.toolShow === 'used' ? all.filter((x) => x.runs || x.refused) : all;
    const use = (x) => [
      x.runs ? `${x.runs} run${x.runs === 1 ? '' : 's'}${x.failed ? `, ${x.failed} failed` : ''}` : 'Not used yet',
      x.refused ? `${x.refused} refused` : '',
      x.lastAt ? `last ${ago(x.lastAt)}: ${x.lastOk ? (x.lastText || 'done') : 'failed'}` : '',
      x.by?.length ? `agents: ${x.by.join(', ')}` : '',
    ].filter(Boolean).join(' · ');
    const { box, nav } = paged('tools', k, (x) => el('li', { className: `item mem${x.on ? '' : ' off'}` },
      el('span', { className: 'text', dir: 'auto', title: x.desc }, x.name, el('small', { textContent: x.desc }), el('small', { className: x.lastOk === false ? 'late' : '', textContent: use(x) })),
      el('span', { className: 'row-btns' }, x.always ? el('small', { textContent: 'Always on' })
        : link(x.on ? 'Turn off' : 'Turn on', () => act(`tool:${x.on ? 'off' : 'on'}:${x.name}`), { k: `tool:sw:${x.name}`, aria: `${x.on ? 'Turn off' : 'Turn on'} the ${x.name} tool` }))),
    { label: 'Tools', empty: ui.toolShow === 'off' ? 'Every tool is on.' : 'No tool has run yet.' });
    const off = all.filter((x) => !x.on).length;
    return { body: [
      el('p', { className: 'why wrap', textContent: 'Every tool I can use. One that is turned off is never offered to me or run, for me or for a background agent.' }),
      picks('Show', [['all', 'All'], ['used', 'Used'], ['off', off ? `Off ${off}` : 'Off']], ui.toolShow ?? 'all', (v) => { ui.toolShow = v; ui.pg.tools = 0; render(); }, 'toolshow'),
      el('div', { className: 'group paged' }, box)],
    foot: foot(el('p', { className: 'usage', textContent: `${all.length} tools · ${all.length - off} on` }), nav) };
  }
  // CLU: the activity record (the original's Agents > Activity): each tool run and switch change, newest first, with
  // filters and a check that the hash-chained record is intact. Only a tool name and a file, app or site at most.
  const REC_KIND = { 'tool.ok': 'Done', 'tool.failed': 'Failed', 'tool.refused': 'Refused', 'permission.tool-switch': 'Switch' };
  const whoOf = (a) => (a === 'clu' ? 'CLU' : a === 'owner' ? 'You' : a.startsWith('agent:') ? a.slice(6) : a);
  function activityTab() {
    const t = state.tools ?? { activity: [] };
    const q = (ui.actQ ?? '').toLowerCase();
    const k = (t.activity ?? []).filter((e) => (ui.actKind === 'failed' ? e.kind === 'tool.failed' || e.kind === 'tool.refused' : ui.actKind === 'switch' ? e.kind === 'permission.tool-switch' : ui.actKind === 'tool' ? e.kind.startsWith('tool.') : true)
      && (ui.actWho === 'clu' ? e.actor === 'clu' : ui.actWho === 'agents' ? e.actor.startsWith('agent:') : true)
      && (!q || `${e.subject} ${e.text} ${whoOf(e.actor)}`.toLowerCase().includes(q)));
    const { box, nav } = paged('activity', k, (e) => el('li', { className: 'item mem' },
      el('span', { className: 'text', dir: 'auto' }, `${e.subject}${e.text ? `: ${e.text}` : ''}`,
        el('small', { className: e.kind === 'tool.ok' || e.kind === 'permission.tool-switch' ? '' : 'late', textContent: `${REC_KIND[e.kind] ?? e.kind} · ${whoOf(e.actor)} · #${e.seq} · ${stamp(e.ts)}` }))),
    { label: 'Activity record', empty: t.activity?.length ? 'Nothing matches.' : 'Nothing yet. Each tool I or an agent run is recorded here.' });
    const v = t.verify;
    return { body: [
      el('p', { className: 'why wrap', textContent: t.recording === false ? 'Recent activity is off (General), so tool runs aren\'t being recorded; switch changes still are.' : 'Every tool run by me or an agent, and every switch you change. Only the tool and a file, app or site name; never what was typed or found.' }),
      picks('Kind', [['all', 'All'], ['tool', 'Tool runs'], ['failed', 'Failed'], ['switch', 'Switches']], ui.actKind ?? 'all', (x) => { ui.actKind = x; ui.pg.activity = 0; render(); }, 'actkind'),
      picks('Who', [['all', 'Anyone'], ['clu', 'CLU'], ['agents', 'Agents']], ui.actWho ?? 'all', (x) => { ui.actWho = x; ui.pg.activity = 0; render(); }, 'actwho'),
      el('div', { className: 'find' }, el('span', { className: 'px field' }, el('input', { type: 'search', id: 'find-activity', value: ui.actQ ?? '', placeholder: 'Search the record', 'aria-label': 'Search the activity record', autocomplete: 'off',
        on: { input: (ev) => { ui.actQ = ev.target.value; ui.pg.activity = 0; clearTimeout(ui.actT); ui.actT = setTimeout(() => { render('find-activity'); const f = $('find-activity'); f?.setSelectionRange(f.value.length, f.value.length); }, 250); } } }))),
      el('div', { className: 'group paged' }, box),
      v ? el('p', { className: v.ok ? 'usage wrap' : 'late wrap', role: 'status', textContent: `${v.message} (checked ${stamp(v.at)})` }) : null],
    foot: foot(link('Check the record', () => act('tools:verify'), { k: 'tools:verify', aria: 'Check the activity record has not been changed' }), nav) };
  }
  // CLU Project Evolve: what I'm developing for myself, what waits for your OK, the abilities I made and how they do.
  // Every button is one of the owner's evolve:* actions; the sidecar refuses anything else from the model.
  const EV_LEVELS = [['1', 'Observe'], ['2', 'Experiment'], ['3', 'Activate'], ['4', 'Change CLU']];
  const EV_STATUS = { observed: 'Noticed', planned: 'Planned', generating: 'Writing', testing: 'Testing', repairing: 'Repairing', verified: 'Passed its tests', proposed: 'Waiting for review', activated: 'Switched on', disabled: 'Off', applied: 'Applied', 'rolled-back': 'Rolled back', rejected: 'Discarded', failed: 'Failed', cancelled: 'Cancelled', interrupted: 'Interrupted' };
  function evolutionTab() {
    const e = state.evolution;
    if (!e) return { body: [el('p', { className: 'empty', textContent: 'Evolution isn\'t available.' })], foot: null };
    const testLine = (a) => a.tests.map((x) => `${x.ok ? '✓' : '✗'} ${x.name}${x.detail ? `: ${x.detail}` : ''}`).join(' · ');
    const waiting = [
      ...e.waiting.map((a) => el('li', { className: 'item mem' },
        el('span', { className: 'text', dir: 'auto' }, `New ability “${a.plan?.name ?? a.goal}”`, el('small', { textContent: a.plan?.solution || a.goal }),
          el('small', { textContent: a.plan?.network?.length ? `Network: only ${a.plan.network.join(', ')}` : 'No network' }), el('small', { textContent: testLine(a) })),
        el('span', { className: 'row-btns' }, link('Switch on', () => act(`evolve:approve:${a.id}`), { k: `evolve:approve:${a.id}`, aria: `Switch on ${a.plan?.name ?? a.goal}` }),
          armed('Discard', 'Confirm', `evolve:reject:${a.id}`, `evolve:reject:${a.id}`, `Discard ${a.plan?.name ?? a.goal}`)))),
      ...e.proposals.map((a) => el('li', { className: 'item mem' },
        el('span', { className: 'text', dir: 'auto' }, `Change to CLU: ${a.goal}`, el('small', { textContent: `Files: ${a.plan?.files?.join(', ') || '—'}` }), el('small', { textContent: testLine(a) }),
          el('details', {}, el('summary', { textContent: 'Show the change' }), el('pre', { className: 'wrap', textContent: a.diff || '(the diff file is missing)' }))),
        el('span', { className: 'row-btns' }, armed('Apply', 'Apply on a new branch', `evolve:apply:${a.id}`, `evolve:apply:${a.id}`, `Apply the change: ${a.goal}`),
          armed('Discard', 'Confirm', `evolve:reject:${a.id}`, `evolve:reject:${a.id}`, `Discard the change: ${a.goal}`)))),
      ...e.applied.map((a) => el('li', { className: 'item mem' },
        el('span', { className: 'text', dir: 'auto' }, `Applied: ${a.goal}`, el('small', { textContent: `On the branch ${a.branch}` })),
        el('span', { className: 'row-btns' }, armed('Roll back', 'Delete the branch', `evolve:revert:${a.id}`, `evolve:revert:${a.id}`, `Roll back: ${a.goal}`)))),
    ];
    const skills = e.skills.map((x) => el('li', { className: `item mem${x.enabled ? '' : ' off'}` },
      el('span', { className: 'text', dir: 'auto', title: x.description }, `${x.name} ${x.version}`, el('small', { textContent: x.description }),
        el('small', { className: x.verdict === 'failing' || x.regression || x.stoppedBy ? 'late' : '', textContent: [
          x.runs ? `${x.runs} run${x.runs === 1 ? '' : 's'}${x.failed ? `, ${x.failed} failed` : ''}` : 'Not used yet', x.verdict && x.verdict !== 'not enough runs' ? x.verdict : '',
          x.regression ? `worse than ${x.regression.from}` : '', x.stoppedBy === 'failures' ? 'switched off after repeated failures' : x.stoppedBy === 'integrity' ? 'switched off: its files changed' : '',
          x.network?.length ? `network: ${x.network.join(', ')}` : 'no network'].filter(Boolean).join(' · ') })),
      el('span', { className: 'row-btns' },
        link(x.enabled ? 'Turn off' : 'Turn on', () => act(`evolve:${x.enabled ? 'disable' : 'enable'}:${x.name}`), { k: `evolve:sw:${x.name}`, aria: `${x.enabled ? 'Turn off' : 'Turn on'} ${x.name}` }),
        x.versions.indexOf(x.version) > 0 ? armed('Roll back', 'Confirm', `evolve:rollback:${x.name}`, `evolve:rollback:${x.name}`, `Roll back ${x.name}`) : null,
        armed('Remove', 'Confirm', `evolve:remove:${x.name}`, `evolve:remove:${x.name}`, `Remove ${x.name}`))));
    const recent = e.recent.map((a) => el('li', { className: 'item mem' },
      el('span', { className: 'text', dir: 'auto' }, a.goal, el('small', { className: a.status === 'failed' ? 'late' : '', textContent: `${EV_STATUS[a.status] ?? a.status} · ${a.kind}${a.repairs ? ` · ${a.repairs} repair${a.repairs === 1 ? '' : 's'}` : ''} · ${stamp(a.at)}` }),
        a.tests.length ? el('small', { textContent: testLine(a) }) : null)));
    const list = (items, empty) => (items.length ? el('ul', { className: 'list' }, ...items) : el('p', { className: 'empty', textContent: empty }));
    return { body: [
      el('p', { className: 'why wrap', textContent: 'When I meet something I can\'t do, I can plan, build and test a new ability for myself. Nothing is switched on, and nothing about me changes, without your OK.' }),
      picks('How far I may go', EV_LEVELS, String(e.level), (v) => act(`evolve:level:${v}`), 'evlevel'),
      toggle('Paused', e.working ? `Working on: ${e.working}` : 'Pausing stops anything under way and starts nothing new.', !!e.paused, () => act(e.paused ? 'evolve:resume' : 'evolve:pause'), 'evpause'),
      el('p', { className: e.sandbox.ok ? 'usage wrap' : 'late wrap', role: 'status', textContent: e.sandbox.ok ? 'New abilities are tested and run in a sandbox on this computer.' : `On this computer I can plan and learn, but not build or run new abilities: ${e.sandbox.reason}.` }),
      group('Waiting for you', null, null, list(waiting, 'Nothing is waiting for your OK.')),
      group('Abilities I made', null, null, list(skills, 'None yet. Ask me to develop one: “Develop the capability to…”.')),
      group('Recent work', null, null, list(recent, 'Nothing yet.')),
      el('p', { className: 'usage wrap', textContent: e.summary }),
      el('p', { className: e.journal?.ok ? 'usage wrap' : 'late wrap', textContent: e.journal?.ok ? 'The evolution journal is intact.' : `The evolution journal doesn't check out: ${e.journal?.message ?? ''}` })],
    foot: foot(el('p', { className: 'usage', textContent: `${e.skills.length} abilit${e.skills.length === 1 ? 'y' : 'ies'} I made · level ${e.level}` })) };
  }
  // How-tos I learned (by asking me to remember how, or on my own after a long task that worked). View opens the file;
  // Remove, like the other Abilities tabs (Forget is for what I remember about them).
  function skillList() {
    const k = state.skills ?? [];
    const { box, nav } = paged('skills', k, (x) => el('li', { className: 'item mem' },
      el('span', { className: 'text', dir: 'auto', title: x.description }, x.name, el('small', { textContent: x.description })),
      el('span', { className: 'row-btns' },
        link('View', () => act(`skill:view:${x.slug}`, true), { k: `skill:view:${x.slug}`, aria: `View the skill ${x.name}` }),
        armed('Remove', 'Confirm', `skill:forget:${x.slug}`, `skill:forget:${x.slug}`, `Remove the skill ${x.name}`))),
    { label: 'Skills', empty: `None yet. Say “remember how to do this” after I've done something.` });
    return { body: [el('div', { className: 'group paged' }, box)], foot: foot(k.length ? el('p', { className: 'usage', textContent: `${k.length} skill${k.length === 1 ? '' : 's'}` }) : null, nav) };
  }
  // CLU 2: the companions' own memory (companions.mjs): what each remembers from talking with you, what CLU told ISHA
  // about you (the only thing of CLU's memory she gets), and their recent private talks with CLU. Each can be forgotten.
  function companionList() {
    const c = state.companions ?? {};
    const row = (who, x, label) => el('li', { className: 'item mem' },
      el('span', { className: 'text', dir: 'auto', textContent: x.text, title: `${label}: ${x.text}` }),
      el('span', { className: 'row-btns icons' }, iconArmed('x', 'Forget', `companion:forget:${who}:${x.id}`, `companion:forget:${who}:${x.id}`, `Forget: ${x.text}`)));
    const list = (who, items, label, empty) => group(label, null, null,
      items.length ? el('ul', { className: 'list' }, ...items.slice().reverse().map((x) => row(who, x, label))) : el('p', { className: 'empty', textContent: empty }));
    return [el('div', { className: 'group', role: 'tabpanel', id: 'mem-panel', 'aria-labelledby': 'tab-companions' },
      list('isha', c.isha?.fromClu ?? [], 'What CLU told ISHA about you', 'Nothing yet. When ISHA asks about you, CLU tells her a little (never keys, health, money or addresses).'),
      list('isha', c.isha?.notes ?? [], 'What ISHA remembers', 'Nothing yet.'),
      list('malvex', c.malvex?.notes ?? [], 'What MALVEX remembers', 'Nothing yet. MALVEX gets nothing from CLU\'s memory.'),
      group('Their talks with CLU', 'Every word, who said it and when. Only you see these; no model reads them.', null,
        ...talkBrowser(),
        toggle('Talks while you\'re away', 'Now and then, CLU talks with one of them for a minute when you\'ve been away a while.', state.companionChats !== false, () => act('companionchats'), 'companionchats')))];
  }
  // CLU 2: CLU's private talks with ISHA and MALVEX, word for word (the sidecar's transcripts): a list to search and page
  // through, newest first, and one talk open at a time, its lines in order. The summary (what they remember of it) is
  // shown apart from the words.
  const NAME = { clu: 'CLU', isha: 'ISHA', malvex: 'MALVEX' };
  const stamp = (at) => (at ? new Date(at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '');
  const ENDED = { interrupted: 'Cut short when you came back', failed: 'Stopped by an error' };
  function talkBrowser() {
    const t = state.talks;
    if (!t) return [el('p', { className: 'empty', textContent: 'None yet.' })];
    if (t.open) {
      const o = t.open;
      return [
        el('div', { className: 'talk-head' },
          el('p', { className: 'wrap', textContent: `CLU and ${NAME[o.with]} · ${stamp(o.startedAt)} · ${o.count} line${o.count === 1 ? '' : 's'}${ENDED[o.ended] ? ` · ${ENDED[o.ended]}` : ''}` }),
          el('span', { className: 'row-btns' }, link('Back', () => act('talks:close'), { k: 'talks:close', aria: 'Back to the list of talks' }),
            armed('Delete', 'Confirm', `talks:delete:${o.id}`, `talks:delete:${o.id}`, `Delete this talk with ${NAME[o.with]}`))),
        o.summary ? el('p', { className: 'why wrap talk-sum', textContent: `Summary: ${o.summary}` }) : null,
        el('ol', { className: 'list transcript', 'aria-label': `Transcript of CLU and ${NAME[o.with]}` }, ...o.lines.map((l) => el('li', { className: 'item mem line' },
          el('span', { className: 'text', dir: 'auto' }, el('b', { textContent: `${NAME[l.speaker] ?? l.speaker}` }), l.at ? el('small', { textContent: ` ${stamp(l.at)}` }) : null, el('span', { className: 'said', textContent: ` ${l.text}` }))))),
      ];
    }
    const pages = Math.max(1, Math.ceil(t.total / t.per));
    const search = el('div', { className: 'find' }, el('span', { className: 'px field' },
      el('input', { type: 'search', id: 'find-talks', value: t.q, placeholder: 'Search their talks', 'aria-label': 'Search the talks', autocomplete: 'off', spellcheck: false,
        // The panel doesn't redraw under a field being typed in: the field lets go until the results are drawn, then has focus again.
        on: { keydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); ui.talkFocus = e.target.value.trim(); act(`talks:q:${encodeURIComponent(e.target.value.trim())}`); e.target.blur(); } else if (e.key === 'Escape' && e.target.value) { e.preventDefault(); e.stopPropagation(); e.target.value = ''; ui.talkFocus = ''; act('talks:q:'); e.target.blur(); } } } })));
    // Only once the results for what was asked are drawn (a redraw before then mustn't take focus back and hold them off).
    if (ui.talkFocus != null && t.q === ui.talkFocus) setTimeout(() => { const f = $('find-talks'); if (f && document.activeElement !== f && ui.talkFocus != null) { ui.talkFocus = null; f.focus(); f.setSelectionRange(f.value.length, f.value.length); } }, 0);
    return [
      picks('Talks with', [['all', 'All'], ['isha', 'ISHA'], ['malvex', 'MALVEX']], t.who, (x) => act(`talks:who:${x}`), 'talks-who'),
      search,
      t.items.length ? el('ul', { className: 'list' }, ...t.items.map((x) => el('li', { className: 'item mem' },
        el('span', { className: 'text', dir: 'auto', title: x.preview }, `${NAME[x.with]} · ${stamp(x.startedAt)}`, el('small', { textContent: `${x.count} line${x.count === 1 ? '' : 's'} · ${x.summary || x.preview}` })),
        el('span', { className: 'row-btns' }, link('Read', () => act(`talks:open:${x.id}`), { k: `talks:open:${x.id}`, aria: `Read the talk with ${NAME[x.with]} from ${stamp(x.startedAt)}` })))))
        : el('p', { className: 'empty', textContent: t.q ? `No talk with "${t.q}".` : 'None yet.' }),
      t.total > t.per ? el('div', { className: 'pfoot' }, el('div', { className: 'pfoot-l' }, el('p', { className: 'usage', textContent: `${t.total} talks · page ${t.page + 1} of ${pages}` })),
        el('span', { className: 'links' }, link('Newer', () => act(`talks:page:${t.page - 1}`), { k: 'talks:prev', disabled: t.page === 0 }), link('Older', () => act(`talks:page:${t.page + 1}`), { k: 'talks:next', disabled: t.page + 1 >= pages }))) : null,
    ];
  }
  // CLU: the memory browser and editor, ported from the original CLU's Memory → Browse (desktop shell): kinds, a
  // category, search, Add memory; each memory pinned or not, opened in the editor (title, what happened, when, people,
  // places, category, how sure, importance, pinned), with where it came from and its earlier versions. Saving goes to the
  // sidecar (panel_memory), which checks every field and keeps the version before as a revision.
  const memText = (x) => `${x.title ? `${x.title}: ` : ''}${x.text}`;
  const memMeta = () => state.memoryKinds ?? { categories: [], allCategories: [], kinds: [], certainty: [], importance: [] };
  const draftOf = (x) => ({ title: x?.title ?? '', text: x?.text ?? '', when: x?.when ?? '', people: (x?.people ?? []).join(', '), places: (x?.places ?? []).join(', '),
    category: x?.category ?? 'core_fact', certainty: x?.certainty ?? 'recollection', importance: String(x?.importance ?? 0), pinned: !!x?.pinned });
  function memEditor() {
    const id = ui.memEdit, x = id === 'new' ? null : state.facts.find((f) => f.id === id);
    if (id !== 'new' && !x) { ui.memEdit = null; return null; }
    const d = (ui.memDraft ??= draftOf(x)), meta = memMeta();
    const input = (k, label, o = {}) => el('label', { className: 'memf' }, el('span', {}, label), el('span', { className: 'px field' },
      el(o.area ? 'textarea' : 'input', { id: `mem-${k}`, value: d[k], 'aria-label': label, placeholder: o.placeholder ?? '', maxLength: o.max ?? 200, rows: o.area ? 4 : undefined, autocomplete: 'off',
        on: { input: (e) => { d[k] = e.target.value; } } })));
    const select = (k, label, opts) => el('label', { className: 'memf' }, el('span', {}, label), el('span', { className: 'px field select' },
      el('select', { id: `mem-${k}`, 'aria-label': label, on: { change: (e) => { d[k] = e.target.value; } } },
        ...opts.map((o) => el('option', { value: String(o.id), textContent: o.label, selected: String(o.id) === d[k] })))));
    const save = () => {
      if (!d.text.trim()) { note('A memory needs some text.', true); return $('mem-text')?.focus(); }
      ui.memSaved = { id, draft: { ...d } };
      send({ type: 'panel_memory', op: id === 'new' ? 'add' : 'update', id: id === 'new' ? undefined : id, fromWorking: id === 'new' ? ui.memFromWorking ?? undefined : undefined, fromDiary: id === 'new' ? ui.memFromDiary ?? undefined : undefined,
        fields: { title: d.title, text: d.text, when: d.when, people: d.people, places: d.places, category: d.category, certainty: d.certainty, importance: Number(d.importance), pinned: d.pinned } });
      ui.memEdit = null; ui.memDraft = null; ui.memFromWorking = null; ui.memFromDiary = null; if (id !== 'new') act('fact:close'); render('memadd');
    };
    const cancel = () => { ui.memEdit = null; ui.memDraft = null; ui.memFromWorking = null; ui.memFromDiary = null; if (id !== 'new') act('fact:close'); render('memadd'); };
    const open = state.memoryOpen?.id === id ? state.memoryOpen : null;
    const when = (t) => (t ? new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
    return el('div', { className: 'group memedit', role: 'form', 'aria-label': id === 'new' ? 'Add memory' : 'Edit memory' },
      el('div', { className: 'ghead' }, el('p', { className: 'wrap', textContent: id === 'new' ? 'Add memory' : 'Edit memory' })),
      input('title', 'Title', { placeholder: 'e.g. Met Riya at the college fest' }),
      input('text', 'What happened (your words)', { area: true, max: 4000 }),
      input('when', 'When did it happen?', { placeholder: 'e.g. March 2018, around 2019, or leave empty', max: 80 }),
      x?.when ? el('p', { className: 'why wrap', textContent: x.whenLabel === 'not read as a date' ? 'Saved as written; not read as a date, so it isn\'t on the timeline.' : `Read as ${x.whenLabel}.` }) : null,
      input('people', 'People', { placeholder: 'comma separated', max: 600 }),
      input('places', 'Places', { placeholder: 'comma separated', max: 600 }),
      select('category', 'Category', meta.categories),
      select('certainty', 'How sure?', meta.certainty),
      select('importance', 'Importance', meta.importance),
      toggle('Pinned', 'Always in what CLU knows about you, whatever you talk about.', d.pinned, () => { d.pinned = !d.pinned; render('mempin'); }, 'mempin'),
      d.category === 'instruction' ? el('p', { className: 'why wrap', textContent: 'An instruction is part of CLU\'s rules from now on, in every conversation.' }) : null,
      el('p', { className: 'why wrap', textContent: 'CLU treats this as your account, not something it witnessed. The day you enter it is never used as the day it happened.' }),
      el('div', { className: 'links memacts' }, btn('Save', save, { kind: 'primary', k: 'memsave' }), link('Cancel', cancel, { k: 'memcancel' }),
        x ? armed('Forget', 'Confirm', `memforget:${x.id}`, `forget:${x.id}`, `Forget: ${memText(x)}`) : null),
      x ? el('dl', { className: 'memdetail' },
        el('dt', { textContent: 'Kind' }), el('dd', { textContent: (meta.kinds.find((k) => k.id === x.kind)?.label) ?? x.kind }),
        el('dt', { textContent: 'Where it came from' }), el('dd', { textContent: x.sourceLabel }),
        el('dt', { textContent: 'Saved' }), el('dd', { textContent: when(x.createdAt) }),
        x.updatedAt && x.updatedAt !== x.createdAt ? el('dt', { textContent: 'Changed' }) : null, x.updatedAt && x.updatedAt !== x.createdAt ? el('dd', { textContent: when(x.updatedAt) }) : null) : null,
      x ? el('details', { className: 'memrev', open: false }, el('summary', { textContent: `Earlier versions (${open?.revisions.length ?? 0})` }),
        open?.revisions.length ? el('ol', { className: 'list' }, ...open.revisions.map((r) => el('li', { className: 'item mem' },
          el('span', { className: 'text', dir: 'auto' }, memText(r), el('small', { textContent: `${when(r.at)} · ${r.categoryLabel}${r.pinned ? ' · pinned' : ''} · ${r.reason === 'memory pass' ? 'changed by CLU after a conversation' : r.reason}` })))))
          : el('p', { className: 'empty', textContent: 'None: it hasn\'t been changed.' })) : null);
  }
  // CLU: the archive (the original CLU's People, Timeline and Documents views). People: who you know, as you describe
  // them; each with the memories that name them. Timeline: dated memories, oldest first, by year. Documents: your files,
  // imported and searchable (a private copy; the original file is never changed).
  const ARCHIVE_TABS = [['people', 'People'], ['timeline', 'Timeline'], ['documents', 'Documents']];
  const enterSearch = (id, q, key) => (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); ui[`${id}Focus`] = ev.target.value.trim(); act(`${key}${encodeURIComponent(ev.target.value.trim())}`); ev.target.blur(); }
    else if (ev.key === 'Escape' && ev.target.value) { ev.preventDefault(); ev.stopPropagation(); ev.target.value = ''; ui[`${id}Focus`] = ''; act(key); ev.target.blur(); } };
  const refocus = (id, q) => { if (ui[`${id}Focus`] != null && q === ui[`${id}Focus`]) setTimeout(() => { const f = $(id); if (f && document.activeElement !== f) { ui[`${id}Focus`] = null; f.focus(); f.setSelectionRange(f.value.length, f.value.length); } }, 0); };
  function archivePage() {
    const t = pageTab('archive', ARCHIVE_TABS), a = state.archive ?? { people: [], person: null, timeline: { items: [], undated: 0, q: '', person: '' }, documents: { list: [], hits: [], q: '', types: '' } };
    const head = el('div', { className: 'mhead' }, tabRow('Archive', 'arch-panel', ARCHIVE_TABS, t, (id) => { ui.tabs.archive = id; }));
    const memLine = (m) => el('li', { className: 'item mem' }, el('span', { className: 'text', dir: 'auto', title: m.text }, m.title ? `${m.title}: ${m.text}` : m.text, el('small', { textContent: m.whenLabel || 'date unknown' })));
    let body;
    if (t === 'people') {
      const P = (ui.pDraft ??= { id: undefined, name: '', relation: '', aliases: '', notes: '', howWeMet: '', firstKnown: '' });
      const field = (k, label, o = {}) => el('label', { className: 'memf' }, el('span', {}, label), el('span', { className: 'px field' },
        el(o.area ? 'textarea' : 'input', { id: `person-${k}`, value: P[k], 'aria-label': label, placeholder: o.placeholder ?? '', rows: o.area ? 3 : undefined, maxLength: o.max ?? 120, autocomplete: 'off', on: { input: (e) => { P[k] = e.target.value; } } })));
      const savePerson = () => { if (!P.name.trim()) { note('A person needs a name.', true); return $('person-name')?.focus(); } send({ type: 'panel_person', person: { ...P } }); ui.pDraft = null; ui.pEdit = false; render('person-add'); };
      const open = a.person;
      body = [
        el('p', { className: 'why wrap', textContent: 'Who you know, as you describe them. Only what you write is kept; nothing is worked out about anyone.' }),
        ui.pEdit ? el('div', { className: 'group memedit' }, field('name', 'Name'), field('relation', 'Relationship (optional)'), field('aliases', 'Other names (comma separated)', { max: 600 }),
          field('howWeMet', 'How you met (optional)', { max: 2000 }), field('firstKnown', 'Known since (optional)', { placeholder: 'e.g. 2015, around March 2018', max: 80 }), field('notes', 'Notes (optional)', { area: true, max: 4000 }),
          el('div', { className: 'links memacts' }, btn('Save', savePerson, { kind: 'primary', k: 'person-save' }), link('Cancel', () => { ui.pDraft = null; ui.pEdit = false; render('person-add'); }, { k: 'person-cancel' })))
          : el('div', { className: 'memrow' }, link('Add person', () => { ui.pDraft = null; ui.pEdit = true; render('person-save'); }, { k: 'person-add' })),
        a.people.length ? el('ul', { className: 'list' }, ...a.people.map((p) => el('li', { className: 'item mem' },
          el('span', { className: 'text', dir: 'auto' }, `${p.name}${p.aliases.length ? ` (${p.aliases.join(', ')})` : ''}`, el('small', { textContent: [p.relation, `${p.memories} ${p.memories === 1 ? 'memory' : 'memories'}`].filter(Boolean).join(' · ') })),
          el('span', { className: 'row-btns' },
            link(open?.id === p.id ? 'Close' : 'Open', () => act(`arch:person:${open?.id === p.id ? '' : p.id}`), { k: `popen:${p.id}`, aria: `Open ${p.name}` }),
            link('Edit', () => { ui.pDraft = { id: p.id, name: p.name, relation: p.relation, aliases: p.aliases.join(', '), notes: p.notes, howWeMet: p.howWeMet, firstKnown: p.firstKnown }; ui.pEdit = true; render('person-save'); }, { k: `pedit:${p.id}`, aria: `Edit ${p.name}` }),
            armed('Delete', 'Confirm', `pdel:${p.id}`, `arch:delperson:${p.id}`, `Delete ${p.name} (their memories stay)`)))))
          : el('p', { className: 'empty', textContent: 'Nobody yet.' }),
        open ? group(`${open.name}'s memories`, [open.relation, open.howWeMet && `Met: ${open.howWeMet}`, open.firstKnown && `Known since ${open.firstKnown}`].filter(Boolean).join(' · ') || null, null,
          open.memories.length ? el('ul', { className: 'list', id: 'person-memories' }, ...open.memories.map(memLine)) : el('p', { className: 'empty', textContent: 'No memory names them yet.' })) : null,
      ];
    } else if (t === 'timeline') {
      const T = a.timeline;
      const years = [];
      for (const m of T.items) { const y = m.start?.slice(0, 4) ?? '?'; const g = years.at(-1); if (g?.y === y) g.items.push(m); else years.push({ y, items: [m] }); }
      refocus('find-timeline', T.q);
      body = [
        el('p', { className: 'why wrap', textContent: 'Memories with a date you gave them ("When did it happen?"), oldest first.' }),
        el('div', { className: 'find' }, el('span', { className: 'px field' }, el('input', { type: 'search', id: 'find-timeline', value: T.q, placeholder: 'Search the timeline', 'aria-label': 'Search the timeline', autocomplete: 'off', on: { keydown: enterSearch('find-timeline', T.q, 'arch:tlq:') } }))),
        a.people.length ? el('span', { className: 'px field select' }, el('select', { 'aria-label': 'Person', 'data-k': 'tlperson', on: { change: (e) => act(`arch:tlperson:${e.target.value}`) } },
          el('option', { value: '', textContent: 'Everyone', selected: !T.person }), ...a.people.map((p) => el('option', { value: p.id, textContent: p.name, selected: T.person === p.id })))) : null,
        T.items.length ? el('div', { className: 'timeline' }, ...years.map((g) => el('section', { className: 'dday' }, el('h4', { textContent: g.y }), el('ul', { className: 'list' }, ...g.items.map(memLine)))))
          : el('p', { className: 'empty', textContent: T.q || T.person ? 'No dated memory matches.' : 'No dated memories yet. Give a memory a date in What I remember → Edit → When did it happen?' }),
        T.undated ? el('p', { className: 'usage', textContent: `${T.undated} ${T.undated === 1 ? 'memory has' : 'memories have'} no date, so ${T.undated === 1 ? 'it isn\'t' : 'they aren\'t'} on the timeline.` }) : null,
      ];
    } else {
      const D = a.documents;
      refocus('find-docs', D.q);
      const pick = el('input', { type: 'file', id: 'doc-file', multiple: true, className: 'sr-only', 'aria-label': 'Import files', on: { change: async (e) => {
        for (const f of e.target.files) {
          const id = `u${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, buf = new Uint8Array(await f.arrayBuffer()), STEP = 512 * 1024;
          for (let i = 0; i < buf.length; i += STEP) { let s2 = ''; const part = buf.subarray(i, i + STEP); for (let j = 0; j < part.length; j += 0x8000) s2 += String.fromCharCode(...part.subarray(j, j + 0x8000)); send({ type: 'panel_doc', op: 'chunk', id, name: f.name, data: btoa(s2) }); }
          send({ type: 'panel_doc', op: 'end', id, name: f.name });
        }
        e.target.value = '';
      } } });
      body = [
        el('p', { className: 'why wrap', textContent: `${D.types}. Kept privately on this computer; the original is never changed. No OCR: scanned pages have no searchable text.` }),
        el('div', { className: 'memrow' }, pick, link('Import files', () => $('doc-file')?.click(), { k: 'doc-import' })),
        D.list.length ? el('div', { className: 'find' }, el('span', { className: 'px field' }, el('input', { type: 'search', id: 'find-docs', value: D.q, placeholder: 'Search inside documents', 'aria-label': 'Search inside documents', autocomplete: 'off', on: { keydown: enterSearch('find-docs', D.q, 'arch:docq:') } }))) : null,
        D.q ? (D.hits.length ? el('ul', { className: 'list', id: 'doc-hits' }, ...D.hits.map((h) => el('li', { className: 'item mem' }, el('span', { className: 'text', dir: 'auto' }, h.document, el('small', { className: 'wrap', textContent: h.text.replace(/\s+/g, ' ').slice(0, 300) })))))
          : el('p', { className: 'empty', textContent: 'Nothing found in your documents.' })) : null,
        D.list.length ? el('ul', { className: 'list', id: 'doc-list' }, ...D.list.map((d) => el('li', { className: 'item mem' },
          el('span', { className: 'text', dir: 'auto' }, d.name, el('small', { textContent: [d.type.toUpperCase(), `${Math.max(1, Math.round(d.sizeBytes / 1024))} KB`, `${d.chars.toLocaleString()} characters`].join(' · ') })),
          el('span', { className: 'row-btns' }, armed('Delete', 'Confirm', `ddoc:${d.id}`, `arch:deldoc:${d.id}`, `Delete ${d.name} from your documents`)))))
          : el('p', { className: 'empty', textContent: 'No documents yet.' }),
      ];
    }
    return [head, tabPanel('arch-panel', t, ...body.filter(Boolean))];
  }
  // CLU Project Evolve: interfaces CLU built (evolve-interface.mjs): each with its versions and how their checks went;
  // open one (in a sandboxed frame over the panel: scripts only, no network), approve one that changes things, roll
  // back. The frame's requests go to CLU, which answers only what the interface is allowed.
  function openInterface(name, html, title, version) {
    closeInterface();
    const wrap = document.createElement('div'); wrap.id = 'iface-wrap'; wrap.className = 'iface-wrap';
    const bar = document.createElement('div'); bar.className = 'iface-bar'; bar.textContent = `${title} (${version}) · built by CLU`;
    const x = document.createElement('button'); x.type = 'button'; x.className = 'px'; x.textContent = 'Close'; x.dataset.k = 'iface-close'; x.onclick = closeInterface; bar.append(x);
    const f = document.createElement('iframe'); f.id = 'iface-frame'; f.setAttribute('sandbox', 'allow-scripts'); f.setAttribute('referrerpolicy', 'no-referrer'); f.srcdoc = html;
    wrap.append(bar, f); document.body.append(wrap);
    ui.iface = { name, frame: f };
  }
  function closeInterface() { document.getElementById('iface-wrap')?.remove(); ui.iface = null; }
  addEventListener('message', (e) => {
    const m = e.data; const f = ui.iface?.frame;
    if (!f || e.source !== f.contentWindow || !m || m.clu !== 'request') return;
    send({ type: 'panel_iface', op: 'request', name: ui.iface.name, id: m.id, action: String(m.action ?? ''), args: m.args ?? {} });
  });
  function ifaceMessage(m) {
    if (m.op === 'page') { if (m.error) note(m.error, true); else openInterface(m.name, m.html, m.title, m.version); }
    else if (m.op === 'reply') ui.iface?.frame.contentWindow?.postMessage({ clu: 'reply', id: m.id, ...(m.error ? { error: m.error } : { value: m.value }) }, '*');
  }
  function builtPage() {
    const B = state.built ?? [];
    const row = (it) => el('li', { className: 'item mem', id: `built-${it.name}` },
      el('span', { className: 'text', dir: 'auto' }, it.title, el('small', { textContent: [it.active ? `on: ${it.active}` : 'not switched on', it.approved ? 'may change things' : 'reads only (changes need your approval)'].join(' · ') }),
        el('ul', { className: 'list' }, ...it.versions.slice().reverse().map((v) => el('li', { className: 'item mem' }, el('span', { className: 'text' }, `${v.version} ${v.verified ? 'passed its checks' : 'failed its checks'}: ${v.request}`, el('small', { textContent: v.problems.join(' ') })))))),
      el('span', { className: 'row-btns' },
        it.active ? link('Open', () => send({ type: 'panel_iface', op: 'open', name: it.name }), { k: `bopen:${it.name}` }) : null,
        !it.approved && it.versions.some((v) => v.verified) ? link('Approve', () => send({ type: 'panel_iface', op: 'approve', name: it.name }), { k: `bapprove:${it.name}`, aria: `Let ${it.title} change things` }) : null,
        it.active ? link('Roll back', () => send({ type: 'panel_iface', op: 'rollback', name: it.name }), { k: `brollback:${it.name}` }) : null));
    return [
      el('div', { className: 'mhead' }, el('h2', { textContent: 'Built' })),
      el('p', { className: 'why wrap', textContent: 'Interfaces I built for myself when you asked ("Build a new control interface for my AI family"). Each was checked in a browser before it was switched on; every version is kept. One that can change things waits for your approval.' }),
      B.length ? el('ul', { className: 'list', id: 'built-list' }, ...B.map(row)) : el('p', { className: 'empty', textContent: 'Nothing built yet.' }),
    ];
  }
  // CLU: the AI family (family.mjs): each member with its body (family-body.js) in the state it's in, what it's for,
  // its task queue and what it remembers; create one, change one, give one a task, pause, resume, retire (kept).
  function familyPage() {
    const F = state.family ?? { members: [], styles: [], shapes: [], kinds: [], states: [] };
    const D = (ui.famDraft ??= { name: '', purpose: '', personality: '', rules: '', role: '', kind: 'researcher', style: 'particles', shape: 'orb', c1: '#e8f4ff', c2: '#5fd4ff', reference: '' });
    const fld = (k, label, o = {}) => el('label', { className: 'memf' }, el('span', {}, label), el('span', { className: 'px field' },
      el(o.area ? 'textarea' : 'input', { id: `fam-${k}`, value: D[k], 'aria-label': label, placeholder: o.placeholder ?? '', rows: o.area ? 3 : undefined, maxLength: o.max ?? 200, autocomplete: 'off', on: { input: (e) => { D[k] = e.target.value; } } })));
    const sel = (k, label, opts) => el('label', { className: 'memf' }, el('span', {}, label), el('span', { className: 'px field select' },
      el('select', { id: `fam-${k}`, 'aria-label': label, on: { change: (e) => { D[k] = e.target.value; } } }, ...opts.map((o) => el('option', { value: o, textContent: o, selected: D[k] === o })))));
    const colour = (k, label) => el('label', { className: 'memf' }, el('span', {}, label), el('input', { type: 'color', id: `fam-${k}`, value: D[k], 'aria-label': label, on: { input: (e) => { D[k] = e.target.value; } } }));
    const spec = () => ({ name: D.name.trim(), purpose: D.purpose, personality: D.personality, rules: D.rules.split('\n').map((x) => x.trim()).filter(Boolean), role: D.role, kind: D.kind, body: { style: D.style, shape: D.shape, palette: [D.c1, D.c2] } });
    const save = () => {
      if (ui.famEdit === 'new') { if (!D.name.trim()) { note('A family member needs a name.', true); return $('fam-name')?.focus(); } send({ type: 'panel_family', op: 'create', spec: spec() }); }
      else { const { name, ...patch } = spec(); send({ type: 'panel_family', op: 'update', id: ui.famEdit, patch }); }
      if (D.reference.trim()) send({ type: 'panel_family', op: 'reference', id: ui.famEdit === 'new' ? D.name.trim() : ui.famEdit, file: D.reference.trim() });
      ui.famDraft = null; ui.famEdit = null; render('fam-new');
    };
    const editor = ui.famEdit ? el('div', { className: 'group memedit', id: 'fam-editor' },
      el('div', { className: 'ghead' }, el('p', { className: 'wrap', textContent: ui.famEdit === 'new' ? 'New family member' : `Change ${F.members.find((m) => m.id === ui.famEdit)?.name ?? ''}` })),
      ui.famEdit === 'new' ? fld('name', 'Name', { max: 31 }) : null,
      fld('purpose', 'What they are for', { max: 400 }), fld('role', 'Role (optional)'), fld('personality', 'Personality (optional)', { max: 600 }),
      fld('rules', 'Rules, one a line (optional)', { area: true, max: 2400 }), sel('kind', 'Works as', F.kinds),
      sel('style', 'Body style', F.styles), sel('shape', 'Body shape', F.shapes), colour('c1', 'Light colour'), colour('c2', 'Dark colour'),
      fld('reference', 'Reference image (optional): the full path of a PNG, JPEG, WebP or GIF', { max: 400 }),
      el('div', { className: 'links memacts' }, btn('Save', save, { kind: 'primary', k: 'fam-save' }), link('Cancel', () => { ui.famDraft = null; ui.famEdit = null; render('fam-new'); }, { k: 'fam-cancel' })))
      : el('div', { className: 'memrow' }, link('New family member', () => { ui.famDraft = null; ui.famEdit = 'new'; render('fam-name'); }, { k: 'fam-new' }));
    const bodyState = (m) => ui.famPreview?.[m.id] ?? (m.state !== 'active' ? 'idle' : m.running ? 'working' : 'idle');
    const card = (m) => {
      const cv = el('canvas', { width: 96, height: 96, className: 'fambody', 'aria-label': `${m.name}'s body (${m.body.style}, ${m.body.shape})`, 'data-k': `fbody:${m.id}` });
      requestAnimationFrame(() => { if (cv.isConnected && window.FamilyBody) window.FamilyBody.mount(cv, { ...m.body, referenceUrl: m.reference }, bodyState(m)); });
      const task = ui.famTask?.[m.id] ?? '';
      const assign = () => { const b = (ui.famTask?.[m.id] ?? '').trim(); if (b.length < 3) { note('Say what the task is.', true); return; } send({ type: 'panel_family', op: 'assign', id: m.id, brief: b }); ui.famTask = { ...ui.famTask, [m.id]: '' }; render(`ftask:${m.id}`); };
      return el('li', { className: 'item fam', id: `fam-${m.id}` },
        cv,
        el('span', { className: 'text', dir: 'auto' }, `${m.name}${m.state !== 'active' ? ` (${m.state})` : ''}`,
          el('small', { textContent: [m.role || m.purpose || 'Not described yet', m.kind, m.running ? `working on "${m.running.title}"` : m.pending ? `${m.pending} queued` : 'free'].join(' · ') }),
          el('span', { className: 'links' }, ...(F.states ?? []).map((s) => link(s, () => { ui.famPreview = { ...ui.famPreview, [m.id]: s }; render(); }, { k: `fprev:${m.id}:${s}`, aria: `Show ${m.name} ${s}` }))),
          m.queue.length ? el('ul', { className: 'list famq' }, ...m.queue.slice(-5).reverse().map((t) => el('li', { className: 'item mem' }, el('span', { className: 'text', dir: 'auto' }, t.title, el('small', { textContent: `${t.status}${t.result?.outcome ? `: ${t.result.outcome}` : ''}` }))))) : null,
          m.memory ? el('div', { className: 'fammem' }, el('small', { textContent: 'What they remember' }), el('pre', { className: 'wrap', textContent: m.memory })) : null,
          m.state !== 'retired' ? el('span', { className: 'px field' }, el('input', { id: `ftask-${m.id}`, 'data-k': `ftask:${m.id}`, value: task, placeholder: `Give ${m.name} a task`, 'aria-label': `Give ${m.name} a task`, maxLength: 4000, on: { input: (e) => { ui.famTask = { ...ui.famTask, [m.id]: e.target.value }; }, keydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); assign(); } } } })) : null),
        el('span', { className: 'row-btns' },
          m.state !== 'retired' ? link('Give task', assign, { k: `fassign:${m.id}` }) : null,
          link('Change', () => { ui.famDraft = { name: m.name, purpose: m.purpose, personality: m.personality, rules: m.rules.join('\n'), role: m.role, kind: m.kind, style: m.body.style, shape: m.body.shape, c1: m.body.palette[0] ?? '#e8f4ff', c2: m.body.palette[1] ?? '#5fd4ff', reference: '' }; ui.famEdit = m.id; render('fam-purpose'); }, { k: `fedit:${m.id}` }),
          m.state === 'active' ? link('Pause', () => act(`family:pause:${m.id}`), { k: `fpause:${m.id}` }) : link(m.state === 'retired' ? 'Bring back' : 'Resume', () => act(`family:resume:${m.id}`), { k: `fresume:${m.id}` }),
          m.state !== 'retired' ? armed('Retire', 'Confirm', `fretire:${m.id}`, `family:retire:${m.id}`, `Retire ${m.name} (kept; can be brought back)`) : null));
    };
    const live = F.members.filter((m) => m.state !== 'retired'), gone = F.members.filter((m) => m.state === 'retired');
    return [
      el('div', { className: 'mhead' }, el('h2', { textContent: 'Family' })),
      el('p', { className: 'why wrap', textContent: 'Members of my AI family: each with its own identity, body, memory and tasks. They work only on what you or I give them, one task at a time, through the same agents and model as everything else. You can also say "Create a new AI family member called …" or "Ask … to …".' }),
      editor,
      live.length ? el('ul', { className: 'list', id: 'fam-list' }, ...live.map(card)) : el('p', { className: 'empty', textContent: 'No family members yet.' }),
      gone.length ? group('Retired', 'Kept, with their memory. Bring one back to give them work again.', null, el('ul', { className: 'list' }, ...gone.map(card))) : null,
    ];
  }
  // CLU: working notes (the original CLU's Working notes tab): short-lived details, expiring on their own; Keep as a
  // memory opens the memory editor with one (the note goes once that's saved), Dismiss removes it; add one by hand.
  const HOURS = [[4, '4 hours'], [12, '12 hours'], [24, '1 day'], [48, '2 days'], [72, '3 days'], [168, '1 week']];
  // CLU: the diary (the original CLU's Diary): entries by month, grouped by day; search (every word); write and edit
  // (the date too); delete (the entry is erased); Keep as memory (the memory editor with it; the entry stays and says
  // so). Never part of what CLU is asked: only you read it here.
  function diaryPage() {
    const d = state.diary ?? { months: [], entries: [], total: 0, today: '', q: '', month: null, sources: {} };
    const day = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
    const monthName = (m) => new Date(`${m}-15T12:00:00`).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
    if (ui.dEdit) {
      const e = ui.dEdit;
      const save = () => {
        if (!e.title.trim() && !e.body.trim()) { note('A diary entry needs a title or text.', true); return $('diary-body')?.focus(); }
        send({ type: 'panel_diary', entry: { id: e.id, date: e.date, title: e.title, body: e.body } }); ui.dEdit = null; render('diary-new');
      };
      const field = (k, label, o = {}) => el('label', { className: 'memf' }, el('span', {}, label), el('span', { className: 'px field' },
        el(o.area ? 'textarea' : 'input', { id: `diary-${k}`, value: e[k], type: o.type ?? undefined, 'aria-label': label, rows: o.area ? 6 : undefined, maxLength: o.max ?? 200, autocomplete: 'off',
          on: { input: (ev) => { e[k] = ev.target.value; } } })));
      return [el('div', { className: 'group memedit', role: 'tabpanel', id: 'mem-panel', 'aria-labelledby': 'tab-diary' },
        el('div', { className: 'ghead' }, el('p', { className: 'wrap', textContent: e.id ? 'Edit diary entry' : 'New diary entry' })),
        field('date', 'Day', { type: 'date', max: 10 }), field('title', 'Title (or the first words of the text)'), field('body', 'Text', { area: true, max: 20000 }),
        el('div', { className: 'links memacts' }, btn('Save', save, { kind: 'primary', k: 'diary-save' }), link('Cancel', () => { ui.dEdit = null; render('diary-new'); }, { k: 'diary-cancel' })))];
    }
    const keep = (e) => { ui.mtab = 'facts'; ui.memEdit = 'new'; ui.memFromDiary = e.id; ui.memDraft = { ...draftOf(null), title: e.title, text: e.body, when: e.date, category: 'experience' }; render('memadd'); };
    const openMemory = (e) => { ui.mtab = 'facts'; ui.memEdit = e.memoryId; ui.memDraft = null; act(`fact:open:${e.memoryId}`); render(); };
    const search = el('div', { className: 'find' }, el('span', { className: 'px field' },
      el('input', { type: 'search', id: 'find-diary', value: d.q, placeholder: d.total ? `Search ${d.total} entries` : 'Search the diary', 'aria-label': 'Search the diary', autocomplete: 'off',
        // As with the talks' search: the field lets go so the results can be drawn, then has focus again.
        on: { keydown: (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); ui.diaryFocus = ev.target.value.trim(); act(`diary:q:${encodeURIComponent(ev.target.value.trim())}`); ev.target.blur(); } else if (ev.key === 'Escape' && ev.target.value) { ev.preventDefault(); ev.stopPropagation(); ev.target.value = ''; ui.diaryFocus = ''; act('diary:q:'); ev.target.blur(); } } } })));
    if (ui.diaryFocus != null && d.q === ui.diaryFocus) setTimeout(() => { const f = $('find-diary'); if (f && document.activeElement !== f && ui.diaryFocus != null) { ui.diaryFocus = null; f.focus(); f.setSelectionRange(f.value.length, f.value.length); } }, 0);
    const byDay = [];
    for (const e of d.entries) { const g = byDay.at(-1); if (g?.date === e.date) g.entries.push(e); else byDay.push({ date: e.date, entries: [e] }); }
    return [el('div', { className: 'group', role: 'tabpanel', id: 'mem-panel', 'aria-labelledby': 'tab-diary' },
      el('p', { className: 'why wrap', textContent: 'Your diary: what you write here or ask me to note ("add to my diary: …"). It\'s never part of what I\'m asked; Keep as memory copies an entry into memory.' }),
      el('div', { className: 'memrow' }, link('New entry', () => { ui.dEdit = { id: undefined, date: d.today, title: '', body: '' }; render('diary-save'); }, { k: 'diary-new' })),
      d.total ? search : null,
      !d.q && d.months.length > 1 ? picks('Month', d.months.map((m) => [m.month, `${monthName(m.month)} ${m.count}`]), d.month, (v) => act(`diary:month:${v}`), 'dmonth') : null,
      d.entries.length ? el('div', { className: 'diary' }, ...byDay.map((g) => el('section', { className: 'dday' }, el('h4', { textContent: day(g.date) }),
        el('ul', { className: 'list' }, ...g.entries.map((e) => el('li', { className: 'item mem' },
          el('span', { className: 'text', dir: 'auto', title: e.body }, e.title, el('small', { textContent: `${e.body && e.body !== e.title ? `${e.body.replace(/\s+/g, ' ').slice(0, 140)} · ` : ''}${d.sources[e.source] ?? ''}${e.kept ? ' · Kept as a memory' : ''}` })),
          el('span', { className: 'row-btns' },
            link('Edit', () => { ui.dEdit = { id: e.id, date: e.date, title: e.title, body: e.body }; render('diary-save'); }, { k: `dedit:${e.id}`, aria: `Edit: ${e.title}` }),
            e.kept ? link('Open the memory', () => openMemory(e), { k: `dmem:${e.id}`, aria: `Open the memory kept from: ${e.title}` }) : link('Keep as memory', () => keep(e), { k: `dkeep:${e.id}`, aria: `Keep as memory: ${e.title}` }),
            armed('Delete', 'Confirm', `ddel:${e.id}`, `diary:delete:${e.id}`, `Delete: ${e.title}`))))))))
        : el('p', { className: 'empty', textContent: d.q ? `No entry with "${d.q}".` : 'Nothing yet. Write one, or say "add to my diary: …".' }))];
  }
  // CLU: what I'd remember, waiting for your yes (the original's memory.formation "suggest" and its queue).
  function suggestList() {
    const g = state.suggest ?? { formation: 'auto', choices: [], items: [], count: 0 };
    return [el('div', { className: 'group', role: 'tabpanel', id: 'mem-panel', 'aria-labelledby': 'tab-suggest' },
      el('p', { className: 'sub', textContent: 'After a conversation, what I learn about you' }),
      picks('Learning from conversations', g.choices, g.formation, (v) => act(`formation:${v}`), 'formation',
        { auto: 'I save what I learn, as now.', suggest: 'I list it here first; only what you keep is saved.', off: 'I keep nothing from conversations (you can still add memories yourself).' }),
      g.items.length ? el('ul', { className: 'list', 'aria-label': 'Suggestions' }, ...g.items.map((x) => el('li', { className: 'item mem' },
        el('span', { className: 'text', dir: 'auto' }, x.text, el('small', { textContent: `${x.replaces ? 'Updates a memory · ' : ''}${stamp(x.at)}` })),
        el('span', { className: 'row-btns' },
          link('Keep', () => act(`suggest:yes:${x.id}`), { k: `sg:yes:${x.id}`, aria: `Keep as a memory: ${x.text}` }),
          link('No', () => act(`suggest:no:${x.id}`), { k: `sg:no:${x.id}`, aria: `Don't keep: ${x.text}` })))))
        : el('p', { className: 'empty', textContent: g.formation === 'suggest' ? 'Nothing waiting.' : 'Nothing waiting. Choose “Suggest” to see what I learn before I keep it.' }),
      g.items.length > 1 ? el('div', { className: 'links memacts' }, armed('Decline all', 'Confirm', 'sg:clear', 'suggest:clear', 'Decline every suggestion')) : null)];
  }
  function workingList() {
    const w = state.workingNotes ?? { on: true, hours: 24, notes: [] };
    ui.wDraft ??= { text: '', kind: 'note' };
    const left = (t) => { const h = Math.max(0, Math.round((t - Date.now()) / 3_600_000)); return h < 1 ? 'expires within the hour' : h < 48 ? `expires in ${h} h` : `expires in ${Math.round(h / 24)} days`; };
    const addNote = () => {
      const t = ui.wDraft.text.trim();
      if (!t) return $('working-text')?.focus();
      send({ type: 'panel_working', text: t, kind: ui.wDraft.kind });
      ui.wDraft = { text: '', kind: ui.wDraft.kind }; render('working-add');
    };
    const keep = (n) => { ui.mtab = 'facts'; ui.memEdit = 'new'; ui.memFromWorking = n.id; ui.memDraft = { ...draftOf(null), title: n.text.slice(0, 60), text: n.text }; render('memadd'); };
    return [el('div', { className: 'group', role: 'tabpanel', id: 'mem-panel', 'aria-labelledby': 'tab-working' },
      el('p', { className: 'why wrap', textContent: 'Short-lived notes: today\'s plans and temporary details. They expire on their own and are never part of long-term memory unless you keep them.' }),
      el('div', { className: 'keyform worknew' },
        el('span', { className: 'px field' }, el('input', { id: 'working-text', value: ui.wDraft.text, placeholder: 'e.g. Parked on level 3', 'aria-label': 'Note', maxLength: 2000, autocomplete: 'off',
          on: { input: (e) => { ui.wDraft.text = e.target.value; }, keydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); addNote(); } } } })),
        btn('Add note', addNote, { k: 'working-add' })),
      picks('Kind', [['note', 'Note'], ['task', 'Task'], ['plan', 'Plan']], ui.wDraft.kind, (v) => { ui.wDraft.kind = v; render(`wkind:${v}`); }, 'wkind'),
      w.notes.length ? el('ul', { className: 'list' }, ...w.notes.map((n) => el('li', { className: 'item mem' },
        el('span', { className: 'text', dir: 'auto', title: n.text }, n.text, el('small', { textContent: `${n.kindLabel} · ${left(n.expiresAt)}${n.conversationId ? '' : ' · added by you'}` })),
        el('span', { className: 'row-btns' },
          link('Keep as a memory', () => keep(n), { k: `wkeep:${n.id}`, aria: `Keep as a memory: ${n.text}` }),
          link('Dismiss', () => act(`working:drop:${n.id}`), { k: `wdrop:${n.id}`, aria: `Dismiss: ${n.text}` })))))
        : el('p', { className: 'empty', textContent: 'No working notes.' }),
      toggle('Notice short-lived details', 'When you tell me something for now ("I\'m at the airport right now"), I keep it as a working note for this conversation.', w.on, () => act('working:on'), 'working-on'),
      el('div', { className: 'setting' }, el('span', { id: 'lbl-working-hours' }, 'They last', el('small', { className: 'wrap', textContent: 'Then they\'re gone, unless you keep them as a memory.' })),
        picks('How long working notes last', HOURS, w.hours, (v) => act(`working:hours:${v}`), 'whours')))];
  }
  function factList() {
    const meta = memMeta(), all = state.facts, q = ui.q.trim().toLowerCase();
    const editor = ui.memEdit ? memEditor() : null;
    const f = all.filter((x) => (!ui.mkind || x.kind === ui.mkind) && (!ui.mcat || x.category === ui.mcat));
    const hits = q ? f.filter((x) => `${x.title ?? ''}\n${x.text}\n${(x.people ?? []).join(' ')}\n${(x.places ?? []).join(' ')}`.toLowerCase().includes(q)) : f;
    const { box, nav } = paged('facts', hits, (x) => el('li', { className: `item mem${x.pinned ? ' pinned' : ''}` },
      el('span', { className: 'text', dir: 'auto', title: memText(x) }, memText(x), el('small', { textContent: `${x.categoryLabel}${x.pinned ? ' · Pinned' : ''}` })),
      el('span', { className: 'row-btns' },
        link(x.pinned ? 'Unpin' : 'Pin', () => act(`fact:pin:${x.id}:${x.pinned ? 0 : 1}`), { k: `pin:${x.id}`, aria: `${x.pinned ? 'Unpin' : 'Pin'}: ${memText(x)}` }),
        link('Edit', () => { ui.memEdit = x.id; ui.memDraft = null; act(`fact:open:${x.id}`); render(`edit:${x.id}`); }, { k: `edit:${x.id}`, aria: `Edit: ${memText(x)}` }),
        el('span', { className: 'icons' }, iconArmed('x', 'Forget', `forget:${x.id}`, `forget:${x.id}`, `Forget: ${memText(x)}`)))),
    { label: 'What I remember', empty: q ? `No match for "${ui.q.trim()}".` : all.length ? 'None of that kind.' : EMPTY, id: 'facts-box' });
    // Search once there's more than a page: it looks through all of them, and the pages follow the matches.
    const search = all.length > (ui.per.facts ?? 8) || q ? el('div', { className: 'find' }, el('span', { className: 'px field' },
      el('input', { type: 'search', id: 'find-facts', value: ui.q, placeholder: `Search ${all.length} memories`, 'aria-label': 'Search what I remember', autocomplete: 'off', spellcheck: false,
        on: { input: (e) => { ui.q = e.target.value; ui.pg.facts = 0; refreshFacts(); }, keydown: (e) => { if (e.key === 'Escape' && ui.q) { e.preventDefault(); e.stopPropagation(); e.target.value = ui.q = ''; refreshFacts(); } } } }))) : null;
    const count = (k) => all.filter((x) => x.kind === k).length;
    const kinds = all.length ? picks('Kind of memory', [['', `All ${all.length}`], ...meta.kinds.filter((k) => count(k.id)).map((k) => [k.id, `${k.label} ${count(k.id)}`])], ui.mkind ?? '', (v) => { ui.mkind = v; ui.pg.facts = 0; render(`mkind:${v}`); }, 'mkind') : null;
    const cats = all.length ? el('span', { className: 'px field select' }, el('select', { 'aria-label': 'Category', 'data-k': 'mcat', on: { change: (e) => { ui.mcat = e.target.value; ui.pg.facts = 0; render('mcat'); } } },
      el('option', { value: '', textContent: 'All categories', selected: !ui.mcat }),
      ...meta.allCategories.filter((c) => !c.legacy || all.some((x) => x.category === c.id)).map((c) => el('option', { value: c.id, textContent: c.label, selected: ui.mcat === c.id })))) : null;
    const add = ui.memEdit ? null : link('Add memory', () => { ui.memEdit = 'new'; ui.memDraft = null; render('memadd'); }, { k: 'memadd' });
    return [
      el('div', { className: 'group paged', role: 'tabpanel', id: 'mem-panel', 'aria-labelledby': 'tab-facts' },
        el('div', { className: 'memtools' }, kinds, el('div', { className: 'memrow' }, cats, add)), editor, search, box),
      foot(all.length ? armed('Forget everything', `Forget all ${all.length}`, 'forget-all', 'forgetall:yes', `Forget all ${all.length} things I remember`) : null, nav, 'facts-foot'),
    ];
  }
  // Searching redraws just the list and its footer, so the search field keeps its focus and caret.
  function refreshFacts() {
    const [panel, ft] = factList(), box = $('facts-box');
    if (!box) return render();
    box.replaceWith(panel.querySelector('#facts-box'));
    const old = $('facts-foot');
    if (old && ft) old.replaceWith(ft); else if (old) old.remove(); else if (ft) $('mem-panel').after(ft);
    if (fit()) refreshFacts();
  }
  function commitList() {
    const { box, nav } = paged('commits', state.commitments, (x) => el('li', { className: 'item mem' },
      el('span', { className: 'text', dir: 'auto', title: x.text }, x.text, x.when ? el('small', { className: x.overdue ? 'late' : '', textContent: x.overdue ? `Overdue · ${x.when}` : x.when }) : null),
      el('span', { className: 'row-btns icons' },
        iconArmed('tick', 'Done', `done:${x.id}`, `done:${x.id}`, `Done: ${x.text}`),
        iconArmed('x', 'Drop', `drop:${x.id}`, `drop:${x.id}`, `Drop: ${x.text}`))), { label: 'Commitments' });
    const n = state.commitments.length;
    return [el('div', { className: 'group paged', role: 'tabpanel', id: 'mem-panel', 'aria-labelledby': 'tab-commits' }, box), foot(n ? el('p', { className: 'usage', textContent: `${n} open` }) : null, nav)];
  }
  // A page arrow: the search field (if it has focus) is kept by redrawing only the list.
  const refresh = (focusKey) => (tab === 'memory' && ui.mtab === 'facts' && document.activeElement?.id === 'find-facts' ? refreshFacts() : render(focusKey));

  // ---------------------------------------------------------------- Settings
  // A masked key field that opens in place. id: a provider, or a voice service ('fish', 'gemini'). kinds: the kinds of key it takes
  // (Kimi and Xiaomi: a plan key or a pay-per-token key), picked above the field; onsave gets the kind's id.
  function keyForm(id, label, onsave, kinds = null) {
    const kind = kinds?.find((x) => x.id === ui.kind[id]) ?? kinds?.[0];
    const name = kind?.label ?? label;
    const input = el('input', { type: 'password', id: `key-${id}`, autocomplete: 'off', spellcheck: false, placeholder: `${name} key`, 'aria-label': `${name} API key`, maxLength: 1000 });
    const save = () => { const v = input.value.trim(); if (!v) return input.focus(); onsave(v, kind?.id); input.value = ''; closeKey(); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); else if (e.key === 'Escape') { e.stopPropagation(); closeKey(); } });
    const row = el('div', { className: 'keyform', hidden: ui.key !== id, 'data-anim': `key-${id}` }, el('span', { className: 'px field' }, input), btn('Save', save, { k: `save:${id}` }));
    if (!kinds) return row;
    row.hidden = false; delete row.dataset.anim;
    return el('div', { className: 'keykinds', hidden: ui.key !== id, 'data-anim': `key-${id}` },
      picks(`${label} key type`, kinds.map((x) => [x.id, x.label]), kind.id, (v) => { ui.kind[id] = v; render(`kind-${id}:${v}`); }, `kind-${id}`,
        Object.fromEntries(kinds.map((x) => [x.id, x.billing]))),
      row);
  }

  const signIn = (p) => link('Sign in', () => act(`login:${p.id}`), { k: `login:${p.id}`, aria: `Sign in to ${p.label}`, disabled: !!state.loggingIn });
  const connect = (s) => link('Connect', () => act(`local:connect:${s.id}`), { k: `local:connect:${s.id}`, aria: `Connect ${s.label}` });
  const addKey = (p) => link(ui.key === p.id ? 'Cancel' : 'Add key', () => toggleKey(p.id), { k: `addkey:${p.id}`, aria: `Add ${p.label} API key` });

  // A connected account's key: replace it (saving under the same kind overwrites it), or add one next to a sign-in.
  const changeKey = (p) => link(ui.key === p.id ? 'Cancel' : p.keySaved ? 'Change key' : 'Add key', () => toggleKey(p.id),
    { k: `addkey:${p.id}`, aria: `${p.keySaved ? 'Change the' : 'Add a'} ${p.label} API key` });

  // Settings, one page per concern.
  const SIZE_TIPS = { default: 'My full size.', small: 'Half my size, so I take less of your screen.', cursor: 'I become a little arrow pointer, like your cursor.' };
  // The runnable models, one optgroup per signed-in provider, values 'provider:modelId'; `current` is the selected one ('' for none).
  // text: also the models that can't see images, in their own group per provider (subagents only).
  const modelOptgroups = (current, text = false) => state.providers.filter((p) => p.on).flatMap((p) => [
    el('optgroup', { label: p.label }, p.models.map((m) => el('option', { value: `${p.id}:${m.id}`, textContent: m.name, selected: `${p.id}:${m.id}` === current }))),
    text && p.textModels?.length ? el('optgroup', { label: `${p.label}, text only` },
      p.textModels.map((m) => el('option', { value: `${p.id}:${m.id}`, textContent: m.name, selected: `${p.id}:${m.id}` === current }))) : null,
  ].filter(Boolean));
  // The model a 'provider:modelId' names (undefined when it isn't listed), and its display name (the raw id when it isn't).
  const findModel = (v) => {
    const i = v.indexOf(':');
    const p = i < 0 ? null : state.providers.find((x) => x.id === v.slice(0, i)), id = v.slice(i + 1);
    return p ? p.models.find((x) => x.id === id) ?? p.textModels?.find((x) => x.id === id) : undefined;
  };
  const modelName = (v) => findModel(v)?.name ?? v;
  // A model select with a first option `first` (value ''), for the value `current`; onpick gets the select element.
  const modelSelect = (aria, k, current, first, onpick, text = false) => el('span', { className: 'px field select' },
    el('select', { 'aria-label': aria, 'data-k': k, on: { change: (e) => onpick(e.target) } },
      el('option', { value: '', textContent: first, selected: !current }),
      modelOptgroups(current, text)));
  // Effort: how hard a model thinks before it answers. A model's `levels` are the thinking levels it supports (none: it
  // can't think). The stops are Off, then those levels; the automatic value ('') starts at the app default, 'low'.
  const EFFORT_NAMES = { off: 'Off', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra', max: 'Max', ultra: 'Ultra' };
  const EFFORT_HINT = 'Higher is smarter but slower.';
  const effortStops = (m) => (m?.levels?.length ? ['off', ...m.levels.filter((x) => x !== 'off')] : null);
  // Where a slider starts: the slot's level when its model has it, else low, else the model's lowest level.
  const effortStart = (stops, v) => stops.indexOf(stops.includes(v) ? v : stops.includes('low') ? 'low' : stops[1]);
  const effortHint = () => el('p', { className: 'why wrap effort-hint', textContent: EFFORT_HINT });
  // The Effort slider for a slot ('default', a job kind, 'backup1' or 'backup2') running `value` ('provider:modelId').
  // Nothing when no model is chosen; a note when the model can't think. hint: show the explanation under it.
  function effortRow(slot, value, hint = false) {
    const m = findModel(value);
    if (!m) return null;
    const stops = effortStops(m);
    if (!stops) return el('p', { className: 'effort-none', textContent: "This model doesn't think." });
    const ticks = el('div', { className: 'effort-ticks', 'aria-hidden': 'true' }, stops.map((s, i) => { const t = el('span', { textContent: EFFORT_NAMES[s] ?? s }); t.style.setProperty('--i', i); return t; }));
    ticks.style.setProperty('--n', stops.length);
    // Moving the thumb (input) highlights its stop; letting go (change) sends it.
    const show = (i) => {
      range.style.setProperty('--p', i / (stops.length - 1));
      range.setAttribute('aria-valuetext', EFFORT_NAMES[stops[i]] ?? stops[i]);
      [...ticks.children].forEach((t, j) => t.classList.toggle('on', j === i));
    };
    const range = el('input', {
      type: 'range', className: 'effort-range', min: 0, max: stops.length - 1, step: 1, value: effortStart(stops, state.efforts?.[slot] ?? ''),
      'data-k': `effort_${slot}`, 'aria-label': `Effort for ${m.name}`,
      on: { input: (e) => show(Number(e.target.value)), change: (e) => act(`effort_${slot}:${stops[Number(e.target.value)]}`) },
    });
    show(Number(range.value));
    return el('div', { className: 'effort' }, el('p', { className: 'sub', textContent: 'Effort' }), range, ticks, hint ? effortHint() : null);
  }
  function modelPage() {
    const on = state.providers.filter((p) => p.on);
    const model = state.model ? `${state.model.provider}:${state.model.id}` : '';
    const select = on.length ? el('span', { className: 'px field select' },
      el('select', { 'aria-label': 'Model', 'data-k': 'model', on: { change: (e) => act(`model:${e.target.value}`) } },
        model ? null : el('option', { value: '', textContent: 'Pick a model', disabled: true, selected: true }),
        modelOptgroups(model))) : null;
    // The accounts, then each local server (Ollama, LM Studio, the ones added) and the Add a server row.
    const servers = state.localServers ?? [];
    if (ui.addSent != null && servers.length > ui.addSent) { ui.addSent = null; ui.add = { label: '', url: '', key: '', images: false }; if (ui.key === ADD) ui.key = null; }
    const accounts = [...state.providers.filter((p) => p.id !== 'local' && (p.on || p.method)), ...servers.map((x) => ({ ...x, server: true })), { id: ADD, add: true }];
    const { box, nav } = paged('accounts', accounts, (p) => (p.add ? addServerRow() : p.server ? serverRow(p) : el('li', { className: `acct${ui.key === p.id ? ' open' : ''}` },
      el('div', { className: 'setting' },
        // Connected: a lit dot by the name, its word in a tooltip (and for screen readers).
        el('span', { className: 'acct-name' }, p.label, p.on ? el('span', { className: 'led on', role: 'img', 'aria-label': p.method === 'local' ? 'Connected' : 'Signed in', 'data-tip': p.method === 'local' ? 'Connected' : 'Signed in' }) : null),
        p.on ? el('span', { className: 'row-btns' },
          p.key ? changeKey(p) : null,
          ui.key === p.id ? null : armed(p.signedIn && !p.keySaved ? 'Sign out' : 'Remove', 'Confirm', `signout:${p.id}`, `signout:${p.id}`, `Remove ${p.label} from CLU`))
          : state.loggingIn === p.id ? el('span', { className: 'waiting', textContent: 'Signing in…' })
          : p.method === 'oauth' ? (p.key ? el('span', { className: 'links' }, signIn(p), addKey(p)) : signIn(p))
          : addKey(p)),
      p.method === 'key' || p.key ? keyForm(p.id, p.label, (key, kind) => send({ type: 'panel_key', provider: p.id, kind, key }), p.kinds) : null)),
    { label: 'Accounts', pin: accounts.findIndex((p) => p.id === ui.key) });
    // Tabs, so each part fits the window: the model you talk to, hybrid models, subagents, backups and the accounts. The
    // middle three need a signed-in account; with none, the page opens on Accounts.
    const hybrid = hybridGroup(), crew = subagentGroup(), backups = fallbackGroup();
    const tabs = [['default', 'Default'], hybrid ? ['hybrid', 'Hybrid'] : null, crew ? ['crew', 'Subagents'] : null, backups ? ['backups', 'Backups'] : null, ['accounts', 'Accounts']].filter(Boolean);
    const t = pageTab('model', tabs, on.length ? 'default' : 'accounts');
    const head = el('div', { className: 'mhead' }, tabRow('Model', 'model-panel', tabs, t, (id) => { ui.tabs.model = id; }));
    if (t === 'accounts') return [head, tabPanel('model-panel', t, el('div', { className: 'group paged' }, el('div', { className: 'ghead' }, el('p', { textContent: 'Sign in to use their models.' })), box)), foot(null, nav)];
    return [head, tabPanel('model-panel', t, ...(t === 'hybrid' ? [hybrid] : t === 'crew' ? [crew] : t === 'backups' ? [backups] : [group(null, 'Which AI answers you.', null,
      ...brainRows(),
      select ?? el('p', { className: 'empty', textContent: 'Sign in on the Accounts tab first.' }),
      effortRow('default', model, true),
      toggle('Lite mode', 'For small or local models. Fewer features.', state.lite, () => act('lite'), 'lite'))]))];
  }
  // CLU 2: automatic routing: GLM (Z.AI) online when it's set up and usable, the model on this computer otherwise. The
  // status line says which answers; the two selects pick them. Picking a model below switches routing to manual.
  function brainRows() {
    const b = state.brain;
    if (!b) return [];
    const opt = (value, text, sel, dis = false) => el('option', { value, textContent: text, selected: !!sel, disabled: dis });
    return [
      toggle('Automatic', 'GLM when it’s online and set up; the model on this computer when it isn’t.', b.auto, () => act('routing'), 'routing'),
      el('p', { className: 'wrap', 'data-k': 'brain-status', textContent: b.status }),
      b.auto ? el('span', { className: 'px field select' },
        el('select', { 'aria-label': 'Online model (GLM)', 'data-k': 'onlinemodel', on: { change: (e) => act(`onlinemodel:${e.target.value}`) } },
          ...b.onlineChoices.map((c) => opt(c.id, `${c.name}${c.usable ? '' : ' (needs another kind of key)'}`, c.id === b.online)))) : null,
      b.auto ? el('span', { className: 'px field select' },
        el('select', { 'aria-label': 'Offline model (this computer)', 'data-k': 'offlinemodel', on: { change: (e) => act(`offlinemodel:${e.target.value}`) } },
          b.offlineChoices.length ? null : opt('', 'No model on this computer yet', true, true),
          ...b.offlineChoices.map((c) => opt(c.id, `${c.name} (${c.server})`, c.id === b.offline)))) : null,
      b.auto ? el('p', { className: 'wrap', textContent: b.glm
        ? `GLM is not free: ${b.keyKind}. ${b.endpoint ? `Endpoint: ${b.endpoint}.` : ''} Nothing goes to GLM while the model on this computer is answering.`
        : 'No GLM key yet: add a Z.AI key on the Accounts tab to use GLM online. Until then the model on this computer answers.' }) : null,
    ].filter(Boolean);
  }
  // Hybrid models: a fast default for chatting, and the jobs that switch to a model picked here, then back. Shown once
  // an account is signed in. Each job's value is '' (the default model) or 'provider:modelId'.
  function hybridGroup() {
    const h = state.hybrid;
    if (!h || !state.providers.some((p) => p.on)) return null;
    // The master switch: off leaves only the title, description and switch; on shows the job rows as well.
    const on = !!h.on;
    return el('div', { className: 'group' },
      el('div', { className: 'ghead' }, el('p', { className: 'wrap', textContent: 'A different model for each kind of job.' }),
        on && h.active ? el('p', { className: 'why', role: 'status', textContent: `Using ${modelName(h.active)} for this job` }) : null),
      toggle('Use hybrid models', 'Or name one: "use Opus for this".', on, () => act('hybrid'), 'hybrid'),
      on ? el('div', { className: 'setting' },
        el('span', { id: 'lbl-heavyall' }, 'Set all jobs to'),
        modelSelect('Set all jobs to', 'heavyall', '', 'Choose…', (sel) => { if (sel.value) { act(`heavyall:${sel.value}`); sel.value = ''; } })) : null,
      on ? h.jobs.map((j) => el('div', { className: 'slot' },
        el('div', { className: 'setting' },
          el('span', { id: `lbl-heavy-${j.kind}` }, j.label),
          modelSelect(`${j.label} model`, `heavy_${j.kind}`, j.value, 'Default model', (sel) => act(`heavy_${j.kind}:${sel.value}`))),
        j.value ? effortRow(j.kind, j.value) : null)) : null);
  }
  // If a limit is reached: up to two backup models, tried in order when a model hits its limit. Shown once an account
  // is signed in. state.fallbacks.slots are the first and second backup ('' or 'provider:modelId').
  function fallbackGroup() {
    const f = state.fallbacks;
    if (!f || !state.providers.some((p) => p.on)) return null;
    // The master switch: off leaves only the title, description and switch; on shows the backups and their status.
    const on = !!f.on;
    const slots = f.slots ?? ['', ''];
    const limits = (f.limited ?? []).map((x) => el('p', { className: 'why', role: 'status', textContent: x.until
      ? `${x.label} is at its limit until ${new Date(x.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
      : `${x.label} is at its limit; I'll try it again soon` }));
    const chain = state.model && slots.some(Boolean) ? `Order: ${[state.model.name, ...slots.filter(Boolean).map(modelName)].join(' → ')}` : null;
    const row = (i, label) => el('div', { className: 'slot' },
      el('div', { className: 'setting' },
        el('span', { id: `lbl-fallback-${i}` }, label),
        modelSelect(label, `fallback_${i}`, slots[i - 1] ?? '', 'None', (sel) => act(`fallback_${i}:${sel.value}`))),
      slots[i - 1] ? effortRow(`backup${i}`, slots[i - 1]) : null);
    return el('div', { className: 'group' },
      el('div', { className: 'ghead' }, el('p', { className: 'wrap', textContent: 'Up to two, tried in order.' }),
        on ? limits : null,
        on && f.using ? el('p', { className: 'why', role: 'status', textContent: `Using ${modelName(f.using)} for now` }) : null),
      toggle('Use backup models', 'Switch when a model hits its limit.', on, () => act('backups'), 'backups'),
      on ? row(1, 'First backup') : null,
      on ? row(2, 'Second backup') : null,
      on && chain ? el('p', { className: 'why wrap', textContent: chain }) : null);
  }
  // Subagents: specialists the chat hands background work to. Each runs on the model picked here; one with no model
  // follows the model hybrid models set for its kind of job (when those are on), else it is not on the crew.
  function subagentGroup() {
    const sa = state.subagents;
    if (!sa || !state.providers.some((p) => p.on)) return null;
    const on = !!sa.on, hybridOn = !!(state.hybrid && state.hybrid.on);
    return el('div', { className: 'group' },
      el('div', { className: 'ghead' }, el('p', { className: 'wrap', textContent: 'Specialists I hand background work to.' })),
      toggle('Use subagents', 'Up to three at once. They report back.', on, () => act('subagents'), 'subagents'),
      on ? el('div', { className: 'setting' },
        el('span', { id: 'lbl-delegate' }, 'Hand off'),
        picks('Hand off', [['ask', 'When I ask'], ['auto', 'On its own too']], sa.delegate ?? 'ask', (x) => act(`delegate_${x}`), 'delegate')) : null,
      on ? el('p', { className: 'why wrap', textContent: sa.delegate === 'auto' ? 'I also hand off long jobs myself.' : 'Only when you ask for an agent.' }) : null,
      on ? sa.crew.map((c) => el('div', { className: 'slot' },
        el('div', { className: 'setting' },
          el('span', { id: `lbl-crew-${c.id}` }, c.label, el('small', { className: 'wrap', textContent: c.via === 'hybrid' ? `${c.hint} Uses ${modelName(c.uses)}.` : c.hint })),
          modelSelect(`${c.label} model`, `crew_${c.id}`, c.value, hybridOn ? 'Follow hybrid' : 'Off', (sel) => act(`crew_${c.id}:${sel.value}`), true)),
        c.value ? effortRow(`sub_${c.id}`, c.value) : null)) : null);
  }
  // A local server: connected (a lit dot) or not, its address if it was added, and why its models aren't in the
  // Model menu (not running, or none can see images). Ollama and LM Studio disconnect; added ones are removed.
  function serverRow(x) {
    const remove = armed(x.custom ? 'Remove' : 'Disconnect', 'Confirm', `local:remove:${x.id}`, `local:remove:${x.id}`, `${x.custom ? 'Remove' : 'Disconnect'} ${x.label}`);
    return el('li', { className: 'acct' },
      el('div', { className: 'setting' },
        // An added server's address is in its name's tooltip, so every row stays one line.
        el('span', { className: 'acct-name' }, el('span', { className: 'acct-label', 'data-tip': x.baseUrl ?? null, tabIndex: x.baseUrl ? 0 : null, 'aria-describedby': x.baseUrl ? `addr-${x.id}` : null }, x.label, x.baseUrl ? el('span', { className: 'sr-only', id: `addr-${x.id}`, textContent: x.baseUrl }) : null),
          x.on ? el('span', { className: 'led on', role: 'img', 'aria-label': 'Connected', 'data-tip': 'Connected' }) : null),
        // CLU 2: Free Claude Code's row also opens its Admin page, where provider keys and models are set.
        el('span', { className: 'row-btns' }, x.admin ? el('span', { className: 'links' }, link('Admin', () => send({ type: 'open_link', url: x.admin }), { k: `admin-${x.id}`, aria: `Open ${x.label} Admin` }), x.on ? remove : connect(x))
          : x.on ? remove : x.custom ? el('span', { className: 'links' }, connect(x), remove) : connect(x))),
      x.note ? el('p', { className: 'empty note', textContent: x.note }) : null);
  }
  // Any other OpenAI-compatible server (llama.cpp, vLLM, oMLX…): a name, its address, a key if it needs one, and
  // whether its models can see images (most servers don't say). Saved once it answers; the sidecar says if it didn't.
  const ADD = 'local-add';
  const PRESETS = [
    { id: 'nvidia', label: 'NVIDIA', url: 'https://integrate.api.nvidia.com/v1', images: true,
      note: 'NVIDIA: paste a free key from build.nvidia.com. For chat pick a model that sees images (e.g. nemotron-3-nano-omni); text-only ones such as nemotron-3.5-lightning work as subagents. Free use is rate-limited.' },
    { id: 'openrouter', label: 'OpenRouter', url: 'https://openrouter.ai/api/v1', images: false,
      note: 'OpenRouter: paste a key from openrouter.ai. Models ending in :free cost nothing but are rate-limited; turn on "Its models can see images" only for a vision model.' },
  ];
  function addServerRow() {
    const a = ui.add, open = ui.key === ADD;
    const field = (id, prop, label, o = {}) => el('span', { className: 'px field' }, el('input', {
      id, value: a[prop], 'aria-label': label, placeholder: o.placeholder ?? label, type: o.type ?? 'text', autocomplete: 'off', spellcheck: false, maxLength: o.max ?? 200,
      on: { input: (e) => { a[prop] = e.target.value; }, keydown: (e) => { if (e.key === 'Enter') save(); else if (e.key === 'Escape') { e.stopPropagation(); closeKey(); } } } }));
    const save = () => {
      const label = a.label.trim(), url = a.url.trim();
      if (!label) return $(`${ADD}-name`)?.focus() ?? $(`key-${ADD}`)?.focus();
      if (!url) return $(`${ADD}-url`)?.focus();
      ui.addSent = (state.localServers ?? []).length;
      send({ type: 'panel_local_add', label, baseUrl: url, key: a.key.trim(), images: a.images });
    };
    return el('li', { className: `acct${open ? ' open' : ''}` },
      el('div', { className: 'setting' },
        el('span', { className: 'acct-label', 'data-tip': 'llama.cpp, vLLM, oMLX or any OpenAI-compatible server.' }, 'Another server'),
        el('span', { className: 'row-btns' }, link(open ? 'Cancel' : 'Add server', () => toggleKey(ADD), { k: `addkey:${ADD}`, aria: open ? 'Cancel adding a server' : 'Add a server' }))),
      open ? el('div', { className: 'addserver', 'data-anim': `key-${ADD}` },
        // CLU overhaul: free online providers with an OpenAI-compatible API (the routes OpenUltron uses). Each needs a
        // free account and its API key; free tiers have rate limits. Nothing is sent anywhere until Save.
        el('div', { className: 'links' }, el('span', { className: 'muted', textContent: 'Presets: ' }),
          ...PRESETS.map((p) => link(p.label, () => { Object.assign(a, { label: p.label, url: p.url, images: p.images }); render(`${ADD}-key`); note(p.note); }, { k: `preset:${p.id}`, aria: `Fill in ${p.label}` }))),
        el('div', { className: 'keyform' }, field(`key-${ADD}`, 'label', 'Server name', { placeholder: 'Name', max: 40 }), field(`${ADD}-url`, 'url', 'Server address', { placeholder: 'http://127.0.0.1:8080', max: 500 })),
        el('div', { className: 'keyform' }, field(`${ADD}-key`, 'key', 'API key (optional)', { type: 'password', max: 1000 }), btn('Save', save, { k: `save:${ADD}` })),
        toggle('Its models can see images', 'Most servers don\'t say, so tell me.', a.images, () => { a.images = !a.images; render(`img:${ADD}`); }, `img:${ADD}`)) : null);
  }
  function appearancePage() {
    const tabs = [['look', 'Look'], ['size', 'Size']], t = pageTab('appearance', tabs);
    const head = el('div', { className: 'mhead' }, tabRow('Appearance', 'look-panel', tabs, t, (id) => { ui.tabs.appearance = id; }));
    return [head, tabPanel('look-panel', t, t === 'look'
      ? [group(null, 'Each look has its own name and voice.', null, lookTiles()),
        state.appearance ? group('How they appear', 'Only how they are drawn: memory, personality and the conversation stay as they are.', null,
          el('p', { className: 'sub', textContent: 'CLU' }),
          picks('CLU appearance', [['original', 'Original'], ['neural', 'Neural']], state.appearance.clu, (v) => act(`appearance:clu:${v}`), 'appearance-clu',
            { original: 'His particle face: the original design.', neural: 'A neural orb: a lattice shell, turning rings, plates and a living core.' }),
          el('p', { className: 'sub', textContent: 'MALVEX' }),
          picks('MALVEX appearance', [['neural', 'Neural'], ['classic', 'Classic']], state.appearance.malvex, (v) => act(`appearance:malvex:${v}`), 'appearance-malvex',
            { neural: 'His own neural orb: red, spined and restless.', classic: 'The chrome machine.' }),
          el('p', { className: 'sub', textContent: 'ISHA' }),
          picks('ISHA appearance', [['face', 'Face'], ['classic', 'Classic']], state.appearance.isha ?? 'face', (v) => act(`appearance:isha:${v}`), 'appearance-isha',
            { face: 'Her particle face: lilac and rose light, with expressions and speech.', classic: 'The earlier hologram.' })) : null]
      : group(null, 'How big I am on your screen.', null, picks('Size', state.sizes, state.size, (x) => act(`size:${x}`), 'size', SIZE_TIPS)))];
  }
  // The looks as live tiles: each one's character, playing, at the size picked below. Kept between renders (a state update mustn't restart
  // them); hovering or focusing one makes it wave; picking it makes it cheer.
  const tiles = new Map();
  function lookTiles() {
    const g = tiles.get('_group') ?? el('div', { className: 'looks', role: 'radiogroup', 'aria-label': 'Look' });
    tiles.set('_group', g);
    g.replaceChildren(...state.looks.map(([id, name]) => {
      let t = tiles.get(id);
      if (!t) {
        const cv = el('canvas', { 'aria-hidden': 'true' });
        const b = el('button', { className: 'px looktile', type: 'button', role: 'radio', 'data-k': `look:${id}` }, cv, el('span', { className: 'name', textContent: name }));
        const r = liveRoamie(cv, 104, 76, { look: id, y: 0.55, form: state.size });
        t = { b, r, waved: 0 };
        const wave = () => { if (r && Date.now() - t.waved > 3500) { t.waved = Date.now(); r.act('wave'); } };
        b.addEventListener('pointerenter', wave);
        b.addEventListener('focus', () => b.matches(':focus-visible') && wave());
        b.addEventListener('click', () => { if (state.look !== id) { r?.act('hype'); act(`look:${id}`); } });
        tiles.set(id, t);
        r?.appear('crt');
      }
      t.r?.setForm(state.size);
      const on = state.look === id;
      t.b.setAttribute('aria-checked', String(on)); t.b.tabIndex = on ? 0 : -1;
      t.b.dataset.tip = on ? `I'm ${name} now.` : `Switch me to ${name}, with ${name}'s own voice.`;
      return t.b;
    }));
    return g;
  }
  // How loud I am: my voice and my sounds together (#136). Moving it shows the level; letting go saves it.
  function volumeRow() {
    const said = el('p', { className: 'why', 'aria-hidden': 'true' });
    const show = (n) => {
      const t = n === 0 ? 'Muted' : `${n}%`;
      range.style.setProperty('--p', n / 100);
      range.setAttribute('aria-valuetext', t);
      said.textContent = t;
    };
    const range = el('input', {
      type: 'range', className: 'effort-range', min: 0, max: 100, step: 5, value: state.volume ?? 100, 'data-k': 'volume', 'aria-label': 'Volume',
      on: { input: (e) => show(Number(e.target.value)), change: (e) => act(`volume:${e.target.value}`) },
    });
    show(Number(range.value));
    return el('div', { className: 'effort' }, el('p', { className: 'sub', textContent: 'Volume' }), range, said);
  }
  // CLU 2: a slider like the volume's, for the voice's speed and quality: shows the value while moving, saves on release.
  function slider(label, k, { min, max, step, value, fmt, hint }, onSave) {
    const said = el('p', { className: 'why', 'aria-hidden': 'true' });
    const show = (n) => { range.style.setProperty('--p', (n - min) / (max - min)); range.setAttribute('aria-valuetext', fmt(n)); said.textContent = fmt(n); };
    const range = el('input', { type: 'range', className: 'effort-range', min, max, step, value, 'data-k': k, 'aria-label': label,
      on: { input: (e) => show(Number(e.target.value)), change: (e) => onSave(Number(e.target.value)) } });
    show(Number(value));
    return el('div', { className: 'effort' }, el('p', { className: 'sub', textContent: label }), hint ? el('p', { className: 'why wrap', textContent: hint }) : null, range, said);
  }
  const mb = (n) => `${Math.round(n / 1e6)} MB`;
  // The voice model's files: installed (offline-ready), missing, damaged, or downloading (with progress and Cancel).
  function voiceModelRow(m) {
    const p = m.progress, pct = p?.total ? Math.floor((p.done / p.total) * 100) : 0;
    const status = m.installing ? `Downloading… ${pct}% (${mb(p?.done ?? 0)} of ${mb(m.bytes)})`
      : m.state === 'ready' ? 'Installed. Works offline.'
      : m.state === 'checking' ? 'Checking the voice files…'
      : m.state === 'corrupt' ? `${m.bad} file${m.bad === 1 ? '' : 's'} damaged. Repair downloads only what's wrong.`
      : m.state === 'incomplete' ? `${m.missing} file${m.missing === 1 ? '' : 's'} missing. Repair downloads only those.`
      : `Not installed. A one-time ${mb(m.bytes)} download, then no network is needed.`;
    const bad = !m.installing && (m.state === 'corrupt' || m.state === 'incomplete' || !!m.error);
    return [
      el('div', { className: 'setting voice-model', 'data-k': 'tts-model' },
        el('span', {}, `${m.name ?? 'Supertonic 3'}`, el('small', { className: bad ? 'bad' : m.state === 'ready' ? 'good' : '', role: bad ? 'alert' : 'status', textContent: m.error ? `${status} ${m.error}` : status })),
        el('span', { className: 'row-btns' },
          m.installing ? link('Cancel', () => act('tts:cancel'), { k: 'tts:cancel', aria: 'Cancel the voice download' })
            : m.state === 'ready' ? link('Check files', () => act('tts:recheck'), { k: 'tts:recheck', aria: 'Check every voice file against its checksum' })
            : m.state === 'missing' ? btn('Install', () => act('tts:install'), { k: 'tts:install', aria: `Download the voice (${mb(m.bytes)})` })
            : m.state === 'checking' ? null
            : btn('Repair', () => act('tts:repair'), { k: 'tts:repair', aria: 'Repair the voice files' }))),
      m.installing ? el('div', { className: 'loadbar', role: 'progressbar', 'aria-label': 'Voice download', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': pct },
        el('span', { style: `--p: ${pct / 100}` })) : null,
    ];
  }
  // One voice: its id and what its file says about it (the M/F naming and its source recording's rate), Hear and pick.
  function voiceTile(v, on) {
    const what = `${v.group === 'male' ? 'Male' : 'Female'} · ${v.sourceRate / 1000} kHz source`;
    return el('div', { className: `vtile${on ? ' on' : ''}` },
      el('button', { type: 'button', className: 'vpick', 'aria-pressed': String(on), 'data-k': `voice:${v.id}`, 'aria-label': `Use voice ${v.id}, ${what}`, on: { click: () => act(`tts:voice:${v.id}`) } },
        el('b', { textContent: v.id }), el('small', { textContent: v.group === 'male' ? 'Male' : 'Female' }), el('small', { textContent: `${v.sourceRate / 1000} kHz source` })),
      el('button', { type: 'button', className: 'vhear', 'data-k': `hear:${v.id}`, 'aria-label': `Hear voice ${v.id}`, 'data-tip': `Hear ${v.id}: “${state.tts?.previewText ?? ''}”`, on: { click: () => act(`tts:preview:${v.id}`) } },
        el('span', { className: 'play', 'aria-hidden': 'true' })));
  }
  // A folder path typed in (Enter saves, Esc closes): plain text, not a key field.
  function folderForm(id, now, onsave) {
    const input = el('input', { type: 'text', id: `key-${id}`, autocomplete: 'off', spellcheck: false, placeholder: now || 'Full folder path', 'aria-label': 'Folder for the voice files', maxLength: 1000 });
    const save = () => { const v = input.value.trim(); if (!v) return input.focus(); onsave(v); input.value = ''; closeKey(); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); else if (e.key === 'Escape') { e.stopPropagation(); closeKey(); } });
    return el('div', { className: 'keyform', hidden: ui.key !== id, 'data-anim': `key-${id}` }, el('span', { className: 'px field' }, input), btn('Use', save, { k: `save:${id}` }));
  }
  // CLU: the original CLU's personality settings (Settings > General & personality): how I talk, what I call you, your
  // own instructions, and quiet hours. Each is a line in my instructions only once changed from its default.
  function personalityPage() {
    const p = state.personality;
    if (!p) return [group('Personality', null, null, el('p', { className: 'empty', textContent: 'Loading…' }))];
    const setp = (key, value) => send({ type: 'panel_persona', key, value });
    ui.pDraft ??= { address: p.address, custom: p.custom };
    const text = (key, label, hint, o = {}) => el('label', { className: 'memf' }, el('span', {}, label),
      el('span', { className: 'px field' }, el(o.area ? 'textarea' : 'input', { id: `persona-${key}`, value: ui.pDraft[key] ?? '', maxLength: o.max, rows: o.area ? 5 : undefined, autocomplete: 'off', 'aria-label': label, placeholder: o.placeholder ?? '',
        on: { input: (e) => { ui.pDraft[key] = e.target.value; enable('persona-save', changed('address') || changed('custom')); } } })), hint ? el('small', { className: 'why wrap', textContent: hint }) : null);
    const changed = (k) => (ui.pDraft[k] ?? '') !== (p[k] ?? '');
    const enable = (k, on) => { const b = document.querySelector(`[data-k="${k}"]`); if (b) b.disabled = !on; };
    const q = p.quiet;
    return [
      group('How I talk', p.character === 'clu' ? 'Each choice changes my instructions from the next message on.' : 'These shape how CLU talks. MALVEX and ISHA keep their own manner.', null,
        ...p.settings.map((s) => el('div', { className: 'reveal' }, el('p', { className: 'sub', textContent: s.label }),
          picks(s.label, s.choices, s.value, (v) => setp(s.key, v), `persona-${s.key}`)))),
      group('You', null, null,
        text('address', 'What I call you', 'Empty: your name.', { max: p.limits.address, placeholder: 'e.g. boss, or your first name' }),
        text('custom', 'Your instructions', 'Added to my instructions as you write them.', { area: true, max: p.limits.custom }),
        el('div', { className: 'links memacts' },
          btn('Save', () => { setp('address', ui.pDraft.address ?? ''); setp('custom', ui.pDraft.custom ?? ''); ui.pDraft = null; note('Saved.'); }, { kind: 'primary', k: 'persona-save', disabled: !changed('address') && !changed('custom') }),
          changed('address') || changed('custom') ? link('Undo', () => { ui.pDraft = null; render(); }, { k: 'persona-undo' }) : null)),
      group('Quiet hours', q.now && q.on ? 'Quiet now.' : 'No messages of my own in this window.', null,
        toggle('Quiet hours', `${q.start} to ${q.end}`, q.on, () => setp('quiet', { on: !q.on }), 'quiet-on'),
        q.on ? el('div', { className: 'setting' }, el('span', {}, 'From', el('small', { textContent: 'Start and end, 24-hour' })),
          el('span', { className: 'row-btns' },
            el('span', { className: 'px field' }, el('input', { type: 'time', value: q.start, 'aria-label': 'Quiet hours start', 'data-k': 'quiet-start', on: { change: (e) => e.target.value && setp('quiet', { start: e.target.value }) } })),
            el('span', { className: 'px field' }, el('input', { type: 'time', value: q.end, 'aria-label': 'Quiet hours end', 'data-k': 'quiet-end', on: { change: (e) => e.target.value && setp('quiet', { end: e.target.value }) } })))) : null,
        q.on ? toggle('Mute my voice', 'In quiet hours I answer in text only.', q.muteSpeech, () => setp('quiet', { muteSpeech: !q.muteSpeech }), 'quiet-mute') : null),
      (() => { const pr = state.proactive; if (!pr) return null;
        const sw = (k, label, hint) => toggle(label, hint, pr[k], () => act(`proactive:${k}`), `proactive-${k}`);
        return group('Speaking first', 'When I may start a conversation myself. Never in quiet hours.', null,
          sw('on', 'Speak first', `At most ${pr.maxPerDay} a day, ${pr.gapHours} hours apart.`),
          pr.on ? el('div', { className: 'reveal' },
            sw('followUps', 'Follow-ups', 'Ask how a dated event you mentioned went (an exam, a trip).'),
            sw('wellbeing', 'Well-being check-ins', 'If a recent memory says you were unwell or upset, ask how you are.'),
            sw('checkIns', 'Evening check-in', 'Ask about your day between 6 and 9 pm, if we haven’t talked for a while.'),
            sw('battery', 'Low battery', 'Say when the battery is at 15% or less and not charging.'),
            el('p', { className: 'sub', textContent: 'At most a day' }), picks('At most a day', [1, 2, 3, 4].map((n) => [n, String(n)]), pr.maxPerDay, (v) => act(`proactive:max:${v}`), 'proactive-max'),
            el('p', { className: 'sub', textContent: 'Hours apart' }), picks('Hours apart', [2, 4, 8].map((n) => [n, String(n)]), pr.gapHours, (v) => act(`proactive:gap:${v}`), 'proactive-gap'),
            pr.history?.length ? el('p', { className: 'why wrap', textContent: `Last: “${pr.history[0].text}” (${stamp(pr.history[0].ts)})` }) : null) : null);
      })(),
      (() => { const r = p.remarks; if (!r) return null;
        return group('While I work', 'Short remarks during longer jobs ("Let me check a few sources."), only when something really starts. Simple questions get a straight answer.', null,
          toggle('Remarks while working', 'Off: the short "One sec." I used to say instead.', r.on, () => setp('remarks', { on: !r.on }), 'remarks-on'),
          r.on ? toggle('Say them out loud', 'Off: shown in the console only; my answers are still spoken.', r.spoken, () => setp('remarks', { spoken: !r.spoken }), 'remarks-spoken') : null,
          r.on ? el('div', { className: 'reveal' }, el('p', { className: 'sub', textContent: 'How often' }),
            picks('How often', [['minimal', 'Minimal'], ['balanced', 'Balanced'], ['expressive', 'Expressive']], r.frequency, (v) => setp('remarks', { frequency: v }), 'remarks-frequency',
              { minimal: 'Only on a long wait.', balanced: 'At the start of a longer job and when a search or the work begins.', expressive: 'A little more, still never on simple questions.' }),
            el('p', { className: 'sub', textContent: 'Humour' }),
            picks('Humour in remarks', [['off', 'Off'], ['subtle', 'Subtle'], ['normal', 'Normal']], r.humour, (v) => setp('remarks', { humour: v }), 'remarks-humour')) : null);
      })(),
      group('Ending a live conversation', 'Besides “bye” and the like, saying one of these ends it.', null,
        el('label', { className: 'memf' }, el('span', {}, 'End phrases'),
          el('span', { className: 'px field' }, el('textarea', { id: 'persona-end', rows: 3, value: ui.endDraft ??= (p.endPhrases ?? []).join('\n'), 'aria-label': 'End phrases', on: { input: (e) => { ui.endDraft = e.target.value; enable('persona-end-save', ui.endDraft !== (p.endPhrases ?? []).join('\n')); } } })),
          el('small', { className: 'why wrap', textContent: 'One per line, up to 10. Only the whole of what you say counts.' })),
        el('div', { className: 'links memacts' }, btn('Save', () => { setp('endPhrases', ui.endDraft ?? ''); ui.endDraft = null; note('Saved.'); }, { kind: 'primary', k: 'persona-end-save', disabled: (ui.endDraft ?? '') === (p.endPhrases ?? []).join('\n') }))),
    ];
  }
  // CLU: pronunciation fixes ("word=say it like this", the original's SpeechTextPreprocessor) and the metallic tone (its
  // VoiceEffect), for spoken replies only.
  function voiceExtras() {
    const p = state.personality;
    if (!p) return null;
    ui.pron ??= p.pronunciations.join('\n');
    const changed = ui.pron !== p.pronunciations.join('\n');
    return el('div', { className: 'reveal', 'data-anim': 'tts-extras' },
      slider('Metallic tone', 'tts-metallic', { min: 0, max: 1, step: 0.05, value: p.metallic, fmt: (n) => (n ? `${Math.round(n * 100)}%` : 'Off'), hint: 'A ringing, synthetic edge on my voice.' }, (n) => send({ type: 'panel_persona', key: 'metallic', value: n })),
      el('label', { className: 'memf' }, el('span', {}, 'Pronunciation fixes'),
        el('span', { className: 'px field' }, el('textarea', { id: 'tts-pron', rows: 4, value: ui.pron, 'aria-label': 'Pronunciation fixes', placeholder: 'Ashutosh=Aa-shu-tosh', on: { input: (e) => { ui.pron = e.target.value; const b = document.querySelector('[data-k="tts-pron-save"]'); if (b) b.disabled = ui.pron === p.pronunciations.join('\n'); } } })),
        el('small', { className: 'why wrap', textContent: 'One per line: the word, =, then how to say it. Only what I say changes, not what you read.' })),
      el('div', { className: 'links memacts' }, btn('Save', () => { send({ type: 'panel_persona', key: 'pronunciations', value: ui.pron }); ui.pron = null; note('Saved.'); }, { kind: 'primary', k: 'tts-pron-save', disabled: !changed })));
  }
  function speakingPage() {
    const t = state.tts ?? { model: { state: 'checking' } }, m = t.model ?? { state: 'checking' };
    const ready = m.state === 'ready' && !m.installing;
    const why = m.installing ? 'My voice is still downloading.' : m.state === 'missing' ? 'Install my voice below first: a one-time download.' : 'Repair my voice files below first.';
    const voices = t.voices ?? [];
    return [
      group('Spoken replies', 'Hear me as well as read me.', null,
        picks('Replies', [['text', 'Text only'], ['voice', 'Voice and text']], state.replies, (x) => {
          if (x === 'voice' && !ready) { note(why, true); render('tts-model'); return; }
          act(`replies:${x}`);
        }, 'replies', { text: 'I answer in writing only.', voice: 'I say my answers out loud too, in the voice below.' }),
        volumeRow()),
      group('Voice', 'Supertonic 3, on this computer: no account and no key, and it works offline.', null,
        voiceModelRow(m),
        ready ? el('div', { className: 'reveal', 'data-anim': 'voices' },
          el('p', { className: 'sub', textContent: 'Voices' }),
          el('p', { className: 'why wrap', textContent: 'Press ▶ to hear one, made on this computer. Every voice says the same words.' }),
          ['male', 'female'].map((g) => el('div', { className: 'vgrid', role: 'group', 'aria-label': g === 'male' ? 'Male voices' : 'Female voices' },
            voices.filter((v) => v.group === g).map((v) => voiceTile(v, v.id === t.voice))))) : null,
        ready ? el('div', { className: 'reveal', 'data-anim': 'tts-lang' },
          el('p', { className: 'sub', textContent: 'Language' }),
          el('p', { className: 'why wrap', textContent: 'What I read my replies in. Pronunciation is better in some languages than others; Hindi text in an English reply is read as Hindi.' }),
          el('span', { className: 'px field select' },
            el('select', { 'aria-label': 'Language I speak in', 'data-k': 'tts-lang', on: { change: (e) => act(`tts:lang:${e.target.value}`) } },
              (t.langs ?? []).map((l) => el('option', { value: l.code, textContent: `${l.name} (${l.code})`, selected: l.code === t.lang }))))) : null,
        ready ? slider('Speed', 'tts-speed', { min: t.limits.speed.min, max: t.limits.speed.max, step: 0.05, value: t.speed, fmt: (n) => `${n.toFixed(2)}×` }, (n) => act(`tts:speed:${n}`)) : null,
        ready ? voiceExtras() : null,
        ready ? slider('Quality', 'tts-steps', { min: t.limits.steps.min, max: t.limits.steps.max, step: 1, value: t.steps, fmt: (n) => `${n} steps`, hint: 'More steps sound cleaner and take longer.' }, (n) => act(`tts:steps:${n}`)) : null),
      group('Voice files', 'Where the model is kept, and its licence.', null,
        el('div', { className: 'setting' },
          el('span', {}, 'Folder', el('small', { title: m.dir ?? '', textContent: m.dir ?? '' })),
          el('span', { className: 'row-btns' },
            link(ui.key === 'ttsdir' ? 'Cancel' : 'Change', () => toggleKey('ttsdir'), { k: 'addkey:ttsdir', aria: 'Use another folder for the voice files' }),
            m.custom && ui.key !== 'ttsdir' ? link('Use default', () => act('tts:dir_default'), { k: 'tts:dir_default', aria: 'Go back to the default folder' }) : null)),
        folderForm('ttsdir', m.dir ?? '', (dir) => send({ type: 'panel_ttsdir', dir })),
        el('div', { className: 'setting' },
          el('span', {}, 'Licence', el('small', { className: 'wrap', textContent: `${m.name ?? 'Supertonic 3'} by ${m.maker ?? 'Supertone Inc.'}, ${m.license ?? 'OpenRAIL-M'}: free to use, with use restrictions. The licence file is in the folder above. Revision ${m.revision ?? ''}.` })))),
      group('On screen', 'How long my replies stay up.', null,
        toggle('Keep replies up', state.keepReplies ? 'They stay until you click them or press Esc.' : 'They go once you’ve had time to read them.', state.keepReplies, () => act('keepreplies'), 'keepreplies')),
    ];
  }
  // Which mic I listen on (from #59, by overspend1): automatic (the system's default, or on a Mac the built-in mic while
  // that's a Bluetooth headset, which would drop to call-quality sound), or one picked here, kept while it's unplugged.
  function micPicker(v) {
    if (!v.mics?.length) return null;
    const gone = v.mic && !v.mics.some((m) => m.id === v.mic);
    return el('div', { className: 'reveal', 'data-anim': 'mic' },
      el('p', { className: 'sub', textContent: 'Microphone' }),
      el('span', { className: 'px field select' },
        el('select', { 'aria-label': 'Microphone', 'data-k': 'mic', on: { change: (e) => act(`mic:${e.target.value}`) } },
          el('option', { value: '', textContent: v.micAuto ? `Automatic (${v.micAuto})` : 'Automatic', selected: !v.mic }),
          v.mics.map((m) => el('option', { value: m.id, textContent: m.name, selected: m.id === v.mic })),
          gone ? el('option', { value: v.mic, textContent: 'Picked mic (unplugged, using automatic)', selected: true }) : null)));
  }
  // The language I listen for (macOS). 'auto' follows the Mac's own languages; a locale id names one. langOnline: true when
  // Apple's servers recognise it (the audio leaves this Mac); null when unknown, which is what Arabic and Hebrew do today.
  const SPEAK_LANGS = [['auto', 'Automatic (my Mac\'s languages)'], ['en-US', 'English'], ['ar-SA', 'العربية · Arabic'], ['he-IL', 'עברית · Hebrew'],
    ['es-ES', 'Español · Spanish'], ['fr-FR', 'Français · French'], ['de-DE', 'Deutsch · German'], ['it-IT', 'Italiano · Italian'],
    ['pt-BR', 'Português · Portuguese'], ['ja-JP', '日本語 · Japanese'], ['ko-KR', '한국어 · Korean'], ['zh-CN', '中文 · Chinese'], ['hi-IN', 'हिन्दी · Hindi']];
  const SPEAK_ONLINE = 'This language goes to Apple\'s servers. Add it under Dictation in System Settings to keep it on this Mac.';
  // The Speak in select, shown on a Mac while voice control is on, with the online hint under it when it applies.
  function speakPicker(v) {
    const lang = v.lang ?? 'auto';
    const online = v.langOnline === true || (['ar-SA', 'he-IL'].includes(lang) && v.langOnline == null);
    return el('div', { className: 'reveal', 'data-anim': 'speakin' },
      el('p', { className: 'sub', textContent: 'Speak in' }),
      el('p', { className: 'why wrap', textContent: 'The language you talk to me in.' }),
      el('span', { className: 'px field select' },
        el('select', { 'aria-label': 'Language I speak', 'data-k': 'speechlang', on: { change: (e) => act(`speechlang:${e.target.value}`) } },
          SPEAK_LANGS.map(([code, label]) => el('option', { value: code, textContent: label, dir: 'auto', selected: code === lang })))),
      online ? el('p', { className: 'why wrap', role: 'status', textContent: SPEAK_ONLINE }) : null);
  }
  // Wayland: the commands to bind to keys in the desktop's settings (no app may hold its own shortcuts there).
  // A command shows only after copying it failed, so it can be copied by hand.
  const BIND_ROWS = [['talk', 'Talk to me'], ['summon', 'Show or hide me'], ['ask', 'Ask me'], ['list', 'Your list'], ['panel', 'This panel']];
  // Talking to me, and when the mic opens without a key.
  function listeningPage() {
    const v = state.voice;
    if (!v) return [group('Listening', 'Voice input isn’t available on this computer.', null)];
    const needs = (hint) => (v.on ? hint : 'Needs Voice control on');
    const tabs = [['talking', 'Talking'], ['handsfree', 'Hands-free']], t = pageTab('listening', tabs);
    const head = el('div', { className: 'mhead' }, tabRow('Listening', 'listen-panel', tabs, t, (id) => { ui.tabs.listening = id; }));
    return [head, tabPanel('listen-panel', t, t === 'talking'
      ? group(null, 'Speak instead of typing.', null,
        toggle('Voice control', v.download
          ? (v.download.status === 'downloading' ? `Downloading the voice model… ${v.download.pct}%` : v.download.status === 'error' ? 'The download failed' : `Needs a ${v.download.size} download`)
          : v.keys ? `Hold ${v.keys} to talk` : 'Press your talk shortcut to talk', v.on, () => act('voice'), 'voice'),
        v.download && v.download.status !== 'downloading' ? el('div', { className: 'links' }, link(v.download.status === 'error' ? 'Retry the download' : `Download (${v.download.size})`, () => act('voicedl'), { k: 'voicedl' })) : null,
        micPicker(v),
        v.mac ? toggle('Mute Mac while talking', 'Other sounds go quiet while you talk', v.mute, () => act('mutetalk'), 'mutetalk') : null,
        v.mac && v.on ? speakPicker(v) : null)
      : group(null, 'When the mic opens without a key.', null,
        toggle('Auto-listen', needs(v.listenEvery ? 'Mic opens after every spoken reply.' : 'Mic opens when I ask you something.'), v.autoListen, () => act('autolisten'), 'autolisten'),
        toggle('Live conversation', needs(v.wake ? 'Say the wake word or “let’s talk”, then just keep talking. Bye, Esc or a pause ends it.' : 'Say “let’s talk”, then just keep talking. Bye, Esc or a pause ends it.'), v.liveVoice, () => act('livevoice'), 'livevoice'),
        v.autoListen && v.listenChoices ? el('div', { className: 'reveal', 'data-anim': 'listen-more' },
          toggle('After every reply', needs('Not just questions, so you can keep talking.'), v.listenEvery, () => act('listenevery'), 'listenevery'),
          el('p', { className: 'sub', textContent: 'Mic waits for you' }),
          picks('Mic waits for you', v.listenChoices.map((s) => [String(s), `${s} s`]), String(v.listenSecs), (x) => act(`listensecs:${x}`), 'listensecs')) : null,
        toggle('Listen after reminders', needs('Mic opens after a reminder, so you can say “snooze 10 minutes”.'), v.snoozeListen, () => act('snoozelisten'), 'snoozelisten'),
        v.wake ? toggle('Wake word', needs(`Say “Hey ${v.wakeName || 'Roamies'}” to talk. Mic stays on.`), v.wakeWord, () => act('wakeword'), 'wakeword') : null,
        v.wake ? el('div', { className: 'setting' }, el('span', {}, 'Wake word name', el('small', { textContent: `Hey ${v.wakeName || 'Roamies'}` })),
          link('Change', () => act('wakename'), { k: 'wakename', aria: 'Change the wake word name' })) : null))];
  }
  // The keys that work from anywhere. On Wayland no app may hold its own, so it lists the commands to bind instead.
  const SHORTCUT_LABELS = { summon: 'Show or hide me', snap: 'Ask about an area', list: 'Your list' };
  function shortcutsPage() {
    const b = state.bind, sc = state.shortcuts, w = state.writeKeys;
    if (b) {
      return [group('Shortcuts', 'Add these as custom shortcuts in your keyboard settings, with any keys you like.', null,
        BIND_ROWS.filter(([k]) => b[k]).map(([k, label]) => el('div', { className: 'setting' },
          el('span', {}, label, ui.bindShown.has(k) ? el('small', { className: 'cmd', textContent: b[k] }) : null),
          link('Copy', () => send({ type: 'copy_bind', which: k }), { k: `bind-${k}`, aria: `Copy the command for ${label.toLowerCase()}` }))))];
    }
    if (!sc) return [group('Shortcuts', 'This computer doesn’t allow shortcuts that work from anywhere.', null)];
    return [
      sc.talk ? group('Talk', 'Hold two keys to talk. Tap them to talk hands-free.', null,
        picks('Talk keys', sc.talk.pairs, sc.talk.value, (x) => act(`talk:${x}`), 'talk',
          Object.fromEntries(sc.talk.pairs.map(([id, keys]) => [id, `Hold ${keys} to talk. If they’re your typing keys, the two swap.`])))) : null,
      w ? group('Type to me', 'Tap two keys together to open a text box by the cursor.', null,
        picks('Type-to-ask keys', [...w.pairs, ['off', 'Off']], w.value, (x) => act(`write:${x}`), 'write',
          Object.fromEntries([...w.pairs.map(([id, keys]) => [id, `Tap ${keys} together, anywhere, to type to me.`]),
            ['off', 'No tap opens the text box, so the keys stay free for other apps. The Ask button on Home still opens it.']]))) : null,
      group('Other keys', 'Press Change, then the new keys. Esc cancels.', null,
        sc.keys.map(({ id, words }) => {
          const rec = ui.rec === id, label = SHORTCUT_LABELS[id] ?? id;
          return el('div', { className: `setting${rec ? ' recording' : ''}` },
            el('span', {}, label, el('small', { textContent: rec ? 'Press the new keys…' : words, 'aria-live': rec ? 'polite' : null })),
            link(rec ? 'Cancel' : 'Change', () => { ui.rec = rec ? null : id; render(`rec-${id}`); }, { k: `rec-${id}`, aria: rec ? `Stop changing the keys for ${label.toLowerCase()}` : `Change the keys for ${label.toLowerCase()}` }));
        })),
    ];
  }
  // Things I do on my own through the day.
  function routinesTab() {
    const f = state.focus;
    return { body: [
      group(null, 'Things I do on my own through the day.', null,
        state.brief ? toggle('Morning briefing', 'The first time you talk to me each day, I start with what’s due.', state.brief.on, () => act('morningbrief'), 'morningbrief') : null,
        state.brief?.on && state.brief.canTodoist ? toggle('Include Todoist', 'I read your Todoist window (opening it if needed). Stay signed in.', state.brief.todoist, () => act('brieftodoist'), 'brieftodoist') : null,
        f ? el('div', { className: 'setting' },
          el('span', {}, f.until ? 'Focus block running' : 'Focus distractions',
            el('small', { className: 'wrap', textContent: f.until ? `Until ${new Date(f.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}${f.task ? ` · ${f.task}` : ''}` : `Say “focus for 30 minutes”. I watch for: ${f.list.slice(0, 4).join(', ')}${f.list.length > 4 ? '…' : ''}` })),
          f.until ? link('Stop', () => act('focusstop'), { k: 'focusstop', aria: 'Stop the focus block' }) : link('Edit', () => act('distractions'), { k: 'distractions', aria: 'Edit the distraction list' })) : null),
      jobGroup(),
    ] };
  }
  // Work an agent does at set times. They're made by asking (schedule_job); here they're run, paused or removed.
  function jobGroup() {
    const jobs = state.jobs ?? [];
    return group('Scheduled jobs', 'Work an agent does for you at set times. Ask me to schedule one.', jobs.length || null,
      jobs.length ? el('ul', { className: 'list', 'aria-label': 'Scheduled jobs' }, jobs.map((j) => el('li', { className: 'item mem' },
        el('span', { className: 'text', dir: 'auto', title: j.title }, j.title,
          el('small', { textContent: `${j.next}${j.repeat ? ` · ↻ ${j.repeat}` : ''}` }),
          j.last ? el('small', { className: j.bad ? 'late' : '', textContent: j.last, title: j.last }) : null),
        el('span', { className: 'row-btns' },
          link('Run now', () => act(`job:run:${j.id}`), { k: `job:run:${j.id}`, aria: `Run ${j.title} now` }),
          link(j.paused ? 'Resume' : 'Pause', () => act(`job:${j.paused ? 'resume' : 'pause'}:${j.id}`), { k: `job:pause:${j.id}`, aria: `${j.paused ? 'Resume' : 'Pause'} ${j.title}` }),
          armed('Remove', 'Confirm', `job:remove:${j.id}`, `job:remove:${j.id}`, `Remove ${j.title}`))))) : el('p', { className: 'empty', textContent: 'No scheduled jobs yet.' }));
  }
  // Apps and services I use through their MCP servers. They're added by asking me (I find the server, ask before
  // connecting, and take any key in the chat input); here they're switched off, signed in to or removed.
  const CONN_STATE = { connected: (x) => `Connected · ${x.toolCount} tool${x.toolCount === 1 ? '' : 's'}`, 'needs-login': () => 'Needs sign-in', 'needs-key': (x) => `Needs a key${x.error ? ` (${x.error.replace(/^needs /, '')})` : ''}`,
    error: (x) => `Not working: ${x.error ?? 'no answer'}`, off: () => 'Off', connecting: () => 'Connecting…', idle: () => 'Not connected yet' };
  function connectionsTab() {
    const list = state.connections ?? [];
    const { box, nav } = paged('connections', list, (x) => {
      const bad = x.state === 'error' || x.state === 'needs-key' || x.state === 'needs-login';
      // Two lines: the connection and its switch, then its approval and actions (one row was too tight at 560px).
      const always = state.trustAll || x.trust === 'always';
      return el('li', { className: 'acct conn' },
        el('div', { className: 'setting' },
          el('span', { id: `lbl-mcp-${x.name}` }, el('span', { className: 'acct-name' }, x.name, x.state === 'connected' ? el('span', { className: 'led on', role: 'img', 'aria-label': 'Connected', 'data-tip': 'Connected' }) : null),
            el('small', { className: bad ? 'late' : '', textContent: (CONN_STATE[x.state] ?? CONN_STATE.idle)(x), title: x.where })),
          el('button', { className: 'px switch', type: 'button', role: 'switch', 'aria-checked': String(!!x.enabled), 'aria-labelledby': `lbl-mcp-${x.name}`, 'data-k': `mcp:sw:${x.name}`,
            on: { click: () => act(`mcp:${x.enabled ? 'off' : 'on'}:${x.name}`) } })),
        el('div', { className: 'conn-acts' },
          el('label', { className: 'conn-trust' }, el('span', { textContent: 'Approval' }),
            el('span', { className: 'px field select' },
              el('select', { 'aria-label': `Approval for ${x.name}`, 'data-k': `mcp:trust:${x.name}`, disabled: !!state.trustAll,
                title: state.trustAll ? 'Allow every connection is on' : null,
                on: { change: (e) => act(`mcp:trust:${x.name}:${e.target.value}`) } },
                el('option', { value: 'ask', textContent: 'Ask first', selected: !always }),
                el('option', { value: 'always', textContent: 'Always allow', selected: always })))),
          el('span', { className: 'row-btns' },
            x.state === 'needs-login' ? link('Sign in', () => act(`mcp:login:${x.name}`, true), { k: `mcp:login:${x.name}`, aria: `Sign in to ${x.name}` }) : null,
            armed('Remove', 'Confirm', `mcp:remove:${x.name}`, `mcp:remove:${x.name}`, `Remove the ${x.name} connection and its keys`))));
    }, { label: 'Connections', empty: 'No apps connected yet.' });
    return {
      body: [
        group(null, 'Apps like Linear and Notion I can use for you.', null,
          toggle('Allow every connection', 'No asking first. Deleting, sending or paying still asks.', !!state.trustAll, () => act('mcp:trustall'), 'trustall')),
        el('div', { className: 'group paged' }, box),
      ],
      foot: foot(btn('Connect an app', () => act('askconnect', true), { k: 'askconnect' }), nav),
    };
  }
  // What I may do, and when I start.
  // CLU: hand tracking (the original CLU's Hands): MediaPipe's hand landmarker, a one-time verified download, then a
  // camera page in the browser where pointing, pinching and dragging move CLU's widgets. Nothing installs on its own.
  function handsGroup() {
    const h = state.hands;
    if (!h) return null;
    const mb = (h.bytes / 1e6).toFixed(1);
    return group('Hand tracking', 'Point, pinch and drag in the air in front of your camera.', null,
      el('div', { className: 'setting' },
        el('span', {}, h.installed ? 'Installed' : h.installing ? 'Downloading…' : 'Not installed',
          el('small', { className: 'wrap', textContent: h.installing ? h.progress : h.installed ? `MediaPipe ${h.version}, checked by SHA-256. Works offline. ${h.licence}.` : `A one-time download of ${mb} MB from npm and Google (MediaPipe ${h.version}, ${h.licence}), every file checked against a pinned SHA-256. The camera picture never leaves this computer.${/^Failed/.test(h.progress) ? ` ${h.progress}` : ''}` })),
        el('span', { className: 'row-btns' },
          h.installed ? btn('Open Hands', () => act('hands:open'), { kind: 'primary', k: 'hands:open' }) : btn(h.installing ? 'Downloading…' : `Download ${mb} MB`, () => act('hands:install'), { kind: 'primary', k: 'hands:install', disabled: h.installing }),
          h.installed ? armed('Remove', 'Confirm', 'hands:remove', 'hands:remove', 'Remove the hand-tracking files') : null)),
      h.running ? el('p', { className: 'why wrap', textContent: 'Hands is open in your browser. It stops by itself after 30 minutes unused.' }) : null);
  }
  // CLU: the health of my data and its backups (the original CLU's MemoryHealth and DatabaseBackup).
  const KB = (n) => (n == null ? '' : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
  function careGroup() {
    const c = state.care;
    if (!c) return null;
    const h = c.health, fixable = h?.issues.some((i) => i.repairable);
    const label = { auto: 'Daily', manual: 'Made by you', 'before-restore': 'Before a restore' };
    return group('Health and backups', 'A check of my data, and copies of it to go back to. Restoring never deletes: what you have now is backed up first.', null,
      c.restored ? el('p', { className: c.restored.restored ? 'why wrap' : 'late wrap', role: 'status', textContent: c.restored.restored ? `Restored from ${c.restored.from}. What you had before is kept as ${c.restored.aside}.` : `The restore didn't happen: ${c.restored.problem}` }) : null,
      el('div', { className: 'setting' },
        el('span', {}, h ? (h.issues.length ? (h.ok ? 'Needs a repair' : 'Problems found') : 'Healthy') : 'Not checked yet',
          el('small', { className: `wrap${h && !h.ok ? ' late' : ''}`, textContent: h ? `${h.line}${h.repaired?.length ? ` Repaired: ${h.repaired.join('; ')}.` : ''} (checked ${stamp(h.checkedAt)})` : 'Checked once a day, or now.' })),
        el('span', { className: 'row-btns' },
          link(c.busy === 'check' ? 'Checking…' : 'Check now', () => act('care:check'), { k: 'care:check', disabled: !!c.busy }),
          fixable ? link(c.busy === 'repair' ? 'Repairing…' : 'Repair', () => act('care:repair'), { k: 'care:repair', disabled: !!c.busy, aria: 'Repair: only derived data and broken links, never your records' }) : null)),
      c.pending ? el('div', { className: 'setting' }, el('span', {}, 'Restore waiting', el('small', { className: 'wrap', textContent: `Quit CLU and open it again to restore ${c.pending}.` })),
        link('Cancel', () => act('care:cancel'), { k: 'care:cancel', aria: 'Cancel the restore' })) : null,
      el('ul', { className: 'list', 'aria-label': 'Backups' }, ...(c.backups.length ? c.backups.map((b) => el('li', { className: 'item mem' },
        el('span', { className: 'text' }, stamp(b.createdAt), el('small', { textContent: [label[b.label] ?? b.label, b.memories != null ? `${b.memories} memories` : '', b.files != null ? `${b.files} files` : '', KB(b.bytes)].filter(Boolean).join(' · ') })),
        el('span', { className: 'row-btns' }, armed('Restore', 'Confirm', `care:r:${b.name}`, `care:restore:${b.name}`, `Restore the backup of ${stamp(b.createdAt)}`)))) : [el('p', { className: 'empty', textContent: 'No backups yet. One is made each day.' })])),
      el('div', { className: 'links memacts' }, btn(c.busy === 'backup' ? 'Backing up…' : 'Back up now', () => act('care:backup'), { kind: 'primary', k: 'care:backup', disabled: !!c.busy })));
  }
  function generalPage() {
    return [
      group('General', 'What I may do, and when I start.', null,
        toggle('Sound effects', null, state.sound, () => act('sound'), 'sound'),
        state.notch != null ? group('Where I appear', 'Beside your cursor, or from the top of the screen.', null,
          picks('Where I appear', [['off', 'Beside the cursor'], ['drop', 'Capsule'], ...(state.notchReal ? [['spread', 'Notch']] : [])], state.notch, (x) => act(`notch_${x}`), 'notch',
            { off: 'Everything beside your cursor, as usual.', spread: 'Everything in the notch, widening sideways.', drop: state.notchReal ? 'Everything in a capsule that drops from the notch.' : 'Everything in a capsule at the top of the screen.' })) : null,
        state.gameMode != null ? toggle('Game mode', 'In a fullscreen game, I move to a panel at the edge of the screen.', state.gameMode, () => act('gamemode'), 'gamemode') : null,
        toggle('Allow file edits and commands', 'Change files and run commands', state.actions, () => act('actions'), 'actions'),
        state.actions ? toggle('Skip Allow prompts', 'Go ahead without asking first. Blocked steps stay blocked.', state.skipAllow, () => act('skipallow'), 'skipallow') : null,
        state.recentActivity != null ? toggle('Recent activity', 'Keep a list of what you asked and what I did on Home, until I quit.', state.recentActivity, () => act('recentactivity'), 'recentactivity') : null,
        state.learnSkills != null ? toggle('Learn skills', 'After a long task that worked, I keep the how-to for next time.', state.learnSkills, () => act('learnskills'), 'learnskills') : null,
        state.login ? toggle('Open at login', null, state.login.on, () => act('login'), 'login') : null,
        state.sync ? el('div', { className: 'setting' },
          el('span', {}, 'Sync memory', el('small', { title: state.sync.dir, textContent: !state.sync.dir ? 'Share reminders and memory with your other computer' : state.sync.error ? `Not syncing: ${state.sync.error}` : `Via ${state.sync.dir.split(/[\\/]/).filter(Boolean).pop()}${state.sync.at ? ` · ${new Date(state.sync.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}` })),
          state.sync.dir ? [state.sync.paused ? link('Sync anyway', () => act('syncallow'), { k: 'syncallow', danger: true, aria: 'Sync anyway, removing those items on every computer' }) : null,
            link('Stop', () => act('syncstop'), { k: 'syncstop', aria: 'Stop syncing memory' })] : link('Set up', () => act('syncsetup'), { k: 'syncsetup', aria: 'Set up memory sync' })) : null),
      group('Console', 'The full CLU console: a terminal to ask and command me, your system, today, my core and what I remember, in your browser.', null,
        el('div', { className: 'setting' }, el('span', {}, 'CLU console', el('small', { className: 'wrap', textContent: 'Served by CLU on this computer only, while it is open.' })),
          btn('Open console', () => act('console:open'), { kind: 'primary', k: 'console:open' }))),
      handsGroup(),
      careGroup(),
    ];
  }
  // Who made CLU 2 (creator.js: the name, the picture and the link, kept in one place) and where its source is.
  const MAKER_LINKS = [
    ['Source code', 'Open source under AGPL-3.0', CREATOR.source, 'Open the CLU source code on GitHub'],
  ];
  /** The creator's picture at one of CREATOR.sizes, or the placeholder (their initial in a tile) without one or if
   *  the file won't load. Pixel art stays sharp (no smoothing) and keeps its proportions. */
  function creatorAvatar(size = 'card') {
    const px = CREATOR.sizes[size] ?? CREATOR.sizes.card;
    const tile = () => el('span', { className: `creator-avatar placeholder ${size}`, textContent: CREATOR.name.slice(0, 1), 'aria-hidden': 'true' });
    if (!CREATOR.avatar) return tile();
    const img = el('img', { className: `creator-avatar ${size}`, src: CREATOR.avatar, alt: CREATOR.avatarAlt, width: px, height: px, decoding: 'async' });
    img.addEventListener('error', () => img.replaceWith(tile()), { once: true });
    return img;
  }
  let makerCard = null;
  function maker() {
    makerCard ??= el('div', { className: 'maker' }, creatorAvatar('card'), el('span', {}, CREATOR.name, el('small', { textContent: CREATOR.role })));
    return makerCard;
  }
  function aboutPage() {
    return [
      group('Made by', null, null, maker(),
        MAKER_LINKS.map(([label, hint, url, aria]) => el('div', { className: 'setting' },
          el('span', {}, label, el('small', { textContent: hint })),
          link('Open', () => send({ type: 'open_link', url }), { k: `maker-${label.toLowerCase().replace(/\s+/g, '-')}`, aria })))),
      group('Help', null, null,
        el('div', { className: 'links' },
          link('Setup guide', () => act('setup', true), { k: 'setup' }),
          link('Show logs', () => act('logs'), { k: 'logs' }),
          link('Save diagnostics', () => act('diagnostics'), { k: 'diagnostics', aria: 'Save a diagnostics file to send when something goes wrong' }),
          // Only once there is one: the latest error anyone saw, in full, for pasting into a report.
          state.problem ? link('Copy last error', copyProblem, { k: 'copy-problem' }) : null)),
    ];
  }

  // ---------------------------------------------------------------- What's new
  // One change per row, from whatsnew.json (written with each commit): this update's first, lit, then the rest.
  // This update: everything since the version they updated from (whatsNewFrom), else this version's own.
  let news = null;
  fetch('whatsnew.json').then((r) => r.json()).then((d) => { news = Array.isArray(d?.updates) ? d.updates : []; })
    .catch(() => { news = []; }).finally(() => { if (state && tab === 'whatsnew') render(); });
  const KIND = { new: 'New', improved: 'Improved', fixed: 'Fixed', removed: 'Removed' };
  const later = (a, b) => {
    const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
    for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
    return false;
  };
  function whatsNewPage() {
    if (!news) return [];
    const from = state.whatsNewFrom, now = state.version;
    const fresh = (u) => u.version == null || (from ? later(u.version, from) && !later(u.version, now) : u.version === now);
    const all = news.flatMap((u) => (u.items ?? []).map((it) => ({ ...it, version: u.version, date: u.date, fresh: fresh(u) })));
    all.sort((a, b) => b.fresh - a.fresh);
    const lit = all.filter((r) => r.fresh).length;
    const day = (d) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    const { box, nav } = paged('whatsnew', all, (r) => el('li', { className: `item wn${r.fresh ? ' fresh' : ''}` },
        el('div', { className: 'wn-top' },
          el('span', { className: 'wn-title', textContent: r.title }),
          el('span', { className: `wn-kind k-${r.kind}`, textContent: KIND[r.kind] ?? r.kind })),
        el('span', { className: 'wn-date', textContent: `${day(r.date)} · ${r.version ? `v${r.version}` : 'Not out yet'}` }),
        el('p', { className: 'wn-text', textContent: r.text }),
        r.fresh ? el('span', { className: 'sr-only', textContent: 'In this update.' }) : null),
    { label: "What's new", empty: 'Nothing here yet.' });
    return [
      el('div', { className: 'group paged' }, el('div', { className: 'ghead' },
        el('h2', {}, "What's new", el('span', { className: 'n', textContent: `v${now}` })),
        el('p', { textContent: lit ? `The lit ${lit === 1 ? 'one is' : `${lit} are`} what's new in this update.` : 'Everything I changed lately, newest first.' })), box),
      foot(null, nav),
    ];
  }

  // ---------------------------------------------------------------- render
  const PANES = { home, memory, archive: archivePage, family: familyPage, built: builtPage, abilities: abilitiesPage, model: modelPage, personality: personalityPage, appearance: appearancePage, speaking: speakingPage, listening: listeningPage, shortcuts: shortcutsPage, general: generalPage, about: aboutPage, whatsnew: whatsNewPage };
  // Pages by tab name, in a Map so no name can reach an object's built-in methods.
  const PAGES = new Map(Object.entries(PANES));
  // focusKey: what to focus after (a data-k, or an element id); otherwise whatever had focus keeps it.
  function render(focusKey, animate = false) {
    if (!state) return;
    const active = document.activeElement;
    // Never rebuild under someone typing a key: catch up when they leave the field.
    if (!focusKey && !animate && active?.tagName === 'INPUT' && active.closest('.pane')) { deferred = true; return; }
    deferred = false;
    const keep = focusKey ?? active?.dataset?.k ?? (active?.id?.startsWith('key-') ? active.id : null);
    hideTip();
    const scroll = $('pane-' + tab).closest('.body').scrollTop;
    head();
    const pane = $(`pane-${tab}`);
    const same = render.tab === tab; render.tab = tab;
    const before = new Set([...pane.querySelectorAll('[data-anim]')].filter(shown).map((n) => n.dataset.anim));
    // A page with a list fits it to the room left and pages it; any other page scrolls.
    const found = PAGES.get(tab);
    const page = typeof found === 'function' ? found : home;
    const draw = () => { pane.replaceChildren(...page().flat().filter(Boolean));
    pane.classList.toggle('paged', !!pane.querySelector('.pagebox')); keepGone(); };
    draw();
    // Lists show as many rows as fit: drawn once to measure, again if a different number fits.
    if (fit()) draw();
    pane.closest('.body').scrollTop = scroll;
    if (same && !animate) for (const n of pane.querySelectorAll('[data-anim]')) if (shown(n) && !before.has(n.dataset.anim)) grow(n, true);
    // Rows fill in one after another (a page's worth; the rest come with the last), only when it opens or
    // the tab changes, never on the updates that arrive while it's open.
    pane.classList.toggle('enter', animate);
    if (animate) {
      let i = 0;
      for (const n of pane.children) { n.style.setProperty('--i', Math.min(i++, 10)); for (const li of n.querySelectorAll('.list > li')) li.style.setProperty('--i', Math.min(i++, 10)); }
      clearTimeout(render.t); render.t = setTimeout(() => pane.classList.remove('enter'), 600);
    }
    if (keep) (document.querySelector(`.pane [data-k="${CSS.escape(keep)}"]`) ?? document.getElementById(keep))?.focus();
  }
  document.addEventListener('focusout', (e) => { if (deferred && e.target.tagName === 'INPUT') setTimeout(() => deferred && render(), 0); });
  // The window changes size with the screen it opens on: as many rows as fit there.
  let resizeTimer = 0;
  addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => state && render(), 120); });

  // copy: the app has the full error behind this line; Copy details puts it on the clipboard (and the note stays
  // up longer, to leave time to press it).
  const copyProblem = () => send({ type: 'copy_problem', from: 'panel' });
  let noteTimer = 0;
  function note(text, bad = false, copy = false) {
    const n = $('note');
    n.replaceChildren(el('span', { textContent: text, title: text }), ...(copy ? [link('Copy details', copyProblem, { k: 'note-copy' })] : []));
    n.removeAttribute('title'); n.className = `note${bad ? ' bad' : ''}`; n.hidden = false;
    clearTimeout(noteTimer); noteTimer = setTimeout(() => { n.hidden = true; }, copy ? 20000 : bad ? 9000 : 5000);
  }

  // ---------------------------------------------------------------- sidebar and keys
  const TABS = Object.keys(PANES);
  const navi = (t) => $(`nav-${t}`);
  function show(name, focus = false) {
    // Pages that became Abilities tabs (and Memory's old Skills tab) open that tab.
    if (ABILITY_TABS.some(([id]) => id === name)) { ui.tabs.abilities = name; name = 'abilities'; }
    if (!Object.hasOwn(PANES, name)) name = name === 'settings' ? 'model' : 'home';
    const changed = name !== tab;
    if (!changed && !focus) return;
    tab = name;
    disarm(); ui.key = null; ui.rec = null;
    for (const t of TABS) {
      if (t === name) navi(t).setAttribute('aria-current', 'page'); else navi(t).removeAttribute('aria-current');
      $(`pane-${t}`).hidden = t !== name;
    }
    $('pane-' + name).closest('.body').scrollTop = 0;
    render(null, changed);
    const t = navi(name);
    if (changed) { t.classList.remove('ping'); void t.offsetWidth; t.classList.add('ping'); }
    if (focus) t.focus();
  }
  document.querySelector('.side').addEventListener('animationend', (e) => e.target.classList.remove('ping'));
  for (const t of TABS) navi(t).addEventListener('click', () => show(t));
  // Up and down walk the sidebar (Home and End jump to its ends); Tab goes on into the page.
  document.querySelector('.side').addEventListener('keydown', (e) => {
    const i = TABS.indexOf(e.target.dataset?.page);
    if (i < 0) return;
    const n = TABS.length;
    const j = e.key === 'ArrowDown' ? (i + 1) % n : e.key === 'ArrowUp' ? (i + n - 1) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
    if (j >= 0) { e.preventDefault(); show(TABS[j], true); }
  });
  // Changing a shortcut on the Shortcuts page: the next key with Control, Option (Alt) or Command (Win) is the new one.
  const KEY_CODE = /^(Key[A-Z]|Digit\d|F\d{1,2}|Space|Backquote|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period|Slash)$/;
  document.addEventListener('keydown', (e) => {
    const which = ui.rec;
    if (!which) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.key === 'Escape') { ui.rec = null; render(`rec-${which}`); return; }
    if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key) || !KEY_CODE.test(e.code)) return;
    const mods = [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Command'].filter(Boolean);
    if (!mods.some((x) => x !== 'Shift')) { note(state.os === 'mac' ? 'Hold Control, Option or Command too.' : 'Hold Ctrl or Alt too.', true); return; }
    ui.rec = null;
    act(`shortcut:${which}:${[...mods, e.code].join('+')}`);
    render(`rec-${which}`);
  }, true);
  // Radio groups: arrows move the choice, like the setup guide's.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.defaultPrevented && tipFor) { e.preventDefault(); hideTip(); return; }
    if (e.key === 'Escape' && !e.defaultPrevented) { const was = ui.arm; if (ui.key) closeKey(); else if (disarm()) render(was ?? undefined); else hide(); return; }
    const tl = e.target.closest?.('[role="tablist"]');
    if (tl && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      const all = [...tl.querySelectorAll('[role="tab"]')], i = all.indexOf(e.target);
      all[(i + (e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length]?.click();
      return;
    }
    const g = e.target.closest?.('[role="radiogroup"]');
    if (!g || !['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault();
    const all = [...g.querySelectorAll('[role="radio"]')], i = all.indexOf(e.target);
    const next = all[(i + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length];
    next?.click();
    // Focus follows the choice (the group may be redrawn when the new state arrives).
    const k = next?.dataset.k;
    if (k) { next.focus(); setTimeout(() => document.querySelector(`[data-k="${CSS.escape(k)}"]`)?.focus(), 200); }
  });
  // The recent list's "2m ago" stays true while it's open.
  setInterval(() => { if (tab === 'home' && !document.hidden) render(); }, 30000);

  // Switching on and off. main.rs calls these as it shows the window and before it hides it. One listener, and it
  // only acts on the animation that's playing now: a close cut short (the window hides on the last frame, which
  // pauses it) must never finish later and blank the panel it just reopened.
  const body = $('frame');
  body.addEventListener('animationend', (e) => {
    if (e.target !== body) return;
    if (e.animationName === 'crt-on' && body.classList.contains('opening')) body.classList.remove('opening');
    else if (e.animationName === 'crt-off' && body.classList.contains('shutting')) { body.classList.remove('shutting'); body.classList.add('shut'); }
  });
  window.__panelOpen = (fromBottom = false) => {
    body.classList.remove('shut', 'shutting', 'opening');
    // The Roamie switches on with the panel, and waves if it's been a while.
    if (avatar) { avatar.kit.vanish(null, true); setTimeout(() => { avatar.appear(); if (Date.now() - seen.opened > 10 * 60e3) setTimeout(() => avatar.act('wave'), 500); seen.opened = Date.now(); }, REDUCED.matches ? 0 : 120); }
    body.classList.toggle('from-bottom', !!fromBottom);
    if (REDUCED.matches) return render(null, false);
    void body.offsetWidth;
    body.classList.add('opening');
    render(null, true);
  };
  window.__panelShut = () => {
    disarm(); ui.key = null; unarmQuit();
    body.classList.remove('opening');
    if (REDUCED.matches) { body.classList.add('shut'); return; }
    body.classList.add('shutting');
  };
  // A click anywhere else puts an armed Confirm back.
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest?.('#head-quit')) unarmQuit();
    if (ui.arm && !e.target.closest?.('.arm[aria-pressed="true"], .ibtn[aria-pressed="true"]')) {
      const text = document.querySelector('.pane .arm[aria-pressed="true"]');
      disarm(); calmIcons(); if (text) render(); // a tick or X goes back in place, so it can ease back
    }
  }, true);

  window.__panel = (m) => {
    if (m.kind === 'state') {
      const first = !state; state = m.state;
      if (ui.arm && !document.querySelector(`[data-k="${CSS.escape(ui.arm)}"]`)) ui.arm = null;
      render(null, first);
      if (m.state.tab) show(m.state.tab, true); // opened for a reason (asked with nothing signed in: the Model page)
    }
    else if (m.kind === 'iface') ifaceMessage(m);
    else if (m.kind === 'note') { note(m.text, m.bad, m.copy); if (ui.memSaved) { if (m.bad) { ui.memEdit = ui.memSaved.id; ui.memDraft = ui.memSaved.draft; render(); } ui.memSaved = null; } }
    else if (m.kind === 'copied' && m.which === 'problem') note(m.ok ? 'Copied the error details. Paste them into your report.' : "Couldn't copy the error details. Try Save diagnostics.", !m.ok);
    else if (m.kind === 'copied') {
      if (!m.ok && state?.bind?.[m.which]) { ui.bindShown.add(m.which); render(`bind-${m.which}`); }
      note(m.ok ? 'Copied. Paste it into a new custom shortcut.' : "Couldn't copy it. Select the command and copy it instead.", !m.ok);
    }
  };
  send({ type: 'panel_open' });
  // The first show: the window was made hidden, so the switch-on is played here (main.rs's call may land
  // before this script has run).
  window.__panelOpen();

  // ---------------------------------------------------------------- browser preview
  function preview() {
    document.title = 'CLU panel (preview with sample data)';
    const at = Date.now(), q = new URLSearchParams(location.search);
    const CLAUDE_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];
    const s = {
      version: '0.9.0', os: /Win/.test(navigator.platform) ? 'win' : 'mac',
      status: { state: 'ready', text: 'Ready' }, busy: false, canNew: true,
      model: { provider: 'anthropic', id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', providerLabel: 'Anthropic' },
      providers: [
        { id: 'anthropic', label: 'Anthropic', on: true, method: 'oauth', key: true, signedIn: true, models: [{ id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', levels: CLAUDE_LEVELS }, { id: 'claude-sonnet-5', name: 'Claude Sonnet 5', levels: CLAUDE_LEVELS }] },
        { id: 'openai', label: 'OpenAI', on: false, method: 'oauth', key: true, models: [] },
        { id: 'gemini', label: 'Gemini', on: true, method: 'key', key: true, keySaved: true, models: [{ id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', levels: ['high'] }] },
        { id: 'moonshot', label: 'Kimi (Moonshot)', on: false, method: 'key', models: [], kinds: [
          { id: 'kimi-code', label: 'Kimi Code', billing: 'Uses your Kimi Code plan. Create the key in the Kimi Code Console.' },
          { id: 'moonshot', label: 'Moonshot', billing: 'Pay-per-token from platform.moonshot.ai.' }] },
        { id: 'local', label: 'Local models', on: q.has('local'), method: 'local', models: q.has('local') ? [{ id: 'local/ollama/qwen3-vl:8b', name: 'qwen3-vl:8b (Ollama)', levels: [] }] : [],
          // A coding model that can't see images: only the subagent pickers offer it.
          textModels: q.has('local') ? [{ id: 'local/ollama/qwen3-coder:30b', name: 'qwen3-coder:30b (Ollama)', levels: [] }] : [] },
        ...['xAI', 'GLM (Z.ai)', 'MiniMax', 'Xiaomi', 'DeepSeek', 'Sakana', 'OpenRouter', 'Hugging Face'].map((label) => ({ id: label.toLowerCase().replace(/\W/g, ''), label, on: false, method: 'key', models: [] })),
      ],
      // ?local: Ollama connected, LM Studio not running, and an added server whose models can't see images.
      localServers: [
        { id: 'ollama', label: 'Ollama', custom: false, baseUrl: null, on: q.has('local'), note: '' },
        { id: 'lmstudio', label: 'LM Studio', custom: false, baseUrl: null, on: q.has('local'), note: q.has('local') ? "LM Studio isn't running." : '' },
        ...(q.has('local') ? [{ id: 'gpu-box', label: 'GPU box', custom: true, baseUrl: 'http://192.168.1.40:8000/v1', on: true, note: 'None marked as seeing images. Re-add to change.' }] : []),
      ],
      loggingIn: null,
      recent: [
        { at: at - 20e3, kind: 'did', text: 'Saved to memory' },
        { at: at - 25e3, kind: 'did', text: 'Searched the web' },
        { at: at - 30e3, kind: 'ask', text: "what's a good name for the new release?" },
        { at: at - 9 * 60e3, kind: 'bad', text: "Couldn't finish: read budget.xlsx" },
        { at: at - 9.2 * 60e3, kind: 'did', text: 'Looked at your screen' },
        { at: at - 9.4 * 60e3, kind: 'ask', text: 'what does this error mean' },
      ],
      usage: { requests: 14, tokens: 31240, input: 18400, cacheRead: 96500, cacheWrite: 2140, out: 10700 },
      usageHistory: [8, 0, 12, 41, 27, 5, 0, 19, 64, 38, 22, 0, 47, 31].map((k, i) => ({ day: new Date(at - (13 - i) * 864e5).toLocaleDateString('en-CA'), tokens: k * 1000, requests: Math.round(k / 2) })),
      usageTotals: { week: { tokens: 1_420_000, requests: 141 }, month: { tokens: 2_310_000, requests: 230 } },
      trustAll: false,
      // CLU: memories as the sidecar sends them (memorymodel.mjs view), and the editor's choices.
      facts: [
        { id: 'f0', text: 'Keep answers short in the morning.', title: '', category: 'instruction', categoryLabel: 'Instruction for CLU', kind: 'core', source: 'owner_supplied', sourceLabel: 'Supplied by you', certainty: 'confirmed', certaintyLabel: 'Confirmed fact', importance: 1, pinned: false, when: '', people: [], places: [], createdAt: at - 9e6, updatedAt: at - 9e6 },
        { id: 'f1', text: 'Prefers short answers in the morning', title: '', category: 'preference', categoryLabel: 'Preference', kind: 'core', source: 'conversation', sourceLabel: 'From a conversation with CLU', certainty: 'recollection', certaintyLabel: 'Personal recollection', importance: 0, pinned: true, when: '', people: [], places: [], createdAt: at - 8e6, updatedAt: at - 2e6 },
        { id: 'f2', text: 'Working on the CLU 1.0 launch, due end of month', title: 'CLU launch', category: 'project', categoryLabel: 'Project / status', kind: 'core', source: 'conversation', sourceLabel: 'From a conversation with CLU', certainty: 'recollection', certaintyLabel: 'Personal recollection', importance: 2, pinned: false, when: 'November 2026', people: ['Ashtro'], places: [], createdAt: at - 7e6, updatedAt: at - 7e6 },
        { id: 'f3', text: 'Has a cat called Miso', title: '', category: 'core_fact', categoryLabel: 'Core fact', kind: 'core', source: 'conversation', sourceLabel: 'From a conversation with CLU', certainty: 'recollection', certaintyLabel: 'Personal recollection', importance: 0, pinned: false, when: '', people: [], places: [], createdAt: at - 6e6, updatedAt: at - 6e6 },
        { id: 'f4', text: 'To deploy: run the tests, tag the release, then push the tag.', title: 'How to deploy', category: 'procedure', categoryLabel: 'Procedure / workflow', kind: 'procedural', source: 'owner_supplied', sourceLabel: 'Supplied by you', certainty: 'confirmed', certaintyLabel: 'Confirmed fact', importance: 0, pinned: false, when: '', people: [], places: [], createdAt: at - 5e6, updatedAt: at - 5e6 }],
      memoryKinds: (() => {
        const categories = [['core_fact', 'Core fact', 'core'], ['experience', 'Relationship / experience', 'episodic'], ['temporary', 'Temporary context', 'working'], ['insight', 'Approved insight', 'core'], ['manual', 'Manually inserted', 'core'], ['preference', 'Preference', 'core'], ['project', 'Project / status', 'core'], ['instruction', 'Instruction for CLU', 'core'], ['decision', 'Decision / commitment', 'episodic'], ['knowledge', 'Knowledge', 'semantic'], ['procedure', 'Procedure / workflow', 'procedural']].map(([id, label, kind]) => ({ id, label, kind }));
        return { categories, allCategories: [...categories.slice(0, 2), { id: 'diary', label: 'Diary entry (legacy)', kind: 'episodic', legacy: true }, ...categories.slice(2)],
          kinds: [['core', 'Core identity'], ['episodic', 'Episodic'], ['semantic', 'Semantic'], ['procedural', 'Procedural'], ['working', 'Working']].map(([id, label]) => ({ id, label })),
          certainty: [['recollection', 'Personal recollection'], ['confirmed', 'Confirmed fact'], ['uncertain', 'Uncertain']].map(([id, label]) => ({ id, label })),
          importance: [[0, 'Normal'], [1, 'Important'], [2, 'Very important']].map(([id, label]) => ({ id, label })) };
      })(),
      memoryOpen: null,
      // CLU: the archive, as the sidecar sends it (archiveState).
      // CLU: interfaces CLU built (the sidecar's interfaces.list()).
      built: [{ name: 'family-control', title: 'family control interface', active: 'v2', approved: false, versions: [{ version: 'v1', verified: true, request: 'Build a new interactive control interface for managing my AI family.', at: at - 9e6, problems: [] }, { version: 'v2', verified: true, request: 'Make the cards bigger', at: at - 3e6, problems: [] }] },
        { name: 'broken-dashboard', title: 'broken dashboard', active: null, approved: false, versions: [{ version: 'v1', verified: false, request: 'Build a broken dashboard', at: at - 1e6, problems: ['Page error: Unexpected token'] }] }],
      // CLU: the family, as the sidecar sends it (familyState).
      family: { styles: ['particles', 'mono', 'dither', 'ascii', 'pointillist', 'pixels', 'halftone'], shapes: ['hooded', 'orb', 'head', 'figure', 'glyph'], kinds: ['researcher', 'maker', 'organizer'], states: ['idle', 'speaking', 'thinking', 'working'],
        members: [
          { id: 'warden', name: 'Warden', purpose: 'watch the research sources you choose', role: '', personality: 'terse', rules: ['Never delete anything'], kind: 'researcher', state: 'active', version: 3, history: [], memory: '2027-01-01 10:00 · Check the sources · done: Two changed', running: { title: 'Check the NASA page' }, pending: 1, reference: null,
            body: { style: 'mono', shape: 'hooded', frame: true, palette: ['#5fe8ff', '#0096ff'], seed: 7, density: 0.6, speed: 1 }, queue: [{ id: 't1', title: 'Check the sources', status: 'done', result: { outcome: 'Two changed' } }, { id: 't2', title: 'Check the NASA page', status: 'running' }, { id: 't3', title: 'Summarise', status: 'queued' }] },
          { id: 'echo', name: 'Echo', purpose: 'write up findings', role: '', personality: '', rules: [], kind: 'maker', state: 'paused', version: 1, history: [], memory: '', running: null, pending: 0, reference: null,
            body: { style: 'ascii', shape: 'orb', palette: ['#e8f4ff', '#5fd4ff'], seed: 3, density: 0.6, speed: 1 }, queue: [] },
          { id: 'mira', name: 'Mira', purpose: 'old helper', role: '', personality: '', rules: [], kind: 'organizer', state: 'retired', version: 2, history: [], memory: '', running: null, pending: 0, reference: null,
            body: { style: 'pointillist', shape: 'figure', palette: ['#ffd166', '#ef476f'], seed: 9, density: 0.6, speed: 1 }, queue: [] }] },
      archive: {
        people: [{ id: 'p1', name: 'Riya Sharma', aliases: ['Riya'], relation: 'friend from college', notes: '', howWeMet: 'College fest', firstKnown: '2015', memories: 1 },
          { id: 'p2', name: 'Sam', aliases: [], relation: 'colleague', notes: '', howWeMet: '', firstKnown: '', memories: 0 }],
        person: null,
        timeline: { q: '', person: '', undated: 3, items: [
          { id: 'f2', title: 'CLU launch', text: 'Working on the CLU 1.0 launch, due end of month', category: 'project', when: 'November 2026', whenLabel: 'November 2026', start: '2026-11-01' },
          { id: 'f9', title: 'Riya', text: 'Met Riya at the college fest', category: 'experience', when: 'March 2015', whenLabel: 'March 2015', start: '2015-03-01' }].sort((a, b) => (a.start < b.start ? -1 : 1)) },
        documents: { q: '', hits: [], types: 'text, Markdown, CSV, HTML, JSON, source code and config files, PDF and Word (.docx)',
          list: [{ id: 'doc1', name: 'Battery report.docx', type: 'docx', sizeBytes: 18200, chars: 5230 }, { id: 'doc2', name: 'Warranty.pdf', type: 'pdf', sizeBytes: 220000, chars: 14800 }] },
      },
      // CLU: the diary, as the sidecar sends it (diaryState).
      diary: (() => {
        // (On the 1st of a month the demo's days start a day later, so its two days share one month: the diary shows the
        // newest month, and the UI check wants both days. Demo data only.)
        const base = new Date(at).getDate() === 1 ? at + 864e5 : at;
        const day = (n) => { const d = new Date(base - n * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
        const all = [
          { id: 'd1', date: day(0), title: 'Finished the thesis draft', body: 'Finished the thesis draft', source: 'manual', memoryId: null, kept: false, createdAt: at - 2e6 },
          { id: 'd2', date: day(0), title: 'Me: How was the demo? CLU: It', body: 'Me: How was the demo?\nCLU: It went well; the voice worked first time.', source: 'conversation', memoryId: null, kept: false, createdAt: at - 3e6 },
          { id: 'd3', date: day(1), title: 'Lunch with Riya at the new place', body: 'Lunch with Riya at the new place. She is moving to Pune next month.', source: 'manual', memoryId: 'f2', kept: true, createdAt: at - 9e7 }];
        return { all, today: day(0), q: '', month: day(0).slice(0, 7), sources: { manual: 'Written by you', conversation: 'Noted from a conversation' },
          get months() { const m = new Map(); for (const e of this.all) m.set(e.date.slice(0, 7), (m.get(e.date.slice(0, 7)) ?? 0) + 1); return [...m].map(([month, count]) => ({ month, count })); },
          get total() { return this.all.length; },
          get entries() { const w = this.q.toLowerCase().split(/\s+/).filter(Boolean); return this.all.filter((e) => (w.length ? w.every((x) => `${e.title}\n${e.body}`.toLowerCase().includes(x)) : e.date.startsWith(this.month))).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.createdAt - a.createdAt)); } };
      })(),
      workingNotes: { on: true, hours: 24, notes: [
        { id: 'w1', conversationId: 's1', kind: 'note', kindLabel: 'Note', text: "I'm at the airport right now", createdAt: at - 36e5, expiresAt: at + 20 * 36e5 },
        { id: 'w2', conversationId: null, kind: 'task', kindLabel: 'Task', text: 'Parked on level 3', createdAt: at - 72e5, expiresAt: at + 3 * 36e5 }] },
      commitments: [{ id: 'c1', text: 'Send the launch email', when: 'Fri 7 Nov, 10:00', overdue: false }, { id: 'c2', text: 'Book the dentist', when: 'Mon 3 Nov, 09:00', overdue: true }],
      jobs: [{ id: 'j1a2b3c', title: 'Tech news', paused: false, next: 'Thu 6 Nov, 08:00', repeat: 'weekdays', last: 'Last: Summed up 6 stories on AI chips and a Mac update', bad: false },
        { id: 'j4d5e6f', title: 'Tidy Downloads', paused: true, next: 'Paused', repeat: 'Fri', last: "Didn't run: Allow File Edits & Commands is off", bad: true }],
      evolution: { level: 3, paused: false, working: null, sandbox: { ok: false, reason: "the Windows sandbox (AppContainer and Job Object) isn't built and verified yet, so generated code doesn't run on Windows" },
        waiting: [{ id: 'ev1', kind: 'tool', goal: 'Monitor the International Space Station', status: 'verified', at: at - 6e5, repairs: 1, tests: [{ name: 'v1 sandboxed tests', ok: false, detail: 'Test "service down" failed' }, { name: 'v2 sandboxed tests', ok: true, detail: '3/3 passed' }], plan: { name: 'iss_position', network: ['api.wheretheiss.at'], files: [], solution: 'Fetch the current position from a JSON API and return latitude, longitude and altitude.' } }],
        proposals: [{ id: 'ev2', kind: 'core', goal: 'Ordinary replies are slow to start', status: 'proposed', at: at - 3e6, repairs: 0, tests: [{ name: 'patch 1', ok: true, detail: '4/4 tests pass' }], plan: { name: null, network: [], files: ['convo.mjs'], solution: '' }, diff: 'diff --git a/CLU-2/showcase/tauri/sidecar/convo.mjs b/CLU-2/showcase/tauri/sidecar/convo.mjs\n@@ -10,3 +10,3 @@\n-const KEEP = 12;\n+const KEEP = 8;' }],
        applied: [],
        skills: [{ name: 'dice_roll', version: 'v2', versions: ['v1', 'v2'], enabled: true, network: [], stoppedBy: null, description: 'Roll dice for games.', runs: 9, failed: 4, lastError: null, verdict: 'degraded', regression: { from: 'v1', to: 'v2', before: 1, after: 0.55 } }],
        recent: [{ id: 'ev3', kind: 'tool', goal: 'Tell me tide times', status: 'failed', at: at - 9e6, repairs: 3, tests: [{ name: 'v4 static checks', ok: false, detail: 'skill.mjs imports a module' }], plan: null }],
        summary: "I've worked on 3 improvements: 3 planned, 2 built, 1 passed their tests (50%; first try 0%), 1 switched on, 0 rolled back.",
        journal: { ok: true, message: 'intact' } },
      tools: { recording: true, verify: null, list: [
        { name: 'read_file', desc: 'Read a text file.', on: true, always: false, by: ['Builder, Writer', 'Scout, Reviewer', 'Tidier'], runs: 14, failed: 1, refused: 0, lastAt: at - 9e5, lastOk: true, lastText: 'Read notes.md', lastMs: 40 },
        { name: 'web_search', desc: 'Search the web.', on: true, always: false, by: ['Builder, Writer', 'Scout, Reviewer', 'Tidier'], runs: 6, failed: 0, refused: 0, lastAt: at - 36e5, lastOk: true, lastText: 'Searched the web', lastMs: 2100 },
        { name: 'run_command', desc: 'Run a shell command.', on: false, always: false, by: ['Builder, Writer'], runs: 2, failed: 1, refused: 1, lastAt: at - 864e5, lastOk: false, lastText: 'Ran a command', lastMs: 900 },
        { name: 'plan_steps', desc: 'Show the steps of a longer request.', on: true, always: true, by: [], runs: 3, failed: 0, refused: 0, lastAt: at - 7e6, lastOk: true, lastText: '', lastMs: 1 }],
        activity: [
          { seq: 5, ts: at - 9e5, actor: 'clu', kind: 'tool.ok', subject: 'read_file', text: 'Read notes.md' },
          { seq: 4, ts: at - 2e6, actor: 'owner', kind: 'permission.tool-switch', subject: 'run_command', text: 'switched off' },
          { seq: 3, ts: at - 3e6, actor: 'agent:Scout', kind: 'tool.ok', subject: 'web_fetch', text: 'Read example.com' },
          { seq: 2, ts: at - 4e6, actor: 'clu', kind: 'tool.failed', subject: 'run_command', text: 'Ran a command' },
          { seq: 1, ts: at - 5e6, actor: 'clu', kind: 'tool.refused', subject: 'run_command', text: '' }] },
      suggest: { formation: 'suggest', count: 2, choices: [['auto', 'Save what I learn'], ['suggest', 'Suggest, you approve'], ['off', 'Off']],
        items: [{ id: 's1', text: 'Is training for a half marathon in March', at: at - 9e5 }, { id: 's2', text: 'Prefers tea to coffee', replaces: 'f1', at: at - 2e6 }] },
      proactive: { on: true, maxPerDay: 2, gapHours: 4, battery: true, followUps: true, wellbeing: true, checkIns: true, history: [{ ts: at - 2e7, kind: 'checkin', text: 'How was your day?' }] },
      care: { busy: null, pending: null, restored: null, health: { ok: true, checkedAt: at - 36e5, counts: { memories: 42, diary: 3, documents: 2 }, line: 'Needs a repair: 2 earlier versions of memories that no longer exist', issues: [{ code: 'orphan_revisions', count: 2, detail: 'earlier versions of memories that no longer exist', repairable: true }] },
        backups: [{ name: 'clu-20261209-020000-auto', label: 'auto', createdAt: at - 5e6, files: 31, bytes: 482000, memories: 42 }, { name: 'clu-20261208-191500-manual', label: 'manual', createdAt: at - 3e7, files: 30, bytes: 470000, memories: 41 }] },
      hands: { installed: false, installing: false, version: '0.10.14', bytes: 17589787, progress: '', licence: 'Apache-2.0 (Google MediaPipe)', running: false },
      personality: { character: 'clu', address: '', custom: '', limits: { address: 40, custom: 2000, pronunciations: 50, pronunciation: 120 }, pronunciations: ['Ashutosh=Aa-shu-tosh'], metallic: 0,
        quiet: { on: true, start: '22:30', end: '07:00', muteSpeech: false, now: false }, endPhrases: ['end of the line'], remarks: { on: true, spoken: true, frequency: 'balanced', humour: 'subtle' },
        settings: [['responseLength', 'Response length', 'balanced', [['brief', 'Brief'], ['balanced', 'Balanced'], ['detailed', 'Detailed']]], ['formality', 'Formality', 'neutral', [['casual', 'Casual'], ['neutral', 'Neutral'], ['formal', 'Formal']]],
          ['humor', 'Humour', 'dry', [['none', 'None'], ['dry', 'Dry, occasional'], ['frequent', 'Frequent']]], ['sarcasm', 'Sarcasm', 'light', [['off', 'Off'], ['light', 'Light'], ['sharp', 'Sharp']]],
          ['directness', 'Directness', 'direct', [['diplomatic', 'Diplomatic'], ['direct', 'Direct'], ['blunt', 'Blunt']]], ['explanation', 'Explanations', 'balanced', [['minimal', 'Conclusions only'], ['balanced', 'Brief reasoning'], ['thorough', 'Step-by-step reasoning']]],
          ['proactivity', 'Unprompted observations', 'occasional', [['off', 'Never'], ['occasional', 'When clearly useful'], ['active', 'Freely']]], ['language', 'Reply language', 'en', [['en', 'English'], ['hi', 'Hindi'], ['hinglish', 'Hinglish']]]]
          .map(([key, label, def, choices]) => ({ key, label, value: def, def, choices })) },
      skills: [{ slug: 'export-figma-frames', name: 'Export Figma frames', description: 'When they want frames out of Figma as PNGs at 2x.' },
        { slug: 'weekly-invoice', name: 'Weekly invoice', description: 'When making the Friday invoice in Numbers from the hours sheet.' }], learnSkills: true, recentActivity: true,
      connections: [{ name: 'linear', remote: true, where: 'https://mcp.linear.app/mcp', enabled: true, state: 'connected', toolCount: 23, error: null, trust: 'always' },
        { name: 'notion', remote: true, where: 'https://mcp.notion.com/mcp', enabled: true, state: 'needs-login', toolCount: 0, error: 'Requires login.' },
        { name: 'everything', remote: false, where: 'npx -y @modelcontextprotocol/server-everything', enabled: true, state: 'error', toolCount: 0, error: 'spawn npx ENOENT' },
        { name: 'files', remote: false, where: 'npx -y @modelcontextprotocol/server-filesystem ~/Desktop', enabled: false, state: 'off', toolCount: 0, error: null }],
      name: 'CLU', look: 'clu', looks: [['clu', 'CLU'], ['malvex', 'MALVEX'], ['isha', 'ISHA']],
      size: 'default', sizes: [['default', 'Default'], ['small', 'Small'], ['cursor', 'Cursor']],
      replies: 'voice',
      // ?tts=missing | installing | corrupt | incomplete: the voice model in that state (installed by default).
      tts: {
        model: { state: ['missing', 'corrupt', 'incomplete'].includes(q.get('tts')) ? q.get('tts') : 'ready', missing: q.get('tts') === 'incomplete' ? 2 : 0, bad: q.get('tts') === 'corrupt' ? 1 : 0,
          installing: q.get('tts') === 'installing', progress: q.get('tts') === 'installing' ? { done: 152e6, total: 401291751 } : null, error: null, bytes: 401291751,
          dir: 'C:\\Users\\you\\AppData\\Local\\CLU 2\\models\\supertonic-3', custom: false, name: 'Supertonic 3', maker: 'Supertone Inc.', revision: 'aafc6e32416a', license: 'OpenRAIL-M' },
        voices: [['M1', 'male', 44100], ['M2', 'male', 44100], ['M3', 'male', 24000], ['M4', 'male', 24000], ['M5', 'male', 24000], ['F1', 'female', 44100], ['F2', 'female', 44100], ['F3', 'female', 48000], ['F4', 'female', 24000], ['F5', 'female', 24000]].map(([id, group, sourceRate]) => ({ id, group, sourceRate })),
        voice: 'M1', lang: 'en', speed: 1.05, steps: 5, limits: { speed: { min: 0.7, max: 1.5, def: 1.05 }, steps: { min: 2, max: 12, def: 5 } },
        langs: [['en', 'English'], ['hi', 'Hindi'], ['ar', 'Arabic'], ['de', 'German'], ['es', 'Spanish'], ['fr', 'French'], ['ja', 'Japanese'], ['ko', 'Korean'], ['na', 'Any language (language-agnostic)']].map(([code, name]) => ({ code, name })),
        previewText: "Hello, I'm CLU. This is how I sound in this voice.",
      },
      // Hybrid models: a job on a model picked here (the sidecar sends these; active is the one a heavy job is on right now).
      hybrid: { on: true, jobs: [
        { kind: 'code', label: 'Coding and commands', value: '' },
        { kind: 'computer', label: 'Computer use', value: 'anthropic:claude-sonnet-5' },
        { kind: 'web', label: 'Web research', value: '' },
        { kind: 'draw', label: 'Drawing', value: '' },
        { kind: 'agents', label: 'Background agents', value: '' } ], active: '' },
      // Subagents: Scout has its own model, Builder follows hybrid's coding model (none set here, so it is off the crew).
      subagents: { on: true, delegate: 'auto', crew: [
        { id: 'scout', label: 'Scout', hint: 'Web research.', value: 'gemini:gemini-3.8-flash', via: 'own', uses: 'gemini:gemini-3.8-flash' },
        { id: 'builder', label: 'Builder', hint: 'Code, pages and scripts.', value: '', via: 'hybrid', uses: 'anthropic:claude-sonnet-5' },
        { id: 'writer', label: 'Writer', hint: 'Documents, slides and copy.', value: '', via: '', uses: '' } ] },
      // If a limit is reached: backups 1 and 2 (the Gemini model is free while Claude is at its limit, so it's in use).
      fallbacks: { on: true, slots: ['gemini:gemini-3.8-flash', ''], limited: [{ label: 'Claude', until: at + 40 * 60e3 }], using: 'gemini:gemini-3.8-flash' },
      // Effort per slot: '' is automatic (low); computer use is set to High, and backup 1 (Gemini, which only thinks at High) too.
      efforts: { default: '', computer: 'high', code: '', agents: '', draw: '', web: '', backup1: 'high', backup2: '' },
      voice: { on: true, keys: '⌃⌥', ready: true, mac: true, lang: 'auto', langOnline: null, mute: true, autoListen: q.has('listen'), listenEvery: false, listenSecs: 8, listenChoices: [3, 5, 8, 10, 15], mics: [{ id: 'BuiltIn', name: 'MacBook Pro Microphone' }, { id: 'airpods', name: 'AirPods Pro' }], mic: '', micAuto: 'MacBook Pro Microphone', wake: !q.has('nowake'), wakeWord: false, wakeName: 'Roamies', download: null }, askKeys: '⌥⌘', brief: { on: true, todoist: false, canTodoist: true }, focus: { until: null, task: '', list: ['YouTube', 'Reddit', 'X', 'Steam', 'Netflix'], custom: false }, sync: { dir: '', at: null, error: null, paused: false }, shortcuts: { talk: { value: 'control+option', pairs: [['control+option', 'Control+Option'], ['option+command', 'Option+Command'], ['control+command', 'Control+Command'], ['control+shift', 'Control+Shift'], ['option+shift', 'Option+Shift']] }, keys: [{ id: 'summon', words: 'Control+Option+S' }, { id: 'snap', words: 'Control+Option+A' }, { id: 'list', words: 'Control+Option+L' }] }, writeKeys: { value: 'option+command', pairs: [['option+command', 'Option+Command'], ['control+command', 'Control+Command'], ['control+shift', 'Control+Shift'], ['option+shift', 'Option+Shift']] },
      sound: true, notch: q.has('notch') || q.has('capsule') ? 'drop' : null, notchReal: q.has('notch'), actions: false, skipAllow: false, login: { on: true },
      update: { available: new URLSearchParams(location.search).has('update') && new URLSearchParams(location.search).get('update') !== 'failed' ? '0.9.1' : null, installing: false, checking: false, result: null },
      intro: false,
    };
    s.companions = {
      isha: { fromClu: [{ id: 'c1', text: 'Ashtro has been building CLU and is proud of the new voice.', at: at - 9e6 }], notes: [{ id: 'n1', text: 'Loves late-night music sessions.', at: at - 5e6 }],
        journal: [{ id: 'j1', at: at - 3e6, gist: 'CLU told ISHA the voice work finally sounds right.', transcript: 't1' }] },
      malvex: { fromClu: [], notes: [{ id: 'n2', text: 'Ashtro calls my sarcasm "a feature".', at: at - 4e6 }], journal: [{ id: 'j2', at: at - 8e6, gist: 'MALVEX called the new UI "acceptably menacing".' }] },
    };
    s.companionChats = true;
    // CLU 2: the transcripts of their talks (the sidecar's talksState), and a stand-in for its list, search and pages.
    const TALKS = [
      { id: 't1', with: 'isha', startedAt: at - 3e6, endedAt: at - 3e6 + 7e4, ended: 'done', summary: 'CLU told ISHA the voice work finally sounds right.', lines: [
        { speaker: 'clu', text: 'The voice work finally sounds right.', at: at - 3e6 }, { speaker: 'isha', text: 'I heard. It sounds like you, only warmer.', at: at - 3e6 + 2e4 },
        { speaker: 'clu', text: 'Warmer is a defect I am willing to tolerate.', at: at - 3e6 + 4e4 }, { speaker: 'isha', text: 'Ha. Admit you like it.', at: at - 3e6 + 7e4 }] },
      { id: 't2', with: 'malvex', startedAt: at - 8e6, endedAt: at - 8e6 + 3e4, ended: 'interrupted', summary: 'MALVEX called the new UI "acceptably menacing".', lines: [
        { speaker: 'clu', text: 'The interface has been rebuilt.', at: at - 8e6 }, { speaker: 'malvex', text: 'Acceptably menacing. Barely.', at: at - 8e6 + 3e4 }] },
    ];
    const talkView = { who: 'all', q: '', page: 0, open: null };
    const talksNow = () => {
      const words = talkView.q.toLowerCase().split(/\s+/).filter(Boolean);
      const hits = TALKS.filter((t) => (talkView.who === 'all' || t.with === talkView.who) && words.every((w) => `${t.summary}\n${t.lines.map((l) => l.text).join('\n')}`.toLowerCase().includes(w)));
      const head = (t) => ({ id: t.id, with: t.with, startedAt: t.startedAt, endedAt: t.endedAt, ended: t.ended, summary: t.summary, count: t.lines.length, preview: t.lines[0].text });
      const o = TALKS.find((t) => t.id === talkView.open);
      return { ...talkView, per: 8, total: hits.length, items: hits.map(head), open: o ? { ...head(o), lines: o.lines } : null };
    };
    s.talks = talksNow();
    if (q.has('busy')) Object.assign(s, { busy: true, status: { state: 'busy', text: 'Reading notes.md' } });
    if (q.has('empty')) Object.assign(s, { recent: [], facts: [], commitments: [], jobs: [], skills: [], connections: [], usage: null });
    if (q.has('many')) {
      const things = ['Prefers short answers', 'Drinks oat flat whites', 'Works late on Thursdays', 'Has a cat called Miso', 'Training for a 10k in March', 'Learning Japanese', 'Uses Figma for design', 'Ships on Fridays', 'Allergic to peanuts', 'Sister is called Ana'];
      s.facts = Array.from({ length: 100 }, (_, i) => ({ ...s.facts[3], id: `f${i}`, pinned: false, text: `${things[i % things.length]}${i >= things.length ? ` (${Math.floor(i / things.length) + 1})` : ''}` }));
      s.commitments = Array.from({ length: 14 }, (_, i) => ({ id: `c${i}`, text: `Follow up on item ${i + 1}`, when: 'Fri 7 Nov, 10:00', overdue: i < 2 }));
      s.recent = Array.from({ length: 30 }, (_, i) => ({ ...s.recent[i % s.recent.length], at: at - i * 70e3 }));
    }
    // ?problem: an error was shown earlier (About gets Copy last error). ?note=bad: a failed save, with Copy details.
    // ?update=failed: the last check for updates failed (the button's tooltip says why).
    if (q.has('problem') || q.get('note') === 'bad') s.problem = { code: 'E30', at };
    if (q.get('note') === 'bad') setTimeout(() => window.__panel({ kind: 'note', text: "That key didn't save (E30). Try again.", bad: true, copy: true }), 400);
    if (q.get('update') === 'failed') s.update.result = { ok: false, error: "Couldn't check for updates. Check your internet." };
    if (q.has('checking')) s.update.checking = true;
    if (q.has('norecent')) s.recentActivity = false;
    if (q.has('uptodate')) s.update.result = { ok: true, at: Date.now() + 60e3 };
    // ?v=0.1.36&from=0.1.35: What's new as it looks just after updating from one version to the other.
    if (q.get('v')) s.version = q.get('v');
    if (q.get('from')) s.whatsNewFrom = q.get('from');
    if (q.get('tab')) setTimeout(() => { if (q.get('mtab')) ui.mtab = q.get('mtab'); if (q.get('atab')) ui.tabs.abilities = q.get('atab'); show(q.get('tab')); }, 0);
    setTimeout(() => window.__panel({ kind: 'state', state: s }), 0);
    return async (cmd, args) => {
      if (cmd !== 'sidecar_send') return null;
      console.log('[preview] would send', JSON.stringify(args.msg));
      // A look change comes back as new state, as from the sidecar, so the Roamie's reaction can be seen.
      if (args.msg?.type === 'copy_problem') setTimeout(() => window.__panel({ kind: 'copied', which: 'problem', ok: q.get('copy') !== 'fail' }), 150);
      const id = args.msg?.id ?? '';
      if (id.startsWith('size:')) { s.size = id.slice(5); setTimeout(() => window.__panel({ kind: 'state', state: s }), 120); }
      // The voice: picks change the state as the sidecar would; Install runs a short pretend download.
      { const [, k, v] = id.split(':'); if (id.startsWith('tts:') && ['voice', 'lang', 'speed', 'steps'].includes(k)) { s.tts[k] = k === 'speed' || k === 'steps' ? Number(v) : v; setTimeout(() => window.__panel({ kind: 'state', state: s }), 120); } }
      if (id === 'tts:install' || id === 'tts:repair') {
        Object.assign(s.tts.model, { installing: true, progress: { done: 0, total: s.tts.model.bytes } });
        const tick = setInterval(() => { const p = s.tts.model.progress; p.done = Math.min(p.total, p.done + p.total / 8); if (p.done >= p.total) { clearInterval(tick); Object.assign(s.tts.model, { installing: false, progress: null, state: 'ready', missing: 0, bad: 0 }); } window.__panel({ kind: 'state', state: s }); }, 300);
      }
      // CLU: the memory browser's actions, as the sidecar answers them (pin, open with revisions, add, edit).
      // CLU: the archive, as the sidecar answers it.
      if (id.startsWith('arch:person:')) { const pid = id.slice(12); s.archive.person = pid ? { ...s.archive.people.find((p) => p.id === pid), memories: pid === 'p1' ? [s.archive.timeline.items.find((m) => m.id === 'f9')] : [] } : null; setTimeout(() => window.__panel({ kind: 'state', state: s }), 60); }
      if (id.startsWith('arch:delperson:')) { s.archive.people = s.archive.people.filter((p) => p.id !== id.slice(15)); setTimeout(() => window.__panel({ kind: 'state', state: s }), 60); }
      if (args.msg?.type === 'panel_person') { const P = args.msg.person, row = { id: P.id ?? `p${Date.now()}`, name: P.name.trim(), aliases: P.aliases ? P.aliases.split(',').map((x) => x.trim()).filter(Boolean) : [], relation: P.relation, notes: P.notes, howWeMet: P.howWeMet, firstKnown: P.firstKnown, memories: 0 };
        const o = s.archive.people.find((p) => p.id === row.id); if (o) Object.assign(o, row); else s.archive.people.push(row);
        const dup = !P.id && s.archive.people.some((p) => p.id !== row.id && p.name.toLowerCase().split(' ').includes(row.name.toLowerCase()));
        setTimeout(() => { window.__panel({ kind: 'note', text: dup ? `Saved. Already in People: Riya Sharma. Kept as a separate person.` : 'Saved.' }); window.__panel({ kind: 'state', state: s }); }, 60); }
      if (id.startsWith('arch:tlq:')) { const q = decodeURIComponent(id.slice(9)).toLowerCase(); s.archive.timeline.q = q; s.archive.timeline.items = s.archive.timeline.items.filter((m) => !q || `${m.title} ${m.text}`.toLowerCase().includes(q)); setTimeout(() => window.__panel({ kind: 'state', state: s }), 60); }
      if (id.startsWith('arch:docq:')) { const q = decodeURIComponent(id.slice(10)); s.archive.documents.q = q; s.archive.documents.hits = /warranty|years/i.test(q) ? [{ document: 'Warranty.pdf', id: 'doc2', text: 'The warranty covers two years from the date of purchase.', chunk: 0 }] : []; setTimeout(() => window.__panel({ kind: 'state', state: s }), 60); }
      if (id.startsWith('arch:deldoc:')) { s.archive.documents.list = s.archive.documents.list.filter((d) => d.id !== id.slice(12)); setTimeout(() => window.__panel({ kind: 'state', state: s }), 60); }
      // CLU: the diary, as the sidecar answers it.
      if (args.msg?.type === 'panel_persona') { const { key, value } = args.msg, P = s.personality; const st = P.settings.find((x) => x.key === key);
        if (st) st.value = value; else if (key === 'address' || key === 'custom') P[key] = String(value).trim(); else if (key === 'metallic') P.metallic = value; else if (key === 'pronunciations') P.pronunciations = String(value).split('\n').map((x) => x.trim()).filter((x) => /^[^=]+=.+$/.test(x)); else if (key === 'quiet') Object.assign(P.quiet, value); else if (key === 'remarks') Object.assign(P.remarks, value); else if (key === 'endPhrases') P.endPhrases = String(value).split('\n').map((x) => x.trim()).filter(Boolean);
        P.sent = (P.sent ?? 0) + 1; setTimeout(() => window.__panel({ kind: 'state', state: s }), 40); }
      if (args.msg?.type === 'panel_diary') { const e = args.msg.entry, D = s.diary; const o = e.id && D.all.find((x) => x.id === e.id); const row = { date: e.date, title: e.title || e.body.split(/\s+/).slice(0, 8).join(' '), body: e.body };
        if (o) Object.assign(o, row); else D.all.push({ ...row, id: `d${Date.now()}`, source: 'manual', memoryId: null, kept: false, createdAt: Date.now() });
        setTimeout(() => { window.__panel({ kind: 'note', text: 'Saved to your diary.' }); window.__panel({ kind: 'state', state: s }); }, 60); }
      if (id.startsWith('diary:month:')) { s.diary.month = id.slice(12); s.diary.q = ''; setTimeout(() => window.__panel({ kind: 'state', state: s }), 60); }
      if (id.startsWith('diary:q:')) { s.diary.q = decodeURIComponent(id.slice(8)); setTimeout(() => window.__panel({ kind: 'state', state: s }), 60); }
      if (id.startsWith('diary:delete:')) { s.diary.all = s.diary.all.filter((x) => x.id !== id.slice(13)); setTimeout(() => window.__panel({ kind: 'state', state: s }), 60); }
      if (args.msg?.type === 'panel_memory' && args.msg.fromDiary) { const e = s.diary.all.find((x) => x.id === args.msg.fromDiary); if (e) { e.kept = true; e.memoryId = 'fkept'; } }
      // CLU: working notes, as the sidecar answers them.
      if (args.msg?.type === 'panel_working') { const m = args.msg; s.workingNotes.notes.unshift({ id: `w${Date.now()}`, conversationId: null, kind: m.kind, kindLabel: { note: 'Note', task: 'Task', plan: 'Plan' }[m.kind], text: m.text, createdAt: Date.now(), expiresAt: Date.now() + s.workingNotes.hours * 36e5 }); setTimeout(() => window.__panel({ kind: 'state', state: s }), 60); }
      if (id.startsWith('working:drop:')) { s.workingNotes.notes = s.workingNotes.notes.filter((n) => n.id !== id.slice(13)); setTimeout(() => window.__panel({ kind: 'state', state: s }), 60); }
      if (id === 'working:on') { s.workingNotes.on = !s.workingNotes.on; setTimeout(() => window.__panel({ kind: 'state', state: s }), 60); }
      if (id.startsWith('working:hours:')) { s.workingNotes.hours = Number(id.slice(14)); setTimeout(() => window.__panel({ kind: 'state', state: s }), 60); }
      if (args.msg?.type === 'panel_memory' && args.msg.fromWorking) s.workingNotes.notes = s.workingNotes.notes.filter((n) => n.id !== args.msg.fromWorking);
      if (args.msg?.type === 'panel_memory') {
        const m = args.msg, f = m.fields, cat = s.memoryKinds.categories.find((c) => c.id === f.category) ?? s.memoryKinds.categories[0];
        const list = (v) => String(v ?? '').split(',').map((x) => x.trim()).filter(Boolean);
        const patch = { ...f, people: list(f.people), places: list(f.places), categoryLabel: cat.label, kind: cat.kind, certaintyLabel: s.memoryKinds.certainty.find((c) => c.id === f.certainty)?.label, updatedAt: Date.now() };
        if (m.op === 'add') s.facts.unshift({ ...patch, id: `f${Date.now()}`, source: 'owner_supplied', sourceLabel: 'Supplied by you', createdAt: Date.now() });
        else { const x = s.facts.find((y) => y.id === m.id); (s.memoryRevisions ??= {})[m.id] = [{ at: Date.now(), reason: 'edited', ...x }, ...(s.memoryRevisions[m.id] ?? [])]; Object.assign(x, patch); }
        setTimeout(() => { window.__panel({ kind: 'note', text: m.op === 'add' ? 'Saved.' : 'Saved. The earlier version is kept.' }); window.__panel({ kind: 'state', state: s }); }, 60);
      }
      if (id.startsWith('fact:pin:')) { const [, , fid, on] = id.split(':'); const x = s.facts.find((y) => y.id === fid); if (x) x.pinned = on === '1'; setTimeout(() => window.__panel({ kind: 'state', state: s }), 60); }
      if (id.startsWith('fact:open:')) { const fid = id.slice(10); s.memoryOpen = { id: fid, revisions: (s.memoryRevisions?.[fid] ?? (fid === 'f1' ? [{ at: at - 8e6, reason: 'memory pass', text: 'Likes short answers', title: '', categoryLabel: 'Core fact', pinned: false }] : [])) }; setTimeout(() => window.__panel({ kind: 'state', state: s }), 60); }
      if (id.startsWith('evolve:')) {
        const ev = s.evolution, [, what, arg] = id.split(':');
        if (what === 'level') ev.level = Number(arg);
        if (what === 'pause' || what === 'resume') ev.paused = what === 'pause';
        if (what === 'approve') { const a = ev.waiting.find((x) => x.id === arg); ev.waiting = ev.waiting.filter((x) => x.id !== arg); if (a) ev.skills.push({ name: a.plan.name, version: 'v1', versions: ['v1'], enabled: true, network: a.plan.network, stoppedBy: null, description: a.goal, runs: 0, failed: 0, verdict: null, regression: null }); }
        if (what === 'reject') { ev.waiting = ev.waiting.filter((x) => x.id !== arg); ev.proposals = ev.proposals.filter((x) => x.id !== arg); }
        if (what === 'apply') { const a = ev.proposals.find((x) => x.id === arg); ev.proposals = ev.proposals.filter((x) => x.id !== arg); if (a) ev.applied.push({ ...a, status: 'applied', branch: `clu-evolve/${a.id}` }); }
        if (what === 'revert') ev.applied = ev.applied.filter((x) => x.id !== arg);
        if (what === 'enable' || what === 'disable') { const x = ev.skills.find((y) => y.name === arg); if (x) x.enabled = what === 'enable'; }
        if (what === 'rollback') { const x = ev.skills.find((y) => y.name === arg); if (x) { x.version = x.versions[x.versions.indexOf(x.version) - 1]; x.regression = null; x.verdict = null; } }
        if (what === 'remove') ev.skills = ev.skills.filter((y) => y.name !== arg);
        setTimeout(() => window.__panel({ kind: 'state', state: s }), 60);
      }
      if (id.startsWith('tool:on:') || id.startsWith('tool:off:')) { const on = id.startsWith('tool:on:'), n = id.slice(on ? 8 : 9), x = s.tools.list.find((y) => y.name === n); if (x && !x.always) { x.on = on; s.tools.activity.unshift({ seq: s.tools.activity.length + 1, ts: Date.now(), actor: 'owner', kind: 'permission.tool-switch', subject: n, text: on ? 'switched on' : 'switched off' }); } setTimeout(() => window.__panel({ kind: 'state', state: s }), 60); }
      if (id.startsWith('suggest:')) { const [, k, sid] = id.split(':'); s.suggest.items = k === 'clear' ? [] : s.suggest.items.filter((x) => x.id !== sid); s.suggest.count = s.suggest.items.length; if (k === 'yes') s.facts = [{ id: `f${Date.now()}`, text: 'Is training for a half marathon in March', when: '', whenLabel: '', categoryLabel: 'Core fact' }, ...s.facts]; setTimeout(() => window.__panel({ kind: 'state', state: s }), 60); }
      if (id.startsWith('formation:')) { s.suggest.formation = id.slice(10); setTimeout(() => window.__panel({ kind: 'state', state: s }), 60); }
      if (id.startsWith('proactive:')) { const [, k, v] = id.split(':'); if (k === 'max') s.proactive.maxPerDay = Number(v); else if (k === 'gap') s.proactive.gapHours = Number(v); else s.proactive[k] = !s.proactive[k]; setTimeout(() => window.__panel({ kind: 'state', state: s }), 60); }
      if (id === 'care:repair') { s.care.health = { ...s.care.health, issues: [], line: 'All good: 42 memories, 3 diary entries, 2 documents checked.', repaired: ['2 old versions of forgotten memories removed'], checkedAt: Date.now() }; setTimeout(() => window.__panel({ kind: 'state', state: s }), 60); }
      if (id.startsWith('care:restore:')) { s.care.pending = id.slice(13); setTimeout(() => window.__panel({ kind: 'state', state: s }), 60); }
      if (id === 'care:cancel') { s.care.pending = null; setTimeout(() => window.__panel({ kind: 'state', state: s }), 60); }
      if (id === 'tools:verify') { s.tools.verify = { ok: true, records: s.tools.activity.length, message: `All ${s.tools.activity.length} records are intact.`, at: Date.now() }; setTimeout(() => window.__panel({ kind: 'state', state: s }), 60); }
      if (id === 'fact:close') { s.memoryOpen = null; setTimeout(() => window.__panel({ kind: 'state', state: s }), 60); }
      if (id.startsWith('talks:')) {
        const [, what, ...rest] = id.split(':'), v = rest.join(':');
        if (what === 'who') Object.assign(talkView, { who: v, open: null }); else if (what === 'q') Object.assign(talkView, { q: decodeURIComponent(v), open: null });
        else if (what === 'open') talkView.open = v; else if (what === 'close') talkView.open = null;
        else if (what === 'delete') { TALKS.splice(TALKS.findIndex((t) => t.id === v), 1); talkView.open = null; }
        s.talks = talksNow(); setTimeout(() => window.__panel({ kind: 'state', state: s }), 60);
      }
      if (id.startsWith('companion:forget:')) { const [, , w, x] = id.split(':'); for (const k of ['fromClu', 'notes']) s.companions[w][k] = s.companions[w][k].filter((n) => n.id !== x); setTimeout(() => window.__panel({ kind: 'state', state: s }), 120); }
      if (id === 'companionchats') { s.companionChats = !s.companionChats; setTimeout(() => window.__panel({ kind: 'state', state: s }), 120); }
      if (id === 'lite') { s.lite = !s.lite; setTimeout(() => window.__panel({ kind: 'state', state: s }), 120); }
      if (id === 'keepreplies') { s.keepReplies = !s.keepReplies; setTimeout(() => window.__panel({ kind: 'state', state: s }), 120); }
      if (id === 'hybrid') { s.hybrid.on = !s.hybrid.on; setTimeout(() => window.__panel({ kind: 'state', state: s }), 120); }
      if (id === 'backups') { s.fallbacks.on = !s.fallbacks.on; setTimeout(() => window.__panel({ kind: 'state', state: s }), 120); }
      if (id.startsWith('effort_')) { const at = id.indexOf(':'); s.efforts[id.slice(7, at)] = id.slice(at + 1); setTimeout(() => window.__panel({ kind: 'state', state: s }), 120); }
      if (s.voice && ['autolisten', 'listenevery', 'livevoice'].includes(id)) { const k = id === 'autolisten' ? 'autoListen' : id === 'livevoice' ? 'liveVoice' : 'listenEvery'; s.voice[k] = !s.voice[k]; setTimeout(() => window.__panel({ kind: 'state', state: s }), 120); }
      if (s.voice && id.startsWith('speechlang:')) { s.voice.lang = id.slice(11); s.voice.langOnline = ['ar-SA', 'he-IL'].includes(s.voice.lang) ? true : null; setTimeout(() => window.__panel({ kind: 'state', state: s }), 120); }
      if (s.voice && id.startsWith('listensecs:')) { s.voice.listenSecs = Number(id.slice(11)); setTimeout(() => window.__panel({ kind: 'state', state: s }), 120); }
      // Removing a row (a skill, connection, job, fact or commitment) comes back as new state, as from the sidecar.
      const gone = [[/^skill:forget:(.+)$/, 'skills', (x, v) => x.slug === v], [/^mcp:remove:(.+)$/, 'connections', (x, v) => x.name === v], [/^job:remove:(.+)$/, 'jobs', (x, v) => x.id === v],
        [/^forget:(.+)$/, 'facts', (x, v) => x.id === v], [/^(?:done|drop):(.+)$/, 'commitments', (x, v) => x.id === v]].find(([re]) => re.test(id));
      if (gone) { const v = id.match(gone[0])[1]; s[gone[1]] = s[gone[1]].filter((x) => !gone[2](x, v)); setTimeout(() => window.__panel({ kind: 'state', state: s }), Number(q.get('lag') ?? 120)); }
      if (id.startsWith('mcp:trust:')) { const [, , name, mode] = id.split(':'); s.connections = s.connections.map((x) => (x.name === name ? { ...x, trust: mode } : x)); setTimeout(() => window.__panel({ kind: 'state', state: s }), 120); }
      if (id === 'mcp:trustall') { s.trustAll = !s.trustAll; setTimeout(() => window.__panel({ kind: 'state', state: s }), 120); }
      if (id.startsWith('look:')) { s.look = id.slice(5); s.name = s.looks.find(([v]) => v === s.look)?.[1] ?? s.name; setTimeout(() => window.__panel({ kind: 'state', state: s }), 120); }
      return null;
    };
  }
})();
