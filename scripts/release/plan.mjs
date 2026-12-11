// Release planning for one host: which commit becomes which version, and what
// to do with a release that already exists for that commit.
//
// Inputs are plain data so the whole decision is unit-tested without git or the
// GitHub API: `commits` is the pending range oldest → newest (each with the
// paths it changes), `tags` is every tag with its commit, `releases` is every
// GitHub release (drafts included) with its asset names.

import { expectedAssetNames } from './artifacts.mjs';
import { hostsForPaths } from './hosts.mjs';
import {
  ReleaseError,
  assertHost,
  bumpLevel,
  compareVersions,
  formatVersion,
  hostTag,
  maxVersion,
  nextVersion,
  releaseVersionOfTag,
  versionsEqual,
} from './semver.mjs';
import { isSameCommit, shortSha } from './util.mjs';

export { isSameCommit, shortSha };

export const ACTIONS = ['create', 'resume', 'skip'];

/**
 * @param {object} input
 * @param {'vscode'|'obsidian'} input.host the train being planned
 * @param {Array<{ sha: string, subject: string, paths: string[] }>} input.commits pending commits, oldest first
 * @param {Array<{ name: string, sha: string }>} input.tags every repository tag
 * @param {Array<{ tag: string, sha: string, draft: boolean, assets: string[] }>} input.releases every GitHub release
 * @param {boolean} [input.includeUnrelated] plan commits that touch no file of this host
 *   (a manual run releases the chosen commit even when it does not change the host)
 * @returns {{ entries: Array<object>, ignored: Array<object>, errors: string[] }}
 */
export function computePlan({ host, commits, tags, releases, includeUnrelated = false }) {
  assertHost(host);
  const errors = [];
  const entries = [];
  const ignored = [];

  // Only this host's releases and tags count: the legacy shared `vX.Y.Z` tags
  // of the unified train belong to both hosts, another host's tags to neither.
  const hostTags = tags
    .map((tag) => ({ ...tag, version: releaseVersionOfTag(host, tag.name) }))
    .filter((tag) => tag.version);
  const hostReleases = releases
    .map((release) => ({ ...release, version: releaseVersionOfTag(host, release.tag) }))
    .filter((release) => release.version);

  // The published history is the tags plus published releases; drafts are
  // deliberately excluded, because a draft belongs to a commit that is still
  // pending and must keep its own version.
  let cursor = maxVersion([
    ...hostTags.map((tag) => tag.version),
    ...hostReleases.filter((release) => !release.draft).map((release) => release.version),
  ]);

  for (const commit of commits) {
    if (!includeUnrelated && !hostsForPaths(commit.paths).includes(host)) {
      ignored.push(commit);
      continue;
    }

    const published = hostReleases.find(
      (release) => !release.draft && isSameCommit(release.sha, commit.sha),
    );
    if (published) {
      const version = published.version;
      const missing = expectedAssetNames(host, formatVersion(version)).filter(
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

    const draft = hostReleases.find(
      (release) => release.draft && isSameCommit(release.sha, commit.sha),
    );
    if (draft) {
      const version = draft.version;
      if (cursor && compareVersions(version, cursor) <= 0) {
        errors.push(
          `${shortSha(commit.sha)}: draft ${draft.tag} is not newer than the published ${hostTag(host, cursor)}; ` +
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

    const conflict = findVersionConflict(version, commit.sha, host, { hostTags, hostReleases });
    if (conflict) {
      errors.push(
        `${shortSha(commit.sha)}: ${hostTag(host, version)} is already used by ${conflict}.`,
      );
      continue;
    }

    entries.push({ ...commit, version: formatVersion(version), action: 'create' });
    cursor = version;
  }

  return { entries, ignored, errors };
}

function findVersionConflict(version, sha, host, { hostTags, hostReleases }) {
  const tag = hostTags.find((candidate) => versionsEqual(candidate.version, version));
  if (tag && !isSameCommit(tag.sha, sha)) {
    return `tag ${tag.name} on ${shortSha(tag.sha)}`;
  }
  const release = hostReleases.find((candidate) => versionsEqual(candidate.version, version));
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
