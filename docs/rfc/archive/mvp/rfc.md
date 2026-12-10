# RFC: http-md — executable HTTP blocks and files in VS Code

| Field                          | Value                                           |
| :----------------------------- | :---------------------------------------------- |
| **Status**                     | Draft / Proposed                                |
| **Version**                    | 0.2                                             |
| **Target platform**            | Visual Studio Code (Desktop)                    |
| **Extension name**             | `http-md`                                       |
| **Supported files**            | `.http`, `.rest`, `.httpie`                     |
| **Supported fence labels**     | `http`, `rest`, `httpie`                        |
| **Base semantics**             | HTTPie (with REST Client syntax auto-detection) |

> This document describes the extension's **intent and decisions**. User documentation is in
> [README.md](../../../README.md); build and internals are in [DEVELOPMENT.md](../../../DEVELOPMENT.md).

---

## 1. Abstract

`http-md` is a VS Code extension that:

1. Lets you describe and **execute HTTP requests directly in Markdown files** inside `http`, `rest`, and `httpie` fenced blocks.
2. Supports **standalone files** `.http`, `.rest`, `.httpie` with the same run logic ("▶ Send" CodeLens above every request).
3. Uses **HTTPie** as its base syntax (`http GET https://… key=value`) and also recognizes **REST Client syntax** (`GET https://…` + headers) for backward compatibility with existing `.http` files.

The key idea: **the extension is named `http-md`, while block labels and file extensions are `http` / `rest` / `httpie`**, so users work in familiar formats without memorizing a new name.

---

## 2. Motivation

- **HTTPie Client** works only with `.httpie` and cannot handle Markdown.
- **REST Client** handles `http` Markdown blocks but does not use HTTPie syntax.
- Users need **one tool** covering both Markdown and `.http` / `.rest` / `.httpie`, preferably with HTTPie syntax.
- The name `http-md` reflects the key scenario (HTTP in Markdown) without imposing a custom block language.

---

## 3. Goals and non-goals

### 3.1. Goals

1. Execute HTTP requests from `http`, `rest`, `httpie` Markdown blocks in one click (CodeLens / preview).
2. Execute requests from `.http`, `.rest`, `.httpie` files.
3. Base syntax is HTTPie; for `http` and `rest`, auto-detect REST Client syntax.
4. Readable response output (status, headers, body) in the editor and in the Markdown preview.
5. Security: work only in a Trusted Workspace; requests run only on an explicit user action.

### 3.2. Non-goals

- A full replacement for the HTTPie CLI (complex pipes, upload scenarios, streaming).
- Executing arbitrary code from Markdown.
- Reinventing REST Client grammar — only parse-level compatibility.

---

## 4. User experience

### 4.1. Markdown file

````markdown
# API documentation

## Get a user (HTTPie style)

```httpie
http GET https://api.example.com/users/1 \
  Authorization:"Bearer TOKEN" \
  Accept:application/json
```

## Create a user (HTTPie style)

```http
http POST https://api.example.com/users \
  name=Jason \
  year:=2001
```

## Legacy request (REST Client style)

```rest
GET https://api.example.com/users/1
Authorization: Bearer TOKEN
Accept: application/json

###
POST https://api.example.com/users
Content-Type: application/json

{"name": "Jason", "year": 2001}
```
````

A **"▶ Send" CodeLens** appears above every block. The result is shown:

- **in a separate tab** with the response (default) — a regular text tab: scrolling, search,
  copying, `Save As`. It has "↻ Repeat request" and "Go to request" CodeLenses,
  buttons in the tab title, and the same shortcut `⌘⌥R` / `Ctrl+Alt+R`;
- in the editor — a short ghost line under the block (`▸ 200 OK · 765 ms · 427.0 KB`);
- in the `http-md` log (Output Channel);
- in the Markdown preview — as a collapsible widget under the block.

### 4.2. Standalone `.http` / `.rest` / `.httpie` files

The same CodeLenses above every request (`###` separator for files, as in REST Client; in `.httpie` every `http …` command counts as a request). The result is a response tab, a ghost line, or a panel.

---

## 5. Syntax and dialects

The extension distinguishes **two dialects** within one parser:

| Dialect         | Marker                                | Example                                          |
| :-------------- | :------------------------------------ | :----------------------------------------------- |
| **HTTPie**      | First token is `http`                 | `http GET https://api/users name=Jason`          |
| **REST Client** | First token is a method (`GET`/`POST`/…) | `GET https://api/users` + `Header: value` lines |

### 5.1. Mapping labels and extensions to dialects

| Label / file         | Behavior                                                            |
| :------------------- | :------------------------------------------------------------------ |
| `httpie` / `.httpie` | HTTPie syntax only.                                                 |
| `rest` / `.rest`     | REST Client syntax only.                                            |
| `http` / `.http`     | **Auto-detect**: starts with `http` → HTTPie; otherwise → REST Client. |

