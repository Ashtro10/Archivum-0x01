import assert from 'node:assert/strict';
import { aboutRoamies } from '../about.mjs';

// The app's manual for about_roamies: each platform's own wording, and only the features this copy has.
const base = { name: 'CLU', looks: ['Classic', 'CLU', 'Anime Girl'], mac: false, linux: false, snap: false, pointer: false, voice: false, hotkeys: false };
const mac = aboutRoamies({ ...base, mac: true, snap: true, pointer: true, voice: true, hotkeys: true, wake: true });
const win = aboutRoamies(base);
const linux = aboutRoamies({ ...base, linux: true, voice: true, wake: true });
assert.match(mac, /lives in the menu bar at the top of the screen/);
assert.match(mac, /Show CLU, Ask CLU…, Ask About an Area…, Stop, Quit CLU/);
assert.match(mac, /Look: Classic, CLU or Anime Girl/);
assert.match(mac, /Wake word \(say "Hey Roamies"/);
assert.match(mac, /Voice: Supertonic 3, on this computer, with no key or account/);
assert.match(mac, /Voices: ten presets, M1 to M5 and F1 to F5/);
assert.ok(!/Fish Audio|VoiceStudio|Voice Provider|Gemini key from the Model page works/.test(mac + win), 'no old voice services');
assert.match(win, /bottom right of the taskbar/);
assert.ok(!/Ask About an Area|Wake word|Voice Control|Cursor, a little arrow/.test(win), 'features this copy lacks are left out');
assert.match(linux, /AppIndicator extension/);
assert.match(linux, /installs? by themselves when CLU runs as an AppImage/);
assert.match(linux, /Wake word \(say "Hey Roamies"/, 'the wake word on Windows and Linux too (#97)');
assert.match(linux, /Live conversation \(say the wake word or "let's talk"/, 'live conversation is on the Listening page (#195)');
assert.match(aboutRoamies({ ...base, voice: true }), /Live conversation \(say "let's talk"/, 'no wake word to offer without one');
// The settings pages as the panel names them (Speaking, Listening, Shortcuts, General since the split; Routines is an Abilities tab).
assert.match(mac, /Speaking \(Replies:.*Listening \(Voice Control.*Shortcuts \(.*General \(Sound Effects/);
assert.match(linux, /Shortcuts \(the commands to bind/, 'no global keys there: the commands to bind');
for (const t of [mac, win, linux]) assert.ok(!/Behavior \(|, Voice \(/.test(t), 'no old page names');
// The Model page's local servers (#63, #66): Ollama, LM Studio and any other server, as the panel names them.
assert.match(win, /Model \(.*Free Claude Code \(the AI proxy CLU ships.*Admin page.*Ollama and LM Studio, each with Connect or Disconnect.*Another server with Add server.*Its models can see images/);
for (const t of [mac, win, linux]) {
  assert.match(t, /Save Diagnostics/);
  assert.match(t, /made by Ashtro \(github\.com\/Ashtro10\/Archivum-0x01\)/);
  assert.match(t, /By Ashtro under the name/);
  assert.ok(!/\$\{|undefined/.test(t), 'every part is filled in');
}
console.log('about tests: passed');
// Scheduled jobs, skills and connections: one Abilities page with a tab each, and that they're made by asking.
for (const t of [mac, win, linux]) {
  assert.match(t, /Memory: tabs including What I Remember[^]*and Commitments \(/);
  assert.match(t, /Memory also has Suggestions: [^]*Keep or No/);
  assert.match(t, /Abilities: five tabs, Skills \(how-tos you learned, each with View[^]*Learn Skills on the General page[^]*Connections \([^]*, Routines \(Morning Briefing[^]*, Tools \(every tool you have[^]*on\/off switch[^]*and Activity \(the record of each tool run[^]*Check the Record/);
  assert.ok(!/, (Routines|Connections) \(/.test(t.slice(t.indexOf('Then the settings pages'))), 'not settings pages any more');
  assert.match(t, /Scheduled Jobs: work a background agent does at set times, made by asking you \(schedule_job\)[^]*Run Now, Pause or Resume, and Remove/);
  assert.match(t, /Connections \(apps and services you use through their MCP servers[^]*only added by asking you[^]*the button Connect an App/);
}
assert.match(mac, /kept in the Keychain\), Routines/);
assert.match(win, /kept in the Windows key store\), Routines/);
console.log('about (jobs, skills, connections) tests: passed');
