# Open CineCheck

Equipment checkout for school gear rooms and small rental houses. Book gear, scan it out and back in, and always know who has
what. You run it yourself, with no fee per user.

**[Use it](docs/USAGE.md)** • **[Put it on a server](docs/DEPLOYMENT.md)** • **[Change it](docs/DEVELOPMENT.md)** • **[Connect a program](docs/api.md)** • [All documents](docs/README.md)

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/screenshots/46-out-and-back-phone-dark.png">
  <source media="(max-width: 600px)" srcset="docs/assets/screenshots/46-out-and-back-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/46-out-and-back-dark.png">
  <img src="docs/assets/screenshots/46-out-and-back.png" alt="1, scan it out: a camcorder is out to Leo Grant, due back tomorrow. 2, see who has it: it is listed under his name. 3, scan it back: the camcorder is back from Leo Grant">
</picture>

**[Scan it out](docs/USAGE.md#check-gear-out)**. **[See who has it](docs/USAGE.md#find-out-where-something-is)**, and when it is due.
**[Scan it back](docs/USAGE.md#take-it-back)**.

## Quick start

You need [Node](https://nodejs.org) 22.18 or later and git.

```bash
git clone https://github.com/lovelacecreativeco/open-cinecheck.git
cd open-cinecheck
npm install --ignore-scripts
npm run dev
```

Open `http://localhost:5173/admin` and answer the five questions. Tick the box for sample gear, to have something to scan. Your data is
one file, `data/cinecheck.db`.

`--ignore-scripts` skips a build step that needs a C++ compiler and that you don't need. pnpm and bun aren't tested.

**To run it for real,** use Docker or `npm start` on a server: [Deployment](docs/DEPLOYMENT.md).

## What it does

The first group is always on. The rest are plugins: off until you press Install, and gone again when you press Uninstall.

| Always on | |
|---|---|
| [Checking out and in](docs/guides/counter.md) | Scan with any USB scanner, a phone's camera, or by typing six characters |
| [Bookings](docs/guides/counter.md#booking-ahead) | Never promises more than you have for those dates |
| [Your gear](docs/guides/catalog.md) | Items, kits, counted things like cables, pictures |
| [Labels](docs/guides/catalog.md#labels) | QR labels in a design of your own, on sheets or a roll for a label printer |
| [Spreadsheets](docs/guides/catalog.md#spreadsheets) | Everything in and out, checked before it is saved |
| [Rules](docs/guides/settings.md#rules) | Limits on each booking, with exceptions |
| [Staff and roles](docs/guides/team.md) | Who may do what, with ready-made roles. Passkeys and app codes, for the roles you choose |
| [Your name on it](docs/guides/settings.md) | Your logo, colors and words, light and dark, and a home page |
| **For a rental house** | |
| [Quotes, invoices, payments](docs/guides/rental.md) | Deposits, price lists, late fees, Stripe and PayPal |
| [An online shop](docs/guides/website.md) | Customers pick dates and book, with their own account |
| [What each booking earns](docs/guides/rental.md#what-a-booking-earned) | Its margin after gear, repairs, trips and the hours your staff spent |
| [Companies, deals, suppliers](docs/guides/rental.md#companies) | Bill a company, follow a deal, plan deliveries, hire gear in, pay its bill |
| [Vans and trucks](docs/guides/rental.md#vans-and-trucks) | Booked with the gear that lives in them, with papers that warn |
| **For a school** | |
| [Classes and terms](docs/guides/school.md) | Class lists from the school's system, back-by dates |
| [Training and agreements](docs/guides/people.md#agreements) | A camera only goes to someone trained, who signed |
| [Labs, rooms, productions](docs/guides/school.md#productions) | Check-in screens, room requests, shoots approved first |
| [Student staff](docs/guides/team.md#hours) | Weekly time cards, rounded and ready to sign |
| **For both** | |
| [Your team's day](docs/guides/team.md#tasks) | Tasks, shifts, time off, a time clock |
| [Damage, service, taking stock](docs/guides/care.md) | Reports with photos, repair tickets, audits |
| [NFC and RFID](docs/guides/care.md#tags) | Tap a tag, or read a whole case at once |
| [Workflows](docs/guides/workflows.md) | When something happens, do something: drawn, tried first, no code |
| [Reports and dashboards](docs/guides/reports.md) | Any figure over any days, goals, alerts, PDF and CSV |
| [Your mailbox](docs/guides/connections.md#your-own-email) | Your own email beside the booking, the person or the deal it is about |
| [Other programs](docs/guides/connections.md) | An API, a shop for your own website, webhooks, Slack, Teams, AI assistants |

[All 62 plugins](docs/guides/plugins.md), and [a picture of each](docs/gallery.md).

The gear list:

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/screenshots/45-whole-window-phone-dark.png">
  <source media="(max-width: 600px)" srcset="docs/assets/screenshots/45-whole-window-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/45-whole-window-dark.png">
  <img src="docs/assets/screenshots/45-whole-window.png" alt="The whole window: the menu, and the gear list with a picture, a category, and how many are in service, in kits and out for each model">
</picture>

An invoice, as the printer gets it:

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/screenshots/47-invoice-pdf-phone-dark.png">
  <source media="(max-width: 600px)" srcset="docs/assets/screenshots/47-invoice-pdf-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/47-invoice-pdf-dark.png">
  <img width="640" src="docs/assets/screenshots/47-invoice-pdf.png" alt="An invoice on paper: gear under Audio, Cameras and Lighting with its codes, a sum for each group, a damage waiver, tax and the total">
</picture>

Pull lists, checkout lists, quotes, contracts and agreements [print the same way](docs/guides/counter.md#lists-to-print), grouped by
category or by a field of your own.

It works on a phone, without JavaScript, and in light or dark.

## Documentation

| For | Read |
|---|---|
| Everyone at the counter | [Using CineCheck](docs/USAGE.md) and [thirteen guides](docs/USAGE.md#all-guides) |
| Whoever runs the server | [Deployment](docs/DEPLOYMENT.md), [every setting](docs/configuration.md), [a demo for visitors](docs/demo.md), [troubleshooting](docs/TROUBLESHOOTING.md), [privacy](docs/privacy.md) |
| Developers | [How it is built](docs/ARCHITECTURE.md), [development](docs/DEVELOPMENT.md), [API reference](docs/API_REFERENCE.md), [contributing](CONTRIBUTING.md) |
| Plugin authors | [Writing a plugin](docs/plugins.md), and [what to use for which change](docs/extending.md) |

[Everything else](docs/README.md). Using the REST API from another program? Start at [docs/api.md](docs/api.md).

**A question, a bug, or something your counter needs?** [Open an issue](https://github.com/lovelacecreativeco/open-cinecheck/issues).
Write what you did, what you saw and which version you run (System status shows it).

## Make it do more

A plugin is one file. This one refuses a booking that starts on a Sunday:

```js
export default {
  id: 'no-sundays',
  name: 'No Sunday pickups',
  description: 'Refuses a booking that starts on a Sunday.',
  version: 1,
  migrations: [],
  hooks: {
    beforeBooking(ctx, e) {
      const inOurZone = { weekday: 'long', timeZone: ctx.zone };
      const day = e.pickupAt.toLocaleDateString('en-US', inOurZone);
      if (day !== 'Sunday') return { ok: true };
      return { ok: false, reason: 'We are closed on Sundays.' };
    }
  }
};
```

Start the server with `PLUGIN_UPLOADS=on` and an administrator can upload it, with no restart. An uploaded plugin can read and change
every record, so upload only code you wrote or have read. [The full contract](docs/plugins.md).

## Backups and updates

**Settings → Backup → Download a backup**, or turn on a copy every night there, and copy `secret.key` once. [Backing up, restoring and updating](docs/DEPLOYMENT.md#backups), with
every command, for Docker, Node and Postgres.

## Locked out?

If the only administrator forgot the password or lost their phone, whoever runs the server [sets a new one](docs/DEPLOYMENT.md#locked-out) with one
command.

## What it can't do yet

- Students and customers sign in only if you install the Customer portal. Without it they get emails.
- The camera reads our square codes in every browser. Barcodes with stripes it reads only in Chrome or Edge, on Android or a Mac:
  elsewhere use a scanner or type the code.
- No desktop or phone app. [The plan for desktop](docs/desktop.md).
- [What a rental house might miss](docs/competitor-parity.md), compared with paid competitors.

## License

[AGPL-3.0-only](LICENSE). If you change it and let others use it over a network, offer them your code. Found a security problem?
[Tell us privately](SECURITY.md).

[![License: AGPL-3.0](docs/assets/badges/license.svg)](LICENSE)
[![Node 22.18 or later](docs/assets/badges/node.svg)](docs/DEVELOPMENT.md)
[![SvelteKit 2](docs/assets/badges/sveltekit.svg)](docs/ARCHITECTURE.md)
[![Svelte 5](docs/assets/badges/svelte.svg)](docs/ARCHITECTURE.md)
[![TypeScript 6](docs/assets/badges/typescript.svg)](CONTRIBUTING.md)
[![SQLite or Postgres](docs/assets/badges/database.svg)](docs/database.md)
