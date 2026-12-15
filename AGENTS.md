# AGENTS

Instructions for AI agents working in this repository.

## What this project is

`http-md` is one feature with two desktop hosts, kept side by side in one npm workspace:

- `includes/vs-code` — the VS Code extension: `http` / `rest` / `httpie` fenced blocks in Markdown
  (and `.http` / `.rest` / `.httpie` files) get a "▶ Send" CodeLens, responses open in a reusable
  read-only editor tab. HTTPie syntax by default, REST Client dialect auto-detected.
- `includes/obsidian` — the Obsidian desktop plugin: Reading-view Send buttons and a cursor command,
  responses in a right-sidebar view. It reuses the parser, executors and response formatter from
  `includes/vs-code/src/`; discovery and variable adapters live in its own package.

The repository root is only the workspace and orchestration layer — it is not an extension itself.

- Product specs: `docs/rfc/archive/mvp/rfc.md`, `docs/rfc/obsidian-plugin.md`
- Repo landing: `README.md`
- User docs: `includes/vs-code/README.md`, `includes/obsidian/README.md`
- Build details: `includes/vs-code/DEVELOPMENT.md`, `includes/obsidian/README.md`
- Change history: `CHANGELOG.md` (one section per day); direction: `ROADMAP.md`

TypeScript, bundled with esbuild into a single file per host; `vscode` is the only external module
for the extension, `obsidian` for the plugin.

```
includes/vs-code/
  src/parser/    pure TypeScript, no vscode import — runs in plain Node
  src/execute/   native node:http/https client + optional HTTPie CLI engine (no vscode import)
  src/           vscode glue: activation, CodeLens, commands, response tabs, variables, render
  tests/         node:test + a hand-written vscode API stub (tests/vscode-stub.ts)
  syntaxes/      TextMate grammars;  samples/ demo files;  dist/ build output (git-ignored)
includes/obsidian/
  src/           plugin lifecycle, block processors, runner, response view, settings
  tests/         node:test, must not import obsidian
scripts/release/ release trains: version maths, version writer, ZIP, artifacts, GitHub API
docs/            RFCs;  ROADMAP.md, CHANGELOG.md and this file at the root
```

## Changelog: one section per day

`CHANGELOG.md` records what changed and when. `ROADMAP.md` stays what is next; the two never
duplicate each other.

- **Write the entry in the commit that makes the change**, while the work is fresh. Never a separate
  "update the changelog" pass at the end, and never a release-day summary written from memory.
- A day is a `## YYMMDD` section — `## 261214` for 14 December 2026 — with the newest day on top.
  Add today's section when it is missing; do not create one for a day without changes.
- One bullet per change, in English, written for a user of a host: what they can now do or see.
  Start it with the area in bold — `**VS Code**`, `**Obsidian**`, `**Both hosts**`, `**Release**`,
  `**Docs**`, `**Repo**` — and keep it to one or two sentences.
- No versions, commit hashes or file paths: CI computes the version of each release, so the entry
  says what changed, not where. Work with no user-visible edge may be skipped; anything a user can
  notice (message, setting, keybinding, error text, behaviour) must be in.
- Do not rewrite a past day except to correct a wrong statement or a typo, and never delete history.
  Read the newest section before starting work: it is the record of where the last day ended.

## Commands (from the repository root)

