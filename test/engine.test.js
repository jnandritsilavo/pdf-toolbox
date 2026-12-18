'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const PDFLib = require('../vendor/pdf-lib.min.js');
const T = require('../pdf-toolbox.js');

const { PDFDocument, PDFName, PDFRawStream, degrees } = PDFLib;
const fixture = (name) => new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', name)));
const PHOTO = fixture('photo-40x30.jpg');
const GRAY = fixture('gray-20x10.jpg');
const SMALL = fixture('small-8x6.jpg');

// --- helpers -----------------------------------------------------------------

/** A PDF whose pages have the given [width, height] sizes, each labelled with its number. */
async function makePdf(sizes, setup) {
  const doc = await PDFDocument.create();
  sizes.forEach((s, i) => {
    const page = doc.addPage(s);
    page.drawText('Page ' + (i + 1), { x: 20, y: 20, size: 12 });
  });
  if (setup) await setup(doc);
  return doc.save();
}

const load = (bytes) => PDFDocument.load(bytes, { updateMetadata: false });
const sizes = async (bytes) => (await load(bytes)).getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())]);
const rotations = async (bytes) => (await load(bytes)).getPages().map((p) => p.getRotation().angle);
const widths = async (bytes) => (await sizes(bytes)).map((s) => s[0]);

/** All content stream text of a page, inflated. */
async function pageContent(bytes, index) {
  const doc = await load(bytes);
  const page = doc.getPage(index);
  const contents = page.node.Contents();
  const refs = contents instanceof PDFLib.PDFArray ? contents.asArray() : [contents];
  return refs.map((r) => {
    const s = r instanceof PDFLib.PDFRef ? doc.context.lookup(r) : r;
    const raw = Buffer.from(s.getContents());
    const filter = s.dict.get(PDFName.of('Filter'));
    return filter ? zlib.inflateSync(raw).toString('latin1') : raw.toString('latin1');
  }).join('\n');
}

const hex = (text) => '<' + Buffer.from(text, 'latin1').toString('hex').toUpperCase() + '>';

/** Adds an EXIF block with the given orientation to a JPEG. */
function withOrientation(jpeg, value) {
  const tiff = Buffer.from([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, value, 0, 0, 0, 0, 0, 0, 0, 0]);
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, (payload.length + 2) >> 8, (payload.length + 2) & 0xff]), payload]);
  return new Uint8Array(Buffer.concat([Buffer.from(jpeg.subarray(0, 2)), app1, Buffer.from(jpeg.subarray(2))]));
}

/** A minimal valid PNG (RGBA, w x h, half transparent). */
function makePng(w, h) {
  const crcTable = [];
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; }
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const rows = [];
  for (let y = 0; y < h; y++) {
    rows.push(Buffer.from([0]));
    for (let x = 0; x < w; x++) rows.push(Buffer.from([200, 30, 30, x < w / 2 ? 255 : 0]));
  }
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]));
}

/** A hand-written PDF that declares encryption. */
function encryptedPdf() {
  const body = [
    '%PDF-1.4',
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >> endobj',
    '4 0 obj << /Filter /Standard /V 1 /R 2 /O <00> /U <00> /P -4 >> endobj',
    'trailer << /Root 1 0 R /Encrypt 4 0 R /Size 5 >>',
    '%%EOF'
  ].join('\n');
  return new Uint8Array(Buffer.from(body, 'latin1'));
}

// --- detection and helpers ------------------------------------------------------

test('detectType recognises PDF, JPEG and PNG', async () => {
  assert.equal(T.detectType(await makePdf([[100, 100]])), 'pdf');
  assert.equal(T.detectType(PHOTO), 'jpg');
  assert.equal(T.detectType(makePng(2, 2)), 'png');
  assert.equal(T.detectType(new Uint8Array([1, 2, 3, 4, 5])), null);
  // Some PDFs have junk before the header
  assert.equal(T.detectType(new Uint8Array(Buffer.from('\r\n%PDF-1.7\n'))), 'pdf');
});

