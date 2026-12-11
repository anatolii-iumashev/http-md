import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { artifactNames } from '../artifacts.mjs';
import { composeNotes, publishCommit } from '../publish.mjs';
import { ReleaseError } from '../semver.mjs';

const SHA = '1'.repeat(40);
const VERSION = '0.1.1';
const NAMES = artifactNames(VERSION);

async function artifactDir(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'http-md-publish-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(path.join(dir, NAMES.vsix), 'vsix-bytes');
  await writeFile(path.join(dir, NAMES.zip), 'zip-bytes');
  return dir;
}

/** In-memory stand-in for the GitHub API, mirroring github.mjs. */
function fakeClient({ releases = [] } = {}) {
  const state = { releases: structuredClone(releases), nextId: 100, calls: [] };
  const find = (id) => state.releases.find((release) => release.id === id);
  return {
    state,
    owner: 'owner',
    repo: 'repo',
    async listReleases() {
      return structuredClone(state.releases);
    },
    async getRelease(id) {
      return structuredClone(find(id));
    },
    async generateNotes() {
      state.calls.push('generateNotes');
      return '## What changed\n\n- something';
    },
    async createDraft({ tag, sha, name, body }) {
      state.calls.push(`createDraft ${tag}`);
      const release = {
        id: state.nextId++,
        tag,
        sha,
        name,
        body,
        draft: true,
        assets: [],
        htmlUrl: `https://example.test/${tag}`,
      };
      state.releases.push(release);
      return structuredClone(release);
    },
    async uploadAsset(id, file, name) {
      state.calls.push(`upload ${name}`);
      find(id).assets.push({ id: state.nextId++, name, size: 1234 });
    },
    async deleteAsset(assetId) {
      state.calls.push(`deleteAsset ${assetId}`);
      for (const release of state.releases) {
        release.assets = release.assets.filter((asset) => asset.id !== assetId);
      }
    },
    async publishDraft(id) {
      state.calls.push(`publish ${id}`);
      find(id).draft = false;
      return structuredClone(find(id));
    },
  };
}

test('creates a draft, uploads both assets, then publishes', async (t) => {
  const dir = await artifactDir(t);
  const client = fakeClient();

  const result = await publishCommit({
    client,
    sha: SHA,
    version: VERSION,
    dir,
    previousTag: 'v0.1.0',
    log: () => {},
  });

  assert.equal(result.status, 'published');
  assert.deepEqual(client.state.calls, [
    'generateNotes',
    'createDraft v0.1.1',
    `upload ${NAMES.vsix}`,
    `upload ${NAMES.zip}`,
    'publish 100',
  ]);
  const release = client.state.releases[0];
  assert.equal(release.draft, false);
  assert.equal(release.tag, 'v0.1.1');
  assert.equal(release.sha, SHA);
  assert.equal(release.name, 'http-md 0.1.1');
  assert.match(release.body, /Source commit:/);
  assert.match(release.body, /code --install-extension http-md-vscode-0\.1\.1\.vsix/);
});

test('skips a complete published release without touching it', async (t) => {
  const dir = await artifactDir(t);
  const client = fakeClient({
    releases: [
      {
        id: 1,
        tag: 'v0.1.1',
        sha: SHA,
        draft: false,
        assets: [
          { id: 2, name: NAMES.vsix, size: 10 },
          { id: 3, name: NAMES.zip, size: 10 },
        ],
        htmlUrl: 'https://example.test/v0.1.1',
      },
    ],
  });

  const result = await publishCommit({ client, sha: SHA, version: VERSION, dir, log: () => {} });
  assert.equal(result.status, 'skipped');
  assert.deepEqual(client.state.calls, []);
});

test('resumes an unfinished draft and replaces a partial asset', async (t) => {
  const dir = await artifactDir(t);
  const client = fakeClient({
    releases: [
      {
        id: 7,
        tag: 'v0.1.1',
        sha: SHA,
        draft: true,
        assets: [{ id: 9, name: NAMES.vsix, size: 0 }],
      },
    ],
  });

  const result = await publishCommit({ client, sha: SHA, version: VERSION, dir, log: () => {} });
  assert.equal(result.status, 'published');
  assert.deepEqual(client.state.calls, [
    `deleteAsset 9`,
    `upload ${NAMES.vsix}`,
    `upload ${NAMES.zip}`,
    'publish 7',
  ]);
});

test('refuses to touch a published release that lost an asset', async (t) => {
  const dir = await artifactDir(t);
  const client = fakeClient({
    releases: [
      { id: 1, tag: 'v0.1.1', sha: SHA, draft: false, assets: [{ id: 2, name: NAMES.vsix, size: 10 }] },
    ],
  });

  await assert.rejects(
    () => publishCommit({ client, sha: SHA, version: VERSION, dir, log: () => {} }),
    /never rewritten/,
  );
  assert.deepEqual(client.state.calls, []);
});

test('refuses a draft that disagrees with the plan', async (t) => {
  const dir = await artifactDir(t);
  const client = fakeClient({
    releases: [{ id: 1, tag: 'v0.1.9', sha: SHA, draft: true, assets: [] }],
  });

  await assert.rejects(
    () => publishCommit({ client, sha: SHA, version: VERSION, dir, log: () => {} }),
    ReleaseError,
  );
});

test('composeNotes always carries the commit, both install paths and the version', () => {
  const withNotes = composeNotes({
    generated: '## What changed\n\n- a fix',
    owner: 'owner',
    repo: 'repo',
    sha: SHA,
    version: VERSION,
  });
  assert.match(withNotes, /## What changed/);
  assert.match(withNotes, new RegExp(`https://github.com/owner/repo/commit/${SHA}`));
  assert.match(withNotes, /http-md-vscode-0\.1\.1\.vsix/);
  assert.match(withNotes, /http-md-obsidian-0\.1\.1\.zip/);
  assert.match(withNotes, /\.obsidian\/plugins\//);

  const withoutNotes = composeNotes({ generated: '', owner: 'o', repo: 'r', sha: SHA, version: VERSION });
  assert.match(withoutNotes, /Changes in v0\.1\.1/);
});
