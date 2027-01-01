# A rental business

What to turn on when people pay. **Settings → Plugins → Start from a set** installs the usual ones together.

- [Prices](#prices)
- [Quotes](#quotes)
- [Invoices and payments](#invoices-and-payments)
- [Taking cards online](#taking-cards-online)
- [Packages](#packages)
- [Vans and trucks](#vans-and-trucks)
- [Companies](#companies)
- [Jobs, deliveries and hired-in gear](#jobs-deliveries-and-hired-in-gear)
- [What a booking earned](#what-a-booking-earned)
- [What the work cost](#what-the-work-cost)
- [Orders and bills](#orders-and-bills)
- [Insurance](#insurance)

Selling online has its own guide: [Your website](website.md).

## Prices

*Pricing and invoices* adds a **Day rate** to every model and kit model. Set many at once with **Change several at once**, or on
the models' spreadsheet.

Then look at **Settings → Plugins → Pricing and invoices** once:

- your currency, and your address for the invoice
- tax, and the rate to come with the day it starts
- how many days a week counts as, and whether weekends are charged
- the late fee

**Price lists** give a customer or a company their own rates.

A new booking shows the price as you add things.

## Quotes

1. **Quotes → Make a quote**, or **Make a quote** on a booking.
2. Choose the customer. Add lines, a deposit if you want one, and how long it is good for.
3. **Send it.** The customer gets a link, and accepts or declines there.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="../assets/screenshots/19-quote-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="../assets/screenshots/19-quote-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="../assets/screenshots/19-quote-dark.webp">
  <img src="../assets/screenshots/19-quote.webp" alt="A draft quote with three lines, tax and total">
</picture>

The PDF they get:

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="../assets/screenshots/51-quote-pdf-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="../assets/screenshots/51-quote-pdf-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="../assets/screenshots/51-quote-pdf-dark.webp">
  <img src="../assets/screenshots/51-quote-pdf.webp" alt="A quote on paper: each kind of gear on one line with how many, how many days, the price a day and the total">
</picture>

Accepting makes the booking, if the gear is still free. A quote can hold two versions for them to choose from.

- **Seen or not?** The quote says when the customer first opened it.
- **Ask for a change** is on their page too. What they write is on the quote, and under your bell.
- They said yes on the phone, or signed on paper? Write it down on the quote or the contract yourself.

## Invoices and payments

1. On a booking press **Make an invoice**. It is a draft: change any line.
2. **Issue it.** It gets its number and can't be edited from then on. With email set up, the button is **Issue and email it**.
3. No email? Send the customer the link, or the PDF **(2)**.
4. Paid at the counter? **Take a payment (1)**: how much, and how.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="../assets/screenshots/18-invoice-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="../assets/screenshots/18-invoice-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="../assets/screenshots/18-invoice-dark.webp">
  <img src="../assets/screenshots/18-invoice.webp" alt="An invoice: what is still to pay, the charges, the PDF and the customer's link">
</picture>

On paper it is one short line for each kind of gear: the name with its codes under it, how many, how many days, the price a day and the
total. The dates and the price list are said once, at the top. Each group has its sum.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="../assets/screenshots/47-invoice-pdf-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="../assets/screenshots/47-invoice-pdf-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="../assets/screenshots/47-invoice-pdf-dark.webp">
  <img src="../assets/screenshots/47-invoice-pdf.webp" alt="An invoice on paper: gear under Audio, Cameras and Lighting with its codes, a sum for each group, a damage waiver, tax and the total">
</picture>

Gear is grouped by category unless you [choose something else](settings.md#documents). An invoice you have issued never
changes, whatever you choose later.

| When | Do this |
|---|---|
| It came back late or broken | **Bill more for this rental** |
| It was a mistake, and nothing is paid | **Void this invoice**, near the foot of the invoice. It can't be undone; make a new one from the booking |
| It was a mistake, and something is paid | **Refund: issue a credit note**, on the invoice |
| A payment was recorded by mistake | **Remove** it, on the invoice. Its receipt stays listed, and prints as void |
| Half now, half later | **Bill in parts**, on the booking |
| They want something to sign | **Make a contract**, on the booking |
| End of the day | **Cash drawer** counts what should be in it |

**A contract says what the invoice says**: the same lines, with the damage waiver and every charge or discount you added, and the same
total. Change the invoice after that, and the contract's page says the two differ.

Anyone who has an invoice's link can open it, so send it only to the customer. This is what they see:

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="../assets/screenshots/42-customer-invoice-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="../assets/screenshots/42-customer-invoice-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="../assets/screenshots/42-customer-invoice-dark.webp">
  <img src="../assets/screenshots/42-customer-invoice.webp" alt="An invoice as the customer opens it: what to pay and by when, the company it is billed to, the gear in groups, tax and the total">
</picture>

## Taking cards online

Install *Stripe payments* or *PayPal payments* and paste in your keys. Every open invoice then has a **Pay** button.

- The card is typed on Stripe's or PayPal's page, never here.
- An invoice is marked paid only when Stripe or PayPal says so.
- PayPal takes the money as the customer comes back to your site. If they close the tab before that, nothing is taken and the
  invoice stays open: ask them to press **Pay** again.

## Packages

A fixed set at one price a day, like a 3-ton grip package. **Packages → New package**, add the gear, set the price, and tick **On
the shop** if customers may book it.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="../assets/screenshots/20-package-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="../assets/screenshots/20-package-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="../assets/screenshots/20-package-dark.webp">
  <img src="../assets/screenshots/20-package.webp" alt="A package: four kinds of gear, one price a day, on the shop">
</picture>

It is offered only while everything in it is free. You still scan each piece out. Changing a package leaves bookings already made as
they were.

## Vans and trucks

*Vehicles* keeps each van with the gear that lives in it.

1. **Vehicles → Add a vehicle.** Its name is enough. It gets one label.
2. Open its kit and put in what always rides along: the tool box, the cones, the ratchet straps.
3. Under **Papers**, write the last day of its insurance, inspection and registration. You are told a month before.
4. Under **Loadouts**, offer packages with it: "Three-camera live", "Two-person interview". *Packages* makes those.

Then **Book it** beside a vehicle, or **Book it with Three-camera live** on its page, opens a new booking with all of it on.

- **Going out:** scan the van's label. Everything in it is out, and the trip has begun.
- **Coming back:** scan each piece, or check the whole kit in. The trip ends with the last piece.
- **Trip** on the booking has the driver, the dial and the tank. A driver can be a name you type.
- **Off the road:** block a day at the shop, or every Monday morning. It can't be booked then.
- **Several alike?** Give them the same kind, like "Cargo van". A booking asks for one, and you choose which goes.

Miles aren't charged to the customer by themselves. Write what 100 miles cost you, and reports show what each van really costs.

## Crew

*Crew on jobs* puts people on a booking: your own staff, freelancers and companies.

1. **Crew → Add somebody.** Write what they do, like "Grip, Driver". A freelancer needs no sign-in.
2. On a booking, open **Crew** and **Add a place**: what, how many, from when to when, and where.
3. Find somebody:
   - **Drag** the job onto a name on the plan, or press **Choose somebody**.
   - **Ask**, on the place's page. Each person gets a link with Yes and No. Ask three if you like: the first yes has it.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="../screenshots/gallery/crew-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="../screenshots/gallery/crew-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="../screenshots/gallery/crew-dark.webp">
  <img src="../screenshots/gallery/crew.webp" alt="The crew plan: jobs nobody is on yet at the left, and a week with each person's jobs and days away">
</picture>

- **Already on a job then?** They can't be put on another. **Away?** You are asked first.
- **The booking moves?** Its Crew page offers to move the places along. Whoever said yes to the old times shows in yellow until they say yes again.
- **What it costs** is on the booking's Crew page: what each person gets, and what the customer pays. It counts in the booking's profit.
  It isn't put on the invoice by itself: add a line for it.
- **Emails are off at first.** Send the link yourself, or switch on "Crew: can you do this job?" under
  **Settings → Email → Automatic emails**.

## Companies

*CRM* keeps companies, the people who work there, notes, and a timeline of their bookings and payments. Bill the company instead of the
person, and its price list follows its people.

### Deals

A deal is work you may get. **Communication → CRM → Deals** shows them as a board: one column for each stage, with what they are worth.

1. **Add a deal** with a name. A company or a contact, what it is worth and the day you hope to hear are optional.
2. Drag it to the next stage, or choose the stage and press **Move**. Both work on a phone.
3. Move it to **Won** or **Lost**. A lost one asks why, so you can see later what you lose work over.

- Name the stages the way you work, under **Stages of a deal**. An administrator does that.
- A deal is somebody's, so everybody sees what waits for them on Home.
- **Reports → Sales → Deals** says what is open, what was won, and how long it took.
- With *Mailboxes*, an email becomes a deal in one press, and stays with it.
- **What came of it** lists the quotes, projects and bookings of a deal. Start one from there and it is linked.

## Jobs, deliveries and hired-in gear

- *Projects and jobs* groups bookings (prep, shoot, wrap) under one project, with deliveries, drivers and a run sheet to print. It
  shows income against costs.
- *Suppliers and subrentals* fills a gap with gear from another house for set dates. It gets labels when it arrives, and is never
  counted as yours after it goes back.

## What a booking earned

*Job profit* puts the margin at the top of every booking's page: what comes in, less everything it cost.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="../screenshots/gallery/job-profit-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="../screenshots/gallery/job-profit-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="../screenshots/gallery/job-profit-dark.webp">
  <img src="../screenshots/gallery/job-profit.webp" alt="Job profit: each booking with what comes in, what it costs, the margin, and what isn't known yet">
</picture>

1. Open **Finances → Job profit → What our gear costs** and write what a day of each thing costs you: wear, repairs, insurance, and
   saving for the next one. **Fill in the blanks** starts everything at a share of its day rate.
2. Open a booking and press its margin. It lists every sum: the invoice, gear rented in, orders, trips, repairs, your own gear.
3. Anything else, like a permit, goes under **Another cost**.

- **What isn't known is said.** "Not in it yet" names it, such as gear you added after the invoice went out, and the reports leave
  that booking out of the margin.
- **It gets surer by itself.** Each margin says **Planned** while the price is an estimate, **Agreed** once it isn't any more, and
  **Final** when the gear is back and everything is billed.
- **Losing money** lists the ones that cost more than they bring in, on an estimate too, while you can still change the price. Put
  the same list on your Home with **Edit Home**. Say under what percent it should warn you in the plugin's settings.
- **Called off with an open invoice?** Only what was paid counts, and the margin says the invoice isn't paid. Void it if nothing is
  owed.
- **Old bookings keep their costs.** Change what a day costs and last year's margins stay. If it was written down wrong, choose
  **Every booking, old ones too**.
- **Who sees it.** Administrators, and every role with **See what bookings earn** under **Settings → Roles**. Of the ready-made
  roles, *Manager* and *Accounting* have it. Untick it there if you don't want that.
- **Reports → What bookings earned** shows it by customer. **From booked to paid** shows where the money stops on its way to you.

## What the work cost

Gear is expensive, and people mostly cost more. *Time on bookings* puts the hours your staff spend on a booking into its margin.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="../screenshots/gallery/booking-time-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="../screenshots/gallery/booking-time-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="../screenshots/gallery/booking-time-dark.webp">
  <img src="../screenshots/gallery/booking-time.webp" alt="Staff time on a rental: how long it took, what that cost, a button that starts your timer, and who did what">
</picture>

1. Open **Resources → Time on bookings → What staff cost** and write what each person is paid, by the hour or by the year, and what comes
   on top: payroll taxes, insurance, paid days off.
2. Everybody who works on bookings needs **Use Time on bookings** on their role, under **Settings → Roles**. *Staff* has it, and so do
   the ready-made roles that handle gear. A role you made before you had this plugin may not.
3. Open a booking and press **Start my timer** when you begin to prep, pull, check in or put away. Press **Stop my timer** when you
   are done. Starting on another booking stops the first.
4. Forgot? Press the staff time on the booking, then **Write down time**. You can write it for somebody who helped you too.

- **Two people working is two lots of time.** Each has their own timer.
- **Nobody wrote anything?** Their scans are read instead: the time between them, with long breaks left out.
  - It is said to be an estimate. It mostly reads too low, since nobody scans while they clean a lens.
  - A scan made while your timer runs isn't counted again.
  - Minutes you type for prep, pulling or checking in stand in place of that day's scans for it, and the page says so. Time to
    clean and put away comes on top.
- **A timer left on** ends after six hours and counts nothing until somebody says how long it really took.
- **A raise changes nothing old.** Each hour keeps what it cost when it was worked.
- **What isn't known is said.** A booking with no time on it says so beside its margin. It never looks like one that took no work.
  If it really took none, write down 0 minutes.
- **Before the work is done**, the margin takes what a piece took in the last half year, once five bookings have come back. Until
  then, say in the plugin's settings how many minutes a booking takes you, or leave it out and the margin says it isn't known.
- **Who sees hours.** Everybody whose role has **Use Time on bookings**. Whoever sees margins also sees what the hours on a booking
  came to.
- **Who sees pay.** Administrators, and every role with **See and set what staff cost**. Of the ready-made roles, *Manager*,
  *Accounting* and *Human Resources* have it. Untick it under **Settings → Roles** if you don't want that.
- **Pay can be guessed** from the margin of a booking one person did alone. **Count everybody at the average** in the plugin's settings
  prevents that.
- **Reports → Staff time on bookings** shows which bookings, customers and gear take the most work, and what an hour of it leaves
  over. With *Time tracking*, **Where paid hours go** shows how much of the hours people clocked was on bookings. Neither ranks
  people: hurried prep costs more in broken gear than it saves.
- A technician you charge for as a service in *Projects and jobs* has a cost there already. Don't write their hours here too.

## Orders and bills

- On an order, say which booking a line is for. **For this booking only** makes it a cost of that
  booking. **Ours to keep** doesn't. Say nothing, and gear stays yours while anything else is a cost of the booking.
- An order can come in parts. Say how many came: they go into the catalog, and the rest is still on its way.
- Want a second pair of eyes? Tick **An administrator approves a purchase order before it is sent** in the plugin's settings.
- **Bills** keeps what suppliers send you: the amount, the day it is due, and their paper. Approve it, then write down what you paid,
  at once or in parts. No money moves here.

## Insurance

*Insurance certificates* keeps each customer's certificate. Turn on its setting and gear won't go out without a valid one, or with
one that covers less than the gear is worth. A damage waiver, set in Pricing, is the other way.

---

Next: [Your website](website.md). [All guides](../USAGE.md#all-guides).