test('formatBytes and baseName', () => {
  assert.equal(T.formatBytes(999), '999 B');
  assert.equal(T.formatBytes(1500), '1.5 KB');
  assert.equal(T.formatBytes(250000), '250 KB');
  assert.equal(T.formatBytes(2500000), '2.50 MB');
  assert.equal(T.baseName('C:\\docs\\Report 2024.final.pdf'), 'Report 2024.final');
  assert.equal(T.baseName('scan'), 'scan');
  assert.equal(T.baseName(''), 'document');
});

// --- page ranges ----------------------------------------------------------------

test('parsePageRanges understands lists, ranges and keywords', () => {
  assert.deepEqual(T.parsePageRanges('1-3, 5', 10), [0, 1, 2, 4]);
  assert.deepEqual(T.parsePageRanges('8-', 10), [7, 8, 9]);
  assert.deepEqual(T.parsePageRanges('-3', 10), [0, 1, 2]);
  assert.deepEqual(T.parsePageRanges('5 - 3', 10), [4, 3, 2]);
  assert.deepEqual(T.parsePageRanges('last', 4), [3]);
  assert.deepEqual(T.parsePageRanges('2-last', 4), [1, 2, 3]);
  assert.deepEqual(T.parsePageRanges('odd', 5), [0, 2, 4]);
  assert.deepEqual(T.parsePageRanges('even', 5), [1, 3]);
  assert.deepEqual(T.parsePageRanges('', 3), [0, 1, 2]);
  assert.deepEqual(T.parsePageRanges('all', 3), [0, 1, 2]);
  assert.deepEqual(T.parsePageRanges('3;1', 3), [2, 0]);
  assert.deepEqual(T.parsePageRanges('1 3', 3), [0, 2]);
});

test('parsePageRanges rejects pages that do not exist', () => {
  assert.throws(() => T.parsePageRanges('0', 5), /Page 0 does not exist/);
  assert.throws(() => T.parsePageRanges('2-9', 5), /Page 9 does not exist: the document has 5 pages/);
  assert.throws(() => T.parsePageRanges('abc', 5), /not a valid page/);
  assert.throws(() => T.parsePageRanges('1--2', 5), /not a valid page/);
  assert.throws(() => T.parsePageRanges('even', 1), /no even pages/);
  assert.throws(() => T.parsePageRanges('1', 0), (e) => e.code === 'NO_PAGES');
});

test('parseRangeGroups keeps each part apart; formatPageRanges compacts', () => {
  assert.deepEqual(T.parseRangeGroups('1-2, 3, 4-', 5), [[0, 1], [2], [3, 4]]);
  assert.equal(T.formatPageRanges([0, 1, 2, 4, 6, 7]), '1-3, 5, 7-8');
  assert.equal(T.formatPageRanges([]), '');
  const text = T.formatPageRanges([2, 3, 4, 9]);
  assert.deepEqual(T.parsePageRanges(text, 10), [2, 3, 4, 9]);
});

// --- merge and assemble ---------------------------------------------------------

test('merge joins PDFs and images in order', async () => {
  const a = await makePdf([[100, 200], [101, 200]]);
  const b = await makePdf([[300, 200]]);
  const out = await T.merge([{ bytes: a }, { bytes: PHOTO }, { bytes: b }], { image: { size: 'a4' } });
  assert.deepEqual(await sizes(out), [[100, 200], [101, 200], [842, 595], [300, 200]]);
  assert.equal(T.detectType(out), 'pdf');
});

test('merge takes page ranges and rotation per file', async () => {
  const a = await makePdf([[100, 100], [101, 100], [102, 100]]);
  const b = await makePdf([[200, 100], [201, 100]]);
  const out = await T.merge([{ bytes: a, pages: '3, 1' }, { bytes: b, pages: '2', rotate: 90 }]);
  assert.deepEqual(await widths(out), [102, 100, 201]);
  assert.deepEqual(await rotations(out), [0, 0, 90]);
});

test('merge refuses files that are not PDF or images', async () => {
  await assert.rejects(T.merge([{ bytes: new Uint8Array([1, 2, 3, 4]) }]), /Unsupported file type/);
});

