/*!
 * PDF Toolbox engine — merge, split, reorder, rotate, stamp and shrink PDF files.
 * Runs in the browser (window.PdfToolbox, needs window.PDFLib) and in Node.js 18+.
 * MIT License.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./vendor/pdf-lib.min.js'));
  } else {
    root.PdfToolbox = factory(root.PDFLib);
  }
})(typeof self !== 'undefined' ? self : this, function (PDFLib) {
  'use strict';

  var PDFDocument = PDFLib.PDFDocument;
  var StandardFonts = PDFLib.StandardFonts;
  var PDFName = PDFLib.PDFName;
  var PDFNumber = PDFLib.PDFNumber;
  var PDFDict = PDFLib.PDFDict;
  var PDFArray = PDFLib.PDFArray;
  var PDFRef = PDFLib.PDFRef;
  var PDFStream = PDFLib.PDFStream;
  var PDFRawStream = PDFLib.PDFRawStream;
  var degrees = PDFLib.degrees;
  var rgb = PDFLib.rgb;

  var MM = 72 / 25.4;

  /** Page sizes in PDF points (1/72 inch), portrait. */
  var PAPER = {
    a3: [841.89, 1190.55],
    a4: [595.28, 841.89],
    a5: [419.53, 595.28],
    letter: [612, 792],
    legal: [612, 1008]
  };

  var COLORS = {
    gray: [0.5, 0.5, 0.5],
    black: [0, 0, 0],
    red: [0.8, 0.1, 0.1],
    blue: [0.1, 0.25, 0.75],
    green: [0.1, 0.55, 0.25]
  };

  // ---------------------------------------------------------------------------
  // Errors

  function ToolboxError(message, code) {
    var e = new Error(message);
    e.name = 'ToolboxError';
    e.code = code || 'ERROR';
    return e;
  }

  // ---------------------------------------------------------------------------
  // Small helpers

  // pdf-lib reads some formats (JPEG) through data.buffer and ignores the view's
  // offset, so views into a larger buffer (such as Node.js Buffers) are copied.
  function toBytes(data) {
    if (ArrayBuffer.isView(data)) {
      var view = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      return data.byteOffset === 0 && data.byteLength === data.buffer.byteLength ? view : view.slice();
    }
    if (data instanceof ArrayBuffer || Object.prototype.toString.call(data) === '[object ArrayBuffer]') return new Uint8Array(data);
    throw ToolboxError('Expected binary data (Uint8Array or ArrayBuffer).', 'BAD_INPUT');
  }

  /** Detects 'pdf', 'jpg', 'png' from the first bytes, or returns null. */
  function detectType(data) {
    var b = toBytes(data);
    if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
    if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
    var limit = Math.min(b.length - 4, 1024);
    for (var i = 0; i < limit; i++) {
      if (b[i] === 0x25 && b[i + 1] === 0x50 && b[i + 2] === 0x44 && b[i + 3] === 0x46) return 'pdf';
    }
    return null;
  }

  function formatBytes(n) {
    if (n < 1000) return n + ' B';
    if (n < 1000 * 1000) return (n / 1000).toFixed(n < 10000 ? 1 : 0) + ' KB';
    return (n / 1000 / 1000).toFixed(n < 10 * 1000 * 1000 ? 2 : 1) + ' MB';
  }

  /** "Report 2024.final.pdf" -> "Report 2024.final" */
  function baseName(fileName) {
    var name = String(fileName || 'document').replace(/^.*[\\/]/, '');
    var dot = name.lastIndexOf('.');
    return dot > 0 ? name.slice(0, dot) : name;
  }

  function normalizeAngle(a) {
    var n = Math.round(Number(a) / 90) * 90;
    return ((n % 360) + 360) % 360;
  }

  async function loadPdf(data) {
    var bytes = toBytes(data);
    if (detectType(bytes) !== 'pdf') throw ToolboxError('This file is not a PDF.', 'NOT_PDF');
    try {
      return await PDFDocument.load(bytes, { updateMetadata: false });
    } catch (err) {
      if (err && (err.name === 'EncryptedPDFError' || /encrypt/i.test(err.message))) {
        throw ToolboxError('This PDF is password-protected or encrypted. Remove the protection first, then try again.', 'ENCRYPTED');
      }
      throw ToolboxError('This PDF could not be read. It may be damaged. (' + (err && err.message) + ')', 'UNREADABLE');
    }
  }

  function newPdf() {
    return PDFDocument.create({ updateMetadata: false });
  }

  async function savePdf(doc, options) {
    return doc.save({ useObjectStreams: !(options && options.objectStreams === false) });
  }

  // ---------------------------------------------------------------------------
  // Page ranges

  /**
   * Parses a page selection such as "1-3, 5, 8-", "-4", "last", "odd", "even", "all" or "6-2"
   * (descending). Returns 0-based page indices in the order written. Throws on invalid input.
   */
  function parsePageRanges(spec, pageCount) {
    return parseRangeGroups(spec, pageCount).reduce(function (all, g) { return all.concat(g); }, []);
  }

  /** Same as parsePageRanges, but keeps each comma-separated part as its own group. */
  function parseRangeGroups(spec, pageCount) {
    if (!(pageCount > 0)) throw ToolboxError('The document has no pages.', 'NO_PAGES');
    var text = String(spec == null ? '' : spec).trim().toLowerCase();
    if (text === '' || text === 'all' || text === '*') return [range(1, pageCount)];
    text = text.replace(/\s*-\s*/g, '-');
    var tokens = text.split(/[,;\s]+/).filter(Boolean);
    if (!tokens.length) throw ToolboxError('Enter the pages to use, for example 1-3, 5.', 'BAD_RANGE');
    return tokens.map(function (token) {
      if (token === 'all' || token === '*') return range(1, pageCount);
      if (token === 'odd' || token === 'even') {
        var list = [];
        for (var p = token === 'odd' ? 0 : 1; p < pageCount; p += 2) list.push(p);
        if (!list.length) throw ToolboxError('There are no even pages in a one-page document.', 'BAD_RANGE');
        return list;
      }
      var m = /^(\d+|last|end)?(-)?(\d+|last|end)?$/.exec(token);
      if (!m || (!m[1] && !m[3])) throw ToolboxError('"' + token + '" is not a valid page or range.', 'BAD_RANGE');
      var from = m[1] ? pageNumber(m[1], pageCount) : 1;
      var to = m[2] ? (m[3] ? pageNumber(m[3], pageCount) : pageCount) : from;
      if (!m[2] && m[3]) to = from = pageNumber(m[3], pageCount);
      return range(from, to);
    });
  }

  function pageNumber(token, pageCount) {
    var n = token === 'last' || token === 'end' ? pageCount : parseInt(token, 10);
    if (n < 1 || n > pageCount) {
      throw ToolboxError('Page ' + n + ' does not exist: the document has ' + pageCount + ' page' + (pageCount > 1 ? 's' : '') + '.', 'BAD_RANGE');
    }
    return n;
  }

  /** 1-based inclusive range, ascending or descending, returned as 0-based indices. */
  function range(from, to) {
    var out = [];
    var step = from <= to ? 1 : -1;
    for (var p = from; p !== to + step; p += step) out.push(p - 1);
    return out;
  }

  /** Turns 0-based indices back into compact text: [0,1,2,4] -> "1-3, 5". */
  function formatPageRanges(indices) {
    var parts = [];
    var i = 0;
    while (i < indices.length) {
      var j = i;
      while (j + 1 < indices.length && indices[j + 1] === indices[j] + 1) j++;
      parts.push(j > i ? (indices[i] + 1) + '-' + (indices[j] + 1) : String(indices[i] + 1));
      i = j + 1;
    }
    return parts.join(', ');
  }

  // ---------------------------------------------------------------------------
  // Info

  async function getInfo(data) {
    var doc = await loadPdf(data);
    return {
      pageCount: doc.getPageCount(),
      pages: doc.getPages().map(function (p) {
        var box = visibleBox(p);
        var rot = normalizeAngle(p.getRotation().angle);
        return {
          width: rot % 180 ? box.height : box.width,
          height: rot % 180 ? box.width : box.height,
          rotation: rot
        };
      }),
      title: doc.getTitle() || '',
      author: doc.getAuthor() || '',
      subject: doc.getSubject() || '',
      keywords: doc.getKeywords() || '',
      creator: doc.getCreator() || '',
      producer: doc.getProducer() || ''
    };
  }

  // ---------------------------------------------------------------------------
  // Assembling: the one routine behind merge, organize, extract and images-to-PDF

  /**
   * Builds a new PDF from a list of pages.
   *  sources: [{ bytes, type?: 'pdf'|'jpg'|'png' }]
   *  pages:   [{ source: i, page?: i (PDF only), rotate?: 0|90|180|270 } | { blank: true, size?: [w, h] }]
   *  options: { image: imagePageOptions, title }
   */
  async function assemble(sources, pages, options) {
    options = options || {};
    var out = await newPdf();
    var loaded = new Array(sources.length);
    var embedded = new Array(sources.length);

    async function source(i) {
      if (!sources[i]) throw ToolboxError('Unknown source file #' + i + '.', 'BAD_INPUT');
      if (!loaded[i]) {
        var s = sources[i];
        var type = s.type || detectType(s.bytes);
        if (type === 'pdf') loaded[i] = { type: 'pdf', doc: await loadPdf(s.bytes) };
        else if (type === 'jpg' || type === 'png') loaded[i] = { type: type, bytes: toBytes(s.bytes) };
        else throw ToolboxError('Unsupported file type. Use PDF, JPG or PNG files.', 'UNSUPPORTED');
      }
      return loaded[i];
    }

    // Copy all pages of a source in one call: much faster than page by page.
    var pdfPlans = {};
    for (var k = 0; k < pages.length; k++) {
      var item = pages[k];
      if (item.blank) continue;
      var src = await source(item.source);
      if (src.type === 'pdf') {
        var count = src.doc.getPageCount();
        var pi = item.page || 0;
        if (pi < 0 || pi >= count) throw ToolboxError('Page ' + (pi + 1) + ' does not exist in file #' + (item.source + 1) + '.', 'BAD_RANGE');
        (pdfPlans[item.source] = pdfPlans[item.source] || []).push(pi);
      }
    }
    var copied = {};
    var keys = Object.keys(pdfPlans);
    for (var c = 0; c < keys.length; c++) {
      var si = Number(keys[c]);
      var list = pdfPlans[si];
      var result = await out.copyPages(loaded[si].doc, list);
      copied[si] = list.map(function (pageIndex, n) { return result[n]; });
      copied[si].cursor = 0;
    }

    for (var n = 0; n < pages.length; n++) {
      var entry = pages[n];
      var page;
      if (entry.blank) {
        var size = entry.size || PAPER.a4;
        page = out.addPage([size[0], size[1]]);
      } else if (loaded[entry.source].type === 'pdf') {
        var bucket = copied[entry.source];
        page = out.addPage(bucket[bucket.cursor++]);
      } else {
        if (!embedded[entry.source]) {
          var img = loaded[entry.source];
          embedded[entry.source] = img.type === 'jpg' ? await out.embedJpg(img.bytes) : await out.embedPng(img.bytes);
        }
        page = addImagePage(out, embedded[entry.source], loaded[entry.source], options.image);
      }
      if (entry.rotate) {
        page.setRotation(degrees(normalizeAngle(page.getRotation().angle + Number(entry.rotate))));
      }
    }
    if (!out.getPageCount()) throw ToolboxError('There are no pages to save.', 'NO_PAGES');
    if (options.title) out.setTitle(String(options.title));
    return savePdf(out);
  }

  /**
   * Image page layout. options: { size: 'fit'|'a4'|'letter'|..., orientation: 'auto'|'portrait'|'landscape',
   * margin: mm, dpi: used for 'fit' (default 96) }
   */
  function addImagePage(doc, image, src, options) {
    options = options || {};
    var orientation = src.type === 'jpg' ? jpegOrientation(src.bytes) : 1;
    var quarter = orientation === 6 || orientation === 8 || orientation === 5 || orientation === 7;
    var imgW = quarter ? image.height : image.width;
    var imgH = quarter ? image.width : image.height;
    var margin = Math.max(0, Number(options.margin) || 0) * MM;
    var pageW;
    var pageH;
    var sizeKey = String(options.size || 'a4').toLowerCase();
    if (sizeKey === 'fit') {
      var scale = 72 / (Number(options.dpi) || 96);
      pageW = imgW * scale + 2 * margin;
      pageH = imgH * scale + 2 * margin;
    } else {
      var paper = PAPER[sizeKey] || PAPER.a4;
      var landscape = options.orientation === 'landscape' || (options.orientation !== 'portrait' && imgW > imgH);
      pageW = landscape ? paper[1] : paper[0];
      pageH = landscape ? paper[0] : paper[1];
    }
    var page = doc.addPage([pageW, pageH]);
    var boxW = Math.max(1, pageW - 2 * margin);
    var boxH = Math.max(1, pageH - 2 * margin);
    var fit = Math.min(boxW / imgW, boxH / imgH);
    if (sizeKey !== 'fit' && options.enlarge === false) fit = Math.min(fit, 72 / 96);
    var w = imgW * fit;
    var h = imgH * fit;
    var bx = (pageW - w) / 2;
    var by = (pageH - h) / 2;
    // Draw the stored (unrotated) image so that it appears upright, following the EXIF orientation.
    var drawW = quarter ? h : w;
    var drawH = quarter ? w : h;
    var o = { width: drawW, height: drawH };
    if (orientation === 3 || orientation === 4) { o.x = bx + w; o.y = by + h; o.rotate = degrees(180); }
    else if (orientation === 6 || orientation === 5) { o.x = bx; o.y = by + h; o.rotate = degrees(-90); }
    else if (orientation === 8 || orientation === 7) { o.x = bx + w; o.y = by; o.rotate = degrees(90); }
    else { o.x = bx; o.y = by; }
    page.drawImage(image, o);
    return page;
  }

  /** Reads the EXIF orientation (1-8) of a JPEG, or 1 when absent. */
  function jpegOrientation(data) {
    var b = toBytes(data);
    var i = 2;
    while (i + 4 < b.length && b[i] === 0xff) {
      var marker = b[i + 1];
      var len = (b[i + 2] << 8) | b[i + 3];
      if (marker === 0xda || marker === 0xd9) break;
      if (marker === 0xe1 && b[i + 4] === 0x45 && b[i + 5] === 0x78 && b[i + 6] === 0x69 && b[i + 7] === 0x66) {
        var t = i + 10; // TIFF header
        var little = b[t] === 0x49;
        var u16 = function (p) { return little ? b[p] | (b[p + 1] << 8) : (b[p] << 8) | b[p + 1]; };
        var u32 = function (p) { return little ? (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16)) + b[p + 3] * 16777216 : ((b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) + b[p] * 16777216; };
        var ifd = t + u32(t + 4);
        if (ifd + 2 > b.length) return 1;
        var entries = u16(ifd);
        for (var e = 0; e < entries; e++) {
          var at = ifd + 2 + e * 12;
          if (at + 10 > b.length) return 1;
          if (u16(at) === 0x0112) {
            var v = u16(at + 8);
            return v >= 1 && v <= 8 ? v : 1;
          }
        }
        return 1;
      }
      i += 2 + len;
    }
    return 1;
  }

  // ---------------------------------------------------------------------------
  // High-level operations

  /**
   * Merges files (PDF, JPG, PNG) in order.
   *  files: [{ bytes, type?, pages?: 'range text', rotate? }]
   */
  async function merge(files, options) {
    var sources = [];
    var pages = [];
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      var type = f.type || detectType(f.bytes);
      sources.push({ bytes: f.bytes, type: type });
      if (type === 'pdf') {
        var doc = await loadPdf(f.bytes);
        var indices = parsePageRanges(f.pages, doc.getPageCount());
        for (var k = 0; k < indices.length; k++) pages.push({ source: i, page: indices[k], rotate: f.rotate || 0 });
      } else {
        pages.push({ source: i, rotate: f.rotate || 0 });
      }
    }
    return assemble(sources, pages, options);
  }

  /** One PDF page per image. images: [{ bytes, type? }] */
  async function imagesToPdf(images, options) {
    options = options || {};
    return assemble(images.map(function (img) { return { bytes: img.bytes, type: img.type }; }),
      images.map(function (img, i) { return { source: i }; }),
      { image: options, title: options.title });
  }

  /** New PDF with the selected pages, in the order given. */
  async function extractPages(data, spec) {
    var doc = await loadPdf(data);
    var indices = parsePageRanges(spec, doc.getPageCount());
    return assemble([{ bytes: data, type: 'pdf' }], indices.map(function (p) { return { source: 0, page: p }; }));
  }

  /** Removes the selected pages and keeps everything else (bookmarks, forms) as it was. */
  async function removePages(data, spec) {
    var doc = await loadPdf(data);
    var count = doc.getPageCount();
    var remove = unique(parsePageRanges(spec, count));
    if (remove.length >= count) throw ToolboxError('You cannot delete every page. Keep at least one.', 'NO_PAGES');
    remove.sort(function (a, b) { return b - a; }).forEach(function (p) { doc.removePage(p); });
    return savePdf(doc);
  }

  /** Rotates the selected pages (default: all) by 90, 180 or 270 degrees clockwise. */
  async function rotatePages(data, angle, spec) {
    var doc = await loadPdf(data);
    var add = normalizeAngle(angle);
    var indices = unique(parsePageRanges(spec, doc.getPageCount()));
    indices.forEach(function (p) {
      var page = doc.getPage(p);
      page.setRotation(degrees(normalizeAngle(page.getRotation().angle + add)));
    });
    return savePdf(doc);
  }

  /** Rearranges pages: order is a list of 0-based indices; pages may repeat or be left out. */
  async function reorderPages(data, order) {
    return assemble([{ bytes: data, type: 'pdf' }], order.map(function (p) {
      return typeof p === 'number' ? { source: 0, page: p } : { source: 0, page: p.page, rotate: p.rotate };
    }));
  }

  /**
   * Splits a PDF. mode:
   *   { every: n }        -> parts of n pages
   *   { ranges: '1-3, 4-9' } -> one part per comma-separated range
   *   { each: true }      -> one file per page
   * Returns [{ name, bytes, pages: [0-based] }].
   */
  async function split(data, mode, fileName) {
    var doc = await loadPdf(data);
    var count = doc.getPageCount();
    var groups;
    mode = mode || { each: true };
    if (mode.ranges != null) {
      groups = parseRangeGroups(mode.ranges, count);
    } else {
      var n = mode.each ? 1 : Math.floor(Number(mode.every));
      if (!(n >= 1)) throw ToolboxError('Enter how many pages each part should have.', 'BAD_RANGE');
      groups = [];
      for (var p = 0; p < count; p += n) groups.push(range(p + 1, Math.min(count, p + n)));
    }
    var base = baseName(fileName);
    var digits = String(count).length;
    var out = [];
    for (var g = 0; g < groups.length; g++) {
      var group = groups[g];
      var bytes = await assemble([{ bytes: data, type: 'pdf' }], group.map(function (pg) { return { source: 0, page: pg }; }));
      var label = group.length === 1 ? 'page-' + pad(group[0] + 1, digits)
        : 'pages-' + pad(group[0] + 1, digits) + '-' + pad(group[group.length - 1] + 1, digits);
      out.push({ name: base + '_' + label + '.pdf', bytes: bytes, pages: group });
    }
    return out;
  }

  function pad(n, width) {
    var s = String(n);
    while (s.length < width) s = '0' + s;
    return s;
  }

  function unique(list) {
    var seen = {};
    return list.filter(function (x) { if (seen[x]) return false; seen[x] = true; return true; });
  }

  // ---------------------------------------------------------------------------
  // Drawing on pages, whatever their rotation

  function visibleBox(page) {
    var box = page.getCropBox();
    var media = page.getMediaBox();
    // A crop box outside the media box is invalid; fall back to the media box.
    if (!(box.width > 0 && box.height > 0)) return media;
    return box;
  }

  /**
   * Maps a point seen on screen (u, v from the visible bottom-left corner) to page space,
   * for a page displayed with rotation `rot` (clockwise).
   */
  function toPageSpace(box, rot, u, v) {
    var w = box.width;
    var h = box.height;
    var x;
    var y;
    if (rot === 90) { x = w - v; y = u; }
    else if (rot === 180) { x = w - u; y = h - v; }
    else if (rot === 270) { x = v; y = h - u; }
    else { x = u; y = v; }
    return { x: box.x + x, y: box.y + y };
  }

  /** Draws text at a visual position and angle, compensating for the page rotation. */
  function drawVisualText(page, text, font, size, u, v, angle, color, opacity) {
    var box = visibleBox(page);
    var rot = normalizeAngle(page.getRotation().angle);
    var pt = toPageSpace(box, rot, u, v);
    page.drawText(text, {
      x: pt.x,
      y: pt.y,
      size: size,
      font: font,
      color: color,
      opacity: opacity,
      rotate: degrees(rot + angle)
    });
  }

  function visualSize(page) {
    var box = visibleBox(page);
    var rot = normalizeAngle(page.getRotation().angle);
    return rot % 180 ? { width: box.height, height: box.width } : { width: box.width, height: box.height };
  }

  /** Replaces characters the standard PDF fonts cannot draw. */
  function sanitizeText(font, text) {
    var allowed = {};
    font.getCharacterSet().forEach(function (c) { allowed[c] = true; });
    return Array.from(String(text)).map(function (ch) {
      if (ch === '\n' || ch === '\r' || ch === '\t') return ' ';
      if (allowed[ch.codePointAt(0)]) return ch;
      var plain = ch.normalize ? ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : ch;
      return plain && allowed[plain.codePointAt(0)] ? plain : '?';
    }).join('');
  }

  function pickColor(name) {
    var c = COLORS[name] || COLORS.gray;
    return rgb(c[0], c[1], c[2]);
  }

  /**
   * Adds page numbers.
   * options: { format: '{n}' | '{n} / {total}' | 'Page {n} of {total}' | any text with {n} and {total},
   *            position: 'bottom-center' | 'bottom-left' | 'bottom-right' | 'top-left' | 'top-center' | 'top-right',
   *            start: first number (default 1), pages: range text (default all),
   *            skipFirst: boolean, fontSize: 11, margin: mm (default 10), color }
   */
  async function addPageNumbers(data, options) {
    options = options || {};
    var doc = await loadPdf(data);
    var font = await doc.embedFont(StandardFonts.Helvetica);
    var count = doc.getPageCount();
    var selected = unique(parsePageRanges(options.pages, count)).sort(function (a, b) { return a - b; });
    if (options.skipFirst) selected = selected.filter(function (p) { return p !== 0; });
    var format = options.format || '{n}';
    var start = options.start == null || options.start === '' ? 1 : Math.floor(Number(options.start));
    if (!isFinite(start)) start = 1;
    var size = Number(options.fontSize) || 11;
    var margin = (options.margin == null ? 10 : Number(options.margin)) * MM;
    var position = String(options.position || 'bottom-center').split('-');
    var color = pickColor(options.color || 'black');
    var total = selected.length + start - 1;
    selected.forEach(function (p, i) {
      var page = doc.getPage(p);
      var label = sanitizeText(font, format.replace(/\{n\}/g, String(start + i)).replace(/\{total\}/g, String(total)));
      var width = font.widthOfTextAtSize(label, size);
      var vis = visualSize(page);
      var u = position[1] === 'left' ? margin : position[1] === 'right' ? vis.width - margin - width : (vis.width - width) / 2;
      var v = position[0] === 'top' ? vis.height - margin - size * 0.75 : margin;
      drawVisualText(page, label, font, size, u, v, 0, color);
    });
    return savePdf(doc);
  }

  /**
   * Adds a text watermark across the middle of the pages.
   * options: { text, fontSize (0 = fit page), opacity: 0-1, angle: degrees (default 45), color, bold, pages }
   */
  async function addWatermark(data, options) {
    options = options || {};
    var doc = await loadPdf(data);
    var font = await doc.embedFont(options.bold === false ? StandardFonts.Helvetica : StandardFonts.HelveticaBold);
    var text = sanitizeText(font, String(options.text || '').trim());
    if (!text) throw ToolboxError('Enter the watermark text.', 'NO_TEXT');
    var indices = unique(parsePageRanges(options.pages, doc.getPageCount()));
    var angle = options.angle == null ? 45 : Number(options.angle);
    var opacity = options.opacity == null ? 0.25 : Math.min(1, Math.max(0, Number(options.opacity)));
    var color = pickColor(options.color || 'gray');
    var rad = angle * Math.PI / 180;
    indices.forEach(function (p) {
      var page = doc.getPage(p);
      var vis = visualSize(page);
      var size = Number(options.fontSize) || 0;
      if (!size) {
        // Fit the text inside the page along its direction, with a margin.
        var unit = font.widthOfTextAtSize(text, 1);
        var span = Math.abs(Math.cos(rad)) * unit + Math.abs(Math.sin(rad)) * 0.7;
        var spanV = Math.abs(Math.sin(rad)) * unit + Math.abs(Math.cos(rad)) * 0.7;
        size = Math.min(vis.width * 0.8 / span, vis.height * 0.8 / spanV, 200);
      }
      var width = font.widthOfTextAtSize(text, size);
      var capHeight = size * 0.7;
      // Start of the baseline so that the text is centred on the page.
      var u = vis.width / 2 - Math.cos(rad) * width / 2 + Math.sin(rad) * capHeight / 2;
      var v = vis.height / 2 - Math.sin(rad) * width / 2 - Math.cos(rad) * capHeight / 2;
      drawVisualText(page, text, font, size, u, v, angle, color, opacity);
    });
    return savePdf(doc);
  }

  // ---------------------------------------------------------------------------
  // Metadata

  /**
   * Sets document properties. Fields left undefined are kept; empty strings clear them.
   * options: { title, author, subject, keywords, creator, producer, removeAll }
   */
  async function setMetadata(data, options) {
    options = options || {};
    var doc = await loadPdf(data);
    if (options.removeAll) {
      stripMetadata(doc);
    }
    var info = null;
    function field(key, value) {
      if (value === undefined) return;
      if (!info) info = infoDict(doc);
      var text = String(value).trim();
      if (text) info.set(PDFName.of(key), PDFLib.PDFHexString.fromText(text));
      else info.delete(PDFName.of(key));
    }
    field('Title', options.title);
    field('Author', options.author);
    field('Subject', options.subject);
    field('Keywords', options.keywords);
    field('Creator', options.creator);
    field('Producer', options.producer);
    if (info && !options.removeAll) {
      // The XMP copy of the old properties would contradict the new ones in some viewers.
      doc.catalog.delete(PDFName.of('Metadata'));
    }
    if (info && info.keys().length === 0) delete doc.context.trailerInfo.Info;
    return savePdf(doc);
  }

  function infoDict(doc) {
    var existing = doc.context.lookup(doc.context.trailerInfo.Info);
    if (existing instanceof PDFDict) return existing;
    var dict = doc.context.obj({});
    doc.context.trailerInfo.Info = doc.context.register(dict);
    return dict;
  }

  function stripMetadata(doc) {
    var info = doc.context.trailerInfo.Info;
    if (info instanceof PDFRef) doc.context.delete(info);
    delete doc.context.trailerInfo.Info;
    doc.catalog.delete(PDFName.of('Metadata'));
    doc.getPages().forEach(function (p) { p.node.delete(PDFName.of('Metadata')); p.node.delete(PDFName.of('PieceInfo')); });
    doc.catalog.delete(PDFName.of('PieceInfo'));
  }

  // ---------------------------------------------------------------------------
  // Compression

  /** Deletes objects that nothing points to any more (left over by earlier edits). */
  function removeUnusedObjects(doc) {
    var ctx = doc.context;
    var reachable = new Set();
    var stack = [];
    var t = ctx.trailerInfo;
    [t.Root, t.Info, t.Encrypt].forEach(function (o) { if (o) stack.push(o); });
    while (stack.length) {
      var obj = stack.pop();
      if (obj instanceof PDFRef) {
        var tag = obj.toString();
        if (reachable.has(tag)) continue;
        reachable.add(tag);
        var target = ctx.lookup(obj);
        if (target) stack.push(target);
      } else if (obj instanceof PDFDict) {
        obj.values().forEach(function (v) { stack.push(v); });
      } else if (obj instanceof PDFArray) {
        obj.asArray().forEach(function (v) { stack.push(v); });
      } else if (obj instanceof PDFStream) {
        stack.push(obj.dict);
      }
    }
    var removed = 0;
    ctx.enumerateIndirectObjects().forEach(function (pair) {
      if (!reachable.has(pair[0].toString())) { ctx.delete(pair[0]); removed++; }
    });
    return removed;
  }

  function nameOf(obj) {
    return obj instanceof PDFName ? obj.asString().replace(/^\//, '') : null;
  }

  /** Describes a JPEG image XObject that can be safely re-encoded, or returns null. */
  function jpegImageInfo(doc, stream) {
    if (!(stream instanceof PDFRawStream)) return null;
    var d = stream.dict;
    var ctx = doc.context;
    if (nameOf(d.get(PDFName.of('Subtype'))) !== 'Image') return null;
    var filter = ctx.lookup(d.get(PDFName.of('Filter')));
    if (filter instanceof PDFArray) filter = filter.size() === 1 ? ctx.lookup(filter.get(0)) : null;
    if (nameOf(filter) !== 'DCTDecode') return null;
    if (d.get(PDFName.of('ImageMask')) || d.get(PDFName.of('Decode')) || d.get(PDFName.of('SMaskInData'))) return null;
    var bpc = ctx.lookup(d.get(PDFName.of('BitsPerComponent')));
    if (bpc && bpc.asNumber && bpc.asNumber() !== 8) return null;
    var cs = ctx.lookup(d.get(PDFName.of('ColorSpace')));
    var components = 0;
    var keepColorSpace = false;
    if (nameOf(cs) === 'DeviceRGB') components = 3;
    else if (nameOf(cs) === 'DeviceGray') components = 1;
    else if (cs instanceof PDFArray && nameOf(ctx.lookup(cs.get(0))) === 'ICCBased') {
      var profile = ctx.lookup(cs.get(1));
      var n = profile && profile.dict ? ctx.lookup(profile.dict.get(PDFName.of('N'))) : null;
      components = n && n.asNumber ? n.asNumber() : 0;
      keepColorSpace = components === 3;
    }
    if (components !== 1 && components !== 3) return null;
    var w = ctx.lookup(d.get(PDFName.of('Width')));
    var h = ctx.lookup(d.get(PDFName.of('Height')));
    if (!w || !h) return null;
    return { width: w.asNumber(), height: h.asNumber(), components: components, keepColorSpace: keepColorSpace };
  }

  /**
   * Makes a PDF smaller while keeping its text and structure.
   * options: {
   *   recodeJpeg: async (jpegBytes, { width, height, components }) => ({ bytes, width, height, components }) | null
   *              Re-encodes photos (supplied by the browser, which can decode JPEG). Optional.
   *   removeMetadata: boolean,
   *   minGain: keep a re-encoded image only if it is at least this much smaller (default 0.1 = 10%)
   *   onProgress: (done, total) => void
   * }
   * Returns { bytes, imagesTotal, imagesRecoded, unusedRemoved, originalSize, size }.
   * When nothing helps, the original bytes are returned unchanged.
   */
  async function compress(data, options) {
    options = options || {};
    var original = toBytes(data);
    var doc = await loadPdf(original);
    if (options.removeMetadata) stripMetadata(doc);
    var unusedRemoved = removeUnusedObjects(doc);
    var images = [];
    doc.context.enumerateIndirectObjects().forEach(function (pair) {
      var info = jpegImageInfo(doc, pair[1]);
      if (info) images.push({ ref: pair[0], stream: pair[1], info: info });
    });
    var recoded = 0;
    var minGain = options.minGain == null ? 0.1 : Number(options.minGain);
    if (typeof options.recodeJpeg === 'function') {
      for (var i = 0; i < images.length; i++) {
        var im = images[i];
        if (options.onProgress) options.onProgress(i, images.length);
        var result = null;
        try {
          result = await options.recodeJpeg(im.stream.contents, im.info);
        } catch (err) {
          result = null; // An image the browser cannot decode stays as it is.
        }
        if (!result || !result.bytes || detectType(result.bytes) !== 'jpg') continue;
        var bytes = toBytes(result.bytes);
        if (bytes.length > im.stream.contents.length * (1 - minGain)) continue;
        var dict = im.stream.dict.clone(doc.context);
        var comps = result.components || 3;
        dict.set(PDFName.of('Width'), PDFNumber.of(result.width || im.info.width));
        dict.set(PDFName.of('Height'), PDFNumber.of(result.height || im.info.height));
        dict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
        dict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
        dict.delete(PDFName.of('DecodeParms'));
        if (!(im.info.keepColorSpace && comps === 3)) {
          dict.set(PDFName.of('ColorSpace'), PDFName.of(comps === 1 ? 'DeviceGray' : 'DeviceRGB'));
        }
        doc.context.assign(im.ref, PDFRawStream.of(dict, bytes));
        recoded++;
      }
      if (options.onProgress) options.onProgress(images.length, images.length);
    }
    var saved = await savePdf(doc);
    var useOriginal = saved.length >= original.length;
    return {
      bytes: useOriginal ? (ArrayBuffer.isView(data) ? data : original) : saved,
      size: useOriginal ? original.length : saved.length,
      originalSize: original.length,
      imagesTotal: images.length,
      imagesRecoded: useOriginal ? 0 : recoded,
      unusedRemoved: unusedRemoved,
      unchanged: useOriginal
    };
  }

  /**
   * Builds a PDF from page pictures (for "maximum" compression or scans).
   * pages: [{ bytes: JPEG or PNG, width: points, height: points }]
   */
  async function picturesToPdf(pages, options) {
    options = options || {};
    var doc = await newPdf();
    for (var i = 0; i < pages.length; i++) {
      var p = pages[i];
      var type = detectType(p.bytes);
      var img = type === 'png' ? await doc.embedPng(toBytes(p.bytes)) : await doc.embedJpg(toBytes(p.bytes));
      var page = doc.addPage([p.width, p.height]);
      page.drawImage(img, { x: 0, y: 0, width: p.width, height: p.height });
    }
    if (!doc.getPageCount()) throw ToolboxError('There are no pages to save.', 'NO_PAGES');
    if (options.title) doc.setTitle(String(options.title));
    return savePdf(doc);
  }

  // ---------------------------------------------------------------------------
  // ZIP (stored, no compression: PDFs and images are already compressed)

  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    var c = 0xffffffff;
    for (var i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function utf8(text) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text);
    var bin = unescape(encodeURIComponent(text));
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  /** Makes names unique: "a.pdf", "a.pdf" -> "a.pdf", "a (2).pdf". */
  function uniqueNames(names) {
    var used = {};
    return names.map(function (name) {
      var candidate = name;
      var n = 2;
      while (used[candidate.toLowerCase()]) {
        var dot = name.lastIndexOf('.');
        candidate = dot > 0 ? name.slice(0, dot) + ' (' + n + ')' + name.slice(dot) : name + ' (' + n + ')';
        n++;
      }
      used[candidate.toLowerCase()] = true;
      return candidate;
    });
  }

  /** files: [{ name, bytes }] -> Uint8Array of a ZIP archive. */
  function createZip(files, date) {
    var d = date || new Date();
    var dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    var dosDate = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    var names = uniqueNames(files.map(function (f) { return String(f.name).replace(/[\\/:*?"<>|]/g, '_'); }));
    var locals = [];
    var centrals = [];
    var offset = 0;
    files.forEach(function (f, i) {
      var data = toBytes(f.bytes);
      var name = utf8(names[i]);
      var crc = crc32(data);
      var local = new Uint8Array(30 + name.length);
      var lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true); // UTF-8 names
      lv.setUint16(8, 0, true);
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, name.length, true);
      local.set(name, 30);
      var central = new Uint8Array(46 + name.length);
      var cv = new DataView(central.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, name.length, true);
      cv.setUint32(42, offset, true);
      central.set(name, 46);
      locals.push(local, data);
      centrals.push(central);
      offset += local.length + data.length;
    });
    var centralSize = centrals.reduce(function (s, c) { return s + c.length; }, 0);
    var end = new Uint8Array(22);
    var ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    var out = new Uint8Array(offset + centralSize + 22);
    var at = 0;
    locals.concat(centrals, [end]).forEach(function (part) { out.set(part, at); at += part.length; });
    return out;
  }

  return {
    version: '1.0.0',
    PAPER: PAPER,
    detectType: detectType,
    formatBytes: formatBytes,
    baseName: baseName,
    parsePageRanges: parsePageRanges,
    parseRangeGroups: parseRangeGroups,
    formatPageRanges: formatPageRanges,
    jpegOrientation: jpegOrientation,
    getInfo: getInfo,
    assemble: assemble,
    merge: merge,
    imagesToPdf: imagesToPdf,
    extractPages: extractPages,
    removePages: removePages,
    rotatePages: rotatePages,
    reorderPages: reorderPages,
    split: split,
    addPageNumbers: addPageNumbers,
    addWatermark: addWatermark,
    setMetadata: setMetadata,
    compress: compress,
    picturesToPdf: picturesToPdf,
    createZip: createZip,
    crc32: crc32
  };
});
