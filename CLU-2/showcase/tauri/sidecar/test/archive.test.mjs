// CLU subsystem 2 (port of the original CLU's archive: historicaldate.mjs, archive.mjs, documents.mjs): dates read as
// the original does (its HistoryArchiveTest inputs and labels); names matched as it does; people kept as described,
// with possible duplicates said; a person's memories; the timeline; documents imported, refused when they should be,
// searched by passage; the search tool offered only when there are documents. Run: npm test
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { find as findDate, label, parse } from '../historicaldate.mjs';
import { createPeople, memoriesOf, nameScore, timeline } from '../archive.mjs';
import { MAX_BYTES, chunks, createDocuments, docx, quality, stem, typeOf } from '../documents.mjs';
import { createToolSet } from '../tooldefer.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const side = readFileSync(fileURLToPath(new URL('../sidekick.mjs', import.meta.url)), 'utf8');

// 1. Dates (the original's HistoryArchiveTest#approximateDatesAndRangesSurviveReopening, and DateParser's forms).
{
  for (const [raw, want] of [['March 2018', 'March 2018'], ['Around March 2018', 'around March 2018'], ['Somewhere between 2018 and 2019', 'between 2018 and 2019'],
    ['12 March 2018', '12 March 2018'], ['Date unknown', 'date unknown'], ['early 2019', 'roughly between January 2019 and April 2019'], ['2018-03-12', '12 March 2018'],
    ['March 12, 2018', '12 March 2018'], ['12/03/2018', '12 March 2018'], ['summer 2019', 'roughly between June 2019 and August 2019'],
    ['winter 2019', 'roughly between December 2019 and February 2020'], ['2018-2019', 'between 2018 and 2019'], ['in 2015', '2015'], ['about 2015', 'around 2015']])
    assert.equal(label(parse(raw)), want, raw);
  for (const raw of ['30 February 2018', 'the other day', 'last summer', 'from March to June 2019']) assert.equal(parse(raw), null, `${raw}: not guessed`);
  assert.deepEqual(parse('12 March 2018'), { precision: 'day', start: '2018-03-12', end: '2018-03-12', approximate: false }, 'stored as ISO days, never an instant');
  assert.equal(label(findDate('what happened in March 2018?')), 'March 2018');
  ok('dates read as the original does (its test inputs and labels); not guessed when not understood');
}

// 2. Names (Names.score): same, first or last name, spelling variant; never Leah for Riya.
{
  const cases = [['riya sharma', ['Riya Sharma'], 3], ['Riya', ['Riya Sharma'], 2], ['Sharma', ['Riya Sharma'], 2], ['Ash', ['Ashwin Rao', 'Ash'], 3],
    ['Sara', ['Sarah'], 1], ['Kristina', ['Christina'], 1], ['Priyaa', ['Priya'], 1], ['Leah', ['Riya'], 0], ['Sam', ['Samuel'], 0], ['Jon', ['John'], 0], ['Rená', ['Rena'], 3]];
  for (const [q, names, want] of cases) assert.equal(nameScore(q, names), want, `${q} / ${names}`);
  ok('names: same 3, first or last name 2, spelling variant 1 (Sara/Sarah, Kristina/Christina), never Leah for Riya');
}

// 3. People: kept as described; possible duplicates said, both kept; deleting leaves memories alone.
{
  let file = null;
  const P = createPeople({ read: () => file, write: (d) => { file = JSON.parse(JSON.stringify(d)); }, now: () => 5 });
  assert.equal((await P.save({ name: '  ' })).error, 'A person needs a name.');
  const riya = await P.save({ name: 'Riya Sharma', relation: 'friend from college', aliases: 'Riya, riya sharma, Ri', firstKnown: '2015' });
  assert.deepEqual(riya.person.aliases, ['Riya', 'Ri'], 'an alias equal to the name, or repeated, is dropped');
  assert.deepEqual(riya.possibleDuplicates, []);
  const again = await P.save({ name: 'Riya' });
  assert.deepEqual(again.possibleDuplicates, ['Riya Sharma'], 'said, and kept as a separate person');
  assert.equal(P.list().length, 2);
  assert.deepEqual(P.resolve('Riya').map((p) => p.name), ['Riya', 'Riya Sharma'], 'two equally good matches: ambiguous, both returned');
  assert.deepEqual(P.resolve('Sharma').map((p) => p.name), ['Riya Sharma']);
  const edited = await P.save({ id: riya.person.id, name: 'Riya Sharma', howWeMet: 'College fest' });
  assert.equal(edited.person.relation, 'friend from college', 'unchanged fields kept'); assert.equal(edited.person.howWeMet, 'College fest');
  assert.equal((await P.save({ id: 'pnope', name: 'X' })).error, 'That person is gone.');
  assert.equal(await P.remove(again.person.id), true); assert.equal(P.list().length, 1);
  assert.deepEqual(Object.keys(file), ['version', 'people']);
  ok('people: as described; aliases cleaned; possible duplicates said, both kept; resolved by name; deleted');
}