test('assemble supports repeated pages, blank pages and added rotation', async () => {
  const a = await makePdf([[100, 100], [110, 100]], (doc) => doc.getPage(1).setRotation(degrees(90)));
  const out = await T.assemble([{ bytes: a }], [
    { source: 0, page: 1, rotate: 90 },
    { blank: true, size: [50, 60] },
    { source: 0, page: 1 },
    { source: 0, page: 0, rotate: -90 }
  ]);
  assert.deepEqual(await sizes(out), [[110, 100], [50, 60], [110, 100], [100, 100]]);
  assert.deepEqual(await rotations(out), [180, 0, 90, 270]);
  const doc = await load(out);
  const refs = doc.getPages().map((p) => p.ref.toString());
  assert.equal(new Set(refs).size, 4, 'each page is its own object');
});

test('assemble reports a page that does not exist', async () => {
  const a = await makePdf([[100, 100]]);
  await assert.rejects(T.assemble([{ bytes: a }], [{ source: 0, page: 3 }]), /Page 4 does not exist/);
  await assert.rejects(T.assemble([{ bytes: a }], []), /no pages/);
});

// --- images ---------------------------------------------------------------------

test('imagesToPdf: A4 follows each image, or the chosen orientation', async () => {
  const tall = withOrientation(PHOTO, 6); // 40x30 stored, shown 30x40
  const auto = await T.imagesToPdf([{ bytes: PHOTO }, { bytes: tall }], { size: 'a4' });
  assert.deepEqual(await sizes(auto), [[842, 595], [595, 842]]);
  const portrait = await T.imagesToPdf([{ bytes: PHOTO }], { size: 'letter', orientation: 'portrait' });
  assert.deepEqual(await sizes(portrait), [[612, 792]]);
});

test('imagesToPdf: page the size of the image, with margin', async () => {
  const out = await T.imagesToPdf([{ bytes: PHOTO }, { bytes: makePng(10, 20) }], { size: 'fit', margin: 10 });
  const m = 2 * 10 * 72 / 25.4;
  assert.deepEqual(await sizes(out), [[Math.round(30 + m), Math.round(22.5 + m)], [Math.round(7.5 + m), Math.round(15 + m)]]);
});

test('imagesToPdf draws rotated photos upright', async () => {
  const out = await T.imagesToPdf([{ bytes: withOrientation(PHOTO, 6) }], { size: 'fit' });
  const content = await pageContent(out, 0);
  // Moved to the top-left corner, then turned a quarter clockwise (cos = 0, sin = -1)
  assert.match(content, /1 0 0 1 0 30 cm\s+(\S+) -1 1 (\S+) 0 0 cm/);
  const [, a, d] = /(\S+) -1 1 (\S+) 0 0 cm/.exec(content);
  assert.ok(Math.abs(Number(a)) < 1e-9 && Math.abs(Number(d)) < 1e-9);
});

test('images and PDFs inside a larger buffer (such as a Node.js Buffer) are read correctly', async () => {
  const within = (bytes) => { const big = new Uint8Array(bytes.length + 64); big.set(bytes, 32); return big.subarray(32, 32 + bytes.length); };
  const out = await T.imagesToPdf([{ bytes: within(PHOTO) }], { size: 'fit' });
  assert.deepEqual(await sizes(out), [[30, 23]]);
  const merged = await T.merge([{ bytes: within(out) }, { bytes: within(SMALL) }]);
  assert.equal((await sizes(merged)).length, 2);
});

test('jpegOrientation reads EXIF, defaults to 1', () => {
  assert.equal(T.jpegOrientation(PHOTO), 1);
  for (const v of [3, 6, 8]) assert.equal(T.jpegOrientation(withOrientation(PHOTO, v)), v);
  assert.equal(T.jpegOrientation(new Uint8Array([0xff, 0xd8, 0xff])), 1);
});

// --- page operations ------------------------------------------------------------

test('extractPages keeps only the chosen pages, in the typed order', async () => {
  const a = await makePdf([[100, 100], [101, 100], [102, 100], [103, 100]]);
  assert.deepEqual(await widths(await T.extractPages(a, '4, 1-2')), [103, 100, 101]);
});

test('removePages deletes pages and refuses to delete them all', async () => {
  const a = await makePdf([[100, 100], [101, 100], [102, 100]]);
  assert.deepEqual(await widths(await T.removePages(a, '2')), [100, 102]);
  assert.deepEqual(await widths(await T.removePages(a, '1, 3, 1')), [101]);
  await assert.rejects(T.removePages(a, 'all'), /cannot delete every page/);
});

