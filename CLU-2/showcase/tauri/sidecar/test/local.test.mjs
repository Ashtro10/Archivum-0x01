// Models served by Ollama, LM Studio and the user's own servers. Run: npm test
import assert from 'node:assert/strict';
import { LOCAL_API_KEY_PLACEHOLDER, getAuthStorageKeys, getModel, getModelsForProvider } from '@kenkaiiii/gg-core';
import {
  FCC, FCC_ADMIN_URL, fccDefaultModel, isFccShortcut, probeFcc, LMSTUDIO, MAX_SERVERS, MIN_CONTEXT, OLLAMA, OLLAMA_KEY, connectLocal, contextNote, downNote, forgetLocal, localModels, newServer, noModelsNote,
  serverFor, serverList, serverUrl, syncLocal,
} from '../local.mjs';

const model = (rawId, o = {}) => ({ rawId, endpointId: 'ollama', contextWindow: 4096, contextWindowKnown: false, supportsTools: true, supportsImages: true, supportsThinking: true, ...o });
const probe = { endpoint: OLLAMA, reachable: true, models: [
  model('qwen3.5:4b'),
  model('llama3:8b', { supportsImages: false }), // can't see screenshots
  model('moondream:2b', { supportsTools: false }), // can't use tools
  model('gemma4:12b', { contextWindow: 32768, contextWindowKnown: true }),
] };

const found = localModels([probe, { endpoint: { ...OLLAMA, id: 'other' }, reachable: false, models: [model('x')] }]);
assert.deepEqual(found.map((m) => m.id), ['local/ollama/qwen3.5:4b', 'local/ollama/gemma4:12b'], 'only models that see images and use tools, from servers that answered');
for (const m of found) {
  assert.equal(m.provider, 'local');
  assert.deepEqual(m.authStorageKeys, ['local:ollama']);
  assert.equal(m.supportsImages, true);
}
assert.equal(OLLAMA_KEY, 'local:ollama');
assert.equal(OLLAMA.baseUrl, 'http://127.0.0.1:11434/v1');

// A measured window replaces gg-core's 4k guess, but not a window the server reported.
const measured = new Map([['local/ollama/qwen3.5:4b', 32768], ['local/ollama/gemma4:12b', 8192]]);
const fitted = Object.fromEntries(localModels([probe], measured).map((m) => [m.id, m]));
assert.equal(fitted['local/ollama/qwen3.5:4b'].contextWindow, 32768);
assert.equal(fitted['local/ollama/qwen3.5:4b'].maxOutputTokens, 4096);
assert.equal(fitted['local/ollama/gemma4:12b'].contextWindow, 32768);

// Regression (#150): a server the user added that lists only model ids (NVIDIA NIM) got gg-core's 4k guess, so each
// request was cut to about 2k tokens and every earlier turn was dropped. It gets Roamies' minimum; a reported window
// stays, and Ollama still waits to be measured.
const nim = serverList([{ id: 'nvidia', label: 'NVIDIA', baseUrl: 'https://integrate.api.nvidia.com/v1' }]).at(-1);
const hosted = Object.fromEntries(localModels([{ endpoint: nim, reachable: true, models: [
  model('nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', { endpointId: 'nvidia' }),
  model('served-8k', { endpointId: 'nvidia', contextWindow: 8192, contextWindowKnown: true }),
] }]).map((m) => [m.id, m]));
assert.equal(hosted['local/nvidia/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning'].contextWindow, MIN_CONTEXT);
assert.equal(hosted['local/nvidia/served-8k'].contextWindow, 8192);
assert.equal(localModels([probe]).find((m) => m.id === 'local/ollama/qwen3.5:4b').contextWindow, 4096);

