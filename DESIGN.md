---
name: Open CineCheck
description: Equipment checkout for school gear rooms and small rental houses, worked at a desk and a counter all day.
colors:
  canvas: "#eef0f3"
  panel: "#ffffff"
  sidebar: "#e6e9ee"
  quiet-fill: "#f1f3f6"
  line: "#dfe2e8"
  line-strong: "#868d99"
  ink: "#15181d"
  muted-ink: "#5b6270"
  press-black: "#15181d"
  accent-default: "#1e5bc6"
  ok: "#17703a"
  ok-fill: "#e6f5ec"
  warn: "#8a4b00"
  warn-fill: "#fff2db"
  error: "#b42318"
  error-fill: "#fdecea"
  info: "#1e4fa8"
  info-fill: "#eaf1fd"
  dark-canvas: "#131210"
  dark-panel: "#201d19"
  dark-sidebar: "#0d0c0b"
  dark-tray-edge: "#2c2822"
  dark-ink: "#f5f1ea"
  dark-line: "#3b362f"
  dark-line-strong: "#8a8172"
  dark-canvas-tinted: "#0b0a09"
  dark-tertiary-default: "#c2a8ff"
  paper: "#ffffff"
  paper-ink: "#000000"
  paper-muted: "#5d584d"
  paper-line: "#999999"
  paper-grid: "#c9d3e0"
  paper-hover: "#7aa2e3"
  paper-pick: "#1d4ed8"
  paper-flag: "#b45309"
  paper-guide: "#db2777"
  dark-accent-default: "#8fb3ff"
  tint-sky: "#075e86"
  tint-sky-fill: "#e0f2fb"
  tint-emerald: "#11683f"
  tint-emerald-fill: "#dff5ea"
  tint-amber: "#7a5600"
  tint-amber-fill: "#fdf3d0"
  tint-violet: "#5b3fc4"
  tint-violet-fill: "#eeebfc"
  tint-rose: "#a3243f"
  tint-rose-fill: "#fde7ec"
  tint-teal: "#0b6b62"
  tint-teal-fill: "#e0f4f1"
  tint-orange: "#9a3a0a"
  tint-orange-fill: "#fde9dc"
  tint-indigo: "#3f3fb8"
  tint-indigo-fill: "#ebebfb"
typography:
  title:
    fontFamily: "Overpass Variable, system-ui, sans-serif"
    fontSize: "1.5rem (desk); clamp(1.55rem, 1.25rem + 1.2vw, 2rem) (comfortable)"
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: "-0.015em"
  page:
    fontFamily: "Overpass Variable, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 600
    lineHeight: 1.2
  headline:
    fontFamily: "Overpass Variable, system-ui, sans-serif"
    fontSize: "1.125rem (desk); 1.375rem (comfortable)"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.01em"
  subhead:
    fontFamily: "Overpass Variable, system-ui, sans-serif"
    fontSize: "1rem (desk); 1.125rem (comfortable)"
    fontWeight: 600
    lineHeight: 1.3
  body:
    fontFamily: "Overpass Variable, system-ui, sans-serif"
    fontSize: "0.875rem (desk); 1rem (comfortable)"
    fontWeight: 400
    lineHeight: 1.55
  label:
    fontFamily: "Overpass Variable, system-ui, sans-serif"
    fontSize: "0.875rem (desk); 1rem (comfortable)"
    fontWeight: 500
    lineHeight: 1.55
  meta:
    fontFamily: "Overpass Variable, system-ui, sans-serif"
    fontSize: "0.8125rem (desk); 0.875rem (comfortable)"
    fontWeight: 400
    lineHeight: 1.5
  figure:
    fontFamily: "Overpass Variable, system-ui, sans-serif"
    fontSize: "1.25rem (desk); 2rem (comfortable)"
    fontWeight: 700
    lineHeight: 1.1
  code:
    fontFamily: "Courier Prime, ui-monospace, monospace"
    fontSize: "1em"
    fontWeight: 400
  shop-name:
    fontFamily: "Overpass Variable, system-ui, sans-serif"
    fontSize: "clamp(2.25rem, 1.5rem + 3vw, 3.5rem)"
    fontWeight: 700
    lineHeight: 1.05
    letterSpacing: "-0.025em"
  wall-figure:
    fontFamily: "Overpass Variable, system-ui, sans-serif"
    fontSize: "clamp(3.5rem, 9vw, 7.5rem)"
    fontWeight: 700
    lineHeight: 1
  wall-title:
    fontFamily: "Overpass Variable, system-ui, sans-serif"
    fontSize: "clamp(1.5rem, 4vw, 3.25rem)"
    fontWeight: 700
  wall-headline:
    fontFamily: "Overpass Variable, system-ui, sans-serif"
    fontSize: "clamp(1.375rem, 2.4vw, 2.25rem)"
    fontWeight: 700
  wall-name:
    fontFamily: "Overpass Variable, system-ui, sans-serif"
    fontSize: "clamp(1.125rem, 2.2vw, 2rem)"
    fontWeight: 700
rounded:
  xs: "4px"
  control: "6px"
  menu: "8px"
  card: "12px"
  pill: "999px"
spacing:
  space-1: "0.25rem"
  space-2: "0.5rem"
  space-3: "0.75rem"
  space-4: "1rem"
  space-5: "1.25rem"
  space-6: "1.5rem"
  space-7: "2rem"
  space-8: "3rem"