| Command | Purpose |
| --- | --- |
| `npm install` | install both workspaces |
| `npm run build` / `npm run build:vscode` | bundle the extension → `includes/vs-code/dist/extension.js` |
| `npm run watch` | esbuild watch mode for the extension |
| `npm run typecheck` / `npm run typecheck:vscode` | `tsc --noEmit` (strict) for the extension |
| `npm test` / `npm run test:vscode` | extension tests → `node --test includes/vs-code/dist/tests/*.test.js` |
| `npm run test:release` | release-train tests → `node --test scripts/release/tests/*.test.mjs` |
| `npm run check` | all of it: release logic + both hosts (typecheck + tests + builds) |
| `npm run package` / `npm run package:vscode` | build `includes/vs-code/dist/http-md-<version>.vsix` |
| `npm run build:obsidian` | bundle the plugin → `includes/obsidian/dist/http-md-<version>/` |
| `make build` | build both plugins |
| `make build-vscode` / `make build-obsidian` | build one plugin |
| `make install-vscode` | package and install the newest VSIX with `code --install-extension` |
| `make install-obsidian VAULT=/path/to/vault` | copy the built plugin into the vault |
| `make install` | install VS Code; Obsidian too when `VAULT` is set |
| `npm run test:obsidian` | Obsidian workspace tests (`node:test`, no app needed) |
| `npm run check:obsidian` | typecheck + test + build for the Obsidian plugin |

Each workspace also works on its own: `cd includes/vs-code && npm run build`, or
`cd includes/obsidian && npm run test`.

## Mandatory loop: build → install → verify in local VS Code

**A successful build is not the finish line.** After every change that affects the extension,
package it and install it into the local VS Code, then verify the behaviour there — the packaged
extension running in a real VS Code window is the only proof that CodeLens, commands, response
tabs, keybindings and settings actually work.

```bash
npm run check        # both hosts
make install-vscode  # package + code --install-extension (includes/vs-code/dist/*.vsix)
```

Then reload the VS Code window (`Developer: Reload Window` in the Command Palette, or restart
VS Code) so the freshly installed bundle is loaded, open `includes/vs-code/samples/demo.md`, and
confirm:

1. a "▶ Send" CodeLens appears above the `httpie` / `rest` block;
2. sending it round-trips and the response shows up in the response tab;
3. the touched feature (reload, settings, `.http` file, second send…) behaves as intended.

Rules of thumb:

- `npm run build` alone only refreshes `includes/vs-code/dist/extension.js` for the F5 Extension
  Development Host; a `.vsix` requires `npm run package`.
- `dist/` is git-ignored: never commit `dist/extension.js`, `dist/tests/`, or `*.vsix`.
- `make install-vscode` packages and installs the newest `.vsix` from `includes/vs-code/dist/`;
  `make install` does the same and also installs Obsidian when `VAULT` is set. Check `make list`
  when a result looks stale, and remove old `.vsix` files when versions accumulate.
- Bump `version` in `includes/vs-code/package.json` for a packaged release — the `.vsix` file name
  and the installed extension version come from it.
- If the install or the in-editor check cannot be done (no `code` CLI, headless machine), say so
  explicitly in your report instead of silently skipping it.

## Releases

The two hosts are released separately and **only by hand**. Three Actions entries cover it:
[`.github/workflows/release-vscode.yml`](.github/workflows/release-vscode.yml),
[`.github/workflows/release-obsidian.yml`](.github/workflows/release-obsidian.yml) and
[`.github/workflows/release-both.yml`](.github/workflows/release-both.yml), which runs both hosts one
after another. A release of one host owns its tag (`vscode-vX.Y.Z` / `obsidian-vX.Y.Z`), its version
and exactly one asset; the two numbers never pull each other.

- **Nothing releases on push.** Each run releases **one commit** — the `sha` input, defaulting to
  the commit the action runs on. A commit stays unreleased until someone starts an action for it,
  so there is no queue and no backlog sweep.
- Tags of the old unified train (`v0.1.0`–`v0.1.2`) count as a release of both hosts and are never
  moved or renamed.
- **Do not bump versions by hand.** `includes/vs-code/package.json`,
  `includes/obsidian/package.json`, `includes/obsidian/manifest.json`, `versions.json` and the
  workspace entries in `package-lock.json` keep the base version in Git.
  `scripts/release/prepare-release.mjs <vscode|obsidian> <X.Y.Z>` writes one host's computed version
  into a throwaway checkout of the commit being released; nothing is committed back.
