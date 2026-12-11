---
title: "Release automation"
status: done
completed: 2026-12-10
rfc: ../rfc/github-release-automation.md
---

# Spec: Release automation

Every commit on `main` is published as its own GitHub Release carrying two installable files, one
per host, under a single version. Checks, versioning, packaging and publication run in GitHub
Actions; nothing is published to a plugin registry.

Sources: [.github/workflows/release.yml](../../.github/workflows/release.yml),
[.github/workflows/check.yml](../../.github/workflows/check.yml),
[scripts/release/](../../scripts/release/), [Makefile](../../Makefile), [package.json](../../package.json).

## 1. Version contract

One `X.Y.Z` covers both hosts. Both are always released together, even when a commit touches only
one of them; there are no per-host versions.

| Commit subject | Bump | Example |
| :--- | :--- | :--- |
| no marker | patch | `0.1.0` → `0.1.1` |
| `[minor]` | minor, patch reset | `0.1.9` → `0.2.0` |
| `[major]` | major, rest reset | `0.2.0` → `1.0.0` |
| `[minor]` and `[major]` | rejected before anything is published | — |

- The first release is `v0.1.0` whatever the marker; “alpha” is a product stage, not a SemVer
  suffix, and a zero major does not make a release a prerelease.
- The next version is derived from the highest existing `vX.Y.Z` tag (drafts included through their
  planned tag), so the version history lives in tags, not in committed files.
- `includes/vs-code/package.json`, `includes/obsidian/package.json`,
  `includes/obsidian/manifest.json`, `includes/obsidian/versions.json` and the two workspace
  entries in `package-lock.json` keep the **base version** (`0.1.0`). A release writes the computed
  version into a throwaway checkout only, so `main` never receives a version commit and no release
  can trigger itself.

Source: [scripts/release/semver.mjs](../../scripts/release/semver.mjs),
[tests/semver.test.mjs](../../scripts/release/tests/semver.test.mjs).

## 2. Planning a run

[scripts/release/run.mjs](../../scripts/release/run.mjs) owns the whole run:

1. fetch tags, read every GitHub release (drafts included);
2. pick the pending commits — after the last published release for a push, the chosen commit only
   for `workflow_dispatch`;
3. compute one version per commit, oldest first, in a detached checkout of its own full SHA;
4. clean `dist/`, write the version, `npm ci`, `npm run check`, package both artifacts, verify
   their structure, publish.

A run on a repository without any published release publishes its own `HEAD` as `0.1.0` — the
first push needs no manual step, and the old history is not replayed. `workflow_dispatch` releases
one chosen commit, which is the recovery path after a failure.

For each commit the plan says one of:

| Action | When |
| :--- | :--- |
| `create` | no release exists for the commit; the computed version is free |
| `resume` | a draft exists for the same commit; its saved tag already names the version |
| `skip` | a published release with both assets already exists for the commit |

Any of these stops the run **before** publishing anything: a commit with both markers, a version
already used by a tag or release on another commit, a published release that lost an asset, a draft
older than the latest published version. A build or check failure stops the queue at that commit;
earlier commits of the same batch stay published.

Source: [scripts/release/plan.mjs](../../scripts/release/plan.mjs),
[tests/plan.test.mjs](../../scripts/release/tests/plan.test.mjs).

## 3. Artifacts

| File | Contents |
| :--- | :--- |
| `http-md-vscode-X.Y.Z.vsix` | the packaged extension: `extension/package.json` (`name: http-md`, `publisher: aiiddqd`, the release version), `extension/dist/extension.js`, grammars, README, LICENSE |
| `http-md-obsidian-X.Y.Z.zip` | exactly `http-md/main.js`, `http-md/manifest.json`, `http-md/versions.json`, `http-md/styles.css` |

- The VSIX must contain no `src/`, `tests/`, `scripts/`, `samples/`, `node_modules/` or source map;
  `.vscodeignore` enforces it and the verifier checks the result.
- The Obsidian ZIP unpacks into `.obsidian/plugins/http-md/` without renaming. It is built from an
  allowlist, so `main.js.map`, tests and a vault's `data.json` in the build folder never ship.
- Both files are read back and checked before upload: names, required entries, and a version equal
  to the tag in every manifest.
- The ZIP is written by [scripts/release/zip.mjs](../../scripts/release/zip.mjs) with a fixed
  timestamp, so the same input yields the same bytes.

Source: [scripts/release/artifacts.mjs](../../scripts/release/artifacts.mjs),
[tests/artifacts.test.mjs](../../scripts/release/tests/artifacts.test.mjs).

## 4. Publication and recovery

Publication of one commit is two-phase, through the REST API with `GITHUB_TOKEN`:

1. a **draft** release with `tag_name: vX.Y.Z`, `target_commitish: <full SHA>`, the title
   `http-md X.Y.Z` and GitHub-generated notes plus the source commit and install lines;
2. upload the VSIX and the ZIP, re-read the release and require both assets with a non-zero size;
3. flip the draft to published — only this step writes the tag, on that exact SHA.

- A published release and its assets are never deleted or overwritten.
- A rerun for a finished commit is a no-op; a rerun after a failed upload resumes the draft and
  replaces only the incomplete asset.
- `concurrency.group: release` with `cancel-in-progress: false` serialises pushes and manual runs;
  a running release is never cancelled.
- The workflow has `contents: read` by default and `contents: write` on the release job only; no
  PAT, no third-party release action, official actions pinned to full commit SHAs.

Source: [scripts/release/publish.mjs](../../scripts/release/publish.mjs),
[scripts/release/github.mjs](../../scripts/release/github.mjs),
[tests/publish.test.mjs](../../scripts/release/tests/publish.test.mjs).

## 5. Pull requests and branches

[.github/workflows/check.yml](../../.github/workflows/check.yml) runs `npm ci` and `npm run check`
on Node.js 22 for every pull request and every push to a branch other than `main`. It has
`contents: read` and never publishes.

`npm run check` covers the release logic first (`check:release`) and then both hosts, so the release
job and the PR job run the same gate.

## 6. Reproducing a release locally

```bash
make release-local VERSION=0.1.1
```

That writes the version, runs `npm ci` and `npm run check`, packages both artifacts into
`build/release/` and verifies them. It prints the `git checkout` line that reverts the temporary
version bump; the artifacts stay in `build/release/`, which is git-ignored.

The individual steps are also available as `npm run release:prepare`,
`npm run release:collect`, `npm run release:pack-obsidian` and `npm run release:verify`.

## 7. Known limitations

- No publication to VS Code Marketplace, Open VSX or Obsidian Community Plugins; the releases page
  is the only channel.
- No signing of the artifacts and no automatic update of installed plugins.
- A publicly incomplete release, or a tag moved by hand, needs manual repair; the workflow stops
  rather than overwriting it.
