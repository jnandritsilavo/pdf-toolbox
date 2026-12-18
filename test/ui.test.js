'use strict';
// Walks through every tool of the web app in jsdom. PDF.js and the canvas are replaced by small
// stand-ins (rendering is PDF.js's job); everything else, including pdf-lib and the engine, is real.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
let JSDOM;
let VirtualConsole;
try { ({ JSDOM, VirtualConsole } = require('jsdom')); } catch (e) { JSDOM = null; }
const APP = path.join(__dirname, '..');
const PHOTO = new Uint8Array(fs.readFileSync(path.join(APP, 'test/fixtures/photo-40x30.jpg')));
const SMALL = new Uint8Array(fs.readFileSync(path.join(APP, 'test/fixtures/small-8x6.jpg')));
const html = fs.readFileSync(path.join(APP, 'index.html'), 'utf8').replace(/<script[^>]*><\/script>/g, '');
test('web app: every tool works from start to finish', { skip: !JSDOM && 'run "npm install" first' }, async () => {
const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on('jsdomError', (e) => errors.push(e.message));
const dom = new JSDOM(html, { url: 'https://example.test/pdf-toolbox/', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole });
const w = dom.window;
w.console.error = (...a) => errors.push(a.join(' '));
w.eval(fs.readFileSync(path.join(APP, 'vendor/pdf-lib.min.js'), 'utf8'));
w.eval(fs.readFileSync(path.join(APP, 'pdf-toolbox.js'), 'utf8'));
const PDFLib = w.PDFLib;

// --- stubs
const readBlob = (b) => new Promise((res) => { const r = new w.FileReader(); r.onload = () => res(r.result); r.readAsArrayBuffer(b); });
w.Blob.prototype.arrayBuffer = function () { return readBlob(this); };
let urls = 0;
w.URL.createObjectURL = () => 'blob:https://example.test/' + (++urls);
w.URL.revokeObjectURL = () => {};
w.IntersectionObserver = class { constructor(cb) { this.cb = cb; } observe(el) { setTimeout(() => this.cb([{ isIntersecting: true, target: el }]), 0); } unobserve() {} };
w.createImageBitmap = async () => ({ width: 40, height: 30, close() {} });
w.HTMLCanvasElement.prototype.getContext = function () {
  return { fillRect() {}, drawImage() {}, getImageData: (x, y, ww, hh) => ({ data: new Uint8ClampedArray(ww * hh * 4) }), putImageData() {}, set fillStyle(v) {}, set imageSmoothingQuality(v) {} };
};
w.HTMLCanvasElement.prototype.toBlob = function (cb, type) { setTimeout(() => cb(new w.Blob([type === 'image/png' ? PNG : SMALL], { type })), 0); };
w.scrollTo = () => {};
w.HTMLAnchorElement.prototype.click = function () { downloads.push(this.getAttribute('download')); };
const downloads = [];
w.HTMLElement.prototype.scrollIntoView = () => {};
w.__pdfjs = {
  GlobalWorkerOptions: {},
  getDocument: ({ data }) => ({ promise: (async () => {
    const doc = await PDFLib.PDFDocument.load(data);
    return { numPages: doc.getPageCount(), destroy: async () => {}, getPage: async (i) => {
      const p = doc.getPage(i - 1);
      return { view: [0, 0, p.getWidth(), p.getHeight()], rotate: p.getRotation().angle, getViewport: ({ scale }) => ({ width: p.getWidth() * scale, height: p.getHeight() * scale }), render: () => ({ promise: Promise.resolve() }), cleanup() {} };
    } };
  })() })
};
// tiny PNG 1x1
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cfc0f01f0005000201a0f0a3b30000000049454e44ae426082', 'hex');

let src = fs.readFileSync(path.join(APP, 'app.js'), 'utf8')
  .replace(/^import \* as pdfjsLib from .*$/m, 'const pdfjsLib = window.__pdfjs;')
  .replace(/import\.meta\.url/g, "'https://example.test/pdf-toolbox/app.js'");
w.eval(src);
const $ = (s) => w.document.querySelector(s);
const $$ = (s) => [...w.document.querySelectorAll(s)];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 5000) { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return; await sleep(10); } throw new Error('Timeout: ' + what + ' | status=' + $('#status').textContent); }
const check = (cond, msg) => assert.ok(cond, msg);