test('removePages keeps document-level data such as properties', async () => {
  const a = await makePdf([[100, 100], [101, 100]], (doc) => doc.setTitle('Annual report'));
  const out = await T.removePages(a, '1');
  assert.equal((await T.getInfo(out)).title, 'Annual report');
});

test('rotatePages adds to the existing rotation', async () => {
  const a = await makePdf([[100, 100], [101, 100], [102, 100]], (doc) => doc.getPage(2).setRotation(degrees(270)));
  assert.deepEqual(await rotations(await T.rotatePages(a, 90)), [90, 90, 0]);
  assert.deepEqual(await rotations(await T.rotatePages(a, 180, '2')), [0, 180, 270]);
  assert.deepEqual(await rotations(await T.rotatePages(a, -90, '1')), [270, 0, 270]);
});

test('reorderPages follows the given order', async () => {
  const a = await makePdf([[100, 100], [101, 100], [102, 100]]);
  assert.deepEqual(await widths(await T.reorderPages(a, [2, 0, 1])), [102, 100, 101]);
  assert.deepEqual(await rotations(await T.reorderPages(a, [{ page: 1, rotate: 90 }])), [90]);
});

test('split: one file per page, every n pages, and custom ranges', async () => {
  const sizesList = [];
  for (let i = 0; i < 11; i++) sizesList.push([100 + i, 100]);
  const a = await makePdf(sizesList);
  const each = await T.split(a, { each: true }, 'Book.pdf');
  assert.equal(each.length, 11);
  assert.equal(each[0].name, 'Book_page-01.pdf');
  assert.equal(each[10].name, 'Book_page-11.pdf');
  assert.deepEqual(await widths(each[3].bytes), [103]);

  const every = await T.split(a, { every: 4 }, 'Book.pdf');
  assert.deepEqual(every.map((p) => p.name), ['Book_pages-01-04.pdf', 'Book_pages-05-08.pdf', 'Book_pages-09-11.pdf']);
  assert.deepEqual(await widths(every[2].bytes), [108, 109, 110]);

  const ranges = await T.split(a, { ranges: '1-2, 7, 10-' }, 'Book.pdf');
  assert.deepEqual(ranges.map((p) => p.pages), [[0, 1], [6], [9, 10]]);
  await assert.rejects(T.split(a, { every: 0 }), /how many pages/);
});

// --- stamping -------------------------------------------------------------------

test('addPageNumbers writes the numbers in the chosen style', async () => {
  const a = await makePdf([[300, 400], [300, 400], [300, 400]]);
  const out = await T.addPageNumbers(a, { format: 'Page {n} of {total}' });
  assert.ok((await pageContent(out, 0)).includes(hex('Page 1 of 3')));
  assert.ok((await pageContent(out, 2)).includes(hex('Page 3 of 3')));
});

test('addPageNumbers: start number, skipped cover and page subset', async () => {
  const a = await makePdf([[300, 400], [300, 400], [300, 400], [300, 400]]);
  const out = await T.addPageNumbers(a, { format: '{n} / {total}', start: 5, skipFirst: true });
  assert.ok(!(await pageContent(out, 0)).includes(hex('5 / 7')));
  assert.ok((await pageContent(out, 1)).includes(hex('5 / 7')));
  assert.ok((await pageContent(out, 3)).includes(hex('7 / 7')));
  const some = await T.addPageNumbers(a, { pages: '3-4' });
  assert.ok(!(await pageContent(some, 1)).includes(hex('1')));
  assert.ok((await pageContent(some, 2)).includes(hex('1')));
});

test('addPageNumbers places the text upright on rotated pages', async () => {
  const a = await makePdf([[300, 400]], (doc) => doc.getPage(0).setRotation(degrees(90)));
  const out = await T.addPageNumbers(a, { position: 'bottom-left', margin: 10 });
  const content = await pageContent(out, 0);
  // Rotated 90 degrees counter-clockwise in page space: matrix 0 1 -1 0 x y
  const m = /(\S+) 1 -1 (\S+) ([\d.]+) ([\d.]+) Tm/.exec(content);
  assert.ok(m, 'text matrix with a 90 degree rotation');
  // Bottom-left as seen on screen = page's lower-right corner region: x near the right edge, y near the margin
  const margin = 10 * 72 / 25.4;
  assert.ok(Math.abs(Number(m[1])) < 1e-9 && Math.abs(Number(m[2])) < 1e-9);
  assert.ok(Math.abs(Number(m[3]) - (300 - margin)) < 0.01);
  assert.ok(Math.abs(Number(m[4]) - margin) < 0.01);
});

