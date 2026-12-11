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

const VSCODE = 'includes/vs-code/src/extension.ts';
const OBSIDIAN = 'includes/obsidian/src/main.ts';
const SHARED = 'includes/vs-code/src/parser/index.ts';
const DOCS = 'docs/rfc/github-release-automation.md';

function publishedRelease(host, sha, version) {
  return {
    tag: `${host}-v${version}`,
    sha,
    draft: false,
    assets: [assetName(host, version)],
  };
}

function assetName(host, version) {
  return host === 'vscode' ? `http-md-vscode-${version}.vsix` : `http-md-obsidian-${version}.zip`;
}

function commit(sha, subject, paths = [VSCODE]) {
  return { sha, subject, paths };
}

test('the first release of one host is 0.1.0 with no tags and no releases', () => {
  const plan = computePlan({
    host: 'vscode',
    commits: [commit(SHA.one, 'initial release [major]')],
    tags: [],
    releases: [],
  });
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.entries.length, 1);
  assert.equal(plan.entries[0].version, '0.1.0');
  assert.equal(plan.entries[0].action, 'create');
});

test('the two hosts number their releases apart', () => {
  const plan = computePlan({
    host: 'vscode',
    commits: [commit(SHA.one, 'a VS Code fix', [VSCODE])],
    tags: [
      { name: 'vscode-v0.2.0', sha: SHA.base },
      { name: 'obsidian-v1.4.0', sha: SHA.base },
    ],
    releases: [],
  });
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.entries[0].version, '0.2.1', 'the other host version never raises this one');
});

