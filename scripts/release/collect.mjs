// CLI: move the VSIX and build the Obsidian ZIP into build/release.
//
// Usage: node scripts/release/collect.mjs <X.Y.Z> [--root <dir>] [--dir <artifact dir>]

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ARTIFACT_DIR, collectArtifacts } from './artifacts.mjs';
import { ReleaseError, formatVersion, parseVersion } from './semver.mjs';

const isCli = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isCli) {
  const { version, root, dir } = parseArguments(process.argv.slice(2));
  if (!version) {
    console.error('Usage: node scripts/release/collect.mjs <X.Y.Z> [--root <dir>] [--dir <dir>]');
    process.exit(2);
  }
  try {
    const text = formatVersion(parseVersion(version));
    const artifacts = await collectArtifacts({ root: path.resolve(root), version: text, outDir: dir });
    console.log(`VSIX: ${artifacts.vsix}`);
    console.log(`ZIP:  ${artifacts.zip}`);
  } catch (error) {
    console.error(error instanceof ReleaseError ? error.message : error);
    process.exit(1);
  }
}

function parseArguments(argv) {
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
    } else if (!version) {
      version = argv[index];
    }
  }
  return { version, root, dir };
}
