# Settings

For administrators.

Not sure where something is? Type a word in **Find a setting** at the top of the page, like *logo* or *late*. It looks through these
pages and every plugin you have installed.

- [Words and name](#words-and-name)
- [Colors](#colors)
- [Rules](#rules)
- [Email](#email)
- [Documents](#documents)
- [People and roles](#people-and-roles)
- [Plugins](#plugins)
- [Is it all working?](#is-it-all-working)
- [What is kept](#what-is-kept)
- [Backups](#backups)

## Words and name

**General** has your name, logo and time zone. It also has your **words**: what you call the people who take gear, a booking, the
place, the gear. Change "Rental" to "Loan" and it changes on every page.

## Colors

Pick one main color. The others are worked out from it and kept readable in light and dark, which you see beside it.

## Rules

Limits on every booking: how long, how far ahead, how much. Tick one on, give the usual number, and add an exception for
a group of people, a category or a model. Blank means no limit.

**Time between bookings** keeps gear free for a while after each return, to check it and charge it.

When two exceptions fit, the stricter one counts. [How a value is chosen](https://opencinecheck.com/docs/settings/rules).

**Who may borrow what** lends a category or a model only to the groups you choose. Everyone may borrow what isn't on the list.

## Email

Reminders, receipts and customer sign-in need it. Choose how it is sent, fill it in, **Save**, then **Send a test**.

| You have | Do this first |
|---|---|
| Email with your own address, from any provider | Nothing. Choose **SMTP** and type what your provider's help says for "outgoing mail" |
| A Gmail or Outlook mailbox | Install [Google Workspace or Microsoft Entra sign-in](connections.md#sign-in-with-google-or-microsoft), fill in its settings, tick **Email features** there and connect the mailbox |
| An account with Postmark or EmailIt | Install that plugin under **Settings → Plugins** and give it its key |

A new install shows only **SMTP** and **Don't send email**. The others are in the list once you did what the table says.

Each email has your logo and main color, and a button where it has a link. The logo shows once your program has its own https address
(`ORIGIN`); until then, your name stands there. **The first emails often land in junk mail.** Say so to people, and ask them to mark one as not junk.

- **Automatic emails** lists every email the program sends by itself: reminders, confirmations, receipts. Turn each on or off, and change
  what it says.
- **Recent email** says what became of each. One that can't be sent is **Waiting** and is tried again by itself for up to three days.
  **May have gone** means the connection broke at the last moment: ask the person before you press **Send again**.
  **Came back** means the address doesn't take email. The person's page says so too, until an email to them stays.
  Postmark and EmailIt report this once you connect it, in their plugin's settings. With a mail server of your own, the
  notice comes to your From address instead.

Want another tool, like a workflow builder, to do the sending? Turn the email off here and connect that tool with
[Webhooks](connections.md#webhooks). The program still tells it when each moment comes.

## Documents

Your letterhead for every PDF, with a sample to look at.

**How gear is listed** is for every list and paper: [lists to print](counter.md#lists-to-print), invoices, quotes, agreements.

- **Group by** category, by location, or by a field of your own. For groups like *Camera department* and *Grip department*, add
  a field called Department under **Settings → Custom fields**, fill it in on your models, and choose it here. The page says how many items
  have nothing in it yet: press the number for a list of just those, and fill them in. Inside a group it is always A to Z.
- **Group invoices, quotes and contracts too** gives each group its own sum. Untick it and an invoice is one plain list.
- **Show what each piece is worth** puts values on checkout and still-out lists.

What you have already sent or had signed stays as it was.

**Settings → Locations** has the order you walk your shelves in. A pull list says where things are, so put them in that order.

## People and roles

**People** adds the staff and gives each a role. **Roles** says what each role may do, has ready-made ones to start from, and decides who needs
a second step to sign in. [Your team](team.md) has the steps.

## Plugins

Everything beyond the basics is a plugin. Turn one on with **Install**. Uninstalling hides it and keeps its records, so you can
bring it back.

**Start from a set** installs what a school or a rental house usually wants. [All 63, and what each does](plugins.md).

## Is it all working?

**System status** checks backups, email, the background jobs, the server's key and the database, and says what to do about any that
isn't right.

The card on **Settings** counts what needs a look, and the serious ones show on Home. To get an email when something stops, turn on
**Something stopped working** under **Email → Automatic emails**.

## What is kept

Everything stays until you say otherwise. **Settings → What is kept** can clear old emails, old activity, and the details of people who
stopped coming.

1. Choose how long each stays.
2. **See what would go** names the people, and who stays for now and why.
3. Tick the box and save. Nothing goes for a week, so you can still change your mind.

Bookings, signed papers and invoices always stay ([What is kept, in full](https://opencinecheck.com/docs/hosting/privacy#how-long-it-is-kept)).

## Backups

**Backup → Download a backup** gives one file with everything in it. Do it once a week, and before an update. Keep it on another
computer: a copy on the same one is lost with it.

**Make a copy every night** does it for you: pick the hour and how many to keep. The page says when the copies are on the same disk as
the program, and Home says when one didn't work. On Postgres, whoever runs the server does this outside the program.

It holds names, emails and signatures, so store it as carefully as the program itself.
[Automatic backups and restoring one](https://opencinecheck.com/docs/hosting/backups).

---

Next: [Connecting other programs](connections.md). [All guides](https://opencinecheck.com/docs).
