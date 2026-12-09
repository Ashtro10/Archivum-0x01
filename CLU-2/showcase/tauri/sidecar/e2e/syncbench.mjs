// CLU: how memory sync (sync.mjs) scales with the number of memories, now that none is dropped. For each size: one
// computer's pass (merge, encrypt, write its file) and the other's (read and decrypt that file, merge), timed with the
// real functions on files in a temp folder, plus the file's size. Memories are like real ones: mostly a sentence,
// some with a title, people and places. Nothing here deletes or shortens memories.
//   node e2e/syncbench.mjs [sizes, e.g. 150,1000,5000,20000,50000]
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MAX_FILE, merge, readRemotes, writeOwn, SUBDIR } from '../sync.mjs';

const sizes = (process.argv[2] ?? '150,1000,5000,20000,50000').split(',').map(Number);
const key = Buffer.alloc(32, 3), A = 'aaaaaaaaaaaa', B = 'bbbbbbbbbbbb', T = Date.now() - 864e5;
const memory = (i) => ({
  id: `f${i.toString(16).padStart(6, '0')}`, text: `Memory ${i}: ${'works on the video project with the team every Tuesday, '.slice(0, 40 + (i % 60))}`, createdAt: T + i,
  ...(i % 5 === 0 ? { title: `Title ${i}`, category: 'experience', people: ['Riya', 'Sam'], places: ['Pune'], importance: 1, updatedAt: T + i + 1 } : {}),
});
const ms = (t) => Math.round(Number(process.hrtime.bigint() - t) / 1e6);
const rows = [];
for (const n of sizes) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'clu-syncbench-'));
  try {
    const facts = Array.from({ length: n }, (_, i) => memory(i));
    let t = process.hrtime.bigint();
    const a = merge({ local: { commitments: [], facts }, device: A, now: T + n + 10 });
    const mergeA = ms(t); t = process.hrtime.bigint();
    const file = await writeOwn(dir, A, a.out, key);
    const writeA = ms(t);
    const bytes = statSync(file).size;
    t = process.hrtime.bigint();
    const remotes = await readRemotes(dir, B, key, T + n + 20);
    const readB = ms(t); t = process.hrtime.bigint();
    const b = merge({ local: { commitments: [], facts: [] }, remotes, device: B, now: T + n + 30 });
    const mergeB = ms(t);
    // A second pass with nothing changed (what most passes are: every minute while sync is on).
    t = process.hrtime.bigint();
    const a2 = merge({ local: { commitments: [], facts }, state: a.state, device: A, now: T + n + 40 });
    await writeOwn(dir, A, a2.out, key);
    const idleA = ms(t);
    rows.push({ memories: n, fileMB: +(bytes / 1048576).toFixed(2), readable: bytes <= MAX_FILE, arrived: b.facts.length, mergeAndWriteMs: mergeA + writeA, readAndMergeMs: readB + mergeB, unchangedPassMs: idleA, tooBig: remotes.tooBig });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
console.log(JSON.stringify({ when: new Date().toISOString(), cpu: os.cpus()[0]?.model, cores: os.cpus().length, maxFileMB: MAX_FILE / 1048576, subdir: SUBDIR, rows }, null, 1));
