# http-md — development

The RFC and product description are in
[../../docs/rfc/archive/mvp/rfc.md](../../docs/rfc/archive/mvp/rfc.md); the user docs are in
[README.md](README.md). This file covers how to build and run the VS Code extension. The sibling
Obsidian plugin is in [`../obsidian`](../obsidian/README.md).

## Requirements

- Node.js 18+ (tested on 22)
- VS Code 1.85+
- Obsidian 1.5+ on desktop (optional, for the Obsidian plugin)

## Quick start

From this folder:

```bash
npm install
npm run build        # dist/extension.js
npm test             # parser, executor, response and activation tests
npm run typecheck    # tsc --noEmit
npm run check        # typecheck + tests + build
```

From the repository root, the same scripts work for this workspace and `npm run check` also runs
the Obsidian package:

```bash
npm install
npm run check:vscode
npm run check        # VS Code + Obsidian
```

Running in VS Code: open **`includes/vs-code`** as the folder and press **F5** ("Run Extension").
An Extension Development Host window opens; open `samples/demo.md` there — a "▶ Send" CodeLens
appears above every block. (The repository root is the npm workspace, not the extension, so F5
there has no extension host.)

`npm run package` builds `dist/http-md-<version>.vsix`; from the repository root the same command
writes `includes/vs-code/dist/http-md-<version>.vsix`. Install with `make install-vscode` (root)
or `code --install-extension dist/http-md-<version>.vsix`.

## Releases

Publishing is automated but manual: start **Actions → release vscode** (or **release both**) for one
commit, and it becomes a GitHub Release with `http-md-vscode-X.Y.Z.vsix`, tagged `vscode-vX.Y.Z`.
Nothing is published on push. The Obsidian plugin has its own action, its own tag and its own
number, so a change under `includes/obsidian` never moves the extension's version.

A normal commit bumps the extension's patch; add `[minor]` or `[major]` to the commit subject to
raise its minor or major (`[minor]` and `[major]` together are rejected).

The version in `package.json` is a base version, not the release version: CI computes the tag,
writes the version into a throwaway checkout with
`scripts/release/prepare-release.mjs vscode <X.Y.Z>` and never commits it back. Do not bump
`version` by hand for a release.

To reproduce a release locally, from the repository root:

```bash
make release-local HOST=vscode VERSION=0.1.2   # prepares the version, npm ci, npm run check, the VSIX
```

The VSIX lands in `build/release/`; `make release-local` prints the `git checkout` line that
reverts the temporary version bump. The full contract is in
[../../docs/specs/release-automation.md](../../docs/specs/release-automation.md).

## Structure

```
src/
  parser/           pure TS without vscode — tested in plain Node
    tokenizer.ts    shell-like tokenizer (quotes, \, unquoted JSON)
    httpie.ts       HTTPie dialect: http METHOD URL header:value key=value key:=json key==q
    rest.ts         REST Client dialect: METHOD URL + headers + body, ### separator
    markdown.ts     finds fenced blocks, nested fences included
    index.ts        dialect selection (auto/httpie/rest) and block parsing
  execute/
    index.ts        executes through the engine picked by ExecutionOptions
    native.ts       built-in client on node:http/https (gzip, br, redirects, TLS)
    httpieCli.ts    runs `http` without shell:true
  variables.ts      ${env:}, ${secret:}, {{name}} (.env.http-md / .env / env block)
  requests.ts       which requests a document has + cache keyed by document version
  render.ts         response formatting, ghost line, secret masking
  display.ts        response tabs (read-only in-memory documents), ghost text, repeat CodeLens, status bar
  lenses.ts         request CodeLensProvider
  commands.ts       send / sendAtCursor / repeat / openRequestSource / clear / openLastResponse commands
  extension.ts      activate()
syntaxes/           TextMate grammars for httpie, rest and the response tab
samples/            demo files
tests/              node:test + VS Code API stub
dist/               build output (in .gitignore)
```

The build uses esbuild and produces a single bundle, `dist/extension.js`. `src/` is in git,
`dist/` is not. `src/parser`, `src/execute` and `src/render` stay free of `vscode` imports; the
sibling Obsidian package reuses them unchanged and keeps only its discovery/variables adapters
local.

## What 0.1 implements

- Markdown blocks `http`, `rest`, `httpie` (list configurable) → "▶ Send" CodeLens.
- `.http`, `.rest`, `.httpie` files; in `.http` the dialect is detected per `###` block.
- HTTPie syntax: `header:value`, `key=value`, `key:=json`, `key==query`, `\` continuations,
  `#` comments, `:3000/path` shorthands, `-a/--auth`, `--form`, `--json`.
- REST Client syntax: `METHOD URL`, headers, body after a blank line, `###`,
  `# @name`.
- Variables `${env:NAME}`, `${secret:NAME}`, `{{name}}` from `.env.http-md` / `.env` /
  a Markdown `env` block. Secret values are masked in the output.
- Two engines: `native` (default, nothing to install) and `httpie-cli`.
- Output: the response opens in a separate tab (`http-md-response`, a read-only document served
  by a `TextDocumentContentProvider` with soft wrapping) — "↻ Repeat request", "Go to request"
  and "Save response as…" CodeLenses/buttons in the tab title, `⌘⌥R` / `Ctrl+Alt+R` for repeat
  and `⌘⇧S` / `Ctrl+Shift+S` for saving in a response tab. The document has no file behind it,
  so it is never dirty and closing it asks nothing; repeating a request replaces its content.
  The grammar highlights the request line, redirects, status line, headers and an embedded
  JSON/HTML body. A copy reaches the disk only through "Save response as…", with a suggested
  `<timestamp>.<json|html|txt|…>` name; the extension never creates a file on its own. Plus a
  ghost line with status and time, and the full `http-md` log. The mode is set by
  `httpMd.resultDisplay`. The last request's status is in the status bar.
- Restricted Mode: sending is disabled.

## 0.1 limitations (same as the RFC)

- No `@file`, multipart, streaming, request chaining, or OAuth.
- A Markdown preview widget — in 0.2.
- The `httpie`/`rest` language grammars are registered statically (VS Code cannot
  unregister `contributes.languages` at runtime). The `register*Language` settings control
  whether the CodeLens is shown in files of the corresponding type.
- `http` fence highlighting comes from REST Client, if installed; the extension does not
  register its own `http` language (deliberately, see RFC §7).

## Variables and secrets

`.env.http-md` (or `.env`):

```
BASE_URL=https://api.example.com
TOKEN=...
```

In a request: `{{BASE_URL}}` substitutes the value, `${env:HOME}` takes a process variable,
and `${secret:apiToken}` reads a value from VS Code SecretStorage (`httpMd` does not show it
in the output and masks it as `***`).

## Obsidian plugin

The plugin is the sibling npm workspace in [`../obsidian`](../obsidian/README.md). It bundles
`main.js` from its own `src/main.ts` (with `obsidian` and Node.js built-ins external) and reuses
this package's `src/parser`, `src/execute` and `src/render`.

From the repository root:

```bash
npm run build:obsidian        # includes/obsidian/dist/http-md-<version>/
npm run test:obsidian         # host-neutral runner/path/source tests
npm run typecheck:obsidian
npm run check:obsidian        # typecheck + tests + build
```

Install and manual verification are described in
[../obsidian/README.md](../obsidian/README.md): copy
`../obsidian/dist/http-md-<version>/` into a test vault's `.obsidian/plugins/http-md`, enable the
plugin and check Reading view, the cursor command and the response actions. Versioned build
folders and test bundles under `includes/obsidian/dist/` are git-ignored, and the extension VSIX
contains only this package.
