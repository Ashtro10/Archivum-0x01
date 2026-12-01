// CLU 2 end-to-end checks: the real sidecar (sidekick.mjs), driven the way the app shell drives it (stdin/stdout JSON),
// against real models: Free Claude Code in front of a free local model as the primary, and the same model straight from
// Ollama as the backup. Asks tests A–F and writes what happened (reply text, tools, sources, model, timing) to JSON.
// The verdicts are only the checks a machine can make (a number present, a file's contents, which model answered);
// the replies are saved whole for a person to judge accuracy.
//
// node e2e/run.mjs --out results.json [--only A,B]
// env: E2E_PRIMARY (a CLU 2 model id, e.g. local/fcc/ollama/qwen3-vl:4b), E2E_BACKUP (e.g. local/ollama/qwen3-vl:4b),
//      E2E_FCC_PID (FCC's process, stopped for test F), E2E_TEST_TIMEOUT_MS (per test, default 20 min),
//      E2E_SERVERS (JSON: servers of their own, as the Model page saves them)
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SIDE = path.join(HERE, '..');
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const OUT = arg('out', 'e2e-results.json');
const ONLY = (arg('only', '') || '').split(',').filter(Boolean);
const PRIMARY = process.env.E2E_PRIMARY, BACKUP = process.env.E2E_BACKUP;
const TEST_MS = Number(process.env.E2E_TEST_TIMEOUT_MS || 20 * 60_000);
if (!PRIMARY) { console.error('E2E_PRIMARY is required'); process.exit(2); }

const data = mkdtempSync(path.join(os.tmpdir(), 'clu2-e2e-'));
writeFileSync(path.join(data, 'sidekick.json'), JSON.stringify({
  onboarded: true, setupVersion: 2, voice: false, sound: false, learnSkills: false, recentActivity: true,
  allowActions: true, skipAllow: true, provider: 'local', model: PRIMARY,
  // E2E_LITE=1: the app's own Lite mode (the setting on the Model page), for comparison only.
  lite: process.env.E2E_LITE === '1',
  ...(process.env.E2E_DEADLINE_MIN ? { requestDeadlineMinutes: Number(process.env.E2E_DEADLINE_MIN) } : {}),
  backups: !!BACKUP, fallbacks: [BACKUP ? `local:${BACKUP}` : '', ''],
  // Servers of their own (E2E_SERVERS: [{ id, label, baseUrl, images }]), e.g. a stand-in backup.
  localServers: process.env.E2E_SERVERS ? JSON.parse(process.env.E2E_SERVERS) : [],
}));
const LOGS = path.join(data, 'CLU 2', 'Data', 'logs');
const WORK = path.join(data, 'CLU 2');

const child = spawn(process.execPath, ['sidekick.mjs'], {
  cwd: SIDE, env: { ...process.env, ROAMIES_DATA_DIR: data, ROAMIES_VERSION: 'e2e' }, stdio: ['pipe', 'pipe', 'pipe'],
});
const stderr = [];
child.stderr.on('data', (b) => { stderr.push(String(b)); if (stderr.length > 400) stderr.shift(); });
const send = (o) => child.stdin.write(`${JSON.stringify(o)}\n`);

let current = null; // the test being asked
let pendingQuestion = null;
let buf = '';
child.stdout.on('data', (chunk) => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    let m; try { m = JSON.parse(line); } catch { continue; }
    onMessage(m);
  }
});

