<h1 align="center">Open CineCheck</h1>

<p align="center">
  <strong>Know where every piece of gear is.</strong><br>
  Equipment checkout for rental houses and school gear rooms.<br>
  Free, on your own server, with no fee per user.
</p>

<p align="center">
  <a href="#try-it-in-five-minutes"><strong>Try it</strong></a> •
  <a href="docs/USAGE.md">Use it</a> •
  <a href="docs/DEPLOYMENT.md">Put it on a server</a> •
  <a href="docs/api.md">Connect a program</a> •
  <a href="docs/gallery.md">See every plugin</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="docs/assets/badges/license.svg" alt="License: AGPL-3.0"></a>
  <a href="docs/DEVELOPMENT.md"><img src="docs/assets/badges/node.svg" alt="Node 22.18 or later"></a>
  <a href="docs/ARCHITECTURE.md"><img src="docs/assets/badges/sveltekit.svg" alt="SvelteKit 2"></a>
  <a href="docs/ARCHITECTURE.md"><img src="docs/assets/badges/svelte.svg" alt="Svelte 5"></a>
  <a href="CONTRIBUTING.md"><img src="docs/assets/badges/typescript.svg" alt="TypeScript 6"></a>
  <a href="docs/database.md"><img src="docs/assets/badges/database.svg" alt="SQLite or Postgres"></a>
</p>

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/readme/hero-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="docs/assets/readme/hero-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/hero-dark.webp">
  <img src="docs/assets/readme/hero.webp" alt="The list of who has what: each item that is out, with the customer, their company, its code, its category and when it is due. In front of it a phone that has just scanned a camera out to Priya Shah">
</picture>

**Scan it out. See who has it. Scan it back.** That is the whole job, and it takes one scan each way. Use a USB scanner, your
phone's camera, or type the six characters on the label.

Around that sits the rest of the counter: bookings that never promise more than you own, invoices, an online shop, crew, trucks,
training, repairs and reports. Turn on what you need. What you leave off stays out of the way.

- **Yours.** It runs on your computer or server, and the data is one file you can copy.
- **Free.** Every feature, for as many people as you like. There is no paid version.
- **Ready the day you install it.** Bring your gear in from a spreadsheet, print the labels, start scanning.
- **Made to be changed.** Your logo, your colors, your words. Then plugins, workflows and an API.

## See what is free before you promise it

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/readme/gear-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="docs/assets/readme/gear-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/gear-dark.webp">
  <img src="docs/assets/readme/gear.webp" alt="A camera's own page: its photo, how many are in service and out, its value and day rate, and how many are free on each of the next fourteen days, with the days none is free in red">
</picture>

Every model knows how many you have, how many are out and how many are spoken for, day by day. A booking that asks for more than that is
stopped before anybody is let down, and you are told what would work instead.

