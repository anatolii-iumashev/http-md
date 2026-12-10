---
title: "Testing and build"
status: done
completed: 2026-12-10
rfc: ../rfc/archive/mvp/rfc.md
---

# Spec: Testing and build

The repository is one npm workspace with two independently built packages. This document lists the
commands, test inventory and verification loops that define "done" for a change.

Sources: [package.json](../../package.json), [Makefile](../../Makefile),
[vs-code/scripts/build.mjs](../../includes/vs-code/scripts/build.mjs),
[obsidian/scripts/build.mjs](../../includes/obsidian/scripts/build.mjs),
[AGENTS.md](../../AGENTS.md).

## 1. Workspace

```
includes/vs-code   VS Code extension: src/, tests/, syntaxes/, samples/, scripts/
includes/obsidian  Obsidian plugin: src/, tests/, scripts/, manifest.json, styles.css
docs/              RFCs (decision history) and specs (current behavior)
```

Both packages use strict TypeScript, esbuild and `node:test`; `vscode` (VS Code) and `obsidian`
plus Node built-ins (Obsidian) are external. `dist/` is git-ignored in both packages.

## 2. Root commands

| Command | Purpose |
| :--- | :--- |
| `npm install` | Install both workspaces |
| `npm run check` | `check:vscode` then `check:obsidian` |
| `npm run check:vscode` | Typecheck, test and build the extension |
| `npm run check:obsidian` | Typecheck, test and build the plugin |
| `npm run build:vscode` | Bundle `includes/vs-code/dist/extension.js` |
| `npm run build:obsidian` | Build `includes/obsidian/dist/http-md-<version>/` |
| `npm run watch` | esbuild watch for the extension |
| `npm run typecheck:vscode` / `:obsidian` | `tsc --noEmit` |
| `npm run test:vscode` / `:obsidian` | Build tests, then `node --test dist/tests/*.test.js` |
| `npm run package` / `package:vscode` | Build `includes/vs-code/dist/http-md-<version>.vsix` |

Make targets wrap the same work:

| Target | Effect |
| :--- | :--- |
| `make build` | Both packages |
| `make build-vscode` / `build-obsidian` | One package |
| `make install-vscode` | Package and install the newest VSIX with the `code` CLI |
| `make install-obsidian VAULT=/path` | Build and copy the plugin into `<vault>/.obsidian/plugins/http-md` |
| `make install` | VS Code always; Obsidian too when `VAULT` is set |
| `make list` | List built VSIX files and Obsidian version folders |

## 3. Test inventory

Tests are plain `node:test`; the VS Code suite uses a hand-written VS Code API stub
(`tests/vscode-stub.ts`) instead of a test framework or a real editor. The Obsidian suite never
imports `obsidian`, so it needs no app.

### VS Code — 21 tests

| File | Tests | Covers |
| :--- | :--- | :--- |
| [tests/parser.test.ts](../../includes/vs-code/tests/parser.test.ts) | 14 | HTTPie method/URL/headers, JSON and form bodies, query, unquoted JSON, shorthand URL, Basic auth, several commands, comments, REST `###` and `@name`, per-block auto detection, nested fences, `env` label, continuations and quotes |
| [tests/execute.test.ts](../../includes/vs-code/tests/execute.test.ts) | 5 | Native GET with JSON, redirect + gzip, POST body/query, 500 severity, `maskSecrets` |
| [tests/activation.test.ts](../../includes/vs-code/tests/activation.test.ts) | 1 | CodeLens → Send → ghost text end to end |
| [tests/response-tab.test.ts](../../includes/vs-code/tests/response-tab.test.ts) | 1 | Read-only response tab, in-place repeat, save, close/reopen |

### Obsidian — 17 tests

