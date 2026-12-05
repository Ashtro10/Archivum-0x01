// Models served on this computer or the user's own servers: Ollama, LM Studio, and any OpenAI-compatible server they
// add (llama.cpp, vLLM, oMLX…). gg-core finds the models and talks to them; this picks the ones Roamies can use and
// keeps their context window honest.
import {
  DEFAULT_LOCAL_ENDPOINTS, LOCAL_API_KEY_PLACEHOLDER, clearRuntimeModels, localAuthStorageKey, parseLocalModelId, probeEndpoint,
  registerRuntimeModels, toModelInfo,
} from '@kenkaiiii/gg-core';

export const OLLAMA = DEFAULT_LOCAL_ENDPOINTS.find((e) => e.id === 'ollama');
export const OLLAMA_KEY = localAuthStorageKey(OLLAMA.id);
export const LMSTUDIO = { id: 'lmstudio', label: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1', kind: 'lmstudio' };
export const MAX_SERVERS = 8;
// Requests are fitted to half the window, and the system prompt and tools alone are about 12.6k tokens.
export const MIN_CONTEXT = 32_768;
// CLU 2: Free Claude Code (FCC), the AI backend the app ships and starts itself (src-tauri/src/fcc.rs), on this
// computer only. It's asked for its catalogue (probeFcc): the real provider models it routes to ("nvidia_nim/…"), so
// the Model menu names the model that answers, never a shortcut that stands for whichever one FCC is set to.
export const FCC_PORT = 8082;
export const FCC_ADMIN_URL = `http://127.0.0.1:${FCC_PORT}/admin`;
export const FCC = { id: 'fcc', label: 'Free Claude Code', baseUrl: `http://127.0.0.1:${FCC_PORT}/v1`, kind: 'fcc' };
/** FCC's shortcut ids (claude-sonnet-5-5 …) that CLU 2 1.0 picked; they hide which model answers, so they're replaced. */
export const isFccShortcut = (id) => /^local\/fcc\/claude-[a-z]+-\d/.test(String(id ?? ''));
let fccDefaultId = null;
/** FCC's own default model (MODEL in its Admin page), as a CLU 2 model id, once FCC has answered; else null. */
export const fccDefaultModel = () => (fccDefaultId ? `local/${FCC.id}/${fccDefaultId}` : null);
export const BUILT_IN = [FCC, OLLAMA, LMSTUDIO];

// The window gg-core gives a model of this size (room for the prompt on small windows).
export const withWindow = (info, contextWindow) => ({ ...info, contextWindow, maxOutputTokens: Math.max(512, Math.min(4096, Math.floor(contextWindow / 4))) });

// A server the user added that doesn't say a model's window (hosted APIs like NVIDIA NIM list only ids) gets Roamies'
// minimum, not gg-core's 4k guess: fitted to half of 4k, every earlier turn was dropped (#150).
/** Models that use tools, seeing images or not: those that don't can still be subagents. `windows`: measured contexts by id. */
export const toolModels = (probes, windows = new Map()) => probes.filter((p) => p.reachable).flatMap((p) => p.models
  .filter((m) => m.supportsTools)
  .map((m) => {
    const info = toModelInfo(m, p.endpoint);
    if (m.contextWindowKnown) return info;
    if (windows.has(info.id)) return withWindow(info, windows.get(info.id));
    return p.endpoint.custom ? withWindow(info, MIN_CONTEXT) : info;
  }));

/** Models Roamies can talk through: it reads screenshots and drives tools, so both are needed. */
export const localModels = (probes, windows = new Map()) => toolModels(probes, windows).filter((m) => m.supportsImages);

const okServer = (s) => s && typeof s === 'object' && typeof s.id === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(s.id)
  && !BUILT_IN.some((b) => b.id === s.id) && typeof s.label === 'string' && typeof s.baseUrl === 'string';

/** Ollama, LM Studio, then the servers the user added (`config.localServers`: { id, label, baseUrl, images }). */
export const serverList = (saved) => [...BUILT_IN, ...(Array.isArray(saved) ? saved : []).filter(okServer).slice(0, MAX_SERVERS).map((s) => ({
  id: s.id, label: s.label, baseUrl: s.baseUrl, kind: 'custom', custom: true,
  // Off means "let the server say" (llama.cpp reports it), not "never".
  ...(s.images === true ? { supportsImages: true } : {}),
}))];

/** The server a local model id runs on, from the list. */
export const serverFor = (servers, modelId) => servers.find((s) => s.id === parseLocalModelId(modelId ?? '')?.endpointId);

/** The address as Roamies stores it: http(s), no key or query in it, and `/v1` when only the host was given. Else null. */
export function serverUrl(text) {
  let u;
  try { u = new URL(String(text ?? '').trim()); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) return null;
  const path = u.pathname.replace(/\/+$/, '');
  return `${u.origin}${path || '/v1'}`;
}

/** A new server for `config.localServers`, from the Add a server form. → { server } or { error } in the user's words. */
export function newServer(saved, { label, baseUrl, images } = {}) {
  const list = Array.isArray(saved) ? saved.filter(okServer) : [];
  const name = String(label ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
  if (!name) return { error: 'Give the server a name.' };
  const url = serverUrl(baseUrl);
  if (!url) return { error: 'That address doesn\'t look right. It should start with http:// or https://, like http://127.0.0.1:8080/v1' };
  if (list.length >= MAX_SERVERS) return { error: `You can add up to ${MAX_SERVERS} servers. Remove one first.` };
  if (list.some((s) => s.baseUrl === url)) return { error: 'That server is already on the list.' };
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'server';
  const taken = new Set([...BUILT_IN, ...list].map((s) => s.id));
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return { server: { id, label: name, baseUrl: url, images: images === true } };
}

/**
 * FCC's catalogue as a probe result (the shape gg-core's probeEndpoint returns). /v1/models?view=messages lists each
 * provider model by its real id with its context window ("provider" when the provider said it, else FCC's guess, which
 * is replaced by Roamies' minimum rather than trusted) and, when known, whether it takes images.
 */
export async function probeFcc(endpoint, { timeoutMs = 1500, fetchImpl = fetch } = {}) {
  const url = `${endpoint.baseUrl.replace(/\/+$/, '')}/models?view=messages`;
  let list;
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), headers: endpoint.apiKey ? { authorization: `Bearer ${endpoint.apiKey}` } : {} });
    if (res.status === 401 || res.status === 403) return { endpoint, reachable: false, reason: `${endpoint.baseUrl} rejected the API key (HTTP ${res.status})`, models: [] };
    if (!res.ok) return { endpoint, reachable: false, reason: `${endpoint.baseUrl} returned HTTP ${res.status}`, models: [] };
    list = await res.json();
  } catch (e) {
    return { endpoint, reachable: false, reason: /abort|timeout/i.test(String(e?.name ?? e?.message)) ? `No response from ${endpoint.baseUrl} (timed out)` : 'not running', models: [] };
  }
  const data = Array.isArray(list?.data) ? list.data.filter((m) => typeof m?.id === 'string' && m.id) : [];
  fccDefaultId = typeof list?.default_model_id === 'string' && data.some((m) => m.id === list.default_model_id) ? list.default_model_id : data[0]?.id ?? null;
  const window = (m) => {
    const n = Number(m.contextWindow ?? m.context_window_tokens);
    const source = m.contextWindowSource ?? m.context_window_source;
    return source === 'provider' && Number.isFinite(n) && n > 0 ? n : MIN_CONTEXT;
  };
  const modalities = (m) => m.inputModalities ?? m.input_modalities;
  return { endpoint, reachable: true, models: data.map((m) => ({
    rawId: m.id, endpointId: endpoint.id, contextWindow: window(m), contextWindowKnown: true, supportsTools: true,
    // Unknown (most providers don't say): offered, as before; the Model page asks for a model that takes images.
    supportsImages: Array.isArray(modalities(m)) ? modalities(m).includes('image') : true, supportsThinking: false,
  })) };
}

