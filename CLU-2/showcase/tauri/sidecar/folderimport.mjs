// CLU: import a local folder into the documents library (documents.mjs): every supported file in it (and, to a
// depth, its sub-folders), each read, classified, with secrets removed, as one document; exact duplicates (same
// bytes) are noticed, not imported twice. Hidden and system files, and folders such as node_modules, are skipped.
// It only reads the folder: nothing in it is changed or moved.
import fs from 'node:fs';
import path from 'node:path';

const SKIP_DIRS = new Set(['node_modules', '.git', '$recycle.bin', 'system volume information', 'appdata', '__pycache__', '.venv', 'venv']);
const SKIP_FILES = /^(desktop\.ini|thumbs\.db|\.ds_store|~\$.*|.*\.(tmp|lnk|exe|dll|sys|msi|iso|zip|7z|rar|mp4|mkv|mov|mp3|wav|flac))$/i;

/** Is this a folder CLU may read from? Not the root of a drive and not inside Windows or the program folders. */
export function folderAllowed(dir) {
  const p = path.resolve(String(dir ?? ''));
  if (!fs.existsSync(p) || !fs.statSync(p).isDirectory()) return { ok: false, why: `There's no folder at ${p}.` };
  if (path.parse(p).root === p) return { ok: false, why: 'That is a whole drive: choose a folder on it.' };
  if (/^[a-z]:\\(windows|program files( \(x86\))?|programdata)(\\|$)/i.test(p) || /^\/(proc|sys|dev|etc|usr|bin|sbin|boot)(\/|$)/.test(p)) return { ok: false, why: "That's a system folder." };
  return { ok: true, path: p };
}

/** → { folder, imported: [{ name, rel, type, category, chars, removed }], duplicates: [{ rel, of }], skipped: [{ rel, why }], unsupported, ms } */
export async function importFolder(documents, dir, { depth = 3, limit = 500, now = () => Date.now(), onProgress = () => {} } = {}) {
  const t0 = now();
  const a = folderAllowed(dir); if (!a.ok) throw new Error(a.why);
  const out = { folder: a.path, imported: [], duplicates: [], skipped: [], unsupported: 0, ms: 0 };
  const files = [];
  const walk = (d, level) => {
    let entries = []; try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { out.skipped.push({ rel: path.relative(a.path, d) || '.', why: `not readable (${e.code})` }); return; }
    for (const e of entries.sort((x, y) => x.name.localeCompare(y.name))) {
      if (e.name.startsWith('.')) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (level < depth && !SKIP_DIRS.has(e.name.toLowerCase())) walk(p, level + 1); continue; }
      if (!e.isFile() || SKIP_FILES.test(e.name)) continue;
      files.push(p);
    }
  };
  walk(a.path, 0);
  for (const f of files.slice(0, limit)) {
    const rel = path.relative(a.path, f);
    try {
      const bytes = fs.readFileSync(f);
      const d = await documents.import(path.basename(f), bytes, { description: `From ${a.path}${path.sep}${rel}` });
      out.imported.push({ name: d.name, rel, type: d.type, category: d.category ?? null, chars: d.chars, removed: d.secretsRemoved ?? null, ocr: d.ocr ?? null, possibleDuplicateOf: d.possibleDuplicateOf ?? null });
    } catch (e) {
      if (e?.reason === 'duplicate') out.duplicates.push({ rel, of: /as "(.*)"/.exec(e.message)?.[1] ?? '' });
      else if (e?.reason === 'unsupported') out.unsupported++;
      else out.skipped.push({ rel, why: String(e?.message ?? e).slice(0, 160) });
    }
    onProgress(out);
  }
  if (files.length > limit) out.skipped.push({ rel: '…', why: `${files.length - limit} more files not imported (the limit is ${limit} a time)` });
  out.ms = now() - t0;
  return out;
}

/** "Import the folder C:\Users\me\Receipts" / "import my documents from D:\Scans" → the path, or null. */
export function folderAsked(text) {
  const m = /^(?:please\s+)?(?:import|add|index|read in)\s+(?:all\s+)?(?:the\s+|my\s+)?(?:files|documents|docs|folder)?\s*(?:in|from|at)?\s*(?:the\s+)?(?:folder\s+)?["']?((?:[a-z]:[\\/]|[\\/]|~[\\/])[^"'\n]+?)["']?\s*(?:into (?:my|the) (?:documents|library|archive))?[.!]?$/i.exec(String(text).trim());
  return m ? m[1].trim() : null;
}
