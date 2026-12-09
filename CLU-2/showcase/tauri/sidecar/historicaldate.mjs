// CLU: when something happened, ported from the original CLU (branch claude/clu-android-ai-build-5cspi2 at 5748efb:
// core/.../history/Time.kt, HistoricalDate and DateParser). As precisely as it's known and never more: a day, a month, a
// year, a range ("between 2018 and 2019"), or unknown, optionally approximate ("around March 2018"). Kept as ISO days
// (yyyy-mm-dd) of the first and last possible day, never as an instant, so no time zone moves a date-only memory.

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const NAMES = MONTHS.map((m) => m[0].toUpperCase() + m.slice(1));
const pad = (n) => String(n).padStart(2, '0');
const iso = (y, m, d) => `${String(y).padStart(4, '0')}-${pad(m)}-${pad(d)}`;
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const valid = (y, m, d) => m >= 1 && m <= 12 && d >= 1 && d <= lastDay(y, m);
const parts = (s) => s.split('-').map(Number);

export const UNKNOWN = Object.freeze({ precision: 'unknown', start: null, end: null, approximate: false });
export const day = (y, m, d, approximate = false) => { if (!valid(y, m, d)) throw new Error('not a day'); return { precision: 'day', start: iso(y, m, d), end: iso(y, m, d), approximate }; };
export const month = (y, m, approximate = false) => { if (m < 1 || m > 12) throw new Error('not a month'); return { precision: 'month', start: iso(y, m, 1), end: iso(y, m, lastDay(y, m)), approximate }; };
export const year = (y, approximate = false) => ({ precision: 'year', start: iso(y, 1, 1), end: iso(y, 12, 31), approximate });
export const range = (from, to, approximate = false) => { const [a, b] = to < from ? [to, from] : [from, to]; return { precision: 'range', start: a, end: b, approximate }; };
export const known = (h) => !!h && h.precision !== 'unknown' && !!h.start;
/** True when the two can be the same time (their possible ranges overlap). */
export const overlaps = (h, from, to) => known(h) && !((h.end ?? h.start) < from) && !(h.start > to);

/** "12 March 2018", "March 2018", "around 2018", "between 2018 and 2019", "date unknown" (the original's wording). */
export function label(h) {
  if (!known(h)) return 'date unknown';
  const [sy, sm, sd] = parts(h.start), [ey, em, ed] = parts(h.end ?? h.start);
  let core;
  if (h.precision === 'day') core = `${sd} ${NAMES[sm - 1]} ${sy}`;
  else if (h.precision === 'month') core = `${NAMES[sm - 1]} ${sy}`;
  else if (h.precision === 'year') core = `${sy}`;
  else if (sd === 1 && sm === 1 && em === 12 && ed === 31) core = `between ${sy} and ${ey}`;
  else if (sd === 1 && ed === lastDay(ey, em)) core = `between ${NAMES[sm - 1]} ${sy} and ${NAMES[em - 1]} ${ey}`;
  else core = `between ${sd} ${NAMES[sm - 1]} ${sy} and ${ed} ${NAMES[em - 1]} ${ey}`;
  return h.approximate ? (h.precision === 'range' ? `roughly ${core}` : `around ${core}`) : core;
}

