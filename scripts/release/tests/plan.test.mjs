import assert from 'node:assert/strict';
import { test } from 'node:test';

import { planRelease } from '../plan.mjs';

const SHA = {
  base: '0'.repeat(40),
  one: '1'.repeat(40),
  two: '2'.repeat(40),
};

const VERSION = '0.1.1';

function publishedRelease(host, sha, version) {
  return {
    tag: `${host}-v${version}`,
    sha,
    draft: false,
    // The GitHub client normalizes assets to objects; a plain name is accepted
    // too, so an older fixture cannot hide a broken comparison.
    assets: [{ id: 1, name: assetName(host, version), size: 10 }],
  };
}

function assetName(host, version) {
  return host === 'vscode' ? `http-md-vscode-${version}.vsix` : `http-md-obsidian-${version}.zip`;
}

function commit(sha, subject = 'a fix') {
  return { sha, subject };
}

test('the first release of a host is 0.1.0 with no tags and no releases', () => {
  const plan = planRelease({
    host: 'vscode',
    commit: commit(SHA.one, 'initial release [major]'),
    tags: [],
    releases: [],
  });
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.entry.version, '0.1.0');
  assert.equal(plan.entry.action, 'create');
  assert.equal(plan.previousTag, null);
});

test('a plain commit bumps the patch of its host', () => {
  const plan = planRelease({
    host: 'vscode',
    commit: commit(SHA.one),
    tags: [{ name: 'vscode-v0.1.3', sha: SHA.base }],
    releases: [publishedRelease('vscode', SHA.base, '0.1.3')],
  });
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.entry.version, '0.1.4');
  assert.equal(plan.previousTag, 'vscode-v0.1.3');
});

test('markers raise the minor and the major', () => {
  for (const [subject, expected] of [
    ['feature [minor]', '0.2.0'],
    ['breaking [major]', '1.0.0'],
    ['[MINOR] uppercase', '0.2.0'],
  ]) {
    const plan = planRelease({
      host: 'obsidian',
      commit: commit(SHA.one, subject),
      tags: [{ name: 'obsidian-v0.1.9', sha: SHA.base }],
      releases: [],
    });
    assert.deepEqual(plan.errors, [], subject);
    assert.equal(plan.entry.version, expected, subject);
  }
});

test('a commit with both markers is an error and produces no release', () => {
  const plan = planRelease({
    host: 'vscode',
    commit: commit(SHA.one, 'oops [minor] [major]'),
    tags: [{ name: 'vscode-v0.1.0', sha: SHA.base }],
    releases: [],
  });
  assert.equal(plan.entry, null);
  assert.match(plan.errors[0], /both \[minor\] and \[major\]/);
});

test('the two hosts number their releases apart', () => {
  const plan = planRelease({
    host: 'vscode',
    commit: commit(SHA.one),
    tags: [
      { name: 'vscode-v0.2.0', sha: SHA.base },
      { name: 'obsidian-v1.4.0', sha: SHA.base },
    ],
    releases: [],
  });
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.entry.version, '0.2.1', 'the other host version never raises this one');
});

test('a legacy shared tag is the base of both hosts', () => {
  for (const host of ['vscode', 'obsidian']) {
    const plan = planRelease({
      host,
      commit: commit(SHA.one),
      tags: [{ name: 'v0.1.2', sha: SHA.base }],
      releases: [{ tag: 'v0.1.2', sha: SHA.base, draft: false, assets: [] }],
    });
    assert.deepEqual(plan.errors, [], host);
    assert.equal(plan.entry.version, '0.1.3', host);
    assert.equal(plan.previousTag, 'v0.1.2', host);
  }
});

test('a complete published release of the host is skipped, not recreated', () => {
  const plan = planRelease({
    host: 'vscode',
    commit: commit(SHA.one),
    tags: [{ name: 'vscode-v0.1.1', sha: SHA.one }],
    releases: [publishedRelease('vscode', SHA.one, '0.1.1')],
  });
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.entry.action, 'skip');
  assert.equal(plan.entry.version, '0.1.1');
});

