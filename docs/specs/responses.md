---
title: "Response formatting and actions"
status: done
completed: 2026-12-10
rfc: ../rfc/archive/mvp/rfc.md
---

# Spec: Response formatting and actions

Every engine produces a `ResponseData`; one shared formatter turns it into the text the user sees,
and each host decides where that text lives and which actions accompany it.

Sources: [render.ts](../../includes/vs-code/src/render.ts),
[vs-code/display.ts](../../includes/vs-code/src/display.ts),
[vs-code/commands.ts](../../includes/vs-code/src/commands.ts),
[obsidian/view.ts](../../includes/obsidian/src/view.ts),
[obsidian/highlight.ts](../../includes/obsidian/src/highlight.ts),
[obsidian/generation.ts](../../includes/obsidian/src/generation.ts),
[obsidian/state.ts](../../includes/obsidian/src/state.ts),
[obsidian/main.ts](../../includes/obsidian/src/main.ts).

## 1. Response model

`ResponseData` carries:

```
status, statusText, httpVersion
headers[{ name, value }]
text, isBinary
timeMs, size
redirects[{ status, location }]
finalUrl
transport: 'native' | 'httpie-cli'
rawOutput?            // httpie-cli only
```

## 2. Formatted text

### HTTPie CLI output

When `rawOutput` is set, the formatted text is exactly the CLI output, with secret masking applied.
No label, status line or metadata is added. This preserves HTTPie's headers-and-body layout.

### Native output

Otherwise the text is built line by line:

1. The request label: `METHOD URL`, plus ` · <name>` when the request has a name.
2. One `→ <status> <location>` line per redirect, then `→ <finalUrl>`.
3. The status line: `HTTP/<version> <status> <statusText>` (trailing space trimmed).
4. Each response header as `Name: value`.
5. A blank line.
6. The body.
7. A blank line.
8. `— <ms> ms · <size>` plus ` · redirects: <n>` and/or ` · httpie-cli` when applicable.

### Body formatting

- JSON is pretty-printed with two-space indentation when `Content-Type` contains `json`, or when
  the content type is empty and the trimmed body starts with `{` or `[`. An unparseable body is
  left as text.
- Any body longer than 1,500,000 characters is cut and ends with
  `… response truncated (<size>)`.
- A binary body keeps the native engine's `<binary response: …>` placeholder.

### Size and time

`timeMs` and `size` are the engine's numbers: total chain time for `native`, process time for
`httpie-cli`; decompressed body byte length for `native`, stdout byte length for `httpie-cli`.
Sizes are shown as `B`, `KB` (one decimal) or `MB` (two decimals).

## 3. Suggested save file

The extension comes from the response, checked in this order:

| Condition | Extension |
| :--- | :--- |
| `httpie-cli` raw output | `txt` |
| JSON content type, or empty content type with a body starting `{`/`[` | `json` |
| `html` | `html` |
| `xml` | `xml` |
| `css` | `css` |
| `javascript` / `ecmascript` | `js` |
| `csv` | `csv` |
| anything else | `txt` |

The suggested file name is `response-YYYYMMDD-HHMMSS.<ext>` in local time. VS Code offers it in
the active workspace root; Obsidian offers it under `http-md-responses/` in the vault.

## 4. VS Code presentation

### Output channel

Every completed or failed request appends to the `http-md` output channel. A success entry starts
with `── [<time>] <METHOD> <URL> · <file>:<line> ──`, followed by the formatted response and a
blank line. An error entry starts with `── ERROR … ──` and includes the message.

### Ghost line

Every result also places a one-line summary after the request's last line:

```
▸ 200 OK · 42 ms · 1.2 KB
```

Severity is `error` for status ≥ 400, `info` for 3xx, `ok` otherwise, and the decoration color
follows the theme's test icons. The hover contains the formatted response, capped at 6000
characters. Editing the document clears its ghost entries.

