---
title: "Obsidian host"
status: done
completed: 2026-12-10
rfc: ../rfc/obsidian-plugin.md
---

# Spec: Obsidian host (desktop)

The Obsidian plugin is a thin desktop host over the same request core. It runs the note's `http`,
`rest` and `httpie` blocks from Reading view or from a cursor command and shows the result in a
right-sidebar view.

Sources: [obsidian/main.ts](../../includes/obsidian/src/main.ts),
[obsidian/block.ts](../../includes/obsidian/src/block.ts),
[obsidian/discovery.ts](../../includes/obsidian/src/discovery.ts),
[obsidian/source.ts](../../includes/obsidian/src/source.ts),
[obsidian/runner.ts](../../includes/obsidian/src/runner.ts),
[obsidian/state.ts](../../includes/obsidian/src/state.ts),
[obsidian/view.ts](../../includes/obsidian/src/view.ts),
[obsidian/layout.ts](../../includes/obsidian/src/layout.ts),
[obsidian/find.ts](../../includes/obsidian/src/find.ts),
[obsidian/jsonTree.ts](../../includes/obsidian/src/jsonTree.ts),
[obsidian/highlight.ts](../../includes/obsidian/src/highlight.ts),
[obsidian/generation.ts](../../includes/obsidian/src/generation.ts),
[obsidian/settings.ts](../../includes/obsidian/src/settings.ts),
[obsidian/manifest.json](../../includes/obsidian/manifest.json).

## 1. Package

| Field | Value |
| :--- | :--- |
| Plugin id / name | `http-md` |
| Version | `0.1.0` |
| Minimum Obsidian | `1.5.0` |
| Desktop only | `true` |
| Author | `aiiddqd` |

A build writes `dist/http-md-<manifest version>/` containing `manifest.json`, `versions.json`,
`main.js` and `styles.css`, plus source maps; the test build writes `dist/tests/`. Older version
folders are kept; rebuilding the same version replaces it. The build refuses to run when
`manifest.json` and `package.json` versions differ.

## 2. Lifecycle

`onload` loads settings and registers, once:

- the `http-md-response` `ItemView`;
- the settings tab;
- one Markdown code-block processor for each of `http`, `rest`, `httpie` and the shell labels
  `bash`, `sh`, `shell`, `zsh` (a code-block processor runs in Reading view and in Live Preview,
  while a post-processor would only cover Reading view);
- the command `http-md: Send request at cursor`, with no default hotkey.

Everything is registered through the plugin object, so Obsidian releases it on unload and a
disable/enable cycle does not duplicate commands, processors or views. Plugin settings, the vault
env reader and the request runner are created once per load.

Request labels are fixed in 0.1.0; there is no setting to add labels. The shell labels `bash`,
`sh`, `shell` and `zsh` are scanned for `http …` commands, but are not rendered by the plugin.

## 3. Reading view

For each supported block the processor renders a container with:

- the block's source text in a `<pre><code>`;
- one `▶ Send · <METHOD> <short URL>[ · <name>]` button per parsed request, so several HTTPie
  commands or `###`-separated REST requests each get their own button;
- the first parse error, when there is one.

Rendering performs no network call. A block with no parseable request shows its error and no active
button. A shell block with no `http …` command has no error: its source is highlighted with
Obsidian's bundled Prism and shown without a button.

A click does not send the captured text. It re-reads the note and resolves the request again:

1. Read the note with `Vault.read()` (never `cachedRead()`).
2. Find the block whose opening-fence line equals the element's section line or the section line
   minus one; if that fails, find a block with the same label and identical text.
3. Parse the fresh block content.
4. Select the request at `block.startLine + renderedRelativeStart`, falling back to the rendered
   request index.
5. Send the fresh request by its new identity.

If the block cannot be found, the plugin reports “this request is no longer in the note” instead of
sending another request. If it was only edited, the current text is sent.

## 4. Cursor command

`Send request at cursor` is an editor command that works in Source mode and Live Preview.

- It requires an active Markdown note (`.md` or `.markdown`).
- It discovers requests in the editor's current value (the shared fence scanner and parser).
- It picks the request whose start line equals the cursor line, or whose line range contains it.
- With no request it shows a Notice — the first parse error when available, otherwise a generic
  “put the cursor inside a request block” message — and sends nothing.

The user assigns a hotkey in Obsidian's Hotkeys settings.

## 5. Send pipeline and concurrency

All entry points (Reading view, cursor command, Repeat) use one runner:

