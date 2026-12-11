// The release train: plan the pending commits, build each one in isolation and
// publish it.
//
// Usage: node scripts/release/run.mjs --mode push|manual [--sha <sha>] [--dry-run]
//
// Environment: GITHUB_TOKEN, GITHUB_REPOSITORY, and a checkout of the whole
// history (fetch-depth: 0). The script is expected to run from the repository
// root; every step of a release is executed in a detached checkout of the
// commit being released, and nothing is committed back.

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ARTIFACT_DIR, cleanBuildOutputs, collectArtifacts, verifyArtifacts } from './artifacts.mjs';
import { run } from './exec.mjs';
import { createGitHubClient } from './github.mjs';
import { checkout, commitSubject, commitsBetween, fetchTags, listTags, resolveCommit } from './git.mjs';
import { computePlan } from './plan.mjs';
import { publishCommit } from './publish.mjs';
import { ReleaseError, compareVersions, tagOfVersion, versionOfTag } from './semver.mjs';

const TOOLS = path.dirname(fileURLToPath(import.meta.url));

/** The newest published release, which the next version is derived from. */
export function latestPublishedRelease(releases) {
  let best = null;
  for (const release of releases) {
    if (release.draft) {
      continue;
    }
    const version = versionOfTag(release.tag);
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
 * The commits one run has to release: everything after the last published
 * release for a push, or just the chosen commit for a manual run. A push to a
 * repository without any release starts the train at the pushed HEAD, so the
 * first version needs no manual run and the old history is not replayed.
 */
export async function pendingCommits({ mode, manualSha, cwd, releases }) {
  if (mode === 'manual') {
    const sha = await resolveCommit(cwd, manualSha || 'HEAD');
    return {
      base: latestPublishedRelease(releases),
      commits: [{ sha, subject: await commitSubject(cwd, sha) }],
      bootstrap: false,
    };
  }
  const base = latestPublishedRelease(releases);
  if (!base) {
    const sha = await resolveCommit(cwd, 'HEAD');
    return {
      base: null,
      commits: [{ sha, subject: await commitSubject(cwd, sha) }],
      bootstrap: true,
    };
  }
  const from = await resolveCommit(cwd, base.release.sha);
  return {
    base,
    commits: await commitsBetween(cwd, from, 'HEAD'),
    bootstrap: false,
  };
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  const cwd = process.cwd();
  const log = (message) => console.log(`[release] ${message}`);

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
    cwd,
    releases,
  });
  log(
    base
      ? `Base release: ${base.release.tag} (${base.release.sha.slice(0, 7)}).`
      : bootstrap
        ? 'No release yet: publishing this commit as the first version (0.1.0).'
        : 'No published release: releasing the chosen commit.',
  );
  if (commits.length === 0) {
    log('Nothing to release: every commit on the branch is already published.');
    return;
  }

  const plan = computePlan({ commits, tags, releases });
  for (const entry of plan.entries) {
    log(`plan ${entry.sha.slice(0, 7)} ${entry.version} ${entry.action} — ${entry.subject}`);
  }
  if (plan.errors.length > 0) {
    throw new ReleaseError(`The release plan is invalid:\n- ${plan.errors.join('\n- ')}`);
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
      previousTag = tagOfVersion(entry.version);
      continue;
    }

    log(`Releasing ${entry.sha.slice(0, 7)} as ${entry.version}.`);
    await checkout(cwd, entry.sha);
    await cleanBuildOutputs(cwd);
    await run('node', [path.join(TOOLS, 'prepare-release.mjs'), entry.version], { cwd });
    await run('npm', ['ci'], { cwd });
    await run('npm', ['run', 'check'], { cwd });
    await run('npm', ['run', 'package:vscode'], { cwd });
    await run('npm', ['run', 'build:obsidian'], { cwd });

    const artifacts = await collectArtifacts({ root: cwd, version: entry.version });
    const report = await verifyArtifacts({ root: cwd, version: entry.version });
    log(
      `Artifacts verified: ${path.basename(artifacts.vsix)} (${report.vsix.size} bytes), ` +
        `${path.basename(artifacts.zip)} (${report.zip.size} bytes).`,
    );

    await publishCommit({
      client,
      sha: entry.sha,
      version: entry.version,
      dir: artifactDir,
      previousTag,
      log,
    });
    previousTag = tagOfVersion(entry.version);
  }

  log('Release run finished.');
}

function parseArguments(argv) {
  const options = { mode: 'push', sha: null, dryRun: false };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--mode') {
      options.mode = argv[index + 1];
      index += 1;
    } else if (flag === '--sha') {
      options.sha = argv[index + 1];
      index += 1;
    } else if (flag === '--dry-run') {
      options.dryRun = true;
    }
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
