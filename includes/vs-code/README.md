# http-md

HTTP requests right inside Markdown and in `.http` / `.rest` / `.httpie` files — from VS Code, without switching to a terminal and without copying responses by hand.

Write a request in a block — a **▶ Send** button appears above it. The response opens in the next tab: status, headers, body.

````markdown
## Create a user

```httpie
http POST https://api.example.com/users \
  name=Jason \
  year:=2001
```
````

The key point: this is **one** extension for both Markdown and plain `.http` files, and you choose the syntax yourself — HTTPie or REST Client.

## Features

- **Markdown blocks** `http`, `rest`, `httpie` — a request runs from the button above the block (CodeLens).
- **Shell blocks** `bash`, `sh`, `shell`, `zsh` — an `http …` command inside the script runs too, including a body piped in with `echo '…' | http …`.
- **Files** `.http`, `.rest`, `.httpie` — the same thing, with requests separated by `###`.
- **Two dialects**: HTTPie (`http GET … key=value`) and REST Client (`GET …` + headers), auto-detected from the first line.
- **Built-in HTTP client** — nothing else to install. You can switch to the HTTPie CLI if you prefer.
- **Variables and secrets**: `{{BASE_URL}}` from `.env`, `${env:HOME}`, `${secret:token}` from VS Code storage.
- **Response in a read-only tab** with highlighting, "Repeat", "Go to request" and "Save response as…", and the last request's status in the status bar.
- **Security**: sending is disabled outside a Trusted Workspace, and secret values are masked in the output.

## Installation

