// CLU's brief, Test C: a mixed folder imported (folderimport.mjs into documents.mjs): PDF, Word, Excel, PowerPoint,
// Markdown, text, a picture (OCR: Windows' own engine on Windows; refused here with no engine, nothing invented);
// classification, search, exact duplicates noticed, secrets never searchable, hidden/system/unsupported skipped,
// the folder itself unchanged. Real files, the real library. Run: npm test
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { createDocuments } from '../documents.mjs';
import { folderAllowed, folderAsked, importFolder } from '../folderimport.mjs';

const ok = (m) => console.log(`  ok ${m}`);
function makeZip(files) {
  const locals = [], centrals = []; let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text), data = deflateRawSync(raw), n = Buffer.from(name);
    const crc = crc32(raw);
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(8, 8); l.writeUInt32LE(crc, 14); l.writeUInt32LE(data.length, 18); l.writeUInt32LE(raw.length, 22); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(off, 42);
    locals.push(l, n, data); centrals.push(c, n); off += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(centrals), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(Object.keys(files).length, 8); e.writeUInt16LE(Object.keys(files).length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, e]);
}
function crc32(b) { let c, crc = 0xffffffff; for (let n = 0; n < b.length; n++) { c = (crc ^ b[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
function makePdf(lines) {
  const content = `BT /F1 12 Tf 72 720 Td 14 TL ${lines.map((l) => `(${l.replace(/[()\\]/g, '\\$&')}) '`).join(' ')} ET`;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${content.length} >>\nstream\n${content}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length; out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
const w = (p, x) => (...a) => `<w:p><w:r><w:t>${a.join('')}</w:t></w:r></w:p>`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-folder-'));
const F = (rel, bytes) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, bytes); };
F('Invoices/invoice-2026-041.pdf', makePdf(['Northwind Supplies Ltd', 'INVOICE No. 2026-041', 'Invoice date: 4 February 2026', 'Steel brackets x 40', 'Amount due: GBP 1,240.00', 'Payment due within 30 days']));
F('Letters/landlord-letter.docx', makeZip({ '[Content_Types].xml': '<Types/>', 'word/document.xml': `<w:document><w:body>${w()('Dear Ms Patel,')}${w()('Re: the lease of 14 Harbour Row, Bristol')}${w()('Your rent review is due on 1 April 2026. Yours sincerely, Harbour Lettings')}</w:body></w:document>` }));
F('Finance/budget.xlsx', makeZip({ '[Content_Types].xml': '<Types/>', 'xl/sharedStrings.xml': '<sst><si><t>Item</t></si><si><t>Cost</t></si><si><t>Greenhouse heater</t></si><si><t>Seed trays</t></si></sst>',
  'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>189.5</v></c></row><row r="3"><c r="A3" t="s"><v>3</v></c><c r="B3"><v>24</v></c></row></sheetData></worksheet>' }));
F('Talks/allotment-talk.pptx', makeZip({ '[Content_Types].xml': '<Types/>', 'ppt/slides/slide1.xml': '<p:sld><a:t>Winter crops on the allotment</a:t></p:sld>', 'ppt/slides/slide2.xml': '<p:sld><a:t>Garlic goes in before the first frost</a:t></p:sld>' }));
F('notes.md', '# Wi-Fi and accounts\nRouter in the hall cupboard.\nWi-Fi password: Kettle!2026\napi_key = sk-live-9f8e7d6c5b4a39281706\nBins go out on Tuesday.\n');
F('receipts/corner-cafe.txt', 'Corner Cafe Ltd\nReceipt\nDate: 12 March 2026\nLatte £3.40\nTotal £3.40\nThank you');
F('receipts/copy of corner-cafe.txt', 'Corner Cafe Ltd\nReceipt\nDate: 12 March 2026\nLatte £3.40\nTotal £3.40\nThank you');
const sharp = (await import('sharp')).default;
F('receipts/shop-receipt.png', await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="420"><rect width="100%" height="100%" fill="white"/><g font-family="Arial, sans-serif" font-size="44" fill="black"><text x="40" y="80">GREENLEAF GARDEN CENTRE</text><text x="40" y="160">Receipt 14/03/2026</text><text x="40" y="240">Compost 3 x 4.50</text><text x="40" y="320">TOTAL 13.50</text></g></svg>')).png().toBuffer());
F('.hidden-secrets.txt', 'password: hunter2');
F('node_modules/pkg/readme.md', 'not a document');
F('setup.exe', Buffer.from('MZ not really'));
F('desktop.ini', '[.ShellClassInfo]');
const before = new Map(); const snap = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) snap(p); else before.set(p, createHash('sha256').update(fs.readFileSync(p)).digest('hex')); } }; snap(dir);

assert.equal(folderAsked('Import the folder C:\\Users\\asha\\Documents\\Receipts'), 'C:\\Users\\asha\\Documents\\Receipts');
assert.equal(folderAsked('import my documents from "D:\\Scans 2026"'), 'D:\\Scans 2026');
assert.equal(folderAsked('import this idea into the plan'), null);
assert.equal(folderAllowed(path.parse(dir).root).ok, false); assert.equal(folderAllowed(path.join(dir, 'nope')).ok, false);
ok('"import the folder <path>" read in the user\'s words; a whole drive or a missing folder refused');

let store = null; const blobs = new Map();
const D = createDocuments({ read: () => store, write: (d) => { store = JSON.parse(JSON.stringify(d)); }, files: { put: async (n, b) => blobs.set(n, b), remove: async (n) => blobs.delete(n) } });
const r = await importFolder(D, dir);
const byRel = Object.fromEntries(r.imported.map((x) => [x.rel.replace(/\\/g, '/'), x]));
console.log('  imported:', r.imported.map((x) => `${x.rel} (${x.type}, ${x.category ?? '-'}${x.ocr ? `, OCR ${x.ocr}` : ''}${x.removed ? `, removed ${JSON.stringify(x.removed)}` : ''})`).join('; '));
console.log('  duplicates:', JSON.stringify(r.duplicates), 'skipped:', JSON.stringify(r.skipped), 'unsupported:', r.unsupported, `in ${r.ms} ms`);
for (const k of ['Invoices/invoice-2026-041.pdf', 'Letters/landlord-letter.docx', 'Finance/budget.xlsx', 'Talks/allotment-talk.pptx', 'notes.md']) assert.ok(byRel[k], `${k} imported`);
const cafe = byRel['receipts/corner-cafe.txt'] ?? byRel['receipts/copy of corner-cafe.txt']; assert.ok(cafe, 'one of the two receipts imported');
assert.equal(byRel['Invoices/invoice-2026-041.pdf'].type, 'pdf'); assert.equal(byRel['Invoices/invoice-2026-041.pdf'].category, 'invoice');
assert.equal(byRel['Letters/landlord-letter.docx'].category, 'letter');
assert.equal(cafe.category, 'receipt');
assert.equal(r.duplicates.length, 1, 'the exact copy is noticed, not imported twice');
assert.ok(!r.imported.some((x) => /hidden|node_modules|setup\.exe|desktop\.ini/.test(x.rel)), 'hidden, system and program files skipped');
ok('PDF (an invoice), Word (a letter), Excel, PowerPoint, Markdown and a receipt imported and classified; the exact copy noticed; hidden, node_modules, .exe and desktop.ini skipped');

assert.match(D.search('steel brackets')[0]?.document?.name ?? '', /invoice-2026-041/); assert.match(D.search('rent review Harbour Row')[0]?.document?.name ?? '', /landlord-letter/);
assert.match(D.search('greenhouse heater')[0]?.document?.name ?? '', /budget/); assert.match(D.search('garlic frost')[0]?.document?.name ?? '', /allotment-talk/);
assert.deepEqual(D.search('Kettle'), []); assert.deepEqual(D.search('sk-live'), []); assert.match(D.search('bins Tuesday')[0]?.document?.name ?? '', /notes/);
assert.deepEqual(byRel['notes.md'].removed, { password: 1, token: 1 });
ok('each found by what it says (steel brackets, rent review, greenhouse heater, garlic); the password and the API key in the notes are not searchable');

const png = r.imported.find((x) => /shop-receipt/.test(x.rel)) ?? null, pngSkip = r.skipped.find((x) => /shop-receipt/.test(x.rel));
if (png) { assert.ok(png.ocr, 'read by OCR'); assert.match(D.search('compost')[0]?.document?.name ?? '', /shop-receipt/); ok(`the picture of a receipt read by ${png.ocr}: found by "compost", classified ${png.category}`); }
else { assert.ok(pngSkip && /OCR|text recognition|read text/i.test(pngSkip.why), JSON.stringify(pngSkip)); ok(`the picture of a receipt: no OCR engine here, so it was refused with a reason ("${pngSkip.why.slice(0, 80)}"), nothing invented`); }

const after = new Map(); const snap2 = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) snap2(p); else after.set(p, createHash('sha256').update(fs.readFileSync(p)).digest('hex')); } }; snap2(dir);
assert.deepEqual([...after], [...before], 'the folder is unchanged');
const again = await importFolder(D, dir);
assert.equal(again.imported.length, 0); assert.equal(again.duplicates.length, r.imported.length + 1);
ok('the folder itself unchanged (every file\'s SHA-256 the same); importing it again adds nothing (all noticed as already there)');
fs.rmSync(dir, { recursive: true, force: true });
console.log('folderimport tests: passed');
