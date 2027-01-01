# Looking after gear

- [Damage](#damage)
- [Lost gear, and who pays](#lost-gear-and-who-pays)
- [Not safe to use](#not-safe-to-use)
- [Regular service](#regular-service)
- [Taking stock](#taking-stock)
- [Tags](#tags)

## Damage

*Incidents and repairs* follows a broken thing from the counter to the bench and back.

1. When it comes back broken, press **Came back damaged?** in the green box. Or open **Incidents** and use **Report damage or a
   problem**.
2. Say what's wrong and add photos. **Which part** offers what was written before. Write a part the same way each time, and
   **Reports**, then **Damage and losses**, counts which part breaks most.
3. The piece is out of service at once. Any booking it leaves short is named.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="../assets/screenshots/27-incident-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="../assets/screenshots/27-incident-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="../assets/screenshots/27-incident-dark.webp">
  <img src="../assets/screenshots/27-incident.webp" alt="An incident: a tripod with a cracked leg lock, its status, and a photo of it">
</picture>

On the incident: change its status **(1)**, see the photos **(2)**, or open a repair ticket **(3)** with who repairs it and what it costs. With *Pricing*, a cost can go on the person's invoice.

**Resolved** puts it back on the shelf. **Written off** retires it.

- **Who follows it up** gives the incident to somebody. They hear of it under their bell, and **Incidents** shows them what is theirs.
- **The ticket on paper (PDF)**, inside the open ticket, is a page to go with the gear. Your costs aren't on it.
- On a repair ticket, **Make a quote** charges for it before the work, and **Make a purchase order** asks the supplier.

## Lost gear, and who pays

An incident with **Lost or missing** marks the gear lost. If somebody pays for it, or for damage, write it down there under **What
is owed (1)**: who, how much and by when. The amount starts with the repair's cost, or with what the gear is worth when that is on
its record.

- **A payment**, whole or in part, is typed on the same page. Each has a receipt as a PDF. The last one settles it.
- **They bought a new one, or you let it go:** an administrator picks that under **Settle it another way** and says why.
- **It turns up after all:** set the incident to **It turned up**. If somebody owes or paid for it, the page asks you to decide about
  the money, and **Give money back** writes that down.

**Incidents**, then **What is owed**, lists everybody who still owes for gear, the late ones first. It also lists gear marked lost that
nobody has written anything about.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="../assets/screenshots/54-owed-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="../assets/screenshots/54-owed-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="../assets/screenshots/54-owed-dark.webp">
  <img src="../assets/screenshots/54-owed.webp" alt="What is owed for a lost microphone: who pays, a part that is paid with its receipt, and what is left">
</picture>

It works without *Pricing*. When an invoice already charges for it, nothing is written down here too: nobody is asked twice.

Three emails can go with it: that gear has to be paid for, that the day is near or has passed, and the receipt. They are off until you
turn them on under **Settings → Email → Automatic emails**. A late payment can also stop that person from booking: that is a setting of
the plugin, off to begin with.

## Not safe to use

*Maintenance flags* is quicker: scan a piece, say what's wrong, press **Flag it**. It can't go out until someone presses **Clear
flag**.

## Regular service

The same plugin has **Service due**. Set an interval on a model, "every 20 checkouts" or "every 180 days", and pieces past it are
listed. Logging a service starts the count again. A kit model can have an interval too: then the kit's own trips count.

Home says how many are due, and a scan of one says so under the answer, so it can go to the bench when it comes back. It
doesn't stop a checkout.

A piece in maintenance keeps its whole kit on the shelf. The kit's page and the piece's say so, with the bookings that count on it.

## Taking stock

*Inventory audits* tells you what is really on the shelf.

1. **Audits**, choose everything, one place, a category or one model, and press **Start scanning**.
2. Walk along the shelf and scan **(1)**. The counts at the top move as you go. Gear that is out with somebody is listed apart: it isn't
   missing.
3. For labels that fell off, tick them under **Put labels on the print list (2)** and print them together
   from **Labels**.
4. **Close the audit.** What nobody scanned is listed, and the list stays as it was that day.
5. **Look again** starts a second round with just those. What isn't found twice can be marked lost, all together.

**As a spreadsheet (CSV)** saves any audit.

**Counted regularly** reminds you: choose what, how often and the first day. When it comes round, it is on Home and at the top of
**Audits** until you start it.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="../assets/screenshots/28-audit-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="../assets/screenshots/28-audit-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="../assets/screenshots/28-audit-dark.webp">
  <img src="../assets/screenshots/28-audit.webp" alt="An audit under way: 2 of 28 found, 26 not scanned yet">
</picture>

You can stop and come back later, and two people can scan at once.

## Tags

With *Tags (NFC and RFID)* a tag does what a label does.

- **NFC:** a sticker you hold a phone to. Android phones read them right on the page. On any phone, it opens the gear's page.
- **RFID:** a reader that hears a whole case at once, without opening it.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="../assets/screenshots/29-read-tags-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="../assets/screenshots/29-read-tags-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="../assets/screenshots/29-read-tags-dark.webp">
  <img src="../assets/screenshots/29-read-tags.webp" alt="Read many tags: choose Check out, Check in, Audit or Just look, then hold the trigger and walk around the case">
</picture>

Reading many never changes anything by itself. You see what was read against the booking, with what's missing by name, and then
press the button. [How to put them on, and which readers work](../tags.md).

---

Next: [A rental business](rental.md). [All guides](../USAGE.md#all-guides).
