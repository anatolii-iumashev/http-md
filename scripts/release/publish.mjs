// Two-phase publication of one commit: draft release → upload → verify →
// publish. A public release is never deleted or rewritten; a draft left over
// from a failed upload is resumed.

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ARTIFACT_DIR, artifactFiles, artifactNames, expectedAssetNames } from './artifacts.mjs';
import { GitHubError, createGitHubClient } from './github.mjs';
import { ReleaseError, formatVersion, parseVersion, tagOfVersion } from './semver.mjs';
import { isSameCommit, shortSha } from './util.mjs';

/** Release notes: GitHub-generated notes plus the commit and install lines. */
export function composeNotes({ generated, owner, repo, sha, version }) {
  const names = artifactNames(version);
  const tag = tagOfVersion(version);
  const commitUrl = `https://github.com/${owner}/${repo}/commit/${sha}`;
  const sections = [];
  if (generated && generated.trim().length > 0) {
    sections.push(generated.trim());
  } else {
    sections.push(`Changes in ${tag}.`);
  }
  sections.push(
    [
      '---',
      '',
      `**Source commit:** [\`${shortSha(sha)}\`](${commitUrl})`,
      '',
      '### Install',
      '',
      `- **VS Code** — download \`${names.vsix}\` and run:`,
      `  \`code --install-extension ${names.vsix}\``,
      `- **Obsidian** (desktop) — download \`${names.zip}\` and unpack it into`,
      '  `<vault>/.obsidian/plugins/` so that `.obsidian/plugins/http-md/manifest.json` exists,',
      '  then enable **http-md** in Settings → Community plugins.',
      '',
      `Both files carry version ${version}. Older releases are on the`,
      `[releases page](https://github.com/${owner}/${repo}/releases).`,
    ].join('\n'),
  );
  return sections.join('\n\n');
}

/**
 * Publishes one commit, or returns without touching GitHub when the release is
 * already complete.
 *
 * @param {object} options
 * @param {import('./github.mjs').createGitHubClient extends (o: any) => infer R ? R : never} options.client
 * @param {string} options.sha full commit SHA
 * @param {string} options.version `X.Y.Z`
 * @param {string} options.dir artifact directory
 * @param {string|null} options.previousTag
 * @param {(message: string) => void} [options.log]
 */
export async function publishCommit({
  client,
  sha,
  version,
  dir,
  previousTag = null,
  log = console.log,
}) {
  const text = formatVersion(parseVersion(version));
  const tag = tagOfVersion(text);
  const assets = artifactFiles(dir, text);
  const expected = expectedAssetNames(text);

  const releases = await client.listReleases();
  const existing = releases.find((release) => isSameCommit(release.sha, sha));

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
      name: `http-md ${text}`,
      body: composeNotes({ generated, owner: client.owner, repo: client.repo, sha, version: text }),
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
  const options = { version: null, sha: null, dir: null, previousTag: null };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (flag === '--version') {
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
  if (!options.version || !options.sha) {
    console.error('Usage: node scripts/release/publish.mjs --version <X.Y.Z> --sha <sha> [--dir <dir>] [--previous-tag <tag>]');
    process.exit(2);
  }
  try {
    const client = createGitHubClient({
      token: process.env.GITHUB_TOKEN,
      repository: process.env.GITHUB_REPOSITORY,
    });
    await publishCommit({
      client,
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
