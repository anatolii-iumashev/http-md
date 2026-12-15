# Changelog

## 261214

- **Both hosts** — Shell blocks are request sources: `bash`, `sh`, `shell` and `zsh` blocks are read
  as scripts, and every `http …` pipeline segment runs as a request. A piped body (`echo`, `printf`,
  a heredoc through `cat`) is sent with the request, and a JSON body gets
  `Content-Type: application/json`.
- **Obsidian** — Send buttons work in Live Preview as well as Reading view: the shell labels are
  registered as code-block processors. A shell block without an `http …` command renders as a
  highlighted code block instead of an error.
- **Obsidian** — The response sidebar is split into request, status, headers, body and timing
  sections. JSON bodies get a collapsible tree with per-node copy and expand/collapse all; a body
  that is invalid, oversized or not JSON stays highlighted text.
- **Obsidian** — A find bar in the response (`Ctrl/Cmd+F`) steps through matches and reveals
  collapsed sections that hold one. Rendering keeps every byte of the response, so Copy and
  text selection stay exact.
- **Repo** — The roadmap moves to a beta 1 release checkpoint; HTTPie and variable ideas wait until
  after it.
- **Repo** — `CHANGELOG.md` starts: one section per day, titled `## YYMMDD`, newest first, backed by
  rules in `AGENTS.md` so each change lands with its entry instead of a separate pass.

## 261211

- **Both hosts** — First published release (`alfa 1`): PRODUCT.md, the behaviour specs in
  `docs/specs/` and the release RFC land, with a versioned VSIX and ZIP to install.
- **Release** — VS Code and Obsidian are released on separate trains, each owning its tag
  (`vscode-vX.Y.Z` / `obsidian-vX.Y.Z`), its version and exactly one asset.
- **Release** — Releases become manual and per commit: start **release vscode**, **release obsidian**
  or **release both** for one chosen commit; nothing publishes on push.
- **Obsidian** — Response bodies highlight with theme-aware Prism tokens instead of a single plain
  colour, with a fallback to plain text for failures and very large bodies.
- **Docs** — RFC for HTTPie CLI discovery in the GUI hosts; roadmap pruned to open items only.

## 261210

- **Repo** — First commit: the VS Code extension and the Obsidian plugin side by side in one npm
  workspace, sharing the parser, executors and response formatter.
