# The home page

Your main address (`https://gear.example.org/`) opens a page for visitors: students at a school, customers of a rental
house. Everything staff use is under `/admin`.

## What is on it

From the top, each part only when there is something to show:

1. **Menu**: your name or logo, links your plugins add (Packages, Gear, About, Locations), and Sign in and Cart at the
   end. Customers sign in by an emailed link, so Sign in shows only when
   the program can send email. Staff sign-in is at the foot of the page. About is in the menu when it says more than the home page does.
2. **Notice**: one line for now, like "Closed for winter break until January 6".
3. **Headline**, a line or two under it, and your photo. Without a photo, a picture of your gear fills
   its place: what you lend most, or with the Storefront what rents for most, passing over the pictures right under it (one at least 800 pixels wide and wider than tall), or your opening hours when there is none. Under it: whether you are
   open now, and with no shop, buttons to see the gear and to ask for it (**Find us** at the foot of the page, where
   your email is, or a call when you give only a phone).
4. **When do you need it?** A pick-up and a return date, with the Storefront. It opens the gear list with what is free.
   With Opening hours installed, a day you are closed is refused right there, with the next day to use.
5. **Packages** and **kinds of gear**, with the Storefront. The full list, with a search, is at `/gear`.
6. **How it works**, in three steps.
7. **Find us**: address, phone, email and opening hours.

Staff have a **Home page** link at the foot of their menu; the strip on top of the page leads back.

It works without JavaScript, on a phone, in light and dark. Search engines may list it.

## Change it

**Settings → Home page** (administrators; anyone who can open Settings can look):

- Write a headline, the words under it, and a notice. A box left empty shows the usual words, given beside it.
- Add a photo: wide rather than tall, JPEG, PNG or WebP (a large one is made smaller for you), and say what it shows for people who can't see it.
  Where and when it was taken, which a phone writes into the file, is taken out before anyone sees it.
- Screens differ in shape, so part of a photo is always out of sight. **Where the photo is cut, keep** says which part
  stays: the top, the middle or the bottom.
- Give an address, phone and email. What is empty isn't shown. With no address, the Storefront's locations are.
- Write your own three steps, or hide them.
- **Show the kinds of gear you have**: category names with a picture of each, for a program with no shop. Off until you
  turn it on. It never says how many you have or where they are kept.
- **Let visitors look through all of it**: a page at `/gear` with a search, for a program with no shop. Names, kinds and
  pictures, never how many you have, where they are or who has them. It lists what you have at least one of; retired and
  lost gear isn't on it. The kinds on the home page open it. Off until you turn it on. With the Storefront on, `/gear` is
  the shop's instead. With your email or phone on the home page, each thing has **Ask for this**: an email with its
  name as the subject, or a call.
- **Show the home page**: off, the main address opens the staff sign-in.

**See it before saving** opens the page as it would be. Only people who can change settings see it; visitors keep the
page from before. From there, save it for everyone or go back and keep editing. What you typed stays until you save it
or throw it away.

The first time, **Home** has a card for people who can change settings: see the page, change it, or keep it as it is. It
goes once you choose.

In the shop, something added from the list says so on the list, with the way to the cart; the dates and the search stay.
More than is free is said beside the box, with nothing lost. Gear with no price yet says to ask for it and can't be put in the cart: checkout has no price to charge.

## Addresses

| Address | What opens | Needs |
|---|---|---|
| `/` | The home page | |
| `/gear`, `/gear/…` | Gear to rent, and one thing's page | Storefront |
| `/gear` | Your gear by name and picture, to look through | No Storefront, and **Let visitors look through all of it** on |
| `/packages`, `/packages/…` | Packages | Storefront and Packages |
| `/cart` | The cart and checkout | Storefront |
| `/about`, `/locations` | About you, and where you are | Storefront, once filled in (`/about` opens the home page until then) |
| `/account` | A customer's rentals, invoices and details | Customer portal |
| `/admin` | Everything staff use | A staff account |

Addresses from before version 0.26 still work: a staff bookmark (`/bookings/12`) goes on to `/admin/bookings/12`, and a
shop link (`/pub/storefront/shop`) to `/gear`. Printed labels, links already emailed, the API, webhooks and the
addresses registered with Google, Microsoft, Stripe and PayPal are unchanged. A cart or a customer sign-in from before
the update is asked for again once.

A public address that isn't there says so with your menu still on top, and the way to the home page and the gear.

Plugins add their own parts through a documented hook: see [the program's front](plugins.md#the-programs-front-home-page-menu-short-addresses).
