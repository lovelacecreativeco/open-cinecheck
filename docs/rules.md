# Rules

Settings → Rules is where a program sets what a checkout may be, without code. Every shop and school runs its gear
room differently: a college gives seniors a week and freshmen two days, a rental house wants a day's notice for the
big lights. Rules are the numbers and switches for that; plugins add whole features.

## How a value is chosen

Each rule has a **default** for everyone, and **exceptions** for a group of borrowers, a category of gear or one model.

- An exception that applies replaces the default, so an exception can be looser ("Seniors: 7 days" over a 3-day
  default).
- When several exceptions apply (the borrower's group and the gear's category), the **strictest** counts.
- Blank means no limit. A checkout never runs longer than 366 days, whatever the rules say.
- Each rule has an **On** tick. Off keeps its default and exceptions and asks nothing, so a rule can be paused for
  a week and turned back on as it was.

The **Try a checkout** box at the top of the page takes a borrower, some gear and times and shows, for each rule,
the value that counts, where it came from, any other exception that matched and lost to a stricter one, and whether it
passes. It asks the installed plugins' checks too. Nothing is booked.

## The rules

| Rule | What it does | Exceptions for |
|---|---|---|
| Longest checkout | Calendar days from the pickup day to the return day, in the program's time zone (back the same day is 0) | group, category, model |
| Notice before pickup | Hours between making the booking and the pickup | group, category, model |
| How far ahead | Calendar days from today to the pickup day (0: today only) | group, category, model |
| Most items on one checkout | Units on one checkout in all | group |
| Most of one model | Units of one model (or kit) on one checkout | group, category, model |
| Time between bookings | Minutes gear stays free after each return, to check it and charge it | category, model |
| Ask for notice at the counter too | Off: notice is asked only of bookings borrowers make themselves (the shop, the portal, the API). On: staff bookings too | — |

They are checked when a booking is made by any path (the counter, the shop, the portal, the API, a plugin), and on
every change that adds gear or time:

- **Gear added** (Add gear, Change the number, scanning a label not on the list): the gear added is asked its own
  Longest checkout and How far ahead, and the whole booking is asked Most items and Most of one model.
- **Return later**: Longest checkout.
- **Hand over now** (a reservation picked up early): Longest checkout, counted from now.
- **Passed on to another borrower**: every rule but notice, with the new borrower's group.

**Time between bookings** is counted on both sides: a new booking has to start that long after the one before it comes back,
and come back that long before the next one starts. Every place that says what is free counts it: the new-booking form, the shop,
the portal and the API. For a kit, it is the longest time anything inside it needs. A closer booking is refused like any other rule
broken, so it can be allowed once when somebody hands the gear straight on. Bookings already closer than a new number are left as they
are, and the page says how many there are before it saves.

A change that makes a booking shorter or smaller is never refused, so a booking allowed once can still be cut back.

A **kit** follows the gear inside it: each model its kits hold is asked Longest checkout and How far ahead with its own
category and model exceptions ("Cinema camera (in Camera kit)"). For Most items a kit counts as one, and Most of one
model uses the default or the borrower's group value.

## Refused, and allowed once

Every rule is asked, core's and each plugin's (`beforeBooking`), and every refusal is listed by name on the
new-checkout form. Each refusal is written to the activity log (`booking_refused`, with the rules' names and their
words) and the latest are listed on the Rules page: the borrower, a link to the checkout, the change, and repeats
folded into one line. Allowed once is listed apart, so refusals never push an allowance out of view.

Refused changes (adding gear, a later return, hand over now, passing it on) are logged the same way, with the change
named.

Staff holding the permission **Allow a refused checkout once** (`allow_once`, administrators' by default; give it to
any role under Settings → Roles) see a tick box and a reason on the form, and on a checkout's page under Add gear,
Change the number and Change the return time. The booking or change is then made; the reason, who allowed it and what
refused it stay on the booking's page and in the log (`booking_allowed_once`).

Only the refusals that were shown are allowed. If something else refuses by the time the form comes back (the gear or
times changed, or another rule now applies), the new list is shown first. Never allowed: gear that isn't free (that
isn't a rule), and a plugin whose check failed (an administrator looks at the plugin instead).

## Who may borrow what

Everything is lent to everyone until a group is named for it. **Who may borrow what** on the same page takes a
category or a model and the groups it is lent to: "Cinema cameras, only to Seniors and Staff".

- A model with groups of its own goes by those, not by its category's. So one camera in a closed category can be open
  to more people.
- A kit follows the gear inside it.
- Somebody with no group is in none of them, so they are refused too.
- It is asked wherever the rules are: at the counter, online, through the API, when gear is added to a booking and when
  a booking is passed to somebody else. It can be allowed once with a reason, like any rule. Gear already booked or out
  stays as it is.
- The last group can't be removed under Groups while something is lent only to it: that would lend it to everyone.
- A model's page says who it is lent to, and **Try a checkout** says why it was refused.

## Groups

A borrower belongs to one group (a class, a year, a team, a kind of customer), chosen or typed on their page. Every
name in use is a group on the Rules page. Names match whatever the case, the accents' case or the spaces between
words ("Film  club" is "Film Club"). Renaming a group renames it on its borrowers; removing one leaves them with
no group and removes its exceptions. Deleting a model takes its exceptions with it. The group's name stays on the borrower as text (`borrowers.group_name`), so
plugins and spreadsheets read it as before.

## For plugin authors

Rules are rows in the `rules` table (`rule`, `scope` of `all`/`group`/`category`/`model`, `scope_id`, `value`),
groups in `borrower_groups`, and who may borrow what in `lent_only` (`scope` of `category`/`model`, `scope_id`,
`group_id`). The meaning and the choosing are pure, in `src/lib/rules.ts`; the reads and writes in
`src/lib/server/rules.ts`. A plugin's own policy stays in its settings for now and is asked through `beforeBooking`;
its refusals are listed and can be allowed once like core's. Changes to rules and groups are in the activity log with
the names and the value before and after.
