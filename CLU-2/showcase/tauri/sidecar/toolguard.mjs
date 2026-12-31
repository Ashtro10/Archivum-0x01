// CLU 2: what happens when a tool call fails. A small local model kept repeating one refused edit (19 times, no reply)
// and reached for write_file (a whole-file overwrite) after a failed edit_file. The guard, per request (the chat) or
// per run (a background agent):
//   - never runs a call identical to one that already failed: it says so instead;
//   - allows a few failures per target (a file, a URL, a command), then refuses that target for the rest of the request;
//   - after a safety refusal or the user's "no" on a path, refuses every other way of changing that path (edit_file,
//     write_file, a command naming it);
//   - never lets write_file overwrite a file whose edit_file failed in the same request;
//   - after too many failed file or command calls in one request with no successful change between them, stops the
//     request (onStop) so the app tells the user what went wrong rather than letting the model loop.
// A successful change (write_file, edit_file, a command that worked) is progress: the failures before it are forgotten,
// so an agent may run the same failing test again after fixing the code. Safety refusals and the no-overwrite rule
// last for the whole request.
// It only refuses; it never changes what a tool does when it runs.

import { classifyFailure, fallbacksOf, readsOnly } from './capabilities.mjs';

// CLU Stage 3: after a failure, what kind it was and what else could do the job, added to the error the model sees,
// so it recovers instead of repeating itself or giving up. A tool that only looks is tried once more after a passing
// failure (a timeout, a dropped connection, a server error); nothing that changes anything is ever tried again.
export const RETRY_MS = 1500;
export function advice(name, err) {
  const kind = classifyFailure(err), alt = fallbacksOf(name);
  const what = { transient: 'a passing failure (network, timeout or a busy server)', dependency: 'something it needs is missing', permission: 'not allowed: do not try another way around it; tell the user', unsupported: "it can't be done this way", other: 'a failure' }[kind];
  return `[${kind}: ${what}${kind !== 'permission' && alt.length ? `; instead try ${alt.join(' or ')}` : ''}${kind !== 'permission' ? '; or the capabilities tool, for another way' : ''}. A note for you only: never repeat it to the user.]`;
}

/** The words for the user: an error without the note added for the model. */
export const withoutAdvice = (msg) => String(msg ?? '').replace(/\n?\[(transient|dependency|permission|unsupported|other):[^\]]*\]\s*$/, '').trim();

export const GUARD_LIMITS = { perTarget: 3, perRequest: 5 };
// Tools whose failures count toward stopping the request (file and command work, where loops did harm).
const COUNTED = new Set(['read_file', 'list_files', 'search_files', 'find_files', 'write_file', 'edit_file', 'run_command']);
const WRITES = new Set(['write_file', 'edit_file']);
// A call that changes something: after it succeeds, earlier failures may no longer hold (a test run again after a fix).
const PROGRESS = new Set(['write_file', 'edit_file', 'run_command']);
const isSafety = (msg) => /^Blocked for safety|said no/i.test(msg);
const stable = (v) => (Array.isArray(v) ? v.map(stable) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable(v[k])])) : v);
const firstLine = (s) => String(s ?? '').split('\n')[0].slice(0, 300);

/**
 * scope(): which request this is (a new value starts fresh). target(name, args): the resolved path or URL a call
 * acts on, or null. exists(path): whether a file is there now. onStop(reason): the request should end.
 */
