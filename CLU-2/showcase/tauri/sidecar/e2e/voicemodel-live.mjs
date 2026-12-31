// CLU: the voice model's pinned files are really there (they vanished once when the model's owner rewrote its
// history: every file 404, so voice and Ctrl+Alt never worked). Asks for one byte of each file and checks the size the
// server reports. Real network, no download. Run: node e2e/voicemodel-live.mjs
import { MODEL } from '../voicemodel.mjs';

let bad = 0;
for (const f of MODEL.files) {
  let r = null, why = '';
  for (let i = 0; i < 4 && !r; i++) {
    try {
      const res = await fetch(MODEL.base + f.name, { headers: { Range: 'bytes=0-0' }, redirect: 'follow', signal: AbortSignal.timeout(30_000) });
      if (res.status === 429) { why = 'HTTP 429'; await new Promise((s) => setTimeout(s, 3000 * (i + 1))); continue; }
      const total = Number(/\/(\d+)$/.exec(res.headers.get('content-range') ?? '')?.[1] ?? res.headers.get('content-length'));
      r = { status: res.status, total }; await res.body?.cancel();
    } catch (e) { why = e.message; }
  }
  const ok = r && (r.status === 206 || r.status === 200) && r.total === f.size;
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${f.name}: ${r ? `HTTP ${r.status}, ${r.total} bytes (pinned ${f.size})` : why}`);
}
if (bad) { console.error(`voice model: ${bad} pinned file(s) unavailable at ${MODEL.base}`); process.exit(1); }
console.log('voice model: every pinned file is available');
