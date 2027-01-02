// The shop’s page for staff: which things are online, their pictures and words, and how orders are taken.
import { createHash } from 'node:crypto';
import type { Block, HookContext, PageContext, PartOf, PluginDb, RecordPart } from '../../lib/plugin-api.ts';
import { HELD, O } from './guard.ts';
import { missedBlock } from './missed.ts';
import { day, when } from '../kit.ts';
import { dayWords, photoProblem, readTarget, plainPicture, sniffImage, targetKey } from './shop.ts';
import { F, HOME, P, ONLINE, KEPT_OFF, photoOf, ratesFor, shopFor, shopOpen, products, offers, placesOf, peopleOf } from './carts.ts';
import { rateOf } from './pages.ts';
import { paysOnline, type Line, type Held } from './checkout.ts';

/** Gear named by a form: a model or a kit model. Packages go on the shop from their own page. */
export type GearTarget = { kind: 'm' | 'k'; id: number };
export const readGear = (v: unknown): GearTarget | null => {
	const t = readTarget(v);
	return t && t.kind !== 'p' ? { kind: t.kind, id: t.id } : null;
};

// ---- Photos. ----
export async function keepPhoto(db: PluginDb, file: FormDataEntryValue | null, alt: string, now: Date): Promise<{ ok: true; id: number | null } | { ok: false; error: string; field: 'photo' | 'alt' }> {
	if (!file || typeof file !== 'object' || !('arrayBuffer' in file) || (file as File).size === 0) return { ok: true, id: null };
	const upload = new Uint8Array(await (file as File).arrayBuffer());
	const why = photoProblem(upload);
	if (why) return { ok: false, error: why, field: 'photo' };
	const b = plainPicture(upload);
	if (!alt) return { ok: false, error: 'Describe the picture for people who can’t see it, like “Black cinema camera with a zoom lens, side view”.', field: 'alt' };
	const s = sniffImage(b)!;
	const r = await db.run(
		`INSERT INTO ${F} (type, b64, hash, w, h, alt, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`, s.type, Buffer.from(b).toString('base64'),
		createHash('sha256').update(b).digest('hex'), s.w, s.h, alt.slice(0, 250), now.toISOString()
	);
	return { ok: true, id: Number(r.lastInsertRowid) };
}

/** The gear's own page: where its words, its picture for the shop and On the shop are. */
const gearHref = (t: { kind: string; id: number }) => (t.kind === 'm' ? `/models/${t.id}` : `/kits/models/${t.id}`) as `/${string}`;

/** On a model's or kit model's page: the picture only the shop shows, for an administrator, while it is on the shop. */
export async function picturePart(ctx: HookContext & { staffRole?: 'admin' | 'staff' }, e: PartOf): Promise<RecordPart | null> {
	if (ctx.staffRole !== 'admin' || (e.kind !== 'model' && e.kind !== 'kit_model')) return null;
	const t: GearTarget = { kind: e.kind === 'model' ? 'm' : 'k', id: e.id };
	const own = photoOf((await ctx.db.get<Parameters<typeof photoOf>[0]>(
		`SELECT p.photo_id, f.hash AS p_hash, f.type AS p_type, f.alt AS p_alt, f.w AS p_w, f.h AS p_h FROM ${P} p JOIN ${F} f ON f.id = p.photo_id WHERE p.target = ?`, targetKey(t)
	)) ?? { photo_id: null, p_hash: null, p_type: null, p_alt: null, p_w: null, p_h: null });
	const [shown] = await products(ctx.db, t, ctx.core);
	if (!own && !shown) return null;
	return { title: 'Picture on the shop', blocks: [
		own
			? { type: 'pictures', label: 'Picture on the shop', items: [own] }
			: { type: 'text', text: shown.photo ? 'Customers see this page’s first picture.' : 'None yet. Customers see the first picture added to this page, or one only for the shop.' },
		{ type: 'fold', id: 'picture', title: own ? 'Change it' : 'Use another one on the shop', blocks: [{ type: 'form', action: 'picture', submit: 'Save', fields: [
			{ name: 'target', label: '', type: 'hidden', value: targetKey(t) },
			{
				name: 'photo', label: own ? 'A new picture (JPEG, PNG or WebP)' : 'Picture (JPEG, PNG or WebP)', type: 'file', accept: 'image/jpeg,image/png,image/webp',
				hint: own ? 'Leave empty to keep this one. Up to 2 MB.' : 'Up to 2 MB; 1600 pixels wide is plenty.'
			},
			{ name: 'alt', label: 'What the picture shows', type: 'text', max: 250, value: own?.alt ?? '', hint: 'Read out to people who can’t see it. Required with a picture.' },
			...(own ? [{ name: 'nophoto', label: 'Take it off: show this page’s first picture', type: 'checkbox' as const }] : [])
		] }] }
	] };
}

