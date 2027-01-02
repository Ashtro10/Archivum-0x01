// CLU Project Evolve: interfaces CLU builds for itself (docs/evolve/INTERFACES.md). A request such as "Build a new
// interactive control interface for managing my AI family" becomes one self-contained HTML page the model writes,
// checked, kept as a version, switched on and shown in the panel. Changing it ("make the cards bigger") is a new
// version from the old one; rollback returns to the one before.
//
// The boundary: an interface runs in a sandboxed iframe (scripts only: no same origin, no top navigation, no forms,
// no popups) with a Content Security Policy allowing nothing from the network. Its only way to CLU is the bridge
// CLU puts in front of its code, window.CLU.request(action, args), and only the actions in BRIDGE_ACTIONS; actions
// that change anything are allowed only once the owner has approved the interface.
//
// Verification, before anything is switched on: static checks (one file, no external scripts or styles, no network
// calls, no eval or Function, no reaching outside the frame); then the page is run in a real headless browser against
// a stand-in CLU: no page error, real content, the bridge actually called, every button clicked without an error.
// A page that fails is kept for a look, never switched on.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const BRIDGE_ACTIONS = {
  'family.list': { write: false, about: '→ [{ id, name, purpose, role, kind, state ("active"|"paused"|"retired"), running: { title } | null, pending: number, stats: { done, failed }, body: { style, palette: ["#rrggbb", ...] } }]' },
  'family.get': { write: false, about: '{ id } → one member, with queue: [{ title, status }] and memory (text)' },
  'dossier.list': { write: false, about: '→ [{ id, subject, status, sources, claims, contradictions, summary }]' },
  'family.assign': { write: true, about: '{ id, brief } → queues a task for that member' },
  'family.pause': { write: true, about: '{ id } → pauses a member' },
  'family.resume': { write: true, about: '{ id } → resumes a member' },
};
const sha = (s) => createHash('sha256').update(String(s)).digest('hex');
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'interface';

/** Is this a request for an interface? "build/create/make (me) a ... interface / dashboard / control room / panel / page". */
export function interfaceAsked(text) {
  const t = String(text).trim();
  const m = /^(?:please\s+)?(?:build|create|make|design|give me|write)\s+(?:me\s+)?(?:an?\s+|the\s+)?(?:new\s+)?([^.?!]{0,80}?\b(?:interface|dashboard|control room|control panel|console|panel|page|screen|ui))\b([^.?!]*)/i.exec(t);
  if (m) return { kind: 'new', what: m[1].trim(), request: t };
  const c = /^(?:please\s+)?(?:change|modify|update|improve|redesign|tweak|edit)\s+(?:the\s+|my\s+|your\s+)?([^.?!]{0,60}?\b(?:interface|dashboard|control room|control panel|console|panel|page|screen))\b\s*(?:so\s+(?:that\s+)?|to\s+|:|,)?\s*(.*)$/i.exec(t);
  if (c) return { kind: 'change', what: c[1].trim(), change: c[2].trim(), request: t };
  return null;
}

export function interfacePrompt({ request, previous = null, problems = [] }) {
  const system = `You write one self-contained HTML page: an interface inside CLU, a personal AI assistant. Answer with one fenced code block labelled html, nothing else.
Rules: everything in the one file (inline <style> and <script>); no external scripts, styles, fonts, images or network calls (no fetch, XMLHttpRequest, WebSocket, import()); no eval or new Function; don't touch window.parent, top, opener or localStorage.
The page talks to CLU only through window.CLU.request(action, args), which returns a Promise. Actions:
${Object.entries(BRIDGE_ACTIONS).map(([k, v]) => `- ${k}: ${v.about}${v.write ? ' (changes something: may be refused with an error until the owner approves; show the error)' : ''}`).join('\n')}
Call the read actions when the page loads and show the results; handle an empty list and errors visibly. Use buttons for actions. Style: dark background (#03080c), neon-blue accents (#5fe8ff), readable text, no emoji.`;
  const text = previous
    ? `The current interface:\n\`\`\`html\n${previous.slice(0, 20000)}\n\`\`\`\n\nChange it as asked, keeping everything else working: ${request}${problems.length ? `\n\nYour last version failed these checks, fix them:\n- ${problems.join('\n- ')}` : ''}`
    : `Build this interface: ${request}${problems.length ? `\n\nYour last version failed these checks, fix them:\n- ${problems.join('\n- ')}` : ''}`;
  return { system, text };
}

