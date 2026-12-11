// The release train for one host: plan the pending commits, build each one in
// isolation and publish it.
//
// Usage: node scripts/release/run.mjs --host vscode|obsidian --mode push|manual [--sha <sha>] [--dry-run]
//
// Environment: GITHUB_TOKEN, GITHUB_REPOSITORY, and a checkout of the whole
// history (fetch-depth: 0). The script is expected to run from the repository
// root; every step of a release is executed in a detached checkout of the
// commit being released, and nothing is committed back.

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ARTIFACT_DIR, buildArtifact, cleanBuildOutputs } from './artifacts.mjs';
import { run } from './exec.mjs';
import { createGitHubClient } from './github.mjs';
import {
  changedPaths,
  checkout,
  commitSubject,
  commitsSince,
  commitsWithPaths,
  fetchTags,
  listTags,
  resolveCommit,
} from './git.mjs';
import { HOST_INFO, isHost } from './hosts.mjs';
import { computePlan } from './plan.mjs';
import { publishCommit } from './publish.mjs';
import {
  ReleaseError,
  compareVersions,
  hostTag,
  releaseVersionOfAnyTag,
  releaseVersionOfTag,
} from './semver.mjs';

const TOOLS = path.dirname(fileURLToPath(import.meta.url));

/**
 * The newest published release of one host, which that host's next version is
 * derived from.
 */
export function latestPublishedRelease(releases, host) {
  let best = null;
  for (const release of releases) {
    if (release.draft) {
      continue;
    }
    const version = releaseVersionOfTag(host, release.tag);
    if (!version) {
      continue;
    }
    if (!best || compareVersions(version, best.version) > 0) {
      best = { version, release };
    }
  }
  return best;
}

/**
 * The published release whose commit is closest to `HEAD`, whichever host it
 * belongs to. Used to start a host's train that has never released before
 * without replaying the whole history.
 */
async function newestPublishedRelease(cwd, releases) {
  let best = null;
  for (const release of releases) {
    if (release.draft || !releaseVersionOfAnyTag(release.tag)) {
      continue;
    }
    const distance = await commitsSince(cwd, release.sha);
    if (!best || distance < best.distance) {
      best = { release, distance };
    }
  }
  return best ? best.release : null;
}

/**
 * True when a commit is released even though it does not touch the host: a
 * manual run asks for that commit explicitly, and the bootstrap run of a
 * repository without releases gives each host its 0.1.0.
 */
export function includeUnrelated({ mode } = {}, bootstrap = false) {
  return bootstrap || mode === 'manual';
}

/**
 * The commits one run has to release: everything after the newest release of
 * this host for a push, or just the chosen commit for a manual run. A repository
 * without any release starts the train at the pushed HEAD, so the first version
 * needs no manual run and the old history is not replayed.
 */
export async function pendingCommits({ mode, manualSha, host, cwd, releases }) {
  if (mode === 'manual') {
    const sha = await resolveCommit(cwd, manualSha || 'HEAD');
    return {
      base: latestPublishedRelease(releases, host),
      commits: [
        { sha, subject: await commitSubject(cwd, sha), paths: await changedPaths(cwd, sha) },
      ],
      bootstrap: false,
    };
  }

  const base = latestPublishedRelease(releases, host);
  if (base) {
    const from = await resolveCommit(cwd, base.release.sha);
    return { base, commits: await commitsWithPaths(cwd, from, 'HEAD'), bootstrap: false };
  }

  const nearest = await newestPublishedRelease(cwd, releases);
  if (nearest) {
    const from = await resolveCommit(cwd, nearest.sha);
    return { base: null, commits: await commitsWithPaths(cwd, from, 'HEAD'), bootstrap: false };
  }

  const sha = await resolveCommit(cwd, 'HEAD');
  return {
    base: null,
    commits: [{ sha, subject: await commitSubject(cwd, sha), paths: await changedPaths(cwd, sha) }],
    bootstrap: true,
  };
}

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
  log(`Found ${tags.length} tag(s) and ${releases.length} release(s) on GitHub.`);

  const { base, commits, bootstrap } = await pendingCommits({
    mode: options.mode,
    manualSha: options.sha,
    host,
    cwd,
    releases,
  });
  log(
    base
      ? `Base ${label} release: ${base.release.tag} (${base.release.sha.slice(0, 7)}).`
      : bootstrap
        ? `No release yet: publishing this commit as the first ${label} version (0.1.0).`
        : `No ${label} release yet: starting after the newest release of the other host.`,
  );
  if (commits.length === 0) {
    log('Nothing to release: every commit on the branch is already published.');
    return;
  }

  const plan = computePlan({
    host,
    commits,
    tags,
    releases,
    // A manual run releases the chosen commit on purpose; a bootstrap run gives
    // each host its 0.1.0 release even when HEAD only changed the other one.
    includeUnrelated: includeUnrelated(options, bootstrap),
  });
  for (const commit of plan.ignored) {
    log(`skip ${commit.sha.slice(0, 7)} — no ${label} changes: ${commit.subject}`);
  }
  for (const entry of plan.entries) {
    log(`plan ${entry.sha.slice(0, 7)} ${entry.version} ${entry.action} — ${entry.subject}`);
  }
  if (plan.errors.length > 0) {
    throw new ReleaseError(`The ${label} release plan is invalid:\n- ${plan.errors.join('\n- ')}`);
  }
  if (plan.entries.length === 0) {
    log(`Nothing to release for ${label}.`);
    return;
  }
  if (options.dryRun) {
    log('Dry run: nothing was built or published.');
    return;
  }

  const artifactDir = path.join(cwd, ARTIFACT_DIR);
  let previousTag = base ? base.release.tag : null;

  for (const entry of plan.entries) {
    if (entry.action === 'skip') {
      log(`${entry.version} is already published for ${entry.sha.slice(0, 7)}; skipping.`);
      previousTag = hostTag(host, entry.version);
      continue;
    }

    log(`Releasing ${entry.sha.slice(0, 7)} as ${label} ${entry.version}.`);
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
      dir: artifactDir,
      previousTag,
      log,
    });
    previousTag = hostTag(host, entry.version);
  }

  log('Release run finished.');
}

function parseArguments(argv) {
  const options = { host: null, mode: 'push', sha: null, dryRun: false };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--host') {
      options.host = argv[index + 1];
      index += 1;
    } else if (flag === '--mode') {
      options.mode = argv[index + 1];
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
  if (!['push', 'manual'].includes(options.mode)) {
    throw new ReleaseError(`--mode must be "push" or "manual", got "${options.mode}".`);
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
