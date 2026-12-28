import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const assets = ['main.js', 'manifest.json', 'styles.css'];
const execute = (command, ...args) => execFileSync(command, args, {
  encoding: 'utf8', windowsHide: true, timeout: 120000,
}).trim();
const digest = data => 'sha256:' + createHash('sha256').update(data).digest('hex');

export function manifestVersion(data) {
  const { id, version } = JSON.parse(data);
  assert.equal(id, 'recraft');
  assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  return version;
}

export function releaseMode(version, { GITHUB_EVENT_NAME: event, GITHUB_REF: ref, PRERELEASE: pre }) {
  if (event === 'push' && ref === 'refs/tags/' + version) return 'stable';
  if (event === 'workflow_dispatch' && ref === 'refs/heads/beta') {
    if (pre === 'true') return 'beta';
    if (pre === 'false') return 'promote';
  }
  throw Error('Push the exact manifest tag or dispatch on beta with an explicit prerelease value.');
}

export function verifyRelease(release, tag, prerelease, files) {
  assert.equal(release.tag_name, tag, 'Release tag mismatch');
  assert.equal(release.draft, false, 'Release is still a draft');
  assert.equal(release.prerelease, prerelease, 'Unexpected release channel');
  for (const name of assets) {
    const asset = release.assets.find(item => item.name === name);
    assert(asset?.state === 'uploaded' && asset.size > 0, 'Missing or empty attachment: ' + name);
    if (Object.hasOwn(files, name)) {
      assert.equal(asset.digest, digest(files[name]), 'Release attachment mismatch: ' + name);
    }
  }
}

function lookup(repo, tag) {
  return JSON.parse(execute('gh', 'api', `repos/${repo}/releases/tags/${tag}`));
}

function checkStable(repo, manifest) {
  const tag = manifestVersion(manifest);
  verifyRelease(lookup(repo, tag), tag, false, { 'manifest.json': manifest });
}

function assertUnused(repo, tag) {
  // The list endpoint also includes unpublished drafts for maintainers.
  const found = execute('gh', 'api', '--paginate', `repos/${repo}/releases?per_page=100`,
    '--jq', `.[] | select(.tag_name == "${tag}") | .id`);
  assert(!found, `Release ${tag} already exists. Promote the original beta or increment the version.`);
}

export function publish({ mode, tag, sha, repo, notes, files }, run = execute) {
  const api = (...args) => run('gh', 'api', ...args);
  const ref = 'refs/tags/' + tag;
  const readRelease = () => JSON.parse(api(`repos/${repo}/releases/tags/${tag}`));
  const latest = () => api(`repos/${repo}/releases/latest`, '--jq', '.tag_name');
  const previous = latest();
  assert(previous, 'Missing latest stable release');
  run(process.execPath, 'scripts/release-notes.mjs', tag, previous);
  if (mode === 'promote') {
    assert.equal(run('git', 'rev-parse', ref + '^{commit}'), sha, 'Beta must match the tagged commit');
    verifyRelease(readRelease(), tag, true, files);
    run('gh', 'release', 'edit', tag, '--prerelease=false', '--latest');
  } else {
    assert(mode === 'beta' || mode === 'stable');
    if (mode === 'beta') {
      // Creating a new ref fails if this version already has a tag.
      api('--method', 'POST', `repos/${repo}/git/refs`, '-f', 'ref=' + ref, '-f', 'sha=' + sha);
    } else {
      assert.equal(run('git', 'rev-parse', ref + '^{commit}'), sha, 'Tag does not match the candidate');
    }
    run('gh', 'release', 'create', tag, '--verify-tag', '--target', sha,
      '--title', tag, '--notes-file', notes, ...assets,
      ...(mode === 'beta' ? ['--prerelease', '--latest=false'] : ['--latest']));
  }
  verifyRelease(readRelease(), tag, mode === 'beta', files);
  assert.equal(latest(), mode === 'beta' ? previous : tag, 'Unexpected Latest release');
}

function checkPush(repo, input) {
  for (const line of input.trim().split(/\r?\n/)) {
    const [, sha, ref, old] = line.split(/\s+/);
    if (!ref || /^0+$/.test(sha)) continue;
    if (ref === 'refs/heads/main') {
      const manifest = execute('git', 'rev-parse', sha + ':manifest.json');
      if (!/^0+$/.test(old) && manifest === execute('git', 'rev-parse', old + ':manifest.json')) continue;
      checkStable(repo, execFileSync('git', ['show', sha + ':manifest.json'], { windowsHide: true }));
    } else if (/^refs\/tags\/\d+\.\d+\.\d+$/.test(ref)) {
      assert(/^0+$/.test(old), 'Published version tags must not be moved');
      const tag = manifestVersion(execute('git', 'show', sha + '^{commit}:manifest.json'));
      assert.equal(ref, 'refs/tags/' + tag, 'Tag must match the candidate manifest');
      assertUnused(repo, tag);
    }
  }
}

function main() {
  const command = process.argv[2];
  const repo = process.env.GITHUB_REPOSITORY;
  if (command === 'push') {
    if (/github\.com[:/]beaufang\/recraft(?:\.git)?\/?$/i.test(process.argv[3])) {
      checkPush('beaufang/recraft', readFileSync(0, 'utf8'));
    }
    return;
  }
  const manifest = readFileSync('manifest.json');
  if (command === 'stable') return checkStable(repo, manifest);
  const tag = manifestVersion(manifest);
  const mode = releaseMode(tag, process.env);
  if (command === 'mode') {
    if (mode !== 'promote') assertUnused(repo, tag);
    console.log(mode);
    return;
  }
  assert.equal(command, 'publish');
  publish({ mode, tag, sha: process.env.GITHUB_SHA, repo, notes: join(process.env.RUNNER_TEMP, 'notes.md'),
    files: Object.fromEntries(assets.map(name => [name, readFileSync(name)])) });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
