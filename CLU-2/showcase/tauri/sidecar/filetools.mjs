// CLU 2: the pieces behind edit_file and find_files (tools.mjs). Every path these touch is checked by safety.mjs
// first (checkWrite / checkRead / checkFind): nothing here decides what may be read or written.
//
// find_files: a bounded walk (no shell, no index, no background work) that never follows symlinks into folders,
// skips dependency, build and cache folders, and stops at a result limit, an entry budget and a time budget.
// edit_file: a targeted change to one exact, unique piece of text: replace it, insert next to it, or delete it. The
// file's encoding, byte-order mark and line endings stay as they were; the old file is backed up first; the new one
// is written to a temporary file and renamed over it, then read back, so a failed edit leaves the original whole.
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

// ---------- find_files ----------

/** Folders skipped unless asked for by name: dependencies, version control, build output and caches. */
export const EXCLUDED_DIRS = new Set([
  'node_modules', '.git', '.hg', '.svn', 'dist', 'build', 'out', 'target', '.next', '.nuxt', '.svelte-kit', '.turbo',
  '.parcel-cache', '.cache', 'coverage', '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.tox',
  '.venv', 'venv', '.gradle', 'bower_components', '.terraform', 'Pods', 'DerivedData',
]);
export const FIND_LIMIT = 100, FIND_MAX_LIMIT = 500, FIND_MAX_ENTRIES = 50_000, FIND_MAX_MS = 10_000, FIND_MAX_DEPTH = 32;

/** A glob as a RegExp: * and ? stay within one folder name, ** crosses folders, [abc] and {a,b} as usual. Case is
 *  ignored (people and models don't remember whether it was Report.PDF or report.pdf). */
export function globToRegExp(glob) {
  const g = String(glob ?? '').trim().replace(/\\/g, '/');
  if (!g) throw new Error('find_files needs a pattern, like "*.md" or "src/**/*.test.js".');
  let re = '', braces = 0;
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') {
        i++;
        if (g[i + 1] === '/') { i++; re += '(?:[^/]*/)*'; } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '[') {
      const end = g.indexOf(']', i + 1);
      if (end < 0) { re += '\\['; continue; }
      let body = g.slice(i + 1, end).replace(/[\\^]/g, (m) => '\\' + m);
      if (body.startsWith('!')) body = '^' + body.slice(1);
      re += `[${body}]`; i = end;
    } else if (c === '{') { braces++; re += '(?:'; }
    else if (c === '}' && braces) { braces--; re += ')'; }
    else if (c === ',' && braces) re += '|';
    else re += c.replace(/[.+^$()|\\/]/g, (m) => '\\' + m);
  }
  if (braces) throw new Error(`The pattern "${glob}" has a { without its }.`);
  return new RegExp(`^${re}$`, 'i');
}

