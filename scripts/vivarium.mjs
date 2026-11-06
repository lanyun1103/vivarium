#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupHooks, uninstallHooks, doctor, ensureDataDir, defaultDataDir } from './lib/setup.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
try {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    apply: { type: 'boolean', default: false }, project: { type: 'string' }, 'data-dir': { type: 'string' }, port: { type: 'string' }, help: { type: 'boolean' },
  } });
  const [command = 'help', tool] = positionals;
  const dataDir = resolve(values['data-dir'] ?? defaultDataDir());
  const options = { dataDir, apply: values.apply, project: values.project };
  if (values.help || command === 'help') {
    console.log(`Vivarium — local agent companion (Node.js 20+)\n\nCommands:\n  start [--port 8787] [--data-dir PATH]\n  connect claude-code|codex [--project PATH] [--apply]\n  disconnect claude-code|codex [--project PATH] [--apply]\n  doctor [--project PATH]\n  examples [--apply]\n\nConnect/disconnect preview by default. --apply changes only owned hook entries.\nNative hooks collect metadata, never prompts/transcripts or provider credentials.\nCodex hooks require review/trust in /hooks. Run start in the foreground.\nUse the same --data-dir for setup and start. Default: ${dataDir}`);
  } else if (command === 'connect' || command === 'disconnect') {
    console.log(JSON.stringify((command === 'connect' ? setupHooks : uninstallHooks)(tool, options), null, 2));
    if (!values.apply) console.log('Preview only. Add --apply to install/remove these hooks.');
  } else if (command === 'doctor') {
    console.log(JSON.stringify(doctor(options), null, 2));
  } else if (command === 'examples') {
    if (!values.apply) console.log('Preview: import examples/product-lines.json into the local database; existing groups are preserved. Add --apply to continue.');
    else {
      ensureDataDir(dataDir);
      const { openStore } = await import('../packages/api/dist/store.js');
      const { ensureBuiltinAgents } = await import('../packages/api/dist/migrate.js');
      const store = openStore(resolve(dataDir, 'vivarium.db'));
      try { ensureBuiltinAgents(store.db, undefined, JSON.parse(readFileSync(resolve(root, 'examples/product-lines.json'), 'utf8'))); }
      finally { store.close(); }
      console.log('Example groups imported.');
    }
  } else if (command === 'start') {
    const port = Number(values.port ?? process.env.PORT ?? 8787);
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid port');
    const webRoot = resolve(root, 'packages/web/dist');
    if (!existsSync(resolve(webRoot, 'index.html')) || !existsSync(resolve(root, 'packages/api/dist/server.js'))) throw new Error('Build is missing. In a source checkout run pnpm build; release archives include the build.');
    ensureDataDir(dataDir);
    const { startServer } = await import('../packages/api/dist/server.js');
    const runtime = await startServer({ dataDir, dbPath: process.env.VIVARIUM_DB_PATH || undefined, webRoot, port });
    console.log(`Vivarium: http://127.0.0.1:${runtime.server.address().port}`);
    console.log(`Local data: ${dataDir}`);
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void runtime.close().then(() => process.exit(0)); });
  } else throw new Error(`Unknown command: ${command}. Run help.`);
} catch (error) { console.error(`Vivarium: ${error.message}`); process.exitCode = 1; }
