// CLU Project Evolve, round 5: self-improvement (docs/evolve/ARCHITECTURE.md).
//
// 1. Analysis: CLU's own records (no new telemetry): the tool record's runs and failures, and the sidecar log's
//    request_stages (time to first words), prompt_parts (prompt size), stalled and provider_gave_up, fact_check
//    (failed searches), feedback "wrong" (the user's corrections), tool_stop (the tool guard). Each weakness found is a
//    finding with its evidence, recorded once as an observed attempt (source "analysis:<id>"). No model is needed.
// 2. Core patch proposals (level 4, and only with a source checkout set by the owner, settings evolve.sourceDir):
//    an isolated git worktree outside the user's files; the model writes a unified diff; a diff touching the protected
//    core (evolve-gap.mjs PROTECTED) or anything outside the sidecar's sources is refused; the relevant tests run on the
//    worktree before and after the patch behind a boundary (its own network and mount namespace: no network, the home
//    folder hidden, dependencies read-only); a patch that breaks a test passing before, or doesn't parse, is refused;
//    otherwise it is a proposal (the diff and a before/after report) for the owner.
// 3. Applying (the owner only): the patch is committed on a new branch in the checkout (clu-evolve/<attempt>), never
//    on the branch the owner is on, never into the running app; rolling back deletes that branch. Building and
//    installing from it stays the owner's step, through the normal build and its tests.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PROTECTED } from './evolve-gap.mjs';

const pct = (v, p) => { const a = v.filter(Number.isFinite).sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.round((p / 100) * (a.length - 1)))] : null; };

/** The sidecar log's lines (text: "<iso> <kind> <json>") → [{ at, kind, data }]. */
export function parseLog(text) {
  const out = [];
  for (const l of String(text ?? '').split('\n')) { const m = /^(\S+) (\S+) (.*)$/.exec(l); if (!m) continue; let data = null; try { data = JSON.parse(m[3]); } catch { continue; } out.push({ at: Date.parse(m[1]) || 0, kind: m[2], data }); }
  return out;
}

/** Weaknesses in CLU's own records → findings [{ id, kind, title, evidence, severity, files }], strongest first. */
export function analyse({ toolStats = {}, log = [] } = {}) {
  const f = [];
  const add = (id, kind, title, evidence, severity, files = []) => f.push({ id, kind, title, evidence, severity, files });
  for (const [name, s] of Object.entries(toolStats)) {
    if (name.startsWith('__') || !s || typeof s !== 'object') continue;
    if ((s.runs ?? 0) >= 5 && (s.failed ?? 0) / s.runs >= 0.3) add(`tool-failures:${name}`, 'skill-improvement', `The ${name} tool fails often`, `${s.failed} of ${s.runs} runs failed (last: ${String(s.lastText ?? '').slice(0, 120) || 'no detail'})`, s.failed / s.runs, ['tools.mjs']);
  }
  const by = (k) => log.filter((e) => e.kind === k).map((e) => e.data ?? {});
  const stages = by('request_stages');
  const conv = stages.filter((s) => s.mode === 'conversation' && Number.isFinite(s.firstText)).map((s) => s.firstText);
  if (conv.length >= 5 && pct(conv, 95) > 20_000) add('latency:first-words', 'core', 'Ordinary replies are slow to start', `first words: median ${Math.round(pct(conv, 50) / 1000)} s, p95 ${Math.round(pct(conv, 95) / 1000)} s over ${conv.length} conversation requests`, Math.min(1, pct(conv, 95) / 60_000), ['convo.mjs', 'sidekick.mjs']);
  const parts = by('prompt_parts').filter((p) => p.mode === 'thinking' && Number.isFinite(p.estTokens));
  const big = parts.filter((p) => p.estTokens > 8000);
  if (parts.length >= 5 && big.length / parts.length >= 0.5) add('prompt:size', 'core', 'Tool requests carry very large prompts', `${big.length} of ${parts.length} tool requests over 8,000 estimated tokens (median ${pct(parts.map((p) => p.estTokens), 50)}; tools ~${pct(parts.map((p) => Math.round(p.tools / 3.6)), 50)} of them)`, Math.min(1, big.length / parts.length), ['tooldefer.mjs', 'sidekick.mjs']);
  const stalls = by('stalled').length + by('provider_gave_up').length;
  if (stalls >= 3) add('provider:stalls', 'core', 'The model often stalls or fails', `${by('stalled').length} stalls and ${by('provider_gave_up').length} provider give-ups`, Math.min(1, stalls / 10), ['budget.mjs', 'sidekick.mjs']);
  const checks = by('fact_check');
  const failedChecks = checks.filter((c) => c.failed);
  if (checks.length >= 5 && failedChecks.length / checks.length >= 0.3) add('research:search-failures', 'core', 'Web lookups often find nothing usable', `${failedChecks.length} of ${checks.length} lookups failed (${[...new Set(failedChecks.map((c) => c.failed))].slice(0, 3).join('; ')})`, failedChecks.length / checks.length, ['research.mjs', 'factcheck.mjs']);
  const wrong = by('feedback').filter((x) => x.kind === 'wrong' && !x.skipped);
  if (wrong.length >= 3) add('quality:corrections', 'skill-improvement', 'Answers are often marked wrong', `${wrong.length} "Wrong" corrections`, Math.min(1, wrong.length / 10), []);
  const stops = by('tool_stop');
  if (stops.length >= 3) add('tools:guard-stops', 'core', 'Requests keep ending on failed tool calls', `${stops.length} requests stopped by the tool guard (${[...new Set(stops.map((s) => s.reason))].slice(0, 2).join('; ')})`, Math.min(1, stops.length / 10), ['toolguard.mjs', 'tools.mjs']);
  return f.sort((a, b) => b.severity - a.severity);
}

