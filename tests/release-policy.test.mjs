import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { manifestVersion, publish, releaseMode, verifyRelease } from '../scripts/release-policy.mjs';

const tag = '1.2.3';
const sha = 'a'.repeat(40);
const files = {
  'main.js': 'code',
  'manifest.json': JSON.stringify({ id: 'recraft', version: tag }),
  'styles.css': 'css',
};
function release(prerelease) {
  return {
    tag_name: tag, draft: false, prerelease,
    assets: Object.entries(files).map(([name, content]) => ({
      name, state: 'uploaded', size: content.length,
      digest: 'sha256:' + createHash('sha256').update(content).digest('hex'),
    })),
  };
}

it('accepts only a matching stable tag or an explicit beta dispatch', () => {
  const mode = (event, ref, pre) => releaseMode(tag, {
    GITHUB_EVENT_NAME: event, GITHUB_REF: ref, PRERELEASE: pre,
  });
  expect(manifestVersion(files['manifest.json'])).toBe(tag);
  expect(() => manifestVersion('{"id":"recraft","version":"v1.2.3"}')).toThrow();
  expect(mode('push', 'refs/tags/' + tag)).toBe('stable');
  expect(mode('workflow_dispatch', 'refs/heads/beta', 'true')).toBe('beta');
  expect(mode('workflow_dispatch', 'refs/heads/beta', 'false')).toBe('promote');
  expect(() => mode('push', 'refs/tags/1.2.4')).toThrow();
  expect(() => mode('workflow_dispatch', 'refs/heads/main', 'true')).toThrow();
  expect(() => mode('workflow_dispatch', 'refs/heads/beta')).toThrow();
  expect(() => mode('push', 'refs/heads/beta')).toThrow();
});

it('guards main against an unpublished version, incomplete assets and an edited manifest', () => {
  const check = data => verifyRelease(data, tag, false, { 'manifest.json': files['manifest.json'] });
  const stable = release(false);
  check(stable);
  expect(() => check(release(true))).toThrow();
  expect(() => check({ ...stable, draft: true })).toThrow();
  expect(() => check({ ...stable, tag_name: '1.2.2' })).toThrow();
  expect(() => check({ ...stable, assets: stable.assets.slice(1) })).toThrow();
  for (const patch of [{ size: 0 }, { state: 'new' }, { digest: 'sha256:other' }]) {
    const changed = release(false);
    Object.assign(changed.assets[1], patch);
    expect(() => check(changed)).toThrow();
  }
});

// Simulate the remote state, with no GitHub token or writes to the repository.
function simulate(mode, current = release(true), commit = sha) {
  const writes = [];
  let latest = '1.2.2';
  let tagged = mode !== 'beta';
  function run(command, ...args) {
    if (command === process.execPath) return '';
    if (command === 'git' && args[0] === 'rev-parse') return commit;
    if (command !== 'gh') throw Error(command);
    if (args[0] === 'api' && args[1].endsWith('/latest')) return latest;
    if (args[0] === 'api' && args[1].endsWith('/tags/' + tag)) return JSON.stringify(current);
    writes.push(args);
    if (args.includes('POST')) {
      expect(args).toContain('ref=refs/tags/' + tag);
      expect(args).toContain('sha=' + sha);
      tagged = true;
    } else if (args[0] === 'release' && args[1] === 'create') {
      expect(tagged).toBe(true);
      expect(args).toEqual(expect.arrayContaining(['--verify-tag', ...Object.keys(files)]));
      current = release(args.includes('--prerelease'));
    } else if (args[0] === 'release' && args[1] === 'edit') {
      current.prerelease = false;
    } else throw Error('Unexpected operation: ' + args.join(' '));
    if (args.includes('--latest')) latest = tag;
  }
  return { writes, start: () => publish({ mode, tag, sha, repo: 'test/recraft', notes: 'notes.md', files }, run) };
}

it('publishes a stable tag directly and keeps a newly tagged BRAT release off Latest', () => {
  const stable = simulate('stable');
  stable.start();
  expect(stable.writes).toHaveLength(1);
  expect(stable.writes[0]).toContain('--latest');
  const beta = simulate('beta');
  beta.start();
  expect(beta.writes).toHaveLength(2);
  expect(beta.writes[1]).toEqual(expect.arrayContaining(['--prerelease', '--latest=false']));
});

it('promotes in place only after checking the tag and every attachment', () => {
  const valid = simulate('promote');
  valid.start();
  expect(valid.writes).toEqual([['release', 'edit', tag, '--prerelease=false', '--latest']]);
  for (const invalid of [simulate('promote', release(false)), simulate('promote', release(true), 'moved')]) {
    expect(invalid.start).toThrow();
    expect(invalid.writes).toEqual([]);
  }
  for (const name of Object.keys(files)) {
    const changed = release(true);
    changed.assets.find(asset => asset.name === name).digest = 'sha256:other';
    const mismatch = simulate('promote', changed);
    expect(mismatch.start).toThrow(/attachment mismatch/);
    expect(mismatch.writes).toEqual([]);
  }
});

it('rejects reusing the latest stable version before publishing', () => {
  const { version } = JSON.parse(readFileSync('manifest.json', 'utf8'));
  expect(() => execFileSync(process.execPath, ['scripts/release-notes.mjs', version, version],
    { stdio: 'pipe' })).toThrow(/newer than/);
});
