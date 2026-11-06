import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';

const archive = resolve(process.argv[2] ?? `releases/vivarium-${process.platform}-${process.arch}-node${process.versions.modules}.tar.gz`);
const temp = mkdtempSync(join(tmpdir(), 'vivarium-extracted-'));
let child;
function command(args, input) {
  const result = spawnSync(process.execPath, args, { cwd: temp, input, encoding: 'utf8', timeout: 5000 });
  assert.equal(result.status, 0, result.stderr); return result.stdout;
}
async function start(cli, data) {
  child = spawn(process.execPath, [cli, 'start', '--data-dir', data, '--port', '0'], { cwd: temp, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, VIVARIUM_TOKEN: '', VIVARIUM_DB_PATH: '', VIVARIUM_PASEO_EXECUTABLE: '/not-installed/paseo', VIVARIUM_MAGPIE_PORT: '1' } });
  let stderr = ''; child.stderr.on('data', d => { stderr += d; });
  return await new Promise((accept, reject) => {
    const timer = setTimeout(() => reject(new Error('Startup timeout: ' + stderr)), 10000);
    let output = '';
    child.stdout.on('data', data => {
      output += data;
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) { clearTimeout(timer); accept(match[0]); }
    });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Exited ${code}: ${stderr}`)); });
  });
}
async function stop() { if (!child || child.exitCode !== null) return; const ended = once(child, 'exit'); child.kill('SIGTERM'); await ended; child = undefined; }
try {
  assert.equal(spawnSync('tar', ['-xzf', archive, '-C', temp]).status, 0);
  const release = join(temp, readdirSync(temp)[0]);
  const cli = join(release, 'scripts/vivarium.mjs');
  const data = join(temp, 'data'); const project = join(temp, 'project');
  const setup = JSON.parse(command([cli, 'connect', 'codex', '--data-dir', data, '--project', project, '--apply']));
  const emit = event => {
    const result = spawnSync('/bin/sh', ['-c', setup.command], { input: JSON.stringify({ session_id: 'release-test', cwd: project, hook_event_name: event, prompt: 'never-store-me' }), encoding: 'utf8', timeout: 3000 });
    assert.equal(result.status, 0, result.stderr); assert.equal(result.stdout, '');
  };
  emit('SessionStart'); emit('UserPromptSubmit'); emit('Stop'); // server not running yet
  let base = await start(cli, data);
  const html = await (await fetch(base)).text(); assert.match(html, /<div id="root">/);
  const asset = html.match(/src="([^"]+\.js)"/)[1]; assert.equal((await fetch(base + asset)).status, 200);
  assert.equal((await fetch(base + '/plugins/zoo-world/manifest.json')).status, 200);
  let sessions = await (await fetch(base + '/v1/sessions')).json();
  assert.equal(sessions.sessions.length, 1); assert.equal(sessions.sessions[0].runtime_state, 'paused');
  assert.equal((await (await fetch(base + '/v1/sessions/' + encodeURIComponent(sessions.sessions[0].session_id) + '/control')).json()).capabilities.reply, false);
  await stop();
  emit('SessionEnd');
  base = await start(cli, data);
  sessions = await (await fetch(base + '/v1/sessions')).json(); assert.equal(sessions.sessions[0].outcome, 'unknown');
  const removal = JSON.parse(command([cli, 'disconnect', 'codex', '--data-dir', data, '--project', project, '--apply']));
  assert.equal(removal.removed, 7);
  assert.deepEqual(JSON.parse(readFileSync(join(project, '.codex/hooks.json'))), {});
  console.log('Extracted archive PASS: standalone UI/assets, offline native hooks, metadata-only sessions, restart, no control authority, exact uninstall.');
} finally { await stop(); rmSync(temp, { recursive: true, force: true }); }