test('one batch bumps patch, minor and major in commit order', () => {
  const plan = computePlan({
    host: 'vscode',
    commits: [
      commit(SHA.one, 'fix a typo'),
      commit(SHA.two, 'fix another typo'),
      commit(SHA.three, 'new surface [minor]'),
      commit(SHA.four, 'breaking change [major]'),
    ],
    tags: [{ name: 'vscode-v0.1.0', sha: SHA.base }],
    releases: [publishedRelease('vscode', SHA.base, '0.1.0')],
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

test('a commit that changes nothing of the host is ignored and consumes no version', () => {
  const plan = computePlan({
    host: 'vscode',
    commits: [
      commit(SHA.one, 'docs only', [DOCS]),
      commit(SHA.two, 'obsidian only', [OBSIDIAN]),
      commit(SHA.three, 'vscode fix', [VSCODE]),
    ],
    tags: [{ name: 'vscode-v0.1.0', sha: SHA.base }],
    releases: [publishedRelease('vscode', SHA.base, '0.1.0')],
  });
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(
    plan.ignored.map((entry) => entry.sha),
    [SHA.one, SHA.two],
  );
  assert.deepEqual(
    plan.entries.map((entry) => [entry.sha, entry.version]),
    [[SHA.three, '0.1.1']],
  );
});

test('a shared-core change releases both hosts', () => {
  for (const host of ['vscode', 'obsidian']) {
    const plan = computePlan({
      host,
      commits: [commit(SHA.one, 'parser fix', [SHARED])],
      tags: [],
      releases: [],
    });
    assert.equal(plan.entries.length, 1, `${host} gets a release`);
    assert.equal(plan.entries[0].action, 'create');
  }
});

test('a manual run plans a commit that changes nothing of the host', () => {
  const plan = computePlan({
    host: 'obsidian',
    commits: [commit(SHA.one, 'docs only', [DOCS])],
    tags: [{ name: 'obsidian-v0.1.0', sha: SHA.base }],
    releases: [publishedRelease('obsidian', SHA.base, '0.1.0')],
    includeUnrelated: true,
  });
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(plan.ignored, []);
  assert.equal(plan.entries[0].version, '0.1.1');
});

test('a legacy shared tag is the base of both hosts', () => {
  const plan = computePlan({
    host: 'obsidian',
    commits: [commit(SHA.one, 'plugin fix', [OBSIDIAN])],
    tags: [{ name: 'v0.1.2', sha: SHA.base }],
    releases: [
      { tag: 'v0.1.2', sha: SHA.base, draft: false, assets: ['http-md-obsidian-0.1.2.zip'] },
    ],
  });
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.entries[0].version, '0.1.3');
});

test('a complete published release of the host is skipped, not recreated', () => {
  const plan = computePlan({
    host: 'vscode',
    commits: [commit(SHA.one, 'already out'), commit(SHA.two, 'next fix')],
    tags: [
      { name: 'vscode-v0.1.0', sha: SHA.base },
      { name: 'vscode-v0.1.1', sha: SHA.one },
    ],
    releases: [
      publishedRelease('vscode', SHA.base, '0.1.0'),
      publishedRelease('vscode', SHA.one, '0.1.1'),
    ],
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

test('the other host release on the same commit does not make this host published', () => {
  const plan = computePlan({
    host: 'vscode',
    commits: [commit(SHA.one, 'shared change', [SHARED])],
    tags: [{ name: 'obsidian-v0.1.0', sha: SHA.one }],
    releases: [
      { tag: 'obsidian-v0.1.0', sha: SHA.one, draft: false, assets: [assetName('obsidian', '0.1.0')] },
    ],
  });
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.entries[0].action, 'create');
  assert.equal(plan.entries[0].version, '0.1.0');
});

test('a published release without the host asset stops the queue', () => {
  const plan = computePlan({
    host: 'obsidian',
    commits: [commit(SHA.one, 'partial', [OBSIDIAN])],
    tags: [{ name: 'obsidian-v0.1.0', sha: SHA.base }],
    releases: [
      publishedRelease('obsidian', SHA.base, '0.1.0'),
      { tag: 'obsidian-v0.1.1', sha: SHA.one, draft: false, assets: [] },
    ],
  });
  assert.equal(plan.entries.length, 0);
  assert.match(plan.errors[0], /published without http-md-obsidian-0\.1\.1\.zip/);
  assert.match(plan.errors[0], /never rewritten/);
});

test('an unfinished draft is resumed with its saved version', () => {
  const plan = computePlan({
    host: 'vscode',
    commits: [commit(SHA.one, 'upload failed'), commit(SHA.two, 'after it')],
    tags: [{ name: 'vscode-v0.1.0', sha: SHA.base }],
    releases: [
      publishedRelease('vscode', SHA.base, '0.1.0'),
      { tag: 'vscode-v0.1.1', sha: SHA.one, draft: true, assets: [] },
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
    host: 'vscode',
    commits: [commit(SHA.one, 'stale draft')],
    tags: [{ name: 'vscode-v0.1.1', sha: SHA.base }],
    releases: [
      publishedRelease('vscode', SHA.base, '0.1.1'),
      { tag: 'vscode-v0.1.0', sha: SHA.one, draft: true, assets: [] },
    ],
  });
  assert.equal(plan.entries.length, 0);
  assert.match(plan.errors[0], /is not newer than the published vscode-v0\.1\.1/);
});

test('a computed version already used by another commit is a conflict', () => {
  const plan = computePlan({
    host: 'vscode',
    commits: [commit(SHA.one, 'fix')],
    tags: [{ name: 'vscode-v0.1.0', sha: SHA.base }],
    releases: [
      publishedRelease('vscode', SHA.base, '0.1.0'),
      { tag: 'vscode-v0.1.1', sha: SHA.two, draft: true, assets: [] },
    ],
  });
  assert.equal(plan.entries.length, 0);
  assert.match(plan.errors[0], /vscode-v0\.1\.1 is already used by draft vscode-v0\.1\.1/);
});

test('a commit with both markers is an error and produces no release', () => {
  const plan = computePlan({
    host: 'vscode',
    commits: [commit(SHA.one, 'oops [minor] [major]'), commit(SHA.two, 'next')],
    tags: [{ name: 'vscode-v0.1.0', sha: SHA.base }],
    releases: [publishedRelease('vscode', SHA.base, '0.1.0')],
  });
  assert.equal(plan.entries.length, 1, 'only the valid commit is planned');
  assert.equal(plan.entries[0].version, '0.1.1');
  assert.match(plan.errors[0], /both \[minor\] and \[major\]/);
});

test('non-release tags do not affect versioning', () => {
  const plan = computePlan({
    host: 'vscode',
    commits: [commit(SHA.one, 'fix')],
    tags: [
      { name: 'vscode-v0.1.0', sha: SHA.base },
      { name: 'nightly-2024', sha: SHA.two },
    ],
    releases: [publishedRelease('vscode', SHA.base, '0.1.0')],
  });
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.entries[0].version, '0.1.1');
});
