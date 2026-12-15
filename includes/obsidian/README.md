# http-md for Obsidian

Run the `http`, `rest` and `httpie` code blocks of a Markdown note — and the `http …` command inside
a `bash`, `sh`, `shell` or `zsh` block — and read the response in the right sidebar. Same syntax and
response format as the [http-md VS Code extension](../../README.md).

Desktop only: the plugin uses Node.js HTTP clients, so it does not run on mobile.

## Build

From the repository root:

```bash
npm install
npm run build:obsidian        # includes/obsidian/dist/http-md-<version>/
npm run check:obsidian        # typecheck + tests + build for this package
```

From this folder: `npm install && npm run build`.

## Build output

A production build writes a ready-to-install folder per version:

```
dist/
  http-md-0.1.0/
    manifest.json
    versions.json
    main.js
    styles.css
  http-md-0.1.1/     # an older or newer build stays next to it
  tests/             # node:test bundles
```

Old version folders are kept, so builds of different releases stay distinguishable. Rebuilding the
same version replaces that version's folder. The version comes from `manifest.json`; bump
`package.json` too — the build refuses when the two differ.

## Install into a vault

Every release of the plugin is its own GitHub Release. The easiest install is the release archive:
download `http-md-obsidian-X.Y.Z.zip` from the
[releases page](https://github.com/anatolii-iumashev/http-md/releases), unpack it into
`<vault>/.obsidian/plugins/` so that `.obsidian/plugins/http-md/manifest.json` exists, and enable
the plugin. The release title starts with `http-md Obsidian` and names the version; it carries this
file only. Releases are started by hand for one commit, and the VS Code extension is released
separately, so the two versions may differ.

From a checkout:

1. Build the version (see above).
2. Install it: `make install-obsidian VAULT=/path/to/vault` from the repository root, or copy the
   **contents** of `dist/http-md-<version>/` into `<vault>/.obsidian/plugins/http-md/` (this keeps
   an existing `data.json`).
3. In Obsidian: **Settings → Community plugins → Installed plugins**, refresh and enable **http-md**.
4. Reload the app (or the plugin) after replacing `main.js`.

For development, copy the folder into a test vault and use
`npm run watch -w includes/obsidian`; it rebuilds `dist/http-md-<version>/main.js`.

## Usage

### Reading view

Every `http`, `rest` and `httpie` block shows its source and a **▶ Send** button for each request
in it (several HTTPie commands or `###`-separated REST requests get one button each). Nothing is
sent while the note is rendered: a request runs only when you click its button.

A `bash`, `sh`, `shell` or `zsh` block gets a **▶ Send** button when it contains an `http …`
command. The body piped into the command is sent too, so a snippet like
`echo '{"a": 1}' | http POST https://example.test/x` runs as written. A shell block without an
`http …` command is shown as a highlighted code block without a button.

The button stores the note path and the request's start line. On click the plugin re-reads the
note and sends what is there now, so edits are picked up. If the block was removed, the plugin
reports an error instead of sending another request.

### From the editor (Source mode and Live Preview)

Run **http-md: Send request at cursor** from the command palette with the cursor inside a request
block. No hotkey is assigned by default; set one in **Settings → Hotkeys**.

### Response

The response opens in the **http-md response** view in the right sidebar:

- the response is split into **Request**, **Status**, **Headers**, **Body** and a timing footer.
  Headers and the body fold away with one click, the header section shows its count, and a JSON
  body becomes a tree of foldable nodes with **Expand all** / **Collapse all**; the first two
  levels are open, deeper values stay folded;
- text can be selected and copied as usual. Each section has **Copy**, every header line has its
  own copy button, and every JSON value copies just that subtree as JSON;
- **Find** — or Ctrl/Cmd+F while the view is focused — searches the response text, highlights every
  match and steps through them with Enter / Shift+Enter, opening folded sections when a match is
  inside one;
- **Repeat** re-reads the note and sends the current request text;
- **Go to request** opens the source note at the request;
- **Copy response** copies the formatted text;
- **Save response** asks for a vault path (default `http-md-responses/<timestamp>.<ext>`), creates
  missing folders and never silently overwrites an existing file.

The view is a single state shared by the plugin: closing and reopening it shows the last response
until the plugin reloads, and a newer response replaces the previous one.

Responses keep the theme's own colours: the request line, redirects, status line, headers and
timing line are distinct from the body, and JSON bodies are shown as a colour-coded tree. HTML/XML,
CSS and JavaScript bodies are code-highlighted through Obsidian's bundled Prism (no extra
dependency). HTML is shown as source text and never rendered, so `<script>` and other markup in a
response stays inactive. A JSON body with invalid text, more than 5,000 nodes, an unknown content
type, a body over 200,000 characters, or a Prism failure falls back to the full plain text without
losing the response. Copy and Save still use the original formatted text.

