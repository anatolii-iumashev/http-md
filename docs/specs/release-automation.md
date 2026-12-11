---
title: "Release automation"
status: done
completed: 2026-12-11
rfc: ../rfc/github-release-automation.md
---

# Spec: Release automation

The two hosts are released independently. [`.github/workflows/release-vscode.yml`](../../.github/workflows/release-vscode.yml)
and [`.github/workflows/release-obsidian.yml`](../../.github/workflows/release-obsidian.yml) each
publish one GitHub Release per commit that changes their host, tagged `vscode-vX.Y.Z` or
`obsidian-vX.Y.Z`, carrying exactly one ready-to-install file and its own version. Checks,
versioning, packaging and publication run in GitHub Actions; nothing is published to a plugin
registry.

Sources: [scripts/release/](../../scripts/release/), [.github/workflows/check.yml](../../.github/workflows/check.yml),
[Makefile](../../Makefile), [package.json](../../package.json).

## 1. Version contract

Each host owns a SemVer number, a tag namespace and a release:

| Host | Tag | Asset | Files that carry the version |
| :--- | :--- | :--- | :--- |
| `vscode` | `vscode-vX.Y.Z` | `http-md-vscode-X.Y.Z.vsix` | `includes/vs-code/package.json`, `packages["includes/vs-code"].version` |
| `obsidian` | `obsidian-vX.Y.Z` | `http-md-obsidian-X.Y.Z.zip` | `includes/obsidian/package.json`, `manifest.json`, `versions.json`, `packages["includes/obsidian"].version` |

| Commit subject | Bump of that host | Example |
| :--- | :--- | :--- |
| no marker | patch | `vscode-v0.1.3` → `vscode-v0.1.4` |
| `[minor]` | minor, patch reset | `obsidian-v0.1.9` → `obsidian-v0.2.0` |
| `[major]` | major, rest reset | `vscode-v0.2.0` → `vscode-v1.0.0` |
| `[minor]` and `[major]` | rejected before anything is published | — |

- The first release of a host is `0.1.0` whatever the marker; “alpha” is a product stage, not a
  SemVer suffix, and a zero major does not make a release a prerelease.
- The next version of a host comes from the highest tag **of that host** (drafts included through
  their planned tag), so the two numbers never pull each other.
- The shared tags `vX.Y.Z` of the previous unified train count as a release of **both** hosts at
  that version: they are the base of each train until it publishes again, and they are never moved.
- The version files keep a **base version** in Git. A release writes the computed version into a
  throwaway checkout of the commit being released, so `main` never receives a version commit and no
  release can trigger itself. An Obsidian release does not touch the VS Code files, and the other
  way round.

Source: [scripts/release/semver.mjs](../../scripts/release/semver.mjs),
[tests/semver.test.mjs](../../scripts/release/tests/semver.test.mjs).

## 2. Which commits release which host

A commit releases a host only when it changes something that host is built from:

| Changed paths | Releases |
| :--- | :--- |
| `includes/vs-code/**` except the shared core | `vscode` |
| `includes/vs-code/src/parser/`, `includes/vs-code/src/execute/`, `includes/vs-code/src/render.ts` | both — the Obsidian plugin bundles them |
| `includes/obsidian/**` | `obsidian` |
| `package.json`, `package-lock.json` at the root | both — shared dependencies and workspace scripts |
| anything else (`docs/`, `.github/`, `scripts/`, `*.md`, `Makefile`) | nothing |

A skipped commit consumes no version: the number only moves when that host publishes. A manual
`workflow_dispatch` releases the chosen commit even when it changes nothing of that host, which is
how a failed run is retried; the bootstrap push of a repository without any release does the same
for both hosts, so each train starts at `0.1.0`.

Source: [scripts/release/hosts.mjs](../../scripts/release/hosts.mjs),
[tests/hosts.test.mjs](../../scripts/release/tests/hosts.test.mjs).

## 3. Planning a run

[scripts/release/run.mjs](../../scripts/release/run.mjs) owns one host's run:

1. fetch tags, read every GitHub release (drafts included);
2. pick the pending commits — for a push, everything after that host's newest published release;
   when the host has never released, everything after the newest release of any host, so the old
   history is not replayed; `workflow_dispatch` takes the chosen commit only;
3. compute one version per relevant commit, oldest first, in a detached checkout of its own full
   SHA;
4. clean `dist/`, write that host's version, `npm ci`, `npm run check`, build the host's artifact,
   verify its structure, publish.

A push to a repository without any release publishes its own `HEAD` as `0.1.0` for both hosts.

For each commit the plan says one of:

| Action | When |
| :--- | :--- |
| `create` | no release of this host exists for the commit; the computed version is free |
| `resume` | a draft of this host exists for the same commit; its saved tag already names the version |
| `skip` | a published release of this host with its asset already exists for the commit |

