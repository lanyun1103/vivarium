/** No dependencies, network, stdout or model-visible output. Host files are read only for the session name. */
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, renameSync, readdirSync, rmSync, realpathSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { join, basename } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';

export const HOOK_EVENTS = {
  'claude-code': ['SessionStart', 'UserPromptSubmit', 'PermissionRequest', 'PostToolUse', 'PostToolUseFailure', 'Stop', 'SessionEnd'],
  codex: ['SessionStart', 'UserPromptSubmit', 'PermissionRequest', 'PostToolUse', 'Stop', 'Interrupt', 'SessionEnd'],
};
const hash = value => createHash('sha256').update(value).digest('hex');
const text = (value, max = 200) => typeof value === 'string' ? value.slice(0, max) : '';
const readJSON = file => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };
function atomicJSON(file, value) {
  const temp = `${file}.${randomUUID()}.tmp`;
  try { writeFileSync(temp, JSON.stringify(value), { mode: 0o600, flag: 'wx' }); renameSync(temp, file); }
  finally { rmSync(temp, { force: true }); }
}

/**
 * The name the host shows for this session: Claude Code's /rename or automatic title, or Codex's thread name.
 * Only bytes appended since the previous scan are read, and only the matching title records are parsed.
 */
function scanTitle(tool, input, state, home) {
  const file = tool === 'codex' ? join(home, '.codex', 'session_index.jsonl') : input.transcript_path;
  if (typeof file !== 'string' || !file) return;
  const scan = state.titleScan?.file === file ? state.titleScan : { file, offset: 0 };
  let fd;
  try {
    const size = statSync(file).size;
    if (size < scan.offset) scan.offset = 0;
    fd = openSync(file, 'r');
    const chunk = Buffer.alloc(1 << 20);
    while (scan.offset < size) {
      const read = readSync(fd, chunk, 0, Math.min(chunk.length, size - scan.offset), scan.offset);
      // Stop at the last complete line; an unfinished one is read again next time.
      const end = read ? chunk.lastIndexOf(10, read - 1) + 1 : 0;
      if (!end) {
        if (read < chunk.length) break;
        scan.offset += read; // a single line over 1 MiB is tool output, never a title
        continue;
      }
      scan.offset += end;
      for (const line of chunk.toString('utf8', 0, end).split('\n')) {
        if (tool === 'codex' ? !line.includes(input.session_id) : !/"type":"(custom|ai)-title"/.test(line)) continue;
        let record; try { record = JSON.parse(line); } catch { continue; }
        if (tool === 'codex' && record.id === input.session_id) state.title = cleanTitle(record.thread_name) || state.title;
        if (record.type === 'custom-title') state.customTitle = cleanTitle(record.customTitle) || state.customTitle;
        if (record.type === 'ai-title') state.title = cleanTitle(record.aiTitle) || state.title;
      }
    }
    state.titleScan = scan;
  } catch { /* no title source; keep the previous name */ }
  finally { if (fd !== undefined) closeSync(fd); }
}
const cleanTitle = value => text(typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '', 80);

