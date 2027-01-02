// CLU, on Linux CI with the open web and a real local model (Ollama): intelligence dossiers through the real sidecar,
// as a user asks for them. Each investigation is started by a chat message ("Investigate ..."); the time to the first
// findings and to the completed dossier are measured; the dossier is checked (sources actually read, with provenance
// and evidence class or canon label; claims with status; contradictions; no citation that isn't a source read; the
// report); then a follow-up question is asked in the chat, to be answered from the dossier.
// MODEL=<ollama model> node e2e/dossier-live.mjs --out <result.json>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SIDE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.argv[process.argv.indexOf('--out') + 1];
const MODEL = process.env.MODEL;
const CASES = [
  { id: 'A', q: 'Investigate the history of the Imperium of Man. Distinguish official canon from fan-made information. Build a source-backed timeline, Primarch relationship network, faction comparison and intelligence dossier.',
    follow: 'According to the dossier, who was the Primarch of the Space Wolves, and which sources say so?', want: /Russ/i, universe: 'warhammer40k' },
  { id: 'B', q: 'Investigate the development of artificial intelligence from 1950 to 2027. Compile major milestones, organisations, technologies, important people and competing claims.',
    follow: 'According to the dossier, when was the Dartmouth workshop held and who organised it?', want: /1956|McCarthy/i, universe: null },
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-dossier-')), DATA = path.join(tmp, 'CLU 2', 'Data');
fs.mkdirSync(DATA, { recursive: true }); fs.mkdirSync(path.join(tmp, '.gg'), { recursive: true });
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ onboarded: true, setupVersion: 2, voice: false, sound: false, fccOff: true, provider: 'local', model: `local/ollama/${MODEL}`, routing: 'manual', hybrid: false,
  localServers: [{ id: 'ollama', label: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1' }] }));
const child = spawn(process.execPath, ['sidekick.mjs'], { cwd: SIDE, env: { ...process.env, HOME: tmp, USERPROFILE: tmp, ROAMIES_DATA_DIR: tmp, ROAMIES_VERSION: 'e2e-dossier', CLU2_NO_PRIME: '1' } });
let buf = '', turn = null;
const says = [];
const send = (o) => child.stdin.write(`${JSON.stringify(o)}\n`);
child.stderr.on('data', () => {});
child.stdout.on('data', (c) => { buf += c; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(l); } catch { continue; }
  if (m.type === 'ui' && m.msg?.kind === 'say') says.push({ t: Date.now(), text: m.msg.text });
  if (m.type === 'ui' && (m.msg?.kind === 'ask' || m.msg?.bar)) { if (m.msg.choices) { send({ type: 'answer', id: m.msg.id, text: m.msg.choices[0] }); continue; } if (turn && !turn.open) { turn.open = true; send({ type: 'answer', id: m.msg.id, text: turn.q }); } continue; }
  const e = m.type === 'ui' && m.msg?.kind === 'agent' ? m.msg.e : null;
  if (turn?.open && e?.type === 'text') { if (turn.first == null) turn.first = Date.now() - turn.t0; turn.reply += e.text; }
  if (turn?.open && e && ['done', 'error'].includes(e.type)) turn.done = true; } });
const logs = () => { try { return fs.readdirSync(path.join(DATA, 'logs')).flatMap((f) => fs.readFileSync(path.join(DATA, 'logs', f), 'utf8').split('\n')); } catch { return []; } };
async function ask(q, ms) { turn = { q, open: false, reply: '', done: false, first: null, t0: Date.now() }; send({ type: 'write_tap' }); while (!turn.done && Date.now() - turn.t0 < ms) await sleep(500); return { reply: turn.reply, ms: Date.now() - turn.t0, firstMs: turn.first }; }
const dossierDir = path.join(DATA, 'dossiers');
const newest = (before) => { try { return fs.readdirSync(dossierDir).filter((x) => /^d/.test(x) && !before.includes(x)).map((x) => JSON.parse(fs.readFileSync(path.join(dossierDir, x, 'dossier.json'), 'utf8')))[0] ?? null; } catch { return null; } };

await sleep(5000); send({ type: 'menu', id: 'local:connect:ollama' }); await sleep(3000);
const results = [];
for (const c of CASES) {
  const before = fs.existsSync(dossierDir) ? fs.readdirSync(dossierDir) : [];
  const t0 = Date.now();
  const start = await ask(c.q, 60_000);
  let d = null;
  while (Date.now() - t0 < 75 * 60_000) { d = newest(before); if (d && d.status !== 'running') break; await sleep(10_000); }
  const firstSay = says.find((s) => s.t > t0 && /^First findings/.test(s.text));
  const byId = new Map((d?.sources ?? []).map((s) => [s.id, s]));
  const cited = [...(d?.claims ?? []).flatMap((x) => x.versions.flatMap((v) => v.sources)), ...(d?.edges ?? []).flatMap((e) => e.evidence.map((v) => v.source))];
  const quotesReal = (d?.relations ?? []).every((r) => byId.get(r.source)?.passages.join(' ').replace(/\s+/g, ' ').includes(r.quote));
  const follow = d?.status === 'complete' ? await ask(c.follow, 20 * 60_000) : null;
  const r = {
    id: c.id, q: c.q, replyMs: start.ms, reply: start.reply.slice(0, 400), status: d?.status ?? 'none', firstFindingsS: firstSay ? Math.round((firstSay.t - t0) / 1000) : null, completeS: d?.timings?.completeMs ? Math.round(d.timings.completeMs / 1000) : null,
    sources: d?.sources.length ?? 0, candidates: d?.candidates.length ?? 0, hosts: [...new Set((d?.sources ?? []).map((s) => s.host))], evidence: Object.fromEntries((d?.sources ?? []).map((s) => [s.host, `${s.evidence}${s.canon ? ` / ${s.canon}` : ''}`])),
    allHaveProvenance: (d?.sources ?? []).every((s) => s.url && s.title && s.retrieved && s.passages.length), entities: d?.entities?.length ?? 0, topEntities: (d?.entities ?? []).slice(0, 15).map((e) => `${e.name}${e.type ? ` (${e.type})` : ''}`),
    claims: d?.claims?.length ?? 0, statuses: (d?.claims ?? []).reduce((a, x) => ({ ...a, [x.status]: (a[x.status] ?? 0) + 1 }), {}), contradictions: (d?.contradictions ?? []).slice(0, 5).map((x) => x.versions.map((v) => `${v.when}: ${v.text.slice(0, 100)} [${v.sources}]`)),
    relations: (d?.relations ?? []).length, relationSamples: (d?.relations ?? []).slice(0, 6).map((x) => `${x.a} ${x.rel} ${x.b} [${x.source}]`), quotesAllReal: quotesReal, citationsAllRead: cited.every((s) => byId.has(s)),
    timeline: d?.timeline?.length ?? 0, report: !!(d?.report && fs.existsSync(d.report)), summary: d?.summary ?? null, errors: (d?.errors ?? []).slice(0, 8),
    followQ: c.follow, followMs: follow?.ms ?? null, followReply: follow?.reply.slice(0, 700) ?? null, followUsedDossier: logs().some((l) => / dossier_ask /.test(l) || (/ tool /.test(l) && /"name":"dossier"/.test(l))), followOk: !!follow && c.want.test(follow.reply),
    universe: d?.universe ?? null, universeOk: (d?.universe ?? null) === c.universe,
  };
  results.push(r);
  console.log(`===== DOSSIER ${c.id}: ${r.status}, ${r.sources} sources read of ${r.candidates} candidates; first findings ${r.firstFindingsS} s; complete ${r.completeS} s`);
  console.log(JSON.stringify(r, null, 1));
}
fs.writeFileSync(OUT, JSON.stringify(results, null, 1));
child.kill();
// The job fails when a dossier didn't complete, or any item lacks its source, a quote isn't in its source, or a citation
// names a source that wasn't read.
const bad = results.filter((r) => r.status !== 'complete' || !r.allHaveProvenance || !r.quotesAllReal || !r.citationsAllRead);
console.log(bad.length ? `DOSSIERS: FAILED (${bad.map((r) => r.id).join(', ')})` : 'DOSSIERS: PASSED');
process.exit(bad.length ? 1 : 0);
