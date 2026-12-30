# Putting CineCheck on a server

One process and one database. With Docker or without, it takes one command to start and keeps everything in one folder.

**Not a programmer?** This page is for somebody who has put a program on a server before. Give it to them, and ask for:

- a server that is always on, with a disk that stays
- an address of its own that starts with `https://`
- a copy of the backup every night, kept somewhere else

You do the rest yourself, in the browser: [Getting started](guides/getting-started.md).

**What it costs.** The program is free. You pay whoever rents you the server and the address, and Stripe or PayPal if you take
cards. Start with 1 GB of memory for it: that is also the most it may take in Docker until you say otherwise.

- [Choose a way](#choose-a-way)
- [With Docker](#with-docker)
- [With Node](#with-node)
- [Behind a proxy](#behind-a-proxy)
- [SQLite or Postgres](#sqlite-or-postgres)
- [What the build makes](#what-the-build-makes)
- [Environment](#environment)
- [Forms from another site](#forms-from-another-site)
- [Security headers](#security-headers)
- [Is it slow?](#is-it-slow)
- [Is it up?](#is-it-up)
- [Backups](#backups)
- [Updating](#updating)
- [Locked out](#locked-out)
- [Checks before a release](#checks-before-a-release)

## Choose a way

| | Docker | Node |
|---|---|---|
| You need | Docker with Compose | Node 22.18 or later |
| Start | `docker compose up -d --build` | `npm start` |
| Data | The `cinecheck-data` volume | `data/` beside the code |
| Restarts by itself | Yes (`restart: unless-stopped`) | Set up a service yourself |

It needs a server that keeps running and a disk that stays. Hosts that start a program for each request, or that lose
their files on a restart, don't fit: the jobs that run each minute stop, and an SQLite file is lost.

## With Docker

There is no published image: Compose builds it from the code.

```bash
git clone https://github.com/lovelacecreativeco/open-cinecheck.git
cd open-cinecheck
cp .env.example .env
```

1. In `.env`, set `ORIGIN` to the address people will type, exactly: `https://gear.example.org`, or
   `http://192.168.1.20:3000`.
2. If you want to keep the key yourself, set `SECRET_KEY` to the output of `openssl rand -hex 32`. Left empty, the server
   makes one. On Postgres you have to set it.
3. Start it:

```bash
docker compose up -d --build
```

4. Open the address with `/admin` at the end. The first visit makes the first administrator, so do it before you tell
   anyone the address.

The container runs as the user `node`, listens on 3000 inside, and checks its own health every 30 seconds. `HOST_PORT` in
`.env` picks the port outside. In Dockhand or Portainer, make the stack from the Git repository, not by pasting the
compose file, since the image is built from the code.

## With Node

```bash
npm install --ignore-scripts
npm run build
ORIGIN=https://gear.example.org npm start
```

In PowerShell:

```powershell
$env:ORIGIN = 'https://gear.example.org'; npm start
```

It listens on port 3000 on every network address (`PORT` and `HOST` change that). To keep the settings in a file:

```bash
node --env-file=.env start.mjs
```

**Start it from the folder with the code**, since it finds `data/` and `migrations/` from there. Use `npm start` or
`start.mjs`, not `node build`: they allow uploads up to 25 MB, where `node build` alone stops at 512 KB.

## Behind a proxy

Caddy, nginx, Traefik, a load balancer or a tunnel in front usually handles `https`. Three settings matter:

```bash
ORIGIN=https://gear.example.org
ADDRESS_HEADER=x-forwarded-for
XFF_DEPTH=1
```

- `ORIGIN` is the address outside, with `https`. Sign-in cookies are marked secure because of it.
- `ADDRESS_HEADER` and `XFF_DEPTH` say where the visitor's own address is, and how many proxies stand in front. Without
  them everyone seems to be the proxy, so the limits on wrong passwords and public pages count all visitors together.

The server prints at start which address it counts. **Settings → System status** says so when a proxy shows up that it
wasn't told about.

## SQLite or Postgres

SQLite is the default and the most tested: one file, nothing else to run. Choose Postgres when your
organization already runs and backs it up. The tests run on version 16. Version 14 and later should work, but hasn't been
tried:

```bash
DATABASE_URL=postgres://cinecheck:password@db.example.org:5432/cinecheck
```

Give it an empty database it may make tables in. Both behave the same ([database.md](database.md)). Before you rely
on yours, [run the tests against it](database.md#running-the-tests-on-postgres). There is no tool to
move records from one to the other, so choose before you start.

## What the build makes

The only adapter is `@sveltejs/adapter-node`. `npm run build` writes about 22 MB to `build/`:

| In `build/` | What it is |
|---|---|
| `index.js` | The server. `start.mjs` starts it |
| `handler.js` | The same, for use inside a Node server of your own |
| `server/` | The pages, forms and endpoints |
| `client/` | Scripts, styles and fonts for the browser, each also stored compressed |

To run it somewhere else, take `build/`, `node_modules/`, `migrations/`, `package.json` and `start.mjs`. Take
`scripts/reset-admin.mjs` too, for [the day you are locked out](#locked-out). Files under `client/_app/immutable` have their
content in their name, so browsers keep them for a year.

## Environment

Settings are read from the environment once, when the server starts. [configuration.md](configuration.md) lists every one
with its default.

| Set | When |
|---|---|
| `ORIGIN` | Always |
| `SECRET_KEY` | On Postgres always; on SQLite if you keep keys yourself |
| `ADDRESS_HEADER`, `XFF_DEPTH` | Behind a proxy |
| `SMTP_HOST` and the rest of `SMTP_…`, `EMAIL_FROM` | If email is set on the server and not under Settings → Email |
| `SOURCE_URL` | If you changed the code: the AGPL asks you to offer it, and the footer links there |

**Keep secrets out of the image and out of git.** `.env` is ignored by both already.

## Forms from another site

SvelteKit's own check is turned off in `svelte.config.js`, because `hooks.server.ts` makes a stricter one
([cross-site.ts](../src/lib/server/cross-site.ts)):

- Any write whose `Origin` header isn't exactly `ORIGIN` is answered 403, with a page that says which address to open.
- Two places take a write from elsewhere, because they carry their own proof: `/api/v1/…` (a key) and `/in/…` (a
  provider's signature). Even there, the kinds a plain HTML form can send are refused.

So if every form is refused after a move, `ORIGIN` doesn't match the address in the browser.

## Security headers

Set by the app on every page it draws. You don't need to add any in the proxy.

| Header | Value |
|---|---|
| `Content-Security-Policy` | `default-src 'self'` and the list below |
| `X-Frame-Options` | `DENY` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `same-origin` |
| `Permissions-Policy` | `camera=(self), microphone=(), geolocation=()` |

| Part of the policy | Allows |
|---|---|
| `script-src` | Its own scripts, and SvelteKit's boot script by a value that changes with each answer. No other inline script |
| `style-src` | Its own styles. No `style=""` attributes, except one fixed one of SvelteKit's by its hash |
| `img-src` | Its own pictures, `data:` and `blob:` |
| `connect-src`, `font-src` | Its own address only |
| `form-action` | Its own address. Public pages may also go on to an `https` address, for paying |
| `frame-ancestors`, `object-src` | Nothing |

`Strict-Transport-Security` isn't set by the app: only the proxy knows whether `https` is there to stay. Add it in the
proxy if you want it.

## Is it slow?

A page that takes 3 seconds or longer gets a line in the log, `[slow] /admin/items took 4.2 s`, and **Settings → System status** counts
them. The name is the page's, never an item's or a person's. `SLOW_MS` in [Configuration](configuration.md) sets how long is too long.

In Docker the program may use 1 GB of memory (`MEMORY_LIMIT`). Give it more if you have tens of thousands of items.

## Is it up?

| Address | Answers |
|---|---|
| `/healthz` | `ok` when the app and its database answer |
| `/healthz?jobs` | The same, and 503 when nothing has run for 15 minutes or one job has failed for an hour |

Point a monitor at the second: a program that is down can't tell you so itself. For a part that stops while the rest runs, such as
the nightly copy, turn on **Something stopped working** under Settings → Email → **Automatic emails**. Every administrator gets one
email when it has been failing for 15 minutes. **Settings → System status** says which job, since when and why. What to do at the counter
meanwhile is on [one page to print](outage.md).

## Backups

**On SQLite,** Settings → Backup → **Download a backup** gives one file with everything, pictures, photos and your logo
included (administrators only). Don't copy `cinecheck.db` alone while the app runs: the newest changes are in `cinecheck.db-wal`
beside it.

**Every night by itself:** tick **Make a copy every night** on the same page. Each copy is opened and checked, the oldest go, and Home
says so when one fails or none was made for two days. They go in `backups` beside the database, which saves you from a mistake but not
from a broken disk. To put them on another disk, name a folder in `BACKUP_DIR` and restart: that also turns the nightly copy on.

With Docker, uncomment the two `backups` lines in `compose.yaml` and let the app write there:

```bash
sudo mkdir -p /mnt/another-disk/cinecheck && sudo chown 1000:1000 /mnt/another-disk/cinecheck
docker compose up -d
```

**On Postgres,** use `pg_dump`, from `cron` for one every night:

```bash
pg_dump -Fc "$DATABASE_URL" > cinecheck.dump
```

**Two things are not in the backup.** Keep them too:

- **The key.** On SQLite it is `secret.key`, beside the database, unless you set `SECRET_KEY` yourself. On Postgres it is your
  `SECRET_KEY`. Once is enough. Without it, saved passwords and student IDs can't be read; everything else can.
- **Plugins you uploaded**, if any: the folder `PLUGIN_DIR`, which is `data/plugins` unless you changed it.

With Node, both are files in `data/`. With Docker, copy them out of the volume:

```bash
docker compose cp cinecheck:/app/data/secret.key .
docker compose cp cinecheck:/app/data/plugins .
```

### Putting a backup back

**SQLite, with Node:** stop the app, delete `cinecheck.db-wal` and `cinecheck.db-shm`, put the file in place as
`data/cinecheck.db`, and start.

**SQLite, with Docker:** name the file `cinecheck.db`, put it in the folder you are in, then:

```bash
docker compose stop
docker compose run --rm --user root -v "$PWD:/from" cinecheck sh -c '
  rm -f data/cinecheck.db-wal data/cinecheck.db-shm &&
  cp /from/cinecheck.db data/cinecheck.db &&
  chown node:node data/cinecheck.db'
docker compose up -d
```

**Postgres:** stop the app, then:

```bash
pg_restore --clean --if-exists -d "$DATABASE_URL" cinecheck.dump
```

On a new server, put the key back before you start the app.

## Updating

Make a backup first. New migrations run when the app starts and don't run backwards.

```bash
git pull
docker compose up -d --build
```

With Node:

```bash
git pull
npm install --ignore-scripts
npm run build
```

Then restart the server. **From before 0.26:** staff pages moved under `/admin`, and the main address is now public. Old
staff addresses forward; printed labels, sent links, the API and sign-in and payment providers keep theirs.

## Locked out

Set a new password for an administrator from the command line. It takes their second step away too, for a lost phone:

```bash
node scripts/reset-admin.mjs you@example.org 'a new password'
```

Run it in the app's folder, with a password of 10 characters or more. It opens `data/cinecheck.db`: if yours is
elsewhere, set `DATABASE_PATH` (or `DATABASE_URL` for Postgres) first, to what the server itself has.

With Docker:

```bash
docker compose exec cinecheck node scripts/reset-admin.mjs you@example.org 'a new password'
```

It also makes the account an administrator again if it wasn't, and signs it out everywhere. If administrators needed a
second step, they don't any more: a server that lost its `SECRET_KEY` couldn't set one up. Tick it again under Settings →
Roles once you are in.

## Checks before a release

`.github/workflows/test.yml` runs the types, the unit tests and the standing rules on SQLite and Postgres 16, and the
browser tests. It starts **only by hand** (GitHub → Actions → Tests → Run workflow). The same runs on your own computer:

```bash
npm run ci:local
```

Nothing is deployed by it. A release is a merge to `main` with a new version in `package.json`; servers take it when you
[update](#updating) them.
