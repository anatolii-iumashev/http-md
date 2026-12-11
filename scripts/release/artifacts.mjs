// Installable release artifacts: where each host's file comes from, how the
// Obsidian ZIP is shaped, and what a complete release of one host must contain.
//
// A release ships exactly one file: the VSIX for the extension, the ZIP for the
// plugin. Each host has its own version and its own GitHub Release.

import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { run } from './exec.mjs';
import { HOST_INFO } from './hosts.mjs';
import { ReleaseError, assertHost, formatVersion, parseVersion } from './semver.mjs';
import { readZip, writeZip } from './zip.mjs';

/** Everything a release publishes lands here. Git-ignored. */
export const ARTIFACT_DIR = 'build/release';

/** The folder the Obsidian ZIP unpacks into inside `.obsidian/plugins/`. */
export const OBSIDIAN_PLUGIN_ID = 'http-md';

/** Exactly the files an Obsidian install needs. */
export const OBSIDIAN_PLUGIN_FILES = ['main.js', 'manifest.json', 'versions.json', 'styles.css'];

/** File name of one host's release, without a path. */
export function artifactName(host, version) {
  assertHost(host);
  return HOST_INFO[host].artifactName(formatVersion(parseVersion(version)));
}

/** The asset names a complete release of one host carries, in upload order. */
export function expectedAssetNames(host, version) {
  return [artifactName(host, version)];
}

/** Asset file paths for a version inside an artifact directory. */
export function artifactFiles(dir, host, version) {
  const name = artifactName(host, version);
  return [{ name, file: path.join(dir, name) }];
}

/**
 * Builds one host's installable file, moves it into `outDir` under the release
 * name and reads it back. Returns the file, its name and the verifier report.
 */
export async function buildArtifact({ root, host, version, outDir = ARTIFACT_DIR, log = console.log }) {
  const text = formatVersion(parseVersion(version));
  for (const [command, args] of HOST_INFO[assertHost(host)].build) {
    await run(command, args, { cwd: root });
  }
  const file = await collectArtifact({ root, host, version: text, outDir });
  const report = await verifyArtifact({ root, host, version: text, dir: outDir });
  log(`Verified ${path.basename(file)} (${report.size} bytes, version ${text}).`);
  return { name: path.basename(file), file, report };
}

/**
 * Moves the VSIX produced by `npm run package:vscode` into `outDir` under the
 * release name, or builds the Obsidian ZIP next to it.
 */
export async function collectArtifact({ root, host, version, outDir = ARTIFACT_DIR }) {
  assertHost(host);
  const text = formatVersion(parseVersion(version));
  const target = path.resolve(root, outDir);
  await mkdir(target, { recursive: true });
  const name = artifactName(host, text);
  const file = path.join(target, name);

  if (host === 'vscode') {
    const builtVsix = path.join(root, 'includes/vs-code/dist', `http-md-${text}.vsix`);
    await assertFile(builtVsix, 'VSIX');
    await copyFile(builtVsix, file);
  } else {
    await packObsidian({ root, version: text, outFile: file });
  }
  return file;
}

