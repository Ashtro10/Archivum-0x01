// CLU: teams of specialists (Phase 7). One request split into steps, each done by a specialist (Scout, Builder,
// Writer, Reviewer, Tidier) as an ordinary background agent (agents.mjs: its own process, folder, tools and row in the
// corner). A step names the steps it needs; it starts when they're done and is given their results (the report or
// outcome) and their files as inputs. Steps that don't depend on each other run at once, within the agents' own limit.
// A team can end with the Reviewer checking everything before it. A step that fails stops the steps that need it; the
// rest carry on. Nothing here simulates work: each step is a real agent and its result is what it reported.
import { z } from 'zod';
import { SUBAGENT_IDS, SUBAGENTS } from './subagents.mjs';

export const TEAM_LIMITS = { steps: 6, inputs: 10, resultChars: 2500 };
const label = (id) => SUBAGENTS.find((s) => s.id === id)?.label ?? id;

/** Checks a plan: { ok, problems }. Steps refer to earlier steps only (so there's no cycle). */
export function checkTeam(steps, { members = [] } = {}) {
  const out = [];
  if (!Array.isArray(steps) || steps.length < 2) out.push('A team needs at least 2 steps (for one specialist, use send_agent).');
  if (steps?.length > TEAM_LIMITS.steps) out.push(`At most ${TEAM_LIMITS.steps} steps.`);
  (steps ?? []).forEach((s, i) => {
    // CLU: a step can also be an active AI family member (by id).
    if (!SUBAGENT_IDS.includes(s.who) && !members.includes(s.who)) out.push(`Step ${i + 1}: who must be one of ${[...SUBAGENT_IDS, ...members].join(', ')}.`);
    if (!String(s.task ?? '').trim()) out.push(`Step ${i + 1}: needs a task.`);
    for (const d of s.after ?? []) if (!Number.isInteger(d) || d < 1 || d > i) out.push(`Step ${i + 1}: after can only name earlier steps (1 to ${i}).`);
  });
  return { ok: !out.length, problems: out };
}

/** The brief a step gets: its task, then what the steps it needs found or made. */
export function stepBrief(team, k) {
  const s = team.steps[k];
  let brief = `${s.task}\n\nThis is step ${k + 1} of ${team.steps.length} of a team job: "${team.title}".`;
  const deps = (s.after ?? []).map((d) => team.steps[d - 1]);
  if (deps.length) {
    brief += '\n\nWhat the steps before this one found or made (use it; don\'t redo their work):';
    for (const d of deps) {
      const r = d.result ?? {};
      brief += `\n\n## Step ${d.n}: ${label(d.who)} (${d.agentId})\n${String(r.report || r.outcome || '(no report)').slice(0, TEAM_LIMITS.resultChars)}`;
      if (r.files?.length) brief += `\nFiles (copied into your inputs/ folder): ${r.files.map((f) => f.name ?? f.rel).join(', ')}`;
    }
  }
  return brief;
}

/** The files from a step's needed steps, as paths for its inputs (at most 10). */
export const stepInputs = (team, k) => (team.steps[k].after ?? []).flatMap((d) => (team.steps[d - 1].result?.files ?? []).map((f) => f.path)).filter(Boolean).slice(0, TEAM_LIMITS.inputs);

/**
 * The team runner over the agent manager: start({ subagent, title, brief, inputs }) → agent, onEnd(fn(agent)).
 * log(kind, data). → { tools, list, get }.
 */
