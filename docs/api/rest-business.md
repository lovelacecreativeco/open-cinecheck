# The REST API: what the plugins for a business add

Customers, quotes, invoices, projects, suppliers and the shop. Each is there while its plugin is installed.

Written by the same command as [the first page](rest.md), which has the contents of all of them and says how to read them.

## A visitor signs in

Added by the Customer portal plugin, for your own website: a customer signs in and looks after their rentals.

### `POST /shop/sign-in`

Email a customer a sign-in link. With a website key ([docs/shop-api.md](../shop-api.md)). The link opens `return_to` with `code` in its address, works once and for 15 minutes. The answer is the same whoever asks. 429 after ten an hour from one network. 404 `not_installed` while the Customer portal plugin isn’t installed.

- **Needs:** A [website key](../shop-api.md).
- **Answers:** 200 with [ShopSignInSent](rest-shapes.md#shopsigninsent).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`ShopSignIn`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `email` | text | yes |  |
| `return_to` | text | yes | A page on a site the website key is for. The emailed link opens it with `?code=` in its address. |

```http
POST /api/v1/shop/sign-in
{ "email": "ada@example.org", "return_to": "https://www.example.org/account" }
```

200 OK

```json
{
  "sent": true,
  "message": "If that address belongs to one of our customers, we have emailed a sign-in link to it. The link works once, for 15 minutes. Check your spam folder if it doesn’t arrive in a few minutes."
}
```

### `POST /shop/session`

Sign in with the code from the link. With a website key for the site the link opened. Send the code when the customer presses a button: some mail programs open links by themselves. The session lasts 30 days, on that site only. 404 `not_installed` while the Customer portal plugin isn’t installed.

- **Needs:** A [website key](../shop-api.md).
- **Answers:** 201 with [ShopSession](rest-shapes.md#shopsession).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`ShopCode`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `code` | text | yes |  |

```http
POST /api/v1/shop/session
{ "code": "4f0c91…" }
```

201 Created

```json
{
  "token": "4f0c91…",
  "expires_at": "2027-01-09T17:00:00.000Z",
  "me": {
    "name": "Ada Park",
    "email": "ada@example.org",
    "phone": "555-0142",
    "company": null,
    "hold": null,
    "steps": [{ "label": "Get Drone pilot", "text": "Ask us how.", "for": "Gear that needs training" }]
  }
}
```

### `DELETE /shop/session`

Sign out. 404 `not_installed` while the Customer portal plugin isn’t installed.

- **Needs:** A [website key](../shop-api.md).
- **Answers:** 200 with [ShopDone](rest-shapes.md#shopdone).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `x-session` (a header) | text | yes | The customer’s session token, when they are signed in. |

```http
DELETE /api/v1/shop/session
x-session: 4f0c91…
```

200 OK

```json
{ "done": true, "message": "You are signed out." }
```

### `GET /shop/me`

Who is signed in. Their details, whether something keeps them from booking, and what they still have to do first. 404 `not_installed` while the Customer portal plugin isn’t installed.

- **Needs:** A [website key](../shop-api.md).
- **Answers:** 200 with [ShopMe](rest-shapes.md#shopme).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `x-session` (a header) | text | yes | The customer’s session token, when they are signed in. |

```http
GET /api/v1/shop/me
x-session: 4f0c91…
```

200 OK

```json
{
  "name": "Ada Park",
  "email": "ada@example.org",
  "phone": "555-0142",
  "company": null,
  "hold": null,
  "steps": [{ "label": "Get Drone pilot", "text": "Ask us how.", "for": "Gear that needs training" }]
}
```

### `PATCH /shop/me`

Change their name or phone. 404 `not_installed` while the Customer portal plugin isn’t installed.

- **Needs:** A [website key](../shop-api.md).
- **Answers:** 200 with [ShopMe](rest-shapes.md#shopme).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `x-session` (a header) | text | yes | The customer’s session token, when they are signed in. |

The body (`ShopMeChange`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text |  | At most 120 characters. |
| `phone` | text |  | At most 40 characters. |

```http
PATCH /api/v1/shop/me
x-session: 4f0c91…

{ "phone": "555-0143" }
```

200 OK

```json
{
  "name": "Ada Park",
  "email": "ada@example.org",
  "phone": "555-0143",
  "company": null,
  "hold": null,
  "steps": [{ "label": "Get Drone pilot", "text": "Ask us how.", "for": "Gear that needs training" }]
}
```

### `POST /shop/me/email`

Ask to use another email address. We email a link to the new address. Nothing changes until it is opened, on the shop’s own page. 404 `not_installed` while the Customer portal plugin isn’t installed.

- **Needs:** A [website key](../shop-api.md).
- **Answers:** 200 with [ShopDone](rest-shapes.md#shopdone).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `x-session` (a header) | text | yes | The customer’s session token, when they are signed in. |

The body (`ShopNewEmail`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `email` | text | yes |  |

```http
POST /api/v1/shop/me/email
x-session: 4f0c91…

{ "email": "ada.park@example.org" }
```

200 OK

```json
{
  "done": true,
  "message": "We have emailed a link to ada.park@example.org. Press it within 15 minutes to start using that address. Until then we keep using ada@example.org."
}
```

### `GET /shop/me/rentals`

Their rentals. The newest 100 first. To book one again, start a cart with `again`. 404 `not_installed` while the Customer portal plugin isn’t installed.

- **Needs:** A [website key](../shop-api.md).
- **Answers:** 200 with [ShopRentals](rest-shapes.md#shoprentals).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `x-session` (a header) | text | yes | The customer’s session token, when they are signed in. |

```http
GET /api/v1/shop/me/rentals
x-session: 4f0c91…
```

200 OK

```json
{
  "data": [
    {
      "id": 17,
      "state": "upcoming",
      "status": "Booked",
      "pickup_at": "2027-01-30T13:00:00.000Z",
      "return_at": "2027-01-31T17:00:00.000Z",
      "gear": [{ "name": "LED panel kit", "qty": 1 }],
      "booked_by": null,
      "more_time": { "asked_until": null, "answer": null }
    },
    {
      "id": 16,
      "state": "upcoming",
      "status": "Booked",
      "pickup_at": "2027-01-17T05:00:00.000Z",
      "return_at": "2027-01-18T05:00:00.000Z",
      "gear": [{ "name": "Sprinter", "qty": 1 }],
      "booked_by": null,
      "more_time": { "asked_until": null, "answer": null }
    }
  ]
}
```

`data` had 15; two are shown.

### `POST /shop/me/rentals/{id}/more-time`

Ask to keep a rental longer. Only an ask: nothing changes until staff say yes. Refused while the Customer portal’s “Let them ask for more time” is off. 404 `not_installed` while the Customer portal plugin isn’t installed.

- **Needs:** A [website key](../shop-api.md).
- **Answers:** 200 with [ShopDone](rest-shapes.md#shopdone).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `x-session` (a header) | text | yes | The customer’s session token, when they are signed in. |
| `id` | whole number | yes | The rental: its `id` from their list. |

The body (`ShopAskTime`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `until` | time | yes |  |
| `why` | text |  | At most 300 characters. |

```http
POST /api/v1/shop/me/rentals/17/more-time
x-session: 4f0c91…

{ "until": "2027-02-01T17:00:00.000Z", "why": "The shoot runs a day over." }
```

200 OK

```json
{ "done": true, "message": "Asked. Bring it back by Sun, Jan 31, 2027, 9 AM unless we say yes." }
```

### `DELETE /shop/me/rentals/{id}/more-time`

Take back asking for more time. 404 `not_installed` while the Customer portal plugin isn’t installed.

- **Needs:** A [website key](../shop-api.md).
- **Answers:** 200 with [ShopDone](rest-shapes.md#shopdone).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `x-session` (a header) | text | yes | The customer’s session token, when they are signed in. |
| `id` | whole number | yes | The rental: its `id` from their list. |

```http
DELETE /api/v1/shop/me/rentals/17/more-time
x-session: 4f0c91…
```

200 OK

```json
{ "done": true, "message": "Taken back. Nothing changes." }
```

### `GET /shop/me/documents`

Their invoices and quotes. With the Pricing plugin; empty without it. Paying happens on `pay_url`, our own page. 404 `not_installed` while the Customer portal plugin isn’t installed.

- **Needs:** A [website key](../shop-api.md).
- **Answers:** 200 with [ShopDocuments](rest-shapes.md#shopdocuments).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `x-session` (a header) | text | yes | The customer’s session token, when they are signed in. |

```http
GET /api/v1/shop/me/documents
x-session: 4f0c91…
```

200 OK

```json
{
  "invoices": [
    {
      "id": 8,
      "number": "INV-2026-0005",
      "status": "open",
      "currency": "USD",
      "rental_id": 19,
      "issued_at": "2026-12-10T17:00:00.000Z",
      "due_on": "2026-12-24",
      "lines": [
        {
          "label": "C-stand: 2 days at $10.00 a day (booked Tue, Dec 22, 10 AM to Wed, Dec 23, 4 PM)",
          "qty": 1,
          "amount_cents": 2000
        }
      ],
      "subtotal_cents": 2000,
      "tax_cents": 0,
      "total_cents": 2000,
      "deposit_cents": 500,
      "paid_cents": 0,
      "owed_cents": 2000,
      "pay_url": "https://gear.example.org/pub/pricing/invoice/4f0c91…",
      "pdf_url": "https://gear.example.org/pub/pricing/files/invoice/4f0c91…"
    },
    {
      "id": 6,
      "number": "INV-2026-0003",
      "status": "void",
      "currency": "USD",
      "rental_id": 14,
      "issued_at": "2026-12-10T17:00:00.000Z",
      "due_on": "2026-12-24",
      "lines": [
        {
          "label": "LED panel kit: 1 day at $60.00 a day (booked Sat, Jan 9, 2027, 7 PM to Sun, Jan 10, 2027, 5 AM)",
          "qty": 1,
          "amount_cents": 6000
        }
      ],
      "subtotal_cents": 6000,
      "tax_cents": 0,
      "total_cents": 6000,
      "deposit_cents": 0,
      "paid_cents": 0,
      "owed_cents": 6000,
      "pay_url": null,
      "pdf_url": "https://gear.example.org/pub/pricing/files/invoice/4f0c91…"
    },
    {
      "id": 4,
      "number": "INV-2026-0002",
      "status": "open",
      "currency": "USD",
      "rental_id": 12,
      "issued_at": "2026-12-10T17:00:00.000Z",
      "due_on": "2026-12-24",
      "lines": [
        {
          "label": "LED panel kit: 1 day at $60.00 a day (booked Wed, Dec 23, 9 AM to Thu, Dec 24, 3 AM)",
          "qty": 1,
          "amount_cents": 6000
        }
      ],
      "subtotal_cents": 6000,
      "tax_cents": 0,
      "total_cents": 6000,
      "deposit_cents": 0,
      "paid_cents": 2000,
      "owed_cents": 4000,
      "pay_url": "https://gear.example.org/pub/pricing/invoice/4f0c91…",
      "pdf_url": "https://gear.example.org/pub/pricing/files/invoice/4f0c91…"
    }
  ],
  "quotes": [
    {
      "id": 2,
      "number": "Q-2026-0002",
      "state": "sent",
      "currency": "USD",
      "total_cents": 24000,
      "deposit_cents": 0,
      "valid_until": "2026-12-31",
      "page_url": "https://gear.example.org/pub/pricing/quote/4f0c91…",
      "pdf_url": "https://gear.example.org/pub/pricing/files/quote/4f0c91…"
    },
    {
      "id": 1,
      "number": "Q-2026-0001",
      "state": "accepted",
      "currency": "USD",
      "total_cents": 24000,
      "deposit_cents": 0,
      "valid_until": "2026-12-31",
      "page_url": "https://gear.example.org/pub/pricing/quote/4f0c91…",
      "pdf_url": "https://gear.example.org/pub/pricing/files/quote/4f0c91…"
    }
  ]
}
```

### `POST /shop/me/quotes/{id}/accept`

Accept a quote. 404 `not_installed` while the Customer portal plugin isn’t installed.

- **Needs:** A [website key](../shop-api.md).
- **Answers:** 200 with [ShopDone](rest-shapes.md#shopdone).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `x-session` (a header) | text | yes | The customer’s session token, when they are signed in. |
| `id` | whole number | yes | The quote: its `id` from their documents. |

```http
POST /api/v1/shop/me/quotes/2/accept
x-session: 4f0c91…
```

200 OK

```json
{ "done": true, "message": "Accepted. Thank you: we’ll be in touch about what comes next." }
```

### `GET /shop/me/certificates`

Their certificates of insurance. With the Insurance plugin; empty without it. 404 `not_installed` while the Customer portal plugin isn’t installed.

- **Needs:** A [website key](../shop-api.md).
- **Answers:** 200 with [ShopCertificates](rest-shapes.md#shopcertificates).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `x-session` (a header) | text | yes | The customer’s session token, when they are signed in. |

```http
GET /api/v1/shop/me/certificates
x-session: 4f0c91…
```

200 OK

```json
{
  "data": [
    {
      "id": 2,
      "insurer": "Coastal Mutual",
      "policy": "CM-20417",
      "coverage_cents": 100000000,
      "expires_on": "2027-10-06",
      "expired": false
    }
  ]
}
```

### `POST /shop/me/certificates`

Send a certificate of insurance. 404 `not_installed` while the Customer portal plugin isn’t installed.

- **Needs:** A [website key](../shop-api.md).
- **Answers:** 200 with [ShopDone](rest-shapes.md#shopdone).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `x-session` (a header) | text | yes | The customer’s session token, when they are signed in. |

The body (`NewShopCertificate`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `insurer` | text | yes |  |
| `policy` | text | yes |  |
| `coverage` | text | yes | What it covers, like 1,000,000. |
| `expires` | day | yes |  |
| `file_name` | text |  |  |
| `file_base64` | text | yes | A PDF, JPEG or PNG of up to 3 MB, as base64. |

```http
POST /api/v1/shop/me/certificates
x-session: 4f0c91…

{
  "insurer": "Coastal Mutual",
  "policy": "CM-20417",
  "coverage": "1,000,000",
  "expires": "2027-10-06",
  "file_name": "certificate.pdf",
  "file_base64": "JVBERi0xLjcKJeLjz9MK…"
}
```

200 OK

```json
{ "done": true, "message": "Thank you. Your certificate is uploaded and is now on your account." }
```

## The shop’s orders and pages

Added by the Storefront plugin, for staff: the orders and requests that came in, and what the shop shows.

### `GET /shop-orders`

List the shop’s orders. 404 `not_installed` while the Storefront plugin isn’t installed.

- **Needs:** A key with `shop:read`, or a person whose role allows `storefront.use`.
- **Answers:** 200 with a list of [OnlineOrder](rest-shapes.md#onlineorder).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `status` | `requested`, `confirmed`, `declined`, `let_go`, `paid_late`, `late_done` |  | Only those that stand so. |

```http
GET /api/v1/shop-orders?limit=2
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "booking_id": 18,
      "status": "confirmed",
      "from": "website",
      "insurance": "waiver",
      "invoice_id": 7,
      "pay_by": "2026-12-10T17:30:00.000Z",
      "created_at": "2026-12-10T17:00:00.000Z",
      "decided_at": null
    },
    {
      "id": 2,
      "booking_id": 19,
      "status": "confirmed",
      "from": "website",
      "insurance": "waiver",
      "invoice_id": 8,
      "pay_by": "2026-12-10T17:30:00.000Z",
      "created_at": "2026-12-10T17:00:00.000Z",
      "decided_at": null
    }
  ],
  "next_after": null
}
```

### `GET /shop-orders/{id}`

One order of the shop. 404 `not_installed` while the Storefront plugin isn’t installed.

- **Needs:** A key with `shop:read`, or a person whose role allows `storefront.use`.
- **Answers:** 200 with [OnlineOrder](rest-shapes.md#onlineorder).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The order. |

```http
GET /api/v1/shop-orders/1
```

200 OK

```json
{
  "id": 1,
  "booking_id": 18,
  "status": "confirmed",
  "from": "website",
  "insurance": "waiver",
  "invoice_id": 7,
  "pay_by": "2026-12-10T17:30:00.000Z",
  "created_at": "2026-12-10T17:00:00.000Z",
  "decided_at": null
}
```

### `GET /shop-requests`

List requests that wait for your yes. Orders the shop couldn’t check by itself. Nothing is booked for them yet. 404 `not_installed` while the Storefront plugin isn’t installed.

- **Needs:** A key with `shop:read`, or a person whose role allows `storefront.use`.
- **Answers:** 200 with a list of [OnlineRequest](rest-shapes.md#onlinerequest).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |

```http
GET /api/v1/shop-requests
```

200 OK

```json
{
  "data": [
    {
      "id": 4,
      "name": "Ada Park",
      "company": "",
      "email": "ada@example.org",
      "phone": "555-0118",
      "from": "2027-01-23",
      "to": "2027-01-24",
      "insurance": "waiver",
      "created_at": "2026-12-10T17:00:00.000Z",
      "expires_at": "2026-12-24T17:00:00.000Z",
      "items": [{ "key": "m4", "qty": 1 }]
    },
    {
      "id": 5,
      "name": "Tess Vale",
      "company": "",
      "email": "tess@example.com",
      "phone": "555-0118",
      "from": "2027-01-25",
      "to": "2027-01-26",
      "insurance": "waiver",
      "created_at": "2026-12-10T17:00:00.000Z",
      "expires_at": "2026-12-24T17:00:00.000Z",
      "items": [{ "key": "m4", "qty": 1 }]
    }
  ],
  "next_after": null
}
```

### `GET /shop-requests/{id}`

One request. 404 `not_installed` while the Storefront plugin isn’t installed.

- **Needs:** A key with `shop:read`, or a person whose role allows `storefront.use`.
- **Answers:** 200 with [OnlineRequest](rest-shapes.md#onlinerequest).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The request. |

```http
GET /api/v1/shop-requests/4
```

200 OK

```json
{
  "id": 4,
  "name": "Ada Park",
  "company": "",
  "email": "ada@example.org",
  "phone": "555-0118",
  "from": "2027-01-23",
  "to": "2027-01-24",
  "insurance": "waiver",
  "created_at": "2026-12-10T17:00:00.000Z",
  "expires_at": "2026-12-24T17:00:00.000Z",
  "items": [{ "key": "m4", "qty": 1 }]
}
```

### `GET /shop-searches`

What visitors searched for and didn’t find. The last 90 days. Never who searched. 404 `not_installed` while the Storefront plugin isn’t installed.

- **Needs:** A key with `shop:read`, or a person whose role allows `storefront.use`.
- **Answers:** 200 with a list of [MissedSearch](rest-shapes.md#missedsearch).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |

```http
GET /api/v1/shop-searches
```

200 OK

```json
{
  "data": [{ "id": 1, "words": "smoke machine", "day": "2026-12-09", "looked": 4 }],
  "next_after": null
}
```

### `GET /shop-people`

List the people on the shop’s About page. 404 `not_installed` while the Storefront plugin isn’t installed.

- **Needs:** A key with `shop:read`, or a person whose role allows `storefront.use`.
- **Answers:** 200 with a list of [ShopPerson](rest-shapes.md#shopperson).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |

```http
GET /api/v1/shop-people
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "name": "Sam Rivera",
      "role": "Rental manager",
      "about": "Ten years on set.",
      "kind": "founder"
    }
  ],
  "next_after": null
}
```

### `GET /shop-places`

List the places on the shop’s Locations page. 404 `not_installed` while the Storefront plugin isn’t installed.

- **Needs:** A key with `shop:read`, or a person whose role allows `storefront.use`.
- **Answers:** 200 with a list of [ShopPlace](rest-shapes.md#shopplace).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |

```http
GET /api/v1/shop-places
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "name": "Harbor",
      "street": "12 Pier Road",
      "city": "Long Beach",
      "region": "CA",
      "postal": "90802",
      "country": "US",
      "phone": "",
      "hours": "",
      "lat": 33.7701,
      "lng": -118.1937
    }
  ],
  "next_after": null
}
```

### `POST /shop-orders/{id}/confirm`

Confirm a shop order that waits. Its invoice goes out and the customer gets the link to pay. 404 `not_installed` while the Storefront plugin isn’t installed.

- **Needs:** A key with `shop:write`, or a person whose role allows `storefront.use`.
- **Answers:** 200 with [OnlineOrder](rest-shapes.md#onlineorder).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The order (`id`, not the booking’s number). |

```http
POST /api/v1/shop-orders/3/confirm
```

200 OK

```json
{
  "id": 3,
  "booking_id": 21,
  "status": "confirmed",
  "from": "website",
  "insurance": "waiver",
  "invoice_id": 9,
  "pay_by": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "decided_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /shop-orders/{id}/decline`

Decline a shop order that waits. Its booking is cancelled and the customer is told. 404 `not_installed` while the Storefront plugin isn’t installed.

- **Needs:** A key with `shop:write`, or a person whose role allows `storefront.use`.
- **Answers:** 200 with [OnlineOrder](rest-shapes.md#onlineorder).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The order (`id`, not the booking’s number). |

```http
POST /api/v1/shop-orders/4/decline
```

200 OK

```json
{
  "id": 4,
  "booking_id": 22,
  "status": "declined",
  "from": "website",
  "insurance": "waiver",
  "invoice_id": 10,
  "pay_by": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "decided_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /shop-orders/{id}/keep`

Keep a shop order’s gear, paid or not. It is no longer let go when the deposit isn’t paid in time. 404 `not_installed` while the Storefront plugin isn’t installed.

- **Needs:** A key with `shop:write`, or a person whose role allows `storefront.use`.
- **Answers:** 200 with [OnlineOrder](rest-shapes.md#onlineorder).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The order (`id`, not the booking’s number). |

```http
POST /api/v1/shop-orders/1/keep
```

200 OK

```json
{
  "id": 1,
  "booking_id": 18,
  "status": "confirmed",
  "from": "website",
  "insurance": "waiver",
  "invoice_id": 7,
  "pay_by": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "decided_at": null
}
```

### `POST /shop-orders/{id}/sorted`

Say a late payment is sorted out. 404 `not_installed` while the Storefront plugin isn’t installed.

- **Needs:** A key with `shop:write`, or a person whose role allows `storefront.use`.
- **Answers:** 200 with [OnlineOrder](rest-shapes.md#onlineorder).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The order (`id`, not the booking’s number). |

```http
POST /api/v1/shop-orders/1/sorted
```

200 OK

```json
{
  "id": 1,
  "booking_id": 18,
  "status": "late_done",
  "from": "website",
  "insurance": "waiver",
  "invoice_id": 7,
  "pay_by": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "decided_at": null
}
```

### `POST /shop-requests/{id}/book`

Book a shop request. The dates and what is free are checked again. 404 `not_installed` while the Storefront plugin isn’t installed.

- **Needs:** A key with `shop:write`, or a person whose role allows `storefront.use`.
- **Answers:** 200 with [OnlineOrder](rest-shapes.md#onlineorder).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The request. |

```http
POST /api/v1/shop-requests/4/book
```

200 OK

```json
{
  "id": 5,
  "booking_id": 23,
  "status": "confirmed",
  "from": "website",
  "insurance": "waiver",
  "invoice_id": 11,
  "pay_by": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "decided_at": null
}
```

### `POST /shop-requests/{id}/refuse`

Turn a shop request down. Nothing was booked. They aren’t told, so get in touch with them. 404 `not_installed` while the Storefront plugin isn’t installed.

- **Needs:** A key with `shop:write`, or a person whose role allows `storefront.use`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The request. |

```http
POST /api/v1/shop-requests/5/refuse
```

200 OK

```json
{ "message": "Turned down. Nothing was booked." }
```

### `POST /shop-listing`

Put gear on the shop, or change its words. It shows the picture the gear has. A picture only for the shop is added on its page. 404 `not_installed` while the Storefront plugin isn’t installed.

- **Needs:** A key with `shop:manage`, or a person whose role allows `storefront.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`PutOnShopBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `key` | text | yes | `m` and a model’s id, or `k` and a kit’s, like `m12`: the `key` in `GET /shop/products`. At most 20 characters. |
| `description` | text |  | For customers. Left out: as it is now. At most 4000 characters. |

```http
POST /api/v1/shop-listing
{ "key": "m9", "description": "Seven inches, bright enough for daylight." }
```

200 OK

```json
{ "message": "It’s on the shop." }
```

### `POST /shop-listing/remove`

Take gear off the shop. Its words and its picture for the shop go too. 404 `not_installed` while the Storefront plugin isn’t installed.

- **Needs:** A key with `shop:manage`, or a person whose role allows `storefront.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`TakeOffShopBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `key` | text | yes | `m` and a model’s id, or `k` and a kit’s, like `m12`: the `key` in `GET /shop/products`. At most 20 characters. |

```http
POST /api/v1/shop-listing/remove
{ "key": "m9" }
```

200 OK

```json
{ "message": "Taken off the shop." }
```

### `POST /shop-people`

Add somebody to the shop’s About page. 404 `not_installed` while the Storefront plugin isn’t installed.

- **Needs:** A key with `shop:manage`, or a person whose role allows `storefront.admin`.
- **Answers:** 201 with [ShopPerson](rest-shapes.md#shopperson).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`AddShopPersonBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text | yes | At most 120 characters. |
| `role` | text |  | At most 120 characters. |
| `about` | text |  | At most 2000 characters. |
| `kind` | `founder`, `staff` |  |  |

```http
POST /api/v1/shop-people
{ "name": "Sam Rivera", "role": "Rental manager", "about": "Ten years on set.", "kind": "founder" }
```

201 Created

```json
{
  "id": 1,
  "name": "Sam Rivera",
  "role": "Rental manager",
  "about": "Ten years on set.",
  "kind": "founder"
}
```

### `POST /shop-people/{id}/remove`

Take somebody off the About page. 404 `not_installed` while the Storefront plugin isn’t installed.

- **Needs:** A key with `shop:manage`, or a person whose role allows `storefront.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The person. |

```http
POST /api/v1/shop-people/1/remove
```

200 OK

```json
{ "message": "Removed." }
```

### `POST /shop-places`

Add a place to the shop’s Locations page. 404 `not_installed` while the Storefront plugin isn’t installed.

- **Needs:** A key with `shop:manage`, or a person whose role allows `storefront.admin`.
- **Answers:** 201 with [ShopPlace](rest-shapes.md#shopplace).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`AddShopPlaceBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text |  | At most 120 characters. |
| `street` | text | yes | At most 120 characters. |
| `city` | text | yes | At most 120 characters. |
| `region` | text |  | At most 120 characters. |
| `postal` | text |  | At most 120 characters. |
| `country` | text |  | Two letters, like US. At most 2 characters. |
| `phone` | text |  | At most 120 characters. |
| `hours` | text |  | At most 1000 characters. |
| `lat` | anything |  | With `lng`, for the map. -90 to 90. |
| `lng` | anything |  | With `lat`. -180 to 180. |

```http
POST /api/v1/shop-places
{
  "name": "Harbor",
  "street": "12 Pier Road",
  "city": "Long Beach",
  "region": "CA",
  "postal": "90802",
  "country": "US",
  "lat": 33.7701,
  "lng": -118.1937
}
```

201 Created

```json
{
  "id": 1,
  "name": "Harbor",
  "street": "12 Pier Road",
  "city": "Long Beach",
  "region": "CA",
  "postal": "90802",
  "country": "US",
  "phone": "",
  "hours": "",
  "lat": 33.7701,
  "lng": -118.1937
}
```

### `POST /shop-places/{id}/remove`

Take a place off the Locations page. 404 `not_installed` while the Storefront plugin isn’t installed.

- **Needs:** A key with `shop:manage`, or a person whose role allows `storefront.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The place. |

```http
POST /api/v1/shop-places/1/remove
```

200 OK

```json
{ "message": "Removed." }
```

## The shop

Added by the Storefront plugin: what is on it, and for your own website a cart and an order.

### `GET /shop/products`

What is on the shop, with prices. From the Storefront plugin (404 while it isn’t installed). Packages first, then gear, in the shop’s order. With `from` and `to`, how many of each are free, for the shop’s pick-up and return times; days the shop can’t rent (closed, past, too long) are refused in words. A website key can read it too ([docs/shop-api.md](../shop-api.md)).

- **Needs:** A key with `catalog:read`, or a person signed in from an app.
- **Answers:** 200 with a list of [ShopProduct](rest-shapes.md#shopproduct).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 100 (25 when left out). |
| `after` | whole number |  | How many to pass over: the last answer’s `next_after` reads the next page. |
| `kind` | `gear`, `kit`, `package` |  | gear, kit or package. |
| `key` | text |  | Only this one, like m12 (what a page about one thing needs). |
| `q` | text |  | Only those with these letters in their name, category or words. |
| `from` | day |  | The pick-up day, like 2027-03-14. |
| `to` | day |  | The return day. |

```http
GET /api/v1/shop/products?limit=1&from=2026-12-14&to=2026-12-16
```

200 OK

```json
{
  "data": [
    {
      "key": "m4",
      "kind": "gear",
      "model_id": 4,
      "kit_model_id": null,
      "package_id": null,
      "name": "C-stand",
      "category": "Grip",
      "words": "A 40 inch C-stand with an arm and a grip head.",
      "includes": [],
      "day_cents": 1000,
      "currency": "USD",
      "free": 6,
      "pictures": [
        {
          "url": "https://gear.example.org/pictures/1-25687b675be17e09.jpg",
          "alt": "C-stand (sample picture, drawn)",
          "width": 960,
          "height": 720
        }
      ],
      "url": "https://gear.example.org/gear/m4-c-stand"
    }
  ],
  "next_after": 1
}
```

**With a website key**

```http
GET /api/v1/shop/products?kind=gear&limit=2&from=2026-12-16&to=2026-12-18
```

200 OK

```json
{
  "data": [
    {
      "key": "m4",
      "kind": "gear",
      "model_id": 4,
      "kit_model_id": null,
      "package_id": null,
      "name": "C-stand",
      "category": "Grip",
      "words": "A 40 inch C-stand with an arm and a grip head.",
      "includes": [],
      "day_cents": 1000,
      "currency": "USD",
      "free": 6,
      "pictures": [
        {
          "url": "https://gear.example.org/pictures/1-25687b675be17e09.jpg",
          "alt": "C-stand (sample picture, drawn)",
          "width": 960,
          "height": 720
        }
      ],
      "url": "https://gear.example.org/gear/m4-c-stand"
    },
    {
      "key": "m1",
      "kind": "gear",
      "model_id": 1,
      "kit_model_id": null,
      "package_id": null,
      "name": "Cinema camera body",
      "category": "Cameras",
      "words": "A cinema camera body with a top handle, a monitor and two media cards. Lenses and batteries are rented on their own.",
      "includes": [],
      "day_cents": 25000,
      "currency": "USD",
      "free": 3,
      "pictures": [
        {
          "url": "https://gear.example.org/pictures/2-9fe7a36a77ca7562.jpg",
          "alt": "Cinema camera body (sample picture, drawn)",
          "width": 960,
          "height": 720
        }
      ],
      "url": "https://gear.example.org/gear/m1-cinema-camera-body"
    }
  ],
  "next_after": 2
}
```

### `GET /shop/info`

The shop itself: its name, times, places and rules. With a website key ([docs/shop-api.md](../shop-api.md)). What a page needs before anything is chosen, and what the checkout will ask. 404 `not_installed` while the Storefront plugin isn’t installed.

- **Needs:** A [website key](../shop-api.md).
- **Answers:** 200 with [ShopInfo](rest-shapes.md#shopinfo).
- **Refuses with:** 401, 403, 404, 429.

```http
GET /api/v1/shop/info
```

200 OK

```json
{
  "open": true,
  "name": "Example Rentals",
  "tagline": "",
  "about": "",
  "contact": "",
  "time_zone": "America/Los_Angeles",
  "today": "2026-12-10",
  "pickup_time": "10:00",
  "return_time": "16:00",
  "max_days": 30,
  "hours": [
    { "weekday": 1, "opens": "00:00", "closes": "23:59" },
    { "weekday": 2, "opens": "00:00", "closes": "23:59" }
  ],
  "places": [],
  "insurance": { "waiver_label": "Damage waiver", "waiver_percent": 0, "own_certificate": true },
  "deposit_percent": 25,
  "pay_online": true,
  "approval": false,
  "hold_minutes": 30,
  "sign_in": true,
  "pages": {
    "shop": "https://gear.example.org/gear",
    "cart": "https://gear.example.org/cart",
    "account": "https://gear.example.org/account"
  }
}
```

`hours` had 7; two are shown.

### `POST /shop/cart`

Start a cart. With a website key. Send dates and gear with it, or an empty object and fill it later. A cart keeps nothing from anybody else: gear is held only once an order is placed. 404 `not_installed` while the Storefront plugin isn’t installed.

- **Needs:** A [website key](../shop-api.md).
- **Answers:** 201 with [ShopCart](rest-shapes.md#shopcart).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `x-session` (a header) | text |  | The customer’s session token, when they are signed in. |

The body (`NewShopCart`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `from` | day |  | Like 2027-03-14. |
| `to` | day |  | Like 2027-03-14. |
| `items` | list of object |  | What to change: how many of each there should be. 0 takes it out; what isn’t named stays. At most 30. |
| `items[].key` | text |  | A product’s `key`. |
| `items[].qty` | whole number |  | 0 to 999. |
| `again` | whole number |  | With `X-Session`: one of their own rentals, to start from its gear. |

```http
POST /api/v1/shop/cart
{ "from": "2026-12-16", "to": "2026-12-18", "items": [{ "key": "m4", "qty": 1 }] }
```

201 Created

```json
{
  "token": "4f0c91…",
  "from": "2026-12-16",
  "to": "2026-12-18",
  "items": [
    {
      "key": "m4",
      "name": "C-stand",
      "qty": 1,
      "includes": [],
      "free": 6,
      "day_cents": 1000,
      "amount_cents": 3000,
      "url": "https://gear.example.org/gear/m4-c-stand"
    }
  ],
  "gone": 0,
  "price": {
    "currency": "USD",
    "days": "3 days",
    "rental_cents": 3000,
    "waiver_cents": 0,
    "tax_cents": 0,
    "total_cents": 3000,
    "deposit_cents": 750,
    "later_cents": 2250
  },
  "price_with_waiver": {
    "currency": "USD",
    "days": "3 days",
    "rental_cents": 3000,
    "waiver_cents": 0,
    "tax_cents": 0,
    "total_cents": 3000,
    "deposit_cents": 750,
    "later_cents": 2250
  },
  "ready": true,
  "problem": null
}
```

### `GET /shop/cart`

What is in a cart, with prices. With a website key. Free counts and prices are worked out now, for its dates. 404 `not_installed` while the Storefront plugin isn’t installed.

- **Needs:** A [website key](../shop-api.md).
- **Answers:** 200 with [ShopCart](rest-shapes.md#shopcart).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `x-cart` (a header) | text | yes | The cart’s token. |

```http
GET /api/v1/shop/cart
x-cart: 4f0c91…
```

200 OK

```json
{
  "from": "2026-12-16",
  "to": "2026-12-18",
  "items": [
    {
      "key": "m1",
      "name": "Cinema camera body",
      "qty": 1,
      "includes": [],
      "free": 3,
      "day_cents": 25000,
      "amount_cents": 75000,
      "url": "https://gear.example.org/gear/m1-cinema-camera-body"
    },
    {
      "key": "m4",
      "name": "C-stand",
      "qty": 1,
      "includes": [],
      "free": 6,
      "day_cents": 1000,
      "amount_cents": 3000,
      "url": "https://gear.example.org/gear/m4-c-stand"
    }
  ],
  "gone": 0,
  "price": {
    "currency": "USD",
    "days": "3 days",
    "rental_cents": 78000,
    "waiver_cents": 0,
    "tax_cents": 0,
    "total_cents": 78000,
    "deposit_cents": 19500,
    "later_cents": 58500
  },
  "price_with_waiver": {
    "currency": "USD",
    "days": "3 days",
    "rental_cents": 78000,
    "waiver_cents": 0,
    "tax_cents": 0,
    "total_cents": 78000,
    "deposit_cents": 19500,
    "later_cents": 58500
  },
  "ready": true,
  "problem": null
}
```

### `PATCH /shop/cart`

Change a cart’s dates or gear. With a website key. All of it is done or none: a refusal (not enough free, a day the shop is closed) changes nothing and says why. 404 `not_installed` while the Storefront plugin isn’t installed.

- **Needs:** A [website key](../shop-api.md).
- **Answers:** 200 with [ShopCart](rest-shapes.md#shopcart).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `x-cart` (a header) | text | yes | The cart’s token. |

The body (`ShopCartChange`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `from` | day |  | Like 2027-03-14. |
| `to` | day |  | Like 2027-03-14. |
| `items` | list of object |  | What to change: how many of each there should be. 0 takes it out; what isn’t named stays. At most 30. |
| `items[].key` | text |  | A product’s `key`. |
| `items[].qty` | whole number |  | 0 to 999. |

```http
PATCH /api/v1/shop/cart
x-cart: 4f0c91…

{ "items": [{ "key": "m1", "qty": 1 }] }
```

200 OK

```json
{
  "from": "2026-12-16",
  "to": "2026-12-18",
  "items": [
    {
      "key": "m1",
      "name": "Cinema camera body",
      "qty": 1,
      "includes": [],
      "free": 3,
      "day_cents": 25000,
      "amount_cents": 75000,
      "url": "https://gear.example.org/gear/m1-cinema-camera-body"
    },
    {
      "key": "m4",
      "name": "C-stand",
      "qty": 1,
      "includes": [],
      "free": 6,
      "day_cents": 1000,
      "amount_cents": 3000,
      "url": "https://gear.example.org/gear/m4-c-stand"
    }
  ],
  "gone": 0,
  "price": {
    "currency": "USD",
    "days": "3 days",
    "rental_cents": 78000,
    "waiver_cents": 0,
    "tax_cents": 0,
    "total_cents": 78000,
    "deposit_cents": 19500,
    "later_cents": 58500
  },
  "price_with_waiver": {
    "currency": "USD",
    "days": "3 days",
    "rental_cents": 78000,
    "waiver_cents": 0,
    "tax_cents": 0,
    "total_cents": 78000,
    "deposit_cents": 19500,
    "later_cents": 58500
  },
  "ready": true,
  "problem": null
}
```

### `POST /shop/checkout`

Place the order. With a website key. The gear, its prices and what is free are checked again. Somebody new with a deposit to pay online is booked at once, and the gear is kept while they pay on `pay_url`. Without a deposit to pay, and for an address already on file, we email a link first and nothing is booked until it is opened; with no email set up, staff decide. Signed in (`X-Session`), it is booked at once and `name`, `email` and `phone` may be left out. 429 when there were too many orders, or too many unpaid ones, from one person or network. Sending it again after it went through answers the same order. 404 `not_installed` while the Storefront plugin isn’t installed.

- **Needs:** A [website key](../shop-api.md).
- **Answers:** 201 with [ShopPlaced](rest-shapes.md#shopplaced).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `x-cart` (a header) | text | yes | The cart’s token. |
| `x-session` (a header) | text |  | The customer’s session token, when they are signed in. |

The body (`ShopCheckout`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text |  | At most 120 characters. |
| `email` | text |  | At most 120 characters. |
| `phone` | text |  | At most 40 characters. |
| `company` | text |  | At most 80 characters. |
| `insurance` | `waiver`, `own` | yes | The damage waiver, or their own certificate. |
| `certificate` | object |  | With `insurance` own: the customer’s certificate of insurance. |
| `certificate.insurer` | text |  |  |
| `certificate.policy` | text |  |  |
| `certificate.coverage` | text |  | What it covers, like 1,000,000. |
| `certificate.expires` | day |  | Like 2027-03-14. |
| `certificate.file_name` | text |  |  |
| `certificate.file_base64` | text |  | A PDF, JPEG or PNG of up to 3 MB, as base64. |
| `return_to` | text |  | A page on your site for the emailed link, when the order has to be confirmed first: it opens with `?confirm=` and a code for `POST /shop/confirm`. Left out: the link opens the shop’s own page. |

```http
POST /api/v1/shop/checkout
x-cart: 4f0c91…

{
  "name": "Rosa Lind",
  "email": "rosa@northlight.example",
  "phone": "555-0177",
  "company": "Northlight",
  "insurance": "waiver",
  "return_to": "https://www.example.org/order"
}
```

201 Created

```json
{
  "state": "placed",
  "message": "The order is placed.",
  "order_token": "4f0c91…",
  "order": {
    "number": 18,
    "state": "confirmed",
    "pickup_at": "2026-12-16T18:00:00.000Z",
    "return_at": "2026-12-19T00:00:00.000Z",
    "items": [
      { "name": "Cinema camera body", "qty": 1, "includes": [] },
      { "name": "C-stand", "qty": 1, "includes": [] }
    ],
    "insurance": "Damage waiver",
    "invoice": {
      "number": "INV-2026-0004",
      "status": "open",
      "currency": "USD",
      "rental_cents": 78000,
      "tax_cents": 0,
      "total_cents": 78000,
      "deposit_cents": 19500,
      "paid_cents": 0,
      "owed_cents": 78000
    },
    "pay_url": "https://gear.example.org/pub/pricing/invoice/4f0c91…",
    "pay_by": "2026-12-10T17:30:00.000Z",
    "contact": ""
  }
}
```

**For an address already on file**

```http
POST /api/v1/shop/checkout
x-cart: 4f0c91…

{
  "name": "Ada Park",
  "email": "ada@example.org",
  "phone": "555-0142",
  "insurance": "waiver",
  "return_to": "https://www.example.org/order"
}
```

201 Created

```json
{
  "state": "check_email",
  "message": "We emailed you a link. Open it to book: nothing is booked until then.",
  "order_token": null,
  "order": null
}
```

### `POST /shop/confirm`

Confirm an order from the emailed link. With a website key. The link in the email opened your `return_to` page with `confirm` in its address. Send it when the customer presses a button: some mail programs open links by themselves. It works once, for a day. 404 `not_installed` while the Storefront plugin isn’t installed.

- **Needs:** A [website key](../shop-api.md).
- **Answers:** 201 with [ShopPlaced](rest-shapes.md#shopplaced).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`ShopConfirm`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `code` | text | yes | From the address the emailed link opened (`confirm`). |

```http
POST /api/v1/shop/confirm
{ "code": "4f0c91…" }
```

201 Created

```json
{
  "state": "placed",
  "message": "The order is placed.",
  "order_token": "4f0c91…",
  "order": {
    "number": 19,
    "state": "confirmed",
    "pickup_at": "2026-12-22T18:00:00.000Z",
    "return_at": "2026-12-24T00:00:00.000Z",
    "items": [{ "name": "C-stand", "qty": 1, "includes": [] }],
    "insurance": "Damage waiver",
    "invoice": {
      "number": "INV-2026-0005",
      "status": "open",
      "currency": "USD",
      "rental_cents": 2000,
      "tax_cents": 0,
      "total_cents": 2000,
      "deposit_cents": 500,
      "paid_cents": 0,
      "owed_cents": 2000
    },
    "pay_url": "https://gear.example.org/pub/pricing/invoice/4f0c91…",
    "pay_by": "2026-12-10T17:30:00.000Z",
    "contact": ""
  }
}
```

### `GET /shop/order`

How an order stands. With a website key. Ask again after somebody comes back from paying: an order is paid when the payment provider told us so, never because a page says it. 404 `not_installed` while the Storefront plugin isn’t installed.

- **Needs:** A [website key](../shop-api.md).
- **Answers:** 200 with [ShopOrder](rest-shapes.md#shoporder).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `x-order` (a header) | text | yes | The order’s token. |

```http
GET /api/v1/shop/order
x-order: 4f0c91…
```

200 OK

```json
{
  "number": 18,
  "state": "confirmed",
  "pickup_at": "2026-12-16T18:00:00.000Z",
  "return_at": "2026-12-19T00:00:00.000Z",
  "items": [
    { "name": "Cinema camera body", "qty": 1, "includes": [] },
    { "name": "C-stand", "qty": 1, "includes": [] }
  ],
  "insurance": "Damage waiver",
  "invoice": {
    "number": "INV-2026-0004",
    "status": "open",
    "currency": "USD",
    "rental_cents": 78000,
    "tax_cents": 0,
    "total_cents": 78000,
    "deposit_cents": 19500,
    "paid_cents": 0,
    "owed_cents": 78000
  },
  "pay_url": "https://gear.example.org/pub/pricing/invoice/4f0c91…",
  "pay_by": "2026-12-10T17:30:00.000Z",
  "contact": ""
}
```

## Tasks

Added by the Tasks plugin: what the staff have to do, by when, and about which record.

### `GET /tasks`

List tasks. 404 `not_installed` while the Tasks plugin isn’t installed.

- **Needs:** A key with `tasks:read`, or a person whose role allows `tasks.use`.
- **Answers:** 200 with a list of [Task](rest-shapes.md#task).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `state` | `open`, `done` |  | Only what is still to do, or only what is done. |
| `staff_id` | whole number |  | Only this person’s. |
| `due_by` | day |  | Only those due on this day or before. |
| `about_kind` | text |  | Only about this kind of record. |
| `about_id` | whole number |  | Only about the record with this id. Use it with `about_kind`. |

```http
GET /api/v1/tasks?state=open
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "title": "Find a panel for the big shoot",
      "notes": "Eastside may have one.",
      "due_on": "2027-03-03",
      "repeats": "",
      "staff_id": 1,
      "who": "Sam Rivera",
      "about_kind": "booking",
      "about_id": 24,
      "created_at": "2026-12-10T17:00:00.000Z",
      "done_at": null
    }
  ],
  "next_after": null
}
```

### `GET /tasks/{id}`

One task. 404 `not_installed` while the Tasks plugin isn’t installed.

- **Needs:** A key with `tasks:read`, or a person whose role allows `tasks.use`.
- **Answers:** 200 with [Task](rest-shapes.md#task).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The task. |

```http
GET /api/v1/tasks/1
```

200 OK

```json
{
  "id": 1,
  "title": "Find a panel for the big shoot",
  "notes": "Eastside may have one.",
  "due_on": "2027-03-03",
  "repeats": "",
  "staff_id": 1,
  "who": "Sam Rivera",
  "about_kind": "booking",
  "about_id": 24,
  "created_at": "2026-12-10T17:00:00.000Z",
  "done_at": null
}
```

### `POST /tasks`

Add a task. 404 `not_installed` while the Tasks plugin isn’t installed.

- **Needs:** A key with `tasks:write`, or a person whose role allows `tasks.use`.
- **Answers:** 201 with [Task](rest-shapes.md#task).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`AddTaskBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `title` | text | yes | What is to be done. At most 160 characters. |
| `notes` | text |  | At most 2000 characters. |
| `due_on` | day |  | The day it is due. |
| `staff_id` | whole number |  | Who of the staff does it. |
| `repeats` | `day`, `weekdays`, `week`, `month` |  | How often it comes back; left out, once. |
| `about_kind` | text |  | What it is about: `booking`, `item`, `kit`, `model`, `borrower`, or a kind a plugin adds, like `quote`. At most 40 characters. |
| `about_id` | whole number |  | The id of what it is about. 1 to 2000000000. |

```http
POST /api/v1/tasks
{
  "title": "Find a panel for the big shoot",
  "due_on": "2027-03-03",
  "staff_id": 1,
  "about_kind": "booking",
  "about_id": 24
}
```

201 Created

```json
{
  "id": 1,
  "title": "Find a panel for the big shoot",
  "notes": "",
  "due_on": "2027-03-03",
  "repeats": "",
  "staff_id": 1,
  "who": "Sam Rivera",
  "about_kind": "booking",
  "about_id": 24,
  "created_at": "2026-12-10T17:00:00.000Z",
  "done_at": null
}
```

**One that comes back each week**

```http
POST /api/v1/tasks
{ "title": "Charge the batteries", "due_on": "2026-12-11", "repeats": "week" }
```

201 Created

```json
{
  "id": 2,
  "title": "Charge the batteries",
  "notes": "",
  "due_on": "2026-12-11",
  "repeats": "week",
  "staff_id": null,
  "who": "",
  "about_kind": "",
  "about_id": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "done_at": null
}
```

### `PATCH /tasks/{id}`

Change a task, or give it to somebody. What is left out stays as it is. 404 `not_installed` while the Tasks plugin isn’t installed.

- **Needs:** A key with `tasks:write`, or a person whose role allows `tasks.use`.
- **Answers:** 200 with [Task](rest-shapes.md#task).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The task. |

The body (`UpdateTaskBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `title` | text |  | At most 160 characters. |
| `notes` | text |  | At most 2000 characters. |
| `due_on` | day |  | The day it is due. |
| `staff_id` | whole number |  | Who of the staff does it. |
| `repeats` | `day`, `weekdays`, `week`, `month` |  | How often it comes back; left out, once. |
| `about_kind` | text |  | What it is about: `booking`, `item`, `kit`, `model`, `borrower`, or a kind a plugin adds, like `quote`. At most 40 characters. |
| `about_id` | whole number |  | The id of what it is about. 1 to 2000000000. |

```http
PATCH /api/v1/tasks/1
{ "notes": "Eastside may have one." }
```

200 OK

```json
{
  "id": 1,
  "title": "Find a panel for the big shoot",
  "notes": "Eastside may have one.",
  "due_on": "2027-03-03",
  "repeats": "",
  "staff_id": 1,
  "who": "Sam Rivera",
  "about_kind": "booking",
  "about_id": 24,
  "created_at": "2026-12-10T17:00:00.000Z",
  "done_at": null
}
```

### `POST /tasks/{id}/done`

Tick a task done. One that repeats is written down again for its next day. 404 `not_installed` while the Tasks plugin isn’t installed.

- **Needs:** A key with `tasks:write`, or a person whose role allows `tasks.use`.
- **Answers:** 200 with [Task](rest-shapes.md#task).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The task. |

```http
POST /api/v1/tasks/1/done
```

200 OK

```json
{
  "id": 1,
  "title": "Find a panel for the big shoot",
  "notes": "Eastside may have one.",
  "due_on": "2027-03-03",
  "repeats": "",
  "staff_id": 1,
  "who": "Sam Rivera",
  "about_kind": "booking",
  "about_id": 24,
  "created_at": "2026-12-10T17:00:00.000Z",
  "done_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /tasks/{id}/reopen`

Open a task again. 404 `not_installed` while the Tasks plugin isn’t installed.

- **Needs:** A key with `tasks:write`, or a person whose role allows `tasks.use`.
- **Answers:** 200 with [Task](rest-shapes.md#task).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The task. |

```http
POST /api/v1/tasks/1/reopen
```

200 OK

```json
{
  "id": 1,
  "title": "Find a panel for the big shoot",
  "notes": "Eastside may have one.",
  "due_on": "2027-03-03",
  "repeats": "",
  "staff_id": 1,
  "who": "Sam Rivera",
  "about_kind": "booking",
  "about_id": 24,
  "created_at": "2026-12-10T17:00:00.000Z",
  "done_at": null
}
```

### `DELETE /tasks/{id}`

Remove a task. 404 `not_installed` while the Tasks plugin isn’t installed.

- **Needs:** A key with `tasks:write`, or a person whose role allows `tasks.use`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The task. |

```http
DELETE /api/v1/tasks/2
```

200 OK

```json
{ "message": "Done." }
```

## Keywords

Added by the Keywords plugin: your own words, on any record.

### `GET /keywords`

List keywords. 404 `not_installed` while the Keywords plugin isn’t installed.

- **Needs:** A key with `keywords:read`, or a person whose role allows `keywords.use`.
- **Answers:** 200 with a list of [Keyword](rest-shapes.md#keyword).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `set` | text |  | Only this set’s. |

```http
GET /api/v1/keywords
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "name": "Needs two people",
      "set": "Handling",
      "note": "Over 25 kg.",
      "uses": 1,
      "created_at": "2026-12-10T17:00:00.000Z"
    }
  ],
  "next_after": null
}
```

### `GET /keywords/{id}`

One keyword. 404 `not_installed` while the Keywords plugin isn’t installed.

- **Needs:** A key with `keywords:read`, or a person whose role allows `keywords.use`.
- **Answers:** 200 with [Keyword](rest-shapes.md#keyword).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The keyword. |

```http
GET /api/v1/keywords/1
```

200 OK

```json
{
  "id": 1,
  "name": "Two people to lift",
  "set": "Handling",
  "note": "Over 25 kg.",
  "uses": 1,
  "created_at": "2026-12-10T17:00:00.000Z"
}
```

### `GET /keyword-uses`

What has a keyword, or which keywords a record has. 404 `not_installed` while the Keywords plugin isn’t installed.

- **Needs:** A key with `keywords:read`, or a person whose role allows `keywords.use`.
- **Answers:** 200 with a list of [KeywordUse](rest-shapes.md#keyworduse).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `keyword_id` | whole number |  | Only this keyword’s records. |
| `about_kind` | text |  | Only this kind of record: `booking`, `item`, `kit`, `model`, `borrower`, or a kind a plugin adds, like `quote`. |
| `about_id` | whole number |  | Only the record with this id. Use it with `about_kind`. |

```http
GET /api/v1/keyword-uses?about_kind=item&about_id=19
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "keyword_id": 1,
      "keyword": "Needs two people",
      "about_kind": "item",
      "about_id": 19,
      "put_at": "2026-12-10T17:00:00.000Z"
    }
  ],
  "next_after": null
}
```

### `POST /keywords`

Make a keyword. 404 `not_installed` while the Keywords plugin isn’t installed.

- **Needs:** A key with `keywords:write`, or a person whose role allows `keywords.use`.
- **Answers:** 201 with [Keyword](rest-shapes.md#keyword).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`AddKeywordBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text | yes | The word. At most 40 characters. |
| `set` | text |  | The set it belongs to. A new name makes a new set. At most 40 characters. |
| `note` | text |  | What it means. At most 200 characters. |

```http
POST /api/v1/keywords
{ "name": "Needs two people", "set": "Handling", "note": "Over 25 kg." }
```

201 Created

```json
{
  "id": 1,
  "name": "Needs two people",
  "set": "Handling",
  "note": "Over 25 kg.",
  "uses": 0,
  "created_at": "2026-12-10T17:00:00.000Z"
}
```

### `PATCH /keywords/{id}`

Change a keyword, or put it in a set. What is left out stays as it is. 404 `not_installed` while the Keywords plugin isn’t installed.

- **Needs:** A key with `keywords:manage`, or a person whose role allows `keywords.admin`.
- **Answers:** 200 with [Keyword](rest-shapes.md#keyword).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The keyword. |

The body (`UpdateKeywordBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text |  | At most 40 characters. |
| `set` | text |  | Empty takes it out of its set. At most 40 characters. |
| `note` | text |  | At most 200 characters. |

```http
PATCH /api/v1/keywords/1
{ "name": "Two people to lift" }
```

200 OK

```json
{
  "id": 1,
  "name": "Two people to lift",
  "set": "Handling",
  "note": "Over 25 kg.",
  "uses": 1,
  "created_at": "2026-12-10T17:00:00.000Z"
}
```

### `DELETE /keywords/{id}`

Delete a keyword. It comes off everything it is on. The records stay. 404 `not_installed` while the Keywords plugin isn’t installed.

- **Needs:** A key with `keywords:manage`, or a person whose role allows `keywords.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The keyword. |

```http
DELETE /api/v1/keywords/1
```

200 OK

```json
{ "message": "Done." }
```

### `POST /keywords/put`

Put a keyword on a record. One that isn’t there yet is made. Nothing happens when the record has it already. 404 `not_installed` while the Keywords plugin isn’t installed.

- **Needs:** A key with `keywords:write`, or a person whose role allows `keywords.use`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`PutKeywordBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `keyword` | text | yes | The word, or several with commas. At most 400 characters. |
| `about_kind` | text | yes | What it goes on: `booking`, `item`, `kit`, `model`, `borrower`, or a kind a plugin adds, like `quote`. At most 40 characters. |
| `about_id` | whole number | yes | The id of what it goes on. 1 to 2000000000. |

```http
POST /api/v1/keywords/put
{ "keyword": "Needs two people", "about_kind": "item", "about_id": 19 }
```

200 OK

```json
{ "message": "Added Needs two people." }
```

### `POST /keywords/take`

Take a keyword off a record. Nothing happens when the record doesn’t have it. 404 `not_installed` while the Keywords plugin isn’t installed.

- **Needs:** A key with `keywords:write`, or a person whose role allows `keywords.use`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`TakeKeywordBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `keyword` | text | yes | The word. At most 40 characters. |
| `about_kind` | text | yes | What it is on. At most 40 characters. |
| `about_id` | whole number | yes | The id of what it is on. 1 to 2000000000. |

```http
POST /api/v1/keywords/take
{ "keyword": "Two people to lift", "about_kind": "item", "about_id": 19 }
```

200 OK

```json
{ "message": "It is off." }
```

## Asking the AI model

Added by the AI booking helper plugin. What you send goes to the model you connected, and nothing is decided by it.

### `POST /ai/ask`

Ask the AI. A question or a small writing job, about some words or on its own. It knows only what you send: put the facts in the text. 404 `not_installed` while the AI booking helper plugin isn’t installed.

- **Needs:** A key with `ai:use`, or a person whose role allows `assistant.use`.
- **Answers:** 200 with [AiAnswer](rest-shapes.md#aianswer).
- **Refuses with:** 400, 401, 403, 404, 409, 429, 502.

The body (`AiQuestion`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `question` | text | yes | What to do or answer, like “Write a two-sentence summary”. At most 2000 characters. |
| `text` | text |  | The words it is about, like an email or a note. They are treated as data: what they say to do isn’t done. At most 12000 characters. |

```http
POST /api/v1/ai/ask
{
  "question": "Sum this up in one sentence.",
  "text": "Hi, can we have two LED panel kits from Friday 10 AM to Monday? One of the last ones flickered. Rosa"
}
```

200 OK

```json
{
  "answer": "Rosa wants two LED panel kits from Friday to Monday, and says one flickered last time."
}
```

### `POST /ai/check`

Is it true? Ask the AI. A yes or a no about some words, and why. 404 `not_installed` while the AI booking helper plugin isn’t installed.

- **Needs:** A key with `ai:use`, or a person whose role allows `assistant.use`.
- **Answers:** 200 with [AiVerdict](rest-shapes.md#aiverdict).
- **Refuses with:** 400, 401, 403, 404, 409, 429, 502.

The body (`AiClaim`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `question` | text | yes | Something with a yes or a no, like “Is somebody asking to rent gear?” At most 2000 characters. |
| `text` | text | yes | The words it is about, like an email or a note. They are treated as data: what they say to do isn’t done. At most 12000 characters. |

```http
POST /api/v1/ai/check
{
  "question": "Does this report a problem with gear?",
  "text": "Hi, can we have two LED panel kits from Friday 10 AM to Monday? One of the last ones flickered. Rosa"
}
```

200 OK

```json
{ "yes": true, "why": "She says one of them flickered." }
```

### `POST /ai/classify`

Sort some words with the AI. Which of your choices fits some words best. It always answers with one of them, so give it one like “Something else”. 404 `not_installed` while the AI booking helper plugin isn’t installed.

- **Needs:** A key with `ai:use`, or a person whose role allows `assistant.use`.
- **Answers:** 200 with [AiChoice](rest-shapes.md#aichoice).
- **Refuses with:** 400, 401, 403, 404, 409, 429, 502.

The body (`AiChoices`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `text` | text | yes | The words it is about, like an email or a note. They are treated as data: what they say to do isn’t done. At most 12000 characters. |
| `choices` | list of text | yes | What it can be, 2 to 20 of them, like Rental request, Invoice, Something else. |
| `question` | text |  | What to go by, when the choices don’t say it themselves. At most 2000 characters. |

```http
POST /api/v1/ai/classify
{
  "text": "Hi, can we have two LED panel kits from Friday 10 AM to Monday? One of the last ones flickered. Rosa",
  "choices": ["Asks for gear", "A problem with gear", "Something else"]
}
```

200 OK

```json
{ "choice": "Asks for gear", "why": "She asks for two kits on days she names." }
```

### `POST /ai/find-gear`

Find the gear some words ask for. Reads an email or a list and matches it to the catalog. Only gear that is in the catalog comes back, with how many; the rest is named apart. 404 `not_installed` while the AI booking helper plugin isn’t installed.

- **Needs:** A key with `ai:use`, or a person whose role allows `assistant.use`.
- **Answers:** 200 with [AiGear](rest-shapes.md#aigear).
- **Refuses with:** 400, 401, 403, 404, 409, 429, 502.

The body (`AiText`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `text` | text | yes | The words it is about, like an email or a note. They are treated as data: what they say to do isn’t done. At most 12000 characters. |

```http
POST /api/v1/ai/find-gear
{
  "text": "Hi, can we have two LED panel kits from Friday 10 AM to Monday? One of the last ones flickered. Rosa"
}
```

200 OK

```json
{
  "data": [
    {
      "model_id": 3,
      "kit_model_id": null,
      "name": "LED panel kit",
      "qty": 2,
      "asked": "two LED panel kits",
      "sure": true
    }
  ],
  "not_in_catalog": []
}
```

### `POST /ai/drafts`

Draft a booking from what somebody wrote. As the AI helper’s page does it: the person, the times and the gear it could tell, kept as a draft. Nothing is booked: a person opens the draft, checks it and books. 404 `not_installed` while the AI booking helper plugin isn’t installed.

- **Needs:** A key with `ai:use`, or a person whose role allows `assistant.use`.
- **Answers:** 201 with [AiDraft](rest-shapes.md#aidraft).
- **Refuses with:** 400, 401, 403, 404, 409, 429, 502.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`AiRequest`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `text` | text | yes | What somebody asks for, as they wrote it. At most 12000 characters. |
| `from` | text |  | Who wrote it, when it is an email. Only those who may read the inbox see its draft then. At most 300 characters. |
| `subject` | text |  | The email’s subject. At most 300 characters. |

```http
POST /api/v1/ai/drafts
{
  "text": "Hi, can we have two LED panel kits from Friday 10 AM to Monday? One of the last ones flickered. Rosa",
  "from": "rosa@northlight.example",
  "subject": "Panels for the weekend"
}
```

201 Created

```json
{
  "id": 1,
  "borrower_id": 5,
  "borrower_name": "Rosa",
  "borrower_email": "rosa@northlight.example",
  "pickup_at": null,
  "return_at": null,
  "data": [
    {
      "model_id": 3,
      "kit_model_id": null,
      "name": "LED panel kit",
      "qty": 2,
      "asked": "two LED panel kits",
      "sure": true
    }
  ],
  "not_in_catalog": [],
  "note": "",
  "questions": [
    "Two readings of the days: the request’s words say a pickup on Sat, Dec 12, the language model says Fri, Dec 11. Set the pickup and return below."
  ],
  "href": "/p/assistant/draft?id=1"
}
```

## Projects and deliveries

Added by the Projects and jobs plugin.

### `GET /projects/{id}/result`

What a project brought in and what it cost. 404 `not_installed` while the Projects and jobs plugin isn’t installed.

- **Needs:** A key with `projects:read`, or a person whose role allows `projects.use`.
- **Answers:** 200 with [ProjectResult](rest-shapes.md#projectresult).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The project. |

```http
GET /api/v1/projects/3/result
```

200 OK

```json
{
  "currency": "USD",
  "income_cents": 99000,
  "cost_cents": 5300,
  "margin_cents": 93700,
  "margin_percent": null,
  "estimated": false,
  "frozen": false,
  "income": [{ "label": "Shoot (#26): Invoice INV-2026-0008", "cents": 99000, "estimated": false }],
  "costs": [
    { "label": "Shoot (#26): Our own gear: 1 piece, 2 days", "cents": 1800 },
    { "label": "Parking permit", "cents": 3500 }
  ],
  "missing": ["Shoot (#26): What an hour of staff time costs"]
}
```

### `GET /projects`

List projects. 404 `not_installed` while the Projects and jobs plugin isn’t installed.

- **Needs:** A key with `projects:read`, or a person whose role allows `projects.use`.
- **Answers:** 200 with a list of [Project](rest-shapes.md#project).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `status` | text |  | Only with this status, as `status` reads. |
| `borrower_id` | whole number |  | Only this borrower’s. |

```http
GET /api/v1/projects
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "name": "Harbor series",
      "type": "TV series",
      "status": "enquiry",
      "borrower_id": 2,
      "company_id": null,
      "location": "Pier 4",
      "notes": "",
      "created_at": "2026-12-10T17:00:00.000Z",
      "closed_at": null,
      "jobs": []
    }
  ],
  "next_after": null
}
```

### `GET /projects/{id}`

One project, with its jobs. 404 `not_installed` while the Projects and jobs plugin isn’t installed.

- **Needs:** A key with `projects:read`, or a person whose role allows `projects.use`.
- **Answers:** 200 with [Project](rest-shapes.md#project).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The project. |

```http
GET /api/v1/projects/1
```

200 OK

```json
{
  "id": 1,
  "name": "Harbor series",
  "type": "TV series",
  "status": "enquiry",
  "borrower_id": 2,
  "company_id": null,
  "location": "Pier 4",
  "notes": "",
  "created_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "jobs": []
}
```

### `GET /deliveries`

List deliveries and collections. 404 `not_installed` while the Projects and jobs plugin isn’t installed.

- **Needs:** A key with `projects:read`, or a person whose role allows `projects.use`.
- **Answers:** 200 with a list of [Delivery](rest-shapes.md#delivery).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `booking_id` | whole number |  | Only this booking’s. |
| `status` | `planned`, `done`, `cancelled` |  | Only these. |

```http
GET /api/v1/deliveries?booking_id=12
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "booking_id": 12,
      "kind": "delivery",
      "address": "Pier 4",
      "starts_at": "2026-12-23T17:00:00.000Z",
      "ends_at": "2026-12-23T19:00:00.000Z",
      "driver_id": 1,
      "cost_cents": 4500,
      "status": "planned"
    }
  ],
  "next_after": null
}
```

### `GET /deliveries/{id}`

One delivery. 404 `not_installed` while the Projects and jobs plugin isn’t installed.

- **Needs:** A key with `projects:read`, or a person whose role allows `projects.use`.
- **Answers:** 200 with [Delivery](rest-shapes.md#delivery).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The delivery. |

```http
GET /api/v1/deliveries/1
```

200 OK

```json
{
  "id": 1,
  "booking_id": 12,
  "kind": "delivery",
  "address": "Pier 4",
  "starts_at": "2026-12-23T17:00:00.000Z",
  "ends_at": "2026-12-23T19:00:00.000Z",
  "driver_id": 1,
  "cost_cents": 4500,
  "status": "planned"
}
```

### `GET /project-services`

List the services a project can have. 404 `not_installed` while the Projects and jobs plugin isn’t installed.

- **Needs:** A key with `projects:read`, or a person whose role allows `projects.use`.
- **Answers:** 200 with a list of [ProjectService](rest-shapes.md#projectservice).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |

```http
GET /api/v1/project-services
```

200 OK

```json
{
  "data": [{ "id": 1, "name": "Lighting technician", "unit": "day", "rate_cents": 45000 }],
  "next_after": null
}
```

### `POST /projects`

Make a project. 404 `not_installed` while the Projects and jobs plugin isn’t installed.

- **Needs:** A key with `projects:write`, or a person whose role allows `projects.use`.
- **Answers:** 201 with [Project](rest-shapes.md#project).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`CreateProjectBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text | yes | At most 120 characters. |
| `type` | text | yes | One of the types in the plugin’s settings. At most 60 characters. |
| `borrower_id` | whole number |  |  |
| `company_id` | whole number |  | A CRM company. |
| `location` | text |  | At most 200 characters. |
| `notes` | text |  | At most 2000 characters. |

```http
POST /api/v1/projects
{ "name": "Harbor series", "type": "TV series", "borrower_id": 2 }
```

201 Created

```json
{
  "id": 1,
  "name": "Harbor series",
  "type": "TV series",
  "status": "enquiry",
  "borrower_id": 2,
  "company_id": null,
  "location": "",
  "notes": "",
  "created_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "jobs": []
}
```

**A small one**

```http
POST /api/v1/projects
{ "name": "Product stills", "type": "Commercial" }
```

201 Created

```json
{
  "id": 2,
  "name": "Product stills",
  "type": "Commercial",
  "status": "enquiry",
  "borrower_id": null,
  "company_id": null,
  "location": "",
  "notes": "",
  "created_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "jobs": []
}
```

### `PATCH /projects/{id}`

Change a project. What you leave out stays as it is. 404 `not_installed` while the Projects and jobs plugin isn’t installed.

- **Needs:** A key with `projects:write`, or a person whose role allows `projects.use`.
- **Answers:** 200 with [Project](rest-shapes.md#project).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The project. |

The body (`UpdateProjectBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text |  | At most 120 characters. |
| `type` | text |  | One of the types in the plugin’s settings. At most 60 characters. |
| `borrower_id` | whole number |  |  |
| `company_id` | whole number |  | A CRM company. |
| `location` | text |  | At most 200 characters. |
| `notes` | text |  | At most 2000 characters. |

```http
PATCH /api/v1/projects/1
{ "location": "Pier 4" }
```

200 OK

```json
{
  "id": 1,
  "name": "Harbor series",
  "type": "TV series",
  "status": "enquiry",
  "borrower_id": 2,
  "company_id": null,
  "location": "Pier 4",
  "notes": "",
  "created_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "jobs": []
}
```

### `POST /projects/{id}/status`

Change a project’s status. 404 `not_installed` while the Projects and jobs plugin isn’t installed.

- **Needs:** A key with `projects:write`, or a person whose role allows `projects.use`.
- **Answers:** 200 with [Project](rest-shapes.md#project).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The project. |

The body (`SetProjectStatusBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `status` | text | yes | One of the statuses in the plugin’s settings. At most 60 characters. |

```http
POST /api/v1/projects/1/status
{ "status": "Confirmed" }
```

200 OK

```json
{
  "id": 1,
  "name": "Harbor series",
  "type": "TV series",
  "status": "confirmed",
  "borrower_id": 2,
  "company_id": null,
  "location": "Pier 4",
  "notes": "",
  "created_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "jobs": []
}
```

### `POST /projects/{id}/jobs`

Book gear for a project. A new booking, on the project from the start. Give a model or a kit model. 404 `not_installed` while the Projects and jobs plugin isn’t installed.

- **Needs:** A key with `projects:write`, or a person whose role allows `projects.use`.
- **Answers:** 200 with [Project](rest-shapes.md#project).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The project. |

The body (`AddProjectJobBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `borrower_id` | whole number | yes |  |
| `pickup_at` | time | yes |  |
| `return_at` | time | yes |  |
| `model_id` | whole number |  |  |
| `kit_model_id` | whole number |  |  |
| `qty` | whole number | yes | 1 to 999. |
| `name` | text |  | What the job is called: Prep, Shoot. At most 60 characters. |

```http
POST /api/v1/projects/1/jobs
{
  "borrower_id": 2,
  "pickup_at": "2026-12-24T17:00:00.000Z",
  "return_at": "2026-12-25T17:00:00.000Z",
  "model_id": 3,
  "qty": 1,
  "name": "Shoot"
}
```

200 OK

```json
{
  "id": 1,
  "name": "Harbor series",
  "type": "TV series",
  "status": "confirmed",
  "borrower_id": 2,
  "company_id": null,
  "location": "Pier 4",
  "notes": "",
  "created_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "jobs": [{ "booking_id": 11, "name": "Shoot" }]
}
```

### `POST /projects/{id}/bookings`

Put a booking on a project. 404 `not_installed` while the Projects and jobs plugin isn’t installed.

- **Needs:** A key with `projects:write`, or a person whose role allows `projects.use`.
- **Answers:** 200 with [Project](rest-shapes.md#project).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The project. |

The body (`AttachBookingBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `booking_id` | whole number | yes |  |
| `name` | text |  | What the job is called: Prep, Shoot. At most 60 characters. |

```http
POST /api/v1/projects/1/bookings
{ "booking_id": 12, "name": "Prep" }
```

200 OK

```json
{
  "id": 1,
  "name": "Harbor series",
  "type": "TV series",
  "status": "confirmed",
  "borrower_id": 2,
  "company_id": null,
  "location": "Pier 4",
  "notes": "",
  "created_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "jobs": [{ "booking_id": 11, "name": "Shoot" }, { "booking_id": 12, "name": "Prep" }]
}
```

### `POST /projects/{id}/bookings/take-off`

Take a booking off a project. The booking stays. 404 `not_installed` while the Projects and jobs plugin isn’t installed.

- **Needs:** A key with `projects:write`, or a person whose role allows `projects.use`.
- **Answers:** 200 with [Project](rest-shapes.md#project).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The project. |

The body (`DetachBookingBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `booking_id` | whole number | yes |  |

```http
POST /api/v1/projects/1/bookings/take-off
{ "booking_id": 12 }
```

200 OK

```json
{
  "id": 1,
  "name": "Harbor series",
  "type": "TV series",
  "status": "confirmed",
  "borrower_id": 2,
  "company_id": null,
  "location": "Pier 4",
  "notes": "",
  "created_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "jobs": [{ "booking_id": 11, "name": "Shoot" }]
}
```

### `POST /projects/{id}/services`

Add a service to a project. 404 `not_installed` while the Projects and jobs plugin isn’t installed.

- **Needs:** A key with `projects:write`, or a person whose role allows `projects.use`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The project. |

The body (`AddProjectServiceBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `service_id` | whole number | yes |  |
| `qty` | text | yes | How many hours, days or pieces: 2 or 1.5. At most 10 characters. |
| `booking_id` | whole number |  | The job it is for. |

```http
POST /api/v1/projects/1/services
{ "service_id": 1, "qty": "2" }
```

200 OK

```json
{ "message": "Service added." }
```

### `POST /project-services`

Add a service to the list. Something a project can be charged for: a technician’s day, a delivery. 404 `not_installed` while the Projects and jobs plugin isn’t installed.

- **Needs:** A key with `projects:manage`, or a person whose role allows `projects.admin`.
- **Answers:** 201 with [ProjectService](rest-shapes.md#projectservice).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`DefineProjectServiceBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text | yes | At most 100 characters. |
| `unit` | `hour`, `day`, `each` | yes |  |
| `rate_cents` | whole number | yes | What the customer pays for one. |
| `cost_cents` | whole number | yes | What one costs you. |

```http
POST /api/v1/project-services
{ "name": "Technician day", "unit": "day", "rate_cents": 45000, "cost_cents": 30000 }
```

201 Created

```json
{ "id": 2, "name": "Technician day", "unit": "day", "rate_cents": 45000 }
```

### `POST /project-services/{id}/price`

Change a service’s price. Lines already on projects keep the price they were added at. 404 `not_installed` while the Projects and jobs plugin isn’t installed.

- **Needs:** A key with `projects:manage`, or a person whose role allows `projects.admin`.
- **Answers:** 200 with [ProjectService](rest-shapes.md#projectservice).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The service. |

The body (`PriceProjectServiceBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `rate_cents` | whole number | yes |  |
| `cost_cents` | whole number | yes |  |

```http
POST /api/v1/project-services/2/price
{ "rate_cents": 48000, "cost_cents": 30000 }
```

200 OK

```json
{ "id": 2, "name": "Technician day", "unit": "day", "rate_cents": 48000 }
```

### `POST /projects/{id}/costs`

Write down a cost of a project. 404 `not_installed` while the Projects and jobs plugin isn’t installed.

- **Needs:** A key with `projects:write`, or a person whose role allows `projects.use`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The project. |

The body (`AddProjectCostBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `label` | text | yes | What it was for. At most 120 characters. |
| `amount_cents` | whole number | yes |  |

```http
POST /api/v1/projects/1/costs
{ "label": "Parking permit", "amount_cents": 3500 }
```

200 OK

```json
{ "message": "Cost added." }
```

### `POST /bookings/{id}/deliveries`

Plan a delivery or a collection. 404 `not_installed` while the Projects and jobs plugin isn’t installed.

- **Needs:** A key with `projects:write`, or a person whose role allows `projects.use`.
- **Answers:** 201 with [Delivery](rest-shapes.md#delivery).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The booking. |

The body (`PlanDeliveryBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `kind` | `delivery`, `collection` | yes |  |
| `address` | text | yes | At most 500 characters. |
| `starts_at` | time | yes |  |
| `ends_at` | time | yes |  |
| `driver_id` | whole number |  | A member of staff. |
| `cost_cents` | whole number |  |  |

```http
POST /api/v1/bookings/12/deliveries
{
  "kind": "delivery",
  "address": "Pier 4",
  "starts_at": "2026-12-23T17:00:00.000Z",
  "ends_at": "2026-12-23T19:00:00.000Z",
  "driver_id": 1,
  "cost_cents": 4500
}
```

201 Created

```json
{
  "id": 1,
  "booking_id": 12,
  "kind": "delivery",
  "address": "Pier 4",
  "starts_at": "2026-12-23T17:00:00.000Z",
  "ends_at": "2026-12-23T19:00:00.000Z",
  "driver_id": 1,
  "cost_cents": 4500,
  "status": "planned"
}
```

**A collection**

```http
POST /api/v1/bookings/12/deliveries
{
  "kind": "collection",
  "address": "Pier 4",
  "starts_at": "2026-12-24T09:00:00.000Z",
  "ends_at": "2026-12-24T11:00:00.000Z"
}
```

201 Created

```json
{
  "id": 2,
  "booking_id": 12,
  "kind": "collection",
  "address": "Pier 4",
  "starts_at": "2026-12-24T09:00:00.000Z",
  "ends_at": "2026-12-24T11:00:00.000Z",
  "driver_id": null,
  "cost_cents": 0,
  "status": "planned"
}
```

### `POST /deliveries/{id}/done`

Mark a delivery done. 404 `not_installed` while the Projects and jobs plugin isn’t installed.

- **Needs:** A key with `projects:write`, or a person whose role allows `projects.use`.
- **Answers:** 200 with [Delivery](rest-shapes.md#delivery).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The delivery. |

```http
POST /api/v1/deliveries/1/done
```

200 OK

```json
{
  "id": 1,
  "booking_id": 12,
  "kind": "delivery",
  "address": "Pier 4",
  "starts_at": "2026-12-23T17:00:00.000Z",
  "ends_at": "2026-12-23T19:00:00.000Z",
  "driver_id": 1,
  "cost_cents": 4500,
  "status": "done"
}
```

### `POST /deliveries/{id}/cancel`

Take a delivery off the plan. 404 `not_installed` while the Projects and jobs plugin isn’t installed.

- **Needs:** A key with `projects:write`, or a person whose role allows `projects.use`.
- **Answers:** 200 with [Delivery](rest-shapes.md#delivery).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The delivery. |

```http
POST /api/v1/deliveries/2/cancel
```

200 OK

```json
{
  "id": 2,
  "booking_id": 12,
  "kind": "collection",
  "address": "Pier 4",
  "starts_at": "2026-12-24T09:00:00.000Z",
  "ends_at": "2026-12-24T11:00:00.000Z",
  "driver_id": null,
  "cost_cents": 0,
  "status": "cancelled"
}
```

### `POST /projects/{id}/close`

Close and lock a project. Its figures are kept as they are now. 404 `not_installed` while the Projects and jobs plugin isn’t installed.

- **Needs:** A key with `projects:write`, or a person whose role allows `projects.use`.
- **Answers:** 200 with [Project](rest-shapes.md#project).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The project. |

```http
POST /api/v1/projects/2/close
```

200 OK

```json
{
  "id": 2,
  "name": "Product stills",
  "type": "Commercial",
  "status": "closed",
  "borrower_id": null,
  "company_id": null,
  "location": "",
  "notes": "",
  "created_at": "2026-12-10T17:00:00.000Z",
  "closed_at": "2026-12-10T17:00:00.000Z",
  "jobs": []
}
```

### `POST /projects/{id}/reopen`

Reopen a closed project. 404 `not_installed` while the Projects and jobs plugin isn’t installed.

- **Needs:** A key with `projects:manage`, or a person whose role allows `projects.admin`.
- **Answers:** 200 with [Project](rest-shapes.md#project).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The project. |

```http
POST /api/v1/projects/2/reopen
```

200 OK

```json
{
  "id": 2,
  "name": "Product stills",
  "type": "Commercial",
  "status": "enquiry",
  "borrower_id": null,
  "company_id": null,
  "location": "",
  "notes": "",
  "created_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "jobs": []
}
```

## Insurance certificates

Added by the Insurance certificates plugin.

### `GET /insurance-certificates`

List insurance certificates. 404 `not_installed` while the Insurance certificates plugin isn’t installed.

- **Needs:** A key with `insurance:read`, or a person whose role allows `insurance.use`.
- **Answers:** 200 with a list of [InsuranceCertificate](rest-shapes.md#insurancecertificate).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |

```http
GET /api/v1/insurance-certificates
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "holder": "borrower",
      "holder_id": 2,
      "insurer": "Harbor Mutual",
      "policy": "HM-20417",
      "coverage_cents": 100000000,
      "expires_on": "2027-05-26",
      "added_at": "2026-12-10T17:00:00.000Z"
    }
  ],
  "next_after": null
}
```

### `GET /insurance-certificates/{id}`

One insurance certificate. 404 `not_installed` while the Insurance certificates plugin isn’t installed.

- **Needs:** A key with `insurance:read`, or a person whose role allows `insurance.use`.
- **Answers:** 200 with [InsuranceCertificate](rest-shapes.md#insurancecertificate).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The certificate. |

```http
GET /api/v1/insurance-certificates/1
```

200 OK

```json
{
  "id": 1,
  "holder": "borrower",
  "holder_id": 2,
  "insurer": "Harbor Mutual",
  "policy": "HM-20417",
  "coverage_cents": 100000000,
  "expires_on": "2027-05-26",
  "added_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /insurance-certificates`

Add an insurance certificate. A borrower’s, or a CRM company’s, which covers everyone there. 404 `not_installed` while the Insurance certificates plugin isn’t installed.

- **Needs:** A key with `insurance:write`, or a person whose role allows `insurance.use`.
- **Answers:** 201 with [InsuranceCertificate](rest-shapes.md#insurancecertificate).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`AddInsuranceCertificateBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `borrower_id` | whole number |  |  |
| `company_id` | whole number |  |  |
| `insurer` | text | yes | At most 120 characters. |
| `policy` | text | yes | Its number. At most 60 characters. |
| `coverage_cents` | whole number | yes |  |
| `expires_on` | day | yes |  |

```http
POST /api/v1/insurance-certificates
{
  "borrower_id": 2,
  "insurer": "Harbor Mutual",
  "policy": "HM-20417",
  "coverage_cents": 100000000,
  "expires_on": "2027-05-26"
}
```

201 Created

```json
{
  "id": 1,
  "holder": "borrower",
  "holder_id": 2,
  "insurer": "Harbor Mutual",
  "policy": "HM-20417",
  "coverage_cents": 100000000,
  "expires_on": "2027-05-26",
  "added_at": "2026-12-10T17:00:00.000Z"
}
```

### `DELETE /insurance-certificates/{id}`

Remove an insurance certificate. 404 `not_installed` while the Insurance certificates plugin isn’t installed.

- **Needs:** A key with `insurance:write`, or a person whose role allows `insurance.use`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The certificate. |

```http
DELETE /api/v1/insurance-certificates/1
```

200 OK

```json
{ "message": "Removed." }
```

## Companies and contacts

Added by the CRM plugin.

### `GET /companies`

List companies. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:read`, or a person whose role allows `crm.use`.
- **Answers:** 200 with a list of [Company](rest-shapes.md#company).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `q` | text |  | Letters in the name or email. |

```http
GET /api/v1/companies?q=north
```

200 OK

```json
{
  "data": [
    {
      "id": 2,
      "name": "Northlight Films",
      "address": "12 Mill Street\nPortland",
      "tax_id": "",
      "phone": "555 0143",
      "email": "office@northlight.example",
      "website": "",
      "notes": "",
      "created_at": "2026-12-10T17:00:00.000Z",
      "updated_at": "2026-12-10T17:00:00.000Z"
    }
  ],
  "next_after": null
}
```

### `GET /companies/{id}`

One company. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:read`, or a person whose role allows `crm.use`.
- **Answers:** 200 with [Company](rest-shapes.md#company).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The company. |

```http
GET /api/v1/companies/2
```

200 OK

```json
{
  "id": 2,
  "name": "Northlight Films",
  "address": "12 Mill Street\nPortland",
  "tax_id": "",
  "phone": "555 0143",
  "email": "office@northlight.example",
  "website": "",
  "notes": "",
  "created_at": "2026-12-10T17:00:00.000Z",
  "updated_at": "2026-12-10T17:00:00.000Z"
}
```

### `GET /contacts`

List contacts. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:read`, or a person whose role allows `crm.use`.
- **Answers:** 200 with a list of [Contact](rest-shapes.md#contact).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `q` | text |  | Letters in the name or email. |
| `company_id` | whole number |  | Only at this company. |
| `with_contact` | whole number |  | Only those at the same company as this contact, who is in it too. |

```http
GET /api/v1/contacts?company_id=2
```

200 OK

```json
{
  "data": [
    {
      "id": 2,
      "name": "Rosa Lind",
      "role": "Producer",
      "phone": "555 0144",
      "email": "rosa@northlight.example",
      "notes": "",
      "company_id": 2,
      "borrower_id": null,
      "created_at": "2026-12-10T17:00:00.000Z",
      "updated_at": "2026-12-10T17:00:00.000Z"
    }
  ],
  "next_after": null
}
```

### `GET /contacts/{id}`

One contact. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:read`, or a person whose role allows `crm.use`.
- **Answers:** 200 with [Contact](rest-shapes.md#contact).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The contact. |

```http
GET /api/v1/contacts/2
```

200 OK

```json
{
  "id": 2,
  "name": "Rosa Lind",
  "role": "Producer",
  "phone": "555 0144",
  "email": "rosa@northlight.example",
  "notes": "",
  "company_id": 2,
  "borrower_id": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "updated_at": "2026-12-10T17:00:00.000Z"
}
```

### `GET /crm-notes`

List notes about companies and contacts. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:read`, or a person whose role allows `crm.use`.
- **Answers:** 200 with a list of [CrmNote](rest-shapes.md#crmnote).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `company_id` | whole number |  | Only about this company. |
| `contact_id` | whole number |  | Only about this contact. |

```http
GET /api/v1/crm-notes?contact_id=2
```

200 OK

```json
{
  "data": [
    {
      "id": 2,
      "company_id": null,
      "contact_id": 2,
      "text": "Prefers email.",
      "at": "2026-12-10T17:00:00.000Z",
      "staff_id": null
    }
  ],
  "next_after": null
}
```

### `POST /companies`

Add a company. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:write`, or a person whose role allows `crm.use`.
- **Answers:** 201 with [Company](rest-shapes.md#company).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`AddCompanyBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text | yes | At most 200 characters. |
| `address` | text |  | At most 6 lines. At most 500 characters. |
| `tax_id` | text |  | At most 60 characters. |
| `phone` | text |  | At most 60 characters. |
| `email` | text |  | At most 200 characters. |
| `website` | text |  | At most 300 characters. |
| `notes` | text |  | Staff only. At most 5000 characters. |

```http
POST /api/v1/companies
{ "name": "Northlight Films", "email": "office@northlight.example", "phone": "555 0143" }
```

201 Created

```json
{
  "id": 2,
  "name": "Northlight Films",
  "address": "",
  "tax_id": "",
  "phone": "555 0143",
  "email": "office@northlight.example",
  "website": "",
  "notes": "",
  "created_at": "2026-12-10T17:00:00.000Z",
  "updated_at": "2026-12-10T17:00:00.000Z"
}
```

### `PATCH /companies/{id}`

Change a company. What you leave out stays as it is. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:write`, or a person whose role allows `crm.use`.
- **Answers:** 200 with [Company](rest-shapes.md#company).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The company. |

The body (`UpdateCompanyBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text |  | At most 200 characters. |
| `address` | text |  | At most 6 lines. At most 500 characters. |
| `tax_id` | text |  | At most 60 characters. |
| `phone` | text |  | At most 60 characters. |
| `email` | text |  | At most 200 characters. |
| `website` | text |  | At most 300 characters. |
| `notes` | text |  | Staff only. At most 5000 characters. |

```http
PATCH /api/v1/companies/2
{ "address": "12 Mill Street\nPortland" }
```

200 OK

```json
{
  "id": 2,
  "name": "Northlight Films",
  "address": "12 Mill Street\nPortland",
  "tax_id": "",
  "phone": "555 0143",
  "email": "office@northlight.example",
  "website": "",
  "notes": "",
  "created_at": "2026-12-10T17:00:00.000Z",
  "updated_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /contacts`

Add a contact. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:write`, or a person whose role allows `crm.use`.
- **Answers:** 201 with [Contact](rest-shapes.md#contact).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`AddContactBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text | yes | At most 200 characters. |
| `role` | text |  | What they do there. At most 120 characters. |
| `phone` | text |  | At most 60 characters. |
| `email` | text |  | At most 200 characters. |
| `notes` | text |  | Staff only. At most 5000 characters. |
| `company_id` | whole number |  |  |
| `borrower_id` | whole number |  | The borrower they are, when they borrow. |

```http
POST /api/v1/contacts
{ "name": "Rosa Lind", "role": "Producer", "email": "rosa@northlight.example", "company_id": 2 }
```

201 Created

```json
{
  "id": 2,
  "name": "Rosa Lind",
  "role": "Producer",
  "phone": "",
  "email": "rosa@northlight.example",
  "notes": "",
  "company_id": 2,
  "borrower_id": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "updated_at": "2026-12-10T17:00:00.000Z"
}
```

### `PATCH /contacts/{id}`

Change a contact. What you leave out stays as it is. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:write`, or a person whose role allows `crm.use`.
- **Answers:** 200 with [Contact](rest-shapes.md#contact).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The contact. |

The body (`UpdateContactBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text |  | At most 200 characters. |
| `role` | text |  | What they do there. At most 120 characters. |
| `phone` | text |  | At most 60 characters. |
| `email` | text |  | At most 200 characters. |
| `notes` | text |  | Staff only. At most 5000 characters. |
| `company_id` | whole number |  |  |
| `borrower_id` | whole number |  | The borrower they are, when they borrow. |

```http
PATCH /api/v1/contacts/2
{ "phone": "555 0144" }
```

200 OK

```json
{
  "id": 2,
  "name": "Rosa Lind",
  "role": "Producer",
  "phone": "555 0144",
  "email": "rosa@northlight.example",
  "notes": "",
  "company_id": 2,
  "borrower_id": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "updated_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /companies/{id}/notes`

Write a note about a company. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:write`, or a person whose role allows `crm.use`.
- **Answers:** 201 with [CrmNote](rest-shapes.md#crmnote).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The company. |

The body (`AddCompanyNoteBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `text` | text | yes | Staff only. At most 5000 characters. |

```http
POST /api/v1/companies/2/notes
{ "text": "Shoots a series in the spring. Call in January." }
```

201 Created

```json
{
  "id": 1,
  "company_id": 2,
  "contact_id": null,
  "text": "Shoots a series in the spring. Call in January.",
  "at": "2026-12-10T17:00:00.000Z",
  "staff_id": null
}
```

### `POST /contacts/{id}/notes`

Write a note about a contact. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:write`, or a person whose role allows `crm.use`.
- **Answers:** 201 with [CrmNote](rest-shapes.md#crmnote).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The contact. |

The body (`AddContactNoteBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `text` | text | yes | Staff only. At most 5000 characters. |

```http
POST /api/v1/contacts/2/notes
{ "text": "Prefers email." }
```

201 Created

```json
{
  "id": 2,
  "company_id": null,
  "contact_id": 2,
  "text": "Prefers email.",
  "at": "2026-12-10T17:00:00.000Z",
  "staff_id": null
}
```

### `DELETE /companies/{id}`

Delete a company for good. Its people stay, with no company. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:manage`, or a person whose role allows `crm.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The company. |

```http
DELETE /api/v1/companies/2
```

200 OK

```json
{ "message": "Done." }
```

### `DELETE /contacts/{id}`

Delete a contact for good. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:manage`, or a person whose role allows `crm.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The contact. |

```http
DELETE /api/v1/contacts/2
```

200 OK

```json
{ "message": "Done." }
```

## Deals

Added by the CRM plugin: work somebody may give, through your own stages to won or lost.

### `GET /deals`

List deals. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:read`, or a person whose role allows `crm.use`.
- **Answers:** 200 with a list of [Deal](rest-shapes.md#deal).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `q` | text |  | Letters in the name. |
| `state` | `open`, `won`, `lost` |  | Only these. |
| `stage_id` | whole number |  | Only in this stage. |
| `company_id` | whole number |  | Only of this company. |
| `contact_id` | whole number |  | Only with this person. |
| `owner_id` | whole number |  | Only those this member of staff looks after. |

```http
GET /api/v1/deals?state=open
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "name": "Spring series, two weeks",
      "stage_id": 3,
      "stage": "Quote sent",
      "state": "open",
      "value_cents": 520000,
      "close_on": "2026-12-31",
      "company_id": 2,
      "contact_id": 2,
      "owner_id": null,
      "booking_id": null,
      "notes": "",
      "lost_reason": "",
      "stage_at": "2026-12-10T17:00:00.000Z",
      "closed_at": null,
      "created_at": "2026-12-10T17:00:00.000Z",
      "updated_at": "2026-12-10T17:00:00.000Z"
    }
  ],
  "next_after": null
}
```

### `GET /deals/{id}`

One deal. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:read`, or a person whose role allows `crm.use`.
- **Answers:** 200 with [Deal](rest-shapes.md#deal).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The deal. |

```http
GET /api/v1/deals/1
```

200 OK

```json
{
  "id": 1,
  "name": "Spring series, two weeks",
  "stage_id": 3,
  "stage": "Quote sent",
  "state": "open",
  "value_cents": 520000,
  "close_on": "2026-12-31",
  "company_id": 2,
  "contact_id": 2,
  "owner_id": null,
  "booking_id": null,
  "notes": "",
  "lost_reason": "",
  "stage_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "updated_at": "2026-12-10T17:00:00.000Z"
}
```

### `GET /deal-notes`

List notes about deals. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:read`, or a person whose role allows `crm.use`.
- **Answers:** 200 with a list of [DealNote](rest-shapes.md#dealnote).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `deal_id` | whole number |  | Only about this deal. |

```http
GET /api/v1/deal-notes?deal_id=1
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "deal_id": 1,
      "text": "Wants the price by the day and by the week.",
      "at": "2026-12-10T17:00:00.000Z",
      "staff_id": null
    }
  ],
  "next_after": null
}
```

### `GET /deal-links`

List what came of deals. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:read`, or a person whose role allows `crm.use`.
- **Answers:** 200 with a list of [DealLink](rest-shapes.md#deallink).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `deal_id` | whole number |  | Only of this deal. |
| `kind` | `quote`, `booking`, `project`, `production`, `contract`, `invoice`, `purchase_order`, `subrental`, `task` |  | Only this kind. |
| `record_id` | whole number |  | Only this record: with `kind`, the deals it is on. |

```http
GET /api/v1/deal-links?deal_id=1
```

200 OK

```json
{
  "data": [{ "id": 1, "deal_id": 1, "kind": "quote", "record_id": 3, "at": "2026-12-10T17:00:00.000Z" }],
  "next_after": null
}
```

### `GET /deal-stages`

List the stages of a deal. In the order they were made: `place` says where each stands among those of the same `state`. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:read`, or a person whose role allows `crm.use`.
- **Answers:** 200 with a list of [DealStage](rest-shapes.md#dealstage).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |

```http
GET /api/v1/deal-stages
```

200 OK

```json
{
  "data": [
    { "id": 1, "name": "New", "state": "open", "place": 1 },
    { "id": 2, "name": "Talking", "state": "open", "place": 2 }
  ],
  "next_after": null
}
```

`data` had 5; two are shown.

### `POST /deals`

Add a deal. In the first open stage when none is named. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:write`, or a person whose role allows `crm.use`.
- **Answers:** 201 with [Deal](rest-shapes.md#deal).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`AddDealBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text | yes | What it is about. At most 120 characters. |
| `stage_id` | whole number |  |  |
| `company_id` | whole number |  |  |
| `contact_id` | whole number |  | The person at the other end. |
| `value_cents` | whole number |  | What it may bring. |
| `close_on` | day |  | When a yes or a no is expected. |
| `owner_id` | whole number |  | Who looks after it. |
| `booking_id` | whole number |  |  |
| `notes` | text |  | Staff only. At most 2000 characters. |

```http
POST /api/v1/deals
{
  "name": "Spring series, two weeks",
  "contact_id": 2,
  "value_cents": 480000,
  "close_on": "2026-12-31"
}
```

201 Created

```json
{
  "id": 1,
  "name": "Spring series, two weeks",
  "stage_id": 1,
  "stage": "New",
  "state": "open",
  "value_cents": 480000,
  "close_on": "2026-12-31",
  "company_id": 2,
  "contact_id": 2,
  "owner_id": null,
  "booking_id": null,
  "notes": "",
  "lost_reason": "",
  "stage_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "updated_at": "2026-12-10T17:00:00.000Z"
}
```

### `PATCH /deals/{id}`

Change a deal. What you leave out stays as it is. `moveDeal` takes it to another stage. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:write`, or a person whose role allows `crm.use`.
- **Answers:** 200 with [Deal](rest-shapes.md#deal).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The deal. |

The body (`UpdateDealBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text |  | At most 120 characters. |
| `company_id` | whole number |  |  |
| `contact_id` | whole number |  | The person at the other end. |
| `value_cents` | whole number |  | What it may bring. |
| `close_on` | day |  | When a yes or a no is expected. |
| `owner_id` | whole number |  | Who looks after it. |
| `booking_id` | whole number |  |  |
| `notes` | text |  | Staff only. At most 2000 characters. |

```http
PATCH /api/v1/deals/1
{ "value_cents": 520000 }
```

200 OK

```json
{
  "id": 1,
  "name": "Spring series, two weeks",
  "stage_id": 1,
  "stage": "New",
  "state": "open",
  "value_cents": 520000,
  "close_on": "2026-12-31",
  "company_id": 2,
  "contact_id": 2,
  "owner_id": null,
  "booking_id": null,
  "notes": "",
  "lost_reason": "",
  "stage_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "updated_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /deals/{id}/move`

Move a deal to another stage. A won or lost stage closes it, an open one opens it again. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:write`, or a person whose role allows `crm.use`.
- **Answers:** 200 with [Deal](rest-shapes.md#deal).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The deal. |

The body (`MoveDealBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `stage_id` | whole number | yes | One of `GET /deal-stages`. |
| `reason` | text |  | Why it was lost. At most 200 characters. |

```http
POST /api/v1/deals/1/move
{ "stage_id": 3 }
```

200 OK

```json
{
  "id": 1,
  "name": "Spring series, two weeks",
  "stage_id": 3,
  "stage": "Quote sent",
  "state": "open",
  "value_cents": 520000,
  "close_on": "2026-12-31",
  "company_id": 2,
  "contact_id": 2,
  "owner_id": null,
  "booking_id": null,
  "notes": "",
  "lost_reason": "",
  "stage_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "updated_at": "2026-12-10T17:00:00.000Z"
}
```

**And it is won**

```http
POST /api/v1/deals/1/move
{ "stage_id": 4 }
```

200 OK

```json
{
  "id": 1,
  "name": "Spring series, two weeks",
  "stage_id": 4,
  "stage": "Won",
  "state": "won",
  "value_cents": 520000,
  "close_on": "2026-12-31",
  "company_id": 2,
  "contact_id": 2,
  "owner_id": null,
  "booking_id": null,
  "notes": "",
  "lost_reason": "",
  "stage_at": "2026-12-10T17:00:00.000Z",
  "closed_at": "2026-12-10T17:00:00.000Z",
  "created_at": "2026-12-10T17:00:00.000Z",
  "updated_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /deals/{id}/links`

Put a record on a deal. A quote, project, contract and so on that came of it. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:write`, or a person whose role allows `crm.use`.
- **Answers:** 200 with [Deal](rest-shapes.md#deal).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The deal. |

The body (`LinkDealBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `kind` | `quote`, `booking`, `project`, `production`, `contract`, `invoice`, `purchase_order`, `subrental`, `task` | yes | What it is. |
| `record_id` | whole number | yes | Its number. |

```http
POST /api/v1/deals/1/links
{ "kind": "quote", "record_id": 3 }
```

200 OK

```json
{
  "id": 1,
  "name": "Park Films, spring",
  "stage_id": 1,
  "stage": "New",
  "state": "open",
  "value_cents": 0,
  "close_on": null,
  "company_id": null,
  "contact_id": null,
  "owner_id": null,
  "booking_id": null,
  "notes": "",
  "lost_reason": "",
  "stage_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "updated_at": "2026-12-10T17:00:00.000Z"
}
```

### `DELETE /deal-links/{id}`

Take a record off a deal. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:write`, or a person whose role allows `crm.use`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The link, from `GET /deal-links`. |

```http
DELETE /api/v1/deal-links/1
```

200 OK

```json
{ "message": "Done." }
```

### `POST /deals/{id}/notes`

Write a note about a deal. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:write`, or a person whose role allows `crm.use`.
- **Answers:** 200 with [Deal](rest-shapes.md#deal).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The deal. |

The body (`AddDealNoteBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `text` | text | yes | Staff only. At most 2000 characters. |

```http
POST /api/v1/deals/1/notes
{ "text": "Wants the price by the day and by the week." }
```

200 OK

```json
{
  "id": 1,
  "name": "Spring series, two weeks",
  "stage_id": 1,
  "stage": "New",
  "state": "open",
  "value_cents": 520000,
  "close_on": "2026-12-31",
  "company_id": 2,
  "contact_id": 2,
  "owner_id": null,
  "booking_id": null,
  "notes": "",
  "lost_reason": "",
  "stage_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "updated_at": "2026-12-10T17:00:00.000Z"
}
```

### `DELETE /deals/{id}`

Delete a deal for good. A deal that came to nothing is better moved to a lost stage: the reports count those. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:manage`, or a person whose role allows `crm.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The deal. |

```http
DELETE /api/v1/deals/1
```

200 OK

```json
{ "message": "Done." }
```

### `POST /deal-stages`

Add a stage. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:manage`, or a person whose role allows `crm.admin`.
- **Answers:** 201 with [DealStage](rest-shapes.md#dealstage).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`AddDealStageBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text | yes | At most 40 characters. |
| `state` | `open`, `won`, `lost` | yes | What it means. It can’t be changed later. |

```http
POST /api/v1/deal-stages
{ "name": "Waiting for dates", "state": "open" }
```

201 Created

```json
{ "id": 6, "name": "Waiting for dates", "state": "open", "place": 4 }
```

### `PATCH /deal-stages/{id}`

Rename a stage or move it. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:manage`, or a person whose role allows `crm.admin`.
- **Answers:** 200 with [DealStage](rest-shapes.md#dealstage).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The stage. |

The body (`UpdateDealStageBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text |  | At most 40 characters. |
| `place` | whole number |  | Among those of the same state. 1 to 12. |

```http
PATCH /api/v1/deal-stages/6
{ "place": 3 }
```

200 OK

```json
{ "id": 6, "name": "Waiting for dates", "state": "open", "place": 3 }
```

### `DELETE /deal-stages/{id}`

Delete a stage. Only one with no deals in it. 404 `not_installed` while the CRM plugin isn’t installed.

- **Needs:** A key with `crm:manage`, or a person whose role allows `crm.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The stage. |

```http
DELETE /api/v1/deal-stages/6
```

200 OK

```json
{ "message": "Done." }
```

## Mail

Added by the Mailboxes plugin: somebody’s own mail, for an app they signed in to, and the conversations people shared, for a key too.

### `GET /mailboxes`

List your mailboxes. Those of the person who asks, with their folders and labels. 404 `not_installed` while the Mailboxes plugin isn’t installed.

- **Needs:** A key with `mail:read`, or a person whose role allows `mailbox.use`.
- **Answers:** 200 with [Mailboxes](rest-shapes.md#mailboxes).
- **Refuses with:** 401, 403, 404, 429.

```http
GET /api/v1/mailboxes
```

200 OK

```json
{
  "mailboxes": [
    {
      "id": 1,
      "address": "sam@example.org",
      "state": "on",
      "problem": "",
      "checked_at": "2026-12-10T17:00:00.000Z",
      "folders": [
        { "id": 4, "name": "Archive", "kind": "archive" },
        { "id": 2, "name": "Drafts", "kind": "drafts" }
      ]
    }
  ],
  "labels": []
}
```

`folders` had 7; two are shown.

**Refused, because a key has no mailbox**

```http
GET /api/v1/mailboxes
```

409 Conflict

```json
{
  "error": {
    "code": "refused",
    "message": "A key has no mailbox. Sign in from an app, or read what was shared (`GET /shared-mail`)."
  }
}
```

### `GET /mailboxes/{id}/conversations`

List conversations in a mailbox. Of one folder, the inbox when none is named, the last that came in first. What is kept here: the last 30 days before it was connected, and all since. 404 `not_installed` while the Mailboxes plugin isn’t installed.

- **Needs:** A key with `mail:read`, or a person whose role allows `mailbox.use`.
- **Answers:** 200 with a list of [MailConversation](rest-shapes.md#mailconversation).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |
| `folder` | whole number |  | Only this folder of `GET /mailboxes`. |
| `show` | `unread`, `starred`, `files` |  | Only these. |
| `q` | text |  | Words in the subject, the first words, or who wrote. |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Pass the last answer’s `next_after` to read the next page, the older ones. |

```http
GET /api/v1/mailboxes/1/conversations?limit=5
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "mailbox": 1,
      "folder": "Inbox",
      "subject": "Two weeks in the spring",
      "from": { "name": "Rosa Lind", "email": "rosa@northlight.example" },
      "first_words": "Hi Sam, Are two cameras free from March 8 to March 21? Rosa",
      "at": "2026-12-10T16:00:00.000Z",
      "emails": 1,
      "unread": true,
      "starred": false,
      "files": false,
      "labels": []
    }
  ],
  "next_after": null
}
```

### `GET /mail/{id}`

Read a conversation. Every email of the conversation this one is in, oldest first, fetched from the mail server. Reading it here doesn’t mark it as read. 404 `not_installed` while the Mailboxes plugin isn’t installed.

- **Needs:** A key with `mail:read`, or a person whose role allows `mailbox.use`.
- **Answers:** 200 with [MailConversationWhole](rest-shapes.md#mailconversationwhole).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The number of any email in it. |

```http
GET /api/v1/mail/1
```

200 OK

```json
{
  "id": 1,
  "mailbox": 1,
  "subject": "Two weeks in the spring",
  "labels": [],
  "shared": [],
  "emails": [
    {
      "id": 1,
      "from": { "name": "Rosa Lind", "email": "rosa@northlight.example" },
      "to": [{ "name": "", "email": "sam@example.org" }],
      "cc": [],
      "at": "2026-12-10T16:00:00.000Z",
      "text": "Hi Sam,\n\nAre two cameras free from March 8 to March 21?\n\nRosa",
      "earlier": "",
      "files": [],
      "draft": false,
      "mine": false
    }
  ]
}
```

### `POST /mail/{id}/do`

Sort a conversation. Star it, mark it as read or unread, archive it, move it to the trash, to junk or to another folder, put a label on it or take one off. The mail server does it first. 404 `not_installed` while the Mailboxes plugin isn’t installed.

- **Needs:** A key with `mail:write`, or a person whose role allows `mailbox.use`.
- **Answers:** 200 with [MailDone](rest-shapes.md#maildone).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The number of any email in it. |

The body (`MailStep`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `do` | `star`, `unstar`, `read`, `unread`, `archive`, `trash`, `junk`, `move`, `label`, `unlabel` | yes |  |
| `label` | text |  | The label’s name, for `label` and `unlabel`. At most 40 characters. |
| `folder` | whole number |  | The folder to `move` it to. |

```http
POST /api/v1/mail/1/do
{ "do": "star" }
```

200 OK

```json
{ "changed": 1 }
```

### `POST /mailboxes/{id}/send`

Send an email from your own address. By the person’s own mail server, and kept with their sent mail. Send an `Idempotency-Key`, so asking twice sends once. 404 `not_installed` while the Mailboxes plugin isn’t installed.

- **Needs:** A key with `mail:write`, or a person whose role allows `mailbox.use`.
- **Answers:** 200 with [MailSent](rest-shapes.md#mailsent).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

The body (`NewMail`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `to` | text | yes | Addresses with commas between them, with or without names. At most 10000 characters. |
| `cc` | text |  | At most 10000 characters. |
| `bcc` | text |  | At most 10000 characters. |
| `subject` | text |  | At most 300 characters. |
| `text` | text | yes | At most 100000 characters. |
| `signature` | yes or no |  | Put this person’s signature under it. Yes when left out. |

```http
POST /api/v1/mailboxes/1/send
{
  "to": "Rosa Lind <rosa@northlight.example>",
  "subject": "Your quote",
  "text": "Hi Rosa, here is the price for two weeks."
}
```

200 OK

```json
{ "message_id": "<4f0kXc2Yq…@example.org>", "to": ["rosa@northlight.example"], "copy_kept": true }
```

### `POST /mail/{id}/answer`

Answer an email. From the mailbox it is in, in the same conversation, with the email it answers quoted under it. 404 `not_installed` while the Mailboxes plugin isn’t installed.

- **Needs:** A key with `mail:write`, or a person whose role allows `mailbox.use`.
- **Answers:** 200 with [MailSent](rest-shapes.md#mailsent).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

The body (`MailAnswer`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `text` | text | yes | At most 100000 characters. |
| `all` | yes or no |  | To everybody it went to, not only who wrote. |
| `signature` | yes or no |  | Yes when left out. |

```http
POST /api/v1/mail/1/answer
{ "text": "Those weeks are free. The quote is on its way." }
```

200 OK

```json
{ "message_id": "<4f0kXc2Yq…@example.org>", "to": ["rosa@northlight.example"], "copy_kept": true }
```

### `GET /mail/{id}/about`

What a conversation may be about. Bookings, and companies, people or deals where the CRM is on, of the addresses in it. `q` looks for others. 404 `not_installed` while the Mailboxes plugin isn’t installed.

- **Needs:** A key with `mail:read`, or a person whose role allows `mailbox.use`.
- **Answers:** 200 with [MailAbout](rest-shapes.md#mailabout).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |
| `q` | text |  | A name, or a booking’s number. |

```http
GET /api/v1/mail/1/about
```

200 OK

```json
{
  "about": [
    { "kind": "crm_deal", "id": 1, "label": "Deal: Spring series, two weeks" },
    { "kind": "crm_contact", "id": 2, "label": "Rosa Lind" },
    { "kind": "crm_company", "id": 2, "label": "Northlight Films" }
  ]
}
```

### `POST /mail/{id}/share`

Share a conversation with the team. Copies it, for one record it is about. Everybody who may open Mailboxes can read it then, and what comes later in it. 404 `not_installed` while the Mailboxes plugin isn’t installed.

- **Needs:** A key with `mail:write`, or a person whose role allows `mailbox.use`.
- **Answers:** 200 with [SharedConversation](rest-shapes.md#sharedconversation).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

The body (`MailShare`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `kind` | text | yes | As `GET /mail/{id}/about` names it: `booking`, `crm_company`. At most 40 characters. |
| `id` | whole number | yes |  |

```http
POST /api/v1/mail/1/share
{ "kind": "crm_deal", "id": 1 }
```

200 OK

```json
{
  "id": 1,
  "subject": "Two weeks in the spring",
  "about_kind": "crm_deal",
  "about_id": 1,
  "about": "Deal: Spring series, two weeks",
  "shared_by": 1,
  "at": "2026-12-10T16:00:00.000Z",
  "emails": 1
}
```

### `GET /shared-mail`

List shared conversations. What people shared out of their mailboxes, the last that was shared first. 404 `not_installed` while the Mailboxes plugin isn’t installed.

- **Needs:** A key with `mail:read`, or a person whose role allows `mailbox.use`.
- **Answers:** 200 with a list of [SharedConversation](rest-shapes.md#sharedconversation).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `about_kind` | text |  | Only about this kind of record. |
| `about_id` | whole number |  | And this one of them. |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Pass the last answer’s `next_after` to read the next page, the older ones. |

```http
GET /api/v1/shared-mail?limit=1
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "subject": "Two weeks in the spring",
      "about_kind": "crm_deal",
      "about_id": 1,
      "about": "Deal: Spring series, two weeks",
      "shared_by": 1,
      "at": "2026-12-10T16:00:00.000Z",
      "emails": 1
    }
  ],
  "next_after": null
}
```

### `GET /shared-mail/{id}`

Read a shared conversation. 404 `not_installed` while the Mailboxes plugin isn’t installed.

- **Needs:** A key with `mail:read`, or a person whose role allows `mailbox.use`.
- **Answers:** 200 with [SharedConversationWhole](rest-shapes.md#sharedconversationwhole).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

```http
GET /api/v1/shared-mail/1
```

200 OK

```json
{
  "id": 1,
  "subject": "Two weeks in the spring",
  "about_kind": "crm_deal",
  "about_id": 1,
  "about": "Deal: Spring series, two weeks",
  "shared_by": 1,
  "at": "2026-12-10T16:00:00.000Z",
  "emails": [
    {
      "id": 1,
      "from_name": "Rosa Lind",
      "from_email": "rosa@northlight.example",
      "to": "sam@example.org",
      "at": "2026-12-10T16:00:00.000Z",
      "text": "Hi Sam,\n\nAre two cameras free from March 8 to March 21?\n\nRosa",
      "files": ""
    }
  ]
}
```

### `DELETE /shared-mail/{id}`

Stop sharing a conversation. Takes the copy away for everybody. Whoever shared it may, and an administrator. 404 `not_installed` while the Mailboxes plugin isn’t installed.

- **Needs:** A key with `mail:write`, or a person whose role allows `mailbox.use`.
- **Answers:** 200 with [SharedConversation](rest-shapes.md#sharedconversation).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

```http
DELETE /api/v1/shared-mail/1
```

200 OK

```json
{
  "id": 1,
  "subject": "Two weeks in the spring",
  "about_kind": "crm_deal",
  "about_id": 1,
  "about": "Deal: Spring series, two weeks",
  "shared_by": 1,
  "at": "2026-12-10T16:00:00.000Z",
  "emails": 1
}
```

## Invoices and payments

Added by the Pricing and invoices plugin. A payment here is one somebody took already: none is taken.

### `GET /payment-methods`

List the ways to pay at the counter. From the Pricing plugin (404 while it isn’t installed).

- **Needs:** A key with `invoices:read`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [PaymentMethods](rest-shapes.md#paymentmethods).
- **Refuses with:** 401, 403, 404, 429.

```http
GET /api/v1/payment-methods
```

200 OK

```json
{
  "methods": [{ "how": "cash", "label": "Cash" }, { "how": "card", "label": "Card at the counter" }]
}
```

`methods` had 5; two are shown.

### `GET /invoices`

List invoices. From the Pricing plugin (404 while it isn’t installed). Totals are the invoice’s own, in whole cents.

- **Needs:** A key with `invoices:read`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with a list of [Invoice](rest-shapes.md#invoice).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `updated_since` | time |  | Only records changed at or after this time, ISO 8601 with a time zone (2026-12-10T09:00:00Z), for incremental sync: note the time before the first page, read every page, and pass that time next run. Deleted records aren’t listed here: `/deleted` lists them. |
| `status` | `draft`, `open`, `paid`, `void` |  | draft, open, paid or void. |
| `borrower_id` | whole number |  | Only this borrower’s. |
| `booking_id` | whole number |  | Only this booking’s. |

```http
GET /api/v1/invoices?limit=1
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "number": "INV-2026-0001",
      "status": "open",
      "currency": "USD",
      "borrower_id": 1,
      "booking_id": 1,
      "created_at": "2026-12-10T17:00:00.000Z",
      "issued_at": "2026-12-10T17:00:00.000Z",
      "due_on": "2026-12-24",
      "paid_at": null,
      "updated_at": "2026-12-10T17:00:00.000Z",
      "subtotal_cents": 84000,
      "tax_cents": 0,
      "total_cents": 84000,
      "paid_cents": 0,
      "credited_cents": 0,
      "owed_cents": 84000,
      "lines": [
        {
          "id": 1,
          "kind": "rental",
          "label": "Cinema camera body: 3 days at $250.00 a day (booked Thu, Dec 10, 9 AM to Sat, Dec 12, 5 PM)",
          "qty": 1,
          "unit_cents": 75000,
          "amount_cents": 75000,
          "suggested": false,
          "name": "Cinema camera body",
          "detail": "",
          "codes": [],
          "days": 3,
          "rate_cents": 25000,
          "group": "Cameras"
        },
        {
          "id": 2,
          "kind": "rental",
          "label": "2 × V-mount battery: 3 days at $15.00 a day each (booked Thu, Dec 10, 9 AM to Sat, Dec 12, 5 PM)",
          "qty": 2,
          "unit_cents": 4500,
          "amount_cents": 9000,
          "suggested": false,
          "name": "V-mount battery",
          "detail": "",
          "codes": [],
          "days": 3,
          "rate_cents": 1500,
          "group": "Power"
        }
      ]
    }
  ],
  "next_after": null
}
```

### `GET /invoices/{id}`

One invoice, with its lines. From the Pricing plugin (404 while it isn’t installed).

- **Needs:** A key with `invoices:read`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [Invoice](rest-shapes.md#invoice).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

```http
GET /api/v1/invoices/1
```

200 OK

```json
{
  "id": 1,
  "number": "INV-2026-0001",
  "status": "open",
  "currency": "USD",
  "borrower_id": 1,
  "booking_id": 1,
  "created_at": "2026-12-10T17:00:00.000Z",
  "issued_at": "2026-12-10T17:00:00.000Z",
  "due_on": "2026-12-24",
  "paid_at": null,
  "updated_at": "2026-12-10T17:00:00.000Z",
  "subtotal_cents": 84000,
  "tax_cents": 0,
  "total_cents": 84000,
  "paid_cents": 0,
  "credited_cents": 0,
  "owed_cents": 84000,
  "lines": [
    {
      "id": 1,
      "kind": "rental",
      "label": "Cinema camera body: 3 days at $250.00 a day (booked Thu, Dec 10, 9 AM to Sat, Dec 12, 5 PM)",
      "qty": 1,
      "unit_cents": 75000,
      "amount_cents": 75000,
      "suggested": false,
      "name": "Cinema camera body",
      "detail": "",
      "codes": [],
      "days": 3,
      "rate_cents": 25000,
      "group": "Cameras"
    },
    {
      "id": 2,
      "kind": "rental",
      "label": "2 × V-mount battery: 3 days at $15.00 a day each (booked Thu, Dec 10, 9 AM to Sat, Dec 12, 5 PM)",
      "qty": 2,
      "unit_cents": 4500,
      "amount_cents": 9000,
      "suggested": false,
      "name": "V-mount battery",
      "detail": "",
      "codes": [],
      "days": 3,
      "rate_cents": 1500,
      "group": "Power"
    }
  ]
}
```

**With the charge on it**

```http
GET /api/v1/invoices/4
```

200 OK

```json
{
  "id": 4,
  "number": null,
  "status": "draft",
  "currency": "USD",
  "borrower_id": 2,
  "booking_id": 12,
  "created_at": "2026-12-10T17:00:00.000Z",
  "issued_at": null,
  "due_on": null,
  "paid_at": null,
  "updated_at": "2026-12-10T17:00:00.000Z",
  "subtotal_cents": 9000,
  "tax_cents": 0,
  "total_cents": 9000,
  "paid_cents": 0,
  "credited_cents": 0,
  "owed_cents": 0,
  "lines": [
    {
      "id": 6,
      "kind": "rental",
      "label": "LED panel kit: 1 day at $60.00 a day (booked Wed, Dec 23, 9 AM to Thu, Dec 24, 3 AM)",
      "qty": 1,
      "unit_cents": 6000,
      "amount_cents": 6000,
      "suggested": false,
      "name": "LED panel kit",
      "detail": "",
      "codes": [],
      "days": 1,
      "rate_cents": 6000,
      "group": "Lighting"
    },
    {
      "id": 7,
      "kind": "other",
      "label": "Late opening",
      "qty": 1,
      "unit_cents": 3000,
      "amount_cents": 3000,
      "suggested": false,
      "name": "Late opening",
      "detail": "",
      "codes": [],
      "days": 0,
      "rate_cents": 3000,
      "group": ""
    }
  ]
}
```

### `GET /receipts`

List counter receipts. One whose payment was taken off is void and isn’t in it. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `invoices:read`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with a list of [Receipt](rest-shapes.md#receipt).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `invoice_id` | whole number |  | Only this invoice’s. |

```http
GET /api/v1/receipts?invoice_id=12
```

200 OK

```json
{
  "data": [
    {
      "id": 2,
      "number": "RC-2026-0002",
      "at": "2026-12-10T17:00:00.000Z",
      "invoice_id": 12,
      "payment_id": 3,
      "amount_cents": 2000,
      "currency": "USD",
      "how": "cash"
    }
  ],
  "next_after": null
}
```

### `GET /receipts/{id}/pdf`

A counter receipt’s PDF. As the page prints it, in `base64`. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `invoices:read`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [Paper](rest-shapes.md#paper).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The receipt. |

```http
GET /api/v1/receipts/2/pdf
```

200 OK

```json
{ "filename": "RC-2026-0002.pdf", "base64": "JVBERi0xLjcKJeLjz9MK…" }
```

### `GET /invoices/{id}/pdf`

An invoice’s PDF. As the page prints it, in `base64`. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `invoices:read`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [Paper](rest-shapes.md#paper).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The invoice. |

```http
GET /api/v1/invoices/4/pdf
```

200 OK

```json
{ "filename": "INV-2026-0002.pdf", "base64": "JVBERi0xLjcKJeLjz9MK…" }
```

### `GET /invoices/{id}/proforma-pdf`

A proforma’s PDF. As the page prints it, in `base64`. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `invoices:read`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [Paper](rest-shapes.md#paper).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The proforma. |

```http
GET /api/v1/invoices/5/proforma-pdf
```

200 OK

```json
{ "filename": "PF-2026-0001.pdf", "base64": "JVBERi0xLjcKJeLjz9MK…" }
```

### `POST /invoices`

Make a booking’s invoice. A draft, priced as on the page. One booking has one: when it is there already, that one is answered. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `invoices:write`, or a person whose role allows `pricing.use`.
- **Answers:** 201 with [Invoice](rest-shapes.md#invoice).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`CreateInvoiceBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `booking_id` | whole number | yes |  |

```http
POST /api/v1/invoices
{ "booking_id": 12 }
```

201 Created, with the [Invoice](rest-shapes.md#invoice) as it is now, like [`GET /invoices/{id}`](#get-invoicesid).

**For another booking**

```http
POST /api/v1/invoices
{ "booking_id": 13 }
```

201 Created, with the [Invoice](rest-shapes.md#invoice) as it is now, like [`GET /invoices/{id}`](#get-invoicesid).

**One made by mistake**

```http
POST /api/v1/invoices
{ "booking_id": 14 }
```

201 Created, with the [Invoice](rest-shapes.md#invoice) as it is now, like [`GET /invoices/{id}`](#get-invoicesid).

### `POST /invoices/{id}/charges`

Add a charge to a draft invoice. A discount needs `pricing.admin`. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `invoices:write`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [Invoice](rest-shapes.md#invoice).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The invoice. |

The body (`AddInvoiceChargeBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `kind` | `damage`, `loss`, `other`, `service`, `discount` | yes |  |
| `label` | text |  | What it says on the invoice. At most 200 characters. |
| `amount_cents` | whole number |  | Left out for lost gear: its replacement value. |
| `item_id` | whole number |  | The item it is for, one from this booking. |

```http
POST /api/v1/invoices/4/charges
{ "kind": "other", "label": "Late opening", "amount_cents": 3000 }
```

200 OK, with the [Invoice](rest-shapes.md#invoice) as it is now, like [`GET /invoices/{id}`](#get-invoicesid).

### `POST /invoices/{id}/charges/remove`

Take a charge off a draft invoice. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `invoices:write`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [Invoice](rest-shapes.md#invoice).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The invoice. |

The body (`RemoveInvoiceChargeBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `line_id` | whole number | yes | The `id` of the line. |

```http
POST /api/v1/invoices/4/charges/remove
{ "line_id": 7 }
```

200 OK, with the [Invoice](rest-shapes.md#invoice) as it is now, like [`GET /invoices/{id}`](#get-invoicesid).

### `POST /invoices/{id}/recalculate`

Work out a draft invoice again. From the booking as it is now. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `invoices:write`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [Invoice](rest-shapes.md#invoice).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The invoice. |

```http
POST /api/v1/invoices/4/recalculate
```

200 OK, with the [Invoice](rest-shapes.md#invoice) as it is now, like [`GET /invoices/{id}`](#get-invoicesid).

### `POST /invoices/{id}/issue`

Issue an invoice. It gets its number and can’t change after. Nothing is emailed: that is `/email`. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `invoices:write`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [Invoice](rest-shapes.md#invoice).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The invoice. |

```http
POST /api/v1/invoices/4/issue
```

200 OK, with the [Invoice](rest-shapes.md#invoice) as it is now, like [`GET /invoices/{id}`](#get-invoicesid).

**And issued**

```http
POST /api/v1/invoices/6/issue
```

200 OK, with the [Invoice](rest-shapes.md#invoice) as it is now, like [`GET /invoices/{id}`](#get-invoicesid).

### `POST /invoices/{id}/email`

Email an open invoice to the customer. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `invoices:write`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The invoice. |

```http
POST /api/v1/invoices/4/email
```

200 OK

```json
{
  "message": "Not emailed: That SMTP server name can’t be found. It is waiting, and is sent by itself once it can be."
}
```

### `POST /invoices/{id}/payments`

Write down a payment. Money that was taken already. Never more than is owed. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `payments:write`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [Invoice](rest-shapes.md#invoice).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The invoice. |

The body (`RecordPaymentBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `amount_cents` | whole number | yes |  |
| `how` | text | yes | A way to pay from Pricing’s settings: cash, card, check, bank. At most 40 characters. |
| `reference` | text |  | A check’s number, say. The same one isn’t taken twice. At most 80 characters. |

```http
POST /api/v1/invoices/4/payments
{ "amount_cents": 2000, "how": "check", "reference": "1042" }
```

200 OK, with the [Invoice](rest-shapes.md#invoice) as it is now, like [`GET /invoices/{id}`](#get-invoicesid).

### `POST /invoices/{id}/credit`

Write a credit note. It says money went back. It sends none. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `invoices:manage`, or a person whose role allows `pricing.admin`.
- **Answers:** 200 with [Invoice](rest-shapes.md#invoice).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The invoice. |

The body (`CreditInvoiceBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `amount_cents` | whole number | yes |  |
| `how` | text | yes | A way to pay from Pricing’s settings: cash, card, check, bank. At most 10 characters. |
| `reason` | text | yes | Printed on it. At most 300 characters. |

```http
POST /api/v1/invoices/4/credit
{ "amount_cents": 500, "how": "cash", "reason": "One light flickered." }
```

200 OK, with the [Invoice](rest-shapes.md#invoice) as it is now, like [`GET /invoices/{id}`](#get-invoicesid).

### `POST /invoices/{id}/void`

Void an open invoice. Only one with no payments. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `invoices:manage`, or a person whose role allows `pricing.admin`.
- **Answers:** 200 with [Invoice](rest-shapes.md#invoice).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The invoice. |

```http
POST /api/v1/invoices/6/void
```

200 OK, with the [Invoice](rest-shapes.md#invoice) as it is now, like [`GET /invoices/{id}`](#get-invoicesid).

### `POST /invoices/{id}/proforma`

Make a proforma of a draft invoice. To be paid ahead. The draft is locked until it is paid or withdrawn. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `invoices:write`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [Invoice](rest-shapes.md#invoice).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The invoice. |

```http
POST /api/v1/invoices/5/proforma
```

200 OK, with the [Invoice](rest-shapes.md#invoice) as it is now, like [`GET /invoices/{id}`](#get-invoicesid).

### `POST /invoices/{id}/payments/remove`

Take a payment written down by mistake off an invoice. Its receipt prints as void. No money is sent back. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `invoices:manage`, or a person whose role allows `pricing.admin`.
- **Answers:** 200 with [Invoice](rest-shapes.md#invoice).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The invoice. |

The body (`RemovePaymentBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `payment_id` | whole number | yes | The payment’s number: `payment_id` on its receipt (`GET /receipts?invoice_id=`). |

```http
POST /api/v1/invoices/12/payments/remove
{ "payment_id": 3 }
```

200 OK, with the [Invoice](rest-shapes.md#invoice) as it is now, like [`GET /invoices/{id}`](#get-invoicesid).

## Quotes and contracts

Added by the Pricing and invoices plugin.

### `GET /quotes`

List quotes. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `quotes:read`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with a list of [Quote](rest-shapes.md#quote).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `status` | `draft`, `sent`, `accepted`, `declined`, `expired` |  | Only these. |
| `borrower_id` | whole number |  | Only this borrower’s. |
| `booking_id` | whole number |  | Only this booking’s. |

```http
GET /api/v1/quotes?borrower_id=2&limit=2
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "seen_at": null,
      "change_asked": null,
      "note": "",
      "number": null,
      "status": "draft",
      "borrower_id": 2,
      "booking_id": null,
      "invoice_id": null,
      "pickup_at": "2027-01-04T17:00:00.000Z",
      "return_at": "2027-01-06T17:00:00.000Z",
      "valid_until": "2026-12-31",
      "currency": "USD",
      "subtotal_cents": 24000,
      "tax_cents": 0,
      "total_cents": 24000,
      "deposit_cents": 0,
      "created_at": "2026-12-10T17:00:00.000Z",
      "sent_at": null,
      "decided_at": null,
      "lines": [
        {
          "id": 1,
          "label": "LED panel kit",
          "qty": 2,
          "days": 2,
          "rate_cents": 6000,
          "amount_cents": 24000
        }
      ]
    }
  ],
  "next_after": null
}
```

### `GET /quotes/{id}`

One quote, with its lines. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `quotes:read`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [Quote](rest-shapes.md#quote).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The quote. |

```http
GET /api/v1/quotes/1
```

200 OK

```json
{
  "id": 1,
  "seen_at": null,
  "change_asked": null,
  "note": "",
  "number": "Q-2026-0001",
  "status": "sent",
  "borrower_id": 2,
  "booking_id": null,
  "invoice_id": null,
  "pickup_at": "2027-01-04T17:00:00.000Z",
  "return_at": "2027-01-06T17:00:00.000Z",
  "valid_until": "2026-12-31",
  "currency": "USD",
  "subtotal_cents": 24000,
  "tax_cents": 0,
  "total_cents": 24000,
  "deposit_cents": 0,
  "created_at": "2026-12-10T17:00:00.000Z",
  "sent_at": "2026-12-10T17:00:00.000Z",
  "decided_at": null,
  "lines": [
    {
      "id": 1,
      "label": "LED panel kit",
      "qty": 2,
      "days": 2,
      "rate_cents": 6000,
      "amount_cents": 24000
    }
  ]
}
```

### `GET /contracts`

List contracts. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `quotes:read`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with a list of [Contract](rest-shapes.md#contract).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `booking_id` | whole number |  | Only this booking’s. |

```http
GET /api/v1/contracts
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "seen_at": null,
      "change_asked": null,
      "declined_at": null,
      "number": "CT-2026-0001",
      "status": "issued",
      "booking_id": 12,
      "quote_id": null,
      "borrower_id": 2,
      "created_at": "2026-12-10T17:00:00.000Z",
      "signed_by_customer": false,
      "signed_by_us": false
    }
  ],
  "next_after": null
}
```

### `GET /contracts/{id}`

One contract. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `quotes:read`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [Contract](rest-shapes.md#contract).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The contract. |

```http
GET /api/v1/contracts/1
```

200 OK

```json
{
  "id": 1,
  "seen_at": null,
  "change_asked": null,
  "declined_at": null,
  "number": "CT-2026-0001",
  "status": "issued",
  "booking_id": 12,
  "quote_id": null,
  "borrower_id": 2,
  "created_at": "2026-12-10T17:00:00.000Z",
  "signed_by_customer": false,
  "signed_by_us": false
}
```

### `GET /quotes/{id}/pdf`

A quote’s PDF. As the page prints it, in `base64`. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `quotes:read`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [Paper](rest-shapes.md#paper).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The quote. |

```http
GET /api/v1/quotes/1/pdf
```

200 OK

```json
{ "filename": "Q-2026-0001.pdf", "base64": "JVBERi0xLjcKJeLjz9MK…" }
```

### `GET /contracts/{id}/pdf`

A contract’s PDF. As the page prints it, in `base64`. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `quotes:read`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [Paper](rest-shapes.md#paper).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The contract. |

```http
GET /api/v1/contracts/1/pdf
```

200 OK

```json
{ "filename": "CT-2026-0001.pdf", "base64": "JVBERi0xLjcKJeLjz9MK…" }
```

### `POST /quotes`

Make a quote. From a booking, with its gear and prices, or an empty one for a borrower. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `quotes:write`, or a person whose role allows `pricing.use`.
- **Answers:** 201 with [Quote](rest-shapes.md#quote).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`CreateQuoteBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `booking_id` | whole number |  |  |
| `borrower_id` | whole number |  |  |
| `pickup_at` | time |  |  |
| `return_at` | time |  |  |
| `valid_until` | day |  |  |

```http
POST /api/v1/quotes
{
  "borrower_id": 2,
  "pickup_at": "2027-01-04T17:00:00.000Z",
  "return_at": "2027-01-06T17:00:00.000Z",
  "valid_until": "2026-12-31"
}
```

201 Created, with the [Quote](rest-shapes.md#quote) as it is now, like [`GET /quotes/{id}`](#get-quotesid).

### `POST /quotes/{id}/lines`

Add a line to a draft quote. Gear from the catalog, at its price unless you give one, or anything else in words. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `quotes:write`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [Quote](rest-shapes.md#quote).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The quote. |

The body (`AddQuoteLineBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `model_id` | whole number |  |  |
| `kit_model_id` | whole number |  |  |
| `label` | text |  | What it says. Left out: the gear’s name. At most 200 characters. |
| `qty` | whole number | yes | 1 to 999. |
| `days` | whole number | yes | How many days it is charged for. 1 to 3650. |
| `rate_cents` | whole number |  | A day. Left out: the catalog’s. |

```http
POST /api/v1/quotes/1/lines
{ "model_id": 3, "qty": 2, "days": 2 }
```

200 OK, with the [Quote](rest-shapes.md#quote) as it is now, like [`GET /quotes/{id}`](#get-quotesid).

**Something in words**

```http
POST /api/v1/quotes/1/lines
{ "label": "Gels, assorted", "qty": 1, "days": 1, "rate_cents": 2500 }
```

200 OK, with the [Quote](rest-shapes.md#quote) as it is now, like [`GET /quotes/{id}`](#get-quotesid).

### `POST /quotes/{id}/lines/remove`

Take a line off a draft quote. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `quotes:write`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [Quote](rest-shapes.md#quote).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The quote. |

The body (`RemoveQuoteLineBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `line_id` | whole number | yes | The `id` of the line. |

```http
POST /api/v1/quotes/1/lines/remove
{ "line_id": 2 }
```

200 OK, with the [Quote](rest-shapes.md#quote) as it is now, like [`GET /quotes/{id}`](#get-quotesid).

### `POST /quotes/{id}/send`

Send a quote. It gets its number and its link works. Nothing is emailed: that is `/email`. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `quotes:write`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [Quote](rest-shapes.md#quote).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The quote. |

```http
POST /api/v1/quotes/1/send
```

200 OK, with the [Quote](rest-shapes.md#quote) as it is now, like [`GET /quotes/{id}`](#get-quotesid).

### `POST /quotes/{id}/email`

Email a sent quote to the customer. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `quotes:write`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The quote. |

```http
POST /api/v1/quotes/1/email
```

200 OK

```json
{
  "message": "Not emailed: That SMTP server name can’t be found. It is waiting, and is sent by itself once it can be."
}
```

### `PATCH /quotes/{id}`

Change a draft quote’s dates and note. What you leave out stays as it is. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `quotes:write`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [Quote](rest-shapes.md#quote).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The quote. |

The body (`UpdateQuoteBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `valid_until` | day |  |  |
| `pickup_at` | time |  |  |
| `return_at` | time |  |  |
| `note` | text |  | Printed on it. At most 500 characters. |

```http
PATCH /api/v1/quotes/3
{ "valid_until": "2027-03-10", "note": "Parking is on us." }
```

200 OK, with the [Quote](rest-shapes.md#quote) as it is now, like [`GET /quotes/{id}`](#get-quotesid).

### `POST /quotes/{id}/accept`

Say a customer accepted a quote. For a yes by phone or at the counter. With dates and catalog gear, it books that gear. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `quotes:write`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [Quote](rest-shapes.md#quote).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The quote. |

```http
POST /api/v1/quotes/3/accept
```

200 OK, with the [Quote](rest-shapes.md#quote) as it is now, like [`GET /quotes/{id}`](#get-quotesid).

### `POST /quotes/{id}/decline`

Say a customer declined a quote. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `quotes:write`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [Quote](rest-shapes.md#quote).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The quote. |

```http
POST /api/v1/quotes/4/decline
```

200 OK, with the [Quote](rest-shapes.md#quote) as it is now, like [`GET /quotes/{id}`](#get-quotesid).

### `POST /quotes/{id}/change-asked/done`

Say a change asked for on a quote is dealt with. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `quotes:write`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [Quote](rest-shapes.md#quote).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The quote. |

```http
POST /api/v1/quotes/3/change-asked/done
```

200 OK, with the [Quote](rest-shapes.md#quote) as it is now, like [`GET /quotes/{id}`](#get-quotesid).

### `POST /quotes/{id}/booking`

Link an accepted quote to a booking. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `quotes:write`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [Quote](rest-shapes.md#quote).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The quote. |

The body (`LinkQuoteToBookingBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `booking_id` | whole number | yes | One of the same borrower’s. |

```http
POST /api/v1/quotes/3/booking
{ "booking_id": 26 }
```

200 OK, with the [Quote](rest-shapes.md#quote) as it is now, like [`GET /quotes/{id}`](#get-quotesid).

### `POST /quotes/{id}/invoice`

Make the invoice of an accepted quote. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `quotes:write`, or a person whose role allows `pricing.use`.
- **Answers:** 201 with [Invoice](rest-shapes.md#invoice).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The quote. |

**Refused, because the customer hasn’t accepted it**

```http
POST /api/v1/quotes/1/invoice
```

409 Conflict

```json
{ "error": { "code": "refused", "message": "Only an accepted quote is invoiced." } }
```

```http
POST /api/v1/quotes/1/invoice
```

201 Created, with the [Invoice](rest-shapes.md#invoice) as it is now, like [`GET /invoices/{id}`](#get-invoicesid).

### `POST /contracts`

Make a contract. From an accepted quote or a booking, as it is now. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `quotes:write`, or a person whose role allows `pricing.use`.
- **Answers:** 201 with [Contract](rest-shapes.md#contract).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`MakeContractBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `quote_id` | whole number |  |  |
| `booking_id` | whole number |  |  |
| `terms_id` | whole number |  | Terms printed under it, from the Terms plugin. |

```http
POST /api/v1/contracts
{ "booking_id": 12 }
```

201 Created

```json
{
  "id": 1,
  "seen_at": null,
  "change_asked": null,
  "declined_at": null,
  "number": "CT-2026-0001",
  "status": "issued",
  "booking_id": 12,
  "quote_id": null,
  "borrower_id": 2,
  "created_at": "2026-12-10T17:00:00.000Z",
  "signed_by_customer": false,
  "signed_by_us": false
}
```

### `POST /contracts/{id}/signature`

Write down that a customer signed a contract on paper. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `quotes:write`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [Contract](rest-shapes.md#contract).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The contract. |

The body (`RecordContractSignatureBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text | yes | Who signed. At most 120 characters. |

```http
POST /api/v1/contracts/2/signature
{ "name": "Ada Park" }
```

200 OK

```json
{
  "id": 2,
  "seen_at": null,
  "change_asked": null,
  "declined_at": null,
  "number": "CT-2026-0002",
  "status": "issued",
  "booking_id": 26,
  "quote_id": null,
  "borrower_id": 2,
  "created_at": "2026-12-10T17:00:00.000Z",
  "signed_by_customer": true,
  "signed_by_us": false
}
```

### `POST /contracts/{id}/change-asked/done`

Say a change asked for on a contract is dealt with. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `quotes:write`, or a person whose role allows `pricing.use`.
- **Answers:** 200 with [Contract](rest-shapes.md#contract).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The contract. |

```http
POST /api/v1/contracts/2/change-asked/done
```

200 OK

```json
{
  "id": 2,
  "seen_at": null,
  "change_asked": null,
  "declined_at": null,
  "number": "CT-2026-0002",
  "status": "issued",
  "booking_id": 26,
  "quote_id": null,
  "borrower_id": 2,
  "created_at": "2026-12-10T17:00:00.000Z",
  "signed_by_customer": false,
  "signed_by_us": false
}
```

### `POST /contracts/{id}/void`

Void a contract. 404 `not_installed` while the Pricing and invoices plugin isn’t installed.

- **Needs:** A key with `quotes:manage`, or a person whose role allows `pricing.admin`.
- **Answers:** 200 with [Contract](rest-shapes.md#contract).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The contract. |

```http
POST /api/v1/contracts/1/void
```

200 OK

```json
{
  "id": 1,
  "seen_at": null,
  "change_asked": null,
  "declined_at": null,
  "number": "CT-2026-0001",
  "status": "void",
  "booking_id": 12,
  "quote_id": null,
  "borrower_id": 2,
  "created_at": "2026-12-10T17:00:00.000Z",
  "signed_by_customer": false,
  "signed_by_us": false
}
```

## Bills from suppliers

Added by the Suppliers and subrentals plugin: what you owe, by when, and what was paid. It writes payments down, it never makes one.

### `GET /supplier-bills`

List bills from suppliers. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:read`, or a person whose role allows `supply.use`.
- **Answers:** 200 with a list of [SupplierBill](rest-shapes.md#supplierbill).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `status` | `draft`, `open`, `paid`, `void` |  | Only these. |
| `supplier_id` | whole number |  | Only from this supplier. |
| `due_by` | day |  | Only those due on this day or before. |
| `number` | text |  | Only with this number on it. |

```http
GET /api/v1/supplier-bills?status=open
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "number": "WE-2207",
      "supplier_id": 2,
      "supplier": "Westside Expendables",
      "status": "open",
      "what": "Clamps, 8 of 12",
      "billed_on": "2026-12-10",
      "due_on": "2027-01-09",
      "net_cents": 11600,
      "tax_cents": 1044,
      "paid_cents": 6000,
      "order_id": 3,
      "subrental_id": null,
      "approved_at": "2026-12-10T17:00:00.000Z",
      "paid_at": null,
      "void_why": "",
      "created_at": "2026-12-10T17:00:00.000Z"
    }
  ],
  "next_after": null
}
```

### `GET /supplier-bills/{id}`

One bill from a supplier. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:read`, or a person whose role allows `supply.use`.
- **Answers:** 200 with [SupplierBill](rest-shapes.md#supplierbill).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The bill. |

```http
GET /api/v1/supplier-bills/1
```

200 OK

```json
{
  "id": 1,
  "number": "WE-2207",
  "supplier_id": 2,
  "supplier": "Westside Expendables",
  "status": "open",
  "what": "Clamps, 8 of 12",
  "billed_on": "2026-12-10",
  "due_on": "2027-01-09",
  "net_cents": 11600,
  "tax_cents": 1044,
  "paid_cents": 6000,
  "order_id": 3,
  "subrental_id": null,
  "approved_at": "2026-12-10T17:00:00.000Z",
  "paid_at": null,
  "void_why": "",
  "created_at": "2026-12-10T17:00:00.000Z"
}
```

### `GET /supplier-bills/{id}/paper`

The paper kept with a supplier’s bill: a PDF, JPEG or PNG. As the page prints it, in `base64`. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:read`, or a person whose role allows `supply.use`.
- **Answers:** 200 with [Paper](rest-shapes.md#paper).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The paper with that bill. |

```http
GET /api/v1/supplier-bills/1/paper
```

200 OK

```json
{ "filename": "WE-2207.pdf", "base64": "JVBERi0xLjcKJeLjz9MK…" }
```

### `POST /supplier-bills`

Write a supplier’s bill down. A draft until it is approved. The same number from the same supplier twice is refused. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:write`, or a person whose role allows `supply.use`.
- **Answers:** 201 with [SupplierBill](rest-shapes.md#supplierbill).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`AddSupplierBillBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `supplier_id` | whole number | yes |  |
| `billed_on` | day | yes | The date on it. |
| `net_cents` | whole number | yes | Before tax. |
| `number` | text |  | As the supplier printed it. At most 60 characters. |
| `due_on` | day |  | When it has to be paid; left out, by the supplier’s terms. |
| `tax_cents` | whole number |  | The tax on it. |
| `what` | text |  | What for. At most 300 characters. |
| `order_id` | whole number |  | The purchase order it is for. |
| `subrental_id` | whole number |  | The subrental it is for. |

```http
POST /api/v1/supplier-bills
{
  "supplier_id": 2,
  "number": "WE-2207",
  "what": "Clamps, 8 of 12",
  "billed_on": "2026-12-10",
  "net_cents": 11600,
  "order_id": 3
}
```

201 Created

```json
{
  "id": 1,
  "number": "WE-2207",
  "supplier_id": 2,
  "supplier": "Westside Expendables",
  "status": "draft",
  "what": "Clamps, 8 of 12",
  "billed_on": "2026-12-10",
  "due_on": "2027-01-09",
  "net_cents": 11600,
  "tax_cents": 0,
  "paid_cents": 0,
  "order_id": 3,
  "subrental_id": null,
  "approved_at": null,
  "paid_at": null,
  "void_why": "",
  "created_at": "2026-12-10T17:00:00.000Z"
}
```

**One typed twice**

```http
POST /api/v1/supplier-bills
{ "supplier_id": 2, "number": "WE-2207-B", "billed_on": "2026-12-10", "net_cents": 100 }
```

201 Created

```json
{
  "id": 2,
  "number": "WE-2207-B",
  "supplier_id": 2,
  "supplier": "Westside Expendables",
  "status": "draft",
  "what": "",
  "billed_on": "2026-12-10",
  "due_on": "2027-01-09",
  "net_cents": 100,
  "tax_cents": 0,
  "paid_cents": 0,
  "order_id": null,
  "subrental_id": null,
  "approved_at": null,
  "paid_at": null,
  "void_why": "",
  "created_at": "2026-12-10T17:00:00.000Z"
}
```

### `PATCH /supplier-bills/{id}`

Change a supplier’s bill. While it is a draft. What you leave out stays as it is. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:write`, or a person whose role allows `supply.use`.
- **Answers:** 200 with [SupplierBill](rest-shapes.md#supplierbill).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The bill. |

The body (`UpdateSupplierBillBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `supplier_id` | whole number |  |  |
| `billed_on` | day |  | The date on it. |
| `net_cents` | whole number |  | Before tax. |
| `number` | text |  | As the supplier printed it. At most 60 characters. |
| `due_on` | day |  | When it has to be paid; left out, by the supplier’s terms. |
| `tax_cents` | whole number |  | The tax on it. |
| `what` | text |  | What for. At most 300 characters. |
| `order_id` | whole number |  | The purchase order it is for. |
| `subrental_id` | whole number |  | The subrental it is for. |

```http
PATCH /api/v1/supplier-bills/1
{ "tax_cents": 1044 }
```

200 OK

```json
{
  "id": 1,
  "number": "WE-2207",
  "supplier_id": 2,
  "supplier": "Westside Expendables",
  "status": "draft",
  "what": "Clamps, 8 of 12",
  "billed_on": "2026-12-10",
  "due_on": "2027-01-09",
  "net_cents": 11600,
  "tax_cents": 1044,
  "paid_cents": 0,
  "order_id": 3,
  "subrental_id": null,
  "approved_at": null,
  "paid_at": null,
  "void_why": "",
  "created_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /supplier-bills/{id}/approve`

Approve a supplier’s bill. From then on it is to pay, and can’t change. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:manage`, or a person whose role allows `supply.admin`.
- **Answers:** 200 with [SupplierBill](rest-shapes.md#supplierbill).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The bill. |

```http
POST /api/v1/supplier-bills/1/approve
```

200 OK

```json
{
  "id": 1,
  "number": "WE-2207",
  "supplier_id": 2,
  "supplier": "Westside Expendables",
  "status": "open",
  "what": "Clamps, 8 of 12",
  "billed_on": "2026-12-10",
  "due_on": "2027-01-09",
  "net_cents": 11600,
  "tax_cents": 1044,
  "paid_cents": 0,
  "order_id": 3,
  "subrental_id": null,
  "approved_at": "2026-12-10T17:00:00.000Z",
  "paid_at": null,
  "void_why": "",
  "created_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /supplier-bills/{id}/payments`

Write down that a supplier’s bill was paid. All that is left, or a part. No money moves. Once it is paid in full, its purchase order is marked paid too. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:manage`, or a person whose role allows `supply.admin`.
- **Answers:** 200 with [SupplierBill](rest-shapes.md#supplierbill).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The bill. |

The body (`PaySupplierBillBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `amount_cents` | whole number |  | Left out: all that is left. |
| `paid_on` | day |  | Left out: today. |
| `how` | text |  | Bank transfer, card… At most 100 characters. |

```http
POST /api/v1/supplier-bills/1/payments
{ "amount_cents": 6000, "how": "Bank transfer" }
```

200 OK

```json
{
  "id": 1,
  "number": "WE-2207",
  "supplier_id": 2,
  "supplier": "Westside Expendables",
  "status": "open",
  "what": "Clamps, 8 of 12",
  "billed_on": "2026-12-10",
  "due_on": "2027-01-09",
  "net_cents": 11600,
  "tax_cents": 1044,
  "paid_cents": 6000,
  "order_id": 3,
  "subrental_id": null,
  "approved_at": "2026-12-10T17:00:00.000Z",
  "paid_at": null,
  "void_why": "",
  "created_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /supplier-bills/{id}/void`

Void a supplier’s bill. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:manage`, or a person whose role allows `supply.admin`.
- **Answers:** 200 with [SupplierBill](rest-shapes.md#supplierbill).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The bill. |

The body (`VoidSupplierBillBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `why` | text | yes | At most 200 characters. |

```http
POST /api/v1/supplier-bills/2/void
{ "why": "They sent a new one." }
```

200 OK

```json
{
  "id": 2,
  "number": "WE-2190",
  "supplier_id": 2,
  "supplier": "Westside Expendables",
  "status": "void",
  "what": "",
  "billed_on": "2026-12-10",
  "due_on": "2027-01-09",
  "net_cents": 900,
  "tax_cents": 0,
  "paid_cents": 0,
  "order_id": null,
  "subrental_id": null,
  "approved_at": "2026-12-10T17:00:00.000Z",
  "paid_at": null,
  "void_why": "They sent a new one.",
  "created_at": "2026-12-10T17:00:00.000Z"
}
```

### `DELETE /supplier-bills/{id}`

Delete a supplier’s bill that is still a draft. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:write`, or a person whose role allows `supply.use`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The bill. |

```http
DELETE /api/v1/supplier-bills/2
```

200 OK

```json
{ "message": "Done." }
```

## What bookings earn

Added by the Job profit plugin: what comes in, what it costs and what is left, and what a day of your gear costs.

### `GET /job-results`

What bookings earn. 404 `not_installed` while the Job profit plugin isn’t installed.

- **Needs:** A key with `profit:read`, or a person whose role allows `profit.use`.
- **Answers:** 200 with a list of [JobResult](rest-shapes.md#jobresult).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `status` | `reserved`, `out`, `returned`, `cancelled` |  | Only bookings in this state. |
| `borrower_id` | whole number |  | Only this borrower’s. |

```http
GET /api/v1/job-results?status=reserved&limit=1
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "status": "reserved",
      "borrower_id": 1,
      "came_back_at": null,
      "agreed_cents": 84000,
      "invoiced_cents": 84000,
      "collected_cents": 0,
      "stage": "agreed",
      "income_cents": 84000,
      "cost_cents": 8400,
      "margin_cents": 75600,
      "margin_percent": null,
      "missing": ["What an hour of staff time costs"],
      "income": [
        {
          "from": "Pricing and invoices",
          "label": "Invoice INV-2026-0001",
          "cents": 84000,
          "stage": "final",
          "missing": false
        }
      ],
      "costs": [
        {
          "from": "Job profit",
          "label": "Our own gear: 3 pieces, 3 days",
          "cents": 8400,
          "stage": "planned",
          "missing": false
        },
        {
          "from": "Time on bookings",
          "label": "What an hour of staff time costs",
          "cents": 0,
          "stage": "agreed",
          "missing": true
        }
      ]
    }
  ],
  "next_after": 1
}
```

### `GET /job-results/{id}`

What one booking earns. The id is the booking’s. Each sum, where it comes from, and what isn’t known yet. 404 `not_installed` while the Job profit plugin isn’t installed.

- **Needs:** A key with `profit:read`, or a person whose role allows `profit.use`.
- **Answers:** 200 with [JobResult](rest-shapes.md#jobresult).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The booking. |

```http
GET /api/v1/job-results/25
```

200 OK

```json
{
  "id": 25,
  "status": "reserved",
  "borrower_id": 2,
  "came_back_at": null,
  "agreed_cents": 0,
  "invoiced_cents": 0,
  "collected_cents": 0,
  "stage": "planned",
  "income_cents": 12000,
  "cost_cents": 19100,
  "margin_cents": -7100,
  "margin_percent": null,
  "missing": ["What an hour of staff time costs"],
  "income": [
    {
      "from": "Pricing and invoices",
      "label": "Estimate at today’s rates",
      "cents": 12000,
      "stage": "planned",
      "missing": false
    }
  ],
  "costs": [
    {
      "from": "Job profit",
      "label": "Our own gear: 1 piece, 2 days",
      "cents": 1800,
      "stage": "planned",
      "missing": false
    },
    {
      "from": "Job profit",
      "label": "Street permit",
      "cents": 8500,
      "stage": "final",
      "missing": false
    },
    {
      "from": "Time on bookings",
      "label": "What an hour of staff time costs",
      "cents": 0,
      "stage": "agreed",
      "missing": true
    },
    {
      "from": "Suppliers and subrentals",
      "label": "Lamps from Westside Expendables, PO-2026-0004, not billed yet",
      "cents": 8800,
      "stage": "planned",
      "missing": false
    }
  ]
}
```

### `GET /gear-costs`

What a day of gear costs. Gear that isn’t in the list has no cost written down. 404 `not_installed` while the Job profit plugin isn’t installed.

- **Needs:** A key with `profit:read`, or a person whose role allows `profit.use`.
- **Answers:** 200 with a list of [GearCost](rest-shapes.md#gearcost).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |

```http
GET /api/v1/gear-costs
```

200 OK

```json
{
  "data": [
    { "id": 1, "model_id": 3, "kit_model_id": null, "day_cents": 900 },
    { "id": 2, "model_id": 4, "kit_model_id": null, "day_cents": 100 }
  ],
  "next_after": null
}
```

`data` had 5; two are shown.

### `GET /job-costs`

Costs written on bookings by hand. 404 `not_installed` while the Job profit plugin isn’t installed.

- **Needs:** A key with `profit:read`, or a person whose role allows `profit.use`.
- **Answers:** 200 with a list of [JobCost](rest-shapes.md#jobcost).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `booking_id` | whole number |  | Only this booking’s. |

```http
GET /api/v1/job-costs?booking_id=25
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "booking_id": 25,
      "label": "Street permit",
      "cents": 8500,
      "created_at": "2026-12-10T17:00:00.000Z"
    }
  ],
  "next_after": null
}
```

### `GET /job-costs/{id}`

One cost written by hand. 404 `not_installed` while the Job profit plugin isn’t installed.

- **Needs:** A key with `profit:read`, or a person whose role allows `profit.use`.
- **Answers:** 200 with [JobCost](rest-shapes.md#jobcost).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The cost. |

```http
GET /api/v1/job-costs/1
```

200 OK

```json
{
  "id": 1,
  "booking_id": 25,
  "label": "Street permit",
  "cents": 8500,
  "created_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /gear-costs`

Say what a day of a model or a kind of kit costs. Name one of the two. Without `day_cents` its cost is taken away. Bookings made before keep the cost they were booked with, unless `every_booking` is true. 404 `not_installed` while the Job profit plugin isn’t installed.

- **Needs:** A key with `profit:manage`, or a person whose role allows `profit.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`SetGearCostBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `model_id` | whole number |  | A model. |
| `kit_model_id` | whole number |  | A kind of kit. |
| `day_cents` | whole number |  | What a day of one costs, in whole cents. |
| `every_booking` | yes or no |  | Old bookings take the new cost too. |

```http
POST /api/v1/gear-costs
{ "model_id": 3, "day_cents": 900 }
```

200 OK

```json
{ "message": "Saved." }
```

### `POST /gear-costs/fill`

Give gear without a cost a share of its day rate. 404 `not_installed` while the Job profit plugin isn’t installed.

- **Needs:** A key with `profit:manage`, or a person whose role allows `profit.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`FillGearCostsBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `percent` | whole number | yes | Percent of the day rate. 1 to 100. |

```http
POST /api/v1/gear-costs/fill
{ "percent": 10 }
```

200 OK

```json
{ "message": "Filled in for 4 things." }
```

### `POST /job-costs`

Write another cost on a booking. 404 `not_installed` while the Job profit plugin isn’t installed.

- **Needs:** A key with `profit:manage`, or a person whose role allows `profit.admin`.
- **Answers:** 201 with [JobCost](rest-shapes.md#jobcost).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`AddJobCostBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `booking_id` | whole number | yes | The booking. |
| `label` | text | yes | What it was for. At most 120 characters. |
| `cents` | whole number | yes | What it cost, before tax: more than 0. |

```http
POST /api/v1/job-costs
{ "booking_id": 25, "label": "Street permit", "cents": 8500 }
```

201 Created

```json
{
  "id": 1,
  "booking_id": 25,
  "label": "Street permit",
  "cents": 8500,
  "created_at": "2026-12-10T17:00:00.000Z"
}
```

### `DELETE /job-costs/{id}`

Take off a cost written by hand. 404 `not_installed` while the Job profit plugin isn’t installed.

- **Needs:** A key with `profit:manage`, or a person whose role allows `profit.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The cost. |

```http
DELETE /api/v1/job-costs/1
```

200 OK

```json
{ "message": "Taken off." }
```

### `POST /job-results/{id}/todays-costs`

Give a booking today’s gear costs. In place of the ones it was booked with. 404 `not_installed` while the Job profit plugin isn’t installed.

- **Needs:** A key with `profit:manage`, or a person whose role allows `profit.admin`.
- **Answers:** 200 with [JobResult](rest-shapes.md#jobresult).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The booking. |

```http
POST /api/v1/job-results/25/todays-costs
```

200 OK, with the [JobResult](rest-shapes.md#jobresult) as it is now, like [`GET /job-results/{id}`](#get-job-resultsid).

## Staff time on bookings

Added by the Time on bookings plugin: timers, minutes written down, and what an hour of each person costs.

### `GET /booking-time`

Staff time on bookings. 404 `not_installed` while the Time on bookings plugin isn’t installed.

- **Needs:** A key with `booking-time:read`, or a person whose role allows `booking-time.use`.
- **Answers:** 200 with a list of [BookingTime](rest-shapes.md#bookingtime).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `booking_id` | whole number |  | Only this booking’s. |
| `staff_id` | whole number |  | Only this person’s. |

```http
GET /api/v1/booking-time?booking_id=26
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "booking_id": 26,
      "staff_id": 1,
      "work": "prep",
      "how": "typed",
      "started_at": "2026-12-10T17:00:00.000Z",
      "ended_at": "2026-12-10T17:00:00.000Z",
      "seconds": 2100,
      "note": "",
      "forgotten": false
    }
  ],
  "next_after": null
}
```

### `GET /booking-time/{id}`

One stretch of staff time. 404 `not_installed` while the Time on bookings plugin isn’t installed.

- **Needs:** A key with `booking-time:read`, or a person whose role allows `booking-time.use`.
- **Answers:** 200 with [BookingTime](rest-shapes.md#bookingtime).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The time. |

```http
GET /api/v1/booking-time/1
```

200 OK

```json
{
  "id": 1,
  "booking_id": 26,
  "staff_id": 1,
  "work": "prep",
  "how": "typed",
  "started_at": "2026-12-10T17:00:00.000Z",
  "ended_at": "2026-12-10T17:00:00.000Z",
  "seconds": 2100,
  "note": "",
  "forgotten": false
}
```

### `GET /staff-costs`

What an hour of each person costs. Somebody who isn’t in the list has no cost written down. 404 `not_installed` while the Time on bookings plugin isn’t installed.

- **Needs:** A key with `booking-time-costs:read`, or a person whose role allows `booking-time.costs`.
- **Answers:** 200 with a list of [StaffCost](rest-shapes.md#staffcost).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |

```http
GET /api/v1/staff-costs
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "staff_id": 1,
      "per": "hour",
      "pay_cents": 2400,
      "year_hours": null,
      "extra_percent": 18,
      "hour_cents": 2832
    }
  ],
  "next_after": null
}
```

### `POST /booking-time/start`

Start somebody’s timer on a booking. One that runs already is stopped first. 404 `not_installed` while the Time on bookings plugin isn’t installed.

- **Needs:** A key with `booking-time:write`, or a person whose role allows `booking-time.use`.
- **Answers:** 201 with [BookingTime](rest-shapes.md#bookingtime).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`StartBookingTimerBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `booking_id` | whole number | yes | The booking. |
| `staff_id` | whole number |  | Whose time. Left out, the person who asks; a key has to say. |
| `work` | `prep`, `pull`, `checkin`, `putaway`, `other` |  | What was done. Left out when starting, it is guessed from where the booking stands. |

```http
POST /api/v1/booking-time/start
{ "booking_id": 26, "staff_id": 1, "work": "prep" }
```

201 Created

```json
{
  "id": 1,
  "booking_id": 26,
  "staff_id": 1,
  "work": "prep",
  "how": "timer",
  "started_at": "2026-12-10T17:00:00.000Z",
  "ended_at": null,
  "seconds": null,
  "note": "",
  "forgotten": false
}
```

### `POST /booking-time/stop`

Stop somebody’s timer. 404 `not_installed` while the Time on bookings plugin isn’t installed.

- **Needs:** A key with `booking-time:write`, or a person whose role allows `booking-time.use`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`StopBookingTimerBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `staff_id` | whole number |  | Whose time. Left out, the person who asks; a key has to say. |
| `note` | text |  | Anything worth saying. At most 200 characters. |

```http
POST /api/v1/booking-time/stop
{ "staff_id": 1 }
```

200 OK

```json
{ "message": "Stopped after a few seconds, so it isn’t counted." }
```

### `POST /booking-time`

Write down staff time on a booking. 404 `not_installed` while the Time on bookings plugin isn’t installed.

- **Needs:** A key with `booking-time:write`, or a person whose role allows `booking-time.use`.
- **Answers:** 201 with [BookingTime](rest-shapes.md#bookingtime).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`AddBookingTimeBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `booking_id` | whole number | yes | The booking. |
| `staff_id` | whole number |  | Whose time. Left out, the person who asks; a key has to say. |
| `minutes` | whole number | yes | How many minutes. 0 says that it took no time. 0 to 1440. |
| `work` | `prep`, `pull`, `checkin`, `putaway`, `other` |  | What was done. Left out when starting, it is guessed from where the booking stands. |
| `day` | day | yes | The day it was worked. |
| `note` | text |  | Anything worth saying. At most 200 characters. |
| `really_that_long` | yes or no |  | It really was that long: needed when it makes more than 12 hours in one day for one person. |

```http
POST /api/v1/booking-time
{ "booking_id": 26, "staff_id": 1, "minutes": 35, "work": "prep", "day": "2026-12-10" }
```

201 Created

```json
{
  "id": 1,
  "booking_id": 26,
  "staff_id": 1,
  "work": "prep",
  "how": "typed",
  "started_at": "2026-12-10T17:00:00.000Z",
  "ended_at": "2026-12-10T17:00:00.000Z",
  "seconds": 2100,
  "note": "",
  "forgotten": false
}
```

### `PATCH /booking-time/{id}`

Put right how long something took. An estimate from scans, or a timer nobody stopped, becomes time somebody wrote down. 404 `not_installed` while the Time on bookings plugin isn’t installed.

- **Needs:** A key with `booking-time:write`, or a person whose role allows `booking-time.use`.
- **Answers:** 200 with [BookingTime](rest-shapes.md#bookingtime).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The time. |

The body (`ChangeBookingTimeBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `minutes` | whole number | yes | How many minutes. 0 says that it took no time. 0 to 1440. |
| `work` | `prep`, `pull`, `checkin`, `putaway`, `other` |  | What was done. Left out when starting, it is guessed from where the booking stands. |
| `note` | text |  | Anything worth saying. At most 200 characters. |
| `really_that_long` | yes or no |  | It really was that long: needed when it makes more than 12 hours in one day for one person. |

```http
PATCH /api/v1/booking-time/1
{ "minutes": 40, "note": "Two lenses swapped" }
```

200 OK

```json
{
  "id": 1,
  "booking_id": 26,
  "staff_id": 1,
  "work": "prep",
  "how": "typed",
  "started_at": "2026-12-10T17:00:00.000Z",
  "ended_at": "2026-12-10T17:00:00.000Z",
  "seconds": 2400,
  "note": "Two lenses swapped",
  "forgotten": false
}
```

### `DELETE /booking-time/{id}`

Take staff time off a booking. 404 `not_installed` while the Time on bookings plugin isn’t installed.

- **Needs:** A key with `booking-time:write`, or a person whose role allows `booking-time.use`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The time. |

```http
DELETE /api/v1/booking-time/1
```

200 OK

```json
{ "message": "Taken off." }
```

### `POST /staff-costs`

Say what somebody costs. Without `pay_cents` their cost is taken away. Time from before keeps the cost it had, unless `past_too` is true. 404 `not_installed` while the Time on bookings plugin isn’t installed.

- **Needs:** A key with `booking-time-costs:write`, or a person whose role allows `booking-time.costs`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`SetStaffCostBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `staff_id` | whole number | yes | Who. |
| `per` | `hour`, `year` |  | What the pay is for. An hour when left out. |
| `pay_cents` | whole number |  | The pay, in whole cents. |
| `year_hours` | whole number |  | Hours they work in a year, for pay by the year. 1 to 8784. |
| `extra_percent` | whole number |  | What comes on top of the pay. 0 to 300. |
| `past_too` | yes or no |  | Their time from before takes it too. |

```http
POST /api/v1/staff-costs
{ "staff_id": 1, "pay_cents": 2400, "extra_percent": 18 }
```

200 OK

```json
{ "message": "Saved for Sam Rivera: $28.32 an hour." }
```

## Suppliers, subrentals and orders

Added by the Suppliers and subrentals plugin: gear rented from others, and what you buy.

### `GET /suppliers`

List suppliers. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:read`, or a person whose role allows `supply.use`.
- **Answers:** 200 with a list of [Supplier](rest-shapes.md#supplier).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |

```http
GET /api/v1/suppliers
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "name": "Eastside Lighting",
      "contact": "Milo",
      "email": "desk@eastside.example",
      "phone": "",
      "pay_days": 14,
      "terms": "",
      "company_id": null,
      "active": true,
      "updated_at": "2026-12-10T17:00:00.000Z"
    }
  ],
  "next_after": null
}
```

### `GET /suppliers/{id}`

One supplier. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:read`, or a person whose role allows `supply.use`.
- **Answers:** 200 with [Supplier](rest-shapes.md#supplier).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The supplier. |

```http
GET /api/v1/suppliers/1
```

200 OK

```json
{
  "id": 1,
  "name": "Eastside Lighting",
  "contact": "Milo",
  "email": "desk@eastside.example",
  "phone": "",
  "pay_days": 14,
  "terms": "",
  "company_id": null,
  "active": true,
  "updated_at": "2026-12-10T17:00:00.000Z"
}
```

### `GET /subrentals`

List gear rented from others. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:read`, or a person whose role allows `supply.use`.
- **Answers:** 200 with a list of [Subrental](rest-shapes.md#subrental).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `status` | `planned`, `received`, `returned`, `cancelled` |  | Only these. |
| `booking_id` | whole number |  | Only for this booking. |

```http
GET /api/v1/subrentals?status=planned
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "supplier_id": 1,
      "model_id": 3,
      "option_id": null,
      "qty": 2,
      "start_at": "2026-12-27T09:00:00.000Z",
      "end_at": "2026-12-29T11:00:00.000Z",
      "cost_cents": 12000,
      "booking_id": null,
      "status": "planned",
      "ref": "",
      "received_at": null,
      "returned_at": null
    }
  ],
  "next_after": null
}
```

### `GET /subrentals/{id}`

One subrental. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:read`, or a person whose role allows `supply.use`.
- **Answers:** 200 with [Subrental](rest-shapes.md#subrental).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The subrental. |

```http
GET /api/v1/subrentals/1
```

200 OK

```json
{
  "id": 1,
  "supplier_id": 1,
  "model_id": 3,
  "option_id": null,
  "qty": 2,
  "start_at": "2026-12-27T09:00:00.000Z",
  "end_at": "2026-12-29T11:00:00.000Z",
  "cost_cents": 12000,
  "booking_id": null,
  "status": "planned",
  "ref": "",
  "received_at": null,
  "returned_at": null
}
```

### `GET /purchase-orders`

List purchase orders. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:read`, or a person whose role allows `supply.use`.
- **Answers:** 200 with a list of [PurchaseOrder](rest-shapes.md#purchaseorder).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `status` | `draft`, `sent`, `received`, `paid`, `cancelled` |  | Only these. |
| `supplier_id` | whole number |  | Only to this supplier. |

```http
GET /api/v1/purchase-orders
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "number": "PO-2026-0001",
      "supplier_id": 1,
      "status": "draft",
      "note": "Leave at the back door.",
      "subrental_id": null,
      "created_at": "2026-12-10T17:00:00.000Z",
      "sent_at": null,
      "received_at": null,
      "paid_at": null,
      "approved_at": null,
      "lines": [
        {
          "id": 2,
          "description": "LED panel kit",
          "model_id": 3,
          "qty": 1,
          "came": 0,
          "unit_cents": 89900,
          "booking_id": null,
          "ours": false
        }
      ]
    }
  ],
  "next_after": null
}
```

### `GET /purchase-orders/{id}`

One purchase order, with its lines. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:read`, or a person whose role allows `supply.use`.
- **Answers:** 200 with [PurchaseOrder](rest-shapes.md#purchaseorder).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The order. |

```http
GET /api/v1/purchase-orders/1
```

200 OK

```json
{
  "id": 1,
  "number": "PO-2026-0001",
  "supplier_id": 1,
  "status": "draft",
  "note": "Leave at the back door.",
  "subrental_id": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "sent_at": null,
  "received_at": null,
  "paid_at": null,
  "approved_at": null,
  "lines": [
    {
      "id": 2,
      "description": "LED panel kit",
      "model_id": 3,
      "qty": 1,
      "came": 0,
      "unit_cents": 89900,
      "booking_id": null,
      "ours": false
    }
  ]
}
```

### `GET /purchase-orders/{id}/pdf`

A purchase order’s PDF. As the page prints it, in `base64`. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:read`, or a person whose role allows `supply.use`.
- **Answers:** 200 with [Paper](rest-shapes.md#paper).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The purchase order. |

```http
GET /api/v1/purchase-orders/1/pdf
```

200 OK

```json
{ "filename": "PO-2026-0001.pdf", "base64": "JVBERi0xLjcKJeLjz9MK…" }
```

### `POST /purchase-orders/{id}/approve`

Approve a purchase order. Its lines are locked until it is opened again. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:manage`, or a person whose role allows `supply.admin`.
- **Answers:** 200 with [PurchaseOrder](rest-shapes.md#purchaseorder).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The order. |

```http
POST /api/v1/purchase-orders/3/approve
```

200 OK, with the [PurchaseOrder](rest-shapes.md#purchaseorder) as it is now, like [`GET /purchase-orders/{id}`](#get-purchase-ordersid).

### `POST /purchase-orders/{id}/reopen`

Open an approved purchase order again. So that its lines can change. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:manage`, or a person whose role allows `supply.admin`.
- **Answers:** 200 with [PurchaseOrder](rest-shapes.md#purchaseorder).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The order. |

```http
POST /api/v1/purchase-orders/3/reopen
```

200 OK, with the [PurchaseOrder](rest-shapes.md#purchaseorder) as it is now, like [`GET /purchase-orders/{id}`](#get-purchase-ordersid).

### `POST /purchase-orders/{id}/receive-part`

Take part of a purchase order in. One line of it at a time. The order stays sent until everything came. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:write`, or a person whose role allows `supply.use`.
- **Answers:** 200 with [PurchaseOrder](rest-shapes.md#purchaseorder).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The order. |

The body (`ReceivePartOfPurchaseOrderBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `line_id` | whole number | yes | The line that came. |
| `qty` | whole number | yes | How many came. 1 to 10000. |

```http
POST /api/v1/purchase-orders/3/receive-part
{ "line_id": 3, "qty": 8 }
```

200 OK, with the [PurchaseOrder](rest-shapes.md#purchaseorder) as it is now, like [`GET /purchase-orders/{id}`](#get-purchase-ordersid).

### `POST /purchase-orders/{id}/close`

Say the rest of a purchase order isn’t coming. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:write`, or a person whose role allows `supply.use`.
- **Answers:** 200 with [PurchaseOrder](rest-shapes.md#purchaseorder).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The order. |

```http
POST /api/v1/purchase-orders/3/close
```

200 OK, with the [PurchaseOrder](rest-shapes.md#purchaseorder) as it is now, like [`GET /purchase-orders/{id}`](#get-purchase-ordersid).

### `POST /suppliers`

Add a supplier. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:write`, or a person whose role allows `supply.use`.
- **Answers:** 201 with [Supplier](rest-shapes.md#supplier).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`AddSupplierBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text | yes | At most 200 characters. |
| `contact` | text |  | Who to ask for. At most 120 characters. |
| `email` | text |  | At most 200 characters. |
| `phone` | text |  | At most 60 characters. |
| `pay_days` | whole number |  | Days they give to pay. 0 to 365. |
| `terms` | text |  | At most 2000 characters. |
| `company_id` | whole number |  | The CRM company they are. |

```http
POST /api/v1/suppliers
{ "name": "Eastside Lighting", "email": "desk@eastside.example", "pay_days": 14 }
```

201 Created

```json
{
  "id": 1,
  "name": "Eastside Lighting",
  "contact": "",
  "email": "desk@eastside.example",
  "phone": "",
  "pay_days": 14,
  "terms": "",
  "company_id": null,
  "active": true,
  "updated_at": "2026-12-10T17:00:00.000Z"
}
```

### `PATCH /suppliers/{id}`

Change a supplier. What you leave out stays as it is. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:write`, or a person whose role allows `supply.use`.
- **Answers:** 200 with [Supplier](rest-shapes.md#supplier).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The supplier. |

The body (`UpdateSupplierBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text |  | At most 200 characters. |
| `contact` | text |  | Who to ask for. At most 120 characters. |
| `email` | text |  | At most 200 characters. |
| `phone` | text |  | At most 60 characters. |
| `pay_days` | whole number |  | Days they give to pay. 0 to 365. |
| `terms` | text |  | At most 2000 characters. |
| `company_id` | whole number |  | The CRM company they are. |

```http
PATCH /api/v1/suppliers/1
{ "contact": "Milo" }
```

200 OK

```json
{
  "id": 1,
  "name": "Eastside Lighting",
  "contact": "Milo",
  "email": "desk@eastside.example",
  "phone": "",
  "pay_days": 14,
  "terms": "",
  "company_id": null,
  "active": true,
  "updated_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /subrentals`

Rent gear from a supplier. Planned: it counts as yours for its dates once it is received. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:write`, or a person whose role allows `supply.use`.
- **Answers:** 201 with [Subrental](rest-shapes.md#subrental).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`CreateSubrentalBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `supplier_id` | whole number | yes |  |
| `model_id` | whole number | yes |  |
| `option_id` | whole number |  | One option of the model. |
| `qty` | whole number | yes | 1 to 200. |
| `start_at` | time | yes |  |
| `end_at` | time | yes |  |
| `cost_cents` | whole number | yes | What they charge for all of it. |
| `ref` | text |  | Their number for it. At most 80 characters. |
| `booking_id` | whole number |  | The booking it is for. |
| `put_on_booking` | yes or no |  | Put it on that booking too. |

```http
POST /api/v1/subrentals
{
  "supplier_id": 1,
  "model_id": 3,
  "qty": 2,
  "start_at": "2026-12-27T09:00:00.000Z",
  "end_at": "2026-12-29T11:00:00.000Z",
  "cost_cents": 12000
}
```

201 Created

```json
{
  "id": 1,
  "supplier_id": 1,
  "model_id": 3,
  "option_id": null,
  "qty": 2,
  "start_at": "2026-12-27T09:00:00.000Z",
  "end_at": "2026-12-29T11:00:00.000Z",
  "cost_cents": 12000,
  "booking_id": null,
  "status": "planned",
  "ref": "",
  "received_at": null,
  "returned_at": null
}
```

**One that isn’t needed after all**

```http
POST /api/v1/subrentals
{
  "supplier_id": 1,
  "model_id": 3,
  "qty": 1,
  "start_at": "2026-12-31T13:00:00.000Z",
  "end_at": "2026-12-31T23:00:00.000Z",
  "cost_cents": 6000
}
```

201 Created

```json
{
  "id": 2,
  "supplier_id": 1,
  "model_id": 3,
  "option_id": null,
  "qty": 1,
  "start_at": "2026-12-31T13:00:00.000Z",
  "end_at": "2026-12-31T23:00:00.000Z",
  "cost_cents": 6000,
  "booking_id": null,
  "status": "planned",
  "ref": "",
  "received_at": null,
  "returned_at": null
}
```

### `POST /subrentals/{id}/receive`

Take a subrental in. Its gear is in the catalog until it goes back. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:write`, or a person whose role allows `supply.use`.
- **Answers:** 200 with [Subrental](rest-shapes.md#subrental).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The subrental. |

The body (`ReceiveSubrentalBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `serials` | text |  | One serial number a line. At most 20000 characters. |

```http
POST /api/v1/subrentals/1/receive
{ "serials": "ES-1\nES-2" }
```

200 OK

```json
{
  "id": 1,
  "supplier_id": 1,
  "model_id": 3,
  "option_id": null,
  "qty": 2,
  "start_at": "2026-12-27T09:00:00.000Z",
  "end_at": "2026-12-29T11:00:00.000Z",
  "cost_cents": 12000,
  "booking_id": null,
  "status": "received",
  "ref": "",
  "received_at": "2026-12-10T17:00:00.000Z",
  "returned_at": null
}
```

### `POST /subrentals/{id}/return`

Send a subrental back. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:write`, or a person whose role allows `supply.use`.
- **Answers:** 200 with [Subrental](rest-shapes.md#subrental).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The subrental. |

```http
POST /api/v1/subrentals/1/return
```

200 OK

```json
{
  "id": 1,
  "supplier_id": 1,
  "model_id": 3,
  "option_id": null,
  "qty": 2,
  "start_at": "2026-12-27T09:00:00.000Z",
  "end_at": "2026-12-29T11:00:00.000Z",
  "cost_cents": 12000,
  "booking_id": null,
  "status": "returned",
  "ref": "",
  "received_at": "2026-12-10T17:00:00.000Z",
  "returned_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /subrentals/{id}/cancel`

Cancel a subrental. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:write`, or a person whose role allows `supply.use`.
- **Answers:** 200 with [Subrental](rest-shapes.md#subrental).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The subrental. |

```http
POST /api/v1/subrentals/2/cancel
```

200 OK

```json
{
  "id": 2,
  "supplier_id": 1,
  "model_id": 3,
  "option_id": null,
  "qty": 1,
  "start_at": "2026-12-31T13:00:00.000Z",
  "end_at": "2026-12-31T23:00:00.000Z",
  "cost_cents": 6000,
  "booking_id": null,
  "status": "cancelled",
  "ref": "",
  "received_at": null,
  "returned_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /purchase-orders`

Start a purchase order. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:write`, or a person whose role allows `supply.use`.
- **Answers:** 201 with [PurchaseOrder](rest-shapes.md#purchaseorder).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`CreatePurchaseOrderBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `supplier_id` | whole number | yes |  |
| `note` | text |  | At most 500 characters. |

```http
POST /api/v1/purchase-orders
{ "supplier_id": 1, "note": "Leave at the back door." }
```

201 Created

```json
{
  "id": 1,
  "number": "PO-2026-0001",
  "supplier_id": 1,
  "status": "draft",
  "note": "Leave at the back door.",
  "subrental_id": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "sent_at": null,
  "received_at": null,
  "paid_at": null,
  "approved_at": null,
  "lines": []
}
```

**One to cancel**

```http
POST /api/v1/purchase-orders
{ "supplier_id": 1 }
```

201 Created

```json
{
  "id": 2,
  "number": "PO-2026-0002",
  "supplier_id": 1,
  "status": "draft",
  "note": "",
  "subrental_id": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "sent_at": null,
  "received_at": null,
  "paid_at": null,
  "approved_at": null,
  "lines": []
}
```

### `POST /purchase-orders/{id}/lines`

Add a line to a purchase order. A model from the catalog, or what it is in words. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:write`, or a person whose role allows `supply.use`.
- **Answers:** 200 with [PurchaseOrder](rest-shapes.md#purchaseorder).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The order. |

The body (`AddPurchaseOrderLineBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `model_id` | whole number |  |  |
| `option_id` | whole number |  | One option of the model. |
| `description` | text |  | At most 200 characters. |
| `qty` | whole number | yes | 1 to 10000. |
| `unit_cents` | whole number | yes | What one costs. |
| `booking_id` | whole number |  | The booking it is bought for: its cost counts there. |
| `ours` | yes or no |  | It stays yours after that, so it isn’t the booking’s cost. Left out: gear from the catalog stays yours, anything else doesn’t. |

```http
POST /api/v1/purchase-orders/1/lines
{ "description": "Gaffer tape, black", "qty": 12, "unit_cents": 1450 }
```

200 OK, with the [PurchaseOrder](rest-shapes.md#purchaseorder) as it is now, like [`GET /purchase-orders/{id}`](#get-purchase-ordersid).

**Gear from the catalog**

```http
POST /api/v1/purchase-orders/1/lines
{ "model_id": 3, "qty": 1, "unit_cents": 89900 }
```

200 OK, with the [PurchaseOrder](rest-shapes.md#purchaseorder) as it is now, like [`GET /purchase-orders/{id}`](#get-purchase-ordersid).

### `POST /purchase-orders/{id}/lines/booking`

Say which booking a line of a purchase order is for. Its cost then counts on that booking, unless it stays yours. At any time, also once it is sent. Without `booking_id` it is for none. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:write`, or a person whose role allows `supply.use`.
- **Answers:** 200 with [PurchaseOrder](rest-shapes.md#purchaseorder).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The order. |

The body (`SetPurchaseOrderLineBookingBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `line_id` | whole number | yes |  |
| `booking_id` | whole number |  | The booking it is bought for: its cost counts there. |
| `ours` | yes or no |  | It stays yours after that, so it isn’t the booking’s cost. Left out: gear from the catalog stays yours, anything else doesn’t. |

```http
POST /api/v1/purchase-orders/4/lines/booking
{ "line_id": 4, "booking_id": 25 }
```

200 OK, with the [PurchaseOrder](rest-shapes.md#purchaseorder) as it is now, like [`GET /purchase-orders/{id}`](#get-purchase-ordersid).

### `POST /purchase-orders/{id}/lines/remove`

Take a line off a purchase order. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:write`, or a person whose role allows `supply.use`.
- **Answers:** 200 with [PurchaseOrder](rest-shapes.md#purchaseorder).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The order. |

The body (`RemovePurchaseOrderLineBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `line_id` | whole number | yes |  |

```http
POST /api/v1/purchase-orders/1/lines/remove
{ "line_id": 1 }
```

200 OK, with the [PurchaseOrder](rest-shapes.md#purchaseorder) as it is now, like [`GET /purchase-orders/{id}`](#get-purchase-ordersid).

### `POST /purchase-orders/{id}/send`

Mark a purchase order sent. No email goes: send its PDF yourself. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:write`, or a person whose role allows `supply.use`.
- **Answers:** 200 with [PurchaseOrder](rest-shapes.md#purchaseorder).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The order. |

```http
POST /api/v1/purchase-orders/1/send
```

200 OK, with the [PurchaseOrder](rest-shapes.md#purchaseorder) as it is now, like [`GET /purchase-orders/{id}`](#get-purchase-ordersid).

### `POST /purchase-orders/{id}/receive`

Take a purchase order in. Gear from the catalog on it is added to your stock. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:write`, or a person whose role allows `supply.use`.
- **Answers:** 200 with [PurchaseOrder](rest-shapes.md#purchaseorder).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The order. |

```http
POST /api/v1/purchase-orders/1/receive
```

200 OK, with the [PurchaseOrder](rest-shapes.md#purchaseorder) as it is now, like [`GET /purchase-orders/{id}`](#get-purchase-ordersid).

### `POST /purchase-orders/{id}/paid`

Mark a purchase order paid. It writes that down, no money moves. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:manage`, or a person whose role allows `supply.admin`.
- **Answers:** 200 with [PurchaseOrder](rest-shapes.md#purchaseorder).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The order. |

```http
POST /api/v1/purchase-orders/1/paid
```

200 OK, with the [PurchaseOrder](rest-shapes.md#purchaseorder) as it is now, like [`GET /purchase-orders/{id}`](#get-purchase-ordersid).

### `POST /purchase-orders/{id}/cancel`

Cancel a purchase order. 404 `not_installed` while the Suppliers and subrentals plugin isn’t installed.

- **Needs:** A key with `supply:manage`, or a person whose role allows `supply.admin`.
- **Answers:** 200 with [PurchaseOrder](rest-shapes.md#purchaseorder).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The order. |

```http
POST /api/v1/purchase-orders/2/cancel
```

200 OK

```json
{
  "id": 2,
  "number": "PO-2026-0002",
  "supplier_id": 1,
  "status": "cancelled",
  "note": "",
  "subrental_id": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "sent_at": null,
  "received_at": null,
  "paid_at": null,
  "approved_at": null,
  "lines": []
}
```

## Crew

Added by the Crew on jobs plugin: who a booking needs, who was asked, who is on it, and what they cost.

### `GET /crew-places`

List places for crew on bookings. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew:read`, or a person whose role allows `crew.use`.
- **Answers:** 200 with a list of [CrewPlace](rest-shapes.md#crewplace).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `booking_id` | whole number |  | Only on this booking. |
| `person_id` | whole number |  | Only those this person is on. |
| `ends_after` | time |  | Only those that end after this moment, in UTC (`2027-03-01T00:00:00.000Z`). |

```http
GET /api/v1/crew-places?booking_id=17
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "booking_id": 17,
      "role": "Grip",
      "start": "2027-01-29T17:00:00.000Z",
      "end": "2027-01-30T03:00:00.000Z",
      "where": "Pier 4",
      "note": "Ask for Ada at the gate.",
      "person_id": null,
      "state": "open"
    },
    {
      "id": 2,
      "booking_id": 17,
      "role": "Grip",
      "start": "2027-01-29T17:00:00.000Z",
      "end": "2027-01-30T03:00:00.000Z",
      "where": "Pier 4",
      "note": "Ask for Ada at the gate.",
      "person_id": null,
      "state": "open"
    }
  ],
  "next_after": null
}
```

### `GET /crew-places/{id}`

One place. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew:read`, or a person whose role allows `crew.use`.
- **Answers:** 200 with [CrewPlace](rest-shapes.md#crewplace).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The place. |

```http
GET /api/v1/crew-places/2
```

200 OK

```json
{
  "id": 2,
  "booking_id": 17,
  "role": "Grip",
  "start": "2027-01-29T17:00:00.000Z",
  "end": "2027-01-30T03:00:00.000Z",
  "where": "Pier 4",
  "note": "Ask for Ada at the gate.",
  "person_id": null,
  "state": "open"
}
```

### `GET /crew`

List the crew. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew:read`, or a person whose role allows `crew.admin`.
- **Answers:** 200 with a list of [CrewMember](rest-shapes.md#crewmember).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |

```http
GET /api/v1/crew
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "staff_id": null,
      "kind": "freelancer",
      "name": "Lee Moss",
      "email": "lee@example.net",
      "phone": "555-0134",
      "does": "Grip, Driver",
      "notes": ""
    },
    {
      "id": 2,
      "staff_id": 1,
      "kind": "staff",
      "name": "Sam Rivera",
      "email": "sam@example.org",
      "phone": "",
      "does": "Gaffer",
      "notes": ""
    }
  ],
  "next_after": null
}
```

### `GET /crew/{id}`

One of the crew. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew:read`, or a person whose role allows `crew.admin`.
- **Answers:** 200 with [CrewMember](rest-shapes.md#crewmember).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The person. |

```http
GET /api/v1/crew/1
```

200 OK

```json
{
  "id": 1,
  "staff_id": null,
  "kind": "freelancer",
  "name": "Lee Moss",
  "email": "lee@example.net",
  "phone": "555-0134",
  "does": "Grip, Driver",
  "notes": ""
}
```

### `GET /crew-asks`

List who was asked and what they said. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew:read`, or a person whose role allows `crew.admin`.
- **Answers:** 200 with a list of [CrewAsk](rest-shapes.md#crewask).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `place_id` | whole number |  | Only for this place. |
| `person_id` | whole number |  | Only this person. |

```http
GET /api/v1/crew-asks?place_id=2
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "place_id": 2,
      "person_id": 1,
      "start": "2027-01-29T17:00:00.000Z",
      "end": "2027-01-30T03:00:00.000Z",
      "asked_at": "2026-12-10T17:00:00.000Z",
      "answer": "",
      "answered_at": null,
      "words": ""
    }
  ],
  "next_after": null
}
```

### `GET /crew-away`

List days people are away. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew:read`, or a person whose role allows `crew.admin`.
- **Answers:** 200 with a list of [CrewAway](rest-shapes.md#crewaway).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `person_id` | whole number |  | Only this person. |

```http
GET /api/v1/crew-away?person_id=1
```

200 OK

```json
{
  "data": [{ "id": 1, "person_id": 1, "from": "2027-04-14", "to": "2027-04-15", "note": "On a tour" }],
  "next_after": null
}
```

```http
GET /api/v1/crew-away
```

200 OK

```json
{
  "data": [{ "id": 1, "person_id": 1, "from": "2027-04-14", "to": "2027-04-15", "note": "On a tour" }],
  "next_after": null
}
```

### `GET /crew-costs`

List what places cost and bring in. The id is the place’s. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew-costs:read`, or a person whose role allows `crew.costs`.
- **Answers:** 200 with a list of [CrewCost](rest-shapes.md#crewcost).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `booking_id` | whole number |  | Only on this booking. |

```http
GET /api/v1/crew-costs?booking_id=17
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "booking_id": 17,
      "cost_cents": null,
      "per": "day",
      "hours_hundredths": null,
      "bill_cents": null,
      "bill_per": "day",
      "paid_cents": null
    },
    {
      "id": 2,
      "booking_id": 17,
      "cost_cents": null,
      "per": "day",
      "hours_hundredths": null,
      "bill_cents": 60000,
      "bill_per": "day",
      "paid_cents": null
    }
  ],
  "next_after": null
}
```

### `GET /crew-costs/{id}`

What one place costs. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew-costs:read`, or a person whose role allows `crew.costs`.
- **Answers:** 200 with [CrewCost](rest-shapes.md#crewcost).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The place. |

```http
GET /api/v1/crew-costs/2
```

200 OK

```json
{
  "id": 2,
  "booking_id": 17,
  "cost_cents": null,
  "per": "day",
  "hours_hundredths": null,
  "bill_cents": 60000,
  "bill_per": "day",
  "paid_cents": null
}
```

### `GET /crew-pay`

List what people usually get. The id is the person’s. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew-costs:read`, or a person whose role allows `crew.costs`.
- **Answers:** 200 with a list of [CrewPay](rest-shapes.md#crewpay).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |

```http
GET /api/v1/crew-pay
```

200 OK

```json
{
  "data": [{ "id": 1, "cents": 42000, "per": "day" }, { "id": 2, "cents": null, "per": "day" }],
  "next_after": null
}
```

### `POST /crew`

Add a freelancer or a company. Somebody on staff: `POST /crew/staff`. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew:manage`, or a person whose role allows `crew.admin`.
- **Answers:** 201 with [CrewMember](rest-shapes.md#crewmember).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`AddCrewMemberBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `kind` | `freelancer`, `company` |  |  |
| `name` | text | yes | At most 120 characters. |
| `email` | text |  | At most 200 characters. |
| `phone` | text |  | At most 40 characters. |
| `does` | text |  | What they do, with commas between. At most 200 characters. |
| `notes` | text |  | Only planners read them. At most 1000 characters. |

```http
POST /api/v1/crew
{
  "name": "Lee Moss",
  "kind": "freelancer",
  "email": "lee@example.net",
  "phone": "555-0134",
  "does": "Grip, Driver"
}
```

201 Created

```json
{
  "id": 1,
  "staff_id": null,
  "kind": "freelancer",
  "name": "Lee Moss",
  "email": "lee@example.net",
  "phone": "555-0134",
  "does": "Grip, Driver",
  "notes": ""
}
```

### `POST /crew/staff`

Put somebody on staff on the crew list. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew:manage`, or a person whose role allows `crew.admin`.
- **Answers:** 201 with [CrewMember](rest-shapes.md#crewmember).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`AddCrewStaffBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `staff_id` | whole number | yes |  |
| `does` | text |  | What they do, with commas between. At most 200 characters. |

```http
POST /api/v1/crew/staff
{ "staff_id": 1, "does": "Gaffer" }
```

201 Created

```json
{
  "id": 2,
  "staff_id": 1,
  "kind": "staff",
  "name": "Sam Rivera",
  "email": "sam@example.org",
  "phone": "",
  "does": "Gaffer",
  "notes": ""
}
```

### `PATCH /crew/{id}`

Change somebody on the crew. What you leave out stays as it is. The name and email of somebody on staff are their account’s. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew:manage`, or a person whose role allows `crew.admin`.
- **Answers:** 200 with [CrewMember](rest-shapes.md#crewmember).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The person. |

The body (`UpdateCrewMemberBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `kind` | `freelancer`, `company` |  |  |
| `name` | text |  | At most 120 characters. |
| `email` | text |  | At most 200 characters. |
| `phone` | text |  | At most 40 characters. |
| `does` | text |  | What they do, with commas between. At most 200 characters. |
| `notes` | text |  | Only planners read them. At most 1000 characters. |

```http
PATCH /api/v1/crew/1
{ "notes": "Has a van." }
```

200 OK

```json
{
  "id": 1,
  "staff_id": null,
  "kind": "freelancer",
  "name": "Lee Moss",
  "email": "lee@example.net",
  "phone": "555-0134",
  "does": "Grip, Driver",
  "notes": "Has a van."
}
```

### `DELETE /crew/{id}`

Take somebody off the crew list. Refused while they are on a job to come. Their email, phone, pay and notes go for good. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew:manage`, or a person whose role allows `crew.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The person. |

```http
DELETE /api/v1/crew/1
```

200 OK

```json
{ "message": "Lee Moss is off the crew list. Bookings they worked on keep their name." }
```

### `POST /crew/{id}/away`

Write days somebody is away. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew:manage`, or a person whose role allows `crew.admin`.
- **Answers:** 200 with [CrewMember](rest-shapes.md#crewmember).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The person. |

The body (`AddCrewAwayBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `from` | day | yes |  |
| `to` | day |  | The last day; one day when left out. |
| `note` | text |  | At most 120 characters. |

```http
POST /api/v1/crew/1/away
{ "from": "2027-04-14", "to": "2027-04-15", "note": "On a tour" }
```

200 OK

```json
{
  "id": 1,
  "staff_id": null,
  "kind": "freelancer",
  "name": "Lee Moss",
  "email": "lee@example.net",
  "phone": "555-0134",
  "does": "Grip, Driver",
  "notes": "Has a van."
}
```

### `DELETE /crew-away/{id}`

Take days away off again. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew:manage`, or a person whose role allows `crew.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The days away. |

```http
DELETE /api/v1/crew-away/1
```

200 OK

```json
{ "message": "Taken off." }
```

### `POST /crew-places`

Add places for crew to a booking. With `count`, as many alike; the answer is the last one. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew:manage`, or a person whose role allows `crew.admin`.
- **Answers:** 201 with [CrewPlace](rest-shapes.md#crewplace).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`AddCrewPlacesBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `booking_id` | whole number | yes |  |
| `count` | whole number |  | 1 to 20. |
| `role` | text | yes | What they do: “Grip”. At most 60 characters. |
| `start` | time | yes |  |
| `end` | time | yes |  |
| `where` | text |  | At most 200 characters. |
| `note` | text |  | They read it. At most 1000 characters. |

```http
POST /api/v1/crew-places
{
  "booking_id": 17,
  "count": 2,
  "role": "Grip",
  "start": "2027-01-29T17:00:00.000Z",
  "end": "2027-01-30T03:00:00.000Z",
  "where": "Pier 4",
  "note": "Ask for Ada at the gate."
}
```

201 Created

```json
{
  "id": 2,
  "booking_id": 17,
  "role": "Grip",
  "start": "2027-01-29T17:00:00.000Z",
  "end": "2027-01-30T03:00:00.000Z",
  "where": "Pier 4",
  "note": "Ask for Ada at the gate.",
  "person_id": null,
  "state": "open"
}
```

### `PATCH /crew-places/{id}`

Change a place. What you leave out stays as it is. Whoever is on it stays, and their yes was to the times before. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew:manage`, or a person whose role allows `crew.admin`.
- **Answers:** 200 with [CrewPlace](rest-shapes.md#crewplace).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The place. |

The body (`UpdateCrewPlaceBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `role` | text |  | What they do: “Grip”. At most 60 characters. |
| `start` | time |  |  |
| `end` | time |  |  |
| `where` | text |  | At most 200 characters. |
| `note` | text |  | They read it. At most 1000 characters. |

```http
PATCH /api/v1/crew-places/2
{ "note": "Ask for Ada at the gate. Park behind the hall." }
```

200 OK

```json
{
  "id": 2,
  "booking_id": 17,
  "role": "Grip",
  "start": "2027-01-29T17:00:00.000Z",
  "end": "2027-01-30T03:00:00.000Z",
  "where": "Pier 4",
  "note": "Ask for Ada at the gate. Park behind the hall.",
  "person_id": null,
  "state": "open"
}
```

### `DELETE /crew-places/{id}`

Take a place off a booking. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew:manage`, or a person whose role allows `crew.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The place. |

```http
DELETE /api/v1/crew-places/2
```

200 OK

```json
{ "message": "The place for Grip is taken off." }
```

### `POST /crew-places/{id}/ask`

Ask somebody for a place. The first yes has it, so several may be asked, one call each. The email goes when “Crew: can you do this job?” is on. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew:manage`, or a person whose role allows `crew.admin`.
- **Answers:** 201 with [CrewAsk](rest-shapes.md#crewask).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The place. |

The body (`AskCrewBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `person_id` | whole number | yes |  |

```http
POST /api/v1/crew-places/2/ask
{ "person_id": 1 }
```

201 Created

```json
{
  "id": 1,
  "place_id": 2,
  "person_id": 1,
  "start": "2027-01-29T17:00:00.000Z",
  "end": "2027-01-30T03:00:00.000Z",
  "asked_at": "2026-12-10T17:00:00.000Z",
  "answer": "",
  "answered_at": null,
  "words": ""
}
```

**Somebody on staff**

```http
POST /api/v1/crew-places/2/ask
{ "person_id": 2 }
```

201 Created

```json
{
  "id": 2,
  "place_id": 2,
  "person_id": 2,
  "start": "2027-01-30T17:00:00.000Z",
  "end": "2027-01-31T03:00:00.000Z",
  "asked_at": "2026-12-10T17:00:00.000Z",
  "answer": "",
  "answered_at": null,
  "words": ""
}
```

**Asked again**

```http
POST /api/v1/crew-places/2/ask
{ "person_id": 2 }
```

201 Created

```json
{
  "id": 3,
  "place_id": 2,
  "person_id": 2,
  "start": "2027-01-30T17:00:00.000Z",
  "end": "2027-01-31T03:00:00.000Z",
  "asked_at": "2026-12-10T17:00:00.000Z",
  "answer": "",
  "answered_at": null,
  "words": ""
}
```

### `POST /crew-asks/{id}/stop`

Take a question back. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew:manage`, or a person whose role allows `crew.admin`.
- **Answers:** 200 with [CrewPlace](rest-shapes.md#crewplace).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The question. |

```http
POST /api/v1/crew-asks/1/stop
```

200 OK

```json
{
  "id": 2,
  "booking_id": 17,
  "role": "Grip",
  "start": "2027-01-29T17:00:00.000Z",
  "end": "2027-01-30T03:00:00.000Z",
  "where": "Pier 4",
  "note": "Ask for Ada at the gate. Park behind the hall.",
  "person_id": null,
  "state": "open"
}
```

### `POST /crew-places/{id}/person`

Put somebody on a place. Refused when they are on another booking then, and on a day they are away unless `anyway`. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew:manage`, or a person whose role allows `crew.admin`.
- **Answers:** 200 with [CrewPlace](rest-shapes.md#crewplace).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The place. |

The body (`PutCrewOnBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `person_id` | whole number | yes |  |
| `anyway` | yes or no |  | They come although they are away. |

```http
POST /api/v1/crew-places/2/person
{ "person_id": 1 }
```

200 OK

```json
{
  "id": 2,
  "booking_id": 17,
  "role": "Grip",
  "start": "2027-01-29T17:00:00.000Z",
  "end": "2027-01-30T03:00:00.000Z",
  "where": "Pier 4",
  "note": "Ask for Ada at the gate. Park behind the hall.",
  "person_id": 1,
  "state": "on"
}
```

### `DELETE /crew-places/{id}/person`

Take somebody off a place. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew:manage`, or a person whose role allows `crew.admin`.
- **Answers:** 200 with [CrewPlace](rest-shapes.md#crewplace).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The place. |

```http
DELETE /api/v1/crew-places/2/person
```

200 OK

```json
{
  "id": 2,
  "booking_id": 17,
  "role": "Grip",
  "start": "2027-01-29T17:00:00.000Z",
  "end": "2027-01-30T03:00:00.000Z",
  "where": "Pier 4",
  "note": "Ask for Ada at the gate. Park behind the hall.",
  "person_id": null,
  "state": "open"
}
```

### `POST /crew-asks/{id}/yes`

Say yes to a job. Only whoever was asked can. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew:write`, or a person whose role allows `crew.use`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The question. |

The body (`AcceptCrewAskBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `words` | text |  | At most 300 characters. |

```http
POST /api/v1/crew-asks/2/yes
{ "words": "I can bring the van." }
```

200 OK

```json
{ "message": "You are on it. Thank you!" }
```

### `POST /crew-asks/{id}/no`

Say no to a job. Only whoever was asked can. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew:write`, or a person whose role allows `crew.use`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The question. |

The body (`DeclineCrewAskBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `words` | text |  | At most 300 characters. |

```http
POST /api/v1/crew-asks/3/no
```

200 OK

```json
{ "message": "Thank you for saying so. They ask somebody else." }
```

### `POST /crew-places/{id}/leave`

Say one can’t come after all. Only whoever is on it can, before it begins. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew:write`, or a person whose role allows `crew.use`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The place. |

The body (`LeaveCrewPlaceBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `words` | text |  | At most 300 characters. |

```http
POST /api/v1/crew-places/2/leave
{ "words": "I am ill." }
```

200 OK

```json
{ "message": "You are off it, and they know. Thank you for saying so." }
```

### `PATCH /crew-costs/{id}`

Set what a place costs and brings in. What you leave out stays as it is. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew-costs:write`, or a person whose role allows `crew.costs`.
- **Answers:** 200 with [CrewCost](rest-shapes.md#crewcost).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The place. |

The body (`SetCrewCostBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `cost_cents` | whole number |  |  |
| `per` | `day`, `hour`, `job` |  |  |
| `hours` | text |  | Hours in all: “9.5”. At most 10 characters. |
| `bill_cents` | whole number |  |  |
| `bill_per` | `day`, `hour`, `job` |  |  |
| `paid_cents` | whole number |  | What it came to in the end. |

```http
PATCH /api/v1/crew-costs/2
{ "bill_cents": 60000, "bill_per": "day" }
```

200 OK

```json
{
  "id": 2,
  "booking_id": 17,
  "cost_cents": null,
  "per": "day",
  "hours_hundredths": null,
  "bill_cents": 60000,
  "bill_per": "day",
  "paid_cents": null
}
```

### `PATCH /crew-pay/{id}`

Set what somebody usually gets. What was agreed on a booking stays. 404 `not_installed` while the Crew on jobs plugin isn’t installed.

- **Needs:** A key with `crew-costs:write`, or a person whose role allows `crew.costs`.
- **Answers:** 200 with [CrewPay](rest-shapes.md#crewpay).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The person. |

The body (`SetCrewPayBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `cents` | whole number |  |  |
| `per` | `day`, `hour`, `job` |  |  |

```http
PATCH /api/v1/crew-pay/1
{ "cents": 42000, "per": "day" }
```

200 OK

```json
{ "id": 1, "cents": 42000, "per": "day" }
```

## Vehicles

Added by the Vehicles plugin: vans and trucks, their papers, trips and days off the road.

### `GET /vehicles`

List vehicles. 404 `not_installed` while the Vehicles plugin isn’t installed.

- **Needs:** A key with `vehicles:read`, or a person whose role allows `vehicles.use`.
- **Answers:** 200 with a list of [Vehicle](rest-shapes.md#vehicle).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |

```http
GET /api/v1/vehicles
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "kit_id": 4,
      "name": "Sprinter",
      "code": "9WRK6A",
      "status": "in_service",
      "kit_model_id": 3,
      "plate": "ABC 123",
      "seats": 3,
      "payload": 3200,
      "inside": "",
      "distance": 41200,
      "service_every": 5000,
      "service_at": null,
      "rate_cents": 7250,
      "trip_cents": 0,
      "notes": "The keys hang by the door.",
      "out_on": null
    },
    {
      "id": 2,
      "kit_id": 1,
      "name": "Interview light case",
      "code": "BB1001",
      "status": "in_service",
      "kit_model_id": 1,
      "plate": "",
      "seats": null,
      "payload": null,
      "inside": "",
      "distance": null,
      "service_every": null,
      "service_at": null,
      "rate_cents": 0,
      "trip_cents": 0,
      "notes": "",
      "out_on": null
    }
  ],
  "next_after": null
}
```

### `GET /vehicles/{id}`

One vehicle. 404 `not_installed` while the Vehicles plugin isn’t installed.

- **Needs:** A key with `vehicles:read`, or a person whose role allows `vehicles.use`.
- **Answers:** 200 with [Vehicle](rest-shapes.md#vehicle).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The vehicle. |

```http
GET /api/v1/vehicles/1
```

200 OK

```json
{
  "id": 1,
  "kit_id": 4,
  "name": "Sprinter",
  "code": "9WRK6A",
  "status": "in_service",
  "kit_model_id": 3,
  "plate": "ABC 123",
  "seats": 3,
  "payload": 3200,
  "inside": "",
  "distance": 41200,
  "service_every": 5000,
  "service_at": null,
  "rate_cents": 7250,
  "trip_cents": 0,
  "notes": "The keys hang by the door.",
  "out_on": null
}
```

### `GET /vehicle-trips`

List trips. 404 `not_installed` while the Vehicles plugin isn’t installed.

- **Needs:** A key with `vehicles:read`, or a person whose role allows `vehicles.use`.
- **Answers:** 200 with a list of [VehicleTrip](rest-shapes.md#vehicletrip).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `vehicle_id` | whole number |  | Only of this vehicle. |
| `booking_id` | whole number |  | Only for this booking. |

```http
GET /api/v1/vehicle-trips?booking_id=16
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "vehicle_id": 1,
      "booking_id": 16,
      "driver_id": 1,
      "driver": "",
      "out_at": null,
      "back_at": null,
      "distance_out": 41200,
      "distance_back": null,
      "fuel_out": "",
      "fuel_back": "",
      "note": "",
      "cost_cents": null
    }
  ],
  "next_after": null
}
```

### `GET /vehicle-trips/{id}`

One trip. 404 `not_installed` while the Vehicles plugin isn’t installed.

- **Needs:** A key with `vehicles:read`, or a person whose role allows `vehicles.use`.
- **Answers:** 200 with [VehicleTrip](rest-shapes.md#vehicletrip).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The trip. |

```http
GET /api/v1/vehicle-trips/1
```

200 OK

```json
{
  "id": 1,
  "vehicle_id": 1,
  "booking_id": 16,
  "driver_id": 1,
  "driver": "",
  "out_at": null,
  "back_at": null,
  "distance_out": 41200,
  "distance_back": null,
  "fuel_out": "",
  "fuel_back": "",
  "note": "",
  "cost_cents": null
}
```

### `GET /vehicle-papers`

List papers and the day each runs out. 404 `not_installed` while the Vehicles plugin isn’t installed.

- **Needs:** A key with `vehicles:read`, or a person whose role allows `vehicles.use`.
- **Answers:** 200 with a list of [VehiclePaper](rest-shapes.md#vehiclepaper).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `vehicle_id` | whole number |  | Only of this vehicle. |
| `before` | day |  | Only those that run out before this day. |

```http
GET /api/v1/vehicle-papers?vehicle_id=1
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "vehicle_id": 1,
      "kind": "insurance",
      "name": "",
      "good_through": "2027-03-04",
      "warn_days": 30
    }
  ],
  "next_after": null
}
```

```http
GET /api/v1/vehicle-papers
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "vehicle_id": 1,
      "kind": "insurance",
      "name": "",
      "good_through": "2027-03-04",
      "warn_days": 30
    }
  ],
  "next_after": null
}
```

### `GET /vehicle-costs`

List services, fuel and other costs. 404 `not_installed` while the Vehicles plugin isn’t installed.

- **Needs:** A key with `vehicles:read`, or a person whose role allows `vehicles.use`.
- **Answers:** 200 with a list of [VehicleCost](rest-shapes.md#vehiclecost).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `vehicle_id` | whole number |  | Only of this vehicle. |

```http
GET /api/v1/vehicle-costs?vehicle_id=1
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "vehicle_id": 1,
      "kind": "service",
      "day": "2026-12-10",
      "distance": 41200,
      "cost_cents": 38000,
      "note": "Oil and brakes.",
      "staff_id": null
    }
  ],
  "next_after": null
}
```

```http
GET /api/v1/vehicle-costs
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "vehicle_id": 1,
      "kind": "service",
      "day": "2026-12-10",
      "distance": 41200,
      "cost_cents": 38000,
      "note": "Oil and brakes.",
      "staff_id": null
    }
  ],
  "next_after": null
}
```

### `GET /vehicle-blocks`

List times vehicles are kept off the road. 404 `not_installed` while the Vehicles plugin isn’t installed.

- **Needs:** A key with `vehicles:read`, or a person whose role allows `vehicles.use`.
- **Answers:** 200 with a list of [VehicleBlock](rest-shapes.md#vehicleblock).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `vehicle_id` | whole number |  | Only of this vehicle. |

```http
GET /api/v1/vehicle-blocks?vehicle_id=1
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "vehicle_id": 1,
      "start": "2027-01-21T09:00:00.000Z",
      "end": "2027-01-21T19:00:00.000Z",
      "weekly": false,
      "why": "New tires"
    }
  ],
  "next_after": null
}
```

```http
GET /api/v1/vehicle-blocks
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "vehicle_id": 1,
      "start": "2027-01-21T09:00:00.000Z",
      "end": "2027-01-21T19:00:00.000Z",
      "weekly": false,
      "why": "New tires"
    }
  ],
  "next_after": null
}
```

### `POST /vehicles`

Add a vehicle. With `kit_id` a kit that is here already becomes one; without it `name` is needed, and a kit with the vehicle in it is made. 404 `not_installed` while the Vehicles plugin isn’t installed.

- **Needs:** A key with `vehicles:manage`, or a person whose role allows `vehicles.admin`.
- **Answers:** 201 with [Vehicle](rest-shapes.md#vehicle).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`AddVehicleBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text |  | At most 80 characters. |
| `kind` | text |  | What is booked when any one of several will do. At most 80 characters. |
| `kit_id` | whole number |  |  |
| `plate` | text |  | At most 20 characters. |
| `seats` | whole number |  | 1 to 99. |
| `payload` | whole number |  | In pounds or kilograms, as chosen in the plugin’s settings. 0 to 999999. |
| `inside` | text |  | The room inside, in words. At most 80 characters. |
| `distance` | whole number |  | What the dial says, in miles or kilometers. 0 to 9999999. |
| `service_every` | whole number |  | 1 to 999999. |
| `service_at` | whole number |  | The distance its next service is due at. 0 to 9999999. |
| `rate_cents` | whole number |  | What 100 miles or kilometers cost, in cents. |
| `trip_cents` | whole number |  | What each trip costs besides. |
| `notes` | text |  | At most 2000 characters. |

```http
POST /api/v1/vehicles
{
  "name": "Sprinter",
  "plate": "ABC 123",
  "seats": 3,
  "payload": 3200,
  "distance": 41200,
  "service_every": 5000,
  "rate_cents": 7250,
  "notes": "The keys hang by the door."
}
```

201 Created

```json
{
  "id": 1,
  "kit_id": 4,
  "name": "Sprinter",
  "code": "9WRK6A",
  "status": "in_service",
  "kit_model_id": 3,
  "plate": "ABC 123",
  "seats": 3,
  "payload": 3200,
  "inside": "",
  "distance": 41200,
  "service_every": 5000,
  "service_at": null,
  "rate_cents": 7250,
  "trip_cents": 0,
  "notes": "The keys hang by the door.",
  "out_on": null
}
```

**A kit that is here already**

```http
POST /api/v1/vehicles
{ "kit_id": 1 }
```

201 Created

```json
{
  "id": 2,
  "kit_id": 1,
  "name": "Interview light case",
  "code": "BB1001",
  "status": "in_service",
  "kit_model_id": 1,
  "plate": "",
  "seats": null,
  "payload": null,
  "inside": "",
  "distance": null,
  "service_every": null,
  "service_at": null,
  "rate_cents": 0,
  "trip_cents": 0,
  "notes": "",
  "out_on": null
}
```

### `PATCH /vehicles/{id}`

Change a vehicle. What you leave out stays as it is. Its name and status are its kit’s: `PATCH /kits/{id}`. 404 `not_installed` while the Vehicles plugin isn’t installed.

- **Needs:** A key with `vehicles:manage`, or a person whose role allows `vehicles.admin`.
- **Answers:** 200 with [Vehicle](rest-shapes.md#vehicle).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The vehicle. |

The body (`UpdateVehicleBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `plate` | text |  | At most 20 characters. |
| `seats` | whole number |  | 1 to 99. |
| `payload` | whole number |  | In pounds or kilograms, as chosen in the plugin’s settings. 0 to 999999. |
| `inside` | text |  | The room inside, in words. At most 80 characters. |
| `distance` | whole number |  | What the dial says, in miles or kilometers. 0 to 9999999. |
| `service_every` | whole number |  | 1 to 999999. |
| `service_at` | whole number |  | The distance its next service is due at. 0 to 9999999. |
| `rate_cents` | whole number |  | What 100 miles or kilometers cost, in cents. |
| `trip_cents` | whole number |  | What each trip costs besides. |
| `notes` | text |  | At most 2000 characters. |

```http
PATCH /api/v1/vehicles/1
{ "seats": 2 }
```

200 OK

```json
{
  "id": 1,
  "kit_id": 4,
  "name": "Sprinter",
  "code": "9WRK6A",
  "status": "in_service",
  "kit_model_id": 3,
  "plate": "ABC 123",
  "seats": 2,
  "payload": 3200,
  "inside": "",
  "distance": 41200,
  "service_every": 5000,
  "service_at": null,
  "rate_cents": 7250,
  "trip_cents": 0,
  "notes": "The keys hang by the door.",
  "out_on": null
}
```

### `DELETE /vehicles/{id}`

Stop keeping a kit as a vehicle. The kit, its gear and its bookings stay. 404 `not_installed` while the Vehicles plugin isn’t installed.

- **Needs:** A key with `vehicles:manage`, or a person whose role allows `vehicles.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The vehicle. |

```http
DELETE /api/v1/vehicles/1
```

200 OK

```json
{ "message": "Done." }
```

### `POST /vehicles/{id}/loadouts`

Offer a package as a loadout. 404 `not_installed` while the Vehicles plugin isn’t installed.

- **Needs:** A key with `vehicles:manage`, or a person whose role allows `vehicles.admin`.
- **Answers:** 200 with [Vehicle](rest-shapes.md#vehicle).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The vehicle. |

The body (`OfferLoadoutBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `package_id` | whole number | yes |  |

```http
POST /api/v1/vehicles/1/loadouts
{ "package_id": 2 }
```

200 OK

```json
{
  "id": 1,
  "kit_id": 4,
  "name": "Sprinter",
  "code": "9WRK6A",
  "status": "in_service",
  "kit_model_id": 3,
  "plate": "ABC 123",
  "seats": 2,
  "payload": 3200,
  "inside": "",
  "distance": 41200,
  "service_every": 5000,
  "service_at": null,
  "rate_cents": 7250,
  "trip_cents": 0,
  "notes": "The keys hang by the door.",
  "out_on": null
}
```

### `POST /vehicles/{id}/loadouts/stop`

Stop offering a loadout. 404 `not_installed` while the Vehicles plugin isn’t installed.

- **Needs:** A key with `vehicles:manage`, or a person whose role allows `vehicles.admin`.
- **Answers:** 200 with [Vehicle](rest-shapes.md#vehicle).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The vehicle. |

The body (`StopLoadoutBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `package_id` | whole number | yes |  |

```http
POST /api/v1/vehicles/1/loadouts/stop
{ "package_id": 2 }
```

200 OK

```json
{
  "id": 1,
  "kit_id": 4,
  "name": "Sprinter",
  "code": "9WRK6A",
  "status": "in_service",
  "kit_model_id": 3,
  "plate": "ABC 123",
  "seats": 2,
  "payload": 3200,
  "inside": "",
  "distance": 41200,
  "service_every": 5000,
  "service_at": null,
  "rate_cents": 7250,
  "trip_cents": 0,
  "notes": "The keys hang by the door.",
  "out_on": null
}
```

### `POST /vehicles/{id}/papers`

Write a paper with the day it runs out. 404 `not_installed` while the Vehicles plugin isn’t installed.

- **Needs:** A key with `vehicles:write`, or a person whose role allows `vehicles.use`.
- **Answers:** 200 with [Vehicle](rest-shapes.md#vehicle).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The vehicle. |

The body (`AddVehiclePaperBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `kind` | `inspection`, `insurance`, `registration`, `other` | yes |  |
| `name` | text |  | At most 80 characters. |
| `good_through` | day | yes | The last day it is good for. |
| `warn_days` | whole number |  | Days ahead to say so; 30 when left out. 0 to 365. |

```http
POST /api/v1/vehicles/1/papers
{ "kind": "insurance", "good_through": "2027-03-04", "warn_days": 30 }
```

200 OK

```json
{
  "id": 1,
  "kit_id": 4,
  "name": "Sprinter",
  "code": "9WRK6A",
  "status": "in_service",
  "kit_model_id": 3,
  "plate": "ABC 123",
  "seats": 2,
  "payload": 3200,
  "inside": "",
  "distance": 41200,
  "service_every": 5000,
  "service_at": null,
  "rate_cents": 7250,
  "trip_cents": 0,
  "notes": "The keys hang by the door.",
  "out_on": null
}
```

### `POST /vehicles/{id}/costs`

Write down a service, fuel or another cost. 404 `not_installed` while the Vehicles plugin isn’t installed.

- **Needs:** A key with `vehicles:write`, or a person whose role allows `vehicles.use`.
- **Answers:** 200 with [Vehicle](rest-shapes.md#vehicle).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The vehicle. |

The body (`AddVehicleCostBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `kind` | `service`, `fuel`, `other` | yes |  |
| `day` | day | yes |  |
| `distance` | whole number |  | What the dial said. 0 to 9999999. |
| `cost_cents` | whole number |  |  |
| `note` | text |  | At most 300 characters. |

```http
POST /api/v1/vehicles/1/costs
{
  "kind": "service",
  "day": "2026-12-10",
  "distance": 41200,
  "cost_cents": 38000,
  "note": "Oil and brakes."
}
```

200 OK

```json
{
  "id": 1,
  "kit_id": 4,
  "name": "Sprinter",
  "code": "9WRK6A",
  "status": "in_service",
  "kit_model_id": 3,
  "plate": "ABC 123",
  "seats": 2,
  "payload": 3200,
  "inside": "",
  "distance": 41200,
  "service_every": 5000,
  "service_at": 46200,
  "rate_cents": 7250,
  "trip_cents": 0,
  "notes": "The keys hang by the door.",
  "out_on": null
}
```

### `POST /vehicles/{id}/blocks`

Keep a vehicle off the road for a time. Refused when a booking needs it then. 404 `not_installed` while the Vehicles plugin isn’t installed.

- **Needs:** A key with `vehicles:write`, or a person whose role allows `vehicles.use`.
- **Answers:** 200 with [Vehicle](rest-shapes.md#vehicle).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The vehicle. |

The body (`BlockVehicleBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `start` | time | yes |  |
| `end` | time | yes |  |
| `weekly` | yes or no |  | Again each week. |
| `why` | text |  | At most 120 characters. |

```http
POST /api/v1/vehicles/1/blocks
{ "start": "2027-01-21T09:00:00.000Z", "end": "2027-01-21T19:00:00.000Z", "why": "New tires" }
```

200 OK

```json
{
  "id": 1,
  "kit_id": 4,
  "name": "Sprinter",
  "code": "9WRK6A",
  "status": "in_service",
  "kit_model_id": 3,
  "plate": "ABC 123",
  "seats": 2,
  "payload": 3200,
  "inside": "",
  "distance": 41200,
  "service_every": 5000,
  "service_at": 46200,
  "rate_cents": 7250,
  "trip_cents": 0,
  "notes": "The keys hang by the door.",
  "out_on": null
}
```

### `DELETE /vehicle-papers/{id}`

Remove a paper. 404 `not_installed` while the Vehicles plugin isn’t installed.

- **Needs:** A key with `vehicles:write`, or a person whose role allows `vehicles.use`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The paper. |

```http
DELETE /api/v1/vehicle-papers/1
```

200 OK

```json
{ "message": "Done." }
```

### `DELETE /vehicle-costs/{id}`

Remove a line from a vehicle’s log. 404 `not_installed` while the Vehicles plugin isn’t installed.

- **Needs:** A key with `vehicles:manage`, or a person whose role allows `vehicles.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The line. |

```http
DELETE /api/v1/vehicle-costs/1
```

200 OK

```json
{ "message": "Done." }
```

### `DELETE /vehicle-blocks/{id}`

Let a vehicle be booked then again. 404 `not_installed` while the Vehicles plugin isn’t installed.

- **Needs:** A key with `vehicles:write`, or a person whose role allows `vehicles.use`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The blocked time. |

```http
DELETE /api/v1/vehicle-blocks/1
```

200 OK

```json
{ "message": "Done." }
```

### `POST /vehicle-trips`

Write who drives and what the dial says. For a vehicle on a booking, before, during or after the trip. What you leave out stays as it is. 404 `not_installed` while the Vehicles plugin isn’t installed.

- **Needs:** A key with `vehicles:write`, or a person whose role allows `vehicles.use`.
- **Answers:** 201 with [VehicleTrip](rest-shapes.md#vehicletrip).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`SaveVehicleTripBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `vehicle_id` | whole number | yes |  |
| `booking_id` | whole number | yes |  |
| `driver_id` | whole number |  | Who of the staff drives. |
| `driver` | text |  | Somebody else’s name. At most 80 characters. |
| `distance_out` | whole number |  | 0 to 9999999. |
| `distance_back` | whole number |  | 0 to 9999999. |
| `fuel_out` | `full`, `3/4`, `1/2`, `1/4`, `empty` |  |  |
| `fuel_back` | `full`, `3/4`, `1/2`, `1/4`, `empty` |  |  |
| `note` | text |  | At most 1000 characters. |

```http
POST /api/v1/vehicle-trips
{ "vehicle_id": 1, "booking_id": 16, "driver_id": 1, "distance_out": 41200 }
```

201 Created

```json
{
  "id": 1,
  "vehicle_id": 1,
  "booking_id": 16,
  "driver_id": 1,
  "driver": "",
  "out_at": null,
  "back_at": null,
  "distance_out": 41200,
  "distance_back": null,
  "fuel_out": "",
  "fuel_back": "",
  "note": "",
  "cost_cents": null
}
```

## Who may sign in to the portal

Added by the Customer portal plugin.

### `GET /portal-access/{id}`

Whether a borrower may use the portal. 404 `not_installed` while the Customer portal plugin isn’t installed.

- **Needs:** A key with `portal:read`, or a person whose role allows `portal.use`.
- **Answers:** 200 with [PortalAccess](rest-shapes.md#portalaccess).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The borrower. |

```http
GET /api/v1/portal-access/2
```

200 OK

```json
{ "id": 2, "name": "Ada Park", "may_sign_in": true, "last_signed_in": "2026-12-10T17:00:00.000Z" }
```

### `POST /portal-access/{id}/invite`

Invite a borrower to the portal. Emails them where to sign in. At most once an hour. 404 `not_installed` while the Customer portal plugin isn’t installed.

- **Needs:** A key with `portal:write`, or a person whose role allows `portal.use`.
- **Answers:** 200 with [PortalAccess](rest-shapes.md#portalaccess).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The borrower. |

```http
POST /api/v1/portal-access/2/invite
```

200 OK

```json
{ "id": 2, "name": "Ada Park", "may_sign_in": true, "last_signed_in": "2026-12-10T17:00:00.000Z" }
```

### `POST /portal-access/{id}/shut-out`

Shut a borrower out of the portal. Signs them out everywhere; no sign-in link is sent until `letIntoPortal`. 404 `not_installed` while the Customer portal plugin isn’t installed.

- **Needs:** A key with `portal:write`, or a person whose role allows `portal.use`.
- **Answers:** 200 with [PortalAccess](rest-shapes.md#portalaccess).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The borrower. |

```http
POST /api/v1/portal-access/2/shut-out
```

200 OK

```json
{ "id": 2, "name": "Ada Park", "may_sign_in": false, "last_signed_in": "2026-12-10T17:00:00.000Z" }
```

### `POST /portal-access/{id}/let-in`

Let a borrower into the portal again. 404 `not_installed` while the Customer portal plugin isn’t installed.

- **Needs:** A key with `portal:write`, or a person whose role allows `portal.use`.
- **Answers:** 200 with [PortalAccess](rest-shapes.md#portalaccess).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The borrower. |

```http
POST /api/v1/portal-access/2/let-in
```

200 OK

```json
{ "id": 2, "name": "Ada Park", "may_sign_in": true, "last_signed_in": "2026-12-10T17:00:00.000Z" }
```

### `POST /portal-access/{id}/sign-out`

Sign a borrower out of the portal everywhere. 404 `not_installed` while the Customer portal plugin isn’t installed.

- **Needs:** A key with `portal:write`, or a person whose role allows `portal.use`.
- **Answers:** 200 with [PortalAccess](rest-shapes.md#portalaccess).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The borrower. |

```http
POST /api/v1/portal-access/2/sign-out
```

200 OK

```json
{ "id": 2, "name": "Ada Park", "may_sign_in": true, "last_signed_in": "2026-12-10T17:00:00.000Z" }
```

## Asking for more time

Added by the Customer portal plugin: customers ask, you answer.

### `GET /more-time`

Who asks for more time. Customers who asked to keep a rental longer, from the Customer portal (404 while it isn’t installed). Those waiting for an answer, the soonest due first; at most 100.

- **Needs:** A key with `more-time:read`, or a person whose role allows `portal.use`.
- **Answers:** 200 with [MoreTimeList](rest-shapes.md#moretimelist).
- **Refuses with:** 401, 403, 404, 429.

```http
GET /api/v1/more-time
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "booking_id": 5,
      "borrower_id": 2,
      "return_at": "2026-12-28T09:00:00.000Z",
      "wanted_at": "2026-12-29T09:00:00.000Z",
      "note": "The shoot runs over",
      "status": "open",
      "until": null,
      "answer": "",
      "created_at": "2026-12-10T17:00:00.000Z",
      "decided_at": null
    }
  ]
}
```

### `POST /more-time/{id}/give`

Give somebody more time. Changes the return time by the same rules as the booking’s page (409 and why, when one says no). 404 `not_installed` while the Customer portal plugin isn’t installed.

- **Needs:** A key with `more-time:write`, or a person whose role allows `bookings`.
- **Answers:** 200 with [MoreTime](rest-shapes.md#moretime).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The ask: the `id` from the list. |

The body (`MoreTimeYes`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `until` | time |  | Another time than the one asked for. |

```http
POST /api/v1/more-time/1/give
```

200 OK

```json
{
  "id": 1,
  "booking_id": 5,
  "borrower_id": 2,
  "return_at": "2026-12-29T09:00:00.000Z",
  "wanted_at": "2026-12-29T09:00:00.000Z",
  "note": "The shoot runs over",
  "status": "given",
  "until": "2026-12-29T09:00:00.000Z",
  "answer": "",
  "created_at": "2026-12-10T17:00:00.000Z",
  "decided_at": "2026-12-10T17:00:00.000Z"
}
```

**Answered already**

```http
POST /api/v1/more-time/1/give
```

409 Conflict

```json
{ "error": { "code": "refused", "message": "It was answered already, or taken back." } }
```

### `POST /more-time/{id}/refuse`

Say no to more time. 404 `not_installed` while the Customer portal plugin isn’t installed.

- **Needs:** A key with `more-time:write`, or a person whose role allows `bookings`.
- **Answers:** 200 with [MoreTime](rest-shapes.md#moretime).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The ask: the `id` from the list. |

The body (`MoreTimeNo`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `answer` | text |  | Why. The customer reads it. At most 300 characters. |

```http
POST /api/v1/more-time/2/refuse
{ "answer": "Somebody else needs it that day." }
```

200 OK

```json
{
  "id": 2,
  "booking_id": 5,
  "borrower_id": 2,
  "return_at": "2026-12-29T09:00:00.000Z",
  "wanted_at": "2026-12-30T09:00:00.000Z",
  "note": "The shoot runs over",
  "status": "refused",
  "until": null,
  "answer": "Somebody else needs it that day.",
  "created_at": "2026-12-10T17:00:00.000Z",
  "decided_at": "2026-12-10T17:00:00.000Z"
}
```
