/* PDF Toolbox — user interface. Everything runs locally; no file is ever sent anywhere. */
import * as pdfjsLib from './vendor/pdfjs/pdf.min.mjs';

const T = window.PdfToolbox;
const base = new URL('./vendor/pdfjs/', import.meta.url).href;
pdfjsLib.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs';
const PDFJS_OPTIONS = {
  cMapUrl: base + 'cmaps/',
  cMapPacked: true,
  standardFontDataUrl: base + 'standard_fonts/',
  wasmUrl: base + 'wasm/',
  iccUrl: base + 'iccs/',
  isEvalSupported: false,
  enableXfa: false
};

// ---------------------------------------------------------------------------
// Icons (simple line drawings, 24x24)

const ICONS = {
  merge: '<path d="M6 3h7l4 4v6"/><path d="M6 3v13h5"/><path d="M15 15v6M12 18h6"/>',
  organize: '<rect x="3" y="3" width="7" height="8" rx="1"/><rect x="14" y="3" width="7" height="8" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 17.5h7M18 14.5l3 3-3 3"/>',
  split: '<path d="M7 3h10v7H7zM7 14h10v7H7z"/><path d="M3 12h3M18 12h3M10 12h4" stroke-dasharray="2 2"/>',
  extract: '<path d="M6 3h8l4 4v14H6z"/><path d="M12 10v7M9 14l3 3 3-3"/>',
  delete: '<path d="M6 3h8l4 4v14H6z"/><path d="M9.5 11.5l5 5M14.5 11.5l-5 5"/>',
  rotate: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
  compress: '<path d="M6 3h8l4 4v14H6z"/><path d="M12 7v4M10 9l2 2 2-2M12 18v-4M10 16l2-2 2 2"/>',
  images: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-8 9"/>',
  toimages: '<path d="M6 3h8l4 4v5"/><path d="M6 3v18h5"/><rect x="13" y="14" width="8" height="7" rx="1"/><path d="M13 19l2.5-2.5L18 19"/>',
  numbers: '<path d="M6 3h8l4 4v14H6z"/><path d="M10.5 15.5l1.5-1v4.5M10.5 19h3"/>',
  watermark: '<path d="M6 3h8l4 4v14H6z"/><path d="M8.5 17.5l7-7"/>',
  metadata: '<path d="M6 3h8l4 4v14H6z"/><path d="M9 11h6M9 14h6M9 17h4"/>'
};

function icon(name) {
  return '<svg viewBox="0 0 24 24" aria-hidden="true">' + (ICONS[name] || '') + '</svg>';
}

// ---------------------------------------------------------------------------
// DOM helpers

const $ = (id) => document.getElementById(id);

function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v; // only used with our own static markup
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function setStatus(text, kind) {
  const s = $('status');
  s.textContent = text || '';
  s.className = 'status' + (kind ? ' ' + kind : '');
}

const nextFrame = () => new Promise((r) => setTimeout(r, 0));

// ---------------------------------------------------------------------------
// Options shared by several tools

const PAGE_SIZE_OPTIONS = [['a4', 'A4'], ['letter', 'US Letter'], ['legal', 'US Legal'], ['a3', 'A3'], ['a5', 'A5'], ['fit', 'Same as the image']];
const imageLayoutFields = (prefix) => [
  { key: 'size', label: prefix ? 'Page size for images' : 'Page size', type: 'select', options: PAGE_SIZE_OPTIONS, value: 'a4' },
  { key: 'orientation', label: 'Orientation', type: 'select', value: 'auto', options: [['auto', 'Automatic (follow each image)'], ['portrait', 'Portrait'], ['landscape', 'Landscape']], showIf: (v) => v.size !== 'fit' },
  { key: 'margin', label: 'Margin', type: 'select', value: '0', options: [['0', 'None'], ['5', 'Small (5 mm)'], ['10', 'Medium (10 mm)'], ['20', 'Large (20 mm)']] }
];
const pagesField = (label, value, help) => ({ key: 'pages', label, type: 'text', value: value || '', placeholder: 'e.g. 1-3, 5, 8-', help: help || 'Use commas and dashes: "1-3, 5". Also "odd", "even", "last".', selection: true });

// ---------------------------------------------------------------------------
// Tool definitions

