import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { GitHubError, createGitHubClient } from '../github.mjs';

function fakeFetch(routes) {
  const calls = [];
  async function fetchImpl(url, init = {}) {
    calls.push({ url, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body });
    const route = routes.find((candidate) => candidate.match(url, init.method ?? 'GET'));
    if (!route) {
      return new Response('not found', { status: 404 });
    }
    return typeof route.response === 'function' ? route.response(url, init) : route.response;
  }
  return { fetchImpl, calls };
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('sends the token, API version and user agent', async () => {
  const { fetchImpl, calls } = fakeFetch([
    { match: (url) => url.includes('/releases'), response: json([]) },
  ]);
  const client = createGitHubClient({ token: 'secret', repository: 'owner/repo', fetchImpl });

  await client.listReleases();

  assert.equal(calls[0].method, 'GET');
  assert.match(calls[0].url, /^https:\/\/api\.github\.com\/repos\/owner\/repo\/releases\?per_page=100&page=1$/);
  assert.equal(calls[0].headers.Authorization, 'Bearer secret');
  assert.equal(calls[0].headers['X-GitHub-Api-Version'], '2022-11-28');
  assert.equal(calls[0].headers['User-Agent'], 'http-md-release-train');
});

test('paginates until a short page', async () => {
  const first = Array.from({ length: 100 }, (_, index) => ({
    id: index,
    tag_name: `v0.1.${index}`,
    target_commitish: 'abc',
    draft: false,
    assets: [],
  }));
  const { fetchImpl, calls } = fakeFetch([
    {
      match: (url) => url.includes('&page=1'),
      response: json(first),
    },
    { match: (url) => url.includes('&page=2'), response: json([{ id: 100, tag_name: 'v1.0.0' }]) },
  ]);
  const client = createGitHubClient({ token: 'secret', repository: 'owner/repo', fetchImpl });

  const releases = await client.listReleases();
  assert.equal(releases.length, 101);
  assert.equal(calls.length, 2);
  assert.equal(releases[100].tag, 'v1.0.0');
});

test('creates a draft with an explicit target commit', async () => {
  const { fetchImpl, calls } = fakeFetch([
    {
      match: (url, method) => url.endsWith('/releases') && method === 'POST',
      response: json({ id: 5, tag_name: 'v0.1.0', target_commitish: 'abc', draft: true, assets: [] }),
    },
  ]);
  const client = createGitHubClient({ token: 'secret', repository: 'owner/repo', fetchImpl });

  const release = await client.createDraft({
    tag: 'v0.1.0',
    sha: 'abcdef1234567890',
    name: 'http-md 0.1.0',
    body: 'notes',
  });

  assert.equal(release.id, 5);
  const body = JSON.parse(calls[0].body);
  assert.equal(body.tag_name, 'v0.1.0');
  assert.equal(body.target_commitish, 'abcdef1234567890');
  assert.equal(body.draft, true);
  assert.equal(body.name, 'http-md 0.1.0');
  assert.equal(body.body, 'notes');
});

test('uploads assets to the uploads host as binary', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'http-md-github-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'http-md-vscode-0.1.0.vsix');
  await writeFile(file, 'payload');

  const { fetchImpl, calls } = fakeFetch([
    { match: (url) => url.includes('uploads.github.com'), response: json({ id: 1, name: 'a' }, 201) },
  ]);
  const client = createGitHubClient({ token: 'secret', repository: 'owner/repo', fetchImpl });

  await client.uploadAsset(5, file, 'http-md-vscode-0.1.0.vsix');

  assert.match(
    calls[0].url,
    /^https:\/\/uploads\.github\.com\/repos\/owner\/repo\/releases\/5\/assets\?name=http-md-vscode-0\.1\.0\.vsix$/,
  );
  assert.equal(calls[0].headers['Content-Type'], 'application/octet-stream');
  assert.equal(Buffer.from(calls[0].body).toString(), 'payload');
});

test('publishes a draft with a PATCH that flips only draft', async () => {
  const { fetchImpl, calls } = fakeFetch([
    {
      match: (url, method) => url.endsWith('/releases/5') && method === 'PATCH',
      response: json({ id: 5, tag_name: 'v0.1.0', draft: false, assets: [] }),
    },
  ]);
  const client = createGitHubClient({ token: 'secret', repository: 'owner/repo', fetchImpl });

  const release = await client.publishDraft(5);
  assert.equal(release.draft, false);
  assert.deepEqual(JSON.parse(calls[0].body), { draft: false });
});

test('asks GitHub for generated notes with the previous tag', async () => {
  const { fetchImpl, calls } = fakeFetch([
    {
      match: (url) => url.endsWith('/releases/generate-notes'),
      response: json({ body: '## What changed' }),
    },
  ]);
  const client = createGitHubClient({ token: 'secret', repository: 'owner/repo', fetchImpl });

  const notes = await client.generateNotes({ tag: 'v0.1.1', sha: 'abc', previousTag: 'v0.1.0' });
  assert.equal(notes, '## What changed');
  const body = JSON.parse(calls[0].body);
  assert.equal(body.tag_name, 'v0.1.1');
  assert.equal(body.previous_tag_name, 'v0.1.0');
  assert.equal(body.target_commitish, 'abc');
});

test('raises GitHubError with the response body on a failure', async () => {
  const { fetchImpl } = fakeFetch([
    { match: () => true, response: new Response('nope', { status: 422 }) },
  ]);
  const client = createGitHubClient({ token: 'secret', repository: 'owner/repo', fetchImpl });

  await assert.rejects(
    () => client.publishDraft(1),
    (error) => error instanceof GitHubError && error.status === 422 && /nope/.test(error.message),
  );
});

test('refuses a missing token or repository', () => {
  assert.throws(() => createGitHubClient({ token: '', repository: 'owner/repo' }), GitHubError);
  assert.throws(() => createGitHubClient({ token: 't', repository: 'nope' }), GitHubError);
});