components:
  button-primary:
    backgroundColor: "{colors.press-black}"
    textColor: "{colors.panel}"
    rounded: "{rounded.control}"
    height: "32px (desk); 44px (comfortable)"
  button-quiet:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "32px (desk); 44px (comfortable)"
  input:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "32px (desk); 44px (comfortable)"
  table-row:
    height: "36px (desk); 44px (comfortable)"
  header-bar:
    height: "48px"
  card:
    backgroundColor: "{colors.panel}"
    rounded: "{rounded.card}"
    padding: "1.25rem (desk); 1.5rem (comfortable); 1rem (phone)"
  status-pill:
    rounded: "{rounded.pill}"
    padding: "0.1rem 0.6rem"
  category-tag:
    rounded: "{rounded.xs}"
    padding: "0.05rem 0.45rem"
  selection-bar:
    backgroundColor: "{colors.panel}"
    rounded: "{rounded.card}"
    padding: "0.75rem 1rem"
---

# Design System: Open CineCheck

## Overview

**Creative North Star: "Trays"**

A gear room lays a job out on trays: what goes together lies together, and each tray says what is on it. Open CineCheck
is a place people work in all day, at a desk between pickups or at the counter with a scanner in hand. The page is a soft
gray; each group of things lies on it as one white tray, with its name and its own action in the tray's first line. Inside
a tray everything is flat: hairlines, never another box. Every list and every record works like the last one. The feel is
calm, exact and quick: one accent, numbers that line up, nothing there for decoration.

The look stays deliberately plain so each site's own name, logo and accent color can sit on top of it (white-label,
PRODUCT.md). White trays on soft gray, beside a menu a step darker, in light; warm near-blacks in dark. One type family
(Overpass) does everything; Courier Prime marks codes a person reads off a label. Color carries meaning (status, the
one main action, where you are) and is never decoration.

It is not a marketing site (no hero bands, gradients or illustrations inside the app), not a generic admin template
(no wall of chart cards, no box inside a box), not playful (no mascots, emoji or bounce), and not cramped (no
text under 13 px, no gray on gray, nothing that needs sideways scrolling to find a row's name).

**Two sizes, one look.** Staff pages on a desk-sized screen (64rem and up: lists, catalog, records, settings) use the
desk size: 14 px text, 32 px controls, 36 px table rows. Everything touched or read standing uses the comfortable
size: phones and tablets, the counter's scan pages, kiosks, the counter screen and anything a borrower signs (16 px
text, 44 px controls). `densityFor()` in `src/hooks.server.ts` picks it on the server; the tokens do the rest.

**Key Characteristics:**
- More of the answer on one screen: about 18 rows of a list at 1280 × 800.
- What belongs together lies on one tray, and nothing to read lies on the bare gray.
- Every list works like a spreadsheet: sort by any heading, choose the columns, filter, and Show more at its end.
- Every record page is the same: its facts, its work and its lists on trays, and what plugins know about it beside them.
- A problem is said where it is: on the field or row that blocks the next step, in words that say how to fix it.
- One primary (filled) button in view at a time; everything else is quiet.
- Status is a pill with a word; color alone never carries it.
- Works the same at 320 px, at a desk, at a counter, light or dark, with or without JavaScript.

## Colors

A neutral working surface with exactly one site-chosen accent and five status hues; everything is a token in
`src/lib/styles/tokens.css`, written as `light-dark(light, dark)`, and the pairs are checked for WCAG 2.2 AA by
`tests/unit/contrast.test.ts`.

