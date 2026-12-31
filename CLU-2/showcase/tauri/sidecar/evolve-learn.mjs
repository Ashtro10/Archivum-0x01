// CLU Project Evolve, round 6: learning from experience and evaluating performance (docs/evolve/ARCHITECTURE.md).
// Deterministic, from Project Evolve's own records (attempts, their tests and history; the registry's runs): no model
// call, no new store beyond what the history and registry already hold.
// - Lessons: why generated work failed (the filters' and tests' own words, grouped), and what a repair fixed. The few
//   strongest go into later plan and code prompts as a short note (at most ~500 characters), so the same mistake is
//   less likely; never the whole history.
// - Skill evaluation: each evolved skill's recent success rate and time; healthy, degraded or failing; a new version
//   doing clearly worse than the one before is a regression, with rollback recommended (the owner decides).
// - Engine metrics: how evolution itself performs: plans, builds, verification rate, repairs, time to a verified
//   skill, activations, rollbacks.

const pct = (v, p) => { const a = v.filter(Number.isFinite).sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.round((p / 100) * (a.length - 1)))] : null; };

// Failure patterns (the forge's and the patch checker's own messages) → a lesson for next time.
const PATTERNS = [
  [/imports a module|imports a module dynamically|require\(|Node module/i, 'imports', 'Write skills without imports or require: the network only through clu.fetch, nothing else from Node.'],
  [/which the plan doesn't allow|isn't one of this skill's allowed hosts/i, 'hosts', 'Fetch only the exact hosts the plan declares.'],
  [/No passing failure case/i, 'failure-case', 'Always include a failure-case test (the service down or bad data) that expects an error, not a value.'],
  [/Only \d+ test cases?/i, 'too-few-tests', 'Write at least as many test cases as the plan lists, and never fewer than three.'],
  [/doesn't parse/i, 'syntax', 'Check the code parses: a complete default export, balanced brackets, no stray text inside the code block.'],
  [/uses (?:process|eval|Function|the global object)|global fetch|prototypes/i, 'forbidden', 'Avoid process, eval, Function, globalThis and the global fetch: they are refused before anything runs.'],
  [/timed out|didn't run|killed|limit/i, 'limits', 'Keep each call short: no long loops or waits; the sandbox stops a call after a few seconds.'],
  [/Test "[^"]+" failed/i, 'wrong-result', 'Make the skill fail with a clear error on bad or missing data instead of returning a guessed value.'],
  [/no code|no patch|has no default export/i, 'no-code', 'Answer with exactly the requested code blocks (or the diff), nothing else.'],
  [/protected core/i, 'protected', 'Never plan or patch the protected core (safety, the evolution engine, identity, credentials, backups).'],
  [/fails after the patch/i, 'breaks-tests', 'Keep every existing test passing: change as little as possible.'],
];

/** Lessons from the attempts' failed tests and their repairs: [{ id, lesson, count, attempts, fixedBy }], strongest first. */
export function lessons(attempts = []) {
  const m = new Map();
  for (const a of attempts) {
    const fails = (a.tests ?? []).filter((t) => !t.ok);
    const seen = new Set();
    for (const t of fails) {
      const text = `${t.name} ${t.detail ?? ''}`;
      for (const [re, id, lesson] of PATTERNS) {
        if (!re.test(text)) continue;
        const e = m.get(id) ?? { id, lesson, count: 0, attempts: [], fixedBy: 0 };
        e.count++;
        if (!seen.has(id)) { seen.add(id); e.attempts.push(a.id); if ((a.tests ?? []).some((x) => x.ok && x.at > t.at && /sandboxed tests|patch \d/.test(x.name))) e.fixedBy++; }
        m.set(id, e);
        break; // the first matching pattern only: one lesson per failure
      }
    }
  }
  return [...m.values()].map((e) => ({ ...e, attempts: e.attempts.slice(-5) })).sort((x, y) => y.attempts.length - x.attempts.length || y.count - x.count);
}

/** The short note for prompts: the k strongest lessons seen in at least `min` attempts, ≤ max characters. */
export function lessonNote(ls, { k = 4, min = 1, max = 500 } = {}) {
  const lines = [];
  for (const l of ls.filter((x) => x.attempts.length >= min).slice(0, k)) {
    const line = `- ${l.lesson} (seen in ${l.attempts.length} earlier attempt${l.attempts.length === 1 ? '' : 's'})`;
    if (lines.join('\n').length + line.length + 1 > max) break;
    lines.push(line);
  }
  return lines.length ? `Lessons from your earlier attempts:\n${lines.join('\n')}` : '';
}

/** Each evolved skill's recent performance (registry entries with recent runs). → [{ name, version, runs, rate, p50, verdict, regression }]. */
export function evaluateSkills(skills = [], { minRuns = 5, window = 30 } = {}) {
  return skills.map((s) => {
    const recent = (s.recent ?? []).slice(-200);
    const of = (v) => recent.filter((r) => r.v === v).slice(-window);
    const cur = of(s.active);
    const rate = cur.length ? cur.filter((r) => r.ok).length / cur.length : null;
    const p50 = pct(cur.filter((r) => r.ok).map((r) => r.ms), 50);
    const verdict = cur.length < minRuns ? 'not enough runs' : rate >= 0.9 ? 'healthy' : rate >= 0.6 ? 'degraded' : 'failing';
    // Regression: the version before this one, measured, did clearly better.
    const versions = s.versions ?? [];
    const prevV = versions[versions.indexOf(s.active) - 1];
    const prev = prevV ? of(prevV) : [];
    let regression = null;
    if (prevV && cur.length >= minRuns && prev.length >= minRuns) {
      const prevRate = prev.filter((r) => r.ok).length / prev.length;
      if (prevRate - rate >= 0.3) regression = { from: prevV, to: s.active, before: prevRate, after: rate };
    }
    return { name: s.name, version: s.active, enabled: s.enabled, runs: cur.length, rate, p50, verdict, regression };
  });
}

/** How evolution itself performs, from the attempts. */
export function engineMetrics(attempts = []) {
  const reached = (a, st) => a.status === st || (a.history ?? []).some((h) => h.to === st);
  const built = attempts.filter((a) => reached(a, 'generating'));
  const verified = built.filter((a) => reached(a, 'verified'));
  const toVerified = verified.map((a) => { const h = (a.history ?? []).find((x) => x.to === 'verified'); return h ? h.at - a.createdAt : null; });
  const by = {};
  for (const a of attempts) by[a.status] = (by[a.status] ?? 0) + 1;
  return {
    attempts: attempts.length, byStatus: by,
    planned: attempts.filter((a) => reached(a, 'planned')).length,
    built: built.length, verified: verified.length,
    verifiedRate: built.length ? verified.length / built.length : null,
    repairsMedian: pct(built.map((a) => a.repairs ?? 0), 50),
    firstTryRate: built.length ? built.filter((a) => reached(a, 'verified') && !(a.repairs > 0)).length / built.length : null,
    timeToVerifiedMedianMs: pct(toVerified, 50),
    activated: attempts.filter((a) => reached(a, 'activated')).length,
    proposed: attempts.filter((a) => reached(a, 'proposed')).length,
    rolledBack: attempts.filter((a) => reached(a, 'rolled-back')).length,
    weaknessesFound: attempts.filter((a) => String(a.source ?? '').startsWith('analysis:')).length,
  };
}

/** Skills doing badly become observed improvement attempts, once while open (source "eval:<name>"). */
export function recordEvaluations(evals, evolution) {
  const open = new Set(evolution.list().filter((a) => !['rejected', 'failed', 'cancelled', 'rolled-back', 'applied'].includes(a.status)).map((a) => a.source));
  const out = [];
  for (const e of evals) {
    if (!['degraded', 'failing'].includes(e.verdict) && !e.regression) continue;
    const source = `eval:${e.name}`.slice(0, 40);
    if (open.has(source) || evolution.paused()) continue;
    const why = e.regression ? `${e.regression.to} succeeds ${Math.round(e.regression.after * 100)}% of the time, ${e.regression.from} did ${Math.round(e.regression.before * 100)}%` : `${e.version} succeeded in ${Math.round(e.rate * 100)}% of its last ${e.runs} runs`;
    out.push(evolution.open({ kind: 'skill-improvement', goal: `Improve the ${e.name} ability`, why, gap: why, source }));
  }
  return out;
}

/** The plain report CLU says when asked how its evolution is going. */
export function report({ metrics, evals = [], ls = [] }) {
  const pc = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`);
  const out = [];
  if (!metrics.attempts) return "I haven't tried to develop anything yet, so there's nothing to learn from.";
  out.push(`I've worked on ${metrics.attempts} improvement${metrics.attempts === 1 ? '' : 's'}: ${metrics.planned} planned, ${metrics.built} built, ${metrics.verified} passed their tests (${pc(metrics.verifiedRate)}; first try ${pc(metrics.firstTryRate)}), ${metrics.activated} switched on, ${metrics.rolledBack} rolled back.`);
  if (metrics.timeToVerifiedMedianMs != null) out.push(`A tested ability took about ${Math.max(1, Math.round(metrics.timeToVerifiedMedianMs / 1000))} s from request to passing its tests (median).`);
  const measured = evals.filter((e) => e.runs > 0);
  if (measured.length) out.push(`My abilities: ${measured.map((e) => `${e.name} ${e.version} ${e.verdict}${e.rate != null ? ` (${pc(e.rate)} of ${e.runs} runs)` : ''}${e.regression ? `, worse than ${e.regression.from}: rolling back is recommended` : ''}`).join('; ')}.`);
  if (ls.length) out.push(`What I've learned: ${ls.slice(0, 3).map((l) => l.lesson.replace(/\.$/, '')).join('; ')}.`);
  return out.join('\n');
}
