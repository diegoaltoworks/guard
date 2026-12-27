/**
 * Makes assets/diagrams/svg and assets/diagrams/png: every drawing, light, in one place, for
 * slides and documents. Run `npm run diagrams` first. Needs Chrome: set CHROME if it is not found.
 */
import { execFile } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const chrome = process.env.CHROME ?? 'google-chrome';
const SCALE = 1.6;
const AT_ONCE = 4;
const assets = fileURLToPath(new URL('../assets/', import.meta.url));
const svgs = join(assets, 'diagrams/svg');
const pngs = join(assets, 'diagrams/png');

const drawings = [
  ...readdirSync(join(assets, 'paths')).map((f) => [join(assets, 'paths', f), f]),
  ...readdirSync(join(assets, 'diagrams'))
    .filter((f) => f.endsWith('-light.svg'))
    .map((f) => [join(assets, 'diagrams', f), `overview-${f.replace('-light', '')}`]),
];
for (const dir of [svgs, pngs]) mkdirSync(dir, { recursive: true });
for (const [from, name] of drawings) copyFileSync(from, join(svgs, name));

const queue = drawings.map(([, name]) => name);
const worker = async () => {
  // Chrome allows one running copy for each profile.
  const profile = mkdtempSync(join(tmpdir(), 'guard-diagrams-'));
  for (let name = queue.shift(); name; name = queue.shift()) {
    const file = join(svgs, name);
    const [, width, height] = /viewBox="0 0 (\d+) (\d+)"/.exec(readFileSync(file, 'utf8'));
    await run(chrome, [
      '--headless',
      '--hide-scrollbars',
      `--user-data-dir=${profile}`,
      `--force-device-scale-factor=${SCALE}`,
      `--window-size=${width},${height}`,
      `--screenshot=${join(pngs, name.replace('.svg', '.png'))}`,
      pathToFileURL(file).href,
    ]);
  }
  rmSync(profile, { recursive: true, force: true });
};
await Promise.all(Array.from({ length: AT_ONCE }, worker));
console.log(`${drawings.length} drawings in assets/diagrams/svg and png`);