- **Choose the bump in the commit subject.** No marker → patch (`0.1.0` → `0.1.1`); `[minor]` →
  `0.1.1` → `0.2.0`; `[major]` → `0.2.0` → `1.0.0`. Both markers in one subject are rejected. The
  marker bumps the version of every host released for that commit.
- **A red `npm run check` blocks the release**: the released commit is built on its own full SHA,
  and `main` is checked on every push too.
- **Never delete or rewrite a published release.** A failed run leaves a draft and the next run
  resumes it. A published release that lost an asset is a manual repair, not a retry.
- **Reproduce locally** with `make release-local HOST=vscode VERSION=x.y.z` (or `HOST=obsidian`; no
  `HOST` builds both): it writes that host's version temporarily, runs `npm ci` and `npm run check`,
  packages and verifies the artifacts into `build/release/`. Revert with the `git checkout` line it
  prints. `node scripts/release/run.mjs --host <host> --dry-run` prints the next version without
  building.

## Obsidian plugin loop: build → install into a test vault → verify

Changes under `includes/obsidian`, or in the shared `includes/vs-code/src/parser`,
`src/execute` and `src/render.ts`, also affect the plugin. Run `npm run check`, then:

```bash
npm run build:obsidian
```

Install it into a test vault with `make install-obsidian VAULT=/path/to/vault` (or copy the
contents of `includes/obsidian/dist/http-md-<version>/` into
`.obsidian/plugins/http-md/`), enable the plugin and verify in the real desktop app:

1. Reading view shows the block source and a "▶ Send" button per request;
2. the cursor command works in Source mode and Live Preview;
3. the response view opens in the right sidebar, and Repeat, Go to request, Copy and Save work;
4. `.env`, a note `env` block, an invalid block and a failed request behave as documented.

`includes/obsidian/dist/` is git-ignored; it holds one `http-md-<version>/` folder per built
release plus `dist/tests/`. `manifest.json`, `versions.json`, `styles.css`, sources, tests and
`README.md` are committed. If no Obsidian vault can be opened, say the manual
check was skipped explicitly — a green `npm run check` only proves the host-neutral parts.

## Fast iteration alternative

Open `includes/vs-code` as the VS Code folder and press **F5** ("Run Extension" from
`includes/vs-code/.vscode/launch.json`, with the `npm: build` pre-launch task) to open an Extension
Development Host on `samples/demo.md`. Good for tight edit/reload cycles, but the package + install
check above is still required before reporting a user-visible change done.

## Code conventions

- Keep `includes/vs-code/src/parser/`, `src/execute/` and `src/render.ts` free of `vscode` imports
  — the Obsidian package reuses them unchanged and unit-tests them in plain Node.
- The Obsidian package keeps its own discovery and variable adapters in
  `includes/obsidian/src/discovery.ts` and `variables.ts`. They mirror
  `includes/vs-code/src/requests.ts` and `src/variables.ts`; keep the two in sync rather than
  changing the VS Code extension from a plugin task.
- `tsc` is strict with `noUnusedLocals` / `noUnusedParameters`; fix types, don't loosen either
  `tsconfig.json`.
- Extension tests live in `includes/vs-code/tests/` (`parser.test.ts`, `execute.test.ts`,
  `activation.test.ts`, `response-tab.test.ts`); extend `tests/vscode-stub.ts` when new VS Code API
  surface is needed rather than pulling in a test framework. Obsidian tests live in
  `includes/obsidian/tests/` and must not import `obsidian`.
- All user-visible strings, docs and commit messages are in English.
- Match the existing style: no shell invocation where a Node API exists (`httpieCli.ts` is the one
  intentional exception, and it never uses `shell: true`). Build UI with `textContent`-style APIs,
  never `innerHTML` with response data.
- Update the relevant `README.md` / `DEVELOPMENT.md` / `ROADMAP.md` when behaviour or scope changes,
  add the day's `CHANGELOG.md` entry for anything a user can notice, and keep
  `docs/rfc/archive/mvp/rfc.md` as the historical spec rather than editing it for new
  decisions.