| File | Tests | Covers |
| :--- | :--- | :--- |
| [tests/discovery.test.ts](../../includes/obsidian/tests/discovery.test.ts) | 4 | Mixed dialects and absolute lines, cursor selection, identity re-identification, note env |
| [tests/runner.test.ts](../../includes/obsidian/tests/runner.test.ts) | 5 | Note env precedence and masking, env-file fallback, latest-run-wins, Repeat re-reads the note, missing variables send nothing |
| [tests/source.test.ts](../../includes/obsidian/tests/source.test.ts) | 4 | Section-line resolution, edited request, moved block, removed block |
| [tests/vault-path.test.ts](../../includes/obsidian/tests/vault-path.test.ts) | 4 | `.env` default, absolute/traversal rejection, normalization, save default |

A change to `includes/vs-code/src/parser`, `src/execute` or `src/render` affects both hosts and must
keep both suites green. The Obsidian discovery and variable adapters mirror
`src/requests.ts` and `src/variables.ts`; change them together.

## 4. Manual verification — VS Code

A build alone is not acceptance. After a change that affects the extension:

```bash
npm run check
make install-vscode          # package + code --install-extension
```

Reload the VS Code window, then verify:

1. `includes/vs-code/samples/demo.md` shows a `▶ Send` lens above the `httpie`, `http` and `rest`
   blocks; the REST block shows two lenses.
2. Sending round-trips to httpbin and opens a response tab with status, headers, body and timing.
3. The response tab is read-only, is never dirty, and closes without a prompt.
4. Repeat updates the same tab; Go to request returns to the correct line.
5. Save response as… offers `response-<timestamp>.<ext>` and writes only after confirmation.
6. Editing the request and repeating sends the new text.
7. A `.http` file with REST and HTTPie blocks separated by `###` shows one lens per request.
8. Restricted Mode (untrusted workspace) refuses to send with a warning.
9. Toggling `httpMd.resultDisplay` to `ghost` and `output` changes where the result appears.

## 5. Manual verification — Obsidian

```bash
npm run check:obsidian
npm run build:obsidian
make install-obsidian VAULT=/path/to/test-vault
```

Enable **http-md** in Settings → Community plugins, then verify in a note:

````markdown
```env
BASE_URL=https://httpbin.org
TOKEN=note-token
```

```httpie
http GET {{BASE_URL}}/get Accept:application/json
http GET {{BASE_URL}}/status/404
```

```rest
GET {{BASE_URL}}/headers
Authorization: Bearer {{TOKEN}}
```
````

1. Reading view shows the source and one Send button per request.
2. Clicking a button opens the response in the right sidebar with status, headers, body, time and
   size; the token is masked and a 404 is shown as a response, not an error.
3. `Send request at cursor` works in Source mode and Live Preview; outside a block it shows a
   Notice and sends nothing.
4. Editing a request and pressing Repeat sends the new text.
5. Go to request opens the note at the request; Copy response copies exactly the visible text.
6. Save response offers `http-md-responses/<timestamp>.<ext>`; `../` and absolute paths are
   rejected; an existing file is not overwritten.
7. Removing the note `env` block and adding `<vault>/.env` keeps `{{BASE_URL}}` working;
   `${secret:TOKEN}` produces a clear error and sends nothing.
8. An invalid block shows an error and no active button.
9. Closing and reopening the view restores the last response; disabling and enabling the plugin
   does not duplicate commands or buttons.

## 6. Build artifacts and versions

- VS Code: `dist/extension.js`, `dist/tests/`, `dist/http-md-<version>.vsix` (all ignored). The
  version comes from `includes/vs-code/package.json` and is bumped there for a packaged release.
- Obsidian: `dist/http-md-<manifest version>/` and `dist/tests/` (ignored). Bump `manifest.json`
  and `package.json` together; the build exits when they differ. `versions.json` maps the plugin
  version to `minAppVersion`.
- The VSIX contains neither the Obsidian package nor sources/tests; see
  [vs-code-host.md](vs-code-host.md) §8.

## 7. Reporting

A change is done when `npm run check` is green, the relevant package is installed into its real
app, the manual list above is walked for the touched feature, and the specs in this folder match
the behavior. If an install or manual check cannot be performed (no `code` CLI, no Obsidian vault),
state that explicitly instead of treating the green build as proof.