const TOOLS = [
  {
    id: 'merge', name: 'Merge PDF', short: 'Combine PDFs and images into one file, in the order you want.',
    accept: 'pdf,image', multiple: true, view: 'files', perFilePages: true, action: 'Merge files',
    fields: imageLayoutFields(true), fieldsIf: () => state.files.some((f) => f.type !== 'pdf'),
    async run(v) {
      if (state.files.length < 2 && state.files.every((f) => f.type === 'pdf' && !f.pages)) {
        throw new Error('Add at least two files to merge.');
      }
      const bytes = await T.merge(state.files.map((f) => ({ bytes: f.bytes, type: f.type, pages: f.pages, rotate: f.rotate })), { image: v });
      return [{ name: T.baseName(state.files[0].name) + '_merged.pdf', bytes }];
    }
  },
  {
    id: 'organize', name: 'Organize pages', short: 'Reorder, rotate, delete and add pages, across one or more files.',
    accept: 'pdf,image', multiple: true, view: 'pages', action: 'Save PDF',
    fields: imageLayoutFields(true), fieldsIf: () => state.files.some((f) => f.type !== 'pdf'),
    async run(v) {
      if (!state.pages.length) throw new Error('There are no pages left. Add a file or undo a deletion.');
      const index = new Map(state.files.map((f, i) => [f.id, i]));
      const pages = state.pages.map((p) => p.blank
        ? { blank: true, size: p.size, rotate: p.rotate }
        : { source: index.get(p.fileId), page: p.page, rotate: p.rotate });
      const bytes = await T.assemble(state.files.map((f) => ({ bytes: f.bytes, type: f.type })), pages, { image: v });
      return [{ name: T.baseName(state.files[0].name) + '_organized.pdf', bytes }];
    }
  },
  {
    id: 'split', name: 'Split PDF', short: 'Cut a PDF into several files: every page, every few pages, or by ranges.',
    accept: 'pdf', view: 'single', action: 'Split PDF',
    fields: [
      { key: 'mode', label: 'How to split', type: 'radio', value: 'each', options: [['each', 'One file per page'], ['every', 'Every few pages'], ['ranges', 'Custom ranges']] },
      { key: 'every', label: 'Pages per file', type: 'number', value: '2', min: 1, showIf: (v) => v.mode === 'every' },
      { key: 'ranges', label: 'Ranges, one file each', type: 'text', value: '', placeholder: 'e.g. 1-3, 4-6, 7-', help: 'Each comma-separated part becomes its own PDF.', showIf: (v) => v.mode === 'ranges' }
    ],
    async run(v) {
      const f = state.files[0];
      const mode = v.mode === 'ranges' ? { ranges: v.ranges || '' } : v.mode === 'every' ? { every: v.every } : { each: true };
      if (mode.ranges === '') throw new Error('Enter the ranges, for example 1-3, 4-6.');
      return T.split(f.bytes, mode, f.name);
    }
  },
  {
    id: 'extract', name: 'Extract pages', short: 'Make a new PDF with only the pages you pick.',
    accept: 'pdf', view: 'single', select: true, action: 'Extract pages',
    fields: [pagesField('Pages to keep', '', 'Click pages above, or type them. The new PDF follows the order you type.')],
    async run(v) {
      const f = state.files[0];
      if (!v.pages.trim()) throw new Error('Pick the pages to extract.');
      return [{ name: T.baseName(f.name) + '_extract.pdf', bytes: await T.extractPages(f.bytes, v.pages) }];
    }
  },
  {
    id: 'delete', name: 'Delete pages', short: 'Remove unwanted pages and keep the rest as it was.',
    accept: 'pdf', view: 'single', select: true, action: 'Delete pages',
    fields: [pagesField('Pages to delete')],
    async run(v) {
      const f = state.files[0];
      if (!v.pages.trim()) throw new Error('Pick the pages to delete.');
      return [{ name: T.baseName(f.name) + '_edited.pdf', bytes: await T.removePages(f.bytes, v.pages) }];
    }
  },
  {
    id: 'rotate', name: 'Rotate PDF', short: 'Turn all pages, or only some, by a quarter or a half turn.',
    accept: 'pdf', view: 'single', select: true, action: 'Rotate pages',
    fields: [
      { key: 'angle', label: 'Rotation', type: 'radio', value: '90', options: [['90', 'Right (90°)'], ['270', 'Left (90°)'], ['180', 'Upside down (180°)']] },
      pagesField('Pages to rotate', '', 'Leave empty to rotate every page.')
    ],
    async run(v) {
      const f = state.files[0];
      return [{ name: T.baseName(f.name) + '_rotated.pdf', bytes: await T.rotatePages(f.bytes, Number(v.angle), v.pages) }];
    }
  },
  {
    id: 'compress', name: 'Compress PDF', short: 'Make PDFs lighter for email and upload forms.',
    accept: 'pdf', multiple: true, view: 'files', action: 'Compress',
    fields: [
      { key: 'level', label: 'Compression', type: 'radio', value: 'recommended', options: [
        ['light', 'Light: best quality'],
        ['recommended', 'Recommended: good quality, smaller file'],
        ['strong', 'Strong: smaller, photos lose detail'],
        ['maximum', 'Maximum: pages become images (text can no longer be selected)']
      ] },
      { key: 'gray', label: 'Black and white (grayscale)', type: 'checkbox', value: false, showIf: (v) => v.level === 'maximum' },
      { key: 'removeMetadata', label: 'Remove document properties (title, author, software)', type: 'checkbox', value: false }
    ],
    async run(v, progress) {
      const out = [];
      const notes = [];
      for (let i = 0; i < state.files.length; i++) {
        const f = state.files[i];
        const label = state.files.length > 1 ? f.name + ': ' : '';
        let bytes;
        if (v.level === 'maximum') {
          bytes = await rasterize(f, { dpi: 110, quality: 0.6, gray: v.gray }, (d, t) => progress(label + 'page ' + (d + 1) + ' of ' + t));
          if (bytes.length >= f.bytes.length) bytes = f.bytes;
        } else {
          const preset = { light: [2400, 0.85], recommended: [1600, 0.72], strong: [1100, 0.55] }[v.level];
          const r = await T.compress(f.bytes, {
            removeMetadata: v.removeMetadata,
            recodeJpeg: (jpeg, info) => recodeJpeg(jpeg, info, preset[0], preset[1]),
            onProgress: (d, t) => t && progress(label + 'image ' + Math.min(d + 1, t) + ' of ' + t)
          });
          bytes = r.bytes;
        }
        const gain = 1 - bytes.length / f.bytes.length;
        notes.push((state.files.length > 1 ? f.name + ': ' : '') + T.formatBytes(f.bytes.length) + ' → ' + T.formatBytes(bytes.length) +
          (gain > 0.005 ? ' (' + Math.round(gain * 100) + '% smaller)' : ' (already as small as it gets with this setting)'));
        out.push({ name: T.baseName(f.name) + '_compressed.pdf', bytes });
      }
      out.summary = notes.join('\n');
      return out;
    }
  },
  {
    id: 'images', name: 'Images to PDF', short: 'Turn photos and scans (JPG, PNG, WebP…) into a PDF.',
    accept: 'image', multiple: true, view: 'files', action: 'Create PDF',
    fields: [...imageLayoutFields(false), { key: 'separate', label: 'One PDF per image', type: 'checkbox', value: false }],
    async run(v) {
      if (v.separate) {
        const out = [];
        for (const f of state.files) out.push({ name: T.baseName(f.name) + '.pdf', bytes: await T.imagesToPdf([f], v) });
        return out;
      }
      return [{ name: (state.files.length > 1 ? 'images' : T.baseName(state.files[0].name)) + '.pdf', bytes: await T.imagesToPdf(state.files, v) }];
    }
  },
  {
    id: 'toimages', name: 'PDF to images', short: 'Save each page as a JPG or PNG picture.',
    accept: 'pdf', view: 'single', select: true, action: 'Convert to images',
    fields: [
      { key: 'format', label: 'Format', type: 'radio', value: 'jpg', options: [['jpg', 'JPG (smaller files)'], ['png', 'PNG (sharp text, larger files)']] },
      { key: 'dpi', label: 'Resolution', type: 'select', value: '150', options: [['72', 'Low (72 dpi)'], ['150', 'Medium (150 dpi)'], ['200', 'High (200 dpi)'], ['300', 'Print (300 dpi)']] },
      pagesField('Pages', '', 'Leave empty for every page.')
    ],
    async run(v, progress) {
      const f = state.files[0];
      const indices = T.parsePageRanges(v.pages, f.pageCount);
      const digits = String(f.pageCount).length;
      const out = [];
      for (let i = 0; i < indices.length; i++) {
        progress('page ' + (i + 1) + ' of ' + indices.length);
        const blob = await renderPageBlob(f, indices[i], Number(v.dpi) / 72, v.format === 'png' ? 'image/png' : 'image/jpeg', 0.9);
        out.push({ name: T.baseName(f.name) + '_page-' + String(indices[i] + 1).padStart(digits, '0') + '.' + v.format, bytes: new Uint8Array(await blob.arrayBuffer()) });
      }
      return out;
    }
  },
  {
    id: 'numbers', name: 'Add page numbers', short: 'Number the pages, with the style and position you like.',
    accept: 'pdf', view: 'single', action: 'Add page numbers',
    fields: [
      { key: 'position', label: 'Position', type: 'select', value: 'bottom-center', options: [['bottom-center', 'Bottom, centre'], ['bottom-right', 'Bottom, right'], ['bottom-left', 'Bottom, left'], ['top-center', 'Top, centre'], ['top-right', 'Top, right'], ['top-left', 'Top, left']] },
      { key: 'format', label: 'Style', type: 'select', value: '{n}', options: [['{n}', '1'], ['{n} / {total}', '1 / 10'], ['Page {n}', 'Page 1'], ['Page {n} of {total}', 'Page 1 of 10'], ['- {n} -', '- 1 -']] },
      { key: 'start', label: 'First number', type: 'number', value: '1', min: 0 },
      { key: 'fontSize', label: 'Text size', type: 'select', value: '11', options: [['9', 'Small'], ['11', 'Medium'], ['14', 'Large']] },
      { key: 'skipFirst', label: 'Leave the first page (cover) without a number', type: 'checkbox', value: false },
      pagesField('Only these pages', '', 'Leave empty to number every page.')
    ],
    async run(v) {
      const f = state.files[0];
      return [{ name: T.baseName(f.name) + '_numbered.pdf', bytes: await T.addPageNumbers(f.bytes, v) }];
    }
  },
  {
    id: 'watermark', name: 'Add watermark', short: 'Stamp text such as DRAFT or CONFIDENTIAL across the pages.',
    accept: 'pdf', view: 'single', action: 'Add watermark',
    fields: [
      { key: 'text', label: 'Text', type: 'text', value: 'CONFIDENTIAL', placeholder: 'e.g. DRAFT, COPY, CONFIDENTIAL' },
      { key: 'angle', label: 'Direction', type: 'select', value: '45', options: [['45', 'Diagonal'], ['0', 'Horizontal']] },
      { key: 'color', label: 'Colour', type: 'select', value: 'gray', options: [['gray', 'Gray'], ['red', 'Red'], ['blue', 'Blue'], ['black', 'Black']] },
      { key: 'opacity', label: 'Visibility', type: 'select', value: '0.2', options: [['0.12', 'Faint'], ['0.2', 'Light'], ['0.35', 'Medium'], ['0.6', 'Strong']] },
      pagesField('Only these pages', '', 'Leave empty for every page.')
    ],
    async run(v) {
      const f = state.files[0];
      return [{ name: T.baseName(f.name) + '_watermarked.pdf', bytes: await T.addWatermark(f.bytes, { ...v, angle: Number(v.angle), opacity: Number(v.opacity) }) }];
    }
  },
  {
    id: 'metadata', name: 'Edit properties', short: 'Change or remove the title, author and other hidden details.',
    accept: 'pdf', view: 'single', action: 'Save properties',
    fields: [
      { key: 'title', label: 'Title', type: 'text', value: '' },
      { key: 'author', label: 'Author', type: 'text', value: '' },
      { key: 'subject', label: 'Subject', type: 'text', value: '' },
      { key: 'keywords', label: 'Keywords', type: 'text', value: '' },
      { key: 'removeAll', label: 'Remove all hidden properties instead', type: 'checkbox', value: false }
    ],
    async onFile(f) {
      const info = await T.getInfo(f.bytes);
      for (const k of ['title', 'author', 'subject', 'keywords']) setField(k, info[k]);
      const extra = [info.creator && 'Created with: ' + info.creator, info.producer && 'Produced by: ' + info.producer].filter(Boolean).join(' · ');
      setStatus(extra);
    },
    async run(v) {
      const f = state.files[0];
      const opts = v.removeAll ? { removeAll: true } : { title: v.title, author: v.author, subject: v.subject, keywords: v.keywords };
      return [{ name: f.name.replace(/\.pdf$/i, '') + '.pdf', bytes: await T.setMetadata(f.bytes, opts) }];
    }
  }
];

