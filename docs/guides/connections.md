# Connecting other programs

Nothing here needs code, except where it says so.

- [Sign in with Google or Microsoft](#sign-in-with-google-or-microsoft)
- [Your own email](#your-own-email)
- [API keys](#api-keys)
- [Phones and apps](#phones-and-apps)
- [Webhooks](#webhooks)
- [AI assistants](#ai-assistants)
- [Drafts from an email](#drafts-from-an-email)

## Sign in with Google or Microsoft

Install *Google Workspace sign-in* or *Microsoft Entra sign-in*. Its page lists what to create on their side and the address to paste there.
Staff still need an account here first, with the same email. Passwords keep working, so you can't be locked out by it.

## Your own email

Install *Mailboxes*, then open **Communication → Mailboxes**. Each person connects their own.

1. Press **Connect Gmail** or **Connect Outlook**, if an administrator has set that up. You sign in there, and no password comes here.
2. For iCloud, Yahoo or your own mail service, use **With an address and a password**. Most want an *app password*: one you make in your
   account there, only for this.
3. It is tried first, reading and sending, and kept only when both work.

**Only you see your mail.** An administrator can't open it, and the activity record never says who wrote or what about.

- **Read and answer** it here. Archive, star, move, delete and mark as spam do the same at your mail service.
- **Labels** can work by themselves: everything from one address, or with a word in the subject.
- **Templates** are texts you send often. Keep one for yourself, or let everybody use it.
- **Share a conversation** on the booking, the company or the deal it is about, and your team reads it there. What comes in later on that
  conversation comes along. Stop sharing takes it back.
- With *CRM*, an email becomes a contact or a deal in one press.
- **Send invoices and quotes from your own address:** tick **Send invoices, quotes and other papers from this address too** in your
  mailbox's settings. The answer then comes to you.

Pictures in an email aren't loaded, and it is shown as words. Senders use pictures to see who opened what.

**For administrators:** the sign-in buttons need *Google Workspace sign-in* or *Microsoft Entra sign-in*, with **Let people connect their
own Gmail** or **Outlook** ticked in its settings. A mail server on your own network has to be named in the settings of Mailboxes first.

## API keys

A key lets another program in: a report, a website, a script. Install *API*, open it, and make one.

1. Name it after the program that will use it.
2. Tick only what it needs. Most only read.
3. Copy the key now. It is shown once.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="../assets/screenshots/38-api-keys-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="../assets/screenshots/38-api-keys-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="../assets/screenshots/38-api-keys-dark.webp">
  <img src="../assets/screenshots/38-api-keys.webp" alt="Make a key: a name, and a tick for each thing it may do">
</picture>

Give each program its own, so you can turn one off without breaking the rest. Never put a key in a web page, where anyone can read
it. For whoever writes the program: [the API](../api.md).

## Phones and apps

With **Phones and apps** on in the API's settings, someone can connect an app to their own account: they press **Make a code** and scan it
with the app. The app may do what they may. It's listed there, and can be signed out.

There's no phone app in the store. This is for one that you, or someone else, builds. The website itself works on any phone.

## Webhooks

A webhook tells another system the moment something happens: a booking is made, gear goes out, gear is overdue. Every
[automatic email](settings.md#email) has an event too, even when its email is off, so another tool can send its own instead.

1. Install *Webhooks* and **Add an endpoint**: the other system's address, and which events.
2. Copy the secret. They use it to check that a message came from you.
3. **Send a test**, then look under **Recent deliveries**.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="../assets/screenshots/39-webhooks-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="../assets/screenshots/39-webhooks-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="../assets/screenshots/39-webhooks-dark.webp">
  <img src="../assets/screenshots/39-webhooks.webp" alt="Webhooks: one address with buttons to test, pause and make a new secret, and the recent deliveries">
</picture>

A failed one is tried five more times, over about nine hours. The other address has to start with `https://`, unless it is on the same
computer.

## AI assistants

An assistant that speaks MCP, like Claude, can look things up and make bookings with an API key. It can do what the key allows and
nothing else. [How to connect one](../mcp.md). Start with a key that only reads.

## Drafts from an email

*AI booking helper* turns "two cameras and a sound kit, Friday to Monday" into a draft. Someone checks it and books it. You give it a
language model to use: one of your own, or a service. With a service, the words of the request are sent there.

---

[All guides](../USAGE.md#all-guides).
