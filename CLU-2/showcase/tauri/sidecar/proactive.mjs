// CLU: speaking first, ported from the original CLU's ProactivePlanner (Proactive.kt). Whether CLU starts a
// conversation: never in quiet hours; only when switched on; at most `maxPerDay` a day and `gapHours` apart; and only
// from what it already has (its memories, the battery). The candidates, in the original's order: a low battery, a
// follow-up on a dated event they mentioned, a gentle well-being check-in after a recent memory says they were unwell or
// upset, and an evening check-in. Each is the original's own fixed wording: no model call, nothing sent anywhere.
// Each memory is followed up at most once. The log is kept in Data/proactive.json.
import { dateOf } from './archive.mjs';

export const DEFAULTS = Object.freeze({ on: true, maxPerDay: 2, gapHours: 4, battery: true, followUps: true, wellbeing: true, checkIns: true });
export const WELLBEING = /\b(sick|ill|unwell|fever|cold|flu|stressed|stress|sad|upset|anxious|anxiety|headache|hurt|injur\w*|exhausted|depressed|lonely)\b/i;
const H = 3_600_000;

export function settingsOf(saved = {}) {
  const s = { ...DEFAULTS };
  for (const k of ['on', 'battery', 'followUps', 'wellbeing', 'checkIns']) if (typeof saved?.[k] === 'boolean') s[k] = saved[k];
  if (Number.isInteger(saved?.maxPerDay)) s.maxPerDay = Math.min(12, Math.max(0, saved.maxPerDay));
  if (Number.isInteger(saved?.gapHours)) s.gapHours = Math.min(48, Math.max(1, saved.gapHours));
  return s;
}
const dayStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
/** A memory's event time, for follow-ups: noon on its day, when it names one day. */
export const eventAt = (f) => { const d = dateOf(f); return d?.precision === 'day' ? new Date(`${d.start}T12:00:00`).getTime() : null; };

/**
 * read()/write(log): Data/proactive.json. ctx at plan time: { now, settings, quiet (bool), facts, battery ({ percent,
 * charging } | null), lastUserAt, address ('' or how to address them) }. → { kind, text, ref } or null.
 */
export function createProactive({ read, write }) {
  let data = null;
  const load = () => { if (data) return data; const d = read(); data = d?.version === 1 && Array.isArray(d.log) ? d : { version: 1, log: [] }; return data; };
  const done = (kind, ref) => load().log.some((e) => e.kind === `${kind}:${ref}`);
  function plan({ now = Date.now(), settings, quiet, facts = [], battery = null, lastUserAt = 0, address = '' }) {
    const s = settingsOf(settings);
    if (quiet || !s.on) return null;
    const today = dayStart(now), log = load().log;
    if (log.filter((e) => e.ts >= today).length >= s.maxPerDay) return null;
    const last = log.reduce((m, e) => Math.max(m, e.ts), 0);
    if (last && now - last < s.gapHours * H) return null;
    const lead = (text) => (address ? `${address}, ${text.charAt(0).toLowerCase()}${text.slice(1)}` : text);
    let c = null;
    if (!c && s.battery && battery && Number.isFinite(battery.percent) && battery.percent <= 15 && !battery.charging) c = { kind: 'battery', text: lead(`Battery is at ${battery.percent}%. You may want to plug in.`) };
    if (!c && s.followUps) {
      const m = facts.find((f) => { const at = eventAt(f); return at != null && at >= now - 36 * H && at <= now - 2 * H && !done('followup', f.id); });
      if (m) c = { kind: 'followup', ref: m.id, text: lead(`How did it go — ${String(m.title || m.text).trim().replace(/\.$/, '')}?`) };
    }
    if (!c && s.wellbeing) {
      const m = facts.find((f) => (f.updatedAt ?? f.createdAt ?? 0) >= now - 3 * 86_400_000 && WELLBEING.test(`${f.title ?? ''} ${f.text ?? ''}`) && !done('wellbeing', f.id));
      if (m) c = { kind: 'wellbeing', ref: m.id, text: lead(`You mentioned being ${WELLBEING.exec(`${m.title ?? ''} ${m.text ?? ''}`)[0].toLowerCase()} recently. How are you feeling now?`) };
    }
    if (!c && s.checkIns) {
      const hour = new Date(now).getHours();
      if (hour >= 18 && hour <= 21 && lastUserAt <= now - 4 * H && !log.some((e) => e.kind === 'checkin' && e.ts >= today)) c = { kind: 'checkin', text: address ? `How was your day, ${address}?` : 'How was your day?' };
    }
    if (!c) return null;
    log.push({ ts: now, kind: c.ref ? `${c.kind}:${c.ref}` : c.kind, text: c.text });
    if (log.length > 500) log.splice(0, log.length - 500);
    write(load());
    return c;
  }
  return { plan, history: (n = 50) => load().log.slice(-n).reverse() };
}