test('addWatermark stamps text and replaces characters the font lacks', async () => {
  const a = await makePdf([[300, 400], [500, 300]]);
  const out = await T.addWatermark(a, { text: 'Brouillon Ŝ 漢', pages: '2' });
  assert.ok(!(await pageContent(out, 0)).includes(hex('Brouillon')));
  assert.ok((await pageContent(out, 1)).includes(hex('Brouillon S ?')));
  await assert.rejects(T.addWatermark(a, { text: '   ' }), /watermark text/);
});

// --- metadata -------------------------------------------------------------------

test('setMetadata sets, keeps and clears properties', async () => {
  const a = await makePdf([[100, 100]], (doc) => { doc.setTitle('Old'); doc.setAuthor('Someone'); doc.setSubject('Kept'); });
  const out = await T.setMetadata(a, { title: 'Nouveau titre', author: '' });
  const info = await T.getInfo(out);
  assert.equal(info.title, 'Nouveau titre');
  assert.equal(info.author, '');
  assert.equal(info.subject, 'Kept');
});

test('setMetadata removeAll leaves no document information', async () => {
  const a = await makePdf([[100, 100]], (doc) => { doc.setTitle('Secret'); doc.setProducer('Tool'); });
  const out = await T.setMetadata(a, { removeAll: true });
  const doc = await load(out);
  assert.equal(doc.context.trailerInfo.Info, undefined);
  assert.ok(!Buffer.from(out).toString('latin1').includes('Secret'));
});

test('getInfo reports pages as they are seen', async () => {
  const a = await makePdf([[100, 200], [300, 400]], (doc) => doc.getPage(1).setRotation(degrees(90)));
  const info = await T.getInfo(a);
  assert.equal(info.pageCount, 2);
  assert.deepEqual(info.pages[1], { width: 400, height: 300, rotation: 90 });
});

// --- errors ---------------------------------------------------------------------

test('encrypted and broken files give clear errors', async () => {
  await assert.rejects(T.getInfo(encryptedPdf()), (e) => e.code === 'ENCRYPTED' && /password-protected/.test(e.message));
  await assert.rejects(T.rotatePages(PHOTO, 90), (e) => e.code === 'NOT_PDF');
});

// --- compression ----------------------------------------------------------------

async function pdfWithPhoto(extra) {
  return makePdf([[300, 300]], async (doc) => {
    const img = await doc.embedJpg(PHOTO);
    doc.getPage(0).drawImage(img, { x: 10, y: 10, width: 200, height: 150 });
    if (extra) extra(doc);
  });
}

function jpegStreams(doc) {
  return doc.context.enumerateIndirectObjects().map((p) => p[1])
    .filter((o) => o instanceof PDFRawStream && String(o.dict.get(PDFName.of('Filter'))) === '/DCTDecode');
}

test('compress re-encodes photos when it makes them smaller', async () => {
  const a = await pdfWithPhoto();
  const seen = [];
  const r = await T.compress(a, {
    recodeJpeg: async (bytes, info) => { seen.push(info); return { bytes: SMALL, width: 8, height: 6, components: 3 }; }
  });
  assert.deepEqual(seen, [{ width: 40, height: 30, components: 3, keepColorSpace: false }]);
  assert.equal(r.imagesTotal, 1);
  assert.equal(r.imagesRecoded, 1);
  assert.ok(r.size < r.originalSize);
  const doc = await load(r.bytes);
  const [img] = jpegStreams(doc);
  assert.equal(img.dict.get(PDFName.of('Width')).asNumber(), 8);
  assert.equal(img.dict.get(PDFName.of('Height')).asNumber(), 6);
  assert.equal(img.getContents().length, SMALL.length);
});