Any of these stops the run **before** publishing anything: a commit with both markers, a version
already used by a tag or release of the same host on another commit, a published release that lost
its asset, a draft older than the latest published version. A build or check failure stops the
queue at that commit; earlier commits of the same batch stay published.

Source: [scripts/release/plan.mjs](../../scripts/release/plan.mjs),
[tests/plan.test.mjs](../../scripts/release/tests/plan.test.mjs),
[tests/git.test.mjs](../../scripts/release/tests/git.test.mjs).

## 4. Artifacts

| File | Contents |
| :--- | :--- |
| `http-md-vscode-X.Y.Z.vsix` | the packaged extension: `extension/package.json` (`name: http-md`, `publisher: aiiddqd`, the release version), `extension/dist/extension.js`, grammars, README, LICENSE |
| `http-md-obsidian-X.Y.Z.zip` | exactly `http-md/main.js`, `http-md/manifest.json`, `http-md/versions.json`, `http-md/styles.css` |

- A release carries exactly one of them, named after its host. The other host's file is never
  attached to it.
- The VSIX must contain no `src/`, `tests/`, `scripts/`, `samples/`, `node_modules/` or source map;
  `.vscodeignore` enforces it and the verifier checks the result.
- The Obsidian ZIP unpacks into `.obsidian/plugins/http-md/` without renaming. It is built from an
  allowlist, so `main.js.map`, tests and a vault's `data.json` in the build folder never ship.
- Each file is read back and checked before upload: name, required entries, and a version equal to
  the tag in every manifest.
- The ZIP is written by [scripts/release/zip.mjs](../../scripts/release/zip.mjs) with a fixed
  timestamp, so the same input yields the same bytes.

Source: [scripts/release/artifacts.mjs](../../scripts/release/artifacts.mjs),
[tests/artifacts.test.mjs](../../scripts/release/tests/artifacts.test.mjs).

## 5. Publication and recovery

Publication of one commit for one host is two-phase, through the REST API with `GITHUB_TOKEN`:

1. a **draft** release with `tag_name: vscode-vX.Y.Z` (or `obsidian-vX.Y.Z`), `target_commitish:
   <full SHA>`, the title `http-md VS Code X.Y.Z` (or `http-md Obsidian X.Y.Z`) and GitHub-generated
   notes plus what is released, the artifact name, the version and the install line for that host;
2. upload the one asset, re-read the release and require it to have a non-zero size;
3. flip the draft to published — only this step writes the tag, on that exact SHA.

- One commit may carry two releases, one per host, each with its own tag and asset.
- A published release and its assets are never deleted or overwritten.
- A rerun for a finished commit is a no-op; a rerun after a failed upload resumes the draft and
  replaces only the incomplete asset.
- `concurrency.group: release-vscode` / `release-obsidian` with `cancel-in-progress: false`
  serialises pushes and manual runs **per host**; a running release is never cancelled, and the two
  trains never block each other.
- Each workflow has `contents: read` by default and `contents: write` on its release job only; no
  PAT, no third-party release action, official actions pinned to full commit SHAs.

Source: [scripts/release/publish.mjs](../../scripts/release/publish.mjs),
[scripts/release/github.mjs](../../scripts/release/github.mjs),
[tests/publish.test.mjs](../../scripts/release/tests/publish.test.mjs).

## 6. Pull requests and branches

[.github/workflows/check.yml](../../.github/workflows/check.yml) runs `npm ci` and `npm run check`
on Node.js 22 for every pull request and every push, `main` included. It has `contents: read` and
never publishes. `main` is covered here because a release train only builds the commits that touch
its own host, so a documentation or tooling commit would otherwise reach `main` without the gate.

`npm run check` covers the release logic first (`check:release`) and then both hosts, so every
release job and the PR job run the same gate.

## 7. Reproducing a release locally

```bash
make release-local HOST=vscode VERSION=0.1.3   # one host
make release-local VERSION=0.1.3               # both hosts, same number
```

That writes the version of the selected hosts, runs `npm ci` and `npm run check`, builds and
verifies their artifacts into `build/release/`. It prints the `git checkout` line that reverts the
temporary version bump; the artifacts stay in `build/release/`, which is git-ignored.

The individual steps are also available as `npm run release:prepare -- <host> <version>`,
`npm run release:package -- <host> <version>`, `npm run release:collect`,
`npm run release:pack-obsidian` and `npm run release:verify`.

## 8. Known limitations

- No publication to VS Code Marketplace, Open VSX or Obsidian Community Plugins; the releases page
  is the only channel.
- No signing of the artifacts and no automatic update of installed plugins.
- A publicly incomplete release, or a tag moved by hand, needs manual repair; the workflow stops
  rather than overwriting it.
- The Releases page interleaves the two trains by date; each title starts with `http-md VS Code` or
  `http-md Obsidian` so the host is visible in the list.