1. Allocate a monotonically increasing run id.
2. Read the note from disk.
3. Discover requests and re-find the target by identity: exact start line first; otherwise the sole
   request with the same method, URL and name. No match, or an ambiguous match, is an error — the
   plugin never sends a different request.
4. Build document variables and load the vault env file.
5. Resolve variables, execute with the shared engine, format the response.
6. Only if the run id is still current, store it as the last run and render it.

An older run that finishes later is discarded. A failure stores an `error` run with its label and
message, renders it in the view, and shows a Notice; a stale failure is also discarded.

## 6. Response view

The `http-md-response` `ItemView` lives in the right sidebar.

- The plugin stores one `LastRun` (`response` or `error`) in memory, not a view instance. Every
  render reads that state; closing and reopening the view restores it until the plugin reloads.
- Toolbar: Repeat and Go to request always; Copy response, Save response and Find for a completed
  response.
- An error shows `✕ <label>` and the message; with no run, the view shows an empty-state hint.
- All response data reaches the DOM as text nodes and token wrappers. No `innerHTML`, no
  Markdown-rendered response data.
- The view content sets `user-select: text`, because Obsidian disables selection in custom views.
  Any part of the response can therefore be selected and copied with the normal shortcuts.

### Sections

`renderState()` first writes the complete response, so the view is usable immediately, then
enhances it asynchronously.

- A pure model in `highlight.ts` splits `formatted` into request, redirect, status, header, meta
  and body segments whose concatenation equals the input exactly. Native output is parsed by the
  known `formatResponse()` layout; raw HTTPie output is scanned for its own HTTP lines. Raw output
  with no structure stays plain.
- `layout.ts` groups those segments into Request, Status, Headers, Body and a timing footer.
  Request and redirect lines stay together, each header line is split into name/value plus its
  exact `raw` text, and the body and meta lines are the original strings. When the model has no
  HTTP structure the view falls back to one plain block of the full text. The structural blank
  lines of `formatResponse()` become section spacing; Copy response and Save response still use
  the original `formatted` string, never the DOM.
- Request and Status are always shown; Headers (with its count) and Body (with its content-type
  badge) are collapsible and start open. Collapsing is a CSS class on the section, so the content
  stays in the DOM and remains searchable.
- Copy actions: each section copies its own text, every header row copies its exact raw line.

### Body

- A valid JSON body of at most 5,000 nodes renders as a tree from `jsonTree.ts`: object keys,
  array indexes, typed values and a `{n}`/`[n]` summary per container. The root and its direct
  children start open, deeper containers start folded; **Expand all** and **Collapse all** in the
  Body section change that. Each JSON row copies its value or subtree with `JSON.stringify`.
- Otherwise the body is highlighted with Obsidian's bundled Prism, loaded with `loadPrism()` on
  first use. The grammar comes from `Content-Type`: `json`, `markup` (HTML/XML), `css`,
  `javascript`, or plain. A `{`/`[` or `<` body sniff applies only when the type is absent, so an
  explicit `css`/`javascript` type is never overridden. CSV, binary placeholders, unknown types,
  invalid JSON and JSON above the node limit stay text (invalid JSON may still be tokenized
  as-is).
- Prism tokens become `<span class="token …">` wrappers; HTTP segments use standard token classes,
  so the current light or dark theme supplies the colours.
- Bodies over 200,000 characters are never tokenized; the HTTP lines still highlight and the body
  stays plain. A missing grammar, failed Prism load or tokenization error leaves the full response
  visible without a Notice.
- Every render takes a monotonic generation id from `generation.ts`. A highlight that finishes
  after a newer render is dropped, so a slow body cannot overwrite a newer response. This is
  independent of the runner's latest-run-wins rule.
- Closing/reopening the view and extra leaves rebuild the response from the same `LastRun`; each
  view has its own generation counter.

### Find

The Find button, or `Ctrl+F`/`Cmd+F` while the view has focus, opens the find bar.

- `find.ts` is pure: it receives the text of every data text node in document order and returns
  matches with offsets in the joined text and in the nodes, so a match may span several token
  spans. Case-insensitive by default; matches never overlap and are capped at 500, with the total
  still counted and shown as `n+`.
- The view turns matches into DOM `Range`s and registers them with the CSS Custom Highlight API
  (`CSS.highlights`) as `http-md-find`, plus the current match as `http-md-find-current`. Where
  the API is unavailable the count and navigation still work without the colour.