## Settings

| Setting | Default | Description |
| :--- | :--- | :--- |
| Execution engine | `native` | `native` — built-in client; `httpie-cli` — run the `http` command. |
| Dialect for the `http` label | `auto` | Also `httpie` or `rest`. The `httpie` and `rest` labels stay fixed. |
| Timeout | `30000` | Request timeout in milliseconds (minimum 1000). |
| Follow redirects | on | Up to 10 hops. |
| Verify TLS | on | Disable only for local self-signed servers. |
| HTTPie CLI executable | `http` | Used by `httpie-cli`. |
| Env file | empty | Vault-relative path, empty means `.env` in the vault root. |

Settings are stored per vault in the plugin's `data.json`; only the env file path is stored there,
never its values.

## Variables

- `{{NAME}}` — from the configured env file (default `<vault>/.env`) or from `env` / `dotenv`
  blocks in the note. Note blocks win over the file.
- `${env:NAME}` — a desktop process environment variable.
- `${secret:NAME}` — **not supported** in Obsidian; the request is rejected with a message naming
  the supported sources.
- Values with sensitive names (`TOKEN`, `SECRET`, `PASSWORD`, `API_KEY`, …) are masked as `***` in
  the response.

The env file is read through Obsidian's adapter API, because the Vault API cannot see hidden
dotfiles. Only paths inside the vault are accepted; absolute paths and `..` are rejected.

## Limitations (0.1.0)

- No mobile support, inline Live Preview widgets or `.http` / `.rest` / `.httpie` file editors.
- No response history, request chaining, OAuth, multipart, streaming or automatic execution.
- Request labels are fixed to `http`, `rest`, `httpie`; `bash`, `sh`, `shell` and `zsh` blocks are
  scanned for `http …` commands too.
- Not published to Community Plugins yet; install from this folder.

## Development

From the repository root:

```bash
npm run typecheck -w includes/obsidian
npm run test -w includes/obsidian     # dist/tests
npm run build -w includes/obsidian
```

Tests use `node:test` and cover the host-neutral pipeline, request re-identification, path rules,
the latest-run-wins rule and the highlight model without a real Obsidian app. Lifecycle and UI are
checked in a real desktop test vault:

1. copy `dist/http-md-<version>/` into `.obsidian/plugins/http-md` and enable it;
2. send a request from Reading view and from the cursor command;
3. check Repeat, Go to request, Copy, Save, `.env`, an invalid block and a failed request;
4. confirm that a JSON/HTML response is highlighted in both themes and that hostile markup in a
   body stays inactive text;
5. confirm that reopening the view restores the last response and that disabling/enabling the
   plugin does not duplicate commands or buttons;
6. select part of a response and copy it, fold Headers and Body, expand/collapse JSON nodes, and
   step through a search with Enter and Shift+Enter while a collapsed section holds a match.

The plugin reuses `../vs-code/src/parser`, `../vs-code/src/execute` and `../vs-code/src/render`
from the sibling VS Code extension and keeps only Obsidian's discovery, variable and UI adapters
here. The VS Code package is not modified by this one; when a parser or executor change lands
there, rebuild the plugin.