function monthOf(w) {
  const t = w.toLowerCase().replace(/\.+$/, '');
  if (t.length < 3) return null;
  const i = MONTHS.findIndex((m) => m.startsWith(t));
  return i >= 0 ? i + 1 : null;
}
const APPROX = /^(?:around|about|approximately|approx\.?|roughly|circa|c\.|~|sometime (?:in|around)|some ?time in|probably|maybe|i think)\s+/i;
const UNKNOWN_RE = /^(?:date\s+)?(?:unknown|not sure|don'?t know|no idea|\?|n\/?a|-|none|unknown date)$/i;
const RANGE = /^(?:somewhere |sometime )?(?:between|from)\s+(.+?)\s+(?:and|to|until|till|-|–)\s+(.+)$/i;
const DASH_RANGE = /^(\d{4})\s*[-–/]\s*(\d{4})$/;
const ISO = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/;
const DMY = /^(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([A-Za-z]+\.?),?\s+(\d{4})$/;
const MDY = /^([A-Za-z]+\.?)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/;
const SLASH = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/;
const MY = /^([A-Za-z]+\.?),?\s+(?:of\s+)?(\d{4})$/;
const Y = /^(?:in\s+|back in\s+)?(\d{4})$/;
const PART = /^(early|mid|middle of|late|end of|start of|beginning of|spring|summer|autumn|fall|winter)\s*(?:of\s+)?(\d{4})$/i;

/**
 * Reads the ways people say when something happened: "12 March 2018", "2018-03-12", "March 2018", "around March
 * 2018", "early 2019", "summer 2019", "2018", "somewhere between 2018 and 2019", "from March to June 2019", "date
 * unknown". → a date ({ precision, start, end, approximate }), UNKNOWN for "unknown" or nothing, or null when it isn't
 * a date it understands (the caller keeps the words rather than guessing).
 */
export function parse(raw) {
  if (raw == null) return null;
  let t = String(raw).trim().replace(/[.?!]+$/, '').replace(/\s+/g, ' ');
  if (!t || UNKNOWN_RE.test(t)) return UNKNOWN;
  t = t.replace(/^(?:in|on|during|back in)\s+/i, '');
  let approx = false;
  const a = APPROX.exec(t);
  if (a) { approx = true; t = t.slice(a[0].length); }
  const r = RANGE.exec(t);
  if (r) {
    const x = parse(r[1]), y = parse(r[2]);
    if (!x || !y || !known(x) || !known(y)) return null;
    return range(x.start, y.end, approx || x.approximate || y.approximate);
  }
  const dr = DASH_RANGE.exec(t);
  if (dr) return range(iso(+dr[1], 1, 1), iso(+dr[2], 12, 31), approx);
  try { return single(t, approx); } catch { return null; }
}
function single(t, approx) {
  let m;
  if ((m = ISO.exec(t))) return m[3] ? day(+m[1], +m[2], +m[3], approx) : month(+m[1], +m[2], approx);
  if ((m = DMY.exec(t))) { const mo = monthOf(m[2]); return mo ? day(+m[3], mo, +m[1], approx) : null; }
  if ((m = MDY.exec(t))) { const mo = monthOf(m[1]); return mo ? day(+m[3], mo, +m[2], approx) : null; }
  if ((m = SLASH.exec(t))) return day(+m[3], +m[2], +m[1], approx); // day/month/year
  if ((m = PART.exec(t))) {
    const y = +m[2];
    const [a, b] = { early: [1, 4], 'start of': [1, 4], 'beginning of': [1, 4], mid: [5, 8], 'middle of': [5, 8], late: [9, 12], 'end of': [9, 12],
      spring: [3, 5], summer: [6, 8], autumn: [9, 11], fall: [9, 11] }[m[1].toLowerCase()] ?? [12, 14]; // winter: December to February
    const from = iso(y, a, 1), to = b > 12 ? iso(y + 1, b - 12, lastDay(y + 1, b - 12)) : iso(y, b, lastDay(y, b));
    return range(from, to, true);
  }
  if ((m = MY.exec(t))) { const mo = monthOf(m[1]); return mo ? month(+m[2], mo, approx) : null; }
  if ((m = Y.exec(t))) return year(+m[1], approx);
  return null;
}

/** A date mentioned inside a sentence ("what happened in March 2018?"): the first span that parses. */
export function find(text) {
  const words = String(text ?? '').replace(/[?!,]/g, ' ').split(/\s+/).filter(Boolean);
  for (let len = 7; len >= 1; len--) for (let i = 0; i + len <= words.length; i++) {
    const span = words.slice(i, i + len).join(' ');
    if (!/\d{4}/.test(span)) continue;
    const h = parse(span);
    if (known(h)) return h;
  }
  return null;
}