### Primary
- **Press Black** (#15181d light; the accent in dark): the primary button. Near-black in light so the site's accent
  never has to be dark enough for white text; in dark the accent itself fills the button (`--btn`).
- **Site Accent** (default #1e5bc6 light, #8fb3ff dark): links, the current page in the menu, the selected chip,
  focus rings. Set per site from Settings → Colors and served by `/theme.css` (`--accent`, `--accent-ink`,
  `--accent-dark`). The second and third colors (`--secondary`, `--tertiary`) are derived from it and used only for
  tags and highlights.

### Neutral
- **Work area** (`--canvas`, #eef0f3 / #131210): what the trays lie on. Only headings, the line under a page's name, tabs
  and buttons stand on it.
- **Tray** (`--panel`, #ffffff / #201d19): every group of things, and dialogs and menus. In light its surface and its soft
  shadow set it off; in dark it has a faint edge too (`--card-line`, #2c2822).
- **Menu** (`--sidebar`, #e6e9ee / #0d0c0b): the rail and the area menu, a step back from the work area. The current page is a
  tray on it (`--nav-here`).
- **Quiet Fill** (#f1f3f6 / #28251f): table headers, hover rows, disabled fields, quiet buttons' hover.
- **Line** (#dfe2e8 / #3b362f): every divider inside a tray. **Line Strong** (#868d99 / #8a8172): input and outline-button
  edges (3:1 on a tray, where they stand).
- **Ink** (#15181d / #f5f1ea) and **Muted Ink** (#5b6270 / #9e9687): text and hints, both AA on every surface above.

### Demo
- **Stage** (`--stage`, the main color deep in near-black, one dark color in both themes): the bar on top of a demo
  server's pages and the top of its first page, so nobody takes them for a part of the program. White on it
  (`--on-stage`), quieter white for what matters less (`--on-stage-quiet`). Nothing else in the program uses it.

### Status
- **OK** (#17703a on #e6f5ec), **Warn** (#8a4b00 on #fff2db), **Error** (#b42318 on #fdecea), **Info** (#1e4fa8 on
  #eaf1fd): notices, field errors and pills. Booking states have their own five hues (`--st-blue`, `--st-teal`,
  `--st-violet`, `--st-pink`, `--st-gold`, each on its `-fill`).
- **One list of states.** `STATUS_TONES` in `src/lib/format.ts` says which color a state has, and `StatusBadge` draws it.
  A widget's row and a plugin's table name the state (`status: 'out'`), never a color for it. **In service** is quiet
  muted words with no pill: only gear that needs somebody gets a color.

**Three strengths per status.** Each status hue comes in three: the **ink** (`--ok`, text and icons), the **tint**
(`--ok-bg`, a pill's or a notice's fill) and the **strong** (`--ok-strong`, a word that must stand out on a tint, or
a solid mark). A status is shown as ink on its tint; strong is for the one figure on a notice that matters most.

### Paper
Some surfaces are paper in light and dark alike: a label being designed, a QR code, the signature pad, a printed page.
They use `--photo-bg` (white) with **Paper Ink** (#000000), **Paper Muted** (#5d584d, the pad's ✕) and **Paper Line**
(#999999, a rule or a box edge). The label designer draws its own marks on that paper, and never prints them: the grid
(#c9d3e0), the part under the pointer (#7aa2e3), the picked part (#1d4ed8), a part that doesn't fit (#b45309, always
with words beside it) and the line-up guides (#db2777).

What somebody takes off the printer is a PDF made by `core.document`, with the program's letterhead, and its link is a
`PaperLink`. The web page is never printed in its place.

Three places can't read a CSS token, so they write their values out:
- **PDFs** (`document-pdf.ts`, `labels.ts`, `label-design.ts`) use pdf-lib's `rgb(0 to 1)`: near-black text, two
  grays, a pale fill; a typed signature in blue-black, as from a pen. Labels are black on white for a thermal printer.
- **`palette.ts`** serves `/theme.css`, so it repeats the neutrals it mixes the site's color into. With the tint on,
  the work area starts from #eef0f3, or #0b0a09 in dark; a tray stays white.
- **The plugin guide** (`/settings/plugins/guide/…`) is one file with its own style, at the comfortable type sizes.

The one exception the detector needs, with its reason, is in `.impeccable/config.json`. A new literal anywhere
else is a mistake: use a token, or add one here.

### Category tints
Eight named hues that tell groups apart: **sky, emerald, amber, violet, rose, teal, orange, indigo**
(`--tint-<name>` ink on `--tint-<name>-fill`, AA in light and dark, checked by `tests/unit/contrast.test.ts`). A
group's name picks its tint (`tintOf` in `src/lib/tints.ts`), so "Lighting" is the same color on the Models list,
on a model with no picture yet and on a calendar block. Apply one with a class (`.tint-sky` sets `--t` and `--tf`;
inline styles are refused by the site's security policy). Shown by `CategoryTag`: the name, square-cornered, on the
tint. Categories are handed out in order (`tintsFor`), so no two share a hue until there are more than eight.

A **class, a company and a project** are groups too: `Tag` gives each name its own hue the same way, wherever it stands. In a
plugin's table, `tags: [1]` says which columns are drawn like that. A tag is square-cornered and a status is a pill, so the two
never look alike.

- A tint marks **what group something is in**, never **how it is doing**: status keeps its own hues and its pill.
- The name always shows beside the color. Two groups that land on the same tint still read apart by their names.
- Tints never fill a panel, a heading or a button.

### Area colors
Each area of the menu has one color, and everything that belongs to it wears it on its **icon**: its menu entry, its shortcuts and
widgets on Home, its rows in Find, its card in Settings. Operations blue, Resources teal, Finances gold, Communication pink, Reports
violet, Workflows orange, Learn emerald; Settings is muted, and Home and My account wear the site's accent. A class sets it
(`.area-finances` gives `--a` for the ink and `--af` for the fill); `areaOf` in `src/lib/left-bar.ts` says which one something is in,
and a plugin's is where its menu entry stands.

- On a tray the icon stands on a 28 px tile in the area's fill (`Card`'s `icon` and `area`).
- The color is on the icon alone. Words stay ink, and the current page keeps the selected fill.
- It says **where something lives**, never how it is doing. The words always stand beside it.

### Named Rules
**The One Accent Rule.** The site's accent means "you can act on this or you are here". It never fills a heading, a
panel or a decoration. Area colors and tags say where something belongs, never that it can be pressed.

**The Word Beside the Color Rule.** Every status color travels with its word (Out, Overdue, Flagged). A colored dot or
fill alone is never the message.

**The Tray Rule.** One group, one tray. Things that belong together share a tray and stand under each other on hairlines; things
that don't, lie on trays of their own, 16 px apart. A tray never lies on a tray: what comes in a box of its own (a card, a
fact grid, a plugin's blocks) loses the box inside one.

**The Nothing On Gray Rule.** A page's name, its line, a heading, tabs and buttons may stand on the work area. Body text,
facts, tables and forms never do: they lie on a tray.

## Typography

**Body and UI font:** Overpass Variable (bundled, `src/lib/styles/overpass.css`), system-ui as fallback.
**Code font:** Courier Prime (bundled) for item codes on screen, QR label text and anything read off a sticker. Papers (lists, invoices, contracts, in the PDF and on the page a customer opens) have one font, Overpass: a code there stands under the name in small print or in a column headed Code, and label codes leave out the letters and numbers that look alike.

One family, four weights by role: body 400; text that names things (labels, menu items, table names) 500; emphasis
(h3, buttons, pills, fact values, the current page, the header bar's title) 600; headings and big numbers 700.
Neighbors are never the same weight. Every number is set in tabular figures.

### Hierarchy (desk / comfortable)
- **Page** (600, 15 px): the page's name in the slim header bar, beside its crumbs.
- **Title** (700, 24 px / up to 32 px): an h1 where a page still has a title block, and the record's name on a record
  page.
- **Headline** (700, 18 px / 22 px): every h2, the name of a section. One size everywhere.
- **Subhead** (600, 16 px / 18 px): h3 inside a section.
- **Body** (400, 14 px / 16 px): sentences, cell text, field values.
- **Label** (500, 14 px / 16 px): field labels, menu items.
- **Meta** (400, 13 px / 14 px, muted): hints, captions, timestamps, table headers (at 600). The smallest text.
- **Figure** (700, 20 px / 32 px, tabular): totals and money.

### Screens read from across a room
Two public screens go past the scale, and only these: the shop's name on its front page (up to 56 px), and the counter
screen on the wall (its numbers up to 120 px, its title 52, headings 36, names 32). Each grows with the window
(`clamp`) and starts from a size above, so on a phone it is an ordinary page.

### Named Rules
**The Heading Names the Group Rule.** A list, a table and a form that sit at the same level of a page get the same
heading size (Headline). A page's main list is never introduced by smaller type than the form that adds to it.

**The Two Line Heights Rule.** Text sits on `--leading` (14 on 20 px on the desk, 16 on 24 comfortable), Meta on
`--leading-meta` (13 on 18, 14 on 20), headings on `--leading-tight`. All of it falls on the 4 px grid or 2 px off it, which is what lets a
line of text and a control beside it meet.

**The Rarer One Rule.** A form marks the fewer: "(optional)" where most fields are needed, "(required)" where most
aren't. A search or a filter marks neither. The words a screen reader hears are the same.

**The 13 px Floor.** Nothing is set smaller than 13 px, at any size. Gray text sits only on a tray, the work area, the menu or the
quiet fill, never on a tinted fill.

## Layout

### The shell
- **Left bar** (3.5rem, the menu color): Find, then the areas, each an icon: Home, Operations, Resources, Finances,
  Communication, Reports, Workflows. At the foot: Education, Settings, Notifications and Account. A name stands beside its
  icon while it is pointed at or focused. The button at the very foot widens the bar to 11.5rem with every name beside its
  icon, and the device keeps that. Pointing at an area shows its pages in the area menu's place, over Home where there is
  none, until the pointer leaves or Escape: any page in the menu is one press away from any other. With the keyboard the
  right arrow on an area goes into its pages and the left arrow comes back. A tap or Enter opens the area's first page.
  Where nothing can point (a tablet), the bar starts with its names and no section starts folded.
- **On a phone** every area is in one list under Menu, open until somebody folds it on that device, so any page is Menu and
  one press. Education starts folded: its guides are many and read now and then.
  The names never change with what is installed; an area with nothing for this person isn't drawn.
- **Area menu** (13rem, the menu color): the current area's name and its pages in their sections, each with its count of
  things waiting. Plugins add pages to an area's menu, never to the left bar. Home has none: its widgets are the way on. An area with more than 12 links
  folds the sections nobody is in; one with the current page, a link just installed or something waiting stays open.
  Beneath a page stand its views and sub pages, folded out by a chevron at the row's end on one hairline: open on the
  page somebody is on, otherwise as they left it (kept on the device). The row lit is the view on screen; the page above
  it is bold, not lit. A record's own page keeps its list's row lit. A long menu scrolls by itself and keeps the lit row in sight. A link just installed in another area shows at the top under "Just added", marked
  New, until the next page. On Plugins and Settings the menu lists those two. The account (name and Sign out) is at
  its foot. Headings in the menu are sentence case, 13 px, 600, muted, with no tracking.
- **The Theme picker** (`ThemePicker`) is on Your account. Only a page for people with no account here, a public page or
  the sign-in, has it in its footer.
- **An area with something waiting** carries the count on its icon, and says it in the link's text ("Operations 1 waiting").
- **Phones and tablets** (below 64rem) have no left bar: the top bar's Menu button opens every area's pages at once, under
  their area's names, with 44 px rows: the area somebody is in unfolded, and Operations from Home.
- **Work area** (the rest): the header bar, then the page, up to 80rem for forms and reading pages; lists and
  calendars use the full width.

### Home
- A grid of twelve columns, and widgets of 2, 3, 4, 6 or 12 of them. A row's widgets share its height. On a phone each is a
  row of its own, the two smallest side by side.
- **A widget** has its title and, when it has a choice, one small select in its corner. Its body is one figure, tiles, a list,
  a chart or a sentence. No widget has a color of its own: red and amber are for late and soon.
- **Arranging it** outlines every widget, with one row of tools on top: the handle, the sizes, the arrows and Remove. Nothing
  else on the page moves.

### Rhythm
Space says what belongs together: less inside a group than between groups, always from the scale (`--space-1` to
`--space-8`: 4, 8, 12, 16, 20, 24, 32, 48 px). A 1 or 2 px nudge inside a small control is the only value off it; a test
(`spacing.test.ts`) reads every style for that. The steps a page is built from have names, so a page never picks its own:

| From | To | Desk | Comfortable | Token |
|---|---|---|---|---|
| a label | its box | 4 px | 4 px | `--space-1` |
| a field | the next field | 16 px | 20 px | `--field-gap` |
| the last field | the button | 20 px | 24 px | `--submit-gap` |
| a card's edge | what is in it | 20 px | 24 px (16 px on a phone) | `--card-pad` |
| a tray | the next tray | 16 px | 16 px | `--stack-gap` |

**The Lines Rule.** Things side by side share a line. In a row of fields every label ends on one line, every box starts
on the next and every hint on the one after, whatever the length of the words (`.row`, `.fields-grid` and `.field-set`
do it with a subgrid). A tick, an icon or a name beside two lines of text stands on the first of them. A page's header,
its cards and its footer start at one left edge.

**The Fitting Width Rule.** A container is as wide as what it holds needs. A page is 56rem (`--form-w`) on the desk;
it takes the full width only when it holds a list, a table of six columns or more, a chart or a board. Every card on a
page has the page's width, so their edges line up; a form in a wide card keeps its boxes narrow. Running text wraps at 40rem (`--measure`), a box stops at 32rem (`--control-w`)
and a number's box at 8rem.

### Breakpoints
Use these, and only these (one 280 px fix on the booking page is the only other):
- **small**: up to 30rem (480 px): a narrow phone's last squeezes (a logo without its name, facts with the label above
  the value).
- **phone**: up to 40rem (640 px): one column; lists become two-line rows; full-width buttons in forms.
- **tablet**: 40rem to 64rem: the top bar instead of the left bar and area menu; tables keep their columns but drop the
  least needed; comfortable size.
- **desk**: 64rem (1024 px) and up: the left bar and area menu, the desk size, the record's side column.
- **wide**: 75rem (1200 px) and up: more table columns, a form beside the list it adds to.

## Small screens

Many desk layouts don't survive a phone as they are. A paid competitor's app shows the failures to avoid: its tables
keep every column and scroll sideways with only the name in view, its buttons stay 28 px under a thumb, its month
calendar squeezes seven columns of booking names into 50 px each, and its record page hides the side column behind a
toggle and cuts field labels short. What it does well, and we keep: the whole menu opens as one drawer from the top
bar, tabs past the first few fold under "More", and a record's facts keep their label/value pairs.

The rules, below 40rem unless said:
- **Lists become rows, not scrolled tables.** Each row is two lines: the name (the link), then its status pill and the
  one or two facts that matter (due date, who has it). Columns a person can live without on a phone are named per
  list (`data-phone="hide"`); nothing scrolls sideways. From 40rem to 64rem the table keeps its columns minus the
  hidden ones. Any table does this with `class="stack flow"`: the first cell leads, the others follow as "Label value"
  side by side, a cell with nothing to say (`none`) is left out, one button (`one-act`) stands at the end of the last
  line, and the whole row opens the record.
- **A long list comes in chunks.** See the footer under Lists: the first rows, then Show more. A page never sends rows
  nobody asked for, and its counts are of everything, not of what is shown.
- **The filter bar folds.** The search box stays; filters sit behind one Filters button (a `<details>`, so it works
  without JavaScript); status chips share the line while they fit, and take a line of their own when they
  don’t: none of them is ever cut off.
- **Records stack.** Key figures, then the facts (label above value under 30rem), then the side column's sections, in
  that order, all open: nothing hides behind a toggle.
- **Calendars become an agenda.** Below 40rem a month or week is a list of days, each with its bookings as rows;
  a day with nothing is one muted line or skipped.
- **Header actions shrink to one.** The primary action stays as a button; the rest go under a "More" menu. Crumbs
  show only the parent as a Back link.
- **Comfortable size everywhere.** 44 px controls and 16 px text on phones and tablets, whatever the page.
- **Nothing floats over the content** except a dialog: no floating buttons covering the last row.

## Elevation & Depth

Two heights, no more. A tray lies just above the work area; what floats is well above it.

**Shadow Vocabulary:**
- **Lying** (`--card-shadow`: a 1 px and a 16 px shadow, both faint): trays. Nothing inside one has a shadow.
- **Lifted** (`--shadow-2`: `0 18px 40px -10px rgb(16 24 40 / 0.22), 0 2px 6px rgb(16 24 40 / 0.08)`): dialogs and
  menus that float over the page. Nothing else.
- **Find** (Ctrl K) is one big box a sixth of the way down the page, 44 rem wide, with no edge of its own around the
  field. It starts as the field alone and grows as things are found. One row is filled with the accent: the one Enter
  opens. Its keys stand at the foot, and under the magnifying glass in the left bar.

## Shapes

Small, even corners: controls 6 px (`--radius`), menu items, chips and segmented tabs 8 px (`--radius-menu`), trays
and dialogs 12 px (`--radius-card`), status pills fully round. Borders are 1 px; a dashed border marks a danger
zone (`.card.danger-zone`). No side stripes: a colored bar down one edge of a box never marks state (use the notice
tones, a pill or a tinted fill).

## Components

### Header bar
One 48 px bar at the top of the work area on every staff page, drawn by `PageHeader` (never hand-written): crumbs
and the page's name on one line on the left ("Bookings › Booking #12: Ada Park", the name in Page type, its status
pills beside it), the page's actions on the right (one primary, the rest quiet or under More). A back link instead of
crumbs is set off from the name by a hairline. The bar runs the work area's width with a hairline under it and stays
at the top as the page scrolls; a link jumped to lands under it, not behind it. A record adds "2 of 42" with previous
and next. There is one way back, and it is in the bar. What a person does or opens from a page stands here too, never on a
line of its own in the page (a plugin marks that row `head: true`). Tabs, when a page has them, sit in a second 40 px row as quiet segmented links, the current one on the
quiet fill. No eyebrow (the menu already names the area). The line about the page, while a page still has one, sits
just under the bar in Meta type; what an intro explains moves into the empty state or a hint as each page is reworked.

On a phone and a tablet the bar isn't a bar: the crumbs, then the title at the Title size, then the actions, each on
its own line, nothing sticky (the top bar with Menu already is). Signed-out pages (sign-in, the signing pages) keep
that same stacked header.

### Buttons
Plain and firm. **Primary** (`.btn`): Press Black fill, white 600-weight text, 6 px corners, 32 px tall on the desk and
44 px comfortable. Hover lightens the fill; press nudges it down 1 px. **Quiet** (`.btn.quiet`): panel fill, ink text,
Line Strong edge; the default for every action that isn't the page's next step. **Danger** (`.btn.danger`): red text
and edge, transparent until hovered. **Small** (`.btn.small`) only inside table rows. Disabled at 55% opacity. One
primary in view.

### Inputs
White (dark: deeper than the panel) fields with a Line Strong edge, 6 px corners, the control height. Hover darkens the
edge to ink; focus shows the accent edge plus the 3 px focus ring. A label sits above, the error
under the box in red 600 weight with `aria-invalid`, then the hint. A hint never stands between a label and its box: that is what
pushes one box lower than the next. Number fields stop at 8rem.

**Hints.** A form reads as labels and boxes; extra words step aside (`src/lib/hints.ts`, used by `Field`, Blocks
forms and plugin fields alike):
- **"Optional."** at the start of a hint becomes "(optional)" in muted text after the label.
- **A few words** (28 characters or fewer: "At least 10 characters.") stay on screen under the box.
- **Anything longer** goes behind an **ⓘ** button on the label's line (`Tip`): the browser's own popover, so it opens
  without JavaScript, closes on Escape or a tap elsewhere, and opens under the button where the browser can anchor
  it. The text keeps the hint's id, so the box's `aria-describedby` still reads it with the field.
- **A rule a person needs while typing** stays on screen at any length (`keepHint`), and so does every hint on a
  long text box or a file picker (the placeholders to type, the size limits). So do errors, always, under the box.
- Write the hint so it still makes sense read alone in the bubble; never put the only instruction for a required
  step behind the ⓘ.

**Long menus.** A menu past 40 choices (`LongMenu`, and every select in a Blocks form) has a search box over it: typing
narrows the menu, every word must match, the only match is picked, and the choice already made stays. Shorter menus stay
plain, and without JavaScript the menu is whole.

**One of many.** Where a page would draw a card or a button for each place (labs, rooms), it does so up to six; past
that it lists them a line each, or shows one at a time behind a menu.

### Lists (like a spreadsheet)
A list is one tray: its tools in the first line, the rows under them, the footer at its end (`List` and `ListTools`).
1. **The header bar:** the list's name as the page's title, its main action at the right (Add, Import).
2. **Views** with their counts, in the order things move through (All · In service · Out now · In
   maintenance · Retired; Reserved · Out · Returned), one row of `Tabs variant="chips"`. Each chip is a link, so it
   works without JavaScript and can be bookmarked; a search stays on as you switch. A view that is rarely needed (short of
   gear, cancelled) shows only while something is in it. Counts live here, never in a stat tile that repeats a chip.
3. **The tools:** a search box, **Filter** (a fold) and **Columns**. It is a GET form: every filter is in the address, so a
   filtered list can be bookmarked. What is narrowed stands under it as a row of small links, each taking its own filter off.
4. **The selection bar** (`BulkBar`, see below) when rows can be ticked.
5. **The table:** a tick column, then the name (at the Label weight) after its thumbnail (`Thumb dense`, 40 × 28 on the desk and 48 × 36 on a phone: the
   picture, or its category's tint with a camera, a box for a kit, when there is none), then the facts. Every
   catalog list has it: a model shows its own main picture, an item its model's, a kit model its own (else its main
   model's), and a kit its main item's model's (else its kit model's). A header row (Meta, 600, muted), 36 px rows divided by Line,
   numbers and money right-aligned in tabular figures, row actions at the end as small quiet buttons.
6. **The footer** (`ShowMore`): "25 of 912 shown", **Show 25 more**, **Show all** up to 500, and how many at a time (10,
   25, 50 or 100, kept on that device). More rows are added under the ones there, so a person keeps their place and
   their ticks; there are no numbered pages. The keyboard goes to the first new row. Each press is a link and each size
   a small form, so it works without JavaScript. The rows are cut in the query (`moreOf` and `cut` in
   `src/lib/server/more.ts`), never hidden in the page. A list under a record's facts starts at 10, and so does each of several lists on one page (a table
   block's `first`): today's on the calendar 10, the week's other days 5.

**The Spreadsheet Rule.** Whatever looks like a spreadsheet works like one:
- **Every heading sorts** (`SortHead`), and a second press turns it round. Money, days, times and lengths sort by what they are, not by
  their letters, and what is empty comes last either way.
- **A column of people sorts two ways:** by the name as written, and by last name.
- **Columns are chosen** (`ListColumns`): every field there is can be added, a plugin's and your own too, and any but the first taken
  off. The device keeps the choice.
- **Filters** are the states, the groups and every field with a list of answers.
- **A plugin gets this for nothing.** A table block is made a list by the core (`listBlocks`): it sorts from two rows on, and from
  eight it has the search, the filters and the columns.
- **Not sorted:** rows whose order means something (steps, a ranking, scenes: `ordered: true`), a table with a total under it, a
  record of what happened (newest first), and anything on paper.

- **Empty:** the chips, the tools and the table's head stay, with one line in the body that says what will appear here and
  when ("Rentals waiting for pickup show here"), and the button that adds the first one. Filtered to nothing says so
  and offers "Clear filters".
- Below 40rem see Small screens.

**A board is another view of a list, never in its place.** The CRM's deals open as a list; **Board** beside it shows the same deals as
columns to drag between, and each column says how many it has and what they are worth. On a phone the columns stand under each other, and a select moves a
card without dragging.

### Selection bar
Tick rows, and "Change several at once" opens with "n ticked": fields that say "Leave as it is" until changed, an
"Empty it on all of them" tick for a field that can be cleared, one primary button ("Change 3 ticked") and quiet ones
for what else the ticks can do (Print their labels). Without JavaScript it is the same form: the ticks are its
checkboxes (`form="bulk"`), and a quiet button sends the same ticks elsewhere with `formaction`. After it runs, a
notice says what changed and what was kept and why.

### Records
A record (a model, an item, a person, a booking) is built the same way, on trays:
- **Header bar:** crumbs back to its list, the name, its status pill, and its main action at the right.
- **What needs doing first** (the scan box, a notice), then **the facts** as label and value, read before edit, each group with an
  Edit that opens its form in place. Facts nobody filled in are one line at the end ("Not filled in: Brand, Shop description"), never a
  column of dashes.
- **Then the work and the record's lists**, each on its tray: the lines, the pieces, the history.
- **What plugins know about it** (`RecordParts`): a tray for each, two side by side where they fit, a table across both. It says
  how this one stands, and its form is a fold under it.
- **Delete last,** in a dashed danger card that says first what goes with it ("Deleting it also removes its 2
  options and its 3 pictures") and needs a tick.

**The On The Record Rule.** What a plugin knows about one model, item, kit, person or booking is shown and changed on that record's own
page, and for many at once in the list. A plugin's page is for what has no record: its queue, its reports, its settings. A
value one field can hold is a field, never a page.

### Said once
**The Said Once Rule.** A page says a thing in one place.
- **One action for many rows is one control** over them: tick the pieces, then **Label won’t scan?** or **Missing or damaged?**; not
  the two on every line.
- **A column that says the same in every row** is a line above the table ("All went out Fri 9:00").
- **A figure stands where it is used.** What a chip, a tab or a tray's head counts isn't counted again in a tile.
- **A heading isn't repeated** by the first line under it, nor a page's name by its first tray.

### Checks before saving
A save that would make a mess is refused before anything is written, on the field, in words that say what to do and
name what is in the way: "Item 7KQ2M4 of this model already has serial number SN-9." What was typed stays in the box.
Never a silent duplicate, and never a bare "Invalid".

### Figures
A figure has its label, its number, and when the number needs it a second line that says what it means ("Rentals 2"
/ "Last: Dec 11"; "Owes $184.29" / "1 open invoice"). A number alone that a person must decode is not used.

### Charts
Numbers over time are always a chart, never a table of numbers: the numbers fold open under it and download as a CSV
(`Chart.svelte`; on a plugin page, a `bars` block with `over: 'time'`).
- **Form.** Up to 12 points are columns with their number on top; more are a smooth 2.5 px line with a soft fill, a scale
  of three to five round numbers and only the top one written on it. The curve never rises above its own points.
- **Colors.** One measure over time is `--series-1`. Categories take `--series-1` to `--series-5` in that order, each beside
  its name and number; one that gathers the rest is gray. These colors, and the fade under a line or down a column, are for
  charts only.
- **Reading.** A finger, the mouse or the arrow keys read out each point. Without JavaScript the chart and its numbers are
  there all the same.
- **Loading.** A chart that runs its own query never holds the page up: the page opens with its title in a box, and charts
  load one after another as they near the screen, never two at once (a `later` block, `Later.svelte`).
- One scale per chart, starting at 0. In a section's card a chart has no box of its own.
- **Payroll and records stay tables** (a time card, an invoice): there someone needs the exact line.

### Trays
`Card` draws one; a plugin's blocks get theirs from the core. White, 12 px corners, no line round it in light. Its first line has the
tray's name at the left and its one action at the right.
- **An icon tile** (28 px) stands before the name where the trays on a page are of different kinds: a record, a booking, Home. A page of
  settings has none: there every tray is the same kind of thing.
- **Side by side** when they are short and of one kind, in a grid whose trays share a height. A tray with a table of six columns or
  more takes the whole width.
- **A fold inside a tray** is a line across it with a chevron, not a box.
- **A tray for one sentence** is as wide as the sentence needs, or the sentence moves to the tray it is about.

### Stat strip
Money and totals in one strip: one box, a line between the figures, the label in Meta above each figure. Counts of a
status go in the chips instead.

### Status pills
A word in a fully round pill, 600 weight, the status hue on its fill (`StatusBadge`). One component for status, one
name: pill. Plain tags (a category, a stock kind) are a 6 px outlined label in ink, not a pill.

### Notices
A tinted box (ok, warn, error, info), 10 px corners: a bold first line that says what is true, then what to do, then
one link. Used for a state of the page (email is off, a key is missing), never for a list's ordinary empty state.
Several notices in a row read as one box, a line between; their buttons are quiet.

### Links
A link inside a sentence is underlined. A link that stands on its own line is not: the names down a table, a menu, a
list whose items start with a link. It underlines on hover and on keyboard focus.

### Narrowing a shop, and a page over the page
In the public shop the filters are a tray on the left (15rem) and the search and the order stand over the list; on a phone
the filters fold under a **Filter** button that says how many are on. A choice never moves: one that would leave nothing is
grayed in its place, with the number each would leave beside it. What is on is also a row of chips over the list.
A cart, or another page somebody only glances at, slides in from the right (`SidePage.svelte`, 29rem; the whole width on a
phone) with the total and the way on at its foot. It has its own address too, which is all there is without JavaScript. Taking a line off a cart
is a red trash can on its own (`.btn.danger.bin`, 44 by 44 px), at the end of the line; its name (“Remove” and the thing) is in
`aria-label`, with a `title` for the pointer.

### Forms and settings
On the desk a form is a sheet of rows in the work area, not a full-width card: the label in a 15rem column
on the left, the box on the right (up to 32rem) with its hint under it, ticks, notes and the button lined up under the boxes (`.rows`). Short
forms that add one row to a list open as a dialog with JavaScript and as their own page without it. Settings opens on
its groups (Your program, People and access, Checkouts, Plugins) as a ruled list; each Settings page is one sheet of
rows.

### First run
Setup is one page of four questions, numbered: **What does your team do?** (the templates as cards in groups:
Schools, Businesses, Everyone else), **What do you want to do?** (ticks that each turn on a plugin; the usual ones
for the chosen team are marked "Suggested", none are ticked for you), **Your program**, **Your account**. On a desk
screen a preview of the app sits beside the form: the menu in the program's own words with what the ticks add, and
the starter models. It follows each choice with JavaScript and shows the loaded choice without; it is hidden from
screen readers and on a phone, where the form says the same in words. Nothing is chosen that a person can't see and
change later in Settings. Setup is a signing-in page, so it keeps the comfortable size.

### Signature component: the scan box
A wide field with a primary Scan button and a quiet Use camera button beside it, always focused on arrival on the
counter pages, always at the comfortable size.

## Do's and Don'ts

### Do:
- **Do** take every color, size, radius, shadow and duration from `tokens.css`; a new value becomes a token first.
- **Do** put what belongs together on one tray, with its name and its action in the first line.
- **Do** build every list with `List` and `ListTools`: every heading sorts, columns are chosen, and filters are in the address.
- **Do** put a plugin's facts and forms on the record they are about, and its values in fields.
- **Do** end any list that can grow with `ShowMore`, cut in the query, with counts of the whole list.
- **Do** say an empty list in one muted line inside its table, with the action that fills it.
- **Do** put fields that stand side by side in a `.field-set`, each in its own `.field`; the lines come with it.
- **Do** keep one primary (Press Black) button in view; make the rest quiet.
- **Do** pair every status color with its word, in a pill.
- **Do** switch layouts only at the named widths (30rem, 40rem, 64rem, 75rem).
- **Do** write a field's extra words as a hint and let it fold behind the ⓘ; never a paragraph above a form to
  explain its boxes.
- **Do** refuse a save that would duplicate a serial, a code or a name on the field, naming what is in the way.
- **Do** mark a group with its category tint and its name; mark a status with its pill.
- **Do** check every page at 320 px, a tablet and a desk, light and dark, with axe and without JavaScript.
- **Do** answer a scan three ways: color, words and (when it is on) sound. Yes, no and "look at the screen" never share a
  tone or a color.
- **Do** show a mode that changes what a press records (an earlier time) as a notice above the box, with the way out in
  it, for as long as it is on.
- **Do** put trouble first on a page of checks, and say since when. A green row says when it last worked, not only that
  it does.
- **Do** offer a short list of reasons when a step is skipped, starting on "Choose…", so nobody picks one by accident.

### Don't:
- **Don't** put a tray in a tray, or body text on the bare gray.
- **Don't** say the same thing twice on a page, or the same action on every row.
- **Don't** give a plugin a page for what one field on the record could hold.
- **Don't** replace a list with a board; offer it beside it.
- **Don't** let a table scroll sideways on a phone; turn its rows into two-line items.
- **Don't** set anything under 13 px, or controls under 44 px on a phone, a tablet, the counter or a signing page.
  Density comes from the desk size (14 px text, 32 px controls, 36 px rows) and from fewer boxes, never from text
  smaller than that.
- **Don't** put an icon on every row or word, or an assistant box above the work.
- **Don't** use a category tint for a status, or a status hue for a group.
- **Don't** show numbers over time as a table. Draw them (Charts), with the numbers in the fold and a CSV.
- **Don't** list everything a booking holds inside another list. The first few, how many more, and a link to it.
- **Don't** use colored dots with no words.
- **Don't** give anything inside a tray a shadow.
- **Don't** put a colored stripe down one side of a box to mark state.
- **Don't** add a second accent, a gradient, an illustration or a hero band inside the app (a chart's own colors and
  fade are the one exception).
- **Don't** use bounce or overshoot easing; state changes ease out (`--ease`, 120 to 260 ms) and stop under reduced
  motion.
- **Don't** write a margin, a padding or a gap of your own; take the step that has the name for it (Rhythm).
- **Don't** stretch a card across the page for one sentence and a button.
- **Don't** put a section label (eyebrow) above a page title.
- **Don't** write a component's own button, field or pill styles; use `.btn`, the shared field and `StatusBadge`.
- **Don't** repeat what was scanned when it might be a person's ID, on screen or in an error.
- **Don't** redraw a counter page on a timer: a page that moves under a hand gets the wrong press.