test('compress keeps a photo when re-encoding does not help', async () => {
  const a = await pdfWithPhoto();
  const r = await T.compress(a, { recodeJpeg: async () => ({ bytes: PHOTO, width: 40, height: 30 }) });
  assert.equal(r.imagesRecoded, 0);
  const r2 = await T.compress(a, { recodeJpeg: async () => { throw new Error('cannot decode'); } });
  assert.equal(r2.imagesRecoded, 0);
});

test('compress converts a gray photo to RGB colour space when the browser returns colour', async () => {
  const a = await makePdf([[300, 300]], async (doc) => {
    const img = await doc.embedJpg(GRAY);
    doc.getPage(0).drawImage(img, { x: 0, y: 0, width: 100, height: 50 });
  });
  const r = await T.compress(a, { recodeJpeg: async (b, info) => { assert.equal(info.components, 1); return { bytes: SMALL, width: 8, height: 6, components: 3 }; } });
  const [img] = jpegStreams(await load(r.bytes));
  assert.equal(String(img.dict.get(PDFName.of('ColorSpace'))), '/DeviceRGB');
});

test('compress drops objects nothing uses', async () => {
  const junk = new Uint8Array(50000).fill(65);
  const a = await pdfWithPhoto((doc) => { doc.context.register(doc.context.stream(junk)); });
  const r = await T.compress(a);
  assert.ok(r.unusedRemoved >= 1);
  assert.ok(r.size < r.originalSize - 40000);
  assert.deepEqual(await sizes(r.bytes), [[300, 300]]);
});

test('compress returns the original when nothing can be gained', async () => {
  const a = await makePdf([[100, 100]]);
  const once = (await T.compress(a)).bytes;
  const r = await T.compress(once);
  assert.equal(r.unchanged, true);
  assert.equal(r.bytes, once);
});

test('compress can remove document properties', async () => {
  const a = await pdfWithPhoto((doc) => doc.setAuthor('Hidden Author'));
  const r = await T.compress(a, { removeMetadata: true });
  assert.equal((await T.getInfo(r.bytes)).author, '');
});

test('picturesToPdf makes one page per picture at the given size', async () => {
  const out = await T.picturesToPdf([{ bytes: PHOTO, width: 595, height: 842 }, { bytes: makePng(4, 4), width: 200, height: 100 }]);
  assert.deepEqual(await sizes(out), [[595, 842], [200, 100]]);
  await assert.rejects(T.picturesToPdf([]), /no pages/);
});

// --- zip ------------------------------------------------------------------------

test('crc32 matches the standard value', () => {
  assert.equal(T.crc32(new Uint8Array(Buffer.from('hello'))), 0x3610a686);
  assert.equal(T.crc32(new Uint8Array(0)), 0);
});

test('createZip writes a readable archive with unique UTF-8 names', () => {
  const files = [
    { name: 'a.pdf', bytes: new Uint8Array([1, 2, 3]) },
    { name: 'a.pdf', bytes: new Uint8Array([4, 5]) },
    { name: 'résumé/1.pdf', bytes: new Uint8Array(0) }
  ];
  const zip = Buffer.from(T.createZip(files, new Date(2026, 11, 18, 10, 30, 0)));
  const end = zip.length - 22;
  assert.equal(zip.readUInt32LE(end), 0x06054b50);
  assert.equal(zip.readUInt16LE(end + 10), 3);
  let at = zip.readUInt32LE(end + 16);
  const names = [];
  for (let i = 0; i < 3; i++) {
    assert.equal(zip.readUInt32LE(at), 0x02014b50);
    const nameLen = zip.readUInt16LE(at + 28);
    const offset = zip.readUInt32LE(at + 42);
    const crc = zip.readUInt32LE(at + 16);
    const size = zip.readUInt32LE(at + 20);
    names.push(zip.subarray(at + 46, at + 46 + nameLen).toString('utf8'));
    // local header -> data
    assert.equal(zip.readUInt32LE(offset), 0x04034b50);
    const localName = zip.readUInt16LE(offset + 26);
    const data = zip.subarray(offset + 30 + localName, offset + 30 + localName + size);
    assert.deepEqual([...data], [...files[i].bytes]);
    assert.equal(crc, T.crc32(new Uint8Array(data)));
    at += 46 + nameLen;
  }
  assert.deepEqual(names, ['a.pdf', 'a (2).pdf', 'résumé_1.pdf']);
});
