# Pictures of gear

A model and a kit model each keep up to 8 pictures. The main one shows wherever the gear is listed: Models, Items, Kits,
bookings, the shop and the kiosk. The samples come with drawn pictures.

Open a model, then its **Pictures** section.

## Add one (everyone)

1. Press **Find on Google Images**. A new tab searches for the model's name.
2. Copy a picture there (right-click, **Copy image**; on a phone, hold your finger on it).
3. Come back and press **Paste a picture**, or Ctrl+V. It is shown first.
4. Say what it shows, for people who can't see it, and press **Add the picture**.

You can also drop a picture on the section, or choose a file. A large one is made smaller in your browser before it is sent. A kept
picture is a JPEG, PNG or WebP of at most 3 MB.

**Photos from an iPhone** work as they are when you add them on the iPhone: it hands over a JPEG by itself. A HEIC file copied to a computer
only works in a browser that can read it (Safari does). In any other one the page says so: save the photo as a JPEG first.

The other places that take a photo do the same: damage photos, certificates, the shop's pictures and the home page. Where
a photo was taken and which phone took it is removed before a picture is kept.

**Where it came from** is a web address, kept beside the picture as a link. Pasting fills it in when the browser says it.

Without JavaScript, save the picture and choose the file.

## Many at once, from links in a spreadsheet

Your list may already have a link to each picture, from an old program or a shop. Keep that column.

1. An administrator opens **Spreadsheets** and chooses **Models**, **Kit models** or **Items**. The column is **Picture link**; *Image URL*,
   *Photo* and the like are read as it too.
2. Check the file. It names each site the pictures are on. Press **Allow** for the ones you trust, right there.
3. Apply. The rows come in at once and the pictures follow in the background, a few at a time.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/core-picture-check-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/core-picture-check-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/core-picture-check-dark.webp">
  <img src="screenshots/gallery/core-picture-check.webp" alt="The check of a models spreadsheet: a site that isn’t allowed yet, how many pictures wait for it, and a button to allow it">
</picture>

| In the cell | What happens |
|---|---|
| One link | That picture |
| Several, with a space or comma between | All of them, up to the 8 a model can have |
| A link it has already | Nothing: it isn’t fetched twice |
| A link on a site that isn’t allowed | It waits, and goes once the site is |
| Something that isn’t a web address | The row comes in without it, and the check says which row |

Use the picture’s own address. A link to a shop’s page about the thing doesn’t work, and neither does a sharing page. On the Items sheet the link is
for the row’s model, and only when that model has no picture yet.

**Undo the import** and the pictures it brought go too. An export has the links, so the pictures come along to another Open CineCheck.

### Which sites are allowed

**Settings → Pictures from links** has the list. It starts empty, so nothing is fetched until an administrator adds a site. There is nothing to put
in a settings file and nothing to restart. `example.com` covers every address under it, like `images.example.com`.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="screenshots/gallery/core-pictures-phone-dark.webp">
  <source media="(max-width: 600px)" srcset="screenshots/gallery/core-pictures-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/gallery/core-pictures-dark.webp">
  <img src="screenshots/gallery/core-pictures.webp" alt="Pictures from links: one picture that waits for its site to be allowed, with Allow and Forget them, and the list of allowed sites">
</picture>

The same page has what waits for a site and what couldn’t be fetched, with why. A site that doesn’t answer is asked again after 10
minutes and after an hour; then it is listed there, with **Try again**. Taking a site off the list leaves the pictures you have.

## Search without leaving the page (the Picture search plugin)

Install **Picture search** on Settings → Plugins and choose where it looks:

| | Brave | SearXNG |
|---|---|---|
| What it is | Brave's search, with an API key of your own | A free search engine you run yourself |
| Cost | $5 for 1,000 searches, with $5 of searches free each month (December 2026; check Brave's page) | Free |
| You need | A key from api-dashboard.search.brave.com. Brave asks for a card | A server to run it on |

Then open **Picture search** in the menu and press **Test it**. It says what is wrong in words: a key Brave didn't accept, a
SearXNG that doesn't answer programs yet.

Each model's and kit model's page then has **Find a picture on the web**. Type the words, press Search, and press **Use this** under
the one you want. The page it is on is kept with it. If its site won't hand it over, open its page, copy it and paste it.

### Setting up Brave

1. Sign up at api-dashboard.search.brave.com and choose the Search plan.
2. Make an API key.
3. Paste it into the plugin's settings. It is kept encrypted and never sent to a browser.

**Most searches in a month** stops the search at that number until next month, however many people search at once. A test counts as
one. 0 means no limit.

### Setting up SearXNG

1. In its `settings.yml`, let programs ask it. This is off by default, and so on most public SearXNG sites too:

   ```yaml
   search:
     formats:
       - html
       - json
   ```

2. If its limiter is on, let this server through: `pass_ip` in its `limiter.toml`.
3. Type its address into the plugin's settings. `http://searxng:8080` is fine on your own network. A user name and password are
   sent only over https or on your own network.

## Whose picture is it

A store's or a maker's photo still belongs to them, however many sites show it. Your own photo, or one the maker gives out for the
purpose, is the safe choice for a page the public sees. The link to where it came from is not permission.

## How a picture is fetched

A search result is an address a stranger wrote, so the server is careful with it (`src/lib/server/public-fetch.ts`):

- Only `https`, on its usual port, and only public addresses. Nothing at a private address (this machine, your network, a cloud's
  own plumbing) is asked, checked when the connection is made and again at each redirect (three at most). A machine of yours with
  a public address counts as public.
- For a link in a spreadsheet or from a program: only a site on the list in Settings, asked again at each redirect. Allowing a site never opens your own
  network. What follows a `?` in a link is often a key, so it isn’t shown beside the picture.
- For a picture found by searching: only an address that a search here found within the last hour. The page gets a sealed ticket for each result, not the address, so
  nobody can make the server fetch something else.
- 15 seconds and 3 MB at most, counted while it is read, in no more than 50,000 pieces. What comes back is kept only when its bytes are a picture.
- The browser asks this server for the small pictures, so those sites never see who is looking.

## From a program

`GET`, `POST`, `PATCH` and `DELETE /api/v1/models/{id}/pictures`, and the same for `/kit-models/{id}`: list them, add one, choose the
main one, take one off ([api.md](api.md)). Searching the web is only on the page.
`POST /api/v1/picture-links` asks for one by its link, and `/api/v1/picture-sites` has the allowed sites; changing them needs a key that may.

A plugin can look somewhere else: answer the `pictureSearch` hook ([plugins.md](plugins.md)). Another place inside this plugin is one entry in
`src/plugins/picture-search/sources.ts`.
