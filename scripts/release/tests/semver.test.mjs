import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  FIRST_VERSION,
  ReleaseError,
  assertHost,
  bumpLevel,
  compareVersions,
  formatVersion,
  hostTag,
  isReleaseTag,
  maxVersion,
  nextVersion,
  parseVersion,
  releaseVersionOfAnyTag,
  releaseVersionOfTag,
  tagOfVersion,
  versionOfHostTag,
  versionOfTag,
  versionsEqual,
} from '../semver.mjs';

test('parseVersion accepts strict X.Y.Z and rejects everything else', () => {
  assert.deepEqual(parseVersion('0.1.0'), { major: 0, minor: 1, patch: 0 });
  assert.deepEqual(parseVersion('10.20.30'), { major: 10, minor: 20, patch: 30 });
  for (const invalid of ['', 'v0.1.0', '0.1', '1.2.3.4', '01.2.3', '1.2.3-alpha', '1.2.3+build', '1.2.-3', 'abc']) {
    assert.throws(() => parseVersion(invalid), ReleaseError, `"${invalid}" must be rejected`);
  }
  assert.throws(() => parseVersion(undefined), ReleaseError);
});

test('formatVersion round-trips and tag helpers agree', () => {
  assert.equal(formatVersion(parseVersion('0.12.3')), '0.12.3');
  assert.equal(tagOfVersion(parseVersion('0.12.3')), 'v0.12.3');
  assert.deepEqual(versionOfTag('v1.2.3'), { major: 1, minor: 2, patch: 3 });
  assert.equal(versionOfTag('nightly'), null);
  assert.equal(versionOfTag('1.2.3'), null);
  assert.equal(isReleaseTag('v1.2.3'), true);
  assert.equal(isReleaseTag('release-1'), false);
});

test('each host gets its own tag namespace', () => {
  assert.equal(hostTag('vscode', '1.2.3'), 'vscode-v1.2.3');
  assert.equal(hostTag('obsidian', parseVersion('0.1.0')), 'obsidian-v0.1.0');
  assert.deepEqual(versionOfHostTag('vscode', 'vscode-v1.2.3'), { major: 1, minor: 2, patch: 3 });
  assert.equal(versionOfHostTag('vscode', 'obsidian-v1.2.3'), null);
  assert.equal(versionOfHostTag('obsidian', 'v1.2.3'), null, 'a shared tag is not a host tag');
  assert.equal(versionOfHostTag('vscode', 'vscode-v1.2'), null);
  assert.equal(versionOfHostTag('vscode', 'vscode-1.2.3'), null);
  assert.throws(() => hostTag('firefox', '1.2.3'), ReleaseError);
});

test('a host reads its own tags and the legacy shared ones', () => {
  assert.deepEqual(releaseVersionOfTag('vscode', 'vscode-v1.2.3'), { major: 1, minor: 2, patch: 3 });
  assert.deepEqual(releaseVersionOfTag('obsidian', 'vscode-v1.2.3'), null);
  assert.deepEqual(
    releaseVersionOfTag('obsidian', 'v0.1.2'),
    { major: 0, minor: 1, patch: 2 },
    'a release of the old unified train covers both hosts',
  );
  assert.equal(releaseVersionOfTag('vscode', 'nightly'), null);
  assert.deepEqual(releaseVersionOfAnyTag('obsidian-v0.2.0'), { major: 0, minor: 2, patch: 0 });
  assert.deepEqual(releaseVersionOfAnyTag('v0.1.2'), { major: 0, minor: 1, patch: 2 });
  assert.equal(releaseVersionOfAnyTag('nightly'), null);
  assert.equal(assertHost('vscode'), 'vscode');
  assert.throws(() => assertHost('firefox'), ReleaseError);
});

test('compareVersions and maxVersion order numerically', () => {
  const oneTen = parseVersion('0.1.10');
  const oneTwo = parseVersion('0.1.2');
  assert.ok(compareVersions(oneTen, oneTwo) > 0, '0.1.10 is newer than 0.1.2');
  assert.equal(compareVersions(oneTwo, oneTwo), 0);
  assert.ok(versionsEqual(oneTwo, parseVersion('0.1.2')));
  assert.equal(maxVersion([null, oneTwo, oneTen]), oneTen);
  assert.equal(maxVersion([]), null);
});

test('bumpLevel reads the commit markers', () => {
  assert.equal(bumpLevel('plain fix'), 'patch');
  assert.equal(bumpLevel('feat: something [minor]'), 'minor');
  assert.equal(bumpLevel('[MINOR] uppercase'), 'minor');
  assert.equal(bumpLevel('breaking [major]'), 'major');
  assert.throws(() => bumpLevel('both [minor] and [major]'), ReleaseError);
});

test('nextVersion bumps the requested component', () => {
  assert.deepEqual(nextVersion(parseVersion('0.1.0'), 'fix'), { major: 0, minor: 1, patch: 1 });
  assert.deepEqual(nextVersion(parseVersion('0.1.9'), 'feature [minor]'), { major: 0, minor: 2, patch: 0 });
  assert.deepEqual(nextVersion(parseVersion('0.9.9'), 'breaking [major]'), { major: 1, minor: 0, patch: 0 });
});

test('the first version is always 0.1.0, whatever the marker', () => {
  assert.equal(FIRST_VERSION, '0.1.0');
  for (const subject of ['plain', 'feature [minor]', 'breaking [major]']) {
    assert.equal(formatVersion(nextVersion(null, subject)), '0.1.0');
  }
});