test('a published release is recognised by its asset names', () => {
  const plan = planRelease({
    host: 'vscode',
    commit: commit(SHA.one),
    tags: [{ name: 'vscode-v0.1.1', sha: SHA.one }],
    releases: [
      {
        tag: 'vscode-v0.1.1',
        sha: SHA.one,
        draft: false,
        assets: ['http-md-vscode-0.1.1.vsix'],
      },
    ],
  });
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.entry.action, 'skip');
});

test('the other host release on the same commit does not make this host published', () => {
  const plan = planRelease({
    host: 'vscode',
    commit: commit(SHA.one),
    tags: [{ name: 'obsidian-v0.1.0', sha: SHA.one }],
    releases: [publishedRelease('obsidian', SHA.one, '0.1.0')],
  });
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.entry.action, 'create');
  assert.equal(plan.entry.version, '0.1.0');
});

test('a published release without the host asset stops the release', () => {
  const plan = planRelease({
    host: 'obsidian',
    commit: commit(SHA.one),
    tags: [{ name: 'obsidian-v0.1.1', sha: SHA.one }],
    releases: [{ tag: 'obsidian-v0.1.1', sha: SHA.one, draft: false, assets: [] }],
  });
  assert.equal(plan.entry, null);
  assert.match(plan.errors[0], /published without http-md-obsidian-0\.1\.1\.zip/);
  assert.match(plan.errors[0], /never rewritten/);
});

test('an unfinished draft is resumed with its saved version', () => {
  const plan = planRelease({
    host: 'vscode',
    commit: commit(SHA.one),
    tags: [{ name: 'vscode-v0.1.0', sha: SHA.base }],
    releases: [
      publishedRelease('vscode', SHA.base, '0.1.0'),
      { tag: 'vscode-v0.1.1', sha: SHA.one, draft: true, assets: [] },
    ],
  });
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.entry.action, 'resume');
  assert.equal(plan.entry.version, '0.1.1');
});

test('a draft older than the published release is rejected', () => {
  const plan = planRelease({
    host: 'vscode',
    commit: commit(SHA.one),
    tags: [{ name: 'vscode-v0.1.1', sha: SHA.base }],
    releases: [
      publishedRelease('vscode', SHA.base, '0.1.1'),
      { tag: 'vscode-v0.1.0', sha: SHA.one, draft: true, assets: [] },
    ],
  });
  assert.equal(plan.entry, null);
  assert.match(plan.errors[0], /is not newer than the published vscode-v0\.1\.1/);
});

test('a computed version already used by another commit is a conflict', () => {
  const plan = planRelease({
    host: 'vscode',
    commit: commit(SHA.one),
    tags: [{ name: 'vscode-v0.1.0', sha: SHA.base }],
    releases: [
      publishedRelease('vscode', SHA.base, '0.1.0'),
      { tag: `vscode-v${VERSION}`, sha: SHA.two, draft: true, assets: [] },
    ],
  });
  assert.equal(plan.entry, null);
  assert.match(plan.errors[0], /vscode-v0\.1\.1 is already used by draft vscode-v0\.1\.1/);
});

test('non-release tags do not affect versioning', () => {
  const plan = planRelease({
    host: 'vscode',
    commit: commit(SHA.one),
    tags: [
      { name: 'vscode-v0.1.0', sha: SHA.base },
      { name: 'nightly-2024', sha: SHA.two },
    ],
    releases: [publishedRelease('vscode', SHA.base, '0.1.0')],
  });
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.entry.version, '0.1.1');
});

test('an unknown host is rejected', () => {
  assert.throws(
    () => planRelease({ host: 'firefox', commit: commit(SHA.one), tags: [], releases: [] }),
    /Unknown host/,
  );
});
