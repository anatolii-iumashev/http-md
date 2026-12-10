# http-md

Executable HTTP requests in Markdown — one shared core, two desktop hosts, side by side in this
repository.

| Host | Folder | What you get |
| :--- | :--- | :--- |
| **VS Code** | [`includes/vs-code`](includes/vs-code/README.md) | A "▶ Send" CodeLens above `http` / `rest` / `httpie` blocks and in `.http` / `.rest` / `.httpie` files; responses in a read-only editor tab. |
| **Obsidian** (desktop) | [`includes/obsidian`](includes/obsidian/README.md) | Send buttons in Reading view, a "Send request at cursor" command, responses in the right-sidebar view. |

Write HTTPie or REST Client syntax — dialect auto-detection included:

````markdown
```httpie
http POST https://api.example.com/users \
  name=Jason \
  year:=2001
```
````

## Layout

```
includes/vs-code/   the VS Code extension (its own package.json, manifest, tests, samples)
includes/obsidian/  the Obsidian plugin (manifest.json, src/, tests/, dist/ build output)
docs/               RFCs, including docs/rfc/obsidian-plugin.md
```

The Obsidian plugin reuses the parser, executors and response formatter from `includes/vs-code/src/`;
only its discovery, variable and UI adapters live in `includes/obsidian`.

## Build and test

From the repository root:

```bash
npm install
npm run check                  # typecheck + tests + both builds

make build                     # both plugins
make build-vscode              # includes/vs-code/dist/extension.js
make build-obsidian            # includes/obsidian/dist/http-md-<version>/

make install-vscode            # package + code --install-extension
make install-obsidian VAULT=/path/to/vault
make install                   # VS Code always; Obsidian too when VAULT is set
```

`make help` lists all targets; `make list` shows built VSIX files and Obsidian version folders.
Each workspace also works alone: `cd includes/vs-code && npm run build`, or
`cd includes/obsidian && npm run build`.

## Documentation

- [docs/specs/index.md](docs/specs/index.md) — the current behavior specification for both hosts.
- [includes/vs-code/README.md](includes/vs-code/README.md) — VS Code install, syntax, settings.
- [includes/vs-code/DEVELOPMENT.md](includes/vs-code/DEVELOPMENT.md) — extension build, structure, tests.
- [includes/obsidian/README.md](includes/obsidian/README.md) — Obsidian install, commands, settings.
- [docs/rfc/archive/mvp/rfc.md](docs/rfc/archive/mvp/rfc.md) — original VS Code RFC.
- [docs/rfc/obsidian-plugin.md](docs/rfc/obsidian-plugin.md) — Obsidian plugin RFC.
- [ROADMAP.md](ROADMAP.md) — what is next.

## License

MIT — see [includes/vs-code/LICENSE](includes/vs-code/LICENSE).