// ---------------------------------------------------------------------------
// State

const state = {
  tool: null,
  files: [],       // { id, name, bytes, type: 'pdf'|'jpg'|'png', pageCount, pdf (PDF.js doc), url (images) }
  pages: [],       // organize view: { key, fileId, page, rotate, blank, size }
  selected: new Set(),
  values: {},
  results: [],
  urls: [],
  carry: null,
  busy: false
};
let nextId = 1;

// ---------------------------------------------------------------------------
// Home page

function renderHome() {
  const grid = $('tool-grid');
  grid.textContent = '';
  for (const t of TOOLS) {
    grid.append(h('li', null, h('a', { class: 'tool-card', href: '#/' + t.id },
      h('span', { class: 'tool-icon', html: icon(t.id) }),
      h('span', { class: 'tool-text' }, h('strong', null, t.name), h('span', null, t.short)))));
  }
  const carry = $('carry');
  carry.hidden = !state.carry;
  carry.textContent = '';
  if (state.carry) {
    carry.append(h('p', null, 'Pick a tool to keep working on ', h('strong', null, state.carry.map((c) => c.name).join(', ')), '.'),
      h('button', { type: 'button', class: 'ghost small', onclick: () => { state.carry = null; renderHome(); } }, 'Cancel'));
  }
}

// ---------------------------------------------------------------------------
// Routing

