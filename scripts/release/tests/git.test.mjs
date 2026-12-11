import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { capture } from '../exec.mjs';
import {
  changedPaths,
  checkout,
  commitSubject,
  commitsSince,
  commitsWithPaths,
  fetchTags,
  listTags,
  resolveCommit,
} from '../git.mjs';
import { latestPublishedRelease, pendingCommits, includeUnrelated } from '../run.mjs';
import { ReleaseError } from '../semver.mjs';

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};

async function repository(t, { merge = false } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'http-md-git-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await capture('git', ['init', '--quiet', '--initial-branch=main'], { cwd: root });
  const git = (args) => capture('git', args, { cwd: root, env: GIT_ENV });

  const commit = async (files, message) => {
    for (const [relative, contents] of Object.entries(files)) {
      const file = path.join(root, relative);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, contents);
    }
    await git(['add', '-A']);
    await git(['commit', '--quiet', '-m', message]);
    return (await git(['rev-parse', 'HEAD'])).trim();
  };

  const commits = [];
  commits.push(await commit({ 'docs/readme.md': '# docs\n' }, 'first commit'));
  commits.push(
    await commit({ 'includes/vs-code/src/extension.ts': 'export const x = 1;\n' }, 'second commit [minor]'),
  );
  commits.push(
    await commit({ 'includes/obsidian/src/main.ts': 'export const y = 2;\n' }, 'third commit'),
  );

  if (merge) {
    await git(['checkout', '--quiet', '-b', 'feature']);
    commits.push(
      await commit({ 'includes/vs-code/src/parser/index.ts': 'export const z = 3;\n' }, 'feature work'),
    );
    await git(['checkout', '--quiet', 'main']);
    await git(['merge', '--quiet', '--no-ff', '-m', 'merge feature', 'feature']);
    commits.push((await git(['rev-parse', 'HEAD'])).trim());
  }
  return { root, git, commits };
}

test('lists tags with the commit they point at', async (t) => {
  const { git, root, commits } = await repository(t);
  await git(['tag', 'vscode-v0.1.0', commits[0]]);
  await git(['tag', '-a', 'obsidian-v0.2.0', '-m', 'annotated', commits[1]]);

  const tags = await listTags(root);
  assert.deepEqual(
    tags.map((tag) => tag.name).sort(),
    ['obsidian-v0.2.0', 'vscode-v0.1.0'],
  );
  assert.equal(tags.find((tag) => tag.name === 'vscode-v0.1.0').sha, commits[0]);
  assert.equal(
    tags.find((tag) => tag.name === 'obsidian-v0.2.0').sha,
    commits[1],
    'an annotated tag resolves to its commit',
  );
});

test('reads commits in chronological order and switches between them', async (t) => {
  const { root, commits } = await repository(t);

  const pending = await commitsWithPaths(root, commits[0], 'HEAD');
  assert.deepEqual(
    pending.map((commit) => commit.sha),
    [commits[1], commits[2]],
  );
  assert.equal(pending[0].subject, 'second commit [minor]');
  assert.deepEqual(pending[0].paths, ['includes/vs-code/src/extension.ts']);
  assert.deepEqual(pending[1].paths, ['includes/obsidian/src/main.ts']);
  assert.equal(await commitSubject(root, commits[1]), 'second commit [minor]');
  assert.equal(await resolveCommit(root, 'HEAD'), commits[2]);

  await checkout(root, commits[0]);
  assert.equal((await capture('git', ['rev-parse', 'HEAD'], { cwd: root })).trim(), commits[0]);
  await assert.rejects(() => resolveCommit(root, 'does-not-exist'), ReleaseError);
});

test('reads the paths of a root commit and counts the commits since a release', async (t) => {
  const { root, commits } = await repository(t);

  assert.deepEqual(await changedPaths(root, commits[0]), ['docs/readme.md']);
  assert.deepEqual(await changedPaths(root, commits[2]), ['includes/obsidian/src/main.ts']);
  assert.equal(await commitsSince(root, commits[0]), 2);
  assert.equal(await commitsSince(root, commits[2]), 0);
});

