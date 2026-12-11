---
title: "Request syntax and discovery"
status: done
completed: 2026-12-10
rfc: ../rfc/archive/mvp/rfc.md
---

# Spec: Request syntax and discovery

A request is discovered, assigned a dialect, and parsed into a `ParsedRequest` that both hosts and
both engines consume. This document defines exactly what counts as a request and how each dialect
is read.

Sources: [parser/index.ts](../../includes/vs-code/src/parser/index.ts),
[parser/markdown.ts](../../includes/vs-code/src/parser/markdown.ts),
[parser/tokenizer.ts](../../includes/vs-code/src/parser/tokenizer.ts),
[parser/httpie.ts](../../includes/vs-code/src/parser/httpie.ts),
[parser/rest.ts](../../includes/vs-code/src/parser/rest.ts),
[parser/types.ts](../../includes/vs-code/src/parser/types.ts).

## 1. Where requests are found

### Markdown fences

Both hosts scan fenced code blocks:

- an opening fence is three or more backticks or three or more tildes, indented by at most three
  spaces (`/^(\s{0,3})(`{3,}|~{3,})(.*)$/`);
- the label is the first word of the info string, lowercased; a leading `{.` and a trailing `}` are
  stripped, and a leading `#` is removed (`{.http}` and `#http` both mean `http`);
- the fence closes on a line with the same fence character, at least the opening length, and
  nothing after it except whitespace; a longer fence may therefore contain shorter nested fences;
- an unclosed fence is still a block and extends to the end of the document.

A block is a request block only when its label is one of the configured labels. `env` and `dotenv`
are never request blocks; they are the source of `{{name}}` variables
([variables.md](variables.md)).

| Host | Request labels |
| :--- | :--- |
| VS Code | `httpMd.fenceLabels`, default `http`, `rest`, `httpie`; any configured label other than `env`/`dotenv` is scanned |
| Obsidian | fixed to `http`, `rest`, `httpie` |

The VS Code host treats a document as Markdown when its language id is `markdown` or its path ends
in `.md`, `.markdown` or `.mdx`.

### Standalone files (VS Code only)

The VS Code host also scans whole files by extension:

| Extension | Dialect |
| :--- | :--- |
| `.httpie` | HTTPie only |
| `.rest` | REST Client only |
| `.http` | `httpMd.httpDialect` (`auto` by default), detected per `###` block |

The Obsidian host has no request-file editor; only Markdown notes are scanned.

## 2. Dialect selection

`httpie` / `.httpie` always use HTTPie. `rest` / `.rest` always use REST Client. `http` /
`.http` use `httpMd.httpDialect` / the Obsidian setting:

| Value | Behavior |
| :--- | :--- |
| `auto` (default) | Split the source at `###` separators; detect each block on its own. |
| `httpie` | Parse the whole source as HTTPie. |
| `rest` | Parse the whole source as REST Client. |

`auto` detection looks at the first line that is not blank and does not start with `#` or `//`.
If that line starts with the word `http` or `httpie`, the block is HTTPie; otherwise it is REST.
A block with no meaningful line is treated as REST. Because detection is per `###` block, one
`.http` file may mix legacy REST requests and HTTPie commands.

## 3. HTTPie dialect

### Tokenization

The tokenizer produces tokens with an absolute, 0-based line number and two flags: whether the
token starts its logical line and whether a `\` continuation follows it.

- spaces and tabs separate tokens outside quotes and outside JSON brackets;
- `"…"` and `'…'` keep a token together and the quote characters stay in the token text; a
  backslash inside double quotes escapes `"` and `\`;
- `\` immediately followed by a newline continues the command; the backslash and newline are
  removed;
- a `#` at the start of a token starts a comment through the end of the line;
- inside an unquoted `{…}` or `[…]` (balanced nesting counts), spaces and newlines do not split
  the token, so an inline JSON value survives as one item.

### Commands

A token whose text is `http` or `httpie`, which starts a line and does not follow a continued
token, begins a command. Every token before the next such token belongs to the same command, so a
block may hold several independent requests. A group that does not start with `http`/`httpie` is a
parse error and is skipped.

