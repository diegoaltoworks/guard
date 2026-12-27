/** Installs the package as a user would, and imports everything it offers. Run: npm run check:package */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { name, exports } = JSON.parse(readFileSync('package.json', 'utf8'));
const dir = mkdtempSync(join(tmpdir(), 'guard-package-'));
const run = (command, args, cwd) =>
  execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
try {
  const [{ filename, files }] = Object.values(
    JSON.parse(run('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', dir])),
  );
  const odd = files
    .map((f) => f.path)
    .filter((f) => !/^(dist\/|(README|CHANGELOG)\.md$|LICENSE$|package\.json$)/.test(f));
  if (odd.length) throw new Error(`These should not be in the package: ${odd.join(', ')}`);

  writeFileSync(join(dir, 'package.json'), '{ "type": "module", "private": true }');
  run('npm', ['install', '--no-audit', '--no-fund', '--silent', join(dir, filename)], dir);
  const all = Object.keys(exports).map((path) => name + path.slice(1));
  writeFileSync(join(dir, 'all.js'), all.map((path) => `await import('${path}');`).join('\n'));
  run('node', ['all.js'], dir);
  console.log(`package ok: ${all.length} imports, ${files.length} files`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
