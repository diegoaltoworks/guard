/** Prints the changelog for a tag, or stops the release if the tag, package.json and the changelog disagree. */
import { readFileSync } from 'node:fs';

const tag = process.argv[2] ?? '';
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const fail = (why) => {
  console.error(why);
  process.exit(1);
};

if (tag !== `v${version}`) fail(`The tag is "${tag}", but package.json says ${version}`);
const section = readFileSync('CHANGELOG.md', 'utf8')
  .split(/^(?=## )/m)
  .find((s) => s.split('\n')[0].trim() === `## ${version}`);
const notes = section?.split('\n').slice(1).join('\n').trim();
if (!notes) fail(`CHANGELOG.md has nothing under "## ${version}"`);
console.log(notes);
