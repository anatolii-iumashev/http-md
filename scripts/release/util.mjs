// Small helpers shared by the release scripts.

/** `abcdef1234…` → `abcdef1`. */
export function shortSha(sha) {
  return String(sha ?? '?').slice(0, 7);
}

/**
 * True when two commit references name the same commit. GitHub may return a
 * short SHA, a full SHA or a branch name for `target_commitish`.
 */
export function isSameCommit(left, right) {
  if (!left || !right) {
    return false;
  }
  const a = String(left).toLowerCase();
  const b = String(right).toLowerCase();
  return a.startsWith(b) || b.startsWith(a);
}
