# Contributing to CineCheck

Thank you for helping. CineCheck is used at a counter by people in a hurry, and by students and customers who may
use a screen reader or a phone. Changes are judged by whether they keep it correct, accessible and plain.

- [Set up](#set-up)
- [Branches](#branches)
- [Before you open a pull request](#before-you-open-a-pull-request)
- [Where code goes](#where-code-goes)
- [Conventions](#conventions)
- [TypeScript and Svelte style](#typescript-and-svelte-style)

## Set up

```sh
npm install --ignore-scripts
npx playwright install chromium      # for the browser tests
npm run dev                          # http://localhost:5173
```

[Working on the code](https://opencinecheck.com/docs/developers/working-on-the-code) has the rest: sample records, every command, how the tests work.

## Branches

- Branch from `main`, and open the pull request against `main`. Nobody commits to `main` directly.
- Name the branch by what it does: `fix/late-fee-rounding`, `feature/label-rolls`, `tests/postgres`.
- One subject for each pull request. If the title needs an "and", it is probably two.
- Commit messages say what is different for the person using it, in one sentence: "A piece scanned in by mistake can go
  back out", not "Refactor scan handler".

## Before you open a pull request

```sh
npm run check        # types: 0 errors, 0 warnings
npm run lint         # mistakes the types can't see: nothing found
npm test             # unit tests on SQLite
npm run test:e2e     # builds, then the browser tests
npm run ci:local     # all of it, on Linux, on SQLite and Postgres, in Docker
```

GitHub doesn't test pull requests by itself, so run `npm run ci:local` and say in the pull request that it passed. If you
can't run Docker, say that, and list what you did run.

- [ ] `npm run ci:local` passed on the files as they are.
- [ ] The version in `package.json` and `package-lock.json` is higher. Every pull request raises it.
- [ ] A fix has a test that failed before it.
- [ ] A new page or action has a test that someone signed out, and someone whose role doesn't allow it, are refused.
- [ ] A new page works without JavaScript, at 320 px wide, in light and dark, and has an axe check in its browser test.
- [ ] A migration is a new file with the next number and a short name (`043_phones.sql`), in **both** `migrations/sqlite` and
      `migrations/postgres`. Applied ones never change. A new column is also in `src/lib/server/schema.ts`.
- [ ] What a person can do on a new page, a program can do through the API, by the same rules.
- [ ] A new plugin has a part in [What each plugin delivers](https://opencinecheck.com/docs/developers/notes/plugin-outcomes), and a new hook is in
      [src/lib/plugin-api.md](src/lib/plugin-api.md).
- [ ] The documents still say what the app does. A new route, form or variable is in them (`npm test` checks).
- [ ] Pictures show made-up records only.

## Where code goes

Read [How it is built](https://opencinecheck.com/docs/developers/how-it-is-built) first, then [What to use for which change](https://opencinecheck.com/docs/developers/extending).

- **A feature that isn't checkouts is a plugin** ([src/lib/plugin-api.md](src/lib/plugin-api.md)): its own folder under
  `src/plugins/`, its own `p_<id>_` tables, reaching the core only through `ctx.core`. A plugin that is off does nothing.
- **The core never asks for a plugin by name.** It asks every plugin the same question.
- **A decision goes in a pure file** in `src/lib`, where a test can reach it without a database. What reads and writes goes
  in `src/lib/server`.
- **What programs rely on only grows.** Addresses, fields and hooks that were released aren't renamed or taken away.

## Conventions

**Custody.** Anything that adds demand or moves gear goes through `src/lib/server/custody.ts`, inside one
transaction, with the decision in a pure function that has unit tests. Never write `assignments`, `bookings` or
`items` from a plugin.

**Database.** Every query uses bound parameters (Kysely `sql` templates, or `?` in a plugin's `ctx.db`), in SQL that both
databases understand ([The database](https://opencinecheck.com/docs/developers/database)). If you touched the database layer or a migration, run the
unit tests on Postgres too.

**Security.** Check the permission on the server for every staff page and action. Keys and passwords are stored with
`seal()` and never shown back. The audit log holds ids and counts only: never a note, a message, a contact detail or
a secret. No inline scripts or `style=""` attributes (the Content Security Policy refuses them).

**Accessibility.** Everything a borrower or customer sees meets WCAG 2.2 AA: real labels, errors tied to their field
with `aria-invalid` and `aria-describedby`, an error summary that takes focus, 44 px touch targets, words and not
color alone, `prefers-reduced-motion` respected.

**Looks.** Use the components in `src/lib/components` and the colors and sizes in `src/app.css`
([DESIGN.md](DESIGN.md)). No CDN, no fonts or scripts from elsewhere.

**Words.** Say what something does in plain words, in the voice of a helpful person at the counter. Name a button
by what it does ("Book it", not "Submit"). Errors say what went wrong and how to fix it. American spelling (a test
checks). No names of real schools, companies or people in code, docs or test data: use `example.org` addresses.

**Tests.** They never call a real payment, email, sign-in or AI service: plugins that talk to one are pointed at a
stand-in ([Configuration](https://opencinecheck.com/docs/hosting/configuration#only-for-tests)).

## TypeScript and Svelte style

There is no formatter. These are the habits the code already has.

| | |
|---|---|
| **Layout** | Tabs, single quotes, semicolons, no trailing commas. Long lines are fine when they are one thought |
| **Names** | What a thing is, in full words: `bookingLines`, not `data`. Functions that answer a problem in words end in `Problem` and return `string \| null` |
| **Results** | A refusal is a value, not an exception: `{ ok: false, message }`. `error()` and `redirect()` only in routes and in the helpers a route calls first, like `requirePerm` |
| **Types** | `strict`. No `any` where a type can be written. Types shared with plugins live in `src/lib/plugin-api.ts` |
| **Imports** | `./file.ts`, with the ending, inside `src/lib` and `src/plugins`; `$lib/…` in routes and components |
| **Comments** | Each file starts with what it is for. Each exported thing has a `/** … */` that says **why** it is there or what isn't obvious, not its name again. `@throws` always. A function of 15 lines or more says what each parameter is (`@param`) and what comes back (`@returns`); a shorter one where the name and type don't say it. `s`, `now` and `staffId` mean the same everywhere and are explained once, at the top of [Server modules](https://opencinecheck.com/docs/developers/code/server-modules). A test checks |
| **Svelte** | Runes: `$props`, `$state`, `$derived`, and `$effect` only for what leaves the component. No stores |
| **Components** | A `@component` note on top: what it is for, its props, its snippets, an example |
| **Forms** | A plain `<form method="post" action="?/name">` that works alone, then `use:enhance` |
| **Lists in the address** | Search, filters and how many rows are in the address, not in the component |

## Reporting a security problem

Please don't open a public issue: see [SECURITY.md](SECURITY.md).

## License

By contributing you agree that your contribution is licensed under the AGPL-3.0, like the rest of CineCheck.
