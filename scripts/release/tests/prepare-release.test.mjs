import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { VERSION_FILES, applyVersion } from '../prepare-release.mjs';
import { ReleaseError } from '../semver.mjs';

const FIXTURE = {
  'includes/vs-code/package.json': `{
  "name": "http-md",
  "displayName": "http-md \\u2014 test",
  "version": "0.1.0",
  "publisher": "aiiddqd"
}
`,
  'includes/obsidian/package.json': `${JSON.stringify(
    { name: 'http-md-obsidian', version: '0.1.0', private: true },
    null,
    2,
  )}\n`,
  'includes/obsidian/manifest.json': `${JSON.stringify(
    { id: 'http-md', name: 'http-md', version: '0.1.0', minAppVersion: '1.5.0' },
    null,
    2,
  )}\n`,
  'includes/obsidian/versions.json': `${JSON.stringify({ '0.1.0': '1.5.0' }, null, 2)}\n`,
  'package-lock.json': `${JSON.stringify(
    {
      name: 'http-md-workspace',
      version: '0.0.0',
      lockfileVersion: 3,
      packages: {
        '': { name: 'http-md-workspace', version: '0.0.0' },
        'includes/obsidian': { name: 'http-md-obsidian', version: '0.1.0' },
        'includes/vs-code': { name: 'http-md', version: '0.1.0' },
      },
    },
    null,
    2,
  )}\n`,
  'includes/vs-code/README.md': '# untouched\n',
};

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'http-md-prepare-'));
  for (const [relative, contents] of Object.entries(FIXTURE)) {
    const file = path.join(root, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, contents);
  }
  return root;
}

async function readJson(root, relative) {
  return JSON.parse(await readFile(path.join(root, relative), 'utf8'));
}

test('a VS Code release writes only the extension package and its lock entry', async (t) => {
  const root = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await applyVersion(root, 'vscode', '0.2.1');

  assert.equal(result.version, '0.2.1');
  assert.equal(result.host, 'vscode');
  assert.deepEqual(result.changed.sort(), [
    'includes/vs-code/package.json',
    'package-lock.json',
  ]);
  assert.equal((await readJson(root, VERSION_FILES.vscodePackage)).version, '0.2.1');

  const lockfile = await readJson(root, VERSION_FILES.rootLockfile);
  assert.equal(lockfile.packages['includes/vs-code'].version, '0.2.1');
  assert.equal(
    lockfile.packages['includes/obsidian'].version,
    '0.1.0',
    'the other host keeps its own version',
  );
  assert.equal(lockfile.packages[''].version, '0.0.0', 'the workspace root keeps its version');

  assert.equal((await readJson(root, VERSION_FILES.obsidianPackage)).version, '0.1.0');
  assert.equal((await readJson(root, VERSION_FILES.obsidianManifest)).version, '0.1.0');
  assert.deepEqual(await readJson(root, VERSION_FILES.obsidianVersions), { '0.1.0': '1.5.0' });
});

test('an Obsidian release writes the plugin manifests, history and its lock entry', async (t) => {
  const root = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));

  const result = await applyVersion(root, 'obsidian', '0.2.1');

  assert.equal(result.host, 'obsidian');
  assert.deepEqual(result.changed.sort(), [
    'includes/obsidian/manifest.json',
    'includes/obsidian/package.json',
    'includes/obsidian/versions.json',
    'package-lock.json',
  ]);
  assert.equal((await readJson(root, VERSION_FILES.obsidianPackage)).version, '0.2.1');
  assert.equal((await readJson(root, VERSION_FILES.obsidianManifest)).version, '0.2.1');
  assert.deepEqual(await readJson(root, VERSION_FILES.obsidianVersions), {
    '0.1.0': '1.5.0',
    '0.2.1': '1.5.0',
  });

  const lockfile = await readJson(root, VERSION_FILES.rootLockfile);
  assert.equal(lockfile.packages['includes/obsidian'].version, '0.2.1');
  assert.equal(lockfile.packages['includes/vs-code'].version, '0.1.0');
  assert.equal((await readJson(root, VERSION_FILES.vscodePackage)).version, '0.1.0');
});

test('keeps the rest of a file byte-identical, escapes included', async (t) => {
  const root = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));

  await applyVersion(root, 'vscode', '0.2.1');
  const text = await readFile(path.join(root, VERSION_FILES.vscodePackage), 'utf8');
  assert.match(text, /"displayName": "http-md \\u2014 test"/);
  assert.match(text, /"version": "0\.2\.1"/);
});

test('keeps minAppVersion and the versions history', async (t) => {
  const root = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));

  await applyVersion(root, 'obsidian', '0.2.0');
  await applyVersion(root, 'obsidian', '0.2.1');
  assert.deepEqual(await readJson(root, VERSION_FILES.obsidianVersions), {
    '0.1.0': '1.5.0',
    '0.2.0': '1.5.0',
    '0.2.1': '1.5.0',
  });
  assert.equal((await readJson(root, VERSION_FILES.obsidianManifest)).minAppVersion, '1.5.0');
});

test('is idempotent for the version it already wrote', async (t) => {
  const root = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));

  await applyVersion(root, 'vscode', '0.2.1');
  const second = await applyVersion(root, 'vscode', '0.2.1');
  assert.deepEqual(second.changed, []);
});

test('rejects an invalid version and an unknown host', async (t) => {
  const root = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));

  for (const invalid of ['v0.2.1', '0.2', '0.2.1-rc.1']) {
    await assert.rejects(() => applyVersion(root, 'vscode', invalid), ReleaseError);
  }
  await assert.rejects(() => applyVersion(root, 'firefox', '0.2.1'), /Unknown host/);
});

test('refuses a version mismatch between the Obsidian package and manifest', async (t) => {
  const root = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));

  const manifest = path.join(root, VERSION_FILES.obsidianManifest);
  await writeFile(manifest, JSON.stringify({ id: 'http-md', version: '0.0.9', minAppVersion: '1.5.0' }, null, 2));

  await assert.rejects(() => applyVersion(root, 'obsidian', '0.2.1'), /disagree/);
});

test('a VS Code release ignores the Obsidian manifests', async (t) => {
  const root = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));

  await writeFile(
    path.join(root, VERSION_FILES.obsidianManifest),
    JSON.stringify({ id: 'http-md', version: '0.0.9', minAppVersion: '1.5.0' }, null, 2),
  );

  const result = await applyVersion(root, 'vscode', '0.2.1');
  assert.equal(result.version, '0.2.1');
});

test('refuses a versions.json entry that contradicts minAppVersion', async (t) => {
  const root = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));

  await writeFile(
    path.join(root, VERSION_FILES.obsidianVersions),
    JSON.stringify({ '0.1.0': '1.5.0', '0.2.1': '1.0.0' }, null, 2),
  );

  await assert.rejects(() => applyVersion(root, 'obsidian', '0.2.1'), /minAppVersion is 1\.5\.0/);
});

test('refuses a lockfile without the host workspace', async (t) => {
  const root = await fixture();
  t.after(() => rm(root, { recursive: true, force: true }));

  await writeFile(
    path.join(root, VERSION_FILES.rootLockfile),
    JSON.stringify(
      {
        name: 'x',
        version: '0.0.0',
        lockfileVersion: 3,
        packages: { 'includes/vs-code': { name: 'http-md', version: '0.1.0' } },
      },
      null,
      2,
    ),
  );

  await assert.rejects(() => applyVersion(root, 'obsidian', '0.2.1'), /no entry for the workspace/);
});
