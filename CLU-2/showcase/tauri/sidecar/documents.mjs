// CLU: the documents archive, ported from the original CLU (branch claude/clu-android-ai-build-5cspi2 at 5748efb:
// core/.../history/Documents.kt (TextExtractors, DocumentRepository), memory/TextAnalysis.kt).
//
// The user's files, imported by them: a managed private copy in Data/Documents (the original is never changed), the
// text extracted, split into passages of about 900 characters and indexed for word search (BM25 over passages, with
// the original's text analysis). Text, Markdown, CSV, HTML, JSON, source code and config files, PDF and Word (.docx);
// images are refused here (the original kept them as attachments, which needs a viewer CLU-2 doesn't have). No OCR: a
// scanned page has no text and the import says so. At most 50 MB; the same file twice is refused (SHA-256). Searched
// only when asked: nothing of a document reaches a model unless the user asks CLU about their documents (the
// search_documents tool) or reads the passages in the panel. Kept on this computer only (never synced).
import { createHash, randomBytes } from 'node:crypto';
import { describeDocument, learnFrom, ocrImage, pptx, redactSecrets, xlsx } from './docmeta.mjs';
import { inflateRawSync } from 'node:zlib';

// ---------- text analysis (TextAnalysis.kt) ----------
const STOP = new Set(['a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'so', 'of', 'to', 'in', 'on', 'at', 'by', 'for', 'with', 'about',
  'from', 'into', 'over', 'after', 'before', 'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being', 'do', 'does', 'did',
  'have', 'has', 'had', 'i', 'me', 'my', 'mine', 'we', 'us', 'our', 'you', 'your', 'yours', 'he', 'him', 'his', 'she',
  'her', 'it', 'its', 'they', 'them', 'their', 'this', 'that', 'these', 'those', 'what', 'which', 'who', 'whom', 'whose',
  'when', 'where', 'why', 'how', 'can', 'could', 'would', 'should', 'will', 'shall', 'may', 'might', 'must', 'not', 'no',
  'yes', 'just', 'very', 'too', 'also', 'as', 'than', 'there', 'here', 'up', 'down', 'out', 'all', 'any', 'some', 'more',
  'most', 'much', 'many', "don't", 'dont', "i'm", 'im', "it's", 'remember', 'tell', 'know', 'clu', 'please', 'again',
  'ever', 'said', 'say', 'like', 'get', 'got', 'let', 'one', 'thing', 'things', 'something', 'anything']);
const undouble = (s) => (s.length >= 3 && s.at(-1) === s.at(-2) && !'lsz'.includes(s.at(-1)) ? s.slice(0, -1) : s);
/** The original's small suffix stemmer (a subset of Porter step 1). */
export function stem(w) {
  if (w.length <= 3 || /\d/.test(w)) return w;
  let s = w;
  if (s.endsWith('sses')) s = s.slice(0, -2);
  else if (s.endsWith('ies') && s.length > 4) s = `${s.slice(0, -3)}y`;
  else if (s.endsWith('ss')) { /* kept */ } else if (s.endsWith('s') && !s.endsWith('us') && !s.endsWith('is')) s = s.slice(0, -1);
  if (s.endsWith('eed')) { /* kept */ } else if (s.endsWith('ing') && s.length > 5) s = undouble(s.slice(0, -3)); else if (s.endsWith('ed') && s.length > 4) s = undouble(s.slice(0, -2));
  if (s.endsWith('ly') && s.length > 5) s = s.slice(0, -2);
  if (s.endsWith('e') && s.length > 4) s = s.slice(0, -1);
  return s;
}
export const tokens = (text) => String(text ?? '').toLowerCase().replaceAll("'s ", ' ').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && !STOP.has(w)).map(stem);
const termFrequencies = (text) => { const m = {}; for (const t of tokens(text)) m[t] = (m[t] ?? 0) + 1; return m; };

