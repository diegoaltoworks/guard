/**
 * Builds the docs site into _site: one page, its diagrams, its fonts and its icons.
 * Run: bun run site. GitHub Pages runs it for you: see .github/workflows/pages.yml.
 */
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FONTS, layout } from './layout.mjs';
import { FILES, ROOT } from './pages.mjs';
import { render } from './render.mjs';

const OUT = join(ROOT, '_site');
const html = layout(new Map(FILES.map((file) => [file, render(file)])));

// A link to a page that isn't there, or a page nobody listed, should stop the build.
const ids = new Set([...html.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id));
const targets = [...html.matchAll(/href="#([^"]+)"/g)].map(([, target]) => target);
const docs = readdirSync(ROOT + 'docs', { recursive: true })
  .filter((file) => file.endsWith('.md'))
  .map((file) => `docs/${file}`);
const missing = [
  ...targets.filter((target) => !ids.has(target)),
  ...docs.filter((file) => !FILES.includes(file)),
];
if (missing.length) {
  console.error('missing:', missing);
  process.exit(1);
}

rmSync(OUT, { recursive: true, force: true });
for (const folder of ['paths', 'fonts']) mkdirSync(join(OUT, folder), { recursive: true });
writeFileSync(join(OUT, 'index.html'), html);
writeFileSync(join(OUT, '.nojekyll'), '');
cpSync(join(ROOT, 'assets/paths'), join(OUT, 'paths'), { recursive: true });
for (const file of ['icon.svg', 'icon-32.png', 'icon-180.png', 'social.png']) {
  cpSync(join(ROOT, 'assets/brand', file), join(OUT, file));
}
for (const { name, file } of FONTS) {
  cpSync(join(ROOT, `node_modules/@fontsource/${name}/files`, file), join(OUT, 'fonts', file));
}
console.log(`${FILES.length} pages in _site`);