const NodePDF = require('../vendor/pdf-lib.min.js');
async function pdf(sizes) {
  const d = await NodePDF.PDFDocument.create();
  for (const s of sizes) d.addPage(s);
  d.setTitle('Test title');
  return d.save();
}
function file(bytes, name, type) { return new w.File([bytes], name, { type }); }
async function go(id) { w.location.hash = '#/' + id; await sleep(20); }
async function add(files) {
  const input = $('#file-input');
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  input.dispatchEvent(new w.Event('change'));
  await until(() => !/Opening/.test($('#status').textContent), 'files opened');
}
async function runTool() {
  $('#run').click();
  await until(() => !$('#results').hidden || $('#status').classList.contains('error'), 'results');
  if ($('#status').classList.contains('error')) throw new Error('Tool error: ' + $('#status').textContent);
  return w.PdfToolboxApp.state.results;
}
const pages = async (bytes) => (await PDFLib.PDFDocument.load(bytes)).getPageCount();

  await sleep(20);
  check($$('.tool-card').length === 12, 'home shows 12 tools');

  await go('merge');
  check(!$('#tool').hidden && $('#tool-title').textContent === 'Merge PDF', 'merge page opens');
  check($('#options').hidden, 'no options before files');
  await add([file(await pdf([[100, 100], [100, 100]]), 'a.pdf', 'application/pdf'), file(await pdf([[200, 200]]), 'b.pdf', 'application/pdf'), file(PHOTO, 'photo.jpg', 'image/jpeg')]);
  check($$('.file-row').length === 3, 'three files listed');
  check(!$('#options').hidden, 'image page options shown when an image is present');
  $$('.file-row')[2].querySelectorAll('.icon-btn')[1].click(); // photo up
  check($$('.file-name')[1].textContent === 'photo.jpg', 'move up reorders');
  const pagesInput = $('.file-pages input'); pagesInput.value = '2'; pagesInput.dispatchEvent(new w.Event('input'));
  let r = await runTool();
  check(r.length === 1 && r[0].name === 'a_merged.pdf' && await pages(r[0].bytes) === 3, 'merge result has 3 pages');
  check($$('.result').length === 1 && $('.result a[download]').getAttribute('download') === 'a_merged.pdf', 'download link');

  await go('split');
  check(w.PdfToolboxApp.state.files.length === 0, 'files cleared when changing tool');
  await add([file(await pdf([[100, 100], [100, 100], [100, 100], [100, 100], [100, 100]]), 'five.pdf', 'application/pdf')]);
  await until(() => $$('.page-card img:not(.loading)').length === 5, 'thumbnails');
  $$('input[name="opt-mode"]')[1].click();
  check(!$('[data-key="every"]').hidden, 'pages-per-file field shown for "every"');
  r = await runTool();
  check(r.length === 3 && r[2].name === 'five_page-5.pdf', 'split every 2 -> 3 files');
  check(!!$$('#result-actions button').find((b) => /ZIP/.test(b.textContent)), 'zip button shown');
  $$('#result-actions button').find((b) => /ZIP/.test(b.textContent)).click();
  check(downloads.pop() === 'five_split.zip', 'zip download named after the file');

  await go('extract');
  await add([file(await pdf([[101, 100], [102, 100], [103, 100], [104, 100]]), 'four.pdf', 'application/pdf')]);
  $$('.page-card')[0].click(); $$('.page-card')[2].click();
  check($('#opt-pages').value === '1, 3', 'clicking pages fills the field');
  $$('.page-card')[3].dispatchEvent(new w.MouseEvent('click', { shiftKey: true }));
  check($('#opt-pages').value === '1, 3-4', 'shift-click selects a run');
  $('#opt-pages').value = '4, 2'; $('#opt-pages').dispatchEvent(new w.Event('input'));
  check($$('.page-card.selected').length === 2, 'typing updates selection');
  $('#opt-pages').value = '9'; $('#opt-pages').dispatchEvent(new w.Event('input'));
  check($('#opt-pages').getAttribute('aria-invalid') === 'true', 'invalid range flagged');
  $('#run').click(); await sleep(30);
  check($('#status').classList.contains('error'), 'invalid range blocks the run');
  $('#opt-pages').value = '4, 2'; $('#opt-pages').dispatchEvent(new w.Event('input'));
  r = await runTool();
  const ex = await PDFLib.PDFDocument.load(r[0].bytes);
  check(ex.getPages().map((p) => p.getWidth()).join() === '104,102', 'extract keeps typed order');

  await go('delete');
  await add([file(await pdf([[101, 100], [102, 100], [103, 100]]), 'd.pdf', 'application/pdf')]);
  $$('.page-card')[1].click();
  check($$('.page-card.dim').length === 1, 'pages to delete are dimmed');
  r = await runTool();
  check(await pages(r[0].bytes) === 2, 'delete removes one page');

  await go('rotate');
  await add([file(await pdf([[100, 100], [100, 100]]), 'r.pdf', 'application/pdf')]);
  r = await runTool();
  check((await PDFLib.PDFDocument.load(r[0].bytes)).getPages().every((p) => p.getRotation().angle === 90), 'rotate all pages right');

  await go('numbers');
  await add([file(await pdf([[300, 400], [300, 400]]), 'n.pdf', 'application/pdf')]);
  r = await runTool();
  check(r[0].name === 'n_numbered.pdf', 'page numbers');

  await go('watermark');
  await add([file(await pdf([[300, 400]]), 'w.pdf', 'application/pdf')]);
  r = await runTool();
  check(r[0].name === 'w_watermarked.pdf', 'watermark');

  await go('metadata');
  await add([file(await pdf([[300, 400]]), 'm.pdf', 'application/pdf')]);
  await until(() => $('#opt-title') && $('#opt-title').value === 'Test title', 'title prefilled');
  check(true, 'metadata fields prefilled');
  $('#opt-title').value = 'New'; $('#opt-title').dispatchEvent(new w.Event('input'));
  r = await runTool();
  check((await w.PdfToolbox.getInfo(r[0].bytes)).title === 'New', 'metadata saved');

  await go('compress');
  const big = await (async () => { const d = await NodePDF.PDFDocument.create(); const p = d.addPage([300, 300]); const img = await d.embedJpg(PHOTO); p.drawImage(img, { x: 0, y: 0, width: 100, height: 80 }); return d.save(); })();
  await add([file(big, 'photo.pdf', 'application/pdf')]);
  r = await runTool();
  check(r[0].bytes.length < big.length && /% smaller/.test($('#results-summary').textContent), 'compress (recommended) shrinks and reports');
  $$('input[name="opt-level"]')[3].click();
  check(!$('[data-key="gray"]').hidden, 'grayscale option for maximum');
  r = await runTool();
  check(await pages(r[0].bytes) === 1, 'compress (maximum) keeps page count');

  await go('images');
  await add([file(await pdf([[1, 1]]), 'x.pdf', 'application/pdf')]);
  check($('#status').classList.contains('error') && /needs pictures/.test($('#status').textContent), 'PDF refused by Images to PDF');
  await add([file(PHOTO, 'one.jpg', 'image/jpeg'), file(PNG, 'two.png', 'image/png'), file(Buffer.from('RIFF....WEBP'), 'three.webp', 'image/webp')]);
  check($$('.file-row').length === 3, 'webp converted through the canvas');
  r = await runTool();
  check(r.length === 1 && await pages(r[0].bytes) === 3, 'images to one PDF');
  $('#opt-separate').click();
  r = await runTool();
  check(r.length === 3, 'one PDF per image');

  await go('toimages');
  await add([file(await pdf([[100, 100], [100, 100], [100, 100]]), 'pics.pdf', 'application/pdf')]);
  r = await runTool();
  check(r.length === 3 && r[0].name === 'pics_page-1.jpg', 'pdf to jpg');
  $$('input[name="opt-format"]')[1].click();
  $('#opt-pages').value = '2'; $('#opt-pages').dispatchEvent(new w.Event('input'));
  r = await runTool();
  check(r.length === 1 && r[0].name === 'pics_page-2.png', 'pdf to png, one page');

  await go('organize');
  await add([file(await pdf([[101, 100], [102, 100], [103, 100]]), 'o.pdf', 'application/pdf'), file(PHOTO, 'p.jpg', 'image/jpeg')]);
  check($$('.page-card.org').length === 4, 'organizer shows all pages of all files');
  $$('.page-card.org')[0].querySelector('[title="Move right"]').click();
  $$('.page-card.org')[0].querySelector('[title="Rotate right"]').click();
  $$('.page-card.org')[2].querySelector('[title="Delete"]').click();
  $$('.list-tools button').find((b) => b.textContent === 'Add blank page').click();
  r = await runTool();
  const org = await PDFLib.PDFDocument.load(r[0].bytes);
  check(org.getPages().map((p) => Math.round(p.getWidth())).join() === '102,101,842,595' && org.getPage(0).getRotation().angle === 90, 'organize: order, rotation, delete, blank page');

  $$('#result-actions button').find((b) => /another tool/.test(b.textContent)).click();
  await sleep(30);
  check(!$('#carry').hidden && /o_organized\.pdf/.test($('#carry').textContent), 'result carried to the home page');
  await go('numbers');
  await until(() => w.PdfToolboxApp.state.files.length === 1, 'carried file loaded');
  check(w.PdfToolboxApp.state.files[0].name === 'o_organized.pdf', 'carried file opens in the next tool');

  check(errors.length === 0, 'no console errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  w.close();
});
