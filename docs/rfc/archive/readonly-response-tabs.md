---
title: "Read-only response tabs with syntax highlighting"
type: rfc
status: implemented
created: 2026-12-10
supersedes: "./untitled-response-tabs.md"
---

# Read-only response tabs with syntax highlighting

## TL DR

With `httpMd.resultDisplay=editor` a response opens in a document served by a
`TextDocumentContentProvider` on the `http-md-response:` scheme instead of an `untitled` editor.
Nothing is written to disk, the tab is read-only and never dirty, closing it asks nothing, and a
grammar highlights the request line, redirects, status line, headers and an embedded JSON/HTML
body. Saving is an explicit `http-md` command, **Save response as…**, which offers a timestamped
name with the body's extension. Repeating a request replaces the content of the same tab.

## Context

The earlier RFC (`untitled-response-tabs.md`) chose an ordinary `untitled` document and treated
the standard "save this untitled editor?" prompt as acceptable. In use that choice reads as a file
being created: the tab is titled `Untitled-1`, carries the modified dot, and asks to be saved on
close, even though the extension never writes anything. The same document had no grammar either:
`http-md-response` was a registered language without a `contributes.grammars` entry, so the whole
response — status line, headers, JSON body — was plain text.

**Question.** How can the response tab stop behaving like an unsaved file, gain highlighting, and
still be savable on demand?

**Answer.** Move the content behind an in-memory `TextDocumentContentProvider`. Such documents
are read-only by construction, so VS Code never marks them dirty and never prompts; the language
is set explicitly and a grammar gives it colors. The previous RFC's "Variant B" (virtual document
plus a custom save command) was rejected for extra code; that is now the cost of the behaviour the
user asked for, and it is small.

## Scope

In scope: the document a response appears in, its highlighting, saving a copy, and keeping the
existing Repeat / Go to request / Open last response commands working. Out of scope: response
history, automatic naming outside the save dialog, converting responses to other formats, and the
`ghost` / `output` display modes, which are unchanged.

### 1. Read-only document, no file, no prompt

`ResponseDocuments` implements `vscode.TextDocumentContentProvider` and keeps contents in a map
keyed by URI; `ResponseTabs` registers it for `RESPONSE_SCHEME = 'http-md-response'`. A new tab
gets `http-md-response:/Response-<n>`, the content is served from the map, and the language is set
with `languages.setTextDocumentLanguage(document, 'http-md-response')`.

Consequences, all deliberate:

- nothing exists on disk before an explicit save, in the workspace or in a temporary directory;
- the editor is read-only: no modified dot, no "Save / Don't Save" prompt on close, no risk of the
  extension overwriting a file;
- `Repeat request` still works because CodeLenses are provided for the response language and the
  tab keeps its `ResponseSource`;
- closing a tab drops its index entries, so the next response opens a new tab; the body stays in
  the map so "Reopen closed editor" shows text rather than an empty tab.

### 2. Highlighting

`syntaxes/http-md-response.tmLanguage.json` (`source.http-md-response`) is contributed for the
language and colors:

- the request line (`GET <url> · name`) and redirect lines (`→ 302 <url>`);
- the status line (`HTTP/1.1 200 OK`): version, code, reason;
- header names, the separator and values;
- the trailing `— 42 ms · 1.2 KB` meta line;
- the body: an embedded `source.json` region when the body starts with `{` or `[`, and
  `text.html.basic` when it starts with `<`; both end at the meta line. Other bodies stay plain
  text, which keeps YAML, CSV and form output readable.

### 3. Saving a copy

`httpMd.saveResponse` ("Save response as…", also a tab-title button and `⌘⇧S` / `Ctrl+Shift+S`
inside a response tab) calls `window.showSaveDialog` with `defaultUri` in the first workspace
folder and a suggested `response-YYYYMMDD-HHMMSS.<ext>` name, then writes the text with
`workspace.fs.writeFile`. The extension chooses no directory and writes no file on its own. A
confirmation message offers to open the saved file.

The extension is `responseExtension()` in `src/render.ts`: `json` for JSON content types (or a
JSON-looking body without a content type), then `html`, `xml`, `css`, `js`, `csv`, and `txt`
otherwise, including the raw `httpie-cli` output.

### 4. Repeat and other actions

`open()` looks up the tab by `${sourceUri}#${startLine}`; when the entry is missing or its document
was closed, a new document is created. Otherwise the content is replaced through the provider's
`onDidChange`, the tab is revealed with `preserveFocus: true`, and identical content is not
re-sent. Save As and manual editing no longer exist as ownership transitions: the document cannot
be edited, and a saved copy is a separate file the extension never touches again.

## Acceptance checklist

- [x] A response opens in a document with scheme `http-md-response`; no `untitled` document and no
  file is created, and no save dialog appears while sending.
- [x] The tab is read-only: no modified indicator and no save prompt on close.
- [x] The grammar is contributed for `http-md-response` and tokenizes the request line, redirects,
  status line, headers, the meta line and a JSON or HTML body.
- [x] `httpMd.saveResponse` writes the current response to the chosen path, suggests a timestamped
  name with the right extension, and does nothing when the dialog is cancelled.
- [x] A saved copy is not rewritten by later requests; the tab keeps updating in place.
- [x] Repeat, Go to request and Open last response work from the response tab; a closed tab is not
  reused.
- [x] `npm run check` passes; `tests/response-tab.test.ts` covers the lifecycle with the stub
  providing a content provider, `setTextDocumentLanguage`, `showSaveDialog` and `fs.writeFile`.
- [ ] Manual check in a real VS Code window: colours in the response tab, no dirty dot, ⌘⇧S saves.

## Test instructions

Automatically (`npm run check`): `tests/response-tab.test.ts` asserts one provider-backed document
per request, in-place updates, focus behaviour, cancelled and completed saves, a different tab per
request, and fresh tabs after closing.

Manually (Extension Development Host or the installed extension):

1. Open `samples/demo.md`, press **▶ Send** — the response tab is named `Response-1`, shows
   coloured status/headers/JSON, and has no modified dot; closing it asks nothing.
2. Press **↻ Repeat request** twice — the same tab updates, focus stays in the source file.
3. **Save response as…** in the tab title (or `⌘⇧S`) — the dialog suggests
   `response-<timestamp>.json`; saving writes the file and the tab remains as it was.
4. Repeat again — the response updates and the saved file keeps its earlier content.
5. **Go to request** moves to the block; **Open last response** re-focuses the tab; after closing
   it, the next send opens a new `Response-<n>`.

## Alternatives

- **Untitled document (previous decision).** Native Save As, zero extra code, but looks like an
  unsaved file, prompts on close, and no highlighting. Rejected by the user.
- **Temporary file in extension storage.** No dirty state and native Save As, but writes without
  consent, needs cleanup, and its path is visible in the tab. Rejected.
- **Custom `TextDocumentContentProvider` + grammar + save command (chosen).** No file, no prompt,
  highlighting, one small command. Read-only means no free-form notes in the tab — accepted.

## Summary

The response tab is now a read-only, highlighted view of an in-memory document, and saving is a
deliberate action with a sensible default name. This satisfies the ROADMAP item without creating
files behind the user's back.
