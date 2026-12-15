---
title: "Execution pipeline and engines"
status: done
completed: 2026-12-10
rfc: ../rfc/archive/mvp/rfc.md
---

# Spec: Execution pipeline and engines

Both hosts send a parsed, variable-resolved request through one of two engines and receive the
same `ResponseData`. This document defines the pipeline, the transport behavior, and the exact
differences between the engines.

Sources: [execute/index.ts](../../includes/vs-code/src/execute/index.ts),
[execute/native.ts](../../includes/vs-code/src/execute/native.ts),
[execute/httpieCli.ts](../../includes/vs-code/src/execute/httpieCli.ts),
[variables.ts](../../includes/vs-code/src/variables.ts),
[obsidian/runner.ts](../../includes/obsidian/src/runner.ts).

## 1. Pipeline

A send always runs in this order:

1. **Authorize** — in VS Code, refuse when the workspace is not trusted.
2. **Locate** — read the current document/note and find the target request
   ([request-syntax.md](request-syntax.md)).
3. **Resolve variables** — substitute `${env:}`, `${secret:}` and `{{name}}` into the URL, header
   names and values, query names and values, body, and every raw HTTPie token
   ([variables.md](variables.md)).
4. **Begin** — show the pending state in the host UI.
5. **Execute** — call the engine selected by `executionMode`.
6. **Present** — format and show the response, or show the error, through the host UI
   ([responses.md](responses.md)).

A failure during variable resolution or execution is reported as an error run: no partial response
is shown, and the previous response stays untouched. A document with no request at all shows a
warning and sends nothing.

## 2. Engine selection

| Setting | Engine | Requirement |
| :--- | :--- | :--- |
| `executionMode: "native"` (default) | Built-in client on `node:http` / `node:https` | Nothing to install |
| `executionMode: "httpie-cli"` | External `http` executable at `httpieCliPath` | HTTPie CLI installed |

The settings surface differs per host but the five execution options are the same:
`executionMode`, `timeoutMs`, `followRedirects`, `verifyTls`, `httpieCliPath`.

## 3. Native engine

### Request construction

- The URL is parsed with `new URL()`. If it has no `scheme://`, `http://` is prepended.
- Query items from the `==` syntax are appended with `URLSearchParams.append`, preserving order.
- Request headers are copied case-preserving, except `Content-Length`, `Host` and `Connection`,
  which are dropped and recomputed by Node.
- A `User-Agent: http-md/0.1.0` header is added unless the request already sets one
  (case-insensitive).
- The body, when present, is written as UTF-8; it is never sent for `HEAD`.
- Only `https:` selects the HTTPS module. Any other protocol is handed to `node:http`.

### Timeout and TLS

- `timeoutMs` is applied to each individual request attempt (each redirect hop), not to the
  whole chain.
- `verifyTls` is on by default. Turning it off uses an HTTPS agent with
  `rejectUnauthorized: false`.
- A timeout destroys the request with `timeout after <N> ms`.

### Redirects

Redirects are handled manually when `followRedirects` is on.

- Statuses `301`, `302`, `303`, `307`, `308` with a `Location` header are followed; the location
  may be relative to the current URL.
- The chain allows ten requests in total. If the tenth response is also a redirect, the request
  fails with `too many redirects (more than 10)`.
- On a cross-origin hop, `Authorization`, `Cookie` and `Proxy-Authorization` are removed and stay
  removed for the rest of the chain.
- `303`, or `301`/`302` for a method other than `GET`/`HEAD`, turns the method into `GET` and drops
  the body and the `Content-Type` / `Content-Length` headers. `HEAD` stays `HEAD`.
- `307` and `308` keep the method and body.
- The recorded `redirects` list contains each `{ status, location }` in order; `finalUrl` is the
  last URL requested.

### Response decoding

- `Content-Encoding` `gzip`/`x-gzip`, `deflate` and `br` are decompressed. If decompression fails,
  the raw bytes are kept.