This gives backward compatibility: old `.http` files written for REST Client keep working, while new ones can be written in HTTPie.

### 5.2. HTTPie grammar (core)

```
request   ::= "http" [method] url item*
method    ::= "GET"|"POST"|"PUT"|"PATCH"|"DELETE"|"HEAD"|"OPTIONS"
item      ::= header | data | json-data | query
header    ::= key ":" value
data      ::= key "=" value
json-data ::= key ":=" json-literal
query     ::= key "==" value
```

- Line continuation via `\`.
- `Content-Type: application/json` is added automatically when `data`/`json-data` is present and the header is not set explicitly.

### 5.3. REST Client grammar (compatibility)

```
request   ::= method url line*
line      ::= header | "" | json-body
header    ::= key ":" value
separator ::= "###"
```

- A blank line separates headers from the body.
- `###` separates several requests in one file.
- Variables `{{name}}` — see §9.

---

## 6. Architecture

### 6.1. Components

```
┌────────────────────────────────────────────────────────────────┐
│                       VS Code Extension Host                    │
│                                                                  │
│  ┌────────────────┐   ┌───────────────┐   ┌──────────────────┐ │
│  │ Document       │   │ Parser        │   │ Executor         │ │
│  │ Scanner:       │──▶│ (HTTPie +     │──▶│ (Native undici / │ │
│  │ - markdown     │   │  REST Client) │   │  httpie-cli)     │ │
│  │ - *.http/rest/ │   └───────────────┘   └──────────────────┘ │
│  │   httpie       │            │                    │          │
│  └────────────────┘            │                    │          │
│           │                    ▼                    ▼          │
│           │           ┌─────────────────┐  ┌──────────────────┐│
│           └──────────▶│ CodeLens / Cmd  │  │ Output: ghost /  ││
│                       └─────────────────┘  │ OutputChannel /  ││
│                                            │ Preview Webview  ││
│                                            └──────────────────┘│
└────────────────────────────────────────────────────────────────┘
```

### 6.2. Document scanning

- **Markdown**: a `CodeLensProvider` for `language: markdown` finds fenced blocks labeled `http`, `rest`, `httpie` and adds a CodeLens with the block's range.
- **`.http` / `.rest` / `.httpie` files**: a `CodeLensProvider` with a `DocumentSelector` based on the **file pattern** (`{ scheme: 'file', pattern: '**/*.http' }`, etc.) rather than the language ID — this lets it work regardless of which language ID the file is assigned (see §7).

### 6.3. Execution

Two modes (`httpMd.executionMode` setting):

| Mode                    | Description                                                                                        |
| :---------------------- | :-------------------------------------------------------------------------------------------------- |
| `native` (default)      | Parsing + sending via `undici`. Requires no HTTPie installation.                                   |
| `httpie-cli`            | Building argv and running `http` (HTTPie CLI) without `shell: true`. 100% CLI compatibility.       |

### 6.4. Display

- **Ghost text** — a short status line (`▸ 200 · 42 ms`) in the editor below the request block; the full response is in the hover.
- **Response tab** — the default (`httpMd.resultDisplay=editor`): a regular unsaved `untitled`
  editor with language `http-md-response`. The extension never writes it to disk; the user can
  Save As from VS Code. Repeating a request updates this tab only while it is still an untouched
  untitled response — a saved or manually edited tab becomes the user's snapshot and the next
  response opens in a new tab.
