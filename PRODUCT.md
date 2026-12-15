# http-md

Run HTTP requests written in Markdown blocks — `http`, `rest`, `httpie`, or a shell block whose
`http …` command carries the request — and read the response
without leaving the editor or note.

## Register

- **Product:** `http-md` — a family of two desktop hosts built on one shared core.
  - **http-md for VS Code** — the extension (`includes/vs-code`), versioned separately.
  - **http-md for Obsidian** — the desktop plugin (`includes/obsidian`), versioned separately.
- **Brand / publisher:** `aiiddqd` — the publisher id the extensions ship under; it says nothing
about the product's scope.
- **Mode:** local, free, open source (MIT). No account, no server, no telemetry.

## Users

- **API consumers writing documentation** — engineers and technical writers who keep an API
reference, a runbook, an onboarding guide or a changelog in Markdown and need the examples in it
to actually run while they write them.
- **Developers testing a backend by hand** — people who reach for `curl`, Postman or a REST Client
file to check one endpoint, and would rather keep that request next to the code or the note it
belongs to.
- **Note-takers in Obsidian** — someone keeping an engineering notebook, incident log or a
personal homelab cheatsheet who wants to fire a request from a note and see the answer in the
sidebar.
- **Mixed-toolchain teams** — a repo where one person works in VS Code and another in Obsidian;
both read the same request blocks and get the same parsed result.

They are at the keyboard, in a trusted local workspace or vault, on a desktop OS. They know what
an HTTP request is; they are not looking for a GUI API client and do not want to learn one.

## Problem

HTTP examples in Markdown are dead text: to check one you copy it into a terminal, retype the
method, URL and body, then paste the response back. That loop is slow, it loses the link between
the example and its result, and doc examples quietly rot because nothing ever runs them.

Dedicated API clients solve the running part but pull the request out of the document, need their
own collections and sync, and are heavy for a single endpoint. Existing "send request" extensions
usually commit to one syntax and one editor.

## Product Purpose

Make a request block in Markdown an executable thing, in place, with no second tool:

- a request is written in the document, in HTTPie or REST Client syntax, and the dialect is
detected rather than declared;
- one click — a **▶ Send** CodeLens in VS Code, a Send button in Obsidian Reading view, or a
command at the cursor — sends it and shows status, headers, body and timing;
- the request and its response stay linked: Repeat re-sends the current text, Go to request jumps
back to the source, and saving a copy is an explicit choice, never a side effect;
- one shared parser, executor and formatter serve both hosts, so a request behaves the same in
each and fixes land in both.

Success looks like: someone writing an API guide sends every example as they write it, and a
reader of the guide can send the same block without installing anything else.

## Offer

- **VS Code extension** — Markdown blocks and `.http` / `.rest` / `.httpie` files; CodeLens send;
responses in a read-only editor tab with Repeat, Go to request and Save response as…; variables
from `.env` files, the note/workspace and the process environment; secrets via VS Code
SecretStorage; masked secret values; status bar; configurable engine, dialect, timeout,
redirects, TLS verification and result display.
- **Obsidian plugin** (desktop only) — the same blocks and syntax; Send buttons in Reading view
and a cursor command; responses in a right-sidebar view with Repeat, Go to request, Copy and
Save; `.env` and note `env` blocks; per-vault settings.
- **Price:** free. MIT licence, no paid tier, no upsell, no hosted component.
- **Distribution:** built and installed from this repository today (`make install-vscode`,
`make install-obsidian VAULT=…`); the Obsidian plugin is not in Community Plugins yet.

## Boundaries

- **Not a GUI API client.** No collections, no request history, no environments manager, no
scripting console, no test runner — the document is the collection.
- **No request chaining.** A response value is never substituted into the next request, and OAuth
flows are not implemented.
- **Not a full HTTPie or REST Client implementation.** No `@file`, multipart uploads, streaming
responses or per-request hooks.
- **Desktop only.** Obsidian mobile is unsupported; the VS Code extension does not run in a
browser or on vscode.dev.
- **No hidden execution.** Nothing is sent until the user sends it; VS Code requires a trusted
workspace, and Obsidian requires a click per request.
- **No disk writes of its own.** Responses live in memory; saving is a user action.
- **No Markdown-preview widget in VS Code.** Requests run from the editor there; only Obsidian
has in-preview buttons.
- **Not a Markdown renderer, linter or formatter.** It reads request blocks and leaves the rest of
the document alone.

## Stack

- [AGENTS.md](AGENTS.md) — how an agent works in this repository: layout, commands, the
build → install → verify loop, code conventions.

- User documentation: [README.md](README.md), [includes/vs-code/README.md](includes/vs-code/README.md),
[includes/obsidian/README.md](includes/obsidian/README.md).
- Direction: [ROADMAP.md](ROADMAP.md).