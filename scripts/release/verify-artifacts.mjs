// CLI: read one host's release artifact back and check its structure.
//
// Usage: node scripts/release/verify-artifacts.mjs <vscode|obsidian> <X.Y.Z> [--root <dir>] [--dir <artifact dir>]

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ARTIFACT_DIR, verifyArtifact } from './artifacts.mjs';
import { HOSTS, isHost } from './hosts.mjs';
import { ReleaseError, formatVersion, parseVersion } from './semver.mjs';

const isCli = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isCli) {
  const { host, version, root, dir } = parseArguments(process.argv.slice(2));
  if (!host || !version) {
    console.error(
      `Usage: node scripts/release/verify-artifacts.mjs <${HOSTS.join('|')}> <X.Y.Z> [--root <dir>] [--dir <dir>]`,
    );
    process.exit(2);
  }
  if (!isHost(host)) {
    console.error(`Unknown host "${host}": expected one of ${HOSTS.join(', ')}.`);
    process.exit(2);
  }
  try {
    const text = formatVersion(parseVersion(version));
    const report = await verifyArtifact({ root: path.resolve(root), host, version: text, dir });
    console.log(
      `${host} ok: ${report.entries} entries, ${report.size} bytes, version ${report.version}.`,
    );
  } catch (error) {
    console.error(error instanceof ReleaseError ? error.message : error);
    process.exit(1);
  }
}

function parseArguments(argv) {
  let host = null;
  let version = null;
  let root = process.cwd();
  let dir = ARTIFACT_DIR;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--root') {
      root = argv[index + 1] ?? '.';
      index += 1;
    } else if (argv[index] === '--dir') {
      dir = argv[index + 1] ?? ARTIFACT_DIR;
      index += 1;
    } else if (!host) {
      host = argv[index];
    } else if (!version) {
      version = argv[index];
    }
  }
  return { host, version, root, dir };
}
