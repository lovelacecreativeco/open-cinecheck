# A test site with sample data

A copy of open CineCheck on a server, filled with made-up records, for trying things before real people use it.

## 1. Put it on a server

With Docker (Dockhand, Portainer or plain `docker compose`). There is no published image yet: the stack builds
from the code (`build: .` in `compose.yaml`), so the server needs the code first. Either clone it there
(`git clone https://github.com/lovelacecreativeco/open-cinecheck`), or in Dockhand or Portainer make the stack from
the Git repository (branch `main`, compose path `compose.yaml`), not by pasting the compose file.

1. Copy `.env.example` to `.env` beside `compose.yaml` (or paste its lines into the stack's environment in your
   Docker manager).
2. Set `ORIGIN` to the address you will open, exactly: `https://test.example.org`, or `http://192.168.1.20:3000`.
3. Optional: set `SECRET_KEY` to the output of `openssl rand -hex 32`. Without it the server makes a key of its own.
4. Behind a proxy (Caddy, Traefik, nginx, a Cloudflare tunnel), also set `ADDRESS_HEADER=x-forwarded-for` and
   `XFF_DEPTH=1`.
5. Start it: `docker compose up -d --build`, or deploy the stack in your Docker manager. `/healthz` answers `ok` when
   it is up.

Leave email off for a test site unless you want real mail to go out: the app works without it, and pages say where
email would have gone.

## 2. Fill it with sample records

The sample scripts drive a browser against a **fresh** site (one that still shows the setup page), so run them from
your own computer, in a checkout of this repository, with `npm ci` and `npx playwright install chromium` done once:

- A rental house: `node scripts/seed-rental.mjs https://test.example.org`. Harbor Rentals, with gear, day rates and
  tax, a company and its contact with a "Production house 15%" price list, five rentals for four customers with some
  gear out, an invoice billed to the company with a damage waiver, a shop, a "Front counter" kiosk, the counter
  screen, the calendar and a staffing week.
- A school gear room: `node scripts/seed-demo.mjs https://test.example.org`, then
  `node scripts/seed-plugins.mjs https://test.example.org`. It installs Room bookings, Productions, Lab check
  in and out, Time tracking, Dashboards, Insights, Kiosks, Quick checkout, Walk-in checkout, Equipment handoff and
  Training and certifications, each with something in it (a lab with its rules, a room, an open shift, and a "Camera
  basics" certification the mirrorless cameras need). Install Checkout agreement and User agreement on Settings →
  Plugins to see a student sign: the script leaves them out because once they are on, every scan waits for a
  signature.

Run one or the other: each starts with the setup wizard. To switch, stop the stack, delete its `cinecheck-data`
volume and start it again.

The scripts sign in with made-up accounts and the password `correct horse battery`:

| Script | Email |
|---|---|
| `seed-rental.mjs` | `owner@example.org` |
| `seed-demo.mjs` | `teacher@example.org` |

Change that password under **Settings** if the site is reachable from the internet.

## 3. Start over

Delete the data volume (`docker compose down -v`, or remove the volume in your Docker manager) and start again: the
next visit shows the setup page.
