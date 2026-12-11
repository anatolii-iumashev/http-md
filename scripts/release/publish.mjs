// Two-phase publication of one host's release for one commit: draft release →
// upload → verify → publish. A public release is never deleted or rewritten; a
// draft left over from a failed upload is resumed.
//
// A commit may carry two releases, one per host, each with its own tag and its
// own single asset.

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ARTIFACT_DIR, artifactFiles, artifactName, expectedAssetNames } from './artifacts.mjs';
import { GitHubError, createGitHubClient } from './github.mjs';
import { HOST_INFO } from './hosts.mjs';
import {
  ReleaseError,
  assertHost,
  formatVersion,
  hostTag,
  parseVersion,
  releaseVersionOfTag,
} from './semver.mjs';
import { isSameCommit, shortSha } from './util.mjs';

/**
 * Release notes: GitHub-generated notes plus what is released, its artifact and
 * version, and the install line for that host only.
 */
export function composeNotes({ host, generated, owner, repo, sha, version }) {
  assertHost(host);
  const info = HOST_INFO[host];
  const name = artifactName(host, version);
  const commitUrl = `https://github.com/${owner}/${repo}/commit/${sha}`;
  const other = host === 'vscode' ? 'Obsidian plugin' : 'VS Code extension';
  const sections = [];
  if (generated && generated.trim().length > 0) {
    sections.push(generated.trim());
  } else {
    sections.push(`Changes in the ${info.label} build, version ${version}.`);
  }
  sections.push(
    [
      '---',
      '',
      `**${info.label} — version ${version}**`,
      '',
      `Asset: \`${name}\``,
      '',
      `**Source commit:** [\`${shortSha(sha)}\`](${commitUrl})`,
      '',
      '### Install',
      '',
      ...info.installLines(version),
      '',
      `This release ships only the ${info.label} build, at version ${version}. The ${other} is`,
      `released separately, with its own version, on the`,
      `[releases page](https://github.com/${owner}/${repo}/releases).`,
    ].join('\n'),
  );
  return sections.join('\n\n');
}

/**
 * Publishes one commit for one host, or returns without touching GitHub when
 * that host's release for the commit is already complete.
 *
 * @param {object} options
 * @param {import('./github.mjs').createGitHubClient extends (o: any) => infer R ? R : never} options.client
 * @param {'vscode'|'obsidian'} options.host
 * @param {string} options.sha full commit SHA
 * @param {string} options.version `X.Y.Z`
 * @param {string} options.dir artifact directory
 * @param {string|null} options.previousTag
 * @param {(message: string) => void} [options.log]
 */
export async function publishCommit({
  client,
  host,
  sha,
  version,
  dir,
  previousTag = null,
  log = console.log,
}) {
  assertHost(host);
  const text = formatVersion(parseVersion(version));
  const tag = hostTag(host, text);
  const assets = artifactFiles(dir, host, text);
  const expected = expectedAssetNames(host, text);

  const releases = await client.listReleases();
  const existing = releases.find(
    (release) => isSameCommit(release.sha, sha) && releaseVersionOfTag(host, release.tag),
  );

  if (existing && !existing.draft) {
    if (existing.tag !== tag) {
      throw new ReleaseError(
        `${shortSha(sha)} already has published release ${existing.tag}, but the plan says ${tag}.`,
      );
    }
    const missing = expected.filter((name) => !existing.assets.some((asset) => asset.name === name));
    if (missing.length > 0) {
      throw new ReleaseError(
        `${existing.tag} is published without ${missing.join(', ')}; a public release is never rewritten.`,
      );
    }
    log(`${tag} is already published; nothing to do.`);
    return { status: 'skipped', tag, url: existing.htmlUrl };
  }

  let release = existing;
  if (release) {
    if (release.tag !== tag) {
      throw new ReleaseError(
        `Draft for ${shortSha(sha)} is ${release.tag}, but the plan says ${tag}.`,
      );
    }
    log(`Resuming draft ${release.tag} for ${shortSha(sha)}.`);
  } else {
    const generated = await client
      .generateNotes({ tag, sha, previousTag })
      .catch((error) => {
        log(`Could not generate notes (${error.message}); using a minimal body.`);
        return '';
      });
    release = await client.createDraft({
      tag,
      sha,
      name: HOST_INFO[host].releaseTitle(text),
      body: composeNotes({ host, generated, owner: client.owner, repo: client.repo, sha, version: text }),
    });
    log(`Created draft ${release.tag} for ${shortSha(sha)}.`);
  }

  for (const asset of assets) {
    const stale = release.assets.find((candidate) => candidate.name === asset.name);
    if (stale) {
      await client.deleteAsset(stale.id);
      log(`Removed the incomplete ${stale.name} from the draft.`);
    }
    await client.uploadAsset(release.id, asset.file, asset.name);
    log(`Uploaded ${asset.name}.`);
  }

  const uploaded = await client.getRelease(release.id);
  for (const name of expected) {
    const asset = uploaded.assets.find((candidate) => candidate.name === name);
    if (!asset || !asset.size) {
      throw new ReleaseError(`Asset ${name} is missing or empty on draft ${uploaded.tag}.`);
    }
  }

  const published = await client.publishDraft(release.id);
  log(`Published ${published.tag}: ${published.htmlUrl ?? ''}`);
  return { status: 'published', tag: published.tag, url: published.htmlUrl };
}

function parseArguments(argv) {
  const options = { host: null, version: null, sha: null, dir: null, previousTag: null };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (flag === '--host') {
      options.host = value;
      index += 1;
    } else if (flag === '--version') {
      options.version = value;
      index += 1;
    } else if (flag === '--sha') {
      options.sha = value;
      index += 1;
    } else if (flag === '--dir') {
      options.dir = value;
      index += 1;
    } else if (flag === '--previous-tag') {
      options.previousTag = value;
      index += 1;
    }
  }
  return options;
}

const isCli = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isCli) {
  const options = parseArguments(process.argv.slice(2));
  if (!options.host || !options.version || !options.sha) {
    console.error(
      'Usage: node scripts/release/publish.mjs --host <vscode|obsidian> --version <X.Y.Z> --sha <sha> [--dir <dir>] [--previous-tag <tag>]',
    );
    process.exit(2);
  }
  try {
    const client = createGitHubClient({
      token: process.env.GITHUB_TOKEN,
      repository: process.env.GITHUB_REPOSITORY,
    });
    await publishCommit({
      client,
      host: options.host,
      sha: options.sha,
      version: options.version,
      dir: path.resolve(options.dir ?? ARTIFACT_DIR),
      previousTag: options.previousTag,
    });
  } catch (error) {
    console.error(error instanceof ReleaseError || error instanceof GitHubError ? error.message : error);
    process.exit(1);
  }
}
