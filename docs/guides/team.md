# Your team

- [Accounts](#accounts)
- [Signing in](#signing-in)
- [Tasks](#tasks)
- [Somebody leaves](#somebody-leaves)
- [Roles](#roles)
- [Shifts and time off](#shifts)
- [Hours](#hours)

## Accounts

**Settings → People → Add someone**: a name, an email, and a role. Leave the password empty and they get a link to choose their own.
The link works once, for three days. It goes by email. No email set up yet? The page shows you the link, once: **Copy** it and hand it
over. Give everyone an account of their own. The history then says who did what.

- **Forgot a password?** An administrator gives them a link to choose a new one there. Nobody else left? [Locked out](../DEPLOYMENT.md#locked-out).
- **Where are you signed in?** **Your account** lists each browser and app, and when it was last used. Sign out one, or all but this one.
- **A phone or laptop is gone?** [A lost phone](#a-lost-phone).
- **Light or dark?** **Your account → Theme**. It is for the device you are on, and follows the device's own choice until you change it.
- **On a phone's home screen:** open the program in the phone's browser and choose **Add to Home Screen**. The icon is your logo when it is square.
  It still needs a connection.
- **Someone left?** [Remove them](#somebody-leaves), and give what they held to somebody else.
- **Sign in with work accounts:** [Google or Microsoft](connections.md#sign-in-with-google-or-microsoft).

## Signing in

With an email and a password, with a **passkey** (a fingerprint, a face or the device's PIN), or with
[Google or Microsoft](connections.md#sign-in-with-google-or-microsoft).

### Ask for a second step

A second step stops somebody who has learned a password. Nobody has to use one until you say so:

1. **Settings → Roles → Second step at sign-in**: tick the roles that need one. Every role has its own tick, yours too.
2. Press **Save**. People in those roles set one up the next time they sign in, which can be a week from now. Tick **Sign out those who have
   none yet** to make that today.

They choose one of two, and it takes a minute:

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="../assets/screenshots/61-second-step-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="../assets/screenshots/61-second-step-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="../assets/screenshots/61-second-step-dark.webp">
  <img src="../assets/screenshots/61-second-step.webp" alt="Set up a second step: a button that makes a passkey, or a square to scan with an authenticator app and a box for its code">
</picture>

- **A passkey.** It is enough alone, so they don't type a password any more. Your program needs its own `https` address for it.
- **An authenticator app** on their phone, which shows six new digits every half minute. It works everywhere.

Then they get ten **backup codes**, shown once. Each signs them in once on a day without the phone, so print them.

- **You can have one without being told to.** Press your name at the foot of the menu, then **Second step at sign-in**.
- **A new phone:** **Your account → Move the app to a new phone**, while you still have the old one or a backup code.
- **Few backup codes left, or lost the paper?** **Your account → Make new backup codes**. The old ones stop working.
- **No codes by email or text.** Whoever reads somebody's email could then sign in as them.
- **Google or Microsoft already asks?** Tick **Signing in with Google or Microsoft is enough by itself**.

### A lost phone

1. **Stop whoever has it.** An administrator opens the person under **Settings → People** and presses **Sign … out everywhere**. Is it your
   own? **Your account** has a button for that too.
2. **Sign in** on another phone or computer with a backup code. Then choose **Move the app to a new phone** on **Your account**.
3. **No codes either?** An administrator takes the second step away on the same page under **Settings → People**. You set up a new one.

Is the only administrator locked out? Whoever runs the server [has one command for it](../DEPLOYMENT.md#locked-out).

## Tasks

*Tasks* keeps what has to be done, so it isn't on a sticky note.

- **Add a task** from the page of what it is about: a booking, a customer, a broken light. It is linked both ways.
- Give it a day and a person. It is on their Home, and under the bell on its day.
- **Every week**, every month: the next one is made when you finish this one.

## Somebody leaves

Shifts, classes and deliveries don't leave with a person. They stay in their name, and nobody does them.

1. **Settings → People**, open the person, then **Remove**.
2. The page lists what they still hold **(1)**. Untick what should stay as it is.
3. Choose who gets it **(2)**, tick **Yes, remove**, and press **Remove**.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="../assets/screenshots/59-leaving-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="../assets/screenshots/59-leaving-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="../assets/screenshots/59-leaving-dark.webp">
  <img src="../assets/screenshots/59-leaving.webp" alt="Remove Jo Reed: two shifts and a class to give to somebody else, a calendar link that can be turned off, and who gets it">
</picture>

- They are signed out everywhere at once. What they did keeps their name.
- A shift or delivery that overlaps something the other person has isn't given. The page says which ones have nobody.
- **Links and keys they made keep working.** Whoever has the address of a calendar link can read it. Tick it to turn it off.
- Not sure who takes over? Remove them now. **People who left**, at the end of the list, brings the same page back.

## Roles

**Administrator** can do everything. **Staff** can do everything at the counter, but not change settings. **Settings → Roles** makes
your own, like "Counter only": tick what it may do.

**You don't have to start from nothing.** *Ready-made roles*, on the same page and at setup, has these to tick:

| For | Roles |
|---|---|
| A rental house | Manager, Warehouse Manager, Business Rep, Counter, Prep Tech, Maintenance Tech, QA Tech, Driver, Purchasing, Accounting, Marketing, Human Resources, View only |
| A school | Manager, Teacher, Lab Tech, Student Worker, View only. Where staff are called teachers already, *Teacher* isn't offered |
| Anything else | Manager, Counter, View only. The rest are under **Roles for other kinds of places** |

**Three of them see money.** *Manager* and *Accounting* see margins and what each person is paid, once those plugins are on. *Human
Resources* sees pay. Untick **See and set what staff cost** or **See what bookings earn** on the role if you don't want that.

Each is yours to change, rename or remove, and nobody has one until you give it to them under **Settings → People**. They already know
about plugins you haven't installed: *Accounting* gets the invoices on the day you turn on *Pricing and invoices*.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="../assets/screenshots/33-roles-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="../assets/screenshots/33-roles-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="../assets/screenshots/33-roles-dark.webp">
  <img src="../assets/screenshots/33-roles.webp" alt="Roles: Accounting and Counter made from the ready ones, and who needs a second step at sign-in, with Accounting ticked">
</picture>

Each plugin adds its own ticks. A page someone may not open isn't in their menu. [Every permission](../roles.md).

## Shifts

*Staffing schedule* fits people to busy hours.

1. Each person ticks when they can work, under **Your availability**.
2. **How busy it gets** shows charts from your own checkouts. Set how many people each hour needs.
3. **Suggest shifts**, change what you like, and **Publish the week**. Until then nobody sees it.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="../assets/screenshots/31-staffing-schedule-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="../assets/screenshots/31-staffing-schedule-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="../assets/screenshots/31-staffing-schedule-dark.webp">
  <img src="../assets/screenshots/31-staffing-schedule.webp" alt="The staffing schedule: hours needed and covered, five shifts not published yet, and the week">
</picture>

Can't come? An administrator opens the shift and gives it to somebody else.

### Time off

1. **Resources → Your team → Time off**: choose the days and what it is for.
2. An administrator says yes or no, with a word if they like.
3. A yes takes that person off their shifts on those days, and says which ones nobody covers now.

How many vacation days there are in a year is a setting of the plugin. The page says how many each person has left.

## Hours

*Time tracking* is a clock-in button. Administrators fix mistakes and download the hours. *Student workers* adds weekly time cards as
a PDF, rounded to the quarter hour: one person's, or everybody's in one file to print.

### One clock everybody shares

Nobody has to sign in to the app on the counter computer to clock in.

1. Each person opens **Time clock → The shared clock** and chooses a PIN. They get a number.
2. On the counter's own screen, sign in, open **Time clock → Open the shared clock** and press **Lock this screen as a kiosk**. Or
   add **Clock in or out** to a [kiosk](counter.md#kiosks).
3. They type their number and PIN. The same button clocks in, and later out.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="../assets/screenshots/58-shared-clock-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="../assets/screenshots/58-shared-clock-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="../assets/screenshots/58-shared-clock-dark.webp">
  <img src="../assets/screenshots/58-shared-clock.webp" alt="The shared clock after a press: the time, the person's name in large letters, and that they clocked out after 3 hours and 15 minutes">
</picture>

- Their name shows large **(1)**, so a wrong number is noticed at once. After a few seconds the screen is empty for the next person.
- Two presses within a minute count as one. Five wrong PINs shut that number for five minutes.
- Somebody forgot their PIN: **Time clock → Everyone's hours → The shared clock** clears it, or sets a new one.

### Somebody forgot to clock out

After 16 hours the shift ends by itself (**Settings → Plugins → Time tracking**; 0 leaves it open). Nobody knows when they left, so it
counts **nothing** until you say. Home tells an administrator, and **Everyone's hours** lists it under **Nobody clocked out**.

### Ready for the pay run

On **Hours**, choose the days and press **Approve everybody's hours**, or **Approve** beside one person. A shift nobody clocked out of
waits until somebody fixes it. Change an approved shift, and it has to be approved again. Your own hours need another administrator.

---

Next: [Reports and alerts](reports.md). [All guides](../USAGE.md#all-guides).
