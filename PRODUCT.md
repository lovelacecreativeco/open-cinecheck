# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Two audiences, weighted equally. Neither leads: when they pull apart, each screen follows the site's own kind of
program, and plugins add what only one of them needs.

- **School gear rooms** (high schools and colleges, media and film programs). A staff member, often alone at the
  counter between classes, books gear to students, scans it out and back in, and knows who has what. Student
  workers may run the counter with a staff account. Instructors approve productions; students are tied to classes
  by roster import.
- **Small rental houses.** One person or a small team at the counter rents gear to customers and production
  companies: quotes, invoices, deposits, pickups and returns, sometimes a public rental website or a walk-in kiosk.

## Product Purpose

Book gear, scan it out and back in, and always know who has what. One person at the counter can set it up: bring
the gear in from a spreadsheet, print QR labels, book gear to people and scan it with any USB or Bluetooth scanner.
Success is a counter that runs without a second tool, keeps running on the day the app is down, and a first day that ends with a real checkout (a school) or a
paid invoice (a rental house).

## Positioning

Free and open source (AGPL-3.0), self-hosted, with no fee per user. One person can set it up. Everything optional is
a plugin that is off until installed with one press, and each plugin works on its own. Paid competitors exist; they
are never named in the product, its docs or its code (opencinecheck.com/docs/developers/notes/compared compares them as "paid
competitors").

**Made to be extended and changed.** Every program will want something different, so each decision starts with what the
next person has to touch to change it: a setting, then a plugin, then one file ([opencinecheck.com/docs/developers/extending](https://opencinecheck.com/docs/developers/extending)).
Other programs and phone apps get the same abilities through the API, by the same rules.

## Operating Context

- A busy counter: a scanner in one hand, a person waiting. Pages are drawn on the server and must work without
  JavaScript, at phone width (320 px), in light and dark.
- Shared screens: kiosks locked to a start screen, a counter screen read across the room, a lab check-in screen.
- Documents that leave the building: invoices, quotes, contracts and agreements as PDFs with the site's own name and
  logo.
- The site's own words: a school says students and checkouts, a rental house says customers and rentals
  (opencinecheck.com/docs/developers/notes/plugin-audiences). A placeholder people type, like `{{borrower}}`, is not wording.
- Starter sets install the plugins one kind of program needs in one press (`src/lib/plugin-sets.ts`).

## Capabilities and Constraints

- SvelteKit with Svelte 5, Kysely, SQLite or Postgres. Plugins live under `src/plugins/<id>`, listed in
  `src/plugins/registry.ts`, and their pages are declarative Blocks (`src/lib/plugin-api.ts`).
- Every plugin has a row in opencinecheck.com/docs/developers/notes/plugin-outcomes; hooks in `src/lib/plugin-api.ts` and `src/lib/plugin-api.md` agree.
- No CDN, no outside fonts or scripts. Use the existing design system and components.
- Student IDs are kept as a keyed hash; only the end of one is ever shown, and neither the ID nor its hash is logged.
- No school-specific names, data or features from any one institution.

## Brand Commitments

- White-label: each site brings its own name and logo; the product has no brand of its own on a site's screens.
- Plain words on screen and in docs, American spelling (a test enforces it).
- Works without JavaScript, at phone width, light and dark.

## Evidence on Hand

- Screenshots: the README's in `.github/readme/`, every other one on the docs site (opencinecheck.com/docs).
- opencinecheck.com/docs/plugins describes each plugin's pages.
- No customer testimonials, case studies, usage numbers or press exist: do not invent them.

## Product Principles

1. The counter comes first: the next scan, the next pickup, the next return, in as few steps as the person waiting
   allows.
2. Say it in the site's words, plainly, once, where it applies.
3. Off until installed: a plugin adds only what a program asks for, and every plugin stands on its own.
4. Works for everyone, everywhere: without JavaScript, at 320 px, in light and dark, on a shared screen.
5. Refuse in words: when something can't happen, say why and what to do next.
6. The record tells the truth: it says when a thing really happened, who recorded it and when. When a step is skipped,
   it says why, from a short list. Nobody is late, charged or blamed for the counter's bad day.
7. Plan for the day it is down: the counter runs from paper, and what was written down goes in afterwards at its real
   time.
8. What runs by itself says when it last worked, first to the person who can fix it. Silence is never good news.
9. Keep less, show less: what isn't needed isn't asked for, what is private isn't repeated on screen, and nobody acts
   as somebody else.

Where these came from, and what is still open: opencinecheck.com/docs/developers/lessons.

## Accessibility & Inclusion

Every page is checked with axe (WCAG 2.2 AA tags) in light and dark at phone width in the browser suite. Targets are
at least 44 px on phones, tablets, the counter, kiosks and anything a borrower signs, and 32 px on staff pages at a
desk-sized screen (well over WCAG 2.5.8's 24 px). No text under 13 px. Pages work without JavaScript and with a
keyboard.