function route() {
  const id = location.hash.replace(/^#\/?/, '');
  const tool = TOOLS.find((t) => t.id === id);
  resetTool();
  if (!tool) {
    state.tool = null;
    $('home').hidden = false;
    $('tool').hidden = true;
    document.title = 'PDF Toolbox: merge, split, compress and convert PDF files in your browser';
    renderHome();
    return;
  }
  state.tool = tool;
  $('home').hidden = true;
  $('tool').hidden = false;
  document.title = tool.name + ' · PDF Toolbox';
  $('tool-title').textContent = tool.name;
  $('tool-desc').textContent = tool.short;
  $('tool-icon').innerHTML = icon(tool.id);
  $('run').textContent = tool.action;
  const input = $('file-input');
  input.multiple = !!tool.multiple;
  input.accept = acceptList(tool.accept);
  $('drop-label').textContent = tool.multiple ? 'Choose files' : 'Choose a PDF file';
  state.values = Object.fromEntries(tool.fields.map((f) => [f.key, f.value]));
  renderAll();
  $('main').focus({ preventScroll: true });
  window.scrollTo(0, 0);
  if (state.carry) {
    const carry = state.carry;
    state.carry = null;
    addFiles(carry.map((c) => new File([c.bytes], c.name, { type: c.type || 'application/pdf' })));
  }
}

function acceptList(accept) {
  const parts = [];
  if (accept.includes('pdf')) parts.push('application/pdf', '.pdf');
  if (accept.includes('image')) parts.push('image/*', '.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp');
  return parts.join(',');
}

function resetTool() {
  for (const f of state.files) cleanupFile(f);
  state.files = [];
  state.pages = [];
  state.selected = new Set();
  clearResults();
  setStatus('');
  state.busy = false;
}

function cleanupFile(f) {
  if (f.pdf) f.pdf.destroy().catch(() => {});
  if (f.url) URL.revokeObjectURL(f.url);
}

function clearResults() {
  for (const u of state.urls) URL.revokeObjectURL(u);
  state.urls = [];
  state.results = [];
  $('results').hidden = true;
  $('result-list').textContent = '';
  $('result-actions').textContent = '';
}

// ---------------------------------------------------------------------------
// Reading files

async function addFiles(fileList) {
  const tool = state.tool;
  if (!tool || state.busy) return;
  let list = Array.from(fileList || []);
  if (!list.length) return;
  if (!tool.multiple) {
    list = list.slice(0, 1);
    for (const f of state.files) cleanupFile(f);
    state.files = [];
    state.selected = new Set();
  }
  clearResults();
  setStatus('Opening ' + (list.length > 1 ? list.length + ' files' : list[0].name) + '…');
  const problems = [];
  for (const file of list) {
    try {
      const entry = await readFile(file, tool);
      state.files.push(entry);
      if (tool.view === 'pages') addPagesOf(entry);
    } catch (err) {
      problems.push(file.name + ': ' + err.message);
    }
  }
  setStatus(problems.join('\n'), problems.length ? 'error' : '');
  renderAll();
  if (tool.onFile && state.files[0]) {
    try { await tool.onFile(state.files[0]); } catch (err) { setStatus(err.message, 'error'); }
  }
}

async function readFile(file, tool) {
  let bytes = new Uint8Array(await file.arrayBuffer());
  let type = T.detectType(bytes);
  let name = file.name || 'file';
  const wantsPdf = tool.accept.includes('pdf');
  const wantsImage = tool.accept.includes('image');
  if (type !== 'pdf' && (type || /^image\//.test(file.type) || /\.(webp|gif|bmp|avif|heic|heif|tiff?)$/i.test(name))) {
    if (!wantsImage) throw new Error('this tool needs a PDF file. Use "Images to PDF" for pictures.');
    if (!type) {
      bytes = await convertImage(file);
      type = T.detectType(bytes);
    }
  } else if (type === 'pdf') {
    if (!wantsPdf) throw new Error('this tool needs pictures. Use "PDF to images" or "Merge PDF" for PDF files.');
  } else {
    throw new Error('this type of file is not supported. Use PDF, JPG or PNG files.');
  }
  const entry = { id: nextId++, name, bytes, type, size: bytes.length, pageCount: 1, rotate: 0, pages: '' };
  if (type === 'pdf') {
    try {
      entry.pdf = await pdfjsLib.getDocument({ ...PDFJS_OPTIONS, data: bytes.slice() }).promise;
    } catch (err) {
      if (err && err.name === 'PasswordException') throw new Error('this PDF is protected by a password. Remove the protection first.');
      throw new Error('this PDF could not be opened. It may be damaged.');
    }
    entry.pageCount = entry.pdf.numPages;
    // pdf-lib cannot write encrypted files; check now rather than after the user has done all the work.
    try { await T.getInfo(bytes); } catch (err) {
      cleanupFile(entry);
      throw new Error(err.code === 'ENCRYPTED' ? 'this PDF is encrypted (it has editing restrictions). Remove the protection first.' : err.message);
    }
  } else {
    entry.url = URL.createObjectURL(new Blob([bytes], { type: type === 'png' ? 'image/png' : 'image/jpeg' }));
  }
  return entry;
}

/** Converts WebP, GIF, BMP, AVIF (and HEIC in Safari) to PNG or JPEG with the browser's decoder. */
async function convertImage(file) {
  let source;
  try {
    source = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch (err) {
    source = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('this browser cannot open this picture. Save it as JPG or PNG first.'));
      img.src = URL.createObjectURL(file);
    });
  }
  const canvas = document.createElement('canvas');
  canvas.width = source.width;
  canvas.height = source.height;
  canvas.getContext('2d').drawImage(source, 0, 0);
  const lossless = /png|gif|bmp|webp/i.test(file.type || file.name);
  const blob = await new Promise((r) => canvas.toBlob(r, lossless ? 'image/png' : 'image/jpeg', 0.92));
  if (!blob) throw new Error('this picture could not be converted.');
  return new Uint8Array(await blob.arrayBuffer());
}

// ---------------------------------------------------------------------------
// Rendering pages with PDF.js

const renderQueue = [];
let rendering = 0;

function queueRender(task) {
  return new Promise((resolve, reject) => {
    renderQueue.push({ task, resolve, reject });
    pump();
  });
}

