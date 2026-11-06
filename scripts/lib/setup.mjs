import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, copyFileSync, lstatSync, rmSync, readdirSync, constants, accessSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve, join, dirname, delimiter } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HOOK_EVENTS } from './native-hooks.mjs';

export function defaultDataDir() { return resolve(process.env.VIVARIUM_HOME || join(homedir(), '.vivarium')); }
export function ensureDataDir(dataDir) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const identity = join(dataDir, 'installation.json');
  if (!existsSync(identity)) {
    try { writeFileSync(identity, JSON.stringify({ instanceId: randomUUID() }), { flag: 'wx', mode: 0o600 }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
}
const quote = value => `'${value.replaceAll("'", "'\\''")}'`;
const serialize = value => JSON.stringify(value);
export function configLocation(tool, { home = homedir(), project } = {}) {
  if (!(tool in HOOK_EVENTS)) throw new Error('Choose claude-code or codex');
  if (project) return resolve(project, tool === 'codex' ? '.codex/hooks.json' : '.claude/settings.local.json');
  return tool === 'codex'
    ? join(process.env.CODEX_HOME || join(home, '.codex'), 'hooks.json')
    : join(process.env.CLAUDE_CONFIG_DIR || join(home, '.claude'), 'settings.json');
}
function readConfig(file) {
  if (!existsSync(file)) return { raw: null, config: {} };
  if (lstatSync(file).isSymbolicLink()) throw new Error('Configuration is a symlink; use its actual location instead of replacing the link');
  const raw = readFileSync(file, 'utf8');
  let config;
  try { config = JSON.parse(raw); } catch { throw new Error('Existing configuration is not valid JSON; no files changed'); }
  if (!config || Array.isArray(config) || typeof config !== 'object') throw new Error('Configuration must be a JSON object');
  if (config.hooks !== undefined && (!config.hooks || Array.isArray(config.hooks) || typeof config.hooks !== 'object')) throw new Error('hooks must be an object');
  for (const groups of Object.values(config.hooks ?? {})) {
    if (!Array.isArray(groups) || groups.some(group => !group || !Array.isArray(group.hooks))) throw new Error('Unsupported existing hooks shape; no files changed');
  }
  return { raw, config };
}
function manifestPath(tool, configFile, dataDir) {
  const key = createHash('sha256').update(configFile).digest('hex').slice(0, 24);
  return join(dataDir, 'integrations', `${tool}-${key}.json`);
}
function ownedManifest(file) {
  if (!existsSync(file)) return null;
  const value = JSON.parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(value.entries)) throw new Error('Invalid installation manifest');
  return value;
}
function removeOwned(config, entries) {
  let removed = 0;
  const result = structuredClone(config);
  for (const [event, groups] of Object.entries(result.hooks ?? {})) {
    result.hooks[event] = groups.map(group => ({ ...group, hooks: group.hooks.filter(handler => {
      const ours = entries.some(entry => entry.event === event && serialize(entry.handler) === serialize(handler));
      if (ours) removed++;
      return !ours;
    }) })).filter(group => group.hooks.length);
    if (!result.hooks[event].length) delete result.hooks[event];
  }
  if (result.hooks && !Object.keys(result.hooks).length) delete result.hooks;
  return { config: result, removed };
}
function writeConfig(file, expected, config) {
  const current = existsSync(file) ? readFileSync(file, 'utf8') : null;
  if (current !== expected) throw new Error('Configuration changed during setup; rerun the preview');
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  let backup;
  if (expected !== null) {
    backup = `${file}.vivarium-backup-${Date.now()}-${randomUUID().slice(0, 8)}`;
    writeFileSync(backup, expected, { flag: 'wx', mode: 0o600 });
  }
  const temp = `${file}.${randomUUID()}.tmp`;
  try { writeFileSync(temp, JSON.stringify(config, null, 2) + '\n', { flag: 'wx', mode: 0o600 }); renameSync(temp, file); }
  finally { rmSync(temp, { force: true }); }
  return backup;
}

export function setupHooks(tool, options = {}) {
  if (process.platform === 'win32' && options.apply) throw new Error('Automatic hook installation currently supports macOS/Linux. Windows setup has not been verified.');
  const dataDir = resolve(options.dataDir ?? defaultDataDir());
  const configFile = configLocation(tool, options);
  const { raw, config } = readConfig(configFile);
  const manifestFile = manifestPath(tool, configFile, dataDir);
  const prior = ownedManifest(manifestFile);
  if (prior) {
    const edited = Object.values(config.hooks ?? {}).flat().flatMap(group => group.hooks).some(handler =>
      prior.entries.some(entry => entry.handler.command === handler.command && serialize(entry.handler) !== serialize(handler)));
    if (edited) throw new Error('An owned hook was edited; reconcile it before reinstalling. No files changed.');
  }
  const integrationDir = join(dataDir, 'integrations');
  if (existsSync(integrationDir)) {
    for (const name of readdirSync(integrationDir).filter(name => name.startsWith(tool + '-') && name.endsWith('.json'))) {
      const other = ownedManifest(join(integrationDir, name));
      if (other?.configFile === configFile || !other?.entries?.length) continue;
      const globalFile = configLocation(tool, { home: options.home });
      if (configFile !== globalFile && other.configFile !== globalFile) continue;
      const otherConfig = readConfig(other.configFile).config;
      if (removeOwned(otherConfig, other.entries).removed) throw new Error('Choose user scope or project scope for this source; disconnect the overlapping scope first.');
    }
  }
  if (tool === 'claude-code' && Object.values(config.hooks ?? {}).flat().some(group => group.hooks.some(handler =>
    typeof handler.command === 'string' && /adapters[\\/]claude-code[\\/]/.test(handler.command)))) {
    throw new Error('Legacy Vivarium Claude hooks are present. Remove that integration before installing native hooks.');
  }

  const script = join(dataDir, 'integrations', 'native-hook.mjs');
  const command = `${quote(process.execPath)} ${quote(script)} ${quote(tool)} ${quote(dataDir)}`;
  const entries = HOOK_EVENTS[tool].map(event => ({ event, handler: { type: 'command', command, timeout: 3 } }));
  const clean = removeOwned(config, prior?.entries ?? []).config;
  clean.hooks ??= {};
  for (const { event, handler } of entries) {
    clean.hooks[event] ??= [];
    clean.hooks[event].push({ hooks: [handler] });
  }
  // Only describe our patch; never print other settings, prompts or credentials.
  const result = { tool, configFile, dataDir, events: entries.map(e => e.event), command, mode: 'metadata-only', applied: false, changed: serialize(config) !== serialize(clean), trust: tool === 'codex' ? 'Review and trust the new hooks in Codex /hooks; Vivarium does not change trust.' : 'Restart Claude Code and inspect /hooks.' };
  if (!options.apply) return result;
  ensureDataDir(dataDir);
  mkdirSync(dirname(script), { recursive: true, mode: 0o700 });
  // Persist ownership before config update, so an interrupted install is removable.
  const recoveryEntries = [...(prior?.entries ?? []), ...entries].filter((entry, i, all) => all.findIndex(other => serialize(other) === serialize(entry)) === i);
  const manifest = { configFile, tool, entries: recoveryEntries, configExisted: prior?.configExisted ?? raw !== null };
  writeFileSync(manifestFile, JSON.stringify(manifest), { mode: 0o600 });
  copyFileSync(fileURLToPath(new URL('./native-hooks.mjs', import.meta.url)), script);
  const backup = result.changed ? writeConfig(configFile, raw, clean) : undefined;
  writeFileSync(manifestFile, JSON.stringify({ ...manifest, entries }), { mode: 0o600 });
  return { ...result, applied: true, backup };
}

export function uninstallHooks(tool, options = {}) {
  const dataDir = resolve(options.dataDir ?? defaultDataDir());
  const configFile = configLocation(tool, options);
  const manifestFile = manifestPath(tool, configFile, dataDir);
  const manifest = ownedManifest(manifestFile);
  if (!manifest) return { tool, configFile, applied: false, removed: 0, notice: 'No owned installation found; configuration unchanged.' };
  const { raw, config } = readConfig(configFile);
  const result = removeOwned(config, manifest.entries);
  const remaining = manifest.entries.length - result.removed;
  if (!options.apply) return { tool, configFile, applied: false, removed: result.removed, modifiedOrMissing: remaining };
  const backup = result.removed ? writeConfig(configFile, raw, result.config) : undefined;
  // Retain manifest/script when a user has edited a handler, so no live command breaks.
  if (!remaining) rmSync(manifestFile, { force: true });
  return { tool, configFile, applied: true, removed: result.removed, modifiedOrMissing: remaining, backup };
}

function version(binary) {
  const path = (process.env.PATH ?? '').split(delimiter).map(dir => join(dir, binary)).find(file => {
    try { accessSync(file, constants.X_OK); return true; } catch { return false; }
  });
  if (!path) return { detected: false };
  const result = spawnSync(path, ['--version'], { encoding: 'utf8', timeout: 3000, shell: false, maxBuffer: 8192 });
  return { detected: true, version: result.status === 0 ? result.stdout.trim().slice(0, 120) : 'unavailable' };
}
export function doctor(options = {}) {
  const dataDir = resolve(options.dataDir ?? defaultDataDir());
  const integrations = Object.keys(HOOK_EVENTS).map(tool => {
    try {
      const configFile = configLocation(tool, options);
      const { config } = readConfig(configFile);
      const manifest = ownedManifest(manifestPath(tool, configFile, dataDir));
      const matched = manifest ? removeOwned(config, manifest.entries).removed : 0;
      return { tool, ...version(tool === 'codex' ? 'codex' : 'claude'), configFile, installed: matched > 0, ownedHooks: matched,
        status: matched ? 'Configured; verify event delivery in the dashboard and review host hook trust.' : 'Not connected',
        ...(config.disableAllHooks === true ? { warning: 'Host configuration disables hooks.' } : {}) };
    } catch (error) { return { tool, status: error.message }; }
  });
  const count = path => { try { return readdirSync(path).length; } catch { return 0; } };
  return { node: process.version, platform: process.platform, arch: process.arch, dataDir, queue: count(join(dataDir, 'queue')), rejected: count(join(dataDir, 'queue-rejected')), integrations,
    compatibility: 'Native local hooks only. Codex cloud orchestration does not run local command hooks. Versions are detected, not certified; trust and event delivery require host verification.' };
}