- Enter and Shift+Enter step forward and back with wrap-around; Escape closes the bar and clears
  the highlights. Moving to a match opens any collapsed section or JSON node above it and scrolls
  it into view. Section titles, counts, buttons and the find bar are not searched.
- A new response, or opening the plugin again, resets the bar. When Prism replaces the body text
  after the search ran, the same query is re-applied to the new nodes.

### Actions

- **Repeat** sends the last run's identity again through the pipeline; it re-reads the note, so it
  uses current text. If the note or request is gone, it becomes an error run.
- **Go to request** opens the source note in the active leaf and moves the cursor to the identity's
  start line, clamped to the note.
- **Copy response** copies the formatted text via the clipboard API and reports success/failure.
- **Save response** opens a modal with the default path
  `http-md-responses/response-YYYYMMDD-HHMMSS.<ext>`. The path must be vault-relative; absolute
  paths and `..` are rejected. Missing folders are created. An existing file is detected before
  writing and is never overwritten — the user gets a Notice and must choose another path.
  Successful writes and failures are reported with a Notice.

No response history, autosave or background write exists.

## 7. Settings

| Setting | Default | Notes |
| :--- | :--- | :--- |
| Execution engine | `native` | `native` or `httpie-cli` |
| Dialect for the `http` label | `auto` | `auto`, `httpie` or `rest`; the `rest` and `httpie` labels keep their own dialect |
| Timeout | `30000` | Milliseconds; values below 1000 are rejected by the UI |
| Follow redirects | on | Up to 10 hops |
| Verify TLS | on | Disable only for local self-signed servers |
| HTTPie CLI executable | `http` | Empty input falls back to `http` |
| Env file | empty | Vault-relative; empty means `.env` in the vault root |

Settings are stored per vault in the plugin's `data.json`. Only the env file *path* is stored,
never its contents or any secret value. Settings apply to the next send; no reload is needed.

## 8. Vault path rules

All user-supplied vault paths go through the same rules:

- absolute paths are rejected: leading `/`, `~`, `\`, or a Windows drive prefix;
- `..` segments are rejected;
- backslashes normalize to `/`, `.` segments and empty segments collapse;
- the env path defaults to `.env` when the setting is empty;
- the save default rejects a file name containing a slash, `..` or a lone `.`.

The env file is read through the adapter API so hidden dotfiles are visible; the path cannot leave
the vault ([variables.md](variables.md)).

## 9. Limitations

- Desktop only; no mobile support.
- No standalone `.http` / `.rest` / `.httpie` editors; only Markdown notes.
- No inline CodeMirror widgets in Live Preview; the cursor command is the editing-mode path.
- No request history, chaining, OAuth, multipart or streaming.
- Request labels are fixed to `http`, `rest`, `httpie`; `bash`, `sh`, `shell` and `zsh` blocks are
  scanned for `http …` commands.
- Not published to Community Plugins in 0.1.0; install from this repository.
- `${secret:NAME}` is rejected; there is no Obsidian secret storage adapter.

## Acceptance tests

- [tests/discovery.test.ts](../../includes/obsidian/tests/discovery.test.ts) — mixed dialects,
  several requests, cursor selection, identity, note env.
- [tests/source.test.ts](../../includes/obsidian/tests/source.test.ts) — section-line resolution,
  edited request, moved block, removed block.
- [tests/runner.test.ts](../../includes/obsidian/tests/runner.test.ts) — env precedence, masking,
  latest-run-wins, Repeat, missing variables.
- [tests/highlight.test.ts](../../includes/obsidian/tests/highlight.test.ts) — highlight model,
  exact text, body grammars, raw HTTPie, oversized bodies, generation IDs.
- [tests/layout.test.ts](../../includes/obsidian/tests/layout.test.ts) — section split, header
  name/value/raw, redirects, empty body, raw HTTPie, plain fallback, exact reconstruction.
- [tests/find.test.ts](../../includes/obsidian/tests/find.test.ts) — case handling, matches across
  text nodes, non-overlap, the limit and total, empty query, wrap-around stepping.
- [tests/json-tree.test.ts](../../includes/obsidian/tests/json-tree.test.ts) — typed nodes, array
  indexes, primitives, invalid/empty/oversized JSON, copying a subtree.
- [tests/vault-path.test.ts](../../includes/obsidian/tests/vault-path.test.ts) — env path default,
  absolute/traversal rejection, save path default.
- Manual: [testing-and-build.md](testing-and-build.md).
