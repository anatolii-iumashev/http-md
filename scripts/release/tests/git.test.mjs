import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { capture } from '../exec.mjs';
import { checkout, commitSubject, fetchTags, listTags, resolveCommit } from '../git.mjs';
import { ReleaseError } from '../semver.mjs';

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};

async function repository(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'http-md-git-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await capture('git', ['init', '--quiet', '--initial-branch=main'], { cwd: root });
  const git = (args) => capture('git', args, { cwd: root, env: GIT_ENV });

  const commits = [];
  for (const subject of ['first commit', 'second commit [minor]', 'third commit']) {
    await capture('git', ['commit', '--quiet', '--allow-empty', '-m', subject], {
      cwd: root,
      env: GIT_ENV,
    });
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

test('reads one commit and switches the working tree to it', async (t) => {
  const { root, commits } = await repository(t);

  assert.equal(await commitSubject(root, commits[1]), 'second commit [minor]');
  assert.equal(await resolveCommit(root, 'HEAD'), commits[2]);
  assert.equal(await resolveCommit(root, commits[0]), commits[0]);

  await checkout(root, commits[0]);
  assert.equal((await capture('git', ['rev-parse', 'HEAD'], { cwd: root })).trim(), commits[0]);
  await assert.rejects(() => resolveCommit(root, 'does-not-exist'), ReleaseError);
});

test('the repository has no tags to fetch in a fresh clone', async (t) => {
  // fetchTags targets origin; a repository without a remote must fail loudly
  // instead of silently planning against stale tags.
  const { root } = await repository(t);
  await assert.rejects(() => fetchTags(root));
});
