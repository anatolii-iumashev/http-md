---
title: "http-md specifications"
status: done
completed: 2026-12-10
---

# Spec: http-md specifications

These documents describe the system as it is implemented today: the request language, the
execution pipeline, variables, response presentation, and the two desktop hosts. They are the
current source of truth for behavior. The RFCs under `docs/rfc/` remain the history of the
decisions that produced it, not a description of the current state.

## Product baseline

| Host | Package | Version | Runtime |
| :--- | :--- | :--- | :--- |
| VS Code extension | `includes/vs-code` | `0.1.0` | VS Code 1.85+, desktop, trusted workspace |
| Obsidian plugin | `includes/obsidian` | `0.1.3` | Obsidian 1.5+, desktop only |

Each host is released on its own, by hand and one commit at a time: its own version, its own tag
(`vscode-vX.Y.Z` / `obsidian-vX.Y.Z`) and its own GitHub Release with one file. The version in the
repository is the base version, not the release version — see
[release-automation.md](release-automation.md).

Both hosts execute the same `http`, `rest` and `httpie` Markdown blocks, plus the `http …` command
inside `bash`, `sh`, `shell` and `zsh` blocks. The VS Code host also executes standalone `.http`,
`.rest` and `.httpie` files; the Obsidian host does not.

## Spec map

| Document | Scope |
| :--- | :--- |
| [request-syntax.md](request-syntax.md) | Block discovery, dialect selection, HTTPie and REST Client parsing, errors and warnings. |
| [execution.md](execution.md) | Send pipeline, `native` and `httpie-cli` engines, redirects, timeouts, TLS, body handling. |
| [variables.md](variables.md) | `${env:}`, `${secret:}`, `{{name}}`, env sources, precedence, masking. |
| [responses.md](responses.md) | Response model and formatting, tabs/view/log/ghost surfaces, Repeat, Go to request, Save, Copy. |
| [vs-code-host.md](vs-code-host.md) | Activation, CodeLens, commands, keybindings, settings, Trusted Workspace, compatibility. |
| [obsidian-host.md](obsidian-host.md) | Plugin lifecycle, Reading view, cursor command, source re-identification, sidebar view, vault paths. |
| [testing-and-build.md](testing-and-build.md) | Workspace layout, scripts, test suites, build artifacts, manual verification loops. |
| [release-automation.md](release-automation.md) | Per-host version contract, manual release actions, installable artifacts, publication and recovery. |

## Shared invariants

1. **One request core.** The parser, both executors and the response formatter are shared. The
   Obsidian package imports them from `includes/vs-code/src/parser`, `.../execute` and
   `.../render`; those modules never import `vscode` or `obsidian`. Host adapters own discovery,
   variables, settings and UI.
2. **Explicit execution only.** Nothing is sent when a document, note or view is opened or
   rendered. VS Code requires a trusted workspace; Obsidian requires a click or an explicit
   command per request.
3. **No implicit disk writes.** Responses live in memory. A copy reaches disk only through the
   user's Save action, and an existing file is never overwritten silently.
4. **Responses are text, not markup.** Response bodies are rendered as text. No host injects
   response data through `innerHTML`; Obsidian's Prism highlighting only wraps text in token
   `<span>` elements.
5. **Desktop, local, no account.** There is no server component, telemetry, collection store or
   request history.

## Conventions

- Paths are relative to the repository root unless stated otherwise.
- "Must" marks behavior enforced by code and covered by a test in
  [testing-and-build.md](testing-and-build.md); lower-case "should" marks intent.
- Source links point at the implementation that defines the behavior. When code and a document
  disagree, the code is the bug report: fix one of them deliberately.
