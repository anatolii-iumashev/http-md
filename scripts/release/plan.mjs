// Release planning: which commit becomes which version, and what to do with a
// release that already exists for that commit.
//
// Inputs are plain data so the whole decision is unit-tested without git or
// the GitHub API: `commits` is the pending range oldest → newest, `tags` is
// every tag with its commit, `releases` is every GitHub release (drafts
// included) with its asset names.

import {
  ReleaseError,
  bumpLevel,
  compareVersions,
  formatVersion,
  maxVersion,
  nextVersion,
  tagOfVersion,
  versionOfTag,
  versionsEqual,
} from './semver.mjs';
import { artifactNames } from './artifacts.mjs';
import { isSameCommit, shortSha } from './util.mjs';

export { artifactNames, isSameCommit, shortSha };

export const ACTIONS = ['create', 'resume', 'skip'];

/**
 * @param {object} input
 * @param {Array<{ sha: string, subject: string }>} input.commits pending commits, oldest first
 * @param {Array<{ name: string, sha: string }>} input.tags every repository tag
 * @param {Array<{ tag: string, sha: string, draft: boolean, assets: string[] }>} input.releases every GitHub release
 * @returns {{ entries: Array<object>, errors: string[] }}
 */
export function computePlan({ commits, tags, releases }) {
  const errors = [];
  const entries = [];

  // The published history is the tag list plus published releases; drafts are
  // deliberately excluded, because a draft belongs to a commit that is still
  // pending and must keep its own version.
  let cursor = maxVersion([
    ...tags.map((tag) => versionOfTag(tag.name)),
    ...releases.filter((release) => !release.draft).map((release) => versionOfTag(release.tag)),
  ]);

  for (const commit of commits) {
    const published = releases.find(
      (release) => !release.draft && isSameCommit(release.sha, commit.sha),
    );
    if (published) {
      const version = versionOfTag(published.tag);
      if (!version) {
        errors.push(`${shortSha(commit.sha)}: published release "${published.tag}" is not a vX.Y.Z tag.`);
        continue;
      }
      const expected = artifactNames(formatVersion(version));
      const missing = [expected.vsix, expected.zip].filter(
        (name) => !published.assets.includes(name),
      );
      if (missing.length > 0) {
        errors.push(
          `${shortSha(commit.sha)}: release ${published.tag} is published without ${missing.join(', ')}; ` +
            'a public release is never rewritten, so fix it by hand.',
        );
        continue;
      }
      entries.push({ ...commit, version: formatVersion(version), action: 'skip' });
      cursor = later(cursor, version);
      continue;
    }

    const draft = releases.find(
      (release) => release.draft && isSameCommit(release.sha, commit.sha),
    );
    if (draft) {
      const version = versionOfTag(draft.tag);
      if (!version) {
        errors.push(`${shortSha(commit.sha)}: draft release "${draft.tag}" is not a vX.Y.Z tag.`);
        continue;
      }
      if (cursor && compareVersions(version, cursor) <= 0) {
        errors.push(
          `${shortSha(commit.sha)}: draft ${draft.tag} is not newer than the published ${tagOfVersion(cursor)}; ` +
            'delete the stale draft before releasing.',
        );
        continue;
      }
      entries.push({ ...commit, version: formatVersion(version), action: 'resume' });
      cursor = version;
      continue;
    }

    let version;
    try {
      bumpLevel(commit.subject);
      version = nextVersion(cursor, commit.subject);
    } catch (error) {
      if (error instanceof ReleaseError) {
        errors.push(`${shortSha(commit.sha)}: ${error.message}`);
        continue;
      }
      throw error;
    }

    const conflict = findVersionConflict(version, commit.sha, { tags, releases });
    if (conflict) {
      errors.push(`${shortSha(commit.sha)}: ${tagOfVersion(version)} is already used by ${conflict}.`);
      continue;
    }

    entries.push({ ...commit, version: formatVersion(version), action: 'create' });
    cursor = version;
  }

  return { entries, errors };
}

function findVersionConflict(version, sha, { tags, releases }) {
  const tag = tags.find((candidate) => versionsEqual(versionOfTag(candidate.name), version));
  if (tag && !isSameCommit(tag.sha, sha)) {
    return `tag ${tag.name} on ${shortSha(tag.sha)}`;
  }
  const release = releases.find((candidate) => versionsEqual(versionOfTag(candidate.tag), version));
  if (release && !isSameCommit(release.sha, sha)) {
    return `${release.draft ? 'draft' : 'release'} ${release.tag} on ${shortSha(release.sha)}`;
  }
  return null;
}

function later(left, right) {
  if (!left) {
    return right;
  }
  return compareVersions(right, left) > 0 ? right : left;
}
