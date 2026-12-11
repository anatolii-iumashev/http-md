// What one host's release is: its tag, its release title, the single file it
// ships, the command that builds it, and the install line for its notes.
//
// The two hosts are released independently, one commit at a time, and always by
// hand: the maintainer picks the host and the commit in GitHub Actions.

export const HOSTS = ['vscode', 'obsidian'];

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

/** True for a host id this release tooling knows. */
export function isHost(host) {
  return HOSTS.includes(host);
}