// 4. A person's memories, and the timeline (ArchiveService.memoriesOf, timeline).
{
  const facts = [
    { id: 'f1', text: 'Met Riya at the college fest', when: 'March 2015', createdAt: 3 },
    { id: 'f2', text: 'Lunch with Sam', people: ['Riya Sharma'], when: '12 June 2019', createdAt: 2 },
    { id: 'f3', text: 'Riyadh trip', when: '2017', createdAt: 1 },
    { id: 'f4', text: 'Likes tea', createdAt: 4 },
    { id: 'f5', text: 'From now on answer briefly', category: 'instruction', when: '2020', createdAt: 5 },
    { id: 'f6', text: 'Started guitar', when: 'around 2010', createdAt: 6 },
  ];
  const riya = { name: 'Riya Sharma', aliases: ['Riya'] };
  assert.deepEqual(memoriesOf(riya, facts).map((f) => f.id), ['f1', 'f2'], 'named in the text as a word, or in its people; oldest first; never "Riyadh"');
  assert.deepEqual(timeline(facts).map((f) => f.id), ['f6', 'f1', 'f3', 'f2'], 'dated only, oldest first; instructions aren\'t events');
  assert.deepEqual(timeline(facts, { person: riya }).map((f) => f.id), ['f1', 'f2']);
  assert.deepEqual(timeline(facts, { keyword: 'college fest' }).map((f) => f.id), ['f1']);
  assert.deepEqual(timeline(facts, { from: '2016-01-01', to: '2018-12-31' }).map((f) => f.id), ['f3']);
  ok('a person\'s memories (by name as a word, or listed); the timeline: dated, oldest first, by person, word or period');
}