// Connecting registers the models; the credential is saved only when Ollama answered.
const saved = [];
const auth = { setLocalEndpoint: async (id, baseUrl) => saved.push([id, baseUrl]), getCredentials: async () => undefined };
const down = await connectLocal(auth, OLLAMA, { save: true, probe: async (e) => ({ endpoint: e, reachable: false, reason: 'Not running', models: [] }) });
assert.equal(down.ok, false);
assert.deepEqual(saved, [], "nothing saved when Ollama isn't running");
const up = await connectLocal(auth, OLLAMA, { save: true, windows: measured, probe: async () => probe });
assert.equal(up.ok, true);
assert.equal(up.all, 4);
assert.deepEqual(saved, [['ollama', 'http://127.0.0.1:11434/v1']]);
assert.deepEqual(up.models.map((m) => m.id), ['local/ollama/qwen3.5:4b', 'local/ollama/gemma4:12b'], 'the ones it can talk through');
assert.equal(up.text, 1, 'and one that can only be a subagent');
// A model that uses tools but can't see images is registered too, for subagents (#152); one without tools isn't.
assert.deepEqual(getModelsForProvider('local').map((m) => m.id), ['local/ollama/qwen3.5:4b', 'local/ollama/llama3:8b', 'local/ollama/gemma4:12b']);
assert.equal(getModel('local/ollama/llama3:8b').supportsImages, false);
assert.equal(getModel('local/ollama/qwen3.5:4b').contextWindow, 32768);
assert.deepEqual(getAuthStorageKeys('local', 'local/ollama/qwen3.5:4b'), ['local:ollama'], 'the model runs on the saved Ollama credential');
await connectLocal(auth, OLLAMA, { probe: async () => ({ ...probe, models: probe.models.slice(1) }) });
assert.deepEqual(getModelsForProvider('local').map((m) => m.id), ['local/ollama/llama3:8b', 'local/ollama/gemma4:12b'], 'a removed model leaves the menu');
assert.equal(saved.length, 1, 'a rescan saves nothing');

// Too small a window gets a plain warning with the fix.
assert.match(contextNote(4096), /only 4k tokens.*Context length.*OLLAMA_CONTEXT_LENGTH/s);
assert.equal(contextNote(MIN_CONTEXT), '');
assert.match(contextNote(16384), /only 16k/, 'half of 16k is less than the system prompt and tools');
assert.equal(contextNote(65536), '');
assert.equal(contextNote(undefined), '');

// The server list: Ollama and LM Studio always, then the user's own (bad entries in the config are skipped).
const mine = [
  { id: 'gpu-box', label: 'GPU box', baseUrl: 'http://10.0.0.5:8000/v1', images: true },
  { id: 'llama', label: 'llama.cpp', baseUrl: 'http://127.0.0.1:8080/v1', images: false },
  { id: 'ollama', label: 'Fake', baseUrl: 'http://x/v1' }, { id: 'Bad/Id', label: 'x', baseUrl: 'http://x/v1' }, null, 'junk',
];
const servers = serverList(mine);
assert.deepEqual(servers.map((s) => s.id), ['fcc', 'ollama', 'lmstudio', 'gpu-box', 'llama']);
assert.equal(LMSTUDIO.baseUrl, 'http://127.0.0.1:1234/v1');
assert.deepEqual(servers[3], { id: 'gpu-box', label: 'GPU box', baseUrl: 'http://10.0.0.5:8000/v1', kind: 'custom', custom: true, supportsImages: true });
assert.equal('supportsImages' in servers[4], false, "images off lets the server say (llama.cpp reports it), it doesn't force no");
assert.deepEqual(serverList(undefined).map((s) => s.id), ['fcc', 'ollama', 'lmstudio']);
assert.equal(serverFor(servers, 'local/gpu-box/Qwen/Qwen3-VL-32B').label, 'GPU box');
assert.equal(serverFor(servers, 'claude-opus-5-5'), undefined);

// Addresses: http(s) only, no key inside it, /v1 added when only the host is given.
assert.equal(serverUrl('http://127.0.0.1:8080'), 'http://127.0.0.1:8080/v1');
assert.equal(serverUrl(' http://127.0.0.1:8080/v1/ '), 'http://127.0.0.1:8080/v1');
assert.equal(serverUrl('https://llm.example.com/api/v1?x=1#y'), 'https://llm.example.com/api/v1');
assert.equal(serverUrl('ftp://host/v1'), null);
assert.equal(serverUrl('http://user:secret@host/v1'), null, 'a password in the address would be saved in plain text');
assert.equal(serverUrl('localhost:8080'), null);
assert.equal(serverUrl(''), null);

