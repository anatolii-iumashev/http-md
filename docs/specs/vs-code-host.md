---
title: "VS Code host"
status: done
completed: 2026-12-10
rfc: ../rfc/archive/mvp/rfc.md
---

# Spec: VS Code host

The VS Code extension is the reference host: it executes Markdown blocks and standalone request
files, shows responses in editor tabs, and adds the Trusted Workspace gate.

Sources: [extension.ts](../../includes/vs-code/src/extension.ts),
[lenses.ts](../../includes/vs-code/src/lenses.ts),
[commands.ts](../../includes/vs-code/src/commands.ts),
[display.ts](../../includes/vs-code/src/display.ts),
[config.ts](../../includes/vs-code/src/config.ts),
[package.json](../../includes/vs-code/package.json).

## 1. Package and activation

| Field | Value |
| :--- | :--- |
| Extension id | `aiiddqd.http-md` |
| Version | `0.1.0` (base version; each release rewrites it — see [release-automation.md](release-automation.md)) |
| VS Code engine | `^1.85.0` |
| Main bundle | `dist/extension.js` (esbuild, `vscode` external) |

Activation events: `onLanguage:markdown`, `onLanguage:httpie`, `onLanguage:rest`, and
`workspaceContains:**/*.http`, `**/*.rest`, `**/*.httpie`.

On activation the extension:

- creates one `Renderer` (response tabs, ghost lines, output channel, status bar);
- registers a CodeLens provider for `markdown`;
- registers a CodeLens provider for `**/*.http`, and for `**/*.rest` / `**/*.httpie` when
  `httpMd.registerRestLanguage` / `httpMd.registerHttpieLanguage` is on;
- registers the `Renderer` as the CodeLens provider for the `http-md-response` language;
- refreshes request lenses and status-bar visibility when `httpMd` configuration changes, and
  clears a document's ghost lines when it is edited;
- re-applies ghost decorations when the set of visible editors changes;
- registers the commands in §3.

The file-lens filters are built once at activation. Toggling `registerRestLanguage` or
`registerHttpieLanguage` therefore takes effect after the extension host reloads. Those settings
do not unregister language contributions — VS Code cannot unregister `contributes.languages` at
runtime — they only stop the request CodeLens in those files.

## 2. Languages and grammars

| Contribution | Detail |
| :--- | :--- |
| `httpie` | Owns `.httpie`, TextMate grammar |
| `rest` | Owns `.rest`, TextMate grammar |
| `http-md-response` | Response tabs only, TextMate grammar |
| `http` | Deliberately **not** registered, to avoid colliding with REST Client |

Markdown `http` fence highlighting comes from whichever extension owns the `http` language (for
example REST Client); execution does not depend on highlighting. `.http` files get the CodeLens
through the file glob regardless of their language id.

## 3. Commands and keybindings

| Command | Title | Default key | Behavior |
| :--- | :--- | :--- | :--- |
| `httpMd.send` | Send request | — | Send the request at `(uri, startLine)`; used by the CodeLens |
| `httpMd.sendAtCursor` | Send request at cursor | `⌘⌥R` / `Ctrl+Alt+R` | Send the request containing the cursor; in a response tab, repeat instead |
| `httpMd.repeatResponse` | Repeat request | `⌘⌥R` / `Ctrl+Alt+R` in a response tab | Re-read and resend the tab's source request |
| `httpMd.openRequestSource` | Go to request | — | Open the source at the request |
| `httpMd.saveResponse` | Save response as… | `⌘⇧S` / `Ctrl+Shift+S` in a response tab | Write a copy where the user chooses |
| `httpMd.openLastResponse` | Open last response | — | Reveal the last response tab or the channel |
| `httpMd.showOutput` | Show request log | — | Reveal the `http-md` channel |
| `httpMd.clearResults` | Clear results | — | Clear channel, ghosts, tabs and status |

Repeat, Go to request and Save also appear as editor-title buttons of a response tab. Send at
cursor is in the editor context menu.