- **`http-md` OutputChannel** — the request log; `httpMd.resultDisplay=output` shows it instead of a tab.
- **Markdown Preview** — via a `markdown-it` plugin + `previewScripts` (following Mermaid's example): the block is replaced with a placeholder element, clicking "▶ Send" sends the request from the webview and renders the response.

---

## 7. Registering languages, file extensions, and fence labels

This is a key section, because the labels `http` / `rest` / `httpie` may overlap with other extensions.

### 7.1. What we register

| Artifact                 | Action                                                                                                                                                        |
| :----------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.httpie` extension      | Register the `httpie` language (ID `httpie`).                                                                                                                |
| `.rest` extension        | Register the `rest` language (ID `rest`).                                                                                                                    |
| `.http` extension        | **Do not register the `http` language** — to avoid a conflict with `humao.rest-client`, which already owns that ID. The CodeLens works via the `**/*.http` glob. |
| Fence `httpie` / `rest`  | Highlighting comes from the languages we register.                                                                                                          |
| Fence `http`             | Highlighting comes from REST Client (if installed); otherwise none. Execution always works.                                                                 |
| Fence labels for CodeLens | All three (`http`, `rest`, `httpie`) are recognized by the Markdown scanner.                                                                                |

### 7.2. Conflict resolution

- If the user has REST Client installed, `.http` files get highlighting from it; `http-md` only adds the CodeLens and the "▶ Send" command. This is cooperation, not a conflict.
- If `http-md` and HTTPie Client (`anhkhoakz.httpie-client`) both claim the `httpie` ID, VS Code shows a conflict warning. A flag is provided in the settings, `httpMd.registerHttpieLanguage: true | false` — on a conflict the user can disable registration in one of the extensions. **Recommended default behavior:** `true`; on detecting a conflict (via `vscode.extensions.getExtension`) the extension automatically switches to "do not register the language, CodeLens only".
- For `.http` and `.rest` there is a similar flag, `httpMd.registerRestLanguage` (default `true`) — `.rest` is not yet claimed by popular extensions, but this leaves room for the future.

### 7.3. Grammars

- We ship TextMate grammars for `httpie` and `rest` (highlighting `:=`, `==`, `\` continuations).
- For the `http` fence without an external grammar, a future version may add an **injection grammar** (`injectTo: ["markdown"]`), but v0.1 does not need it.

---

## 8. Security

1. **Trusted Workspace**: the CodeLens and the Send command are inactive in Restricted Mode.
2. **Explicit action only**: no auto-execution when a file or preview is opened.
3. **Output sanitization**: the response body is shown as text; HTML — only via the "Render as HTML" button.
4. **`httpie-cli`**: arguments are passed as an array, without `shell: true`; URLs and headers are validated for the absence of `\0` and non-printable characters.
5. **Secrets**: `${env:NAME}` and `${secret:NAME}` — read from `process.env` / `context.secrets`; values never reach the logs or ghost text (masked as `***`).

---

## 9. Variables and environments (minimum for v0.1)

- `${env:NAME}` — environment variables.
- `${secret:NAME}` — VS Code `SecretStorage`.
- `{{name}}` — variables declared in an `.env`-like block at the top of the Markdown (`env`) or in `.http-md.env` in the workspace root (compatible with REST Client).
- Environment selection via QuickPick (`dev` / `staging` / `prod`) — planned for v0.2.

---

## 10. Configuration

| Setting                         | Type                                   | Default                    | Description                     |
| :------------------------------ | :------------------------------------- | :------------------------- | :------------------------------ |
| `httpMd.executionMode`          | `"native"` \| `"httpie-cli"`           | `"native"`                 | Execution engine                |
| `httpMd.showCodeLens`           | boolean                                | `true`                     | The "▶ Send" button             |
| `httpMd.resultDisplay`          | `"editor"` \| `"ghost"` \| `"output"`  | `"editor"`                 | Where to show the full response |
| `httpMd.timeoutMs`              | number                                 | `30000`                    | Timeout                         |
| `httpMd.followRedirects`        | boolean                                | `true`                     | Follow redirects                |
| `httpMd.httpieCliPath`          | string                                 | `"http"`                   | Path to the HTTPie CLI          |
| `httpMd.fenceLabels`            | string[]                               | `["http","rest","httpie"]` | Fence block labels              |
| `httpMd.registerHttpieLanguage` | boolean                                | `true`                     | Whether to register the `httpie` ID |
| `httpMd.registerRestLanguage`   | boolean                                | `true`                     | Whether to register the `rest` ID   |
| `httpMd.httpDialect`            | `"auto"` \| `"httpie"` \| `"rest"`     | `"auto"`                   | Dialect for `http` / `.http`    |

---

## 11. v0.1 limitations

- No file uploads (`@file`), multipart, or streaming.
- No request chaining or substituting a response into the next request.
- A limited set of auth schemes (Bearer, Basic; OAuth — v0.2).
- In `.http` files only one "active" request between `###` separators is supported — no parallel execution.

---

## 12. Roadmap

| Version | Content                                                                                                                |
| :------ | :--------------------------------------------------------------------------------------------------------------------- |
| **0.1** | Markdown blocks + `.httpie`/`.rest`/`.http` files, HTTPie + REST Client parser, ghost text, CodeLens, Trusted Workspace |
| **0.2** | Response tab (repeat request, go to request), Markdown Preview widget, environments (dev/staging/prod), OAuth/API key, export to `.http` (REST Client) |
| **0.3** | Request chaining, injection grammar for `http`, OpenAPI integration                                                   |

---

## 13. Open questions

1. **`httpie` ID conflict** with HTTPie Client — keep auto-disabling registration, or require a manual flag?
2. **Default dialect for `http`** — `auto` (the current proposal) or explicit `httpie`, to avoid confusing new users?
3. **`###` separator** in `.httpie` — ignore it (each `http …` command is independent) or treat it as an error?
4. **`.httpie` → `.http` export** — is it needed in v0.1 for migration?

---

## 14. Conclusion

`http-md` is **one tool** for HTTP requests in VS Code that accepts formats users already know (`http`, `rest`, `httpie` and the files of the same names) and works in two dialects with HTTPie as the priority. The key design decision is **not to invent a new block label**, but to fit into the existing ones, carefully resolving language ID conflicts through glob selectors and registration flags. This design provides compatibility with REST Client and HTTPie Client while keeping HTTPie syntax the extension's "first-class citizen".
