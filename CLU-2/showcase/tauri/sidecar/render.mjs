// CLU: reading a page that needs JavaScript (docs/research/WEB.md). Research reads pages over plain HTTP first; when
// that gives almost no text (a page built by its scripts), it asks a browser already on the computer to render it:
// Microsoft Edge (on every Windows 11 computer), else Chrome or Chromium. Headless, one page, a fresh throwaway profile
// (no cookies, no sign-ins: nothing of the user's), a time budget, the same URL guard as every fetch, and the browser
// closed afterwards: no browser is left running. It doesn't log in, solve CAPTCHAs or get round paywalls or blocks:
// a page that refuses is reported as refused.
// Scrapling and browser-use (Python) were studied; both would add a Python and browser stack to every install, so
// this uses the browser the computer has, and CLU's own extraction.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function findBrowser({ platform = process.platform, env = process.env, exists = fs.existsSync } = {}) {
  if (env.CLU_BROWSER && exists(env.CLU_BROWSER)) return env.CLU_BROWSER;
  const win = [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA].filter(Boolean);
  const cands = platform === 'win32'
    ? win.flatMap((d) => [path.win32.join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), path.win32.join(d, 'Google', 'Chrome', 'Application', 'chrome.exe')])
    : platform === 'darwin' ? ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
      : ['/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/opt/pw-browsers/chromium', '/snap/bin/chromium'];
  return cands.find((p) => exists(p)) ?? null;
}

/** HTML to reading text: no scripts, styles or tags; headings, paragraphs, list items and table rows kept as lines. */
export function htmlToText(html) {
  return String(html)
    .replace(/<(script|style|noscript|svg|template)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<h([1-6])[^>]*>/gi, (m, n) => `\n\n${'#'.repeat(Number(n))} `)
    .replace(/<\/(td|th)>/gi, ' | ').replace(/<(br|\/p|\/div|\/tr|\/li|\/h[1-6]|\/section|\/article|\/table)[^>]*>/gi, '\n').replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(Number(d)))
    .replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** The page's text after its scripts have run, or null (no browser, refused, too slow). */
export async function renderPage(url, { ms = 12_000, guard = null, browser = findBrowser(), signal } = {}) {
  if (!browser || !/^https?:\/\//i.test(String(url))) return null;
  if (guard) { try { const v = await guard(url); if (v === false || typeof v === 'string' || v?.level === 'block') return null; } catch { return null; } }
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'clu-render-'));
  const args = ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-background-networking', '--mute-audio', '--no-sandbox',
    `--user-data-dir=${profile}`, `--virtual-time-budget=${Math.max(2000, ms - 3000)}`, '--dump-dom', String(url)];
  try {
    const html = await new Promise((resolve) => {
      let out = '', done = false;
      const p = spawn(browser, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      const end = (v) => { if (done) return; done = true; clearTimeout(t); try { p.kill('SIGKILL'); } catch {} resolve(v); };
      const t = setTimeout(() => end(out || null), ms);
      signal?.addEventListener?.('abort', () => end(null), { once: true });
      p.stdout.on('data', (d) => { out += d; if (out.length > 8_000_000) end(out); });
      p.on('error', () => end(null));
      p.on('close', () => end(out || null));
    });
    if (!html) return null;
    const text = htmlToText(html);
    return text.length > 50 ? text : null;
  } finally { try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* the browser may hold it a moment */ } }
}

/** A page read over HTTP that is mostly empty: little readable text, or a script-app shell. */
export function needsRender(text) {
  const t = String(text ?? '');
  const words = (t.replace(/\[[^\]]*\]\([^)]*\)/g, ' ').match(/\p{L}{3,}/gu) ?? []).length;
  return words < 60 || /enable javascript|requires javascript|javascript is (disabled|required)|you need to enable javascript/i.test(t);
}