// Adding a server: a name, a good address, no duplicates, and an id that's safe in model ids.
assert.deepEqual(newServer([], { label: '  My  vLLM ', baseUrl: 'http://10.0.0.9:8000', images: true }), { server: { id: 'my-vllm', label: 'My vLLM', baseUrl: 'http://10.0.0.9:8000/v1', images: true } });
assert.equal(newServer([], { label: 'Ollama', baseUrl: 'http://10.0.0.9:11434' }).server.id, 'ollama-2', "a built-in's id isn't reused");
assert.equal(newServer(mine, { label: 'GPU box', baseUrl: 'http://10.0.0.6:8000' }).server.id, 'gpu-box-2');
assert.equal(newServer([], { label: '量子', baseUrl: 'http://h:1' }).server.id, 'server');
assert.equal(newServer([], { label: 'x', baseUrl: 'http://h:1' }).server.images, false);
assert.match(newServer([], { label: ' ', baseUrl: 'http://h:1' }).error, /name/);
assert.match(newServer([], { label: 'x', baseUrl: 'nope' }).error, /http:\/\//);
assert.match(newServer(mine, { label: 'again', baseUrl: 'http://10.0.0.5:8000/v1/' }).error, /already/);
const full = Array.from({ length: MAX_SERVERS }, (_, i) => ({ id: `s${i}`, label: `S${i}`, baseUrl: `http://h:${i + 1}/v1` }));
assert.match(newServer(full, { label: 'x', baseUrl: 'http://h:99' }).error, new RegExp(`up to ${MAX_SERVERS}`));

// A server's saved key is sent when probing, and saved again with its credential; the placeholder isn't a key.
const creds = new Map([['local:gpu-box', { accessToken: 'sk-box' }], ['local:ollama', { accessToken: LOCAL_API_KEY_PLACEHOLDER }]]);
const seen = [], stored = [];
const auth2 = {
  getCredentials: async (k) => creds.get(k),
  hasCredentials: async (k) => creds.has(k),
  setLocalEndpoint: async (...a) => stored.push(a),
};
const gpu = servers[3];
const fake = (models) => async (e) => { seen.push([e.id, e.apiKey]); return { endpoint: e, reachable: true, models: models(e) }; };
const vl = (id, o) => model(id, o);
await connectLocal(auth2, gpu, { save: true, probe: fake(() => [vl('Qwen/Qwen3-VL-32B', { endpointId: 'gpu-box' })]) });
assert.deepEqual(seen.at(-1), ['gpu-box', 'sk-box']);
assert.deepEqual(stored.at(-1), ['gpu-box', 'http://10.0.0.5:8000/v1', 'sk-box']);
await connectLocal(auth2, gpu, { save: true, apiKey: 'sk-new', probe: fake(() => []) });
assert.deepEqual(seen.at(-1), ['gpu-box', 'sk-new'], 'a key typed in the form wins');
assert.deepEqual(stored.at(-1), ['gpu-box', 'http://10.0.0.5:8000/v1', 'sk-new']);

// Syncing refreshes only connected servers, each replacing its own models; a server no longer connected loses its models.
creds.set('local:ollama', { accessToken: LOCAL_API_KEY_PLACEHOLDER });
const byServer = { ollama: [model('qwen3-vl:8b')], 'gpu-box': [vl('Qwen/Qwen3-VL-32B', { endpointId: 'gpu-box' })], lmstudio: [vl('qwen3-vl-8b', { endpointId: 'lmstudio' })] };
seen.length = 0;
const synced = await syncLocal(auth2, servers, { probe: fake((e) => byServer[e.id]) });
assert.deepEqual([...synced.keys()], ['ollama', 'gpu-box'], "LM Studio isn't connected, so it isn't asked");
assert.deepEqual(seen.find(([id]) => id === 'ollama'), ['ollama', undefined], 'no key is sent for the placeholder');
assert.deepEqual(getModelsForProvider('local').map((m) => m.id).sort(), ['local/gpu-box/Qwen/Qwen3-VL-32B', 'local/ollama/qwen3-vl:8b']);
assert.deepEqual(getAuthStorageKeys('local', 'local/gpu-box/Qwen/Qwen3-VL-32B'), ['local:gpu-box']);
creds.delete('local:gpu-box');
await syncLocal(auth2, servers, { probe: fake((e) => byServer[e.id]) });
assert.deepEqual(getModelsForProvider('local').map((m) => m.id), ['local/ollama/qwen3-vl:8b'], 'a removed server leaves the menu');
const dead = await syncLocal(auth2, servers, { probe: async (e) => ({ endpoint: e, reachable: false, reason: 'Not running', models: [] }) });
assert.equal(dead.get('ollama').ok, false);
assert.deepEqual(getModelsForProvider('local').map((m) => m.id), ['local/ollama/qwen3-vl:8b'], 'a closed server keeps its models, so asking says to open it');
forgetLocal('ollama');
assert.deepEqual(getModelsForProvider('local'), []);

// What each server's row says.
assert.match(noModelsNote(OLLAMA, 3), /ollama pull qwen3-vl:8b/);
assert.match(noModelsNote(LMSTUDIO, 2), /None of the models in LM Studio can see images/);
assert.match(noModelsNote(LMSTUDIO, 0), /no models yet/);
assert.match(noModelsNote(gpu, 2), /GPU box.*Its models can see images/);
for (const x of [OLLAMA, LMSTUDIO, gpu]) for (const n of [0, 2]) assert.ok(noModelsNote(x, n, true).length <= 50, "a row's note fits on one line");
assert.match(downNote(gpu, 'Not running at http://10.0.0.5:8000/v1'), /GPU box isn't running at http:\/\/10\.0\.0\.5:8000\/v1/);
assert.equal(downNote(LMSTUDIO, 'Not running'), "LM Studio isn't running.");
assert.match(downNote(gpu, 'http://10.0.0.5:8000/v1 rejected the API key (HTTP 401)'), /rejected the key/);
assert.match(contextNote(4096, LMSTUDIO), /LM Studio gives this model only 4k.*Context Length/);
assert.match(contextNote(8192, gpu), /GPU box says this model has only 8k/);
assert.equal(contextNote(MIN_CONTEXT, gpu), '');

// CLU 2: Free Claude Code, the built-in backend: on this computer only, offered as seeing images (it can't say), with
// Roamies' minimum window (it doesn't say one), and its notes point at its Admin page.
assert.equal(FCC.baseUrl, 'http://127.0.0.1:8082/v1');
assert.equal(FCC_ADMIN_URL, 'http://127.0.0.1:8082/admin');
assert.ok(isFccShortcut('local/fcc/claude-sonnet-5-5') && !isFccShortcut('local/fcc/nvidia_nim/meta/llama-3.3-70b-instruct'));
assert.equal(serverFor(servers, 'local/fcc/nvidia_nim/meta/llama-3.3-70b-instruct').id, 'fcc');
{
  // FCC's catalogue (/v1/models?view=messages): real provider models, their window only when the provider said it,
  // image support when stated, and FCC's default model.
  const asked = [];
  const fetchImpl = async (url) => { asked.push(url); return { ok: true, status: 200, json: async () => ({ default_model_id: 'nvidia_nim/meta/llama-4-maverick', data: [
    { id: 'nvidia_nim/meta/llama-4-maverick', contextWindow: 1048576, contextWindowSource: 'provider', inputModalities: ['text', 'image'] },
    { id: 'open_router/openrouter/free', contextWindow: 200000, contextWindowSource: 'default' },
    { id: 'groq/llama-3.3-70b-versatile', contextWindow: 131072, contextWindowSource: 'provider', inputModalities: ['text'] },
  ] }) }; };
  const p = await probeFcc(FCC, { fetchImpl });
  assert.equal(asked[0], 'http://127.0.0.1:8082/v1/models?view=messages');
  assert.deepEqual(p.models.map((m) => [m.rawId, m.contextWindow, m.supportsImages]), [
    ['nvidia_nim/meta/llama-4-maverick', 1048576, true],
    ['open_router/openrouter/free', MIN_CONTEXT, true], // FCC's guess isn't trusted; unknown images are offered
    ['groq/llama-3.3-70b-versatile', 131072, false],
  ]);
  assert.equal(fccDefaultModel(), 'local/fcc/nvidia_nim/meta/llama-4-maverick');
  const fake = { async getCredentials() { return null; }, async setLocalEndpoint() { this.saved = true; } };
  const r = await connectLocal(fake, FCC, { save: true, probe: (e) => probeFcc(e, { fetchImpl }) });
  assert.equal(r.ok, true);
  assert.equal(fake.saved, true, 'connecting saves its local:fcc credential');
  assert.deepEqual(r.models.map((m) => m.id), ['local/fcc/nvidia_nim/meta/llama-4-maverick', 'local/fcc/open_router/openrouter/free'], 'the menu: models that take images');
  assert.equal(r.text, 1, 'a text-only model can still be a subagent');
  forgetLocal('fcc');
  assert.equal((await probeFcc(FCC, { fetchImpl: async () => { throw new TypeError('fetch failed'); } })).reachable, false);
  assert.match((await probeFcc(FCC, { fetchImpl: async () => ({ ok: false, status: 401 }) })).reason, /rejected the API key/);
}
assert.match(downNote(FCC, 'timed out'), /Free Claude Code isn't running\. Restart CLU 2/);
assert.match(noModelsNote(FCC, 0), /Admin page \(http:\/\/127\.0\.0\.1:8082\/admin\)/);
assert.match(noModelsNote(FCC, 0, true), /Admin page/);

console.log('local: ok');