export function createTeams({ agents, log = () => {}, now = () => Date.now(), newId = () => `T${Math.random().toString(36).slice(2, 7)}`, members = () => [] }) {
  const teams = new Map();
  const byAgent = new Map(); // agent id → [team id, step index]

  async function launch(team, k) {
    const s = team.steps[k];
    s.state = 'working'; s.startedAt = now();
    try {
      const a = await agents.start({ subagent: s.who, title: `${team.title} · ${k + 1} ${label(s.who)}`.slice(0, 60), brief: stepBrief(team, k), inputs: stepInputs(team, k), returns: s.who === 'builder' || s.who === 'writer' ? 'files' : 'answer' });
      s.agentId = a.id; byAgent.set(a.id, [team.id, k]);
      log('team_step', { team: team.id, step: k + 1, who: s.who, agent: a.id });
    } catch (e) {
      // The agents' own limit (or a missing specialist): it waits and is tried again when another step ends.
      if (/at once is the most/.test(e.message)) { s.state = 'queued'; s.startedAt = null; return; }
      s.state = 'failed'; s.reason = String(e.message).slice(0, 200);
      log('team_step', { team: team.id, step: k + 1, who: s.who, failed: s.reason });
    }
  }

  async function advance(team) {
    // Steps whose needs failed can't run.
    let changed = true;
    while (changed) {
      changed = false;
      team.steps.forEach((s) => {
        if ((s.state === 'waiting' || s.state === 'queued') && (s.after ?? []).some((d) => ['failed', 'skipped'].includes(team.steps[d - 1].state))) { s.state = 'skipped'; s.reason = 'a step it needed failed'; changed = true; }
      });
    }
    for (let k = 0; k < team.steps.length; k++) {
      const s = team.steps[k];
      if ((s.state === 'waiting' || s.state === 'queued') && (s.after ?? []).every((d) => team.steps[d - 1].state === 'done')) await launch(team, k);
    }
    const open = team.steps.some((s) => ['waiting', 'queued', 'working'].includes(s.state));
    if (!open && !team.endedAt) {
      team.endedAt = now();
      team.state = team.steps.every((s) => s.state === 'done' && !s.cut) ? 'done' : team.steps.some((s) => s.state === 'done') ? 'partly done' : 'failed';
      log('team_end', { team: team.id, state: team.state, steps: team.steps.map((s) => `${s.who}:${s.state}${s.cut ? ` (${s.cut})` : ''}`), ms: team.endedAt - team.startedAt });
    }
  }

  agents.onEnd(async (a) => {
    const at = byAgent.get(a.id);
    if (at) {
      const team = teams.get(at[0]), s = team?.steps[at[1]];
      if (s && s.state === 'working') {
        s.state = a.state === 'done' ? 'done' : 'failed';
        s.result = a.state === 'done' ? a.result : null;
        s.reason = a.state === 'done' ? null : a.reason ?? a.state;
        // Stopped for time (agentrun.mjs: what it found kept, "(stopped: …)"): the next step still gets it, but the
        // step is said to be cut short and the team isn't "done".
        s.cut = a.state === 'done' && /\(stopped: /.test(String(a.result?.outcome ?? '')) ? String(/\(stopped: ([^)]*)\)/.exec(a.result.outcome)?.[1] ?? 'cut short') : null;
        s.endedAt = now();
        await advance(team);
      }
    }
    // Any agent ending frees a place: queued steps of every team try again.
    for (const t of teams.values()) if (!t.endedAt && t.steps.some((s) => s.state === 'queued')) await advance(t);
  });

  const describe = (t) => `${t.id} "${t.title}": ${t.state}\n${t.steps.map((s, i) => `${i + 1}. ${label(s.who)}${s.after?.length ? ` (after ${s.after.join(', ')})` : ''}: ${s.state}${s.agentId ? ` as ${s.agentId}` : ''}${s.reason ? `: ${s.reason}` : ''}${s.state === 'done' && s.result?.outcome ? `: ${String(s.result.outcome).slice(0, 200)}` : ''}`).join('\n')}`;

  const tools = [
    {
      name: 'send_team',
      description: 'Split one job into steps for specialists that build on each other: research then writing, building then reviewing. Each step is a background agent with its own tools; it starts when the steps it needs are done and gets their results and files. Steps that need nothing run at once. review: true adds the Reviewer at the end, checking all of it. For one specialist alone, use send_agent.',
      parameters: z.object({
        title: z.string().min(1).max(50),
        steps: z.array(z.object({ who: z.string().min(2).max(40).describe(`a specialist (${SUBAGENT_IDS.join(', ')}) or an AI family member's id`), task: z.string().min(1).max(4000), after: z.array(z.number().int()).max(5).optional() })).min(2).max(TEAM_LIMITS.steps),
        review: z.boolean().optional(),
      }),
      execute: async ({ title, steps, review = false }) => {
        const all = steps.map((s) => ({ who: String(s.who).toLowerCase(), task: s.task, after: [...new Set(s.after ?? [])].sort((x, y) => x - y) }));
        if (review && all.at(-1)?.who !== 'reviewer') all.push({ who: 'reviewer', task: `Check the work of every step before this one for real mistakes (wrong facts, numbers that don't add up, code that doesn't run, missing parts of the request). Run what can be run. Report problems first, with where they are and how to fix them; then say plainly whether it can be handed over.`, after: all.map((_, i) => i + 1) });
        const c = checkTeam(all, { members: members() });
        if (!c.ok) throw new Error(`${c.problems.join(' ')} Fix the steps and call send_team again.`);
        const team = { id: newId(), title, state: 'working', startedAt: now(), endedAt: null, steps: all.map((s, i) => ({ ...s, n: i + 1, state: 'waiting', agentId: null, result: null, reason: null })) };
        teams.set(team.id, team);
        log('team_start', { team: team.id, steps: team.steps.map((s) => s.who), review });
        await advance(team);
        const started = team.steps.filter((s) => s.state === 'working').map((s) => `${label(s.who)} (${s.agentId})`);
        if (!started.length) throw new Error(`No step could start: ${team.steps.map((s) => s.reason).filter(Boolean).join('; ') || 'the agents are all busy'}.`);
        return `Started team ${team.id} "${title}": ${team.steps.length} steps; working now: ${started.join(', ')}. Each shows in the corner, and the later steps start by themselves when the steps they need are done. Write nothing more: the launch is your reply.`;
      },
    },
    {
      name: 'team_status',
      description: 'How a team job is going: each step, who does it, its state and what it found or made.',
      parameters: z.object({ id: z.string().max(12).optional() }),
      execute: async ({ id }) => {
        const t = id ? teams.get(String(id)) : [...teams.values()].at(-1);
        if (!t) throw new Error(id ? `No team ${id}.` : 'No team job yet.');
        return describe(t);
      },
    },
  ];
  return { tools, list: () => [...teams.values()], get: (id) => teams.get(String(id)), describe };
}
