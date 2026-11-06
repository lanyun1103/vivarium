import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { ensureDataDir, setupHooks, uninstallHooks, configLocation } from './lib/setup.mjs';
import { enqueueHook, HOOK_EVENTS } from './lib/native-hooks.mjs';

function fixture() {
  const home = mkdtempSync(join(tmpdir(), 'vivarium-setup-'));
  const dataDir = join(home, "state with spaces ' $() `quoted`");
  return { home, dataDir, close: () => rmSync(home, { recursive: true, force: true }) };
}
for (const tool of Object.keys(HOOK_EVENTS)) {
  test(`${tool}: preview, install twice, preserve other hooks/settings, exact uninstall`, () => {
    const f = fixture();
    try {
      const opts = { ...f, project: join(f.home, 'project') };
      const file = configLocation(tool, opts);
      mkdirSync(join(file, '..'), { recursive: true });
      const original = { model: 'keep', env: { SECRET: 'must-not-print' }, hooks: { Stop: [{ matcher: '*', hooks: [{ type: 'command', command: 'echo third-party' }] }] } };
      writeFileSync(file, JSON.stringify(original));
      const preview = setupHooks(tool, opts);
      assert.equal(preview.applied, false); assert.doesNotMatch(JSON.stringify(preview), /must-not-print/);
      assert.deepEqual(JSON.parse(readFileSync(file)), original);
      const installed = setupHooks(tool, { ...opts, apply: true });
      assert.deepEqual(JSON.parse(readFileSync(installed.backup)), original);
      const second = setupHooks(tool, { ...opts, apply: true });
      assert.equal(second.changed, false);
      const config = JSON.parse(readFileSync(file));
      config.hooks.Stop[0].hooks.push({ type: 'command', command: 'echo added-later' });
      config.newSetting = true;
      writeFileSync(file, JSON.stringify(config));
      uninstallHooks(tool, { ...opts, apply: true });
      const after = JSON.parse(readFileSync(file));
      assert.equal(after.env.SECRET, 'must-not-print'); assert.equal(after.newSetting, true);
      assert.equal(after.hooks.Stop[0].hooks.length, 2);
      assert.equal(after.hooks.Stop.length, 1);
    } finally { f.close(); }
  });
  test(`${tool}: metadata-only queue, identities, compact, stop/end/resume, shell quoting`, () => {
    const f = fixture();
    try {
      const setup = setupHooks(tool, { ...f, project: join(f.home, 'project'), apply: true });
      const input = event => ({ session_id: 'same-native', hook_event_name: event, cwd: join(f.home, 'src/app'), prompt: 'private prompt', tool_input: { secret: 'secret-tool-input' }, transcript_path: '/never-read-this', last_assistant_message: 'private answer' });
      const exec = payload => {
        const result = spawnSync('/bin/sh', ['-c', setup.command], { input: JSON.stringify(payload), encoding: 'utf8', timeout: 3000 });
        assert.equal(result.status, 0, result.stderr); assert.equal(result.stdout, ''); assert.equal(result.stderr, '');
      };
      exec({ ...input('SessionStart'), source: 'startup' });
      exec(input('UserPromptSubmit')); exec(input('PermissionRequest')); exec(input('PostToolUse')); exec(input('Stop'));
      exec({ ...input('SessionStart'), source: 'compact' }); exec(input('SessionEnd'));
      exec({ ...input('SessionStart'), source: 'resume' });
      const batches = readdirSync(join(f.dataDir, 'queue')).sort().map(file => JSON.parse(readFileSync(join(f.dataDir, 'queue', file))));
      const events = batches.flatMap(batch => batch.events);
      assert.doesNotMatch(JSON.stringify(events), /private answer|secret-tool-input|never-read-this/);
      assert.deepEqual([...new Set(events.filter(e => e.type === 'session.start').map(e => e.task))], [tool === 'codex' ? 'Codex session' : 'Claude Code session', 'private prompt']);
      assert.equal(new Set(batches.slice(0, -1).map(b => b.events[0].session_id)).size, 1);
      assert.notEqual(batches.at(-1).events[0].session_id, batches[0].events[0].session_id);
      assert.equal(batches[2].events.at(-1).state, 'waiting_input');
      assert.equal(batches[4].events.at(-1).state, 'paused');
      assert.equal(batches[6].events.at(-1).outcome, 'unknown');
      assert.equal(new Set(events.map(e => e.event_id)).size, events.length);
      const broken = spawnSync('/bin/sh', ['-c', setup.command], { input: 'not json', encoding: 'utf8', timeout: 3000 });
      assert.equal(broken.status, 0); assert.equal(broken.stdout, '');
    } finally { f.close(); }
  });
}
test('invalid config is never overwritten; tool identity separates matching native session ids', () => {
  const f = fixture();
  try {
    const opts = { ...f, project: join(f.home, 'project') };
    const path = configLocation('codex', opts); mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, '{broken');
    assert.throws(() => setupHooks('codex', { ...opts, apply: true }), /valid JSON/); assert.equal(readFileSync(path, 'utf8'), '{broken');
    ensureDataDir(f.dataDir);
    for (const tool of Object.keys(HOOK_EVENTS)) enqueueHook(tool, { session_id: 'same', hook_event_name: 'UserPromptSubmit' }, f.dataDir);
    const events = readdirSync(join(f.dataDir, 'queue')).map(file => JSON.parse(readFileSync(join(f.dataDir, 'queue', file))).events[0]);
    assert.notEqual(events[0].session_id, events[1].session_id);
  } finally { f.close(); }
});
test('edited owned handlers survive uninstall and block duplicate reinstallation', () => {
  const f = fixture();
  try {
    const opts = { ...f, project: join(f.home, 'project'), apply: true };
    const setup = setupHooks('codex', opts);
    const config = JSON.parse(readFileSync(setup.configFile));
    config.hooks.Stop[0].hooks[0].timeout = 9;
    writeFileSync(setup.configFile, JSON.stringify(config));
    assert.throws(() => setupHooks('codex', opts), /edited/);
    const result = uninstallHooks('codex', opts);
    assert.equal(result.modifiedOrMissing, 1);
    assert.equal(JSON.parse(readFileSync(setup.configFile)).hooks.Stop[0].hooks[0].timeout, 9);
  } finally { f.close(); }
});
test('overlapping user/project installs are rejected without changing project config', () => {
  const f = fixture();
  const previous = process.env.CODEX_HOME; delete process.env.CODEX_HOME;
  try {
    setupHooks('codex', { ...f, apply: true });
    const opts = { ...f, project: join(f.home, 'project'), apply: true };
    assert.throws(() => setupHooks('codex', opts), /overlapping scope/);
  } finally { if (previous !== undefined) process.env.CODEX_HOME = previous; f.close(); }
});
test('permission without call ID resolves at matching result with an ID, not at unrelated tool activity', () => {
  const f = fixture();
  try {
    ensureDataDir(f.dataDir);
    const common = { session_id: 'permissions', cwd: '/fixture', turn_id: 'turn-1', tool_name: 'Bash', tool_input: { command: 'sensitive-command', description: 'private-description' } };
    enqueueHook('codex', { ...common, hook_event_name: 'PermissionRequest' }, f.dataDir);
    enqueueHook('codex', { ...common, hook_event_name: 'PostToolUse', tool_use_id: 'unrelated-id', tool_input: { command: 'other' } }, f.dataDir);
    enqueueHook('codex', { ...common, hook_event_name: 'PostToolUse', tool_use_id: 'result-only-id', tool_input: { description: 'private-description', command: 'sensitive-command' } }, f.dataDir);
    const batches = readdirSync(join(f.dataDir, 'queue')).sort().map(file => JSON.parse(readFileSync(join(f.dataDir, 'queue', file))));
    assert.deepEqual(batches.map(b => b.events.at(-1).state), ['waiting_input', 'waiting_input', 'running']);
    const state = readdirSync(join(f.dataDir, 'hook-state')).filter(name => name.endsWith('.json')).map(name => readFileSync(join(f.dataDir, 'hook-state', name), 'utf8')).join('');
    assert.doesNotMatch(state + JSON.stringify(batches), /sensitive-command|private-description/);
  } finally { f.close(); }
});
test('session name comes from the host title records only, read incrementally', () => {
  const f = fixture();
  try {
    ensureDataDir(f.dataDir);
    const tasks = () => readdirSync(join(f.dataDir, 'queue')).sort()
      .map(file => JSON.parse(readFileSync(join(f.dataDir, 'queue', file))).events[0].task);
    const transcript = join(f.home, 'transcript.jsonl');
    const claude = { session_id: 'named', hook_event_name: 'UserPromptSubmit', cwd: '/fixture', transcript_path: transcript };
    writeFileSync(transcript, `${JSON.stringify({ type: 'user', message: { content: 'private prompt' } })}\n`);
    enqueueHook('claude-code', claude, f.dataDir, f.home);
    writeFileSync(transcript, `${JSON.stringify({ type: 'ai-title', aiTitle: '整理  插件\n目录' })}\n{"type":"ai-ti`, { flag: 'a' });
    enqueueHook('claude-code', { ...claude, hook_event_name: 'Stop' }, f.dataDir, f.home);
    writeFileSync(transcript, `tle","aiTitle":"后来的标题"}\n${JSON.stringify({ type: 'custom-title', customTitle: '我改的名字' })}\n`, { flag: 'a' });
    enqueueHook('claude-code', claude, f.dataDir, f.home);
    writeFileSync(transcript, `${JSON.stringify({ type: 'ai-title', aiTitle: '不会盖掉手动名字' })}\n`, { flag: 'a' });
    enqueueHook('claude-code', claude, f.dataDir, f.home);
    mkdirSync(join(f.home, '.codex'));
    writeFileSync(join(f.home, '.codex', 'session_index.jsonl'), [
      { id: 'other', thread_name: '别的会话' }, { id: 'thread-1', thread_name: 'Codex 线程名' },
    ].map(line => `${JSON.stringify(line)}\n`).join(''));
    enqueueHook('codex', { session_id: 'thread-1', hook_event_name: 'UserPromptSubmit', cwd: '/fixture' }, f.dataDir, f.home);
    assert.deepEqual(tasks(), ['Claude Code session', '整理 插件 目录', '我改的名字', '我改的名字', 'Codex 线程名']);
    enqueueHook('codex', { session_id: 'untitled', hook_event_name: 'UserPromptSubmit', cwd: '/fixture', prompt: '/status' }, f.dataDir, f.home);
    enqueueHook('codex', { session_id: 'untitled', hook_event_name: 'UserPromptSubmit', cwd: '/fixture', prompt: '  修复\n登录页 ' }, f.dataDir, f.home);
    enqueueHook('codex', { session_id: 'untitled', hook_event_name: 'UserPromptSubmit', cwd: '/fixture', prompt: '第二句不改名' }, f.dataDir, f.home);
    assert.deepEqual(tasks().slice(5), ['Codex session', '修复 登录页', '修复 登录页']);
    assert.doesNotMatch(JSON.stringify(readdirSync(join(f.dataDir, 'queue')).map(file => readFileSync(join(f.dataDir, 'queue', file), 'utf8'))), /private prompt|transcript\.jsonl|第二句不改名/);
  } finally { f.close(); }
});