An error ghost is `✕ <first line of the message>`, with the full message as hover.

### Status bar

When `httpMd.showStatusBar` is on:

- while sending: `$(sync~spin) <METHOD> <url without scheme>`;
- on success: `$(circle-filled) <status> · <ms> ms`, red when status ≥ 400;
- on error: `$(error) http-md`.

Clicking the item runs `httpMd.openLastResponse`, which reveals the last response tab or, when
none is open, the output channel.

### Response tab (`resultDisplay: editor`, default)

- The response opens beside the source in a regular editor tab, language `http-md-response`, with
  word wrap enabled and a grammar that highlights the label, redirects, status line, headers and an
  embedded JSON/HTML body.
- The content is served by a `TextDocumentContentProvider` under the `http-md-response` scheme.
  There is no file behind it: the tab is read-only, never dirty, and closing it asks nothing.
- One tab exists per request, keyed by `<source uri>#<startLine>`. Sending the same request again
  updates that tab's content in place and keeps focus in the source; a different request opens its
  own tab. A closed tab is not reused.
- The tab provides two CodeLenses: `$(refresh) Repeat request` and
  `$(go-to-file) Go to request · <file>:<line>`. The editor title shows Repeat request, Go to
  request and Save response as… buttons.

### Other display modes

| `httpMd.resultDisplay` | Behavior |
| :--- | :--- |
| `editor` | Open/update the response tab |
| `output` | Reveal the `http-md` channel |
| `ghost` | Only the ghost line and the channel content, which stays hidden |

The output channel and ghost line are written in all three modes.

## 5. Obsidian presentation

Responses open in the right-sidebar `ItemView` of type `http-md-response`.

- The plugin keeps one `LastRun` state, not a view instance. Closing and reopening the view
  re-renders the last response until the plugin reloads; a newer run replaces the previous one.
- The toolbar always shows Repeat and Go to request. A completed response adds Copy response,
  Save response and Find.
- A response is split into Request, Status, Headers and Body sections plus a timing footer; the
  request line is data that can be searched and copied, not a heading. Headers and Body fold, and
  a valid JSON body becomes a tree of foldable nodes. Output without HTTP structure stays one
  plain block.
- The view content is text-selectable, so any part of a response can be copied with the normal
  shortcuts. Copy actions also exist per section, per header line and per JSON value.
- Find searches the rendered text, highlights every match, steps through them and opens a folded
  section or JSON node that holds the current match.
- An error run is shown as `✕ <label>` followed by the error message.
- With no run yet, the view shows “Send a request from a note to see the response here.”

### Rendering and highlighting

The plain-text blocks are rendered immediately; highlighting is an asynchronous enhancement that
can never delay or blank the view.

- A host-neutral model splits `formatted` into segments for the request line, redirects, status
  line, headers, the metadata line and the body. Concatenating the segments yields exactly the
  input text, including whitespace. Native output is parsed by the known layout of
  `formatResponse()`; raw HTTPie CLI output is scanned for its own status and header lines. Raw
  output with no recognisable HTTP structure stays plain text.
- A layout model groups the segments into the visible sections and keeps every header line's exact
  text and the body verbatim; only the structural blank lines become section spacing.
- `ResponseView` loads Obsidian's bundled Prism once through `loadPrism()`. The HTTP segments use
  standard token classes (`keyword`, `string`, `number`, `property`, `operator`, `comment`) so the
  light and dark themes colour them; a non-JSON body is tokenized with Prism's `markup` (HTML/XML),
  `css` or `javascript` grammar, chosen from `Content-Type`. A `{`/`[` or `<` body sniff is used
  only when the type is absent, so an explicit `css`/`javascript` type is never overridden.
- A valid JSON body of at most 5,000 nodes renders as a colour-coded tree instead of text; the
  first two levels are open and Expand/Collapse all change that. Each row copies its value or
  subtree as JSON. Invalid JSON, more than 5,000 nodes, or a body over 200,000 characters stays
  text.