The method is the first token when it is a known method (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`,
`HEAD`, `OPTIONS`, `TRACE`, `CONNECT`, case-insensitive); otherwise the method is `GET`. The next
token is the URL.

### Items

Everything after the URL is classified by its earliest separator, with the longer operator winning
a tie:

| Item | Meaning |
| :--- | :--- |
| `key:=value` | JSON body field; `value` is `JSON.parse`d, and a non-JSON value is kept as a string with a warning |
| `key==value` | query parameter |
| `key=value` | string body field |
| `key:value` | header (a bare `key:` is allowed with an empty value) |
| anything else | ignored with a warning |

Keys and values have matching outer quotes stripped. The `:=`, `==`, `=` and `:` separators must
not be at position 0 for the token to be classified as an item.

### Flags

- `-j` / `--json` mark the body as JSON; `-f` / `--form` mark it as form-encoded.
- `-a` / `--auth` take a value and add an `Authorization` header unless the request already has
  one. `-A bearer` / `--auth-type bearer` emits `Bearer <value>`; the default is
  `Basic base64(user:password)`.
- Flags that take a separate value (`--timeout`, `--session`, `--proxy`, `--verify`, `--cert`,
  `--print`, `--style`, …) consume it and are ignored by the native engine.
- Known boolean flags (`--all`, `--stream`, `--verbose`, `--offline`, `--check-status`, …) are
  accepted and ignored.
- Any other flag produces a `flag <name> ignored` warning on the request.

### Body

- If there is at least one `:=` item, or `--json` is set without `--form` and there is at least one
  `=` item, the body is a JSON object: `=` values are strings, `:=` values are parsed JSON, and a
  later `:=` overwrites an earlier `=`. The body is pretty-printed with two spaces.
- Otherwise, `=` items become an `application/x-www-form-urlencoded` body built with
  `URLSearchParams`.
- If a body is produced and no `Content-Type` header was set explicitly, `application/json` or
  `application/x-www-form-urlencoded; charset=utf-8` is added.

### URL normalization

The URL has outer quotes stripped, then:

| Input | Result |
| :--- | :--- |
| `scheme://…` | unchanged |
| `:3000/path` | `http://localhost:3000/path` |
| `/path` | `http://localhost/path` |
| `host:port[/…]` | `http://host:port…` |
| starts with `{{` or `${` | unchanged until variables are resolved |
| no whitespace and contains a dot | prefixed with `http://` |
| anything else | `could not parse URL` error |

## 4. REST Client dialect

A source is split into blocks at every line matching `/^\s*###/`. Empty blocks between separators
are dropped.

Within a block:

1. Blank lines and comment lines (`#` or `//`) are skipped. A comment matching
   `# @name <name>` or `// @name <name>` names the request; the name is shown in the Send button /
   CodeLens.
2. The request line is either `METHOD URL` (a known method) or a bare `URL` (method `GET`). A bare
   line that looks like a header or contains spaces is an error.
3. Header lines match `/^\s*([A-Za-z][\w-]*)\s*:\s*(.*)$/` until a blank line, a comment line, or
   the first line that is not a header.
4. The rest of the block is the body. Trailing whitespace is trimmed; a blank body means no body.
   The body kind is `json` when `Content-Type` contains `json`, `form` for
   `application/x-www-form-urlencoded`, otherwise JSON-sniffed from a leading `{`/`[` and
   `JSON.parse`, else `raw`.

## 5. Request identity and line ranges

Every `ParsedRequest` carries 0-based absolute `startLine` and `endLine`, plus its dialect, method,
URL, headers, query, body, body kind, optional name and warnings.

- HTTPie: the first token's line through the last token's line.
- REST: the start of the `###` block (including leading blank lines or an `@name` comment) through
  the last non-blank line.

Both hosts use these lines for the Send button, the ghost line, the cursor command, and Go to
request.

## 6. Errors and warnings

Parse errors are strings of the form `line <1-based N>: <message>`. They include:

- no HTTPie command in a non-empty source;
- a command that does not start with `http`;
- a missing URL after a method;
- an unparseable URL;
- a REST block that contains only blank lines or comments, or has no valid request line.

Warnings do not stop parsing: an unknown HTTPie flag, a non-JSON `:=` value, or an extra token.
A block with errors yields no request for that block:

- VS Code: no Send CodeLens for it; sending reports the first error in a warning message.
- Obsidian Reading view: the block source is shown with the error text and no active Send button;
  the cursor command shows a Notice and sends nothing.

## 7. Discovery caching

The VS Code host caches located requests per `TextDocument`, keyed by the document version and by
`fenceLabels` + `httpDialect`. Any edit, or a change to those two settings, re-parses. The
Obsidian host re-parses the block for rendering and re-reads and re-parses the note on every send,
so it never serves a stale request.

## Acceptance tests

- [tests/parser.test.ts](../../includes/vs-code/tests/parser.test.ts) — HTTPie items, JSON/form
  bodies, query, quoted/unquoted JSON, shorthand URLs, Basic auth, multiple commands, comments,
  REST blocks and `@name`, per-block auto detection, nested fences, `env` blocks, continuation and
  quotes.
- [tests/discovery.test.ts](../../includes/obsidian/tests/discovery.test.ts) — mixed dialects,
  multiple requests, absolute line numbers, cursor selection, note env blocks.
- [tests/source.test.ts](../../includes/obsidian/tests/source.test.ts) — locating the rendered
  request in fresh note text.
