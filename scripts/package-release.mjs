/** Build a self-contained runtime archive for this OS/architecture/Node ABI. */
import { mkdtempSync, mkdirSync, cpSync, writeFileSync, rmSync, existsSync, readdirSync, lstatSync, readlinkSync, realpathSync } from 'node:fs';
import { join, resolve, relative, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const root = fileURLToPath(new URL('../', import.meta.url));
const staging = mkdtempSync(join(tmpdir(), 'vivarium-package-'));
const name = `vivarium-${process.platform}-${process.arch}-node${process.versions.modules}`;
const target = join(staging, name);
function run(command, args, cwd = root) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit', shell: false });
  if (result.status !== 0) throw new Error(`${command} failed (${result.status})`);
}
try {
  if (process.env.VITE_VIVARIUM_TOKEN) throw new Error('Do not package a build with VITE_VIVARIUM_TOKEN; use runtime authentication.');
  for (const name of ['.env', '.env.local', '.env.production', '.env.production.local']) {
    const file = join(root, 'packages/web', name);
    if (existsSync(file) && /^\s*VITE_VIVARIUM_TOKEN\s*=\s*[^\s#]/m.test(readFileSync(file, 'utf8'))) throw new Error('Remove the build-time token and rebuild before packaging.');
  }
  if (!existsSync(join(root, 'packages/web/dist/index.html'))) throw new Error('Run pnpm build first');
  mkdirSync(join(target, 'packages'), { recursive: true });
  run('pnpm', ['--filter', '@vivarium/api', '--prod', 'deploy', join(target, 'packages/api')]);
  // pnpm deploy may apply npm ignore rules to dist. Copy the known compiled output explicitly.
  cpSync(join(root, 'packages/api/dist'), join(target, 'packages/api/dist'), { recursive: true });
  const schema = realpathSync(join(target, 'packages/api/node_modules/@vivarium/schema'));
  rmSync(join(schema, 'dist'), { recursive: true, force: true });
  cpSync(join(root, 'packages/schema/dist'), join(schema, 'dist'), { recursive: true });
  for (const path of ['packages/web/dist', 'scripts/vivarium.mjs', 'scripts/lib', 'adapters/paseo/bridge.mjs', 'examples/product-lines.json', 'LICENSE', 'README.md', 'docs/native-integrations.md']) {
    cpSync(join(root, path), join(target, path), { recursive: true });
  }
  const metadata = { platform: process.platform, arch: process.arch, node: process.version, nodeABI: process.versions.modules, createdAt: new Date().toISOString() };
  writeFileSync(join(target, 'release.json'), JSON.stringify(metadata, null, 2) + '\n');
  writeFileSync(join(target, 'START.txt'), `Requires Node.js 20+ with ABI ${metadata.nodeABI} (built on ${metadata.node}).\nRun: node scripts/vivarium.mjs start\nThen: node scripts/vivarium.mjs connect claude-code --apply\nOr: node scripts/vivarium.mjs connect codex --apply\nCodex: review/trust in /hooks.\nRun doctor for diagnostics. No pnpm or source checkout is required.\n`);
  // Reject symlinks that would silently depend on the developer's checkout/store.
  const targetReal = realpathSync(target);
  function audit(dir) {
    for (const name of readdirSync(dir)) {
      const file = join(dir, name); const stat = lstatSync(file);
      if (stat.isSymbolicLink()) {
        let resolved;
        try { resolved = realpathSync(file); }
        catch (error) {
          // pnpm 9 deploy can leave unused workspace aliases in its virtual store.
          if (error.code !== 'ENOENT' || !file.includes(`${sep}.pnpm${sep}node_modules${sep}`)) throw error;
          rmSync(file); continue;
        }
        if (relative(targetReal, resolved).startsWith('..' + sep) || resolved === targetReal + '..') throw new Error(`External release symlink: ${file} -> ${readlinkSync(file)}`);
      } else if (stat.isDirectory()) audit(file);
    }
  }
  audit(target);
  const runtimeDeps = JSON.parse(readFileSync(join(target, 'packages/api/package.json'), 'utf8')).dependencies;
  for (const dependency of Object.keys(runtimeDeps)) realpathSync(join(target, 'packages/api/node_modules', dependency));
  const releases = join(root, 'releases'); mkdirSync(releases, { recursive: true });
  const archive = resolve(releases, `${name}.tar.gz`);
  run('tar', ['-czf', archive, '-C', staging, name]);
  writeFileSync(`${archive}.sha256`, `${createHash('sha256').update(readFileSync(archive)).digest('hex')}  ${name}.tar.gz\n`);
  console.log(`Portable archive: ${archive}`);
} finally { rmSync(staging, { recursive: true, force: true }); }