/** Records findings not already open as observed attempts. → the attempts opened. */
export function recordFindings(findings, evolution) {
  const open = new Set(evolution.list().filter((a) => !['rejected', 'failed', 'cancelled', 'rolled-back', 'applied'].includes(a.status)).map((a) => a.source));
  const out = [];
  for (const x of findings) {
    const source = `analysis:${x.id}`.slice(0, 40);
    if (open.has(source) || evolution.paused()) continue;
    out.push(evolution.open({ kind: x.kind, goal: x.title, why: x.evidence, gap: x.evidence, source }));
  }
  return out;
}

// ---- core patches ----
const git = (cwd, args, opts = {}) => spawnSync('git', args, { cwd, encoding: 'utf8', timeout: 120_000, env: { PATH: process.env.PATH, HOME: process.env.HOME, GIT_TERMINAL_PROMPT: '0' }, ...opts });

/** The files a unified diff touches (a/… b/… paths), and everything wrong with them. */
export function diffFiles(diff) {
  const files = new Set();
  for (const m of String(diff ?? '').matchAll(/^(?:---|\+\+\+) (?:a|b)\/(\S+)/gm)) if (m[1] !== '/dev/null') files.add(m[1]);
  for (const m of String(diff ?? '').matchAll(/^diff --git a\/(\S+) b\/(\S+)/gm)) { files.add(m[1]); files.add(m[2]); }
  return [...files];
}
// The part of a diff about one file (its hunks).
const sectionOf = (diff, f) => {
  const parts = String(diff).split(/^(?=diff --git )/m);
  const mine = parts.find((p) => p.startsWith(`diff --git a/${f} `)) ?? (parts.length === 1 ? parts[0] : '');
  return mine.split('\n').filter((l) => !/^(---|\+\+\+) /.test(l)).join('\n');
};
export function checkDiff(diff, { root = 'CLU-2/showcase/tauri/sidecar/' } = {}) {
  const files = diffFiles(diff), out = [];
  if (!files.length) return ['The answer has no patch (a unified diff with a/ and b/ paths).'];
  for (const f of files) {
    if (!f.startsWith(root) || /\.\.|^\//.test(f)) out.push(`${f} is outside CLU's sidecar sources.`);
    else if (!/\.(mjs|js|json|md)$/.test(f)) out.push(`${f} isn't a source file.`);
    if (PROTECTED.some((re) => re.test(f))) out.push(`${f} is part of the protected core: no patch may change it.`);
    if (/(^|\/)test\//.test(f) && sectionOf(diff, f).split('\n').some((l) => /^-(?!-- )/.test(l))) out.push(`${f}: a patch may add tests but not remove or change existing test lines.`);
  }
  return [...new Set(out)];
}

/** Whether core-patch tests can run behind a boundary here: Linux, with user, network and mount namespaces. */
export function coreBoundary() {
  if (process.platform !== 'linux') return { ok: false, reason: `testing changes to CLU needs a Linux mount and network namespace; none on ${process.platform}` };
  const r = spawnSync('unshare', ['-rnm', 'sh', '-c', 'mount -t tmpfs tmpfs /mnt && echo ok'], { encoding: 'utf8', timeout: 10_000 });
  return r.status === 0 && /ok/.test(r.stdout) ? { ok: true } : { ok: false, reason: `a mount namespace isn't available here (${String(r.stderr || r.error?.code || r.status).trim().slice(0, 120)})` };
}

/**
 * Runs `tests` (paths relative to the sidecar) on a working copy behind the boundary: no network, the home folder and
 * /root hidden, the dependencies read-only, an empty environment, CPU and time limits. → [{ test, ok, ms, tail }].
 */
export function runTestsIsolated({ wt, sidecarRel, tests, nodeModules, msEach = 180_000 }) {
  const side = path.join(wt, sidecarRel), out = [];
  fs.mkdirSync(path.join(side, 'node_modules'), { recursive: true });
  for (const t of tests) {
    const t0 = Date.now();
    const script = `mount --bind -o ro "$NM" "$SIDE/node_modules" && mount -t tmpfs tmpfs /home && mount -t tmpfs tmpfs /root 2>/dev/null; cd "$SIDE" && exec env -i PATH=/usr/bin:/bin HOME=/home/nobody prlimit --cpu=${Math.ceil(msEach / 1000)} "$NODE" "$TEST"`;
    const r = spawnSync('unshare', ['-rnm', 'sh', '-c', script], { encoding: 'utf8', timeout: msEach, env: { NM: nodeModules, SIDE: side, NODE: process.execPath, TEST: t, PATH: '/usr/bin:/bin' }, maxBuffer: 16 << 20 });
    out.push({ test: t, ok: r.status === 0, ms: Date.now() - t0, tail: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim().split('\n').slice(-4).join(' | ').slice(0, 400) });
  }
  return out;
}

/** The tests worth running for a change: those that import a changed module, and a fixed few. */
export function relevantTests({ wt, sidecarRel, files, always = ['test/safety.test.mjs'] }) {
  const tdir = path.join(wt, sidecarRel, 'test');
  const changed = files.map((f) => path.basename(f)).filter((f) => f.endsWith('.mjs'));
  const hits = fs.readdirSync(tdir).filter((f) => f.endsWith('.test.mjs')).filter((f) => { const src = fs.readFileSync(path.join(tdir, f), 'utf8'); return changed.some((c) => src.includes(`../${c}`)); });
  return [...new Set([...hits.map((f) => `test/${f}`), ...always.filter((f) => fs.existsSync(path.join(wt, sidecarRel, f)))])].slice(0, 12);
}

/**
 * Prepares a core patch for a planned core attempt: { outcome: 'proposed' | 'failed' | 'no-boundary' | 'no-source' | 'cancelled', attempt, report, problems }.
 * sourceDir: the owner's git checkout (the repository); workRoot: where worktrees go (outside the home folder: /tmp);
 * model({ system, text }) → text; nodeModules: the sidecar's installed dependencies; proposalsDir: Data/evolution/proposals.
 */
export async function proposePatch({ evolution, attemptId, sourceDir, workRoot, proposalsDir, nodeModules, model, sidecarRel = 'CLU-2/showcase/tauri/sidecar', by = 'clu', signal = null, repairs = 1 }) {
  const a = evolution.get(attemptId);
  if (!a || a.kind !== 'core' || a.status !== 'planned') throw new Error(`Attempt ${attemptId} isn't a planned core change.`);
  if (evolution.level() < 4) throw new Error('A change to CLU itself needs autonomy level 4.');
  if (!sourceDir || !fs.existsSync(sourceDir) || String(git(sourceDir, ['rev-parse', '--is-inside-work-tree']).stdout ?? '').trim() !== 'true') return { outcome: 'no-source', attempt: a, problems: ['No source checkout is set (settings evolve.sourceDir), so there is nothing to change safely.'] };
  const bnd = coreBoundary();
  if (!bnd.ok) return { outcome: 'no-boundary', attempt: a, problems: [bnd.reason] };
  const files = (a.plan?.files ?? []).filter((f) => !PROTECTED.some((re) => re.test(f)));
  if (!files.length) throw new Error('The plan names no changeable files.');
  const base = git(sourceDir, ['rev-parse', 'HEAD']).stdout.trim();
  const wt = path.join(workRoot, `clu-core-${attemptId}-${crypto.randomBytes(3).toString('hex')}`);
  const t0 = Date.now();
  evolution.move(attemptId, 'generating', { by });
  const cleanup = () => { git(sourceDir, ['worktree', 'remove', '--force', wt]); fs.rmSync(wt, { recursive: true, force: true }); git(sourceDir, ['worktree', 'prune']); };
  try {
    if (git(sourceDir, ['worktree', 'add', '--detach', wt, base]).status !== 0) throw new Error("couldn't make an isolated working copy");
    const rel = (f) => path.join(sidecarRel, path.basename(f));
    const sources = files.map((f) => { const p = path.join(wt, rel(f)); return fs.existsSync(p) ? `--- ${rel(f)} ---\n${fs.readFileSync(p, 'utf8').slice(0, 12_000)}` : `--- ${rel(f)} --- (doesn't exist)`; }).join('\n\n');
    const tests0 = relevantTests({ wt, sidecarRel, files: files.map(rel) });
    const baseline = runTestsIsolated({ wt, sidecarRel, tests: tests0, nodeModules });
    evolution.test(attemptId, { name: 'baseline tests', ok: baseline.every((r) => r.ok), detail: `${baseline.filter((r) => r.ok).length}/${baseline.length} passed before any change` });
    const system = `You improve one part of an assistant's own source code (Node.js ES modules). Answer with one unified diff only (git format: diff --git a/PATH b/PATH, ---/+++ a/ and b/ paths from the repository root, @@ hunks with correct line numbers and 3 lines of context). Change only these files: ${files.map(rel).join(', ')}. Keep every existing behaviour and test passing; you may add tests in ${sidecarRel}/test/. No new dependencies.`;
    let text = `Problem: ${a.goal}\nEvidence: ${a.why}\nWhat to change: ${a.plan?.solution ?? '(your judgement, within the files)'}\n\nThe current files:\n${sources}`;
    let problems = [], report = null;
    for (let round = 0; round <= repairs; round++) {
      if (signal?.aborted) throw Object.assign(new Error('cancelled'), { cancelled: true });
      const answer = await model({ system, text });
      const diff = (/```(?:diff|patch)?\s*\n([\s\S]*?)```/.exec(answer)?.[1] ?? answer).trim() + '\n';
      evolution.move(attemptId, 'testing', { by });
      git(wt, ['checkout', '--', '.']); git(wt, ['clean', '-fdq', '--', sidecarRel + '/test']);
      problems = checkDiff(diff, { root: `${sidecarRel}/` });
      if (!problems.length) { const chk = git(wt, ['apply', '--check', '-'], { input: diff }); if (chk.status !== 0) problems = [`The patch doesn't apply: ${chk.stderr.trim().slice(0, 200)}`]; }
      if (!problems.length) { git(wt, ['apply', '-'], { input: diff }); for (const f of diffFiles(diff).filter((x) => x.endsWith('.mjs'))) { const c = spawnSync(process.execPath, ['--check', path.join(wt, f)], { encoding: 'utf8', env: {} }); if (c.status !== 0) problems.push(`${f} doesn't parse after the patch.`); } }
      let patched = [];
      if (!problems.length) {
        const tests = [...new Set([...tests0, ...relevantTests({ wt, sidecarRel, files: diffFiles(diff) })])];
        patched = runTestsIsolated({ wt, sidecarRel, tests, nodeModules });
        const was = new Map(baseline.map((r) => [r.test, r.ok]));
        for (const r of patched) if (!r.ok && was.get(r.test) !== false) problems.push(`${r.test} fails after the patch: ${r.tail}`);
      }
      evolution.test(attemptId, { name: `patch ${round + 1}`, ok: !problems.length, detail: problems.slice(0, 2).join(' ') || `${patched.filter((r) => r.ok).length}/${patched.length} tests pass` });
      report = { base, files: diffFiles(diff), baseline, patched, problems, diff };
      if (!problems.length) {
        const pdir = path.join(proposalsDir, attemptId); fs.mkdirSync(pdir, { recursive: true });
        fs.writeFileSync(path.join(pdir, 'patch.diff'), diff);
        fs.writeFileSync(path.join(pdir, 'report.json'), JSON.stringify({ ...report, diff: undefined, ms: Date.now() - t0 }, null, 2));
        evolution.move(attemptId, 'verified', { by, generated: { dir: pdir, base, files: report.files } });
        const p = evolution.move(attemptId, 'proposed', { by, ms: Date.now() - t0 });
        return { outcome: 'proposed', attempt: p, report };
      }
      if (round < repairs) { evolution.move(attemptId, 'repairing', { by, note: problems[0].slice(0, 200) }); text += `\n\nYour last patch was refused:\n- ${problems.slice(0, 6).join('\n- ')}\nAnswer with a corrected diff.`; }
    }
    return { outcome: 'failed', attempt: evolution.move(attemptId, 'failed', { by, note: problems[0]?.slice(0, 300), ms: Date.now() - t0 }), report, problems };
  } catch (e) {
    const cancelled = !!e?.cancelled;
    try { evolution.move(attemptId, cancelled ? 'cancelled' : 'failed', { by, note: String(e.message).slice(0, 300) }); } catch {}
    return { outcome: cancelled ? 'cancelled' : 'failed', attempt: evolution.get(attemptId), problems: [String(e.message)] };
  } finally { cleanup(); }
}

/** The owner: commit a proposed patch on a new branch of the checkout (never the current one). → the branch. */
export function applyProposal({ evolution, attemptId, sourceDir, workRoot, by }) {
  if (by !== 'owner') throw new Error('Only you can apply a change to CLU.');
  const a = evolution.get(attemptId);
  if (!a || a.status !== 'proposed') throw new Error('Only a proposed change can be applied.');
  const diff = fs.readFileSync(path.join(a.generated.dir, 'patch.diff'), 'utf8');
  const branch = `clu-evolve/${attemptId}`, wt = path.join(workRoot, `clu-apply-${attemptId}`);
  try {
    if (git(sourceDir, ['worktree', 'add', '-b', branch, wt, a.generated.base]).status !== 0) throw new Error(`couldn't create the branch ${branch}`);
    const ap = git(wt, ['apply', '-'], { input: diff }); if (ap.status !== 0) throw new Error(`the patch no longer applies: ${ap.stderr.trim().slice(0, 160)}`);
    git(wt, ['add', '-A']);
    const c = git(wt, ['-c', 'user.name=CLU', '-c', 'user.email=clu@localhost', 'commit', '-q', '-m', `CLU proposal ${attemptId}: ${a.goal}`.slice(0, 200)]);
    if (c.status !== 0) throw new Error(`couldn't commit: ${c.stderr.trim().slice(0, 160)}`);
  } catch (e) { git(sourceDir, ['worktree', 'remove', '--force', wt]); git(sourceDir, ['branch', '-D', branch]); throw e; }
  finally { git(sourceDir, ['worktree', 'remove', '--force', wt]); git(sourceDir, ['worktree', 'prune']); }
  evolution.move(attemptId, 'applied', { by, deployment: { branch, base: a.generated.base } });
  return branch;
}
/** The owner: undo an applied proposal (its branch deleted). */
export function revertProposal({ evolution, attemptId, sourceDir, by }) {
  if (by !== 'owner') throw new Error('Only you can roll back a change to CLU.');
  const a = evolution.get(attemptId);
  if (!a || a.status !== 'applied') throw new Error('Only an applied change can be rolled back.');
  git(sourceDir, ['branch', '-D', a.deployment.branch]);
  evolution.move(attemptId, 'rolled-back', { by, note: `branch ${a.deployment.branch} deleted` });
  return true;
}