// ---------- extraction (TextExtractors) ----------
export const MAX_BYTES = 50 * 1024 * 1024;
const CODE = new Set(['kt', 'kts', 'java', 'py', 'js', 'jsx', 'ts', 'tsx', 'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'go', 'rs', 'rb', 'php', 'swift', 'sh', 'ps1', 'mjs', 'cjs', 'sql', 'css', 'xml', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'env', 'properties', 'gradle']);
const TEXT = new Set(['txt', 'text', 'md', 'markdown', 'csv', 'log', 'json', 'html', 'htm', ...CODE]);
const IMAGES = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif']);
export const SUPPORTED = 'text, Markdown, CSV, HTML, JSON, source code and config files, PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx), and pictures (by OCR, where this computer has an OCR engine)';
const extOf = (name) => (String(name).includes('.') ? String(name).split('.').pop().toLowerCase() : '');
/** The file's type, or null when it isn't one that can be read. */
export function typeOf(name, bytes) {
  const ext = extOf(name);
  if (bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return 'pdf';
  if (ext === 'docx') return 'docx';
  if (ext === 'xlsx') return 'xlsx';
  if (ext === 'pptx') return 'pptx';
  if (IMAGES.has(ext)) return 'image';
  if (ext === 'md' || ext === 'markdown') return 'md';
  if (ext === 'html' || ext === 'htm') return 'html';
  if (TEXT.has(ext)) return ext === 'text' || ext === 'log' ? 'txt' : ext;
  return ext === 'pdf' ? 'pdf' : null;
}
export class ImportError extends Error { constructor(reason, message, existingId) { super(message); this.reason = reason; this.existingId = existingId; } }
export function decodeText(bytes) {
  if (bytes.subarray(0, 8192).includes(0)) throw new ImportError('corrupt', "This doesn't look like a text file (it contains binary data).");
  let t;
  try { t = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { t = new TextDecoder('latin1').decode(bytes); }
  return t.replace(/^﻿/, '');
}
const entities = (s) => s.replaceAll('&nbsp;', ' ').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&apos;', "'").replaceAll('&#39;', "'")
  .replace(/&#(\d+);/g, (_, n) => { try { return String.fromCodePoint(+n); } catch { return ''; } }).replace(/&#x([0-9a-fA-F]+);/g, (_, n) => { try { return String.fromCodePoint(parseInt(n, 16)); } catch { return ''; } }).replaceAll('&amp;', '&');
export const html = (s) => entities(s.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' '))
  .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();

/** One file out of a zip (the central directory, then the entry): stored or deflated. null when it isn't there. */
export function zipEntry(buf, wanted) {
  const b = Buffer.from(buf);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65_557); i--) if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip');
  const count = b.readUInt16LE(eocd + 10);
  let p = b.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (b.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory');
    const method = b.readUInt16LE(p + 10), size = b.readUInt32LE(p + 20), nameLen = b.readUInt16LE(p + 28), extraLen = b.readUInt16LE(p + 30), commentLen = b.readUInt16LE(p + 32), local = b.readUInt32LE(p + 42);
    const name = b.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    if (name === wanted) {
      if (b.readUInt32LE(local) !== 0x04034b50) throw new Error('bad local header');
      const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28), data = b.subarray(start, start + size);
      if (method === 0) return Buffer.from(data);
      if (method === 8) return inflateRawSync(data);
      throw new Error(`unsupported compression ${method}`);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}
/** Word (.docx): the body text of word/document.xml, paragraph by paragraph (the original's rule). */
export function docx(bytes) {
  let xml;
  try { xml = zipEntry(bytes, 'word/document.xml')?.toString('utf8'); } catch { throw new ImportError('corrupt', 'The Word file is damaged or not a .docx file.'); }
  if (xml == null) throw new ImportError('corrupt', 'The Word file has no document body (not a .docx file?).');
  const out = [];
  for (const p of xml.match(/<w:p[ >/][\s\S]*?<\/w:p>|<w:p\/>/g) ?? []) {
    out.push([...p.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\/>/g)].map((m) => (m[0] === '<w:tab/>' ? '\t' : m[0] === '<w:br/>' ? '\n' : entities(m[1]))).join(''));
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
async function pdf(bytes) {
  try {
    const { extractText, getDocumentProxy } = await import('unpdf');
    const doc = await getDocumentProxy(new Uint8Array(bytes));
    const { text } = await extractText(doc, { mergePages: false });
    return (Array.isArray(text) ? text : [text]).join('\n\n');
  } catch (e) { throw new ImportError('corrupt', `The PDF couldn't be read (${String(e?.message ?? e).slice(0, 80)}).`); }
}
export async function extract(type, bytes) {
  if (type === 'pdf') return pdf(bytes);
  if (type === 'docx') return docx(bytes);
  if (type === 'xlsx') return xlsx(bytes, zipEntry);
  if (type === 'pptx') return pptx(bytes, zipEntry);
  if (type === 'html') return html(decodeText(bytes));
  return decodeText(bytes);
}
/** Share of characters that are letters, digits, spaces or common punctuation (a garbled extraction scores low). */
export const quality = (s) => (s.length ? [...s].filter((c) => /[\p{L}\p{N}\s]/u.test(c) || '.,;:!?\'"()-–—/&%€$£₹@#+*'.includes(c)).length / [...s].length : 0);
/** Passages of about `size` characters, split at paragraph and then sentence boundaries. */
export function chunks(text, size = 900) {
  const out = [];
  let cur = '';
  for (const para of text.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean)) {
    const pieces = para.length <= size ? [para] : para.split(/(?<=[.!?])\s+/).flatMap((x) => (x.length > size ? x.match(new RegExp(`[\\s\\S]{1,${size}}`, 'g')) : [x]));
    for (const p of pieces) {
      if (cur.length + p.length + 1 > size && cur) { out.push(cur.trim()); cur = ''; }
      cur += p + (para.length <= size ? '\n\n' : ' ');
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

// ---------- the archive (DocumentRepository) ----------
/**
 * read() / write(data): Data/documents.json ({ version: 1, documents: [...], chunks: [{ doc, seq, text, tf }] }).
 * files: { put(name, bytes), remove(name) }: the managed copies in Data/Documents.
 */
export function createDocuments({ read, write, files, now = () => Date.now(), ocr = ocrImage }) {
  let data = null;
  const load = () => {
    if (data) return data;
    const d = read();
    data = d?.version === 1 && Array.isArray(d.documents) && Array.isArray(d.chunks) ? d : { version: 1, documents: [], chunks: [] };
    return data;
  };
  const save = () => write(load());
  const pub = (d) => ({ ...d });
  return {
    list: () => load().documents.slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })).map(pub),
    get: (id) => { const d = load().documents.find((x) => x.id === id); return d ? pub(d) : null; },
    /** Imports a file. Refusals are explained, and nothing partial is kept. → the document's record. */
    async import(name, bytes, { description = '' } = {}) {
      name = String(name ?? '').split(/[\\/]/).pop().trim().slice(0, 200) || 'document';
      if (!bytes?.length) throw new ImportError('empty', 'The file is empty.');
      if (bytes.length > MAX_BYTES) throw new ImportError('too_large', 'The file is larger than 50 MB.');
      const type = typeOf(name, bytes);
      if (!type) throw new ImportError('unsupported', `"${extOf(name) || 'this'}" files aren't supported. Supported: ${SUPPORTED}.`);
      const sha = createHash('sha256').update(bytes).digest('hex');
      const dup = load().documents.find((d) => d.sha256 === sha);
      if (dup) throw new ImportError('duplicate', `This file is already in your documents as "${dup.name}".`, dup.id);
      // CLU: a picture is read by OCR (docmeta.mjs: Windows' own engine, or Tesseract), only now, when it's imported.
      let engine = null, raw;
      if (type === 'image') {
        const o = await ocr(bytes, extOf(name)).catch(() => null);
        if (!o) throw new ImportError('no_text', "This picture couldn't be read: no OCR engine on this computer (Windows OCR needs an OCR language pack; elsewhere, Tesseract).");
        raw = o.text; engine = o.engine;
      } else raw = await extract(type, bytes);
      // CLU: secrets never reach the index or a model (docmeta.mjs): passwords, tokens, keys, recovery codes.
      const red = redactSecrets(String(raw).trim());
      const text = red.text;
      if (text.length < 2 || quality(text) < 0.75) throw new ImportError('no_text', type === 'pdf' ? 'No readable text in this PDF (a scanned page or an unusual font encoding). OCR isn\'t supported.' : 'No readable text in this file.');
      const id = `doc${randomBytes(4).toString('hex')}`, stored = `${id}.${extOf(name) || 'bin'}`;
      await files.put(stored, bytes);
      const meta = describeDocument(text, name, { learned: load().learned ?? {} });
      const t = now(), doc = { id, name, type, sizeBytes: bytes.length, sha256: sha, stored, chars: text.length, description: String(description).slice(0, 500), createdAt: t, updatedAt: t,
        ...meta, ...(engine ? { ocr: engine } : {}), secretsRemoved: red.count ? red.removed : null };
      // Same words under another file (a re-saved copy, a scan and its PDF): said, both kept.
      const near = load().documents.find((x) => x.chars > 200 && Math.abs(x.chars - text.length) / text.length < 0.02 && x.category === meta.category && (x.correspondent ?? '') === (meta.correspondent ?? '') && String(x.total?.amount ?? '') === String(meta.total?.amount ?? ''));
      if (near) doc.possibleDuplicateOf = near.id;
      const d = load();
      try {
        d.documents.push(doc);
        chunks(text).forEach((c, seq) => d.chunks.push({ doc: id, seq, text: c, tf: termFrequencies(c) }));
        await save();
      } catch (e) {
        d.documents = d.documents.filter((x) => x.id !== id); d.chunks = d.chunks.filter((c) => c.doc !== id);
        await files.remove(stored).catch(() => {});
        throw e;
      }
      return pub(doc);
    },
    /** The user's correction of a document's category or tags: kept, and it teaches the classifier. */
    async correct(id, { category, tags } = {}) {
      const d = load(), doc = d.documents.find((x) => x.id === id);
      if (!doc) return null;
      if (category) { doc.category = String(category).slice(0, 40); doc.confidence = 1; doc.corrected = true; d.learned = learnFrom(d.chunks.filter((c) => c.doc === id).map((c) => c.text).join('\n'), doc.category, d.learned ?? {}); }
      if (Array.isArray(tags)) doc.tags = tags.map((x) => String(x).slice(0, 40)).filter(Boolean).slice(0, 20);
      doc.updatedAt = now(); await save();
      return pub(doc);
    },
    /** Documents by category, tag, correspondent or a date range (their own dates). */
    find({ category, tag, correspondent, from, to } = {}) {
      return load().documents.filter((x) => (!category || x.category === category) && (!tag || x.tags?.includes(tag)) && (!correspondent || new RegExp(correspondent.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(x.correspondent ?? ''))
        && (!from || (x.dates ?? []).some((dt) => dt >= from)) && (!to || (x.dates ?? []).some((dt) => dt <= to))).map(pub);
    },
    /** Deletes a document: its record, its passages and its managed copy. */
    async remove(id) {
      const d = load(), doc = d.documents.find((x) => x.id === id);
      if (!doc) return false;
      d.documents = d.documents.filter((x) => x.id !== id); d.chunks = d.chunks.filter((c) => c.doc !== id);
      await save();
      await files.remove(doc.stored).catch(() => {});
      return true;
    },
    text: (id) => load().chunks.filter((c) => c.doc === id).sort((a, b) => a.seq - b.seq).map((c) => c.text).join('\n\n'),
    /** The best passages for a query across all documents (BM25 over passages), at most `limit`. */
    search(query, { limit = 5, onlyDoc = null } = {}) {
      const q = [...new Set(tokens(query))];
      const all = load().chunks, n = all.length;
      if (!q.length || !n) return [];
      const df = Object.fromEntries(q.map((t) => [t, all.filter((c) => c.tf[t]).length]));
      const scored = [];
      for (const c of all) {
        if (onlyDoc && c.doc !== onlyDoc) continue;
        let s = 0;
        for (const t of q) { const f = c.tf[t]; if (!f) continue; const d = df[t] || 1; s += Math.log(1 + (n - d + 0.5) / (d + 0.5)) * (f * 2.2) / (f + 1.2); }
        if (s > 0) scored.push({ c, s });
      }
      const docs = new Map(load().documents.map((d) => [d.id, d]));
      return scored.sort((a, b) => b.s - a.s).slice(0, limit).map(({ c, s }) => ({ document: pub(docs.get(c.doc)), text: c.text, score: s, chunk: c.seq }));
    },
  };
}
