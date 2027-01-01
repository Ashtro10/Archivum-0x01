# Reading the web: pages that need JavaScript

Code: `sidecar/render.mjs`, used by `research.mjs` when it reads pages. Tests: `test/render.test.mjs`, a local server
read by a real headless Chromium standing in for Edge.

## How research reads a page

1. **Wikimedia pages** go through their API.
2. **Everything else** is read over plain HTTP, as Markdown.
3. **If that gives almost no text** (under about 60 words, or "enable JavaScript"), the computer's own browser renders
   the page. That's Microsoft Edge, which is on every Windows 11 computer, else Chrome or Chromium.
   - It runs headless, one page at a time, with a fresh throwaway profile: no cookies and none of the user's sign-ins.
   - It has a time budget and the same URL safety guard as every fetch.
   - The browser is closed after each page; none is left running.
4. **If the top pages can't be read,** the next best pages are read too (`09fb84d`, `f8ce60c`). Nothing is concluded
   from one failed page.

It doesn't log in, solve CAPTCHAs, or get around paywalls, blocks or access controls.

## Scrapling and browser-use

Both were studied. Both are Python stacks (Scrapling is BSD-3-Clause; browser-use is MIT, and needs an LLM to drive
the browser). Bundling either would add a Python browser runtime to every install. CLU uses the browser the computer
already has, and its own extraction and ranking.

## Tested

| Case | How |
| ---- | --- |
| Static HTML | Local server |
| JavaScript-built page | Rendered in 1.15 s |
| Table | Rows kept |
| Redirect | Followed |
| Failing site | Gives nothing rather than a made-up page |
| Blocked URL | Never rendered |
| Failed and duplicate sources on the live web | Linux CI research probe |

## Not yet

- PDF text extraction in research.
- OCR.
- Pagination.
- Infinite-scroll pages.
