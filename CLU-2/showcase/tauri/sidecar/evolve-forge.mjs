// CLU Project Evolve, round 3: the skill forge, the verification and repair loop, and the dependency gate.
//
// From a planned attempt (evolve-gap.mjs) the configured model writes two files: skill.mjs (the ability: one default
// async function (params, clu), with clu.fetch for the network and clu.log) and tests.mjs (test cases with mocked
// services and a check on each result, the plan's failure case among them). Then, in order:
//   1. static filters: each file parses (node --check, which never runs it); no imports, require, process, eval,
//      Function, WebAssembly, global fetch or prototype tricks; a default export; every URL's host is one the plan
//      declared. These are filters, not the boundary;
//   2. the tests run behind the boundary (evolve-sandbox.mjs), against mocks only (no network);
//   3. a candidate passes only if every case passes, there are at least as many cases as the plan's tests, and a
//      failure case is among them and passes: "it ran" is never enough;
//   4. a failure goes back to the model with the actual errors, within a repair budget.
// Each version is kept in Data/evolution/candidates/<attempt>/v<n>/ (no tool or agent can write there), failed ones
// included, for diagnosis. A verified candidate is not activated here (round 4).
// Dependencies: a skill may use none in this version (Node's built-ins and clu.fetch cover web APIs). A plan that
// needs one stops at the gate, recorded as needing the owner's approval; nothing is ever installed automatically.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { HARNESS, boundary, runSandboxed } from './evolve-sandbox.mjs';