test('a merge commit changes what it brings from its first parent', async (t) => {
  const { root, commits } = await repository(t, { merge: true });

  assert.deepEqual(await changedPaths(root, commits[4]), ['includes/vs-code/src/parser/index.ts']);
});

test('latestPublishedRelease reads one host only and ignores drafts', () => {
  const releases = [
    { tag: 'vscode-v0.1.0', sha: 'a', draft: false },
    { tag: 'vscode-v0.2.0', sha: 'b', draft: true },
    { tag: 'vscode-v0.1.10', sha: 'c', draft: false },
    { tag: 'obsidian-v9.0.0', sha: 'd', draft: false },
    { tag: 'v0.1.2', sha: 'e', draft: false },
    { tag: 'nightly', sha: 'f', draft: false },
  ];
  const latest = latestPublishedRelease(releases, 'vscode');
  assert.equal(latest.release.tag, 'vscode-v0.1.10');
  assert.deepEqual(latest.version, { major: 0, minor: 1, patch: 10 });

  const legacy = latestPublishedRelease(
    [{ tag: 'v0.1.2', sha: 'e', draft: false }],
    'obsidian',
  );
  assert.equal(legacy.release.tag, 'v0.1.2', 'the old unified release covers both hosts');

  assert.equal(latestPublishedRelease([], 'vscode'), null);
});

test('a push without any published release publishes HEAD, not the whole history', async (t) => {
  const { root, commits } = await repository(t);
  const { base, commits: pending, bootstrap } = await pendingCommits({
    mode: 'push',
    host: 'vscode',
    cwd: root,
    releases: [],
  });
  assert.equal(base, null);
  assert.equal(bootstrap, true);
  assert.deepEqual(
    pending.map((commit) => commit.sha),
    [commits[2]],
    'the first push bootstraps one release for HEAD',
  );
  assert.deepEqual(pending[0].paths, ['includes/obsidian/src/main.ts']);
});

test('a host without releases starts after the newest release of the other host', async (t) => {
  const { root, commits } = await repository(t);
  const { base, commits: pending, bootstrap } = await pendingCommits({
    mode: 'push',
    host: 'vscode',
    cwd: root,
    releases: [{ tag: 'obsidian-v0.1.0', sha: commits[0], draft: false }],
  });
  assert.equal(base, null);
  assert.equal(bootstrap, false);
  assert.deepEqual(
    pending.map((commit) => commit.sha),
    [commits[1], commits[2]],
    'the history before that release is not replayed',
  );
});

test('a manual run plans the chosen commit only', async (t) => {
  const { root, commits } = await repository(t);
  const { commits: pending, base, bootstrap } = await pendingCommits({
    mode: 'manual',
    manualSha: commits[1],
    host: 'vscode',
    cwd: root,
    releases: [{ tag: 'vscode-v0.1.0', sha: commits[0], draft: false }],
  });
  assert.equal(base.release.tag, 'vscode-v0.1.0');
  assert.equal(bootstrap, false);
  assert.deepEqual(pending, [
    {
      sha: commits[1],
      subject: 'second commit [minor]',
      paths: ['includes/vs-code/src/extension.ts'],
    },
  ]);
});

test('a push plans every commit after that host release', async (t) => {
  const { root, commits } = await repository(t);
  const { commits: pending } = await pendingCommits({
    mode: 'push',
    host: 'vscode',
    cwd: root,
    releases: [{ tag: 'vscode-v0.1.0', sha: commits[0], draft: false }],
  });
  assert.deepEqual(
    pending.map((commit) => commit.sha),
    [commits[1], commits[2]],
  );
});

test('the repository has no tags to fetch in a fresh clone', async (t) => {
  // fetchTags targets origin; a repository without a remote must fail loudly
  // instead of silently planning against stale tags.
  const { root } = await repository(t);
  await assert.rejects(() => fetchTags(root));
});

test('a manual or bootstrap run releases the commit even without host changes', () => {
  assert.equal(includeUnrelated({ mode: 'push' }, false), false);
  assert.equal(includeUnrelated({ mode: 'push' }, true), true, 'bootstrap releases both hosts');
  assert.equal(includeUnrelated({ mode: 'manual' }, false), true, 'a manual run is explicit');
});