function pump() {
  while (rendering < 2 && renderQueue.length) {
    const job = renderQueue.shift();
    rendering++;
    job.task().then(job.resolve, job.reject).finally(() => { rendering--; pump(); });
  }
}

const MAX_PIXELS = 16 * 1000 * 1000;

async function renderPageCanvas(pdf, pageIndex, scale, gray) {
  const page = await pdf.getPage(pageIndex + 1);
  let viewport = page.getViewport({ scale });
  const area = viewport.width * viewport.height;
  if (area > MAX_PIXELS) viewport = page.getViewport({ scale: scale * Math.sqrt(MAX_PIXELS / area) });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, viewport, background: 'white' }).promise;
  if (gray) {
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      d[i] = d[i + 1] = d[i + 2] = y;
    }
    ctx.putImageData(img, 0, 0);
  }
  page.cleanup();
  return { canvas, widthPt: page.view[2] - page.view[0], heightPt: page.view[3] - page.view[1], rotation: page.rotate };
}

function canvasBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The page picture could not be created (not enough memory?).'))), type, quality));
}

async function renderPageBlob(file, pageIndex, scale, type, quality) {
  const { canvas } = await renderPageCanvas(file.pdf, pageIndex, scale);
  const blob = await canvasBlob(canvas, type, quality);
  canvas.width = canvas.height = 0;
  return blob;
}

/** Thumbnail <img> for a page of a file; lazily rendered when it scrolls into view. */
function thumbnail(file, pageIndex) {
  const img = h('img', { alt: '', class: 'thumb-img loading', draggable: 'false' });
  if (file.type !== 'pdf') {
    img.src = file.url;
    img.classList.remove('loading');
    return img;
  }
  file.thumbs = file.thumbs || new Map();
  const cached = file.thumbs.get(pageIndex);
  if (cached) {
    img.src = cached;
    img.classList.remove('loading');
    return img;
  }
  img.dataset.file = file.id;
  img.dataset.page = pageIndex;
  observer.observe(img);
  return img;
}

const observer = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    observer.unobserve(e.target);
    const img = e.target;
    const file = state.files.find((f) => f.id === Number(img.dataset.file));
    if (!file || !file.pdf) continue;
    const pageIndex = Number(img.dataset.page);
    queueRender(async () => {
      if (!state.files.includes(file)) return;
      const page = await file.pdf.getPage(pageIndex + 1);
      const vp = page.getViewport({ scale: 1 });
      const scale = Math.min(2, (220 * (window.devicePixelRatio > 1 ? 1.5 : 1)) / Math.max(vp.width, vp.height));
      const blob = await renderPageBlob(file, pageIndex, scale, 'image/jpeg', 0.8);
      const url = URL.createObjectURL(blob);
      file.thumbs.set(pageIndex, url);
      img.src = url;
      img.classList.remove('loading');
    }).catch(() => { img.classList.remove('loading'); img.classList.add('broken'); });
  }
}, { rootMargin: '300px' });

// ---------------------------------------------------------------------------
// Workspace views

function renderAll() {
  const tool = state.tool;
  if (!tool) return;
  const hasFiles = state.files.length > 0;
  $('drop').classList.toggle('compact', hasFiles);
  $('drop-label').textContent = hasFiles ? (tool.multiple ? 'Add more files' : 'Choose another file') : (tool.multiple ? 'Choose files' : 'Choose a PDF file');
  $('drop-hint').textContent = hasFiles ? 'or drop them here' : (tool.accept === 'image'
    ? 'or drop pictures here. JPG, PNG, WebP, GIF and BMP work.'
    : tool.accept === 'pdf' ? 'or drop it here.' : 'or drop PDFs and pictures here.') ;
  renderWorkspace();
  renderOptions();
  $('run').disabled = !hasFiles || state.busy;
  $('clear').hidden = !hasFiles;
}

function renderWorkspace() {
  const ws = $('workspace');
  ws.textContent = '';
  const tool = state.tool;
  if (!state.files.length) return;
  if (tool.view === 'files') ws.append(renderFileList());
  else if (tool.view === 'pages') ws.append(renderOrganizer());
  else ws.append(renderSingle());
}

function fileMeta(f) {
  return (f.type === 'pdf' ? f.pageCount + ' page' + (f.pageCount > 1 ? 's' : '') : f.type.toUpperCase() + ' image') + ' · ' + T.formatBytes(f.size);
}

function renderFileList() {
  const tool = state.tool;
  const list = h('ol', { class: 'file-list' });
  state.files.forEach((f, i) => {
    const row = h('li', { class: 'file-row', draggable: state.files.length > 1 ? 'true' : null, 'data-index': i },
      h('span', { class: 'file-thumb' }, thumbnail(f, 0)),
      h('span', { class: 'file-info' },
        h('strong', { class: 'file-name', title: f.name }, f.name),
        h('span', { class: 'file-meta' }, fileMeta(f)),
        tool.perFilePages && f.type === 'pdf' && f.pageCount > 1 ? h('label', { class: 'file-pages' }, 'Pages ',
          h('input', { type: 'text', value: f.pages, placeholder: 'all', 'aria-label': 'Pages of ' + f.name + ' to include',
            oninput: (e) => { f.pages = e.target.value; validateRange(e.target, f.pageCount); } })) : null),
      h('span', { class: 'file-buttons' },
        tool.perFilePages ? h('button', { type: 'button', class: 'icon-btn', title: 'Rotate', 'aria-label': 'Rotate ' + f.name,
          onclick: () => { f.rotate = (f.rotate + 90) % 360; renderWorkspace(); } }, f.rotate ? '↻ ' + f.rotate + '°' : '↻') : null,
        h('button', { type: 'button', class: 'icon-btn', title: 'Move up', 'aria-label': 'Move ' + f.name + ' up', disabled: i === 0, onclick: () => moveFile(i, i - 1) }, '↑'),
        h('button', { type: 'button', class: 'icon-btn', title: 'Move down', 'aria-label': 'Move ' + f.name + ' down', disabled: i === state.files.length - 1, onclick: () => moveFile(i, i + 1) }, '↓'),
        h('button', { type: 'button', class: 'icon-btn danger', title: 'Remove', 'aria-label': 'Remove ' + f.name, onclick: () => removeFile(i) }, '✕')));
    if (f.rotate) row.querySelector('.thumb-img').style.transform = 'rotate(' + f.rotate + 'deg)';
    row.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-row', String(i)); e.dataTransfer.effectAllowed = 'move'; row.classList.add('dragging'); });
    row.addEventListener('dragend', () => row.classList.remove('dragging'));
    row.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/x-row')) { e.preventDefault(); row.classList.add('over'); } });
    row.addEventListener('dragleave', () => row.classList.remove('over'));
    row.addEventListener('drop', (e) => {
      const from = e.dataTransfer.getData('text/x-row');
      if (from === '') return;
      e.preventDefault();
      e.stopPropagation();
      moveFile(Number(from), i);
    });
    list.append(row);
  });
  const wrap = h('div', null, list);
  if (state.files.length > 1) {
    wrap.append(h('div', { class: 'list-tools' },
      h('span', { class: 'hint' }, 'Drag the files, or use the arrows, to change the order.'),
      h('button', { type: 'button', class: 'ghost small', onclick: () => { state.files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })); renderWorkspace(); } }, 'Sort A to Z')));
  }
  return wrap;
}

