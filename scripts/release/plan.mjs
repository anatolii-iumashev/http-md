// Release planning for one host and one commit: which version that commit
// gets, and what to do when a release for it already exists.
//
// Inputs are plain data so the decision is unit-tested without git or the
// GitHub API: `tags` is every repository tag with its commit, `releases` is
// every GitHub release (drafts included) with its asset names.

import { expectedAssetNames } from './artifacts.mjs';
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
import { assetNames, isSameCommit, shortSha } from './util.mjs';

export { isSameCommit, shortSha };

export const ACTIONS = ['create', 'resume', 'skip'];

/**
 * Plans the release of one commit for one host.
 *
 * @param {object} input
 * @param {'vscode'|'obsidian'} input.host which host is being released
 * @param {{ sha: string, subject: string }} input.commit the commit to release
 * @param {Array<{ name: string, sha: string }>} input.tags every repository tag
 * @param {Array<{ tag: string, sha: string, draft: boolean, assets: Array<string|{ name: string }> }>} input.releases every GitHub release
 * @returns {{ entry: object|null, previousTag: string|null, errors: string[] }}
 */
export function planRelease({ host, commit, tags, releases }) {
  assertHost(host);

  // Only this host's releases and tags count: the legacy shared `vX.Y.Z` tags
  // of the unified train belong to both hosts, another host's tags to neither.
  const hostTags = tags
    .map((tag) => ({ ...tag, version: releaseVersionOfTag(host, tag.name) }))
    .filter((tag) => tag.version);
  const hostReleases = releases
    .map((release) => ({ ...release, version: releaseVersionOfTag(host, release.tag) }))
    .filter((release) => release.version);
  const published = hostReleases.filter((release) => !release.draft);
  const previousTag = highestTag([...hostTags, ...published]);

  const existing = published.find((release) => isSameCommit(release.sha, commit.sha));
  if (existing) {
    const version = formatVersion(existing.version);
    const missing = expectedAssetNames(host, version).filter(
      (name) => !assetNames(existing).includes(name),
    );
    if (missing.length > 0) {
      return {
        entry: null,
        previousTag,
        errors: [
          `${shortSha(commit.sha)}: release ${existing.tag} is published without ${missing.join(', ')}; ` +
            'a public release is never rewritten, so fix it by hand.',
        ],
      };
    }
    return { entry: { ...commit, version, action: 'skip' }, previousTag, errors: [] };
  }

  const draft = hostReleases.find(
    (release) => release.draft && isSameCommit(release.sha, commit.sha),
  );
  if (draft) {
    const latest = maxVersion(published.map((release) => release.version));
    if (latest && compareVersions(draft.version, latest) <= 0) {
      return {
        entry: null,
        previousTag,
        errors: [
          `${shortSha(commit.sha)}: draft ${draft.tag} is not newer than the published ${hostTag(host, latest)}; ` +
            'delete the stale draft before releasing.',
        ],
      };
    }
    return {
      entry: { ...commit, version: formatVersion(draft.version), action: 'resume' },
      previousTag,
      errors: [],
    };
  }

  let version;
  try {
    // Read the markers first: the first release of a host is always 0.1.0, but a
    // subject with both markers is an error whatever the history says.
    bumpLevel(commit.subject);
    version = nextVersion(
      maxVersion([...hostTags, ...published].map((candidate) => candidate.version)),
      commit.subject,
    );
  } catch (error) {
    if (error instanceof ReleaseError) {
      return { entry: null, previousTag, errors: [`${shortSha(commit.sha)}: ${error.message}`] };
    }
    throw error;
  }

  const conflict = findVersionConflict(version, commit.sha, host, { hostTags, hostReleases });
  if (conflict) {
    return {
      entry: null,
      previousTag,
      errors: [
        `${shortSha(commit.sha)}: ${hostTag(host, version)} is already used by ${conflict}.`,
      ],
    };
  }

  return {
    entry: { ...commit, version: formatVersion(version), action: 'create' },
    previousTag,
    errors: [],
  };
}

/** The tag of the highest published version, for GitHub's generated notes. */
function highestTag(candidates) {
  const best = maxVersion(candidates.map((candidate) => candidate.version));
  if (!best) {
    return null;
  }
  return candidates.find((candidate) => versionsEqual(candidate.version, best))?.name ?? null;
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
