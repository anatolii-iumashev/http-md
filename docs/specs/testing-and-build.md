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
scripts/release    release trains: version maths, version writer, ZIP, artifacts, GitHub API
docs/              RFCs (decision history) and specs (current behavior)
```

Both packages use strict TypeScript, esbuild and `node:test`; `vscode` (VS Code) and `obsidian`
plus Node built-ins (Obsidian) are external. `dist/` is git-ignored in both packages.

## 2. Root commands

| Command | Purpose |
| :--- | :--- |
| `npm install` | Install both workspaces |
| `npm run check` | Everything a release gate runs: `check:release`, `check:vscode`, `check:obsidian` |
| `npm run check:release` / `test:release` | Release-train tests (`node --test scripts/release/tests/*.test.mjs`) |
| `npm run check:vscode` | Typecheck, test and build the extension |
| `npm run check:obsidian` | Typecheck, test and build the plugin |
| `npm run build:vscode` | Bundle `includes/vs-code/dist/extension.js` |
| `npm run build:obsidian` | Build `includes/obsidian/dist/http-md-<version>/` |
| `npm run watch` | esbuild watch for the extension |
| `npm run typecheck:vscode` / `:obsidian` | `tsc --noEmit` |
| `npm run test:vscode` / `:obsidian` | Build tests, then `node --test dist/tests/*.test.js` |
| `npm run package` / `package:vscode` | Build `includes/vs-code/dist/http-md-<version>.vsix` |
| `npm run release:prepare -- <host> X.Y.Z` | Write one host's version into the version files (temporary, CI use) |
| `npm run release:package -- <host> X.Y.Z` | Build, move and verify one host's artifact into `build/release/` |
| `npm run release:collect -- <host> X.Y.Z` | Move the built VSIX or build the Obsidian ZIP into `build/release/` |
| `npm run release:verify -- <host> X.Y.Z` | Read one host's artifact back and check its structure |
| `npm run release:plan -- --host <host>` | Release one commit for one host; run by its workflow |

Make targets wrap the same work:

| Target | Effect |
| :--- | :--- |
| `make build` | Both packages |
| `make build-vscode` / `build-obsidian` | One package |
| `make release-local HOST=vscode VERSION=x.y.z` | Prepare, `npm ci`, `npm run check`, that host's artifact in `build/release/` (no `HOST` builds both) |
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

### Obsidian — 28 tests

| File | Tests | Covers |
| :--- | :--- | :--- |
| [tests/discovery.test.ts](../../includes/obsidian/tests/discovery.test.ts) | 4 | Mixed dialects and absolute lines, cursor selection, identity re-identification, note env |
| [tests/highlight.test.ts](../../includes/obsidian/tests/highlight.test.ts) | 11 | Highlight model, exact text preservation, body grammar selection, plain/binary/oversized bodies, raw HTTPie, masking, generation IDs |
| [tests/runner.test.ts](../../includes/obsidian/tests/runner.test.ts) | 5 | Note env precedence and masking, env-file fallback, latest-run-wins, Repeat re-reads the note, missing variables send nothing |
| [tests/source.test.ts](../../includes/obsidian/tests/source.test.ts) | 4 | Section-line resolution, edited request, moved block, removed block |
| [tests/vault-path.test.ts](../../includes/obsidian/tests/vault-path.test.ts) | 4 | `.env` default, absolute/traversal rejection, normalization, save default |

A change to `includes/vs-code/src/parser`, `src/execute` or `src/render` affects both hosts and must
keep both suites green. The Obsidian discovery and variable adapters mirror
`src/requests.ts` and `src/variables.ts`; change them together.

### Release tooling — 69 tests

Plain `node:test` on `.mjs` modules, no build step, no network: git, the GitHub API and the
command runner are faked at their seams. Each host is released separately, so most fixtures name one.

| File | Tests | Covers |
| :--- | :--- | :--- |
| [scripts/release/tests/semver.test.mjs](../../scripts/release/tests/semver.test.mjs) | 8 | Strict `X.Y.Z` parsing, shared and per-host tag helpers, legacy tags, ordering, `[minor]`/`[major]`, patch by default |
| [scripts/release/tests/hosts.test.mjs](../../scripts/release/tests/hosts.test.mjs) | 3 | Per-host tag prefix, release title and artifact name; one file per host |
| [scripts/release/tests/plan.test.mjs](../../scripts/release/tests/plan.test.mjs) | 15 | One commit per run: first release `0.1.0`, independent numbering, marker bumps, skip a published commit, resume a draft, conflicts, both markers |
| [scripts/release/tests/prepare-release.test.mjs](../../scripts/release/tests/prepare-release.test.mjs) | 10 | One host's version files only, byte-stable rewrite, `minAppVersion` history, idempotency, inconsistency refusals |
| [scripts/release/tests/zip.test.mjs](../../scripts/release/tests/zip.test.mjs) | 5 | CRC-32, store/deflate round trip, determinism, corrupted input |
| [scripts/release/tests/artifacts.test.mjs](../../scripts/release/tests/artifacts.test.mjs) | 9 | One asset per host: VSIX and ZIP naming/structure, version checks, source maps and sources excluded |
| [scripts/release/tests/github.test.mjs](../../scripts/release/tests/github.test.mjs) | 8 | REST client: headers, pagination, draft body, binary upload, notes, error mapping |
| [scripts/release/tests/publish.test.mjs](../../scripts/release/tests/publish.test.mjs) | 8 | Draft → upload → verify → publish per host, two releases on one commit, skip/resume, published releases never rewritten, notes |
| [scripts/release/tests/git.test.mjs](../../scripts/release/tests/git.test.mjs) | 3 | Tags (peeled), one commit's subject, resolving and checking out a revision |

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
10. In light and dark themes the request line, status, redirects, headers and metadata are visually
    distinct from the body, and a JSON body renders as a tree while an HTML body is
    code-highlighted. A body containing `<img>`, `<script>`, Markdown links or fence-like lines
    stays inactive text.
11. A plain/CSV or oversized body keeps the HTTP lines highlighted while the body stays plain, and
    a failed request/Prism load never empties the view or shows a Notice.
12. Sending two requests quickly leaves the newest response and its highlight in the view; Copy
    response and Save response still produce exactly the formatted text.
13. Selecting response text and copying it works; per-section Copy, per-header Copy and per-JSON
    value Copy put the expected text on the clipboard. Folding Headers and Body hides their
    content; Expand all / Collapse all work on a JSON body.
14. Find (and Ctrl/Cmd+F with the view focused) counts matches, Enter/Shift+Enter step with
    wrap-around, a match inside a folded section opens it, and Escape clears the highlights.

## 6. Build artifacts and versions

- VS Code: `dist/extension.js`, `dist/tests/`, `dist/http-md-<version>.vsix` (all ignored). The
  version comes from `includes/vs-code/package.json`.
- Obsidian: `dist/http-md-<manifest version>/` and `dist/tests/` (ignored). `manifest.json` and
  `package.json` must agree — the build exits when they differ. `versions.json` maps the plugin
  version to `minAppVersion`.
- Release: `build/release/http-md-vscode-X.Y.Z.vsix` and
  `build/release/http-md-obsidian-X.Y.Z.zip` (ignored), assembled from the two builds above.
- The version in every manifest is the **base** version (`0.1.0`); a release writes the computed
  version into a temporary checkout only. Do not bump versions for a release — see
  [release-automation.md](release-automation.md).
- The VSIX contains neither the Obsidian package nor sources/tests; see
  [vs-code-host.md](vs-code-host.md) §8.

## 7. Reporting

A change is done when `npm run check` is green, the relevant package is installed into its real
app, the manual list above is walked for the touched feature, and the specs in this folder match
the behavior. If an install or manual check cannot be performed (no `code` CLI, no Obsidian vault),
state that explicitly instead of treating the green build as proof.