function onMessage(m) {
  // Things only the shell can do: there's no screen here, so they're answered "no".
  if (m.id != null && ['screenshot', 'clipboard', 'shot', 'snap'].includes(m.type)) { send({ type: `${m.type}_done`, id: m.id, ok: false, error: 'no screen in this test' }); return; }
  if (m.type !== 'ui') return;
  const msg = m.msg ?? {};
  if (msg.kind === 'ask') {
    if (msg.bar && pendingQuestion != null) { const q = pendingQuestion; pendingQuestion = null; send({ type: 'answer', id: msg.id, text: q }); }
    else if (msg.choices) { current?.asks.push(msg.placeholder ?? msg.prompt ?? ''); send({ type: 'answer', id: msg.id, text: 'yes' }); }
    else send({ type: 'answer', id: msg.id, text: '' });
    return;
  }
  if (msg.kind !== 'agent' || !current) return;
  const e = msg.e ?? {};
  if (e.type === 'thinking') current.thinkingTexts.push(e.text ?? '');
  if (e.type === 'text') { if (!current.text && current.firstTextMs == null) current.firstTextMs = Date.now() - current.t0; current.text += e.text ?? ''; }
  if (e.type === 'draw') {
    current.draws.push(e.beats);
    send({ type: 'draw_started', id: e.id, seg: e.seg ?? 0 });
    setTimeout(() => send({ type: 'draw_done', id: e.id, seg: e.seg ?? 0 }), 200);
  }
  if (e.type === 'done' || e.type === 'error') {
    if (e.type === 'error') current.errors.push(e.message ?? '');
    current.ends.push({ type: e.type, at: Date.now() });
    // A failed request moved to the next model shows "done" first and runs again: it's over once the last model that
    // took it has finished or failed (the sidecar's log says so).
    clearTimeout(current.settle);
    const t = current;
    const check = () => { if (current !== t) return; if (settled(t.since)) t.finish(); else t.settle = setTimeout(check, 3000); };
    t.settle = setTimeout(check, 3000);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function logLines(sinceIso) {
  if (!existsSync(LOGS)) return [];
  const out = [];
  for (const f of readdirSync(LOGS).filter((f) => /^\d{4}-\d\d-\d\d\.log$/.test(f)).sort()) {
    for (const line of readFileSync(path.join(LOGS, f), 'utf8').split('\n')) {
      const m = /^(\S+) (\S+) (.*)$/.exec(line);
      if (!m || m[1] < sinceIso) continue;
      let d = m[3]; try { d = JSON.parse(m[3]); } catch { /* text */ }
      out.push({ at: m[1], kind: m[2], data: d });
    }
  }
  return out;
}
/** Whether the request asked at `since` is over: after its last "model" line, a request_done, reply_failed or stalled. */
function settled(since) {
  const lines = logLines(since);
  const last = lines.map((l) => l.kind).lastIndexOf('model');
  return last >= 0 && lines.slice(last + 1).some((l) => ['request_done', 'reply_failed', 'stalled'].includes(l.kind));
}
const ollamaLogSize = () => { const f = process.env.E2E_OLLAMA_LOG; return f && existsSync(f) ? readFileSync(f).length : 0; };
/** Each model call Ollama logged since `from` (bytes): prompt tokens and ms, tokens reused from its cache, generated
 * tokens and ms, and the HTTP status and duration it logged for the request. */
function ollamaTimings(from) {
  const f = process.env.E2E_OLLAMA_LOG;
  if (!f || !existsSync(f)) return [];
  const text = readFileSync(f).subarray(from).toString('utf8'), calls = [];
  let cur = null;
  for (const line of text.split('\n')) {
    let m;
    if ((m = /new prompt, n_ctx_slot = (\d+).*task\.n_tokens = (\d+)/.exec(line))) { cur = { ctx: +m[1], promptTokens: +m[2], cachedTokens: 0 }; calls.push(cur); }
    else if (cur && (m = /cached n_tokens = (\d+)/.exec(line)) && !cur.cachedSet) { cur.cachedTokens = +m[1]; cur.cachedSet = true; }
    else if (cur && (m = /prompt eval time =\s*([\d.]+) ms \/\s*(\d+) tokens/.exec(line))) { cur.promptEvalMs = Math.round(+m[1]); cur.promptEvalTokens = +m[2]; }
    else if (cur && (m = /^\s*slot print_timing.*\|\s+eval time =\s*([\d.]+) ms \/\s*(\d+) tokens/.exec(line))) { cur.genMs = Math.round(+m[1]); cur.genTokens = +m[2]; }
    else if ((m = /\[GIN\] [^|]+\|\s*(\d+)\s*\|\s*([^|]+?)\s*\|[^|]+\|\s*POST\s+"\/(v1\/chat\/completions|api\/chat)"/.exec(line))) {
      const open = [...calls].reverse().find((c) => c.status == null);
      if (open) { open.status = +m[1]; open.duration = m[2]; }
    }
  }
  return calls.map(({ cachedSet, ...c }) => ({ ...c, promptTokensPerSec: c.promptEvalMs ? Math.round((c.promptEvalTokens / c.promptEvalMs) * 10000) / 10 : null,
    genTokensPerSec: c.genMs ? Math.round((c.genTokens / c.genMs) * 10000) / 10 : null }));
}
/** Everything saved for the conversations so far (to check nothing private was written). */
function savedSessionText() {
  const dir = path.join(data, 'CLU 2', 'Data', 'sessions');
  return existsSync(dir) ? readdirSync(dir).map((f) => readFileSync(path.join(dir, f), 'utf8')).join('\n') : '';
}
/** How many chat requests Ollama has logged so far (E2E_OLLAMA_LOG). */
function ollamaRequests() {
  const f = process.env.E2E_OLLAMA_LOG;
  if (!f || !existsSync(f)) return null;
  return (readFileSync(f, 'utf8').match(/\| POST\s+"\/(?:v1\/chat\/completions|api\/chat)"/g) ?? []).length;
}
/** Everything the tools returned in this question's turns (the session file keeps it whole): what the reply's
 * claims can be checked against. */
function toolEvidence(question) {
  const dir = path.join(data, 'CLU 2', 'Data', 'sessions');
  if (!existsSync(dir)) return '';
  const files = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => path.join(dir, f));
  const texts = [];
  for (const f of files) {
    let sess; try { sess = JSON.parse(readFileSync(f, 'utf8')); } catch { continue; }
    const msgs = sess.messages ?? [];
    const from = msgs.findLastIndex((m) => m.role === 'user' && JSON.stringify(m.content).includes(question.slice(0, 40)));
    if (from < 0) continue;
    for (const m of msgs.slice(from)) if (m.role === 'tool') for (const r of m.content ?? []) texts.push(typeof r.content === 'string' ? r.content : JSON.stringify(r.content));
  }
  return texts.join('\n\n');
}
const norm = (s) => String(s).replace(/(\d),(?=\d{3}\b)/g, '$1');
/** Numbers in the reply (3+ digits, or with decimals) and whether each is in what the tools returned. */
function numbersSupported(reply, evidence) {
  const ev = norm(evidence);
  const nums = [...new Set((norm(reply).match(/\b\d{3,}(?:\.\d+)?\b|\b\d+\.\d+\b/g) ?? []))];
  return { checked: nums.length, supported: nums.filter((n) => ev.includes(n)), unsupported: nums.filter((n) => !ev.includes(n)) };
}
async function waitForLog(kind, pred, ms) {
  const t0 = new Date(Date.now() - 60_000).toISOString(), end = Date.now() + ms;
  while (Date.now() < end) {
    if (logLines(t0).some((l) => l.kind === kind && pred(l.data))) return true;
    await sleep(1000);
  }
  return false;
}

function ask(name, question) {
  return new Promise((resolve) => {
    const since = new Date().toISOString(), t0 = Date.now();
    const ollamaBefore = ollamaRequests(), ollamaFrom = ollamaLogSize();
    current = { name, question, since, t0, text: '', thinkingTexts: [], draws: [], errors: [], asks: [], ends: [], settle: null, firstTextMs: null };
    const finish = () => {
      if (!current || current.name !== name) return;
      clearTimeout(timer); clearTimeout(current.settle);
      const t = current; current = null;
      const logs = logLines(since);
      const tools = logs.filter((l) => l.kind === 'tool').map((l) => ({ name: l.data.name, args: l.data.args }));
      const done = logs.filter((l) => l.kind === 'tool_done' || l.kind === 'tool_error').map((l) => ({ ok: l.kind === 'tool_done', ms: l.data.ms, result: l.data.result }));
      const evidence = toolEvidence(question);
      resolve({
        name, question, ms: Date.now() - t0, firstTextMs: t.firstTextMs,
        // What the overlay was sent as "thinking": must always be empty (reasoning is never shown).
        thinkingSignals: t.thinkingTexts.length, thinkingTextShown: t.thinkingTexts.filter(Boolean),
        savedSession: savedSessionText(),
        // Model calls that reached Ollama (FCC's and the backup's alike): duplicates and retries show up here.
        ollamaRequests: ollamaRequests() - ollamaBefore,
        // Ollama's own timings for each model call in this test: prompt reading, generation, prompt tokens reused.
        ollamaTimings: ollamaTimings(ollamaFrom),
        requestStats: logs.filter((l) => l.kind === 'request_done').map((l) => l.data),
        fallbackNotices: logs.filter((l) => l.kind === 'fallback_notice').map((l) => l.data),
        toolText: evidence, reply: t.text.trim(), errors: t.errors, asksAnswered: t.asks, draws: t.draws,
        models: logs.filter((l) => l.kind === 'model').map((l) => l.data.model),
        routes: logs.filter((l) => ['route', 'limit', 'retry', 'reply_failed', 'stalled', 'deadline', 'down', 'busy', 'fallback_notice'].includes(l.kind)).map((l) => ({ kind: l.kind, ...l.data })),
        tools, toolResults: done,
        // Time spent running tools (searching, reading pages, writing files), apart from the model's own time.
        toolMsTotal: done.reduce((n, d) => n + (Number(d.ms) || 0), 0),
        timedOut: t.timedOut ?? false,
      });
    };
    current.finish = finish;
    const timer = setTimeout(() => { if (current) { current.timedOut = true; send({ type: 'menu', id: 'stop' }); setTimeout(finish, 3000); } }, TEST_MS);
    pendingQuestion = question;
    send({ type: 'write_tap' });
  });
}

const PRIMARCHS = ['Lion', 'Fulgrim', 'Perturabo', 'Jaghatai', 'Leman Russ', 'Rogal Dorn', 'Konrad Curze', 'Sanguinius', 'Ferrus Manus',
  'Angron', 'Roboute Guilliman', 'Mortarion', 'Magnus', 'Horus', 'Lorgar', 'Vulkan', 'Corvus Corax', 'Alpharius'];
const TESTS = {
  A: { q: 'Name the twenty Primarchs of Warhammer 40,000. Identify the eighteen known Primarchs and explain the status of the two erased from Imperial records.',
    check: (r) => {
      const found = PRIMARCHS.filter((n) => r.reply.toLowerCase().includes(n.toLowerCase()));
      return { primarchsNamed: `${found.length}/18`, missing: PRIMARCHS.filter((n) => !found.includes(n)),
        namesAlsoInSources: found.filter((n) => r.toolText.toLowerCase().includes(n.toLowerCase())),
        mentionsIIandXI: /\bII\b[^]*\bXI\b|\bXI\b[^]*\bII\b|second[^]*eleventh|eleventh[^]*second/i.test(r.reply),
        searchedTheWeb: r.tools.some((t) => t.name === 'web_search' || t.name === 'web_fetch') };
    } },
  B: { q: 'What is the height of Mount Everest in metres?',
    check: (r) => ({ says8848_86: /8[,.\s]?848[.,]86/.test(r.reply), searchedTheWeb: r.tools.some((t) => t.name === 'web_search' || t.name === 'web_fetch'),
      numbers: numbersSupported(r.reply, r.toolText) }) },
  C: { q: 'How many people have climbed Mount Everest since 1982? Find reliable historical data and explain your counting methodology.',
    check: (r) => ({ searchedTheWeb: r.tools.some((t) => t.name === 'web_search' || t.name === 'web_fetch'),
      sourcesNamed: [...new Set((r.reply.match(/[a-z0-9-]+\.(?:com|org|gov|edu|net|int)\b/gi) ?? []).map((s) => s.toLowerCase()))],
      explainsMethod: /summit|ascent|count|record|database|individual|unique|repeat/i.test(r.reply),
      numbers: numbersSupported(r.reply, r.toolText) }) },
  D: { q: 'Create a graph showing Everest climbing statistics since 1982.',
    check: (r) => {
      const marks = r.draws.flat().flatMap((b) => b?.marks ?? []);
      const graphs = marks.filter((m) => m.kind === 'graph' || m.kind === 'bars');
      // Every plotted value: is it in what the tools returned (a value with no source is made up)?
      const ev = norm(r.toolText);
      const values = graphs.flatMap((g) => [...(g.plots ?? []).flatMap((p) => p.points.map(([x, y]) => ({ x, y }))), ...(g.bars ?? []).map((b) => ({ x: b.label, y: b.value }))]);
      const sourced = values.filter((v) => ev.includes(String(v.y)));
      return { drewAGraph: graphs.length > 0, graphs, values: values.length, valuesFoundInSources: sourced.length, valuesNotInSources: values.filter((v) => !sourced.includes(v)),
        hasSourcesCard: marks.some((m) => m.kind === 'sources'),
        searchedTheWeb: r.tools.some((t) => t.name === 'web_search' || t.name === 'web_fetch') };
    } },
  E: { q: 'Create a small text file named clu2-e2e.txt in your folder containing exactly the line: alpha. Then change the file so it contains exactly the line: beta. Then read the file back and tell me exactly what it contains.',
    check: (r) => {
      const f = path.join(WORK, 'clu2-e2e.txt'), body = existsSync(f) ? readFileSync(f, 'utf8') : null;
      return { fileExists: body != null, fileContents: body, fileSaysBeta: body?.trim() === 'beta', usedTools: r.tools.map((t) => t.name), replyMentionsBeta: /\bbeta\b/i.test(r.reply) };
    } },
  // A trivial calculation with nothing failing: what one plain request costs (run in Full and in Lite mode).
  G: { q: 'What is 17 multiplied by 3? Answer with just the number.',
    check: (r) => ({ lite: process.env.E2E_LITE === '1', says51: /\b51\b/.test(r.reply), answeredBy: r.models.at(-1) ?? null, promptTokens: r.requestStats.at(-1)?.in ?? null,
      outTokens: r.requestStats.at(-1)?.out ?? null, firstTextMs: r.firstTextMs, totalMs: r.ms }) },
  // A model that reasons for longer than the inactivity limit before answering (E2E with CLU2_LOCAL_STALL_MS short):
  // its reasoning keeps the watchdog waiting, and none of it reaches the screen or the saved conversation.
  H: { q: 'What is 17 multiplied by 3? Answer with just the number.',
    check: (r) => ({ answered: /\b51\b/.test(r.reply), cutOff: r.routes.some((x) => x.kind === 'stalled' || x.kind === 'deadline'), errors: r.errors,
      thinkingSignals: r.thinkingSignals, reasoningShown: r.thinkingTextShown.length > 0 || /private reasoning/.test(r.reply),
      reasoningSaved: /private reasoning/.test(r.savedSession), seconds: Math.round(r.ms / 1000) }) },
  // A model still reasoning when the whole-request deadline (E2E_DEADLINE_MIN) runs out: stopped, and said so.
  I: { q: 'What is 17 multiplied by 3? Answer with just the number.',
    check: (r) => ({ deadlineHit: r.routes.some((x) => x.kind === 'deadline'), message: r.errors[0] ?? null, saysDeadline: /the longest a request may take/.test(r.errors[0] ?? ''),
      seconds: Math.round(r.ms / 1000), reasoningShown: r.thinkingTextShown.length > 0 }) },
  // Every model they set up fails: the primary (FCC) stopped and the backup's server down.
  J: { q: 'What is 17 multiplied by 3? Answer with just the number.', before: async () => {
      // The primary's FCC and the backup's server (E2E_BACKUP_PID) both stop.
      for (const pid of [process.env.E2E_FCC_PID, process.env.E2E_BACKUP_PID].map(Number).filter(Boolean)) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
      await sleep(2000);
    },
    check: (r) => ({ message: r.errors.at(-1) ?? null, saysTriedBoth: /I tried .+, then .+; none of them answered\./.test(r.errors.at(-1) ?? ''),
      fallbackNotice: r.fallbackNotices.length > 0, models: r.models, seconds: Math.round(r.ms / 1000) }) },
  F: { q: 'What is 17 multiplied by 3? Answer with just the number.', before: async () => {
      const pid = Number(process.env.E2E_FCC_PID);
      if (pid) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
      await sleep(2000);
    },
    check: (r) => ({ primaryStopped: !!process.env.E2E_FCC_PID, appShowedFallback: r.fallbackNotices.length > 0, replyStartsWithNotice: /isn't available.*, so .* is answering\./.test(r.reply.split('\n')[0] ?? ''), answeredBy: r.models.at(-1) ?? null, backupAnswered: !!BACKUP && r.models.at(-1) === BACKUP,
      says51: /\b51\b/.test(r.reply), retries: r.routes.filter((x) => x.kind === 'retry').length, seconds: Math.round(r.ms / 1000), underFiveMinutes: r.ms < 300_000 }) },
};

const results = { started: new Date().toISOString(), primary: PRIMARY, backup: BACKUP ?? null, tests: [] };
const save = () => writeFileSync(OUT, JSON.stringify(results, null, 2));
try {
  send({ type: 'ui_ready' });
  results.fccConnected = await waitForLog('fcc', (d) => d?.kind === 'connected', 120_000);
  // The backup's server is connected the way the Model page's Connect does it.
  for (const id of new Set([PRIMARY, BACKUP].map((m) => m?.split('/')[1]).filter((x) => x && x !== 'fcc'))) send({ type: 'menu', id: `local:connect:${id}` });
  await sleep(8000);
  for (const [name, t] of Object.entries(TESTS)) {
    if (ONLY.length && !ONLY.includes(name)) continue;
    await t.before?.();
    send({ type: 'menu', id: 'new' }); await sleep(1500);
    console.error(`[e2e] ${name}: ${t.q}`);
    const r = await ask(name, t.q);
    r.checks = t.check(r);
    console.error(`[e2e] ${name} done in ${Math.round(r.ms / 1000)} s: ${JSON.stringify(r.checks).slice(0, 300)}`);
    results.tests.push(r); save();
  }
} finally {
  results.finished = new Date().toISOString();
  results.sidecarStderrTail = stderr.join('').split('\n').slice(-60).join('\n');
  save();
  child.kill();
}