/** Zips the built Obsidian folder so it unpacks into `http-md/`. */
export async function packObsidian({ root, version, outFile }) {
  const text = formatVersion(parseVersion(version));
  const buildDir = path.join(root, 'includes/obsidian/dist', `http-md-${text}`);
  let present;
  try {
    present = (await readdir(buildDir, { withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name);
  } catch (error) {
    throw new ReleaseError(
      `Cannot read the Obsidian build in ${path.relative(root, buildDir)}: ${error.message}`,
    );
  }
  const missing = OBSIDIAN_PLUGIN_FILES.filter((name) => !present.includes(name));
  if (missing.length > 0) {
    throw new ReleaseError(
      `The Obsidian build in ${path.relative(root, buildDir)} is missing ${missing.join(', ')}.`,
    );
  }

  // The build folder also holds main.js.map; the ZIP ships the allowlist only,
  // so source maps, tests and a vault's data.json can never reach a release.
  const entries = [];
  for (const name of OBSIDIAN_PLUGIN_FILES) {
    entries.push({
      name: `${OBSIDIAN_PLUGIN_ID}/${name}`,
      data: await readFile(path.join(buildDir, name)),
    });
  }
  await mkdir(path.dirname(outFile), { recursive: true });
  await writeFile(outFile, writeZip(entries));
  return outFile;
}

/**
 * Reads one host's artifact back and checks its name, structure, version and
 * the absence of sources/tests. Returns a short report for the workflow log.
 */
export async function verifyArtifact({ root, host, version, dir = ARTIFACT_DIR }) {
  assertHost(host);
  const text = formatVersion(parseVersion(version));
  const file = path.join(path.resolve(root, dir), artifactName(host, text));
  return host === 'vscode' ? verifyVsix(file, text) : verifyZip(file, text);
}

async function verifyVsix(file, version) {
  const size = await assertFile(file, 'VSIX');
  const entries = readZip(await readFile(file));
  const byName = new Map(entries.map((entry) => [entry.name, entry]));

  const manifestEntry = byName.get('extension/package.json');
  if (!manifestEntry) {
    throw new ReleaseError(`${path.basename(file)} has no extension/package.json.`);
  }
  const manifest = JSON.parse(manifestEntry.data.toString('utf8'));
  if (manifest.name !== 'http-md') {
    throw new ReleaseError(`${path.basename(file)} declares name "${manifest.name}", expected http-md.`);
  }
  if (manifest.publisher !== 'aiiddqd') {
    throw new ReleaseError(
      `${path.basename(file)} declares publisher "${manifest.publisher}", expected aiiddqd.`,
    );
  }
  if (manifest.version !== version) {
    throw new ReleaseError(
      `${path.basename(file)} declares version ${manifest.version}, expected ${version}.`,
    );
  }
  const bundle = byName.get('extension/dist/extension.js');
  if (!bundle || bundle.size === 0) {
    throw new ReleaseError(`${path.basename(file)} has no built extension/dist/extension.js.`);
  }
  for (const entry of entries) {
    if (entry.name.endsWith('.map')) {
      throw new ReleaseError(`${path.basename(file)} contains a source map: ${entry.name}.`);
    }
    for (const forbidden of ['src/', 'tests/', 'scripts/', 'samples/', 'node_modules/']) {
      if (entry.name.startsWith(`extension/${forbidden}`)) {
        throw new ReleaseError(
          `${path.basename(file)} must not contain ${entry.name}; check .vscodeignore.`,
        );
      }
    }
  }

  return {
    host: 'vscode',
    path: file,
    size,
    name: manifest.name,
    version: manifest.version,
    entries: entries.length,
  };
}

async function verifyZip(file, version) {
  const size = await assertFile(file, 'ZIP');
  const entries = readZip(await readFile(file));
  const names = entries.map((entry) => entry.name).sort();
  const expected = OBSIDIAN_PLUGIN_FILES.map((name) => `${OBSIDIAN_PLUGIN_ID}/${name}`).sort();
  if (names.join(',') !== expected.join(',')) {
    throw new ReleaseError(
      `${path.basename(file)} must contain exactly ${expected.join(', ')}; found ${names.join(', ') || 'nothing'}.`,
    );
  }

  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  const manifest = readJson(byName, `${OBSIDIAN_PLUGIN_ID}/manifest.json`, file);
  if (manifest.id !== OBSIDIAN_PLUGIN_ID) {
    throw new ReleaseError(`${path.basename(file)} declares id "${manifest.id}", expected http-md.`);
  }
  if (manifest.version !== version) {
    throw new ReleaseError(
      `${path.basename(file)} declares version ${manifest.version}, expected ${version}.`,
    );
  }
  const versions = readJson(byName, `${OBSIDIAN_PLUGIN_ID}/versions.json`, file);
  if (!versions[version]) {
    throw new ReleaseError(`${path.basename(file)} versions.json has no entry for ${version}.`);
  }
  if (versions[version] !== manifest.minAppVersion) {
    throw new ReleaseError(
      `${path.basename(file)} maps ${version} to ${versions[version]}, but minAppVersion is ` +
        `${manifest.minAppVersion}.`,
    );
  }
  const main = byName.get(`${OBSIDIAN_PLUGIN_ID}/main.js`);
  if (!main || main.size === 0) {
    throw new ReleaseError(`${path.basename(file)} has an empty main.js.`);
  }

  return {
    host: 'obsidian',
    path: file,
    size,
    version: manifest.version,
    entries: entries.length,
  };
}

function readJson(byName, name, file) {
  const entry = byName.get(name);
  if (!entry) {
    throw new ReleaseError(`${path.basename(file)} has no ${name}.`);
  }
  try {
    return JSON.parse(entry.data.toString('utf8'));
  } catch (error) {
    throw new ReleaseError(`${name} in ${path.basename(file)} is not valid JSON: ${error.message}`);
  }
}

async function assertFile(file, label) {
  let info;
  try {
    info = await stat(file);
  } catch {
    throw new ReleaseError(`${label} not found: ${file}`);
  }
  if (!info.isFile() || info.size === 0) {
    throw new ReleaseError(`${label} is empty: ${file}`);
  }
  return info.size;
}

/** Deletes build output of both hosts and the artifact folder. */
export async function cleanBuildOutputs(root) {
  for (const relative of ['includes/vs-code/dist', 'includes/obsidian/dist', ARTIFACT_DIR]) {
    await rm(path.join(root, relative), { recursive: true, force: true });
  }
}