When `httpMd.send` is invoked, the target is the request whose start line matches, otherwise the
request whose line range contains that line, otherwise the first request in the document. This
makes a stale CodeLens from before an edit fall back to the first request rather than fail.

## 4. CodeLens

One `▶ Send` lens is placed on the first line of every parsed request:

- single request: `▶ Send · GET example.com/users`;
- several requests: `▶ Send 1 · …`, `▶ Send 2 · …`;
- a named REST request: `▶ Send · "create user"`.

The URL has its scheme stripped and is cut to 60 characters. The tooltip is the full
`METHOD URL`. `httpMd.showCodeLens: false` hides these request lenses; it does not hide the
Repeat/Go to request lenses inside response tabs.

## 5. Settings

| Setting | Default | Description |
| :--- | :--- | :--- |
| `httpMd.executionMode` | `native` | `native` built-in client or `httpie-cli` |
| `httpMd.showCodeLens` | `true` | Request lenses |
| `httpMd.resultDisplay` | `editor` | `editor`, `ghost` or `output` |
| `httpMd.timeoutMs` | `30000` | Request timeout, minimum 1000 |
| `httpMd.followRedirects` | `true` | Follow redirects |
| `httpMd.verifyTls` | `true` | Verify certificates |
| `httpMd.httpieCliPath` | `http` | CLI executable |
| `httpMd.fenceLabels` | `["http","rest","httpie","bash","sh","shell","zsh"]` | Markdown labels treated as requests; shell labels are read as scripts |
| `httpMd.httpDialect` | `auto` | Dialect for `http` label / `.http` files |
| `httpMd.registerHttpieLanguage` | `true` | Request lens in `.httpie` files |
| `httpMd.registerRestLanguage` | `true` | Request lens in `.rest` files |
| `httpMd.envFiles` | `[".env.http-md",".env"]` | Workspace-root variable files |
| `httpMd.showStatusBar` | `true` | Last request status in the status bar |

Settings are read at send time except the file-lens registration described in §1. A `httpMd`
configuration change refreshes CodeLens and restores or hides the status item.

## 6. Security

- `httpMd.send`, `sendAtCursor` and therefore Repeat refuse to run when
  `workspace.isTrusted` is false and show a warning telling the user to trust the workspace.
- Nothing runs automatically on open, render or configuration change.
- The HTTPie CLI is spawned with an argument array and `shell: false`.
- Secret values are masked in the formatted response ([variables.md](variables.md)).
- The response tab is an in-memory read-only document; the extension writes to disk only through
  Save response.

## 7. Compatibility

- **REST Client (`humao.rest-client`)** — no conflict: REST Client highlights `.http`, http-md
  adds the Send lens and does not claim the `http` language id.
- **HTTPie Client** — if it owns `.httpie`, turn off `httpMd.registerHttpieLanguage` to avoid a
  duplicate button; http-md keeps working in Markdown.
- **Other editors/hosts** — the response language is local to the extension; nothing else depends
  on it.

## 8. Packaging

`npm run package` builds `dist/http-md-<version>.vsix` with `@vscode/vsce` and `--no-dependencies`.
`.vscodeignore` keeps sources, tests, scripts, samples, maps, `node_modules`, the development
documentation and the Obsidian package out; the installed extension contains the bundle, grammars,
language configurations and manifest. `dist/` is git-ignored.

## 9. Limitations

- No Markdown-preview send button; requests run from the editor.
- No `@file`, multipart, streaming, request chaining or OAuth.
- No request history or collections.
- Restricted Mode blocks sending entirely.
- `.http` highlighting depends on another extension; the extension only provides execution.

## Acceptance tests

- [tests/activation.test.ts](../../includes/vs-code/tests/activation.test.ts) — activation,
  CodeLens, Send, ghost text.
- [tests/response-tab.test.ts](../../includes/vs-code/tests/response-tab.test.ts) — response tab
  lifecycle and save.
- [tests/parser.test.ts](../../includes/vs-code/tests/parser.test.ts) — discovery as used by the
  lenses.
- Manual: [testing-and-build.md](testing-and-build.md).