[Your gear](docs/guides/catalog.md) • [Booking ahead](docs/guides/counter.md#booking-ahead) • [Kits and packages](docs/guides/catalog.md)

## Every booking on one list

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/readme/bookings-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="docs/assets/readme/bookings-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/bookings-dark.webp">
  <img src="docs/assets/readme/bookings.webp" alt="The list of rentals: customer, number, company in its own color, pickup, return, status, what it comes to and what is still owed, with counts for reserved, out, overdue and returned">
</picture>

Filter it, sort it, pick your columns. Each company, category and status has a color of its own, so you can find a row without reading
all of them.

[At the counter](docs/guides/counter.md)

## Let customers book it themselves

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/readme/shop-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="docs/assets/readme/shop-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/shop-dark.webp">
  <img src="docs/assets/readme/shop.webp" alt="The online shop: gear with photos, a price a day and how many are free for the dates chosen. On a phone, the shop's home page">
</picture>

Your own shop, under your own name. Customers pick their dates, see what is really free, and book. They get an account with their
rentals, invoices and papers, and can pay with Stripe or PayPal.

[Your website](docs/guides/website.md)

## Papers that look like you mean it

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/readme/papers-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="docs/assets/readme/papers-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/papers-dark.webp">
  <img src="docs/assets/readme/papers.webp" alt="Three papers on a table: a pull list, an invoice in front with gear grouped under Audio, Cameras and Lighting, and a checkout list with a code to scan">
</picture>

Invoices, quotes, contracts, pull lists, checkout lists and agreements, as PDFs with your logo on them. Group the lines by category or
by a field of your own. Then see [what each booking really earned](docs/guides/rental.md#what-a-booking-earned), after repairs, trips, hired
gear and the hours your staff spent.

[Money for a rental house](docs/guides/rental.md)

## Built for a school, too

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/readme/school-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="docs/assets/readme/school-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/school-dark.webp">
  <img src="docs/assets/readme/school.webp" alt="A checkout at a school, where the scan of a camera is refused in red because the student has not had the training for it">
</picture>

A camera only goes to a student who had the training and signed for it. Class lists come from the school's system. Productions
get approved first. Gear is due back before the term ends, and the
list of what is still out is ready two weeks ahead.

[Classes, training and productions](docs/guides/school.md) • [Agreements](docs/guides/people.md#agreements) • [Student staff](docs/guides/team.md#hours)

## Design a label. Print it. Stick it on.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/readme/labels-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="docs/assets/readme/labels-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/labels-dark.webp">
  <img src="docs/assets/readme/labels.webp" alt="The label designer: a label with a square code, a name and a serial number on a ruled grid, beside ready-made looks">
</picture>

Drag the pieces where you want them. Sheets from any office printer, or rolls for a label printer, one or several across. Rather tap than
scan? [NFC and RFID tags](docs/guides/care.md#tags) work as well.

[Labels](docs/guides/catalog.md#labels)

## Let it chase people for you

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/readme/workflows-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="docs/assets/readme/workflows-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/workflows-dark.webp">
  <img src="docs/assets/readme/workflows.webp" alt="A workflow drawn as steps: when gear is dropped off and not yet checked in, wait two hours, look again, and ask somebody">
</picture>

When something happens, do something about it. Draw the steps, try them on a real booking, then publish. No code.

[Workflows](docs/guides/workflows.md)

## Numbers you can act on

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/readme/reports-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="docs/assets/readme/reports-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/reports-dark.webp">
  <img src="docs/assets/readme/reports.webp" alt="A dashboard: rentals picked up, pieces out, overdue and income for the last thirty days, a chart of pickups against the thirty days before, and the models handed over most">
</picture>

What earns, what sits on the shelf, what is always late. Build your own dashboard, set goals, get told when a figure goes wrong, and take any
of it away as a PDF or a spreadsheet.

[Reports and dashboards](docs/guides/reports.md)

## Put the right people on the job

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/readme/crew-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="docs/assets/readme/crew-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/crew-dark.webp">
  <img src="docs/assets/readme/crew.webp" alt="The crew board for a week: who is on which job each day, who is away, and two places that still need somebody">
</picture>

See who is free, ask them, and get a yes or a no back. What they cost goes straight into what the job earns.

[Crew](docs/guides/rental.md#crew)

## Follow the work before it is a booking

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/readme/deals-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="docs/assets/readme/deals-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/deals-dark.webp">
  <img src="docs/assets/readme/deals.webp" alt="Deals in columns, from new to won, each with its company, what it is worth and when it should close">
</picture>

Every company and deal in one place, with your own [mailbox](docs/guides/connections.md#your-own-email) beside it. When the answer is yes,
the quote becomes a rental.

[Companies and deals](docs/guides/rental.md#companies)

## And the rest of the day

| | |
|---|---|
| [Vans and trucks](docs/guides/rental.md#vans-and-trucks) | Booked together with the gear that lives in them |
| [Your team](docs/guides/team.md#tasks) | Tasks, shifts, time off and a time clock |
| [Damage and service](docs/guides/care.md) | Reports with photos, repair tickets, service that comes due, taking stock |
| [Rules](docs/guides/settings.md#rules) | Limits on each booking, and who may make an exception |
| [Staff and roles](docs/guides/team.md) | Who may do what. Passkeys and app codes, for the roles you choose |
| [Other programs](docs/guides/connections.md) | An API, webhooks, Slack, Teams and AI assistants |

There are [63 plugins](docs/guides/plugins.md), with [a picture of each](docs/gallery.md). It all works on a phone, in light or dark, and
the pages open without JavaScript.

## Try it in five minutes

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

**To run it for real,** use Docker or `npm start` on a server: [Deployment](docs/DEPLOYMENT.md). Settings → Backup downloads a copy, or keeps
one every night: [backups and updates](docs/DEPLOYMENT.md#backups). If the only administrator is ever [locked out](docs/DEPLOYMENT.md#locked-out),
one command lets them back in.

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
every record, so upload only code you wrote or have read. [The full contract](docs/plugins.md), and [what to use for which
change](docs/extending.md).

## Documentation

| For | Read |
|---|---|
| Everyone at the counter | [Using CineCheck](docs/USAGE.md) and [thirteen guides](docs/USAGE.md#all-guides) |
| Whoever runs the server | [Deployment](docs/DEPLOYMENT.md), [every setting](docs/configuration.md), [a demo for visitors](docs/demo.md), [troubleshooting](docs/TROUBLESHOOTING.md), [privacy](docs/privacy.md) |
| Developers | [How it is built](docs/ARCHITECTURE.md), [development](docs/DEVELOPMENT.md), [API reference](docs/API_REFERENCE.md), [contributing](CONTRIBUTING.md) |
| Plugin authors | [Writing a plugin](docs/plugins.md), and [what to use for which change](docs/extending.md) |

[Everything else](docs/README.md).

**A question, a bug, or something your counter needs?** [Open an issue](https://github.com/lovelacecreativeco/open-cinecheck/issues).
Write what you did, what you saw and which version you run (System status shows it).

## What it can't do yet

- Students and customers sign in only if you install the Customer portal. Without it they get emails.
- The camera reads our square codes in every browser. Barcodes with stripes it reads only in Chrome or Edge, on Android or a Mac:
  elsewhere use a scanner or type the code.
- No desktop or phone app. [The plan for desktop](docs/desktop.md).
- [What a rental house might miss](docs/competitor-parity.md), compared with paid competitors.

## License

[AGPL-3.0-only](LICENSE). If you change it and let others use it over a network, offer them your code. Found a security problem?
[Tell us privately](SECURITY.md).
