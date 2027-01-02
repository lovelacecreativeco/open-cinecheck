// A busy rental house for the README's pictures (readme-pictures.ts): the sample gear under the names it is rented by, more of
// it, and three months of rentals with their invoices. Written straight into a made-up server's own database, never a real one.
import Database from 'better-sqlite3';

/** What the sample gear is called here, its day rate and its value, in dollars. */
const NAMES: Record<string, [name: string, rate: number, value: number]> = {
	'Camcorder': ['Canon XA45', 75, 1900], 'Mirrorless camera': ['Canon EOS R5', 125, 3400], 'Action camera': ['Canon EOS R', 65, 1300],
	'Gimbal stabilizer': ['DJI RS 2 Pro', 60, 850], 'Slider': ['Proaim Zeal slider', 35, 500], 'Shotgun microphone': ['Sennheiser MKH 416', 45, 1000],
	'Wireless lavalier kit': ['Sennheiser EW G4 wireless', 40, 650], 'Handheld recorder': ['Zoom H4n Pro', 20, 230], 'LED light panel': ['Dracast LED panel', 30, 450],
	'Light stand': ['Impact light stand', 8, 90], 'Boom pole': ['Rode Boompole', 10, 150], 'Monopod': ['Manfrotto XPRO monopod', 18, 320],
	'Reflector 5-in-1': ['Neewer 5-in-1 reflector', 6, 40], 'Headphones': ['Sony MDR-7506', 6, 100], 'XLR cable 25 ft': ['XLR cable 25 ft', 3, 30],
	'SD card 64 GB': ['Lexar SD card 64 GB', 4, 30], 'Camera battery': ['Canon LP-E6N battery', 5, 80], 'Battery charger': ['Watson dual charger', 5, 60],
	'Green screen backdrop': ['Westcott green screen', 20, 180], 'Tripod': ['Manfrotto 055 tripod', 25, 480]
};
/** The rest of the shelves. */
const MORE: Array<[name: string, category: string, count: number, rate: number, value: number]> = [
	['Aputure LS 600d', 'Lighting', 4, 95, 1900], ['Aputure STORM 1200x', 'Lighting', 2, 165, 4000], ['Aputure STORM 400x', 'Lighting', 3, 80, 1400], ['Aputure STORM 80c', 'Lighting', 4, 45, 700],
	['Aputure MC', 'Lighting', 8, 12, 90], ['Aputure Light Dome III', 'Lighting', 3, 20, 230], ['amaran F21c', 'Lighting', 3, 35, 400], ['Nanlite FS-300B', 'Lighting', 3, 40, 450], ['Kino Flo 4Bank', 'Lighting', 2, 55, 1100],
	['Canon RF 24-105mm f/4L', 'Lenses', 3, 35, 1300], ['Canon EF 24-105mm f/4L', 'Lenses', 3, 30, 1100], ['Rokinon 24mm T1.5', 'Lenses', 2, 22, 450], ['Rokinon 35mm T1.5', 'Lenses', 2, 22, 450], ['Rokinon 50mm T1.5', 'Lenses', 2, 22, 450], ['Rokinon 85mm T1.5', 'Lenses', 2, 22, 400],
	['SmallHD 1303 monitor', 'Monitors', 2, 90, 2800], ['Atomos Ninja V', 'Monitors', 3, 40, 600], ['Hollyland Mars 4K', 'Monitors', 2, 45, 700],
	['Sound Devices MixPre-6 II', 'Audio', 2, 65, 1100], ['Sound Devices MixPre-3 II', 'Audio', 2, 50, 800], ['Zoom F4', 'Audio', 2, 35, 600], ['Rode Blimp', 'Audio', 3, 18, 300], ['Shure SM58', 'Audio', 4, 8, 100], ['Tentacle Sync E', 'Audio', 4, 15, 250],
	['Matthews C-stand 40 in', 'Grip', 12, 9, 220], ['Matthews apple box', 'Grip', 8, 3, 40], ['Matthews sandbag 25 lb', 'Grip', 16, 2, 45], ['Dana Dolly', 'Grip', 1, 75, 1300], ['Kupo high roller stand', 'Grip', 3, 18, 350], ['Floppy flag 40 in', 'Grip', 4, 8, 80],
	['DJI Mavic Air 2', 'Cameras', 2, 85, 1000], ['Tilta Mirage matte box', 'Accessories', 2, 25, 400], ['V-mount battery 98 Wh', 'Accessories', 10, 12, 200], ['CFexpress card 256 GB', 'Accessories', 6, 12, 200]
];
/** As a file for the page that takes a gear list. */
export const gearList = (): string => 'name,category,serial,quantity,kit\n' + MORE.map(([name, category, count]) => `"${name}",${category},,${count},`).join('\n');

