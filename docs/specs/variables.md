---
title: "Variables, environment and secrets"
status: done
completed: 2026-12-10
rfc: ../rfc/obsidian-plugin.md
---

# Spec: Variables, environment and secrets

Requests may reference values from three sources: process environment, host secret storage, and
dotenv-style files or `env` blocks. This document defines the syntax, precedence, failure modes
and masking rules for both hosts.

Sources: [variables.ts](../../includes/vs-code/src/variables.ts),
[obsidian/variables.ts](../../includes/obsidian/src/variables.ts),
[obsidian/env.ts](../../includes/obsidian/src/env.ts),
[obsidian/vaultPath.ts](../../includes/obsidian/src/vaultPath.ts),
[render.ts](../../includes/vs-code/src/render.ts).

## 1. Syntax

| Form | Source | Missing value |
| :--- | :--- | :--- |
| `${env:NAME}` | `process.env` | Error: `environment variable "NAME" is not set` |
| `${secret:NAME}` | VS Code `SecretStorage` | Error when absent; Obsidian always rejects it |
| `{{NAME}}` | dotenv file(s) and note `env`/`dotenv` blocks | Error naming the supported sources |

A name for `${env:}` / `${secret:}` is any text up to the closing `}` and is trimmed. A `{{name}}`
must match `[\w.-]+`, may be surrounded by spaces, and is looked up case-sensitively.

Substitution applies to every request field: URL, header names, header values, query names, query
values, body, and each raw HTTPie token. This means a request sent through `httpie-cli` also gets
resolved tokens. Substitution is a single pass per form, applied in the order secret → env →
`{{name}}`.

## 2. Dotenv parsing

The same parser is used for env files and note blocks:

- lines are trimmed; blank lines and lines starting with `#` are skipped;
- `KEY=VALUE` and `export KEY=VALUE` are accepted;
- the key must match `[A-Za-z_][\w.-]*`;
- single or double quotes around the whole value are removed;
- inside double quotes, `\n` becomes a newline, `\"` becomes `"`, and `\\` becomes `\`;
- malformed lines are ignored, not errors;
- a key set twice in one source keeps the last value.

## 3. VS Code sources and precedence

### `{{name}}` lookup

1. `env` and `dotenv` fenced blocks in the current Markdown document, in document order (a later
   block overrides an earlier one).
2. The files listed in `httpMd.envFiles` in the workspace root, default
   `[".env.http-md", ".env"]`.

Document variables override file variables. Within `envFiles`, earlier entries win: the list is
read in reverse and assigned over the accumulating map, so `.env.http-md` overrides `.env` with the
defaults.

The workspace root is the folder containing the document, falling back to the first workspace
folder. With no folder, file variables are empty. File contents are cached per absolute path and
invalidated by mtime. The legacy name `.http-md.env` is not read.

### `${secret:NAME}`

Read through `ExtensionContext.secrets`. A missing key fails the request with
`secret "NAME" not found in SecretStorage`. Secret values are always queued for masking.

### `${env:NAME}`

Read from the extension host's `process.env`; missing keys fail the request.

## 4. Obsidian sources and precedence

### `{{name}}` lookup

1. `env` and `dotenv` blocks in the note, in document order.
2. The single configured env file.

Note variables override the file. The env file path is a plugin setting stored per vault:

- empty value means `.env` in the vault root;
- a configured value must be vault-relative: absolute paths (`/`, `~`, `\`, `C:\`), `..`
  segments and empty paths are rejected;
- backslashes are normalized to `/`, `.` segments and duplicate separators collapse;
- the file is read through the Obsidian adapter API, because the Vault API cannot see hidden
  dotfiles;
- contents are cached per path and invalidated by mtime.

The path, never the file contents, is stored in the plugin's `data.json`.

### `${env:NAME}` and `${secret:NAME}`

`${env:NAME}` reads the desktop `process.env`. `${secret:NAME}` is not supported and always fails
with a message naming the supported sources:

> secret "NAME" is not available in Obsidian. Use `{{NAME}}` from .env or a note env block, or
> `${env:NAME}`.

## 5. Failure behavior

An unresolved variable aborts the request before the engine is called. No request is sent, and
the host shows the error through its normal error path. A request with several variables fails on
the first one it cannot resolve.

## 6. Secret masking

### Registration

A value is queued for masking when:

- it comes from `${secret:NAME}` — always; or
- it comes from `{{NAME}}` where `NAME` matches `/(token|secret|passw|api[-_]?key|auth|cookie|session)/i`
  and the resolved value is at least 6 characters long.

`${env:NAME}` values are **not** registered just because the name looks sensitive.

### Replacement

`maskSecrets` replaces every occurrence of each registered value with `***`, but only for values of
at least 4 characters. Masking is applied to the formatted response text, which includes the
request label (method + URL), the status line, headers, body and metadata; in `httpie-cli` mode the
raw CLI output is masked the same way.

### Known gaps

Masking is scoped to that formatted text. Values shorter than 4 characters are not replaced.
`${env:NAME}` values remain visible unless the same value also arrives through a sensitive
`{{NAME}}`. In VS Code, the pending status-bar text/tooltip and the output-channel header line show
the resolved method and URL outside the masked block.

The code never writes env values, secret values, headers, bodies or responses to disk on its own;
Obsidian stores only setting values.

## Acceptance tests

- [tests/runner.test.ts](../../includes/obsidian/tests/runner.test.ts) — note env wins over the
  env file; env-file values fill gaps; sensitive values are masked; missing variables stay errors
  and send nothing.
- [tests/execute.test.ts](../../includes/vs-code/tests/execute.test.ts) — `maskSecrets` replaces
  registered values.
- [tests/discovery.test.ts](../../includes/obsidian/tests/discovery.test.ts) — note `env` blocks
  feed the variables.
- [tests/vault-path.test.ts](../../includes/obsidian/tests/vault-path.test.ts) — empty env path
  means `.env`, absolute/traversal paths are rejected, normalization stays inside the vault.
