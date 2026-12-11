import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
  ARTIFACT_DIR,
  OBSIDIAN_PLUGIN_FILES,
  artifactName,
  collectArtifact,
  expectedAssetNames,
  packObsidian,
  verifyArtifact,
} from '../artifacts.mjs';
import { ReleaseError } from '../semver.mjs';
import { readZip, writeZip } from '../zip.mjs';

const VERSION = '0.2.1';

function obsidianManifest(version) {
  return JSON.stringify(
    { id: 'http-md', name: 'http-md', version, minAppVersion: '1.5.0' },
    null,
    2,
  );
}

function vsix(version, { extra = [] } = {}) {
  return writeZip([
    { name: 'extension.vsixmanifest', data: '<PackageManifest/>' },
    { name: '[Content_Types].xml', data: '<Types/>' },
    {
      name: 'extension/package.json',
      data: JSON.stringify({ name: 'http-md', publisher: 'aiiddqd', version }),
    },
    { name: 'extension/dist/extension.js', data: 'module.exports = {};\n' },
    ...extra,
  ]);
}

async function fixture(version = VERSION, { vsixEntries = [], obsidianFiles = {}, obsidian = true } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'http-md-artifacts-'));
  if (obsidian) {
    const buildDir = path.join(root, 'includes/obsidian/dist', `http-md-${version}`);
    await mkdir(buildDir, { recursive: true });
    const files = {
      'main.js': 'module.exports = {};\n',
      'manifest.json': obsidianManifest(version),
      'versions.json': JSON.stringify({ [version]: '1.5.0' }, null, 2),
      'styles.css': '.http-md {}\n',
      ...obsidianFiles,
    };
    for (const [name, contents] of Object.entries(files)) {
      await writeFile(path.join(buildDir, name), contents);
    }
  }
  const vsixDir = path.join(root, 'includes/vs-code/dist');
  await mkdir(vsixDir, { recursive: true });
  const vsixPath = path.join(vsixDir, `http-md-${version}.vsix`);
  await writeFile(vsixPath, vsix(version, { extra: vsixEntries }));
  return { root, vsixPath };
}

test('each host has its own artifact and single-asset release', () => {
  assert.equal(artifactName('vscode', VERSION), `http-md-vscode-${VERSION}.vsix`);
  assert.equal(artifactName('obsidian', VERSION), `http-md-obsidian-${VERSION}.zip`);
  assert.deepEqual(expectedAssetNames('vscode', VERSION), [`http-md-vscode-${VERSION}.vsix`]);
  assert.deepEqual(expectedAssetNames('obsidian', VERSION), [`http-md-obsidian-${VERSION}.zip`]);
  assert.throws(() => artifactName('firefox', VERSION), ReleaseError);
});

test('collects and verifies the VS Code artifact without an Obsidian build', async (t) => {
  const { root } = await fixture(VERSION, { obsidian: false });
  t.after(() => rm(root, { recursive: true, force: true }));

  const file = await collectArtifact({ root, host: 'vscode', version: VERSION });
  assert.equal(path.basename(file), artifactName('vscode', VERSION));

  const report = await verifyArtifact({ root, host: 'vscode', version: VERSION });
  assert.equal(report.host, 'vscode');
  assert.equal(report.version, VERSION);
  assert.ok(report.size > 0);
});

test('collects and verifies the Obsidian ZIP, which unpacks into http-md/', async (t) => {
  const { root } = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));

  const file = await collectArtifact({ root, host: 'obsidian', version: VERSION });
  assert.equal(path.basename(file), artifactName('obsidian', VERSION));

  const entries = readZip(await readFile(file)).map((entry) => entry.name).sort();
  assert.deepEqual(
    entries,
    OBSIDIAN_PLUGIN_FILES.map((name) => `http-md/${name}`).sort(),
  );

  const report = await verifyArtifact({ root, host: 'obsidian', version: VERSION });
  assert.equal(report.host, 'obsidian');
  assert.equal(report.version, VERSION);
  assert.ok(report.size > 0);
});

test('ships only the four install files, never a source map or data.json', async (t) => {
  const { root } = await fixture(VERSION, {
    obsidianFiles: { 'data.json': '{}', 'main.js.map': '{"version":3}' },
  });
  t.after(() => rm(root, { recursive: true, force: true }));

  const outFile = path.join(root, ARTIFACT_DIR, 'out.zip');
  await packObsidian({ root, version: VERSION, outFile });
  const entries = readZip(await readFile(outFile)).map((entry) => entry.name).sort();
  assert.deepEqual(
    entries,
    OBSIDIAN_PLUGIN_FILES.map((name) => `http-md/${name}`).sort(),
  );
});

test('refuses an Obsidian build folder without a required file', async (t) => {
  const { root } = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));

  await rm(path.join(root, 'includes/obsidian/dist', `http-md-${VERSION}`, 'styles.css'));
  await assert.rejects(
    () =>
      packObsidian({ root, version: VERSION, outFile: path.join(root, ARTIFACT_DIR, 'out.zip') }),
    /missing styles\.css/,
  );
});

test('refuses an Obsidian build folder without the expected version', async (t) => {
  const { root } = await fixture('9.9.9');
  t.after(() => rm(root, { recursive: true, force: true }));

  await assert.rejects(
    () =>
      packObsidian({ root, version: VERSION, outFile: path.join(root, ARTIFACT_DIR, 'out.zip') }),
    /Cannot read the Obsidian build/,
  );
});

test('refuses a VSIX without the built bundle', async (t) => {
  const { root } = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));

  const vsixPath = path.join(root, 'includes/vs-code/dist', `http-md-${VERSION}.vsix`);
  await writeFile(
    vsixPath,
    writeZip([
      {
        name: 'extension/package.json',
        data: JSON.stringify({ name: 'http-md', publisher: 'aiiddqd', version: VERSION }),
      },
    ]),
  );

  await collectArtifact({ root, host: 'vscode', version: VERSION });
  await assert.rejects(
    () => verifyArtifact({ root, host: 'vscode', version: VERSION }),
    /extension\.js/,
  );
});

test('refuses a VSIX that ships sources or source maps', async (t) => {
  for (const entry of [
    { name: 'extension/src/extension.ts', data: 'export {}' },
    { name: 'extension/dist/extension.js.map', data: '{}' },
    { name: 'extension/node_modules/x/index.js', data: '' },
  ]) {
    const { root } = await fixture(VERSION, { vsixEntries: [entry] });
    t.after(() => rm(root, { recursive: true, force: true }));
    await collectArtifact({ root, host: 'vscode', version: VERSION });
    await assert.rejects(
      () => verifyArtifact({ root, host: 'vscode', version: VERSION }),
      ReleaseError,
      `${entry.name} must be rejected`,
    );
  }
});

test('refuses a VSIX whose manifest version differs from the release', async (t) => {
  const { root } = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));

  const vsixPath = path.join(root, 'includes/vs-code/dist', `http-md-${VERSION}.vsix`);
  await writeFile(vsixPath, vsix('0.0.1'));
  await collectArtifact({ root, host: 'vscode', version: VERSION });

  await assert.rejects(
    () => verifyArtifact({ root, host: 'vscode', version: VERSION }),
    /declares version 0\.0\.1/,
  );
});
