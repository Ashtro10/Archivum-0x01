// CLU: deterministic actions. An exact, unambiguous request to open a known website, a web address or a known app is
// carried out at once with CLU's own `open` tool (its safety checks, its permission switch, the tool record), with no
// model call: "open YouTube" used to wait on the local model reading the whole tool prompt first, which on a laptop's
// processor can take minutes. Anything that isn't plainly one of these goes to the model as before.

// Websites by the names people say. Only well-known sites with one obvious address.
export const SITES = Object.freeze({
  youtube: 'https://www.youtube.com', google: 'https://www.google.com', gmail: 'https://mail.google.com',
  'google maps': 'https://maps.google.com', maps: 'https://maps.google.com', 'google drive': 'https://drive.google.com',
  'google docs': 'https://docs.google.com', 'google calendar': 'https://calendar.google.com', github: 'https://github.com',
  wikipedia: 'https://www.wikipedia.org', reddit: 'https://www.reddit.com', netflix: 'https://www.netflix.com',
  twitter: 'https://x.com', x: 'https://x.com', facebook: 'https://www.facebook.com', instagram: 'https://www.instagram.com',
  linkedin: 'https://www.linkedin.com', amazon: 'https://www.amazon.com', 'stack overflow': 'https://stackoverflow.com',
  stackoverflow: 'https://stackoverflow.com', twitch: 'https://www.twitch.tv', outlook: 'https://outlook.live.com',
  'prime video': 'https://www.primevideo.com', bbc: 'https://www.bbc.co.uk', 'bbc news': 'https://www.bbc.co.uk/news',
  duckduckgo: 'https://duckduckgo.com', bing: 'https://www.bing.com', 'hugging face': 'https://huggingface.co',
});
// Apps by the names people say → the name the `open` tool is given (Windows: Start menu name or program).
export const APPS = Object.freeze({
  notepad: 'notepad', calculator: 'calc', calc: 'calc', paint: 'mspaint', 'file explorer': 'explorer', explorer: 'explorer',
  'task manager': 'taskmgr', 'command prompt': 'cmd', terminal: 'wt', 'windows terminal': 'wt', powershell: 'powershell',
  settings: 'ms-settings:', 'control panel': 'control', 'snipping tool': 'snippingtool', wordpad: 'write',
  word: 'winword', excel: 'excel', powerpoint: 'powerpnt', 'microsoft edge': 'msedge', edge: 'msedge', chrome: 'chrome',
  'google chrome': 'chrome', firefox: 'firefox', spotify: 'spotify', discord: 'discord', steam: 'steam', vlc: 'vlc',
  'visual studio code': 'code', 'vs code': 'code', vscode: 'code', obs: 'obs64', blender: 'blender', telegram: 'telegram', whatsapp: 'whatsapp',
});
// Programs a word could reach that change the system or run commands: never opened from the fast path (the model and
// its checks decide those, with a yes where needed).
const NEVER = /^(?:cmd|powershell|wt|regedit|taskmgr|control|ms-settings:)$/;

const TRIM = /^(?:hey\s+|ok(?:ay)?\s+|so\s+)?(?:clu[,:]?\s+)?(?:please\s+|can you\s+|could you\s+|would you\s+|will you\s+)?/i;
const VERB = /^(open|launch|start|run|go to|navigate to|take me to|bring up|pull up|show me)\s+(?:up\s+)?/i;
const TAIL = /\s*(?:\s(?:please|for me|now|right now|quickly))*[\s.!?]*$/i;
const DOMAIN = /^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(\/[^\s]*)?$/i;

/**
 * The action an exact request names: { kind: 'site' | 'url' | 'app', target (for `open`), label (said back) }, or null
 * (anything else: the model decides). Words before or after beyond politeness make it ambiguous: null.
 */
export function actionAsked(text) {
  let t = String(text ?? '').trim().replace(TRIM, '');
  const v = VERB.exec(t);
  if (!v) return null;
  const verb = v[1].toLowerCase();
  t = t.slice(v[0].length).replace(TAIL, '').trim();
  t = t.replace(/^(?:the\s+)/i, '');
  if (!t || t.length > 60 || /\b(?:my|a|an|this|that|it|them|file|folder|document|tab|window|again|new|up about)\b/i.test(t)) return null;
  const key = t.toLowerCase().replace(/\s+(?:app|website|site|web ?site|application|program)$/i, '').replace(/\s+/g, ' ').trim();
  const d = DOMAIN.exec(t);
  if (d) return { kind: 'url', target: `https://${d[1].toLowerCase()}${d[2] ?? ''}`, label: d[1].toLowerCase() };
  if (SITES[key]) return { kind: 'site', target: SITES[key], label: titleOf(key) };
  // "go to"/"take me to" are about places, not programs.
  if (APPS[key] && !/^(?:go to|navigate to|take me to)$/.test(verb) && !NEVER.test(APPS[key])) return { kind: 'app', target: APPS[key], label: titleOf(key) };
  return null;
}

const titleOf = (t) => {
  const k = t.trim().toLowerCase();
  const special = { youtube: 'YouTube', github: 'GitHub', linkedin: 'LinkedIn', duckduckgo: 'DuckDuckGo', 'stack overflow': 'Stack Overflow', stackoverflow: 'Stack Overflow', bbc: 'BBC', 'bbc news': 'BBC News', 'vs code': 'VS Code', vscode: 'VS Code', obs: 'OBS', vlc: 'VLC', whatsapp: 'WhatsApp', x: 'X', 'hugging face': 'Hugging Face' };
  return special[k] ?? t.trim().replace(/\b\w/g, (c) => c.toUpperCase());
};
