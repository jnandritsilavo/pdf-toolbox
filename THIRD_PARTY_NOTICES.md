# Third-party software

PDF Toolbox ships unmodified copies of these libraries in the `vendor/` folder,
so that the app works offline and never loads code from another website.

| Library | Version | Files | License |
| --- | --- | --- | --- |
| [pdf-lib](https://github.com/Hopding/pdf-lib) | 1.17.1 | `vendor/pdf-lib.min.js` | MIT, see `vendor/pdf-lib.LICENSE.md` |
| [PDF.js](https://github.com/mozilla/pdf.js) (`pdfjs-dist`, legacy build) | 6.5.438 | `vendor/pdfjs/` | Apache-2.0, see `vendor/pdfjs/LICENSE` |

PDF.js includes data files with their own licenses, kept next to them:

- `vendor/pdfjs/standard_fonts/`: Foxit fonts (`LICENSE_FOXIT`, BSD-style) and Liberation fonts (`LICENSE_LIBERATION`, SIL Open Font License 1.1).
- `vendor/pdfjs/cmaps/`: Adobe character maps (`LICENSE`, BSD-3-Clause).
- `vendor/pdfjs/wasm/`: OpenJPEG, JBIG2 and QCMS decoders (license files in the same folder).
- `vendor/pdfjs/iccs/`: colour profile (`LICENSE`, CC0 1.0).
