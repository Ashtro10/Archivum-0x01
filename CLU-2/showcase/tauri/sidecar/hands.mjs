// CLU: the Hands page's server (the original CLU served its shell pages and API from its own local server, opened with a
// one-time code in the address). Here it runs only while Hands is open: on 127.0.0.1, a random port, a one-time code
// exchanged for a session token (the code is single-use and short-lived; the token lives in that tab only), the Host
// header checked (so a web page can't reach it through DNS rebinding), and a strict Content-Security-Policy. It serves
// the page, the verified gesture-pack files, and four read-only views of CLU (status, agenda, device) plus the pack's
// install, which the owner starts with a click on the page.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';

const PAGE = Object.freeze({ '/': ['hands.html', 'text/html; charset=utf-8'], '/hands.css': ['hands.css', 'text/css'], '/hands.js': ['hands.js', 'text/javascript'], '/gestures.cjs': ['gestures.cjs', 'text/javascript'],
  // CLU: the console (the original CLU's CORE_UI.md), served the same way.
  '/console': ['console.html', 'text/html; charset=utf-8'], '/console.css': ['console.css', 'text/css'], '/console.js': ['console.js', 'text/javascript'] });
const CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob: mediastream:; connect-src 'self'; worker-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const CODE_MS = 2 * 60_000;

/**
 * dir: the pages' folder (URL or path). pack: gesturepack.mjs. views: { status(), agenda(), device() } and, for the
 * console, { conversation(), memory(q), diary(q), tools() } → JSON. actions (console): { ask(text), stop() }.
 * events(): the console's live stream (Server-Sent Events) of CLU's request events, pushed with emit(msg).
 */
