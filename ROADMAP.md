# ROADMAP

- [ ] what is next move?
- [x] add github actions to build and attach artifacts as prepared modules with versions to release page on github
  - [x] start with 0.1 version for both includes - like 1 alfa version
  - [x] развивать минорные и мажорные версии сообща
  - [x] отдельно можно править правки как патч версию
  - [x] но каждый комит в главной ветке тегается и релизится и на странице релиза должны быть архивы про каждый плагин - чтобы скачать и установить
  - ./docs/rfc/github-release-automation.md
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