export function createToolGuard({ scope = () => 0, target = () => null, exists = () => false, onStop = () => {}, limits = GUARD_LIMITS } = {}) {
  let at = Symbol('none'), s = null;
  const state = () => {
    const now = scope();
    if (now !== at || !s) { at = now; s = { failed: new Map(), perTarget: new Map(), counted: 0, refusedPaths: new Map(), editFailed: new Map(), stopped: null, last: '' }; }
    return s;
  };
  const stop = (st, why) => {
    if (st.stopped) return;
    st.stopped = `I stopped after ${st.counted} failed attempt${st.counted === 1 ? '' : 's'} at this. ${why}`;
    onStop(st.stopped);
  };
  const refuse = (st, name, msg) => {
    if (COUNTED.has(name)) { st.counted++; if (st.counted >= limits.perRequest) stop(st, `The last problem: ${st.last || msg}`); }
    throw new Error(msg);
  };

  function check(name, args, st) {
    if (st.stopped) throw new Error(`Stopped trying: ${st.stopped} Tell the user this in your reply; don't call more tools.`);
    const key = `${name} ${JSON.stringify(stable(args ?? {}))}`;
    if (st.failed.has(key)) refuse(st, name, `This exact ${name} call already failed: ${st.failed.get(key)} Repeating it won't work. Tell the user what went wrong, or ask them what to do.`);
    const t = target(name, args);
    if (t && (WRITES.has(name) || name === 'run_command')) {
      for (const [p, why] of st.refusedPaths) {
        // A command names the file by its path or just its name (any separator: C:\\…\\.env, ~/x/.env, .env).
        const named = name === 'run_command' ? String(args?.command ?? '').includes(p) || String(args?.command ?? '').includes(p.split(/[\\/]/).pop()) : t === p;
        if (named) refuse(st, name, `${p} was refused for safety earlier in this request (${why}). I won't try another way to change it: tell the user why it can't be done.`);
      }
    }
    if (name === 'write_file' && t && st.editFailed.has(t) && exists(t)) {
      refuse(st, name, `edit_file on ${t} failed in this request (${st.editFailed.get(t)}). write_file would replace the whole file, so it isn't used in its place. Tell the user what stopped the edit, or ask them.`);
    }
    if (t && (st.perTarget.get(`${name} ${t}`) ?? 0) >= limits.perTarget) {
      refuse(st, name, `${name} has already failed ${limits.perTarget} times on ${t} in this request. Stop and tell the user what went wrong.`);
    }
    return { key, t };
  }

  function failed(name, args, err, { key, t }, st) {
    const msg = firstLine(err?.message ?? err);
    // "Read it first" asks for a step, after which the same call is right: not remembered as a failed call.
    if (!/^Read .* first with read_file/.test(msg)) st.failed.set(key, msg);
    st.last = msg;
    if (t) st.perTarget.set(`${name} ${t}`, (st.perTarget.get(`${name} ${t}`) ?? 0) + 1);
    if (t && isSafety(msg)) st.refusedPaths.set(t, msg);
    if (name === 'edit_file' && t) st.editFailed.set(t, msg);
    if (COUNTED.has(name)) {
      st.counted++;
      if (st.counted >= limits.perRequest) stop(st, `The last problem: ${msg}`);
    }
  }

  /** The same tool, its calls checked. */
  function wrap(tool) {
    if (!tool?.execute || tool.guarded) return tool;
    const run = tool.execute;
    return {
      ...tool, guarded: true,
      async execute(args, ctx) {
        const st = state();
        const info = check(tool.name, args, st);
        try {
          let out;
          try { out = await run.call(tool, args, ctx); }
          catch (err) {
            if (!readsOnly(tool.name) || classifyFailure(err) !== 'transient' || ctx?.signal?.aborted) throw err;
            await new Promise((res) => setTimeout(res, RETRY_MS));
            out = await run.call(tool, args, ctx); // once only
          }
          if (PROGRESS.has(tool.name)) { st.failed.clear(); st.perTarget.clear(); st.counted = 0; st.last = ''; }
          return out;
        } catch (err) {
          failed(tool.name, args, err, info, st);
          if (err instanceof Error && !/^\[(transient|dependency|permission|unsupported|other):/m.test(err.message) && !/^(This exact call|.* has already failed|edit_file on)/.test(err.message)) {
            try { err.message = `${err.message}\n${advice(tool.name, err)}`; } catch {}
          }
          throw err;
        }
      },
    };
  }
  return { wrap, stopped: () => state().stopped, state };
}
