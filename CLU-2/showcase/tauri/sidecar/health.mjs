// CLU: the health of CLU's own data, ported from the original CLU's MemoryHealth.kt to CLU's JSON stores. The original
// ran SQLite's integrity check plus the relationships SQLite doesn't know about (an index entry with no record, a link
// to a deleted record, metadata for something gone); here every store file must parse, records must have unique ids,
// and the links between stores must hold. Repair only ever fixes what is derived or a dangling link: the records
// themselves (memories, diary entries, people, documents, commitments) are never changed or removed.
import fs from 'node:fs';
import path from 'node:path';

/** CLU's JSON stores in its data folder (what a backup copies and the check reads). */
export const STORES = Object.freeze(['settings.json', 'memory.json', 'memory-revisions.json', 'working.json', 'diary.json', 'people.json', 'documents.json', 'tool-stats.json', 'jobs.json', 'companions.json', 'sync-state.json']);

const readRaw = (file) => {
  try { return { ok: true, data: JSON.parse(fs.readFileSync(file, 'utf8')) }; }
  catch (e) { return e.code === 'ENOENT' ? { ok: true, data: null, missing: true } : { ok: false, error: e.message }; }
};
const dupes = (list) => { const seen = new Set(), d = new Set(); for (const x of list) { if (seen.has(x)) d.add(x); seen.add(x); } return [...d]; };

/**
 * Reads the stores as they are on disk (never through the live caches) and lists the issues:
 * [{ code, count, detail, repairable, ids? }]. recordCheck(): the activity record's verify() (toolrecord.mjs).
 */
export function checkHealth(dir, { now = Date.now(), recordCheck = null } = {}) {
  const issues = [];
  const add = (code, n, detail, repairable, ids) => { if (n > 0) issues.push({ code, count: n, detail, repairable, ...(ids ? { ids } : {}) }); };
  const raw = Object.fromEntries(STORES.map((f) => [f, readRaw(path.join(dir, f))]));
  const unreadable = STORES.filter((f) => !raw[f].ok);
  add('unreadable', unreadable.length, `can't be read: ${unreadable.join(', ')}`, false, unreadable);
  let setAside = [];
  try { setAside = fs.readdirSync(dir).filter((n) => /\.corrupt-\d+$/.test(n)); } catch { /* no folder yet */ }
  add('set_aside', setAside.length, 'damaged copies CLU set aside earlier (the store was started again from its backup)', false, setAside);

  const mem = raw['memory.json'].data ?? {}, facts = Array.isArray(mem.facts) ? mem.facts : [], commitments = Array.isArray(mem.commitments) ? mem.commitments : [];
  const ids = new Set(facts.map((f) => f.id));
  const d1 = dupes([...facts, ...commitments].map((x) => x.id));
  add('duplicate_ids', d1.length, 'memories or commitments sharing an id', false, d1);
  const empty = facts.filter((f) => !String(f.text ?? '').trim() && !String(f.title ?? '').trim()).map((f) => f.id);
  add('empty_memories', empty.length, 'memories with no text', false, empty);

  const rev = raw['memory-revisions.json'].data?.byId ?? {};
  const orphanRev = Object.keys(rev).filter((id) => !ids.has(id));
  add('orphan_revisions', orphanRev.length, 'earlier versions of memories that no longer exist', true, orphanRev);

  const diary = Array.isArray(raw['diary.json'].data?.entries) ? raw['diary.json'].data.entries : [];
  const dangling = diary.filter((e) => e.memoryId && !ids.has(e.memoryId)).map((e) => e.id);
  add('dangling_links', dangling.length, 'diary entries linked to a memory that was forgotten', true, dangling);
  const d2 = dupes(diary.map((e) => e.id));
  add('duplicate_diary_ids', d2.length, 'diary entries sharing an id', false, d2);

  const work = Array.isArray(raw['working.json'].data?.notes) ? raw['working.json'].data.notes : [];
  const expired = work.filter((n) => !(n.expiresAt > now)).map((n) => n.id);
  add('expired', expired.length, 'working notes past their expiry', true, expired);

  const docs = Array.isArray(raw['documents.json'].data?.documents) ? raw['documents.json'].data.documents : [];
  let files = [];
  try { files = fs.readdirSync(path.join(dir, 'Documents')); } catch { /* none yet */ }
  const fileSet = new Set(files), stored = new Set(docs.map((d) => d.stored));
  const lost = docs.filter((d) => d.stored && !fileSet.has(d.stored)).map((d) => d.id);
  add('missing_documents', lost.length, 'imported documents whose stored copy is gone (their text is still searchable)', false, lost);
  const orphanFiles = files.filter((f) => !stored.has(f) && !f.endsWith('.tmp'));
  add('orphan_files', orphanFiles.length, 'stored document copies with no document (moved aside on repair, not deleted)', true, orphanFiles);

  const rec = recordCheck ? recordCheck() : null;
  if (rec && !rec.ok) add('record_changed', 1, `the activity record: ${rec.message}`, false);

  const blocking = issues.some((i) => !i.repairable);
  return { ok: !blocking, issues, counts: { memories: facts.length, commitments: commitments.length, diary: diary.length, documents: docs.length, working: work.length }, checkedAt: now };
}

/** A short line for the panel. */
export const healthLine = (r) => (!r ? 'Not checked yet.' : !r.issues.length ? `All good: ${r.counts.memories} memories, ${r.counts.diary} diary entries, ${r.counts.documents} documents checked.`
  : r.issues.map((i) => `${i.count} ${i.detail}`).join('; '));