/** The key saved for a server, if it has a real one. */
export async function storedKey(auth, id) {
  const token = (await auth.getCredentials(localAuthStorageKey(id)).catch(() => null))?.accessToken;
  return token && token !== LOCAL_API_KEY_PLACEHOLDER ? token : undefined;
}

const onServer = (id) => (m) => m.provider === 'local' && parseLocalModelId(m.id)?.endpointId === id;

/** Takes a server's models out of the Model menu (after it's removed). */
export const forgetLocal = (id) => clearRuntimeModels(onServer(id));

/**
 * Asks one server what it serves and registers its models that use tools (text-only ones are for subagents), leaving
 * other servers' alone. `save`: also store its `local:<id>` credential, with `apiKey` (only when it answered).
 * → { ok, reason, models, text, all }: `models` can also see images, `text` counts those that can't (subagents only),
 * `all` counts every chat model.
 */
export async function connectLocal(auth, server, { save = false, apiKey, windows, probe } = {}) {
  probe ??= server.id === FCC.id ? probeFcc : probeEndpoint;
  const key = apiKey || await storedKey(auth, server.id);
  const p = await probe(key ? { ...server, apiKey: key } : server, { timeoutMs: 1500 });
  if (!p.reachable) return { ok: false, reason: p.reason ?? 'not running', models: [], all: 0 };
  const usable = toolModels([p], windows), models = usable.filter((m) => m.supportsImages);
  clearRuntimeModels(onServer(server.id));
  registerRuntimeModels(usable);
  if (save) await auth.setLocalEndpoint(server.id, server.baseUrl, key);
  return { ok: true, models, text: usable.length - models.length, all: p.models.length };
}

