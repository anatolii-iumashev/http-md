// Writes one host's version into every file that carries it, for a temporary
// CI checkout of a single commit. Nothing is committed: the tag and the release
// notes record the computed version, the sources keep their base version.
//
// Usage: node scripts/release/prepare-release.mjs <vscode|obsidian> <X.Y.Z> [--root <dir>]

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { HOSTS } from './hosts.mjs';
import { ReleaseError, assertHost, formatVersion, parseVersion } from './semver.mjs';

/** Repository files that carry a release version, relative to the root. */
export const VERSION_FILES = {
  vscodePackage: 'includes/vs-code/package.json',
  obsidianPackage: 'includes/obsidian/package.json',
  obsidianManifest: 'includes/obsidian/manifest.json',
  obsidianVersions: 'includes/obsidian/versions.json',
  rootLockfile: 'package-lock.json',
};

/** Workspace paths as they appear under `packages` in package-lock.json. */
export const WORKSPACES = {
  vscode: 'includes/vs-code',
  obsidian: 'includes/obsidian',
};

const INDENT = 2;

/**
 * Applies `version` to every file of one host under `root` and returns which
 * files changed. The other host is never touched: its files keep their own
 * version.
 *
 * Throws `ReleaseError` for an unknown host, a malformed version or a
 * repository whose version files of that host are already inconsistent.
 */
export async function applyVersion(root, host, version) {
  assertHost(host);
  const text = formatVersion(parseVersion(version));
  const files = await readVersionFiles(root);

  const workspace = WORKSPACES[host];
  if (!files.lockfile.packages?.[workspace]) {
    throw new ReleaseError(
      `${VERSION_FILES.rootLockfile} has no entry for the workspace "${workspace}"; run npm install.`,
    );
  }

  const changed = [];
  if (host === 'obsidian') {
    if (files.obsidianPackage.version !== files.obsidianManifest.version) {
      throw new ReleaseError(
        `${VERSION_FILES.obsidianPackage} (${files.obsidianPackage.version}) and ` +
          `${VERSION_FILES.obsidianManifest} (${files.obsidianManifest.version}) disagree; ` +
          'normalize them before releasing.',
      );
    }
    if (!files.obsidianManifest.minAppVersion) {
      throw new ReleaseError(`${VERSION_FILES.obsidianManifest} has no minAppVersion.`);
    }

    for (const [key, relative] of [
      ['obsidianPackage', VERSION_FILES.obsidianPackage],
      ['obsidianManifest', VERSION_FILES.obsidianManifest],
    ]) {
      const file = path.join(root, relative);
      if (await writeJsonWithVersion(file, relative, files[key], text)) {
        changed.push(relative);
      }
    }

    const versionsRelative = VERSION_FILES.obsidianVersions;
    const versionsFile = path.join(root, versionsRelative);
    const versions = { ...files.obsidianVersions };
    const existing = versions[text];
    if (existing !== undefined && existing !== files.obsidianManifest.minAppVersion) {
      throw new ReleaseError(
        `${versionsRelative} maps ${text} to ${existing}, but minAppVersion is ` +
          `${files.obsidianManifest.minAppVersion}; fix the mapping before releasing.`,
      );
    }
    if (existing === undefined) {
      versions[text] = files.obsidianManifest.minAppVersion;
      const before = await readFile(versionsFile, 'utf8');
      const after = `${JSON.stringify(versions, null, INDENT)}\n`;
      if (after !== before) {
        await writeFile(versionsFile, after);
        changed.push(versionsRelative);
      }
    }
  } else {
    const file = path.join(root, VERSION_FILES.vscodePackage);
    if (await writeJsonWithVersion(file, VERSION_FILES.vscodePackage, files.vscodePackage, text)) {
      changed.push(VERSION_FILES.vscodePackage);
    }
  }

  const lockfile = files.lockfile;
  if (lockfile.packages[workspace].version !== text) {
    lockfile.packages[workspace].version = text;
    await writeFile(
      path.join(root, VERSION_FILES.rootLockfile),
      `${JSON.stringify(lockfile, null, INDENT)}\n`,
    );
    changed.push(VERSION_FILES.rootLockfile);
  }

  const after = await readVersionFiles(root);
  const written =
    host === 'obsidian'
      ? [
          [VERSION_FILES.obsidianPackage, after.obsidianPackage.version],
          [VERSION_FILES.obsidianManifest, after.obsidianManifest.version],
          [
            `${VERSION_FILES.rootLockfile}#${WORKSPACES.obsidian}`,
            after.lockfile.packages[WORKSPACES.obsidian].version,
          ],
        ]
      : [
          [VERSION_FILES.vscodePackage, after.vscodePackage.version],
          [
            `${VERSION_FILES.rootLockfile}#${WORKSPACES.vscode}`,
            after.lockfile.packages[WORKSPACES.vscode].version,
          ],
        ];
  for (const [name, value] of written) {
    if (value !== text) {
      throw new ReleaseError(`${name} still says ${value} after writing ${text}.`);
    }
  }
  if (host === 'obsidian' && after.obsidianVersions[text] === undefined) {
    throw new ReleaseError(`${VERSION_FILES.obsidianVersions} has no entry for ${text}.`);
  }

  return { host, version: text, changed };
}

