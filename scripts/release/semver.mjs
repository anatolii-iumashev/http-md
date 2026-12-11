// Pure SemVer and commit-marker logic for the release train.
//
// The release train keeps one version for both hosts: every commit on `main`
// gets the next version after the highest existing `vX.Y.Z` tag. The commit
// subject selects the bump: nothing is a patch, `[minor]` and `[major]` raise
// the matching component. Nothing in this file touches the file system, git or
// the network, so it is unit-tested directly.

const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const RELEASE_TAG_PATTERN = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const MARKER_PATTERN = /\[(major|minor)\]/gi;

/** The first version of a repository without release tags. */
export const FIRST_VERSION = '0.1.0';

export class ReleaseError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ReleaseError';
  }
}

/**
 * Parses a strict `X.Y.Z` version: no `v` prefix, no leading zeros, no
 * prerelease or build suffix.
 */
export function parseVersion(input) {
  if (typeof input !== 'string') {
    throw new ReleaseError(`Expected a version string, got ${typeof input}.`);
  }
  const match = VERSION_PATTERN.exec(input);
  if (!match) {
    throw new ReleaseError(
      `Invalid version "${input}": expected strict SemVer X.Y.Z without a "v" prefix or a suffix.`,
    );
  }
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

/** Formats a version object back into `X.Y.Z`. */
export function formatVersion(version) {
  if (!version || typeof version !== 'object') {
    throw new ReleaseError('formatVersion expects a { major, minor, patch } object.');
  }
  return `${version.major}.${version.minor}.${version.patch}`;
}

/** Compares two version objects: negative, zero or positive. */
export function compareVersions(left, right) {
  return left.major - right.major || left.minor - right.minor || left.patch - right.patch;
}

/** True when both versions are the same `X.Y.Z`. */
export function versionsEqual(left, right) {
  return Boolean(left && right) && compareVersions(left, right) === 0;
}

/** True for release tags only (`v1.2.3`), false for any other tag. */
export function isReleaseTag(name) {
  return typeof name === 'string' && RELEASE_TAG_PATTERN.test(name);
}

/** `v1.2.3` → `{ major: 1, minor: 2, patch: 3 }`; `null` for other tags. */
export function versionOfTag(name) {
  if (!isReleaseTag(name)) {
    return null;
  }
  return parseVersion(name.slice(1));
}

/** The release tag for a version: `1.2.3` (or its object) → `v1.2.3`. */
export function tagOfVersion(version) {
  const parsed = typeof version === 'string' ? parseVersion(version) : version;
  return `v${formatVersion(parsed)}`;
}

/** The highest version of a list, or `null` when the list holds none. */
export function maxVersion(versions) {
  let highest = null;
  for (const version of versions) {
    if (version && (!highest || compareVersions(version, highest) > 0)) {
      highest = version;
    }
  }
  return highest;
}

/**
 * Reads the bump level from a commit subject. `[minor]` and `[major]` are
 * matched case-insensitively; specifying both is an error.
 */
export function bumpLevel(subject) {
  if (typeof subject !== 'string') {
    throw new ReleaseError('Commit subject must be a string.');
  }
  const markers = new Set();
  for (const match of subject.matchAll(MARKER_PATTERN)) {
    markers.add(match[1].toLowerCase());
  }
  if (markers.size > 1) {
    throw new ReleaseError(
      `Commit subject "${subject}" has both [minor] and [major]; keep exactly one marker.`,
    );
  }
  if (markers.has('major')) {
    return 'major';
  }
  if (markers.has('minor')) {
    return 'minor';
  }
  return 'patch';
}

/**
 * The version a commit produces. Without a current version the first release is
 * always `0.1.0`, whatever the markers say.
 */
export function nextVersion(current, subject) {
  if (!current) {
    return parseVersion(FIRST_VERSION);
  }
  const level = bumpLevel(subject);
  if (level === 'major') {
    return { major: current.major + 1, minor: 0, patch: 0 };
  }
  if (level === 'minor') {
    return { major: current.major, minor: current.minor + 1, patch: 0 };
  }
  return { major: current.major, minor: current.minor, patch: current.patch + 1 };
}