// ---- Staff side. ----
const STATUS_WORDS: Record<string, string> = {
	requested: 'Waiting for you to confirm', confirmed: 'Confirmed', declined: 'Declined', let_go: 'Let go: the deposit wasn’t paid',
	paid_late: 'Paid after it was let go', late_done: 'Let go: a late payment, sorted out'
};
export async function adminPage(ctx: PageContext) {
	// The address where a thing's words used to be changed opens the thing.
	const edit = readGear(ctx.url.searchParams.get('edit'));
	if (edit) return { redirect: gearHref(edit) };
	const shop = await shopFor(ctx, ctx.program ?? 'Your shop');
	const open = await shopOpen(ctx), offer = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM (${ONLINE}) o`))!.n);
	const installed = await ctx.core.installed();
	const blocks: Block[] = [];
	const problems = [
		...(installed.includes('pricing') ? [] : ['Install the Pricing plugin: it prices the cart and makes the invoice with the deposit. Without it customers can browse but not book.']),
		...(ctx.core.origin()
			? []
			: ['This app doesn’t know its own address, so search engines get no full addresses and emails carry no links. Ask whoever runs the server to set the address people use (its ORIGIN setting).']),
		...((await ctx.core.emailReady())
			? []
			: ['Email isn’t set up (Settings → Email): customers see their confirmation page, but get no email. Orders the shop would check with an emailed link wait for you below instead, with nothing booked.'])
	];
	// Gear goes on the shop by itself, so some of it may have no price yet: customers see it and can't book it.
	const shown = await offers(ctx), rates = await ratesFor(ctx, shown), unpriced = rates ? shown.filter((p) => rateOf(rates, p.target) === null) : [];
	if (unpriced.length) problems.push(
		`${unpriced.length.toLocaleString('en-US')} ${unpriced.length === 1 ? 'thing on the shop has' : 'things on the shop have'} no day rate, so nobody can book ${unpriced.length === 1 ? 'it' : 'them'} online: ${unpriced.slice(0, 3).map((p) => p.name).join(', ')}${unpriced.length > 3 ? ' and more' : ''}. Give ${unpriced.length === 1 ? 'it' : 'them'} a day rate, or untick “On the shop”.`
	);
	const pays = await paysOnline(ctx, 1);
	if (installed.includes('pricing') && (!pays || !shop.depositPct) && shop.first === 'pay') problems.push(
		`${pays ? 'The shop asks for no deposit' : 'No online payment is set up'}, so nothing is paid when somebody books. Somebody new therefore proves their email address before gear is held for them.`
	);
	const away = Number((await ctx.db.get<{ n: number }>(
		`SELECT count(*) AS n FROM audit_log WHERE action = 'storefront_turned_away' AND at > ?`,
		new Date(ctx.now.getTime() - 30 * 86_400_000).toISOString()
	))?.n ?? 0);
	if (away) problems.push(
		`${away} ${away === 1 ? 'order was' : 'orders were'} turned away in the last 30 days: the shop couldn’t check who placed ${away === 1 ? 'it' : 'them'}, or one place sent too many. Set up email and ORIGIN, so orders are checked with a link.`
	);
	if (problems.length) blocks.push({ type: 'notice', tone: 'warn', title: 'Before customers book', items: problems });
	if (!open) blocks.push({
		type: 'notice', tone: 'info', title: 'The shop isn’t public yet',
		items: ['Nobody outside can open it until something is on it. Gear goes on it by itself once there is some to rent, unless “On the shop” is off on its page.']
	});
	blocks.push({
		type: 'links', style: 'plain',
		items: [
			...(open ? [{ label: 'Open the shop', href: HOME }] : []),
			{ label: 'Shop settings (name, about, deposit)', href: '/settings/plugins/storefront' },
			{ label: `Damage waiver (${shop.waiverPct ? `${shop.waiverPct}%` : 'off'}): set in Pricing`, href: '/settings/plugins/pricing' }
		]
	});

	const asked = await ctx.db.all<Held>(`SELECT * FROM ${HELD} WHERE way = 'ask' AND used_at IS NULL AND expires_at > ? ORDER BY id LIMIT 100`, ctx.now.toISOString());
	if (asked.length) {
		const names = new Map(shown.map((p) => [p.key, p.name]));
		blocks.push({
			type: 'table', caption: 'Requests: nothing is booked yet', columns: ['Who', 'How to reach them', 'Dates', 'Gear', 'Insurance'],
			rows: asked.map((h) => ({
				cells: [
					h.company ? `${h.name} (${h.company})` : h.name, [h.email, h.phone].filter(Boolean).join(', '),
					`${dayWords(h.from_day)} to ${dayWords(h.to_day)}`,
					(JSON.parse(h.lines) as Line[]).map((l) => `${l.qty} × ${names.get(l.target) ?? 'Gear no longer in the shop'}`).join(', '),
					h.insurance === 'own' ? 'Own certificate' : shop.waiverLabel
				],
				actions: [
					{ label: 'Book it', name: h.name, action: 'accept', values: { id: h.id } },
					{
						label: 'Turn it down', name: h.name, action: 'refuse', values: { id: h.id }, tone: 'danger' as const,
						confirm: 'Turn this request down? Nothing was booked. They aren’t told, so get in touch with them.'
					}
				]
			}))
		});
	}
	const orders = await ctx.db.all<{
		id: number; booking_id: number; status: string; insurance: string; created_at: string; bstatus: string | null; pickup_at: string | null;
		name: string | null; source: string; pay_by: string | null
	}>(
		`SELECT o.id, o.booking_id, o.status, o.insurance, o.created_at, b.status AS bstatus, b.pickup_at, br.name, o.source, o.pay_by FROM ${O} o LEFT JOIN bookings b ON b.id = o.booking_id LEFT JOIN borrowers br ON br.id = b.borrower_id ORDER BY CASE o.status WHEN 'requested' THEN 0 WHEN 'paid_late' THEN 0 ELSE 1 END, o.id DESC LIMIT 100`
	);
	blocks.push({
		type: 'table', caption: 'Online orders', columns: ['Booking', 'Who', 'Pick-up', 'Insurance', 'From', 'Status'], empty: 'No orders yet.',
		rows: orders.map((o) => ({
			cells: [
				{ text: String(o.booking_id), href: `/bookings/${o.booking_id}` }, o.name ?? 'Removed',
				o.pickup_at ? day(o.pickup_at, ctx.zone) : '',
				o.insurance === 'own' ? (o.source === 'kiosk' ? 'Own certificate: check it at pick-up' : 'Own certificate') : shop.waiverLabel,
				o.source === 'kiosk' ? 'Kiosk' : 'Website',
				o.status === 'paid_late'
					? { text: STATUS_WORDS.paid_late, tone: 'danger' as const }
					: o.status === 'let_go' || o.status === 'late_done'
						? STATUS_WORDS[o.status]
						: o.bstatus === 'cancelled'
							? { text: 'Cancelled', tone: 'danger' as const }
							: o.pay_by
								? { text: `Waiting for the deposit until ${when(o.pay_by, ctx.zone)}`, tone: 'warn' as const }
								: o.status === 'requested' ? { text: STATUS_WORDS.requested, tone: 'warn' as const } : (STATUS_WORDS[o.status] ?? o.status)
			],
			actions: o.status === 'requested' && o.bstatus !== 'cancelled'
				? [
					{ label: 'Confirm', action: 'approve', values: { id: o.id } },
					{ label: 'Decline', action: 'decline', values: { id: o.id }, tone: 'danger' as const, confirm: 'Decline this order? Its booking is cancelled and the customer is told.' }
				]
				: o.status === 'paid_late'
					? [{
						label: 'It’s sorted out', name: `It’s sorted out: booking ${o.booking_id}`, action: 'sorted', values: { id: o.id },
						confirm: 'Did you give the money back, or book the gear again? The money is on the voided invoice, in Pricing.'
					}]
					: o.pay_by && o.bstatus === 'reserved' ? [{ label: 'Keep it without', name: `Keep it without: booking ${o.booking_id}`, action: 'keep', values: { id: o.id } }] : []
		}))
	});

	const OFF = 50, off = await ctx.db.all<{ target: string; name: string }>(`SELECT o.target, o.name FROM (${KEPT_OFF}) o ORDER BY lower(o.name), o.target LIMIT ${OFF + 1}`);
	blocks.push({
		type: 'section', title: 'Gear on the shop', id: 'gear', blocks: [
			{
				type: 'text',
				text: `${offer ? `${offer.toLocaleString('en-US')} ${offer === 1 ? 'thing is' : 'things are'} on it. ` : ''}Gear goes on it by itself. To keep something off, untick “On the shop” on its page. For many at once, tick them in the list of models and choose Change them.`
			},
			...(off.length
				? [{
					type: 'table' as const, caption: 'Kept off the shop', columns: ['Gear'],
					rows: off.slice(0, OFF).map((x) => ({
						cells: [{ text: x.name, href: gearHref(readGear(x.target)!) }],
						actions: [{ label: 'Put it on the shop', name: `Put it on the shop: ${x.name}`, action: 'list', values: { target: x.target } }]
					}))
				}]
				: []),
			{
				type: 'links', style: 'plain', items: off.length
					? [{ label: off.length > OFF ? `All the models kept off (these are the first ${OFF})` : 'The models kept off, as a list', href: '/models?f_storefront__online=no' }, { label: 'Kit models kept off', href: '/kits/models?f_storefront__online=no' }]
					: [{ label: 'Models', href: '/models' }, { label: 'Kit models', href: '/kits/models' }]
			}
		]
	});

	const missing = await missedBlock(ctx.db, ctx.zone);
	if (missing) blocks.push(missing);
	const people = await peopleOf(ctx.db);
	blocks.push({
		type: 'section', title: 'Founders and staff (About us)', id: 'people', blocks: [
			{ type: 'table', caption: 'People on the about page', people: [0], columns: ['Name', 'Role', 'Shown as', 'Picture'], empty: 'Nobody yet.',
				rows: people.map((x) =>
					({
						cells: [x.name, x.role, x.kind === 'founder' ? 'Founder' : 'Staff', x.photo_id ? 'Yes' : 'None'],
						actions: [{ label: 'Remove', action: 'unperson', values: { id: x.id }, confirm: `Take ${x.name} off the about page?` }]
					})) },
			{ type: 'fold', title: 'Add someone', open: false, blocks: [{ type: 'form', id: 'person', action: 'person', submit: 'Add them', fields: [
				{ name: 'name', label: 'Name', type: 'text', max: 120, required: true },
				{ name: 'role', label: 'Role', type: 'text', max: 120, hint: 'Like “Co-founder” or “Rental manager”.' },
				{ name: 'kind', label: 'Shown as', type: 'select', required: true, options: [{ value: 'founder', label: 'Founder' }, { value: 'staff', label: 'Staff' }] },
				{ name: 'bio', label: 'A few words about them', type: 'textarea' },
				{ name: 'photo', label: 'Photo (JPEG, PNG or WebP)', type: 'file', accept: 'image/jpeg,image/png,image/webp', hint: 'Optional. Up to 2 MB.' },
				{ name: 'alt', label: 'What the photo shows', type: 'text', max: 250, hint: 'Required with a photo, like “Jordan Avery smiling at the counter”.' }
			] }] }
		]
	});

	const places = await placesOf(ctx.db);
	blocks.push({
		type: 'section', title: 'Locations', id: 'places', blocks: [
			{ type: 'table', caption: 'Locations', columns: ['Name', 'Address', 'Phone'], empty: 'No locations yet.',
				rows: places.map((p) =>
					({
						cells: [p.name || shop.name, [p.street, p.city, p.region, p.postal].filter(Boolean).join(', '), p.phone],
						actions: [{ label: 'Remove', action: 'unplace', values: { id: p.id }, confirm: 'Remove this location?' }]
					})) },
			{ type: 'fold', title: 'Add a location', open: false, blocks: [{ type: 'form', id: 'place', action: 'place', submit: 'Add the location', fields: [
				{ name: 'name', label: 'Name', type: 'text', max: 120, hint: 'Like “Downtown”. Leave empty for the shop’s name.' },
				{ name: 'street', label: 'Street address', type: 'text', required: true },
				{ name: 'city', label: 'City', type: 'text', required: true },
				{ name: 'region', label: 'State or region', type: 'text' },
				{ name: 'postal', label: 'ZIP or postal code', type: 'text' },
				{ name: 'country', label: 'Country', type: 'text', value: 'US', hint: 'Two letters, like US.' },
				{ name: 'phone', label: 'Phone', type: 'text' },
				{
					name: 'hours', label: 'Hours, in words', type: 'textarea',
					hint: installed.includes('hours') ? 'Optional: the Opening hours plugin’s week is shown and given to search engines already.' : 'Like “Monday to Friday, 9 AM to 6 PM”.'
				},
				{ name: 'lat', label: 'Latitude', type: 'text', hint: 'Optional, like 33.7701.' },
				{ name: 'lng', label: 'Longitude', type: 'text', hint: 'Optional, like -118.1937.' }
			] }] }
		]
	});
	return {
		title: 'Storefront',
		intro: open
			? `The public rental website at ${HOME}. Customers pick dates, see what is free, and book with a deposit.`
			: 'A public rental website: customers pick dates, see what is free, and book with a deposit.',
		blocks
	};
}