const COMPANIES: Array<[company: string, ...people: string[]]> = [
	['Harbor Light Films', 'Ada Park'], ['Marlow & Finch', 'Nora Finch', 'Theo Marlow'], ['Paper Kite Studio', 'Iris Vale'], ['Northlight Pictures', 'Owen Hale', 'June Abbott'],
	['Saltwater Docs', 'Maya Chen'], ['Copper Row', 'Felix Stone'], ['Second Sun', 'Tess Lin'], ['Oak & Ember', 'Ravi Nair']
];
const ALONE = ['Ben Ortiz', 'Leo Grant', 'Priya Shah', 'Noah Wells'];
const SETS = [
	['Canon EOS R5', 'Canon RF 24-105mm f/4L', 'Manfrotto 055 tripod', 'CFexpress card 256 GB', 'Canon LP-E6N battery'], ['Aputure LS 600d', 'Aputure Light Dome III', 'Matthews C-stand 40 in', 'Matthews sandbag 25 lb'],
	['Canon XA45', 'Manfrotto XPRO monopod', 'Sennheiser EW G4 wireless', 'Sony MDR-7506'], ['Sound Devices MixPre-6 II', 'Sennheiser MKH 416', 'Rode Boompole', 'Rode Blimp'],
	['Canon EOS R5', 'DJI RS 2 Pro', 'Atomos Ninja V', 'V-mount battery 98 Wh'], ['Aputure STORM 1200x', 'Kupo high roller stand', 'Floppy flag 40 in', 'Matthews apple box'],
	['Rokinon 24mm T1.5', 'Rokinon 35mm T1.5', 'Rokinon 50mm T1.5', 'Rokinon 85mm T1.5', 'Tilta Mirage matte box'], ['Aputure STORM 80c', 'Aputure MC', 'amaran F21c', 'Impact light stand'],
	['SmallHD 1303 monitor', 'Hollyland Mars 4K', 'V-mount battery 98 Wh'], ['DJI Mavic Air 2', 'Lexar SD card 64 GB'], ['Dana Dolly', 'Matthews apple box', 'Matthews sandbag 25 lb'], ['Zoom F4', 'Shure SM58', 'XLR cable 25 ft', 'Tentacle Sync E']
];

const DEALS: Array<[name: string, company: string, stage: string, dollars: number]> = [
	['Spring campaign, two weeks', 'Marlow & Finch', 'New', 8400], ['Documentary, coast unit', 'Saltwater Docs', 'New', 5200], ['Music video', 'Second Sun', 'New', 1900],
	['Feature, second unit', 'Northlight Pictures', 'Talking', 18600], ['Cooking series', 'Oak & Ember', 'Talking', 7300],
	['Product films', 'Copper Row', 'Quote sent', 4650], ['Short film package', 'Paper Kite Studio', 'Quote sent', 2380], ['Holiday spot', 'Harbor Light Films', 'Won', 6120], ['Interview days', 'Saltwater Docs', 'Won', 3240]
];
const SHOP: Array<[name: string, blurb: string]> = [
	['Aputure LS 600d', 'A daylight LED with the punch of an HMI, on a battery or the wall.'], ['Sound Devices MixPre-6 II', 'Four preamps and timecode, for a small sound kit.'],
	['SmallHD 1303 monitor', 'A 13 inch production monitor you can read in daylight.'], ['Canon RF 24-105mm f/4L', 'The zoom most shoots leave on the camera.'],
	['Atomos Ninja V', 'A 5 inch monitor that records, with a drive and a battery.'], ['DJI Mavic Air 2', 'A folding drone with three batteries. Bring your license.']
];

/** Gives the sample gear its names and prices. Run once, when nothing is open on it. */
export function nameGear(file: string): void {
	const db = new Database(file), now = new Date().toISOString();
	const rename = db.prepare('UPDATE models SET name = ? WHERE name = ?'), id = db.prepare('SELECT id FROM models WHERE name = ?');
	const field = db.prepare("INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) VALUES (?, ?, 'model', ?, (SELECT created_at FROM models WHERE id = ?), ?) ON CONFLICT (plugin, field, entity, entity_id) DO UPDATE SET value = excluded.value");
	const price = (name: string, rate: number, value: number) => {
		const m = (id.get(name) as { id: number } | undefined)?.id;
		if (!m) throw new Error(`There is no ${name}.`);
		field.run('pricing', 'day_rate', m, m, String(rate * 100));
		field.run('core', 'value', m, m, String(value * 100));
	};
	db.transaction(() => {
		for (const [was, [name, rate, value]] of Object.entries(NAMES)) { rename.run(name, was); price(name, rate, value); }
		for (const [name, , , rate, value] of MORE) price(name, rate, value);
		// Invoices made before say what they said, by the new names.
		for (const [was, [name]] of Object.entries(NAMES)) for (const column of ['name', 'label']) db.prepare(`UPDATE p_pricing_lines SET ${column} = replace(${column}, ?, ?) WHERE ${column} LIKE ?`).run(was, name, `%${was}%`);
		db.prepare('UPDATE models SET updated_at = ?').run(now);
	})();
	db.close();
}

