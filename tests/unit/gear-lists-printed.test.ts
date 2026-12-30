// What the four lists print, whole: every heading, column, date, count and mark, so none can change without being seen
// here. And the address the PDF is opened at.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import { get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { countOut, createBooking, scanIn, scanOut } from '../../src/lib/server/custody';
import { gearList, lateWords, listSpec, setListValues, type ListKind } from '../../src/lib/server/gear-lists';
import { DEFAULT_TERMS } from '../../src/lib/terms';
import { setZone } from '../../src/lib/format';
import { GET } from '../../src/routes/admin/bookings/[id]/list.pdf/+server';
import { freshWhere } from '../fresh-db';

let s: Store, b: number;
const NOW = new Date('2026-12-10T17:00:00Z');
const at = (h: number) => new Date(NOW.getTime() + h * 3600_000);
afterEach(() => vi.useRealTimers());

/** Two cameras, a light kit and six cables booked: a camera, the kit and four cables are out, and the camera is back. */
beforeEach(async () => {
	vi.useFakeTimers({ toFake: ['Date'], now: NOW });
	setZone('UTC');
	s = await openStore(await freshWhere('cc-printed'));
	useStore(s);
	const who = Number((await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Avery Example', ${NOW.toISOString()})`, s)).lastInsertRowid);
	const cam = await modelId('Camera', 'Camera', s), light = await modelId('Light', 'Lighting', s), stand = await modelId('Stand', 'Lighting', s), cable = await modelId('Cable', 'Sound', s);
	const cams = await addItems(cam, 2, ['SN-1', 'SN-2'], null, s), lights = await addItems(light, 2, ['L-1', 'L-2'], null, s), [post] = await addItems(stand, 1, [], null, s);
	const kind = Number((await run(sql`INSERT INTO kit_models (name, created_at) VALUES ('Light kit', ${NOW.toISOString()})`, s)).lastInsertRowid);
	const kit = Number((await run(sql`INSERT INTO kits (kit_model_id, code, name, main_item_id, created_at) VALUES (${kind}, 'KIT1', 'Light kit', ${lights[0]}, ${NOW.toISOString()})`, s)).lastInsertRowid);
	await run(sql`UPDATE items SET kit_id = ${kit} WHERE id IN (${sql.join([...lights, post])})`, s);
	for (const [i, id] of [...cams, ...lights, post].entries()) await run(sql`UPDATE items SET code = ${`C${i + 1}`} WHERE id = ${id}`, s);
	await run(sql`UPDATE models SET tracking = 'bulk', on_hand = 20, code = 'CAB' WHERE id = ${cable}`, s);
	await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'core', 'value', 'item', id, created_at, '250000' FROM items WHERE id = ${cams[0]}`, s);
	const r = await createBooking({ borrowerId: who, pickupAt: at(0), returnAt: at(24), lines: [{ target: { modelId: cam }, qty: 2 }, { target: { kitModelId: kind }, qty: 1 }, { target: { modelId: cable }, qty: 6 }], staffId: null }, s);
	if (!r.ok) throw new Error(JSON.stringify(r.problems));
	b = r.id;
	for (const c of ['C1', 'KIT1']) { const x = await scanOut(b, c, null, NOW, s); if (!x.ok) throw new Error(x.message); }
	const line = Number((await get<{ id: number }>(sql`SELECT id FROM booking_lines WHERE booking_id = ${b} AND model_id = ${cable}`, s))!.id);
	const n = await countOut(b, line, 4, null, null, NOW, s);
	if (!n.ok) throw new Error(n.message);
	await scanIn('C1', null, { now: at(1) }, s);
	await setListValues(true, s);
});

const printed = async (kind: ListKind, now = NOW) => listSpec((await gearList(b, kind, { now }, s))!, { terms: DEFAULT_TERMS, now, currency: 'USD', url: 'http://gear.test/b' });

describe('what each list prints, whole', () => {
	it('the pull list', async () => expect(await printed('pull')).toMatchInlineSnapshot(`
		{
		  "facts": [
		    {
		      "label": "Pickup",
		      "value": "Thu, Dec 10, 5 PM",
		    },
		    {
		      "label": "Due back",
		      "value": "Fri, Dec 11, 5 PM",
		    },
		    {
		      "label": "Printed",
		      "value": "Thu, Dec 10",
		    },
		  ],
		  "kind": "pull-list",
		  "number": "Booking #1",
		  "parties": [
		    {
		      "label": "For",
		      "lines": [
		        "Avery Example",
		      ],
		    },
		  ],
		  "ref": 1,
		  "scan": {
		    "label": "Scan to open booking #1",
		    "text": "http://gear.test/b",
		  },
		  "table": {
		    "columns": [
		      {
		        "check": true,
		        "label": "",
		        "width": 0.35,
		      },
		      {
		        "align": "right",
		        "label": "Qty",
		        "width": 0.5,
		      },
		      {
		        "label": "Item",
		        "width": 4,
		      },
		    ],
		    "rows": [
		      {
		        "group": "Camera",
		        "value": "1 piece",
		      },
		      {
		        "cells": [
		          "",
		          "1",
		          "Camera",
		        ],
		        "sub": [
		          "Any 1 of C1, C2",
		        ],
		      },
		      {
		        "group": "Sound",
		        "value": "2 pieces",
		      },
		      {
		        "cells": [
		          "",
		          "2",
		          "Cable",
		        ],
		        "sub": [
		          "CAB",
		        ],
		      },
		    ],
		    "totals": [
		      {
		        "label": "To get ready",
		        "strong": true,
		        "value": "3",
		      },
		    ],
		  },
		  "title": "Pull list",
		}
	`));
	it('the checkout list, with values', async () => expect(await printed('out')).toMatchInlineSnapshot(`
		{
		  "facts": [
		    {
		      "label": "Pickup",
		      "value": "Thu, Dec 10, 2026, 5 PM",
		    },
		    {
		      "label": "Due back",
		      "value": "Fri, Dec 11, 2026, 5 PM",
		    },
		    {
		      "label": "Printed",
		      "value": "Thu, Dec 10, 2026",
		    },
		  ],
		  "kind": "checkout-list",
		  "number": "Booking #1",
		  "parties": [
		    {
		      "label": "Checked out to",
		      "lines": [
		        "Avery Example",
		      ],
		    },
		  ],
		  "ref": 1,
		  "scan": {
		    "label": "Scan to open booking #1",
		    "text": "http://gear.test/b",
		  },
		  "signatures": [
		    {
		      "blank": true,
		      "label": "Received by",
		      "name": "",
		    },
		    {
		      "blank": true,
		      "label": "Handed over by",
		      "name": "",
		    },
		  ],
		  "table": {
		    "columns": [
		      {
		        "check": true,
		        "label": "",
		        "width": 0.35,
		      },
		      {
		        "align": "right",
		        "label": "Qty",
		        "width": 0.5,
		      },
		      {
		        "label": "Item",
		        "width": 4,
		      },
		      {
		        "label": "Code",
		        "width": 1.5,
		      },
		      {
		        "label": "Serial",
		        "width": 1.7,
		      },
		    ],
		    "rows": [
		      {
		        "group": "Camera",
		        "value": "1 piece",
		      },
		      {
		        "cells": [
		          "",
		          "1",
		          "Camera",
		          "C1",
		          "SN-1",
		        ],
		        "sub": [
		          "Back already",
		        ],
		      },
		      {
		        "group": "Lighting",
		        "value": "3 pieces",
		      },
		      {
		        "cells": [
		          "",
		          "1",
		          "Light kit",
		          "KIT1",
		          "",
		        ],
		        "sub": [],
		      },
		      {
		        "cells": [
		          "",
		          "",
		          "Light",
		          "C3",
		          "L-1",
		        ],
		        "inside": true,
		        "sub": [],
		      },
		      {
		        "cells": [
		          "",
		          "",
		          "Light",
		          "C4",
		          "L-2",
		        ],
		        "inside": true,
		        "sub": [],
		      },
		      {
		        "cells": [
		          "",
		          "",
		          "Stand",
		          "C5",
		          "",
		        ],
		        "inside": true,
		        "sub": [],
		      },
		      {
		        "group": "Sound",
		        "value": "4 pieces",
		      },
		      {
		        "cells": [
		          "",
		          "4",
		          "Cable",
		          "CAB",
		          "",
		        ],
		        "sub": [],
		      },
		    ],
		    "totals": [
		      {
		        "label": "Handed over",
		        "strong": true,
		        "value": "8, 1 back already",
		      },
		      {
		        "label": "Still to go out",
		        "value": "3",
		      },
		    ],
		  },
		  "title": "Checkout list",
		}
	`));
	it('what is still out, late', async () => expect(await printed('due', at(24 * 4))).toMatchInlineSnapshot(`
		{
		  "facts": [
		    {
		      "label": "Pickup",
		      "value": "Thu, Dec 10, 5 PM",
		    },
		    {
		      "label": "Was due",
		      "value": "Fri, Dec 11, 5 PM",
		    },
		    {
		      "label": "Printed",
		      "value": "Mon, Dec 14",
		    },
		  ],
		  "kind": "still-out-list",
		  "number": "Booking #1",
		  "parties": [
		    {
		      "label": "Out to",
		      "lines": [
		        "Avery Example",
		      ],
		    },
		  ],
		  "ref": 1,
		  "scan": {
		    "label": "Scan to open booking #1",
		    "text": "http://gear.test/b",
		  },
		  "stamp": {
		    "text": "3 days late",
		    "tone": "danger",
		  },
		  "table": {
		    "columns": [
		      {
		        "check": true,
		        "label": "",
		        "width": 0.35,
		      },
		      {
		        "align": "right",
		        "label": "Qty",
		        "width": 0.5,
		      },
		      {
		        "label": "Item",
		        "width": 4,
		      },
		      {
		        "label": "Code",
		        "width": 1.5,
		      },
		      {
		        "label": "Serial",
		        "width": 1.7,
		      },
		    ],
		    "rows": [
		      {
		        "group": "Lighting",
		        "value": "3 pieces",
		      },
		      {
		        "cells": [
		          "",
		          "1",
		          "Light kit",
		          "KIT1",
		          "",
		        ],
		        "sub": [],
		      },
		      {
		        "cells": [
		          "",
		          "",
		          "Light",
		          "C3",
		          "L-1",
		        ],
		        "inside": true,
		        "sub": [],
		      },
		      {
		        "cells": [
		          "",
		          "",
		          "Light",
		          "C4",
		          "L-2",
		        ],
		        "inside": true,
		        "sub": [],
		      },
		      {
		        "cells": [
		          "",
		          "",
		          "Stand",
		          "C5",
		          "",
		        ],
		        "inside": true,
		        "sub": [],
		      },
		      {
		        "group": "Sound",
		        "value": "4 pieces",
		      },
		      {
		        "cells": [
		          "",
		          "4",
		          "Cable",
		          "CAB",
		          "",
		        ],
		        "sub": [],
		      },
		    ],
		    "totals": [
		      {
		        "label": "Still out",
		        "strong": true,
		        "value": "7",
		      },
		    ],
		  },
		  "title": "Still out",
		}
	`));
	it('all that is booked', async () => expect(await printed('booked')).toMatchInlineSnapshot(`
		{
		  "facts": [
		    {
		      "label": "Pickup",
		      "value": "Thu, Dec 10, 5 PM",
		    },
		    {
		      "label": "Due back",
		      "value": "Fri, Dec 11, 5 PM",
		    },
		    {
		      "label": "Printed",
		      "value": "Thu, Dec 10",
		    },
		  ],
		  "kind": "gear-list",
		  "number": "Booking #1",
		  "parties": [
		    {
		      "label": "For",
		      "lines": [
		        "Avery Example",
		      ],
		    },
		  ],
		  "ref": 1,
		  "scan": {
		    "label": "Scan to open booking #1",
		    "text": "http://gear.test/b",
		  },
		  "table": {
		    "columns": [
		      {
		        "align": "right",
		        "label": "Qty",
		        "width": 0.5,
		      },
		      {
		        "label": "Item",
		        "width": 4,
		      },
		    ],
		    "rows": [
		      {
		        "group": "Camera",
		        "value": "2 pieces",
		      },
		      {
		        "cells": [
		          "2",
		          "Camera",
		        ],
		        "sub": [],
		      },
		      {
		        "group": "Lighting",
		        "value": "1 piece",
		      },
		      {
		        "cells": [
		          "1",
		          "Light kit",
		        ],
		        "sub": [
		          "In it: 2 × Light; Stand",
		        ],
		      },
		      {
		        "group": "Sound",
		        "value": "6 pieces",
		      },
		      {
		        "cells": [
		          "6",
		          "Cable",
		        ],
		        "sub": [],
		      },
		    ],
		    "totals": [
		      {
		        "label": "In all",
		        "strong": true,
		        "value": "9",
		      },
		    ],
		  },
		  "title": "Gear list",
		}
	`));
	it('late in words', () => {
		expect([25, 48, 72].map((h) => lateWords(at(24).toISOString(), at(h)))).toEqual(['Late', '1 day late', '2 days late']);
	});
});

describe('the address of the PDF', () => {
	const ask = (id: string, kind: string, staff: unknown = { id: 1 }) => GET({ params: { id }, url: new URL(`http://gear.test/x?kind=${kind}`), locals: { staff }, request: new Request('http://gear.test/x') } as unknown as Parameters<typeof GET>[0]);
	it('gives a file to staff that no browser keeps or guesses at, and refuses the rest', async () => {
		const r = await ask(String(b), 'pull');
		expect(r.status).toBe(200);
		expect(Object.fromEntries(r.headers)).toEqual({ 'content-type': 'application/pdf', 'content-disposition': expect.stringMatching(/^inline; filename="[\w.-]+\.pdf"$/), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
		expect(Buffer.from(await r.arrayBuffer()).subarray(0, 5).toString()).toBe('%PDF-');
		await expect(ask(String(b), 'pull', null)).rejects.toMatchObject({ status: 401 });
		for (const [id, kind] of [[String(b), 'nope'], [String(b), ''], ['999', 'pull'], ['1e3', 'pull'], ['0', 'pull']]) await expect(ask(id, kind)).rejects.toMatchObject({ status: 404 });
	});
});
