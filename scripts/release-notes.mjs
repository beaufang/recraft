import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';

const { version } = JSON.parse(readFileSync('manifest.json', 'utf8'));
const [, , tag = version, previous] = process.argv;
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
assert.match(version, semver);
assert.equal(tag, version, 'Tag must match manifest.json');
if (previous) {
  assert.match(previous, semver);
  const before = previous.split('.').map(Number);
  const change = version.split('.').map((part, i) => Number(part) - before[i]).find(delta => delta !== 0);
  assert(change > 0, 'Version must be newer than the latest stable release');
}

const sections = readFileSync('CHANGELOG.md', 'utf8').split(/^## /m);
const entries = sections.filter(section => section.startsWith(`[${version}](https://github.com/beaufang/recraft/releases/tag/${version})`));
assert.equal(entries.length, 1, 'Expected exactly one matching version section in CHANGELOG.md');
const notes = entries[0].split('\n').slice(1).join('\n').trim();
assert(notes, 'Release notes cannot be empty');
console.log(notes.replaceAll('](README.md', `](https://github.com/beaufang/recraft/blob/${version}/README.md`));
