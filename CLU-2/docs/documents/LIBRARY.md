# The document library

Code: `sidecar/documents.mjs` (the archive from Subsystem 2: import, passages, BM25 search) plus `sidecar/docmeta.mjs`
(this round). Tests: `test/archive.test.mjs`, `test/library.test.mjs`.

## What it does now

| | |
| - | - |
| **Formats** | Text, Markdown, CSV, HTML, JSON, code, PDF, Word, **Excel** (row by row, shared strings resolved), **PowerPoint** (slide by slide), **pictures by OCR** |
| **OCR** | Windows' own engine (Windows.Media.Ocr, part of Windows: nothing downloaded; needs an OCR language, which Windows has for its display language). Tesseract where installed. Used only when a picture is imported. No engine: the picture is refused and nothing is invented |
| **Secrets** | Passwords, API keys and tokens, private keys, recovery and backup codes, and seed phrases are removed **before** anything is stored or indexed. They're never searchable and never in a passage a model is given. The document says what was removed |
| **Category** | Receipt, invoice, bank statement, contract, letter, report, manual, certificate, medical, tax, travel, academic, code, notes or other, with a confidence |
| **Metadata** | Dates (several formats, day first), amounts with currency and the total, correspondent (a `From:` line, a company-like letterhead, an email's domain), tags |
| **Corrections** | Correcting a document's category teaches the classifier its distinctive words. A similar document is then filed in your category |
| **Duplicates** | The same file is refused (SHA-256). A near-duplicate (the same words re-saved, or a scan and its PDF) is noticed and both are kept |
| **Finding** | Full-text search (BM25 over passages), and `find` by category, tag, correspondent or date range |

**Passwords:** keep them in an encrypted password manager such as KeePass or Bitwarden. CLU never keeps them as
searchable text.

## Studied, not embedded

Docling (MIT), Karakeep (AGPL-3.0) and Paperless-ngx (GPL-3.0) are server applications: Python or Node services with
databases, OCR engines and workers. Their useful ideas (classification, correspondents, tags, OCR, duplicate
detection, corrections that teach) are implemented natively here, lightweight and portable.

## Not yet

- Semantic (embedding) search.
- Summaries, and links between documents and investigations.
- A panel view of categories and tags (they're in each document's record).
- Docling-quality layout analysis of complex PDFs.
- Windows OCR tested on a real Windows machine: it's tested with simulated output.
