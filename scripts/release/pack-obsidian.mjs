// CLI: build the Obsidian release ZIP from an existing build.
//
// Usage: node scripts/release/pack-obsidian.mjs <X.Y.Z> [--root <dir>] [--out <file>]

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ARTIFACT_DIR, artifactName, packObsidian } from './artifacts.mjs';
import { ReleaseError, formatVersion, parseVersion } from './semver.mjs';

const isCli = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isCli) {
  const { version, root, out } = parseArguments(process.argv.slice(2));
  if (!version) {
    console.error('Usage: node scripts/release/pack-obsidian.mjs <X.Y.Z> [--root <dir>] [--out <file>]');
    process.exit(2);
  }
  try {
    const text = formatVersion(parseVersion(version));
    const outFile = out
      ? path.resolve(out)
      : path.join(path.resolve(root), ARTIFACT_DIR, artifactName('obsidian', text));
    await packObsidian({ root: path.resolve(root), version: text, outFile });
    console.log(`Obsidian archive written: ${outFile}`);
  } catch (error) {
    console.error(error instanceof ReleaseError ? error.message : error);
    process.exit(1);
  }
}

function parseArguments(argv) {
  let version = null;
  let root = process.cwd();
  let out = null;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--root') {
      root = argv[index + 1] ?? '.';
      index += 1;
    } else if (argv[index] === '--out') {
      out = argv[index + 1] ?? null;
      index += 1;
    } else if (!version) {
      version = argv[index];
    }
  }
  return { version, root, out };
}
