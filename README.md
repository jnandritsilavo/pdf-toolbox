# PDF Toolbox

A free, private set of PDF tools that runs entirely in your web browser.
Merge, split, organize, compress and convert PDF files without uploading
them anywhere: every file stays on your own computer or phone.

**Live app:** https://jnandritsilavo.github.io/pdf-toolbox/ (once GitHub Pages is enabled, see below)

## Tools

| Tool | What it does |
| --- | --- |
| **Merge PDF** | Combine several PDFs (and images) into one file, in the order you choose. |
| **Organize pages** | Reorder, rotate and delete pages, or insert blank pages, with live thumbnails. |
| **Split PDF** | One file per page, one file every *n* pages, or custom ranges such as `1-3, 4-8, 9-`. |
| **Extract pages** | Keep only the pages you pick, in a new PDF. |
| **Delete pages** | Remove the pages you pick. |
| **Rotate pages** | Turn all pages, or just some of them, by 90°, 180° or 270°. |
| **Compress PDF** | Re-encode photos at a lower resolution and quality, with four levels from *light* to *maximum*. |
| **Images to PDF** | Turn JPG, PNG, WebP, GIF or BMP images into a PDF (A4, Letter, or the size of each image). |
| **PDF to images** | Save each page as a JPG or PNG picture, at 72 to 300 DPI. |
| **Page numbers** | Stamp page numbers such as `3` or `Page 3 of 10`, in the position you choose. |
| **Watermark** | Write a diagonal text such as `DRAFT` or `CONFIDENTIAL` across the pages. |
| **Edit metadata** | Change or remove the title, author, subject and keywords. |

Other features:

- Drag and drop files, or pick them from your device.
- Page selection by clicking thumbnails or by typing ranges (`1-3, 5`, `8-`, `odd`, `even`, `last`).
- Several results are offered one by one or together as a ZIP file.
- "Use in another tool" passes a result straight to the next tool (for example: merge, then compress).
- Works offline once loaded (it is a Progressive Web App and can be installed on a phone or computer).
- Light and dark themes follow your system setting.

## Privacy

There is no server. The page is a set of static files: the PDF processing is done by JavaScript in
your browser, so your documents are never sent over the network. You can check this in your
browser's developer tools (Network tab) while you use any tool.

## Running it yourself

The app is plain HTML, CSS and JavaScript with no build step. Because it uses JavaScript modules
and a web worker, browsers will not run it from a `file://` address: it has to be served over
HTTP. Any static web server works, for example:

```bash
npm start
# same as: npx http-server -c-1 -p 8080 .
```

Then open http://localhost:8080 in your browser.

### Publishing on GitHub Pages

In the repository, open **Settings > Pages**, choose **Deploy from a branch**, branch `main`,
folder `/ (root)`, then **Save**. After a minute the app is available at
`https://<your-user-name>.github.io/pdf-toolbox/`.

## Known limitations

- Password-protected or encrypted PDFs are not supported: remove the protection first.
- Merging, organizing, extracting and splitting keep the page content, links and annotations, but
  bookmarks (the outline) and fillable form fields may be lost or stop being interactive.
- *Compress PDF* only shrinks JPEG photos inside the file; PDFs made of text and vector drawings
  are usually already small. The *maximum* level turns every page into a picture, so the text can
  no longer be selected or searched.
- HEIC photos (from iPhones) can only be read by browsers that support them, such as Safari.
- Very large files are limited by the memory available to the browser.
- Adding or removing a password, signing, OCR and converting to or from Word are not included.

## JavaScript library

All PDF operations live in `pdf-toolbox.js`, which has no user interface and can be used on its
own in a browser (as `window.PdfToolbox`) or in Node.js. It needs
[pdf-lib](https://pdf-lib.js.org/), included in `vendor/`.

```js
// Node.js 20 or later
const fs = require('node:fs');
const PdfToolbox = require('./pdf-toolbox.js');

const a = fs.readFileSync('report.pdf');
const b = fs.readFileSync('appendix.pdf');

// Merge two files, keeping only pages 1-3 of the first one
const merged = await PdfToolbox.merge([
  { bytes: a, pages: '1-3' },
  { bytes: b }
]);

// Number the pages and add a watermark
const numbered = await PdfToolbox.addPageNumbers(merged, { format: 'Page {n} of {total}' });
const stamped = await PdfToolbox.addWatermark(numbered, { text: 'DRAFT' });
fs.writeFileSync('merged.pdf', stamped);

// Split into files of 5 pages each
const parts = await PdfToolbox.split(stamped, { every: 5 }, 'merged.pdf');
for (const part of parts) fs.writeFileSync(part.name, part.bytes);
```

Main functions:

| Function | Description |
| --- | --- |
| `getInfo(bytes)` | Page count, page sizes and rotation, title, author and other details. |
| `merge(files, options)` | Merge PDFs and images. Each file is `{ bytes, type?, pages?, rotate? }`. |
| `assemble(sources, pages, options)` | Build a PDF from any list of pages taken from several sources. |
| `extractPages(bytes, ranges)` / `removePages(bytes, ranges)` | Keep or delete pages. |
| `rotatePages(bytes, angle, ranges)` | Rotate pages by a multiple of 90°. |
| `reorderPages(bytes, order)` | Put the pages in a new order (zero-based page indexes, e.g. `[2, 0, 1]`). |
| `split(bytes, mode, fileName)` | `mode` is `{ each: true }`, `{ every: n }` or `{ ranges: '1-3, 4-' }`. |
| `imagesToPdf(images, options)` | JPG and PNG images to PDF (`size`, `orientation`, `margin`). |
| `addPageNumbers(bytes, options)` | `format`, `position`, `start`, `skipFirst`, `fontSize`, `pages`. |
| `addWatermark(bytes, options)` | `text`, `fontSize`, `opacity`, `angle`, `color`, `pages`. |
| `setMetadata(bytes, fields)` | Set or clear `title`, `author`, `subject`, `keywords`; `removeAll` clears everything. |
| `compress(bytes, options)` | Re-encodes JPEG images through a `recodeJpeg` callback you provide (the app uses a canvas). |
| `parsePageRanges(text, pageCount)` | Turns `"1-3, 5, last"` into zero-based page indexes. |
| `createZip(files)` | Packs `{ name, bytes }` files into a ZIP archive. |

Errors are thrown as `Error` objects named `ToolboxError`, with a `code` such as `NOT_PDF`,
`ENCRYPTED` or `BAD_RANGE` and a message that can be shown to users.

## Development

```bash
npm install   # installs jsdom, used only by the interface test
npm test      # runs the tests with node:test
```

- `test/engine.test.js` checks every PDF operation on generated files.
- `test/ui.test.js` walks through all twelve tools in a simulated browser (jsdom). It is skipped
  if jsdom is not installed.

Project layout:

```
index.html          the page
style.css           the styles
app.js              the interface (tools, thumbnails, results)
pdf-toolbox.js      the PDF engine, usable on its own
sw.js               the service worker for offline use
manifest.webmanifest, icon*.{svg,png}
vendor/             pdf-lib and PDF.js, with their licenses
test/               the tests and their sample images
```

## License

MIT, see [LICENSE](LICENSE). The bundled libraries keep their own licenses, listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md): pdf-lib (MIT) and PDF.js (Apache 2.0).