function moveFile(from, to) {
  if (to < 0 || to >= state.files.length || from === to) return;
  const [f] = state.files.splice(from, 1);
  state.files.splice(to, 0, f);
  clearResults();
  renderWorkspace();
}

function removeFile(i) {
  const [f] = state.files.splice(i, 1);
  if (state.tool.view === 'pages') state.pages = state.pages.filter((p) => p.fileId !== f.id);
  cleanupFile(f);
  clearResults();
  renderAll();
}

function validateRange(input, pageCount) {
  try {
    if (input.value.trim()) T.parsePageRanges(input.value, pageCount);
    input.setCustomValidity('');
    input.removeAttribute('aria-invalid');
    return true;
  } catch (err) {
    input.setCustomValidity(err.message);
    input.setAttribute('aria-invalid', 'true');
    input.title = err.message;
    return false;
  }
}

// --- Single PDF with page thumbnails (and optional selection)

function renderSingle() {
  const f = state.files[0];
  const tool = state.tool;
  const head = h('div', { class: 'single-head' },
    h('span', { class: 'file-info' }, h('strong', { class: 'file-name', title: f.name }, f.name), h('span', { class: 'file-meta' }, fileMeta(f))));
  if (tool.select) {
    head.append(h('span', { class: 'select-tools' },
      h('button', { type: 'button', class: 'ghost small', onclick: () => selectPages([...Array(f.pageCount).keys()]) }, 'Select all'),
      h('button', { type: 'button', class: 'ghost small', onclick: () => selectPages([]) }, 'Clear')));
  }
  const grid = h('ol', { class: 'page-grid' + (tool.select ? ' selectable' : '') });
  let last = null;
  for (let p = 0; p < f.pageCount; p++) {
    const card = h('li', { class: 'page-card', 'data-page': p },
      h('span', { class: 'thumb' }, thumbnail(f, p)),
      h('span', { class: 'page-label' }, String(p + 1)));
    if (tool.select) {
      card.tabIndex = 0;
      card.setAttribute('role', 'checkbox');
      const toggle = (e) => {
        const sel = new Set(state.selected);
        if (e.shiftKey && last != null) {
          const [a, b] = last < p ? [last, p] : [p, last];
          for (let i = a; i <= b; i++) sel.add(i);
        } else if (sel.has(p)) sel.delete(p); else sel.add(p);
        last = p;
        selectPages([...sel].sort((x, y) => x - y));
      };
      card.addEventListener('click', toggle);
      card.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggle(e); } });
    }
    grid.append(card);
  }
  const wrap = h('div', { class: 'single' }, head, grid);
  if (tool.select) wrap.append(h('p', { class: 'hint' }, 'Click pages to select them. Shift-click selects a run of pages.'));
  setTimeout(paintSelection, 0);
  return wrap;
}

function selectPages(indices) {
  state.selected = new Set(indices);
  setField('pages', T.formatPageRanges(indices));
  paintSelection();
}

function paintSelection() {
  const tool = state.tool;
  if (!tool || !tool.select) return;
  const rotate = tool.id === 'rotate' ? Number(state.values.angle) : 0;
  const all = !state.selected.size && tool.id === 'rotate';
  document.querySelectorAll('.page-card').forEach((card) => {
    const p = Number(card.dataset.page);
    const on = state.selected.has(p);
    card.classList.toggle('selected', on);
    card.classList.toggle('dim', tool.id === 'delete' && on);
    card.setAttribute('aria-checked', on ? 'true' : 'false');
    const img = card.querySelector('.thumb-img');
    if (img) img.style.transform = rotate && (on || all) ? 'rotate(' + rotate + 'deg)' : '';
  });
}

// --- Organizer (pages from several files)

function addPagesOf(f) {
  for (let p = 0; p < f.pageCount; p++) state.pages.push({ key: f.id + ':' + p + ':' + Math.random(), fileId: f.id, page: f.type === 'pdf' ? p : 0, rotate: 0 });
}

