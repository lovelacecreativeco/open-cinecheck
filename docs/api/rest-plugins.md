# The REST API: what plugins add

The addresses of the plugins that aren’t about customers and money. Each is there while its plugin is installed.

Written by the same command as [the first page](rest.md), which has the contents of all of them and says how to read them.

## Flags and service

Added by the Maintenance flags plugin: what needs a look, and what was serviced.

### `GET /services`

List what was serviced. Items’ services and repairs. A whole kit’s are on its page. 404 `not_installed` while the Maintenance flags plugin isn’t installed.

- **Needs:** A key with `service:read`, or a person whose role allows `maintenance.use`.
- **Answers:** 200 with a list of [Service](rest-shapes.md#service).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `item_id` | whole number |  | Only this item’s. |

```http
GET /api/v1/services
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "item_id": 19,
      "kind": "repair",
      "note": "Repair ticket #1 (incident #2)",
      "at": "2026-12-10T17:00:00.000Z"
    },
    {
      "id": 2,
      "item_id": 20,
      "kind": "service",
      "note": "Fan cleaned.",
      "at": "2026-12-10T17:00:00.000Z"
    }
  ],
  "next_after": null
}
```

### `GET /gear-flags`

List flagged items. `id` is the item’s. 404 `not_installed` while the Maintenance flags plugin isn’t installed.

- **Needs:** A key with `service:read`, or a person whose role allows `maintenance.use`.
- **Answers:** 200 with a list of [GearFlag](rest-shapes.md#gearflag).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |

```http
GET /api/v1/gear-flags
```

200 OK

```json
{
  "data": [
    {
      "id": 20,
      "note": "Fan is loud. Look at it before it goes out.",
      "flagged_at": "2026-12-10T17:00:00.000Z"
    }
  ],
  "next_after": null
}
```

### `POST /items/{id}/flag`

Flag an item. It can’t go out until the flag is cleared. 404 `not_installed` while the Maintenance flags plugin isn’t installed.

- **Needs:** A key with `service:write`, or a person whose role allows `maintenance.use`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The item. |

The body (`FlagItemBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `note` | text |  | Why. Staff only. At most 200 characters. |

```http
POST /api/v1/items/20/flag
{ "note": "Fan is loud. Look at it before it goes out." }
```

200 OK

```json
{ "message": "Flagged AA1020. It can’t go out until the flag is cleared." }
```

### `POST /items/{id}/flag/clear`

Clear an item’s flag. 404 `not_installed` while the Maintenance flags plugin isn’t installed.

- **Needs:** A key with `service:write`, or a person whose role allows `maintenance.use`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The item. |

```http
POST /api/v1/items/20/flag/clear
```

200 OK

```json
{ "message": "Flag cleared." }
```

### `POST /services`

Log a service or repair. On one item or one whole kit. Its count to the next service starts again. 404 `not_installed` while the Maintenance flags plugin isn’t installed.

- **Needs:** A key with `service:write`, or a person whose role allows `maintenance.use`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`LogServiceBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `item_id` | whole number |  |  |
| `kit_id` | whole number |  |  |
| `kind` | `service`, `repair` | yes |  |
| `note` | text |  | What was done. At most 300 characters. |

```http
POST /api/v1/services
{ "item_id": 20, "kind": "service", "note": "Fan cleaned." }
```

200 OK

```json
{ "message": "Logged a service on AA1020. Its count starts again." }
```

### `POST /service-intervals`

Set how often a model is serviced. By checkouts, days or both, whichever comes first. 404 `not_installed` while the Maintenance flags plugin isn’t installed.

- **Needs:** A key with `service:write`, or a person whose role allows `maintenance.use`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`SetServiceIntervalBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `model_id` | whole number |  |  |
| `kit_model_id` | whole number |  |  |
| `checkouts` | whole number |  | 1 to 1000. |
| `days` | whole number |  | 1 to 3650. |

```http
POST /api/v1/service-intervals
{ "model_id": 3, "checkouts": 20, "days": 180 }
```

200 OK

```json
{ "message": "Saved." }
```

## Label stocks

Added by the Label stocks plugin: the sheets and rolls you buy, by their numbers.

### `GET /label-stocks`

List label stocks. The sheets and rolls described here, in inches. 404 `not_installed` while the Label stocks plugin isn’t installed.

- **Needs:** A key with `label-stocks:read`, or a person whose role allows `label-stocks.admin`.
- **Answers:** 200 with a list of [LabelStock](rest-shapes.md#labelstock).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |

```http
GET /api/v1/label-stocks
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "format": "label-stocks:1",
      "name": "Two across, 1.5 × 0.75",
      "kind": "roll",
      "label_width": 1.5,
      "label_height": 0.75,
      "across": 2,
      "down": 1,
      "gap_across": 0.125,
      "gap_down": 0,
      "left": 0.063,
      "top": 0,
      "right": 0.062,
      "bottom": 0.125,
      "roll_width": 3.25,
      "feed": "gap",
      "page_width": 3.25,
      "page_height": 0.75,
      "dpi": 203,
      "qr_size": 0.6
    }
  ],
  "next_after": null
}
```

### `GET /label-stocks/{id}`

Get a label stock. 404 `not_installed` while the Label stocks plugin isn’t installed.

- **Needs:** A key with `label-stocks:read`, or a person whose role allows `label-stocks.admin`.
- **Answers:** 200 with [LabelStock](rest-shapes.md#labelstock).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The label stock. |

```http
GET /api/v1/label-stocks/1
```

200 OK

```json
{
  "id": 1,
  "format": "label-stocks:1",
  "name": "Two across, 1.5 × 0.75",
  "kind": "roll",
  "label_width": 1.5,
  "label_height": 0.75,
  "across": 2,
  "down": 1,
  "gap_across": 0.125,
  "gap_down": 0,
  "left": 0.063,
  "top": 0,
  "right": 0.062,
  "bottom": 0.125,
  "roll_width": 3.25,
  "feed": "gap",
  "page_width": 3.25,
  "page_height": 0.75,
  "dpi": 203,
  "qr_size": 0.6
}
```

### `GET /label-stocks/{id}/test-page`

A label stock’s test page. As the page prints it, in `base64`. 404 `not_installed` while the Label stocks plugin isn’t installed.

- **Needs:** A key with `label-stocks:read`, or a person whose role allows `label-stocks.admin`.
- **Answers:** 200 with [Paper](rest-shapes.md#paper).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The label stock. |

```http
GET /api/v1/label-stocks/1/test-page
```

200 OK

```json
{ "filename": "test-page-1.pdf", "base64": "JVBERi0xLjcKJeLjz9MK…" }
```

### `POST /label-stocks`

Add a label stock. A sheet or a roll by its numbers, in inches. Labels that would run off the page or the roll are refused. 404 `not_installed` while the Label stocks plugin isn’t installed.

- **Needs:** A key with `label-stocks:manage`, or a person whose role allows `label-stocks.admin`.
- **Answers:** 201 with [LabelStock](rest-shapes.md#labelstock).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`AddLabelStockBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `kind` | `sheet`, `roll` | yes |  |
| `name` | text | yes | What staff choose on the Labels page. At most 80 characters. |
| `label_width` | anything | yes | 0.5 to 12. |
| `label_height` | anything | yes | 0.3 to 12. |
| `across` | whole number |  | Labels side by side. 1 to 20. |
| `gap_across` | anything |  | Between labels side by side. 0 to 3. |
| `left` | anything |  | Left margin. 0 to 6. |
| `top` | anything |  | Top margin. On a roll, the space above a label. 0 to 6. |
| `dpi` | whole number |  | The printer’s dots per inch. Codes and stripes are drawn in whole dots. 100 to 2400. |
| `roll_width` | anything |  | A roll’s, backing paper included. Worked out when left out. 0.5 to 24. |
| `right` | anything |  | A roll’s right margin. Worked out when left out. 0 to 24. |
| `bottom` | anything |  | A roll’s space below a label. 0 to 6. |
| `feed` | `gap`, `length` |  | How a roll’s printer finds the next label: at the gap or mark, or by counting. |
| `page_width` | anything |  | A sheet’s. 1 to 24. |
| `page_height` | anything |  | A sheet’s. 1 to 24. |
| `down` | whole number |  | A sheet’s rows. 1 to 50. |
| `gap_down` | anything |  | Between a sheet’s rows. 0 to 3. |
| `qr_size` | anything |  | On labels without a design. As large as fits when left out. 0.25 to 12. |
| `prints_code` | yes or no |  | On labels without a design. |
| `prints_name` | yes or no |  |  |
| `prints_serial` | yes or no |  |  |

```http
POST /api/v1/label-stocks
{
  "kind": "roll",
  "name": "Two across, 1.5 × 0.75",
  "label_width": 1.5,
  "label_height": 0.75,
  "across": 2,
  "gap_across": 0.125,
  "left": 0.0625,
  "roll_width": 3.25,
  "bottom": 0.125,
  "dpi": 203,
  "qr_size": 0.6,
  "prints_code": true,
  "prints_name": true
}
```