export function parseInterface(answer) {
  const a = String(answer ?? '');
  const m = /```(?:html)?\s*\n([\s\S]*?)```/i.exec(a) ?? /(<!DOCTYPE html>[\s\S]*<\/html>)/i.exec(a) ?? /(<html[\s\S]*<\/html>)/i.exec(a);
  return m ? m[1].trim() : '';
}

/** Static checks: → problems (none: it may be run). */
export function staticCheck(html) {
  const out = [];
  const h = String(html);
  if (h.length < 200) out.push('The page is empty or too short.');
  if (h.length > 400_000) out.push('The page is over 400 KB.');
  if (/<script[^>]+\bsrc\s*=/i.test(h)) out.push('It loads an external script (<script src>): everything must be inline.');
  if (/<link[^>]+rel\s*=\s*["']?stylesheet/i.test(h) || /@import\s/i.test(h)) out.push('It loads an external stylesheet.');
  if (/\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\s*\(|new\s+(XMLHttpRequest|WebSocket|EventSource)\b|\bimport\s*\(/.test(h)) out.push('It makes network calls: only CLU.request is allowed.');
  if (/\beval\s*\(|new\s+Function\s*\(|\bFunction\s*\(\s*['"`]/.test(h)) out.push('It uses eval or Function.');
  if (/\bwindow\.(parent|top|opener)\b|\bparent\.(postMessage|location|document)|\btop\.location|\blocalStorage\b|\bindexedDB\b|\bdocument\.cookie\b/.test(h)) out.push('It reaches outside its frame (parent, top, opener, storage or cookies).');
  if (/(?:src|href)\s*=\s*["']https?:/i.test(h)) out.push('It refers to something on the network (an http(s) src or href).');
  if (!/CLU\.request\s*\(/.test(h)) out.push('It never calls CLU.request, so it shows nothing from CLU.');
  return out;
}

/** The bridge CLU puts in front of an interface's own code: window.CLU.request over postMessage to the panel. */
export const BRIDGE_JS = `(() => { let n = 0; const waiting = new Map();
addEventListener('message', (e) => { const m = e.data; if (!m || m.clu !== 'reply' || !waiting.has(m.id)) return; const w = waiting.get(m.id); waiting.delete(m.id); m.error ? w.reject(new Error(m.error)) : w.resolve(m.value); });
const send = window.parent.postMessage.bind(window.parent);
Object.defineProperty(window, 'CLU', { value: Object.freeze({ request: (action, args = {}) => new Promise((resolve, reject) => { const id = ++n; waiting.set(id, { resolve, reject }); send({ clu: 'request', id, action: String(action), args }, '*'); setTimeout(() => { if (waiting.has(id)) { waiting.delete(id); reject(new Error('CLU did not answer')); } }, 15000); }) }) }); })();`;
const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:";
/** The page as it is shown: the CSP and the bridge first, then the interface's own document. */
export function framed(html) {
  const head = `<meta http-equiv="Content-Security-Policy" content="${CSP}"><script>${BRIDGE_JS}</script>`;
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => `${m}${head}`) : `<!DOCTYPE html><html><head>${head}</head><body>${html}</body></html>`;
}

/** The stand-in CLU for the checks: a family of three, a dossier; every call recorded. */
export function standIn() {
  const members = [
    { id: 'warden', name: 'Warden', purpose: 'organise research evidence', role: '', kind: 'maker', state: 'active', running: { title: 'Organise the ISS evidence' }, pending: 1, stats: { done: 3, failed: 0 }, body: { style: 'mono', palette: ['#5fe8ff', '#0096ff'] } },
    { id: 'echo', name: 'Echo', purpose: 'write up findings', role: '', kind: 'maker', state: 'paused', running: null, pending: 0, stats: { done: 1, failed: 1 }, body: { style: 'ascii', palette: ['#e8f4ff', '#5fd4ff'] } },
    { id: 'mira', name: 'Mira', purpose: 'watch the news', role: '', kind: 'researcher', state: 'active', running: null, pending: 0, stats: { done: 0, failed: 0 }, body: { style: 'particles', palette: ['#ffd166', '#ef476f'] } },
  ];
  return {
    'family.list': () => members,
    'family.get': ({ id }) => ({ ...members.find((m) => m.id === id), queue: [{ title: 'Organise the ISS evidence', status: 'running' }], memory: 'Filed the Zarya notes.' }),
    'dossier.list': () => [{ id: 'd1', subject: 'History of AI', status: 'complete', sources: 12, claims: 30, contradictions: 2, summary: '12 sources read.' }],
    'family.assign': ({ id, brief }) => { if (!brief) throw new Error('brief is needed'); return { queued: id }; },
    'family.pause': ({ id }) => ({ id, state: 'paused' }), 'family.resume': ({ id }) => ({ id, state: 'active' }),
  };
}

/** Runs the page in a real headless browser against the stand-in: → { ok, problems, calls, text, buttons }. launch(): a Playwright browser. */
export async function verifyInterface(html, { launch, timeoutMs = 15000 }) {
  const problems = [...staticCheck(html)];
  if (problems.length) return { ok: false, problems, calls: [], text: '', buttons: 0 };
  const b = await launch();
  if (!b) return { ok: false, problems: ['No browser to check the page in.'], calls: [], text: '', buttons: 0, noBrowser: true };
  const calls = [], errors = [], net = [];
  try {
    const p = await b.newPage({ viewport: { width: 1000, height: 700 } });
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('request', (r) => { if (!/^(data|about|blob):/.test(r.url()) && !r.url().endsWith('/host.html')) net.push(r.url()); });
    const api = standIn();
    await p.exposeFunction('__cluCall', async (action, args) => { calls.push(action); const f = api[action]; if (!f) throw new Error(`unknown action ${action}`); return f(args ?? {}); });
    // The host: the interface in a sandboxed iframe, requests answered by the stand-in, as the panel does.
    const host = `<!DOCTYPE html><html><body style="margin:0"><iframe id="f" sandbox="allow-scripts" style="border:0;width:100vw;height:100vh"></iframe><script>
      const f = document.getElementById('f'); f.srcdoc = ${JSON.stringify(framed(html)).replace(/<\//g, '<\\/').replace(/<!--/g, '<\\!--')};
      addEventListener('message', async (e) => { const m = e.data; if (!m || m.clu !== 'request' || e.source !== f.contentWindow) return;
        try { const value = await window.__cluCall(m.action, m.args); f.contentWindow.postMessage({ clu: 'reply', id: m.id, value }, '*'); } catch (err) { f.contentWindow.postMessage({ clu: 'reply', id: m.id, error: String(err.message || err) }, '*'); } });
    </script></body></html>`;
    await p.setContent(host);
    await p.waitForTimeout(1500);
    const frame = p.frames().find((fr) => fr !== p.mainFrame());
    const text = frame ? (await frame.evaluate(() => document.body?.innerText ?? '').catch(() => '')) : '';
    const buttons = frame ? await frame.$$('button, [role=button], input[type=button], input[type=submit]') : [];
    for (const btn of buttons.slice(0, 8)) { try { if (await btn.isVisible()) { await btn.click({ timeout: 1500 }); await p.waitForTimeout(250); } } catch { /* hidden or detached: not an error of the page */ } }
    await p.waitForTimeout(500);
    if (errors.length) problems.push(...errors.slice(0, 5).map((e) => `Page error: ${e}`));
    if (text.replace(/\s+/g, ' ').trim().length < 30) problems.push('The page shows almost nothing.');
    if (!calls.some((c) => !BRIDGE_ACTIONS[c]?.write)) problems.push('It never asked CLU for anything (no read action was called when it loaded).');
    if (!buttons.length) problems.push('It has no buttons: nothing to do with it.');
    if (net.length) problems.push(`It tried to reach the network: ${net.slice(0, 3).join(', ')}`);
    const unknown = calls.filter((c) => !BRIDGE_ACTIONS[c]);
    if (unknown.length) problems.push(`It called actions CLU doesn't have: ${[...new Set(unknown)].join(', ')}`);
    return { ok: !problems.length, problems, calls: [...new Set(calls)], text: text.slice(0, 600), buttons: buttons.length, writes: [...new Set(calls.filter((c) => BRIDGE_ACTIONS[c]?.write))] };
  } finally { await b.close().catch(() => {}); }
}

/**
 * The interfaces CLU has built: Data/evolution/interfaces/<name>/<version>/interface.html with a lock (SHA-256), in
 * registry.json. build() writes, checks, repairs (within a budget) and keeps a verified version; it is switched on at
 * once if it only reads, else when the owner approves. model({ system, text }) → text; launch() → a Playwright browser.
 */
export function createInterfaces({ dir, model, launch, now = () => Date.now(), log = () => {}, repairs = 2 }) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'registry.json');
  const load = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { interfaces: {} }; } };
  let db = load();
  const save = () => { const t = `${file}.tmp`; fs.writeFileSync(t, JSON.stringify(db, null, 1)); fs.renameSync(t, file); };
  const pathOf = (name, v) => path.join(dir, name, v, 'interface.html');
  const find = (what) => { const k = slug(what); return db.interfaces[k] ? k : Object.keys(db.interfaces).find((n) => n.includes(k) || k.includes(n)) ?? null; };

  async function build(request, { what = request, change = null, by = 'clu' } = {}) {
    const t0 = now();
    const name = change ? find(what) : slug(what);
    if (change && !name) throw new Error(`There's no interface called "${what}" to change.`);
    const rec = db.interfaces[name] ?? { name, title: what, versions: [], active: null, approved: false, createdAt: now() };
    const previous = change && rec.active ? fs.readFileSync(pathOf(name, rec.active), 'utf8') : null;
    const vnum = rec.versions.length + 1, v = `v${vnum}`;
    const vdir = path.dirname(pathOf(name, v)); fs.mkdirSync(vdir, { recursive: true });
    let problems = [], html = '', result = null, tries = 0;
    for (let round = 0; round <= repairs; round++) {
      tries++;
      const answer = await model(interfacePrompt({ request: change ?? request, previous, problems }));
      fs.writeFileSync(path.join(vdir, `answer-${round + 1}.txt`), String(answer).slice(0, 400_000));
      html = parseInterface(answer);
      result = await verifyInterface(html, { launch });
      problems = result.problems;
      log('evolve_interface_check', { name, version: v, round: round + 1, ok: result.ok, problems: problems.slice(0, 3), calls: result.calls });
      if (result.ok || result.noBrowser) break;
    }
    fs.writeFileSync(path.join(vdir, 'interface.html'), html || '<!-- no page in the answer -->');
    fs.writeFileSync(path.join(vdir, 'report.json'), JSON.stringify({ request, change, ok: result.ok, problems, calls: result.calls, writes: result.writes ?? [], buttons: result.buttons, text: result.text, tries, ms: now() - t0 }, null, 1));
    const entry = { version: v, sha256: sha(html), request: change ?? request, verified: !!result.ok, writes: result.writes ?? [], at: now(), by, tries, ms: now() - t0, problems };
    rec.versions.push(entry);
    // Switched on only when verified; at once when it only reads, else after the owner's approval.
    if (result.ok && (!entry.writes.length || rec.approved)) rec.active = v;
    db.interfaces[name] = rec; save();
    log('evolve_interface', { name, version: v, verified: entry.verified, active: rec.active, writes: entry.writes, ms: entry.ms, tries });
    return { name, version: v, verified: entry.verified, active: rec.active === v, needsApproval: entry.verified && rec.active !== v, problems, calls: result.calls, writes: entry.writes, ms: entry.ms, tries };
  }
  function approve(name, { by }) {
    if (by !== 'owner') throw new Error('Only you can approve an interface that changes things.');
    const rec = db.interfaces[name]; if (!rec) throw new Error(`No interface ${name}.`);
    const last = [...rec.versions].reverse().find((x) => x.verified); if (!last) throw new Error(`${name} has no verified version.`);
    rec.approved = true; rec.active = last.version; save(); return { name, active: rec.active };
  }
  function rollback(name, { by }) {
    if (by !== 'owner') throw new Error('Only you can roll back an interface.');
    const rec = db.interfaces[name]; if (!rec?.active) throw new Error(`No active interface ${name}.`);
    const i = rec.versions.findIndex((x) => x.version === rec.active);
    const before = rec.versions.slice(0, i).reverse().find((x) => x.verified);
    rec.active = before?.version ?? null; save();
    log('evolve_interface_rollback', { name, from: rec.versions[i].version, to: rec.active });
    return { name, from: rec.versions[i].version, to: rec.active };
  }
  /** The active version's page, checked against its lock (a changed file is never shown). */
  function page(name) {
    const rec = db.interfaces[name]; if (!rec?.active) return null;
    const e = rec.versions.find((x) => x.version === rec.active);
    const html = fs.readFileSync(pathOf(name, rec.active), 'utf8');
    if (sha(html) !== e.sha256) { rec.active = null; save(); log('evolve_interface_lock', { name, version: e.version }); return null; }
    return { html: framed(html), writes: rec.approved ? e.writes : [], version: e.version, title: rec.title };
  }
  const list = () => Object.values(db.interfaces).map((r) => ({ name: r.name, title: r.title, active: r.active, approved: r.approved, versions: r.versions.map((v) => ({ version: v.version, verified: v.verified, request: v.request.slice(0, 120), at: v.at, problems: v.problems.slice(0, 2) })) }));
  /** What an interface may ask for: reads always; changes only once approved. */
  function allowed(name, action) { const a = BRIDGE_ACTIONS[action]; if (!a) return false; if (!a.write) return true; return !!db.interfaces[name]?.approved; }
  return { build, approve, rollback, page, list, allowed, reload: () => { db = load(); } };
}
