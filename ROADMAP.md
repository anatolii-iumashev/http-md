# ROADMAP

- [ ] what is next move?
- [x] add version for includes/obsidian — ./docs/rfc/obsidian-plugin.md

- [ ] check use httpie cli
  - [ ] надо чтобы оба плагина проверяли наличие httpie cli и работали через него
  - [ ] если это рабочее решение
- [ ] как лучше использовать переменные из .env? [https://httpie.io/docs/cli/environment-variables](https://httpie.io/docs/cli/environment-variables)



- [x] response tab: read-only document (no file, no save prompt), syntax highlighting, “Save response as…” - ./docs/rfc/archive/readonly-response-tabs.md
- [x] open response as new tab but not create new file. but support save file if need (see `docs/rfc/untitled-response-tabs.md`)
- [x] mv README.md to docs/rfc/mvp/rfc.md
- [x] write README.md for people
- [x] translate extension to english
- [x] Identifier rewrite to aiiddqd.`.http-md`
- [ ] analize [https://marketplace.visualstudio.com/items?itemName=humao.rest-client](https://marketplace.visualstudio.com/items?itemName=humao.rest-client)

## test

```http
http GET https://prim3.clmedical.ru/ping
```

## test

```http
http GET https://ya.ru
```