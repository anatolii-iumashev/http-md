import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
  ARTIFACT_DIR,
  OBSIDIAN_PLUGIN_FILES,
  artifactNames,
  collectArtifacts,
  packObsidian,
  verifyArtifacts,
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

async function fixture(version = VERSION, { vsixEntries = [], obsidianFiles = {} } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'http-md-artifacts-'));
  const obsidian = path.join(root, 'includes/obsidian/dist', `http-md-${version}`);
  await mkdir(obsidian, { recursive: true });
  const files = {
    'main.js': 'module.exports = {};\n',
    'manifest.json': obsidianManifest(version),
    'versions.json': JSON.stringify({ [version]: '1.5.0' }, null, 2),
    'styles.css': '.http-md {}\n',
    ...obsidianFiles,
  };
  for (const [name, contents] of Object.entries(files)) {
    await writeFile(path.join(obsidian, name), contents);
  }
  const vsixDir = path.join(root, 'includes/vs-code/dist');
  await mkdir(vsixDir, { recursive: true });
  const vsixPath = path.join(vsixDir, `http-md-${version}.vsix`);
  await writeFile(vsixPath, vsix(version, { extra: vsixEntries }));
  return { root, vsixPath, obsidian };
}

test('collects both artifacts and verifies their structure', async (t) => {
  const { root } = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));

  const artifacts = await collectArtifacts({ root, version: VERSION });
  assert.equal(path.basename(artifacts.vsix), artifactNames(VERSION).vsix);
  assert.equal(path.basename(artifacts.zip), artifactNames(VERSION).zip);

  const entries = readZip(await readFile(artifacts.zip)).map((entry) => entry.name).sort();
  assert.deepEqual(
    entries,
    OBSIDIAN_PLUGIN_FILES.map((name) => `http-md/${name}`).sort(),
    'the ZIP unpacks into a single http-md/ folder',
  );

  const report = await verifyArtifacts({ root, version: VERSION });
  assert.ok(report.vsix.size > 0);
  assert.ok(report.zip.size > 0);
  assert.equal(report.zip.version, VERSION);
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

test('refuses a build folder without a required file', async (t) => {
  const { root } = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));

  await rm(path.join(root, 'includes/obsidian/dist', `http-md-${VERSION}`, 'styles.css'));
  await assert.rejects(
    () =>
      packObsidian({ root, version: VERSION, outFile: path.join(root, ARTIFACT_DIR, 'out.zip') }),
    /missing styles\.css/,
  );
});

test('refuses a build folder without the expected version', async (t) => {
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

  await assert.rejects(() => collectArtifacts({ root, version: VERSION }).then(() => verifyArtifacts({ root, version: VERSION })), /extension\.js/);
});

test('refuses a VSIX that ships sources or source maps', async (t) => {
  for (const entry of [
    { name: 'extension/src/extension.ts', data: 'export {}' },
    { name: 'extension/dist/extension.js.map', data: '{}' },
    { name: 'extension/node_modules/x/index.js', data: '' },
  ]) {
    const { root } = await fixture(VERSION, { vsixEntries: [entry] });
    t.after(() => rm(root, { recursive: true, force: true }));
    await collectArtifacts({ root, version: VERSION });
    await assert.rejects(
      () => verifyArtifacts({ root, version: VERSION }),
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
  await collectArtifacts({ root, version: VERSION });

  await assert.rejects(() => verifyArtifacts({ root, version: VERSION }), /declares version 0\.0\.1/);
});
