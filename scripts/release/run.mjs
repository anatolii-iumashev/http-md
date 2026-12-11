// One release of one host for one commit. It is always started by hand: the
// maintainer picks the host and the commit in GitHub Actions, or runs this
// script locally.
//
// Usage: node scripts/release/run.mjs --host vscode|obsidian [--sha <sha>] [--dry-run]
//
// Environment: GITHUB_TOKEN, GITHUB_REPOSITORY, and a checkout with the whole
// history. The script is expected to run from the repository root; the release
// is built in a detached checkout of the commit being released, and nothing is
// committed back.

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ARTIFACT_DIR, buildArtifact, cleanBuildOutputs } from './artifacts.mjs';
import { run } from './exec.mjs';
import { createGitHubClient } from './github.mjs';
import { checkout, commitSubject, fetchTags, listTags, resolveCommit } from './git.mjs';
import { HOST_INFO, isHost } from './hosts.mjs';
import { planRelease } from './plan.mjs';
import { publishCommit } from './publish.mjs';
import { ReleaseError } from './semver.mjs';

const TOOLS = path.dirname(fileURLToPath(import.meta.url));

async function main() {
  const options = parseArguments(process.argv.slice(2));
  const host = options.host;
  const label = HOST_INFO[host].label;
  const cwd = process.cwd();
  const log = (message) => console.log(`[release ${host}] ${message}`);

  const tags = await fetchTags(cwd).then(() => listTags(cwd));
  const client = createGitHubClient({
    token: process.env.GITHUB_TOKEN,
    repository: process.env.GITHUB_REPOSITORY,
  });
  const releases = await client.listReleases();

  const sha = await resolveCommit(cwd, options.sha || 'HEAD');
  const commit = { sha, subject: await commitSubject(cwd, sha) };
  log(`Releasing ${label} for ${sha.slice(0, 7)} — ${commit.subject}`);
  log(`Found ${tags.length} tag(s) and ${releases.length} release(s) on GitHub.`);

  const { entry, previousTag, errors } = planRelease({ host, commit, tags, releases });
  if (errors.length > 0) {
    throw new ReleaseError(`The ${label} release plan is invalid:\n- ${errors.join('\n- ')}`);
  }
  if (!entry) {
    throw new ReleaseError(`No ${label} release was planned for ${sha.slice(0, 7)}.`);
  }

  if (entry.action === 'skip') {
    log(`${entry.version} is already published for this commit; nothing to do.`);
    return;
  }
  log(`Plan: ${entry.action} ${label} ${entry.version}.`);
  if (options.dryRun) {
    log('Dry run: nothing was built or published.');
    return;
  }

  await checkout(cwd, entry.sha);
  await cleanBuildOutputs(cwd);
  await run('node', [path.join(TOOLS, 'prepare-release.mjs'), host, entry.version], { cwd });
  await run('npm', ['ci'], { cwd });
  await run('npm', ['run', 'check'], { cwd });

  await buildArtifact({ root: cwd, host, version: entry.version, log });
  await publishCommit({
    client,
    host,
    sha: entry.sha,
    version: entry.version,
    dir: path.join(cwd, ARTIFACT_DIR),
    previousTag,
    log,
  });

  log('Release finished.');
}

function parseArguments(argv) {
  const options = { host: null, sha: null, dryRun: false };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--host') {
      options.host = argv[index + 1];
      index += 1;
    } else if (flag === '--sha') {
      options.sha = argv[index + 1];
      index += 1;
    } else if (flag === '--dry-run') {
      options.dryRun = true;
    }
  }
  if (!isHost(options.host)) {
    throw new ReleaseError(`--host must be "vscode" or "obsidian", got "${options.host}".`);
  }
  return options;
}

const isCli = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isCli) {
  main().catch((error) => {
    console.error(error instanceof ReleaseError ? error.message : error);
    process.exit(1);
  });
}