- A body is textual when `Content-Type` is `text/*`, contains `json`, `xml`, `javascript`,
  `x-www-form-urlencoded` or `graphql`, or when there is no content type and the bytes contain no
  NUL. Everything else is binary.
- A textual body is decoded as UTF-8. A binary body becomes the placeholder
  `<binary response: <size>[, <content-type>]>` and sets `isBinary`.
- `size` is the byte length of the (decompressed) body; `timeMs` covers the whole chain including
  redirects.

### `ResponseData` produced

```
status, statusText, httpVersion, headers[], text, isBinary,
timeMs, size, redirects[{status, location}], finalUrl, transport: 'native'
```

## 4. HTTPie CLI engine

The CLI is spawned directly with `shell: false`; arguments are an array, never a shell string.
`windowsHide` is set.

### Argument building

The baseline arguments are always:

```
--ignore-stdin --pretty=none --print=hb --timeout=<seconds>
```

`--timeout` is `timeoutMs / 1000`, rounded and never below 1. `--follow` is added when
`followRedirects` is on; `--verify=no` is added when `verifyTls` is off.

Then:

- **HTTPie requests**: the original tokens after the leading `http`/`httpie` are passed through.
  This preserves flags such as `-a`, `--form` and `--json`, and the URL exactly as written (after
  variable substitution). A body piped into the command in a shell block is not part of the tokens,
  so it is appended as `--raw <body>`; `--ignore-stdin` is always passed, so the real stdin stays
  empty.
- **REST requests**: the arguments are rebuilt as optional `METHOD`, the URL, `name==value` query
  items, `name:value` headers, and `--raw <body>` when a body exists.

### Result parsing and failure

- The process is killed and the run fails with `timeout after <N> ms (httpie-cli)` when it runs
  longer than `timeoutMs + 2000`.
- A missing executable (`ENOENT`) fails with a message naming the configured path and suggesting
  `native`.
- If stdout is empty and the process exited non-zero or wrote to stderr, the run fails with the
  trimmed stderr, or `httpie exited with code <N>`.
- Otherwise the output is accepted as-is: the status and reason phrase are parsed from the first
  `HTTP/<version> <code> <text>` line (status `0` if absent), headers and redirects are empty, the
  formatted text is the raw CLI output, `transport` is `httpie-cli`, and `rawOutput` is set.
- Because `rawOutput` is set, the normal formatter is bypassed and only secret masking is applied
  ([responses.md](responses.md)).

## 5. Error handling contract

An engine rejects with an `Error`; it never throws synchronously to the host and never leaves an
unhandled rejection. Host behavior:

- **VS Code**: the pending status is replaced by an error state in the status bar, an error ghost
  line is placed at the request's last line, the error is appended to the `http-md` output
  channel, and an error notification is shown.
- **Obsidian**: the run becomes an `error` state in the sidebar view and a Notice is shown.

Parse and variable errors follow the same path. A missing variable prevents the request from being
sent at all.

## 6. Execution settings

| Setting | Default | Effect |
| :--- | :--- | :--- |
| `executionMode` | `native` | Selects the engine |
| `timeoutMs` | `30000` | Per-attempt timeout (native) or CLI timeout budget |
| `followRedirects` | `true` | Enables the redirect chain / `--follow` |
| `verifyTls` | `true` | Certificate verification |
| `httpieCliPath` | `http` | Executable used by `httpie-cli` |

The VS Code schema and the Obsidian settings UI enforce a minimum timeout of 1000 ms.

## Acceptance tests

- [tests/execute.test.ts](../../includes/vs-code/tests/execute.test.ts) — GET with JSON and
  headers, redirect plus gzip, POST body and query, 500 severity, secret masking.
- [tests/activation.test.ts](../../includes/vs-code/tests/activation.test.ts) — CodeLens → send →
  ghost text end to end against a local server.
- [tests/runner.test.ts](../../includes/obsidian/tests/runner.test.ts) — env precedence, masking,
  latest-run-wins, Repeat, missing variables.
