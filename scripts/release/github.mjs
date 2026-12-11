// The release train talks to GitHub over the REST API with the built-in token.
// No third-party release action and no `gh` CLI: one small client, testable by
// passing a fake `fetchImpl`.

import { readFile } from 'node:fs/promises';

export class GitHubError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'GitHubError';
    this.status = status;
  }
}

const PER_PAGE = 100;

/**
 * @param {object} options
 * @param {string} options.token      GITHUB_TOKEN with contents:write
 * @param {string} options.repository "owner/name"
 */
export function createGitHubClient({
  token,
  repository,
  apiBase = 'https://api.github.com',
  uploadBase = 'https://uploads.github.com',
  fetchImpl = fetch,
}) {
  if (!token) {
    throw new GitHubError('GITHUB_TOKEN is not set.');
  }
  const [owner, repo] = String(repository ?? '').split('/');
  if (!owner || !repo) {
    throw new GitHubError(`GITHUB_REPOSITORY "${repository}" is not "owner/name".`);
  }
  const repoPath = `/repos/${owner}/${repo}`;

  async function request(method, url, { body, headers = {}, raw = false } = {}) {
    const response = await fetchImpl(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'http-md-release-train',
        ...headers,
      },
      body,
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new GitHubError(
        `${method} ${url} failed with ${response.status}: ${text.slice(0, 500)}`,
        response.status,
      );
    }
    if (raw) {
      return response;
    }
    if (response.status === 204) {
      return null;
    }
    return response.json();
  }

  async function listReleases() {
    const releases = [];
    for (let page = 1; ; page += 1) {
      const batch = await request(
        'GET',
        `${apiBase}${repoPath}/releases?per_page=${PER_PAGE}&page=${page}`,
      );
      for (const release of batch) {
        releases.push(normalize(release));
      }
      if (batch.length < PER_PAGE) {
        return releases;
      }
    }
  }

  return {
    owner,
    repo,
    listReleases,

    async getRelease(id) {
      return normalize(await request('GET', `${apiBase}${repoPath}/releases/${id}`));
    },

    async createDraft({ tag, sha, name, body }) {
      return normalize(
        await request('POST', `${apiBase}${repoPath}/releases`, {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tag_name: tag,
            target_commitish: sha,
            name,
            body,
            draft: true,
            prerelease: false,
          }),
        }),
      );
    },

    async publishDraft(id) {
      return normalize(
        await request('PATCH', `${apiBase}${repoPath}/releases/${id}`, {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ draft: false }),
        }),
      );
    },

    async deleteAsset(assetId) {
      await request('DELETE', `${apiBase}${repoPath}/releases/assets/${assetId}`);
    },

    async uploadAsset(releaseId, file, name) {
      const data = await readFile(file);
      return request(
        'POST',
        `${uploadBase}${repoPath}/releases/${releaseId}/assets?name=${encodeURIComponent(name)}`,
        {
          body: data,
          headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(data.length) },
        },
      );
    },

    /** GitHub-generated notes for the same tag range a manual release would use. */
    async generateNotes({ tag, sha, previousTag }) {
      const body = { tag_name: tag, target_commitish: sha };
      if (previousTag) {
        body.previous_tag_name = previousTag;
      }
      const result = await request('POST', `${apiBase}${repoPath}/releases/generate-notes`, {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return result?.body ?? '';
    },
  };
}

function normalize(release) {
  return {
    id: release.id,
    tag: release.tag_name,
    sha: release.target_commitish,
    draft: Boolean(release.draft),
    assets: (release.assets ?? []).map((asset) => ({ id: asset.id, name: asset.name, size: asset.size })),
    htmlUrl: release.html_url ?? null,
    uploadUrl: release.upload_url ?? null,
  };
}
