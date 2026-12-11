import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { capture } from '../exec.mjs';
import {
  checkout,
  commitSubject,
  commitsBetween,
  fetchTags,
  listTags,
  resolveCommit,
} from '../git.mjs';
import { latestPublishedRelease, pendingCommits } from '../run.mjs';
import { ReleaseError } from '../semver.mjs';

async function repository(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'http-md-git-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = (args) =>
    capture('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', ...args], {
      cwd: root,
    });
  await git(['init', '--quiet', '--initial-branch=main']);
  const commits = [];
  for (const subject of ['first commit', 'second commit [minor]', 'third commit']) {
    await capture('git', ['commit', '--quiet', '--allow-empty', '-m', subject], {
      cwd: root,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'test',
        GIT_AUTHOR_EMAIL: 'test@example.com',
        GIT_COMMITTER_NAME: 'test',
        GIT_COMMITTER_EMAIL: 'test@example.com',
      },
    });
    commits.push((await capture('git', ['rev-parse', 'HEAD'], { cwd: root })).trim());
  }
  return { root, git, commits };
}

test('lists tags with the commit they point at', async (t) => {
  const { git, root, commits } = await repository(t);
  await git(['tag', 'v0.1.0', commits[0]]);
  await git(['tag', '-a', 'v0.2.0', '-m', 'annotated', commits[1]]);

  const tags = await listTags(root);
  assert.deepEqual(
    tags.map((tag) => tag.name).sort(),
    ['v0.1.0', 'v0.2.0'],
  );
  assert.equal(tags.find((tag) => tag.name === 'v0.1.0').sha, commits[0]);
  assert.equal(
    tags.find((tag) => tag.name === 'v0.2.0').sha,
    commits[1],
    'an annotated tag resolves to its commit',
  );
});

test('reads commits in chronological order and switches between them', async (t) => {
  const { root, commits } = await repository(t);

  const pending = await commitsBetween(root, commits[0], 'HEAD');
  assert.deepEqual(
    pending.map((commit) => commit.sha),
    [commits[1], commits[2]],
  );
  assert.equal(pending[0].subject, 'second commit [minor]');
  assert.equal(await commitSubject(root, commits[1]), 'second commit [minor]');
  assert.equal(await resolveCommit(root, 'HEAD'), commits[2]);

  await checkout(root, commits[0]);
  assert.equal((await capture('git', ['rev-parse', 'HEAD'], { cwd: root })).trim(), commits[0]);
  await assert.rejects(() => resolveCommit(root, 'does-not-exist'), ReleaseError);
});

test('latestPublishedRelease ignores drafts and non-release tags', () => {
  const latest = latestPublishedRelease([
    { tag: 'v0.1.0', sha: 'a', draft: false },
    { tag: 'v0.2.0', sha: 'b', draft: true },
    { tag: 'v0.1.10', sha: 'c', draft: false },
    { tag: 'nightly', sha: 'd', draft: false },
  ]);
  assert.equal(latest.release.tag, 'v0.1.10');
  assert.deepEqual(latest.version, { major: 0, minor: 1, patch: 10 });
  assert.equal(latestPublishedRelease([]), null);
});

test('a push without any published release publishes HEAD, not the whole history', async (t) => {
  const { root, commits } = await repository(t);
  const { base, commits: pending, bootstrap } = await pendingCommits({
    mode: 'push',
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
});

test('a manual run plans the chosen commit only', async (t) => {
  const { root, commits } = await repository(t);
  const { commits: pending, base, bootstrap } = await pendingCommits({
    mode: 'manual',
    manualSha: commits[1],
    cwd: root,
    releases: [{ tag: 'v0.1.0', sha: commits[0], draft: false }],
  });
  assert.equal(base.release.tag, 'v0.1.0');
  assert.equal(bootstrap, false);
  assert.deepEqual(pending, [{ sha: commits[1], subject: 'second commit [minor]' }]);
});

test('a push plans every commit after the published release', async (t) => {
  const { root, commits } = await repository(t);
  const { commits: pending } = await pendingCommits({
    mode: 'push',
    cwd: root,
    releases: [{ tag: 'v0.1.0', sha: commits[0], draft: false }],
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