/** Refreshes every connected server at once; the models of servers not connected leave the menu. → Map id → result. */
export async function syncLocal(auth, servers, { windows, probe } = {}) {
  const on = [];
  for (const s of servers) if (await auth.hasCredentials(localAuthStorageKey(s.id)).catch(() => false)) on.push(s);
  clearRuntimeModels((m) => m.provider === 'local' && !on.some((s) => onServer(s.id)(m)));
  const results = await Promise.all(on.map((s) => connectLocal(auth, s, { windows, probe }).catch(() => ({ ok: false, models: [], all: 0 }))));
  return new Map(on.map((s, i) => [s.id, results[i]]));
}

/** What to say when a server is connected but none of its models can be used. `short`: one line, for its row. */
export function noModelsNote(server, all, short = false) {
  if (server.id === FCC.id) return short ? 'No models yet. Open its Admin page.' : `Free Claude Code isn't offering any models yet. Add a provider key and pick a model in its Admin page (${FCC_ADMIN_URL}).`;
  if (short) return server.id === 'ollama' ? 'None can see images. Try: ollama pull qwen3-vl:8b'
    : server.id === 'lmstudio' ? 'None can see images. Get Qwen3-VL 8B in LM Studio.'
    : all ? 'None marked as seeing images. Re-add to change.' : 'No models served.';
  if (server.id === 'ollama') return "None of Ollama's models can see images. Get one with: ollama pull qwen3-vl:8b";
  if (server.id === 'lmstudio') return all ? 'None of the models in LM Studio can see images. Download a vision model in LM Studio (Qwen3-VL 8B is a good start).' : 'LM Studio has no models yet. Download a vision model in LM Studio (Qwen3-VL 8B is a good start).';
  return all ? `${server.label} didn't say its models can see images. If they can, remove it and add it again with "Its models can see images" on.` : `${server.label} isn't serving any models.`;
}

/** Why a server that's connected isn't answering, in plain words. */
export const downNote = (server, reason) => (server.id === FCC.id
  ? (/rejected the API key/.test(reason ?? '') ? "Free Claude Code asked for its proxy token. Turn off Proxy Authentication in its Admin page." : "Free Claude Code isn't running. Restart CLU 2 to start it again.")
  : /rejected the API key/.test(reason ?? '')
  ? `${server.label} rejected the key. Remove it and add it again with the right key.`
  : `${server.label} isn't running${server.custom ? ` at ${server.baseUrl}` : ''}.`);

/** What to tell the user when a server serves too small a context, else ''. */
// Lite mode (#73) sends far less each time, so half the memory is enough.
export const LITE_MIN_CONTEXT = 16_384;
export const contextNote = (window, server = OLLAMA, lite = false) => {
  const min = lite ? LITE_MIN_CONTEXT : MIN_CONTEXT, need = `${min / 1024}k`;
  if (!window || window >= min) return '';
  const k = Math.round(window / 1024);
  if (server.id === 'ollama') return `Ollama gives this model only ${k}k tokens of memory, too little for me to work well. In Ollama's settings, set Context length to ${need} or more (or start it with OLLAMA_CONTEXT_LENGTH=${min}), then pick the model again.`;
  if (server.id === 'lmstudio') return `LM Studio gives this model only ${k}k tokens of memory (or hasn't loaded it yet), too little for me to work well. In LM Studio, load it with Context Length set to ${need} or more, then pick the model again.`;
  return `${server.label} says this model has only ${k}k tokens of memory, too little for me to work well. Start it with a context of ${need} or more, then pick the model again.`;
};
// A model's size from its name ("qwen3.5:9b", "gemma-4-e4b-it", "llama-3.2-3B-instruct"), in billions; null when the
// name doesn't say. Small (9B or less) is when Lite mode is suggested.
export const modelBillions = (id) => {
  const m = /(?:^|[^a-z0-9.])e?(\d+(?:\.\d+)?)b(?![a-z0-9])/i.exec(String(id ?? ''));
  return m ? Number(m[1]) : null;
};
export const isSmallModel = (id) => { const b = modelBillions(id); return b != null && b <= 9; };

/**
 * CLU 2: keeps an Ollama model loaded (Ollama unloads one after 5 idle minutes, and loading it again took 5.7 s on CI's
 * CPU before the first word). A request with no prompt loads the model if it isn't, and sets how long it stays.
 * Quiet on any failure: it's an optimisation, never a reason for a request to fail. → true when Ollama answered.
 */
export async function ollamaKeepWarm(endpoint, rawId, minutes = 30, { fetchImpl = fetch, timeoutMs = 120_000 } = {}) {
  if (!endpoint?.baseUrl || !rawId) return false;
  const root = endpoint.baseUrl.replace(/\/v1\/?$/, '');
  try {
    const r = await fetchImpl(`${root}/api/generate`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: rawId, keep_alive: `${Math.max(1, Math.round(minutes))}m` }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    await r.text().catch(() => '');
    return r.ok;
  } catch { return false; }
}
