/**
 * Compiles every TypeScript sample in the docs against the built package, and runs the JavaScript
 * samples of each page. What a sample takes from around it, such as `saveEmail`, is declared in
 * names.d.ts. Run: bun run check:samples
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'docs-samples-build';
const docs = readdirSync('docs', { recursive: true }).map((f) => `docs/${f}`);
const pages = ['README.md', 'SECURITY.md', ...docs].filter((f) => f.endsWith('.md'));

/** A sample can be a part of something. Its first field says what. */
const PARTS = {
  strategies: "{ strategies: Partial<GuardOptions['strategies']> }",
  escalation: 'Partial<OpenStrategy>',
  metadata: 'Partial<Intent>',
  resource: 'Intent',
};
const STRATEGIES = "Partial<GuardOptions['strategies']>";
const TYPES =
  "import type { GuardOptions, Intent, Limit, OpenStrategy } from '@diegoaltoworks/guard';";

function moduleFrom(sample) {
  const imports = [...sample.matchAll(/^import[\s\S]*?;\n/gm)].map((m) => m[0]).join('');
  const code = sample
    .replace(/^import[\s\S]*?;\n/gm, '')
    .replace(/^( *)\/\/ \.\.\.$/gm, '$1...rest,');
  if (code.startsWith('declare module')) return `${code}\nexport {};\n`;
  if (code.startsWith('{')) return `${TYPES}\nexport const part: Limit = ${code.trim()};\n`;
  const [, field] = /^(\w+): /.exec(code) ?? [];
  const body = field ? `const part: ${PARTS[field] ?? STRATEGIES} = {\n${code}\n};` : code;
  return `${TYPES}\n${imports}export async function sample() {\n${body}\n}\n`;
}

function samplesOf(page, language) {
  const text = readFileSync(page, 'utf8');
  return [...text.matchAll(new RegExp(`^\`\`\`${language}\\n([\\s\\S]*?)^\`\`\``, 'gm'))].map(
    ({ 1: code, index }) => ({ code, line: text.slice(0, index).split('\n').length }),
  );
}

/** Pages that are checked together. One that declares types of its own would change all the others. */
const groups = new Map();
let count = 0;
rmSync(OUT, { recursive: true, force: true });
for (const page of pages) {
  const name = page.replace(/\W/g, '-');
  const samples = samplesOf(page, 'ts');
  const group = samples.some(({ code }) => code.startsWith('declare module')) ? name : 'shared';
  const dir = join(OUT, group);
  for (const { code, line } of samples) {
    groups.set(group, dir);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${name}-line-${line}.ts`), moduleFrom(code));
  }
  const script = samplesOf(page, 'js');
  if (script.length) {
    const file = join(OUT, `${name}.mjs`);
    writeFileSync(file, script.map(({ code }) => code).join('\n'));
    run('node', [file]);
  }
  count += samples.length + script.length;
}
for (const dir of groups.values()) {
  const config = { extends: '../../tools/docs-samples/tsconfig.json' };
  const include = ['../../tools/docs-samples/names.d.ts', '*.ts'];
  writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({ ...config, include }));
  run('bun', ['check', '--no-script', '-p', dir]);
}
if (process.exitCode) process.exit();
rmSync(OUT, { recursive: true });
console.log(`samples ok: ${count}`);

function run(command, args) {
  const { status, stdout, stderr } = spawnSync(command, args, { encoding: 'utf8' });
  if (status === 0) return;
  console.error(stdout + stderr);
  process.exitCode = 1;
}
