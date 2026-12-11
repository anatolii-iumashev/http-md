import assert from 'node:assert/strict';
import { test } from 'node:test';

import { computePlan } from '../plan.mjs';

const SHA = {
  base: '0'.repeat(40),
  one: '1'.repeat(40),
  two: '2'.repeat(40),
  three: '3'.repeat(40),
  four: '4'.repeat(40),
};

function publishedRelease(sha, version) {
  return {
    tag: `v${version}`,
    sha,
    draft: false,
    assets: [`http-md-vscode-${version}.vsix`, `http-md-obsidian-${version}.zip`],
  };
}

function commit(sha, subject) {
  return { sha, subject };
}

test('the first release is 0.1.0 with no tags and no releases', () => {
  const plan = computePlan({
    commits: [commit(SHA.one, 'initial release [major]')],
    tags: [],
    releases: [],
  });
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.entries.length, 1);
  assert.equal(plan.entries[0].version, '0.1.0');
  assert.equal(plan.entries[0].action, 'create');
});

test('one batch bumps patch, minor and major in commit order', () => {
  const plan = computePlan({
    commits: [
      commit(SHA.one, 'fix a typo'),
      commit(SHA.two, 'fix another typo'),
      commit(SHA.three, 'new surface [minor]'),
      commit(SHA.four, 'breaking change [major]'),
    ],
    tags: [{ name: 'v0.1.0', sha: SHA.base }],
    releases: [publishedRelease(SHA.base, '0.1.0')],
  });
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(
    plan.entries.map((entry) => [entry.version, entry.action]),
    [
      ['0.1.1', 'create'],
      ['0.1.2', 'create'],
      ['0.2.0', 'create'],
      ['1.0.0', 'create'],
    ],
  );
});

test('a complete published release is skipped, not recreated', () => {
  const plan = computePlan({
    commits: [commit(SHA.one, 'already out'), commit(SHA.two, 'next fix')],
    tags: [
      { name: 'v0.1.0', sha: SHA.base },
      { name: 'v0.1.1', sha: SHA.one },
    ],
    releases: [publishedRelease(SHA.base, '0.1.0'), publishedRelease(SHA.one, '0.1.1')],
  });
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(
    plan.entries.map((entry) => [entry.version, entry.action]),
    [
      ['0.1.1', 'skip'],
      ['0.1.2', 'create'],
    ],
  );
});

test('a published release without both assets stops the queue', () => {
  const plan = computePlan({
    commits: [commit(SHA.one, 'partial')],
    tags: [{ name: 'v0.1.0', sha: SHA.base }],
    releases: [
      publishedRelease(SHA.base, '0.1.0'),
      { tag: 'v0.1.1', sha: SHA.one, draft: false, assets: ['http-md-vscode-0.1.1.vsix'] },
    ],
  });
  assert.equal(plan.entries.length, 0);
  assert.match(plan.errors[0], /published without http-md-obsidian-0\.1\.1\.zip/);
  assert.match(plan.errors[0], /never rewritten/);
});

test('an unfinished draft is resumed with its saved version', () => {
  const plan = computePlan({
    commits: [commit(SHA.one, 'upload failed'), commit(SHA.two, 'after it')],
    tags: [{ name: 'v0.1.0', sha: SHA.base }],
    releases: [
      publishedRelease(SHA.base, '0.1.0'),
      { tag: 'v0.1.1', sha: SHA.one, draft: true, assets: [] },
    ],
  });
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(
    plan.entries.map((entry) => [entry.version, entry.action]),
    [
      ['0.1.1', 'resume'],
      ['0.1.2', 'create'],
    ],
  );
});

test('a draft older than the published release is rejected', () => {
  const plan = computePlan({
    commits: [commit(SHA.one, 'stale draft')],
    tags: [{ name: 'v0.1.1', sha: SHA.base }],
    releases: [
      publishedRelease(SHA.base, '0.1.1'),
      { tag: 'v0.1.0', sha: SHA.one, draft: true, assets: [] },
    ],
  });
  assert.equal(plan.entries.length, 0);
  assert.match(plan.errors[0], /is not newer than the published v0\.1\.1/);
});

test('a computed version already used by another commit is a conflict', () => {
  const plan = computePlan({
    commits: [commit(SHA.one, 'fix')],
    tags: [{ name: 'v0.1.0', sha: SHA.base }],
    releases: [
      publishedRelease(SHA.base, '0.1.0'),
      { tag: 'v0.1.1', sha: SHA.two, draft: true, assets: [] },
    ],
  });
  assert.equal(plan.entries.length, 0);
  assert.match(plan.errors[0], /v0\.1\.1 is already used by draft v0\.1\.1/);
});

test('a commit with both markers is an error and produces no release', () => {
  const plan = computePlan({
    commits: [commit(SHA.one, 'oops [minor] [major]'), commit(SHA.two, 'next')],
    tags: [{ name: 'v0.1.0', sha: SHA.base }],
    releases: [publishedRelease(SHA.base, '0.1.0')],
  });
  assert.equal(plan.entries.length, 1, 'only the valid commit is planned');
  assert.equal(plan.entries[0].version, '0.1.1');
  assert.match(plan.errors[0], /both \[minor\] and \[major\]/);
});

test('non-release tags do not affect versioning', () => {
  const plan = computePlan({
    commits: [commit(SHA.one, 'fix')],
    tags: [
      { name: 'v0.1.0', sha: SHA.base },
      { name: 'nightly-2024', sha: SHA.two },
    ],
    releases: [publishedRelease(SHA.base, '0.1.0')],
  });
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.entries[0].version, '0.1.1');
});