const FORBIDDEN = [
  [/^\s*import\s/m, 'imports a module (a skill may import nothing)'], [/\bimport\s*\(/, 'imports a module dynamically'], [/\brequire\s*\(/, 'uses require'],
  [/\bprocess\s*[.[]/, 'uses process'], [/\beval\s*\(/, 'uses eval'], [/\bnew\s+Function\b|\bFunction\s*\(/, 'builds code from text (Function)'],
  [/\bWebAssembly\b/, 'uses WebAssembly'], [/(^|[^.\w])fetch\s*\(/, 'uses the global fetch (use clu.fetch)'], [/__proto__|\bconstructor\s*\.\s*constructor\b|\bconstructor\s*\[/, 'reaches through prototypes'],
  [/\bglobalThis\b|\bglobal\s*\[|\bself\s*\[/, 'reaches the global object'], [/\bchild_process\b|\bworker_threads\b|['"`]node:/, 'names a Node module'],
];
/** Everything wrong with a generated file before it runs: [] when it may be tested. hosts: the plan's network hosts. */
export function staticCheck(code, { hosts = [], file = 'skill.mjs', tmpDir } = {}) {
  const out = [], src = String(code ?? '');
  if (!src.trim()) return [`${file} is empty.`];
  if (src.length > 40_000) out.push(`${file} is too long (${src.length} characters).`);
  for (const [re, why] of FORBIDDEN) if (re.test(src)) out.push(`${file} ${why}.`);
  if (!/export\s+default\b/.test(src)) out.push(`${file} has no default export.`);
  for (const m of src.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) {
    const h = m[1].toLowerCase();
    if (!hosts.includes(h)) out.push(`${file} uses ${h}, which the plan doesn't allow (allowed: ${hosts.join(', ') || 'no network'}).`);
  }
  if (tmpDir) { // parse only: node --check never runs the file
    fs.mkdirSync(tmpDir, { recursive: true });
    const f = path.join(tmpDir, `check-${file}`);
    fs.writeFileSync(f, src);
    const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8', timeout: 10_000, env: {} });
    if (r.status !== 0) out.push(`${file} doesn't parse: ${String(r.stderr || '').split('\n').filter((l) => /Error/.test(l)).slice(0, 1).join(' ').slice(0, 200) || 'syntax error'}`);
    fs.rmSync(f, { force: true });
  }
  return [...new Set(out)];
}

/** The two files from the model's answer: fenced blocks labelled skill.mjs and tests.mjs (or JSON {skill, tests}). */
export function parseFiles(text) {
  // CLU: a real Qwen3 4B labels each file with a block holding only its name, then writes the code in the next block:
  // the name-only block is a label, not an empty file.
  let s = String(text ?? '').replace(/```(?:js|javascript|mjs)?[ \t]*\n[ \t]*(?:\/\/\s*)?((?:skill|tests)\.mjs)[ \t]*\n```\s*\n(?=```)/gi, '$1\n');
  const block = (name) => new RegExp('```(?:js|javascript|mjs)?\\s*(?://\\s*)?' + name.replace('.', '\\.') + '\\s*\\n([\\s\\S]*?)```', 'i').exec(s)?.[1]
    ?? new RegExp(name.replace('.', '\\.') + '[^\\n]*\\n```(?:js|javascript|mjs)?\\s*\\n([\\s\\S]*?)```', 'i').exec(s)?.[1];
  let skill = block('skill.mjs'), tests = block('tests.mjs');
  if (!skill || !tests) { try { const j = JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1)); skill ??= j.skill; tests ??= j.tests; } catch {} }
  // Unlabelled: the two code blocks told apart by what they are (a default async function; a default array of cases).
  if (!skill?.trim() || !tests?.trim()) {
    const blocks = [...s.matchAll(/```(?:js|javascript|mjs)?[ \t]*\n([\s\S]*?)```/gi)].map((m) => m[1]).filter((b) => b.trim().length > 20);
    skill = skill?.trim() ? skill : blocks.find((b) => /export\s+default\s+(?:async\s+)?function/.test(b));
    tests = tests?.trim() ? tests : blocks.find((b) => /export\s+default\s*\[/.test(b));
  }
  return { skill: skill?.trim() ?? '', tests: tests?.trim() ?? '' };
}

/** The model's prompt to write the skill and its tests from the plan. */
export function forgePrompt(plan, lessons = '') {
  const system = `You write one small, self-contained JavaScript ability for an assistant, and its tests. Answer with exactly two fenced code blocks, the first labelled skill.mjs, the second tests.mjs.
skill.mjs: \`export default async function (params, clu) { ... }\`. No imports, no require, no process, no eval, no global fetch: for the network use \`const r = await clu.fetch(url)\` (r.ok, r.status, await r.json(), await r.text()); clu.log(text) to log. Only these hosts: ${plan.permissions.network.join(', ') || '(none: no network)'}. Return a plain JSON-able object. When the service fails or gives bad data, throw an Error with a clear message: never return made-up values.
tests.mjs: \`export default [ { name, params, mock, failure, check({ value, error }) } ]\`. mock maps a URL prefix to { status, body } (body: an object or a string), or is 'down' for a network failure. check returns true when the result is right: for a normal case check value's fields and ranges; for a failure case (failure: true) check that error is set and value is undefined: skill.mjs must throw an Error for that input (with no network: a missing or wrong-typed parameter; input with a right answer is a normal case). One case per test in the plan, at least ${Math.max(3, plan.tests.length)}, a failure case among them. No imports.`;
  const text = `The ability: ${plan.name}\nObjective: ${plan.objective}\nHow: ${plan.solution}\nParameters: ${JSON.stringify(plan.parameters)}\nReturns: ${plan.output}\nTests from the plan:\n${plan.tests.map((t, i) => `${i + 1}. ${t.name}: ${t.expect}${t.input && Object.keys(t.input).length ? ` (input ${JSON.stringify(t.input)})` : ''}`).join('\n')}`;
  return { system: lessons ? `${system}\n\n${String(lessons).slice(0, 600)}` : system, text };
}

/** The parameters a skill takes, from its passing tests (normal cases first): name → description, with an example. */
export function paramsFrom(results, planned = {}) {
  const out = {};
  const ordered = [...(results ?? [])].filter((r) => r.passed).sort((a, b) => Number(!!a.failureCase) - Number(!!b.failureCase));
  for (const r of ordered) for (const [k, v] of Object.entries(r.params ?? {})) {
    if (k in out) continue;
    const said = typeof planned?.[k] === 'string' && !/^what it is$/i.test(planned[k].trim()) ? planned[k].trim() : '';
    const kind = v === null ? 'value' : typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'true or false' : v === 'a list' ? 'list' : v === 'object' ? 'object' : 'text';
    out[k] = `${said ? `${said}; ` : ''}${kind}${['number', 'text', 'true or false'].includes(kind) ? `, e.g. ${JSON.stringify(v)}` : ''}`.slice(0, 160);
  }
  return out;
}

/** Whether a test run shows the objective met: every case passed, enough cases, a passing failure case. → [] or reasons. */
// CLU: what to do about JavaScript's commonest errors, said plainly for the repair (a real Qwen3 4B kept a const it then
// changed through four versions while told the message and the line).
const HINTS = [
  [/Assignment to constant variable/i, 'a const can\'t be changed: declare it with let (let { x } = params), or copy it into a let variable first.'],
  [/(\w+) is not defined/i, 'something is used that was never declared or imported (there are no imports): declare it in skill.mjs.'],
  [/Cannot read propert(?:y|ies) of (?:undefined|null)/i, 'a value is undefined there: check params and each step\'s result before using a property of it.'],
  [/is not a function/i, 'something called as a function isn\'t one: check its name and what it is.'],
  [/is not iterable/i, 'a for…of or spread is over something that isn\'t a list: check it is an array first.'],
  [/Unexpected token|JSON/i, 'the text being parsed isn\'t JSON: check the response before calling r.json().'],
  [/took longer than \d+ ms/i, 'it never finished: a loop that doesn\'t end, or a promise never resolved.'],
];
const hintFor = (why) => HINTS.find(([re]) => re.test(String(why)))?.[1] ?? '';
export function judge(results, plan, skill = '') {
  if (!Array.isArray(results)) return ['The tests gave no results.'];
  const out = [];
  const failedCases = results.filter((r) => !r.passed);
  // CLU: the line an error came from, quoted (a real model repeated "Assignment to constant variable" four times when it
  // was told only the message).
  const lines = String(skill).split('\n');
  const quote = (why) => String(why).replace(/\[at skill\.mjs line (\d+)\]/, (m, n) => (lines[n - 1] != null ? `[at skill.mjs line ${n}: \`${lines[n - 1].trim().slice(0, 160)}\`]` : m));
  // CLU's own probe (no parameters, network down) passing shows the skill refuses bad input. Then a model-written
  // "failure" test whose input simply had an answer (it returned normally, no error) is the test's mistake, not the
  // skill's: it doesn't block it (a real Qwen3 4B kept choosing such inputs: "12345" for a vowel counter). Every other
  // failed test still does.
  const probeOk = results.some((r) => r.probe && r.passed);
  const own = results.filter((r) => !r.probe);
  for (const r of failedCases) {
    if (r.returnedNormally && probeOk) continue;
    const h = hintFor(r.why); out.push(`Test "${r.name}" failed: ${quote(r.why)}${h ? ` Fix: ${h}` : ''}`);
  }
  if (own.length < Math.max(3, plan.tests.length)) out.push(`Only ${own.length} test cases; the plan has ${plan.tests.length} (at least 3 needed).`);
  if (!results.some((r) => r.failureCase && r.passed)) out.push('No passing failure case (the service down or bad data must give a clear error, not a made-up result).');
  // At least one of the model's own normal cases must pass: the probe alone proves nothing about the ability.
  if (!own.some((r) => !r.failureCase && r.passed)) out.push('No normal test case passed.');
  return out;
}

/**
 * Builds and verifies a planned attempt: { outcome: 'verified' | 'failed' | 'needs-approval' | 'no-boundary' | 'cancelled', attempt, version, problems }.
 * model({ system, text }) → text; dir: Data/evolution/candidates; repairs: the repair budget.
 */
export async function forge({ evolution, attemptId, model, dir, repairs = 3, signal = null, by = 'clu', limits = { ms: 30_000, cpuS: 10, heapMB: 96 }, lessons = '' }) {
  let a = evolution.get(attemptId);
  if (!a || a.status !== 'planned' || !a.plan) throw new Error(`Attempt ${attemptId} isn't planned.`);
  const plan = a.plan;
  if (plan.dependencies?.length) {
    evolution.test(attemptId, { name: 'dependencies', ok: false, detail: `needs ${plan.dependencies.map((d) => d.name).join(', ')}: waiting for your approval; nothing installed` });
    return { outcome: 'needs-approval', attempt: evolution.get(attemptId), problems: [`It needs ${plan.dependencies.map((d) => d.name).join(', ')}, which only you can approve.`] };
  }
  const b = boundary();
  if (b.kind === 'none') { evolution.test(attemptId, { name: 'sandbox', ok: false, detail: b.reason }); return { outcome: 'no-boundary', attempt: evolution.get(attemptId), problems: [b.reason] }; }
  const t0 = Date.now();
  a = evolution.move(attemptId, 'generating', { by, model: a.model ?? null });
  let prompt = forgePrompt(plan, lessons), problems = [], version = 0;
  try {
    for (let round = 0; round <= repairs; round++) {
      if (signal?.aborted) throw Object.assign(new Error('cancelled'), { cancelled: true });
      if (evolution.paused()) throw Object.assign(new Error('paused'), { cancelled: true });
      version++;
      const vdir = path.join(dir, attemptId, `v${version}`);
      const answer = await model(prompt);
      const files = parseFiles(answer);
      fs.mkdirSync(vdir, { recursive: true }); fs.writeFileSync(path.join(vdir, 'answer.txt'), String(answer).slice(0, 200_000)); // CLU: the model's own answer, for a look later
      if (signal?.aborted || evolution.paused()) throw Object.assign(new Error(signal?.aborted ? 'cancelled' : 'paused'), { cancelled: true });
      fs.mkdirSync(vdir, { recursive: true });
      fs.writeFileSync(path.join(vdir, 'skill.mjs'), files.skill || '// (no skill.mjs in the answer)\n');
      fs.writeFileSync(path.join(vdir, 'tests.mjs'), files.tests || '// (no tests.mjs in the answer)\n');
      fs.writeFileSync(path.join(vdir, 'harness.mjs'), HARNESS);
      fs.writeFileSync(path.join(vdir, 'manifest.json'), JSON.stringify({ name: plan.name, version: `0.0.${version}`, description: plan.objective, parameters: plan.parameters, output: plan.output,
        entry: 'skill.mjs', permissions: { network: plan.permissions.network }, dependencies: [], createdAt: new Date().toISOString(), attempt: attemptId }, null, 2));
      evolution.move(attemptId, 'testing', { by });
      problems = [...staticCheck(files.skill, { hosts: plan.permissions.network, file: 'skill.mjs', tmpDir: path.join(vdir, 'data') }),
        ...staticCheck(files.tests, { hosts: plan.permissions.network.concat(['example.com']), file: 'tests.mjs', tmpDir: path.join(vdir, 'data') })];
      evolution.test(attemptId, { name: `v${version} static checks`, ok: !problems.length, detail: problems.slice(0, 4).join(' ') });
      let results = null;
      if (!problems.length) {
        const run = await runSandboxed({ dir: vdir, entry: 'harness.mjs', input: { mode: 'test', probe: true }, limits, signal });
        if (run.refused) { problems = [run.error]; break; }
        if (!run.ok) problems = [`The tests didn't run: ${run.error}`];
        else { results = run.result; problems = judge(results, plan, files.skill); }
        evolution.test(attemptId, { name: `v${version} sandboxed tests`, ok: !problems.length, detail: problems.length ? problems.slice(0, 3).join(' ') : `${results.length} cases passed`, ms: run.ms });
        fs.writeFileSync(path.join(vdir, 'report.json'), JSON.stringify({ version, problems, results, ms: run.ms, timedOut: run.timedOut, fetches: run.fetches }, null, 2));
      } else fs.writeFileSync(path.join(vdir, 'report.json'), JSON.stringify({ version, problems }, null, 2));
      if (!problems.length) {
        // CLU: the tool's parameters are the ones its passing tests used (a real Qwen3 4B's plan said {"param": "what it
        // is"} while its code read temperature and unit, so CLU's model called it wrongly). The plan's words describe them.
        const used = paramsFrom(results, plan.parameters);
        if (Object.keys(used).length) {
          const mf = path.join(vdir, 'manifest.json');
          fs.writeFileSync(mf, JSON.stringify({ ...JSON.parse(fs.readFileSync(mf, 'utf8')), parameters: used }, null, 2));
        }
        a = evolution.move(attemptId, 'verified', { by, generated: { version, dir: vdir, tests: results.length }, ms: Date.now() - t0 });
        return { outcome: 'verified', attempt: a, version, dir: vdir, results };
      }
      if (round < repairs) {
        evolution.move(attemptId, 'repairing', { by, note: problems[0].slice(0, 200) });
        prompt = { ...forgePrompt(plan, lessons), text: `${forgePrompt(plan, lessons).text}\n\nYour last version (v${version}) failed:\n- ${problems.slice(0, 8).join('\n- ')}\n\nThe last skill.mjs:\n\`\`\`js\n${files.skill.slice(0, 6000)}\n\`\`\`\nThe last tests.mjs:\n\`\`\`js\n${files.tests.slice(0, 4000)}\n\`\`\`${problems.some((x) => /check failed on/.test(x)) ? '\n\nA check failed on a value the code produced. Before changing the code, work out the right answer for that test\'s input by hand, step by step (count character by character, calculate digit by digit): the test\'s expected value may be the mistake. Fix whichever is wrong, the test or the code.' : ''}${problems.some((x) => /failure case/i.test(x)) ? '\nA failure case must be input the ability really refuses (it throws, or returns an error, for it) or the service being down: make the code refuse that input, or pick a real failure.' : ''}\nFix it and answer with both files again.` };
      }
    }
    a = evolution.move(attemptId, 'failed', { by, note: `not verified after ${version} version(s): ${problems[0] ?? ''}`.slice(0, 380), ms: Date.now() - t0 });
    return { outcome: 'failed', attempt: a, version, problems };
  } catch (e) {
    const cancelled = !!e?.cancelled;
    try { evolution.move(attemptId, cancelled ? 'cancelled' : 'failed', { by, note: String(e?.message ?? e).slice(0, 300), ms: Date.now() - t0 }); } catch {}
    return { outcome: cancelled ? 'cancelled' : 'failed', attempt: evolution.get(attemptId), version, problems: [String(e?.message ?? e)] };
  }
}
