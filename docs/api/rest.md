# The REST API, address by address

Every address under `/api/v1`: what it needs, takes and answers, with a real request and the real answer to it. A long answer that is the same record another address reads is shown there once. [The REST API](../api.md) is the guide: keys, signing in from an app, lists, offline scans and limits. `POST /mcp`, for AI assistants, is in [its own guide](../mcp.md).

It is four pages: this one with the contents and the core’s own addresses, [what plugins add](rest-plugins.md), [what the plugins for a business add](rest-business.md), and [the shapes](rest-shapes.md) of everything sent and answered.

Written by `UPDATE_DOCS=1 npx vitest run tests/unit/api-examples.test.ts`, which runs the API on made-up records and writes down what it says: change the code or that test, not these pages.

## Reading this page

Send the key with every request that needs one. The examples leave that line out:

```bash
curl https://your-address/api/v1/items/19 -H 'authorization: Bearer cck_…'
```

A request with a body also needs `content-type: application/json`:

```js
const answer = await fetch('https://your-address/api/v1/check-in', {
  method: 'POST',
  headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
  body: JSON.stringify({ code: 'AA1020' })
});
if (!answer.ok) throw new Error((await answer.json()).error.message);
```

Every address that needs a key also refuses in the ways all do: 401 without a good key, 403 without the scope, 429 past the limit. [The errors table](../api.md#errors) says what each `code` means.

Three things in the examples are made the same each time, because they differ on every run: label codes, sign-in codes and tokens, and `updated_at`.

## Contents

**[Starting and signing in](#starting-and-signing-in)**

| Address | What it does |
| --- | --- |
| [`GET /`](#get--the-address-itself) | What this address is |
| [`GET /openapi.json`](#get-openapijson) | This document |
| [`POST /connect`](#post-connect) | Sign a person in from an app |
| [`POST /sign-out`](#post-sign-out) | Sign this app out |
| [`GET /me`](#get-me) | Who is calling, and the program it is for |

**[Your own Home](#your-own-home)**

| Address | What it does |
| --- | --- |
| [`GET /home`](#get-home) | Your Home |
| [`GET /home/widgets`](#get-homewidgets) | What you may put on your Home |
| [`GET /home/widget`](#get-homewidget) | What one widget shows now |
| [`PATCH /home`](#patch-home) | Arrange your Home |

**[Flags and service](rest-plugins.md#flags-and-service)**

| Address | What it does |
| --- | --- |
| [`GET /services`](rest-plugins.md#get-services) | List what was serviced |
| [`GET /gear-flags`](rest-plugins.md#get-gear-flags) | List flagged items |
| [`POST /items/{id}/flag`](rest-plugins.md#post-itemsidflag) | Flag an item |
| [`POST /items/{id}/flag/clear`](rest-plugins.md#post-itemsidflagclear) | Clear an item’s flag |
| [`POST /services`](rest-plugins.md#post-services) | Log a service or repair |
| [`POST /service-intervals`](rest-plugins.md#post-service-intervals) | Set how often a model is serviced |

**[Your own fields and details](#your-own-fields-and-details)**

| Address | What it does |
| --- | --- |
| [`GET /models/{id}/details`](#get-modelsiddetails) | A model’s value, purchase and other details |
| [`PATCH /models/{id}/details`](#patch-modelsiddetails) | Set a detail of a model |
| [`PATCH /items/{id}/details`](#patch-itemsiddetails) | Set a detail of an item |
| [`GET /kit-models/{id}/details`](#get-kit-modelsiddetails) | A kit model’s other details |
| [`PATCH /kit-models/{id}/details`](#patch-kit-modelsiddetails) | Set a detail of a kit model |
| [`GET /borrowers/{id}/details`](#get-borrowersiddetails) | A borrower’s other details |
| [`PATCH /borrowers/{id}/details`](#patch-borrowersiddetails) | Set a detail of a borrower |
| [`GET /detail-fields`](#get-detail-fields) | The details that can be kept on a record |
| [`GET /items/{id}/details`](#get-itemsiddetails) | An item’s value, purchase and other details |

**[Whole spreadsheets](#whole-spreadsheets)**

| Address | What it does |
| --- | --- |
| [`GET /sheets`](#get-sheets) | A spreadsheet of everything |

**[Short of gear](#short-of-gear)**

| Address | What it does |
| --- | --- |
| [`GET /items/{id}/short-without`](#get-itemsidshort-without) | Which bookings would be short without an item |
| [`GET /shortages`](#get-shortages) | What reserved bookings are short of |
| [`GET /bookings/{id}/short`](#get-bookingsidshort) | What a booking is short of, and what would work |

**[Label stocks](rest-plugins.md#label-stocks)**

| Address | What it does |
| --- | --- |
| [`GET /label-stocks`](rest-plugins.md#get-label-stocks) | List label stocks |
| [`GET /label-stocks/{id}`](rest-plugins.md#get-label-stocksid) | Get a label stock |
| [`GET /label-stocks/{id}/test-page`](rest-plugins.md#get-label-stocksidtest-page) | A label stock’s test page |
| [`POST /label-stocks`](rest-plugins.md#post-label-stocks) | Add a label stock |
| [`PATCH /label-stocks/{id}`](rest-plugins.md#patch-label-stocksid) | Change a label stock |
| [`DELETE /label-stocks/{id}`](rest-plugins.md#delete-label-stocksid) | Delete a label stock |

**[Labels](#labels)**

| Address | What it does |
| --- | --- |
| [`GET /label-formats`](#get-label-formats) | What labels can be printed on, and how |
| [`POST /labels`](#post-labels) | Print labels as a PDF |
| [`GET /items/{id}/label`](#get-itemsidlabel) | An item’s label as a PDF |
| [`GET /kits/{id}/label`](#get-kitsidlabel) | A kit’s label as a PDF |
| [`GET /label-designs`](#get-label-designs) | List label designs |
| [`POST /label-designs`](#post-label-designs) | Make a label design |
| [`PATCH /label-designs/{id}`](#patch-label-designsid) | Change a label design |
| [`DELETE /label-designs/{id}`](#delete-label-designsid) | Delete a label design |

**[The catalog](#the-catalog)**

| Address | What it does |
| --- | --- |
| [`GET /lookup`](#get-lookup) | What a scanned code is |
| [`GET /models`](#get-models) | List models |
| [`POST /models`](#post-models) | Add a model |
| [`PATCH /models/{id}`](#patch-modelsid) | Change a model |
| [`POST /models/{id}/new-items`](#post-modelsidnew-items) | Add items to a model |
| [`POST /models/{id}/stock`](#post-modelsidstock) | Set how many are on hand |
| [`GET /models/{id}`](#get-modelsid) | One model |
| [`GET /models/{id}/combine`](#get-modelsidcombine) | What combining another model into this one would move |
| [`POST /models/{id}/combine`](#post-modelsidcombine) | Make another model part of this one |
| [`GET /categories`](#get-categories) | List categories |
| [`GET /locations`](#get-locations) | List locations |
| [`PATCH /locations/{id}`](#patch-locationsid) | Move a location in the walking order |
| [`GET /items`](#get-items) | List items |
| [`GET /items/{id}`](#get-itemsid) | One item |
| [`PATCH /items/{id}`](#patch-itemsid) | Change an item |
| [`POST /items/{id}/duplicate`](#post-itemsidduplicate) | Add more items like one |
| [`DELETE /items/{id}`](#delete-itemsid) | Delete an item that never went out |
| [`DELETE /models/{id}`](#delete-modelsid) | Delete a model that was never booked |
| [`POST /items/{id}/replace`](#post-itemsidreplace) | Put a new item in an old one’s place |
| [`POST /models/{id}/items`](#post-modelsiditems) | Move items to this model |
| [`POST /items/{id}/codes`](#post-itemsidcodes) | Add a code or a tag to an item |
| [`DELETE /items/{id}/codes`](#delete-itemsidcodes) | Take a code or a tag off an item |
| [`GET /kits`](#get-kits) | List kits |
| [`POST /kits`](#post-kits) | Make a kit |
| [`PATCH /kits/{id}`](#patch-kitsid) | Change a kit |
| [`GET /kits/{id}`](#get-kitsid) | One kit, with its items |
| [`POST /kits/{id}/codes`](#post-kitsidcodes) | Add a code or a tag to a kit |
| [`DELETE /kits/{id}/codes`](#delete-kitsidcodes) | Take a code or a tag off a kit |
| [`POST /kits/{id}/items`](#post-kitsiditems) | Put an item in a kit |
| [`DELETE /kits/{id}/items`](#delete-kitsiditems) | Take an item out of a kit |
| [`POST /kits/{id}/break-up`](#post-kitsidbreak-up) | Break up a kit |
| [`GET /kit-models`](#get-kit-models) | List kit models |
| [`GET /kit-models/{id}/combine`](#get-kit-modelsidcombine) | What combining another kit model into this one would move |
| [`POST /kit-models/{id}/combine`](#post-kit-modelsidcombine) | Make another kit model part of this one |
| [`GET /kit-models/{id}/contents`](#get-kit-modelsidcontents) | What a kit of this kind should hold |
| [`POST /kit-models/{id}/contents`](#post-kit-modelsidcontents) | Say what a kit of this kind should hold |
| [`GET /availability/days`](#get-availabilitydays) | How many are free, day by day |
| [`GET /availability`](#get-availability) | How many are free for given times |

**[Labels to print](#labels-to-print)**

| Address | What it does |
| --- | --- |
| [`GET /label-queue`](#get-label-queue) | Labels still to be printed |
| [`POST /label-queue`](#post-label-queue) | Put labels on the print list |
| [`POST /label-queue/blank`](#post-label-queueblank) | Make codes for blank labels |
| [`DELETE /label-queue`](#delete-label-queue) | Take a label off the print list |
| [`POST /label-queue/printed`](#post-label-queueprinted) | Say that labels were printed |

**[Pictures of gear](#pictures-of-gear)**

| Address | What it does |
| --- | --- |
| [`GET /models/{id}/pictures`](#get-modelsidpictures) | A model’s pictures |
| [`POST /models/{id}/pictures`](#post-modelsidpictures) | Add a picture to a model |
| [`PATCH /models/{id}/pictures`](#patch-modelsidpictures) | Choose a model’s main picture |
| [`DELETE /models/{id}/pictures`](#delete-modelsidpictures) | Take a picture off a model |
| [`GET /picture-sites`](#get-picture-sites) | The sites pictures may come from |
| [`PATCH /picture-sites`](#patch-picture-sites) | Set the sites pictures may come from |
| [`GET /picture-links`](#get-picture-links) | Pictures asked for by their links |
| [`POST /picture-links`](#post-picture-links) | Ask for a picture by its link |
| [`POST /picture-links/{id}/retry`](#post-picture-linksidretry) | Try a link that failed again |
| [`DELETE /picture-links/{id}`](#delete-picture-linksid) | Give up on a link |
| [`GET /kit-models/{id}/pictures`](#get-kit-modelsidpictures) | A kit model’s pictures |
| [`POST /kit-models/{id}/pictures`](#post-kit-modelsidpictures) | Add a picture to a kit model |
| [`PATCH /kit-models/{id}/pictures`](#patch-kit-modelsidpictures) | Choose a kit model’s main picture |
| [`DELETE /kit-models/{id}/pictures`](#delete-kit-modelsidpictures) | Take a picture off a kit model |

**[A visitor signs in](rest-business.md#a-visitor-signs-in)**

| Address | What it does |
| --- | --- |
| [`POST /shop/sign-in`](rest-business.md#post-shopsign-in) | Email a customer a sign-in link |
| [`POST /shop/session`](rest-business.md#post-shopsession) | Sign in with the code from the link |
| [`DELETE /shop/session`](rest-business.md#delete-shopsession) | Sign out |
| [`GET /shop/me`](rest-business.md#get-shopme) | Who is signed in |
| [`PATCH /shop/me`](rest-business.md#patch-shopme) | Change their name or phone |
| [`POST /shop/me/email`](rest-business.md#post-shopmeemail) | Ask to use another email address |
| [`GET /shop/me/rentals`](rest-business.md#get-shopmerentals) | Their rentals |
| [`POST /shop/me/rentals/{id}/more-time`](rest-business.md#post-shopmerentalsidmore-time) | Ask to keep a rental longer |
| [`DELETE /shop/me/rentals/{id}/more-time`](rest-business.md#delete-shopmerentalsidmore-time) | Take back asking for more time |
| [`GET /shop/me/documents`](rest-business.md#get-shopmedocuments) | Their invoices and quotes |
| [`POST /shop/me/quotes/{id}/accept`](rest-business.md#post-shopmequotesidaccept) | Accept a quote |
| [`GET /shop/me/certificates`](rest-business.md#get-shopmecertificates) | Their certificates of insurance |
| [`POST /shop/me/certificates`](rest-business.md#post-shopmecertificates) | Send a certificate of insurance |

**[The shop’s orders and pages](rest-business.md#the-shops-orders-and-pages)**

| Address | What it does |
| --- | --- |
| [`GET /shop-orders`](rest-business.md#get-shop-orders) | List the shop’s orders |
| [`GET /shop-orders/{id}`](rest-business.md#get-shop-ordersid) | One order of the shop |
| [`GET /shop-requests`](rest-business.md#get-shop-requests) | List requests that wait for your yes |
| [`GET /shop-requests/{id}`](rest-business.md#get-shop-requestsid) | One request |
| [`GET /shop-searches`](rest-business.md#get-shop-searches) | What visitors searched for and didn’t find |
| [`GET /shop-people`](rest-business.md#get-shop-people) | List the people on the shop’s About page |
| [`GET /shop-places`](rest-business.md#get-shop-places) | List the places on the shop’s Locations page |
| [`POST /shop-orders/{id}/confirm`](rest-business.md#post-shop-ordersidconfirm) | Confirm a shop order that waits |
| [`POST /shop-orders/{id}/decline`](rest-business.md#post-shop-ordersiddecline) | Decline a shop order that waits |
| [`POST /shop-orders/{id}/keep`](rest-business.md#post-shop-ordersidkeep) | Keep a shop order’s gear, paid or not |
| [`POST /shop-orders/{id}/sorted`](rest-business.md#post-shop-ordersidsorted) | Say a late payment is sorted out |
| [`POST /shop-requests/{id}/book`](rest-business.md#post-shop-requestsidbook) | Book a shop request |
| [`POST /shop-requests/{id}/refuse`](rest-business.md#post-shop-requestsidrefuse) | Turn a shop request down |
| [`POST /shop-listing`](rest-business.md#post-shop-listing) | Put gear on the shop, or change its words |
| [`POST /shop-listing/remove`](rest-business.md#post-shop-listingremove) | Take gear off the shop |
| [`POST /shop-people`](rest-business.md#post-shop-people) | Add somebody to the shop’s About page |
| [`POST /shop-people/{id}/remove`](rest-business.md#post-shop-peopleidremove) | Take somebody off the About page |
| [`POST /shop-places`](rest-business.md#post-shop-places) | Add a place to the shop’s Locations page |
| [`POST /shop-places/{id}/remove`](rest-business.md#post-shop-placesidremove) | Take a place off the Locations page |

**[The shop](rest-business.md#the-shop)**

| Address | What it does |
| --- | --- |
| [`GET /shop/products`](rest-business.md#get-shopproducts) | What is on the shop, with prices |
| [`GET /shop/info`](rest-business.md#get-shopinfo) | The shop itself: its name, times, places and rules |
| [`POST /shop/cart`](rest-business.md#post-shopcart) | Start a cart |
| [`GET /shop/cart`](rest-business.md#get-shopcart) | What is in a cart, with prices |
| [`PATCH /shop/cart`](rest-business.md#patch-shopcart) | Change a cart’s dates or gear |
| [`POST /shop/checkout`](rest-business.md#post-shopcheckout) | Place the order |
| [`POST /shop/confirm`](rest-business.md#post-shopconfirm) | Confirm an order from the emailed link |
| [`GET /shop/order`](rest-business.md#get-shoporder) | How an order stands |

**[Checking out and in](#checking-out-and-in)**

| Address | What it does |
| --- | --- |
| [`POST /bookings/{id}/check-out`](#post-bookingsidcheck-out) | Check one thing out on a booking |
| [`POST /bookings/{id}/count-out`](#post-bookingsidcount-out) | Count pieces out on a booking’s line |
| [`POST /check-in`](#post-check-in) | Check one thing in |
| [`POST /bookings/{id}/count-in`](#post-bookingsidcount-in) | Count pieces back in on a booking’s line |

**[Packages](rest-plugins.md#packages)**

| Address | What it does |
| --- | --- |
| [`GET /packages`](rest-plugins.md#get-packages) | List packages |
| [`GET /packages/{id}`](rest-plugins.md#get-packagesid) | One package, with its gear |
| [`POST /packages`](rest-plugins.md#post-packages) | Make a package |
| [`POST /packages/{id}/gear`](rest-plugins.md#post-packagesidgear) | Set how many of something are in a package |
| [`POST /packages/{id}/gear/remove`](rest-plugins.md#post-packagesidgearremove) | Take gear out of a package |
| [`DELETE /packages/{id}`](rest-plugins.md#delete-packagesid) | Remove a package |
| [`POST /bookings/{id}/packages`](rest-plugins.md#post-bookingsidpackages) | Put a package on a booking |
| [`POST /bookings/{id}/packages/remove`](rest-plugins.md#post-bookingsidpackagesremove) | Take a package off a booking |

**[Tasks](rest-business.md#tasks)**

| Address | What it does |
| --- | --- |
| [`GET /tasks`](rest-business.md#get-tasks) | List tasks |
| [`GET /tasks/{id}`](rest-business.md#get-tasksid) | One task |
| [`POST /tasks`](rest-business.md#post-tasks) | Add a task |
| [`PATCH /tasks/{id}`](rest-business.md#patch-tasksid) | Change a task, or give it to somebody |
| [`POST /tasks/{id}/done`](rest-business.md#post-tasksiddone) | Tick a task done |
| [`POST /tasks/{id}/reopen`](rest-business.md#post-tasksidreopen) | Open a task again |
| [`DELETE /tasks/{id}`](rest-business.md#delete-tasksid) | Remove a task |

**[Keywords](rest-business.md#keywords)**

| Address | What it does |
| --- | --- |
| [`GET /keywords`](rest-business.md#get-keywords) | List keywords |
| [`GET /keywords/{id}`](rest-business.md#get-keywordsid) | One keyword |
| [`GET /keyword-uses`](rest-business.md#get-keyword-uses) | What has a keyword, or which keywords a record has |
| [`POST /keywords`](rest-business.md#post-keywords) | Make a keyword |
| [`PATCH /keywords/{id}`](rest-business.md#patch-keywordsid) | Change a keyword, or put it in a set |
| [`DELETE /keywords/{id}`](rest-business.md#delete-keywordsid) | Delete a keyword |
| [`POST /keywords/put`](rest-business.md#post-keywordsput) | Put a keyword on a record |
| [`POST /keywords/take`](rest-business.md#post-keywordstake) | Take a keyword off a record |

**[Asking the AI model](rest-business.md#asking-the-ai-model)**

| Address | What it does |
| --- | --- |
| [`POST /ai/ask`](rest-business.md#post-aiask) | Ask the AI |
| [`POST /ai/check`](rest-business.md#post-aicheck) | Is it true? Ask the AI |
| [`POST /ai/classify`](rest-business.md#post-aiclassify) | Sort some words with the AI |
| [`POST /ai/find-gear`](rest-business.md#post-aifind-gear) | Find the gear some words ask for |
| [`POST /ai/drafts`](rest-business.md#post-aidrafts) | Draft a booking from what somebody wrote |

**[Projects and deliveries](rest-business.md#projects-and-deliveries)**

| Address | What it does |
| --- | --- |
| [`GET /projects/{id}/result`](rest-business.md#get-projectsidresult) | What a project brought in and what it cost |
| [`GET /projects`](rest-business.md#get-projects) | List projects |
| [`GET /projects/{id}`](rest-business.md#get-projectsid) | One project, with its jobs |
| [`GET /deliveries`](rest-business.md#get-deliveries) | List deliveries and collections |
| [`GET /deliveries/{id}`](rest-business.md#get-deliveriesid) | One delivery |
| [`GET /project-services`](rest-business.md#get-project-services) | List the services a project can have |
| [`POST /projects`](rest-business.md#post-projects) | Make a project |
| [`PATCH /projects/{id}`](rest-business.md#patch-projectsid) | Change a project |
| [`POST /projects/{id}/status`](rest-business.md#post-projectsidstatus) | Change a project’s status |
| [`POST /projects/{id}/jobs`](rest-business.md#post-projectsidjobs) | Book gear for a project |
| [`POST /projects/{id}/bookings`](rest-business.md#post-projectsidbookings) | Put a booking on a project |
| [`POST /projects/{id}/bookings/take-off`](rest-business.md#post-projectsidbookingstake-off) | Take a booking off a project |
| [`POST /projects/{id}/services`](rest-business.md#post-projectsidservices) | Add a service to a project |
| [`POST /project-services`](rest-business.md#post-project-services) | Add a service to the list |
| [`POST /project-services/{id}/price`](rest-business.md#post-project-servicesidprice) | Change a service’s price |
| [`POST /projects/{id}/costs`](rest-business.md#post-projectsidcosts) | Write down a cost of a project |
| [`POST /bookings/{id}/deliveries`](rest-business.md#post-bookingsiddeliveries) | Plan a delivery or a collection |
| [`POST /deliveries/{id}/done`](rest-business.md#post-deliveriesiddone) | Mark a delivery done |
| [`POST /deliveries/{id}/cancel`](rest-business.md#post-deliveriesidcancel) | Take a delivery off the plan |
| [`POST /projects/{id}/close`](rest-business.md#post-projectsidclose) | Close and lock a project |
| [`POST /projects/{id}/reopen`](rest-business.md#post-projectsidreopen) | Reopen a closed project |

**[Bookings](#bookings)**

| Address | What it does |
| --- | --- |
| [`GET /today`](#get-today) | A day at the counter |
| [`GET /bookings`](#get-bookings) | List bookings |
| [`GET /bookings/{id}`](#get-bookingsid) | One booking |
| [`GET /out`](#get-out) | What is out now, and who has it |
| [`GET /bookings/{id}/gear`](#get-bookingsidgear) | What went out on a booking, and what is back |
| [`GET /bookings/{id}/list`](#get-bookingsidlist) | A booking’s pull, checkout or still-out list |
| [`POST /bookings`](#post-bookings) | Make a booking |
| [`PATCH /bookings/{id}`](#patch-bookingsid) | Change when a booking is due back, or its note |
| [`POST /bookings/{id}/lines`](#post-bookingsidlines) | Set how many of something are on a booking |
| [`POST /bookings/{id}/reopen`](#post-bookingsidreopen) | Put a cancelled booking back |
| [`POST /bookings/{id}/cancel`](#post-bookingsidcancel) | Cancel a booking |
| [`POST /bookings/{id}/ready`](#post-bookingsidready) | Get gear ready before a pickup |
| [`POST /bookings/{id}/put-back`](#post-bookingsidput-back) | Take something off what is set aside |
| [`POST /bookings/{id}/hand-over`](#post-bookingsidhand-over) | Hand over everything that is ready |
| [`POST /bookings/{id}/dropped-off`](#post-bookingsiddropped-off) | Say that gear was dropped off and isn’t scanned yet |
| [`POST /bookings/{id}/crew/move`](#post-bookingsidcrewmove) | Move the crew along with a booking that moved |
| [`POST /bookings/{id}/crew/keep`](#post-bookingsidcrewkeep) | Keep the crew’s times on a booking that moved |
| [`POST /bookings/{id}/checkout-agreement/link`](#post-bookingsidcheckout-agreementlink) | Make a link to sign a booking’s checkout agreement on one’s own phone |
| [`GET /bookings/{id}/checkout-agreement`](#get-bookingsidcheckout-agreement) | A booking’s signed checkout agreement |
| [`GET /bookings/{id}/checkout-agreement-to-sign`](#get-bookingsidcheckout-agreement-to-sign) | A booking’s checkout agreement to sign on paper |
| [`GET /bookings/{id}/delivery-note`](#get-bookingsiddelivery-note) | A booking’s delivery note |

**[Borrowers](#borrowers)**

| Address | What it does |
| --- | --- |
| [`DELETE /borrowers/{id}`](#delete-borrowersid) | Delete a borrower with no history |
| [`GET /borrowers`](#get-borrowers) | List borrowers |
| [`GET /borrowers/{id}`](#get-borrowersid) | One borrower |
| [`GET /borrowers/{id}/booking-steps`](#get-borrowersidbooking-steps) | What somebody needs before they can book |
| [`POST /borrowers`](#post-borrowers) | Add a borrower |
| [`PATCH /borrowers/{id}`](#patch-borrowersid) | Change a borrower |
| [`POST /borrowers/{id}/remove-details`](#post-borrowersidremove-details) | Remove somebody’s details for good |

**[Holds and strikes](rest-plugins.md#holds-and-strikes)**

| Address | What it does |
| --- | --- |
| [`GET /holds`](rest-plugins.md#get-holds) | List holds |
| [`GET /holds/{id}`](rest-plugins.md#get-holdsid) | One hold |
| [`GET /strikes`](rest-plugins.md#get-strikes) | List strikes |
| [`POST /holds`](rest-plugins.md#post-holds) | Put somebody on hold |
| [`POST /holds/{id}/lift`](rest-plugins.md#post-holdsidlift) | Lift a hold |
| [`POST /strikes`](rest-plugins.md#post-strikes) | Add a strike |
| [`POST /strikes/{id}/remove`](rest-plugins.md#post-strikesidremove) | Remove a strike |

**[Handoffs](rest-plugins.md#handoffs)**

| Address | What it does |
| --- | --- |
| [`GET /handoffs`](rest-plugins.md#get-handoffs) | List handoffs |
| [`GET /handoffs/{id}`](rest-plugins.md#get-handoffsid) | One handoff |
| [`POST /handoffs`](rest-plugins.md#post-handoffs) | Ask to pass a booking on |
| [`POST /handoffs/{id}/approve`](rest-plugins.md#post-handoffsidapprove) | Approve a handoff |
| [`POST /handoffs/{id}/deny`](rest-plugins.md#post-handoffsiddeny) | Turn a handoff down |
| [`POST /handoffs/{id}/cancel`](rest-plugins.md#post-handoffsidcancel) | Cancel a handoff |
| [`POST /handoffs/{id}/hand-over`](rest-plugins.md#post-handoffsidhand-over) | Hand it over now |

**[Certifications](rest-plugins.md#certifications)**

| Address | What it does |
| --- | --- |
| [`GET /certifications`](rest-plugins.md#get-certifications) | List certifications |
| [`GET /certification-grants`](rest-plugins.md#get-certification-grants) | List who was granted what |
| [`POST /certifications`](rest-plugins.md#post-certifications) | Add a certification |
| [`POST /certification-grants`](rest-plugins.md#post-certification-grants) | Grant somebody a certification |
| [`POST /certification-grants/{id}/revoke`](rest-plugins.md#post-certification-grantsidrevoke) | Revoke a certification |

**[Insurance certificates](rest-business.md#insurance-certificates)**

| Address | What it does |
| --- | --- |
| [`GET /insurance-certificates`](rest-business.md#get-insurance-certificates) | List insurance certificates |
| [`GET /insurance-certificates/{id}`](rest-business.md#get-insurance-certificatesid) | One insurance certificate |
| [`POST /insurance-certificates`](rest-business.md#post-insurance-certificates) | Add an insurance certificate |
| [`DELETE /insurance-certificates/{id}`](rest-business.md#delete-insurance-certificatesid) | Remove an insurance certificate |

**[Companies and contacts](rest-business.md#companies-and-contacts)**

| Address | What it does |
| --- | --- |
| [`GET /companies`](rest-business.md#get-companies) | List companies |
| [`GET /companies/{id}`](rest-business.md#get-companiesid) | One company |
| [`GET /contacts`](rest-business.md#get-contacts) | List contacts |
| [`GET /contacts/{id}`](rest-business.md#get-contactsid) | One contact |
| [`GET /crm-notes`](rest-business.md#get-crm-notes) | List notes about companies and contacts |
| [`POST /companies`](rest-business.md#post-companies) | Add a company |
| [`PATCH /companies/{id}`](rest-business.md#patch-companiesid) | Change a company |
| [`POST /contacts`](rest-business.md#post-contacts) | Add a contact |
| [`PATCH /contacts/{id}`](rest-business.md#patch-contactsid) | Change a contact |
| [`POST /companies/{id}/notes`](rest-business.md#post-companiesidnotes) | Write a note about a company |
| [`POST /contacts/{id}/notes`](rest-business.md#post-contactsidnotes) | Write a note about a contact |
| [`DELETE /companies/{id}`](rest-business.md#delete-companiesid) | Delete a company for good |
| [`DELETE /contacts/{id}`](rest-business.md#delete-contactsid) | Delete a contact for good |

**[Deals](rest-business.md#deals)**

| Address | What it does |
| --- | --- |
| [`GET /deals`](rest-business.md#get-deals) | List deals |
| [`GET /deals/{id}`](rest-business.md#get-dealsid) | One deal |
| [`GET /deal-notes`](rest-business.md#get-deal-notes) | List notes about deals |
| [`GET /deal-links`](rest-business.md#get-deal-links) | List what came of deals |
| [`GET /deal-stages`](rest-business.md#get-deal-stages) | List the stages of a deal |
| [`POST /deals`](rest-business.md#post-deals) | Add a deal |
| [`PATCH /deals/{id}`](rest-business.md#patch-dealsid) | Change a deal |
| [`POST /deals/{id}/move`](rest-business.md#post-dealsidmove) | Move a deal to another stage |
| [`POST /deals/{id}/links`](rest-business.md#post-dealsidlinks) | Put a record on a deal |
| [`DELETE /deal-links/{id}`](rest-business.md#delete-deal-linksid) | Take a record off a deal |
| [`POST /deals/{id}/notes`](rest-business.md#post-dealsidnotes) | Write a note about a deal |
| [`DELETE /deals/{id}`](rest-business.md#delete-dealsid) | Delete a deal for good |
| [`POST /deal-stages`](rest-business.md#post-deal-stages) | Add a stage |
| [`PATCH /deal-stages/{id}`](rest-business.md#patch-deal-stagesid) | Rename a stage or move it |
| [`DELETE /deal-stages/{id}`](rest-business.md#delete-deal-stagesid) | Delete a stage |

**[Mail](rest-business.md#mail)**

| Address | What it does |
| --- | --- |
| [`GET /mailboxes`](rest-business.md#get-mailboxes) | List your mailboxes |
| [`GET /mailboxes/{id}/conversations`](rest-business.md#get-mailboxesidconversations) | List conversations in a mailbox |
| [`GET /mail/{id}`](rest-business.md#get-mailid) | Read a conversation |
| [`POST /mail/{id}/do`](rest-business.md#post-mailiddo) | Sort a conversation |
| [`POST /mailboxes/{id}/send`](rest-business.md#post-mailboxesidsend) | Send an email from your own address |
| [`POST /mail/{id}/answer`](rest-business.md#post-mailidanswer) | Answer an email |
| [`GET /mail/{id}/about`](rest-business.md#get-mailidabout) | What a conversation may be about |
| [`POST /mail/{id}/share`](rest-business.md#post-mailidshare) | Share a conversation with the team |
| [`GET /shared-mail`](rest-business.md#get-shared-mail) | List shared conversations |
| [`GET /shared-mail/{id}`](rest-business.md#get-shared-mailid) | Read a shared conversation |
| [`DELETE /shared-mail/{id}`](rest-business.md#delete-shared-mailid) | Stop sharing a conversation |

**[Invoices and payments](rest-business.md#invoices-and-payments)**

| Address | What it does |
| --- | --- |
| [`GET /payment-methods`](rest-business.md#get-payment-methods) | List the ways to pay at the counter |
| [`GET /invoices`](rest-business.md#get-invoices) | List invoices |
| [`GET /invoices/{id}`](rest-business.md#get-invoicesid) | One invoice, with its lines |
| [`GET /receipts`](rest-business.md#get-receipts) | List counter receipts |
| [`GET /receipts/{id}/pdf`](rest-business.md#get-receiptsidpdf) | A counter receipt’s PDF |
| [`GET /invoices/{id}/pdf`](rest-business.md#get-invoicesidpdf) | An invoice’s PDF |
| [`GET /invoices/{id}/proforma-pdf`](rest-business.md#get-invoicesidproforma-pdf) | A proforma’s PDF |
| [`POST /invoices`](rest-business.md#post-invoices) | Make a booking’s invoice |
| [`POST /invoices/{id}/charges`](rest-business.md#post-invoicesidcharges) | Add a charge to a draft invoice |
| [`POST /invoices/{id}/charges/remove`](rest-business.md#post-invoicesidchargesremove) | Take a charge off a draft invoice |
| [`POST /invoices/{id}/recalculate`](rest-business.md#post-invoicesidrecalculate) | Work out a draft invoice again |
| [`POST /invoices/{id}/issue`](rest-business.md#post-invoicesidissue) | Issue an invoice |
| [`POST /invoices/{id}/email`](rest-business.md#post-invoicesidemail) | Email an open invoice to the customer |
| [`POST /invoices/{id}/payments`](rest-business.md#post-invoicesidpayments) | Write down a payment |
| [`POST /invoices/{id}/credit`](rest-business.md#post-invoicesidcredit) | Write a credit note |
| [`POST /invoices/{id}/void`](rest-business.md#post-invoicesidvoid) | Void an open invoice |
| [`POST /invoices/{id}/proforma`](rest-business.md#post-invoicesidproforma) | Make a proforma of a draft invoice |
| [`POST /invoices/{id}/payments/remove`](rest-business.md#post-invoicesidpaymentsremove) | Take a payment written down by mistake off an invoice |

**[Quotes and contracts](rest-business.md#quotes-and-contracts)**

| Address | What it does |
| --- | --- |
| [`GET /quotes`](rest-business.md#get-quotes) | List quotes |
| [`GET /quotes/{id}`](rest-business.md#get-quotesid) | One quote, with its lines |
| [`GET /contracts`](rest-business.md#get-contracts) | List contracts |
| [`GET /contracts/{id}`](rest-business.md#get-contractsid) | One contract |
| [`GET /quotes/{id}/pdf`](rest-business.md#get-quotesidpdf) | A quote’s PDF |
| [`GET /contracts/{id}/pdf`](rest-business.md#get-contractsidpdf) | A contract’s PDF |
| [`POST /quotes`](rest-business.md#post-quotes) | Make a quote |
| [`POST /quotes/{id}/lines`](rest-business.md#post-quotesidlines) | Add a line to a draft quote |
| [`POST /quotes/{id}/lines/remove`](rest-business.md#post-quotesidlinesremove) | Take a line off a draft quote |
| [`POST /quotes/{id}/send`](rest-business.md#post-quotesidsend) | Send a quote |
| [`POST /quotes/{id}/email`](rest-business.md#post-quotesidemail) | Email a sent quote to the customer |
| [`PATCH /quotes/{id}`](rest-business.md#patch-quotesid) | Change a draft quote’s dates and note |
| [`POST /quotes/{id}/accept`](rest-business.md#post-quotesidaccept) | Say a customer accepted a quote |
| [`POST /quotes/{id}/decline`](rest-business.md#post-quotesiddecline) | Say a customer declined a quote |
| [`POST /quotes/{id}/change-asked/done`](rest-business.md#post-quotesidchange-askeddone) | Say a change asked for on a quote is dealt with |
| [`POST /quotes/{id}/booking`](rest-business.md#post-quotesidbooking) | Link an accepted quote to a booking |
| [`POST /quotes/{id}/invoice`](rest-business.md#post-quotesidinvoice) | Make the invoice of an accepted quote |
| [`POST /contracts`](rest-business.md#post-contracts) | Make a contract |
| [`POST /contracts/{id}/signature`](rest-business.md#post-contractsidsignature) | Write down that a customer signed a contract on paper |
| [`POST /contracts/{id}/change-asked/done`](rest-business.md#post-contractsidchange-askeddone) | Say a change asked for on a contract is dealt with |
| [`POST /contracts/{id}/void`](rest-business.md#post-contractsidvoid) | Void a contract |

**[Bills from suppliers](rest-business.md#bills-from-suppliers)**

| Address | What it does |
| --- | --- |
| [`GET /supplier-bills`](rest-business.md#get-supplier-bills) | List bills from suppliers |
| [`GET /supplier-bills/{id}`](rest-business.md#get-supplier-billsid) | One bill from a supplier |
| [`GET /supplier-bills/{id}/paper`](rest-business.md#get-supplier-billsidpaper) | The paper kept with a supplier’s bill: a PDF, JPEG or PNG |
| [`POST /supplier-bills`](rest-business.md#post-supplier-bills) | Write a supplier’s bill down |
| [`PATCH /supplier-bills/{id}`](rest-business.md#patch-supplier-billsid) | Change a supplier’s bill |
| [`POST /supplier-bills/{id}/approve`](rest-business.md#post-supplier-billsidapprove) | Approve a supplier’s bill |
| [`POST /supplier-bills/{id}/payments`](rest-business.md#post-supplier-billsidpayments) | Write down that a supplier’s bill was paid |
| [`POST /supplier-bills/{id}/void`](rest-business.md#post-supplier-billsidvoid) | Void a supplier’s bill |
| [`DELETE /supplier-bills/{id}`](rest-business.md#delete-supplier-billsid) | Delete a supplier’s bill that is still a draft |

**[What bookings earn](rest-business.md#what-bookings-earn)**

| Address | What it does |
| --- | --- |
| [`GET /job-results`](rest-business.md#get-job-results) | What bookings earn |
| [`GET /job-results/{id}`](rest-business.md#get-job-resultsid) | What one booking earns |
| [`GET /gear-costs`](rest-business.md#get-gear-costs) | What a day of gear costs |
| [`GET /job-costs`](rest-business.md#get-job-costs) | Costs written on bookings by hand |
| [`GET /job-costs/{id}`](rest-business.md#get-job-costsid) | One cost written by hand |
| [`POST /gear-costs`](rest-business.md#post-gear-costs) | Say what a day of a model or a kind of kit costs |
| [`POST /gear-costs/fill`](rest-business.md#post-gear-costsfill) | Give gear without a cost a share of its day rate |
| [`POST /job-costs`](rest-business.md#post-job-costs) | Write another cost on a booking |
| [`DELETE /job-costs/{id}`](rest-business.md#delete-job-costsid) | Take off a cost written by hand |
| [`POST /job-results/{id}/todays-costs`](rest-business.md#post-job-resultsidtodays-costs) | Give a booking today’s gear costs |

**[Staff time on bookings](rest-business.md#staff-time-on-bookings)**

| Address | What it does |
| --- | --- |
| [`GET /booking-time`](rest-business.md#get-booking-time) | Staff time on bookings |
| [`GET /booking-time/{id}`](rest-business.md#get-booking-timeid) | One stretch of staff time |
| [`GET /staff-costs`](rest-business.md#get-staff-costs) | What an hour of each person costs |
| [`POST /booking-time/start`](rest-business.md#post-booking-timestart) | Start somebody’s timer on a booking |
| [`POST /booking-time/stop`](rest-business.md#post-booking-timestop) | Stop somebody’s timer |
| [`POST /booking-time`](rest-business.md#post-booking-time) | Write down staff time on a booking |
| [`PATCH /booking-time/{id}`](rest-business.md#patch-booking-timeid) | Put right how long something took |
| [`DELETE /booking-time/{id}`](rest-business.md#delete-booking-timeid) | Take staff time off a booking |
| [`POST /staff-costs`](rest-business.md#post-staff-costs) | Say what somebody costs |

**[Suppliers, subrentals and orders](rest-business.md#suppliers-subrentals-and-orders)**

| Address | What it does |
| --- | --- |
| [`GET /suppliers`](rest-business.md#get-suppliers) | List suppliers |
| [`GET /suppliers/{id}`](rest-business.md#get-suppliersid) | One supplier |
| [`GET /subrentals`](rest-business.md#get-subrentals) | List gear rented from others |
| [`GET /subrentals/{id}`](rest-business.md#get-subrentalsid) | One subrental |
| [`GET /purchase-orders`](rest-business.md#get-purchase-orders) | List purchase orders |
| [`GET /purchase-orders/{id}`](rest-business.md#get-purchase-ordersid) | One purchase order, with its lines |
| [`GET /purchase-orders/{id}/pdf`](rest-business.md#get-purchase-ordersidpdf) | A purchase order’s PDF |
| [`POST /purchase-orders/{id}/approve`](rest-business.md#post-purchase-ordersidapprove) | Approve a purchase order |
| [`POST /purchase-orders/{id}/reopen`](rest-business.md#post-purchase-ordersidreopen) | Open an approved purchase order again |
| [`POST /purchase-orders/{id}/receive-part`](rest-business.md#post-purchase-ordersidreceive-part) | Take part of a purchase order in |
| [`POST /purchase-orders/{id}/close`](rest-business.md#post-purchase-ordersidclose) | Say the rest of a purchase order isn’t coming |
| [`POST /suppliers`](rest-business.md#post-suppliers) | Add a supplier |
| [`PATCH /suppliers/{id}`](rest-business.md#patch-suppliersid) | Change a supplier |
| [`POST /subrentals`](rest-business.md#post-subrentals) | Rent gear from a supplier |
| [`POST /subrentals/{id}/receive`](rest-business.md#post-subrentalsidreceive) | Take a subrental in |
| [`POST /subrentals/{id}/return`](rest-business.md#post-subrentalsidreturn) | Send a subrental back |
| [`POST /subrentals/{id}/cancel`](rest-business.md#post-subrentalsidcancel) | Cancel a subrental |
| [`POST /purchase-orders`](rest-business.md#post-purchase-orders) | Start a purchase order |
| [`POST /purchase-orders/{id}/lines`](rest-business.md#post-purchase-ordersidlines) | Add a line to a purchase order |
| [`POST /purchase-orders/{id}/lines/booking`](rest-business.md#post-purchase-ordersidlinesbooking) | Say which booking a line of a purchase order is for |
| [`POST /purchase-orders/{id}/lines/remove`](rest-business.md#post-purchase-ordersidlinesremove) | Take a line off a purchase order |
| [`POST /purchase-orders/{id}/send`](rest-business.md#post-purchase-ordersidsend) | Mark a purchase order sent |
| [`POST /purchase-orders/{id}/receive`](rest-business.md#post-purchase-ordersidreceive) | Take a purchase order in |
| [`POST /purchase-orders/{id}/paid`](rest-business.md#post-purchase-ordersidpaid) | Mark a purchase order paid |
| [`POST /purchase-orders/{id}/cancel`](rest-business.md#post-purchase-ordersidcancel) | Cancel a purchase order |

**[Audits](rest-plugins.md#audits)**

| Address | What it does |
| --- | --- |
| [`GET /audits`](rest-plugins.md#get-audits) | List audits |
| [`GET /audits/{id}`](rest-plugins.md#get-auditsid) | One audit |
| [`GET /audit-results`](rest-plugins.md#get-audit-results) | What closed audits found |
| [`GET /audit-plans`](rest-plugins.md#get-audit-plans) | What is counted regularly |
| [`POST /audits`](rest-plugins.md#post-audits) | Start an audit |
| [`POST /audits/{id}/scan`](rest-plugins.md#post-auditsidscan) | Scan one label into an audit |
| [`POST /audits/{id}/close`](rest-plugins.md#post-auditsidclose) | Close an audit |
| [`POST /audit-plans`](rest-plugins.md#post-audit-plans) | Count something regularly |
| [`POST /audit-plans/{id}/start`](rest-plugins.md#post-audit-plansidstart) | Start a regular audit |
| [`POST /audit-plans/{id}/stop`](rest-plugins.md#post-audit-plansidstop) | Stop counting it regularly |

**[Rooms](rest-plugins.md#rooms)**

| Address | What it does |
| --- | --- |
| [`GET /rooms`](rest-plugins.md#get-rooms) | List rooms |
| [`GET /rooms/{id}`](rest-plugins.md#get-roomsid) | One room |
| [`GET /room-bookings`](rest-plugins.md#get-room-bookings) | List room bookings and requests |
| [`GET /room-bookings/{id}`](rest-plugins.md#get-room-bookingsid) | One room booking |
| [`POST /room-bookings`](rest-plugins.md#post-room-bookings) | Ask for a room |
| [`POST /room-bookings/{id}/approve`](rest-plugins.md#post-room-bookingsidapprove) | Say yes to a room request |
| [`POST /room-bookings/{id}/deny`](rest-plugins.md#post-room-bookingsiddeny) | Turn a room request down |
| [`POST /room-bookings/{id}/cancel`](rest-plugins.md#post-room-bookingsidcancel) | Cancel a room booking |
| [`POST /rooms`](rest-plugins.md#post-rooms) | Add a room |
| [`PATCH /rooms/{id}`](rest-plugins.md#patch-roomsid) | Change a room’s name or notes |
| [`POST /rooms/{id}/in-use`](rest-plugins.md#post-roomsidin-use) | Take a room out of use, or put it back |
| [`DELETE /rooms/{id}`](rest-plugins.md#delete-roomsid) | Delete a room nobody ever booked |

**[Crew](rest-business.md#crew)**

| Address | What it does |
| --- | --- |
| [`GET /crew-places`](rest-business.md#get-crew-places) | List places for crew on bookings |
| [`GET /crew-places/{id}`](rest-business.md#get-crew-placesid) | One place |
| [`GET /crew`](rest-business.md#get-crew) | List the crew |
| [`GET /crew/{id}`](rest-business.md#get-crewid) | One of the crew |
| [`GET /crew-asks`](rest-business.md#get-crew-asks) | List who was asked and what they said |
| [`GET /crew-away`](rest-business.md#get-crew-away) | List days people are away |
| [`GET /crew-costs`](rest-business.md#get-crew-costs) | List what places cost and bring in |
| [`GET /crew-costs/{id}`](rest-business.md#get-crew-costsid) | What one place costs |
| [`GET /crew-pay`](rest-business.md#get-crew-pay) | List what people usually get |
| [`POST /crew`](rest-business.md#post-crew) | Add a freelancer or a company |
| [`POST /crew/staff`](rest-business.md#post-crewstaff) | Put somebody on staff on the crew list |
| [`PATCH /crew/{id}`](rest-business.md#patch-crewid) | Change somebody on the crew |
| [`DELETE /crew/{id}`](rest-business.md#delete-crewid) | Take somebody off the crew list |
| [`POST /crew/{id}/away`](rest-business.md#post-crewidaway) | Write days somebody is away |
| [`DELETE /crew-away/{id}`](rest-business.md#delete-crew-awayid) | Take days away off again |
| [`POST /crew-places`](rest-business.md#post-crew-places) | Add places for crew to a booking |
| [`PATCH /crew-places/{id}`](rest-business.md#patch-crew-placesid) | Change a place |
| [`DELETE /crew-places/{id}`](rest-business.md#delete-crew-placesid) | Take a place off a booking |
| [`POST /crew-places/{id}/ask`](rest-business.md#post-crew-placesidask) | Ask somebody for a place |
| [`POST /crew-asks/{id}/stop`](rest-business.md#post-crew-asksidstop) | Take a question back |
| [`POST /crew-places/{id}/person`](rest-business.md#post-crew-placesidperson) | Put somebody on a place |
| [`DELETE /crew-places/{id}/person`](rest-business.md#delete-crew-placesidperson) | Take somebody off a place |
| [`POST /crew-asks/{id}/yes`](rest-business.md#post-crew-asksidyes) | Say yes to a job |
| [`POST /crew-asks/{id}/no`](rest-business.md#post-crew-asksidno) | Say no to a job |
| [`POST /crew-places/{id}/leave`](rest-business.md#post-crew-placesidleave) | Say one can’t come after all |
| [`PATCH /crew-costs/{id}`](rest-business.md#patch-crew-costsid) | Set what a place costs and brings in |
| [`PATCH /crew-pay/{id}`](rest-business.md#patch-crew-payid) | Set what somebody usually gets |

**[Vehicles](rest-business.md#vehicles)**

| Address | What it does |
| --- | --- |
| [`GET /vehicles`](rest-business.md#get-vehicles) | List vehicles |
| [`GET /vehicles/{id}`](rest-business.md#get-vehiclesid) | One vehicle |
| [`GET /vehicle-trips`](rest-business.md#get-vehicle-trips) | List trips |
| [`GET /vehicle-trips/{id}`](rest-business.md#get-vehicle-tripsid) | One trip |
| [`GET /vehicle-papers`](rest-business.md#get-vehicle-papers) | List papers and the day each runs out |
| [`GET /vehicle-costs`](rest-business.md#get-vehicle-costs) | List services, fuel and other costs |
| [`GET /vehicle-blocks`](rest-business.md#get-vehicle-blocks) | List times vehicles are kept off the road |
| [`POST /vehicles`](rest-business.md#post-vehicles) | Add a vehicle |
| [`PATCH /vehicles/{id}`](rest-business.md#patch-vehiclesid) | Change a vehicle |
| [`DELETE /vehicles/{id}`](rest-business.md#delete-vehiclesid) | Stop keeping a kit as a vehicle |
| [`POST /vehicles/{id}/loadouts`](rest-business.md#post-vehiclesidloadouts) | Offer a package as a loadout |
| [`POST /vehicles/{id}/loadouts/stop`](rest-business.md#post-vehiclesidloadoutsstop) | Stop offering a loadout |
| [`POST /vehicles/{id}/papers`](rest-business.md#post-vehiclesidpapers) | Write a paper with the day it runs out |
| [`POST /vehicles/{id}/costs`](rest-business.md#post-vehiclesidcosts) | Write down a service, fuel or another cost |
| [`POST /vehicles/{id}/blocks`](rest-business.md#post-vehiclesidblocks) | Keep a vehicle off the road for a time |
| [`DELETE /vehicle-papers/{id}`](rest-business.md#delete-vehicle-papersid) | Remove a paper |
| [`DELETE /vehicle-costs/{id}`](rest-business.md#delete-vehicle-costsid) | Remove a line from a vehicle’s log |
| [`DELETE /vehicle-blocks/{id}`](rest-business.md#delete-vehicle-blocksid) | Let a vehicle be booked then again |
| [`POST /vehicle-trips`](rest-business.md#post-vehicle-trips) | Write who drives and what the dial says |

**[Time off and when people can work](rest-plugins.md#time-off-and-when-people-can-work)**

| Address | What it does |
| --- | --- |
| [`GET /time-off/balances`](rest-plugins.md#get-time-offbalances) | How many days of vacation everybody has left |
| [`GET /staff/{id}/availability`](rest-plugins.md#get-staffidavailability) | When somebody can work |
| [`POST /staff/{id}/availability`](rest-plugins.md#post-staffidavailability) | Say when somebody can work |
| [`GET /time-off`](rest-plugins.md#get-time-off) | List time off |
| [`GET /time-off/{id}`](rest-plugins.md#get-time-offid) | One request for time off |
| [`POST /time-off`](rest-plugins.md#post-time-off) | Ask for time off |
| [`POST /time-off/{id}/approve`](rest-plugins.md#post-time-offidapprove) | Approve time off |
| [`POST /time-off/{id}/decline`](rest-plugins.md#post-time-offiddecline) | Decline time off |
| [`POST /time-off/{id}/cancel`](rest-plugins.md#post-time-offidcancel) | Take time off back |

**[The staffing schedule](rest-plugins.md#the-staffing-schedule)**

| Address | What it does |
| --- | --- |
| [`GET /schedule`](rest-plugins.md#get-schedule) | List the published schedule |
| [`POST /schedule`](rest-plugins.md#post-schedule) | Put a shift on the schedule |
| [`DELETE /schedule/{id}`](rest-plugins.md#delete-scheduleid) | Take a shift off the schedule |
| [`POST /schedule/{id}/give`](rest-plugins.md#post-scheduleidgive) | Give a shift to somebody else |
| [`POST /schedule/publish`](rest-plugins.md#post-schedulepublish) | Publish the schedule |

**[Closed days](rest-plugins.md#closed-days)**

| Address | What it does |
| --- | --- |
| [`GET /closures`](rest-plugins.md#get-closures) | List the days you are closed |
| [`POST /closures`](rest-plugins.md#post-closures) | Close on a day |
| [`DELETE /closures/{id}`](rest-plugins.md#delete-closuresid) | Open again on a day |
| [`POST /back-in-a-moment`](rest-plugins.md#post-back-in-a-moment) | Say on the home page that you are back in a moment |

**[Productions](rest-plugins.md#productions)**

| Address | What it does |
| --- | --- |
| [`GET /productions`](rest-plugins.md#get-productions) | List productions |
| [`GET /productions/{id}`](rest-plugins.md#get-productionsid) | One production |
| [`POST /productions/{id}/approve`](rest-plugins.md#post-productionsidapprove) | Approve a production |
| [`POST /productions/{id}/send-back`](rest-plugins.md#post-productionsidsend-back) | Send a production back |

**[Reports and dashboards](rest-plugins.md#reports-and-dashboards)**

| Address | What it does |
| --- | --- |
| [`GET /reports`](rest-plugins.md#get-reports) | Every report |
| [`GET /report`](rest-plugins.md#get-report) | One report, over any days |
| [`GET /report-file`](rest-plugins.md#get-report-file) | A report or a dashboard as a PDF or a CSV |
| [`GET /figures`](rest-plugins.md#get-figures) | Every figure there is |
| [`GET /figure`](rest-plugins.md#get-figure) | One figure, over any days |
| [`POST /reports/star`](rest-plugins.md#post-reportsstar) | Star a report, or take its star off |
| [`GET /dashboards`](rest-plugins.md#get-dashboards) | The dashboards |
| [`GET /dashboard`](rest-plugins.md#get-dashboard) | One dashboard, with what each widget shows |
| [`GET /dashboard-widgets`](rest-plugins.md#get-dashboard-widgets) | What a dashboard can hold |
| [`POST /dashboards`](rest-plugins.md#post-dashboards) | Make a dashboard |
| [`PATCH /dashboards/{id}`](rest-plugins.md#patch-dashboardsid) | Rename a dashboard, share it, or choose its days |
| [`POST /dashboards/{id}/arrange`](rest-plugins.md#post-dashboardsidarrange) | Take one step in arranging a dashboard |
| [`POST /dashboards/first`](rest-plugins.md#post-dashboardsfirst) | Choose the dashboard that opens first |
| [`DELETE /dashboards/{id}`](rest-plugins.md#delete-dashboardsid) | Delete a dashboard |
| [`GET /goals`](rest-plugins.md#get-goals) | The goals, and how each stands |
| [`POST /goals`](rest-plugins.md#post-goals) | Set a goal |
| [`DELETE /goals/{id}`](rest-plugins.md#delete-goalsid) | Take a goal away |

**[Alerts and scheduled reports](rest-plugins.md#alerts-and-scheduled-reports)**

| Address | What it does |
| --- | --- |
| [`GET /figure-alerts`](rest-plugins.md#get-figure-alerts) | The alerts on figures |
| [`POST /figure-alerts`](rest-plugins.md#post-figure-alerts) | Be told when a figure crosses a line |
| [`POST /figure-alerts/{id}/pause`](rest-plugins.md#post-figure-alertsidpause) | Pause an alert |
| [`POST /figure-alerts/{id}/resume`](rest-plugins.md#post-figure-alertsidresume) | Turn an alert on again |
| [`DELETE /figure-alerts/{id}`](rest-plugins.md#delete-figure-alertsid) | Take an alert away |
| [`GET /report-sends`](rest-plugins.md#get-report-sends) | The reports that are sent by themselves |
| [`POST /report-sends`](rest-plugins.md#post-report-sends) | Send a report every day, week or month |
| [`POST /report-sends/{id}/send`](rest-plugins.md#post-report-sendsidsend) | Send one now |
| [`POST /report-sends/{id}/pause`](rest-plugins.md#post-report-sendsidpause) | Pause one |
| [`POST /report-sends/{id}/resume`](rest-plugins.md#post-report-sendsidresume) | Turn one on again |
| [`DELETE /report-sends/{id}`](rest-plugins.md#delete-report-sendsid) | Take one away |

**[Workflows](rest-plugins.md#workflows)**

| Address | What it does |
| --- | --- |
| [`GET /workflows`](rest-plugins.md#get-workflows) | Every workflow |
| [`GET /workflows/{id}`](rest-plugins.md#get-workflowsid) | One workflow, with its draft |
| [`POST /workflows`](rest-plugins.md#post-workflows) | Make a workflow |
| [`PATCH /workflows/{id}`](rest-plugins.md#patch-workflowsid) | Change a workflow’s draft, name or purpose |
| [`POST /workflows/{id}/publish`](rest-plugins.md#post-workflowsidpublish) | Publish a draft and turn it on |
| [`POST /workflows/{id}/pause`](rest-plugins.md#post-workflowsidpause) | Turn a workflow off |
| [`POST /workflows/{id}/resume`](rest-plugins.md#post-workflowsidresume) | Turn a workflow on again |
| [`POST /workflows/{id}/archive`](rest-plugins.md#post-workflowsidarchive) | Archive a workflow |
| [`POST /workflows/{id}/restore`](rest-plugins.md#post-workflowsidrestore) | Bring an archived workflow back |
| [`DELETE /workflows/{id}`](rest-plugins.md#delete-workflowsid) | Delete an archived workflow |
| [`GET /workflows/{id}/versions`](rest-plugins.md#get-workflowsidversions) | What was published before |
| [`POST /workflows/{id}/take-version`](rest-plugins.md#post-workflowsidtake-version) | Put an earlier version in place of the draft |
| [`POST /workflows/{id}/secret`](rest-plugins.md#post-workflowsidsecret) | A new secret for the address another system posts to |
| [`POST /workflows/{id}/try`](rest-plugins.md#post-workflowsidtry) | Try a draft |
| [`POST /workflows/{id}/start`](rest-plugins.md#post-workflowsidstart) | Start a workflow by hand |
| [`GET /workflow-runs`](rest-plugins.md#get-workflow-runs) | How runs went |
| [`GET /workflow-runs/{id}`](rest-plugins.md#get-workflow-runsid) | One run, step by step |
| [`POST /workflow-runs/{id}/answer`](rest-plugins.md#post-workflow-runsidanswer) | Answer what a workflow asks |
| [`POST /workflow-runs/{id}/stop`](rest-plugins.md#post-workflow-runsidstop) | Stop a run |
| [`POST /workflow-runs/{id}/retry`](rest-plugins.md#post-workflow-runsidretry) | Go on with a run that failed |
| [`POST /workflow-runs/{id}/settle`](rest-plugins.md#post-workflow-runsidsettle) | Say whether a call that broke off got there |
| [`GET /workflow-parts`](rest-plugins.md#get-workflow-parts) | What a workflow can be made of |
| [`GET /workflow-templates`](rest-plugins.md#get-workflow-templates) | The ready-made workflows |

**[A whole case at once](rest-plugins.md#a-whole-case-at-once)**

| Address | What it does |
| --- | --- |
| [`POST /tag-reads`](rest-plugins.md#post-tag-reads) | Send every tag a reader saw |
| [`GET /tag-reads`](rest-plugins.md#get-tag-reads) | Lists waiting to be confirmed |
| [`GET /tag-reads/{id}`](rest-plugins.md#get-tag-readsid) | One list, as it stands now |
| [`POST /tag-reads/{id}/check-out`](rest-plugins.md#post-tag-readsidcheck-out) | Check out what is ready on a list |
| [`POST /tag-reads/{id}/check-in`](rest-plugins.md#post-tag-readsidcheck-in) | Check in what is back on a list |
| [`POST /tag-reads/{id}/record`](rest-plugins.md#post-tag-readsidrecord) | Record a list in its audit |

**[The staff and what was done](#the-staff-and-what-was-done)**

| Address | What it does |
| --- | --- |
| [`GET /activity`](#get-activity) | What was done, by whom and when |
| [`GET /staff`](#get-staff) | Who is on the staff |

**[Emails](#emails)**

| Address | What it does |
| --- | --- |
| [`GET /emails`](#get-emails) | The email log |
| [`POST /emails/{id}/send-again`](#post-emailsidsend-again) | Send an email again |
| [`POST /emails/{id}/stop`](#post-emailsidstop) | Stop an email that is waiting |
| [`GET /auto-emails`](#get-auto-emails) | The automatic emails |
| [`PATCH /auto-emails`](#patch-auto-emails) | Change an automatic email |

**[Time clock](rest-plugins.md#time-clock)**

| Address | What it does |
| --- | --- |
| [`GET /shifts`](rest-plugins.md#get-shifts) | Who worked when |
| [`POST /clock`](rest-plugins.md#post-clock) | Clock somebody in or out |
| [`POST /shifts/approve`](rest-plugins.md#post-shiftsapprove) | Approve hours |
| [`POST /shifts/reopen`](rest-plugins.md#post-shiftsreopen) | Open approved hours again |

**[The waitlist](rest-plugins.md#the-waitlist)**

| Address | What it does |
| --- | --- |
| [`GET /waitlist`](rest-plugins.md#get-waitlist) | Who waits for gear |
| [`POST /waitlist`](rest-plugins.md#post-waitlist) | Put somebody on the waitlist |
| [`POST /waitlist/{id}/book`](rest-plugins.md#post-waitlistidbook) | Book what somebody waits for |
| [`POST /waitlist/{id}/remove`](rest-plugins.md#post-waitlistidremove) | Take somebody off the waitlist |

**[Who may sign in to the portal](rest-business.md#who-may-sign-in-to-the-portal)**

| Address | What it does |
| --- | --- |
| [`GET /portal-access/{id}`](rest-business.md#get-portal-accessid) | Whether a borrower may use the portal |
| [`POST /portal-access/{id}/invite`](rest-business.md#post-portal-accessidinvite) | Invite a borrower to the portal |
| [`POST /portal-access/{id}/shut-out`](rest-business.md#post-portal-accessidshut-out) | Shut a borrower out of the portal |
| [`POST /portal-access/{id}/let-in`](rest-business.md#post-portal-accessidlet-in) | Let a borrower into the portal again |
| [`POST /portal-access/{id}/sign-out`](rest-business.md#post-portal-accessidsign-out) | Sign a borrower out of the portal everywhere |

**[Asking for more time](rest-business.md#asking-for-more-time)**

| Address | What it does |
| --- | --- |
| [`GET /more-time`](rest-business.md#get-more-time) | Who asks for more time |
| [`POST /more-time/{id}/give`](rest-business.md#post-more-timeidgive) | Give somebody more time |
| [`POST /more-time/{id}/refuse`](rest-business.md#post-more-timeidrefuse) | Say no to more time |

**[Damage and repairs](rest-plugins.md#damage-and-repairs)**

| Address | What it does |
| --- | --- |
| [`GET /incidents`](rest-plugins.md#get-incidents) | List incidents |
| [`GET /incidents/{id}`](rest-plugins.md#get-incidentsid) | One incident |
| [`GET /repairs`](rest-plugins.md#get-repairs) | List repair tickets |
| [`GET /repairs/{id}`](rest-plugins.md#get-repairsid) | One repair ticket |
| [`GET /repairs/{id}/pdf`](rest-plugins.md#get-repairsidpdf) | A repair ticket on paper, to go with the gear |
| [`POST /incidents`](rest-plugins.md#post-incidents) | Report damage, a loss or a problem |
| [`POST /incidents/{id}/status`](rest-plugins.md#post-incidentsidstatus) | Change an incident’s status |
| [`POST /incidents/{id}/part`](rest-plugins.md#post-incidentsidpart) | Say which part is broken |
| [`POST /incidents/{id}/notes`](rest-plugins.md#post-incidentsidnotes) | Add a note to an incident |
| [`POST /incidents/{id}/assign`](rest-plugins.md#post-incidentsidassign) | Say who follows an incident up |
| [`POST /incidents/{id}/booking`](rest-plugins.md#post-incidentsidbooking) | Say which booking an incident happened on |
| [`DELETE /incidents/{id}`](rest-plugins.md#delete-incidentsid) | Delete an incident opened by mistake |
| [`POST /repairs/{id}/quote`](rest-plugins.md#post-repairsidquote) | Make a quote from a repair ticket |
| [`POST /repairs/{id}/order`](rest-plugins.md#post-repairsidorder) | Make a purchase order from a repair ticket |
| [`POST /incidents/{id}/repairs`](rest-plugins.md#post-incidentsidrepairs) | Open a repair ticket |
| [`PATCH /repairs/{id}`](rest-plugins.md#patch-repairsid) | Change a repair ticket |
| [`POST /repairs/{id}/status`](rest-plugins.md#post-repairsidstatus) | Move a repair ticket on |
| [`POST /repairs/{id}/charge`](rest-plugins.md#post-repairsidcharge) | Put a repair on the booking’s invoice |

**[What is owed for gear](rest-plugins.md#what-is-owed-for-gear)**

| Address | What it does |
| --- | --- |
| [`GET /owed`](rest-plugins.md#get-owed) | What is owed for lost and damaged gear |
| [`POST /incidents/{id}/owed`](rest-plugins.md#post-incidentsidowed) | Write down who pays for an incident |
| [`POST /owed/{id}/payments`](rest-plugins.md#post-owedidpayments) | Record a payment for gear |
| [`POST /owed/{id}/settle`](rest-plugins.md#post-owedidsettle) | Settle what is owed without a payment |
| [`POST /owed/{id}/give-back`](rest-plugins.md#post-owedidgive-back) | Record money given back for gear |
| [`POST /owed/{id}/reopen`](rest-plugins.md#post-owedidreopen) | Open again what was settled by mistake |

**[Gear somebody keeps](rest-plugins.md#gear-somebody-keeps)**

| Address | What it does |
| --- | --- |
| [`GET /long-loans`](rest-plugins.md#get-long-loans) | Loans with no end date, and long ones |
| [`POST /long-loans/{id}/seen`](rest-plugins.md#post-long-loansidseen) | Say the gear was seen |
| [`POST /long-loans/{id}/ask`](rest-plugins.md#post-long-loansidask) | Ask now whether they still have it |

**[Notes between shifts](rest-plugins.md#notes-between-shifts)**

| Address | What it does |
| --- | --- |
| [`GET /shift-notes`](rest-plugins.md#get-shift-notes) | The notes that are up now |
| [`POST /shift-notes`](rest-plugins.md#post-shift-notes) | Leave a note for the next person |
| [`POST /shift-notes/{id}/done`](rest-plugins.md#post-shift-notesiddone) | Tick a note done |
| [`POST /shift-notes/{id}/read`](rest-plugins.md#post-shift-notesidread) | Say you have read a note |

**[One message to many people](rest-plugins.md#one-message-to-many-people)**

| Address | What it does |
| --- | --- |
| [`GET /group-emails`](rest-plugins.md#get-group-emails) | The last 50 messages to a group |
| [`POST /group-emails`](rest-plugins.md#post-group-emails) | Write a message to a group |
| [`POST /group-emails/{id}/send`](rest-plugins.md#post-group-emailsidsend) | Send a message to its group |
| [`POST /group-emails/{id}/stop`](rest-plugins.md#post-group-emailsidstop) | Stop a message part of the way |

**[Keeping a copy](#keeping-a-copy)**

| Address | What it does |
| --- | --- |
| [`GET /deleted`](#get-deleted) | What was deleted |

**[Set-up](#set-up)**

| Address | What it does |
| --- | --- |
| [`GET /setup`](#get-setup) | How the program is set up |
| [`GET /setup/questions`](#get-setupquestions) | Questions about how the place works |
| [`POST /setup/suggestions`](#post-setupsuggestions) | Suggest changes to the set-up |
| [`GET /setup/suggestions/{id}`](#get-setupsuggestionsid) | What became of a suggestion |

**[Shapes](rest-shapes.md#shapes)**: every field of what is sent and answered.

## Starting and signing in

What an app or a program asks first.

### `GET /` (the address itself)

What this address is. The program’s name, time zone and words, whether people can sign in from an app, and where the OpenAPI document is. The first thing an app asks when someone gives it an address.

- **Needs:** No key.
- **Answers:** 200 with [About](rest-shapes.md#about).
- **Refuses with:** nothing of its own.

```http
GET /api/v1
```

200 OK

```json
{
  "api": "v1",
  "program": {
    "name": "Example Rentals",
    "time_zone": "America/Los_Angeles",
    "words": {
      "borrower": "Borrower",
      "borrowers": "Borrowers",
      "staff": "Staff",
      "room": "Equipment room",
      "booking": "Booking",
      "bookings": "Bookings",
      "gear": "Gear"
    }
  },
  "sign_in": { "app": true },
  "openapi": "https://gear.example.org/api/v1/openapi.json",
  "assistants": "https://gear.example.org/api/v1/mcp"
}
```

### `GET /openapi.json`

This document.

- **Needs:** No key.
- **Answers:** 200 with [OpenApi](rest-shapes.md#openapi).
- **Refuses with:** nothing of its own.

```http
GET /api/v1/openapi.json
```

200 OK

```json
{
  "openapi": "3.0.3",
  "info": { "title": "CineCheck API", "version": "1" },
  "servers": [{ "url": "https://gear.example.org/api/v1" }],
  "paths": {
    "/sign-out": {
      "post": {
        "operationId": "signOut",
        "summary": "Sign this app out",
        "description": "For an app’s token: it stops working at once. An API key is turned off by an administrator instead.",
        "security": [{ "key": [] }],
        "responses": {
          "200": {
            "description": "Sign this app out",
            "content": { "application/json": { "schema": { "$ref": "#/components/schemas/SignedOut" } } }
          },
          "401": {
            "description": "No key or token, or one that isn’t valid (turned off, signed out or mistyped).",
            "content": { "application/json": { "schema": { "$ref": "#/components/schemas/Error" } } }
          },
          "403": {
            "description": "The key doesn’t have the scope this needs, or the person’s role doesn’t allow it.",
            "content": { "application/json": { "schema": { "$ref": "#/components/schemas/Error" } } }
          },
          "409": {
            "description": "Refused by the program’s rules (not free, a hold, gear out), or already done or under way.",
            "content": { "application/json": { "schema": { "$ref": "#/components/schemas/Error" } } }
          },
          "429": {
            "description": "Too many requests for this key: wait `Retry-After` seconds.",
            "content": { "application/json": { "schema": { "$ref": "#/components/schemas/Error" } } }
          }
        }
      }
    }
  }
}
```

Shown with one address and without its shapes: the whole document is long.

### `POST /connect`

Sign a person in from an app. Exchange the code someone made under “Connect a phone” for a token of the app’s own, once. Send the token as a key is sent. Everything it does is done as that person, with what their role allows. It ends when it isn’t used for 90 days, or when they or an administrator sign it out.

- **Needs:** No key.
- **Answers:** 201 with [Connected](rest-shapes.md#connected).
- **Refuses with:** 400, 403, 429.

The body (`Connect`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `code` | text | yes | As shown under “Connect a phone”; capitals and the dash don’t matter. At most 40 characters. |
| `device` | text | yes | What this app or phone is called, so the person can tell it from their others. At most 60 characters. |

```http
POST /api/v1/connect
{ "code": "7KQMR-2XWPA", "device": "Sam’s phone" }
```

201 Created

```json
{
  "token": "cca_…",
  "expires_at": "2027-03-10T17:00:00.000Z",
  "person": {
    "id": 1,
    "name": "Sam Rivera",
    "role": "Administrator",
    "device": "Sam’s phone",
    "permissions": ["bookings", "allow_once"]
  }
}
```

`permissions` had 39; two are shown.

### `POST /sign-out`

Sign this app out. For an app’s token: it stops working at once. An API key is turned off by an administrator instead. An API key is refused with 409: it isn’t an app.

- **Needs:** Any key, or a person signed in from an app.
- **Answers:** 200 with [SignedOut](rest-shapes.md#signedout).
- **Refuses with:** 401, 403, 409, 429.

```http
POST /api/v1/sign-out
```

200 OK

```json
{ "signed_out": true }
```

### `GET /me`

Who is calling, and the program it is for. The key’s name and scopes, or the person signed in from an app and what their role allows; the program’s name, time zone and words; and the time now.

- **Needs:** Any key, or a person signed in from an app.
- **Answers:** 200 with [Me](rest-shapes.md#me).
- **Refuses with:** 401, 403, 429.

```http
GET /api/v1/me
```

200 OK

```json
{
  "key": { "name": "Booking website", "scopes": ["catalog:read", "catalog:write"] },
  "person": null,
  "program": {
    "name": "Example Rentals",
    "time_zone": "America/Los_Angeles",
    "words": {
      "borrower": "Borrower",
      "borrowers": "Borrowers",
      "staff": "Staff",
      "room": "Equipment room",
      "booking": "Booking",
      "bookings": "Bookings",
      "gear": "Gear"
    }
  },
  "now": "2026-12-10T17:00:00.000Z"
}
```

`scopes` had 121; two are shown.

## Your own Home

For an app a person signed in to: their own Home, its widgets and arranging it. An API key has none.

### `GET /home`

Your Home. For a person signed in from an app: the widgets on their own Home, in order, with what each shows now, and their shortcuts. An API key is refused with 409: a Home belongs to a person.

- **Needs:** Any key, or a person signed in from an app.
- **Answers:** 200 with [Home](rest-shapes.md#home).
- **Refuses with:** 401, 403, 409, 429.

```http
GET /api/v1/home
```

200 OK

```json
{
  "own": false,
  "widgets": [
    {
      "id": "a1",
      "key": "core.shortcuts",
      "title": "Shortcuts",
      "size": "full",
      "choice": null,
      "text": "",
      "body": {},
      "failed": false
    },
    {
      "id": "a3",
      "key": "core.attention",
      "title": "Needs attention",
      "size": "full",
      "choice": null,
      "text": "",
      "body": { "away": true, "empty": "Nothing needs attention." },
      "failed": false
    }
  ],
  "shortcuts": [
    { "href": "/admin/bookings", "label": "Bookings", "icon": "bookings" },
    { "href": "/admin/who", "label": "Who has what", "icon": "who" }
  ]
}
```

`widgets` had 5; two are shown. `shortcuts` had 8; two are shown.

### `GET /home/widgets`

What you may put on your Home. The widgets, and the pages that can be a shortcut: only those the person’s role may open. An API key is refused with 409: a Home belongs to a person.

- **Needs:** Any key, or a person signed in from an app.
- **Answers:** 200 with [HomeOffers](rest-shapes.md#homeoffers).
- **Refuses with:** 401, 403, 409, 429.

```http
GET /api/v1/home/widgets
```

200 OK

```json
{
  "widgets": [
    {
      "key": "core.shortcuts",
      "title": "Shortcuts",
      "about": "The pages you open most, one press away. You choose which.",
      "group": "general",
      "icon": "bolt",
      "sizes": ["full", "half"],
      "choices": []
    },
    {
      "key": "core.counts",
      "title": "The day in numbers",
      "about": "How many pick up today, are due back today, and are late.",
      "group": "counter",
      "icon": "today",
      "sizes": ["full", "half"],
      "choices": []
    }
  ],
  "pages": [
    { "href": "/admin/bookings/new", "label": "New booking", "icon": "plus" },
    { "href": "/admin/borrowers/new", "label": "Add a borrower", "icon": "people" }
  ]
}
```

`widgets` had 37; two are shown. `pages` had 87; two are shown.

### `GET /home/widget`

What one widget shows now. On their Home or not, so an app can show one on a phone’s own home screen. An API key is refused with 409: a Home belongs to a person.

- **Needs:** Any key, or a person signed in from an app.
- **Answers:** 200 with [HomeWidgetNow](rest-shapes.md#homewidgetnow).
- **Refuses with:** 400, 401, 403, 409, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `key` | text | yes | The widget’s key, like `core.pickups`. |
| `choice` | text |  | One of its choices. Left out: the first. |
| `size` | `sixth`, `quarter`, `third`, `half`, `full` |  | A wider one lists more rows. |

```http
GET /api/v1/home/widget?key=core.pickups&choice=week&size=half
```

200 OK

```json
{
  "key": "core.pickups",
  "title": "Picking up",
  "body": {
    "title": "Picking up in the next 7 days (1)",
    "empty": "Nobody is picking up in the next 7 days.",
    "rows": [
      {
        "ref": "#1",
        "text": "Jordan Lee (sample)",
        "href": "/admin/bookings/1",
        "note": "Thu, Dec 10, 9 AM",
        "print": {
          "href": "/admin/bookings/1/list.pdf?kind=pull",
          "label": "Pull list for #1 Jordan Lee (sample)"
        }
      }
    ],
    "links": []
  },
  "failed": false
}
```

### `PATCH /home`

Arrange your Home. One step at a time, the steps Home’s own Edit has. It answers the Home as it is afterwards.

- **Needs:** Any key, or a person signed in from an app.
- **Answers:** 200 with [Home](rest-shapes.md#home).
- **Refuses with:** 400, 401, 403, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`HomeStep`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `do` | `add`, `remove`, `earlier`, `later`, `place`, `size`, `choose`, `words`, `shortcut_add`, `shortcut_remove`, `shortcut_earlier`, `shortcut_later`, `shortcut_place`, `shortcut_reset`, `reset`, `first`, `first_reset` | yes | What to do. `first` makes this Home the one everybody without their own starts from and `first_reset` takes that back; both need the right to change settings. |
| `id` | text |  | The widget on this Home: for `remove`, `earlier`, `later`, `place`, `size`, `choose` and `words`. |
| `key` | text |  | Which widget to add. |
| `size` | text |  |  |
| `choice` | text |  |  |
| `text` | text |  | A note’s or a heading’s words. |
| `before` | text |  | With `place`, the widget’s id (or the shortcut’s page) to go before. Left out: to the end. |
| `href` | text |  | The page, for the shortcut steps. |

```http
PATCH /api/v1/home
{ "do": "add", "key": "core.gear", "size": "half" }
```

200 OK

```json
{
  "own": true,
  "widgets": [
    {
      "id": "a1",
      "key": "core.shortcuts",
      "title": "Shortcuts",
      "size": "full",
      "choice": null,
      "text": "",
      "body": {},
      "failed": false
    },
    {
      "id": "a3",
      "key": "core.attention",
      "title": "Needs attention",
      "size": "full",
      "choice": null,
      "text": "",
      "body": { "away": true, "empty": "Nothing needs attention." },
      "failed": false
    }
  ],
  "shortcuts": [
    { "href": "/admin/bookings", "label": "Bookings", "icon": "bookings" },
    { "href": "/admin/who", "label": "Who has what", "icon": "who" }
  ]
}
```

`widgets` had 6; two are shown. `shortcuts` had 8; two are shown.

## Your own fields and details

What is kept on a record beyond the basics: your own fields, and those plugins add.

### `GET /models/{id}/details`

A model’s value, purchase and other details. The program’s own fields and each installed plugin’s, with their labels, as the model’s page shows them.

- **Needs:** A key with `details:read`, or a person signed in from an app.
- **Answers:** 200 with [Details](rest-shapes.md#details).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The model. |

```http
GET /api/v1/models/1/details
```

200 OK

```json
{
  "fields": [
    { "key": "f_core__brand", "label": "Brand", "group": "Basics", "value": "", "shown": "" },
    { "key": "f_core__value", "label": "Value", "group": "Basics", "value": "", "shown": "" },
    {
      "key": "f_pricing__day_rate",
      "label": "Day rate (USD)",
      "group": "Pricing and invoices",
      "value": "250.00",
      "shown": "$250.00"
    },
    {
      "key": "f_storefront__online",
      "label": "On the shop",
      "group": "Storefront",
      "value": "yes",
      "shown": "Yes"
    }
  ]
}
```

### `PATCH /models/{id}/details`

Set a detail of a model. One of your own fields, or an installed plugin’s. What its page would refuse is refused here.

- **Needs:** A key with `details:write`, or a person whose role allows `catalog`.
- **Answers:** 200 with [Details](rest-shapes.md#details).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The model. |

The body (`SetDetail`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `field` | text | yes | Its name, like Brand, or its `key`. |
| `value` | text |  | As a person types it: money as 250.00, a date as 2026-12-10, yes or no. Empty: emptied. At most 2000 characters. |

```http
PATCH /api/v1/models/3/details
{ "field": "How it is packed", "value": "Two in each case" }
```

200 OK

```json
{
  "fields": [
    { "key": "f_core__brand", "label": "Brand", "group": "Basics", "value": "", "shown": "" },
    { "key": "f_core__value", "label": "Value", "group": "Basics", "value": "", "shown": "" }
  ]
}
```

`fields` had 8; two are shown.

### `PATCH /items/{id}/details`

Set a detail of an item. One of your own fields, or an installed plugin’s. What its page would refuse is refused here.

- **Needs:** A key with `details:write`, or a person whose role allows `catalog`.
- **Answers:** 200 with [Details](rest-shapes.md#details).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The item. |

The body (`SetDetail`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `field` | text | yes | Its name, like Brand, or its `key`. |
| `value` | text |  | As a person types it: money as 250.00, a date as 2026-12-10, yes or no. Empty: emptied. At most 2000 characters. |

```http
PATCH /api/v1/items/19/details
{ "field": "Bought from", "value": "Harbor Supply" }
```

200 OK

```json
{
  "fields": [
    { "key": "f_core__value", "label": "Value", "group": "Basics", "value": "", "shown": "" },
    {
      "key": "f_core__purchased",
      "label": "Purchase date",
      "group": "Basics",
      "value": "",
      "shown": ""
    }
  ]
}
```

`fields` had 5; two are shown.

### `GET /kit-models/{id}/details`

A kit model’s other details. Your own fields and each installed plugin’s, with their labels, as the kit model’s page shows them.

- **Needs:** A key with `details:read`, or a person signed in from an app.
- **Answers:** 200 with [Details](rest-shapes.md#details).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The kit model. |

```http
GET /api/v1/kit-models/1/details
```

200 OK

```json
{
  "fields": [
    { "key": "f_core__value", "label": "Value", "group": "Basics", "value": "", "shown": "" },
    {
      "key": "f_custom__fits_in",
      "label": "Fits in",
      "group": "More details",
      "value": "A hatchback",
      "shown": "A hatchback"
    }
  ]
}
```

`fields` had 7; two are shown.

### `PATCH /kit-models/{id}/details`

Set a detail of a kit model. One of your own fields, or an installed plugin’s. What its page would refuse is refused here.

- **Needs:** A key with `details:write`, or a person whose role allows `catalog`.
- **Answers:** 200 with [Details](rest-shapes.md#details).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The kit model. |

The body (`SetDetail`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `field` | text | yes | Its name, like Brand, or its `key`. |
| `value` | text |  | As a person types it: money as 250.00, a date as 2026-12-10, yes or no. Empty: emptied. At most 2000 characters. |

```http
PATCH /api/v1/kit-models/1/details
{ "field": "Fits in", "value": "A hatchback" }
```

200 OK

```json
{
  "fields": [
    { "key": "f_core__value", "label": "Value", "group": "Basics", "value": "", "shown": "" },
    {
      "key": "f_custom__fits_in",
      "label": "Fits in",
      "group": "More details",
      "value": "A hatchback",
      "shown": "A hatchback"
    }
  ]
}
```

`fields` had 7; two are shown.

### `GET /borrowers/{id}/details`

A borrower’s other details. Your own fields and each installed plugin’s, with their labels, as the borrower’s page shows them.

- **Needs:** A key with `borrowers:read`, or a person whose role allows `borrowers`.
- **Answers:** 200 with [Details](rest-shapes.md#details).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The borrower. |

```http
GET /api/v1/borrowers/2/details
```

200 OK

```json
{
  "fields": [
    {
      "key": "f_custom__department",
      "label": "Department",
      "group": "More details",
      "value": "Lighting",
      "shown": "Lighting"
    }
  ]
}
```

### `PATCH /borrowers/{id}/details`

Set a detail of a borrower. One of your own fields, or an installed plugin’s. What its page would refuse is refused here.

- **Needs:** A key with `borrowers:write`, or a person whose role allows `borrowers`.
- **Answers:** 200 with [Details](rest-shapes.md#details).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The borrower. |

The body (`SetDetail`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `field` | text | yes | Its name, like Brand, or its `key`. |
| `value` | text |  | As a person types it: money as 250.00, a date as 2026-12-10, yes or no. Empty: emptied. At most 2000 characters. |

```http
PATCH /api/v1/borrowers/2/details
{ "field": "Department", "value": "Lighting" }
```

200 OK

```json
{
  "fields": [
    {
      "key": "f_custom__department",
      "label": "Department",
      "group": "More details",
      "value": "Lighting",
      "shown": "Lighting"
    }
  ]
}
```

### `GET /detail-fields`

The details that can be kept on a record. Your own fields and each installed plugin’s: what they are called and what they take.

- **Needs:** Any key, or a person signed in from an app.
- **Answers:** 200 with [DetailFieldList](rest-shapes.md#detailfieldlist).
- **Refuses with:** 400, 401, 403, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `on` | `model`, `kit_model`, `item`, `borrower` |  | Only those of this kind of record. |

```http
GET /api/v1/detail-fields?on=item
```

200 OK

```json
{
  "data": [
    {
      "key": "f_core__value",
      "on": "item",
      "label": "Value",
      "group": "Basics",
      "type": "money",
      "choices": []
    },
    {
      "key": "f_core__purchased",
      "on": "item",
      "label": "Purchase date",
      "group": "Basics",
      "type": "date",
      "choices": []
    }
  ]
}
```

`data` had 5; two are shown.

### `GET /items/{id}/details`

An item’s value, purchase and other details. The program’s own fields and each installed plugin’s, with their labels, as the item’s page shows them.

- **Needs:** A key with `details:read`, or a person signed in from an app.
- **Answers:** 200 with [Details](rest-shapes.md#details).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The item. |

```http
GET /api/v1/items/19/details
```

200 OK

```json
{
  "fields": [
    { "key": "f_core__value", "label": "Value", "group": "Basics", "value": "", "shown": "" },
    {
      "key": "f_core__purchased",
      "label": "Purchase date",
      "group": "Basics",
      "value": "",
      "shown": ""
    },
    {
      "key": "f_core__purchase_price",
      "label": "Purchase price",
      "group": "Basics",
      "value": "",
      "shown": ""
    },
    {
      "key": "f_core__purchase_ref",
      "label": "Purchase reference",
      "group": "Basics",
      "value": "",
      "shown": ""
    }
  ]
}
```

## Whole spreadsheets

The app’s spreadsheets, as a CSV or an Excel file.

### `GET /sheets`

A spreadsheet of everything. As the Spreadsheets page exports it. Borrowers and bookings need `sheets:people` as well.

- **Needs:** A key with `sheets:read`, or a person whose role allows `reports`.
- **Answers:** 200 with [Paper](rest-shapes.md#paper).
- **Refuses with:** 400, 401, 403, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `sheet` | `categories`, `models`, `kit_models`, `kits`, `items`, `borrowers`, `bookings` | yes | Which one. |
| `file` | `csv`, `xlsx` |  | csv, which can be changed and brought back in, or xlsx for Excel. Left out: xlsx. |

```http
GET /api/v1/sheets?sheet=categories&file=csv
```

200 OK

```json
{
  "filename": "categories-2026-12-10.csv",
  "base64": "77u/bmFtZQ0KQ2FtZXJhcw0KRWZmZWN0cw0KR3JpcA0KTGVuc2VzDQpMaWdodGluZw0KUG93ZXINClNvdW5kDQpUb29scw0KVmVoaWNsZXMNCg=="
}
```

## Short of gear

Reserved bookings that can’t be filled any more, because something broke, was lost or came back late.

### `GET /items/{id}/short-without`

Which bookings would be short without an item. Before one is sold, lent for good or sent away. Nothing changes.

- **Needs:** A key with `catalog:read`, or a person signed in from an app.
- **Answers:** 200 with [ShortWithout](rest-shapes.md#shortwithout).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The item. |

```http
GET /api/v1/items/32/short-without
```

200 OK

```json
{
  "bookings": [
    {
      "booking_id": 24,
      "borrower": "Ada Park",
      "gear": "LED panel kit",
      "needs": 12,
      "free": 11,
      "pickup_at": "2027-03-04T01:00:00.000Z",
      "return_at": "2027-03-05T01:00:00.000Z"
    }
  ]
}
```

### `GET /shortages`

What reserved bookings are short of. Each line that can’t be filled with what there is: something is lost, in maintenance or not back yet. Looked at now, by pickup. `soon` is a pickup within a day.

- **Needs:** A key with `bookings:read`, or a person signed in from an app.
- **Answers:** 200 with [Shortages](rest-shapes.md#shortages).
- **Refuses with:** 401, 403, 429.

```http
GET /api/v1/shortages
```

200 OK

```json
{
  "shortages": [
    {
      "booking_id": 24,
      "borrower_id": 2,
      "borrower": "Ada Park",
      "gear": "LED panel kit",
      "model_id": 3,
      "option_id": null,
      "kit_model_id": null,
      "needs": 12,
      "free": 11,
      "pickup_at": "2027-03-04T01:00:00.000Z",
      "return_at": "2027-03-05T01:00:00.000Z",
      "soon": false
    }
  ]
}
```

### `GET /bookings/{id}/short`

What a booking is short of, and what would work. For each thing short: gear like it that is free then, and when there would be enough. Nothing short: both lists are empty.

- **Needs:** A key with `bookings:read`, or a person signed in from an app.
- **Answers:** 200 with [WaysOut](rest-shapes.md#waysout).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The booking. |

```http
GET /api/v1/bookings/24/short
```

200 OK

```json
{
  "shortages": [
    {
      "booking_id": 24,
      "borrower_id": 2,
      "borrower": "Ada Park",
      "gear": "LED panel kit",
      "model_id": 3,
      "option_id": null,
      "kit_model_id": null,
      "needs": 12,
      "free": 11,
      "pickup_at": "2027-03-04T01:00:00.000Z",
      "return_at": "2027-03-05T01:00:00.000Z",
      "soon": false
    }
  ],
  "instead": [{ "name": "LED panel kit", "like": [], "next": null }]
}
```

## Labels

Printing them as a PDF, and the designs they print with.

### `GET /label-formats`

What labels can be printed on, and how. The label stocks, the ready-made looks with their switches, and every field a design’s words can hold, your own fields and the plugins’ among them.

- **Needs:** A key with `catalog:read`, or a person whose role allows `labels`.
- **Answers:** 200 with [LabelChoices](rest-shapes.md#labelchoices).
- **Refuses with:** 401, 403, 429.

```http
GET /api/v1/label-formats
```

200 OK

```json
{
  "formats": [
    {
      "id": "sheet30",
      "name": "US Letter sheet of 30 (2.625 × 1 in, like Avery 5160)",
      "width_in": 2.625,
      "height_in": 1,
      "per_page": 30,
      "sheet": true,
      "dpi": null
    },
    {
      "id": "roll2x1",
      "name": "Roll of 2 × 1 in labels",
      "width_in": 2,
      "height_in": 1,
      "per_page": 1,
      "sheet": false,
      "dpi": null
    }
  ],
  "looks": [
    {
      "id": "look:classic",
      "name": "Classic",
      "about": "The code to scan on one side, the words on the other.",
      "shows": ["name", "code"],
      "can_show": ["logo", "name"]
    },
    {
      "id": "look:large",
      "name": "Large code",
      "about": "As big a code to scan as fits. For a label read from a cart or a shelf.",
      "shows": ["name", "code"],
      "can_show": ["logo", "name"]
    }
  ],
  "fields": [
    { "key": "name", "label": "Item name", "group": "This piece" },
    { "key": "code", "label": "Label code", "group": "This piece" }
  ]
}
```

`looks` had 6; two are shown. `shows` had 5; two are shown. `can_show` had 6; two are shown. `can_show` had 6; two are shown. `fields` had 24; two are shown.

### `POST /labels`

Print labels as a PDF. For items and kits, or everything on the print list. `lost` names each label that loses something and what: look at it before you print. With `try` nothing comes off the print list and nothing is logged.

- **Needs:** A key with `catalog:write`, or a person whose role allows `labels`.
- **Answers:** 200 with [LabelsPdf](rest-shapes.md#labelspdf).
- **Refuses with:** 400, 401, 403, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`PrintLabels`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `item_ids` | list of whole number |  | At most 1000. |
| `kit_ids` | list of whole number |  | At most 1000. |
| `waiting` | yes or no |  | Everything on the print list, in place of ids. |
| `format` | text |  | The label stock, from `/label-formats`. `sheet30` when left out. |
| `design` | text |  | `usual` (what prints by itself), a design’s number, or a ready-made look like `look:classic`. `usual` when left out. |
| `template` | object |  | A drawing to use this once, in place of `design`. As in `/label-designs`. |
| `template.elements` | list of object |  | At most 40. |
| `template.from` | object |  | The ready-made look it came from, with its switches. Left out for one drawn from nothing. |
| `fit` | yes or no |  | Smaller letters where something would be cut. |
| `skip` | whole number |  | Labels already used on the first sheet or row. 0 to 299. |
| `try` | yes or no |  | Only to see: what is lost, and the PDF. |

```http
POST /api/v1/labels
{ "item_ids": [25], "kit_ids": [1], "format": "sheet30", "skip": 2, "try": true }
```

200 OK

```json
{ "count": 2, "lost": [], "filename": "labels.pdf", "base64": "JVBERi0xLjcKJeLjz9MK…" }
```

### `GET /items/{id}/label`

An item’s label as a PDF. Only to look at or to send on: it stays on the print list.

- **Needs:** A key with `catalog:read`, or a person whose role allows `labels`.
- **Answers:** 200 with [LabelsPdf](rest-shapes.md#labelspdf).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The item. |
| `format` | text |  | The label stock, from `/label-formats`. `sheet30` when left out. |
| `design` | text |  | `usual` (what prints by itself), a design’s number, or a ready-made look like `look:classic`. `usual` when left out. |
| `fit` | `true`, `false` |  | Smaller letters where something would be cut. |

```http
GET /api/v1/items/25/label
```

200 OK

```json
{ "count": 1, "lost": [], "filename": "labels.pdf", "base64": "JVBERi0xLjcKJeLjz9MK…" }
```

### `GET /kits/{id}/label`

A kit’s label as a PDF. Only to look at or to send on: it stays on the print list. The look `look:case` lists what is in the kit.

- **Needs:** A key with `catalog:read`, or a person whose role allows `labels`.
- **Answers:** 200 with [LabelsPdf](rest-shapes.md#labelspdf).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The kit. |
| `format` | text |  | The label stock, from `/label-formats`. `sheet30` when left out. |
| `design` | text |  | `usual` (what prints by itself), a design’s number, or a ready-made look like `look:classic`. `usual` when left out. |
| `fit` | `true`, `false` |  | Smaller letters where something would be cut. |

```http
GET /api/v1/kits/1/label?format=roll2x1&design=look:case
```

200 OK

```json
{ "count": 1, "lost": [], "filename": "labels.pdf", "base64": "JVBERi0xLjcKJeLjz9MK…" }
```

### `GET /label-designs`

List label designs. The ones made here, for every size of label. `is_default`: it prints by itself for its kind of gear.

- **Needs:** A key with `catalog:read`, or a person whose role allows `labels`.
- **Answers:** 200 with [LabelDesigns](rest-shapes.md#labeldesigns).
- **Refuses with:** 401, 403, 429.

```http
GET /api/v1/label-designs
```

200 OK

```json
{
  "designs": [
    {
      "id": 1,
      "name": "Big code, for cables",
      "format": "sheet30",
      "kind": "item",
      "is_default": true,
      "updated_at": "2026-12-10T17:00:00.000Z",
      "look": "large",
      "template": {
        "elements": [
          { "type": "qr", "x": 0.07, "y": 0.07, "size": 0.86, "part": "qr" },
          {
            "type": "text",
            "x": 1,
            "y": 0.124,
            "w": 1.555,
            "h": 0.55,
            "text": "{{name}}",
            "size": 15.1,
            "font": "outfit",
            "weight": 700,
            "align": "left",
            "rot": 0,
            "fit": "wrap",
            "part": "name"
          },
          {
            "type": "text",
            "x": 1,
            "y": 0.674,
            "w": 1.555,
            "h": 0.203,
            "text": "S/N {{serial}}",
            "size": 12.5,
            "font": "outfit",
            "weight": 600,
            "align": "left",
            "rot": 0,
            "fit": "shrink",
            "part": "serial"
          }
        ],
        "from": {
          "look": "large",
          "on": {
            "logo": false,
            "name": true,
            "code": false,
            "serial": true,
            "kit": false,
            "program": false,
            "qr": false
          },
          "words": "auto",
          "size": "large"
        }
      },
      "warnings": []
    }
  ]
}
```

### `POST /label-designs`

Make a label design. From a ready-made `look` and its switches, or drawn piece by piece in `template`. It needs a QR code or stripes. As the default it takes the place of the one before it.

- **Needs:** A key with `catalog:write`, or a person whose role allows `settings`.
- **Answers:** 201 with [LabelDesign](rest-shapes.md#labeldesign).
- **Refuses with:** 400, 401, 403, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`NewLabelDesign`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text | yes | At most 60 characters. |
| `format` | text |  | The label stock, from `/label-formats`. `sheet30` when left out. |
| `kind` | `any`, `item`, `kit`, `counted`, `blank` |  | The labels it is for. any: every label. |
| `is_default` | yes or no |  | Whether it prints by itself for that kind. |
| `look` | `classic`, `large`, `name`, `code`, `case`, `stripes` |  | A ready-made look. Laid out for the size of label. |
| `shows` | list of `logo`, `name`, `code`, `serial`, `kit`, `program`, `qr` |  | What the look shows. Its own choice when left out. |
| `words` | `auto`, `right`, `left`, `under` |  | Where a look’s words go. |
| `code_size` | `small`, `medium`, `large` |  | How big a look’s code to scan is. |
| `template` | object |  | What is drawn, back to front: `elements`, each with its `type` (qr, stripes, text, box, image, items) and its place in inches. Text holds fields like `{{name}}`. What doesn’t fit the label is moved onto it. |
| `template.elements` | list of object |  | At most 40. |
| `template.from` | object |  | The ready-made look it came from, with its switches. Left out for one drawn from nothing. |

```http
POST /api/v1/label-designs
{
  "name": "Big code",
  "kind": "item",
  "look": "large",
  "shows": ["name", "serial"],
  "is_default": true
}
```

201 Created

```json
{
  "id": 1,
  "name": "Big code",
  "format": "sheet30",
  "kind": "item",
  "is_default": true,
  "updated_at": "2026-12-10T17:00:00.000Z",
  "look": "large",
  "template": {
    "elements": [
      { "type": "qr", "x": 0.07, "y": 0.07, "size": 0.86, "part": "qr" },
      {
        "type": "text",
        "x": 1,
        "y": 0.124,
        "w": 1.555,
        "h": 0.55,
        "text": "{{name}}",
        "size": 15.1,
        "font": "outfit",
        "weight": 700,
        "align": "left",
        "rot": 0,
        "fit": "wrap",
        "part": "name"
      },
      {
        "type": "text",
        "x": 1,
        "y": 0.674,
        "w": 1.555,
        "h": 0.203,
        "text": "S/N {{serial}}",
        "size": 12.5,
        "font": "outfit",
        "weight": 600,
        "align": "left",
        "rot": 0,
        "fit": "shrink",
        "part": "serial"
      }
    ],
    "from": {
      "look": "large",
      "on": {
        "logo": false,
        "name": true,
        "code": false,
        "serial": true,
        "kit": false,
        "program": false,
        "qr": false
      },
      "words": "auto",
      "size": "large"
    }
  },
  "warnings": []
}
```

### `PATCH /label-designs/{id}`

Change a label design. Only what you send changes. Its size of label stays.

- **Needs:** A key with `catalog:write`, or a person whose role allows `settings`.
- **Answers:** 200 with [LabelDesign](rest-shapes.md#labeldesign).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The design. |

The body (`LabelDesignChanges`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text |  | At most 60 characters. |
| `kind` | `any`, `item`, `kit`, `counted`, `blank` |  | The labels it is for. any: every label. |
| `is_default` | yes or no |  | Whether it prints by itself for that kind. |
| `look` | `classic`, `large`, `name`, `code`, `case`, `stripes` |  | A ready-made look. Laid out for the size of label. |
| `shows` | list of `logo`, `name`, `code`, `serial`, `kit`, `program`, `qr` |  | What the look shows. Its own choice when left out. |
| `words` | `auto`, `right`, `left`, `under` |  | Where a look’s words go. |
| `code_size` | `small`, `medium`, `large` |  | How big a look’s code to scan is. |
| `template` | object |  | What is drawn, back to front: `elements`, each with its `type` (qr, stripes, text, box, image, items) and its place in inches. Text holds fields like `{{name}}`. What doesn’t fit the label is moved onto it. |
| `template.elements` | list of object |  | At most 40. |
| `template.from` | object |  | The ready-made look it came from, with its switches. Left out for one drawn from nothing. |

```http
PATCH /api/v1/label-designs/1
{ "name": "Big code, for cables" }
```

200 OK

```json
{
  "id": 1,
  "name": "Big code, for cables",
  "format": "sheet30",
  "kind": "item",
  "is_default": true,
  "updated_at": "2026-12-10T17:00:00.000Z",
  "look": "large",
  "template": {
    "elements": [
      { "type": "qr", "x": 0.07, "y": 0.07, "size": 0.86, "part": "qr" },
      {
        "type": "text",
        "x": 1,
        "y": 0.124,
        "w": 1.555,
        "h": 0.55,
        "text": "{{name}}",
        "size": 15.1,
        "font": "outfit",
        "weight": 700,
        "align": "left",
        "rot": 0,
        "fit": "wrap",
        "part": "name"
      },
      {
        "type": "text",
        "x": 1,
        "y": 0.674,
        "w": 1.555,
        "h": 0.203,
        "text": "S/N {{serial}}",
        "size": 12.5,
        "font": "outfit",
        "weight": 600,
        "align": "left",
        "rot": 0,
        "fit": "shrink",
        "part": "serial"
      }
    ],
    "from": {
      "look": "large",
      "on": {
        "logo": false,
        "name": true,
        "code": false,
        "serial": true,
        "kit": false,
        "program": false,
        "qr": false
      },
      "words": "auto",
      "size": "large"
    }
  },
  "warnings": []
}
```

### `DELETE /label-designs/{id}`

Delete a label design. Labels already on gear keep scanning. `instead` says what prints now where it printed by itself.

- **Needs:** A key with `catalog:write`, or a person whose role allows `settings`.
- **Answers:** 200 with [LabelDesignGone](rest-shapes.md#labeldesigngone).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The design. |

```http
DELETE /api/v1/label-designs/1
```

200 OK

```json
{ "deleted": true, "id": 1, "instead": "the built-in layout" }
```

## The catalog

Models, items, kits and how many are free.

### `GET /lookup`

What a scanned code is. An item by its label or one of its other codes, a kit, or counted stock. It changes nothing: checking out and in are their own addresses.

- **Needs:** A key with `catalog:read`, or a person signed in from an app.
- **Answers:** 200 with [Found](rest-shapes.md#found).
- **Refuses with:** 400, 401, 403, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `code` | text | yes | The code as it was scanned or typed. |

```http
GET /api/v1/lookup?code=AA1019
```

200 OK

```json
{
  "kind": "item",
  "item": {
    "id": 19,
    "code": "AA1019",
    "model_id": 3,
    "model": "LED panel kit",
    "option_id": null,
    "serial": "LP-101",
    "status": "in_service",
    "kit_id": null,
    "location": "Shelf A3",
    "booking_id": null,
    "due_at": null,
    "updated_at": "2026-12-10T17:00:00.000Z",
    "other_codes": ["E28011700000020F0000A103"],
    "tags": [{ "code": "E28011700000020F0000A103", "kind": "rfid", "added_at": "2026-12-10T17:00:00.000Z" }],
    "out": false
  },
  "kit": null,
  "model": null,
  "option_id": null
}
```

### `GET /models`

List models.

- **Needs:** A key with `catalog:read`, or a person signed in from an app.
- **Answers:** 200 with a list of [Model](rest-shapes.md#model).
- **Refuses with:** 400, 401, 403, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `updated_since` | time |  | Only records changed at or after this time, ISO 8601 with a time zone (2026-12-10T09:00:00Z), for incremental sync: note the time before the first page, read every page, and pass that time next run. Deleted records aren’t listed here: `/deleted` lists them. |
| `q` | text |  | Only models whose name has these letters. |
| `category_id` | whole number |  | Only models in this category. |
| `tracking` | `serial`, `bulk` |  | serial: with a label on each piece. bulk: counted. |

```http
GET /api/v1/models?q=panel
```

200 OK

```json
{
  "data": [
    {
      "id": 3,
      "name": "LED panel kit",
      "category": "Lighting",
      "category_id": 3,
      "code": null,
      "picture": {
        "url": "https://gear.example.org/pictures/3-207b6c07f74049ba.jpg",
        "alt": "LED panel kit (sample picture, drawn)"
      },
      "description": "",
      "tracking": "serial",
      "in_service": 8,
      "location": null,
      "options": [],
      "updated_at": "2026-12-10T17:00:00.000Z"
    }
  ],
  "next_after": null
}
```

### `POST /models`

Add a model. With `count` items of it, each with a label code of its own to print; or that many on hand, when `tracking` is `bulk`: counted, without labels of their own. A new category name makes a new category.

- **Needs:** A key with `catalog:write`, or a person whose role allows `catalog`.
- **Answers:** 201 with [Model](rest-shapes.md#model).
- **Refuses with:** 400, 401, 403, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`NewModel`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text | yes | At most 120 characters. |
| `category` | text |  | At most 60 characters. |
| `tracking` | `serial`, `bulk` |  | serial: each piece has its own label. bulk: counted. serial when left out. |
| `count` | whole number |  | At most 200 when each has a label. 0 to 100000. |

```http
POST /api/v1/models
{ "name": "Cordless drill", "category": "Tools", "count": 2 }
```

201 Created

```json
{
  "id": 7,
  "name": "Cordless drill",
  "category": "Tools",
  "category_id": 8,
  "code": null,
  "picture": null,
  "description": "",
  "tracking": "serial",
  "in_service": 2,
  "location": null,
  "options": [],
  "updated_at": "2026-12-10T17:00:00.000Z"
}
```

**Counted, without labels of their own**

```http
POST /api/v1/models
{ "name": "Gaffer tape", "category": "Tools", "tracking": "bulk", "count": 10 }
```

201 Created

```json
{
  "id": 8,
  "name": "Gaffer tape",
  "category": "Tools",
  "category_id": 8,
  "code": "949Y8W",
  "picture": null,
  "description": "",
  "tracking": "bulk",
  "in_service": 10,
  "location": null,
  "options": [],
  "updated_at": "2026-12-10T17:00:00.000Z"
}
```

### `PATCH /models/{id}`

Change a model. Only the fields sent change.

- **Needs:** A key with `catalog:write`, or a person whose role allows `catalog`.
- **Answers:** 200 with [Model](rest-shapes.md#model).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

The body (`ModelChange`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text |  | At most 120 characters. |
| `category` | text |  | By its name. Empty leaves it with none. At most 60 characters. |
| `description` | text |  | At most 2000 characters. |
| `location` | text |  | Where counted stock is kept. A new name makes a new location; empty leaves it with none. Refused for a labeled model. At most 80 characters. |

```http
PATCH /api/v1/models/7
{ "description": "Two batteries and a charger in the case." }
```

200 OK

```json
{
  "id": 7,
  "name": "Cordless drill",
  "category": "Tools",
  "category_id": 8,
  "code": null,
  "picture": null,
  "description": "Two batteries and a charger in the case.",
  "tracking": "serial",
  "in_service": 2,
  "location": null,
  "options": [],
  "updated_at": "2026-12-10T17:00:00.000Z"
}
```

**Where counted stock is kept**

```http
PATCH /api/v1/models/8
{ "location": "Shelf A3" }
```

200 OK

```json
{
  "id": 8,
  "name": "Gaffer tape",
  "category": "Tools",
  "category_id": 8,
  "code": "949Y8W",
  "picture": null,
  "description": "",
  "tracking": "bulk",
  "in_service": 24,
  "location": "Shelf A3",
  "options": [],
  "updated_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /models/{id}/new-items`

Add items to a model. How many, or a serial number for each. Their labels go on the print list, unless they have blank ones on already (`codes`).

- **Needs:** A key with `catalog:write`, or a person whose role allows `catalog`.
- **Answers:** 201 with [ItemsAdded](rest-shapes.md#itemsadded).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The model. |

The body (`NewItems`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `count` | whole number |  | 1 to 200. |
| `serials` | list of text |  | One for each, instead of `count`. At most 200. |
| `codes` | list of text |  | The blank labels that are on them already, one for each, in the same order. At most 200. |
| `option_id` | whole number |  | One option of the model. |

```http
POST /api/v1/models/7/new-items
{ "serials": ["CD-7781"] }
```

201 Created

```json
{ "item_ids": [24] }
```

### `POST /models/{id}/stock`

Set how many are on hand. For counted stock, or one option of it. Never less than are out, or than a booking ahead needs.

- **Needs:** A key with `catalog:write`, or a person whose role allows `catalog`.
- **Answers:** 200 with [Model](rest-shapes.md#model).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The model. |

The body (`StockCount`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `on_hand` | whole number | yes | All there are, those out and in repair included. 0 to 100000. |
| `in_repair` | whole number |  | 0 when left out. 0 to 100000. |
| `option_id` | whole number |  | One option of the model. |

```http
POST /api/v1/models/8/stock
{ "on_hand": 24 }
```

200 OK

```json
{
  "id": 8,
  "name": "Gaffer tape",
  "category": "Tools",
  "category_id": 8,
  "code": "949Y8W",
  "picture": null,
  "description": "",
  "tracking": "bulk",
  "in_service": 24,
  "location": null,
  "options": [],
  "updated_at": "2026-12-10T17:00:00.000Z"
}
```

### `GET /models/{id}`

One model.

- **Needs:** A key with `catalog:read`, or a person signed in from an app.
- **Answers:** 200 with [Model](rest-shapes.md#model).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

```http
GET /api/v1/models/1
```

200 OK

```json
{
  "id": 1,
  "name": "Cinema camera body",
  "category": "Cameras",
  "category_id": 1,
  "code": null,
  "picture": {
    "url": "https://gear.example.org/pictures/2-9fe7a36a77ca7562.jpg",
    "alt": "Cinema camera body (sample picture, drawn)"
  },
  "description": "",
  "tracking": "serial",
  "in_service": 2,
  "location": null,
  "options": [],
  "updated_at": "2026-12-10T17:00:00.000Z"
}
```

### `GET /models/{id}/combine`

What combining another model into this one would move. Nothing is changed. `problem` says why the two can’t be one, or is null.

- **Needs:** A key with `catalog:read`, or a person signed in from an app.
- **Answers:** 200 with [CombinePreview](rest-shapes.md#combinepreview).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The model that stays. |
| `with` | whole number | yes | The one that would go. |

```http
GET /api/v1/models/1/combine?with=9
```

200 OK

```json
{ "problem": null, "moves": [] }
```

### `POST /models/{id}/combine`

Make another model part of this one. For a model that is in the catalog twice. Everything of the other one (its items or its count, bookings past and coming, options, pictures, prices, what plugins keep) becomes this one’s, and the other is deleted; what this one says of itself wins. It can’t be undone.

- **Needs:** A key with `catalog:write`, or a person whose role allows `settings`.
- **Answers:** 200 with [Combined](rest-shapes.md#combined).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The model that stays. |

The body (`Combine`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `with` | whole number | yes | The one that goes: it becomes part of the one in the address. |
| `name` | text |  | What the one is called from now on. Left out: the name it has. At most 120 characters. |

```http
POST /api/v1/models/1/combine
{ "with": 9 }
```

200 OK

```json
{ "id": 1, "name": "Cinema camera body", "moved": 0 }
```

### `GET /categories`

List categories.

- **Needs:** A key with `catalog:read`, or a person signed in from an app.
- **Answers:** 200 with a list of [Category](rest-shapes.md#category).
- **Refuses with:** 400, 401, 403, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |

```http
GET /api/v1/categories?limit=2
```

200 OK

```json
{ "data": [{ "id": 1, "name": "Cameras" }, { "id": 2, "name": "Lenses" }], "next_after": 2 }
```

### `GET /locations`

List locations.

- **Needs:** A key with `catalog:read`, or a person signed in from an app.
- **Answers:** 200 with a list of [Location](rest-shapes.md#location).
- **Refuses with:** 400, 401, 403, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |

```http
GET /api/v1/locations
```

200 OK

```json
{ "data": [{ "id": 1, "name": "Shelf A3", "place": 1 }], "next_after": null }
```

### `PATCH /locations/{id}`

Move a location in the walking order. Puts it at `place` (1 is the first one walked to); the ones after it move along. Pull lists say places in this order.

- **Needs:** A key with `catalog:write`, or a person whose role allows `catalog`.
- **Answers:** 200 with [Location](rest-shapes.md#location).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

The body (`LocationChange`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `place` | whole number | yes | The place to put it at, up to the number of locations. |

```http
PATCH /api/v1/locations/1
{ "place": 1 }
```

200 OK

```json
{ "id": 1, "name": "Shelf A3", "place": 1 }
```

### `GET /items`

List items. Where each item is: out (with the booking it is on and when it is due) or in, and its location.

- **Needs:** A key with `catalog:read`, or a person signed in from an app.
- **Answers:** 200 with a list of [Item](rest-shapes.md#item).
- **Refuses with:** 400, 401, 403, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `updated_since` | time |  | Only records changed at or after this time, ISO 8601 with a time zone (2026-12-10T09:00:00Z), for incremental sync: note the time before the first page, read every page, and pass that time next run. Deleted records aren’t listed here: `/deleted` lists them. |
| `q` | text |  | Only items whose label code, other code, serial number or model name has these letters. |
| `model_id` | whole number |  | Only items of this model. |
| `category_id` | whole number |  | Only items whose model is in this category. |
| `location_id` | whole number |  | Only items kept at this location. |
| `kit` | `in`, `loose` |  | in: only items that are part of a kit. loose: only those that aren’t. |
| `status` | `in_service`, `maintenance`, `retired`, `lost` |  | in_service, maintenance, retired or lost. |
| `where` | `out`, `overdue`, `in` |  | out, overdue (out past its return time) or in. |

```http
GET /api/v1/items?q=LP-10&limit=2
```

200 OK

```json
{
  "data": [
    {
      "id": 19,
      "code": "AA1019",
      "model_id": 3,
      "model": "LED panel kit",
      "option_id": null,
      "serial": "LP-101",
      "status": "in_service",
      "kit_id": null,
      "location": "Shelf A3",
      "booking_id": null,
      "due_at": null,
      "updated_at": "2026-12-10T17:00:00.000Z",
      "other_codes": ["E28011700000020F0000A103"],
      "tags": [
        {
          "code": "E28011700000020F0000A103",
          "kind": "rfid",
          "added_at": "2026-12-10T17:00:00.000Z"
        }
      ],
      "out": false
    },
    {
      "id": 20,
      "code": "AA1020",
      "model_id": 3,
      "model": "LED panel kit",
      "option_id": null,
      "serial": "LP-102",
      "status": "in_service",
      "kit_id": null,
      "location": null,
      "booking_id": null,
      "due_at": null,
      "updated_at": "2026-12-10T17:00:00.000Z",
      "other_codes": ["E28011700000020F0000A104"],
      "tags": [
        {
          "code": "E28011700000020F0000A104",
          "kind": "rfid",
          "added_at": "2026-12-10T17:00:00.000Z"
        }
      ],
      "out": false
    }
  ],
  "next_after": 20
}
```

### `GET /items/{id}`

One item.

- **Needs:** A key with `catalog:read`, or a person signed in from an app.
- **Answers:** 200 with [Item](rest-shapes.md#item).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

```http
GET /api/v1/items/19
```

200 OK

```json
{
  "id": 19,
  "code": "AA1019",
  "model_id": 3,
  "model": "LED panel kit",
  "option_id": null,
  "serial": "LP-101",
  "status": "in_service",
  "kit_id": null,
  "location": "Shelf A3",
  "booking_id": null,
  "due_at": null,
  "updated_at": "2026-12-10T17:00:00.000Z",
  "other_codes": ["E28011700000020F0000A103"],
  "tags": [{ "code": "E28011700000020F0000A103", "kind": "rfid", "added_at": "2026-12-10T17:00:00.000Z" }],
  "out": false
}
```

### `PATCH /items/{id}`

Change an item. Only the fields sent change. An item that is out, or that a booking needs, can’t be taken out of service.

- **Needs:** A key with `catalog:write`, or a person whose role allows `catalog`.
- **Answers:** 200 with [Item](rest-shapes.md#item).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

The body (`ItemChange`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `status` | `in_service`, `maintenance`, `retired`, `lost` |  |  |
| `serial` | text |  | At most 80 characters. |
| `location` | text |  | Where it lives. A new name makes a new location; empty leaves it with none. At most 80 characters. |

```http
PATCH /api/v1/items/19
{ "location": "Shelf A3" }
```

200 OK

```json
{
  "id": 19,
  "code": "AA1019",
  "model_id": 3,
  "model": "LED panel kit",
  "option_id": null,
  "serial": "LP-101",
  "status": "in_service",
  "kit_id": null,
  "location": "Shelf A3",
  "booking_id": null,
  "due_at": null,
  "updated_at": "2026-12-10T17:00:00.000Z",
  "other_codes": ["E28011700000020F0000A103"],
  "tags": [{ "code": "E28011700000020F0000A103", "kind": "rfid", "added_at": "2026-12-10T17:00:00.000Z" }],
  "out": false
}
```

### `POST /items/{id}/duplicate`

Add more items like one. The same model, option and location, each with a label code of its own to print. Serial numbers and notes aren’t copied.

- **Needs:** A key with `catalog:write`, or a person whose role allows `catalog`.
- **Answers:** 201 with [ItemsAdded](rest-shapes.md#itemsadded).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The item they are like. |

The body (`Duplicate`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `count` | whole number |  | How many; 1 when left out. 1 to 50. |

```http
POST /api/v1/items/19/duplicate
{ "count": 2 }
```

201 Created

```json
{ "item_ids": [32, 33] }
```

### `DELETE /items/{id}`

Delete an item that never went out. One that was out before stays for the history: set its status to retired instead.

- **Needs:** A key with `catalog:remove`, or a person whose role allows `catalog`.
- **Answers:** 200 with [Gone](rest-shapes.md#gone).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The item. |

```http
DELETE /api/v1/items/33
```

200 OK

```json
{ "deleted": true, "id": 33 }
```

### `DELETE /models/{id}`

Delete a model that was never booked. It has no items left either.

- **Needs:** A key with `catalog:remove`, or a person whose role allows `catalog`.
- **Answers:** 200 with [Gone](rest-shapes.md#gone).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The model. |

```http
DELETE /api/v1/models/11
```

200 OK

```json
{ "deleted": true, "id": 11 }
```

### `POST /items/{id}/replace`

Put a new item in an old one’s place. The new one gets the old one’s model, option, location and kit, and a label code of its own to print. The old one is retired or lost and keeps its history. One that is out can’t be replaced.

- **Needs:** A key with `catalog:write`, or a person whose role allows `catalog`.
- **Answers:** 201 with [Item](rest-shapes.md#item).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The item that goes. |

The body (`Replace`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `why` | `retired`, `lost` | yes | Worn out or broken, or lost. |
| `serial` | text |  | The new one’s serial number, if it has one. At most 80 characters. |

```http
POST /api/v1/items/26/replace
{ "why": "retired", "serial": "SN-2041" }
```

201 Created

```json
{
  "id": 27,
  "code": "95NNJS",
  "model_id": 9,
  "model": "Field monitor",
  "option_id": null,
  "serial": "SN-2041",
  "status": "in_service",
  "kit_id": null,
  "location": null,
  "booking_id": null,
  "due_at": null,
  "updated_at": "2026-12-10T17:00:00.000Z",
  "other_codes": [],
  "tags": [],
  "out": false
}
```

### `POST /models/{id}/items`

Move items to this model. For items that were put in under the wrong model. All of them move or none does. Codes, history and kit stay; an option comes along when this model has one of the same name.

- **Needs:** A key with `catalog:write`, or a person whose role allows `catalog`.
- **Answers:** 200 with [MovedItems](rest-shapes.md#moveditems).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The model they really are. |

The body (`MoveItems`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `item_ids` | list of whole number | yes | At most 500. |

```http
POST /api/v1/models/1/items
{ "item_ids": [25] }
```

200 OK

```json
{ "moved": 1 }
```

### `POST /items/{id}/codes`

Add a code or a tag to an item. It then scans as this item: a maker’s barcode, or with `kind` the number in an NFC or RFID tag, matched however a reader writes it. A code is one thing’s only: one that is taken is a 409 that says whose. One it has already changes nothing.

- **Needs:** A key with `catalog:write`, or a person whose role allows `catalog`.
- **Answers:** 200 with [Item](rest-shapes.md#item).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The item. |

The body (`NewCode`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `code` | text | yes | As the scanner or reader gave it. At most 200 characters. |
| `kind` | `nfc`, `rfid` |  | For a tag. Left out: a printed code. |

```http
POST /api/v1/items/19/codes
{ "code": "04:A2:3B:1C:5D:80:01", "kind": "nfc" }
```

200 OK

```json
{
  "id": 19,
  "code": "AA1019",
  "model_id": 3,
  "model": "LED panel kit",
  "option_id": null,
  "serial": "LP-101",
  "status": "in_service",
  "kit_id": null,
  "location": "Shelf A3",
  "booking_id": null,
  "due_at": null,
  "updated_at": "2026-12-10T17:00:00.000Z",
  "other_codes": ["E28011700000020F0000A103", "04A23B1C5D8001"],
  "tags": [
    { "code": "E28011700000020F0000A103", "kind": "rfid", "added_at": "2026-12-10T17:00:00.000Z" },
    { "code": "04A23B1C5D8001", "kind": "nfc", "added_at": "2026-12-10T17:00:00.000Z" }
  ],
  "out": false
}
```

### `DELETE /items/{id}/codes`

Take a code or a tag off an item.

- **Needs:** A key with `catalog:write`, or a person whose role allows `catalog`.
- **Answers:** 200 with [Item](rest-shapes.md#item).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The item. |
| `code` | text | yes | The code to take off, as `other_codes` shows it. |

```http
DELETE /api/v1/items/19/codes?code=04A23B1C5D8001
```

200 OK

```json
{
  "id": 19,
  "code": "AA1019",
  "model_id": 3,
  "model": "LED panel kit",
  "option_id": null,
  "serial": "LP-101",
  "status": "in_service",
  "kit_id": null,
  "location": "Shelf A3",
  "booking_id": null,
  "due_at": null,
  "updated_at": "2026-12-10T17:00:00.000Z",
  "other_codes": ["E28011700000020F0000A103"],
  "tags": [{ "code": "E28011700000020F0000A103", "kind": "rfid", "added_at": "2026-12-10T17:00:00.000Z" }],
  "out": false
}
```

### `GET /kits`

List kits.

- **Needs:** A key with `catalog:read`, or a person signed in from an app.
- **Answers:** 200 with a list of [Kit](rest-shapes.md#kit).
- **Refuses with:** 400, 401, 403, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `updated_since` | time |  | Only records changed at or after this time, ISO 8601 with a time zone (2026-12-10T09:00:00Z), for incremental sync: note the time before the first page, read every page, and pass that time next run. Deleted records aren’t listed here: `/deleted` lists them. |
| `q` | text |  | Only kits whose name or label code has these letters. |

```http
GET /api/v1/kits
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "code": "BB1001",
      "name": "Interview light case",
      "kit_model_id": 1,
      "kit_model": "Interview light case",
      "status": "in_service",
      "updated_at": "2026-12-10T17:00:00.000Z",
      "other_codes": [],
      "tags": []
    },
    {
      "id": 2,
      "code": "9NA94P",
      "name": "Tool box 1",
      "kit_model_id": 2,
      "kit_model": "Tool box",
      "status": "maintenance",
      "updated_at": "2026-12-10T17:00:00.000Z",
      "other_codes": [],
      "tags": []
    }
  ],
  "next_after": null
}
```

### `POST /kits`

Make a kit. Empty: put items in it with `/kits/{id}/items`. Its label goes on the print list.

- **Needs:** A key with `catalog:write`, or a person whose role allows `catalog`.
- **Answers:** 201 with [KitWithItems](rest-shapes.md#kitwithitems).
- **Refuses with:** 400, 401, 403, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`NewKit`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text | yes | At most 80 characters. |
| `kind` | text |  | What kind of kit it is. Left out, the name without its number. At most 80 characters. |
| `code` | text |  | The blank label that is on it already. At most 200 characters. |

```http
POST /api/v1/kits
{ "name": "Tool box 1" }
```

201 Created

```json
{
  "id": 2,
  "code": "9NA94P",
  "name": "Tool box 1",
  "kit_model_id": 2,
  "kit_model": "Tool box",
  "status": "in_service",
  "updated_at": "2026-12-10T17:00:00.000Z",
  "other_codes": [],
  "tags": [],
  "item_ids": [],
  "locations": [],
  "items": [],
  "check": null
}
```

### `PATCH /kits/{id}`

Change a kit. Its name, its status or where it is kept. A kit that is out, or that a booking needs, can’t be taken out of service.

- **Needs:** A key with `catalog:write`, or a person whose role allows `catalog`.
- **Answers:** 200 with [KitWithItems](rest-shapes.md#kitwithitems).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

The body (`KitChange`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text |  | At most 80 characters. |
| `status` | `in_service`, `maintenance`, `retired`, `lost` |  |  |
| `location` | text |  | Put on every item in it. A new name makes a new location; empty leaves them with none. At most 80 characters. |

```http
PATCH /api/v1/kits/2
{ "status": "maintenance" }
```

200 OK

```json
{
  "id": 2,
  "code": "9NA94P",
  "name": "Tool box 1",
  "kit_model_id": 2,
  "kit_model": "Tool box",
  "status": "maintenance",
  "updated_at": "2026-12-10T17:00:00.000Z",
  "other_codes": [],
  "tags": [],
  "item_ids": [],
  "locations": [],
  "items": [],
  "check": null
}
```

### `GET /kits/{id}`

One kit, with its items.

- **Needs:** A key with `catalog:read`, or a person signed in from an app.
- **Answers:** 200 with [KitWithItems](rest-shapes.md#kitwithitems).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

```http
GET /api/v1/kits/1
```

200 OK

```json
{
  "id": 1,
  "code": "BB1001",
  "name": "Interview light case",
  "kit_model_id": 1,
  "kit_model": "Interview light case",
  "status": "in_service",
  "updated_at": "2026-12-10T17:00:00.000Z",
  "other_codes": [],
  "tags": [],
  "item_ids": [17, 18],
  "locations": [],
  "items": [
    { "id": 17, "code": "AA1017", "model": "LED panel kit", "out": false },
    { "id": 18, "code": "AA1018", "model": "LED panel kit", "out": false }
  ],
  "check": { "matches": true, "short": [], "extra": [] }
}
```

### `POST /kits/{id}/codes`

Add a code or a tag to a kit. It then scans as this kit: a maker’s barcode, or with `kind` the number in an NFC or RFID tag, matched however a reader writes it. A code is one thing’s only: one that is taken is a 409 that says whose. One it has already changes nothing.

- **Needs:** A key with `catalog:write`, or a person whose role allows `catalog`.
- **Answers:** 200 with [KitWithItems](rest-shapes.md#kitwithitems).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The kit. |

The body (`NewCode`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `code` | text | yes | As the scanner or reader gave it. At most 200 characters. |
| `kind` | `nfc`, `rfid` |  | For a tag. Left out: a printed code. |

```http
POST /api/v1/kits/1/codes
{ "code": "0123456789012" }
```

200 OK

```json
{
  "id": 1,
  "code": "BB1001",
  "name": "Interview light case",
  "kit_model_id": 1,
  "kit_model": "Interview light case",
  "status": "in_service",
  "updated_at": "2026-12-10T17:00:00.000Z",
  "other_codes": ["0123456789012"],
  "tags": [],
  "item_ids": [17, 18],
  "locations": [],
  "items": [
    { "id": 17, "code": "AA1017", "model": "LED panel kit", "out": false },
    { "id": 18, "code": "AA1018", "model": "LED panel kit", "out": false }
  ],
  "check": { "matches": true, "short": [], "extra": [] }
}
```

### `DELETE /kits/{id}/codes`

Take a code or a tag off a kit.

- **Needs:** A key with `catalog:write`, or a person whose role allows `catalog`.
- **Answers:** 200 with [KitWithItems](rest-shapes.md#kitwithitems).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The kit. |
| `code` | text | yes | The code to take off, as `other_codes` shows it. |

```http
DELETE /api/v1/kits/1/codes?code=0123456789012
```

200 OK

```json
{
  "id": 1,
  "code": "BB1001",
  "name": "Interview light case",
  "kit_model_id": 1,
  "kit_model": "Interview light case",
  "status": "in_service",
  "updated_at": "2026-12-10T17:00:00.000Z",
  "other_codes": [],
  "tags": [],
  "item_ids": [17, 18],
  "locations": [],
  "items": [
    { "id": 17, "code": "AA1017", "model": "LED panel kit", "out": false },
    { "id": 18, "code": "AA1018", "model": "LED panel kit", "out": false }
  ],
  "check": { "matches": true, "short": [], "extra": [] }
}
```

### `POST /kits/{id}/items`

Put an item in a kit. One that is in another kit is a 409 that names it, unless `move` says to take it out of there first.

- **Needs:** A key with `catalog:write`, or a person whose role allows `catalog`.
- **Answers:** 200 with [KitWithItems](rest-shapes.md#kitwithitems).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The kit. |

The body (`KitItem`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `item_id` | whole number | yes |  |
| `move` | yes or no |  | Take it out of the kit it is in first. |

```http
POST /api/v1/kits/1/items
{ "item_id": 27 }
```

200 OK, with the [KitWithItems](rest-shapes.md#kitwithitems) as it is now, like [`GET /kits/{id}`](#get-kitsid).

### `DELETE /kits/{id}/items`

Take an item out of a kit. It is a loose item again.

- **Needs:** A key with `catalog:write`, or a person whose role allows `catalog`.
- **Answers:** 200 with [KitWithItems](rest-shapes.md#kitwithitems).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The kit. |
| `item_id` | whole number | yes | The item to take out. |

```http
DELETE /api/v1/kits/1/items?item_id=27
```

200 OK

```json
{
  "id": 1,
  "code": "BB1001",
  "name": "Interview light case",
  "kit_model_id": 1,
  "kit_model": "Interview light case",
  "status": "in_service",
  "updated_at": "2026-12-10T17:00:00.000Z",
  "other_codes": [],
  "tags": [],
  "item_ids": [17, 18],
  "locations": [],
  "items": [
    { "id": 17, "code": "AA1017", "model": "LED panel kit", "out": false },
    { "id": 18, "code": "AA1018", "model": "LED panel kit", "out": false }
  ],
  "check": { "matches": true, "short": [], "extra": [] }
}
```

### `POST /kits/{id}/break-up`

Break up a kit. Its pieces are loose items again and the kit is retired. Refused while it is out or set aside, and while bookings ahead need it.

- **Needs:** A key with `catalog:write`, or a person whose role allows `catalog`.
- **Answers:** 200 with [KitWithItems](rest-shapes.md#kitwithitems).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The kit. |

```http
POST /api/v1/kits/3/break-up
```

200 OK

```json
{
  "id": 3,
  "code": "9RHE5G",
  "name": "Interview kit, old",
  "kit_model_id": 1,
  "kit_model": "Interview light case",
  "status": "retired",
  "updated_at": "2026-12-10T17:00:00.000Z",
  "other_codes": [],
  "tags": [],
  "item_ids": [],
  "locations": [],
  "items": [],
  "check": {
    "matches": false,
    "short": [{ "model_id": 3, "model": "LED panel kit", "qty": 2 }],
    "extra": []
  }
}
```

### `GET /kit-models`

List kit models.

- **Needs:** A key with `catalog:read`, or a person signed in from an app.
- **Answers:** 200 with a list of [KitModel](rest-shapes.md#kitmodel).
- **Refuses with:** 400, 401, 403, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `updated_since` | time |  | Only records changed at or after this time, ISO 8601 with a time zone (2026-12-10T09:00:00Z), for incremental sync: note the time before the first page, read every page, and pass that time next run. Deleted records aren’t listed here: `/deleted` lists them. |

```http
GET /api/v1/kit-models
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "name": "Interview light case",
      "kits_in_service": 1,
      "updated_at": "2026-12-10T17:00:00.000Z",
      "picture": null
    },
    {
      "id": 2,
      "name": "Tool box",
      "kits_in_service": 0,
      "updated_at": "2026-12-10T17:00:00.000Z",
      "picture": null
    }
  ],
  "next_after": null
}
```

### `GET /kit-models/{id}/combine`

What combining another kit model into this one would move. Nothing is changed.

- **Needs:** A key with `catalog:read`, or a person signed in from an app.
- **Answers:** 200 with [CombinePreview](rest-shapes.md#combinepreview).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The kit model that stays. |
| `with` | whole number | yes | The one that would go. |

```http
GET /api/v1/kit-models/1/combine?with=3
```

200 OK

```json
{ "problem": null, "moves": [] }
```

### `POST /kit-models/{id}/combine`

Make another kit model part of this one. As for models: every kit of the other kind becomes one of this kind. What a kit should hold is this one’s list, or the other’s when this one has none. It can’t be undone.

- **Needs:** A key with `catalog:write`, or a person whose role allows `settings`.
- **Answers:** 200 with [Combined](rest-shapes.md#combined).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The kit model that stays. |

The body (`Combine`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `with` | whole number | yes | The one that goes: it becomes part of the one in the address. |
| `name` | text |  | What the one is called from now on. Left out: the name it has. At most 120 characters. |

```http
POST /api/v1/kit-models/1/combine
{ "with": 3 }
```

200 OK

```json
{ "id": 1, "name": "Interview light case", "moved": 0 }
```

### `GET /kit-models/{id}/contents`

What a kit of this kind should hold. The list each kit is compared with, and `usual`: what most of its kits hold now. An empty list means nobody has said, and nothing is compared.

- **Needs:** A key with `catalog:read`, or a person signed in from an app.
- **Answers:** 200 with [KitContents](rest-shapes.md#kitcontents).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The kit model. |

```http
GET /api/v1/kit-models/1/contents
```

200 OK

```json
{ "contents": [], "usual": [{ "model_id": 3, "model": "LED panel kit", "qty": 2 }] }
```

### `POST /kit-models/{id}/contents`

Say what a kit of this kind should hold. The whole list, in place of the one before; an empty one stops the comparing. It moves no gear. Counted stock can’t be in a kit.

- **Needs:** A key with `catalog:write`, or a person whose role allows `catalog`.
- **Answers:** 200 with [KitContents](rest-shapes.md#kitcontents).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The kit model. |

The body (`NewKitContents`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `contents` | list of object | yes | Each model once. At most 200. |
| `contents[].model_id` | whole number |  |  |
| `contents[].qty` | whole number |  | 1 to 999. |

```http
POST /api/v1/kit-models/1/contents
{ "contents": [{ "model_id": 3, "qty": 2 }] }
```

200 OK

```json
{
  "contents": [{ "model_id": 3, "model": "LED panel kit", "qty": 2 }],
  "usual": [{ "model_id": 3, "model": "LED panel kit", "qty": 2 }]
}
```

### `GET /availability/days`

How many are free, day by day. For a calendar: the fewest free at any time of each day, counted like `/availability`. Days are the program’s own (its time zone); today counts from now on. Give a model or a kit model.

- **Needs:** A key with `catalog:read`, or a person signed in from an app.
- **Answers:** 200 with [AvailabilityByDay](rest-shapes.md#availabilitybyday).
- **Refuses with:** 400, 401, 403, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `model_id` | whole number |  | A model (or give kit_model_id). |
| `kit_model_id` | whole number |  | A kit model (or give model_id). |
| `option_id` | whole number |  | One option of the model; left out for any option. |
| `from` | day |  | The first day, YYYY-MM-DD, today or later. Left out: today. |
| `days` | whole number |  | How many days, 1 to 62. Left out: 14. |

```http
GET /api/v1/availability/days?model_id=1&days=3
```

200 OK

```json
{
  "model_id": 1,
  "kit_model_id": null,
  "option_id": null,
  "days": [
    { "date": "2026-12-10", "free": 2 },
    { "date": "2026-12-11", "free": 2 },
    { "date": "2026-12-12", "free": 2 }
  ]
}
```

### `GET /availability`

How many are free for given times. Counted the way a booking is checked: in-service stock, less live bookings and overdue gear, lowered by every installed plugin’s rules. Give a model or a kit model.

- **Needs:** A key with `catalog:read`, or a person signed in from an app.
- **Answers:** 200 with [Availability](rest-shapes.md#availability).
- **Refuses with:** 400, 401, 403, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `model_id` | whole number |  | A model (or give kit_model_id). |
| `kit_model_id` | whole number |  | A kit model (or give model_id). |
| `option_id` | whole number |  | One option of the model; left out for any option. |
| `from` | time | yes | Start, ISO 8601 with a time zone (2026-12-10T09:00:00Z). |
| `to` | time | yes | End, after `from`. |

```http
GET /api/v1/availability?model_id=3&from=2026-12-10T17:00:00Z&to=2026-12-12T17:00:00Z
```

200 OK

```json
{
  "model_id": 3,
  "kit_model_id": null,
  "option_id": null,
  "from": "2026-12-10T17:00:00.000Z",
  "to": "2026-12-12T17:00:00.000Z",
  "free": 6
}
```

## Labels to print

The print list, for a program that drives a label printer.

### `GET /label-queue`

Labels still to be printed. The print list: new gear whose code the program made, and labels to print again. At most 1,000, kits first. For a program that drives a label printer.

- **Needs:** A key with `catalog:read`, or a person whose role allows `labels`.
- **Answers:** 200 with [LabelQueue](rest-shapes.md#labelqueue).
- **Refuses with:** 401, 403, 429.

```http
GET /api/v1/label-queue
```

200 OK

```json
{
  "labels": [
    {
      "kind": "item",
      "id": 25,
      "code": "9X7BG8",
      "name": "Cinema camera body",
      "why": "worn",
      "added_at": "2026-12-10T17:00:00.000Z"
    }
  ]
}
```

### `POST /label-queue`

Put labels on the print list. One waiting already stays as it is. Retired and lost gear is left out. `added` says how many weren’t waiting.

- **Needs:** A key with `catalog:write`, or a person whose role allows `labels`.
- **Answers:** 200 with [LabelsAdded](rest-shapes.md#labelsadded).
- **Refuses with:** 400, 401, 403, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`QueueLabels`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `item_ids` | list of whole number |  | At most 500. |
| `kit_ids` | list of whole number |  | At most 500. |

```http
POST /api/v1/label-queue
{ "item_ids": [25] }
```

200 OK

```json
{ "added": 1 }
```

### `POST /label-queue/blank`

Make codes for blank labels. Labels printed before the gear is in the list. Nothing else is given these codes. Send them with the gear when you add it.

- **Needs:** A key with `catalog:write`, or a person whose role allows `labels`.
- **Answers:** 201 with [BlankLabels](rest-shapes.md#blanklabels).
- **Refuses with:** 400, 401, 403, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`BlankLabelCount`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `count` | whole number | yes | 1 to 300. |

```http
POST /api/v1/label-queue/blank
{ "count": 2 }
```

201 Created

```json
{ "codes": ["97G59N", "9AQAAF"], "made_at": "2026-12-10T17:00:00.000Z" }
```

### `DELETE /label-queue`

Take a label off the print list. Without printing it. One that isn’t waiting changes nothing.

- **Needs:** A key with `catalog:write`, or a person whose role allows `labels`.
- **Answers:** 200 with [LabelsRemoved](rest-shapes.md#labelsremoved).
- **Refuses with:** 400, 401, 403, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `item_id` | whole number |  | The item. Send this or `kit_id`. |
| `kit_id` | whole number |  | The kit. |

```http
DELETE /api/v1/label-queue?item_id=25
```

200 OK

```json
{ "removed": 0 }
```

### `POST /label-queue/printed`

Say that labels were printed. For a printer that isn’t this program’s: these come off the print list. A code that isn’t waiting changes nothing.

- **Needs:** A key with `catalog:write`, or a person whose role allows `labels`.
- **Answers:** 200 with [LabelsPrinted](rest-shapes.md#labelsprinted).
- **Refuses with:** 400, 401, 403, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`PrintedLabels`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `codes` | list of text | yes | As printed on the labels. At most 500. |

```http
POST /api/v1/label-queue/printed
{ "codes": ["9X7BG8"] }
```

200 OK

```json
{ "printed": 1 }
```

## Pictures of gear

A model’s and a kit model’s, by the same rules, and those asked for by a link.

### `GET /models/{id}/pictures`

A model’s pictures. All of them, the main one first.

- **Needs:** A key with `catalog:read`, or a person signed in from an app.
- **Answers:** 200 with [Pictures](rest-shapes.md#pictures).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The model. |

```http
GET /api/v1/models/1/pictures
```

200 OK

```json
{
  "pictures": [
    {
      "id": 2,
      "url": "https://gear.example.org/pictures/2-9fe7a36a77ca7562.jpg",
      "alt": "Cinema camera body (sample picture, drawn)",
      "width": 960,
      "height": 720,
      "from": "",
      "from_url": ""
    }
  ]
}
```

### `POST /models/{id}/pictures`

Add a picture to a model. By the rules of its page: a JPEG, PNG or WebP up to 3 MB, at most 8 of them, with words that say what it shows. The first one is the main picture. What a camera hides in a photo (the place, the phone) is taken out.

- **Needs:** A key with `catalog:write`, or a person whose role allows `catalog`.
- **Answers:** 201 with [Pictures](rest-shapes.md#pictures).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The model. |

The body (`NewPicture`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `picture` | text | yes | The file’s bytes as base64. The body may be up to 4.5 MB here. |
| `shows` | text | yes | What it shows, for people who can’t see it. At most 250 characters. |
| `from` | text |  | The web address of the page it came from. Kept beside it for staff. At most 2000 characters. |

```http
POST /api/v1/models/1/pictures
{
  "picture": "iVBORw0KGgoAAAANSUhEUg…",
  "shows": "The camera from the side, with its top handle",
  "from": "https://example.com/camera"
}
```

201 Created

```json
{
  "pictures": [
    {
      "id": 2,
      "url": "https://gear.example.org/pictures/2-9fe7a36a77ca7562.jpg",
      "alt": "Cinema camera body (sample picture, drawn)",
      "width": 960,
      "height": 720,
      "from": "",
      "from_url": ""
    },
    {
      "id": 6,
      "url": "https://gear.example.org/pictures/6-5d69124d4b333a0d.png",
      "alt": "The camera from the side, with its top handle",
      "width": 640,
      "height": 480,
      "from": "example.com",
      "from_url": "https://example.com/camera"
    }
  ]
}
```

### `PATCH /models/{id}/pictures`

Choose a model’s main picture.

- **Needs:** A key with `catalog:write`, or a person whose role allows `catalog`.
- **Answers:** 200 with [Pictures](rest-shapes.md#pictures).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The model. |

The body (`MainPicture`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `main` | whole number | yes | The id of the picture to put first. |

```http
PATCH /api/v1/models/1/pictures
{ "main": 6 }
```

200 OK

```json
{
  "pictures": [
    {
      "id": 6,
      "url": "https://gear.example.org/pictures/6-5d69124d4b333a0d.png",
      "alt": "The camera from the side, with its top handle",
      "width": 640,
      "height": 480,
      "from": "example.com",
      "from_url": "https://example.com/camera"
    },
    {
      "id": 2,
      "url": "https://gear.example.org/pictures/2-9fe7a36a77ca7562.jpg",
      "alt": "Cinema camera body (sample picture, drawn)",
      "width": 960,
      "height": 720,
      "from": "",
      "from_url": ""
    }
  ]
}
```

### `DELETE /models/{id}/pictures`

Take a picture off a model.

- **Needs:** A key with `catalog:write`, or a person whose role allows `catalog`.
- **Answers:** 200 with [Pictures](rest-shapes.md#pictures).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The model. |
| `picture` | whole number | yes | The picture’s id. |

```http
DELETE /api/v1/models/1/pictures?picture=6
```

200 OK

```json
{
  "pictures": [
    {
      "id": 2,
      "url": "https://gear.example.org/pictures/2-9fe7a36a77ca7562.jpg",
      "alt": "Cinema camera body (sample picture, drawn)",
      "width": 960,
      "height": 720,
      "from": "",
      "from_url": ""
    }
  ]
}
```

### `GET /picture-sites`

The sites pictures may come from. A picture given by its link is fetched only from these. `example.com` covers every address under it. Empty means none is fetched.

- **Needs:** A key with `catalog:read`, or a person signed in from an app.
- **Answers:** 200 with [PictureSites](rest-shapes.md#picturesites).
- **Refuses with:** 401, 403, 429.

```http
GET /api/v1/picture-sites
```

200 OK

```json
{ "sites": ["example.com"] }
```

### `PATCH /picture-sites`

Set the sites pictures may come from. The whole list, up to 200: what isn’t in it is taken off. Links that waited for a site now on it are fetched. Pictures already here stay.

- **Needs:** A key with `pictures:sites`, or a person whose role allows `settings`.
- **Answers:** 200 with [PictureSites](rest-shapes.md#picturesites).
- **Refuses with:** 400, 401, 403, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`PictureSites`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `sites` | list of text | yes | Names like `example.com`. At most 200. |

```http
PATCH /api/v1/picture-sites
{ "sites": ["example.com"] }
```

200 OK

```json
{ "sites": ["example.com"] }
```

### `GET /picture-links`

Pictures asked for by their links. Newest first, and what became of each. One that is `waiting` with `site_allowed` false waits until its site is allowed.

- **Needs:** A key with `catalog:read`, or a person signed in from an app.
- **Answers:** 200 with [PictureLinks](rest-shapes.md#picturelinks).
- **Refuses with:** 400, 401, 403, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `state` | `waiting`, `done`, `failed` |  | Only these. |
| `limit` | whole number |  | How many, 1 to 200. 50 when left out. |
| `before` | whole number |  | Only older than this id, for the next page. |

```http
GET /api/v1/picture-links?limit=5
```

200 OK

```json
{
  "links": [
    {
      "id": 1,
      "model_id": 1,
      "kit_model_id": null,
      "name": "Cinema camera body",
      "url": "https://images.example.com/camera-side.jpg",
      "site": "images.example.com",
      "state": "waiting",
      "why": "",
      "created_at": "2026-12-10T17:00:00.000Z",
      "site_allowed": true
    }
  ],
  "next_before": null
}
```

### `POST /picture-links`

Ask for a picture by its link. Of a model or a kit model. It is fetched in the background, by the rules of the model’s page, once its site is allowed: ask `/picture-links` how it went. `link` is null when it has that one already.

- **Needs:** A key with `catalog:write`, or a person whose role allows `catalog`.
- **Answers:** 201 with [NewLink](rest-shapes.md#newlink).
- **Refuses with:** 400, 401, 403, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`NewPictureLink`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `url` | text | yes | The picture’s own address, https. At most 2000 characters. |
| `model_id` | whole number |  | The model. Give this or `kit_model_id`. |
| `kit_model_id` | whole number |  | The kit model. |

```http
POST /api/v1/picture-links
{ "url": "https://images.example.com/camera-side.jpg", "model_id": 1 }
```

201 Created

```json
{ "link": 1 }
```

### `POST /picture-links/{id}/retry`

Try a link that failed again.

- **Needs:** A key with `catalog:write`, or a person whose role allows `settings`.
- **Answers:** 200 with [NewLink](rest-shapes.md#newlink).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The link. |

```http
POST /api/v1/picture-links/1/retry
```

200 OK

```json
{ "link": 1 }
```

### `DELETE /picture-links/{id}`

Give up on a link. One that waits or failed. A picture that came by a link is taken off its model instead.

- **Needs:** A key with `catalog:write`, or a person whose role allows `settings`.
- **Answers:** 200 with [NewLink](rest-shapes.md#newlink).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The link. |

```http
DELETE /api/v1/picture-links/1
```

200 OK

```json
{ "link": 1 }
```

### `GET /kit-models/{id}/pictures`

A kit model’s pictures. All of them, the main one first.

- **Needs:** A key with `catalog:read`, or a person signed in from an app.
- **Answers:** 200 with [Pictures](rest-shapes.md#pictures).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The kit model. |

```http
GET /api/v1/kit-models/1/pictures
```

200 OK

```json
{
  "pictures": [
    {
      "id": 6,
      "url": "https://gear.example.org/pictures/6-5d69124d4b333a0d.png",
      "alt": "The case, open",
      "width": 640,
      "height": 480,
      "from": "",
      "from_url": ""
    }
  ]
}
```

### `POST /kit-models/{id}/pictures`

Add a picture to a kit model. By the rules of its page: a JPEG, PNG or WebP up to 3 MB, at most 8 of them, with words that say what it shows. The first one is the main picture. What a camera hides in a photo (the place, the phone) is taken out.

- **Needs:** A key with `catalog:write`, or a person whose role allows `catalog`.
- **Answers:** 201 with [Pictures](rest-shapes.md#pictures).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The kit model. |

The body (`NewPicture`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `picture` | text | yes | The file’s bytes as base64. The body may be up to 4.5 MB here. |
| `shows` | text | yes | What it shows, for people who can’t see it. At most 250 characters. |
| `from` | text |  | The web address of the page it came from. Kept beside it for staff. At most 2000 characters. |

```http
POST /api/v1/kit-models/1/pictures
{ "picture": "iVBORw0KGgoAAAANSUhEUg…", "shows": "The case, open" }
```

201 Created

```json
{
  "pictures": [
    {
      "id": 6,
      "url": "https://gear.example.org/pictures/6-5d69124d4b333a0d.png",
      "alt": "The case, open",
      "width": 640,
      "height": 480,
      "from": "",
      "from_url": ""
    }
  ]
}
```

### `PATCH /kit-models/{id}/pictures`

Choose a kit model’s main picture.

- **Needs:** A key with `catalog:write`, or a person whose role allows `catalog`.
- **Answers:** 200 with [Pictures](rest-shapes.md#pictures).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The kit model. |

The body (`MainPicture`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `main` | whole number | yes | The id of the picture to put first. |

```http
PATCH /api/v1/kit-models/1/pictures
{ "main": 6 }
```

200 OK

```json
{
  "pictures": [
    {
      "id": 6,
      "url": "https://gear.example.org/pictures/6-5d69124d4b333a0d.png",
      "alt": "The case, open",
      "width": 640,
      "height": 480,
      "from": "",
      "from_url": ""
    }
  ]
}
```

### `DELETE /kit-models/{id}/pictures`

Take a picture off a kit model.

- **Needs:** A key with `catalog:write`, or a person whose role allows `catalog`.
- **Answers:** 200 with [Pictures](rest-shapes.md#pictures).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The kit model. |
| `picture` | whole number | yes | The picture’s id. |

```http
DELETE /api/v1/kit-models/1/pictures?picture=6
```

200 OK

```json
{ "pictures": [] }
```

## Checking out and in

By the code on a label, or by number for counted stock.

### `POST /bookings/{id}/check-out`

Check one thing out on a booking. By the code on its label, as the scan page does. One that waits on something (a signature, say) answers 409 with the code `held` and, in `url`, the page where a person finishes it.

- **Needs:** A key with `custody:write`, or a person whose role allows `checkout`.
- **Answers:** 200 with [Scanned](rest-shapes.md#scanned).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The booking it goes out on. |

The body (`Scan`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `code` | text | yes | The label’s code, like CAM-0012. At most 200 characters. |

```http
POST /api/v1/bookings/2/check-out
{ "code": "AA1020" }
```

200 OK

```json
{
  "message": "Checked out: LED panel kit (AA1020). 1 of 2 out.",
  "booking_id": 2,
  "item_id": null,
  "notes": []
}
```

**Refused, because it is out already**

```http
POST /api/v1/bookings/2/check-out
{ "code": "AA1020" }
```

409 Conflict

```json
{
  "error": { "code": "refused", "message": "LED panel kit (AA1020) is already out on this booking." }
}
```

**The one she keeps**

```http
POST /api/v1/bookings/7/check-out
{ "code": "95NNJS" }
```

200 OK

```json
{
  "message": "Checked out: Field monitor (95NNJS). 1 of 1 out.",
  "booking_id": 7,
  "item_id": null,
  "notes": []
}
```

**Waiting for a signature (the Checkout agreement plugin is installed)**

```http
POST /api/v1/bookings/8/check-out
{ "code": "AA1021" }
```

409 Conflict

```json
{
  "error": {
    "code": "held",
    "message": "Ada Park hasn’t signed the checkout agreement yet.",
    "url": "https://gear.example.org/admin/p/checkout-agreement/sign?booking=8"
  }
}
```

### `POST /bookings/{id}/count-out`

Count pieces out on a booking’s line. For counted stock, which has no labels to scan one by one. The line is one of the booking’s `lines`.

- **Needs:** A key with `custody:write`, or a person whose role allows `checkout`.
- **Answers:** 200 with [Scanned](rest-shapes.md#scanned).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The booking they go out on. |

The body (`CountOut`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `line_id` | whole number | yes |  |
| `qty` | whole number | yes | 1 to 999. |
| `option_id` | whole number |  | Which option went, on a line that takes any. |

```http
POST /api/v1/bookings/2/count-out
{ "line_id": 4, "qty": 4 }
```

200 OK

```json
{ "message": "Checked out: 4 XLR cable. 6 of 6 out.", "booking_id": 2, "item_id": null }
```

### `POST /check-in`

Check one thing in. By the code on its label, from whichever booking it is out on. A scan kept while offline can be sent later with when it came back (`came_back_at` and `why`).

- **Needs:** A key with `custody:write`, or a person whose role allows `checkin`.
- **Answers:** 200 with [Scanned](rest-shapes.md#scanned).
- **Refuses with:** 400, 401, 403, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`ScanIn`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `code` | text | yes | The label’s code, like CAM-0012. At most 200 characters. |
| `booking_id` | whole number |  | Only from this booking. |
| `came_back_at` | time |  | When it really came back, up to 48 hours ago. Needs the `custody:backdate` scope, or for a person the permission to record an earlier return. |
| `why` | `app_down`, `drop_off`, `busy`, `missed` |  | With `came_back_at`: why it wasn’t recorded then. |

```http
POST /api/v1/check-in
{ "code": "AA1020" }
```

200 OK

```json
{
  "message": "Checked in: LED panel kit (AA1020) from Ada Park. 6 still out on booking #2.",
  "booking_id": 2,
  "item_id": 20,
  "notes": []
}
```

**Refused, because no label has that code**

```http
POST /api/v1/check-in
{ "code": "NOT-A-LABEL" }
```

409 Conflict

```json
{ "error": { "code": "refused", "message": "No item or kit has the code NOT-A-LABEL." } }
```

### `POST /bookings/{id}/count-in`

Count pieces back in on a booking’s line. How many came back fine, are missing or are damaged. Part of what is out is fine: the rest can come later.

- **Needs:** A key with `custody:write`, or a person whose role allows `checkin`.
- **Answers:** 200 with [Scanned](rest-shapes.md#scanned).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The booking they come back on. |

The body (`CountIn`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `line_id` | whole number | yes |  |
| `option_id` | whole number |  | Which option came back, when the model has options. |
| `back` | whole number |  | Came back fine. 0 to 999. |
| `missing` | whole number |  | 0 to 999. |
| `damaged` | whole number |  | 0 to 999. |
| `note` | text |  | At most 300 characters. |
| `came_back_at` | time |  | When it really came back, up to 48 hours ago. Needs the `custody:backdate` scope, or for a person the permission to record an earlier return. |
| `why` | `app_down`, `drop_off`, `busy`, `missed` |  | With `came_back_at`: why it wasn’t recorded then. |

```http
POST /api/v1/bookings/2/count-in
{ "line_id": 4, "back": 5, "missing": 1, "note": "One left on set" }
```

200 OK

```json
{
  "message": "Counted in: XLR cable, 5 back, 1 missing. No XLR cable still out. It stays open: 2 booked pieces are still to go out, until it is due back.",
  "booking_id": 2,
  "item_id": null
}
```

## Bookings

And the day at the counter.

### `GET /today`

A day at the counter. Who picks up, what comes back and what is late, each with its gear in words: what Home shows. At most 200 of each.

- **Needs:** A key with `bookings:read`, or a person signed in from an app.
- **Answers:** 200 with [Day](rest-shapes.md#day).
- **Refuses with:** 400, 401, 403, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `date` | day |  | Another day, like 2026-12-10, in the program’s time zone. Today when left out. |

```http
GET /api/v1/today
```

200 OK

```json
{
  "date": "2026-12-10",
  "now": "2026-12-10T17:00:00.000Z",
  "pickups": [
    {
      "booking_id": 1,
      "borrower": "Jordan Lee (sample)",
      "pickup_at": "2026-12-10T17:00:00.000Z",
      "return_at": "2026-12-13T01:00:00.000Z",
      "gear": ["1 × Cinema camera body", "2 × V-mount battery"]
    },
    {
      "booking_id": 2,
      "borrower": "Ada Park",
      "pickup_at": "2026-12-10T17:00:00.000Z",
      "return_at": "2026-12-13T17:00:00.000Z",
      "gear": ["1 × LED panel kit", "1 × Cinema camera body"]
    }
  ],
  "due_back": [],
  "overdue": [],
  "dropped_off": [],
  "keep": []
}
```

### `GET /bookings`

List bookings.

- **Needs:** A key with `bookings:read`, or a person signed in from an app.
- **Answers:** 200 with a list of [Booking](rest-shapes.md#booking).
- **Refuses with:** 400, 401, 403, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `updated_since` | time |  | Only records changed at or after this time, ISO 8601 with a time zone (2026-12-10T09:00:00Z), for incremental sync: note the time before the first page, read every page, and pass that time next run. Deleted records aren’t listed here: `/deleted` lists them. |
| `status` | `draft`, `reserved`, `out`, `returned`, `cancelled` |  | draft, reserved, out, returned or cancelled. |
| `borrower_id` | whole number |  | Only this borrower’s. |
| `q` | text |  | Words to find: the person, a number like #12, gear on it or a label’s code. Every word has to match. Looking by person needs `borrowers:read`. |
| `overdue` | `yes` |  | yes: only those out past their return time. |
| `model_id` | whole number |  | Only those with this model on them. |
| `kit_model_id` | whole number |  | Only those with this kind of kit on them. |
| `item_id` | whole number |  | Only those this item went out on, by itself or in its kit. |
| `category_id` | whole number |  | Only those with gear of this category on them. |
| `group` | text |  | Only people of this class, group or company, written as on their record. Needs `borrowers:read`. |
| `pickup_from` | time |  | Picked up at or after this time. |
| `pickup_to` | time |  | Picked up before this time. |
| `return_from` | time |  | Due back at or after this time. |
| `return_to` | time |  | Due back before this time. |

```http
GET /api/v1/bookings?status=out&borrower_id=2
```

200 OK

```json
{
  "data": [
    {
      "id": 2,
      "borrower_id": 2,
      "borrower": "Ada Park",
      "note": "Interview on Friday",
      "status": "out",
      "pickup_at": "2026-12-10T17:00:00.000Z",
      "return_at": "2026-12-13T17:00:00.000Z",
      "dropped_off_at": null,
      "created_at": "2026-12-10T17:00:00.000Z",
      "updated_at": "2026-12-10T17:00:00.000Z",
      "no_end": false,
      "overdue": false,
      "lines": [
        {
          "id": 3,
          "name": "LED panel kit",
          "model_id": 3,
          "kit_model_id": null,
          "option_id": null,
          "qty": 2
        },
        {
          "id": 4,
          "name": "XLR cable",
          "model_id": 6,
          "kit_model_id": null,
          "option_id": null,
          "qty": 6
        },
        {
          "id": 5,
          "name": "Cinema camera body",
          "model_id": 1,
          "kit_model_id": null,
          "option_id": null,
          "qty": 1
        }
      ]
    }
  ],
  "next_after": null
}
```

**Those with one model on them**

```http
GET /api/v1/bookings?model_id=3&status=reserved&limit=1
```

200 OK

```json
{
  "data": [
    {
      "id": 2,
      "borrower_id": 2,
      "borrower": "Ada Park",
      "note": "Interview on Friday",
      "status": "reserved",
      "pickup_at": "2026-12-10T17:00:00.000Z",
      "return_at": "2026-12-13T17:00:00.000Z",
      "dropped_off_at": null,
      "created_at": "2026-12-10T17:00:00.000Z",
      "updated_at": "2026-12-10T17:00:00.000Z",
      "no_end": false,
      "overdue": false,
      "lines": [
        {
          "id": 3,
          "name": "LED panel kit",
          "model_id": 3,
          "kit_model_id": null,
          "option_id": null,
          "qty": 2
        },
        {
          "id": 4,
          "name": "XLR cable",
          "model_id": 6,
          "kit_model_id": null,
          "option_id": null,
          "qty": 6
        },
        {
          "id": 5,
          "name": "Cinema camera body",
          "model_id": 1,
          "kit_model_id": null,
          "option_id": null,
          "qty": 1
        }
      ]
    }
  ],
  "next_after": 2
}
```

### `GET /bookings/{id}`

One booking.

- **Needs:** A key with `bookings:read`, or a person signed in from an app.
- **Answers:** 200 with [Booking](rest-shapes.md#booking).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

```http
GET /api/v1/bookings/2
```

200 OK

```json
{
  "id": 2,
  "borrower_id": 2,
  "borrower": "Ada Park",
  "note": "Interview on Friday",
  "status": "out",
  "pickup_at": "2026-12-10T17:00:00.000Z",
  "return_at": "2026-12-13T17:00:00.000Z",
  "dropped_off_at": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "updated_at": "2026-12-10T17:00:00.000Z",
  "no_end": false,
  "overdue": false,
  "lines": [
    {
      "id": 3,
      "name": "LED panel kit",
      "model_id": 3,
      "kit_model_id": null,
      "option_id": null,
      "qty": 2
    },
    {
      "id": 4,
      "name": "XLR cable",
      "model_id": 6,
      "kit_model_id": null,
      "option_id": null,
      "qty": 6
    },
    {
      "id": 5,
      "name": "Cinema camera body",
      "model_id": 1,
      "kit_model_id": null,
      "option_id": null,
      "qty": 1
    }
  ]
}
```

### `GET /out`

What is out now, and who has it. What Who has what shows: one row for each item, and one for counted stock with how many. By when it is due, what is late first. `total` counts the rows; at most 5,000 are given.

- **Needs:** A key with `bookings:read`, or a person signed in from an app.
- **Answers:** 200 with [Out](rest-shapes.md#out).
- **Refuses with:** 400, 401, 403, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `overdue` | `yes` |  | yes: only what is past its return time and not left at the counter. |
| `booking_id` | whole number |  | Only what went out on this booking. |
| `borrower_id` | whole number |  | Only what this borrower has. |
| `category_id` | whole number |  | Only gear of this category. |
| `group` | text |  | Only people of this class, group or company, written as on their record. Needs `borrowers:read`. |

```http
GET /api/v1/out?overdue=yes
```

200 OK

```json
{ "total": 0, "out": [] }
```

**What one person has**

```http
GET /api/v1/out?borrower_id=2
```

200 OK

```json
{
  "total": 2,
  "out": [
    {
      "booking_id": 2,
      "borrower_id": 2,
      "borrower": "Ada Park",
      "group": "Documentary 2",
      "item_id": 20,
      "code": "AA1020",
      "model_id": 3,
      "name": "LED panel kit",
      "category_id": 3,
      "category": "Lighting",
      "kit": null,
      "qty": 1,
      "out_at": "2026-12-10T17:00:00.000Z",
      "return_at": "2026-12-13T17:00:00.000Z",
      "dropped_at": null,
      "overdue": false,
      "days_late": 0
    },
    {
      "booking_id": 2,
      "borrower_id": 2,
      "borrower": "Ada Park",
      "group": "Documentary 2",
      "item_id": null,
      "code": "9Z2R74",
      "model_id": 6,
      "name": "XLR cable",
      "category_id": 6,
      "category": "Sound",
      "kit": null,
      "qty": 6,
      "out_at": "2026-12-10T17:00:00.000Z",
      "return_at": "2026-12-13T17:00:00.000Z",
      "dropped_at": null,
      "overdue": false,
      "days_late": 0
    }
  ]
}
```

### `GET /bookings/{id}/gear`

What went out on a booking, and what is back. Each labeled item with when it went out and came back, each counted line with its numbers, and the labels that wait to go out (on a signature, say).

- **Needs:** A key with `bookings:read`, or a person signed in from an app.
- **Answers:** 200 with [BookingGear](rest-shapes.md#bookinggear).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The booking. |

**With gear set aside**

```http
GET /api/v1/bookings/2/gear
```

200 OK

```json
{
  "items": [],
  "counted": [],
  "waiting": [
    {
      "code": "AA1020",
      "name": "LED panel kit (AA1020)",
      "since": "2026-12-10T17:00:00.000Z",
      "waiting_id": 1,
      "ready": true,
      "qty": null,
      "line_id": null
    },
    {
      "code": "9Z2R74",
      "name": "XLR cable",
      "since": "2026-12-10T17:00:00.000Z",
      "waiting_id": 2,
      "ready": true,
      "qty": 2,
      "line_id": 4
    }
  ]
}
```

```http
GET /api/v1/bookings/2/gear
```

200 OK

```json
{
  "items": [
    {
      "item_id": 20,
      "code": "AA1020",
      "model": "LED panel kit",
      "line_id": 3,
      "kit_id": null,
      "out_at": "2026-12-10T17:00:00.000Z",
      "in_at": null
    }
  ],
  "counted": [
    {
      "line_id": 4,
      "model_id": 6,
      "model": "XLR cable",
      "option_id": null,
      "out": 6,
      "back": 0,
      "missing": 0,
      "damaged": 0
    }
  ],
  "waiting": []
}
```

### `GET /bookings/{id}/list`

A booking’s pull, checkout or still-out list. As the program prints it, grouped as Settings → Documents says and A to Z in each group: `pull` is what is still to hand over, with where it lives and a few codes on the shelf; `out` is every piece that went out; `due` is what is still out; `booked` is all of what is on it, by kind of gear. With `file=pdf` the PDF comes too.

- **Needs:** A key with `bookings:read`, or a person signed in from an app.
- **Answers:** 200 with [BookingList](rest-shapes.md#bookinglist).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |
| `kind` | `pull`, `out`, `due`, `booked` | yes | pull, out, due or booked. |
| `file` | `pdf` |  | pdf: the printed list too, as base64. |

```http
GET /api/v1/bookings/2/list?kind=pull
```

200 OK

```json
{
  "kind": "pull",
  "booking_id": 2,
  "borrower": "Ada Park",
  "status": "out",
  "pickup_at": "2026-12-10T17:00:00.000Z",
  "return_at": "2026-12-13T17:00:00.000Z",
  "late": false,
  "grouped_by": "Category",
  "groups": [
    {
      "name": "Cameras",
      "rows": [
        {
          "name": "Cinema camera body",
          "qty": 1,
          "codes": ["AA1001", "AA1002", "9X7BG8"],
          "serial": "",
          "value_cents": null,
          "kit": false,
          "counted": false,
          "where": "",
          "inside": [],
          "notes": []
        }
      ]
    },
    {
      "name": "Lighting",
      "rows": [
        {
          "name": "LED panel kit",
          "qty": 1,
          "codes": ["AA1019", "AA1004"],
          "serial": "",
          "value_cents": null,
          "kit": false,
          "counted": false,
          "where": "Shelf A3",
          "inside": [],
          "notes": []
        }
      ]
    }
  ],
  "pieces": 2,
  "pieces_back": 0,
  "to_go": 0,
  "value_cents": null,
  "value_complete": false,
  "pdf": null
}
```

`codes` had 5; two are shown.

### `POST /bookings`

Make a booking. Booked through the same checks as the booking page: what is free for those times and every installed plugin’s rules (opening hours, limits, holds). A refusal says why in `error.message` and books nothing.

- **Needs:** A key with `bookings:write`, or a person whose role allows `bookings`.
- **Answers:** 201 with [Booking](rest-shapes.md#booking).
- **Refuses with:** 400, 401, 403, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`NewBooking`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `borrower_id` | whole number | yes |  |
| `pickup_at` | time | yes |  |
| `return_at` | time |  | When it is due back. Needed unless `no_end` is true. |
| `no_end` | yes or no |  | True for a loan with no end date, in place of `return_at`. |
| `note` | text |  | At most 500 characters. |
| `lines` | list of [Line](rest-shapes.md#line) | yes | At most 50. |

```http
POST /api/v1/bookings
{
  "borrower_id": 2,
  "pickup_at": "2026-12-10T17:00:00.000Z",
  "return_at": "2026-12-12T17:00:00.000Z",
  "note": "Interview on Friday",
  "lines": [{ "model_id": 3, "qty": 2 }, { "model_id": 6, "qty": 6 }]
}
```

201 Created, with the [Booking](rest-shapes.md#booking) as it is now, like [`GET /bookings/{id}`](#get-bookingsid).

**With no end date**

```http
POST /api/v1/bookings
{
  "borrower_id": 2,
  "pickup_at": "2026-12-10T17:00:00.000Z",
  "no_end": true,
  "note": "For the edit suite",
  "lines": [{ "model_id": 9, "qty": 1 }]
}
```

201 Created, with the [Booking](rest-shapes.md#booking) as it is now, like [`GET /bookings/{id}`](#get-bookingsid).

```http
POST /api/v1/bookings
{
  "borrower_id": 2,
  "pickup_at": "2027-01-17T05:00:00.000Z",
  "return_at": "2027-01-18T05:00:00.000Z",
  "lines": [{ "kit_model_id": 3, "qty": 1 }]
}
```

201 Created, with the [Booking](rest-shapes.md#booking) as it is now, like [`GET /bookings/{id}`](#get-bookingsid).

### `PATCH /bookings/{id}`

Change when a booking is due back, or its note. Give `return_at` (or `no_end: true`), `note` or both. The return time: for a reserved booking or one that is out, checked as the booking page checks it; when it is refused the note stays as it was. The note is for staff, and an empty one takes it off.

- **Needs:** A key with `bookings:write`, or a person whose role allows `bookings`.
- **Answers:** 200 with [Booking](rest-shapes.md#booking).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

The body (`BookingChange`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `return_at` | time |  |  |
| `no_end` | yes or no |  | True takes the end date away, in place of `return_at`. |
| `note` | text |  | At most 500 characters. |

```http
PATCH /api/v1/bookings/2
{ "return_at": "2026-12-13T17:00:00.000Z" }
```

200 OK, with the [Booking](rest-shapes.md#booking) as it is now, like [`GET /bookings/{id}`](#get-bookingsid).

### `POST /bookings/{id}/lines`

Set how many of something are on a booking. Adds a model or kit model, changes how many, or takes it off with a `qty` of 0.

- **Needs:** A key with `bookings:write`, or a person whose role allows `bookings`.
- **Answers:** 200 with [Booking](rest-shapes.md#booking).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

The body (`LineChange`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `model_id` | whole number |  | A model (or give kit_model_id). |
| `kit_model_id` | whole number |  | A kit model (or give model_id). |
| `option_id` | whole number |  | One option of the model. |
| `qty` | whole number | yes | How many the booking should have in all; 0 takes it off. 0 to 999. |

```http
POST /api/v1/bookings/2/lines
{ "model_id": 1, "qty": 1 }
```

200 OK, with the [Booking](rest-shapes.md#booking) as it is now, like [`GET /bookings/{id}`](#get-bookingsid).

### `POST /bookings/{id}/reopen`

Put a cancelled booking back. While its return time is ahead. Every rule is asked again and the gear must still be free; a pickup time that has passed becomes now.

- **Needs:** A key with `bookings:write`, or a person whose role allows `bookings`.
- **Answers:** 200 with [Booking](rest-shapes.md#booking).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

```http
POST /api/v1/bookings/3/reopen
```

200 OK, with the [Booking](rest-shapes.md#booking) as it is now, like [`GET /bookings/{id}`](#get-bookingsid).

### `POST /bookings/{id}/cancel`

Cancel a booking. By the core’s rules: a booking with gear out can’t be cancelled.

- **Needs:** A key with `bookings:write`, or a person whose role allows `bookings`.
- **Answers:** 200 with [Booking](rest-shapes.md#booking).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

```http
POST /api/v1/bookings/3/cancel
```

200 OK, with the [Booking](rest-shapes.md#booking) as it is now, like [`GET /bookings/{id}`](#get-bookingsid).

### `POST /bookings/{id}/ready`

Get gear ready before a pickup. Sets one label aside for this booking, by its `code`, or a number of counted pieces of a line, by `line_id` and `qty`. Nothing goes out: `POST /bookings/{id}/hand-over` hands it all over at the pickup. Another booking can’t take the piece meanwhile. Counted pieces said again are the new number.

- **Needs:** A key with `custody:write`, or a person whose role allows `checkout`.
- **Answers:** 200 with [Ready](rest-shapes.md#ready).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The booking. |

The body (`SetAside`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `code` | text |  | The label’s code. Or send `line_id` and `qty`. At most 200 characters. |
| `line_id` | whole number |  | Counted stock: one of the booking’s lines. |
| `qty` | whole number |  | 1 to 999. |
| `option_id` | whole number, or null |  | Which option, on a line that takes any. |

```http
POST /api/v1/bookings/2/ready
{ "code": "AA1020" }
```

200 OK

```json
{
  "message": "Set aside: LED panel kit (AA1020). 1 of 9 ready.",
  "booking_id": 2,
  "ready": 1,
  "to_go": 9
}
```

**Counted stock, by number**

```http
POST /api/v1/bookings/2/ready
{ "line_id": 4, "qty": 2 }
```

200 OK

```json
{ "message": "Set aside: 2 XLR cable. 3 of 9 ready.", "booking_id": 2, "ready": 3, "to_go": 9 }
```

### `POST /bookings/{id}/put-back`

Take something off what is set aside. By its `waiting_id`, from `waiting` in `GET /bookings/{id}/gear`. It stays on the booking.

- **Needs:** A key with `custody:write`, or a person whose role allows `checkout`.
- **Answers:** 200 with [Ready](rest-shapes.md#ready).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The booking. |

The body (`PutBack`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `waiting_id` | whole number | yes |  |

```http
POST /api/v1/bookings/2/put-back
{ "waiting_id": 1 }
```

200 OK

```json
{ "message": "Off the list. It stays on the booking.", "booking_id": 2, "ready": 2, "to_go": 0 }
```

### `POST /bookings/{id}/hand-over`

Hand over everything that is ready. Everything set aside, and labels that waited on a signature, each checked again as if scanned now. What still waits stays on the list; what can’t go any more comes off it, with why in `refused`. Before the pickup day it answers 409 and changes nothing.

- **Needs:** A key with `custody:write`, or a person whose role allows `checkout`.
- **Answers:** 200 with [HandedOver](rest-shapes.md#handedover).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The booking. |

```http
POST /api/v1/bookings/2/hand-over
```

200 OK

```json
{ "booking_id": 2, "out": 2, "waiting": 0, "refused": [] }
```

### `POST /bookings/{id}/dropped-off`

Say that gear was dropped off and isn’t scanned yet. The booking isn’t overdue from now on, and each piece checked in later is recorded as back now. The gear still counts as out until then. `on` false takes it back, when something wasn’t there after all.

- **Needs:** A key with `custody:write`, or a person whose role allows `checkin`.
- **Answers:** 200 with [Booking](rest-shapes.md#booking).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The booking. |

The body (`DroppedOff`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `on` | yes or no | yes | True: it was left here. False: it wasn’t all there after all. |

```http
POST /api/v1/bookings/2/dropped-off
{ "on": true }
```

200 OK, with the [Booking](rest-shapes.md#booking) as it is now, like [`GET /bookings/{id}`](#get-bookingsid).

**It wasn’t all there**

```http
POST /api/v1/bookings/2/dropped-off
{ "on": false }
```

200 OK, with the [Booking](rest-shapes.md#booking) as it is now, like [`GET /bookings/{id}`](#get-bookingsid).

### `POST /bookings/{id}/crew/move`

Move the crew along with a booking that moved. Refused, with the name, when somebody is on another booking at the new time. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew:manage`, or a person whose role allows `crew.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The booking. |

```http
POST /api/v1/bookings/17/crew/move
```

200 OK

```json
{ "message": "The crew moved along." }
```

### `POST /bookings/{id}/crew/keep`

Keep the crew’s times on a booking that moved. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew:manage`, or a person whose role allows `crew.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The booking. |

```http
POST /api/v1/bookings/17/crew/keep
```

200 OK

```json
{ "message": "The crew stays as planned." }
```

### `POST /bookings/{id}/checkout-agreement/link`

Make a link to sign a booking’s checkout agreement on one’s own phone. The address opens the agreement for this booking only, for half an hour. A new link ends the one before. 404 `not_installed` while the Checkout agreement plugin isn’t installed.

- **Needs:** A key with `checkout-agreement:write`, or a person whose role allows `checkout-agreement.use`.
- **Answers:** 201 with [SignLink](rest-shapes.md#signlink).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

```http
POST /api/v1/bookings/8/checkout-agreement/link
```

201 Created

```json
{
  "url": "https://gear.example.org/pub/checkout-agreement/sign/…",
  "until": "2026-12-10T17:30:00.000Z"
}
```

### `GET /bookings/{id}/checkout-agreement`

A booking’s signed checkout agreement. As the page prints it, in `base64`. 404 `not_installed` while the Checkout agreement plugin isn’t installed.

- **Needs:** A key with `checkout-agreement:read`, or a person whose role allows `checkout-agreement.use`.
- **Answers:** 200 with [Paper](rest-shapes.md#paper).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The signed agreement. |

```http
GET /api/v1/bookings/8/checkout-agreement
```

200 OK

```json
{ "filename": "checkout-agreement-booking-8.pdf", "base64": "JVBERi0xLjcKJeLjz9MK…" }
```

### `GET /bookings/{id}/checkout-agreement-to-sign`

A booking’s checkout agreement to sign on paper. As the page prints it, in `base64`. 404 `not_installed` while the Checkout agreement plugin isn’t installed.

- **Needs:** A key with `checkout-agreement:read`, or a person whose role allows `checkout-agreement.use`.
- **Answers:** 200 with [Paper](rest-shapes.md#paper).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The booking. |

```http
GET /api/v1/bookings/8/checkout-agreement-to-sign
```

200 OK

```json
{ "filename": "checkout-agreement-booking-8-to-sign.pdf", "base64": "JVBERi0xLjcKJeLjz9MK…" }
```

### `GET /bookings/{id}/delivery-note`

A booking’s delivery note. As the page prints it, in `base64`. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `invoices:read`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [Paper](rest-shapes.md#paper).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The booking. |

```http
GET /api/v1/bookings/12/delivery-note
```

200 OK

```json
{ "filename": "DN-2026-0001.pdf", "base64": "JVBERi0xLjcKJeLjz9MK…" }
```

## Borrowers

Who gear goes out to.

### `DELETE /borrowers/{id}`

Delete a borrower with no history. Put in by mistake, say. Somebody with bookings or signed papers stays: `/remove-details` takes their details away.

- **Needs:** A key with `borrowers:remove`, or a person whose role allows `settings`.
- **Answers:** 200 with [Gone](rest-shapes.md#gone).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The borrower. |

```http
DELETE /api/v1/borrowers/8
```

200 OK

```json
{ "deleted": true, "id": 8 }
```

### `GET /borrowers`

List borrowers.

- **Needs:** A key with `borrowers:read`, or a person whose role allows `borrowers`.
- **Answers:** 200 with a list of [Borrower](rest-shapes.md#borrower).
- **Refuses with:** 400, 401, 403, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `updated_since` | time |  | Only records changed at or after this time, ISO 8601 with a time zone (2026-12-10T09:00:00Z), for incremental sync: note the time before the first page, read every page, and pass that time next run. Deleted records aren’t listed here: `/deleted` lists them. |
| `q` | text |  | Only borrowers whose name or email has these letters. |

```http
GET /api/v1/borrowers?q=ada
```

200 OK

```json
{
  "data": [
    {
      "id": 2,
      "name": "Ada Park",
      "email": "ada@example.org",
      "phone": "555-0142",
      "group": "Documentary 2",
      "updated_at": "2026-12-10T17:00:00.000Z",
      "details_removed_at": null
    }
  ],
  "next_after": null
}
```

### `GET /borrowers/{id}`

One borrower.

- **Needs:** A key with `borrowers:read`, or a person whose role allows `borrowers`.
- **Answers:** 200 with [Borrower](rest-shapes.md#borrower).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

```http
GET /api/v1/borrowers/2
```

200 OK

```json
{
  "id": 2,
  "name": "Ada Park",
  "email": "ada@example.org",
  "phone": "555-0142",
  "group": "Documentary 2",
  "updated_at": "2026-12-10T17:00:00.000Z",
  "details_removed_at": null
}
```

### `GET /borrowers/{id}/booking-steps`

What somebody needs before they can book. What each plugin that is on asks of them, done or not, in words for the person themselves. `ready` when nothing for all gear is missing. A booking is still checked when it is made.

- **Needs:** A key with `borrowers:read`, or a person whose role allows `borrowers`.
- **Answers:** 200 with [BookingSteps](rest-shapes.md#bookingsteps).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

```http
GET /api/v1/borrowers/2/booking-steps
```

200 OK

```json
{ "ready": true, "steps": [] }
```

### `POST /borrowers`

Add a borrower. Someone with that email already on file is a 409 with the code `exists` and their id in the message.

- **Needs:** A key with `borrowers:write`, or a person whose role allows `borrowers`.
- **Answers:** 201 with [Borrower](rest-shapes.md#borrower).
- **Refuses with:** 400, 401, 403, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`NewBorrower`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text | yes |  |
| `email` | text | yes |  |
| `phone` | text |  |  |
| `group` | text |  | A class, team or company. |

```http
POST /api/v1/borrowers
{ "name": "Ada Park", "email": "ada@example.org", "group": "Documentary 2" }
```

201 Created

```json
{
  "id": 2,
  "name": "Ada Park",
  "email": "ada@example.org",
  "phone": "",
  "group": "Documentary 2",
  "updated_at": "2026-12-10T17:00:00.000Z",
  "details_removed_at": null
}
```

```http
POST /api/v1/borrowers
{ "name": "Lee Moss", "email": "lee@example.org" }
```

201 Created

```json
{
  "id": 3,
  "name": "Lee Moss",
  "email": "lee@example.org",
  "phone": "",
  "group": "",
  "updated_at": "2026-12-10T17:00:00.000Z",
  "details_removed_at": null
}
```

### `PATCH /borrowers/{id}`

Change a borrower. Only the fields sent change.

- **Needs:** A key with `borrowers:write`, or a person whose role allows `borrowers`.
- **Answers:** 200 with [Borrower](rest-shapes.md#borrower).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

The body (`BorrowerChange`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text |  |  |
| `email` | text |  |  |
| `phone` | text |  |  |
| `group` | text |  | Empty takes them out of their group. |

```http
PATCH /api/v1/borrowers/2
{ "phone": "555-0142" }
```

200 OK

```json
{
  "id": 2,
  "name": "Ada Park",
  "email": "ada@example.org",
  "phone": "555-0142",
  "group": "Documentary 2",
  "updated_at": "2026-12-10T17:00:00.000Z",
  "details_removed_at": null
}
```

### `POST /borrowers/{id}/remove-details`

Remove somebody’s details for good. Name, email, phone, notes and what plugins keep about them go; their bookings stay under “Removed person”. Signed papers and issued invoices stay as they were. Refused while something is open. It can’t be undone.

- **Needs:** A key with `borrowers:remove`, or a person whose role allows `settings`.
- **Answers:** 200 with [Borrower](rest-shapes.md#borrower).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

```http
POST /api/v1/borrowers/3/remove-details
```

200 OK

```json
{
  "id": 3,
  "name": "Removed person 3",
  "email": "",
  "phone": "",
  "group": "",
  "updated_at": "2026-12-10T17:00:00.000Z",
  "details_removed_at": "2026-12-10T17:00:00.000Z"
}
```

## The staff and what was done

Who works here, and the activity record: all of it, or the history of one booking, item or person.

### `GET /activity`

What was done, by whom and when. Newest first, 50 at a time, in the words of the Activity page. Give `entity` and `entity_id` together for the history of one record. What a plugin keeps to a right, like a booking that loses money, comes only with that scope.

- **Needs:** A key with `activity:read`, or a person whose role allows `settings`.
- **Answers:** 200 with [Activity](rest-shapes.md#activity).
- **Refuses with:** 400, 401, 403, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `entity` | text |  | What kind of record, as `entity` reads: booking, item, invoice and so on. |
| `entity_id` | whole number |  | And which one. |
| `kind` | `scans`, `bookings`, `catalog`, `people`, `settings`, `other`, `all` |  | Only one kind of thing. Plain sign-ins are left out unless you ask for `all`. |
| `staff_id` | whole number |  | Only what this person did. |
| `before` | whole number |  | Only older than this id, for the next page. |

```http
GET /api/v1/activity?entity=booking&entity_id=1
```

200 OK

```json
{
  "activity": [
    {
      "id": 5,
      "at": "2026-12-10T17:00:00.000Z",
      "staff": "Sam Rivera",
      "what": "Made a booking",
      "detail": "",
      "entity": "booking",
      "entity_id": 1,
      "name": "Jordan Lee (sample)",
      "gear": null
    }
  ],
  "next_before": null
}
```

### `GET /staff`

Who is on the staff. Everybody who can sign in now. Somebody who left isn’t in it.

- **Needs:** A key with `staff:read`, or a person signed in from an app.
- **Answers:** 200 with [StaffList](rest-shapes.md#stafflist).
- **Refuses with:** 401, 403, 429.

```http
GET /api/v1/staff
```

200 OK

```json
{ "staff": [{ "id": 1, "name": "Sam Rivera", "role": "admin" }] }
```

## Emails

What was sent, and the emails the program sends by itself.

### `GET /emails`

The email log. Newest first: who, what about, and whether it went. Never the words. `waiting` is tried again by itself; `unsure` may have gone.

- **Needs:** A key with `emails:read`, or a person whose role allows `settings`.
- **Answers:** 200 with [EmailLog](rest-shapes.md#emaillog).
- **Refuses with:** 400, 401, 403, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many, 1 to 200. 50 when left out. |
| `before` | whole number |  | Only older than this id, for the next page. |
| `status` | `sent`, `waiting`, `failed`, `unsure`, `stopped` |  | Only these. |
| `booking_id` | whole number |  | Only those about this booking. |

```http
GET /api/v1/emails?limit=1
```

200 OK

```json
{
  "emails": [
    {
      "id": 1,
      "at": "2026-12-10T17:00:00.000Z",
      "kind": "reminders_due_soon",
      "to": "ada@example.org",
      "subject": "Due back soon",
      "status": "stopped",
      "came_back": null,
      "error": "",
      "tries": 9,
      "next_try_at": null,
      "booking_id": null,
      "can_send_again": true
    }
  ],
  "next_before": null
}
```

### `POST /emails/{id}/send-again`

Send an email again. One that wasn’t sent, may have gone, or was stopped. Its words are kept two weeks; a sign-in link is never sent again.

- **Needs:** A key with `emails:write`, or a person whose role allows `settings`.
- **Answers:** 200 with [EmailDone](rest-shapes.md#emaildone).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The email. |

```http
POST /api/v1/emails/1/send-again
```

200 OK

```json
{ "id": 1, "status": "waiting" }
```

### `POST /emails/{id}/stop`

Stop an email that is waiting.

- **Needs:** A key with `emails:write`, or a person whose role allows `settings`.
- **Answers:** 200 with [EmailDone](rest-shapes.md#emaildone).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The email. |

```http
POST /api/v1/emails/1/stop
```

200 OK

```json
{ "id": 1, "status": "stopped" }
```

### `GET /auto-emails`

The automatic emails. Every email the program sends by itself: what makes it go, who gets it, its words, whether it is on, and the event that is raised either way.

- **Needs:** A key with `emails:read`, or a person whose role allows `settings`.
- **Answers:** 200 with [AutoEmails](rest-shapes.md#autoemails).
- **Refuses with:** 401, 403, 429.

```http
GET /api/v1/auto-emails
```

200 OK

```json
{
  "auto_emails": [
    {
      "id": "core.booking_made",
      "plugin": null,
      "label": "Booking made",
      "when": "A booking is made for someone",
      "goes_to": "The borrower",
      "on": false,
      "own_words": false,
      "subject": "Booking #{{booking}}: {{pickup}}",
      "body": "Hi {{borrower}},\n\nYour booking #{{booking}} is made.\n\nPick up: {{pickup}}\nReturn by: {{return}}\n\n{{items}}\n\nIf anything is wrong, reply to this email.",
      "placeholders": [{ "key": "borrower", "label": "their name" }, { "key": "booking", "label": "its number" }]
    },
    {
      "id": "core.booking_changed",
      "plugin": null,
      "label": "Booking changed",
      "when": "A booking’s times or gear are changed before it is picked up, or its return time after",
      "goes_to": "The borrower",
      "on": false,
      "own_words": false,
      "subject": "Booking #{{booking}} has changed",
      "body": "Hi {{borrower}},\n\nYour booking #{{booking}} was changed. This is how it is now:\n\nPick up: {{pickup}}\nReturn by: {{return}}\n\n{{items}}\n\nIf anything is wrong, reply to this email.",
      "placeholders": [{ "key": "borrower", "label": "their name" }, { "key": "booking", "label": "its number" }]
    }
  ]
}
```

`auto_emails` had 28; two are shown. `placeholders` had 6; two are shown. `placeholders` had 6; two are shown.

### `PATCH /auto-emails`

Change an automatic email. Turn it on or off, or change its words. Turned off, no email goes and its event is still raised, so another tool can answer it. 404 when no automatic email has the `id` sent.

- **Needs:** A key with `emails:write`, or a person whose role allows `settings`.
- **Answers:** 200 with [AutoEmail](rest-shapes.md#autoemail).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`AutoEmailChange`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | text | yes | At most 80 characters. |
| `on` | yes or no |  |  |
| `subject` | text |  | At most 200 characters. |
| `body` | text |  | At most 4000 characters. |
| `reset` | yes or no |  | Go back to the words it came with. |

```http
PATCH /api/v1/auto-emails
{ "id": "core.booking_made", "on": true }
```

200 OK

```json
{
  "id": "core.booking_made",
  "plugin": null,
  "label": "Booking made",
  "when": "A booking is made for someone",
  "goes_to": "The borrower",
  "on": true,
  "own_words": false,
  "subject": "Booking #{{booking}}: {{pickup}}",
  "body": "Hi {{borrower}},\n\nYour booking #{{booking}} is made.\n\nPick up: {{pickup}}\nReturn by: {{return}}\n\n{{items}}\n\nIf anything is wrong, reply to this email.",
  "placeholders": [{ "key": "borrower", "label": "their name" }, { "key": "booking", "label": "its number" }]
}
```

`placeholders` had 6; two are shown.

## Keeping a copy

With `updated_since` on every list.

### `GET /deleted`

What was deleted. For a program that keeps a copy: the kind and id of each record deleted since this was first kept (version 0.27). Take these away first, then read what changed: an id can be used again by a newer record.

- **Needs:** Any key, or a person signed in from an app.
- **Answers:** 200 with a list of [Deleted](rest-shapes.md#deleted).
- **Refuses with:** 400, 401, 403, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `updated_since` | time |  | Only what was deleted at or after this time. |
| `kind` | `model`, `kit_model`, `kit`, `item`, `borrower`, `booking` |  | model, kit_model, kit, item, borrower or booking. |

```http
GET /api/v1/deleted
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "kind": "model",
      "record_id": 7,
      "deleted_at": "2026-12-10T17:00:00.000Z",
      "replaced_by": null
    },
    {
      "id": 2,
      "kind": "kit_model",
      "record_id": 3,
      "deleted_at": "2026-12-10T17:00:00.000Z",
      "replaced_by": 1
    },
    {
      "id": 3,
      "kind": "model",
      "record_id": 9,
      "deleted_at": "2026-12-10T17:00:00.000Z",
      "replaced_by": 1
    }
  ],
  "next_after": null
}
```

## Set-up

Read how the program is set up, and suggest changes for a person to apply.

### `GET /setup`

How the program is set up. Its name, words and time zone, and every plugin: what it does and whether it is installed. Installed plugins come with their settings. Passwords and keys are never answered. 404 when no plugin has the id sent as `plugin`.

- **Needs:** A key with `setup:suggest`, or a person whose role allows `settings`.
- **Answers:** 200 with [Setup](rest-shapes.md#setup).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `plugin` | text |  | Only this plugin, by id, with its settings even while it isn’t installed. |

```http
GET /api/v1/setup?plugin=hours
```

200 OK

```json
{
  "program": {
    "name": "Example Rentals",
    "time_zone": "America/Los_Angeles",
    "template": "",
    "gear_group": "category",
    "gear_group_invoices": "yes",
    "list_values": "yes"
  },
  "words": {
    "borrower": "Borrower",
    "borrowers": "Borrowers",
    "staff": "Staff",
    "room": "Equipment room",
    "booking": "Booking",
    "bookings": "Bookings",
    "gear": "Gear"
  },
  "plugins": [
    {
      "id": "hours",
      "name": "Opening hours and closures",
      "description": "Your weekly opening hours, holidays and closed days. Pick-ups and returns outside them are refused, with the reason and the next open time. Closing a day shows the bookings it falls on first, moves the returns, and tells the people.",
      "category": "Checkout",
      "best_for": ["everyone"],
      "installed": false,
      "needs": [],
      "settings": []
    }
  ]
}
```

### `GET /setup/questions`

Questions about how the place works. The set-up guide’s questions, with the answers each takes. Ask the person, then send their answers to suggest settings.

- **Needs:** A key with `setup:suggest`, or a person whose role allows `settings`.
- **Answers:** 200 with [SetupQuestions](rest-shapes.md#setupquestions).
- **Refuses with:** 401, 403, 429.

```http
GET /api/v1/setup/questions
```

200 OK

```json
{
  "questions": [
    {
      "id": "place",
      "ask": "What kind of place is this?",
      "hint": "Sets the words the app uses, like Student or Customer.",
      "many": false,
      "options": [
        { "value": "high_school", "label": "High school media program" },
        { "value": "college", "label": "College or university program" }
      ]
    },
    {
      "id": "money",
      "ask": "Do people pay for what they take?",
      "many": false,
      "options": [
        { "value": "no", "label": "No, it’s lent for free" },
        { "value": "invoices", "label": "Yes: we send quotes and invoices" },
        { "value": "online", "label": "Yes, and they should be able to rent from a website" }
      ]
    }
  ]
}
```

`questions` had 10; two are shown. `options` had 7; two are shown.

### `POST /setup/suggestions`

Suggest changes to the set-up. From answers to the questions, a list of changes, or both. Nothing changes until an administrator applies it in the app, at the `url` answered. Give `summary` as a short explanation for them. Removing a plugin, and passwords and keys, are left to a person.

- **Needs:** A key with `setup:suggest`, or a person whose role allows `settings`.
- **Answers:** 201 with [Suggestion](rest-shapes.md#suggestion).
- **Refuses with:** 400, 401, 403, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`NewSuggestion`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `summary` | text |  | Why, in a sentence or two, for the person deciding. At most 1000 characters. |
| `answers` | object |  | Question id to the answer’s value, or a list of values where the question takes several. |
| `changes` | list of [SetupChange](rest-shapes.md#setupchange) |  | At most 60. |

```http
POST /api/v1/setup/suggestions
{
  "summary": "You are closed on Sundays, so bookings should not start then.",
  "changes": [{ "kind": "install", "plugin": "hours" }]
}
```

201 Created

```json
{
  "id": 1,
  "status": "open",
  "url": "https://gear.example.org/admin/settings/guide#suggestion-1",
  "summary": "You are closed on Sundays, so bookings should not start then.",
  "changes": [{ "what": "Install Opening hours and closures", "from": "Not installed", "to": "Installed" }],
  "result": "",
  "created_at": "2026-12-10T17:00:00.000Z",
  "decided_at": null
}
```

### `GET /setup/suggestions/{id}`

What became of a suggestion. `open` until someone applies or dismisses it.

- **Needs:** A key with `setup:suggest`, or a person whose role allows `settings`.
- **Answers:** 200 with [Suggestion](rest-shapes.md#suggestion).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

```http
GET /api/v1/setup/suggestions/1
```

200 OK

```json
{
  "id": 1,
  "status": "open",
  "url": "https://gear.example.org/admin/settings/guide#suggestion-1",
  "summary": "You are closed on Sundays, so bookings should not start then.",
  "changes": [{ "what": "Install Opening hours and closures", "from": "Not installed", "to": "Installed" }],
  "result": "",
  "created_at": "2026-12-10T17:00:00.000Z",
  "decided_at": null
}
```