- Response data only ever reaches the DOM as text nodes, and token spans get their text through
  `textContent`; no `innerHTML`, `Prism.highlight()` HTML string or Markdown rendering is used.
  HTML/XML bodies stay source text: no elements, links or scripts are created.
- A missing grammar, a failed Prism load or a tokenization error leaves the complete readable
  response in place, without a Notice.
- Each render gets a monotonic generation ID; an async highlight that finishes after a newer render
  is discarded. This is separate from the runner's latest-run-wins rule.
- Copy response and Save response still use `state.formatted`; Repeat, Go to request and error/empty
  states are unchanged.

Content is written with `setText` / `textContent`; response data never goes through `innerHTML`.

## 6. Actions

### Repeat

Both hosts re-read the source and send the current text; neither reuses a cached request body.

- VS Code: the command takes the source attached to the response tab (or the last response),
  reopens the document and sends the request at that location. `⌘⌥R` / `Ctrl+Alt+R` in a response
  tab runs it; the same shortcut in a request editor sends at the cursor. A response tab with no
  source reports “nothing to repeat”.
- Obsidian: Repeat uses the last run's note path and identity, re-reads the note, and fails with an
  error state and Notice if the note or the request is gone.

### Go to request

- VS Code: opens the source document in the first editor column with the cursor on the request's
  start line. The location is also shown in the CodeLens title.
- Obsidian: opens the note in the active leaf and places the cursor at the identity's start line,
  clamped to the note length.

### Save response

Saving is always an explicit user action. The plugin/extension never writes a response on its own.

- **VS Code** — `httpMd.saveResponse` (`⌘⇧S` / `Ctrl+Shift+S` in a response tab) opens a save
  dialog with the suggested name and a filter for its extension. Writing UTF-8 succeeds with a
  message offering Open; cancelling does nothing; a write failure is reported. Only an open
  response tab can be saved.
- **Obsidian** — Save response opens a modal with the default path
  `http-md-responses/<suggested name>`. The path must stay inside the vault; absolute paths and
  `..` are rejected. Missing parent folders are created. An existing file is never overwritten:
  the plugin reports that the path exists and asks for another one. Success and failure are
  reported with a Notice.

### Copy response

Obsidian-only: copies the visible formatted text to the clipboard and reports success or failure.
The view is text-selectable and also has per-section, per-header and per-JSON-value copy actions;
VS Code uses normal editor selection and copy.

### Clear results (VS Code)

`httpMd.clearResults` clears the output channel, all ghost lines, response-tab associations and the
status bar.

## 7. Errors

A failed run never replaces the last good response with a partial one.

- VS Code: error notification, error ghost line at the request's last line, an `ERROR` entry in the
  channel, and the status bar error state.
- Obsidian: the sidebar becomes an error state and a Notice is shown. Repeat remains available, so
  a transient failure can be retried.

## 8. What does not exist

- No response history, no background saving, no autosave.
- No response-to-request chaining.
- No HTML rendering of a response body.
- No per-response tab in Obsidian; one shared sidebar state.

## Acceptance tests

- [tests/response-tab.test.ts](../../includes/vs-code/tests/response-tab.test.ts) — read-only tab,
  update in place, Repeat, Save, close and reopen.
- [tests/activation.test.ts](../../includes/vs-code/tests/activation.test.ts) — CodeLens, send and
  ghost text together.
- [tests/execute.test.ts](../../includes/vs-code/tests/execute.test.ts) — formatting details,
  redirects, severity for a 500, masking.
- [tests/highlight.test.ts](../../includes/obsidian/tests/highlight.test.ts) — highlight model,
  exact text preservation, body grammar selection, limits, raw HTTPie and generation IDs.
- [tests/runner.test.ts](../../includes/obsidian/tests/runner.test.ts) — the view receives the
  formatted run; only the newest run wins.