async function readVersionFiles(root) {
  const read = async (relative) => {
    let raw;
    try {
      raw = await readFile(path.join(root, relative), 'utf8');
    } catch (error) {
      throw new ReleaseError(`Cannot read ${relative}: ${error.message}`);
    }
    try {
      return JSON.parse(raw);
    } catch (error) {
      throw new ReleaseError(`${relative} is not valid JSON: ${error.message}`);
    }
  };

  return {
    vscodePackage: await read(VERSION_FILES.vscodePackage),
    obsidianPackage: await read(VERSION_FILES.obsidianPackage),
    obsidianManifest: await read(VERSION_FILES.obsidianManifest),
    obsidianVersions: await read(VERSION_FILES.obsidianVersions),
    lockfile: await read(VERSION_FILES.rootLockfile),
  };
}

/**
 * Rewrites only the top-level `"version"` of a JSON file, so the rest of the
 * file keeps its exact formatting (escape sequences included).
 * Returns true when the file was written.
 */
async function writeJsonWithVersion(file, label, parsed, version) {
  if (parsed.version === version) {
    return false;
  }
  const before = await readFile(file, 'utf8');
  const match = /(^|\n)([ \t]*)"version": "([^"]*)"/.exec(before);
  if (!match || match[3] !== parsed.version) {
    throw new ReleaseError(`${label} has no simple top-level "version" field.`);
  }
  const after =
    before.slice(0, match.index) +
    `${match[1]}${match[2]}"version": "${version}"` +
    before.slice(match.index + match[0].length);
  await writeFile(file, after);
  return true;
}

function parseArguments(argv) {
  let host = null;
  let version = null;
  let root = process.cwd();
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--root') {
      root = path.resolve(argv[index + 1] ?? '.');
      index += 1;
    } else if (!host) {
      host = argv[index];
    } else if (!version) {
      version = argv[index];
    }
  }
  return { host, version, root };
}

const isCli = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isCli) {
  const { host, version, root } = parseArguments(process.argv.slice(2));
  if (!host || !version) {
    console.error(
      `Usage: node scripts/release/prepare-release.mjs <${HOSTS.join('|')}> <X.Y.Z> [--root <dir>]`,
    );
    process.exit(2);
  }
  try {
    const result = await applyVersion(root, host, version);
    console.log(`Version ${result.version} prepared for ${result.host}.`);
    console.log(
      result.changed.length === 0
        ? 'Nothing to change: the files already carry this version.'
        : `Updated: ${result.changed.join(', ')}`,
    );
  } catch (error) {
    console.error(error instanceof ReleaseError ? error.message : error);
    process.exit(1);
  }
}
