/** Keeps the docs honest. Run: npm run check:docs */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';

const skip = new Set([
  'node_modules',
  'dist',
  '.test-build',
  '.stress-build',
  '.examples-build',
  '.git',
  '_site',
]);
const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    skip.has(e.name)
      ? []
      : e.isDirectory()
        ? walk(join(dir, e.name))
        : e.name.endsWith('.md')
          ? [normalize(join(dir, e.name))]
          : [],
  );
const files = walk('.');
const problems = [];
const GLOSSARY = normalize('docs/reference/glossary.md');
const say = (file, what) => problems.push(`${file}: ${what}`);
const withoutCode = (s) => s.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, 'X');
const slugs = (file) =>
  new Set(
    [
      ...readFileSync(file, 'utf8')
        .replace(/```[\s\S]*?```/g, '')
        .matchAll(/^#+ (.+)$/gm),
    ].map((m) =>
      m[1]
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s_-]/gu, '')
        .replace(/\s/g, '-'),
    ),
  );

const avoided = [...readFileSync(GLOSSARY, 'utf8').matchAll(/^_Avoid_: (.+)$/gm)].flatMap((m) =>
  m[1].split(', '),
);

for (const file of files) {
  const text = readFileSync(file, 'utf8');
  const prose = withoutCode(text);
  for (const m of text
    .replace(/```[\s\S]*?```/g, '')
    .matchAll(/(?:\]\(|href="|src="|srcset=")([^)"\s]+)/g)) {
    if (/^(https?:|mailto:)/.test(m[1])) continue;
    const [path, anchor] = m[1].split('#');
    if (file === 'README.md' && path && anchor)
      say(file, `link to a whole page, because GitHub's apps drop the #: ${m[1]}`);
    const target = path ? join(dirname(file), path) : file;
    if (!existsSync(target)) say(file, `dead link ${m[1]}`);
    else if (anchor && !slugs(target).has(anchor)) say(file, `dead anchor ${m[1]}`);
  }
  // GitHub's apps can't load the images inside one.
  if (/<picture/.test(prose)) say(file, 'use a plain image, not <picture>');
  const odd = prose.match(/[\u2013\u2014\u2018\u2019\u201c\u201d\u2026]/);
  if (odd) say(file, `use plain punctuation, not ${odd[0]}`);
  if (file !== GLOSSARY) {
    for (const word of avoided)
      if (new RegExp(`\\b${word}\\b`, 'i').test(prose))
        say(file, `avoided word "${word}", see ${GLOSSARY}`);
  }
  if (!file.endsWith('README.md')) continue;
  const blocks = prose
    .replace(/<[^>]+>/g, '')
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter((b) => b && !/^(#|\||>|\[?!\[)/.test(b));
  const count = (s) =>
    s
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .split(/\s+/)
      .filter((x) => /\w/.test(x)).length;
  const sentences = (b) => b.split(/(?<=[.!?:])\s+|\n(?=[-\d])/).filter(Boolean);
  if (blocks[0] && sentences(blocks[0]).length > 2)
    say(file, 'the first paragraph must be one or two sentences');
  for (const b of blocks)
    for (const s of sentences(b))
      if (count(s) > 25) say(file, `over 25 words: "${s.slice(0, 60)}..."`);
  const stale = blocks.join('\n').match(/\b(currently|recently|at the moment|as of)\b/i);
  if (stale) say(file, `"${stale[0]}" will go stale`);
}
const everything = files.map((f) => readFileSync(f, 'utf8')).join('\n');
for (const f of readdirSync('assets/diagrams/png').filter((x) => x.startsWith('overview-'))) {
  if (!everything.includes(`diagrams/png/${f}`))
    say(`assets/diagrams/png/${f}`, 'no page shows this drawing');
}
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`docs ok: ${files.length} files`);
