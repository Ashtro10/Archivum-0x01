// CLU 2: optional Hermes Agent for background agents. The file tools Hermes gets come from CLU (hermesbridge.mjs) and
// keep CLU's rules: secrets and other apps' data are refused, writes stay in the agent's folder (a link out of it
// doesn't count), what would need a yes is refused; the MCP handshake and calls work as Hermes's client expects. The
// runner's Hermes config: no Hermes memory, terminal, code or web; a key by environment variable, never in the file.
// Finding Hermes and when it's used. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TOOLS, bridgeTools, handle } from '../hermesbridge.mjs';
import { cleanReply, hermesConfig, hermesPrompt, madeFiles } from '../hermesrun.mjs';
import { findHermes, useHermes } from '../hermes.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'clu2-hermes-home-')));
const root = path.join(home, 'Roamies', 'Agents', 'a1');
fs.mkdirSync(path.join(root, 'inputs'), { recursive: true });
fs.mkdirSync(path.join(home, '.ssh'), { recursive: true });
fs.writeFileSync(path.join(home, '.ssh', 'id_rsa'), 'KEY');
fs.writeFileSync(path.join(home, 'notes.txt'), 'line1\nline2\nline3\n');
fs.writeFileSync(path.join(root, 'brief.md'), 'hello');
const t = bridgeTools({ root, home });
const refused = async (p, re) => { await assert.rejects(p, re); };

// 1. Reading: CLU's rules.
{
  assert.equal(await t.read_file({ path: 'brief.md' }), 'hello', 'a relative path is in the working folder');
  assert.equal(await t.read_file({ path: path.join(home, 'notes.txt'), offset: 2, limit: 1 }), 'line2', 'offset and limit');
  await refused(t.read_file({ path: '~/.ssh/id_rsa' }), /passwords or keys/);
  await refused(t.list_files({ path: path.join(home, '.ssh') }), /passwords or keys/);
  assert.match(await t.list_files({}), /brief\.md/);
  assert.match(await t.find_files({ pattern: '*.md' }), /brief\.md/);
  await refused(t.find_files({ pattern: '*.txt', root: home }), /reaches into other apps' data/, 'the whole home folder: never');
  fs.mkdirSync(path.join(home, 'Documents'));
  await refused(t.find_files({ pattern: '*.txt', root: path.join(home, 'Documents') }), /needs the user's yes/, 'another folder: needs a yes, refused');
  ok('reads go through CLU\'s checks: keys refused; searching the home folder never, another folder needs a yes and is refused');
}

// 2. Writing: only in the agent's folder.
{
  assert.match(await t.write_file({ path: 'out/report.md', content: '# Report' }), /Wrote out\/report\.md/);
  assert.equal(fs.readFileSync(path.join(root, 'out', 'report.md'), 'utf8'), '# Report');
  assert.match(await t.write_file({ path: 'out/report.md', content: '# Again' }), /Wrote/, 'its own file can be overwritten');
  await refused(t.write_file({ path: path.join(home, 'notes.txt'), content: 'x' }), /outside your working folder/);
  await refused(t.write_file({ path: '../escape.txt', content: 'x' }), /outside your working folder/);
  fs.symlinkSync(home, path.join(root, 'link'), 'dir');
  await refused(t.write_file({ path: 'link/notes2.txt', content: 'x' }), /outside your working folder/, 'a link out of the folder');
  assert.ok(!fs.existsSync(path.join(home, 'notes2.txt')));
  ok('writes only inside the agent\'s folder, also through a link; nothing outside changed');
}

// 3. MCP over stdio, as Hermes's client speaks it.
{
  const init = await handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {} } }, t);
  assert.equal(init.result.serverInfo.name, 'clu-files'); assert.deepEqual(init.result.capabilities, { tools: {} });
  assert.equal(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }, t), null);
  const list = await handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, t);
  assert.deepEqual(list.result.tools.map((x) => x.name), ['read_file', 'list_files', 'find_files', 'write_file']);
  assert.deepEqual(TOOLS.map((x) => x.name), list.result.tools.map((x) => x.name));
  const good = await handle({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'read_file', arguments: { path: 'brief.md' } } }, t);
  assert.deepEqual(good.result, { content: [{ type: 'text', text: 'hello' }] });
  const bad = await handle({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'read_file', arguments: { path: '~/.ssh/id_rsa' } } }, t);
  assert.equal(bad.result.isError, true); assert.match(bad.result.content[0].text, /passwords or keys/);
  assert.equal((await handle({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'run_command', arguments: {} } }, t)).error.code, -32602, 'no other tools');
  ok('MCP: handshake, the four tools, results and refusals as tool errors, nothing else callable');
}