201 Created, with the [LabelStock](rest-shapes.md#labelstock) as it is now, like [`GET /label-stocks/{id}`](#get-label-stocksid).

### `PATCH /label-stocks/{id}`

Change a label stock. Only what you send changes. A new label size may move what your designs put on it. 404 `not_installed` while the Label stocks plugin isn’t installed.

- **Needs:** A key with `label-stocks:manage`, or a person whose role allows `label-stocks.admin`.
- **Answers:** 200 with [LabelStock](rest-shapes.md#labelstock).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The label stock. |

The body (`ChangeLabelStockBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text |  | What staff choose on the Labels page. At most 80 characters. |
| `label_width` | anything |  | 0.5 to 12. |
| `label_height` | anything |  | 0.3 to 12. |
| `across` | whole number |  | Labels side by side. 1 to 20. |
| `gap_across` | anything |  | Between labels side by side. 0 to 3. |
| `left` | anything |  | Left margin. 0 to 6. |
| `top` | anything |  | Top margin. On a roll, the space above a label. 0 to 6. |
| `dpi` | whole number |  | The printer’s dots per inch. Codes and stripes are drawn in whole dots. 100 to 2400. |
| `roll_width` | anything |  | A roll’s, backing paper included. Worked out when left out. 0.5 to 24. |
| `right` | anything |  | A roll’s right margin. Worked out when left out. 0 to 24. |
| `bottom` | anything |  | A roll’s space below a label. 0 to 6. |
| `feed` | `gap`, `length` |  | How a roll’s printer finds the next label: at the gap or mark, or by counting. |
| `page_width` | anything |  | A sheet’s. 1 to 24. |
| `page_height` | anything |  | A sheet’s. 1 to 24. |
| `down` | whole number |  | A sheet’s rows. 1 to 50. |
| `gap_down` | anything |  | Between a sheet’s rows. 0 to 3. |
| `qr_size` | anything |  | On labels without a design. As large as fits when left out. 0.25 to 12. |
| `prints_code` | yes or no |  | On labels without a design. |
| `prints_name` | yes or no |  |  |
| `prints_serial` | yes or no |  |  |

```http
PATCH /api/v1/label-stocks/1
{ "dpi": 300 }
```

200 OK, with the [LabelStock](rest-shapes.md#labelstock) as it is now, like [`GET /label-stocks/{id}`](#get-label-stocksid).

### `DELETE /label-stocks/{id}`

Delete a label stock. Labels already printed don’t change. 404 `not_installed` while the Label stocks plugin isn’t installed.

- **Needs:** A key with `label-stocks:manage`, or a person whose role allows `label-stocks.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The label stock. |

```http
DELETE /api/v1/label-stocks/1
```

200 OK

```json
{ "message": "Deleted. Labels already printed don’t change." }
```

## Packages

Added by the Packages plugin: gear that goes out together, put on a booking in one go.

### `GET /packages`

List packages. 404 `not_installed` while the Packages plugin isn’t installed.

- **Needs:** A key with `packages:read`, or a person whose role allows `packages.use`.
- **Answers:** 200 with a list of [Package](rest-shapes.md#package).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |

```http
GET /api/v1/packages
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "name": "Two-light interview",
      "words": "",
      "day_cents": 9500,
      "online": false,
      "parts": [{ "model_id": 3, "option_id": null, "kit_model_id": null, "qty": 2 }]
    }
  ],
  "next_after": null
}
```

### `GET /packages/{id}`

One package, with its gear. 404 `not_installed` while the Packages plugin isn’t installed.

- **Needs:** A key with `packages:read`, or a person whose role allows `packages.use`.
- **Answers:** 200 with [Package](rest-shapes.md#package).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The package. |

```http
GET /api/v1/packages/1
```

200 OK

```json
{
  "id": 1,
  "name": "Two-light interview",
  "words": "",
  "day_cents": 9500,
  "online": false,
  "parts": [{ "model_id": 3, "option_id": null, "kit_model_id": null, "qty": 2 }]
}
```

### `POST /packages`

Make a package. 404 `not_installed` while the Packages plugin isn’t installed.

- **Needs:** A key with `packages:manage`, or a person whose role allows `packages.admin`.
- **Answers:** 201 with [Package](rest-shapes.md#package).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`MakePackageBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text | yes | At most 120 characters. |
| `day_cents` | whole number |  | Its own price a day. Left out: what its gear costs. |
| `copy_id` | whole number |  | Start with what is in this package. |

```http
POST /api/v1/packages
{ "name": "Two-light interview", "day_cents": 9500 }
```

201 Created

```json
{
  "id": 1,
  "name": "Two-light interview",
  "words": "",
  "day_cents": 9500,
  "online": false,
  "parts": []
}
```

```http
POST /api/v1/packages
{ "name": "Three-camera live" }
```

201 Created

```json
{
  "id": 2,
  "name": "Three-camera live",
  "words": "",
  "day_cents": null,
  "online": false,
  "parts": []
}
```

### `POST /packages/{id}/gear`

Set how many of something are in a package. 404 `not_installed` while the Packages plugin isn’t installed.

- **Needs:** A key with `packages:manage`, or a person whose role allows `packages.admin`.
- **Answers:** 200 with [Package](rest-shapes.md#package).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The package. |

The body (`SetPackageGearBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `model_id` | whole number |  |  |
| `option_id` | whole number |  | One option of the model. |
| `kit_model_id` | whole number |  |  |
| `qty` | whole number | yes | 1 to 500. |

```http
POST /api/v1/packages/1/gear
{ "model_id": 3, "qty": 2 }
```

200 OK

```json
{
  "id": 1,
  "name": "Two-light interview",
  "words": "",
  "day_cents": 9500,
  "online": false,
  "parts": [{ "model_id": 3, "option_id": null, "kit_model_id": null, "qty": 2 }]
}
```

**A kit in it too**

```http
POST /api/v1/packages/1/gear
{ "kit_model_id": 1, "qty": 1 }
```

200 OK

```json
{
  "id": 1,
  "name": "Two-light interview",
  "words": "",
  "day_cents": 9500,
  "online": false,
  "parts": [
    { "model_id": 3, "option_id": null, "kit_model_id": null, "qty": 2 },
    { "model_id": null, "option_id": null, "kit_model_id": 1, "qty": 1 }
  ]
}
```

```http
POST /api/v1/packages/2/gear
{ "model_id": 3, "qty": 1 }
```

200 OK

```json
{
  "id": 2,
  "name": "Three-camera live",
  "words": "",
  "day_cents": null,
  "online": false,
  "parts": [{ "model_id": 3, "option_id": null, "kit_model_id": null, "qty": 1 }]
}
```

### `POST /packages/{id}/gear/remove`

Take gear out of a package. 404 `not_installed` while the Packages plugin isn’t installed.

- **Needs:** A key with `packages:manage`, or a person whose role allows `packages.admin`.
- **Answers:** 200 with [Package](rest-shapes.md#package).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The package. |

The body (`TakeOutOfPackageBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `model_id` | whole number |  |  |
| `option_id` | whole number |  | One option of the model. |
| `kit_model_id` | whole number |  |  |

```http
POST /api/v1/packages/1/gear/remove
{ "kit_model_id": 1 }
```

200 OK

```json
{
  "id": 1,
  "name": "Two-light interview",
  "words": "",
  "day_cents": 9500,
  "online": false,
  "parts": [{ "model_id": 3, "option_id": null, "kit_model_id": null, "qty": 2 }]
}
```

### `DELETE /packages/{id}`

Remove a package. It can be put back on the Packages page. 404 `not_installed` while the Packages plugin isn’t installed.

- **Needs:** A key with `packages:manage`, or a person whose role allows `packages.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The package. |

```http
DELETE /api/v1/packages/1
```

200 OK

```json
{ "message": "Done." }
```

### `POST /bookings/{id}/packages`

Put a package on a booking. All its gear at once, or nothing when some isn’t free. 404 `not_installed` while the Packages plugin isn’t installed.

- **Needs:** A key with `packages:write`, or a person whose role allows `packages.use`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The booking. |

The body (`AddPackageToBookingBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `package_id` | whole number | yes |  |
| `qty` | whole number |  | 1 to 500. |

```http
POST /api/v1/bookings/15/packages
{ "package_id": 1, "qty": 1 }
```

200 OK

```json
{ "message": "Added Two-light interview." }
```

### `POST /bookings/{id}/packages/remove`

Take a package off a booking. 404 `not_installed` while the Packages plugin isn’t installed.

- **Needs:** A key with `packages:write`, or a person whose role allows `packages.use`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The booking. |

The body (`TakePackageOffBookingBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `package_id` | whole number | yes |  |

```http
POST /api/v1/bookings/15/packages/remove
{ "package_id": 1 }
```

200 OK

```json
{ "message": "Took Two-light interview off. Gear added beside it stays." }
```

## Holds and strikes

Added by the Holds, strikes and no-shows plugin: who can’t book, and until when.

### `GET /holds`

List holds. Those that ended or were lifted too. 404 `not_installed` while the Holds, strikes and no-shows plugin isn’t installed.

- **Needs:** A key with `holds:read`, or a person whose role allows `holds.use`.
- **Answers:** 200 with a list of [Hold](rest-shapes.md#hold).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `borrower_id` | whole number |  | Only this borrower’s. |

```http
GET /api/v1/holds?borrower_id=2
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "borrower_id": 2,
      "until": "2026-12-13T08:00:00.000Z",
      "note": "Two late returns this month.",
      "automatic": false,
      "created_at": "2026-12-10T17:00:00.000Z",
      "lifted_at": null
    }
  ],
  "next_after": null
}
```

### `GET /holds/{id}`

One hold. 404 `not_installed` while the Holds, strikes and no-shows plugin isn’t installed.

- **Needs:** A key with `holds:read`, or a person whose role allows `holds.use`.
- **Answers:** 200 with [Hold](rest-shapes.md#hold).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The hold. |

```http
GET /api/v1/holds/1
```

200 OK

```json
{
  "id": 1,
  "borrower_id": 2,
  "until": "2026-12-13T08:00:00.000Z",
  "note": "Two late returns this month.",
  "automatic": false,
  "created_at": "2026-12-10T17:00:00.000Z",
  "lifted_at": null
}
```

### `GET /strikes`

List strikes. 404 `not_installed` while the Holds, strikes and no-shows plugin isn’t installed.

- **Needs:** A key with `holds:read`, or a person whose role allows `holds.use`.
- **Answers:** 200 with a list of [Strike](rest-shapes.md#strike).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `borrower_id` | whole number |  | Only this borrower’s. |

```http
GET /api/v1/strikes
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "borrower_id": 2,
      "booking_id": null,
      "kind": "manual",
      "points": 1,
      "at": "2026-12-10T17:00:00.000Z",
      "removed_at": null
    }
  ],
  "next_after": null
}
```

### `POST /holds`

Put somebody on hold. 404 `not_installed` while the Holds, strikes and no-shows plugin isn’t installed.

- **Needs:** A key with `holds:manage`, or a person whose role allows `holds.admin`.
- **Answers:** 201 with [Hold](rest-shapes.md#hold).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`PlaceHoldBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `borrower_id` | whole number | yes |  |
| `until` | day |  | The day it ends. Left out: until it is lifted. |
| `note` | text |  | Why. Staff only. At most 1000 characters. |

```http
POST /api/v1/holds
{ "borrower_id": 2, "until": "2026-12-13", "note": "Two late returns this month." }
```

201 Created

```json
{
  "id": 1,
  "borrower_id": 2,
  "until": "2026-12-13T08:00:00.000Z",
  "note": "Two late returns this month.",
  "automatic": false,
  "created_at": "2026-12-10T17:00:00.000Z",
  "lifted_at": null
}
```

### `POST /holds/{id}/lift`

Lift a hold. 404 `not_installed` while the Holds, strikes and no-shows plugin isn’t installed.

- **Needs:** A key with `holds:manage`, or a person whose role allows `holds.admin`.
- **Answers:** 200 with [Hold](rest-shapes.md#hold).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The hold. |

```http
POST /api/v1/holds/1/lift
```

200 OK

```json
{
  "id": 1,
  "borrower_id": 2,
  "until": "2026-12-13T08:00:00.000Z",
  "note": "Two late returns this month.",
  "automatic": false,
  "created_at": "2026-12-10T17:00:00.000Z",
  "lifted_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /strikes`

Add a strike. 404 `not_installed` while the Holds, strikes and no-shows plugin isn’t installed.

- **Needs:** A key with `holds:manage`, or a person whose role allows `holds.admin`.
- **Answers:** 201 with [Strike](rest-shapes.md#strike).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`AddStrikeBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `borrower_id` | whole number | yes |  |
| `points` | whole number | yes | 1 to 10. |

```http
POST /api/v1/strikes
{ "borrower_id": 2, "points": 1 }
```

201 Created

```json
{
  "id": 1,
  "borrower_id": 2,
  "booking_id": null,
  "kind": "manual",
  "points": 1,
  "at": "2026-12-10T17:00:00.000Z",
  "removed_at": null
}
```

### `POST /strikes/{id}/remove`

Remove a strike. A hold it led to is lifted. 404 `not_installed` while the Holds, strikes and no-shows plugin isn’t installed.

- **Needs:** A key with `holds:manage`, or a person whose role allows `holds.admin`.
- **Answers:** 200 with [Strike](rest-shapes.md#strike).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The strike. |

```http
POST /api/v1/strikes/1/remove
```

200 OK

```json
{
  "id": 1,
  "borrower_id": 2,
  "booking_id": null,
  "kind": "manual",
  "points": 1,
  "at": "2026-12-10T17:00:00.000Z",
  "removed_at": "2026-12-10T17:00:00.000Z"
}
```

## Handoffs

Added by the Equipment handoff plugin: a booking, or some of it, passed straight to somebody else.

### `GET /handoffs`

List handoffs. 404 `not_installed` while the Equipment handoff plugin isn’t installed.

- **Needs:** A key with `handoff:read`, or a person whose role allows `handoff.use`.
- **Answers:** 200 with a list of [Handoff](rest-shapes.md#handoff).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |

```http
GET /api/v1/handoffs
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "booking_id": 10,
      "from_borrower_id": 2,
      "to_borrower_id": 4,
      "planned_at": "2026-12-24T23:00:00.000Z",
      "note": "They meet at the loading dock.",
      "status": "pending",
      "new_booking_id": null,
      "created_at": "2026-12-10T17:00:00.000Z",
      "done_at": null,
      "codes": []
    }
  ],
  "next_after": null
}
```

### `GET /handoffs/{id}`

One handoff. 404 `not_installed` while the Equipment handoff plugin isn’t installed.

- **Needs:** A key with `handoff:read`, or a person whose role allows `handoff.use`.
- **Answers:** 200 with [Handoff](rest-shapes.md#handoff).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The handoff. |

```http
GET /api/v1/handoffs/3
```

200 OK

```json
{
  "id": 3,
  "booking_id": 10,
  "from_borrower_id": 2,
  "to_borrower_id": 4,
  "planned_at": "2026-12-24T23:00:00.000Z",
  "note": "They meet at the loading dock.",
  "status": "done",
  "new_booking_id": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "done_at": "2026-12-10T17:00:00.000Z",
  "codes": []
}
```

### `POST /handoffs`

Ask to pass a booking on. All of it, or with `codes` only those pieces of what is out: they go on a booking of their own, due at the same time. 404 `not_installed` while the Equipment handoff plugin isn’t installed.

- **Needs:** A key with `handoff:write`, or a person whose role allows `handoff.use`.
- **Answers:** 201 with [Handoff](rest-shapes.md#handoff).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`AskHandoffBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `booking_id` | whole number | yes |  |
| `to_borrower_id` | whole number | yes | Who takes it. |
| `planned_at` | time | yes | When they meet. |
| `note` | text |  | At most 300 characters. |
| `codes` | list of text |  | Labels of items and whole kits that are out on it. Left out: all of it. At most 100. |

```http
POST /api/v1/handoffs
{
  "booking_id": 10,
  "to_borrower_id": 4,
  "planned_at": "2026-12-24T23:00:00.000Z",
  "note": "They meet at the loading dock."
}
```

201 Created

```json
{
  "id": 1,
  "booking_id": 10,
  "from_borrower_id": 2,
  "to_borrower_id": 4,
  "planned_at": "2026-12-24T23:00:00.000Z",
  "note": "They meet at the loading dock.",
  "status": "pending",
  "new_booking_id": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "done_at": null,
  "codes": []
}
```

### `POST /handoffs/{id}/approve`

Approve a handoff. Not one you asked for yourself. 404 `not_installed` while the Equipment handoff plugin isn’t installed.

- **Needs:** A key with `handoff:manage`, or a person whose role allows `handoff.admin`.
- **Answers:** 200 with [Handoff](rest-shapes.md#handoff).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The handoff. |

```http
POST /api/v1/handoffs/2/approve
```

200 OK

```json
{
  "id": 2,
  "booking_id": 10,
  "from_borrower_id": 2,
  "to_borrower_id": 4,
  "planned_at": "2026-12-24T23:00:00.000Z",
  "note": "They meet at the loading dock.",
  "status": "approved",
  "new_booking_id": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "done_at": null,
  "codes": []
}
```

### `POST /handoffs/{id}/deny`

Turn a handoff down. 404 `not_installed` while the Equipment handoff plugin isn’t installed.

- **Needs:** A key with `handoff:manage`, or a person whose role allows `handoff.admin`.
- **Answers:** 200 with [Handoff](rest-shapes.md#handoff).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The handoff. |

```http
POST /api/v1/handoffs/1/deny
```

200 OK

```json
{
  "id": 1,
  "booking_id": 10,
  "from_borrower_id": 2,
  "to_borrower_id": 4,
  "planned_at": "2026-12-24T23:00:00.000Z",
  "note": "They meet at the loading dock.",
  "status": "denied",
  "new_booking_id": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "done_at": null,
  "codes": []
}
```

### `POST /handoffs/{id}/cancel`

Cancel a handoff. 404 `not_installed` while the Equipment handoff plugin isn’t installed.

- **Needs:** A key with `handoff:write`, or a person whose role allows `handoff.use`.
- **Answers:** 200 with [Handoff](rest-shapes.md#handoff).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The handoff. |

```http
POST /api/v1/handoffs/2/cancel
```

200 OK

```json
{
  "id": 2,
  "booking_id": 10,
  "from_borrower_id": 2,
  "to_borrower_id": 4,
  "planned_at": "2026-12-24T23:00:00.000Z",
  "note": "They meet at the loading dock.",
  "status": "cancelled",
  "new_booking_id": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "done_at": null,
  "codes": []
}
```

### `POST /handoffs/{id}/hand-over`

Hand it over now. The booking, or the chosen pieces of it, is the new borrower’s from now on. Holds and signatures are asked first. 404 `not_installed` while the Equipment handoff plugin isn’t installed.

- **Needs:** A key with `handoff:write`, or a person whose role allows `handoff.use`.
- **Answers:** 200 with [Handoff](rest-shapes.md#handoff).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | An approved handoff. |

```http
POST /api/v1/handoffs/3/hand-over
```

200 OK

```json
{
  "id": 3,
  "booking_id": 10,
  "from_borrower_id": 2,
  "to_borrower_id": 4,
  "planned_at": "2026-12-24T23:00:00.000Z",
  "note": "They meet at the loading dock.",
  "status": "done",
  "new_booking_id": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "done_at": "2026-12-10T17:00:00.000Z",
  "codes": []
}
```

## Certifications

Added by the Training and certifications plugin: who may take the gear that needs one.

### `GET /certifications`

List certifications. 404 `not_installed` while the Training and certifications plugin isn’t installed.

- **Needs:** A key with `certifications:read`, or a person whose role allows `certifications.use`.
- **Answers:** 200 with a list of [Certification](rest-shapes.md#certification).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |

```http
GET /api/v1/certifications
```

200 OK

```json
{ "data": [{ "id": 1, "name": "Drone pilot", "months": 24 }], "next_after": null }
```

### `GET /certification-grants`

List who was granted what. 404 `not_installed` while the Training and certifications plugin isn’t installed.

- **Needs:** A key with `certifications:read`, or a person whose role allows `certifications.use`.
- **Answers:** 200 with a list of [CertificationGrant](rest-shapes.md#certificationgrant).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `borrower_id` | whole number |  | Only this borrower’s. |
| `certification_id` | whole number |  | Only this one. |

```http
GET /api/v1/certification-grants
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "certification_id": 1,
      "certification": "Drone pilot",
      "borrower_id": 2,
      "granted_on": "2026-12-10",
      "expires_on": "2028-12-10",
      "note": "",
      "revoked_at": null
    }
  ],
  "next_after": null
}
```

### `POST /certifications`

Add a certification. 404 `not_installed` while the Training and certifications plugin isn’t installed.

- **Needs:** A key with `certifications:manage`, or a person whose role allows `certifications.admin`.
- **Answers:** 201 with [Certification](rest-shapes.md#certification).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`AddCertificationBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text | yes | At most 80 characters. |
| `months` | whole number |  | How long it lasts. Left out: for good. 1 to 120. |

```http
POST /api/v1/certifications
{ "name": "Drone pilot", "months": 24 }
```

201 Created

```json
{ "id": 1, "name": "Drone pilot", "months": 24 }
```

### `POST /certification-grants`

Grant somebody a certification. 404 `not_installed` while the Training and certifications plugin isn’t installed.

- **Needs:** A key with `certifications:write`, or a person whose role allows `certifications.use`.
- **Answers:** 201 with [CertificationGrant](rest-shapes.md#certificationgrant).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`GrantCertificationBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `borrower_id` | whole number | yes |  |
| `certification_id` | whole number | yes |  |
| `on` | day | yes | The day they passed. |
| `note` | text |  | At most 1000 characters. |

```http
POST /api/v1/certification-grants
{ "borrower_id": 2, "certification_id": 1, "on": "2026-12-10" }
```

201 Created

```json
{
  "id": 1,
  "certification_id": 1,
  "certification": "Drone pilot",
  "borrower_id": 2,
  "granted_on": "2026-12-10",
  "expires_on": "2028-12-10",
  "note": "",
  "revoked_at": null
}
```

### `POST /certification-grants/{id}/revoke`

Revoke a certification. 404 `not_installed` while the Training and certifications plugin isn’t installed.

- **Needs:** A key with `certifications:write`, or a person whose role allows `certifications.use`.
- **Answers:** 200 with [CertificationGrant](rest-shapes.md#certificationgrant).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The grant. |

```http
POST /api/v1/certification-grants/1/revoke
```

200 OK

```json
{
  "id": 1,
  "certification_id": 1,
  "certification": "Drone pilot",
  "borrower_id": 2,
  "granted_on": "2026-12-10",
  "expires_on": "2028-12-10",
  "note": "",
  "revoked_at": "2026-12-10T17:00:00.000Z"
}
```

## Audits

Added by the Inventory audits plugin: counting what is on the shelf, once or regularly.

### `GET /audits`

List audits. 404 `not_installed` while the Inventory audits plugin isn’t installed.

- **Needs:** A key with `audits:read`, or a person whose role allows `audits.use`.
- **Answers:** 200 with a list of [Audit](rest-shapes.md#audit).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `status` | `open`, `closed` |  | Only these. |

```http
GET /api/v1/audits?status=closed
```

200 OK

```json
{
  "data": [
    {
      "id": 2,
      "what": "Everything",
      "scope": "all",
      "scope_id": null,
      "location_id": null,
      "status": "closed",
      "started_at": "2026-12-10T17:00:00.000Z",
      "closed_at": "2026-12-10T17:00:00.000Z",
      "second_look_of": null,
      "plan_id": null
    }
  ],
  "next_after": null
}
```

### `GET /audits/{id}`

One audit. 404 `not_installed` while the Inventory audits plugin isn’t installed.

- **Needs:** A key with `audits:read`, or a person whose role allows `audits.use`.
- **Answers:** 200 with [Audit](rest-shapes.md#audit).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The audit. |

```http
GET /api/v1/audits/2
```

200 OK

```json
{
  "id": 2,
  "what": "Everything",
  "scope": "all",
  "scope_id": null,
  "location_id": null,
  "status": "closed",
  "started_at": "2026-12-10T17:00:00.000Z",
  "closed_at": "2026-12-10T17:00:00.000Z",
  "second_look_of": null,
  "plan_id": null
}
```

### `GET /audit-results`

What closed audits found. Written down when an audit closes, and never changed. 404 `not_installed` while the Inventory audits plugin isn’t installed.

- **Needs:** A key with `audits:read`, or a person whose role allows `audits.use`.
- **Answers:** 200 with a list of [AuditResult](rest-shapes.md#auditresult).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `audit_id` | whole number |  | Only of this audit. |
| `state` | `found`, `missing`, `away`, `unexpected` |  | Only these. |

```http
GET /api/v1/audit-results?audit_id=2&limit=2
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "audit_id": 2,
      "item_id": 19,
      "code": "AA1019",
      "model": "LED panel kit",
      "kit": null,
      "location": "Shelf A3",
      "state": "found",
      "booking_id": null
    },
    {
      "id": 2,
      "audit_id": 2,
      "item_id": 7,
      "code": "AA1007",
      "model": "C-stand",
      "kit": null,
      "location": null,
      "state": "missing",
      "booking_id": null
    }
  ],
  "next_after": 2
}
```

### `GET /audit-plans`

What is counted regularly. 404 `not_installed` while the Inventory audits plugin isn’t installed.

- **Needs:** A key with `audits:read`, or a person whose role allows `audits.use`.
- **Answers:** 200 with a list of [AuditPlan](rest-shapes.md#auditplan).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |

```http
GET /api/v1/audit-plans
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "what": "Model: LED panel kit",
      "scope": "model",
      "scope_id": 3,
      "location_id": null,
      "every": "quarter",
      "next_on": "2026-12-10"
    }
  ],
  "next_after": null
}
```

### `POST /audits`

Start an audit. 404 `not_installed` while the Inventory audits plugin isn’t installed.

- **Needs:** A key with `audits:write`, or a person whose role allows `audits.use`.
- **Answers:** 201 with [Audit](rest-shapes.md#audit).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`StartAuditBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `scope` | text | yes | `all:0` for everything, or `category:`, `model:` or `kit:` and its id. At most 40 characters. |
| `location_id` | whole number |  | Only what lives there. |

```http
POST /api/v1/audits
{ "scope": "all:0" }
```

201 Created

```json
{
  "id": 2,
  "what": "Everything",
  "scope": "all",
  "scope_id": null,
  "location_id": null,
  "status": "open",
  "started_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "second_look_of": null,
  "plan_id": null
}
```

### `POST /audits/{id}/scan`

Scan one label into an audit. Scanning one twice counts once. 404 `not_installed` while the Inventory audits plugin isn’t installed.

- **Needs:** A key with `audits:write`, or a person whose role allows `audits.use`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The audit. |

The body (`ScanIntoAuditBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `code` | text | yes | What the label says. At most 200 characters. |

```http
POST /api/v1/audits/2/scan
{ "code": "AA1019" }
```

200 OK

```json
{ "message": "Found: LED panel kit (AA1019)." }
```

### `POST /audits/{id}/close`

Close an audit. What it found is written down and stays as it is then. 404 `not_installed` while the Inventory audits plugin isn’t installed.

- **Needs:** A key with `audits:write`, or a person whose role allows `audits.use`.
- **Answers:** 200 with [Audit](rest-shapes.md#audit).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The audit. |

```http
POST /api/v1/audits/2/close
```

200 OK

```json
{
  "id": 2,
  "what": "Everything",
  "scope": "all",
  "scope_id": null,
  "location_id": null,
  "status": "closed",
  "started_at": "2026-12-10T17:00:00.000Z",
  "closed_at": "2026-12-10T17:00:00.000Z",
  "second_look_of": null,
  "plan_id": null
}
```

### `POST /audit-plans`

Count something regularly. 404 `not_installed` while the Inventory audits plugin isn’t installed.

- **Needs:** A key with `audits:write`, or a person whose role allows `audits.use`.
- **Answers:** 201 with [AuditPlan](rest-shapes.md#auditplan).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`PlanAuditBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `scope` | text | yes | `all:0` for everything, or `category:`, `model:` or `kit:` and its id. At most 40 characters. |
| `location_id` | whole number |  | Only what lives there. |
| `every` | `week`, `two_weeks`, `month`, `quarter`, `half`, `year` | yes |  |
| `first_on` | day | yes | Today or a day ahead. |

```http
POST /api/v1/audit-plans
{ "scope": "model:3", "every": "quarter", "first_on": "2026-12-10" }
```

201 Created

```json
{
  "id": 1,
  "what": "Model: LED panel kit",
  "scope": "model",
  "scope_id": 3,
  "location_id": null,
  "every": "quarter",
  "next_on": "2026-12-10"
}
```

### `POST /audit-plans/{id}/start`

Start a regular audit. The one that is open already, when there is one. 404 `not_installed` while the Inventory audits plugin isn’t installed.

- **Needs:** A key with `audits:write`, or a person whose role allows `audits.use`.
- **Answers:** 201 with [Audit](rest-shapes.md#audit).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The regular audit. |

```http
POST /api/v1/audit-plans/1/start
```

201 Created

```json
{
  "id": 3,
  "what": "Model: LED panel kit",
  "scope": "model",
  "scope_id": 3,
  "location_id": null,
  "status": "open",
  "started_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "second_look_of": null,
  "plan_id": 1
}
```

### `POST /audit-plans/{id}/stop`

Stop counting it regularly. 404 `not_installed` while the Inventory audits plugin isn’t installed.

- **Needs:** A key with `audits:write`, or a person whose role allows `audits.use`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The regular audit. |

```http
POST /api/v1/audit-plans/1/stop
```

200 OK

```json
{ "message": "Stopped. Nothing reminds you of it now." }
```

## Rooms

Added by the Room bookings plugin.

### `GET /rooms`

List rooms. 404 `not_installed` while the Room bookings plugin isn’t installed.

- **Needs:** A key with `rooms:read`, or a person whose role allows `rooms.use`.
- **Answers:** 200 with a list of [Room](rest-shapes.md#room).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |

```http
GET /api/v1/rooms
```

200 OK

```json
{
  "data": [{ "id": 1, "name": "Studio B", "notes": "White cyc wall.", "active": true }],
  "next_after": null
}
```

### `GET /rooms/{id}`

One room. 404 `not_installed` while the Room bookings plugin isn’t installed.

- **Needs:** A key with `rooms:read`, or a person whose role allows `rooms.use`.
- **Answers:** 200 with [Room](rest-shapes.md#room).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The room. |

```http
GET /api/v1/rooms/2
```

200 OK

```json
{ "id": 2, "name": "Edit bay 1", "notes": "Two screens.", "active": false }
```

### `GET /room-bookings`

List room bookings and requests. 404 `not_installed` while the Room bookings plugin isn’t installed.

- **Needs:** A key with `rooms:read`, or a person whose role allows `rooms.use`.
- **Answers:** 200 with a list of [RoomBooking](rest-shapes.md#roombooking).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `status` | `pending`, `approved`, `denied`, `cancelled` |  | Only these. |
| `room_id` | whole number |  | Only this room’s. |

```http
GET /api/v1/room-bookings?room_id=1
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "room_id": 1,
      "room": "Studio B",
      "borrower_id": 2,
      "who": "Ada Park",
      "purpose": "Screen test",
      "start_at": "2026-12-12T17:00:00.000Z",
      "end_at": "2026-12-12T21:00:00.000Z",
      "status": "approved",
      "created_at": "2026-12-10T17:00:00.000Z"
    }
  ],
  "next_after": null
}
```

### `GET /room-bookings/{id}`

One room booking. 404 `not_installed` while the Room bookings plugin isn’t installed.

- **Needs:** A key with `rooms:read`, or a person whose role allows `rooms.use`.
- **Answers:** 200 with [RoomBooking](rest-shapes.md#roombooking).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The room booking. |

```http
GET /api/v1/room-bookings/1
```

200 OK

```json
{
  "id": 1,
  "room_id": 1,
  "room": "Studio B",
  "borrower_id": 2,
  "who": "Ada Park",
  "purpose": "Screen test",
  "start_at": "2026-12-12T17:00:00.000Z",
  "end_at": "2026-12-12T21:00:00.000Z",
  "status": "approved",
  "created_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /room-bookings`

Ask for a room. Booked at once when an administrator asks, else it waits for one. Say who it is for: a borrower, or a name. 404 `not_installed` while the Room bookings plugin isn’t installed.

- **Needs:** A key with `rooms:write`, or a person whose role allows `rooms.use`.
- **Answers:** 201 with [RoomBooking](rest-shapes.md#roombooking).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`BookRoomBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `room_id` | whole number | yes |  |
| `start_at` | time | yes |  |
| `end_at` | time | yes |  |
| `borrower_id` | whole number |  |  |
| `who` | text |  | A name, for somebody who isn’t in the list. At most 120 characters. |
| `purpose` | text |  | At most 200 characters. |

```http
POST /api/v1/room-bookings
{
  "room_id": 1,
  "start_at": "2026-12-12T17:00:00.000Z",
  "end_at": "2026-12-12T21:00:00.000Z",
  "borrower_id": 2,
  "purpose": "Screen test"
}
```

201 Created

```json
{
  "id": 1,
  "room_id": 1,
  "room": "Studio B",
  "borrower_id": 2,
  "who": "Ada Park",
  "purpose": "Screen test",
  "start_at": "2026-12-12T17:00:00.000Z",
  "end_at": "2026-12-12T21:00:00.000Z",
  "status": "approved",
  "created_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /room-bookings/{id}/approve`

Say yes to a room request. 404 `not_installed` while the Room bookings plugin isn’t installed.

- **Needs:** A key with `rooms:manage`, or a person whose role allows `rooms.admin`.
- **Answers:** 200 with [RoomBooking](rest-shapes.md#roombooking).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The room booking. |

```http
POST /api/v1/room-bookings/2/approve
```

200 OK

```json
{
  "id": 2,
  "room_id": 1,
  "room": "Studio B",
  "borrower_id": null,
  "who": "Drama club",
  "purpose": "Rehearsal",
  "start_at": "2026-12-13T17:00:00.000Z",
  "end_at": "2026-12-13T19:00:00.000Z",
  "status": "approved",
  "created_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /room-bookings/{id}/deny`

Turn a room request down. 404 `not_installed` while the Room bookings plugin isn’t installed.

- **Needs:** A key with `rooms:manage`, or a person whose role allows `rooms.admin`.
- **Answers:** 200 with [RoomBooking](rest-shapes.md#roombooking).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The room booking. |

```http
POST /api/v1/room-bookings/3/deny
```

200 OK

```json
{
  "id": 3,
  "room_id": 1,
  "room": "Studio B",
  "borrower_id": null,
  "who": "Chess club",
  "purpose": "Rehearsal",
  "start_at": "2026-12-13T18:00:00.000Z",
  "end_at": "2026-12-13T20:00:00.000Z",
  "status": "denied",
  "created_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /room-bookings/{id}/cancel`

Cancel a room booking. 404 `not_installed` while the Room bookings plugin isn’t installed.

- **Needs:** A key with `rooms:write`, or a person whose role allows `rooms.use`.
- **Answers:** 200 with [RoomBooking](rest-shapes.md#roombooking).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The room booking. |

```http
POST /api/v1/room-bookings/1/cancel
```

200 OK

```json
{
  "id": 1,
  "room_id": 1,
  "room": "Studio B",
  "borrower_id": 2,
  "who": "Ada Park",
  "purpose": "Screen test",
  "start_at": "2026-12-12T17:00:00.000Z",
  "end_at": "2026-12-12T21:00:00.000Z",
  "status": "cancelled",
  "created_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /rooms`

Add a room. 404 `not_installed` while the Room bookings plugin isn’t installed.

- **Needs:** A key with `rooms:manage`, or a person whose role allows `rooms.admin`.
- **Answers:** 201 with [Room](rest-shapes.md#room).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`AddRoomBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text | yes | At most 80 characters. |
| `notes` | text |  | At most 200 characters. |

```http
POST /api/v1/rooms
{ "name": "Studio B", "notes": "White cyc wall." }
```

201 Created

```json
{ "id": 1, "name": "Studio B", "notes": "White cyc wall.", "active": true }
```

### `PATCH /rooms/{id}`

Change a room’s name or notes. What you leave out stays as it is. 404 `not_installed` while the Room bookings plugin isn’t installed.

- **Needs:** A key with `rooms:manage`, or a person whose role allows `rooms.admin`.
- **Answers:** 200 with [Room](rest-shapes.md#room).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The room. |

The body (`UpdateRoomBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text |  | At most 80 characters. |
| `notes` | text |  | At most 200 characters. |

```http
PATCH /api/v1/rooms/2
{ "name": "Edit bay 1", "notes": "Two screens." }
```

200 OK

```json
{ "id": 2, "name": "Edit bay 1", "notes": "Two screens.", "active": true }
```

### `POST /rooms/{id}/in-use`

Take a room out of use, or put it back. 404 `not_installed` while the Room bookings plugin isn’t installed.

- **Needs:** A key with `rooms:manage`, or a person whose role allows `rooms.admin`.
- **Answers:** 200 with [Room](rest-shapes.md#room).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The room. |

The body (`SetRoomInUseBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `in_use` | yes or no | yes |  |

```http
POST /api/v1/rooms/2/in-use
{ "in_use": false }
```

200 OK

```json
{ "id": 2, "name": "Edit bay 1", "notes": "Two screens.", "active": false }
```

### `DELETE /rooms/{id}`

Delete a room nobody ever booked. 404 `not_installed` while the Room bookings plugin isn’t installed.

- **Needs:** A key with `rooms:manage`, or a person whose role allows `rooms.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The room. |

```http
DELETE /api/v1/rooms/2
```

200 OK

```json
{ "message": "Edit bay 1 is deleted." }
```

## Time off and when people can work

Added by the Staffing schedule plugin.

### `GET /time-off/balances`

How many days of vacation everybody has left. 404 `not_installed` while the Staffing schedule plugin isn’t installed.

- **Needs:** A key with `time-off:read`, or a person whose role allows `staffing.admin`.
- **Answers:** 200 with [TimeOffBalances](rest-shapes.md#timeoffbalances).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `year` | whole number |  | This year when left out. |

```http
GET /api/v1/time-off/balances?year=2027
```

200 OK

```json
{
  "year": 2027,
  "balances": [
    { "staff_id": 2, "name": "Jo Lind", "has": null, "taken": 3, "asked": 0, "left": null },
    { "staff_id": 1, "name": "Sam Rivera", "has": null, "taken": 0, "asked": 0, "left": null }
  ]
}
```

### `GET /staff/{id}/availability`

When somebody can work. 404 `not_installed` while the Staffing schedule plugin isn’t installed.

- **Needs:** A key with `schedule:read`, or a person whose role allows `staffing.use`.
- **Answers:** 200 with [WorkTimes](rest-shapes.md#worktimes).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The person on the staff. |

```http
GET /api/v1/staff/2/availability
```

200 OK

```json
{
  "staff_id": 2,
  "times": [
    { "weekday": 1, "start_minute": 540, "end_minute": 1020 },
    { "weekday": 3, "start_minute": 540, "end_minute": 720 }
  ],
  "wish_minutes": 600
}
```

### `POST /staff/{id}/availability`

Say when somebody can work. It takes the place of what they said before. Shifts they have already stay. 404 `not_installed` while the Staffing schedule plugin isn’t installed.

- **Needs:** A key with `schedule:manage`, or a person whose role allows `staffing.admin`.
- **Answers:** 200 with [WorkTimes](rest-shapes.md#worktimes).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The person on the staff. |

The body (`SetWorkTimes`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `times` | list of object | yes | Every time they can work, each week. An empty list: none. At most 100. |
| `times[].weekday` | whole number |  | 1 is Monday, 7 is Sunday. 1 to 7. |
| `times[].start_minute` | whole number |  | Minutes after midnight, in half hours: 540 is 9:00. |
| `times[].end_minute` | whole number |  |  |
| `wish_minutes` | whole number |  | 0 to 4800. |

```http
POST /api/v1/staff/2/availability
{
  "times": [
    { "weekday": 1, "start_minute": 540, "end_minute": 1020 },
    { "weekday": 3, "start_minute": 540, "end_minute": 720 }
  ],
  "wish_minutes": 600
}
```

200 OK

```json
{
  "staff_id": 2,
  "times": [
    { "weekday": 1, "start_minute": 540, "end_minute": 1020 },
    { "weekday": 3, "start_minute": 540, "end_minute": 720 }
  ],
  "wish_minutes": 600
}
```

### `GET /time-off`

List time off. Who is away and who asks to be. For administrators, as the note is. 404 `not_installed` while the Staffing schedule plugin isn’t installed.

- **Needs:** A key with `time-off:read`, or a person whose role allows `staffing.admin`.
- **Answers:** 200 with a list of [TimeOff](rest-shapes.md#timeoff).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `status` | `asked`, `approved`, `declined`, `cancelled` |  | Only these. |
| `staff_id` | whole number |  | Only this person’s. |
| `from` | day |  | Only what goes on to this day or later. |
| `to` | day |  | Only what begins on this day or before. |

```http
GET /api/v1/time-off?status=asked
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "staff_id": 2,
      "name": "Jo Lind",
      "kind": "vacation",
      "from": "2027-01-29",
      "to": "2027-02-02",
      "days": 3,
      "note": "A wedding.",
      "status": "asked",
      "answer": "",
      "asked_at": "2026-12-10T17:00:00.000Z",
      "decided_at": null
    }
  ],
  "next_after": null
}
```

### `GET /time-off/{id}`

One request for time off. 404 `not_installed` while the Staffing schedule plugin isn’t installed.

- **Needs:** A key with `time-off:read`, or a person whose role allows `staffing.admin`.
- **Answers:** 200 with [TimeOff](rest-shapes.md#timeoff).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The request for time off. |

```http
GET /api/v1/time-off/1
```

200 OK

```json
{
  "id": 1,
  "staff_id": 2,
  "name": "Jo Lind",
  "kind": "vacation",
  "from": "2027-01-29",
  "to": "2027-02-02",
  "days": 3,
  "note": "A wedding.",
  "status": "approved",
  "answer": "Have a good time.",
  "asked_at": "2026-12-10T17:00:00.000Z",
  "decided_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /time-off`

Ask for time off. Or write down what was settled: an administrator’s key, with `approved`. 404 `not_installed` while the Staffing schedule plugin isn’t installed.

- **Needs:** A key with `time-off:write`, or a person whose role allows `staffing.use`.
- **Answers:** 201 with [TimeOff](rest-shapes.md#timeoff).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`AskTimeOffBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `staff_id` | whole number |  | Whose; left out, your own. |
| `from` | day | yes | The first day. |
| `to` | day |  | The last day; left out, one day. |
| `kind` | `vacation`, `sick`, `personal`, `school`, `other` |  | What for. |
| `note` | text |  | At most 300 characters. |
| `approved` | yes or no |  | Approve it now. |

```http
POST /api/v1/time-off
{
  "staff_id": 2,
  "kind": "vacation",
  "from": "2027-01-29",
  "to": "2027-02-02",
  "note": "A wedding."
}
```

201 Created

```json
{
  "id": 1,
  "staff_id": 2,
  "name": "Jo Lind",
  "kind": "vacation",
  "from": "2027-01-29",
  "to": "2027-02-02",
  "days": 3,
  "note": "A wedding.",
  "status": "asked",
  "answer": "",
  "asked_at": "2026-12-10T17:00:00.000Z",
  "decided_at": null
}
```

**Another**

```http
POST /api/v1/time-off
{ "staff_id": 2, "kind": "personal", "from": "2027-02-07" }
```

201 Created

```json
{
  "id": 2,
  "staff_id": 2,
  "name": "Jo Lind",
  "kind": "personal",
  "from": "2027-02-07",
  "to": "2027-02-07",
  "days": 0,
  "note": "",
  "status": "asked",
  "answer": "",
  "asked_at": "2026-12-10T17:00:00.000Z",
  "decided_at": null
}
```

### `POST /time-off/{id}/approve`

Approve time off. 404 `not_installed` while the Staffing schedule plugin isn’t installed.

- **Needs:** A key with `time-off:manage`, or a person whose role allows `staffing.admin`.
- **Answers:** 200 with [TimeOff](rest-shapes.md#timeoff).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The request. |

The body (`ApproveTimeOffBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `answer` | text |  | A few words to them. At most 300 characters. |

```http
POST /api/v1/time-off/1/approve
{ "answer": "Have a good time." }
```

200 OK

```json
{
  "id": 1,
  "staff_id": 2,
  "name": "Jo Lind",
  "kind": "vacation",
  "from": "2027-01-29",
  "to": "2027-02-02",
  "days": 3,
  "note": "A wedding.",
  "status": "approved",
  "answer": "Have a good time.",
  "asked_at": "2026-12-10T17:00:00.000Z",
  "decided_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /time-off/{id}/decline`

Decline time off. 404 `not_installed` while the Staffing schedule plugin isn’t installed.

- **Needs:** A key with `time-off:manage`, or a person whose role allows `staffing.admin`.
- **Answers:** 200 with [TimeOff](rest-shapes.md#timeoff).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The request. |

The body (`DeclineTimeOffBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `answer` | text |  | A few words to them. At most 300 characters. |

```http
POST /api/v1/time-off/2/decline
{ "answer": "We count stock that day." }
```

200 OK

```json
{
  "id": 2,
  "staff_id": 2,
  "name": "Jo Lind",
  "kind": "personal",
  "from": "2027-02-07",
  "to": "2027-02-07",
  "days": 0,
  "note": "",
  "status": "declined",
  "answer": "We count stock that day.",
  "asked_at": "2026-12-10T17:00:00.000Z",
  "decided_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /time-off/{id}/cancel`

Take time off back. 404 `not_installed` while the Staffing schedule plugin isn’t installed.

- **Needs:** A key with `time-off:write`, or a person whose role allows `staffing.use`.
- **Answers:** 200 with [TimeOff](rest-shapes.md#timeoff).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The request. |

```http
POST /api/v1/time-off/1/cancel
```

200 OK

```json
{
  "id": 1,
  "staff_id": 2,
  "name": "Jo Lind",
  "kind": "vacation",
  "from": "2027-01-29",
  "to": "2027-02-02",
  "days": 3,
  "note": "A wedding.",
  "status": "cancelled",
  "answer": "Have a good time.",
  "asked_at": "2026-12-10T17:00:00.000Z",
  "decided_at": "2026-12-10T17:00:00.000Z"
}
```

## The staffing schedule

Added by the Staffing schedule plugin: shifts that repeat each week.

### `GET /schedule`

List the published schedule. It repeats each week. 404 `not_installed` while the Staffing schedule plugin isn’t installed.

- **Needs:** A key with `schedule:read`, or a person whose role allows `staffing.use`.
- **Answers:** 200 with a list of [ScheduledShift](rest-shapes.md#scheduledshift).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `staff_id` | whole number |  | Only this person’s. |

```http
GET /api/v1/schedule
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "staff_id": 1,
      "place": "counter",
      "weekday": 2,
      "start_minute": 540,
      "end_minute": 780
    }
  ],
  "next_after": null
}
```

### `POST /schedule`

Put a shift on the schedule. A draft until the schedule is published. 404 `not_installed` while the Staffing schedule plugin isn’t installed.

- **Needs:** A key with `schedule:manage`, or a person whose role allows `staffing.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`AddScheduledShiftBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `staff_id` | whole number | yes |  |
| `place` | text | yes | The place’s key: counter, or a lab’s. At most 20 characters. |
| `weekday` | whole number | yes | 1 is Monday, 7 is Sunday. 1 to 7. |
| `start_minute` | whole number | yes | Minutes after midnight, in half hours: 540 is 9:00. 0 to 1440. |
| `end_minute` | whole number | yes | Minutes after midnight, in half hours: 540 is 9:00. 0 to 1440. |

```http
POST /api/v1/schedule
{ "staff_id": 1, "place": "counter", "weekday": 2, "start_minute": 540, "end_minute": 780 }
```

200 OK

```json
{
  "message": "Added: Sam Rivera, Tuesday 9:00 am to 1:00 pm, The counter. Sam Rivera hasn’t said they’re available for all of 9:00 am to 1:00 pm."
}
```

### `DELETE /schedule/{id}`

Take a shift off the schedule. 404 `not_installed` while the Staffing schedule plugin isn’t installed.

- **Needs:** A key with `schedule:manage`, or a person whose role allows `staffing.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The shift. |

```http
DELETE /api/v1/schedule/1
```

200 OK

```json
{ "message": "Removed." }
```

### `POST /schedule/{id}/give`

Give a shift to somebody else. Refused when they work somewhere else then, or have too many hours. 404 `not_installed` while the Staffing schedule plugin isn’t installed.

- **Needs:** A key with `schedule:manage`, or a person whose role allows `staffing.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The shift. |

The body (`MoveScheduledShiftBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `staff_id` | whole number | yes | Who takes it. |

```http
POST /api/v1/schedule/1/give
{ "staff_id": 2 }
```

200 OK

```json
{ "message": "Jo Lind works Monday 10:00 am to 12:00 pm now, not Sam Rivera." }
```

### `POST /schedule/publish`

Publish the schedule. Everyone sees their shifts. 404 `not_installed` while the Staffing schedule plugin isn’t installed.

- **Needs:** A key with `schedule:manage`, or a person whose role allows `staffing.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

```http
POST /api/v1/schedule/publish
```

200 OK

```json
{ "message": "Published. 1 new shift is on their “Your shifts” now." }
```

## Closed days

Added by the Opening hours and closures plugin.

### `GET /closures`

List the days you are closed. 404 `not_installed` while the Opening hours and closures plugin isn’t installed.

- **Needs:** A key with `hours:read`, or a person whose role allows `hours.use`.
- **Answers:** 200 with a list of [Closure](rest-shapes.md#closure).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |

```http
GET /api/v1/closures
```

200 OK

```json
{
  "data": [
    { "id": 1, "date": "2027-02-08", "from": null, "to": null, "name": "Stocktake" },
    { "id": 2, "date": "2027-02-08", "from": null, "to": null, "name": "Stocktake" }
  ],
  "next_after": null
}
```

### `POST /closures`

Close on a day. When bookings fall on it, it is refused until you send `anyway`. 404 `not_installed` while the Opening hours and closures plugin isn’t installed.

- **Needs:** A key with `hours:manage`, or a person whose role allows `hours.admin`.
- **Answers:** 201 with [Closure](rest-shapes.md#closure).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`AddClosureBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `date` | day | yes |  |
| `name` | text | yes | Why. At most 80 characters. |
| `from` | text |  | Hours and minutes, like 13:30. Left out: all day. At most 5 characters. |
| `to` | text |  | At most 5 characters. |
| `anyway` | yes or no |  | Close though bookings fall on it. |
| `email` | yes or no |  | Tell the people whose bookings move. |

```http
POST /api/v1/closures
{ "date": "2027-02-08", "name": "Stocktake" }
```

201 Created

```json
{ "id": 2, "date": "2027-02-08", "from": null, "to": null, "name": "Stocktake" }
```

### `DELETE /closures/{id}`

Open again on a day. 404 `not_installed` while the Opening hours and closures plugin isn’t installed.

- **Needs:** A key with `hours:manage`, or a person whose role allows `hours.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The closure. |

```http
DELETE /api/v1/closures/2
```

200 OK

```json
{ "message": "Open again that day." }
```

### `POST /back-in-a-moment`

Say on the home page that you are back in a moment. 404 `not_installed` while the Opening hours and closures plugin isn’t installed.

- **Needs:** A key with `hours:write`, or a person whose role allows `hours.use`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`BackInAMomentBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `minutes` | `0`, `5`, `10`, `15`, `20`, `30`, `45`, `60` | yes | 0 takes the line away. |

```http
POST /api/v1/back-in-a-moment
{ "minutes": 15 }
```

200 OK

```json
{ "message": "The home page says you’re back at 9:15 AM, while you’re open." }
```

## Productions

Added by the Productions plugin.

### `GET /productions`

List productions. 404 `not_installed` while the Productions plugin isn’t installed.

- **Needs:** A key with `productions:read`, or a person whose role allows `productions.use`.
- **Answers:** 200 with a list of [Production](rest-shapes.md#production).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `status` | `submitted`, `approved`, `returned`, `withdrawn` |  | Only these. |

```http
GET /api/v1/productions
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "title": "Harbor lights",
      "number": null,
      "borrower_id": 2,
      "starts_on": "2026-12-20",
      "ends_on": "2026-12-22",
      "status": "submitted",
      "note": "",
      "created_at": "2026-12-10T17:00:00.000Z",
      "decided_at": null
    }
  ],
  "next_after": null
}
```

### `GET /productions/{id}`

One production. 404 `not_installed` while the Productions plugin isn’t installed.

- **Needs:** A key with `productions:read`, or a person whose role allows `productions.use`.
- **Answers:** 200 with [Production](rest-shapes.md#production).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The production. |

```http
GET /api/v1/productions/1
```

200 OK

```json
{
  "id": 1,
  "title": "Harbor lights",
  "number": null,
  "borrower_id": 2,
  "starts_on": "2026-12-20",
  "ends_on": "2026-12-22",
  "status": "submitted",
  "note": "",
  "created_at": "2026-12-10T17:00:00.000Z",
  "decided_at": null
}
```

### `POST /productions/{id}/approve`

Approve a production. One with answers that need a look is approved on its page. 404 `not_installed` while the Productions plugin isn’t installed.

- **Needs:** A key with `productions:write`, or a person whose role allows `productions.use`.
- **Answers:** 200 with [Production](rest-shapes.md#production).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The production. |

**Refused, because a key can’t decide**

```http
POST /api/v1/productions/1/approve
```

409 Conflict

```json
{ "error": { "code": "refused", "message": "Only someone who approves productions can do that." } }
```

```http
POST /api/v1/productions/1/approve
```

200 OK

```json
{
  "id": 1,
  "title": "Harbor lights",
  "number": "P-26-4821",
  "borrower_id": 2,
  "starts_on": "2026-12-20",
  "ends_on": "2026-12-22",
  "status": "approved",
  "note": "",
  "created_at": "2026-12-10T17:00:00.000Z",
  "decided_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /productions/{id}/send-back`

Send a production back. 404 `not_installed` while the Productions plugin isn’t installed.

- **Needs:** A key with `productions:write`, or a person whose role allows `productions.use`.
- **Answers:** 200 with [Production](rest-shapes.md#production).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The production. |

The body (`SendProductionBackBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `note` | text | yes | What needs changing. At most 1000 characters. |

```http
POST /api/v1/productions/1/send-back
{ "note": "Add the second location." }
```

200 OK

```json
{
  "id": 1,
  "title": "Harbor lights",
  "number": null,
  "borrower_id": 2,
  "starts_on": "2026-12-20",
  "ends_on": "2026-12-22",
  "status": "returned",
  "note": "Add the second location.",
  "created_at": "2026-12-10T17:00:00.000Z",
  "decided_at": "2026-12-10T17:00:00.000Z"
}
```

## Reports and dashboards

Added by the Reports and dashboards plugin: every figure, over any days, and what people put together from them.

### `GET /reports`

Every report. From the Reports and dashboards plugin (404 while it isn’t installed). In its sections, with what is installed and this role may see.

- **Needs:** A key with `reports:read`, or a person whose role allows `reports`.
- **Answers:** 200 with [ReportSections](rest-shapes.md#reportsections).
- **Refuses with:** 401, 403, 404, 429.

```http
GET /api/v1/reports
```

200 OK

```json
{
  "sections": [
    {
      "key": "bookings",
      "label": "Bookings",
      "reports": [
        {
          "name": "core.bookings",
          "title": "Overview",
          "about": "How many were made, picked up and cancelled, when, and for whom.",
          "starred": false
        },
        {
          "name": "core.returns",
          "title": "Returns and lateness",
          "about": "What came back, how much of it late, and who with.",
          "starred": false
        }
      ]
    },
    {
      "key": "sales",
      "label": "Sales",
      "reports": [
        {
          "name": "pricing.sales",
          "title": "Overview",
          "about": "What was invoiced, to whom, and what still has to be.",
          "starred": false
        },
        {
          "name": "pricing.gear",
          "title": "Income by gear",
          "about": "What earns the most: each model and kit, and each category.",
          "starred": false
        }
      ]
    }
  ]
}
```

`sections` had 10; two are shown. `reports` had 5; two are shown. `reports` had 6; two are shown.

### `GET /report`

One report, over any days. Its figures beside the days before, who and what they are made of, and its lists. 404 `not_installed` while the Reports and dashboards plugin isn’t installed.

- **Needs:** A key with `reports:read`, or a person whose role allows `reports`.
- **Answers:** 200 with [Report](rest-shapes.md#report).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text |  | The report, as in `GET /reports`. |
| `span` | `1`, `7`, `30`, `90`, `365`, `this_month`, `last_month`, `this_quarter`, `last_quarter`, `this_year`, `last_year` |  | Which days. The last 30 when nothing is asked. |
| `from` | day |  | Or the first day, with `to`. |
| `to` | day |  | And the last. |
| `was` | `before`, `year`, `none` |  | What to hold them against. |
| `every` | `day`, `week`, `month`, `quarter`, `year` |  | What a chart counts in. As fits the days when left out. |
| `only` | text |  | Only what belongs to these: `category:3,group:12`, by a `key` from a part’s rows. |
| `figure` | text |  | The figure `drawn` and its parts are about, when it has several. |
| `top` | whole number |  | How many rows each part has at most. 10 when left out, up to 1000. |

```http
GET /api/v1/report?name=core.bookings&span=7&top=3
```

200 OK

```json
{
  "name": "core.bookings",
  "title": "Overview",
  "about": "How many were made, picked up and cancelled, when, and for whom.",
  "section": "bookings",
  "section_label": "Bookings",
  "at": "2026-12-10T17:00:00.000Z",
  "days": {
    "from": "2026-12-04",
    "to": "2026-12-10",
    "words": "last 7 days",
    "dates": "Dec 4 to Dec 10",
    "was": {
      "from": "2026-11-27",
      "to": "2026-12-03",
      "words": "the 7 days before",
      "stretches": [
        { "from": "2026-11-27", "to": "2026-11-27", "say": "Friday, November 27" },
        { "from": "2026-11-28", "to": "2026-11-28", "say": "Saturday, November 28" }
      ]
    },
    "every": "day",
    "stretches": [
      { "from": "2026-12-04", "to": "2026-12-04", "label": "Dec 4", "say": "Friday, December 4" },
      { "from": "2026-12-05", "to": "2026-12-05", "label": "Dec 5", "say": "Saturday, December 5" }
    ]
  },
  "figures": [
    {
      "key": "core.booked",
      "label": "Bookings made",
      "about": "Made in these days, for whenever they are. Cancelled ones aren’t counted.",
      "unit": "number",
      "now": false,
      "section": "bookings",
      "value": 0,
      "shown": "0",
      "was": 0,
      "was_shown": "0",
      "change": null,
      "good": null,
      "series": [0, 0],
      "was_series": [0, 0],
      "by": ["weekday", "hour"]
    },
    {
      "key": "core.picked_up",
      "label": "Bookings picked up",
      "about": "Something was handed over in these days. Each counts once, on the first of them.",
      "unit": "number",
      "now": false,
      "section": "bookings",
      "value": 0,
      "shown": "0",
      "was": 0,
      "was_shown": "0",
      "change": null,
      "good": null,
      "series": [0, 0],
      "was_series": [0, 0],
      "by": ["weekday", "hour"]
    }
  ],
  "drawn": "core.booked",
  "parts": [
    {
      "title": "Picked up by day of the week",
      "figure": "core.picked_up",
      "unit": "number",
      "by": "weekday",
      "by_label": "Day of the week",
      "rows": [],
      "more": null
    },
    {
      "title": "Picked up by hour",
      "figure": "core.picked_up",
      "unit": "number",
      "by": "hour",
      "by_label": "Hour",
      "rows": [],
      "more": null
    },
    {
      "title": "Picked up by group",
      "figure": "core.picked_up",
      "unit": "number",
      "by": "group",
      "by_label": "Group",
      "rows": [],
      "more": null
    },
    {
      "title": "Picked up by borrower",
      "figure": "core.picked_up",
      "unit": "number",
      "by": "borrower",
      "by_label": "Borrower",
      "rows": [],
      "more": null
    }
  ],
  "lists": [],
  "unfinished": null,
  "filters": [
    { "by": "group", "label": "Group", "chosen": null, "options": [] },
    { "by": "borrower", "label": "Borrower", "chosen": null, "options": [] }
  ],
  "currency": "USD"
}
```

`stretches` had 7; two are shown. `stretches` had 7; two are shown. `figures` had 5; two are shown. `series` had 7; two are shown. `was_series` had 7; two are shown. `by` had 8; two are shown. `series` had 7; two are shown. `was_series` had 7; two are shown. `by` had 8; two are shown.

### `GET /report-file`

A report or a dashboard as a PDF or a CSV. In `base64`, as the page’s buttons make it: to keep, or to attach to an email. 404 `not_installed` while the Reports and dashboards plugin isn’t installed.

- **Needs:** A key with `reports:read`, or a person whose role allows `reports`.
- **Answers:** 200 with [Paper](rest-shapes.md#paper).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text |  | The report. Or a dashboard, in `board`. |
| `board` | text |  | The dashboard, as in `GET /dashboards`. |
| `format` | `pdf`, `csv` |  | pdf when left out. |
| `span` | `1`, `7`, `30`, `90`, `365`, `this_month`, `last_month`, `this_quarter`, `last_quarter`, `this_year`, `last_year` |  | Which days. The last 30 when nothing is asked. |
| `from` | day |  | Or the first day, with `to`. |
| `to` | day |  | And the last. |
| `was` | `before`, `year`, `none` |  | What to hold them against. |
| `every` | `day`, `week`, `month`, `quarter`, `year` |  | What a chart counts in. As fits the days when left out. |
| `only` | text |  | Only what belongs to these: `category:3,group:12`, by a `key` from a part’s rows. |

```http
GET /api/v1/report-file?name=core.bookings&format=csv&span=7
```

200 OK

```json
{
  "filename": "bookings-overview.csv",
  "base64": "Qm9va2luZ3M6IE92ZXJ2aWV3DQpEYXlzLExhc3QgNyBkYXlzOiBEZWMgNCB0byBEZWMgMTANCkhlbGQgYWdhaW5zdCxUaGUgNyBkYXlzIGJlZm9yZQ0KQ291bnRlZCwyMDI2LTEyLTEwIDA5OjAwDQoNClRoZSBmaWd1cmVzDQpGaWd1cmUsVmFsdWUsVGhlIDcgZGF5cyBiZWZvcmUsQ2hhbmdlDQpCb29raW5ncyBtYWRlLDAsMCwNCkJvb2tpbmdzIHBpY2tlZCB1cCwwLDAsDQpCb29raW5ncyBjYW5jZWxsZWQsMCwwLA0KTmV2ZXIgcGlja2VkIHVwLDAsMCwNCkJvb2tpbmdzIGFoZWFkIChub3cpLDEwLCwNCg0KQnkgZGF5DQpXaGVuLEJvb2tpbmdzIG1hZGUsQm9va2luZ3MgcGlja2VkIHVwLEJvb2tpbmdzIGNhbmNlbGxlZCxOZXZlciBwaWNrZWQgdXANCiJGcmlkYXksIERlY2VtYmVyIDQiLDAsMCwwLDANCiJTYXR1cmRheSwgRGVjZW1iZXIgNSIsMCwwLDAsMA0KIlN1bmRheSwgRGVjZW1iZXIgNiIsMCwwLDAsMA0KIk1vbmRheSwgRGVjZW1iZXIgNyIsMCwwLDAsMA0KIlR1ZXNkYXksIERlY2VtYmVyIDgiLDAsMCwwLDANCiJXZWRuZXNkYXksIERlY2VtYmVyIDkiLDAsMCwwLDANCiJUaHVyc2RheSwgRGVjZW1iZXIgMTAiLDAsMCwwLDANCg0KUGlja2VkIHVwIGJ5IGRheSBvZiB0aGUgd2Vlaw0KRGF5IG9mIHRoZSB3ZWVrLFZhbHVlDQoNClBpY2tlZCB1cCBieSBob3VyDQpIb3VyLFZhbHVlDQoNClBpY2tlZCB1cCBieSBncm91cA0KR3JvdXAsVmFsdWUNCg0KUGlja2VkIHVwIGJ5IGJvcnJvd2VyDQpCb3Jyb3dlcixWYWx1ZQ0K"
}
```

### `GET /figures`

Every figure there is. What each counts, what it can be told apart by, and the report it is on. 404 `not_installed` while the Reports and dashboards plugin isn’t installed.

- **Needs:** A key with `reports:read`, or a person whose role allows `reports`.
- **Answers:** 200 with [FigureList](rest-shapes.md#figurelist).
- **Refuses with:** 401, 403, 404, 429.

```http
GET /api/v1/figures
```

200 OK

```json
{
  "currency": "USD",
  "figures": [
    {
      "key": "core.booked",
      "label": "Bookings made",
      "about": "Made in these days, for whenever they are. Cancelled ones aren’t counted.",
      "section": "bookings",
      "section_label": "Bookings",
      "unit": "number",
      "average": false,
      "now": false,
      "by": [{ "key": "weekday", "label": "Day of the week" }, { "key": "hour", "label": "Hour" }],
      "report": "core.bookings"
    },
    {
      "key": "core.picked_up",
      "label": "Bookings picked up",
      "about": "Something was handed over in these days. Each counts once, on the first of them.",
      "section": "bookings",
      "section_label": "Bookings",
      "unit": "number",
      "average": false,
      "now": false,
      "by": [{ "key": "weekday", "label": "Day of the week" }, { "key": "hour", "label": "Hour" }],
      "report": "core.bookings"
    }
  ]
}
```

`figures` had 105; two are shown. `by` had 8; two are shown. `by` had 8; two are shown.

### `GET /figure`

One figure, over any days. The number a program or a workflow decides by. `by` also says who or what it is made of. 404 `not_installed` while the Reports and dashboards plugin isn’t installed.

- **Needs:** A key with `reports:read`, or a person whose role allows `reports`.
- **Answers:** 200 with [FigureRead](rest-shapes.md#figureread).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `figure` | text |  | Its `key` in `GET /figures`, like `core.overdue`. |
| `by` | text |  | One of its `by`, like `model`. |
| `span` | `1`, `7`, `30`, `90`, `365`, `this_month`, `last_month`, `this_quarter`, `last_quarter`, `this_year`, `last_year` |  | Which days. The last 30 when nothing is asked. |
| `from` | day |  | Or the first day, with `to`. |
| `to` | day |  | And the last. |
| `was` | `before`, `year`, `none` |  | What to hold them against. |
| `every` | `day`, `week`, `month`, `quarter`, `year` |  | What a chart counts in. As fits the days when left out. |
| `only` | text |  | Only what belongs to these: `category:3,group:12`, by a `key` from a part’s rows. |
| `top` | whole number |  | How many rows each part has at most. 10 when left out, up to 1000. |

```http
GET /api/v1/figure?figure=core.pieces_out&span=30&by=model&top=3
```

200 OK

```json
{
  "key": "core.pieces_out",
  "label": "Pieces handed over",
  "about": "Every piece handed over in these days, and the pieces of counted stock. One that went out twice counts twice.",
  "unit": "number",
  "now": false,
  "section": "gear",
  "value": 0,
  "shown": "0",
  "was": 0,
  "was_shown": "0",
  "change": null,
  "good": null,
  "series": [0, 0],
  "was_series": [0, 0],
  "by": ["weekday", "hour"],
  "currency": "USD",
  "days": {
    "from": "2026-11-11",
    "to": "2026-12-10",
    "words": "last 30 days",
    "dates": "Nov 11 to Dec 10",
    "was": {
      "from": "2026-10-12",
      "to": "2026-11-10",
      "words": "the 30 days before",
      "stretches": [
        { "from": "2026-10-12", "to": "2026-10-12", "say": "Monday, October 12" },
        { "from": "2026-10-13", "to": "2026-10-13", "say": "Tuesday, October 13" }
      ]
    },
    "every": "day",
    "stretches": [
      {
        "from": "2026-11-11",
        "to": "2026-11-11",
        "label": "Nov 11",
        "say": "Wednesday, November 11"
      },
      {
        "from": "2026-11-12",
        "to": "2026-11-12",
        "label": "Nov 12",
        "say": "Thursday, November 12"
      }
    ]
  },
  "part": {
    "title": "Pieces handed over: model",
    "figure": "core.pieces_out",
    "unit": "number",
    "by": "model",
    "by_label": "Model",
    "rows": [],
    "more": null
  }
}
```

`series` had 30; two are shown. `was_series` had 30; two are shown. `by` had 13; two are shown. `stretches` had 30; two are shown. `stretches` had 30; two are shown.

### `POST /reports/star`

Star a report, or take its star off. Starred ones stand on top for the person signed in. 404 `not_installed` while the Reports and dashboards plugin isn’t installed.

- **Needs:** A key with `reports:write`, or a person whose role allows `reports`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`ReportStar`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text | yes | At most 90 characters. |
| `on` | yes or no | yes |  |

```http
POST /api/v1/reports/star
{ "name": "core.bookings", "on": true }
```

200 OK

```json
{ "message": "Starred: Overview stands on top of the reports." }
```

### `GET /dashboards`

The dashboards. The ready-made ones, the shared ones, and the ones of whoever is signed in. 404 `not_installed` while the Reports and dashboards plugin isn’t installed.

- **Needs:** A key with `reports:read`, or a person whose role allows `reports`.
- **Answers:** 200 with [Dashboards](rest-shapes.md#dashboards).
- **Refuses with:** 401, 403, 404, 429.

```http
GET /api/v1/dashboards
```

200 OK

```json
{
  "first": "overview",
  "dashboards": [
    {
      "board": "overview",
      "name": "Overview",
      "about": "How busy it is, what is out, and what is late.",
      "kind": "made",
      "shared": true,
      "first": false,
      "span": "30",
      "was": "before",
      "may_change": false
    },
    {
      "board": "operations",
      "name": "Day to day",
      "about": "What went out and came back, how far ahead people book, and what was late.",
      "kind": "made",
      "shared": true,
      "first": false,
      "span": "30",
      "was": "before",
      "may_change": false
    }
  ]
}
```

`dashboards` had 7; two are shown.

### `GET /dashboard`

One dashboard, with what each widget shows. 404 `not_installed` while the Reports and dashboards plugin isn’t installed.

- **Needs:** A key with `reports:read`, or a person whose role allows `reports`.
- **Answers:** 200 with [DashboardWhole](rest-shapes.md#dashboardwhole).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `board` | text |  | The dashboard, as in `GET /dashboards`. |
| `span` | `1`, `7`, `30`, `90`, `365`, `this_month`, `last_month`, `this_quarter`, `last_quarter`, `this_year`, `last_year` |  | Which days. The last 30 when nothing is asked. |
| `from` | day |  | Or the first day, with `to`. |
| `to` | day |  | And the last. |
| `was` | `before`, `year`, `none` |  | What to hold them against. |
| `every` | `day`, `week`, `month`, `quarter`, `year` |  | What a chart counts in. As fits the days when left out. |
| `only` | text |  | Only what belongs to these: `category:3,group:12`, by a `key` from a part’s rows. |

```http
GET /api/v1/dashboard?board=overview&span=7
```

200 OK

```json
{
  "board": "overview",
  "name": "Overview",
  "about": "How busy it is, what is out, and what is late.",
  "kind": "made",
  "shared": true,
  "first": false,
  "span": "30",
  "was": "before",
  "may_change": false,
  "days": {
    "from": "2026-12-04",
    "to": "2026-12-10",
    "words": "last 7 days",
    "dates": "Dec 4 to Dec 10",
    "was": {
      "from": "2026-11-27",
      "to": "2026-12-03",
      "words": "the 7 days before",
      "stretches": [
        { "from": "2026-11-27", "to": "2026-11-27", "say": "Friday, November 27" },
        { "from": "2026-11-28", "to": "2026-11-28", "say": "Saturday, November 28" }
      ]
    },
    "every": "day",
    "stretches": [
      { "from": "2026-12-04", "to": "2026-12-04", "label": "Dec 4", "say": "Friday, December 4" },
      { "from": "2026-12-05", "to": "2026-12-05", "label": "Dec 5", "say": "Saturday, December 5" }
    ]
  },
  "widgets": [
    {
      "id": "w1",
      "key": "number.core--picked_up",
      "title": "Bookings picked up",
      "size": "quarter",
      "choice": null,
      "text": "",
      "body": {
        "title": "Bookings picked up",
        "number": {
          "value": "0",
          "hint": "Last 7 days",
          "href": "/admin/p/dashboards/report?span=7&name=core.bookings&figure=core.picked_up"
        }
      },
      "failed": false
    },
    {
      "id": "w2",
      "key": "number.core--out_now",
      "title": "Pieces out now",
      "size": "quarter",
      "choice": null,
      "text": "",
      "body": {
        "title": "Pieces out now",
        "number": { "value": "1", "hint": "Now", "href": "/admin/p/dashboards/report?span=7&name=core.use" }
      },
      "failed": false
    }
  ]
}
```

`stretches` had 7; two are shown. `stretches` had 7; two are shown. `widgets` had 8; two are shown.

### `GET /dashboard-widgets`

What a dashboard can hold. 404 `not_installed` while the Reports and dashboards plugin isn’t installed.

- **Needs:** A key with `reports:read`, or a person whose role allows `reports`.
- **Answers:** 200 with [DashboardWidgets](rest-shapes.md#dashboardwidgets).
- **Refuses with:** 401, 403, 404, 429.

```http
GET /api/v1/dashboard-widgets
```

200 OK

```json
{
  "widgets": [
    {
      "key": "number.core--booked",
      "title": "Bookings made",
      "about": "Made in these days, for whenever they are. Cancelled ones aren’t counted.",
      "section": "Bookings",
      "sizes": ["quarter", "sixth", "third", "half"],
      "choices": []
    },
    {
      "key": "over.core--booked",
      "title": "Bookings made over time",
      "about": "Made in these days, for whenever they are. Cancelled ones aren’t counted.",
      "section": "Bookings",
      "sizes": ["half", "third", "full"],
      "choices": [
        { "key": "area", "label": "Area" },
        { "key": "line", "label": "Line" },
        { "key": "bars", "label": "Columns" }
      ]
    }
  ]
}
```

`widgets` had 782; two are shown.

### `POST /dashboards`

Make a dashboard. For the person signed in: an empty one, or a copy. 404 `not_installed` while the Reports and dashboards plugin isn’t installed.

- **Needs:** A key with `reports:write`, or a person whose role allows `reports`.
- **Answers:** 201 with [DashboardWhole](rest-shapes.md#dashboardwhole).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`NewDashboard`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text |  | At most 80 characters. |
| `from` | text |  | The `board` to copy. Empty without it. At most 40 characters. |

**Refused, because a dashboard belongs to a person**

```http
POST /api/v1/dashboards
{ "name": "Mornings" }
```

409 Conflict

```json
{
  "error": {
    "code": "refused",
    "message": "Dashboards belong to a person. Sign in from an app, or use the page."
  }
}
```

```http
POST /api/v1/dashboards
{ "name": "Mornings", "from": "overview" }
```

201 Created

```json
{
  "board": "1",
  "name": "Mornings",
  "about": "How busy it is, what is out, and what is late.",
  "kind": "mine",
  "shared": false,
  "first": false,
  "span": "30",
  "was": "before",
  "may_change": true,
  "days": {
    "from": "2026-11-11",
    "to": "2026-12-10",
    "words": "last 30 days",
    "dates": "Nov 11 to Dec 10",
    "was": {
      "from": "2026-10-12",
      "to": "2026-11-10",
      "words": "the 30 days before",
      "stretches": [
        { "from": "2026-10-12", "to": "2026-10-12", "say": "Monday, October 12" },
        { "from": "2026-10-13", "to": "2026-10-13", "say": "Tuesday, October 13" }
      ]
    },
    "every": "day",
    "stretches": [
      {
        "from": "2026-11-11",
        "to": "2026-11-11",
        "label": "Nov 11",
        "say": "Wednesday, November 11"
      },
      {
        "from": "2026-11-12",
        "to": "2026-11-12",
        "label": "Nov 12",
        "say": "Thursday, November 12"
      }
    ]
  },
  "widgets": [
    {
      "id": "w1",
      "key": "number.core--picked_up",
      "title": "Bookings picked up",
      "size": "quarter",
      "choice": null,
      "text": "",
      "body": {
        "title": "Bookings picked up",
        "number": {
          "value": "0",
          "hint": "Last 30 days",
          "href": "/admin/p/dashboards/report?name=core.bookings&figure=core.picked_up"
        }
      },
      "failed": false
    },
    {
      "id": "w2",
      "key": "number.core--out_now",
      "title": "Pieces out now",
      "size": "quarter",
      "choice": null,
      "text": "",
      "body": {
        "title": "Pieces out now",
        "number": { "value": "1", "hint": "Now", "href": "/admin/p/dashboards/report?name=core.use" }
      },
      "failed": false
    }
  ]
}
```

`stretches` had 30; two are shown. `stretches` had 30; two are shown. `widgets` had 8; two are shown.

### `PATCH /dashboards/{id}`

Rename a dashboard, share it, or choose its days. 404 `not_installed` while the Reports and dashboards plugin isn’t installed.

- **Needs:** A key with `reports:write`, or a person whose role allows `reports`.
- **Answers:** 200 with [DashboardWhole](rest-shapes.md#dashboardwhole).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The dashboard’s number, its `board`. A ready-made one has a name instead: copy it first. |

The body (`DashboardChange`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text |  | At most 80 characters. |
| `about` | text |  | At most 300 characters. |
| `span` | `1`, `7`, `30`, `90`, `365`, `this_month`, `last_month`, `this_quarter`, `last_quarter`, `this_year`, `last_year` |  |  |
| `was` | `before`, `year`, `none` |  |  |
| `shared` | yes or no |  | Everybody who may see reports sees it. |
| `first` | yes or no |  | It opens first for everybody who hasn’t chosen their own: for an administrator. |

```http
PATCH /api/v1/dashboards/1
{ "span": "7", "shared": true }
```

200 OK

```json
{
  "board": "1",
  "name": "Mornings",
  "about": "How busy it is, what is out, and what is late.",
  "kind": "mine",
  "shared": true,
  "first": false,
  "span": "7",
  "was": "before",
  "may_change": true,
  "days": {
    "from": "2026-12-04",
    "to": "2026-12-10",
    "words": "last 7 days",
    "dates": "Dec 4 to Dec 10",
    "was": {
      "from": "2026-11-27",
      "to": "2026-12-03",
      "words": "the 7 days before",
      "stretches": [
        { "from": "2026-11-27", "to": "2026-11-27", "say": "Friday, November 27" },
        { "from": "2026-11-28", "to": "2026-11-28", "say": "Saturday, November 28" }
      ]
    },
    "every": "day",
    "stretches": [
      { "from": "2026-12-04", "to": "2026-12-04", "label": "Dec 4", "say": "Friday, December 4" },
      { "from": "2026-12-05", "to": "2026-12-05", "label": "Dec 5", "say": "Saturday, December 5" }
    ]
  },
  "widgets": [
    {
      "id": "w1",
      "key": "number.core--picked_up",
      "title": "Bookings picked up",
      "size": "quarter",
      "choice": null,
      "text": "",
      "body": {
        "title": "Bookings picked up",
        "number": {
          "value": "0",
          "hint": "Last 7 days",
          "href": "/admin/p/dashboards/report?name=core.bookings&figure=core.picked_up"
        }
      },
      "failed": false
    },
    {
      "id": "w2",
      "key": "number.core--out_now",
      "title": "Pieces out now",
      "size": "quarter",
      "choice": null,
      "text": "",
      "body": {
        "title": "Pieces out now",
        "number": { "value": "1", "hint": "Now", "href": "/admin/p/dashboards/report?name=core.use" }
      },
      "failed": false
    }
  ]
}
```

`stretches` had 7; two are shown. `stretches` had 7; two are shown. `widgets` had 8; two are shown.

### `POST /dashboards/{id}/arrange`

Take one step in arranging a dashboard. Add, move, resize or remove a widget, as on its page. 404 `not_installed` while the Reports and dashboards plugin isn’t installed.

- **Needs:** A key with `reports:write`, or a person whose role allows `reports`.
- **Answers:** 200 with [DashboardWhole](rest-shapes.md#dashboardwhole).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The dashboard’s number, its `board`. A ready-made one has a name instead: copy it first. |

The body (`DashboardStep`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `do` | `add`, `remove`, `earlier`, `later`, `place`, `size`, `choose`, `words` | yes |  |
| `id` | text |  | The widget on this dashboard, for every step but `add`. |
| `key` | text |  | Which one to add. |
| `size` | text |  |  |
| `choice` | text |  |  |
| `text` | text |  |  |
| `before` | text |  | With `place`, the widget to go before. At the end without it. |

```http
POST /api/v1/dashboards/1/arrange
{ "do": "add", "key": "number.core--overdue", "size": "quarter" }
```

200 OK

```json
{
  "board": "1",
  "name": "Mornings",
  "about": "How busy it is, what is out, and what is late.",
  "kind": "mine",
  "shared": true,
  "first": false,
  "span": "7",
  "was": "before",
  "may_change": true,
  "days": {
    "from": "2026-12-04",
    "to": "2026-12-10",
    "words": "last 7 days",
    "dates": "Dec 4 to Dec 10",
    "was": {
      "from": "2026-11-27",
      "to": "2026-12-03",
      "words": "the 7 days before",
      "stretches": [
        { "from": "2026-11-27", "to": "2026-11-27", "say": "Friday, November 27" },
        { "from": "2026-11-28", "to": "2026-11-28", "say": "Saturday, November 28" }
      ]
    },
    "every": "day",
    "stretches": [
      { "from": "2026-12-04", "to": "2026-12-04", "label": "Dec 4", "say": "Friday, December 4" },
      { "from": "2026-12-05", "to": "2026-12-05", "label": "Dec 5", "say": "Saturday, December 5" }
    ]
  },
  "widgets": [
    {
      "id": "w1",
      "key": "number.core--picked_up",
      "title": "Bookings picked up",
      "size": "quarter",
      "choice": null,
      "text": "",
      "body": {
        "title": "Bookings picked up",
        "number": {
          "value": "0",
          "hint": "Last 7 days",
          "href": "/admin/p/dashboards/report?name=core.bookings&figure=core.picked_up"
        }
      },
      "failed": false
    },
    {
      "id": "w2",
      "key": "number.core--out_now",
      "title": "Pieces out now",
      "size": "quarter",
      "choice": null,
      "text": "",
      "body": {
        "title": "Pieces out now",
        "number": { "value": "1", "hint": "Now", "href": "/admin/p/dashboards/report?name=core.use" }
      },
      "failed": false
    }
  ]
}
```

`stretches` had 7; two are shown. `stretches` had 7; two are shown. `widgets` had 9; two are shown.

### `POST /dashboards/first`

Choose the dashboard that opens first. For the person signed in. 404 `not_installed` while the Reports and dashboards plugin isn’t installed.

- **Needs:** A key with `reports:write`, or a person whose role allows `reports`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`DashboardFirst`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `board` | text | yes | Empty goes back to the usual one. At most 40 characters. |

```http
POST /api/v1/dashboards/first
{ "board": "1" }
```

200 OK

```json
{ "message": "Mornings opens first now." }
```

### `DELETE /dashboards/{id}`

Delete a dashboard. The numbers on it belong to the reports and stay. 404 `not_installed` while the Reports and dashboards plugin isn’t installed.

- **Needs:** A key with `reports:write`, or a person whose role allows `reports`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The dashboard’s number, its `board`. A ready-made one has a name instead: copy it first. |

```http
DELETE /api/v1/dashboards/1
```

200 OK

```json
{ "message": "Mornings is deleted." }
```

### `GET /goals`

The goals, and how each stands. 404 `not_installed` while the Reports and dashboards plugin isn’t installed.

- **Needs:** A key with `reports:read`, or a person whose role allows `reports`.
- **Answers:** 200 with [Goals](rest-shapes.md#goals).
- **Refuses with:** 401, 403, 404, 429.

```http
GET /api/v1/goals
```

200 OK

```json
{
  "goals": [
    {
      "id": 1,
      "figure": "core.picked_up",
      "label": "Bookings picked up",
      "every": "month",
      "period": "December 2026",
      "target": 40,
      "target_shown": "40",
      "most": false,
      "value": 0,
      "shown": "0",
      "state": "behind",
      "words": "Behind: 40 to go. December 2026"
    }
  ]
}
```

### `POST /goals`

Set a goal. One for each figure and stretch: setting it again changes the number. 404 `not_installed` while the Reports and dashboards plugin isn’t installed.

- **Needs:** A key with `reports:manage`, or a person whose role allows `dashboards.admin`.
- **Answers:** 201 with [Goal](rest-shapes.md#goal).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`NewGoal`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `figure` | text | yes | Its `key` in `GET /figures`, like `core.picked_up`. At most 90 characters. |
| `every` | `month`, `quarter`, `year` | yes | When it starts again. |
| `target` | anything | yes | Money in whole cents, a share in percent. |
| `most` | yes or no |  | Stay under it. |

```http
POST /api/v1/goals
{ "figure": "core.picked_up", "every": "month", "target": 40 }
```

201 Created

```json
{
  "id": 1,
  "figure": "core.picked_up",
  "label": "Bookings picked up",
  "every": "month",
  "period": "December 2026",
  "target": 40,
  "target_shown": "40",
  "most": false,
  "value": 0,
  "shown": "0",
  "state": "behind",
  "words": "Behind: 40 to go. December 2026"
}
```

### `DELETE /goals/{id}`

Take a goal away. 404 `not_installed` while the Reports and dashboards plugin isn’t installed.

- **Needs:** A key with `reports:manage`, or a person whose role allows `dashboards.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The goal. |

```http
DELETE /api/v1/goals/1
```

200 OK

```json
{ "message": "The goal is gone. The figure stays as it is." }
```

## Alerts and scheduled reports

Added by the same plugin: being told when a figure crosses a line, and reports sent by themselves.

### `GET /figure-alerts`

The alerts on figures. The ones the person signed in set or gets; all of them for an administrator and a key. 404 `not_installed` while the Reports and dashboards plugin isn’t installed.

- **Needs:** A key with `reports:read`, or a person whose role allows `reports`.
- **Answers:** 200 with [FigureAlerts](rest-shapes.md#figurealerts).
- **Refuses with:** 401, 403, 404, 429.

```http
GET /api/v1/figure-alerts
```

200 OK

```json
{
  "alerts": [
    {
      "id": 1,
      "figure": "core.overdue",
      "words": "Overdue now is above 5",
      "how": "above",
      "than": 5,
      "span": "30",
      "was": "before",
      "state": "pending",
      "value": null,
      "note": "",
      "since": null,
      "checked_at": null,
      "tells": [1]
    }
  ]
}
```

### `POST /figure-alerts`

Be told when a figure crosses a line. It counts with the rights of the person who sets it, speaks once when the line is crossed, and raises `figure_alert`, which a workflow can start from. 404 `not_installed` while the Reports and dashboards plugin isn’t installed.

- **Needs:** A key with `reports:write`, or a person whose role allows `reports`.
- **Answers:** 201 with [FigureAlert](rest-shapes.md#figurealert).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`NewFigureAlert`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `figure` | text | yes | Its `key` in `GET /figures`, like `core.picked_up`. At most 90 characters. |
| `how` | `above`, `below`, `rises`, `falls` | yes | above and below: the figure itself. rises and falls: its change, in percent. |
| `than` | anything | yes | Money in whole cents, a share in percent. |
| `span` | `1`, `7`, `30`, `90`, `365`, `this_month`, `last_month`, `this_quarter`, `last_quarter`, `this_year`, `last_year` |  | The days it is counted over. 30 when left out. |
| `was` | `before`, `year` |  | What a change is held against. |
| `to` | list of whole number |  | Members of staff to tell: for an administrator. You, when left out. |

```http
POST /api/v1/figure-alerts
{ "figure": "core.overdue", "how": "above", "than": 5 }
```

201 Created

```json
{
  "id": 1,
  "figure": "core.overdue",
  "words": "Overdue now is above 5",
  "how": "above",
  "than": 5,
  "span": "30",
  "was": "before",
  "state": "pending",
  "value": null,
  "note": "",
  "since": null,
  "checked_at": null,
  "tells": [1]
}
```

### `POST /figure-alerts/{id}/pause`

Pause an alert. 404 `not_installed` while the Reports and dashboards plugin isn’t installed.

- **Needs:** A key with `reports:write`, or a person whose role allows `reports`.
- **Answers:** 200 with [FigureAlert](rest-shapes.md#figurealert).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The alert. |

```http
POST /api/v1/figure-alerts/1/pause
```

200 OK

```json
{
  "id": 1,
  "figure": "core.overdue",
  "words": "Overdue now is above 5",
  "how": "above",
  "than": 5,
  "span": "30",
  "was": "before",
  "state": "paused",
  "value": null,
  "note": "",
  "since": null,
  "checked_at": null,
  "tells": [1]
}
```

### `POST /figure-alerts/{id}/resume`

Turn an alert on again. It begins afresh. 404 `not_installed` while the Reports and dashboards plugin isn’t installed.

- **Needs:** A key with `reports:write`, or a person whose role allows `reports`.
- **Answers:** 200 with [FigureAlert](rest-shapes.md#figurealert).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The alert. |

```http
POST /api/v1/figure-alerts/1/resume
```

200 OK

```json
{
  "id": 1,
  "figure": "core.overdue",
  "words": "Overdue now is above 5",
  "how": "above",
  "than": 5,
  "span": "30",
  "was": "before",
  "state": "pending",
  "value": null,
  "note": "",
  "since": null,
  "checked_at": null,
  "tells": [1]
}
```

### `DELETE /figure-alerts/{id}`

Take an alert away. Answers how it was. 404 `not_installed` while the Reports and dashboards plugin isn’t installed.

- **Needs:** A key with `reports:write`, or a person whose role allows `reports`.
- **Answers:** 200 with [FigureAlert](rest-shapes.md#figurealert).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The alert. |

```http
DELETE /api/v1/figure-alerts/1
```

200 OK

```json
{
  "id": 1,
  "figure": "core.overdue",
  "words": "Overdue now is above 5",
  "how": "above",
  "than": 5,
  "span": "30",
  "was": "before",
  "state": "pending",
  "value": null,
  "note": "",
  "since": null,
  "checked_at": null,
  "tells": [1]
}
```

### `GET /report-sends`

The reports that are sent by themselves. 404 `not_installed` while the Reports and dashboards plugin isn’t installed.

- **Needs:** A key with `reports:manage`, or a person whose role allows `dashboards.admin`.
- **Answers:** 200 with [ReportSends](rest-shapes.md#reportsends).
- **Refuses with:** 401, 403, 404, 429.

```http
GET /api/v1/report-sends
```

200 OK

```json
{
  "sends": [
    {
      "id": 1,
      "what": "report/core.bookings",
      "title": "Overview",
      "format": "pdf",
      "span": "7",
      "freq": "weekly",
      "weekday": 1,
      "monthday": 1,
      "hour": 7,
      "to": [1],
      "on": true
    }
  ],
  "sendable": [
    { "what": "board/overview", "label": "Overview", "group": "Dashboards" },
    { "what": "board/operations", "label": "Day to day", "group": "Dashboards" }
  ]
}
```

`sendable` had 44; two are shown.

### `POST /report-sends`

Send a report every day, week or month. By email to staff, each with what they may see themselves. 404 `not_installed` while the Reports and dashboards plugin isn’t installed.

- **Needs:** A key with `reports:manage`, or a person whose role allows `dashboards.admin`.
- **Answers:** 201 with [ReportSend](rest-shapes.md#reportsend).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`NewReportSend`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `what` | text | yes | At most 100 characters. |
| `format` | `pdf`, `csv` |  |  |
| `span` | `1`, `7`, `30`, `90`, `365`, `this_month`, `last_month`, `this_quarter`, `last_quarter`, `this_year`, `last_year` |  | The last 7 days when left out. |
| `freq` | `daily`, `weekly`, `monthly` | yes |  |
| `weekday` | whole number |  | Weekly: 1 is Monday. 1 to 7. |
| `monthday` | whole number |  | Monthly. 1 to 28. |
| `hour` | whole number | yes | 0 to 23. |
| `to` | list of whole number | yes | The members of staff. |

```http
POST /api/v1/report-sends
{
  "what": "report/core.bookings",
  "format": "pdf",
  "span": "7",
  "freq": "weekly",
  "weekday": 1,
  "hour": 7,
  "to": [1]
}
```

201 Created

```json
{
  "id": 1,
  "what": "report/core.bookings",
  "title": "Overview",
  "format": "pdf",
  "span": "7",
  "freq": "weekly",
  "weekday": 1,
  "monthday": 1,
  "hour": 7,
  "to": [1],
  "on": true
}
```

### `POST /report-sends/{id}/send`

Send one now. Once a minute at most. 404 `not_installed` while the Reports and dashboards plugin isn’t installed.

- **Needs:** A key with `reports:manage`, or a person whose role allows `dashboards.admin`.
- **Answers:** 200 with [ReportSend](rest-shapes.md#reportsend).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The scheduled report. |

```http
POST /api/v1/report-sends/1/send
```

200 OK

```json
{
  "id": 1,
  "what": "report/core.bookings",
  "title": "Overview",
  "format": "pdf",
  "span": "7",
  "freq": "weekly",
  "weekday": 1,
  "monthday": 1,
  "hour": 7,
  "to": [1],
  "on": true
}
```

### `POST /report-sends/{id}/pause`

Pause one. 404 `not_installed` while the Reports and dashboards plugin isn’t installed.

- **Needs:** A key with `reports:manage`, or a person whose role allows `dashboards.admin`.
- **Answers:** 200 with [ReportSend](rest-shapes.md#reportsend).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The scheduled report. |

```http
POST /api/v1/report-sends/1/pause
```

200 OK

```json
{
  "id": 1,
  "what": "report/core.bookings",
  "title": "Overview",
  "format": "pdf",
  "span": "7",
  "freq": "weekly",
  "weekday": 1,
  "monthday": 1,
  "hour": 7,
  "to": [1],
  "on": false
}
```

### `POST /report-sends/{id}/resume`

Turn one on again. 404 `not_installed` while the Reports and dashboards plugin isn’t installed.

- **Needs:** A key with `reports:manage`, or a person whose role allows `dashboards.admin`.
- **Answers:** 200 with [ReportSend](rest-shapes.md#reportsend).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The scheduled report. |

```http
POST /api/v1/report-sends/1/resume
```

200 OK

```json
{
  "id": 1,
  "what": "report/core.bookings",
  "title": "Overview",
  "format": "pdf",
  "span": "7",
  "freq": "weekly",
  "weekday": 1,
  "monthday": 1,
  "hour": 7,
  "to": [1],
  "on": true
}
```

### `DELETE /report-sends/{id}`

Take one away. Answers how it was. What was sent stays sent. 404 `not_installed` while the Reports and dashboards plugin isn’t installed.

- **Needs:** A key with `reports:manage`, or a person whose role allows `dashboards.admin`.
- **Answers:** 200 with [ReportSend](rest-shapes.md#reportsend).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The scheduled report. |

```http
DELETE /api/v1/report-sends/1
```

200 OK

```json
{
  "id": 1,
  "what": "report/core.bookings",
  "title": "Overview",
  "format": "pdf",
  "span": "7",
  "freq": "weekly",
  "weekday": 1,
  "monthday": 1,
  "hour": 7,
  "to": [1],
  "on": true
}
```

## Workflows

Added by the Workflows plugin: what starts them, their steps and how each run went.

### `GET /workflows`

Every workflow. From the Workflows plugin (404 while it isn’t installed).

- **Needs:** A key with `workflows:read`, or a person whose role allows `workflows.use`.
- **Answers:** 200 with a list of [Workflow](rest-shapes.md#workflow).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `status` | `draft`, `active`, `paused`, `archived` |  | Only these. Archived ones come only when asked for. |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `updated_since` | time |  | Only records changed at or after this time, ISO 8601 with a time zone (2026-12-10T09:00:00Z), for incremental sync: note the time before the first page, read every page, and pass that time next run. Deleted records aren’t listed here: `/deleted` lists them. |

```http
GET /api/v1/workflows
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "name": "Close early",
      "about": "Asks first, then tells the next shift.",
      "status": "draft",
      "starts": "hand",
      "steps": 2,
      "version": null,
      "changed": true,
      "paused_why": "",
      "acts_as": null,
      "next_at": null,
      "created_at": "2026-12-10T17:00:00.000Z",
      "updated_at": "2026-12-10T17:00:00.000Z"
    }
  ],
  "next_after": null
}
```

### `GET /workflows/{id}`

One workflow, with its draft. 404 `not_installed` while the Workflows plugin isn’t installed.

- **Needs:** A key with `workflows:read`, or a person whose role allows `workflows.use`.
- **Answers:** 200 with [WorkflowWhole](rest-shapes.md#workflowwhole).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The workflow. |

```http
GET /api/v1/workflows/1
```

200 OK

```json
{
  "id": 1,
  "name": "Close early",
  "about": "Asks first, then tells the next shift.",
  "status": "active",
  "starts": "hand",
  "steps": 2,
  "version": 1,
  "changed": false,
  "paused_why": "",
  "acts_as": 1,
  "next_at": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "updated_at": "2026-12-10T17:00:00.000Z",
  "rev": 0,
  "tell": "both",
  "draft": {
    "trigger": { "kind": "hand", "set": { "who": "staff" } },
    "steps": [
      {
        "id": "s1",
        "kind": "ask",
        "set": { "who": "admins", "title": "Close early today?", "n": "2", "unit": "hours" },
        "arms": [
          {
            "key": "yes",
            "steps": [
              {
                "id": "s2",
                "kind": "op:addShiftNote",
                "set": { "text": "We close early today, says {{s1.by}}." }
              }
            ]
          },
          { "key": "no", "steps": [] },
          { "key": "late", "steps": [] }
        ]
      }
    ],
    "next": 3
  },
  "published": {
    "trigger": { "kind": "hand", "set": { "who": "staff" } },
    "steps": [
      {
        "id": "s1",
        "kind": "ask",
        "set": { "who": "admins", "title": "Close early today?", "n": "2", "unit": "hours" },
        "arms": [
          {
            "key": "yes",
            "steps": [
              {
                "id": "s2",
                "kind": "op:addShiftNote",
                "set": { "text": "We close early today, says {{s1.by}}." }
              }
            ]
          },
          { "key": "no", "steps": [] },
          { "key": "late", "steps": [] }
        ]
      }
    ],
    "next": 3
  },
  "not_ready": []
}
```

### `POST /workflows`

Make a workflow. A draft: it does nothing until a person publishes it. Empty, from a ready-made one, or as you send it. 404 `not_installed` while the Workflows plugin isn’t installed.

- **Needs:** A key with `workflows:write`, or a person whose role allows `workflows.use`.
- **Answers:** 201 with [WorkflowWhole](rest-shapes.md#workflowwhole).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`NewWorkflow`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text | yes | At most 100 characters. |
| `about` | text |  | What it is for. At most 500 characters. |
| `template` | text |  | The `id` of a ready-made one to begin with. |
| `draft` | object |  | Or the whole drawing. A template’s place is taken by it. |
| `draft.trigger` | object |  |  |
| `draft.steps` | list of object |  |  |
| `draft.next` | whole number |  | The number the next new step gets. |

```http
POST /api/v1/workflows
{
  "name": "Close early",
  "about": "Asks first, then tells the next shift.",
  "draft": {
    "trigger": { "kind": "hand", "set": { "who": "staff" } },
    "steps": [
      {
        "id": "s1",
        "kind": "ask",
        "set": { "who": "admins", "title": "Close early today?", "n": "2", "unit": "hours" },
        "arms": [
          {
            "key": "yes",
            "steps": [
              {
                "id": "s2",
                "kind": "op:addShiftNote",
                "set": { "text": "We close early today, says {{s1.by}}." }
              }
            ]
          },
          { "key": "no", "steps": [] },
          { "key": "late", "steps": [] }
        ]
      }
    ]
  }
}
```

201 Created, with the [WorkflowWhole](rest-shapes.md#workflowwhole) as it is now, like [`GET /workflows/{id}`](#get-workflowsid).

### `PATCH /workflows/{id}`

Change a workflow’s draft, name or purpose. What runs is the published version, and it stays as it is. A changed draft can be undone on its page. 404 `not_installed` while the Workflows plugin isn’t installed.

- **Needs:** A key with `workflows:write`, or a person whose role allows `workflows.use`.
- **Answers:** 200 with [WorkflowWhole](rest-shapes.md#workflowwhole).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The workflow. |

The body (`WorkflowChange`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `name` | text |  | At most 100 characters. |
| `about` | text |  | At most 500 characters. |
| `tell` | `both`, `bell`, `email`, `none` |  | Who hears when it fails: a notice, an email, both or neither. |
| `draft` | object |  | `trigger`: its `kind`, its boxes in `set`, and `only` for “Only when”. `steps`: each with an `id` like s1, its `kind`, its boxes in `set`, and `arms` (each a `key`, a `label`, `when` and its own `steps`) when it branches. A value goes into a box as {{trigger.id}} or {{s1.name}}. |
| `draft.trigger` | object |  |  |
| `draft.steps` | list of object |  |  |
| `draft.next` | whole number |  | The number the next new step gets. |
| `rev` | whole number |  | The `rev` you changed. Needed with `draft`. |

```http
PATCH /api/v1/workflows/1
{ "tell": "both" }
```

200 OK, with the [WorkflowWhole](rest-shapes.md#workflowwhole) as it is now, like [`GET /workflows/{id}`](#get-workflowsid).

### `POST /workflows/{id}/publish`

Publish a draft and turn it on. For a person signed in from an app: the workflow acts as them from now on. A key is nobody, so it is refused. 404 `not_installed` while the Workflows plugin isn’t installed.

- **Needs:** A key with `workflows:manage`, or a person whose role allows `workflows.admin`.
- **Answers:** 200 with [WorkflowWhole](rest-shapes.md#workflowwhole).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The workflow. |

The body (`WorkflowNote`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `rev` | whole number | yes | The `rev` of the draft that was looked at. When somebody changed it since, it is refused. |
| `note` | text |  | What changed in this version. At most 300 characters. |

**Refused, because a workflow acts as whoever publishes it**

```http
POST /api/v1/workflows/1/publish
{ "rev": 0 }
```

409 Conflict

```json
{
  "error": {
    "code": "refused",
    "message": "Only a person can publish a workflow, since it acts as them. Do it signed in from an app, or on the page."
  }
}
```

```http
POST /api/v1/workflows/1/publish
{ "rev": 0, "note": "First version" }
```

200 OK, with the [WorkflowWhole](rest-shapes.md#workflowwhole) as it is now, like [`GET /workflows/{id}`](#get-workflowsid).

### `POST /workflows/{id}/pause`

Turn a workflow off. Nothing starts, and a run that is under way waits until it is on again. 404 `not_installed` while the Workflows plugin isn’t installed.

- **Needs:** A key with `workflows:manage`, or a person whose role allows `workflows.admin`.
- **Answers:** 200 with [WorkflowWhole](rest-shapes.md#workflowwhole).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The workflow. |

```http
POST /api/v1/workflows/1/pause
```

200 OK, with the [WorkflowWhole](rest-shapes.md#workflowwhole) as it is now, like [`GET /workflows/{id}`](#get-workflowsid).

### `POST /workflows/{id}/resume`

Turn a workflow on again. As it was published, acting as whoever published it. 404 `not_installed` while the Workflows plugin isn’t installed.

- **Needs:** A key with `workflows:manage`, or a person whose role allows `workflows.admin`.
- **Answers:** 200 with [WorkflowWhole](rest-shapes.md#workflowwhole).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The workflow. |

```http
POST /api/v1/workflows/1/resume
```

200 OK, with the [WorkflowWhole](rest-shapes.md#workflowwhole) as it is now, like [`GET /workflows/{id}`](#get-workflowsid).

### `POST /workflows/{id}/archive`

Archive a workflow. Off, out of the list, and its runs that weren’t over are stopped. 404 `not_installed` while the Workflows plugin isn’t installed.

- **Needs:** A key with `workflows:manage`, or a person whose role allows `workflows.admin`.
- **Answers:** 200 with [WorkflowWhole](rest-shapes.md#workflowwhole).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The workflow. |

```http
POST /api/v1/workflows/1/archive
```

200 OK, with the [WorkflowWhole](rest-shapes.md#workflowwhole) as it is now, like [`GET /workflows/{id}`](#get-workflowsid).

**And away for good**

```http
POST /api/v1/workflows/1/archive
```

200 OK, with the [WorkflowWhole](rest-shapes.md#workflowwhole) as it is now, like [`GET /workflows/{id}`](#get-workflowsid).

### `POST /workflows/{id}/restore`

Bring an archived workflow back. It comes back turned off. 404 `not_installed` while the Workflows plugin isn’t installed.

- **Needs:** A key with `workflows:manage`, or a person whose role allows `workflows.admin`.
- **Answers:** 200 with [WorkflowWhole](rest-shapes.md#workflowwhole).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The workflow. |

```http
POST /api/v1/workflows/1/restore
```

200 OK, with the [WorkflowWhole](rest-shapes.md#workflowwhole) as it is now, like [`GET /workflows/{id}`](#get-workflowsid).

### `DELETE /workflows/{id}`

Delete an archived workflow. With its versions and its runs, for good. Answers how it was. 404 `not_installed` while the Workflows plugin isn’t installed.

- **Needs:** A key with `workflows:manage`, or a person whose role allows `workflows.admin`.
- **Answers:** 200 with [WorkflowWhole](rest-shapes.md#workflowwhole).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The workflow. |

```http
DELETE /api/v1/workflows/1
```

200 OK, with the [WorkflowWhole](rest-shapes.md#workflowwhole) as it is now, like [`GET /workflows/{id}`](#get-workflowsid).

### `GET /workflows/{id}/versions`

What was published before. The newest first. 404 `not_installed` while the Workflows plugin isn’t installed.

- **Needs:** A key with `workflows:read`, or a person whose role allows `workflows.use`.
- **Answers:** 200 with [WorkflowVersions](rest-shapes.md#workflowversions).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The workflow. |

```http
GET /api/v1/workflows/1/versions
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "number": 1,
      "note": "First version",
      "published_by": 1,
      "at": "2026-12-10T17:00:00.000Z",
      "live": true
    }
  ]
}
```

### `POST /workflows/{id}/take-version`

Put an earlier version in place of the draft. It runs only once it is published. 404 `not_installed` while the Workflows plugin isn’t installed.

- **Needs:** A key with `workflows:write`, or a person whose role allows `workflows.use`.
- **Answers:** 200 with [WorkflowWhole](rest-shapes.md#workflowwhole).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The workflow. |

The body (`WorkflowVersionChoice`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `version` | whole number | yes | The `number` of the version. |

```http
POST /api/v1/workflows/1/take-version
{ "version": 1 }
```

200 OK, with the [WorkflowWhole](rest-shapes.md#workflowwhole) as it is now, like [`GET /workflows/{id}`](#get-workflowsid).

### `POST /workflows/{id}/secret`

A new secret for the address another system posts to. The one before stops working at once. It is said this once, and never kept: only its fingerprint is. For one that is published, only somebody who may do all it does gets a new one, signed in from an app: whoever has the secret makes it act as its publisher. 404 `not_installed` while the Workflows plugin isn’t installed.

- **Needs:** A key with `workflows:manage`, or a person whose role allows `workflows.admin`.
- **Answers:** 201 with [WorkflowSecret](rest-shapes.md#workflowsecret).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The workflow. |

```http
POST /api/v1/workflows/1/secret
```

201 Created

```json
{ "address": "https://gear.example.org/in/workflows/start?w=1", "secret": "wf_…" }
```

### `POST /workflows/{id}/try`

Try a draft. For a person signed in from an app, with what they may see. It reads for real and changes, sends and calls nothing: it says what each step would do. 404 `not_installed` while the Workflows plugin isn’t installed.

- **Needs:** A key with `workflows:write`, or a person whose role allows `workflows.use`.
- **Answers:** 200 with [WorkflowTry](rest-shapes.md#workflowtry).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The workflow. |

```http
POST /api/v1/workflows/1/try
```

200 OK

```json
{
  "starts": true,
  "why": [],
  "end": "It got to its end.",
  "sum": "It would ask every administrator “Close early today?” and leave a note for the next person.",
  "steps": [
    {
      "step": "s1",
      "title": "Ask a person",
      "how": "would",
      "says": "Would ask every administrator “Close early today?” and wait. Here it goes on as if the answer were yes.",
      "would": {
        "kind": "question",
        "to": ["every administrator"],
        "title": "Close early today?",
        "text": "",
        "paper": null
      }
    },
    {
      "step": "s2",
      "title": "Leave a note for the next person",
      "how": "would",
      "says": "Would do it: leave a note for the next person.",
      "would": {
        "kind": "change",
        "to": [],
        "title": "Leave a note for the next person",
        "text": "",
        "paper": null
      }
    }
  ]
}
```

### `POST /workflows/{id}/start`

Start a workflow by hand. For one that is on and starts “By hand”, or on a schedule: that one runs once more, before its time, for a key with `workflows:manage`. It goes on within a minute. Send an `Idempotency-Key`, so a call that is made twice starts it once. 404 `not_installed` while the Workflows plugin isn’t installed.

- **Needs:** A key with `workflows:write`, or a person whose role allows `workflows.use`.
- **Answers:** 201 with [WorkflowRunWhole](rest-shapes.md#workflowrunwhole).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The workflow. |

The body (`WorkflowStart`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `answers` | object |  | What it asks first, by the key each question has in `asks`. |
| `kind` | text |  | What it is about, for one whose button stands on such a page: `booking`, `item`, `invoice` and so on. At most 40 characters. |
| `record_id` | whole number |  | And which. |

```http
POST /api/v1/workflows/1/start
```

201 Created

```json
{
  "id": 1,
  "workflow_id": 1,
  "workflow": "Close early",
  "version": 1,
  "status": "queued",
  "starts": "hand",
  "about": null,
  "started_by": null,
  "parent_run_id": null,
  "error": "",
  "created_at": "2026-12-10T17:00:00.000Z",
  "ended_at": null,
  "wake_at": null,
  "trigger": { "id": null, "form": {} },
  "steps": []
}
```

### `GET /workflow-runs`

How runs went. Kept for 90 days, and the ones that didn’t start for 7. 404 `not_installed` while the Workflows plugin isn’t installed.

- **Needs:** A key with `workflows:read`, or a person whose role allows `workflows.use`.
- **Answers:** 200 with a list of [WorkflowRun](rest-shapes.md#workflowrun).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `workflow_id` | whole number |  | Only this workflow’s. |
| `status` | `queued`, `running`, `waiting`, `asked`, `done`, `failed`, `cancelled`, `unsure`, `skipped` |  | Only these. The ones that didn’t start (`skipped`) come only when asked for. |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |

```http
GET /api/v1/workflow-runs?workflow_id=1
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "workflow_id": 1,
      "workflow": "Close early",
      "version": 1,
      "status": "queued",
      "starts": "hand",
      "about": null,
      "started_by": null,
      "parent_run_id": null,
      "error": "",
      "created_at": "2026-12-10T17:00:00.000Z",
      "ended_at": null,
      "wake_at": null
    }
  ],
  "next_after": null
}
```

### `GET /workflow-runs/{id}`

One run, step by step. The first 1,000 steps. 404 `not_installed` while the Workflows plugin isn’t installed.

- **Needs:** A key with `workflows:read`, or a person whose role allows `workflows.use`.
- **Answers:** 200 with [WorkflowRunWhole](rest-shapes.md#workflowrunwhole).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The run. |

```http
GET /api/v1/workflow-runs/1
```

200 OK

```json
{
  "id": 1,
  "workflow_id": 1,
  "workflow": "Close early",
  "version": 1,
  "status": "asked",
  "starts": "hand",
  "about": null,
  "started_by": null,
  "parent_run_id": null,
  "error": "",
  "created_at": "2026-12-10T17:00:00.000Z",
  "ended_at": null,
  "wake_at": "2026-12-10T19:00:00.000Z",
  "trigger": { "id": null, "form": {} },
  "steps": [
    {
      "id": 1,
      "step": "s1",
      "kind": "ask",
      "title": "Ask a person",
      "turn": "",
      "status": "asked",
      "error": "",
      "input": { "who": "admins", "title": "Close early today?", "n": 2, "unit": "hours" },
      "output": null,
      "began_at": "2026-12-10T17:00:00.000Z",
      "ended_at": null
    }
  ]
}
```

### `POST /workflow-runs/{id}/answer`

Answer what a workflow asks. For a person signed in from an app whom it asked. The first answer counts. It goes on within a minute. 404 `not_installed` while the Workflows plugin isn’t installed.

- **Needs:** A key with `workflows:write`, or a person whose role allows `workflows.use`.
- **Answers:** 200 with [WorkflowRunWhole](rest-shapes.md#workflowrunwhole).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The run. |

The body (`WorkflowAnswer`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `step_id` | whole number | yes | The `id` of the step whose status is `asked`. |
| `answer` | `yes`, `no` | yes |  |
| `note` | text |  | At most 500 characters. |

```http
POST /api/v1/workflow-runs/1/answer
{ "step_id": 1, "answer": "yes", "note": "It is snowing." }
```

200 OK, with the [WorkflowRunWhole](rest-shapes.md#workflowrunwhole) as it is now, like [`GET /workflow-runs/{id}`](#get-workflow-runsid).

### `POST /workflow-runs/{id}/stop`

Stop a run. What it did before stays done. 404 `not_installed` while the Workflows plugin isn’t installed.

- **Needs:** A key with `workflows:manage`, or a person whose role allows `workflows.admin`.
- **Answers:** 200 with [WorkflowRunWhole](rest-shapes.md#workflowrunwhole).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The run. |

```http
POST /api/v1/workflow-runs/4/stop
```

200 OK, with the [WorkflowRunWhole](rest-shapes.md#workflowrunwhole) as it is now, like [`GET /workflow-runs/{id}`](#get-workflow-runsid).

### `POST /workflow-runs/{id}/retry`

Go on with a run that failed. From the step that failed. What came before it isn’t done again. It goes on within a minute. 404 `not_installed` while the Workflows plugin isn’t installed.

- **Needs:** A key with `workflows:manage`, or a person whose role allows `workflows.admin`.
- **Answers:** 200 with [WorkflowRunWhole](rest-shapes.md#workflowrunwhole).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The run. |

```http
POST /api/v1/workflow-runs/2/retry
```

200 OK, with the [WorkflowRunWhole](rest-shapes.md#workflowrunwhole) as it is now, like [`GET /workflow-runs/{id}`](#get-workflow-runsid).

### `POST /workflow-runs/{id}/settle`

Say whether a call that broke off got there. For a run whose status is `unsure`: look in the other system first. It goes on within a minute. 404 `not_installed` while the Workflows plugin isn’t installed.

- **Needs:** A key with `workflows:manage`, or a person whose role allows `workflows.admin`.
- **Answers:** 200 with [WorkflowRunWhole](rest-shapes.md#workflowrunwhole).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The run. |

The body (`WorkflowSettle`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `arrived` | yes or no | yes | true: the call got there, go on after it. false: it didn’t, make it again. |

```http
POST /api/v1/workflow-runs/3/settle
{ "arrived": true }
```

200 OK, with the [WorkflowRunWhole](rest-shapes.md#workflowrunwhole) as it is now, like [`GET /workflow-runs/{id}`](#get-workflow-runsid).

### `GET /workflow-parts`

What a workflow can be made of. Every way to start and every kind of step there is now, with its boxes and what it gives to the steps after it. 404 `not_installed` while the Workflows plugin isn’t installed.

- **Needs:** A key with `workflows:read`, or a person whose role allows `workflows.use`.
- **Answers:** 200 with [WorkflowParts](rest-shapes.md#workflowparts).
- **Refuses with:** 401, 403, 404, 429.

```http
GET /api/v1/workflow-parts
```

200 OK

```json
{
  "triggers": [
    {
      "kind": "event",
      "label": "Something happens",
      "does": "Starts each time one of the things you choose happens in the program.",
      "group": "",
      "boxes": [
        { "key": "events", "label": "What", "type": "choice", "required": true, "options": [] },
        {
          "key": "once",
          "label": "For the same record",
          "type": "choice",
          "required": false,
          "options": [
            { "value": "each", "label": "Every time it happens" },
            { "value": "once", "label": "Only the first time" }
          ]
        }
      ],
      "gives": [{ "path": "event", "label": "What happened" }, { "path": "at", "label": "When" }]
    },
    {
      "kind": "schedule",
      "label": "On a schedule",
      "does": "Starts at times you choose, in the program’s own time zone.",
      "group": "",
      "boxes": [
        {
          "key": "every",
          "label": "How often",
          "type": "choice",
          "required": true,
          "options": [
            { "value": "5", "label": "Every 5 minutes" },
            { "value": "15", "label": "Every 15 minutes" }
          ]
        },
        { "key": "at", "label": "At", "type": "text", "required": true, "options": [] }
      ],
      "gives": [{ "path": "at", "label": "The time it was due" }]
    }
  ],
  "steps": [
    {
      "kind": "if",
      "label": "Condition",
      "does": "Goes one way when something is so, the other way when it isn’t.",
      "group": "Flow control",
      "boxes": [],
      "gives": [{ "path": "yes", "label": "Which way it went" }]
    },
    {
      "kind": "switch",
      "label": "Switch",
      "does": "Takes the first branch whose conditions hold, or “Otherwise” when none do.",
      "group": "Flow control",
      "boxes": [],
      "gives": [{ "path": "way", "label": "The branch it took" }]
    }
  ]
}
```

`triggers` had 7; two are shown. `gives` had 5; two are shown. `boxes` had 5; two are shown. `options` had 9; two are shown. `steps` had 514; two are shown.

### `GET /workflow-templates`

The ready-made workflows. 404 `not_installed` while the Workflows plugin isn’t installed.

- **Needs:** A key with `workflows:read`, or a person whose role allows `workflows.use`.
- **Answers:** 200 with [WorkflowTemplates](rest-shapes.md#workflowtemplates).
- **Refuses with:** 401, 403, 404, 429.

```http
GET /api/v1/workflow-templates
```

200 OK

```json
{
  "data": [
    {
      "id": "tomorrow",
      "group": "At the counter",
      "title": "Tomorrow’s pickups, the evening before",
      "does": "At 5 pm it looks who picks up tomorrow. When there is anybody, the staff get a notice with the names.",
      "missing": []
    },
    {
      "id": "back-tomorrow",
      "group": "At the counter",
      "title": "Bring it back tomorrow",
      "does": "Every morning it writes to everybody whose gear is due back the next day.",
      "missing": []
    }
  ]
}
```

`data` had 71; two are shown.

## A whole case at once

Added by the Tags plugin: every tag a reader saw, sorted, then confirmed.

### `POST /tag-reads`

Send every tag a reader saw. From the Tags plugin (404 while it isn’t installed). The list comes back sorted: what can go out or come in, what is missing, what has no tag, what is unknown. Who has a piece is named only for someone signed in, or a key that may read borrowers. Nothing changes until a person confirms it: on its page, or in an app they signed in to. A key may do it only when the plugin’s setting says so. Kept 30 days.

- **Needs:** A key with `custody:write`, or a person whose role allows `tags.use`.
- **Answers:** 201 with [TagRead](rest-shapes.md#tagread).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`NewTagRead`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `way` | `out`, `in`, `audit`, `look` | yes | What the read is for: `out` on a booking, back `in`, an open `audit`, or only a `look`. |
| `tags` | list of text | yes | Every number the reader saw, in any way of writing it. Repeats count once. At most 2000. At most 2000. |
| `booking_id` | whole number |  | The booking. Needed for `out`; with `in`, only gear out on it. |
| `audit_id` | whole number |  | The open audit, for `audit`. |
| `reader` | text |  | What to call this reader on the counter’s screen, like “Handheld 2”. At most 60 characters. |

```http
POST /api/v1/tag-reads
{
  "way": "out",
  "booking_id": 4,
  "tags": ["E28011700000020F0000A101", "E28011700000020F0000A102", "E28011700000020F0000A105"],
  "reader": "Handheld 2"
}
```

201 Created, with the [TagRead](rest-shapes.md#tagread) as it is now, like [`GET /tag-reads/{id}`](#get-tag-readsid).

### `GET /tag-reads`

Lists waiting to be confirmed. The newest first. Read one by its id to see it sorted. 404 `not_installed` while the Tags (NFC and RFID) plugin isn’t installed.

- **Needs:** A key with `custody:write`, or a person whose role allows `tags.use`.
- **Answers:** 200 with a list of [WaitingTagRead](rest-shapes.md#waitingtagread).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 25 (10 when left out). |

```http
GET /api/v1/tag-reads
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "way": "out",
      "booking_id": 4,
      "audit_id": null,
      "reader": "Handheld 2",
      "created_at": "2026-12-10T17:00:00.000Z",
      "tag_count": 3,
      "url": "https://gear.example.org/admin/p/tags/read?id=1"
    }
  ],
  "next_after": null
}
```

### `GET /tag-reads/{id}`

One list, as it stands now. 404 `not_installed` while the Tags (NFC and RFID) plugin isn’t installed.

- **Needs:** A key with `custody:write`, or a person whose role allows `tags.use`.
- **Answers:** 200 with [TagRead](rest-shapes.md#tagread).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

```http
GET /api/v1/tag-reads/1
```

200 OK

```json
{
  "id": 1,
  "way": "out",
  "status": "open",
  "booking_id": 4,
  "audit_id": null,
  "reader": "Handheld 2",
  "created_at": "2026-12-10T17:00:00.000Z",
  "tag_count": 3,
  "summary": "Everything on this booking is here: 2 things to hand over.",
  "reader_warning": "",
  "notice": "",
  "everything_here": true,
  "ready": [
    {
      "code": "BB1001",
      "name": "Interview light case",
      "message": "Every piece was read.",
      "confirmed_unless_named": true,
      "look_first": "",
      "pieces": { "total": 2, "read": 2, "not_read": [], "no_tag": [] }
    },
    {
      "code": "AA1021",
      "name": "LED panel kit",
      "message": "",
      "confirmed_unless_named": true,
      "look_first": "",
      "pieces": null
    }
  ],
  "check_by_eye": [],
  "refused": [],
  "nearby": [],
  "missing": [],
  "still_wanted": [],
  "found": [],
  "unknown_tags": [],
  "done": [],
  "url": "https://gear.example.org/admin/p/tags/read?id=1"
}
```

### `POST /tag-reads/{id}/check-out`

Check out what is ready on a list. Each row goes through the ordinary scan: signatures, holds and training still apply. 404 `not_installed` while the Tags (NFC and RFID) plugin isn’t installed.

- **Needs:** A key with `custody:write`, or a person whose role allows `checkout`.
- **Answers:** 200 with [TagRead](rest-shapes.md#tagread).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

The body (`TagReadConfirm`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `codes` | list of text |  | Which rows to do, by their `code`. Left out: every row with `confirmed_unless_named`. |

```http
POST /api/v1/tag-reads/1/check-out
{ "codes": ["BB1001", "AA1021"] }
```

200 OK, with the [TagRead](rest-shapes.md#tagread) as it is now, like [`GET /tag-reads/{id}`](#get-tag-readsid).

### `POST /tag-reads/{id}/check-in`

Check in what is back on a list. 404 `not_installed` while the Tags (NFC and RFID) plugin isn’t installed.

- **Needs:** A key with `custody:write`, or a person whose role allows `checkin`.
- **Answers:** 200 with [TagRead](rest-shapes.md#tagread).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

The body (`TagReadConfirm`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `codes` | list of text |  | Which rows to do, by their `code`. Left out: every row with `confirmed_unless_named`. |

```http
POST /api/v1/tag-reads/2/check-in
```

200 OK, with the [TagRead](rest-shapes.md#tagread) as it is now, like [`GET /tag-reads/{id}`](#get-tag-readsid).

### `POST /tag-reads/{id}/record`

Record a list in its audit. 404 `not_installed` while the Tags (NFC and RFID) plugin isn’t installed.

- **Needs:** A key with `custody:write`, or a person whose role allows `audits.use`.
- **Answers:** 200 with [TagRead](rest-shapes.md#tagread).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The record. |

```http
POST /api/v1/tag-reads/3/record
```

200 OK, with the [TagRead](rest-shapes.md#tagread) as it is now, like [`GET /tag-reads/{id}`](#get-tag-readsid).

## Time clock

Added by the Time tracking plugin: who worked when, and the shared clock.

### `GET /shifts`

Who worked when. From the Time tracking plugin (404 while it isn’t installed). In the order they were made; removed shifts are left out.

- **Needs:** A key with `shifts:read`, or a person whose role allows `time-tracking.admin`.
- **Answers:** 200 with a list of [Shift](rest-shapes.md#shift).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `from` | time |  | Only shifts that began at this time or later. |
| `to` | time |  | Only shifts that began before this time. |
| `staff_id` | whole number |  | Only this person’s. |

```http
GET /api/v1/shifts?from=2026-11-30T17:00:00.000Z
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "staff_id": 1,
      "name": "Sam Rivera",
      "in_at": "2026-12-10T17:00:00.000Z",
      "out_at": null,
      "state": "in",
      "hours": 0,
      "note": "",
      "changed_because": "",
      "approved_at": null
    }
  ],
  "next_after": null
}
```

### `POST /clock`

Clock somebody in or out. What the shared clock does: in when they are out, out when they are in. Five wrong PINs shut a number for five minutes, and a second press within a minute changes nothing; both are 409. 404 `not_installed` while the Time tracking plugin isn’t installed.

- **Needs:** A key with `shifts:clock`, or a person whose role allows `time-tracking.use`.
- **Answers:** 200 with [ClockAnswer](rest-shapes.md#clockanswer).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`ClockPress`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `number` | whole number | yes | Their number at the shared clock. |
| `pin` | text | yes | Their PIN, as digits. |

```http
POST /api/v1/clock
{ "number": 101, "pin": "2580" }
```

200 OK

```json
{ "name": "Sam Rivera", "way": "in", "message": "Clocked in at 9 AM.", "note": "" }
```

**Not their PIN**

```http
POST /api/v1/clock
{ "number": 101, "pin": "4071" }
```

409 Conflict

```json
{
  "error": {
    "code": "refused",
    "message": "That number and PIN don’t go together. Check both, or ask an administrator."
  }
}
```

### `POST /shifts/approve`

Approve hours. Every finished shift that began in these days. One nobody clocked out of, and one over 16 hours nobody explained, wait until they are fixed. 404 `not_installed` while the Time tracking plugin isn’t installed.

- **Needs:** A key with `shifts:manage`, or a person whose role allows `time-tracking.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`ApproveHoursBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `from` | day | yes | The first day. |
| `to` | day | yes | The last day, counted in. |
| `staff_id` | whole number |  | Only this person’s; left out, everybody’s. |

```http
POST /api/v1/shifts/approve
{ "from": "2026-12-07", "to": "2026-12-09", "staff_id": 2 }
```

200 OK

```json
{ "message": "Approved: 1 shift, Mon, Dec 7 to Wed, Dec 9." }
```

### `POST /shifts/reopen`

Open approved hours again. 404 `not_installed` while the Time tracking plugin isn’t installed.

- **Needs:** A key with `shifts:manage`, or a person whose role allows `time-tracking.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`ReopenHoursBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `from` | day | yes | The first day. |
| `to` | day | yes | The last day, counted in. |
| `staff_id` | whole number |  | Only this person’s; left out, everybody’s. |

```http
POST /api/v1/shifts/reopen
{ "from": "2026-12-07", "to": "2026-12-09", "staff_id": 2 }
```

200 OK

```json
{ "message": "Open again: 1 shift." }
```

## The waitlist

Added by the Waitlist plugin: who waits for gear that isn’t free.

### `GET /waitlist`

Who waits for gear. From the Waitlist plugin (404 while it isn’t installed). In the order they joined.

- **Needs:** A key with `waitlist:read`, or a person whose role allows `waitlist.use`.
- **Answers:** 200 with a list of [WaitlistEntry](rest-shapes.md#waitlistentry).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `status` | `open`, `free_now`, `booking`, `booked`, `expired`, `removed` |  | Only these. Left out: every entry, closed ones too. |
| `borrower_id` | whole number |  | Only this person’s. |

```http
GET /api/v1/waitlist?status=open
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "borrower_id": 1,
      "model_id": 1,
      "option_id": null,
      "kit_model_id": null,
      "gear": "Cinema camera body",
      "qty": 1,
      "from": "2027-01-08T21:00:00.000Z",
      "to": "2027-01-09T21:00:00.000Z",
      "status": "open",
      "joined_themselves": false,
      "created_at": "2026-12-10T17:00:00.000Z",
      "freed_at": null,
      "turn_ends": null,
      "booking_id": null
    }
  ],
  "next_after": null
}
```

### `POST /waitlist`

Put somebody on the waitlist. Once enough is free for the times, the entry says so and they are emailed (by the plugin’s own email, when it is on). Nothing is booked by itself. 404 `not_installed` while the Waitlist plugin isn’t installed.

- **Needs:** A key with `waitlist:write`, or a person whose role allows `waitlist.use`.
- **Answers:** 201 with [WaitlistEntry](rest-shapes.md#waitlistentry).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`WaitlistNew`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `borrower_id` | whole number | yes |  |
| `model_id` | whole number |  | A model (or give kit_model_id). |
| `option_id` | whole number |  | One option of the model; left out for any. |
| `kit_model_id` | whole number |  | A kit model (or give model_id). |
| `qty` | whole number |  | 1 to 99. |
| `from` | time | yes |  |
| `to` | time | yes |  |

```http
POST /api/v1/waitlist
{
  "borrower_id": 1,
  "model_id": 1,
  "qty": 1,
  "from": "2027-01-08T21:00:00.000Z",
  "to": "2027-01-09T21:00:00.000Z"
}
```

201 Created

```json
{
  "id": 1,
  "borrower_id": 1,
  "model_id": 1,
  "option_id": null,
  "kit_model_id": null,
  "gear": "Cinema camera body",
  "qty": 1,
  "from": "2027-01-08T21:00:00.000Z",
  "to": "2027-01-09T21:00:00.000Z",
  "status": "open",
  "joined_themselves": false,
  "created_at": "2026-12-10T17:00:00.000Z",
  "freed_at": null,
  "turn_ends": null,
  "booking_id": null
}
```

**Somebody else**

```http
POST /api/v1/waitlist
{
  "borrower_id": 1,
  "model_id": 1,
  "qty": 2,
  "from": "2027-01-08T21:00:00.000Z",
  "to": "2027-01-09T21:00:00.000Z"
}
```

201 Created

```json
{
  "id": 2,
  "borrower_id": 1,
  "model_id": 1,
  "option_id": null,
  "kit_model_id": null,
  "gear": "Cinema camera body",
  "qty": 2,
  "from": "2027-01-08T21:00:00.000Z",
  "to": "2027-01-09T21:00:00.000Z",
  "status": "open",
  "joined_themselves": false,
  "created_at": "2026-12-10T17:00:00.000Z",
  "freed_at": null,
  "turn_ends": null,
  "booking_id": null
}
```

### `POST /waitlist/{id}/book`

Book what somebody waits for. By the same rules as any booking (409 and why, when one says no). The answer has the booking’s id. 404 `not_installed` while the Waitlist plugin isn’t installed.

- **Needs:** A key with `waitlist:write`, or a person whose role allows `waitlist.use`.
- **Answers:** 200 with [WaitlistEntry](rest-shapes.md#waitlistentry).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The entry: the `id` from the list. |

```http
POST /api/v1/waitlist/1/book
```

200 OK

```json
{
  "id": 1,
  "borrower_id": 1,
  "model_id": 1,
  "option_id": null,
  "kit_model_id": null,
  "gear": "Cinema camera body",
  "qty": 1,
  "from": "2027-01-08T21:00:00.000Z",
  "to": "2027-01-09T21:00:00.000Z",
  "status": "booked",
  "joined_themselves": false,
  "created_at": "2026-12-10T17:00:00.000Z",
  "freed_at": null,
  "turn_ends": null,
  "booking_id": 6
}
```

**Booked already**

```http
POST /api/v1/waitlist/1/book
```

409 Conflict

```json
{ "error": { "code": "refused", "message": "That entry isn’t waiting any more." } }
```

### `POST /waitlist/{id}/remove`

Take somebody off the waitlist. 404 `not_installed` while the Waitlist plugin isn’t installed.

- **Needs:** A key with `waitlist:write`, or a person whose role allows `waitlist.use`.
- **Answers:** 200 with [WaitlistEntry](rest-shapes.md#waitlistentry).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The entry: the `id` from the list. |

```http
POST /api/v1/waitlist/2/remove
```

200 OK

```json
{
  "id": 2,
  "borrower_id": 1,
  "model_id": 1,
  "option_id": null,
  "kit_model_id": null,
  "gear": "Cinema camera body",
  "qty": 2,
  "from": "2027-01-08T21:00:00.000Z",
  "to": "2027-01-09T21:00:00.000Z",
  "status": "removed",
  "joined_themselves": false,
  "created_at": "2026-12-10T17:00:00.000Z",
  "freed_at": null,
  "turn_ends": null,
  "booking_id": null
}
```

## Damage and repairs

Added by the Incidents and repairs plugin.

### `GET /incidents`

List incidents. 404 `not_installed` while the Incidents and repairs plugin isn’t installed.

- **Needs:** A key with `incidents:read`, or a person whose role allows `incidents.use`.
- **Answers:** 200 with a list of [Incident](rest-shapes.md#incident).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `status` | `open`, `investigating`, `waiting_repair`, `resolved`, `written_off` |  | Only these. |
| `booking_id` | whole number |  | Only about this booking. |
| `assigned_to` | whole number |  | Only this staff member’s to follow up. |
| `item_id` | whole number |  | Only about this item. |

```http
GET /api/v1/incidents?status=open
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "kind": "loss",
      "status": "open",
      "summary": "Left on location",
      "part": "",
      "item_id": 1,
      "kit_id": null,
      "model_id": null,
      "qty": 1,
      "booking_id": null,
      "borrower_id": 1,
      "reported_at": "2026-12-10T17:00:00.000Z",
      "closed_at": null,
      "assigned_to": null
    },
    {
      "id": 2,
      "kind": "damage",
      "status": "open",
      "summary": "Cracked corner, still lights.",
      "part": "",
      "item_id": 19,
      "kit_id": null,
      "model_id": null,
      "qty": 1,
      "booking_id": 9,
      "borrower_id": 2,
      "reported_at": "2026-12-10T17:00:00.000Z",
      "closed_at": null,
      "assigned_to": null
    }
  ],
  "next_after": null
}
```

### `GET /incidents/{id}`

One incident. 404 `not_installed` while the Incidents and repairs plugin isn’t installed.

- **Needs:** A key with `incidents:read`, or a person whose role allows `incidents.use`.
- **Answers:** 200 with [Incident](rest-shapes.md#incident).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The incident. |

```http
GET /api/v1/incidents/2
```

200 OK

```json
{
  "id": 2,
  "kind": "damage",
  "status": "open",
  "summary": "Cracked corner, still lights.",
  "part": "",
  "item_id": 19,
  "kit_id": null,
  "model_id": null,
  "qty": 1,
  "booking_id": 9,
  "borrower_id": 2,
  "reported_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "assigned_to": null
}
```

### `GET /repairs`

List repair tickets. 404 `not_installed` while the Incidents and repairs plugin isn’t installed.

- **Needs:** A key with `incidents:read`, or a person whose role allows `incidents.use`.
- **Answers:** 200 with a list of [Repair](rest-shapes.md#repair).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `limit` | whole number |  | How many to answer, 1 to 200 (50 when left out). |
| `after` | whole number |  | Only records with an id above this: pass the last answer’s `next_after` to read the next page. |
| `status` | `open`, `in_progress`, `waiting_parts`, `done`, `cancelled` |  | Only these. |
| `incident_id` | whole number |  | Only this incident’s. |

```http
GET /api/v1/repairs?incident_id=2
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "incident_id": 2,
      "status": "open",
      "repairer": "supplier",
      "repairer_name": "Light Works",
      "estimate_cents": 8500,
      "actual_cents": 7900,
      "parts": "One corner",
      "due_on": "2026-12-15",
      "opened_at": "2026-12-10T17:00:00.000Z",
      "closed_at": null,
      "invoice_id": null,
      "quote_id": null,
      "order": ""
    }
  ],
  "next_after": null
}
```

### `GET /repairs/{id}`

One repair ticket. 404 `not_installed` while the Incidents and repairs plugin isn’t installed.

- **Needs:** A key with `incidents:read`, or a person whose role allows `incidents.use`.
- **Answers:** 200 with [Repair](rest-shapes.md#repair).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The repair ticket. |

```http
GET /api/v1/repairs/1
```

200 OK

```json
{
  "id": 1,
  "incident_id": 2,
  "status": "open",
  "repairer": "supplier",
  "repairer_name": "Light Works",
  "estimate_cents": 8500,
  "actual_cents": 7900,
  "parts": "One corner",
  "due_on": "2026-12-15",
  "opened_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "invoice_id": null,
  "quote_id": null,
  "order": ""
}
```

### `GET /repairs/{id}/pdf`

A repair ticket on paper, to go with the gear. As the page prints it, in `base64`. 404 `not_installed` while the Incidents and repairs plugin isn’t installed.

- **Needs:** A key with `incidents:read`, or a person whose role allows `incidents.use`.
- **Answers:** 200 with [Paper](rest-shapes.md#paper).
- **Refuses with:** 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The repair ticket. |

```http
GET /api/v1/repairs/2/pdf
```

200 OK

```json
{ "filename": "repair-2.pdf", "base64": "JVBERi0xLjcKJeLjz9MK…" }
```

### `POST /incidents`

Report damage, a loss or a problem. Name one item, one kit, or counted stock with `model_id` and `qty`. The gear goes out of service until the incident is closed. 404 `not_installed` while the Incidents and repairs plugin isn’t installed.

- **Needs:** A key with `incidents:write`, or a person whose role allows `incidents.use`.
- **Answers:** 201 with [Incident](rest-shapes.md#incident).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`ReportIncidentBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `kind` | `damage`, `loss`, `problem` | yes |  |
| `summary` | text | yes | What is wrong. Staff only. At most 2000 characters. |
| `part` | text |  | Which part of it, such as HDMI port. At most 80 characters. |
| `item_id` | whole number |  |  |
| `kit_id` | whole number |  |  |
| `model_id` | whole number |  | Counted stock. |
| `qty` | whole number |  | How many, of counted stock. 1 to 100000. |
| `booking_id` | whole number |  | The booking it happened on. |
| `anyway` | yes or no |  | Report it even when that leaves a booking ahead short. Those bookings are flagged. |

```http
POST /api/v1/incidents
{ "kind": "damage", "summary": "Cracked corner, still lights.", "item_id": 19, "booking_id": 9 }
```

201 Created

```json
{
  "id": 2,
  "kind": "damage",
  "status": "open",
  "summary": "Cracked corner, still lights.",
  "part": "",
  "item_id": 19,
  "kit_id": null,
  "model_id": null,
  "qty": 1,
  "booking_id": 9,
  "borrower_id": 2,
  "reported_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "assigned_to": null
}
```

### `POST /incidents/{id}/status`

Change an incident’s status. Resolved puts the gear back in service. 404 `not_installed` while the Incidents and repairs plugin isn’t installed.

- **Needs:** A key with `incidents:write`, or a person whose role allows `incidents.use`.
- **Answers:** 200 with [Incident](rest-shapes.md#incident).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The incident. |

The body (`SetIncidentStatusBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `status` | `open`, `investigating`, `waiting_repair`, `resolved`, `written_off` | yes |  |

```http
POST /api/v1/incidents/2/status
{ "status": "investigating" }
```

200 OK

```json
{
  "id": 2,
  "kind": "damage",
  "status": "investigating",
  "summary": "Cracked corner, still lights.",
  "part": "Frame",
  "item_id": 19,
  "kit_id": null,
  "model_id": null,
  "qty": 1,
  "booking_id": 9,
  "borrower_id": 2,
  "reported_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "assigned_to": null
}
```

### `POST /incidents/{id}/part`

Say which part is broken. Empty takes it away. 404 `not_installed` while the Incidents and repairs plugin isn’t installed.

- **Needs:** A key with `incidents:write`, or a person whose role allows `incidents.use`.
- **Answers:** 200 with [Incident](rest-shapes.md#incident).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The incident. |

The body (`SetIncidentPartBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `part` | text |  | Such as HDMI port. The same words each time can be counted. At most 80 characters. |

```http
POST /api/v1/incidents/2/part
{ "part": "Frame" }
```

200 OK

```json
{
  "id": 2,
  "kind": "damage",
  "status": "open",
  "summary": "Cracked corner, still lights.",
  "part": "Frame",
  "item_id": 19,
  "kit_id": null,
  "model_id": null,
  "qty": 1,
  "booking_id": 9,
  "borrower_id": 2,
  "reported_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "assigned_to": null
}
```

### `POST /incidents/{id}/notes`

Add a note to an incident. 404 `not_installed` while the Incidents and repairs plugin isn’t installed.

- **Needs:** A key with `incidents:write`, or a person whose role allows `incidents.use`.
- **Answers:** 200 with [Incident](rest-shapes.md#incident).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The incident. |

The body (`AddIncidentNoteBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `text` | text | yes | Staff only. At most 2000 characters. |

```http
POST /api/v1/incidents/2/notes
{ "text": "Asked for a price on the frame." }
```

200 OK

```json
{
  "id": 2,
  "kind": "damage",
  "status": "open",
  "summary": "Cracked corner, still lights.",
  "part": "Frame",
  "item_id": 19,
  "kit_id": null,
  "model_id": null,
  "qty": 1,
  "booking_id": 9,
  "borrower_id": 2,
  "reported_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "assigned_to": null
}
```

### `POST /incidents/{id}/assign`

Say who follows an incident up. 404 `not_installed` while the Incidents and repairs plugin isn’t installed.

- **Needs:** A key with `incidents:write`, or a person whose role allows `incidents.use`.
- **Answers:** 200 with [Incident](rest-shapes.md#incident).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The incident. |

The body (`AssignIncidentBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `staff_id` | whole number |  | Left out: nobody. |

```http
POST /api/v1/incidents/3/assign
{ "staff_id": 1 }
```

200 OK

```json
{
  "id": 3,
  "kind": "damage",
  "status": "open",
  "summary": "The dimmer sticks.",
  "part": "",
  "item_id": 32,
  "kit_id": null,
  "model_id": null,
  "qty": 1,
  "booking_id": null,
  "borrower_id": null,
  "reported_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "assigned_to": 1
}
```

### `POST /incidents/{id}/booking`

Say which booking an incident happened on. Its borrower follows. Left out: it is on none. 404 `not_installed` while the Incidents and repairs plugin isn’t installed.

- **Needs:** A key with `incidents:write`, or a person whose role allows `incidents.use`.
- **Answers:** 200 with [Incident](rest-shapes.md#incident).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The incident. |

The body (`LinkIncidentBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `booking_id` | whole number |  |  |

```http
POST /api/v1/incidents/3/booking
{ "booking_id": 25 }
```

200 OK

```json
{
  "id": 3,
  "kind": "damage",
  "status": "open",
  "summary": "The dimmer sticks.",
  "part": "",
  "item_id": 32,
  "kit_id": null,
  "model_id": null,
  "qty": 1,
  "booking_id": 25,
  "borrower_id": 2,
  "reported_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "assigned_to": 1
}
```

### `DELETE /incidents/{id}`

Delete an incident opened by mistake. Its gear goes back in service. One with a repair or money on it stays. 404 `not_installed` while the Incidents and repairs plugin isn’t installed.

- **Needs:** A key with `incidents:manage`, or a person whose role allows `incidents.admin`.
- **Answers:** 200 with [Said](rest-shapes.md#said).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The incident. |

```http
DELETE /api/v1/incidents/4
```

200 OK

```json
{ "message": "Done." }
```

### `POST /repairs/{id}/quote`

Make a quote from a repair ticket. A draft, to whoever had the gear. Needs Pricing and invoices. 404 `not_installed` while the Incidents and repairs plugin isn’t installed.

- **Needs:** A key with `incidents:write`, or a person whose role allows `incidents.use`.
- **Answers:** 200 with [Repair](rest-shapes.md#repair).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The repair ticket. |

```http
POST /api/v1/repairs/2/quote
```

200 OK

```json
{
  "id": 2,
  "incident_id": 3,
  "status": "open",
  "repairer": "supplier",
  "repairer_name": "Westside Expendables",
  "estimate_cents": 8500,
  "actual_cents": null,
  "parts": "",
  "due_on": null,
  "opened_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "invoice_id": null,
  "quote_id": 5,
  "order": ""
}
```

### `POST /repairs/{id}/order`

Make a purchase order from a repair ticket. For a repair a supplier does. Needs a plugin that writes purchase orders. 404 `not_installed` while the Incidents and repairs plugin isn’t installed.

- **Needs:** A key with `incidents:write`, or a person whose role allows `incidents.use`.
- **Answers:** 200 with [Repair](rest-shapes.md#repair).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The repair ticket. |

```http
POST /api/v1/repairs/2/order
```

200 OK

```json
{
  "id": 2,
  "incident_id": 3,
  "status": "open",
  "repairer": "supplier",
  "repairer_name": "Westside Expendables",
  "estimate_cents": 8500,
  "actual_cents": null,
  "parts": "",
  "due_on": null,
  "opened_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "invoice_id": null,
  "quote_id": 5,
  "order": "PO-2026-0005"
}
```

### `POST /incidents/{id}/repairs`

Open a repair ticket. 404 `not_installed` while the Incidents and repairs plugin isn’t installed.

- **Needs:** A key with `incidents:write`, or a person whose role allows `incidents.use`.
- **Answers:** 201 with [Repair](rest-shapes.md#repair).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The incident. |

The body (`OpenRepairBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `repairer` | `in_house`, `supplier` | yes | in_house, or a supplier. |
| `repairer_name` | text |  | Who repairs it. A supplier needs a name. At most 120 characters. |
| `estimate_cents` | whole number |  |  |
| `actual_cents` | whole number |  |  |
| `parts` | text |  | At most 1000 characters. |
| `due_on` | day |  |  |

```http
POST /api/v1/incidents/2/repairs
{
  "repairer": "supplier",
  "repairer_name": "Light Works",
  "estimate_cents": 8500,
  "due_on": "2026-12-15"
}
```

201 Created

```json
{
  "id": 1,
  "incident_id": 2,
  "status": "open",
  "repairer": "supplier",
  "repairer_name": "Light Works",
  "estimate_cents": 8500,
  "actual_cents": null,
  "parts": "",
  "due_on": "2026-12-15",
  "opened_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "invoice_id": null,
  "quote_id": null,
  "order": ""
}
```

### `PATCH /repairs/{id}`

Change a repair ticket. What you leave out stays as it is. 404 `not_installed` while the Incidents and repairs plugin isn’t installed.

- **Needs:** A key with `incidents:write`, or a person whose role allows `incidents.use`.
- **Answers:** 200 with [Repair](rest-shapes.md#repair).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The repair ticket. |

The body (`UpdateRepairBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `repairer` | `in_house`, `supplier` |  | in_house, or a supplier. |
| `repairer_name` | text |  | Who repairs it. A supplier needs a name. At most 120 characters. |
| `estimate_cents` | whole number |  |  |
| `actual_cents` | whole number |  |  |
| `parts` | text |  | At most 1000 characters. |
| `due_on` | day |  |  |

```http
PATCH /api/v1/repairs/1
{ "actual_cents": 7900, "parts": "One corner" }
```

200 OK

```json
{
  "id": 1,
  "incident_id": 2,
  "status": "open",
  "repairer": "supplier",
  "repairer_name": "Light Works",
  "estimate_cents": 8500,
  "actual_cents": 7900,
  "parts": "One corner",
  "due_on": "2026-12-15",
  "opened_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "invoice_id": null,
  "quote_id": null,
  "order": ""
}
```

### `POST /repairs/{id}/status`

Move a repair ticket on. When the last one of an incident is done, the incident is resolved and the gear is back in service. 404 `not_installed` while the Incidents and repairs plugin isn’t installed.

- **Needs:** A key with `incidents:write`, or a person whose role allows `incidents.use`.
- **Answers:** 200 with [Repair](rest-shapes.md#repair).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The repair ticket. |

The body (`SetRepairStatusBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `status` | `open`, `in_progress`, `waiting_parts`, `done`, `cancelled` | yes |  |

```http
POST /api/v1/repairs/1/status
{ "status": "done" }
```

200 OK

```json
{
  "id": 1,
  "incident_id": 2,
  "status": "done",
  "repairer": "supplier",
  "repairer_name": "Light Works",
  "estimate_cents": 8500,
  "actual_cents": 7900,
  "parts": "One corner",
  "due_on": "2026-12-15",
  "opened_at": "2026-12-10T17:00:00.000Z",
  "closed_at": "2026-12-10T17:00:00.000Z",
  "invoice_id": 2,
  "quote_id": null,
  "order": ""
}
```

### `POST /repairs/{id}/charge`

Put a repair on the booking’s invoice. On a draft, for somebody to check. Needs Pricing and invoices. 404 `not_installed` while the Incidents and repairs plugin isn’t installed.

- **Needs:** A key with `incidents:write`, or a person whose role allows `incidents.use`.
- **Answers:** 200 with [Repair](rest-shapes.md#repair).
- **Refuses with:** 400, 401, 403, 404, 409, 422, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The repair ticket. |

The body (`ChargeRepairBody`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `amount_cents` | whole number |  | Left out: what the repair cost. |

```http
POST /api/v1/repairs/1/charge
{ "amount_cents": 7900 }
```

200 OK

```json
{
  "id": 1,
  "incident_id": 2,
  "status": "open",
  "repairer": "supplier",
  "repairer_name": "Light Works",
  "estimate_cents": 8500,
  "actual_cents": 7900,
  "parts": "One corner",
  "due_on": "2026-12-15",
  "opened_at": "2026-12-10T17:00:00.000Z",
  "closed_at": null,
  "invoice_id": 2,
  "quote_id": null,
  "order": ""
}
```

## What is owed for gear

Added by the Incidents and repairs plugin. It writes down money, it never takes any.

### `GET /owed`

What is owed for lost and damaged gear. From Incidents and repairs (404 while it isn’t installed). At most 200, the newest first.

- **Needs:** A key with `owed:read`, or a person whose role allows `incidents.use`.
- **Answers:** 200 with [OwedList](rest-shapes.md#owedlist).
- **Refuses with:** 400, 401, 403, 404, 429.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `status` | text |  | `owed` for what is still owed, `settled` for what is settled. Both when left out. |
| `borrower_id` | whole number |  | Only one person’s. |

```http
GET /api/v1/owed?status=settled
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "incident_id": 1,
      "borrower_id": 1,
      "gear": "Cinema camera body (AA1001)",
      "amount_cents": 32000,
      "paid_cents": 0,
      "left_cents": 0,
      "due_on": "2027-02-01",
      "note": "One clip-on light",
      "settled": "turned_up",
      "settled_at": "2026-12-10T17:00:00.000Z",
      "reason": "",
      "created_at": "2026-12-10T17:00:00.000Z"
    }
  ]
}
```

### `POST /incidents/{id}/owed`

Write down who pays for an incident. One an incident: sent again while it is still owed, it changes it. 404 `not_installed` while the Incidents and repairs plugin isn’t installed.

- **Needs:** A key with `owed:write`, or a person whose role allows `incidents.use`.
- **Answers:** 200 with [Owed](rest-shapes.md#owed).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The incident. |

The body (`NewOwed`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `borrower_id` | whole number | yes | Who pays. |
| `amount_cents` | whole number | yes |  |
| `due_on` | day |  |  |
| `note` | text |  | They may read it in an email. At most 500 characters. |

```http
POST /api/v1/incidents/1/owed
{ "borrower_id": 1, "amount_cents": 32000, "due_on": "2027-02-01", "note": "One clip-on light" }
```

200 OK

```json
{
  "id": 1,
  "incident_id": 1,
  "borrower_id": 1,
  "gear": "Cinema camera body (AA1001)",
  "amount_cents": 32000,
  "paid_cents": 0,
  "left_cents": 32000,
  "due_on": "2027-02-01",
  "note": "One clip-on light",
  "settled": null,
  "settled_at": null,
  "reason": "",
  "created_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /owed/{id}/payments`

Record a payment for gear. It takes no money: it writes down that somebody paid. The last of it settles the debt. 404 `not_installed` while the Incidents and repairs plugin isn’t installed.

- **Needs:** A key with `owed:write`, or a person whose role allows `incidents.use`.
- **Answers:** 200 with [Owed](rest-shapes.md#owed).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | What is owed: the `id` from the list. |

The body (`OwedPayment`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `cents` | whole number | yes | All of what is left, or a part. |
| `how` | `cash`, `check`, `card`, `transfer`, `other` |  | `other` when left out. |

```http
POST /api/v1/owed/1/payments
{ "cents": 12000, "how": "card" }
```

200 OK

```json
{
  "id": 1,
  "incident_id": 1,
  "borrower_id": 1,
  "gear": "Cinema camera body (AA1001)",
  "amount_cents": 32000,
  "paid_cents": 12000,
  "left_cents": 20000,
  "due_on": "2027-02-01",
  "note": "One clip-on light",
  "settled": null,
  "settled_at": null,
  "reason": "",
  "created_at": "2026-12-10T17:00:00.000Z"
}
```

**More than is left**

```http
POST /api/v1/owed/1/payments
{ "cents": 90000 }
```

422 undefined

```json
{ "error": { "code": "invalid", "message": "Only $200.00 is still owed.", "field": "cents" } }
```

### `POST /owed/{id}/settle`

Settle what is owed without a payment. 404 `not_installed` while the Incidents and repairs plugin isn’t installed.

- **Needs:** A key with `owed:manage`, or a person whose role allows `incidents.admin`.
- **Answers:** 200 with [Owed](rest-shapes.md#owed).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | What is owed: the `id` from the list. |

The body (`OwedEnd`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `how` | `replaced`, `waived`, `turned_up` | yes |  |
| `reason` | text |  | What they brought, or why it is let go: needed for those two. At most 500 characters. |

```http
POST /api/v1/owed/1/settle
{ "how": "turned_up" }
```

200 OK

```json
{
  "id": 1,
  "incident_id": 1,
  "borrower_id": 1,
  "gear": "Cinema camera body (AA1001)",
  "amount_cents": 32000,
  "paid_cents": 12000,
  "left_cents": 0,
  "due_on": "2027-02-01",
  "note": "One clip-on light",
  "settled": "turned_up",
  "settled_at": "2026-12-10T17:00:00.000Z",
  "reason": "",
  "created_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /owed/{id}/give-back`

Record money given back for gear. The gear turned up, or a payment was typed by mistake. 404 `not_installed` while the Incidents and repairs plugin isn’t installed.

- **Needs:** A key with `owed:manage`, or a person whose role allows `incidents.admin`.
- **Answers:** 200 with [Owed](rest-shapes.md#owed).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | What is owed: the `id` from the list. |

The body (`OwedBack`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `cents` | whole number | yes |  |
| `how` | `cash`, `check`, `card`, `transfer`, `other` |  |  |
| `why` | `turned_up`, `mistake` | yes |  |

```http
POST /api/v1/owed/1/give-back
{ "cents": 12000, "how": "card", "why": "turned_up" }
```

200 OK

```json
{
  "id": 1,
  "incident_id": 1,
  "borrower_id": 1,
  "gear": "Cinema camera body (AA1001)",
  "amount_cents": 32000,
  "paid_cents": 0,
  "left_cents": 0,
  "due_on": "2027-02-01",
  "note": "One clip-on light",
  "settled": "turned_up",
  "settled_at": "2026-12-10T17:00:00.000Z",
  "reason": "",
  "created_at": "2026-12-10T17:00:00.000Z"
}
```

### `POST /owed/{id}/reopen`

Open again what was settled by mistake. 404 `not_installed` while the Incidents and repairs plugin isn’t installed.

- **Needs:** A key with `owed:manage`, or a person whose role allows `incidents.admin`.
- **Answers:** 200 with [Owed](rest-shapes.md#owed).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | What is owed: the `id` from the list. |

```http
POST /api/v1/owed/1/reopen
```

200 OK

```json
{
  "id": 1,
  "incident_id": 1,
  "borrower_id": 1,
  "gear": "Cinema camera body (AA1001)",
  "amount_cents": 32000,
  "paid_cents": 12000,
  "left_cents": 20000,
  "due_on": "2027-02-01",
  "note": "One clip-on light",
  "settled": null,
  "settled_at": null,
  "reason": "",
  "created_at": "2026-12-10T17:00:00.000Z"
}
```

## Gear somebody keeps

Added by the Long loans plugin: gear kept for months, or with no end date.

### `GET /long-loans`

Loans with no end date, and long ones. From the Long loans plugin (404 while it isn’t installed). The one nobody has said anything about for longest comes first.

- **Needs:** A key with `long-loans:read`, or a person whose role allows `long-loans.use`.
- **Answers:** 200 with [LongLoans](rest-shapes.md#longloans).
- **Refuses with:** 401, 403, 404, 429.

```http
GET /api/v1/long-loans
```

200 OK

```json
{
  "data": [
    {
      "booking_id": 7,
      "borrower_id": 2,
      "since": "2026-12-10T17:00:00.000Z",
      "return_at": null,
      "last_heard": "2026-12-10T17:00:00.000Z",
      "state": "fine",
      "needs_you": false,
      "asked_at": null
    }
  ]
}
```

### `POST /long-loans/{id}/seen`

Say the gear was seen. Whatever was open about it is settled, and the days count again from now. 404 `not_installed` while the Long loans plugin isn’t installed.

- **Needs:** A key with `long-loans:write`, or a person whose role allows `long-loans.use`.
- **Answers:** 200 with [LongLoan](rest-shapes.md#longloan).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The booking. |

```http
POST /api/v1/long-loans/7/seen
```

200 OK

```json
{
  "booking_id": 7,
  "borrower_id": 2,
  "since": "2026-12-10T17:00:00.000Z",
  "return_at": null,
  "last_heard": "2026-12-10T17:00:00.000Z",
  "state": "fine",
  "needs_you": false,
  "asked_at": null
}
```

### `POST /long-loans/{id}/ask`

Ask now whether they still have it. The same email the plugin sends by itself; 409 when it can’t go or a question is open. 404 `not_installed` while the Long loans plugin isn’t installed.

- **Needs:** A key with `long-loans:write`, or a person whose role allows `long-loans.use`.
- **Answers:** 200 with [LongLoan](rest-shapes.md#longloan).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The booking. |

**Refused, because its email is off**

```http
POST /api/v1/long-loans/7/ask
```

409 Conflict

```json
{
  "error": { "code": "refused", "message": "That email is off, or email isn’t set up (Settings → Email)." }
}
```

```http
POST /api/v1/long-loans/7/ask
```

200 OK

```json
{
  "booking_id": 7,
  "borrower_id": 2,
  "since": "2026-12-10T17:00:00.000Z",
  "return_at": null,
  "last_heard": "2026-12-10T17:00:00.000Z",
  "state": "asked",
  "needs_you": false,
  "asked_at": "2026-12-10T17:00:00.000Z"
}
```

## Notes between shifts

Added by the Shift notes plugin.

### `GET /shift-notes`

The notes that are up now. From the Shift notes plugin (404 while it isn’t installed). What is still to do comes first, then the newest.

- **Needs:** A key with `shift-notes:read`, or a person whose role allows `shift-notes.use`.
- **Answers:** 200 with [ShiftNotes](rest-shapes.md#shiftnotes).
- **Refuses with:** 401, 403, 404, 429.

```http
GET /api/v1/shift-notes
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "text": "Ada is bringing a check for #3.",
      "booking_id": 3,
      "until": null,
      "created_at": "2026-12-10T17:00:00.000Z",
      "by": "",
      "done_at": null,
      "read_by": []
    }
  ]
}
```

### `POST /shift-notes`

Leave a note for the next person. 404 `not_installed` while the Shift notes plugin isn’t installed.

- **Needs:** A key with `shift-notes:write`, or a person whose role allows `shift-notes.use`.
- **Answers:** 201 with [ShiftNote](rest-shapes.md#shiftnote).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`NewShiftNote`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `text` | text | yes | At most 500 characters. |
| `until` | `today`, `tomorrow`, `week`, `done` |  | How long it stays up; `today` when left out. `done`: until somebody ticks it. |
| `booking_id` | whole number |  | The booking it is about. |

```http
POST /api/v1/shift-notes
{ "text": "Ada is bringing a check for #3.", "until": "done", "booking_id": 3 }
```

201 Created

```json
{
  "id": 1,
  "text": "Ada is bringing a check for #3.",
  "booking_id": 3,
  "until": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "by": "",
  "done_at": null,
  "read_by": []
}
```

**One that goes away by itself**

```http
POST /api/v1/shift-notes
{ "text": "The loading door sticks. Push it from the left.", "until": "tomorrow" }
```

201 Created

```json
{
  "id": 2,
  "text": "The loading door sticks. Push it from the left.",
  "booking_id": null,
  "until": "2026-12-12T08:00:00.000Z",
  "created_at": "2026-12-10T17:00:00.000Z",
  "by": "",
  "done_at": null,
  "read_by": []
}
```

### `POST /shift-notes/{id}/done`

Tick a note done. It goes from everyone’s list. 404 `not_installed` while the Shift notes plugin isn’t installed.

- **Needs:** A key with `shift-notes:write`, or a person whose role allows `shift-notes.use`.
- **Answers:** 200 with [ShiftNote](rest-shapes.md#shiftnote).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The note. |

```http
POST /api/v1/shift-notes/1/done
```

200 OK

```json
{
  "id": 1,
  "text": "Ada is bringing a check for #3.",
  "booking_id": 3,
  "until": null,
  "created_at": "2026-12-10T17:00:00.000Z",
  "by": "",
  "done_at": "2026-12-10T17:00:00.000Z",
  "read_by": []
}
```

### `POST /shift-notes/{id}/read`

Say you have read a note. For a person signed in from an app: it leaves their own list only. A key is nobody, so it is refused. 404 `not_installed` while the Shift notes plugin isn’t installed.

- **Needs:** A key with `shift-notes:write`, or a person whose role allows `shift-notes.use`.
- **Answers:** 200 with [ShiftNote](rest-shapes.md#shiftnote).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The note. |

```http
POST /api/v1/shift-notes/2/read
```

200 OK

```json
{
  "id": 2,
  "text": "The loading door sticks. Push it from the left.",
  "booking_id": null,
  "until": "2026-12-12T08:00:00.000Z",
  "created_at": "2026-12-10T17:00:00.000Z",
  "by": "",
  "done_at": null,
  "read_by": ["Sam Rivera"]
}
```

**Refused, because a key is nobody**

```http
POST /api/v1/shift-notes/2/read
```

409 Conflict

```json
{ "error": { "code": "refused", "message": "Only a person can have read a note." } }
```

## One message to many people

Added by the Group email plugin. Nothing goes until it is sent.

### `GET /group-emails`

The last 50 messages to a group. From the Group email plugin (404 while it isn’t installed).

- **Needs:** A key with `group-email:write`, or a person whose role allows `group-email.use`.
- **Answers:** 200 with [GroupEmails](rest-shapes.md#groupemails).
- **Refuses with:** 401, 403, 404, 429.

```http
GET /api/v1/group-emails
```

200 OK

```json
{
  "data": [
    {
      "id": 1,
      "list": "Had or reserved gear in the last 12 months",
      "subject": "Closed on Friday",
      "message": "Hi {name}, we are closed this Friday.",
      "status": "stopped",
      "created_at": "2026-12-10T17:00:00.000Z",
      "done_at": "2026-12-10T17:00:00.000Z",
      "waiting": 1,
      "sent": 0,
      "no_address": 1
    }
  ]
}
```

### `POST /group-emails`

Write a message to a group. Nothing is sent: the answer says how many people it would go to. Send it within the hour. 404 `not_installed` while the Group email plugin isn’t installed.

- **Needs:** A key with `group-email:write`, or a person whose role allows `group-email.use`.
- **Answers:** 201 with [GroupEmail](rest-shapes.md#groupemail).
- **Refuses with:** 400, 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

The body (`NewGroupEmail`):

| Field | Kind | Required | What it is |
| --- | --- | --- | --- |
| `list` | `late`, `out`, `pickup`, `back`, `group`, `model`, `recent` | yes | `late`: has gear that is late now; `out`: has gear out now; `pickup`: picks up on a day; `back`: brings gear back on a day; `group`: is in a class or group; `model`: has one kind of gear out or reserved; `recent`: had or reserved gear in the last 12 months. |
| `day` | day |  | For `pickup` and `back`. |
| `group` | text |  | For `group`: its name. |
| `model_id` | whole number |  | For `model`. |
| `subject` | text | yes | At most 150 characters. |
| `message` | text | yes | `{name}` becomes each person’s name, here and in the subject. At most 5000 characters. |

```http
POST /api/v1/group-emails
{
  "list": "recent",
  "subject": "Closed on Friday",
  "message": "Hi {name}, we are closed this Friday."
}
```

201 Created

```json
{
  "id": 1,
  "list": "Had or reserved gear in the last 12 months",
  "subject": "Closed on Friday",
  "message": "Hi {name}, we are closed this Friday.",
  "status": "draft",
  "created_at": "2026-12-10T17:00:00.000Z",
  "done_at": null,
  "waiting": 1,
  "sent": 0,
  "no_address": 1
}
```

### `POST /group-emails/{id}/send`

Send a message to its group. It can’t be taken back. It goes to the people it was drafted for. 404 `not_installed` while the Group email plugin isn’t installed.

- **Needs:** A key with `group-email:write`, or a person whose role allows `group-email.use`.
- **Answers:** 200 with [GroupEmail](rest-shapes.md#groupemail).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The message. |

```http
POST /api/v1/group-emails/1/send
```

200 OK

```json
{
  "id": 1,
  "list": "Had or reserved gear in the last 12 months",
  "subject": "Closed on Friday",
  "message": "Hi {name}, we are closed this Friday.",
  "status": "sending",
  "created_at": "2026-12-10T17:00:00.000Z",
  "done_at": null,
  "waiting": 1,
  "sent": 0,
  "no_address": 1
}
```

### `POST /group-emails/{id}/stop`

Stop a message part of the way. Whoever hasn’t been sent it yet doesn’t get it. 404 `not_installed` while the Group email plugin isn’t installed.

- **Needs:** A key with `group-email:write`, or a person whose role allows `group-email.use`.
- **Answers:** 200 with [GroupEmail](rest-shapes.md#groupemail).
- **Refuses with:** 401, 403, 404, 409, 429.
- **Sent twice:** safe with an `Idempotency-Key`.

| Parameter | Kind | Required | What it is |
| --- | --- | --- | --- |
| `id` | whole number | yes | The message. |

```http
POST /api/v1/group-emails/1/stop
```

200 OK

```json
{
  "id": 1,
  "list": "Had or reserved gear in the last 12 months",
  "subject": "Closed on Friday",
  "message": "Hi {name}, we are closed this Friday.",
  "status": "stopped",
  "created_at": "2026-12-10T17:00:00.000Z",
  "done_at": "2026-12-10T17:00:00.000Z",
  "waiting": 1,
  "sent": 0,
  "no_address": 1
}
```