/** Does a relative path (with /) match? A pattern with no / matches the file's own name, at any depth. */
export function matcherFor(pattern) {
  const p = String(pattern ?? '').trim().replace(/\\/g, '/').replace(/^\.\//, '');
  const re = globToRegExp(p);
  return p.includes('/') ? (rel) => re.test(rel) : (rel) => re.test(rel.slice(rel.lastIndexOf('/') + 1));
}

/**
 * Walks `root` for entries whose path matches `pattern`. Never follows a symlink into a folder (a link is listed as
 * a link). `allowEntry(abs)` is the safety check for each folder entered and each result (false: skipped, counted).
 * Returns { results: [{ path, rel, type, size, modified }], truncated, why, skipped, visited }.
 */
export async function findFiles(root, pattern, { limit = FIND_LIMIT, hidden = false, include = [], allowEntry = () => true,
  maxEntries = FIND_MAX_ENTRIES, maxMs = FIND_MAX_MS, maxDepth = FIND_MAX_DEPTH, now = Date.now } = {}) {
  const match = matcherFor(pattern);
  const n = Math.max(1, Math.min(FIND_MAX_LIMIT, Math.floor(Number(limit) || FIND_LIMIT)));
  const wanted = new Set(include.map(String));
  // A hidden file is listed when hidden is on, or when the pattern itself names dot files (".env*").
  const dotted = /(^|\/)\./.test(String(pattern).replace(/\\/g, '/').replace(/^\.\//, ''));
  const results = [], start = now();
  // Where the search really is: a folder entered must still be inside it once links and junctions are resolved.
  const realRoot = await fs.realpath(root).catch(() => root);
  const inRoot = (p) => p === realRoot || p.startsWith(realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep);
  let visited = 0, skipped = 0, truncated = false, why = '';
  const stack = [{ dir: root, rel: '', depth: 0 }];
  while (stack.length && !truncated) {
    const { dir, rel, depth } = stack.pop();
    let d;
    try { d = await fs.opendir(dir); } catch { skipped++; continue; }
    const subdirs = [];
    try {
      for await (const e of d) {
        if (++visited > maxEntries) { truncated = true; why = `looked at ${maxEntries} entries`; break; }
        if (now() - start > maxMs) { truncated = true; why = `took over ${Math.round(maxMs / 1000)} s`; break; }
        const r = rel ? `${rel}/${e.name}` : e.name, abs = path.join(dir, e.name);
        const isDir = e.isDirectory(), isLink = e.isSymbolicLink();
        if (isDir && !wanted.has(e.name) && (EXCLUDED_DIRS.has(e.name) || (!hidden && e.name.startsWith('.')))) continue;
        if (!isDir && !hidden && !dotted && e.name.startsWith('.')) continue;
        if (match(r)) {
          if (!allowEntry(abs)) { skipped++; } else {
            let st = null;
            try { st = await fs.lstat(abs); } catch {}
            results.push({ path: abs, rel: r, type: isLink ? 'link' : isDir ? 'dir' : 'file', size: st && !isDir ? st.size : null, modified: st ? st.mtime.toISOString() : null });
            if (results.length >= n) { truncated = true; why = `reached the limit of ${n}`; break; }
          }
        }
        // Symlinked folders are never entered: a link can lead out of the folder being searched.
        if (isDir && !isLink && depth < maxDepth) subdirs.push({ dir: abs, rel: r, depth: depth + 1 });
      }
    } finally { await d.close().catch(() => {}); }
    for (const s of subdirs.reverse()) {
      // A Windows junction or mount point can look like an ordinary folder: entered only if it stays in the search.
      const real = await fs.realpath(s.dir).catch(() => null);
      if (real && inRoot(real) && allowEntry(s.dir, true)) stack.push(s); else skipped++;
    }
  }
  results.sort((a, b) => a.rel.localeCompare(b.rel));
  return { results, truncated, why, skipped, visited };
}

const kb = (n) => (n == null ? '' : n < 1024 ? `${n} B` : n < 1 << 20 ? `${(n / 1024).toFixed(1)} KB` : `${(n / (1 << 20)).toFixed(1)} MB`);
/** find_files' answer: one line per match with its type, size and when it changed. */
export function findText(root, pattern, f) {
  if (!f.results.length) return `No files matching "${pattern}" under ${root}${f.truncated ? ` (stopped early: ${f.why})` : ''}.${f.skipped ? ` ${f.skipped} protected or unreadable entries were skipped.` : ''}`;
  const lines = f.results.map((r) => `${r.rel}${r.type === 'dir' ? '/' : ''}\t${r.type}${r.size != null ? '\t' + kb(r.size) : ''}${r.modified ? '\t' + r.modified.slice(0, 16).replace('T', ' ') : ''}`);
  return `${f.results.length} match${f.results.length === 1 ? '' : 'es'} for "${pattern}" under ${root} (path, type, size, modified):\n${lines.join('\n')}`
    + (f.truncated ? `\n(Stopped early: ${f.why}. Narrow the folder or the pattern to see the rest.)` : '')
    + (f.skipped ? `\n(${f.skipped} protected or unreadable entries were skipped.)` : '');
}

// ---------- edit_file ----------

export const EDIT_MAX_BYTES = 5 << 20;
export const EDIT_ACTIONS = ['replace', 'insert_before', 'insert_after', 'delete'];

/** The file's text encoding from its bytes: utf8 (with or without a byte-order mark) or utf16le/be with one. Anything
 *  else (binary, Latin-1 with bytes that aren't UTF-8) is refused rather than rewritten in another encoding. */
export function decodeFile(buf) {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return { encoding: 'utf8', bom: true, text: buf.subarray(3).toString('utf8') };
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return { encoding: 'utf16le', bom: true, text: buf.subarray(2).toString('utf16le') };
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) { const b = Buffer.from(buf.subarray(2)); b.swap16(); return { encoding: 'utf16be', bom: true, text: b.toString('utf16le') }; }
  if (buf.includes(0)) throw new Error('This looks like a binary file, so edit_file won\'t change it.');
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { throw new Error('This file isn\'t UTF-8 text, so edit_file won\'t change it (it would change its encoding).'); }
  return { encoding: 'utf8', bom: false, text };
}

/** The bytes for `text` in the file's own encoding and byte-order mark. */
export function encodeFile(text, { encoding, bom }) {
  if (encoding === 'utf16le') return Buffer.concat([bom ? Buffer.from([0xff, 0xfe]) : Buffer.alloc(0), Buffer.from(text, 'utf16le')]);
  if (encoding === 'utf16be') { const b = Buffer.from(text, 'utf16le'); b.swap16(); return Buffer.concat([Buffer.from([0xfe, 0xff]), b]); }
  return Buffer.concat([bom ? Buffer.from([0xef, 0xbb, 0xbf]) : Buffer.alloc(0), Buffer.from(text, 'utf8')]);
}

const lineAt = (text, i) => text.slice(0, i).split('\n').length;
function indexesOf(text, target) {
  const out = [];
  for (let i = text.indexOf(target); i >= 0; i = text.indexOf(target, i + 1)) out.push(i);
  return out;
}

/**
 * Plans an edit on the decoded text. Throws (with what to do instead) when the target is missing, ambiguous, empty,
 * or the change would replace or delete the whole file. Returns { text, line, removed, added } with the new text.
 * A file with Windows line endings (\r\n) gets the target and new text in \r\n too.
 */
export function planEdit(text, { action, target, text: add = '' }) {
  if (!EDIT_ACTIONS.includes(action)) throw new Error(`action must be one of ${EDIT_ACTIONS.join(', ')}.`);
  if (typeof target !== 'string' || !target.trim()) throw new Error('target must be the exact text to find in the file (copy it from read_file), not empty.');
  if (action !== 'delete' && typeof add !== 'string') throw new Error(`${action} needs text: the new content.`);
  if (action === 'delete' && add) throw new Error('delete takes no text; use replace to swap the target for something else.');
  if (action !== 'delete' && !add) throw new Error(`${action} needs text: the new content (to remove the target, use delete).`);
  const crlf = text.includes('\r\n') && !/(^|[^\r])\n/.test(text);
  const fit = (s) => (crlf ? s.replace(/\r?\n/g, '\r\n') : s);
  let t = target, at = indexesOf(text, t);
  if (!at.length && crlf) { t = fit(target); at = indexesOf(text, t); }
  // Copied from read_file with its line numbers ("  12\tcode"): the numbers aren't in the file.
  const numbered = (x) => typeof x === 'string' && x.split('\n').filter(Boolean).length > 0 && x.split('\n').filter(Boolean).every((l) => /^ *\d+\t/.test(l));
  if (!at.length && numbered(target)) {
    target = target.replace(/^ *\d+\t/gm, '');
    if (numbered(add)) add = add.replace(/^ *\d+\t/gm, '');
    t = target; at = indexesOf(text, t);
    if (!at.length && crlf) { t = fit(target); at = indexesOf(text, t); }
  }
  if (!at.length) {
    const loose = indexesOf(text.replace(/[ \t]+/g, ' '), target.replace(/[ \t]+/g, ' ')).length;
    throw new Error(`The target text isn't in the file, so nothing was changed.${loose ? ' It is there with different spacing: copy it exactly, spaces and tabs included.' : ' Read the file again and copy the exact text.'}`);
  }
  if (at.length > 1) {
    throw new Error(`The target text is in the file ${at.length} times (lines ${at.slice(0, 10).map((i) => lineAt(text, i)).join(', ')}), so the edit is ambiguous and nothing was changed. Include more of the surrounding lines so it matches exactly once.`);
  }
  const i = at[0], a = fit(add);
  if ((action === 'replace' || action === 'delete') && t.length === text.length) {
    throw new Error('The target is the whole file. edit_file makes targeted changes; to rewrite the whole file use write_file.');
  }
  const out = action === 'replace' ? text.slice(0, i) + a + text.slice(i + t.length)
    : action === 'delete' ? text.slice(0, i) + text.slice(i + t.length)
      : action === 'insert_before' ? text.slice(0, i) + a + text.slice(i)
        : text.slice(0, i + t.length) + a + text.slice(i + t.length);
  const lines = (s) => (s ? s.split('\n').length : 0);
  return { text: out, line: lineAt(text, i), removed: action === 'replace' || action === 'delete' ? lines(t) : 0, added: action === 'delete' ? 0 : lines(a) };
}

const sha = (b) => createHash('sha256').update(b).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Whether a process is still running (a lock or temporary file names the process that made it). */
export function alive(pid) {
  if (!(pid > 0)) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

/** A lock on one file across CLU 2's processes (background agents are separate processes): an exclusive lock file
 *  in the backup folder, holding its process id. A lock whose process has ended (killed mid-edit) is taken over at
 *  once. CLU overhaul: the holder also touches the lock every 0.75 s while it works, and a lock not touched for
 *  staleMs (3 s) is taken over whoever owns that process id now: Windows hands a dead process's id to a new process
 *  quickly, so "is that pid alive?" alone could keep a killed agent's lock for half a minute. */
export async function withFileLock(lockDir, file, fn, { waitMs = 10_000, staleMs = 3_000, beatMs = 750 } = {}) {
  await fs.mkdir(lockDir, { recursive: true });
  const lock = path.join(lockDir, `${sha(file).slice(0, 24)}.lock`), until = Date.now() + waitMs;
  for (;;) {
    try { const h = await fs.open(lock, 'wx'); await h.writeFile(String(process.pid)); await h.close(); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const st = await fs.stat(lock).catch(() => null);
      const owner = Number(await fs.readFile(lock, 'utf8').catch(() => ''));
      if ((owner > 0 && owner !== process.pid && !alive(owner)) || (st && Date.now() - st.mtimeMs > staleMs)) { await fs.rm(lock, { force: true }); continue; }
      if (Date.now() > until) throw new Error('Another agent is editing this file right now; nothing was changed. Try again in a moment.');
      await sleep(25 + Math.random() * 50);
    }
  }
  const beat = setInterval(() => { const t = new Date(); fs.utimes(lock, t, t).catch(() => {}); }, beatMs);
  beat.unref?.();
  try { return await fn(); } finally { clearInterval(beat); await fs.rm(lock, { force: true }); }
}

/** Renames the edited copy over the file. On Windows a rename fails (EPERM, EACCES, EBUSY) while another process has the
 *  file open (another agent reading it, an antivirus scan): it's tried again for up to about 3 s, as graceful-fs does. */
export async function renameRetrying(from, to, { tries = 30, waitMs = 100, rename = fs.rename } = {}) {
  for (let i = 0; ; i++) {
    try { return await rename(from, to); } catch (e) {
      if (i >= tries - 1 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
      await sleep(waitMs);
    }
  }
}

/** Temporary files an edit of `file` left behind when its process was killed mid-write: removed (only those whose
 *  process has ended, so a write in progress elsewhere is never touched). */
export async function sweepTemp(file) {
  const dir = path.dirname(file), base = path.basename(file);
  const names = await fs.readdir(dir).catch(() => []);
  for (const n of names) {
    if (!n.startsWith(`.${base}.clu-edit-`) || !n.endsWith('.tmp')) continue;
    const pid = Number(/\.clu-edit-(\d+)-[0-9a-f]+\.tmp$/.exec(n)?.[1]);
    if (pid && pid !== process.pid && !alive(pid)) await fs.rm(path.join(dir, n), { force: true });
  }
}

/** Keeps the newest `keep` backups. */
async function prune(dir, keep = 200) {
  const names = (await fs.readdir(dir).catch(() => [])).filter((n) => n.endsWith('.bak'));
  if (names.length <= keep) return;
  const withTime = await Promise.all(names.map(async (n) => ({ n, t: (await fs.stat(path.join(dir, n)).catch(() => ({ mtimeMs: 0 }))).mtimeMs })));
  withTime.sort((a, b) => b.t - a.t);
  await Promise.all(withTime.slice(keep).map(({ n }) => fs.rm(path.join(dir, n), { force: true })));
}

/**
 * Writes `bytes` over `file` safely: backs up the current bytes, writes a temporary file next to it with the same
 * permissions, renames it into place (or writes in place for a file with hard links, which a rename would split),
 * and reads it back. If the file changed since `before` was read, or anything fails, the original stays (restored
 * from the backup if it was touched). Returns { backup }.
 */
export async function safeWrite(file, before, bytes, { backupDir, writeHook = null } = {}) {
  const st = await fs.stat(file);
  await sweepTemp(file);
  const now = await fs.readFile(file);
  if (!now.equals(before)) throw new Error('The file changed while the edit was being made (another program or agent wrote it); nothing was changed. Read it again and redo the edit.');
  await fs.mkdir(backupDir, { recursive: true });
  const backup = path.join(backupDir, `${Date.now()}-${randomBytes(4).toString('hex')}-${path.basename(file).replace(/[^\w.-]/g, '_').slice(0, 60)}.bak`);
  await fs.writeFile(backup, before, { mode: 0o600 });
  prune(backupDir).catch(() => {});
  const restore = async () => { try { await fs.writeFile(file, before); } catch {} };
  try {
    if (st.nlink > 1) {
      await (writeHook ?? fs.writeFile)(file, bytes);
    } else {
      const tmp = path.join(path.dirname(file), `.${path.basename(file)}.clu-edit-${process.pid}-${randomBytes(4).toString('hex')}.tmp`);
      try {
        const h = await fs.open(tmp, 'wx', st.mode & 0o7777);
        try { await (writeHook ? writeHook(tmp, bytes) : h.writeFile(bytes)); await h.sync(); } finally { await h.close(); }
        await fs.chmod(tmp, st.mode & 0o7777).catch(() => {});
        await renameRetrying(tmp, file);
      } catch (e) { await fs.rm(tmp, { force: true }); throw e; }
    }
    const back = await fs.readFile(file);
    if (!back.equals(bytes)) { await restore(); throw new Error('The edited file didn\'t read back as written, so the original was put back.'); }
  } catch (e) {
    const cur = await fs.readFile(file).catch(() => null);
    if (cur && !cur.equals(before) && !cur.equals(bytes)) await restore();
    throw e;
  }
  return { backup, hash: sha(bytes) };
}

export const hashOf = sha;
