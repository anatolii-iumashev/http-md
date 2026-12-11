// What one host's release is: its tag, its release title, the single file it
// ships, the command that builds it, and the repository paths that feed it.
//
// The two hosts are released independently: separate workflows, separate tags,
// separate version numbers and one asset per release. Shared code lives in the
// VS Code workspace but is bundled into the Obsidian plugin too, so a change
// there releases both hosts.

export const HOSTS = ['vscode', 'obsidian'];

/**
 * Paths whose change is compiled into both hosts. The Obsidian package imports
 * the parser, executors and response formatter from `includes/vs-code/src`, so
 * a change there is a change to both bundles.
 */
export const SHARED_PATHS = [
  'includes/vs-code/src/parser/',
  'includes/vs-code/src/execute/',
  'includes/vs-code/src/render.ts',
];

/** Root files that feed both builds: dependencies and workspace scripts. */
export const SHARED_ROOT_FILES = ['package.json', 'package-lock.json'];

export const HOST_INFO = {
  vscode: {
    id: 'vscode',
    label: 'VS Code',
    /** The tag a release of this host creates, without the version. */
    tagPrefix: 'vscode',
    releaseTitle: (version) => `http-md VS Code ${version}`,
    artifactName: (version) => `http-md-vscode-${version}.vsix`,
    /** Commands that build the installable file, run from the repository root. */
    build: [['npm', ['run', 'package:vscode']]],
    installLines: (version) => [
      `Download \`http-md-vscode-${version}.vsix\` and install it:`,
      '',
      `\`code --install-extension http-md-vscode-${version}.vsix\``,
    ],
  },
  obsidian: {
    id: 'obsidian',
    label: 'Obsidian',
    tagPrefix: 'obsidian',
    releaseTitle: (version) => `http-md Obsidian ${version}`,
    artifactName: (version) => `http-md-obsidian-${version}.zip`,
    build: [['npm', ['run', 'build:obsidian']]],
    installLines: (version) => [
      `Download \`http-md-obsidian-${version}.zip\` and unpack it into`,
      '`<vault>/.obsidian/plugins/` so that `.obsidian/plugins/http-md/manifest.json` exists,',
      `then enable **http-md** in Settings → Community plugins.`,
    ],
  },
};

/** True for a host id this release train knows. */
export function isHost(host) {
  return HOSTS.includes(host);
}

/**
 * The hosts a commit affects, from the paths it changes. A path outside both
 * host workspaces (documentation, workflows, the release tools themselves)
 * affects neither: those commits release nothing.
 *
 * @param {string[]} paths repository-relative paths, as reported by git
 * @returns {Array<'vscode'|'obsidian'>} hosts, in {@link HOSTS} order
 */
export function hostsForPaths(paths) {
  const affected = new Set();
  for (const raw of paths ?? []) {
    const file = String(raw).trim();
    if (!file) {
      continue;
    }
    if (isSharedPath(file)) {
      affected.add('vscode');
      affected.add('obsidian');
    } else if (file.startsWith('includes/vs-code/')) {
      affected.add('vscode');
    } else if (file.startsWith('includes/obsidian/')) {
      affected.add('obsidian');
    }
  }
  return HOSTS.filter((host) => affected.has(host));
}

function isSharedPath(file) {
  if (SHARED_ROOT_FILES.includes(file)) {
    return true;
  }
  return SHARED_PATHS.some((shared) =>
    shared.endsWith('/') ? file.startsWith(shared) : file === shared,
  );
}