function renderOrganizer() {
  const grid = h('ol', { class: 'page-grid organize' });
  const multi = state.files.length > 1;
  state.pages.forEach((p, i) => {
    const f = state.files.find((x) => x.id === p.fileId);
    const thumb = p.blank ? h('span', { class: 'blank-page' }, 'Blank') : thumbnail(f, p.page);
    if (p.rotate) thumb.style.transform = 'rotate(' + p.rotate + 'deg)';
    const label = p.blank ? 'Blank page' : (multi ? 'File ' + (state.files.indexOf(f) + 1) + ', ' : '') + (f.type === 'pdf' ? 'page ' + (p.page + 1) : 'image');
    const card = h('li', { class: 'page-card org', draggable: 'true', 'data-index': i },
      h('span', { class: 'thumb' }, thumb),
      h('span', { class: 'page-label' }, h('b', null, String(i + 1)), ' ', h('small', null, label)),
      h('span', { class: 'card-tools' },
        h('button', { type: 'button', class: 'icon-btn', title: 'Move left', 'aria-label': 'Move page ' + (i + 1) + ' left', disabled: i === 0, onclick: () => movePage(i, i - 1) }, '←'),
        h('button', { type: 'button', class: 'icon-btn', title: 'Rotate left', 'aria-label': 'Rotate page ' + (i + 1) + ' left', onclick: () => { p.rotate = (p.rotate + 270) % 360; renderWorkspace(); } }, '↺'),
        h('button', { type: 'button', class: 'icon-btn', title: 'Rotate right', 'aria-label': 'Rotate page ' + (i + 1) + ' right', onclick: () => { p.rotate = (p.rotate + 90) % 360; renderWorkspace(); } }, '↻'),
        h('button', { type: 'button', class: 'icon-btn danger', title: 'Delete', 'aria-label': 'Delete page ' + (i + 1), onclick: () => { state.pages.splice(i, 1); clearResults(); renderAll(); } }, '✕'),
        h('button', { type: 'button', class: 'icon-btn', title: 'Move right', 'aria-label': 'Move page ' + (i + 1) + ' right', disabled: i === state.pages.length - 1, onclick: () => movePage(i, i + 1) }, '→')));
    card.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-page', String(i)); e.dataTransfer.effectAllowed = 'move'; card.classList.add('dragging'); });
    card.addEventListener('dragend', () => card.classList.remove('dragging'));
    card.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/x-page')) { e.preventDefault(); card.classList.add('over'); } });
    card.addEventListener('dragleave', () => card.classList.remove('over'));
    card.addEventListener('drop', (e) => {
      const from = e.dataTransfer.getData('text/x-page');
      if (from === '') return;
      e.preventDefault();
      e.stopPropagation();
      movePage(Number(from), i);
    });
    grid.append(card);
  });
  const bar = h('div', { class: 'list-tools' },
    h('span', { class: 'hint' }, state.pages.length + ' page' + (state.pages.length === 1 ? '' : 's') + '. Drag pages, or use the arrows, to reorder.'),
    h('span', { class: 'select-tools' },
      h('button', { type: 'button', class: 'ghost small', onclick: () => { state.pages.push({ key: 'blank:' + Math.random(), blank: true, size: lastPageSize(), rotate: 0 }); renderAll(); } }, 'Add blank page'),
      h('button', { type: 'button', class: 'ghost small', onclick: () => { state.pages.reverse(); renderWorkspace(); } }, 'Reverse order'),
      h('button', { type: 'button', class: 'ghost small', onclick: () => { state.pages = []; state.files.forEach(addPagesOf); renderAll(); } }, 'Reset')));
  return h('div', null, bar, grid);
}

function lastPageSize() {
  return T.PAPER.a4;
}

function movePage(from, to) {
  if (to < 0 || to >= state.pages.length || from === to) return;
  const [p] = state.pages.splice(from, 1);
  state.pages.splice(to, 0, p);
  clearResults();
  renderWorkspace();
}

// ---------------------------------------------------------------------------
// Options form

function renderOptions() {
  const tool = state.tool;
  const form = $('options');
  form.textContent = '';
  const show = state.files.length > 0 && tool.fields.length > 0 && (!tool.fieldsIf || tool.fieldsIf());
  form.hidden = !show;
  if (!show) return;
  for (const field of tool.fields) {
    const id = 'opt-' + field.key;
    const visible = !field.showIf || field.showIf(state.values);
    let control;
    if (field.type === 'radio') {
      control = h('fieldset', { class: 'field radio' }, h('legend', null, field.label),
        field.options.map(([value, label]) => h('label', null,
          h('input', { type: 'radio', name: id, value, checked: String(state.values[field.key]) === value, onchange: () => setValue(field.key, value) }), ' ', label)));
    } else if (field.type === 'checkbox') {
      control = h('div', { class: 'field check' }, h('label', null,
        h('input', { type: 'checkbox', id, checked: !!state.values[field.key], onchange: (e) => setValue(field.key, e.target.checked) }), ' ', field.label));
    } else {
      let input;
      if (field.type === 'select') {
        input = h('select', { id, onchange: (e) => setValue(field.key, e.target.value) },
          field.options.map(([value, label]) => h('option', { value, selected: String(state.values[field.key]) === value }, label)));
      } else {
        input = h('input', { id, type: field.type === 'number' ? 'number' : 'text', value: state.values[field.key] ?? '', placeholder: field.placeholder, min: field.min, inputmode: field.type === 'number' ? 'numeric' : null,
          oninput: (e) => {
            state.values[field.key] = e.target.value;
            if (field.selection) syncSelectionFromText(e.target);
          } });
      }
      control = h('div', { class: 'field' }, h('label', { for: id }, field.label), input, field.help ? h('small', null, field.help) : null);
    }
    control.hidden = !visible;
    control.dataset.key = field.key;
    form.append(control);
  }
}

function setValue(key, value) {
  state.values[key] = value;
  clearResults();
  const tool = state.tool;
  // Re-evaluate which fields are shown without rebuilding the form (keeps focus).
  for (const field of tool.fields) {
    const el = $('options').querySelector('[data-key="' + field.key + '"]');
    if (el) el.hidden = !(!field.showIf || field.showIf(state.values));
  }
  paintSelection();
}

function setField(key, value) {
  state.values[key] = value;
  const el = document.getElementById('opt-' + key);
  if (el) {
    el.value = value;
    if (key === 'pages' && state.files[0]) validateRange(el, state.files[0].pageCount);
  }
}

function syncSelectionFromText(input) {
  const f = state.files[0];
  if (!f) return;
  if (!validateRange(input, f.pageCount)) return;
  state.selected = new Set(input.value.trim() ? T.parsePageRanges(input.value, f.pageCount) : []);
  paintSelection();
}

// ---------------------------------------------------------------------------
// Running a tool

async function run() {
  const tool = state.tool;
  if (!tool || state.busy || !state.files.length) return;
  const invalid = $('options').querySelector('input:invalid');
  if (invalid) { setStatus(invalid.validationMessage, 'error'); invalid.focus(); return; }
  state.busy = true;
  clearResults();
  $('run').disabled = true;
  document.body.classList.add('busy');
  setStatus('Working…');
  const started = Date.now();
  try {
    await nextFrame();
    const values = { ...state.values };
    const results = await tool.run(values, (text) => setStatus('Working… ' + text));
    showResults(results, results.summary);
    setStatus('Done in ' + ((Date.now() - started) / 1000).toFixed(1) + ' s.', 'ok');
  } catch (err) {
    console.error(err);
    setStatus(err && err.message ? err.message : String(err), 'error');
  } finally {
    state.busy = false;
    document.body.classList.remove('busy');
    $('run').disabled = !state.files.length;
  }
}