Every release of the extension is its own GitHub Release. Download `http-md-vscode-X.Y.Z.vsix` from
the [releases page](https://github.com/anatolii-iumashev/http-md/releases) and install it:

```bash
code --install-extension http-md-vscode-X.Y.Z.vsix
```

The release title starts with `http-md VS Code` and names the version; it carries this file only.
Releases are started by hand for one commit, and the Obsidian plugin is released separately, so the
two versions may differ.

From a checkout (both hosts share one npm workspace):

```bash
npm install
npm run package       # includes/vs-code/dist/http-md-<version>.vsix
make install-vscode   # package + code --install-extension (or run the command above manually)
```

From this folder alone, `npm install && npm run package` works too; the VSIX then lands in
`includes/vs-code/dist/`. `make install-vscode` takes the newest `.vsix` from there.

For development, open the `includes/vs-code` folder in VS Code and press **F5**: an Extension
Development Host window opens with the extension already loaded.

## Obsidian (desktop)

The same `http` / `rest` / `httpie` blocks run in Obsidian through the sibling plugin in
[`../obsidian`](../obsidian/README.md). Both packages live in this repository; the plugin reuses
the request parser, the executors and the response formatter from this extension, while the
extension sources stay untouched.

From the repository root:

```bash
npm install
npm run build:obsidian        # includes/obsidian/dist/http-md-<version>/
```

Copy the contents of `../obsidian/dist/http-md-<version>/` into
`<vault>/.obsidian/plugins/http-md/`, then enable **http-md** in **Settings → Community plugins**.
Reading view shows a **▶ Send** button under each request, **http-md: Send request at cursor**
works in Source mode and Live Preview, and responses open in the right sidebar with Repeat,
Go to request, Copy and Save. Variables come from the note's `env` block and a vault-relative
`.env`; `${secret:NAME}` is VS Code only. Obsidian mobile is not supported.

## Your first request

1. Open `includes/vs-code/samples/demo.md` (or `samples/demo.md` from this folder).
2. Press **▶ Send** above any block.
3. The response opens in a tab next to the source file.

If you don't want a separate response tab, set `httpMd.resultDisplay` to `ghost` (just a status line in the editor) or `output` (the "http-md" log).

## Syntax

### HTTPie

```
http [METHOD] URL [items...]
```

| Item          | What it does                    | Example                           |
| :------------ | :------------------------------ | :-------------------------------- |
| `Header:value` | HTTP header                    | `Accept:application/json`         |
| `key=value`   | string field of the JSON body   | `name=Jason`                      |
| `key:=json`   | field with a JSON value (number, array) | `year:=2001`, `tags:='["a","b"]'` |
| `key==value`  | query parameter                 | `page==2`                         |
| `#`           | comment                         | `# this is ignored`               |

The method can be omitted — `GET` is the default. Use `\` to continue on the next line. If the request has fields, `Content-Type: application/json` is added automatically.

Shorthands are supported: `:3000/path` (localhost with a port), `-a user:pass` / `--auth`, `--form`, `--json`.

### REST Client

```
METHOD URL
Header: value
Header: value

request body
```

A blank line separates headers from the body, `###` separates requests, and `# @name name` gives a request a name (shown in the ▶ Send button).

### Which dialect where

| Label / file                     | Behavior                                             |
| :------------------------------- | :--------------------------------------------------- |
| `httpie` / `.httpie`             | HTTPie only                                          |
| `rest` / `.rest`                 | REST Client only                                     |
| `http` / `.http`                 | auto-detect: starts with `http` → HTTPie, otherwise REST |
| `bash` / `sh` / `shell` / `zsh`  | shell script: every `http …` command runs             |

In `.http` the dialect is detected **per `###` block**, so an old REST Client file and a new HTTPie request can live side by side. You can force a dialect with the `httpMd.httpDialect` setting.

### HTTPie inside a shell block

A shell block may hold ordinary commands next to the request. The body a command pipes into `http` is sent as the request body, so a copied `echo … | http …` snippet runs as written:

````markdown
```bash
echo '{
  "phone_number": "79000000000"
}' | \
  http POST https://api.example.com/activate \
  Content-Type:application/json
```
````

`printf … | http …`, `cat <<'EOF' … EOF | http …` and `http … <<'EOF' … EOF` work the same way. A shell block without an `http …` command stays a plain code block. Blocks are found by label, so add other shell labels to `httpMd.fenceLabels` if you use them.

## Variables and secrets

Variables are looked up in order: the `env` block in the Markdown itself, then the files listed in `httpMd.envFiles` (`.env.http-md` and `.env` by default) in the workspace root.

```dotenv
BASE_URL=https://api.example.com
TOKEN=...
```

```httpie
http GET {{BASE_URL}}/users ${env:USER} Authorization:"Bearer {{TOKEN}}"
```

- `{{NAME}}` — from an env file or the `env` block.
- `${env:NAME}` — a process environment variable.
- `${secret:NAME}` — a value from VS Code SecretStorage (secrets are not entered through *Preferences: Open Settings* — use `${env:…}` or `.env`).

Values with names like `TOKEN`, `SECRET`, `PASSWORD`, `API_KEY`, `AUTH`, `COOKIE`, `SESSION` are masked in the output as `***`.

Copy `.env.http-md.example` → `.env.http-md` for the fastest start. The old pre-0.2.3 name `.http-md.env` is no longer read; rename it to `.env.http-md`.

## Responses

The response arrives in a separate tab (language `http-md-response`):

- status, time, size;
- response headers and body;
- **Repeat request** (`cmd+alt+r`), **Go to request** and **Save response as…** — buttons in
  the tab title.

The tab is read-only and lives in memory: nothing is written to the workspace, the tab is never
marked as unsaved, and closing it asks no questions. Search, copy and select work as usual;
syntax highlighting covers the status line, headers and redirects and the JSON/HTML body.
**Save response as…** (`cmd+shift+s` in that tab) writes a copy where you choose — the
suggested name carries a timestamp and the body's extension (`.json`, `.html`, `.txt`, …). The
extension never writes anything to disk on its own. Repeating a request replaces the content of
the same tab; the tab stays open and read-only, and any copy you saved is never touched.

While a request is running, the status bar shows `GET /users`, then `200 · 42 ms` (red on a 4xx/5xx error). Clicking the status opens the last response.

## Commands and keys

| Command                            | What it does                            | Key          |
| :--------------------------------- | :-------------------------------------- | :----------- |
| `httpMd.send`                      | send a request (the ▶ Send button)      | —            |
| `httpMd.sendAtCursor`              | send the request at the cursor          | `cmd+alt+r`  |
| `httpMd.repeatResponse`            | repeat the request from the open response | `cmd+alt+r` |
| `httpMd.openLastResponse`          | open the last response                  | —            |
| `httpMd.openRequestSource`         | go from a response to its request       | —            |
| `httpMd.saveResponse`              | save a copy of the response where you choose | `cmd+shift+s` in a response tab |
| `httpMd.showOutput`                | show the "http-md" log                  | —            |
| `httpMd.clearResults`              | clear results                           | —            |

`Ctrl+Alt+R` on Windows/Linux, `Cmd+Alt+R` on macOS.

## Settings

| Setting                         | Default                    | Description                                                     |
| :------------------------------ | :------------------------- | :-------------------------------------------------------------- |
| `httpMd.executionMode`          | `native`                   | `native` — built-in client, `httpie-cli` — run `http` from HTTPie. |
| `httpMd.resultDisplay`          | `editor`                   | `editor` — a tab, `ghost` — a line in the editor, `output` — the log. |
| `httpMd.showCodeLens`           | `true`                     | Show the ▶ Send buttons.                                        |
| `httpMd.httpDialect`            | `auto`                     | Dialect for `http` / `.http`: `auto`, `httpie`, `rest`.          |
| `httpMd.fenceLabels`            | `["http","rest","httpie","bash","sh","shell","zsh"]` | Which block labels count as requests; shell labels are read as scripts. |
| `httpMd.envFiles`               | `[".env.http-md",".env"]`  | Where the `{{name}}` variables come from.                       |
| `httpMd.timeoutMs`              | `30000`                    | Request timeout.                                                |
| `httpMd.followRedirects`        | `true`                     | Follow redirects (up to 10).                                    |
| `httpMd.verifyTls`              | `true`                     | Verify the TLS certificate. Disable for self-signed servers.    |
| `httpMd.httpieCliPath`          | `http`                     | Path to the HTTPie CLI for `httpie-cli` mode.                   |
| `httpMd.showStatusBar`          | `true`                     | Last request status in the status bar.                          |
| `httpMd.registerHttpieLanguage` | `true`                     | Show ▶ Send in `.httpie` (disable if another extension owns the files). |
| `httpMd.registerRestLanguage`   | `true`                     | The same for `.rest`.                                           |

## Compatibility with other extensions

- **REST Client** (`humao.rest-client`) — no conflict. It highlights `.http` files, and `http-md` adds ▶ Send buttons. The extension deliberately does not register its own `http` language.
- **HTTPie Client** — if it has "taken over" `.httpie`, disable `httpMd.registerHttpieLanguage` and `http-md` stops showing buttons in those files but keeps working in Markdown.

## Limitations

- No `@file`, multipart uploads, or response streaming.
- No request chaining (substituting a response into the next request) or OAuth.
- In VS Code there is no Markdown preview with a button right inside it — requests run from the
  editor; Obsidian has its own Reading-view buttons.
- Requests do not run in Restricted Mode — open the workspace as trusted (VS Code only; the
  Obsidian plugin asks for an explicit click per request).

## Documentation

- [../../docs/rfc/archive/mvp/rfc.md](../../docs/rfc/archive/mvp/rfc.md) — RFC: intent, architecture, decisions, and open questions.
- [../../docs/rfc/obsidian-plugin.md](../../docs/rfc/obsidian-plugin.md) — the Obsidian plugin RFC.
- [../obsidian/README.md](../obsidian/README.md) — Obsidian install, usage and settings.
- [DEVELOPMENT.md](DEVELOPMENT.md) — build, code structure, running tests.
- [../../ROADMAP.md](../../ROADMAP.md) — what's next.
- [../../CHANGELOG.md](../../CHANGELOG.md) — what changed, one section per day.

## License

MIT — see [LICENSE](LICENSE).
