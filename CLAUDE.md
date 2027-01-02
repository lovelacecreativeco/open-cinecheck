# Open CineCheck

The open-source, white-label equipment checkout (AGPL-3.0). GitHub: `lovelacecreativeco/open-cinecheck`, default
branch `main`. What this file says holds for any coding assistant and for people.

## Rules

- **For any gear room**: no school's or company's own names, data, wording or one-off features. Names of your own that
  mustn't slip in go in `.private-names` (git leaves it out; a test looks for them).
- **No competitor names**: in code, docs and commits, call other products "paid competitors"
  (opencinecheck.com/docs/developers/notes/compared is the comparison).
- **Optional features are plugins**: a folder under `src/plugins/<id>`, listed in `src/plugins/registry.ts`,
  installed on Settings → Plugins and inert when off. What is core and what is a plugin is decided by the test in
  opencinecheck.com/docs/developers/core-and-plugins: the asset register and the custody loop are core, so a base install with no plugins
  brings a catalog in without losing anything.
- **Every plugin has a row in opencinecheck.com/docs/developers/notes/plugin-outcomes** saying what a person does and what changes; hooks in
  `src/lib/plugin-api.ts` and `src/lib/plugin-api.md` agree (a test checks).
- **Made to be extended and changed** (opencinecheck.com/docs/developers/extending): this comes before every other design choice. The core
  never asks for a plugin by name: it asks every plugin the same question. What a person can do on a page, the API can
  do too, by the same rules. Released addresses, fields and hooks only grow. Two tests hold this
  (`made-to-change.test.ts`, `api-contract.test.ts`); their lists of exceptions only get shorter.
- **Never edit an applied migration**: add a new numbered one under `migrations/sqlite` and `migrations/postgres`.
- **Every PR bumps the version** in `package.json` (and `package-lock.json`).
- Use the existing design system and components; no CDN, no outside fonts or scripts.
- **What is for paper is a PDF** made by `core.document` (pdf-lib), opened with `PaperLink`; never the web page printed.
- **The docs are a site of their own** (opencinecheck.com/docs), in the repository `open-cinecheck-docs`: there is no `docs/`
  folder here. A change people would notice changes its page there too. With that repository beside this one (or named by
  `DOCS_DIR`), `npm test` holds its pages to the code. Two things stay here because the app shows them: the guides
  (`src/lib/guides`) and the plugin contract (`src/lib/plugin-api.md`).
- Plain words on screen and in docs; works without JavaScript, at phone width, light and dark.

- **Hold a new feature against opencinecheck.com/docs/developers/lessons**: does the record stay true, does it work on a bad day, does it say
  when it stopped? A minute job goes through `job()` or a plugin's `tick`, so System status can say when it last worked.

## Tests

- `npm run check`, `npm run lint`, `npm test` (unit), `npm run test:e2e` (browser; `npx playwright install chromium` first).
- Browser specs in `tests/e2e` run one at a time in name order and share one database, so later files rely on
  earlier ones (`01-first-run.spec.ts` makes the admin and Ada Park). A new spec takes the next number.
- Postgres: set `TEST_PG` / `E2E_PG` (see the end of opencinecheck.com/docs/developers/database).
- GitHub's CI doesn't run on pushes or pull requests: it runs only when started by hand. Before a PR, run
  `npm run ci:local`: all of CI in Docker on this computer (Linux, Node 22, SQLite and Postgres 16, browser tests),
  uncommitted changes included, and say in the PR that it passed.