export function createHandsServer({ dir, pack, views, actions = {}, log = () => {}, idleMs = 30 * 60_000 }) {
  let server = null, port = 0, code = null, codeAt = 0, idle = null;
  const tokens = new Set();
  const streams = new Set(); // open /v1/events responses
  const root = dir instanceof URL ? dir : new URL(`file://${dir.endsWith('/') ? dir : `${dir}/`}`);
  const send = (res, status, body, type = 'application/json', extra = {}) => {
    const b = Buffer.isBuffer(body) ? body : Buffer.from(type.startsWith('application/json') ? JSON.stringify(body) : String(body));
    res.writeHead(status, { 'Content-Type': type, 'Content-Length': b.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'same-origin', 'Content-Security-Policy': CSP, 'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()', ...extra });
    res.end(b);
  };
  // A token in the header, or (for EventSource, which can't send headers) in ?token= on /v1/events only.
  const authed = (req, url) => {
    const m = /^Bearer ([A-Za-z0-9_-]{20,})$/.exec(req.headers.authorization ?? '');
    if (m) return tokens.has(m[1]);
    const q = url?.pathname === '/v1/events' ? url.searchParams.get('token') : null;
    return !!q && /^[A-Za-z0-9_-]{20,}$/.test(q) && tokens.has(q);
  };
  const body = (req) => new Promise((resolve) => { let s = ''; req.on('data', (c) => { s += c; if (s.length > 65_536) req.destroy(); }); req.on('end', () => { try { resolve(JSON.parse(s || '{}')); } catch { resolve({}); } }); });
  // Stops after idleMs unused, but never while a console is open and listening.
  const touch = () => { clearTimeout(idle); idle = setTimeout(() => (streams.size ? touch() : stop()), idleMs); idle.unref?.(); };

  async function route(req, res) {
    touch();
    // Only this computer's own address, by the port it was given: anything else is another site's page.
    if (req.headers.host !== `127.0.0.1:${port}`) return send(res, 421, { error: 'wrong host' });
    if (req.method === 'POST' && req.headers.origin && req.headers.origin !== `http://127.0.0.1:${port}`) return send(res, 403, { error: 'wrong origin' });
    const url = new URL(req.url, `http://127.0.0.1:${port}`), p = url.pathname;
    if (req.method === 'GET' && PAGE[p]) {
      const [file, type] = PAGE[p];
      try { return send(res, 200, fs.readFileSync(new URL(file, root)), type); } catch { return send(res, 404, { error: 'missing' }); }
    }
    if (req.method === 'GET' && p.startsWith('/gesture/')) {
      const f = pack.file(p.slice(9));
      return f ? send(res, 200, f.bytes, f.type, { 'Cache-Control': 'private, max-age=86400' }) : send(res, 404, { error: 'not installed' });
    }
    if (req.method === 'POST' && p === '/v1/session') {
      const b = await body(req);
      const ok = code && typeof b.code === 'string' && b.code.length === code.length && crypto.timingSafeEqual(Buffer.from(b.code), Buffer.from(code)) && Date.now() - codeAt < CODE_MS;
      code = null; // single use, right or wrong
      if (!ok) return send(res, 403, { error: 'This link has been used or has expired. Open Hands again from CLU.' });
      const t = crypto.randomBytes(24).toString('base64url'); tokens.add(t);
      log('hands_session', {});
      return send(res, 200, { token: t });
    }
    if (!p.startsWith('/v1/')) return send(res, 404, { error: 'not found' });
    if (!authed(req, url)) return send(res, 401, { error: 'Open this page from CLU.' });
    if (req.method === 'GET' && p === '/v1/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Connection: 'keep-alive' });
      res.write(': open\n\n'); streams.add(res); req.on('close', () => streams.delete(res));
      return;
    }
    if (req.method === 'POST' && p === '/v1/ask' && actions.ask) {
      const b = await body(req), text = typeof b.text === 'string' ? b.text.trim().slice(0, 8000) : '';
      if (!text) return send(res, 400, { error: 'Nothing to send.' });
      actions.ask(text); log('console_ask', { chars: text.length });
      return send(res, 202, { queued: true });
    }
    if (req.method === 'POST' && p === '/v1/stop' && actions.stop) { actions.stop(); return send(res, 200, { stopped: true }); }
    if (req.method === 'GET' && p === '/v1/conversation' && views.conversation) return send(res, 200, views.conversation());
    if (req.method === 'GET' && p === '/v1/memory' && views.memory) return send(res, 200, views.memory(url.searchParams.get('q') ?? ''));
    if (req.method === 'GET' && p === '/v1/diary' && views.diary) return send(res, 200, views.diary(url.searchParams.get('q') ?? ''));
    if (req.method === 'GET' && p === '/v1/tools' && views.tools) return send(res, 200, views.tools());
    if (req.method === 'GET' && p === '/v1/status') return send(res, 200, views.status());
    if (req.method === 'GET' && p === '/v1/agenda') return send(res, 200, views.agenda());
    if (req.method === 'GET' && p === '/v1/device') return send(res, 200, await views.device());
    if (req.method === 'GET' && p === '/v1/gesture') return send(res, 200, pack.status());
    if (req.method === 'POST' && p === '/v1/gesture/install') {
      const b = await body(req);
      if (b.confirm !== true) return send(res, 400, { error: 'confirm' });
      log('gesture_pack_install', {});
      pack.install(); // runs on; the page polls /v1/gesture
      return send(res, 202, { started: true });
    }
    return send(res, 404, { error: 'not found' });
  }

  /** Pushes one event to every open console (no-op when none is open). */
  function emit(msg) {
    if (!streams.size) return;
    const line = `data: ${JSON.stringify(msg)}\n\n`;
    for (const r of streams) { try { r.write(line); } catch { streams.delete(r); } }
  }
  async function start(page = '/') {
    if (!server) {
      server = http.createServer((req, res) => { route(req, res).catch((e) => { try { send(res, 500, { error: String(e?.message ?? e).slice(0, 200) }); } catch { /* gone */ } }); });
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
      port = server.address().port;
      server.unref?.();
    }
    code = crypto.randomBytes(18).toString('base64url'); codeAt = Date.now();
    touch();
    return { url: `http://127.0.0.1:${port}${page === '/console' ? '/console' : '/'}#code=${code}`, port };
  }
  function stop() { clearTimeout(idle); for (const r of streams) { try { r.end(); } catch { /* gone */ } } streams.clear(); tokens.clear(); code = null; if (server) { server.close(); server.closeAllConnections?.(); server = null; port = 0; } }
  return { start, stop, emit, get watching() { return streams.size > 0; }, get running() { return !!server; }, get port() { return port; } };
}

/** The agenda (the original's DeviceRoutes.agenda): open commitments due today or tomorrow, overdue and undated counts. */
export function agendaOf(commitments, now = Date.now()) {
  const day = new Date(now); day.setHours(0, 0, 0, 0);
  const start = day.getTime(), tomorrow = start + 86_400_000, end = start + 2 * 86_400_000;
  const open = commitments.filter((c) => c.status === 'open'), due = (c) => (Number.isFinite(c.due) ? c.due : null);
  return {
    today: new Date(start).toISOString().slice(0, 10),
    items: open.filter((c) => due(c) != null && due(c) >= start && due(c) < end).sort((a, b) => a.due - b.due).slice(0, 12)
      .map((c) => ({ id: c.id, title: c.text, dueAt: c.due, day: c.due < tomorrow ? 'today' : 'tomorrow' })),
    overdue: open.filter((c) => due(c) != null && due(c) < now).length,
    undated: open.filter((c) => due(c) == null).length,
  };
}