/** Three months behind and three weeks ahead: rentals, who has what, companies, and invoices paid and not. */
export function fillBook(file: string): void {
	const db = new Database(file), DAY = 86_400_000, now = Date.now(), iso = (t: number) => new Date(t).toISOString();
	// The same numbers each time, so a picture taken again is the same picture.
	let seed = 7;
	const dice = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
	const one = <T,>(sql: string, ...a: unknown[]) => db.prepare(sql).get(...a) as T;
	const made = (sql: string, ...a: unknown[]) => Number(db.prepare(sql).run(...a).lastInsertRowid);
	db.transaction(() => {
		const people: Array<{ id: number; company: number | null; billed: string }> = [];
		const person = (name: string) => one<{ id: number } | undefined>('SELECT id FROM borrowers WHERE name = ?', name)?.id ?? made('INSERT INTO borrowers (name, email, created_at) VALUES (?, ?, ?)', name, `${name.split(' ')[0].toLowerCase()}@example.org`, iso(now - 120 * DAY));
		for (const [company, ...names] of COMPANIES) {
			const at = iso(now - 120 * DAY);
			const c = one<{ id: number } | undefined>('SELECT id FROM p_crm_companies WHERE name = ?', company)?.id ?? made('INSERT INTO p_crm_companies (name, email, created_at, updated_at) VALUES (?, ?, ?, ?)', company, 'accounts@example.org', at, at);
			for (const name of names) {
				const id = person(name);
				db.prepare('UPDATE borrowers SET group_name = ? WHERE id = ?').run(company, id);
				db.prepare("INSERT INTO p_crm_contacts (name, role, company_id, borrower_id, created_at, updated_at) VALUES (?, 'Producer', ?, ?, ?, ?) ON CONFLICT (borrower_id) DO UPDATE SET company_id = excluded.company_id").run(name, c, id, at, at);
				people.push({ id, company: c, billed: company });
			}
		}
		for (const name of ALONE) people.push({ id: person(name), company: null, billed: name });
		const items = db.prepare("SELECT id FROM items WHERE model_id = ? AND status = 'in_service' AND kit_id IS NULL ORDER BY id");
		/** Until when each piece is taken, so nothing is out twice. */
		const taken = new Map<number, number>();
		for (const r of db.prepare("SELECT a.item_id AS id, max(b.return_at) AS until FROM assignments a JOIN bookings b ON b.id = a.booking_id GROUP BY a.item_id").all() as Array<{ id: number; until: string }>) taken.set(r.id, Date.parse(r.until));
		const noon = new Date(now); noon.setHours(12, 0, 0, 0);
		let number = 1000;
		for (let ago = 91; ago >= -20; ago--) {
			const day = noon.getTime() - ago * DAY, week = new Date(day).getDay();
			if (week === 0 || (week === 6 && dice(3))) continue;
			// A little busier every month.
			const many = (ago > 0 ? 2 + dice(3) + (ago < 50 ? 1 : 0) + (ago < 20 ? 1 : 0) : 1 + dice(3)) + (week === 5 ? 1 : 0);
			for (let i = 0; i < many; i++) {
				const who = people[dice(people.length)], set = SETS[dice(SETS.length)], days = 1 + dice(4), from = day + (dice(16) - 8) * 1_800_000, to = from + days * DAY;
				const status = from > now ? 'reserved' : to > now - (ago < 4 && !dice(3) ? 2 * DAY : 0) && ago < 6 ? 'out' : 'returned';
				const lines = set.flatMap((name) => {
					const m = one<{ id: number; category: string; rate: string } | undefined>("SELECT m.id, c.name AS category, f.value AS rate FROM models m LEFT JOIN categories c ON c.id = m.category_id LEFT JOIN record_fields f ON f.entity = 'model' AND f.entity_id = m.id AND f.field = 'day_rate' WHERE m.name = ?", name);
					if (!m) throw new Error(`There is no ${name}.`);
					const free = (items.all(m.id) as Array<{ id: number }>).filter((x) => (taken.get(x.id) ?? 0) < from), qty = Math.min(free.length, 1 + (free.length > 4 ? dice(3) : 0));
					return qty ? [{ ...m, name, qty, pieces: free.slice(0, qty) }] : [];
				});
				if (!lines.length) continue;
				const booking = made('INSERT INTO bookings (borrower_id, pickup_at, return_at, status, created_by, created_at) VALUES (?, ?, ?, ?, 1, ?)', who.id, iso(from), iso(to), status, iso(Math.min(from, now) - 3 * DAY));
				for (const l of lines) {
					const line = made('INSERT INTO booking_lines (booking_id, model_id, qty) VALUES (?, ?, ?)', booking, l.id, l.qty);
					for (const x of l.pieces) {
						taken.set(x.id, status === 'out' ? now + 30 * DAY : to);
						if (status !== 'reserved') made("INSERT INTO assignments (booking_id, line_id, item_id, out_at, out_by, in_at, in_by, in_how) VALUES (?, ?, ?, ?, 1, ?, ?, ?)", booking, line, x.id, iso(from), ...(status === 'returned' ? [iso(to), 1, 'scan'] : [null, null, null]));
					}
				}
				if (status === 'reserved' && dice(3)) continue;
				const rent = lines.reduce((n, l) => n + l.qty * Number(l.rate) * days, 0), tax = Math.round(rent * 0.095), paid = ago > 12 || (ago > 2 && dice(3) > 0), issued = iso(Math.min(from, now));
				const bill = made(
					`INSERT INTO p_pricing_invoices (number, booking_id, borrower_id, status, currency, subtotal_cents, tax_cents, total_cents, paid_cents, token, due_on, created_at, created_by, issued_at, paid_at, rental_days, tax_rate_bp, tax_rate_mp, updated_at, kept)
					 VALUES (?, ?, ?, ?, 'USD', ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 950, 9500, ?, ?)`,
					`INV-${number}`, booking, who.id, paid ? 'paid' : 'open', rent, tax, rent + tax, paid ? rent + tax : 0, `picture${String(number++).padStart(40, '0')}`, iso(from + 14 * DAY).slice(0, 10), issued, issued, paid ? iso(Math.min(now, from + 3 * DAY)) : null, days, issued,
					JSON.stringify({ party: { label: 'Bill to', lines: [who.billed] }, from: [], sections: [], head: { name: 'Harbor Rentals', lines: [] }, zone: 'America/Los_Angeles', word: 'Rental', contact: 'hello@harbor-rentals.example' })
				);
				lines.forEach((l, sort) => made("INSERT INTO p_pricing_lines (invoice_id, kind, label, qty, unit_cents, amount_cents, auto, sort, target, days, name, grp, grp_sort) VALUES (?, 'rental', ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, 0)", bill, l.name, l.qty, Number(l.rate) * days, l.qty * Number(l.rate) * days, sort + 1, `m${l.id}`, days, l.name, l.category));
				if (who.company) db.prepare('INSERT INTO p_crm_bills (invoice_id, company_id, name, set_at, set_by) VALUES (?, ?, ?, ?, 1)').run(bill, who.company, who.billed, issued);
				if (paid) made("INSERT INTO p_pricing_payments (invoice_id, provider, provider_ref, amount_cents, currency, at, staff_id) VALUES (?, 'Card', ?, ?, 'USD', ?, 1)", bill, `picture-${bill}`, rent + tax, iso(Math.min(now, from + 3 * DAY)));
			}
		}
		// Two that should have been back yesterday.
		const late = new Set<number>();
		for (const b of db.prepare(`SELECT b.id, b.borrower_id AS who FROM bookings b JOIN borrowers p ON p.id = b.borrower_id JOIN assignments a ON a.booking_id = b.id AND a.in_at IS NULL
			WHERE b.status = 'out' AND b.id > 10 AND b.pickup_at < ? AND p.group_name <> '' GROUP BY b.id HAVING count(*) BETWEEN 2 AND 7 ORDER BY b.id`).all(iso(now - 1.2 * DAY)) as Array<{ id: number; who: number }>) {
			if (late.size === 2 || late.has(b.who)) continue;
			late.add(b.who);
			db.prepare('UPDATE bookings SET return_at = ? WHERE id = ?').run(iso(now - DAY + 3_600_000), b.id);
		}
		// Work on its way, on the board of deals.
		DEALS.forEach(([name, company, stage, dollars], i) => {
			const at = iso(now - (20 - i) * DAY), c = one<{ id: number }>('SELECT id FROM p_crm_companies WHERE name = ?', company).id;
			made('INSERT INTO p_crm_deals (name, company_id, stage_id, value_cents, close_on, owner_id, created_at, updated_at, stage_at, closed_at) VALUES (?, ?, (SELECT id FROM p_crm_stages WHERE name = ?), ?, ?, 1, ?, ?, ?, ?)', name, c, stage, dollars * 100, iso(now + (8 + i * 3) * DAY).slice(0, 10), at, at, at, stage === 'Won' ? at : null);
		});
		// The words customers read about it.
		for (const [name, blurb] of SHOP) for (const [key, value] of [['online', '1'], ['shop_description', blurb]])
			db.prepare("INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'storefront', ?, 'model', id, created_at, ? FROM models WHERE name = ? ON CONFLICT DO NOTHING").run(key, value, name);
	})();
	db.close();
}
