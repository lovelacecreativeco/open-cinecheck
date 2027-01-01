# Gallery

Every plugin's main page, and the core screens the [README](../README.md) doesn't show. They come from the
two sample sites, a rental house (Harbor Rentals) and a school (Northside High Media), with every plugin installed.
Plugins that need a key from another service are shown without one: the page says what to set. On a phone
you see the phone's screens.

To take them again, see the top of `scripts/gallery-shots.mjs`. What each plugin does in detail is in
[plugin-outcomes.md](plugin-outcomes.md).

- [Core screens](#core-screens)
- [Checking gear out](#checking-gear-out)
- [Agreements and documents](#agreements-and-documents)
- [People and spaces](#people-and-spaces)
- [Reports and gear care](#reports-and-gear-care)
- [Business](#business)
- [Connections](#connections)

## Core screens

### Setup

The first page of a new server. It asks five questions, the first of them here.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/core-setup-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/core-setup-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/core-setup-dark.png">
  <img src="screenshots/gallery/core-setup.png" alt="Set up your program: What does your team do, with High school media program chosen, and what the app will look like beside it">
</picture>

### Check in

Scan each item as it comes back. It is checked in on whatever booking has it out.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/core-checkin-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/core-checkin-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/core-checkin-dark.png">
  <img src="screenshots/gallery/core-checkin.png" alt="Check in: the scan box, and a green answer saying the headphones are back from Leo Grant and everything on the rental is back">
</picture>

### Who has what

Every item out, one row each: who has it, when it is due and how many days late it is. Press a heading to sort, or choose the columns.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/core-who-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/core-who-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/core-who-dark.png">
  <img src="screenshots/gallery/core-who.png" alt="Who has what: a table with a row for each of seven items out, with the customer, the company, the code, the category in its own color and when it is due">
</picture>

### Labels

Your own labels, drawn as they will print, for every item and kit, a model or what you ticked. Press one to get the PDF.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/core-labels-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/core-labels-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/core-labels-dark.png">
  <img src="screenshots/gallery/core-labels.png" alt="Print labels: the sheet or roll, and pictures of the labels in each design">
</picture>

### Label designer

Start from a look, then move things about. Save one for items and one for kits: each prints by itself.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/core-label-design-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/core-label-design-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/core-label-design-dark.png">
  <img src="screenshots/gallery/core-label-design.png" alt="The label designer: a label on a grid with rulers, six ready-made looks beside it, and a box for each thing it shows">
</picture>

### Spreadsheets

Every table out as CSV and back in. A file is checked first, and nothing is saved until you apply it.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/core-sheets-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/core-sheets-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/core-sheets-dark.png">
  <img src="screenshots/gallery/core-sheets.png" alt="Spreadsheets: a tab for each table, a box to paste a gear list or choose a file, and Check it">
</picture>

### Settings

Settings opens on a page of cards in groups: your program, people and access, checkouts, and every installed
plugin. Each card leads to one page: General (name, logo, time zone and words), Colors (a main color, with a second
and third made from it), and the rest.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/core-settings-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/core-settings-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/core-settings-dark.png">
  <img src="screenshots/gallery/core-settings.png" alt="Settings: cards for General, Colors, Backup, People, Roles, Rules, Email, Documents and the plugins">
</picture>

### Pictures from links

A spreadsheet can name a picture by its link. This page in Settings has the sites they may come from, and what waits
for one that isn't allowed yet. [How it works](pictures.md#many-at-once-from-links-in-a-spreadsheet).

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/core-pictures-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/core-pictures-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/core-pictures-dark.png">
  <img src="screenshots/gallery/core-pictures.png" alt="Pictures from links: one picture that waits for its site to be allowed, with Allow and Forget them, and the list of allowed sites">
</picture>

### Borrowers

The people who borrow gear (here called Customers), with how many items each has out.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/core-borrowers-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/core-borrowers-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/core-borrowers-dark.png">
  <img src="screenshots/gallery/core-borrowers.png" alt="Customers: four customers with their company and how many items each has out, a search box and Add a customer">
</picture>

### A model

One kind of gear: its main picture, its day rate and value, and how many are free on each of the next days, who has
it or booked it, and each item with its label code, serial and place.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/core-model-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/core-model-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/core-model-dark.png">
  <img src="screenshots/gallery/core-model.png" alt="The Camcorder model: its picture, category, 8 in service, 1 out, a $45.00 day rate, how many are free on each of the next 14 days, and who has it or booked it">
</picture>

### Find a picture on the web

Everyone can search Google Images in a new tab from here, copy a picture and paste it. With the Picture search plugin, the
search is on the page: Brave with a key of your own, or a SearXNG you run. Use this keeps one, with a link to where it came
from ([pictures.md](pictures.md)). The results here are the app's drawn samples, from a stand-in search.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/core-picture-search-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/core-picture-search-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/core-picture-search-dark.png">
  <img src="screenshots/gallery/core-picture-search.png" alt="Find a picture on the web: the words &quot;camera&quot;, results each with its site and size and a Use this button, then Add another picture with Find on Google Images and Paste a picture">
</picture>

### Rules

Settings → Rules: each rule's default and its exceptions, and Try a checkout, which says which value counts, where it
comes from and whether the checkout would pass.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/core-rules-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/core-rules-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/core-rules-dark.png">
  <img src="screenshots/gallery/core-rules.png" alt="Rules, Try a checkout: a camcorder for two days refused, because cameras may go out for at most 1 day (the exception for Cameras); notice is not asked at the counter; every other rule passes">
</picture>

## Checking gear out

### Quick checkout

A few items for a short time, built by scanning; a scan past the limit is refused at the scan.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/quick-checkout-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/quick-checkout-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/quick-checkout-dark.png">
  <img src="screenshots/gallery/quick-checkout.png" alt="Quick checkout: the limits (5 items, back within 3 days, due at 5 PM) and a form to choose the student and start scanning">
</picture>

### Walk-in checkout

Someone at the counter with nothing booked: choose who, and it is picked up now and due back the next day.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/walk-in-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/walk-in-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/walk-in-dark.png">
  <img src="screenshots/gallery/walk-in.png" alt="Walk-in checkout: choose the student, add a note, start scanning. Below, today's walk-in for Ben Ortiz">
</picture>

### Kiosks

Named self-service screens on a locked staff device: rent gear, check in to a lab, sign the user agreement, find my
booking.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/kiosks-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/kiosks-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/kiosks-dark.png">
  <img src="screenshots/gallery/kiosks.png" alt="Kiosks: the Front counter kiosk offering Rent gear and Find my booking, and a form to add a kiosk">
</picture>

### Equipment handoff

A booking passes to another person on a planned day, approved by an administrator.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/handoff-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/handoff-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/handoff-dark.png">
  <img src="screenshots/gallery/handoff.png" alt="Handoffs: a checkout approved to pass from Ada Park to Ben Ortiz, with Hand over now">
</picture>

### Opening hours and closures

Pick-ups and returns outside the room's hours are refused with the reason; a return due on a closed day moves to the
next open day.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/hours-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/hours-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/hours-dark.png">
  <img src="screenshots/gallery/hours.png" alt="Opening hours: Monday to Friday 9 am to 5 pm, closed at the weekend, and a form to close the room on a day">
</picture>

### Reminders

Pick-up soon, due soon, overdue and thank-you emails, each sent once per booking, in your own words.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/reminders-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/reminders-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/reminders-dark.png">
  <img src="screenshots/gallery/reminders.png" alt="Reminders: the subject and the words of the Due back soon email, with the names it fills in">
</picture>

The list that goes with the overdue email:

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="assets/screenshots/50-still-out-phone-dark.png">
  <source media="(max-width: 600px)" srcset="assets/screenshots/50-still-out-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/50-still-out-dark.png">
  <img src="assets/screenshots/50-still-out.png" alt="A still-out list on paper: what has not come back, with codes, and when it was due">
</picture>

### Morning list

The day's pickups, returns and late gear, emailed to the counter each morning.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/morning-list-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/morning-list-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/morning-list-dark.png">
  <img src="screenshots/gallery/morning-list.png" alt="Morning list: what is overdue, going out and due back today, with a button to send it now">
</picture>

### Long loans

Who keeps gear for months or with no end date, when each was last heard of, and who hasn't answered.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/long-loans-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/long-loans-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/long-loans-dark.png">
  <img src="screenshots/gallery/long-loans.png" alt="Long loans: who has the gear, since when, when it was last heard of, and buttons to say it was seen or to ask now">
</picture>

### Shift notes

Short notes for the next person at the counter, on Home until they are read or done.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/shift-notes-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/shift-notes-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/shift-notes-dark.png">
  <img src="screenshots/gallery/shift-notes.png" alt="Shift notes: two notes that are up, who wrote each, until when, and who has read it">
</picture>

### Calendar

A week of pick-ups and returns, day by day, with whether each is out or reserved, and a private feed for your phone.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/calendar-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/calendar-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/calendar-dark.png">
  <img src="screenshots/gallery/calendar.png" alt="Calendar: today's pick-ups and a return, and the days after, each with the customer, the gear and its status">
</picture>

### Packages

A fixed set at one price a day, offered only while everything in it is free.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="assets/screenshots/20-package-phone-dark.png">
  <source media="(max-width: 600px)" srcset="assets/screenshots/20-package-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/20-package-dark.png">
  <img src="assets/screenshots/20-package.png" alt="A package: four kinds of gear, one price a day, on the shop">
</picture>

### Waitlist

Someone waiting for gear that isn't free is told once when it frees up; staff book it with one press.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/waitlist-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/waitlist-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/waitlist-dark.png">
  <img src="screenshots/gallery/waitlist.png" alt="Waitlist: Leo Grant waiting for 8 camcorders for two days, with Book it and Remove">
</picture>

### Borrowing limits

At most N bookings at once per person, and at most M of one model. It has no page of its own: these are its
settings.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/borrowing-limits-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/borrowing-limits-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/borrowing-limits-dark.png">
  <img src="screenshots/gallery/borrowing-limits.png" alt="Borrowing limits on Settings, Plugins: most bookings one person holds at once (3) and most of one model (0, no limit)">
</picture>

### AI booking helper

A typed request or an email becomes a draft booking that a person checks and books. These are its
settings: any OpenAI-style model address, on your own computer or a service's.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/assistant-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/assistant-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/assistant-dark.png">
  <img src="screenshots/gallery/assistant.png" alt="The AI booking helper's settings: the model's address, its name, a key, and the usual pickup and return times">
</picture>

## Agreements and documents

### Checkout agreement

The borrower signs for the gear before it goes out, staff sign off, and the signed record is a PDF with a
fingerprint.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/checkout-agreement-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/checkout-agreement-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/checkout-agreement-dark.png">
  <img src="screenshots/gallery/checkout-agreement.png" alt="Checkout agreement: the agreement as borrowers see it, its sections, and who has signed lately">
</picture>

The signed record:

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="assets/screenshots/53-signed-agreement-phone-dark.png">
  <source media="(max-width: 600px)" srcset="assets/screenshots/53-signed-agreement-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/53-signed-agreement-dark.png">
  <img src="assets/screenshots/53-signed-agreement.png" alt="A signed checkout agreement on paper: the gear in groups, the text, and the signature">
</picture>

### User agreement

Each borrower signs once a period, at the counter or on paper.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/user-agreement-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/user-agreement-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/user-agreement-dark.png">
  <img src="screenshots/gallery/user-agreement.png" alt="User agreement: who has signed this period, with Sign now beside each student, and the agreement's text">
</picture>

### Terms

Your rental and damage terms, written once and printed on the documents you choose; every change is a new version.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/terms-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/terms-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/terms-dark.png">
  <img src="screenshots/gallery/terms.png" alt="Terms: Rental terms, version 1, printed on invoices, and a form to write new terms">
</picture>

## People and spaces

### Class rosters

People come from the file the school’s system exports, with the class they are in. The template **(1)** shows the columns; **Check the roster (2)** shows who is new before anything is added.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="assets/screenshots/25-class-rosters-phone-dark.png">
  <source media="(max-width: 600px)" srcset="assets/screenshots/25-class-rosters-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/25-class-rosters-dark.png">
  <img src="assets/screenshots/25-class-rosters.png" alt="Class rosters: the template, a place for the file, and Check the roster">
</picture>

### Semesters

A term’s first and last day, the last day gear goes out and the day everything is back. A checkout that runs past it is refused.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="assets/screenshots/43-semesters-phone-dark.png">
  <source media="(max-width: 600px)" srcset="assets/screenshots/43-semesters-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/43-semesters-dark.png">
  <img src="assets/screenshots/43-semesters.png" alt="Semesters: the next term with its dates and the day everything is back, and a form to add another">
</picture>

### Training and certifications

Gear that needs a certification goes out only to someone who holds it.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/certifications-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/certifications-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/certifications-dark.png">
  <img src="screenshots/gallery/certifications.png" alt="Training and certifications: Camera basics, valid for 12 months, held by 1 person, needed by the mirrorless camera">
</picture>

### Holds, strikes and no-shows

Late returns and no-shows add strikes; enough of them place a hold, which refuses bookings and checkouts.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/holds-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/holds-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/holds-dark.png">
  <img src="screenshots/gallery/holds.png" alt="Holds and strikes: nobody on hold, one strike for Ben Ortiz, and forms to put someone on hold or add a strike">
</picture>

### Productions

A production approved by an administrator gets a number; optionally gear waits until one is linked.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/productions-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/productions-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/productions-dark.png">
  <img src="screenshots/gallery/productions.png" alt="Productions: a form to send a production for approval, the list of every production, and Build the form">
</picture>

### Group email

One message to everyone on a list, looked over before it goes.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/group-email-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/group-email-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/group-email-dark.png">
  <img src="screenshots/gallery/group-email.png" alt="Look it over: a message as one person will read it, how many people get it, and the button that sends it">
</picture>

### Room bookings

Rooms booked for a time, approved by an administrator, never two at once.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/rooms-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/rooms-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/rooms-dark.png">
  <img src="screenshots/gallery/rooms.png" alt="Room bookings: Studio A booked for Ben Ortiz tomorrow, 10 AM to 12 PM for an interview shoot, and a form to book a room">
</picture>

### Vehicles

Vans and trucks with the gear that lives in them: where each one is, and its next two weeks.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/vehicles-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/vehicles-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/vehicles-dark.png">
  <img src="screenshots/gallery/vehicles.png" alt="Vehicles: the Cube truck and the Sprinter, each with where it is now, its booked days and days off the road on a strip of two weeks, and a warning that an inspection runs out">
</picture>

### Crew on jobs

Who works on which booking: the places nobody is on yet, and a week of who is where.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/crew-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/crew-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/crew-dark.png">
  <img src="screenshots/gallery/crew.png" alt="The crew plan: a grip and a driver still to find at the left, and a week with staff and freelancers, the jobs each is on and one who is away">
</picture>

### Workflows

"When this happens, do that", drawn step by step, tried on a real record before it is switched on.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/workflows-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/workflows-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/workflows-dark.png">
  <img src="screenshots/gallery/workflows.png" alt="A workflow drawn from the top: gear is dropped off, then steps that repeat until somebody has scanned it in; beside it, what is still open before it can be published">
</picture>

### Mailboxes

Your own email, beside the bookings it is about. Nobody else sees it until you share a conversation. The letters here are made up.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/mailbox-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/mailbox-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/mailbox-dark.png">
  <img src="screenshots/gallery/mailbox.png" alt="The inbox: five conversations with who wrote, the subject, the first words and the time, folders at the left, and tabs for unread, starred and not answered">
</picture>

### Lab check in and out

A check-in screen per lab with its own rules, and who is in each lab now.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/lab-checkin-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/lab-checkin-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/lab-checkin-dark.png">
  <img src="screenshots/gallery/lab-checkin.png" alt="Labs: one person in a lab now, the Edit lab with Ada Park checked in, and a button to open its check-in screen">
</picture>

### Time tracking

Staff clock in and out; administrators see and fix the hours.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/time-tracking-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/time-tracking-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/time-tracking-dark.png">
  <img src="screenshots/gallery/time-tracking.png" alt="Time clock: clocked in now, a Clock out button, and the shifts of the last 14 days">
</picture>

### Staffing schedule

A repeating week of shifts, suggested from people's availability and busy times, published when accepted.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/staffing-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/staffing-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/staffing-dark.png">
  <img src="screenshots/gallery/staffing.png" alt="Staffing schedule: 40 hours needed, 20 covered, five suggested shifts for Sam Rivera not published yet">
</picture>

### Tasks

What there is to do, by when and whose it is, on its own or about a booking, an item or a customer. Some come back every week.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/tasks-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/tasks-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/tasks-dark.png">
  <img src="screenshots/gallery/tasks.png" alt="Tasks: five tasks with their day and who has each, the late one first, with a Done button">
</picture>

### Student workers

Worker details, weekly hours rounded to 15 minutes, and a time card PDF to sign.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/student-workers-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/student-workers-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/student-workers-dark.png">
  <img src="screenshots/gallery/student-workers.png" alt="Student workers: Sam Rivera with how many details are still to fill in, and a form to add someone on staff">
</picture>

## Reports and gear care

### Reports and dashboards

Reports on every part of the work, with any days beside the days before. Dashboards each person puts together, goals, alerts,
and reports emailed as a PDF or a CSV. [More about them](reports.md). *Insights* is a smaller plugin with no page of its own: it adds
counts to choose for Home, for a dashboard and for a report sent by email.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/dashboards-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/dashboards-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/dashboards-dark.png">
  <img src="screenshots/gallery/dashboards.png" alt="The Overview dashboard: three figures with what they were before, a chart of checkouts over time and the most borrowed gear">
</picture>

### Notifications

A bell with what happened that matters to you (an online booking, overdue gear, an incident, a payment), and email if
you want it.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/notify-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/notify-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/notify-dark.png">
  <img src="screenshots/gallery/notify.png" alt="Notifications: what you can be told about, each with a tick for the bell and one for email">
</picture>

### Counter screen

Picked up today, due back today and overdue, in type big enough to read across the room.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/counter-screen-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/counter-screen-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/counter-screen-dark.png">
  <img src="screenshots/gallery/counter-screen.png" alt="Counter screen: 4 picking up today, 1 due back, 0 overdue, and a button to open the full screen">
</picture>

### Inventory audits

Scan a model, kit, category or the whole room: found, missing and turned up, and a queue of labels to reprint.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/audits-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/audits-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/audits-dark.png">
  <img src="screenshots/gallery/audits.png" alt="Inventory audits: a form to start an audit, and an open audit of the Audio category">
</picture>

### Tags (NFC and RFID)

Hold a phone to one tag, or read a whole case at once with a reader. Nothing changes until you have seen the list.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="assets/screenshots/29-read-tags-phone-dark.png">
  <source media="(max-width: 600px)" srcset="assets/screenshots/29-read-tags-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/29-read-tags-dark.png">
  <img src="assets/screenshots/29-read-tags.png" alt="Read many tags: choose Check out, Check in, Audit or Just look, then hold the trigger and walk around the case">
</picture>

### Label stocks

Your own label sheets, and rolls for a label printer, by the numbers on the box: labels side by side, margins, gaps and the printer's dots per inch.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/label-stocks-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/label-stocks-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/label-stocks-dark.png">
  <img src="screenshots/gallery/label-stocks.png" alt="Label stocks: a roll with two labels side by side and a shipping label sheet, each with its test page, and the form to add a roll">
</picture>

### Incidents and repairs

Report damage or a loss; the gear is out of service until the repair ticket closes.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/incidents-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/incidents-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/incidents-dark.png">
  <img src="screenshots/gallery/incidents.png" alt="Incidents: one open, a damaged tripod reported, and a form to report damage or a problem">
</picture>

An incident's page keeps the photos of the damage, staff only, as a grid of thumbnails that open the full picture.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/incident-photos-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/incident-photos-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/incident-photos-dark.png">
  <img src="screenshots/gallery/incident-photos.png" alt="Incident #1: a damaged tripod, its status and what is wrong, and one photo of the tripod as it came back">
</picture>

### Keywords

Words of your own on any record: gear, customers, bookings, quotes. A keyword’s page lists everything that has it.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/keywords-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/keywords-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/keywords-dark.png">
  <img src="screenshots/gallery/keywords.png" alt="Keywords: three keywords with how many records have each, and a form to add one">
</picture>

### Maintenance flags

A flagged item can't go out. Service intervals list what is due, and a service log starts the count again.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/maintenance-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/maintenance-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/maintenance-dark.png">
  <img src="screenshots/gallery/maintenance.png" alt="Maintenance: an LED light panel flagged because it flickers at full power, with Clear flag, and a form to flag an item">
</picture>

## Business

### Pricing and invoices

Day rates, quotes, invoices from a booking, deposits, price lists, a damage waiver, credit notes and a cash drawer.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/pricing-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/pricing-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/pricing-dark.png">
  <img src="screenshots/gallery/pricing.png" alt="Invoices: $350.15 owed on open invoices, one invoice for Ada Park, and links to quotes, the cash drawer and price lists">
</picture>

An invoice on paper:

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="assets/screenshots/47-invoice-pdf-phone-dark.png">
  <source media="(max-width: 600px)" srcset="assets/screenshots/47-invoice-pdf-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/47-invoice-pdf-dark.png">
  <img src="assets/screenshots/47-invoice-pdf.png" alt="An invoice on paper: gear under Audio, Cameras and Lighting with its codes, a sum for each group, a damage waiver, tax and the total">
</picture>

### CRM

Companies and their contacts, a timeline of their bookings and invoices, and invoices billed to the company.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/crm-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/crm-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/crm-dark.png">
  <img src="screenshots/gallery/crm.png" alt="CRM: the company Harbor Light Films and its contact Ada Park, a producer">
</picture>

### Projects and jobs

Bookings grouped into a project as jobs (prep, shoot, wrap), with deliveries, services and results.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/projects-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/projects-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/projects-dark.png">
  <img src="screenshots/gallery/projects.png" alt="Projects: Harbor Lights feature, a feature film for Ada Park and Harbor Light Films, with two jobs">
</picture>

### Job profit

What each booking brings in, what it costs, the margin, and what isn't known yet.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/job-profit-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/job-profit-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/job-profit-dark.png">
  <img src="screenshots/gallery/job-profit.png" alt="Job profit: each booking with what comes in, what it costs, the margin, and what isn't known yet">
</picture>

### Time on bookings

How long staff worked on a booking, from prep to putting it back, and what that cost.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/booking-time-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/booking-time-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/booking-time-dark.png">
  <img src="screenshots/gallery/booking-time.png" alt="Staff time on a rental: how long it took, what that cost, a button that starts your timer, and who did what">
</picture>

### Suppliers and subrentals

Gear rented in from a supplier for set dates to cover a shortfall, purchase orders and consigned gear.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/supply-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/supply-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/supply-dark.png">
  <img src="screenshots/gallery/supply.png" alt="Subrentals: SR-1, one gimbal stabilizer from Bayside Camera Supply for rental #5, $60.00, on its way">
</picture>

### Insurance certificates

Certificates for people and companies; optionally no checkout without a valid one.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/insurance-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/insurance-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/insurance-dark.png">
  <img src="screenshots/gallery/insurance.png" alt="Insurance certificates: Harbor Light Films, Coastal Mutual, $250,000.00 of coverage, and a form to add one">
</picture>

### Storefront

A public rental website with dates, what is free, a cart and a deposit paid online. This is the staff page; the
README shows the shop.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/storefront-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/storefront-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/storefront-dark.png">
  <img src="screenshots/gallery/storefront.png" alt="Storefront: a notice about email, a link to the shop, online orders, and the gear on the shop with its descriptions">
</picture>

### Customer portal

Customers sign in with a link emailed to them to see their rentals, pay and book again.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/portal-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/portal-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/portal-dark.png">
  <img src="screenshots/gallery/portal.png" alt="Customer portal: how many customers have used it, and the sign-in page's address to copy">
</picture>

### Stripe payments

A Pay button on invoices, into your own Stripe account. Shown without a key: these are the settings to fill in.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/stripe-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/stripe-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/stripe-dark.png">
  <img src="screenshots/gallery/stripe.png" alt="Stripe payments on Settings, Plugins: needs its secret key, with the secret key and webhook signing secret fields">
</picture>

### PayPal payments

A Pay button on invoices, into your own PayPal account. Shown without a key: these are the settings to fill in.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/paypal-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/paypal-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/paypal-dark.png">
  <img src="screenshots/gallery/paypal.png" alt="PayPal payments on Settings, Plugins: needs its client ID, with the client ID, secret and a live payments tick">
</picture>

## Connections

### Webhooks

Bookings, checkouts, returns and catalog changes posted to other systems, signed and retried, with a log.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/webhooks-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/webhooks-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/webhooks-dark.png">
  <img src="screenshots/gallery/webhooks.png" alt="Webhooks: one endpoint posting booking.created, gear.out, gear.in and invoice.paid, and the recent deliveries">
</picture>

### Slack alerts

A short Slack message when a booking is made, gear goes out or comes back, or is overdue. Shown without a Slack
address.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/slack-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/slack-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/slack-dark.png">
  <img src="screenshots/gallery/slack.png" alt="Slack alerts: a notice to add the Slack webhook address, what posts, and a Send a test message button">
</picture>

### Microsoft Teams alerts

The same alerts as a card in a Teams channel, with a button that opens the booking. Shown without a Teams address.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/teams-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/teams-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/teams-dark.png">
  <img src="screenshots/gallery/teams.png" alt="Microsoft Teams alerts: a notice to add the channel's webhook address, what posts, and a Send a test message button">
</picture>

### API

A JSON API with scoped keys for other programs.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/api-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/api-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/api-dark.png">
  <img src="screenshots/gallery/api.png" alt="API keys: what the API does, no keys yet, and a form to make a key with its scopes">
</picture>

### Postmark email

Send the program's email through Postmark with your own key. Shown without a key.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/postmark-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/postmark-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/postmark-dark.png">
  <img src="screenshots/gallery/postmark.png" alt="Postmark email on Settings, Plugins: needs its server API token, with the token and message stream fields">
</picture>

### EmailIt email

Send the program's email through EmailIt with your own key. Shown without a key.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/emailit-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/emailit-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/emailit-dark.png">
  <img src="screenshots/gallery/emailit.png" alt="EmailIt email on Settings, Plugins: needs its API key, with the API key field">
</picture>

### Google Workspace sign-in

Staff sign in with their Google work account. These are its settings.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/google-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/google-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/google-dark.png">
  <img src="screenshots/gallery/google.png" alt="Google sign-in's settings: the client ID and secret, the domain, and whether a mailbox may be connected">
</picture>

### Microsoft Entra sign-in

Staff sign in with their Microsoft work account. These are its settings.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/microsoft-phone-dark.png">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/microsoft-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/microsoft-dark.png">
  <img src="screenshots/gallery/microsoft.png" alt="Microsoft sign-in's settings: the tenant ID, the client ID and secret, and whether a mailbox may be connected">
</picture>
