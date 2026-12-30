# Counted stock and options

Two ways a model can be kept, and one choice a booking can make.

## Counted stock

Most gear has a label on each piece: a camera, a tripod, a recorder. Some gear doesn't: 40 sandbags, 60 XLR
cables, a box of clamps. Labeling each one is work nobody does, so a model can be **counted** instead
(`models.tracking = 'bulk'`). A counted model has no items. It has:

- **a location**: where the lot is kept (`models.location_id`), printed on pull lists. Labeled and counted turn into each other
  without losing it: the new items get the model's, and the model gets the one most of its items had.
- **On hand**: how many there are (`models.on_hand`).
- **In repair**: how many of those can't be booked right now (`models.in_repair`).
- **One label** (`models.code`), printed from Labels like any other.

What can be booked is on hand less in repair. A booking line asks for a quantity, as it does for a labeled model.

**Out.** At the counter, scan the model's label: every piece still to go on that line goes out at once. Or use
**Count out** on the booking's Counted gear card to hand over part of it (10 now, 15 later). Each handover is one
row of `bulk_moves` (`kind = 'out'`), so what is out is always the sum of the moves, never a stored number.

**Back.** **Count back** says how many came back fine, how many are **missing** and how many are **damaged**, with
an optional note. Missing pieces leave what is on hand. Damaged pieces stay on hand and go to repair, so they stop
being bookable until someone sets the count again on the model's page. Part of what is out may come back: the
booking stays out until every piece is back or accounted for. Scanning the label on the booking's check-in counts
everything still out back in as fine. On the Check in page (no booking), a counted label is refused with the
bookings that have pieces out, because a count needs to know whose.

**Availability** is the same rule as labeled gear: live bookings that overlap hold their quantity, and pieces out
past their return time hold their stock until they are counted back.

**Never short.** Setting on hand or in repair lower is refused when a booking ahead would be left short, and never
goes below what is out now.

## Options

A model can have **options**: one choice, such as Mount (PL, EF), Size or Color (`model_options`, at most 20,
`models.option_label` names what they are of). Each labeled item belongs to one option (`items.option_id`); a
counted model keeps on hand and in repair per option, with a label per option.

A booking line names an option, or **any** (`booking_lines.option_id` NULL). Any takes whichever option is free.

**No double-booking, exactly.** Counting per instant isn't enough once any lines and option lines share stock: with
one PL and one EF lens, a PL booking and an any booking at the same time are fine, and a third booking for EF is
not, because the any booking can only be the EF. CineCheck decides it exactly (`src/lib/stock.ts`): the bookings
that touch each other in time are grouped, and a search splits each any line between options until every instant
fits or it is proved none does. A property test checks it against brute force on 1,000 random sets, and that a
sequence of bookings is accepted exactly when an allocation exists. Lots lent for the same days count as one, and two
quick tries settle nearly every real calendar before the search starts. The search has a budget that counts every
step, so a question is always answered, in well under a second; a case too big to decide in it is treated as not
fitting (refused, never overbooked).

**At the scan.** An item of another option than the line asks for is refused in words: "Prime lens (A7Q3K9) is
Mount: EF, but this booking asks for Mount: PL. Scan one of those instead." An any line takes either, as long as
the booking's other lines can still be filled.

## Changing how a model is kept

On the model's page, **How it is kept**. Refused while the model is booked ahead or out, or has items inside kits.

- **Labeled → counted.** Every in-service or in-maintenance loose item is counted on hand in its option (maintenance
  as in repair). The items are **retired, not deleted**: they keep their history, with a note saying the label no
  longer counts. The model and each option get one label.
- **Counted → labeled.** A new item with its own label for each piece on hand (pieces in repair start in
  maintenance), and the counts go to 0.

## Where it shows

Models list (on hand, options), the model's page (Counted stock, Options, each item's option), New booking (one
row for any option and one per option), the booking page (Counted gear: count out, count back, what was counted),
Who has what ("25 × Sandbag counted"), the item's page (its option, and setting it), Today's counts, labels
(the counted label says "(counted)"; an item's label names its option), spreadsheets (Models: Kept as, On hand, In
repair, Options; Items: Option; Bookings: Option; see [Spreadsheets](spreadsheets.md)) and the quick gear import (a counted
model's name is refused: it has no items).

## For plugins

See [Writing a plugin](plugins.md): a model target may carry `optionId`, `core.available` takes it, and counted handovers reach
`afterCheckout`/`afterCheckin` with `itemId` 0, `qty`, `modelId` and `optionId` (check-in also has `missing` and
`damaged`). `core.modelValues(modelIds)` gives each model's Value (a core field) per counted piece.