// 4. The runner's Hermes config and prompt.
{
  const yaml = hermesConfig({ model: 'qwen3:4b', baseUrl: 'http://127.0.0.1:11434/v1', keyEnv: 'CLU_HERMES_KEY', bridge: '/app/hermesbridge.mjs', node: '/app/node', root, home });
  assert.match(yaml, /provider: custom/); assert.match(yaml, /key_env: CLU_HERMES_KEY/); assert.doesNotMatch(yaml, /api_key/, 'no key in the file');
  assert.match(yaml, /memory_enabled: false/); assert.match(yaml, /user_profile_enabled: false/);
  assert.match(yaml, /background_review:\n {4}enabled: false/); assert.match(yaml, /threshold: 0\.4/);
  assert.match(yaml, /mcp_servers:\n {2}clu:\n {4}command: "\/app\/node"/);
  assert.match(hermesConfig({ model: 'm', baseUrl: 'http://x/v1', keyEnv: null, bridge: 'b', node: 'n', root, home }), /api_key: "not-needed"/);
  const src = fs.readFileSync(new URL('../hermesrun.mjs', import.meta.url), 'utf8');
  assert.match(src, /'-t', 'todo,clu'/, 'only its planner and CLU\'s file tools: no terminal, code, web, memory or skills');
  assert.equal(cleanReply('Warning: Unknown toolsets: x\n  ⚠ scanner missing\r\nMade tips.md.\nDetails.\n\nsession_id: 2026_abc\n'), 'Made tips.md.\nDetails.');
  assert.match(src, /HERMES_WRITE_SAFE_ROOT: agent\.dir/);
  assert.match(hermesPrompt('Make a list.', { dir: root, userName: 'Ashtro' }), /^Make a list\.[\s\S]*working folder is .*clu tools/);
  fs.mkdirSync(path.join(root, '.hermes')); fs.writeFileSync(path.join(root, '.hermes', 'state.db'), '');
  assert.deepEqual(madeFiles(root).map((f) => f.rel).sort(), ['brief.md', 'out/report.md'], 'its files, not Hermes\'s own or the inputs (the link isn\'t followed)');
  ok('Hermes config: CLU\'s file tools only, memory and review off, key by environment, compression at 40%');
}

// 5. Finding Hermes, and when it's used.
{
  const files = new Set(['/opt/hermes/bin/hermes']);
  const exists = (p) => files.has(p);
  assert.equal(findHermes('', { PATH: ['/usr/bin', '/opt/hermes/bin'].join(path.delimiter) }, { exists }), process.platform === 'win32' ? null : '/opt/hermes/bin/hermes');
  assert.equal(findHermes('/nope/hermes', {}, { exists }), null);
  assert.equal(findHermes('', { PATH: '/usr/bin' }, { exists }), null);
  const local = { route: 'api', provider: 'local', baseUrl: 'http://127.0.0.1:11434/v1', model: 'local/ollama/qwen3:4b' };
  assert.equal(useHermes({ on: true, bin: '/h', model: local }), true);
  assert.equal(useHermes({ on: false, bin: '/h', model: local }), false, 'off by default');
  assert.equal(useHermes({ on: true, bin: null, model: local }), false, 'not installed: CLU\'s own runner');
  assert.equal(useHermes({ on: true, bin: '/h', model: { ...local, route: 'claude-code' } }), false);
  assert.equal(useHermes({ on: true, bin: '/h', model: { ...local, provider: 'anthropic' } }), false);
  assert.equal(useHermes({ on: true, bin: '/h', model: { ...local, provider: 'glm' } }), true);
  ok('Hermes only when on, installed, and on a model it can reach; otherwise CLU\'s own runner');
}
fs.rmSync(home, { recursive: true, force: true });
console.log('hermes (optional Hermes Agent) tests: passed');