export function enqueueHook(tool, input, dataDir, home = homedir()) {
  if (!HOOK_EVENTS[tool]?.includes(input?.hook_event_name) || typeof input?.session_id !== 'string' || !input.session_id.trim() || input.session_id.length > 500) return false;
  const identity = readJSON(join(dataDir, 'installation.json'));
  if (typeof identity?.instanceId !== 'string') return false;
  const queue = join(dataDir, 'queue');
  const stateDir = join(dataDir, 'hook-state');
  mkdirSync(queue, { recursive: true, mode: 0o700 });
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  // Stop collecting rather than filling the disk while the companion is off.
  if (readdirSync(queue).length >= 10000) return false;
  const key = hash(`${tool}\0${input.session_id}`);
  const lock = join(stateDir, `${key}.lock`);
  try {
    if (Date.now() - statSync(lock).mtimeMs > 10000) rmSync(lock, { recursive: true, force: true });
  } catch { /* no stale lock */ }
  try { mkdirSync(lock); } catch { return false; } // Never delay the agent on contention.
  try {
    const file = join(stateDir, `${key}.json`);
    const previous = readJSON(file);
    const eventName = input.hook_event_name;
    const isResume = eventName === 'SessionStart' && input.source !== 'compact';
    const state = (!previous || (previous.ended && isResume))
      ? { run: randomUUID(), waiting: {}, model: 'unknown', cwd: '', ended: false }
      : previous;
    if (typeof input.model === 'string') state.model = text(input.model);
    if (typeof input.cwd === 'string') state.cwd = text(input.cwd, 4096);
    scanTitle(tool, input, state, home);
    // Like the host's own session list, an untitled session is named by its first prompt (slash commands skipped).
    if (eventName === 'UserPromptSubmit' && !state.prompt && typeof input.prompt === 'string' && !/^\s*[/<]/.test(input.prompt)) state.prompt = cleanTitle(input.prompt);
    const at = new Date().toISOString();
    const session_id = `${tool}:${identity.instanceId}:${key.slice(0, 24)}:${state.run}`;
    const projectKey = hash(`${identity.instanceId}\0${state.cwd}`);
    const projectName = text(basename(state.cwd.replaceAll('\\', '/')), 80) || 'Workspace';
    const redactPath = value => value.startsWith(home + '/') || value === home ? '~' + value.slice(home.length) : value;
    const envelope = { session_id, at };
    const events = [{ ...envelope, type: 'session.start', agent_id: `${tool}:native`, harness: tool,
      model: state.model, cwd: redactPath(state.cwd), task: state.customTitle || state.title || state.prompt || `${tool === 'codex' ? 'Codex' : 'Claude Code'} session`, host: identity.instanceId,
      ...(state.cwd ? { project: { key: projectKey, name: projectName } } : {}),
    }];
    let runtime;
    let reason = eventName;
    // PermissionRequest omits tool_use_id on both documented native protocols.
    // Correlate an unchanged tool invocation by an opaque digest, not the result-only ID.
    // Raw tool inputs are neither saved in state nor emitted to the queue.
    const requestKey = hash(JSON.stringify([text(input.turn_id), text(input.tool_name), input.tool_input ?? null], (_key, value) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value));
    if (eventName === 'UserPromptSubmit') { state.waiting = {}; runtime = 'running'; }
    if (eventName === 'PermissionRequest') { state.waiting[requestKey] = true; runtime = 'waiting_input'; }
    if (eventName === 'PostToolUse' || eventName === 'PostToolUseFailure') {
      delete state.waiting[requestKey]; runtime = Object.keys(state.waiting).length ? 'waiting_input' : 'running';
    }
    if (eventName === 'Stop' && !input.stop_hook_active) { state.waiting = {}; runtime = 'paused'; reason = 'response_finished'; }
    if (eventName === 'Interrupt') { state.waiting = {}; runtime = 'paused'; reason = 'interrupted'; }
    if (eventName === 'SessionStart' && (!previous || (previous.ended && isResume)) && input.source !== 'compact') runtime = 'paused';
    if (runtime) events.push({ ...envelope, type: 'session.state', state: runtime, reason });
    if (eventName === 'SessionEnd') {
      state.ended = true;
      events.push({ ...envelope, type: 'session.end', outcome: 'unknown', summary: 'Session closed; task outcome not reported' });
    }
    for (const event of events) event.event_id = randomUUID();
    const sequence = `${Date.now().toString().padStart(16, '0')}-${process.hrtime.bigint().toString().padStart(24, '0')}-${randomUUID()}`;
    atomicJSON(file, state);
    atomicJSON(join(queue, `${sequence}.json`), { events });
    return true;
  } finally { rmSync(lock, { recursive: true, force: true }); }
}

async function main() {
  // Bound both read time and bytes; failures must be silent to the host agent.
  const timer = setTimeout(() => process.exit(0), 1500);
  try {
    let size = 0; const chunks = [];
    for await (const chunk of process.stdin) {
      size += chunk.length;
      if (size > 1024 * 1024) return;
      chunks.push(chunk);
    }
    const [tool, dataDir] = process.argv.slice(2);
    enqueueHook(tool, JSON.parse(Buffer.concat(chunks).toString('utf8')), dataDir);
  } catch { /* fail-soft: no hook output or decision */ }
  finally { clearTimeout(timer); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  await main();
  process.exit(0);
}
