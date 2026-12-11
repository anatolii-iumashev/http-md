import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { artifactName } from '../artifacts.mjs';
import { composeNotes, publishCommit } from '../publish.mjs';
import { ReleaseError } from '../semver.mjs';

const SHA = '1'.repeat(40);
const VERSION = '0.1.1';

async function artifactDir(t, host) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'http-md-publish-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const name = artifactName(host, VERSION);
  await writeFile(path.join(dir, name), `${host}-bytes`);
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
    async generateNotes({ tag }) {
      state.calls.push(`generateNotes ${tag}`);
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

test('a VS Code release creates a draft, uploads the VSIX and publishes its own tag', async (t) => {
  const dir = await artifactDir(t, 'vscode');
  const client = fakeClient();

  const result = await publishCommit({
    client,
    host: 'vscode',
    sha: SHA,
    version: VERSION,
    dir,
    previousTag: 'vscode-v0.1.0',
    log: () => {},
  });

  assert.equal(result.status, 'published');
  assert.deepEqual(client.state.calls, [
    `generateNotes vscode-v${VERSION}`,
    `createDraft vscode-v${VERSION}`,
    `upload http-md-vscode-${VERSION}.vsix`,
    'publish 100',
  ]);
  const release = client.state.releases[0];
  assert.equal(release.draft, false);
  assert.equal(release.tag, `vscode-v${VERSION}`);
  assert.equal(release.sha, SHA);
  assert.equal(release.name, `http-md VS Code ${VERSION}`);
  assert.match(release.body, new RegExp(`http-md-vscode-${VERSION.replace(/\./g, '\\.')}\\.vsix`));
  assert.match(release.body, new RegExp(`VS Code — version ${VERSION.replace(/\./g, '\\.')}`));
  assert.doesNotMatch(release.body, /\.zip/, 'the other host is not part of this release');
});

test('an Obsidian release uploads the ZIP under its own number', async (t) => {
  const dir = await artifactDir(t, 'obsidian');
  const client = fakeClient();

  const result = await publishCommit({
    client,
    host: 'obsidian',
    sha: SHA,
    version: VERSION,
    dir,
    previousTag: null,
    log: () => {},
  });

  assert.equal(result.status, 'published');
  assert.deepEqual(client.state.calls, [
    `generateNotes obsidian-v${VERSION}`,
    `createDraft obsidian-v${VERSION}`,
    `upload http-md-obsidian-${VERSION}.zip`,
    'publish 100',
  ]);
  const release = client.state.releases[0];
  assert.equal(release.tag, `obsidian-v${VERSION}`);
  assert.equal(release.name, `http-md Obsidian ${VERSION}`);
  assert.match(release.body, /\.obsidian\/plugins\//);
  assert.doesNotMatch(release.body, /\.vsix/);
});

test('skips a complete published release of the host without touching it', async (t) => {
  const dir = await artifactDir(t, 'vscode');
  const client = fakeClient({
    releases: [
      {
        id: 1,
        tag: `vscode-v${VERSION}`,
        sha: SHA,
        draft: false,
        assets: [{ id: 2, name: artifactName('vscode', VERSION), size: 10 }],
        htmlUrl: 'https://example.test/vscode',
      },
    ],
  });

  const result = await publishCommit({
    client,
    host: 'vscode',
    sha: SHA,
    version: VERSION,
    dir,
    log: () => {},
  });
  assert.equal(result.status, 'skipped');
  assert.deepEqual(client.state.calls, []);
});

test('the other host release on the same commit is a separate release', async (t) => {
  const dir = await artifactDir(t, 'obsidian');
  const client = fakeClient({
    releases: [
      {
        id: 1,
        tag: `vscode-v${VERSION}`,
        sha: SHA,
        draft: false,
        assets: [{ id: 2, name: artifactName('vscode', VERSION), size: 10 }],
        htmlUrl: 'https://example.test/vscode',
      },
    ],
  });

  const result = await publishCommit({
    client,
    host: 'obsidian',
    sha: SHA,
    version: VERSION,
    dir,
    log: () => {},
  });
  assert.equal(result.status, 'published');
  assert.equal(result.tag, `obsidian-v${VERSION}`);
});

test('resumes an unfinished draft and replaces a partial asset', async (t) => {
  const dir = await artifactDir(t, 'vscode');
  const name = artifactName('vscode', VERSION);
  const client = fakeClient({
    releases: [{ id: 7, tag: `vscode-v${VERSION}`, sha: SHA, draft: true, assets: [{ id: 9, name, size: 0 }] }],
  });

  const result = await publishCommit({
    client,
    host: 'vscode',
    sha: SHA,
    version: VERSION,
    dir,
    log: () => {},
  });
  assert.equal(result.status, 'published');
  assert.deepEqual(client.state.calls, [
    'deleteAsset 9',
    `upload ${name}`,
    'publish 7',
  ]);
});

test('refuses to touch a published release that lost its asset', async (t) => {
  const dir = await artifactDir(t, 'vscode');
  const client = fakeClient({
    releases: [{ id: 1, tag: `vscode-v${VERSION}`, sha: SHA, draft: false, assets: [] }],
  });

  await assert.rejects(
    () => publishCommit({ client, host: 'vscode', sha: SHA, version: VERSION, dir, log: () => {} }),
    /never rewritten/,
  );
  assert.deepEqual(client.state.calls, []);
});

test('refuses a draft that disagrees with the plan', async (t) => {
  const dir = await artifactDir(t, 'vscode');
  const client = fakeClient({
    releases: [{ id: 1, tag: 'vscode-v0.1.9', sha: SHA, draft: true, assets: [] }],
  });

  await assert.rejects(
    () => publishCommit({ client, host: 'vscode', sha: SHA, version: VERSION, dir, log: () => {} }),
    ReleaseError,
  );
});

test('composeNotes always carries the commit, the artifact version and one install path', () => {
  const withNotes = composeNotes({
    host: 'vscode',
    generated: '## What changed\n\n- a fix',
    owner: 'owner',
    repo: 'repo',
    sha: SHA,
    version: VERSION,
  });
  assert.match(withNotes, /## What changed/);
  assert.match(withNotes, new RegExp(`https://github.com/owner/repo/commit/${SHA}`));
  assert.match(withNotes, new RegExp(`http-md-vscode-${VERSION.replace(/\./g, '\\.')}\\.vsix`));
  assert.match(withNotes, new RegExp(`code --install-extension http-md-vscode-${VERSION.replace(/\./g, '\\.')}\\.vsix`));
  assert.match(withNotes, new RegExp(`Asset: \\\`http-md-vscode-${VERSION.replace(/\./g, '\\.')}\\.vsix\\\``));

  const withoutNotes = composeNotes({
    host: 'obsidian',
    generated: '',
    owner: 'o',
    repo: 'r',
    sha: SHA,
    version: VERSION,
  });
  assert.match(withoutNotes, new RegExp(`Changes in the Obsidian build, version ${VERSION.replace(/\./g, '\\.')}`));
  assert.match(withoutNotes, new RegExp(`http-md-obsidian-${VERSION.replace(/\./g, '\\.')}\\.zip`));
});
