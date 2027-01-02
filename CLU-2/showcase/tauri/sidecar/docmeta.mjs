// CLU: what a document is, beyond its words (docs/documents/LIBRARY.md), for the documents archive (documents.mjs).
//
// - Secrets are removed before anything is indexed: passwords, API keys and tokens, private keys, recovery and backup
//   codes, seed phrases. They are never searchable, never in a passage a model can be given, and the document says
//   how many were removed. Passwords belong in an encrypted password manager (KeePass, Bitwarden), not here.
// - A category (receipt, invoice, bank statement, contract, letter, report, manual, certificate, medical, tax,
//   travel, academic, code, notes), from words that mark each kind, plus what the user's corrections taught it.
// - Dates, amounts with their currency (a receipt's total), the correspondent (who it is from), tags.
// - Text from Excel and PowerPoint files; from pictures by OCR: Windows' own OCR engine (Windows.Media.Ocr, part of
//   Windows: nothing downloaded), or Tesseract where it is installed. Only when a picture is imported.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// ---------------------------------------------------------------- secrets
const SECRET_LINES = [
  [/\b(?:password|passwd|pwd|passcode|pass phrase|passphrase|pin(?: code)?)\s*[:=]\s*\S.*$/gim, 'password'],
  [/\b(?:recovery|backup|2fa|two-factor|one-time)\s+(?:codes?|keys?)\b[^\n]*(?:\n[ \t]*(?=[A-Za-z0-9 -]*\d)[A-Za-z0-9]{4,}(?:[- ][A-Za-z0-9]{2,8})?[ \t]*(?=\n|$)){0,16}/gim, 'recovery codes'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, 'private key'],
  [/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{20,}\b|\bgh[pousr]_[A-Za-z0-9]{30,}\b|\bAKIA[0-9A-Z]{16}\b|\bxox[abpr]-[A-Za-z0-9-]{10,}\b|\bAIza[0-9A-Za-z_-]{35}\b|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, 'token'],
  [/\b(?:api[_ -]?key|secret|access[_ -]?token|auth[_ -]?token|client[_ -]?secret)\s*[:=]\s*(?!\[)\S+/gi, 'token'],
  [/\b(?:seed|mnemonic|recovery) phrase\b[^\n]*\n?(?:\s*(?:\d+\.\s*)?[a-z]{3,8}){12,24}/gi, 'seed phrase'],
];
/** The text with every secret replaced by "[secret removed]", and what was found. */
export function redactSecrets(text) {
  let t = String(text ?? ''); const found = {};
  for (const [re, kind] of SECRET_LINES) t = t.replace(re, () => { found[kind] = (found[kind] ?? 0) + 1; return `[${kind} removed]`; });
  return { text: t, removed: found, count: Object.values(found).reduce((a, b) => a + b, 0) };
}

// ---------------------------------------------------------------- category
export const CATEGORIES = {
  receipt: /\b(receipt|total|subtotal|vat|gst|tax|change due|cash|card ending|thank you for (your )?(purchase|shopping)|qty|item)\b/gi,
  invoice: /\b(invoice|bill to|due date|amount due|payment terms|invoice (no|number)|remit)\b/gi,
  'bank statement': /\b(statement|opening balance|closing balance|account number|sort code|iban|transactions?|debit|credit)\b/gi,
  contract: /\b(agreement|contract|parties|hereby|terms and conditions|clause|signed|termination|liability|obligations)\b/gi,
  letter: /\b(dear|yours (sincerely|faithfully)|kind regards|best regards|to whom it may concern)\b/gi,
  report: /\b(report|summary|findings|conclusion|introduction|methodology|results|analysis)\b/gi,
  manual: /\b(manual|instructions|installation|troubleshooting|warranty|safety|step \d|user guide)\b/gi,
  certificate: /\b(certificate|certify|certified|awarded|has completed|diploma)\b/gi,
  medical: /\b(patient|diagnosis|prescription|dosage|clinic|hospital|doctor|symptoms|mg\b|blood)\b/gi,
  tax: /\b(tax return|income tax|hmrc|irs|itr|pan\b|tds|assessment year|self assessment)\b/gi,
  travel: /\b(boarding pass|flight|itinerary|booking reference|check-in|hotel|reservation|departure|arrival|pnr)\b/gi,
  academic: /\b(abstract|references|university|thesis|journal|et al\.|doi|lecture|assignment|semester)\b/gi,
  code: /(\bfunction\b|\bconst\b|\bimport\b|\bdef\b|\bclass\b|=>|\{\s*$)/gm,
  notes: /\b(todo|notes?|reminder|ideas?|meeting)\b/gi,
};
/** The best category (with a confidence) from the words, plus the learned weights: { category, confidence, scores }. */
export function classify(text, { learned = {} } = {}) {
  const t = String(text ?? '').slice(0, 60_000), words = Math.max(50, (t.match(/\S+/g) ?? []).length);
  const scores = {};
  const hits = {};
  for (const [k, re] of Object.entries(CATEGORIES)) { hits[k] = (t.match(re) ?? []).length; scores[k] = (hits[k] / words) * 100; }
  // Corrections: each learned word for a category that is in this document adds to it.
  const toks = new Set((t.toLowerCase().match(/\p{L}{4,}/gu) ?? []));
  for (const [k, ws] of Object.entries(learned)) for (const [w, n] of Object.entries(ws)) if (toks.has(w)) scores[k] = (scores[k] ?? 0) + Math.min(3, n) * 1.5;
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const [best, s1] = ranked[0] ?? ['other', 0], s2 = ranked[1]?.[1] ?? 0;
  // One matching word is not enough (a budget's "Item" column is no receipt), unless corrections taught it.
  if (s1 < 0.8 || ((hits[best] ?? 0) < 2 && !learned[best])) return { category: 'other', confidence: 0, scores };
  return { category: best, confidence: +Math.min(1, (s1 - s2) / s1 + 0.2).toFixed(2), scores };
}
/** What a correction teaches: the document's distinctive words, for its corrected category. */
export function learnFrom(text, category, learned = {}) {
  const counts = {};
  for (const w of String(text).toLowerCase().match(/\p{L}{4,}/gu) ?? []) counts[w] = (counts[w] ?? 0) + 1;
  const top = Object.entries(counts).filter(([w]) => !STOP.has(w)).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([w]) => w);
  const next = { ...learned, [category]: { ...(learned[category] ?? {}) } };
  for (const w of top) next[category][w] = (next[category][w] ?? 0) + 1;
  return next;
}
const STOP = new Set(['this', 'that', 'with', 'from', 'have', 'your', 'will', 'been', 'were', 'they', 'their', 'there', 'which', 'about', 'would', 'these', 'other', 'into', 'more', 'some', 'what', 'when', 'than', 'then', 'them', 'only', 'also', 'such', 'each', 'page']);

// ---------------------------------------------------------------- dates, amounts, correspondent, tags
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
export function extractDates(text) {
  const t = String(text ?? ''), out = new Set();
  const add = (y, m, d) => { y = +y; m = +m; d = +d; if (y < 100) y += 2000; if (y > 1900 && y < 2200 && m >= 1 && m <= 12 && d >= 1 && d <= 31) out.add(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`); };
  for (const m of t.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) add(m[1], m[2], m[3]);
  for (const m of t.matchAll(/\b(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})\b/g)) add(m[3], m[2], m[1]); // day first (as in most of the world)
  for (const m of t.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.?,?\s+(\d{4})\b/gi)) add(m[3], MONTHS.findIndex((x) => x.startsWith(m[2].toLowerCase().slice(0, 3))) + 1, m[1]);
  for (const m of t.matchAll(/\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.?\s+(\d{1,2}),?\s+(\d{4})\b/gi)) add(m[3], MONTHS.findIndex((x) => x.startsWith(m[1].toLowerCase().slice(0, 3))) + 1, m[2]);
  return [...out].sort();
}
const CUR = { '$': 'USD', '£': 'GBP', '€': 'EUR', '₹': 'INR', '¥': 'JPY', 'Rs': 'INR', 'Rs.': 'INR', USD: 'USD', GBP: 'GBP', EUR: 'EUR', INR: 'INR' };
export function extractAmounts(text) {
  const out = [];
  for (const m of String(text ?? '').matchAll(/(?:(total|amount due|balance due|grand total|subtotal|paid)\s*:?\s*)?(\$|£|€|₹|¥|Rs\.?|USD|GBP|EUR|INR)\s?(\d{1,3}(?:[,\s]\d{3})*(?:\.\d{2})?|\d+(?:\.\d{2})?)\b/gi)) {
    out.push({ amount: Number(m[3].replace(/[,\s]/g, '')), currency: CUR[m[2]] ?? CUR[m[2].replace('.', '')] ?? m[2], label: m[1]?.toLowerCase() ?? null });
  }
  return out;
}
/** The total: the labelled total if there is one, else the largest amount (a receipt's total is usually both). */
export const totalOf = (amounts) => amounts.find((a) => /total|amount due|balance due/.test(a.label ?? '')) ?? [...amounts].sort((a, b) => b.amount - a.amount)[0] ?? null;
export function extractCorrespondent(text, name = '') {
  const t = String(text ?? '');
  const from = /^\s*from\s*:\s*(.+)$/im.exec(t)?.[1];
  if (from) return from.replace(/<[^>]+>/, '').trim().slice(0, 80);
  const email = /\b[\w.+-]+@([\w-]+)\.[\w.]+\b/.exec(t)?.[1];
  // A company-like first line (a receipt's shop name, a letterhead).
  const head = t.split('\n').map((l) => l.trim()).find((l) => l.length > 2 && l.length < 60 && /\p{L}/u.test(l) && !/^(invoice|receipt|statement|page|date)\b/i.test(l));
  if (/\b(ltd|limited|inc|llc|plc|gmbh|pvt|corp|co\.)\b/i.test(head ?? '')) return head.slice(0, 80);
  return email ? email[0].toUpperCase() + email.slice(1) : head?.slice(0, 80) ?? null;
}
/** Everything about a document's text: → { category, confidence, dates, amounts, total, correspondent, tags }. */
export function describeDocument(text, name = '', { learned = {} } = {}) {
  const c = classify(text, { learned });
  const dates = extractDates(text), amounts = extractAmounts(text), correspondent = extractCorrespondent(text, name);
  const tags = [c.category !== 'other' && c.category, ...new Set(dates.map((d) => d.slice(0, 4)))].filter(Boolean).slice(0, 8);
  return { category: c.category, confidence: c.confidence, dates: dates.slice(0, 20), amounts: amounts.slice(0, 20), total: totalOf(amounts), correspondent, tags };
}

// ---------------------------------------------------------------- more formats
const xmlText = (x) => String(x ?? '').replace(/<\/a:p>|<\/w:p>|<\/si>|<row[^>]*>/g, '\n').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();
/** An Excel workbook's text: each sheet's rows, shared strings resolved. zipEntry: documents.mjs's. */
export function xlsx(bytes, zipEntry) {
  const shared = [...(zipEntry(bytes, 'xl/sharedStrings.xml')?.toString('utf8') ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => xmlText(m[1]).replace(/\n/g, ' '));
  const sheets = [];
  for (let i = 1; i <= 50; i++) {
    const x = zipEntry(bytes, `xl/worksheets/sheet${i}.xml`)?.toString('utf8');
    if (!x) break;
    const rows = [...x.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((r) => [...r[1].matchAll(/<c([^>]*)>(?:<f>[\s\S]*?<\/f>)?(?:<v>([\s\S]*?)<\/v>|<is>([\s\S]*?)<\/is>)?<\/c>/g)].map((c) => (/t="s"/.test(c[1]) ? shared[Number(c[2])] ?? '' : c[3] ? xmlText(c[3]) : c[2] ?? '')).join(' | '));
    sheets.push(`Sheet ${i}\n${rows.filter((r) => r.replace(/[ |]/g, '')).join('\n')}`);
  }
  return sheets.join('\n\n');
}
/** A PowerPoint deck's text, slide by slide. */
export function pptx(bytes, zipEntry) {
  const out = [];
  for (let i = 1; i <= 500; i++) { const x = zipEntry(bytes, `ppt/slides/slide${i}.xml`)?.toString('utf8'); if (!x) break; out.push(`Slide ${i}\n${xmlText([...x.matchAll(/<a:t>([\s\S]*?)<\/a:t>|<\/a:p>/g)].map((m) => m[1] ?? '\n').join(' '))}`); }
  return out.join('\n\n');
}

// ---------------------------------------------------------------- OCR
const OCR_PS = `
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null=[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$null=[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics,ContentType=WindowsRuntime]
$asTask=([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function Await($op, $t) { $task=$asTask.MakeGenericMethod($t).Invoke($null, @($op)); $task.Wait(-1) | Out-Null; $task.Result }
$f=Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($args[0])) ([Windows.Storage.StorageFile])
$s=Await ($f.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$d=Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($s)) ([Windows.Graphics.Imaging.BitmapDecoder])
$b=Await ($d.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$e=[Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if (-not $e) { throw 'no OCR language installed' }
$r=Await ($e.RecognizeAsync($b)) ([Windows.Media.Ocr.OcrResult])
$r.Lines | ForEach-Object { $_.Text }
`;
const run = (cmd, args, ms) => new Promise((res) => execFile(cmd, args, { timeout: ms, windowsHide: true, maxBuffer: 8 << 20 }, (e, out) => res(e ? null : String(out))));
/** Text from a picture, or null when no OCR engine is on this computer. → { text, engine } | null */
export async function ocrImage(bytes, ext = 'png', { platform = process.platform, runFn = run } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-ocr-')), file = path.join(dir, `page.${ext}`);
  try {
    fs.writeFileSync(file, bytes);
    if (platform === 'win32') {
      const ps = path.join(dir, 'ocr.ps1'); fs.writeFileSync(ps, OCR_PS);
      const out = await runFn('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps, file], 60_000);
      if (out?.trim()) return { text: out.trim(), engine: 'Windows OCR' };
    }
    const out = await runFn('tesseract', [file, 'stdout'], 60_000);
    if (out?.trim()) return { text: out.trim(), engine: 'Tesseract' };
    return null;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
