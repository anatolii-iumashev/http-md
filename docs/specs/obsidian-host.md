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
- one Markdown code-block processor for each of `http`, `rest`, `httpie`;
- the command `http-md: Send request at cursor`, with no default hotkey.

Everything is registered through the plugin object, so Obsidian releases it on unload and a
disable/enable cycle does not duplicate commands, processors or views. Plugin settings, the vault
env reader and the request runner are created once per load.

Block labels are fixed in 0.1.0; there is no setting to add labels.

## 3. Reading view

For each supported block the processor renders a container with:

- the block's source text in a `<pre><code>`;
- one `▶ Send · <METHOD> <short URL>[ · <name>]` button per parsed request, so several HTTPie
  commands or `###`-separated REST requests each get their own button;
- the first parse error, when there is one.

Rendering performs no network call. A block with no parseable request shows its error and no active
button.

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
- Toolbar: Repeat and Go to request always; Copy response and Save response for a completed
  response.
- A response shows the request label and the shared formatted text. An error shows
  `✕ <label>` and the message. With no run, the view shows an empty-state hint.
- All data is set as text, never as HTML.

### Highlighting

`renderState()` first writes the complete plain text, so the response and toolbar are usable
immediately, then starts an asynchronous highlight that replaces the plain content.

- A pure model in `highlight.ts` splits `formatted` into request, redirect, status, header, meta
  and body segments whose concatenation equals the input exactly. Native output is parsed by the
  known `formatResponse()` layout; raw HTTPie output is scanned for its own HTTP lines. Raw output
  with no structure stays plain.
- The body grammar comes from `Content-Type`: `json`, `markup` (HTML/XML), `css`, `javascript`, or
  plain. A `{`/`[` or `<` body sniff applies only when the type is absent, so an explicit
  `css`/`javascript` type is never overridden. CSV, binary placeholders, unknown types and invalid
  JSON stay text (invalid JSON may still be tokenized as-is).
- `ResponseView` loads Obsidian's bundled Prism with `loadPrism()` on first use. HTTP segments use
  standard token classes, so the current light or dark theme supplies the colours. Tokens become
  `<span class="token …">` wrappers; text is appended as text nodes. No `innerHTML`,
  `Prism.highlight()` HTML or Markdown rendering touches response data.
- Bodies over 200,000 characters are never tokenized; the HTTP lines still highlight and the body
  stays plain. A missing grammar, failed Prism load or tokenization error leaves the full response
  visible without a Notice.
- Every render takes a monotonic generation id from `generation.ts`. A highlight that finishes
  after a newer render is dropped, so a slow body cannot overwrite a newer response. This is
  independent of the runner's latest-run-wins rule.
- Closing/reopening the view and extra leaves rebuild the highlight from the same `LastRun`;
  each view has its own generation counter.

Copy response and Save response use the original `formatted` string, so highlighted DOM never
changes the copied or saved bytes. Repeat and Go to request are unaffected.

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
- Block labels are fixed to `http`, `rest`, `httpie`.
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
- [tests/vault-path.test.ts](../../includes/obsidian/tests/vault-path.test.ts) — env path default,
  absolute/traversal rejection, save path default.
- Manual: [testing-and-build.md](testing-and-build.md).