function mimeOf(name) {
  return /\.png$/i.test(name) ? 'image/png' : /\.jpe?g$/i.test(name) ? 'image/jpeg' : /\.zip$/i.test(name) ? 'application/zip' : 'application/pdf';
}

function blobUrl(bytes, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  state.urls.push(url);
  return url;
}

function showResults(results, summary) {
  state.results = results;
  const list = $('result-list');
  list.textContent = '';
  $('results-summary').textContent = summary || (results.length > 1 ? results.length + ' files.' : '');
  for (const r of results) {
    const type = mimeOf(r.name);
    const url = blobUrl(r.bytes, type);
    const preview = h('span', { class: 'result-thumb' });
    if (type.startsWith('image/')) preview.append(h('img', { src: url, alt: '' }));
    else previewPdf(r.bytes, preview);
    list.append(h('li', { class: 'result' }, preview,
      h('span', { class: 'file-info' }, h('strong', { class: 'file-name', title: r.name }, r.name), h('span', { class: 'file-meta' }, T.formatBytes(r.bytes.length))),
      h('span', { class: 'result-buttons' },
        type === 'application/pdf' ? h('a', { class: 'button ghost small', href: url, target: '_blank', rel: 'noopener' }, 'Open') : null,
        h('a', { class: 'button primary small', href: url, download: r.name }, 'Download'))));
  }
  const actions = $('result-actions');
  actions.textContent = '';
  if (results.length > 1) {
    const base = T.baseName(state.files[0].name);
    actions.append(h('button', { type: 'button', class: 'primary', onclick: () => {
      const zip = T.createZip(results.map((r) => ({ name: r.name, bytes: r.bytes })));
      download(blobUrl(zip, 'application/zip'), base + '_' + state.tool.id + '.zip');
    } }, 'Download all (ZIP)'));
  }
  const files = results.map((r) => new File([r.bytes], r.name, { type: mimeOf(r.name) }));
  if (navigator.canShare && navigator.canShare({ files })) {
    actions.append(h('button', { type: 'button', class: 'ghost', onclick: () => navigator.share({ files }).catch(() => {}) }, 'Share'));
  }
  if (results.every((r) => mimeOf(r.name) === 'application/pdf')) {
    actions.append(h('button', { type: 'button', class: 'ghost', onclick: () => {
      state.carry = results.map((r) => ({ name: r.name, bytes: r.bytes, type: 'application/pdf' }));
      location.hash = '#/';
    } }, 'Use in another tool'));
  }
  $('results').hidden = false;
  $('results').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function download(url, name) {
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
}

async function previewPdf(bytes, target) {
  try {
    const pdf = await pdfjsLib.getDocument({ ...PDFJS_OPTIONS, data: bytes.slice() }).promise;
    const { canvas } = await queueRender(() => renderPageCanvas(pdf, 0, 0.35));
    const blob = await canvasBlob(canvas, 'image/jpeg', 0.8);
    target.append(h('img', { src: blobUrl(blob, 'image/jpeg'), alt: '' }));
    pdf.destroy();
  } catch (err) {
    target.classList.add('broken');
  }
}

// ---------------------------------------------------------------------------
// Compression helpers (browser side)

async function recodeJpeg(jpeg, info, maxSide, quality) {
  const bitmap = await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' }), { imageOrientation: 'none' });
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h2 = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h2;
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, w, h2);
  bitmap.close && bitmap.close();
  const blob = await canvasBlob(canvas, 'image/jpeg', quality);
  canvas.width = canvas.height = 0;
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width: w, height: h2, components: 3 };
}

/** Re-creates a PDF from pictures of its pages (smallest result, text no longer selectable). */
async function rasterize(file, options, progress) {
  const pages = [];
  for (let i = 0; i < file.pageCount; i++) {
    progress(i, file.pageCount);
    const r = await renderPageCanvas(file.pdf, i, options.dpi / 72, options.gray);
    const blob = await canvasBlob(r.canvas, 'image/jpeg', options.quality);
    r.canvas.width = r.canvas.height = 0;
    const quarter = r.rotation % 180 !== 0;
    pages.push({ bytes: new Uint8Array(await blob.arrayBuffer()), width: quarter ? r.heightPt : r.widthPt, height: quarter ? r.widthPt : r.heightPt });
    await nextFrame();
  }
  return T.picturesToPdf(pages);
}

// ---------------------------------------------------------------------------
// Wiring

function setup() {
  if (location.protocol === 'file:') {
    $('main').prepend(h('p', { class: 'status error' }, 'Browsers block this page when it is opened as a file. Open it from a web address instead (see the README: "Run it on your computer").'));
  }
  const drop = $('drop');
  const input = $('file-input');
  drop.addEventListener('click', () => input.click());
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  input.addEventListener('change', () => { addFiles(input.files); input.value = ''; });
  // Files can be dropped anywhere on a tool page.
  document.addEventListener('dragover', (e) => {
    if (!state.tool || !e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    drop.classList.add('hover');
  });
  document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) drop.classList.remove('hover'); });
  document.addEventListener('drop', (e) => {
    drop.classList.remove('hover');
    if (!state.tool || !e.dataTransfer.files.length) return;
    e.preventDefault();
    addFiles(e.dataTransfer.files);
  });
  document.addEventListener('paste', (e) => {
    if (!state.tool || /INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
    const files = Array.from(e.clipboardData.files || []);
    if (files.length) { e.preventDefault(); addFiles(files.map((f, i) => f.name && f.name !== 'image.png' ? f : new File([f], 'pasted-' + (i + 1) + '.' + (f.type.split('/')[1] || 'png'), { type: f.type }))); }
  });
  $('run').addEventListener('click', run);
  $('clear').addEventListener('click', () => { resetTool(); state.values = Object.fromEntries(state.tool.fields.map((f) => [f.key, f.value])); renderAll(); });
  $('options').addEventListener('submit', (e) => { e.preventDefault(); run(); });
  window.addEventListener('hashchange', route);
  route();
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

window.PdfToolboxApp = { state, TOOLS };
setup();
