// Git reads the release planner needs. Every call is read-only apart from the
// checkout of each commit being released.

import { capture } from './exec.mjs';
import { ReleaseError } from './semver.mjs';

// Git cannot receive a NUL byte as part of an argument, so field separators are
// written with git's `%x00` escape in the format and split on the real NUL of
// the output. `for-each-ref` has no such escape, hence its space separator.
const SEPARATOR = '%x00';
const NUL = '\u0000';

/** Fetches every tag, so a tag created by a previous run is visible. */
export async function fetchTags(cwd) {
  await capture('git', ['fetch', '--tags', '--force', 'origin'], { cwd });
}

/** All tags with the commit they point at (annotated tags are peeled). */
export async function listTags(cwd) {
  const output = await capture(
    'git',
    // Tag names never contain a space, so two spaces give a safe separator
    // (for-each-ref has no NUL escape).
    ['for-each-ref', '--format=%(refname:short) %(*objectname) %(objectname)', 'refs/tags'],
    { cwd },
  );
  return output
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [name, peeled, object] = line.split(' ').filter((part) => part.length > 0);
      return { name, sha: peeled || object };
    });
}

/** The full SHA a revision resolves to. */
export async function resolveCommit(cwd, revision) {
  try {
    return (await capture('git', ['rev-parse', '--verify', `${revision}^{commit}`], { cwd })).trim();
  } catch {
    throw new ReleaseError(`Cannot resolve the commit "${revision}" in this checkout.`);
  }
}

/** The subject line of one commit. */
export async function commitSubject(cwd, sha) {
  return (await capture('git', ['log', '-1', '--format=%s', sha], { cwd })).trim();
}

/** Commits in `from..to`, oldest first. */
export async function commitsBetween(cwd, from, to) {
  const output = await capture(
    'git',
    ['log', '--reverse', `--format=%H${SEPARATOR}%s`, `${from}..${to}`],
    { cwd },
  );
  return output
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [sha, subject] = line.split(NUL);
      return { sha, subject };
    });
}

/** Switches the working tree to a commit, discarding temporary edits. */
export async function checkout(cwd, sha) {
  await capture('git', ['checkout', '--quiet', '--force', '--detach', sha], { cwd });
}