// 5. Documents: import, refusals, extraction (text, HTML, Word, PDF), passages, search, delete.
{
  const dir = mkdtempSync(path.join(os.tmpdir(), 'clu-docs-'));
  let file = null;
  const D = createDocuments({ read: () => file, write: (d) => { file = JSON.parse(JSON.stringify(d)); },
    files: { put: (n, b) => fs.writeFile(path.join(dir, n), b), remove: (n) => fs.rm(path.join(dir, n), { force: true }) } });
  const txt = await D.import('notes.txt', Buffer.from('The battery lasted 412 cycles.\n\nCharging took two hours.'));
  assert.equal(txt.type, 'txt'); assert.ok(txt.chars > 30);
  const htm = await D.import('page.html', Buffer.from('<html><script>x()</script><p>Warranty: two&nbsp;years</p><p>Contact &amp; support</p></html>'));
  assert.equal(D.text(htm.id), 'Warranty: two years\n Contact & support', 'HTML: text only, entities read (the original\'s rule leaves the space after a line break)');
  // A real .docx (a zip with word/document.xml) and a real PDF, made here.
  const xml = '<w:document><w:body><w:p><w:r><w:t>Battery report</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Cells held </w:t></w:r><w:r><w:t>80% &amp; more.</w:t></w:r><w:r><w:tab/></w:r></w:p></w:body></w:document>';
  const zip = makeZip({ '[Content_Types].xml': '<x/>', 'word/document.xml': xml });
  assert.equal(docx(zip), 'Battery report\nCells held 80% & more.');
  const w = await D.import('Report.docx', zip);
  assert.equal(w.type, 'docx');
  const p = await D.import('warranty.pdf', makePdf('The warranty covers two years from purchase.'));
  assert.equal(p.type, 'pdf'); assert.match(D.text(p.id), /warranty covers two years/);
  // Refusals, each explained, nothing kept.
  const refuse = async (name, bytes, re) => { const before = readdirSync(dir).length; await assert.rejects(D.import(name, bytes), re); assert.equal(readdirSync(dir).length, before, `${name}: nothing kept`); };
  await refuse('empty.txt', Buffer.alloc(0), /empty/);
  await refuse('big.txt', { length: MAX_BYTES + 1, subarray: () => Buffer.alloc(0) }, /larger than 50 MB/);
  await refuse('tool.exe', Buffer.from('MZ'), /"exe" files aren't supported/);
  await refuse('photo.png', Buffer.from('x'), /no OCR/);
  await refuse('copy.txt', Buffer.from('The battery lasted 412 cycles.\n\nCharging took two hours.'), /already in your documents as "notes.txt"/);
  await refuse('bin.txt', Buffer.from([1, 2, 0, 3, 4]), /binary data/);
  await refuse('noise.txt', Buffer.from('§§§§¤¤¤¤¶¶¶¶©©©©®®®®'), /No readable text/);
  assert.equal(typeOf('x.pdf.txt', Buffer.from('%PDF-1.4')), 'pdf', 'a PDF by its signature');
  assert.ok(quality('Hello, world.') > 0.9 && quality('§¤¶©®') < 0.75);
  // Passages of about 900 characters at paragraph and sentence boundaries; search by passage (BM25).
  const long = Array.from({ length: 30 }, (_, i) => `Sentence ${i} about the solar inverter and its maintenance schedule.`).join(' ');
  const cs = chunks(`${long}\n\nShort tail paragraph.`);
  assert.ok(cs.length >= 2 && cs.every((c) => c.length <= 900 + 120), 'about 900 characters each');
  const hits = D.search('battery cycles');
  assert.equal(hits[0].document.name, 'notes.txt'); assert.match(hits[0].text, /412 cycles/);
  assert.equal(D.search('warranty years')[0].document.name, 'page.html', 'the shorter, denser passage first (BM25)');
  assert.deepEqual(D.search('the and of'), [], 'stopwords only: nothing');
  assert.deepEqual(['batteries', 'running', 'reported', 'cycles'].map(stem), ['battery', 'run', 'report', 'cycl'], 'the original\'s stemmer');
  // Delete: the record, the passages and the copy.
  assert.equal(await D.remove(txt.id), true);
  assert.ok(!readdirSync(dir).includes(txt.stored)); assert.ok(!D.search('battery cycles').some((h) => h.document.name === 'notes.txt'), 'its passages are gone (the Word report still says battery)');
  rmSync(dir, { recursive: true, force: true });
  ok('documents: text, HTML, Word and PDF read; empty, too large, unsupported, pictures, duplicates, binary and unreadable refused (nothing kept); passages; BM25 search; delete');
}

// 6. Search for documents: offered only when there are some; companions never get it.
{
  const tool = (name) => ({ name, description: name, parameters: {}, execute: async () => name });
  let have = false;
  const set = createToolSet([tool('read_file'), tool('search_documents'), tool('draw')], { hidden: (n) => n === 'search_documents' && !have });
  set.set({ words: 'x', local: false });
  assert.deepEqual(set.tools.map((t) => t.name), ['read_file', 'draw'], 'no documents: not offered (requests unchanged)');
  have = true; set.set({ words: 'x', local: false });
  assert.ok(set.tools.some((t) => t.name === 'search_documents'));
  set.set({ words: 'what does my warranty say', local: true });
  assert.ok(set.tools.find((t) => t.name === 'search_documents').parameters, 'asked about a document: in full');
  assert.match(side, /hidden: \(name, words = '', msgs = \[\]\) => \(name === 'search_documents' && documents\.list\(\)\.length === 0\)/);
  assert.ok(side.indexOf("name: 'search_documents'") < side.indexOf('const COMPANION_REFUSAL'), 'added before the companions\' guard wraps every tool');
  // Found by the run against the real sidecar: the request's tools were set after the request had started, so the agent
  // knew the previous request's tools ("Unknown tool: search_documents"; a deferred tool's short form run when it was
  // offered in full). Set first, and a new agent when the tools it can be offered change.
  assert.ok(side.indexOf('use.draw = toolSet.set(') < side.indexOf('const stream = convo?.companion ? convo.agent.prompt'), 'tools set before the request starts');
  assert.match(side, /if \(agent && agentTools !== toolsShown\(\)\) \{ agent = null;/);
  assert.match(side, /path\.join\(STORE_DIR, 'Documents'\)/); assert.match(side, /path\.join\(STORE_DIR, 'people\.json'\)/);
  ok('search_documents: offered only once there are documents; in full when asked about them; guarded for companions');
}
console.log('archive (subsystem 2) tests: passed');

function makeZip(files) {
  const locals = [], centrals = [];
  let off = 0;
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
function makePdf(text) {
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 144]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>'];
  const content = `BT /F1 14 Tf 20 100 Td (${text}) Tj ET`;
  objs.push(`<</Length ${content.length}>>stream\n${content}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>');
  let out = '%PDF-1.4\n'; const at = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj${o}endobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}
