// CLU's document library (docmeta.mjs in documents.mjs): secrets never indexed; category, dates, total and
// correspondent; corrections that teach; Excel and PowerPoint read; OCR for pictures (the Windows path simulated, no
// OCR engine is installed here); a near-duplicate noticed. Run: npm test
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { classify, describeDocument, extractAmounts, extractDates, ocrImage, redactSecrets } from '../docmeta.mjs';
import { createDocuments } from '../documents.mjs';

const ok = (m) => console.log(`  ok ${m}`);
function makeZip(files) {
  const locals = [], centrals = []; let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text)), n = Buffer.from(name), raw = Buffer.from(text);
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(8, 8); l.writeUInt32LE(data.length, 18); l.writeUInt32LE(raw.length, 22); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(off, 42);
    locals.push(l, n, data); centrals.push(c, n); off += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(centrals), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(Object.keys(files).length, 8); e.writeUInt16LE(Object.keys(files).length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, e]);
}
let store = null; const blobs = new Map();
let ocrCalls = 0;
const D = createDocuments({ read: () => store, write: (d) => { store = JSON.parse(JSON.stringify(d)); }, files: { put: async (n, b) => blobs.set(n, b), remove: async (n) => blobs.delete(n) },
  ocr: async () => { ocrCalls++; return { text: 'TESCO STORES LTD\n12/03/2026\nMilk £1.20\nBread £0.95\nTOTAL £2.15\nThank you for shopping', engine: 'Windows OCR' }; } });

// Secrets
const rec = `Corner Cafe Ltd\nReceipt\nDate: 12 March 2026\nLatte £3.40\nCroissant £2.10\nTotal £5.50\nCard ending 4242\nWi-Fi password: Kettle!2026\nYour recovery codes:\nAB12-CD34\nEF56-GH78\napi_key = sk-live-abcdefghijklmnopqrstuvwx\nThank you for your purchase`;
const r = redactSecrets(rec);
assert.deepEqual(r.removed, { password: 1, 'recovery codes': 1, token: 1 });
assert.doesNotMatch(r.text, /Kettle|AB12|EF56|sk-live/); assert.match(r.text, /Thank you for your purchase/, "ordinary lines after the codes kept");
const doc = await D.import('cafe.txt', Buffer.from(rec));
assert.deepEqual(D.search('Kettle'), [], 'the password is not searchable'); assert.deepEqual(D.search('AB12'), []); assert.doesNotMatch(D.text(doc.id), /Kettle|sk-live/);
assert.deepEqual(doc.secretsRemoved, { password: 1, 'recovery codes': 1, token: 1 });
ok('passwords, recovery codes and API keys removed before indexing: not searchable, not in any passage; the document says what was removed');
// What it is
assert.equal(doc.category, 'receipt'); assert.deepEqual(doc.dates, ['2026-03-12']); assert.deepEqual(doc.total, { amount: 5.5, currency: 'GBP', label: 'total' }); assert.equal(doc.correspondent, 'Corner Cafe Ltd');
assert.equal(classify('Dear Ms Rao, thank you for your letter. Yours sincerely, A. Kumar').category, 'letter');
assert.equal(classify('INVOICE No 42. Bill to: Acme. Amount due: $1,200.00. Due date 2026-04-01. Payment terms 30 days.').category, 'invoice');
assert.deepEqual(extractDates('on 2026-01-05, 7/2/2025 and March 3, 2024'), ['2024-03-03', '2025-02-07', '2026-01-05']);
assert.deepEqual(extractAmounts('Grand total: ₹1,299.00').map((a) => [a.amount, a.currency]), [[1299, 'INR']]);
ok('a receipt: category, date, total with currency, the shop; letters and invoices told apart; dates in several forms');
// Corrections teach
const memo = await D.import('memo.txt', Buffer.from('Quarterly harvest figures for the orchard cooperative: apples, pears, plums. Orchard yields by grower and by week, with the cooperative\'s notes.'));
const before = memo.category;
await D.correct(memo.id, { category: 'farm records' });
const memo2 = await D.import('memo2.txt', Buffer.from('Orchard cooperative harvest: apples and plums by grower, weekly yields, and the cooperative\'s remarks.'));
assert.equal(memo2.category, 'farm records', `learned from the correction (the first was "${before}")`);
assert.equal(D.find({ category: 'farm records' }).length, 2);
ok(`a correction teaches: a similar document is then put in the user's own category ("farm records", not "${before}")`);
// Excel and PowerPoint
const xl = makeZip({ '[Content_Types].xml': '<x/>', 'xl/sharedStrings.xml': '<sst><si><t>Module</t></si><si><t>Launched</t></si><si><t>Zarya</t></si></sst>', 'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>1998</v></c></row></sheetData></worksheet>' });
const x = await D.import('modules.xlsx', xl);
assert.match(D.text(x.id), /Module \| Launched[\s\S]*Zarya \| 1998/);
const pp = makeZip({ '[Content_Types].xml': '<x/>', 'ppt/slides/slide1.xml': '<p:sld><a:p><a:r><a:t>The ISS</a:t></a:r></a:p></p:sld>', 'ppt/slides/slide2.xml': '<p:sld><a:p><a:r><a:t>Zarya launched in 1998</a:t></a:r></a:p></p:sld>' });
const p = await D.import('deck.pptx', pp);
assert.match(D.text(p.id), /Slide 1[\s\S]*The ISS[\s\S]*Slide 2[\s\S]*Zarya launched in 1998/);
assert.equal(D.search('zarya').length >= 2, true);
ok('Excel (shared strings and numbers, row by row) and PowerPoint (slide by slide) read and searchable');
// Pictures by OCR
const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const pic = await D.import('receipt.png', png);
assert.equal(ocrCalls, 1); assert.equal(pic.ocr, 'Windows OCR'); assert.equal(pic.category, 'receipt'); assert.deepEqual(pic.total, { amount: 2.15, currency: 'GBP', label: 'total' });
const simulated = await ocrImage(png, 'png', { platform: 'win32', runFn: async (cmd, args) => (cmd === 'powershell' && args.includes('-File') ? 'Line one\nLine two' : null) });
assert.deepEqual(simulated, { text: 'Line one\nLine two', engine: 'Windows OCR' });
assert.equal(await ocrImage(png, 'png', { platform: 'linux', runFn: async () => null }), null, 'no engine: nothing made up');
ok('a picture of a receipt: OCR (Windows OCR, simulated here), then classified like any document; no OCR engine: refused, nothing invented');
// A near duplicate (the same receipt saved again)
const again = await D.import('cafe-copy.txt', Buffer.from(rec.replace('Thank you', 'Thanks, you')));
assert.equal(again.possibleDuplicateOf, doc.id);
ok('a near-duplicate (the same receipt saved again with a small change) is noticed; both kept');
console.log('document library tests: passed');
