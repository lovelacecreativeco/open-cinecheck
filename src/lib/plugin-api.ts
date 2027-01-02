// The only module a plugin imports from the core (src/lib/plugin-api.md). Types and small helpers, nothing else.
/** The database as a plugin sees it: SQL text with bound parameters, the same on SQLite and Postgres. */
export interface PluginDb {
	/** Read rows. Parameters are bound with ?, never put into the SQL text. Every call is awaited: the database may be
	 *  SQLite or Postgres. Write SQL both understand (lower(x) rather than COLLATE NOCASE, ISO text for times). */
	all<T>(sqlText: string, ...params: unknown[]): Promise<T[]>;
	get<T>(sqlText: string, ...params: unknown[]): Promise<T | undefined>;
	run(sqlText: string, ...params: unknown[]): Promise<{ changes: number; lastInsertRowid: number }>;
	/** Which database this is, for the rare query that has to differ. */
	dialect(): Promise<'sqlite' | 'postgres'>;
}

/** What a hook is handed. */
export interface HookContext {
	/** The core's open transaction: hooks run inside the custody write, so a refusal rolls it back. */
	db: PluginDb;
	core: CoreApi;
	settings: Record<string, unknown>;
	now: Date;
	staffId: number | null;
	/** The program's time zone (IANA name), for anything that depends on the local date. */
	zone: string;
	/** The program's wording (borrower, booking…), as on a page. Optional: an older core leaves it out. */
	terms?: Record<string, string>;
	/** The program's name. Optional: an older core leaves it out. */
	program?: string;
}

/** A hook that answers for one member of staff: what they are in this plugin, and what their role holds. */
export interface StaffContext extends HookContext { staffRole: 'admin' | 'staff'; can(permission: string): boolean }
/** Rows of a list of bookings, asked about together (the `bookingColumns` hook): Bookings (`bookings`) or Who has what (`out`), at most 100. */
export interface ListAsk {
	list: 'bookings' | 'out'; bookingIds: number[];
	/** The columns somebody looks at, by your own `key`. The others can come back without cells: leave out what takes time. Not given: all of them. */
	wanted?: string[]
}
/** One cell of a plugin's column: words, or tags in their colors. `sort` is what the column sorts by, when it isn't the words. */
export interface BookingCell {
	bookingId: number; text?: string; tags?: string[]; sort?: string | number; /** Small, after the words: what kind of figure it is ("estimate"). */ note?: string;
	href?: string; tone?: 'ok' | 'warn' | 'danger'
}
/**
 * A column a plugin puts on the lists of bookings (src/lib/plugin-api.md, "Columns on lists"). People turn it on and off under
 * Columns, sort by it, and have it in the CSV; it is gone while the plugin is off.
 */
export interface BookingColumn {
	/** Its name here, a to z, digits and dashes. It never changes: people's choices are kept by it. */
	key: string;
	label: string;
	/** `money` stands to the right. */
	kind?: 'text' | 'tags' | 'money';
	/** In sight until somebody turns it off. Left out: waiting under Columns. */
	shown?: boolean;
	/** The tags there can be: the list can then be narrowed to one of them. */
	choices?: string[];
	/** One for each booking that has something to say. */
	cells: BookingCell[];
}
/** One of the lists in “Needs attention” on Home (the `listLinks` hook), and the bookings on it: the first 200. */
export interface AttentionList { list: 'overdue' | 'dropped_off' | 'short' | 'not_collected'; count: number; bookingIds: number[] }
/** What a plugin found for Find (the `find` hook). `icon` is the plugin's own when it is left out. */
export interface FoundHere { label: string; rows: Array<{ label: string; note?: string; href: string; icon?: PluginIcon }> }

/** A link a plugin offers next to its words: "Sign now", "Open the form". `href` is inside the app. */
export interface PluginAction { label: string; href: string }

/** `hold: true` means the scan is fine but waits on something the plugin owns (a signature): the core keeps the
 *  label on the booking ("waiting to go out") so staff can hand it over in one press once the wait is over. */
/** `field` (beforeBooking only): the time the refusal is about, so the booking form shows it under that box. */
export type HookResult = { ok: true } | { ok: false; reason: string; hold?: boolean; action?: PluginAction; field?: 'pickup' | 'return' };

/** Something a plugin wants staff to see on a booking or a borrower's page. Words always, never color alone. */
export interface PluginNotice {
	tone: 'ok' | 'info' | 'warn' | 'error'; title: string; text?: string; action?: PluginAction;
	/** On a booking's page: also in the strip on top, beside pickup and return, where it links to `action`. For the one number
	 *  somebody opens the booking to see: “Margin”, “$352.00”, and a few small words under it. It isn't said again below. */
	fact?: { label: string; value: string; note?: string };
	/** On a booking's page: only for staff with this right (`profit.use`), when it says more than everybody may know. */
	permission?: string;
	/** On a booking's page: one button under `fact`, which presses `action` on this plugin's page `page` ('' for the first) with
	 *  these values. Answer with `{ redirect: '/bookings/12?pressed=<plugin id>' }` to bring them back: the page then says `fact` as
	 *  it is now. For what is done many times a day. */
	press?: { label: string; page: string; action: string; values?: Record<string, string | number> };
}

/** One thing somebody needs before they can book or pick up. `for` when it is only for some gear or one part: "Gear that
 *  needs training"; left out, nothing can go out to them without it. */
export interface BookingStep { done: boolean; label: string; text?: string; for?: string }

/** One labeled item, or (counted stock, opencinecheck.com/docs/catalog/counted-stock) `qty` pieces of a counted model: then `itemId` is 0 and
 *  `itemCode` is the model's (or its option's) label code. `optionId` is the item's or the pieces' option, or null. */
export interface CheckoutEvent { bookingId: number; itemId: number; itemCode: string; modelId: number; kitId: number | null; qty?: number; optionId?: number | null }
/** Gear is about to go from one person to another without coming back first. */
export interface TransferEvent { bookingId: number; fromBorrowerId: number; toBorrowerId: number; gearOut: boolean }
/** An item back, or (counted stock) pieces counted back: then `itemId` and `assignmentId` are 0 and `qty`, `modelId`
 *  and `missing`/`damaged` say what was counted. */
export interface CheckinEvent { bookingId: number; itemId: number; assignmentId: number; qty?: number; modelId?: number; optionId?: number | null; missing?: number; damaged?: number }
/** A booking that was made or changed. */
export interface BookingEvent { bookingId: number; borrowerId: number; status: string }
/** Somebody of the staff looks at a booking; `viewer` is who, when it is known. */
export interface BookingLook { bookingId: number; borrowerId: number; status: string; viewer?: number }
/** A booking about to be made: what is asked for, before anything is written. */
export interface NewBookingEvent {
	borrowerId: number; pickupAt: Date; returnAt: Date;
	lines: Array<{ modelId: number | null; kitModelId: number | null; /** The option asked for, or null for any option (or a model without options). */ optionId?: number | null; qty: number }>;
	byScan: boolean; reopens?: number
}
/** Gear that just went out (after the commit): one per item, a kit's items each with its kitId. */
/** Counted stock (opencinecheck.com/docs/catalog/counted-stock): one event for the pieces counted out, `itemId` 0 and `qty` how many. */
export interface OutEvent { bookingId: number; borrowerId: number; itemId: number; itemCode: string; modelId: number; kitId: number | null; qty?: number; optionId?: number | null }
/** A person whose record was made or changed. */
export interface BorrowerEvent { borrowerId: number }
/** An item's or a kit's page, for `recordLinks`. `code` is what its label holds. */
export interface GearRecord { kind: 'item' | 'kit'; id: number; code: string }
/** The record a plugin's part stands on (`recordParts`). */
export interface PartOf { kind: 'model' | 'kit_model' | 'item' | 'kit' | 'borrower' | 'booking'; id: number }
/** A plugin's own part of a record's page: what it knows about this one, and the forms to change it, on a tray the core draws
 *  (src/lib/plugin-api.md, "On the record it is about"). */
export interface RecordPart {
	title: string; blocks: Block[];
	/** Which of your pages has the actions its forms name ('' for the first). The answer is shown on the record. */
	page?: string;
	/** One link beside the title, to where there is more ("All service"). */
	link?: BlockLink
}
/** A field of a record about to change, for `fieldChanging`. Both are as kept: money in whole cents, a tick as '1', one
 *  that starts on and is off as '0'. */
export interface FieldChange { kind: RecordKind; id: number; field: string; from: string | null; to: string | null }
/** A record's own page that isn't an item's or a kit's (those have `recordLinks`), for `aboutLinks`: a person, a model,
 *  or what a plugin's page shows (`PluginPage.record`). */
export interface AboutRecord { kind: string; id: number }
/** Gear a booking is short of: a model, one option of it, or a kit model. `qty` is what was asked for. `free` is how many
 *  of them there are, given for a booking that is made already (`NotFree.bookingId`). */
export interface ShortLine { modelId: number | null; optionId: number | null; kitModelId: number | null; qty: number; name: string; free?: number }
/** A booking refused because some of its gear isn't free, for `notFree`: who it was for, when, and only what is short.
 *  `may` asks what the person booking may do. `bookingId` when the booking is made already and became short since: its page
 *  shows the links with what is missing, so a plugin says it there and not in a notice of its own. */
export interface NotFree { bookingId?: number; may: (permission: string) => boolean; borrowerId: number; from: Date; to: Date; lines: ShortLine[] }
/** Gear that just went out or came back by a scan, for `scanNotes`: the items (a kit's are all there) and the kit, if one. */
export interface ScanDone { way: 'out' | 'in'; bookingId: number; itemIds: number[]; kitId: number | null }
/** Something scanned at Scan that wasn't a check-in, for `scanLinks`: a kit or an item, or a number nothing here has
 *  (`found` null; `tag` says it reads as an NFC or RFID tag's). `may` asks what the person scanning may do. */
export interface ScannedEvent { found: 'item' | 'kit' | null; id: number | null; code: string; tag: 'nfc' | 'rfid' | null; may: (permission: string) => boolean }
/** A tag's number at a scan box, or sent by a program as one scan, before it checks anything out or in, for `beforeScan`.
 *  `bookingId` is null where the box stands on no booking. */
export interface TagScan { way: 'out' | 'in'; bookingId: number | null; found: 'item' | 'kit'; id: number; code: string; tag: 'nfc' | 'rfid' }
/** Nothing is done with that scan. `list` is where these numbers are looked at together first: it opens with them, after
 *  `heard=`, with commas between. */
export interface ScanStop { verdict: string; message: string; list?: BlockLink }
/** One of the other codes of an item or a kit: a printed code (`kind` ''), or the number in an NFC or RFID tag. */
export interface GearCode { code: string; kind: '' | 'nfc' | 'rfid'; added_at: string | null }
/** What one scan would do, as `core.tryScans` answers it. `code` is as it was sent. */
export interface TriedScan { code: string; ok: boolean; message: string; held?: boolean; action?: BlockLink }
/** Who a document is billed to (`core.billTo`): an invoice of Pricing's, say. `borrowerId` is the borrower on it. */
export interface BillToEvent { kind: string; ref: number; borrowerId: number }
/** A plugin's answer to `billTo`: the party that replaces the borrower under "Bill to" (a company: name, address
 *  lines, tax ID), and a same-app link to change it ("Bill a company instead"). Either may be left out. */
export interface BillToAnswer { party?: { label?: string; lines: string[] }; action?: PluginAction }
/** Stock lent to the program for a time (a subrental from a supplier): `qty` units of a labeled model (one option, or
 *  null when the model has none) from `start` to `end` (ISO). `itemIds` are the items made for them once they arrived
 *  (each counts while it is in service and loose; the rest of `qty` counts as on its way). Only a booking whose whole
 *  time is inside `start`–`end` can be given them: the core holds them outside the dates. `key` is a positive id,
 *  unique among the plugin's lots (the subrental's id). See src/lib/plugin-api.md, "Stock lent for a time". */
export interface StockSupply { key: number; qty: number; optionId: number | null; start: string; end: string; itemIds: number[] }
/** A label design as `core.labelDesigns` gives it. `template` is null when it can't be read any more: the built-in layout
 *  prints. `look` is the ready-made look it came from. */
export interface LabelDesignRow {
	id: number; name: string; format: string; kind: 'any' | 'item' | 'kit' | 'counted' | 'blank'; isDefault: boolean; updatedAt: string; look: string | null;
	template: { elements: unknown[] } | null; warnings: string[]
}
/** What to make or change on a label design: a ready-made `look` with its switches, or a `template` drawn piece by piece. */
export interface LabelDesignInput { name?: string; kind?: string; isDefault?: boolean; look?: import('./label-looks.ts').LookChoice; template?: unknown }
/** Label stocks a plugin offers beside the two built-in formats (the `labelFormats` hook). Each stock is checked by the
 *  core (`checkStock` in src/lib/label-grid.ts) every time it is offered or printed: one that fails is left out.
 *  `manage`, when given, is shown to administrators on the Labels page ("Add or change label stocks"). */
export interface LabelFormatsAnswer { stocks: import('./label-grid.ts').LabelStock[]; manage?: { label: string; href: `/p/${string}` } }
/** Something else a label can say (the `labelPieces` hook): its `key` within the plugin (small letters, digits and `_`),
 *  what the label designer calls it, and what it says for each item, kit and counted model asked about, by id. A
 *  design keeps it as `{{<plugin id>.<key>}}`; for gear with nothing to say, or with the plugin off, it prints nothing. */
export interface LabelPiece { key: string; label: string; items?: Record<number, string>; kits?: Record<number, string>; models?: Record<number, string> }
/** A count of what is free is being made, and a plugin may lower it. */
export interface AvailabilityEvent {
	bookingId: number | null; borrowerId: number | null; modelId: number | null; kitModelId: number | null; optionId?: number | null;
	pickupAt: Date; returnAt: Date
}

/** A change to a booking already made, asked before it is written (`beforeBookingChange`): `lines` (gear added,
 *  removed or a quantity changed, scan-to-build included), `return` (its return time moved) or `pickup` (a reservation
 *  for a later day handed over now: its pickup moves to now). With `return`, `returnAt` is the time asked for. */
export interface BookingChangeEvent {
	bookingId: number; what: 'lines' | 'return' | 'pickup'; returnAt?: Date;
	line?: { modelId: number | null; optionId: number | null; kitModelId: number | null; from: number; to: number }
}
/** Gear offered under one name, booked as one line of New booking (Packages): its name, a line of words and what is in it. */
export interface GearSet { id: number; name: string; line: string; parts: GearSetPart[] }
/** One line of what is inside a set (a package). */
export interface GearSetPart { modelId: number | null; /** One option of the model, or null for any. */ optionId: number | null; kitModelId: number | null; name: string; qty: number }
/** A billable line another plugin adds to a booking's quote and invoice (a service: a technician day, delivery).
 *  `unitCents` is whole cents for one; the amount is qty × unitCents. */
export interface ExtraCharge { label: string; qty: number; unitCents: number }
/** How sure a sum on a booking is. `planned`: an estimate. `agreed`: settled but not billed (an accepted quote, an order).
 *  `final`: it won't change (an invoice, a supplier's bill, a job that is done). */
export type SumStage = 'planned' | 'agreed' | 'final';
/** A sum a plugin knows of on a booking, for what the booking earns (src/lib/plugin-api.md). Before tax, whole cents, never
 *  negative. A plugin answers with its strongest figure alone: the invoice, and not also the quote it came from. */
export interface BookingSum {
	bookingId: number; label: string; cents: number;
	/** Left out: `agreed`. */
	stage?: SumStage;
	/** Nobody can say yet how much: `label` says what is missing ("No cost typed for the tripod"), and `cents` isn't read. */
	missing?: boolean;
	/** The page it comes from. */
	href?: string;
	/** Its currency, when it may be another one than the program's. It is then said and not counted. */
	currency?: string;
	/** Only for staff with this right (`profit.use`). */
	permission?: string;
}
/** A cost a plugin knows of on a booking (a subrental, a courier), for job results. */
export type BookingCost = BookingSum;
/** One sum in a booking's result, or, with `missing`, words for a sum nobody knows yet. */
export interface ResultRow {
	/** Who said it: a plugin's id. */
	plugin: string;
	/** Its name, as people know it. */
	from: string;
	label: string;
	/** Whole cents before tax; 0 when it is missing. */
	cents: number;
	stage: SumStage;
	missing: boolean;
	/** Where it comes from, in the program. */
	href?: string;
	/** The right somebody needs to see it. */
	permission?: string;
}
/** How far a result is: `planned` while its price is an estimate, `agreed` once that is settled, `final` once it is over and nothing is left to come. */
export type ResultStage = SumStage;
/** What a booking earns. */
export interface BookingResult {
	bookingId: number;
	stage: ResultStage;
	income: ResultRow[];
	costs: ResultRow[];
	incomeCents: number;
	costCents: number;
	/** Income less costs; null while nobody can say what comes in, which is not the same as nothing. */
	marginCents: number | null;
	/** Of the income, in percent with one decimal; null with no margin, no income, or something missing: 100% with a cost nobody has said yet would be wrong. */
	marginPct: number | null;
	/** What isn't in it, in words. With anything here the margin is not the whole story, and a page says so. */
	missing: string[];
	/** The rights somebody needs to see all of it. */
	permissions: string[];
}

/** The headings on Settings → Plugins. */
export const PLUGIN_CATEGORIES = ['Checkout', 'Spaces', 'People', 'Reports', 'Agreements', 'Gear care', 'Business', 'Connections', 'Other'] as const;
/** Who a plugin is best for, as tags on its card and the filter buttons on Settings → Plugins. `education` covers
 *  schools of every kind; `high-school` and `higher-ed` narrow it. A plugin with none is shown as Everyone. */
export const PLUGIN_AUDIENCES = { everyone: 'Everyone', education: 'Education', 'high-school': 'High school', 'higher-ed': 'Higher ed', rental: 'Rental house' } as const;
/** Who a plugin is for, which decides where it is offered first. */
export type PluginAudience = keyof typeof PLUGIN_AUDIENCES;

/** One setting of a plugin. The core draws the form, checks it and stores it. */
export interface SettingField {
	key: string;
	label: string;
	hint?: string;
	/** `secret`: a password or API key. Stored encrypted (SECRET_KEY), never shown back; the plugin gets the plain
	 *  value in `ctx.settings` on the server only. */
	/** `textarea`: several lines (terms, a note to borrowers), up to `maxLength` (default 4000) characters. */
	/** `fields`: which of the program's own fields (Settings → Custom fields), ticked from a list. Kept as their names with commas,
	 *  as `core.fieldValues` takes them; one removed since stays in the value and has no gear. `on` says whose. */
	type: 'text' | 'textarea' | 'number' | 'boolean' | 'monthday' | 'date' | 'secret' | 'fields';
	/** For `fields`: fields of these kinds of record are offered. */
	on?: readonly RecordKind[];
	/** For text and textarea: the most characters saved (text 500, textarea 4000 by default). Longer is refused. */
	maxLength?: number;
	default: string | number | boolean;
	/** For a number: the smallest and largest value saved (the form says so and refuses others). */
	min?: number;
	max?: number;
	/** For a number: how many places after the point it takes (a tax of 8.25 is 2). Without it, whole numbers only. */
	decimals?: number;
	/** For text: the only values allowed, offered as a select (a currency code). Anything else is refused. */
	options?: Array<{ value: string; label: string }>;
	/** For text: a shape the value must have when it is filled in, and what to say when it doesn't (an Azure ID). */
	shape?: { pattern: string; message: string };
	/** The plugin does nothing until this is filled in (a payment provider's key). The Plugins page says so on its
	 *  card and after Install, and opens its settings. Saving it empty is still allowed. With `showWhen`, only while it shows. */
	required?: boolean;
	/** Only of use while the setting `field` is `value` (the speed of a serial port, for a reader on one). With JavaScript
	 *  its box shows only then; without, it always shows. What was saved in it stays either way. */
	showWhen?: { field: string; value: string };
}

/** One change to how the program is set up (`core.proposeSetup`). Never a removal, a password or a key. */
export type SetupChange =
	| { kind: 'install'; plugin: string }
	| { kind: 'setting'; plugin: string; key: string; value: string | number | boolean }
	| { kind: 'word'; word: string; value: string }
	| {
		kind: 'program';
		key: 'name'
			| 'time_zone'
			| /** What gear is grouped by on lists and invoices: `none`, `category`, `location` or `field:<key>`. */ 'gear_group'
			| /** Group invoices, quotes and contracts too: yes or no. */ 'gear_group_invoices'
			| /** Values on checkout and still-out lists: yes or no. */ 'list_values';
		value: string
	};
/** A change the setup guide would make, checked: what it is now and what it would be. Nothing is written. */
export type SetupCheck = { ok: true; label: string; from: string; to: string; same: boolean } | { ok: false; message: string };
/** A suggestion waiting on Settings → Set-up guide, or what became of it. */
export interface SetupProposal {
	id: number; source: string; summary: string; status: 'open' | 'applied' | 'dismissed'; result: string; created_at: string; decided_at: string | null; decided_by: string | null;
	/** `label`, `from`, `to` and `same` while it is open; `problem` when the change can't be made any more. */
	changes: Array<{ n: number; change: SetupChange; label?: string; from?: string; to?: string; same?: boolean; problem?: string; about?: string }>;
}
/** How the program is set up now, as the helper that fills in the setup guide sees it. No people and no secrets. */
export interface SetupNow {
	program: {
		name: string; time_zone: string; template: string; gear_group?: string; gear_group_invoices?: string; list_values?: string
	};
	words: Record<string, string>;
	plugins: Array<{
		id: string; name: string; description: string; category: string; best_for: string[]; installed: boolean; needs: string[];
		settings?: Array<Pick<SettingField, 'key' | 'label' | 'hint' | 'type' | 'options' | 'min' | 'max'> & { value: string | number | boolean }>
	}>;
}

/** A menu link while the plugin is on. `admin` hides it from staff who aren't administrators. */
export interface MenuEntry {
	/** The link's words. May name the site's words in braces, `{borrower}`, `{borrowers}`, `{booking}`, `{bookings}`,
	 *  `{gear}`, `{room}` or `{staff}`: "{borrower} portal" reads "Student portal" at a school. */
	label: string;
	href: `/p/${string}`;
	admin?: boolean;
	/** The menu group it joins: next to the core's own links of that kind. Leave it out for "Set up", under Settings. */
	group?: MenuGroup;
	/** Its own icon, when the plugin's icon would repeat a link beside it. */
	icon?: PluginIcon;
	/** Shown only while this yes-or-no setting of the plugin is on. */
	whileSetting?: string;
	/** Where it stands among the links plugins add to its group: the main thing first, set-up pages last. */
	place?: 'first' | 'last';
	/** A page staff open every day: it is among the shortcuts on Home until a person chooses their own. */
	everyday?: boolean;
	/** The pages and views under this one, folded out beneath it: the lists people switch between, and the page's own
	 *  sub pages. A function is asked on every page, so keep it to one small read; one that fails shows nothing. */
	sub?: MenuSub[] | ((ctx: HookContext) => MenuSub[] | Promise<MenuSub[]>);
	/** Another menu page this one belongs beneath, by its address: the core's (`/bookings`, `/labels`) or a plugin's
	 *  (`/p/<id>`). While this person has no such page in the menu, the link stands by itself in its `group`. */
	under?: `/${string}`;
	/** Other words somebody types for this page in Find: "token website shop". Never shown. */
	words?: string;
}
/** One link beneath a menu entry. */
export interface MenuSub {
	/** Its words, short: they are read under the entry's own. May name the site's words, like the entry's label. */
	label: string;
	/** A page of the plugin, or a view of one: `/p/pricing?status=open`. */
	href: `/p/${string}`;
	admin?: boolean;
	/** Shown only while this yes-or-no setting of the plugin is on. */
	whileSetting?: string;
	/** Other words somebody types for it in Find. Never shown. */
	words?: string;
}
/** The groups of the staff menu, each with its heading, so a plugin's page stands with the pages it belongs to. Which
 *  area of the left bar holds a group is the app's to say (`AREA_OF` in src/lib/left-bar.ts); released names only grow. */
export const MENU_GROUPS = {
	counter: 'At the counter', planning: 'Planning', people: 'People',
	catalog: 'Gear', care: 'Looking after gear', spaces: 'Spaces', crew: 'Your team',
	finances: 'Money in', purchases: 'Money out', communication: 'Messages', reports: 'Reports', workflows: 'Workflows', signals: 'Alerts and connections',
	program: 'Set up', account: 'Yours'
} as const;
/** One of those headings. */
export type MenuGroup = keyof typeof MENU_GROUPS;

/** One person's Home, for an app that draws it itself. `core.home(staffId)` answers it. */
export interface StaffHome {
	/** The widgets in order with what each shows now, and the shortcuts. `own` is false while it is the one everybody starts from. */
	now(): Promise<{
		own: boolean;
		widgets: Array<{ id: string; key: string; title: string; size: WidgetSize; choice: string | null; text: string; body: WidgetBody | null; failed: boolean }>;
		shortcuts: Array<{ href: string; label: string; icon: string }>
	}>;
	/** What this person may add, and the pages they may make a shortcut to. */
	offered(): Promise<{
		widgets: Array<{ key: string; title: string; about: string; group: WidgetGroup; icon: string; sizes: WidgetSize[]; choices?: Array<{ key: string; label: string }> }>;
		pages: Array<{ href: string; label: string; icon: string }>
	}>;
	/** What one widget shows, on their Home or not. Null when they may not have it. */
	widget(key: string, o?: { choice?: string | null; size?: string | null }): Promise<{ title: string; body: WidgetBody | null; failed: boolean } | null>;
	/** One step of arranging it: the same steps as Home's own form (`do`, and what that step needs). */
	arrange(step: Record<string, string>): Promise<{ ok: true; id: string } | { ok: false; message: string }>;
}
// ---- Figures and reports (opencinecheck.com/docs/plugins/dashboards) ----

/** The sections reports are sorted into, in the order the Reports page shows them. A name may hold the program's words. */
export const REPORT_SECTIONS = {
	bookings: { label: '{bookings}', icon: 'bookings' }, sales: { label: 'Sales', icon: 'receipt' }, money: { label: 'Money', icon: 'sum' }, purchases: { label: 'Purchases', icon: 'tag' },
	profit: { label: 'Profit', icon: 'chart' }, gear: { label: '{gear}', icon: 'gear' }, care: { label: 'Repairs and care', icon: 'bolt' }, people: { label: '{borrowers}', icon: 'people' },
	staff: { label: 'Staff', icon: 'clock' }, places: { label: 'Rooms and vehicles', icon: 'door' }
} as const;
/** A section's key. */
export type ReportSection = keyof typeof REPORT_SECTIONS;
/** What a figure is written in. Money is in whole cents, a percent comes from `value` out of `of`. */
export type FigureUnit = 'number' | 'money' | 'percent' | 'hours' | 'days';

/** One thing a figure counts: when, how much, and what it belongs to. */
export interface FigureRow {
	/** When: an ISO time, or a day. Left out for a figure that says how things are now. */
	at?: string;
	value: number;
	/** What `value` is a part of, for a share or an average: 1 for one late return, 0 for one on time, each `of: 1`. */
	of?: number;
	/** What it belongs to, by dimension: `{ borrower: 12, booking: 7 }`. Only what `ctx.by` asks for has to be there. */
	in?: Record<string, string | number | null | undefined>;
}
/** What a figure is asked with. */
export interface FigureContext extends HookContext {
	/** From this moment, up to (not with) that one. */
	from: Date; to: Date;
	/** The dimensions somebody wants it by now, so a join nobody needs can be left out. */
	by: string[];
}
/**
 * One number with one written meaning. Every report, dashboard, target, alert, the API and a workflow read it from here, so
 * it is the same everywhere. Its full name is `<plugin>.<key>` (`core.<key>` for the program's own).
 */
export interface Figure {
	/** Short and never changed: dashboards, targets and alerts name it. */
	key: string;
	/** A few words, which may hold the program's: '{bookings} picked up'. */
	label: string;
	/** What exactly is counted, in a sentence or two: people read it beside the number. */
	about: string;
	section: ReportSection;
	unit?: FigureUnit;
	/** An average, not a sum: every row then says what it is `of`. A percent always is one. */
	average?: true;
	/** Which way is good news: more income, fewer late returns. Left out when it is neither. */
	good?: 'up' | 'down';
	/** How things stand now, whatever days are chosen. */
	now?: true;
	/** Who may see it, besides `reports`: a permission of the program's or of a plugin's. */
	permission?: string;
	/** The dimensions its rows say in `in`. What those lead to (a model's category) comes by itself. */
	by?: string[];
	/** The rows from `ctx.from` to `ctx.to`. Left out for one made of others. */
	load?(ctx: FigureContext): Promise<FigureRow[]>;
	/** Made of others, each this many times: income less costs is `[['invoiced', 1], ['costs', -1]]`. One that isn't
	 *  installed is left out. */
	sum?: Array<[figure: string, times: number]>;
	/** As a share of another figure: `unit: 'percent', over: 'pricing.invoiced'` is how much of the income it is. */
	over?: string;
	/** Another figure without which this one says nothing: a margin with no cost written down would read 100%, so it reads
	 *  "None" on days when `needs: 'costs'` is empty. */
	needs?: string;
	/** Money that came in from the work, or that the work cost. The program's own “Profit” is every installed figure that
	 *  says `income`, less every one that says `cost`, so a new plugin's costs are in it by themselves. */
	counts?: 'income' | 'cost';
}
/** Something figures can be told apart by: a person, a model, a room. */
export interface Dimension {
	key: string;
	/** For one ('Category'); may hold the program's words. */
	label: string;
	/** Who may see it by name, besides whoever sees the figure. */
	permission?: string;
	/** It follows from another one: a category from the model, a company from the invoice. `lead` says which. */
	through?: string | string[];
	/** `from` is which of `through` the keys are of. */
	lead?(ctx: HookContext, keys: string[], from: string): Promise<Record<string, string | number | null | undefined>>;
	/** What each is called, and its page. */
	names(ctx: HookContext, keys: string[]): Promise<Record<string, { label: string; href?: string }>>;
}
/** A list in a report which isn't a figure by something: gear nobody took out, people who stopped coming. */
export interface ReportList {
	key: string; title: string; columns: string[];
	/** Said when it is empty. */
	empty: string;
	/** What is in it, in a sentence. */
	about?: string;
	permission?: string;
	/** All its rows, 5,000 at most: the page shows the first and a file has them all. Money is a cell's `cents`. */
	load(ctx: FigureContext): Promise<Array<Array<string | number | { text: string; href?: string } | { cents: number }>>>;
}
/**
 * One report: a few figures over the same days, the first of them drawn, then who and what they belong to. Every report has
 * the same page, so a plugin only says what is in it. Its full name is `<plugin>.<key>`.
 */
export interface Report {
	key: string;
	section: ReportSection;
	title: string;
	/** One line: the question it answers. */
	about: string;
	/** More words somebody might look for it by. */
	words?: string;
	/** The figures on top, the first one drawn. A name without a dot is the plugin's own; one that isn't installed, or that
	 *  the reader may not see, is left out. Without the first one there is no report. */
	figures: string[];
	/** The figures by something: “Invoiced by company”. */
	parts?: Array<{ title: string; figure: string; by: string }>;
	lists?: ReportList[];
	/** What isn't counted yet, in a sentence with full words, or null: said above the figures, on paper and to a program, so nobody
	 *  takes a sum that is still being worked out for the whole one. */
	unfinished?(ctx: FigureContext): Promise<string | null>;
	/** Another section or report of an installed plugin adds to this one: `of: 'core.gear'` puts these parts and lists under it. */
	of?: string;
}

/** The days a report counts and how: every one may be left out. */
export interface ReportAsk {
	/** A stretch with a name (`30`, `this_month`), or a first and last day. */
	span?: string; from?: string; to?: string;
	/** What those two days are called: “Fall 2026”. */
	name?: string;
	/** What to hold it against: `before`, `year` or `none`. */
	was?: string;
	/** Days with a name to hold it against instead: the term before. */
	wasDays?: { from: string; to: string; name: string };
	/** What the chart counts in: `day`, `week`, `month`, `quarter`, `year`. */
	every?: string;
	/** Only what belongs to these: `{ category: '3' }`. */
	only?: Record<string, string>;
	/** Which figure is drawn. */
	figure?: string;
	/** How many names a list by something shows. 10 when left out, 1000 at most. */
	top?: number;
}
/** A figure worked out. */
export interface FigureNow {
	key: string; label: string; about: string; unit: FigureUnit; now: boolean; section: ReportSection;
	value: number | null;
	/** The value as it is written: “$1,200.00”. */
	shown: string;
	was: number | null; was_shown: string | null;
	/** The change as a share (0.12 is 12% more), and whether that is good news. */
	change: number | null; good: boolean | null;
	/** One number for each stretch of the days. Empty for a figure of how things are now. */
	series: Array<number | null>;
	was_series: Array<number | null>;
	/** What it can be told apart by. */
	by: string[];
}
/** The days that were counted. */
export interface ReportDays {
	from: string; to: string;
	/** How to say them: “last 30 days”, a term's name, or the dates; and the dates always. */
	words: string; dates: string;
	/** What they are held against, or null. */
	was: { from: string; to: string; words: string; stretches: Array<{ from: string; to: string; say: string }> } | null;
	every: string;
	stretches: Array<{ from: string; to: string; label: string; say: string }>;
}
/** Who or what a figure belongs to, the most first. */
export interface ReportPart {
	title: string; figure: string; unit: FigureUnit; by: string; by_label: string;
	rows: Array<{
		key: string | null; label: string; href: string | null; value: number | null; shown: string; share: number | null; was: number | null;
		was_shown: string | null; change: number | null; good: boolean | null
	}>;
	/** How many more there are, and what they come to (null for an average). */
	more: { count: number; value: number | null; shown: string | null } | null;
}
/** A report worked out. */
export interface ReportNow {
	key: string; title: string; about: string; section: ReportSection; section_label: string;
	at: string;
	days: ReportDays;
	figures: FigureNow[];
	/** The figure that is drawn. */
	drawn: string | null;
	parts: ReportPart[];
	lists: Array<{ key: string; title: string; about: string; columns: string[]; empty: string; rows: Array<Array<{ text: string; href?: string; figure?: true }>>; count: number }>;
	/** What isn't counted yet, in words; null when everything is. */
	unfinished: string | null;
	/** What it can be narrowed to, and what it is now. */
	filters: Array<{ by: string; label: string; chosen: string | null; options: Array<{ key: string; label: string }> }>;
}
/** The reports as one member of staff may see them (`ctx.core.reports(staffId)`). */
export interface StaffReports {
	/** What money is in. */
	currency: string;
	/** A number as this figure is written: “$1,200.00”. */
	write(figure: string, value: number | null): string;
	sections(): Array<{ key: ReportSection; label: string; icon: string; reports: Array<{ key: string; title: string; about: string; words: string }> }>;
	figures(): Array<{
		key: string; label: string; about: string; section: ReportSection; section_label: string; unit: FigureUnit; average: boolean;
		now: boolean; good: 'up' | 'down' | null; by: Array<{ key: string; label: string }>; report: string | null
	}>;
	/** The lists reports have, each by the report's full name and its own: `core.idle.idle`. */
	lists(): Array<{ key: string; title: string; about: string; section: ReportSection; report: string }>;
	/** Null when there is no such report, or not for them. */
	report(key: string, ask?: ReportAsk): Promise<ReportNow | null>;
	/** A few figures over the same days. One they may not see is left out. */
	read(keys: string[], ask?: ReportAsk): Promise<{ days: ReportDays; figures: FigureNow[] }>;
	/** One of the lists, `top` rows of it. */
	list(key: string, ask?: ReportAsk): Promise<{ days: ReportDays; list: ReportNow['lists'][number] } | null>;
	/** One figure by something. */
	part(figure: string, by: string, ask?: ReportAsk): Promise<{ days: ReportDays; part: ReportPart } | null>;
}

/** The sizes a widget on Home comes in, small to large: 2, 3, 4, 6 and 12 of its twelve columns. A phone shows them one under
 *  another, the two smallest side by side. */
export type WidgetSize = 'sixth' | 'quarter' | 'third' | 'half' | 'full';
/** The heading a widget is under when somebody adds one: `general`, or a group of the menu. */
export type WidgetGroup = 'general' | MenuGroup;
/** One line of a widget's list. `when` is a time or a day in a column before the words, `ref` a number or code before them, `value` a figure at the right, `marks` lines
 *  under it that must not be missed, `print` a paper to print from the row. */
export interface WidgetRow {
	text: string; href?: string; ref?: string; when?: string; note?: string; value?: string;
	/** `status`: a booking's or an item's state (`out`, `overdue`, `in_service`), which picks the color it has everywhere. */
	badge?: { text: string; tone: 'ok' | 'info' | 'warn' | 'error'; status?: string }; marks?: string[]; print?: { href: string; label: string }
}
/** What a widget shows, as data: the page draws it. Give what it has, and `empty` for when there is nothing. */
export interface WidgetBody {
	/** In place of the widget's own title: "Picking up tomorrow (3)". */
	title?: string;
	/** One figure, large. */
	number?: { value: string | number; hint?: string; tone?: 'ok' | 'warn' | 'error'; href?: string };
	/** Several figures side by side. */
	tiles?: Array<{ label: string; value: string | number; href?: string; tone?: 'ok' | 'warn' | 'error' }>;
	rows?: WidgetRow[];
	/** Several lists, each with a heading and a color of its own. */
	parts?: Array<{ title: string; tone: 'info' | 'warn' | 'error'; text?: string; rows: WidgetRow[]; links?: Array<{ label: string; href: string; note?: string }> }>;
	/** Figures over time (`over`), or one bar for each thing counted. */
	chart?: {
		items: Array<{ label: string; value: number | null; say?: string; shown?: string; href?: string }>; over?: 'time'; unit?: string | [string, string]; whole?: number;
		/** The numbers are a figure's: money in cents, a percent, hours. Written so in place of `unit`. */
		figure?: { unit: FigureUnit; average?: boolean; currency: string };
		/** The days before, point for point, drawn quietly behind. */
		was?: { name: string; now: string; items: Array<{ value: number | null; say?: string }> };
		view?: 'line' | 'bars' | 'area';
	};
	/** Words: a line of prose, line breaks kept. */
	text?: string;
	/** What it says when there is nothing in it, with a place to start. */
	empty?: string;
	/** Where the rest is: links at its foot, the first one "View all". */
	links?: Array<{ label: string; href: string; print?: boolean }>;
	/** Nothing to say now: it leaves itself out of Home until there is, but stays where it was put. */
	away?: boolean;
}
/** What a widget is asked with. `choice` is the one of its `choices` this person picked, `rows` how many lines fit its size. */
export interface WidgetContext extends HookContext { staffId: number; staffRole: 'admin' | 'staff'; can(permission: string): boolean; choice: string | null; rows: number }
/** Something a person can put on their Home (opencinecheck.com/docs/counter/home). It is offered while the plugin is installed, to people who may
 *  open the plugin or hold `permission`. Each person places it once, in any of its `sizes` (the first is the usual one). */
export interface HomeWidget {
	/** Short and never changed: people's layouts name it. */
	key: string;
	/** May hold the program's words in braces: '{bookings} to invoice'. */
	title: string;
	/** One line for "Add a widget": what it shows. */
	about: string;
	group?: WidgetGroup;
	icon?: PluginIcon;
	sizes?: WidgetSize[];
	permission?: string;
	/** Views to choose from in its corner (Today, Tomorrow). The first is the usual one. */
	choices?: Array<{ key: string; label: string }>;
	/** It reads a lot (a chart over months): Home opens first and asks for it after, one at a time. */
	slow?: boolean;
	load(ctx: WidgetContext): Promise<WidgetBody | null> | WidgetBody | null;
}

/** Something waiting for the signed-in person (a request to approve): a count, a few words, and where to act. */
export interface Waiting { count: number; label: string; href: `/p/${string}` }

/** Somebody whose details stay (the `keepsPerson` hook), and why, in a few words: "an unpaid invoice". */
export interface PersonKept { borrowerId: number; why: string }

/** Something that still names somebody who leaves the staff (the `staffHolds` hook), as the page that removes them lists it. */
export interface StaffHold {
	/** The plugin's own short key: `staffLeaves` gets the ticked ones back by it. */
	key: string;
	/** How many, and what it is in a few words with that number in: "3 shifts a week". */
	count: number; label: string;
	/** `give`: goes to whoever is chosen, or is left without anyone. `end`: stopped (a link turned off). `look`: a
	 *  person has to decide; only listed, never handed to `staffLeaves`. */
	then: 'give' | 'end' | 'look';
	/** False: not ticked to begin with (last year's classes; a link others may use). */
	ticked?: boolean;
	/** One line more: what happens, or why to look first. */
	hint?: string;
	href?: `/p/${string}`;
}
/** Who leaves (or left) the staff: their number, name, and the email they signed in with. */
export interface StaffLeaver { staffId: number; name: string; email: string }
/** What is given on: who left, the ticked `keys` of this plugin, and who gets them (null: nobody for now). */
export interface StaffLeaves { staffId: number; name: string; email: string; to: { id: number; name: string } | null; keys: string[] }

/** The bell in the staff top bar (a notifications plugin's `bell` hook): how many unread notifications this person
 *  has and where they are read. The first installed plugin that answers is shown; none, no bell. */
export interface Bell { count: number; href: `/p/${string}`; label: string }

/** A notification a plugin asks for through `core.notify` (src/lib/plugin-api.md, "Notifications"). Who: `staffIds`, or a
 *  `role` ("admin" for administrators, "staff" for everyone on staff). `title` is a short line (at most 140
 *  characters), `href` a same-app path, `kind` a short key ("<plugin id>.<name>") each person can switch on or off.
 *  Nothing else: never a borrower's note or a person's details beyond what the title says. */
export interface NotifyInput { staffIds?: number[]; role?: 'admin' | 'staff'; title: string; href: string; kind: string }

/** The icons a plugin may use (the app's own icon family; a plugin can't bring its own pictures). */
export const PLUGIN_ICONS = [
	'door', 'key', 'food', 'quiet', 'phone', 'safety', 'trash', 'calendar', 'film', 'star', 'chart', 'swap', 'bolt', 'hands', 'light', 'mic',
	'clock', 'camera', 'people', 'alert', 'info', 'ok', 'check', 'box', 'gear', 'scan', 'plug', 'bookings', 'checkin', 'checkout', 'chat',
	'receipt', 'bell', 'who', 'list', 'tap', 'mail', 'van'
] as const;
/** An icon a plugin may name. */
export type PluginIcon = (typeof PLUGIN_ICONS)[number];

// ---- Pages as data ("blocks"). A page's load returns { title, blocks }; the core draws them with its own
// components, light and dark, phone width, without JavaScript. Every form posts to the plugin's action named in
// `action`. An action's answer is { ok, message, errors?: { field: words }, values?: { field: what was typed } }
// and is shown on the form that sent it. Uploaded plugins can only use blocks. ----

/** A link or button a plugin adds. */
export interface BlockLink {
	label: string; href: string; beside?: 'checkout' | 'checkin'; current?: boolean; count?: number; primary?: boolean; print?: boolean;
	/** For `listLinks`: words that stand beside the button, for what isn't a press ("It is on: next Monday, 10 AM"). */
	note?: string
}
/** A table cell: text, a number, or text with a link or a tone, `status` (a booking's or an item's state, `out` or
 *  `overdue`, drawn in the color it has everywhere: use it in place of a tone), and `note`, a quieter second line under it (a person's
 *  email under their name, so a narrow table keeps fewer columns). A table sorts by what its cells say, money, days and lengths of time
 *  included; `sort` is for a cell whose words don't say it ("Soon"): a number or words to sort by. */
export type Cell = string | number | { text: string; href?: string; tone?: 'ok' | 'warn' | 'danger' | 'info'; status?: string; /** Smaller, under the text; a line break starts a new line. */ note?: string; sort?: string | number };
/** A button on one row of a plugin's table. */
export interface RowAction {
	label: string; action: string; values: Record<string, string | number>; confirm?: string; tone?: 'danger'; name?: string
}
/** One field in a plugin's form. */
export interface FieldBlock {
	name: string;
	label: string;
	/** `file`: one upload (the form posts multipart); the action reads it as a `File` from `ctx.form`. Use `accept`. */
	type: 'text' | 'textarea' | 'number' | 'date' | 'datetime' | 'time' | 'email' | 'select' | 'checkbox' | 'hidden' | 'scan' | 'file';
	/** For `file`: the types offered, as the input's accept attribute ("application/pdf,image/*"). */
	accept?: string;
	/** For `file`: several files may be chosen at once; the action reads them all with `ctx.form.getAll(name)` (a field
	 *  left empty sends one empty file: skip files of size 0). They travel in one post, so say the server's total limit
	 *  in the hint (BODY_SIZE_LIMIT, `bodyLimitBytes` in src/lib/images.ts). */
	multiple?: boolean;
	value?: string | number | boolean;
	options?: Array<{ value: string | number; label: string }>;
	hint?: string;
	required?: boolean;
	min?: number;
	max?: number;
	/** A box that narrows the options as you type. Any menu past 40 choices has one; this asks for it on a shorter one. */
	search?: boolean;
	/** For `text`: words offered while somebody types (what was written here before). Any other text is taken too. */
	suggest?: string[];
	/** With `search`: list nobody until this many letters are typed (a kiosk shouldn't show the whole roster). */
	searchMin?: number;
	/** A follow-up: with JavaScript it shows only once the field named `field` has `value`; without JavaScript it always
	 *  shows (say in its hint when it applies), and the action ignores it when it doesn't. */
	showWhen?: { field: string; value: string };
	/** Don't add "(optional)" after the label: for one of two fields that together answer one question. */
	optionalText?: false;
	/** The label is read out but not drawn: for a small box beside a field that already names the thing (a position beside its tick). */
	hideLabel?: boolean;
	/** With the form's `folds` layout: each group is folded, with how many of its boxes are ticked. With its `groups` layout: fields with the same group sit together under it as a fieldset, so each label can be short ("Per day" under "Tripod"). */
	group?: string;
}
/**
 * One piece of a plugin's page. Data, not HTML: the core draws it, so a plugin's page works on a phone, in the dark
 * and without JavaScript, and can't break another.
 */
export type Block =
	| { type: 'heading'; text: string; level?: 2 | 3 }
	| {
		type: 'text'; text: string; muted?: boolean; wide?: boolean; printOnly?: boolean
	}
	| { type: 'notice'; tone: 'ok' | 'info' | 'warn' | 'error'; title: string; text?: string; /** Points to check, one line each, as a list under the text. */ items?: string[]; action?: BlockLink }
	| {
		type: 'facts';
		items: Array<{
			label: string; value: string | number; flagged?: boolean
		}>
	}
	| {
		type: 'stats';
		items: Array<{ label: string; value: string | number; hint?: string; /** The tile's number links here (the list it counts: an address on this site, `/p/productions#approved`). */ href?: string }>
	}
	| { type: 'cards'; items: Array<{ icon?: PluginIcon; title: string; text?: string }>; label?: string }
	| {
		type: 'bars'; title: string;
		items: Array<{
			label: string; value: number; say?: string; shown?: string
		}>;
		note?: string; whole?: number; over?: 'time'; unit?: string | [string, string]
	}
	| {
		type: 'table'; caption: string; columns: string[];
		rows: Array<{
			cells: Cell[]; actions?: RowAction[]; heading?: { text: string; value?: string }
		}>;
		empty?: string; foot?: Cell[][]; first?: number; figures?: number[];
		/** The columns whose cells name a group (a category, a class, a company, a kind), by their place: each is drawn as a tag in
		 *  that group's own color, the same on every page. A state isn't a group: give the cell a `tone` or `status`. */
		tags?: number[];
		/** The columns that hold people's names, by their place: they also sort by last name. One headed Who, Student or what people are
		 *  called here is known already. */
		people?: number[];
		/** The rows stand in an order that means something (steps, a ranking, scenes), so the headings don't sort them. */
		ordered?: boolean
	}
	| {
		type: 'form'; action: string; submit: string; fields: FieldBlock[]; title?: string; tone?: 'danger' | 'quiet'; inline?: boolean;
		id?: string; layout?: 'pairs' | 'groups' | 'folds'; submitTop?: boolean; also?: { label: string; value: string };
		/** What the button says as boxes are ticked, `{n}` for how many: { none: 'Pass on all 4', some: 'Pass on {n} of 4' }. Without JavaScript it says `submit`. */
		submitCount?: { none: string; some: string }; method?: 'get'
	}
	| { type: 'copy'; label: string; value: string; hint?: string }
	| {
		type: 'links'; items: BlockLink[]; style?: 'buttons' | 'choices' | 'plain' | 'list'; label?: string
		/** What a person does or opens from this page: it stands at the top right, in the page's header, wherever it is in
		 *  the list. At most three. One of them can be `primary`. */
		head?: boolean
	}
	| {
		type: 'section'; title: string; blocks: Block[]; id?: string; note?: string; paper?: boolean
	}
	| { type: 'fold'; title: string; blocks: Block[]; note?: string; open?: boolean; id?: string }
	/** Pictures in a grid (a model's pictures, a damage report's photos). `src` and `href` are addresses on this site;
	 *  each picture opens its `href` (the full size) when given. `w` and `h` are the picture's own size, so the page
	 *  keeps its space while it loads. `label` names the grid for screen readers; `empty` is said when there are none. */
	| { type: 'pictures'; label: string; items: Array<{ src: string; alt: string; w: number; h: number; href?: string; caption?: string; actions?: RowAction[] }>; empty?: string }
	/** A chart that reads a lot: the page opens with its title in a box, then asks the page's `later(ctx, id)` for it when
	 *  it nears the screen, one after another, never two at once. On a page's own top level, on staff pages. */
	| { type: 'later'; id: string; title: string };
/** Every block type the app draws (a block of any other type is left out of the page). */
export const KNOWN_BLOCKS = ['heading', 'text', 'notice', 'facts', 'stats', 'cards', 'bars', 'table', 'form', 'copy', 'links', 'section', 'fold', 'pictures', 'later'] as const;
/** A whole page made of blocks. */
export interface BlocksPage {
	title: string; intro?: string; blocks: Block[]; up?: { label: string; href: string }
}

/** What the core lets a plugin do to bookings and people, through its own checks (never around them). */
/**
 * A business document as data (an invoice, a quote, a signed record): `ctx.core.document(spec)` turns it into a PDF
 * with the program's letterhead, page numbers and type. The plugin never draws.
 */
export interface DocumentTable {
	columns: Array<{
		label: string; align?: 'left' | 'right'; width?: number; check?: true
	}>;
	/** One string per column; long text wraps, rows continue onto the next page under a repeated header. A row with small
	 *  lines under it, and a heading over the rows that follow, are written as DocumentRow and DocumentGroup. */
	rows: Array<string[] | DocumentRow | DocumentGroup>;
	/** Under the table, right: Subtotal, Tax (8.25%), Total… `strong` marks the one that matters. */
	totals?: Array<{ label: string; value: string; strong?: boolean }>;
	/** Empty boxes to write in by hand under the rows, down to the foot of the page: a form for the counter. */
	ruled?: true;
}
/** A row with more to say: small lines under its first words (the codes, what differs), or a piece inside the row above. */
export interface DocumentRow { cells: string[]; /** Small, quiet lines under the first column that isn't a tick box. */ sub?: string[]; /** A piece of the kit above it: set in. */ inside?: boolean }
/** A heading over the rows that follow ("Camera"), with a figure at its right (3 pieces, $450.00). It stays with its first
 *  row, and is said again at the top of a page it runs onto. */
export interface DocumentGroup { group: string; value?: string }
/** One headed part of a report on paper. */
export interface DocumentPart {
	heading?: string;
	/** A quiet line or two under the heading. */
	text?: string;
	/** Words to read, in full ink, line by line as they are: an email, a note. */
	body?: string;
	/** What to write by hand ("Name", "Due back"): each with a line after it, two beside each other. */
	lines?: string[];
	/** Codes to scan, two beside each other, each with its name and what it does. */
	codes?: Array<{ code: string; label: string; says?: string }>;
	/** Numbers over time: `now` in the program's color, `was` (the days before) gray and dashed. `scale` is what stands at the
	 *  side, from the lowest to the highest, each with its words. */
	chart?: { labels: string[]; now: Array<number | null>; was?: Array<number | null>; names?: { now: string; was: string }; scale: Array<{ at: number; label: string }> };
	table?: DocumentTable;
}
/** A business document as data. The core makes the PDF, so every document has the same letterhead. */
export interface DocumentSpec {
	/** What it is, for other plugins' `pdfSections` ("invoice", "quote", "credit-note", "checkout-record"…). */
	kind: string;
	/** The record it is about (the invoice's id), handed to `pdfSections` too. */
	ref?: number;
	title: string;
	number?: string;
	/** A mark beside the title: PAID, VOID, ACCEPTED. */
	stamp?: { text: string; tone: 'ok' | 'danger' | 'info' };
	/** Up to two blocks under the letterhead ("Bill to", "Booking"): the first line is drawn bold. */
	parties?: Array<{ label: string; lines: string[] }>;
	/** Label and value pairs on the right (Issued, Due, Booking). */
	facts?: Array<{ label: string; value: string }>;
	/** A sentence before the table. */
	intro?: string;
	table?: DocumentTable;
	/** Several headed parts after the table, each with words, a chart or a table of its own: a report. */
	parts?: DocumentPart[];
	/** Terms and notes, in the agreement editor's small markdown ("## " heading, "- " item). */
	sections?: Array<{ heading?: string; text: string }>;
	/** Signature boxes, two to a row: a drawing (PNG bytes) or the typed name. */
	signatures?: Array<{
		label: string; name: string; at?: string; png?: Uint8Array | null; note?: string; blank?: boolean
	}>;
	/** A code to scan beside who it is for, and what is said under it: the record's address, for a phone. */
	scan?: { text: string; label: string };
	/** The footer's left side (default: program • title number). */
	footer?: string;
	/** Lines under the name in the letterhead (an address, a tax number) when Settings → Documents has none of its own. */
	fromLines?: string[];
	/** Words other plugins' `pdfSections` may put into their text ({{borrower}}, {{number}}…). Short plain values. */
	fill?: Record<string, string>;
	/** When the record became final (an invoice issued, a quote sent, a credit note made, an agreement signed), as an
	 *  ISO time. Other plugins' `pdfSections` print what applied then (Terms prints the versions pinned to it), and
	 *  {{date}} is that day. Left out on a draft: it follows the newest. */
	fixedAt?: string | null;
	/** What other plugins' `pdfSections` printed on this record when it was fixed, kept by the plugin that owns it
	 *  (from `core.documentSections`). When an array, these print in their place and no plugin is asked, so the
	 *  record reads the same after a plugin is uninstalled. Left out: the plugins are asked, as before. */
	keptSections?: Array<{ heading?: string; text: string }> | null;
	/** The letterhead (program name and the lines under it) a record printed when it was fixed, kept by the plugin that
	 *  owns it (from `core.letterheadNow`). When set, it prints in place of today's name and lines, so renaming the
	 *  program or changing Settings → Documents never changes an issued or signed record. Left out: today's. */
	keptHead?: { name: string; lines: string[] } | null;
}
/** A file a plugin hands out: text (CSV) or bytes (a PDF). */
export interface PluginFileOut {
	filename: string;
	/** One of text/csv, text/plain, text/calendar, application/json, application/xml, application/pdf, or a picture:
	 *  image/jpeg, image/png, image/webp (shown in the browser, never downloaded). application/octet-stream is any other file, always saved,
	 *  never opened. Anything else is sent as plain text. */
	type: string;
	body: string | Uint8Array;
	/** `long`: the file never changes at this address (its name carries a hash of its bytes), so browsers and caches may
	 *  keep it a year. Only for a public file that holds nothing about a person (a product photo). `private`: a staff
	 *  picture that never changes at its address (a damage photo by its id): only the signed-in browser may keep it, for
	 *  an hour, never a shared cache. Without either, nothing keeps a copy. */
	cache?: 'long' | 'private';
	/** For a staff file (`files`): it isn't there (a removed photo). The answer is a 404 with these words, and nothing
	 *  else of this answer is sent. */
	missing?: string;
}

/** A piece on a booking's list: inside a kit, or the start of a line. */
export interface BookingListPiece {
	name: string;
	qty: number;
	/** The label codes it covers: on a pull list, a few that are on the shelf. */
	codes: string[];
	serial: string;
	/** What it is worth, all of the line together. Null when nothing says, or the program leaves values off lists. */
	value_cents: number | null;
}
/** One line of a booking's list. */
export interface BookingListRow extends BookingListPiece {
	kit: boolean;
	/** Counted stock: its pieces have no label each. */
	counted: boolean;
	/** Where it is kept, in the order to walk there. Only on a pull list. */
	where: string;
	/** What is in the kit. On a pull list only when every kit to choose from holds the same. */
	inside: BookingListPiece[];
	/** What to know about this line, in words: too few on the shelf and what comes back first, or pieces already back. */
	notes: string[];
}
/** One of a booking's lists (`core.bookingList`): what to get ready, what went out, what is still out, or all of what is booked. */
export interface BookingList {
	kind: 'pull' | 'out' | 'due' | 'booked';
	booking: { id: number; status: string; borrower: string; pickup_at: string; return_at: string; /** The booking's note, for staff. Printed on the pull list only. */ note?: string };
	/** Past its return time with something still out. */
	late: boolean;
	/** What the gear is grouped by, in words ("Category"). */
	grouped_by: string;
	/** The groups in order, each A to Z. One group with an empty name when gear isn't grouped. */
	groups: Array<{ name: string; rows: BookingListRow[] }>;
	/** Whether that is the place it is kept. */
	by_location: boolean;
	/** How many pieces are on it, the ones inside kits included. On a pull list a kit counts as one. */
	pieces: number;
	/** On a checkout list: how many that are booked haven't gone out yet, a kit as one. 0 on the others. */
	to_go: number;
	/** How many of those are kits. */
	kits_to_go: number;
	/** What it is all worth, when the program keeps values and shows them on lists. */
	/** On a checkout list: how many of `pieces` are back already. */
	pieces_back?: number;
	/** What it is worth in cents; on a checkout list, what hasn't come back. */
	value_cents: number | null;
	/** False when something on it has no value kept, so `value_cents` is what the rest is worth. */
	value_complete: boolean;
}

/** One thing an event tells beside the record it is about: its key in the audit line's `data`, and what a person calls it. */
export interface EventGives { key: string; label: string }

/** What a plugin may do with the core's records. Every write goes through the core's own checks and its audit log. */
export interface CoreApi {
	borrowers(): Promise<Array<{ id: number; name: string; group_name: string }>>;
	staff(): Promise<Array<{ id: number; name: string; role: 'admin' | 'staff' }>>;
	booking(id: number): Promise<{ id: number; borrower_id: number; borrower: string; status: string; pickup_at: string; return_at: string; units_out: number; /** Booked and not handed over yet, a kit as one. */ to_go?: number } | undefined>;
	/** A booking by the core's own rules (availability, times). `byScan` starts it empty for scanning. */
	createBooking(
		input: {
			borrowerId: number; pickupAt: Date; returnAt: Date; note?: string; byScan?: boolean;
			lines?: Array<{ modelId?: number; kitModelId?: number; /** One option of the model, or left out for any option. */ optionId?: number | null; qty: number }>;
			sets?: Array<{ id: number; qty: number }>
		}
	): Promise<{ ok: true; id: number } | { ok: false; message: string }>;
	/** How many of a model (or kit model) are free from `from` to `to`, by the same count booking uses: stock in
	 *  service, less live bookings and overdue gear, lowered by plugins' availability rules (per person when
	 *  `borrowerId` is given). Read-only; 0 for a model that doesn't exist or times that make no sense. */
	available(
		input: {
			modelId?: number; kitModelId?: number; optionId?: number | null; from: Date; to: Date; borrowerId?: number; excludeBookingId?: number
		}
	): Promise<number>;
	/** Set how many of a model (or kit model) a booking holds, by the core's own checks (Add gear on the booking page):
	 *  availability, what has gone out on it. Audited `booking_line_set`. */
	setBookingLine(bookingId: number, target: { modelId?: number; optionId?: number | null; kitModelId?: number }, qty: number): Promise<{ ok: boolean; message: string }>;
	/** Add `count` labeled items (1 to 200) to a labeled model, in one option or none, each with its own label code.
	 *  Serials, when given, one per item. `note` goes on each item. `codes`: the blank labels that are on them
	 *  already (`blankLabels`), one per item. Audited `items_added` with the model and count. */
	addItems(
		input: { modelId: number; optionId?: number | null; count: number; serials?: string[]; note?: string; codes?: string[] }
	): Promise<{ ok: true; ids: number[] } | { ok: false; message: string }>;
	/** Add pieces to a counted model's stock on hand (opencinecheck.com/docs/catalog/counted-stock), in one option or none. Audited `stock_added`. */
	addCountedStock(input: { modelId: number; optionId?: number | null; qty: number }): Promise<{ ok: boolean; message: string }>;
	/** Retire items for good (they keep their history), with `note` added to each. Refused, nothing changed, when one is
	 *  out, inside a kit, or when the live bookings of its model would no longer fit (the bookings named). */
	retireItems(itemIds: number[], note: string): Promise<{ ok: boolean; message: string }>;
	/** Does every live booking of this model still fit its stock now (in service, plus stock lent for a time)?
	 *  `holders` names the live bookings of the model, for a refusal. Read inside your transaction, before and after a
	 *  change to what you lend, to refuse a change that would leave someone short. */
	stockFits(modelId: number): Promise<{ fits: boolean; holders: string }>;
	/** Cancel a booking nothing went out on, by the core's own rules (refused in words otherwise). Audited. */
	/** `told`: you tell the borrower yourself, so the core's "Booking cancelled" email isn't sent as well. */
	cancelBooking(bookingId: number, o?: { told?: boolean }): Promise<{ ok: boolean; message: string }>;
	/** Put a cancelled booking back while its return time is ahead: every rule is asked again and the gear must still be
	 *  free. A pickup time that has passed becomes now. Optional: an older core leaves it out. */
	reopenBooking?(bookingId: number): Promise<{ ok: boolean; message: string }>;
	/** Its gear was left here and isn't scanned yet: it isn't late from now on, and each piece scanned later is recorded
	 *  as back now. `on: false` takes that back. Optional. */
	droppedOff?(bookingId: number, on?: boolean): Promise<{ ok: boolean; message: string }>;
	/** Move a reserved or out booking's return time, with the core's checks (availability, after pickup). `why` on a
	 *  refusal: `gear` when other bookings have the gear by then (the message may name whose: for staff only), `rule`
	 *  when Settings → Rules says no, which somebody may allow once on the booking's page. */
	changeReturn(bookingId: number, returnAt: Date): Promise<{ ok: boolean; message: string; why?: 'gear' | 'rule' }>;
	/** Change a booking's note (at most 500 characters; empty takes it off). It is for staff: never show it to a borrower.
	 *  Audited `booking_note`, without the words. */
	setBookingNote?(bookingId: number, note: string): Promise<{ ok: boolean; message: string }>;
	/** Pass a live booking (and anything out on it) to another borrower. Audited. */
	transferBooking(bookingId: number, toBorrowerId: number): Promise<{ ok: boolean; message: string; /** With a hold: where to fix it ("Sign now"). */ action?: { label: string; href: string } }>;
	/** Hand some of what is out on a booking straight to another borrower: back from the first, out on a new booking of the
	 *  other's (`bookingId`), due at the same time. `codes` are the labels of items and of whole kits. All of it or none;
	 *  gear that waits for a signature waits on the new booking. Audited `booking_part_given`. Optional. */
	handOverSome?(bookingId: number, toBorrowerId: number, codes: string[]): Promise<{ ok: boolean; message: string; bookingId?: number; action?: { label: string; href: string } }>;
	/** Ids of the plugins switched on now (insights offers lab and hours cards only when those are on). */
	installed(): Promise<string[]>;
	/** What this person needs before they can book or pick up, from every plugin that is on, what is missing first. */
	bookingSteps?(borrowerId: number): Promise<BookingStep[]>;
	/** One transaction holding the write lock: a check and its write can't interleave with anyone else's. */
	transaction<T>(fn: () => Promise<T>): Promise<T>;
	/** Encrypt a secret with the server's SECRET_KEY (throws without it: ask `secretsProblem` first). */
	seal(plain: string): string;
	/** Decrypt one, or null (not sealed, or SECRET_KEY changed). */
	unseal(sealed: unknown): string | null;
	/** Why secrets can't be stored here (no SECRET_KEY), or null. */
	secretsProblem(): string | null;
	/** Send an email a person asked for (a button), the way Settings → Email says (off until an administrator sets it up).
	 *  Never throws. One that can't go now is kept and tried again (`waiting`), and `error` says so. For one the program
	 *  sends by itself, declare it in `autoEmails` and use `autoEmail`. */
	sendEmail(
		input: {
			to: string; subject: string; text: string; kind: string; bookingId?: number | null; attachments?: EmailAttachment[]; until?: Date
		}
	): Promise<EmailResult>;
	/** The moment of one of your `autoEmails` came ("<plugin id>.<key>"): raises its event, then writes the email when its
	 *  switch is on, no plugin took it over and email is set up. Inside your transaction it is part of it; it is sent right
	 *  after, and tried again by itself when it can't go. With `once` it is said once and sent once, however often you ask. */
	autoEmail(id: string, input: AutoEmailInput): Promise<AutoEmailAnswer>;
	/** Every automatic email, the core's and the plugins', with its switch and words: for a tool that takes them over. */
	autoEmails(): Promise<AutoEmailRow[]>;
	/** Whether this one would be sent now: it is on, and email is set up. */
	autoEmailReady(id: string): Promise<boolean>;
	/** Turn one on or off, change its words (a subject and a body), or go back to ours (`reset`). Null: no such email. */
	changeAutoEmail(id: string, c: { on?: boolean; subject?: string; body?: string; reset?: boolean }): Promise<{ ok: true } | { ok: false; errors: { subject?: string; body?: string } } | null>;
	/** The activity record in words, newest first, 50 at a time: one kind, one person's or one record's. Borrowers are named
	 *  only with `people`. What a plugin keeps to a permission is left out unless `may` says yes to it. Optional. */
	activity?(o: { kind?: string; staff?: number | null; record?: { entity: string; id: number }; before?: number | null; people?: boolean; may?: (permission: string) => boolean }): Promise<{
		rows: Array<{ id: number; at: string; who: string | null; what: string; detail: string; gear: string | null; name: string | null; entity: string; entityId: number | null }>;
		more: number | null
	}>;
	/** The email log, newest first: who and whether, never the words. `before`: only older than this id. */
	emailLog?(o?: { limit?: number; before?: number; status?: string; bookingId?: number }): Promise<EmailLogRow[]>;
	/** Send one again that wasn't sent, may have gone or was stopped. False when its words aren't kept any more. */
	sendEmailAgain?(id: number): Promise<boolean>;
	/** Stop one that is waiting. False when it isn't waiting any more. */
	stopEmail?(id: number): Promise<boolean>;
	/** For a plugin that sends email (`email`): the service says one came back. Check who is asking first. False when nothing
	 *  like it was sent. Optional. */
	emailCameBack?(e: CameBack): Promise<boolean>;
	/** Whether email is set up to send now (Settings → Email chose a way that is ready), so a page can offer
	 *  "Issue it" instead of "Issue and email it" before the press. */
	emailReady(): Promise<boolean>;
	/** How to reach the program: the lines under its name in Settings → Documents (address, phone), as typed. Empty
	 *  when none are set. For a page that must tell a customer how to get in touch (email is off, say). */
	contactLines(): Promise<string[]>;
	/** Write an audit-log entry. `data` holds ids, counts and short codes only: never a name, an address or a note. */
	audit(action: string, entity: string, entityId: number | null, data?: Record<string, number | string | boolean>): Promise<void>;
	/** The payment plugins switched on, and whether each is ready (its keys set). */
	payWays(): Promise<Array<{ id: string; label: string; problem: string | null }>>;
	/** Ask payment plugin `id` for the page to send a borrower to. */
	startPayment(id: string, p: PaymentRequest): Promise<{ ok: true; url: string } | { ok: false; error: string }>;
	/** May this invoice be paid now? Every plugin's `mayPay` is asked. `startPayment` asks by itself; a payment plugin asks
	 *  again before it takes money that somebody agreed to earlier (PayPal's return). `until`: pay by then, or null. */
	mayPay?(invoiceId: number): Promise<{ ok: true; until: Date | null } | { ok: false; error: string }>;
	/** A provider confirmed a payment: every plugin's paymentReceived hears it (once it commits). False when no
	 *  installed plugin takes payments (Pricing uninstalled): answer the provider so it tries again later. */
	paymentReceived(e: PaymentEvent): Promise<boolean>;
	/** This app's own address, from ORIGIN (for links in emails and a provider's return page), or '' when unset. */
	origin(): string;
	/** The connected mailboxes that can be read now. */
	inboxes(): Promise<Array<{ id: string; label: string }>>;
	/** The newest messages of mailbox `id` (a plugin with an inbox), or an error in words. */
	readInbox(id: string, max: number): Promise<{ ok: true; messages: InboxMessage[] } | { ok: false; error: string }>;
	/** The services people can connect their own mailbox through (`ownMail` of the installed plugins). Send the person to
	 *  `/signin/with/<id>?purpose=own-mail&next=/p/<your page>`; your `ownMailConnected` hook gets the mailbox. */
	ownMail?(): Promise<OwnMailWay[]>;
	/** A short-lived key to somebody's mailbox from its lasting one, asked of the service `id`. */
	ownMailToken?(id: string, refresh: string): Promise<{ token: string; refresh?: string } | { token: null; refused: boolean }>;
	/** The PDF of a business document, with the program's letterhead (Settings → Documents) and every installed
	 *  plugin's `pdfSections` for its kind added at the end. A refusal in words (too many lines). */
	document(spec: DocumentSpec): Promise<{ ok: true; pdf: Uint8Array } | { ok: false; message: string }>;
	/** Several documents in one PDF, each on pages of its own, up to 200 (everybody's time cards for a week). Optional:
	 *  an older core leaves it out. */
	documents?(specs: DocumentSpec[]): Promise<{ ok: true; pdf: Uint8Array } | { ok: false; message: string }>;
	/** The characters in these texts a document PDF can't draw (they print as "?"), each once: a page that offers a
	 *  PDF says so before it is made. Optional: a core without it prints what it can and says nothing. */
	unprintable?(texts: string[]): Promise<string[]>;
	/** What every installed plugin's `pdfSections` would add to this document now, with the same filled words
	 *  `document` uses: a plugin keeps it on a record when the record is fixed and passes it back as `keptSections`.
	 *  Optional: a core without it keeps nothing (the plugins are asked at print time). */
	documentSections?(spec: DocumentSpec): Promise<Array<{ heading?: string; text: string }>>;
	/** The letterhead as it prints now: the program's name and Settings → Documents' lines (empty when it has none).
	 *  A plugin keeps it on a record when the record is fixed and hands it back as `DocumentSpec.keptHead`. Optional:
	 *  an older core leaves it out. */
	letterheadNow?(): Promise<{ name: string; lines: string[] }>;
	/** The group each piece of gear is listed under (Settings → Documents, "Group gear by": its category, its location or
	 *  a field the program added), in the order asked: its name, and `sort` for the order of the groups. An empty name
	 *  means gear isn't grouped; gear with nothing there is in "Other". `on`: 'invoice' for a paper with prices on it,
	 *  which the setting may leave ungrouped. A record that is fixed keeps the groups it was made with. Optional: an
	 *  older core leaves it out. */
	gearGroups?(
		gear: Array<{ modelId?: number | null; kitModelId?: number | null; itemId?: number | null; kitId?: number | null }>,
		on?: 'list' | 'invoice'
	): Promise<Array<{ name: string; sort: number }>>;
	/** Labels for these items and kits as a PDF, the same layouts as Labels: `sheet30` (30 to a sheet) or `roll2x1`.
	 *  At most 1,000; retired gear left out. They look the way that prints by itself; `design` picks another: a saved
	 *  design's number or a ready-made look (`look:classic`). `fit` makes letters smaller before anything is cut.
	 *  `template` is a drawing used this once. `peek` is only to look: nothing comes off the print list or is logged.
	 *  `skip` leaves the first places empty, on a sheet that was partly used.
	 *  `lost` says which labels lose something all the same, and what: tell the person who prints them. */
	labelsPdf(
		what: { items?: number[]; kits?: number[] }, format?: 'sheet30' | 'roll2x1' | (string & {}),
		opts?: { design?: number | string; template?: unknown; fit?: boolean; peek?: boolean; skip?: number }
	): Promise<{ ok: true; pdf: Uint8Array; count: number; lost?: Array<{ code: string; words: string }> } | { ok: false; message: string }>;
	/** The print list (Labels → print list): what still has to be printed, kits first, at most 1,000. `why` is `new` for
	 *  gear whose code the program just made and `worn` for a label to print again. Optional: an older core leaves the
	 *  four calls out. */
	labelQueue?(): Promise<Array<{ kind: 'item' | 'kit'; id: number; code: string; name: string; why: 'new' | 'worn'; added_at: string }>>;
	/** Puts labels on the print list; how many weren't waiting already. Retired and lost gear is left out. */
	queueLabels?(what: { items?: number[]; kits?: number[] }): Promise<number>;
	/** Makes 1 to 300 codes for blank labels, printed ahead and given to gear when it is added. Optional. */
	blankLabels?(count: number): Promise<{ at: string; codes: string[] }>;
	/** Takes labels off the print list without printing them; how many were waiting. */
	dropLabels?(what: { items?: number[]; kits?: number[] }): Promise<number>;
	/** Notes that these labels were printed somewhere else, so they come off the print list. `labelsPdf` notes its own. */
	labelsPrinted?(codes: string[]): Promise<number>;
	/** Every label format offered now: the two built-ins, then each plugin's stocks (`labelFormats`), as `{ id, label }`;
	 *  `id` goes to `labelsPdf` (a plugin stock's is `<plugin id>:<key>`). For a page that offers a choice of stock. */
	labelFormats(): Promise<Array<{ id: string; label: string }>>;
	/** What labels can be printed on, with each label's size in inches, and every field a design can use. Optional: an
	 *  older core leaves this and the three calls after it out. */
	labelChoices?(): Promise<{
		formats: Array<{ id: string; label: string; w: number; h: number; perPage: number; sheet: boolean; dpi: number | null }>;
		fields: Array<{ key: string; label: string; group: string }>
	}>;
	/** The label designs made here (Labels → Design labels), for every size of label. */
	labelDesigns?(): Promise<LabelDesignRow[]>;
	/** Makes a design (`id` null, with its `format`), or changes one: what is left out stays. The rules are the designer's:
	 *  a name of its own, a code to scan, and one default for each size and kind. Who may do it is for you to ask. */
	saveLabelDesign?(id: number | null, input: LabelDesignInput & { format?: string }): Promise<{ ok: true; id: number } | { ok: false; field: string; message: string }>;
	/** Deletes one; `instead` is what prints now where it printed by itself. Null when it was gone already. */
	removeLabelDesign?(id: number): Promise<{ name: string; instead: string | null } | null>;
	/** One page of sample labels (TEST-1, TEST-2…) on a format, each label outlined, to hold against the real stock. */
	labelTestPdf(format: string): Promise<{ ok: true; pdf: Uint8Array } | { ok: false; message: string }>;
	/** Who a document is billed to, when an installed plugin says (the CRM bills an invoice to a company): the first
	 *  plugin's `party` wins (`null` when none gives one: bill the borrower as usual), and every plugin's `actions`
	 *  (links to change it) are listed. Read-only; a failing plugin is skipped. */
	/** Replacement values of these items in whole cents, from the plugins that know them (Pricing). An item no plugin
	 *  values is left out; `known` says whether any installed plugin values gear at all (call with [] to ask only that). */
	itemValues(itemIds: number[]): Promise<{ values: Record<number, number>; known: boolean }>;
	/** Counted stock (opencinecheck.com/docs/catalog/counted-stock): what one piece of each of these models is worth, in whole cents, from the same
	 *  plugins. A model no plugin values is left out. */
	modelValues(modelIds: number[]): Promise<{ values: Record<number, number>; known: boolean }>;
	/** The main picture of each model and kit model that has one (the core's pictures of gear), with how many
	 *  each has. Optional: an older core leaves it out. */
	modelPictures?(e: { modelIds?: number[]; kitModelIds?: number[] }): Promise<ModelPictures>;
	/** Every picture of one model or kit model, the main one first; null when there is no such model. */
	gearPictures?(of: PictureOf): Promise<GearPicture[] | null>;
	/** Add a picture, by the rules of the model's page: a JPEG, PNG or WebP up to 3 MB, at most 8 of them, with words that
	 *  say what it shows. `from` is the page it came from (a web address), kept beside it. */
	addGearPicture?(of: PictureOf, picture: Uint8Array, about: { shows: string; from?: string }): Promise<{ ok: true; id: number } | { ok: false; field: 'picture' | 'shows' | 'from'; message: string }>;
	/** Make this the main picture, or take it off. False when it isn't one of theirs. */
	mainGearPicture?(of: PictureOf, picture: number): Promise<boolean>;
	removeGearPicture?(of: PictureOf, picture: number): Promise<boolean>;
	/** The sites pictures may be fetched from by their links (Settings → Pictures from links). */
	pictureSites?(): Promise<string[]>;
	/** Sets that whole list: names like `example.com`, each covering every address under it. Links that waited for one go. */
	setPictureSites?(sites: string[]): Promise<{ ok: true; sites: string[] } | { ok: false; message: string }>;
	/** Links to pictures, newest first: on their way, waiting for a site (`site_allowed` false), done, or failed with why. */
	pictureLinks?(q?: { state?: 'waiting' | 'done' | 'failed'; before?: number; id?: number; limit?: number }): Promise<PictureLink[]>;
	/** Asks for a picture by its link: fetched in the background, by the rules of the model's page, once its site is allowed.
	 *  One it has from that link already is left as it is, and `link` is null. */
	addPictureLink?(of: PictureOf, url: string): Promise<{ ok: true; link: number | null } | { ok: false; message: string }>;
	/** Tries a failed link again, or gives up on one that isn't done. False when there is none like that. */
	retryPictureLink?(id: number): Promise<boolean>;
	forgetPictureLink?(id: number): Promise<boolean>;
	billTo(kind: string, ref: number, borrowerId: number): Promise<{ party: { label: string; lines: string[] } | null; actions: PluginAction[] }>;
	/** Find the borrower with this email (any case), or add one: for a plugin whose own page takes people in (a shop's
	 *  checkout). Checked like the Add borrower form: a name (at most 120 characters), a real email (required: it is how
	 *  the same person is found again), a phone of digits, spaces and + ( ) - . (optional), a group (a company; at most
	 *  80). An existing borrower is never changed: their details stay as staff keep them. Audited `borrower_created` (as the form is) with
	 *  the id only. With `studentId` (sealed or as typed) and an empty email, the person is found by that ID, or added
	 *  with it and no email. */
	findOrCreateBorrower(input: { name: string; email: string; phone?: string; group?: string; studentId?: string }): Promise<{ ok: true; id: number; created: boolean }
		| { ok: false; message: string; field: 'name' | 'email' | 'phone' | 'group' }>;
	/** Change a borrower's name, email or phone (only the fields given), checked as findOrCreateBorrower checks them; an
	 *  email another borrower has is refused (field `email`). For a plugin whose own page lets people keep their details
	 *  up to date (the customer portal), after it has proved who they are. Audited `borrower_saved` with the id and which
	 *  fields changed, never the values. */
	/** Takes somebody's details off for good: name, email, phone, notes, your own fields and what plugins keep. Their
	 *  bookings stay under "Removed person". Refused while something is open, with why. Optional: check for it. */
	removeDetails?(id: number): Promise<{ ok: true } | { ok: false; message: string }>;
	updateBorrower(
		id: number,
		input: { name?: string; email?: string; phone?: string; /** Their group (a class, team or year), made a group record if new; '' clears it. */ group?: string }
	): Promise<{ ok: true; changed: string[] } | { ok: false; message: string; field: 'name' | 'email' | 'phone' | 'group' | 'id' }>;
	/** The person a student ID belongs to (a roster row, a scanned card), or null. The ID is matched through its keyed
	 *  hash: the database never holds it readable (opencinecheck.com/docs/hosting/student-ids). */
	findByStudentId(id: string): Promise<{ id: number; name: string } | null>;
	/** Give a borrower a student ID, or clear it with ''. Refused in words when another person holds it ("That student ID
	 *  belongs to Ada Park."), when it isn't 3 to 40 letters and digits, or when the server has no SECRET_KEY. Audited
	 *  with the borrower's id only. Returns the last four characters shown for it. */
	setStudentId(borrowerId: number, id: string): Promise<{ ok: true; hint: string } | { ok: false; message: string }>;
	/** Why student IDs can't be stored on this server (no SECRET_KEY), or null when they can. */
	studentIdsProblem(): string | null;
	/** A student ID turned into what is stored ("#k:<hash>:<last four>"), for a plugin that must keep a list a while (a
	 *  roster waiting to be imported) without keeping the IDs. `findByStudentId` and `setStudentId` take it in place of
	 *  the ID. Null for a bad ID or without SECRET_KEY. */
	sealStudentId(id: string): string | null;
	/** A service another installed plugin offers (its `provides`), called with plain-data `args`: Pricing's price of a
	 *  cart, say. `null` when that plugin isn't installed or offers no such service, so the caller can say so in words.
	 *  The service runs with its own plugin's settings, in the caller's transaction when there is one; a throw in it
	 *  reaches the caller. */
	use<T = unknown>(pluginId: string, service: string, args?: unknown): Promise<T | null>;
	/** The events installed plugins declare (their `events`), for a plugin that passes them on (Webhooks). */
	pluginEvents(): Promise<Array<{ type: string; label: string; actions: string[]; plugin: string; about?: string; permission?: string; gives?: EventGives[] }>>;
	/** Everything that can happen here now, the core's events and installed plugins': `actions` are the audit actions that
	 *  mean it. A finer one names the wider one it is `part` of. One with a `permission` is only for whoever has it. Optional. */
	events?(): Promise<Array<{ type: string; label: string; actions: string[]; plugin?: string; part?: string; about?: string; permission?: string; gives?: EventGives[] }>>;
	/** Every kind of record that has a page here now, the core's and installed plugins': `href` and the record's number
	 *  make its address. Optional. */
	recordPages?(): Promise<Array<{ kind: string; name: string; href: string }>>;
	/** What some records of one kind are called, by their ids: the core's kinds, and a plugin's whose page says it
	 *  (`record.named`). One that isn't there is left out; null when nobody can say for that kind. Optional. */
	recordNames?(kind: string, ids: number[]): Promise<Map<number, string> | null>;
	/** The pages installed plugins have in the menu now, as `pageLinks` is asked about them. Optional. */
	pluginPages?(): Promise<Array<{ label: string; href: string }>>;
	/** Everything the program can be asked to do now: the API's operations, a plugin's included, whether or not the API
	 *  plugin is installed. Optional. */
	operations?(): Promise<Operation[]>;
	/** Ask one of them, as a member of staff: it does what their role allows today, with the same checks as the page. It
	 *  throws an `OperationRefused` (its `message` is in words) when it can't be done, and then nothing of it was. Inside
	 *  `transaction` it is part of that transaction. Optional. */
	operate?(op: string, args: Record<string, unknown>, staffId: number): Promise<unknown>;
	/** Says why whatever `fn` does is done ("workflows:12"): every line it writes in the audit log carries it, so what
	 *  was started by a line can tell that it caused that line itself. Optional. */
	because?<T>(cause: string, fn: () => Promise<T>): Promise<T>;
	/** What `because` said, inside what it does; null outside. A plugin that puts work off keeps it with that work. Optional. */
	cause?(): string | null;
	/** Whether somebody on the staff may do something now, by a permission's key (`workflows.admin`). False for one who
	 *  left. For work done later in their name. Optional. */
	staffMay?(staffId: number, permission: string): Promise<boolean>;
	/** One member of staff's Home (opencinecheck.com/docs/counter/home): what is on it, what they may add, and changing it. Null when they are
	 *  no longer on the staff. Optional. */
	home?(staffId: number): Promise<StaffHome | null>;
	/** The reports as one member of staff may see them (opencinecheck.com/docs/plugins/dashboards): every installed plugin's figures and reports, and
	 *  the program's own. Null when they may not see reports. Asked with null, for nobody in particular, it hands out
	 *  every report but what a plugin keeps to administrators until they give it to a role (`admin: true` on its permission):
	 *  for that, `may` says whether the program's key was given the right to it. Optional. */
	reports?(staffId: number | null, may?: (permission: string) => boolean): Promise<StaffReports | null>;
	/** The currency prices are kept in here (ISO 4217, like USD). Optional: without it, take USD. */
	currency?(): Promise<string>;
	/** Billable lines installed plugins add to this booking (their `extraCharges` hook): Pricing puts them on the
	 *  booking's quote and invoice. Checked and capped (50 lines, whole cents); a failing plugin is skipped. */
	extraCharges(bookingId: number): Promise<Array<ExtraCharge & { plugin: string }>>;
	/** Costs installed plugins know of on these bookings (their `bookingCosts` hook), for job results. Read-only;
	 *  a failing plugin is skipped. */
	bookingCosts(bookingIds: number[]): Promise<Array<BookingCost & { plugin: string }>>;
	/** What these bookings earn: money in, costs and what is left, added up from every installed plugin's `bookingIncome` and
	 *  `bookingCosts`. What isn't known yet is in `missing`; a plugin that fails is there too. A booking that isn't here is
	 *  left out. Look at `permissions` before you show one to somebody. Optional: an older core leaves it out. */
	bookingResults?(bookingIds: number[]): Promise<BookingResult[]>;
	/** The bookings whose sums these records are a part of (an invoice, an order, a repair), asked of every plugin: for whoever
	 *  keeps a booking's result and reads in the activity record that something changed. Optional. */
	bookingsBehind?(records: Array<{ kind: string; id: number }>): Promise<number[]>;
	/** Take an item or a kit out of service (`maintenance`), put it back (`in_service`) or retire it, by the same rules as
	 *  its own page: refused while it is out, and refused when a live booking would then be short, naming those bookings
	 *  in `short` (a booking id, its borrower's name, the line's words and how many it needs; never more). With `force`
	 *  it changes anyway (damage is a fact) and answers the bookings now short, for the caller to flag; never while it is
	 *  out. A retired unit never comes back this way. Audited `item_saved` / `kit_status` with the status, as the pages
	 *  are. Optional (Incidents and repairs uses it): a core without it leaves custody alone. */
	/** Change the facts given of one item (status, serial, location, notes) and leave the rest, by the checks its own page
	 *  makes. Answers what is wrong by name, empty when saved. Audited `item_saved`. Optional: an older core leaves it out. */
	/** Puts a location at a place (1 is first) in the order staff walk them in, which pull lists go by. False when there is no such location or place. */
	placeLocation?(id: number, place: number): Promise<boolean>;
	changeItem?(id: number, change: { status?: string; serial?: string; location?: string; notes?: string }): Promise<Record<string, string>>;
	/** Check gear out on a booking, or back in, by the code on its label: the scan pages' own rules, plugins' refusals and
	 *  holds included (`held`: it waits on something, a signature say, and has not gone out). Optional. */
	scanOut?(bookingId: number, code: string): Promise<{
		ok: boolean; message: string; notes?: string[]; held?: boolean; action?: BlockLink
	}>;
	/** `bookingId`: only from this booking. `earlier`: it came back before now (at most 48 hours, with one of the reasons the
	 *  check-in pages offer); whether the caller may say so is the caller's to check (the `backdate` permission). */
	scanIn?(code: string, o?: { bookingId?: number; earlier?: { at: Date; why: string } }): Promise<{
		ok: boolean; message: string; notes?: string[]; bookingId?: number; itemId?: number
	}>;
	/** Counted stock out on a booking's line, or back in on it (opencinecheck.com/docs/catalog/counted-stock), as the booking's page counts it. For a line
	 *  that takes any option, `optionId` says which one. Optional. */
	countOut?(input: { bookingId: number; lineId: number; qty: number; optionId?: number | null }): Promise<{ ok: boolean; message: string; held?: boolean; action?: BlockLink }>;
	/** Gets gear ready before a booking's pickup, without handing it over: by a label's code, or `qty` counted pieces of a
	 *  line. Nobody else can take it then without being told whose it is. Plugins are asked at the pickup. Optional. */
	setAside?(bookingId: number, what: { code: string } | { lineId: number; qty: number; optionId?: number | null }): Promise<{
		ok: boolean; message: string; ready?: number; toGo?: number
	}>;
	/** Takes one thing off a booking's list of what is set aside or waits (its `id` in `held_scans`). False when it isn't there. Optional. */
	putBack?(bookingId: number, id: number): Promise<boolean>;
	/** Hands over everything that is set aside or waits on a booking, each checked as if scanned now. Optional. */
	handOver?(bookingId: number): Promise<{ out: number; waiting: number; refused: Array<{ label: string; message: string }>; /** Nothing was tried, and why. */ message?: string }>;
	countIn?(
		input: { bookingId: number; lineId: number; optionId?: number | null; back: number; missing?: number; damaged?: number; note?: string; earlier?: { at: Date; why: string } }
	): Promise<{ ok: boolean; message: string }>;
	/** What a scanned or typed code is: an item (by its label or one of its other codes), a kit, or counted stock. Null for a
	 *  code nothing has. Read only. Optional. */
	findByCode?(code: string): Promise<{ kind: 'item' | 'kit' | 'model'; id: number; optionId: number | null } | null>;
	/** The other codes of an item or a kit (a maker's barcode, an old label, a tag), in their order. Read only. Optional. */
	codesOf?(of: { itemId: number } | { kitId: number }): Promise<GearCode[]>;
	/** Add one code to an item or a kit, by the checks its own page makes: a code is one thing's only, however a reader
	 *  writes a tag's number. Audited `code_added`. `already`: it was on it. Optional. */
	addCode?(of: { itemId: number } | { kitId: number }, code: string, kind?: '' | 'nfc' | 'rfid'): Promise<{ ok: true; code: string; already: boolean } | { ok: false; message: string }>;
	/** Take one code off again. False when it wasn't on it. Audited `code_removed`. Optional. */
	removeCode?(of: { itemId: number } | { kitId: number }, code: string): Promise<boolean>;
	/** What scanning these would do, one after another, without doing it: every answer is the scan pages' own, plugins'
	 *  refusals included, and nothing is kept or sent. Out on a booking (`way: 'out'`) or back in, at most 500 at a time.
	 *  Not inside a hook that has the core's transaction. Optional. */
	tryScans?(on: { way: 'out'; bookingId: number } | { way: 'in'; bookingId?: number }, codes: string[]): Promise<TriedScan[]>;
	/** One of a booking's lists as the program prints them, grouped as Settings → Documents says: `pull` (what is still to
	 *  hand over and where it lives), `out` (every piece that went out) `due` (what is still out) or `booked` (all of what is on it, by kind of gear). `pdf` asks
	 *  for the file too, `table` for the table a document of the plugin's own can hold, without boxes to tick. Null when there is no such booking. Optional. */
	bookingList?(
		bookingId: number, kind: BookingList['kind'],
		o?: { pdf?: boolean; table?: boolean; /** `false` leaves the borrower's name off. */ people?: boolean }
	): Promise<(BookingList & { pdf?: { filename: string; bytes: Uint8Array }; table?: DocumentTable }) | null>;
	/** One day at the counter, as Home and the day on paper have it: who picks up, what comes back and what is late, each
	 *  with its gear in words. `day` is any moment of it. Read only. Optional. */
	dayAtCounter?(day: Date): Promise<Record<'pickups' | 'back' | 'late', Array<{ id: number; borrower: string; pickup_at: string; return_at: string; gear: string[] }>> & {
		dropped?: Array<{ id: number; borrower: string; pickup_at: string; return_at: string; dropped_at: string; gear: string[] }>;
		keep?: Array<{ from: number; name: string; code: string; qty: number; to: number; at: string }>
	}>;
	/** The details kept on a record beyond its own columns: value and purchase, the program's own fields, and each installed
	 *  plugin's (`Plugin.fields`), as its page shows them. Read only. Optional. */
	fieldsOf?(kind: RecordKind, id: number): Promise<Array<{ key: string; label: string; group: string; value: string; shown: string }>>;
	/** Every such detail there is now, for one kind of record or all of them. Optional. */
	fieldList?(kind?: RecordKind): Promise<Array<{ key: string; on: RecordKind; label: string; group: string; type: RecordField['type']; choices: string[] }>>;
	/** Some of those details for many records at once, as shown: id, then the field's `key`, then its value. A record or a
	 *  field with nothing in it isn't there. At most 2,000 records. Read only. Optional. */
	fieldValues?(kind: RecordKind, ids: number[], keys: readonly string[]): Promise<Record<number, Record<string, string>>>;
	/** Set one of them, by its `key` or its name; an empty value empties it. The value is as a person types it, checked as on
	 *  the record's page, and somebody who may not change it there can't here. Optional. */
	setField?(kind: RecordKind, id: number, field: string, value: string): Promise<{ ok: true } | { ok: false; message: string; field: 'field' | 'value' | 'id' }>;
	/** One of the program's spreadsheets as a file, everything on it; `xlsx` is an Excel workbook. Ask first who may have
	 *  it: `borrowers` and `bookings` hold people's details. Optional. */
	sheet?(key: string, as: 'csv' | 'xlsx'): Promise<{ filename: string; bytes: Uint8Array } | null>;
	/** A workbook of rows of your own: a number is a number, anything else is text. Optional. */
	workbook?(name: string, header: string[], rows: Array<Array<string | number | null>>): Promise<Uint8Array>;
	/** Phones and apps signed in as staff (opencinecheck.com/docs/developers/api): a code for the signed-in person to type into one, the ones
	 *  connected (theirs, or with `everyone` all of them), and signing one out. Optional. */
	apps?: {
		code(): Promise<{ code: string; minutes: number }>;
		list(everyone?: boolean): Promise<Array<{ ref: string; staffId: number; person: string; device: string; connected_at: string; seen_at: string }>>;
		end(ref: string, everyone?: boolean): Promise<boolean>;
	};
	/** What installed plugins add to the API (`apiRoutes`, `apiScopes`, `apiSchemas`), checked, for the plugin that answers
	 *  it. Optional. */
	apiParts?(): Promise<ApiParts>;
	/** How the program is set up: its name, words and plugins, with their settings (never a secret). Optional. */
	setupNow?(plugin?: string): Promise<SetupNow>;
	/** The set-up guide's questions and their answers' values (Settings → Set-up guide). Optional. */
	setupQuestions?(): Array<{ id: string; ask: string; hint?: string; many: boolean; options: Array<{ value: string; label: string }> }>;
	/** Suggest changes to the set-up, from the guide's answers, from a list, or both (the list wins). Nothing changes
	 *  until a person who may change Settings applies it on Settings → Set-up guide. `source`: who suggests it. Optional. */
	proposeSetup?(
		input: { source: string; summary?: string; answers?: Record<string, string | string[]>; changes?: SetupChange[] }
	): Promise<{ ok: true; id: number; already: number } | { ok: false; message: string }>;
	/** A suggestion, with what each change is now and would be while it waits. Optional. */
	setupProposal?(id: number): Promise<SetupProposal | null>;
	/** How many are free on each of the next `days` days (at most 62) from `from`, a date in the program's zone: the fewest
	 *  free at any time that day, counted as `available` counts. A day that is over counts nothing: it starts now. Optional. */
	freeByDay?(input: { modelId?: number; kitModelId?: number; optionId?: number | null; from: Date; days: number }): Promise<Array<{ date: string; free: number }>>;
	/** The next time gear is free for as long as asked, at the same time of day: within 60 days, by the count a booking is
	 *  checked with. Null when it isn't (or there are never so many). Optional. */
	nextFree?(input: { modelId?: number; kitModelId?: number; optionId?: number | null; qty: number; from: Date; to: Date; borrowerId?: number }): Promise<{ from: Date; to: Date } | null>;
	/** What combining a model or kit model (`fromId`) into another would move, by where it is kept, or why it can't be done.
	 *  Null when one of them isn't there. Optional. */
	combinePreview?(kind: 'model' | 'kit_model', keepId: number, fromId: number): Promise<{ problem: string | null; moves: Array<{ what: string; n: number }> } | null>;
	/** Makes two records of the same gear one, by the rules of its page: everything that names `fromId` names `keepId`
	 *  after it. It can't be undone. `name` is what the one is called; the kept one's when left out. Optional. */
	combineGear?(kind: 'model' | 'kit_model', keepId: number, fromId: number, name?: string): Promise<{ ok: true; id: number; name: string; moved: number }
		| { ok: false; message: string; field?: 'name' | 'with' }>;
	/** Puts a new piece in an old one's place: its model, option, location and kit. The old one is retired or lost and keeps
	 *  its history. By the rules of its page. Optional. */
	replaceItem?(input: { itemId: number; why: 'retired' | 'lost'; serial?: string }): Promise<{ ok: true; id: number; code: string; message: string } | { ok: false; message: string; field?: string }>;
	/** Adds a model, with `count` pieces of it (or that many on hand, when it is `bulk`: counted, without labels of their
	 *  own). By the rules of its page: a refusal names the box it is about. Optional. */
	addModel?(input: { name: string; category?: string; tracking?: 'serial' | 'bulk'; count?: number }): Promise<{ ok: true; id: number } | { ok: false; field: string; message: string }>;
	/** Changes a model's name, category or description; what is left out stays. Optional. */
	changeModel?(id: number, change: { name?: string; category?: string; description?: string; location?: string }): Promise<{ ok: true; id: number } | { ok: false; field: string; message: string }>;
	/** Makes an empty kit. `kind` is worked out from its name when left out; `code` is the blank label on it. Optional. */
	addKit?(input: { name: string; kind?: string; code?: string }): Promise<{ ok: true; id: number } | { ok: false; field: string; message: string }>;
	/** Changes a kit's name or status. One that is out, or that a booking needs, stays in service. Optional. */
	changeKit?(
		id: number, change: { name?: string; status?: 'in_service' | 'maintenance' | 'retired' | 'lost'; location?: string }
	): Promise<{ ok: true; id: number } | { ok: false; field: string; message: string }>;
	/** Sets what is counted on hand and in repair, for counted stock or one option of it. Never below what is out. Optional. */
	setStock?(modelId: number, input: { optionId?: number | null; onHand: number; inRepair: number }): Promise<{ ok: true; message: string } | { ok: false; message: string }>;
	/** Moves pieces to another model, all of them or none. Codes, history and kit stay. Optional. */
	moveItems?(input: { itemIds: number[]; modelId: number }): Promise<{ ok: true; moved: number; message: string } | { ok: false; message: string; field?: string }>;
	/** Puts a piece in a kit; with `move`, out of the kit it is in. Optional. */
	putInKit?(input: { kitId: number; itemId: number; move?: boolean }): Promise<{ ok: true; message: string } | { ok: false; message: string; inKit?: { id: number; name: string } }>;
	/** Takes a piece out of its kit: it is a loose item again. Optional. */
	takeOutOfKit?(input: { kitId: number; itemId: number }): Promise<{ ok: true; message: string } | { ok: false; message: string }>;
	/** Takes a kit apart: its pieces are loose items again and the kit is retired. Optional. */
	breakUpKit?(kitId: number): Promise<{ ok: true; pieces: number; message: string } | { ok: false; message: string }>;
	/** The record that stands for one that was combined into another (or a person who was merged), or null: for an old
	 *  link or a kept id. `made`: when the record you mean was made, so a newer one with its number isn't taken for it. Optional. */
	combinedInto?(kind: 'model' | 'kit_model' | 'option' | 'borrower', id: number, made?: string): Promise<{ id: number; name: string } | null>;
	/** Lines of reserved bookings that can't be filled with what there is, looked at now, by pickup; or of one booking. Optional. */
	shortages?(bookingId?: number): Promise<Shortage[]>;
	/** Every piece of gear that is out now, and counted stock by how many: what Who has what shows. By when it is due. Optional. */
	outNow?(): Promise<OutPiece[]>;
	/** What one booking is short of, with gear like it that is free then, when there would be enough, and the ways plugins
	 *  offer; null when nothing is. Optional. */
	waysOut?(bookingId: number): Promise<{
		short: Shortage[]; instead: Array<{ what: string; like: Array<{ name: string; free: number }>; next: string | null }>; links: Array<{ label: string; href: string }>;
	} | null>;
	/** The bookings that would be short if an item weren't there (sold, lost, sent away). Reads only. Optional. */
	shortWithout?(itemId: number): Promise<ShortBooking[]>;
	/** Deletes a model, item or person that has no history, by the rules of its own page: null when it is gone, or why it
	 *  stays. Optional. */
	deleteRecord?(kind: 'model' | 'item' | 'borrower', id: number): Promise<string | null>;
	/** What a kit of this kind should hold, and what most of its kits hold now. Optional. */
	kitContents?(kitModelId: number): Promise<{ contents: KitContent[]; usual: KitContent[] }>;
	/** Saves that list in place of the one before, by the rules of its page. It moves no gear. Optional. */
	setKitContents?(kitModelId: number, lines: Array<{ modelId: number; qty: number }>): Promise<{ ok: true; changed: boolean } | { ok: false; message: string }>;
	/** How kits compare with the list on their kind, by kit id. A kit whose kind has no list isn't there. Optional. */
	checkKits?(kitIds: number[]): Promise<Record<number, KitCheck>>;
	setServiceStatus?(input: { itemId?: number; kitId?: number; to: 'in_service' | 'maintenance' | 'retired' | 'lost'; force?: boolean }): Promise<ServiceStatusAnswer>;
	/** Counted stock (opencinecheck.com/docs/catalog/counted-stock): move pieces of a model (one option, or none) into repair (`repair` > 0), back to
	 *  service (`repair` < 0), and lower what is on hand (`gone` > 0, pieces written off). Checked as the model page's
	 *  counts are (never below what is out, never so low a booking ahead is short). Optional, like setServiceStatus. */
	moveCounted?(input: { modelId: number; optionId?: number | null; repair?: number; gone?: number }): Promise<{ ok: boolean; message: string }>;
	/** Tell staff something happened (NotifyInput): shown under the bell, and by email to those who chose it, by the
	 *  installed notifications plugin. Without one it does nothing (`delivered: 0`). Optional: call as
	 *  `ctx.core.notify?.(…)`. Never throws for a plugin that isn't there. */
	notify?(input: NotifyInput): Promise<{ ok: boolean; delivered: number; message?: string }>;
	/** Every plugin's kiosk choices (`Plugin.kioskModes`), installed or not, each saying whether it is ready and what
	 *  to install first. Optional: an older core leaves it out. */
	kioskModes?(): Promise<KioskOffer[]>;
}

/** One of `gearColumns`. `as`: 'target' for a key (`m12`, `m12o3` with an option, `k5`), 'id' for a number whose kind is said
 *  by another column, 'json' for a list with `modelId`, `optionId`, `kitModelId`, `target` or `key` (a key), or `line` (a booking's line) in it.
 *  `kind` (with 'id') is that column and its word for each kind. `made` is a column that keeps the record's created_at.
 *  `add` is a count to add up, to at most `most`, where a table may have only one row of each. */
export interface GearColumn {
	table: string; column: string; as: 'target' | 'id' | 'json'; kind?: { column: string; model?: string; kit_model?: string }; made?: string;
	add?: { column: string; most?: number }
}
/** So many of one model, in a kit or missing from it. */
export interface KitContent { modelId: number; model: string; qty: number }
/** A kit beside the list on its kind: what it lacks, and what is in it that isn't on the list. */
export interface KitCheck { matches: boolean; short: KitContent[]; extra: KitContent[] }
/** What `core.setServiceStatus` answers. `short`: live bookings of that model or kit type that can't be filled now. */
export type ServiceStatusAnswer =
	| { ok: true; changed: boolean; message: string; short: ShortBooking[] }
	| { ok: false; message: string; /** The bookings that would be short (empty when refused for another reason). */ short: ShortBooking[]; /** It is out now: check it in first. */ out?: boolean };
/** A line of a reserved booking that can't be filled with what there is. `soon`: its pickup is within a day. */
export interface Shortage {
	lineId: number; bookingId: number; borrowerId: number; borrower: string; what: string; needs: number; free: number; modelId: number | null; optionId: number | null;
	kitModelId: number | null; pickupAt: string; returnAt: string; soon: boolean;
}
/** Something that is out: one item, or `qty` of a counted model (then `itemId` is null). `droppedAt`: left at the counter then, and
 *  not scanned in yet, so it isn't late. */
export interface OutPiece {
	bookingId: number; borrowerId: number; borrower: string; group: string; itemId: number | null; code: string; serial: string; modelId: number; name: string;
	categoryId: number | null; category: string | null; kit: string | null; kitCode: string | null; qty: number; outAt: string; dueAt: string; droppedAt: string | null
}
/** A booking that is short of gear, and by how much. */
export interface ShortBooking { bookingId: number; borrower: string; what: string; needs: number; free: number; pickupAt: string; returnAt: string }

/** What a plugin page gets. `terms` is the program's wording (borrower, booking…); `zone` its time zone. */
export interface PageContext {
	db: PluginDb; url: URL; settings: Record<string, unknown>; staffId: number; staffRole: 'admin' | 'staff'; terms: Record<string, string>;
	zone: string; now: Date; rowsAtATime?: number; core: CoreApi; can?: (permission: string) => boolean; kiosk?: string | null;
	program?: string;
	/** The record whose page a part's form was pressed on (`recordParts`): answer with a message, and the person stays there. */
	record?: PartOf
}

/** One thing a plugin can show on a kiosk (the Kiosks plugin asks what each kiosk shows from these): a check-in
 *  screen, a sign page, a rental counter. Plain data, read even while the plugin is uninstalled (the choice is shown
 *  grayed with "Install … to use this"); only `choose.options` runs, and only while it is installed. */
export interface KioskMode {
	/** Letters, digits and dashes, unique in this plugin. */
	key: string;
	/** What a person presses on the start screen ("Rent gear"). */
	label: string;
	/** One or two plain sentences: what someone does there and what happens. For the administrator (the setup page). */
	description: string;
	/** One short line written to the customer, under the button on the start screen ("Pick your dates, choose gear,
	 *  see the price and book"). Left out: the button shows its label alone, never `description`. */
	prompt?: string;
	/** The page it opens: one of this plugin's `kiosk: true` pages, `/p/<id>/<page>`. */
	path: `/p/${string}`;
	/** More of this plugin's kiosk pages the same choice moves between (find your name, then sign). */
	also?: Array<`/p/${string}`>;
	icon?: PluginIcon;
	/** Other plugins it needs installed too, by id ("pricing"). */
	needs?: string[];
	/** One thing to pick when a kiosk is set up (which lab): `param` is added to `path` with the picked value. */
	choose?: { label: string; param: string; options(ctx: HookContext): Array<{ value: string | number; label: string }> | Promise<Array<{ value: string | number; label: string }>> };
	/** Installed, but nothing to do there yet (no gear has a day rate): why, in words for the setup page, or null when
	 *  it can show. Asked only while ready; a choice it blocks is left off the start screen. */
	unavailable?(ctx: HookContext): string | null | Promise<string | null>;
}
/** A kiosk choice as `core.kioskModes()` answers it: every bundled or uploaded plugin's, installed or not. */
export interface KioskOffer {
	plugin: string;
	pluginName: string;
	key: string;
	label: string;
	description: string;
	/** The customer's short line (`prompt`), or '' when the plugin gave none. */
	prompt: string;
	path: string;
	also: string[];
	icon: PluginIcon;
	/** Ready, but `unavailable` says why it can't show now; null when it can. */
	blocked: string | null;
	/** The plugin and everything in `needs` are installed. */
	ready: boolean;
	/** What to install first, by name (the plugin itself first when it is off). Empty when ready. */
	missing: string[];
	/** With `choose`: its label, parameter and the options now (empty while not ready). */
	choose: { label: string; param: string; options: Array<{ value: string; label: string }> } | null;
}

/** A time somebody on staff is taken, as the service `busy` answers it (`{ from, to }`, two instants): a shift, a delivery, a
 *  trip, time off. `off` is for days they are away altogether. Never why. A plugin that plans people asks every other one. */
export interface BusyTime { staffId: number; start: string; end: string; /** In a few words: "Counter", "Drives the Sprinter". */ what: string; off?: boolean; bookingId?: number; href?: string }

/** A plugin's page for staff: what it shows and what its forms do. */
export interface PluginPage {
	/** Optional page title (for the tab and the heading the core draws nothing of: the page draws its own). */
	load?(ctx: PageContext): Record<string, unknown> | BlocksPage | Promise<Record<string, unknown> | BlocksPage>;
	/** The blocks a `later` block stands for (a chart), asked for after the page has opened; null for an id it doesn't
	 *  have. The same people as the page, the same address in `ctx.url`. Charts and text, no forms. */
	later?(ctx: PageContext, id: string): Block[] | null | Promise<Block[] | null>;
	/** This page shows one record, the one whose number is `id` in its address: its `kind`, as the activity record says
	 *  it ("invoice"), and its `name` in a sentence ("An invoice"). Other plugins may then put links on it
	 *  (`aboutLinks`) and find it (`core.recordPages`). `named` says what some of them are called, by their ids ("Quote
	 *  Q-2026-0001", "Westside Expendables"), for lists that point at them; one that isn't there is left out. */
	record?: { kind: string; name: string; named?(ctx: Pick<HookContext, 'db'>, ids: number[]): Promise<Array<{ id: number; name: string }>> };
	/** Only administrators may open it (and post to it). */
	admin?: boolean;
	/** Staff may lock a browser to this page as a kiosk (a check-in screen by a door): menu hidden, password to leave. */
	kiosk?: boolean;
	/** With `kiosk`: the other kiosk pages a lock on this page also opens (a start screen and the choices it leads to).
	 *  Each answer must itself be a `kiosk: true` page of an installed plugin, `/p/<id>/<page>` with an optional query,
	 *  or it is left out; at most 20. Asked on every request of a locked browser: keep it quick. */
	kioskPaths?(ctx: { db: PluginDb; url: URL; settings: Record<string, unknown>; core: CoreApi; now: Date }): string[] | Promise<string[]>;
	/** Actions on this page only administrators may use (approve, edit someone else's hours). Checked by the core. */
	adminActions?: string[];
	/** The permission that opens this page, one of this plugin's (`<id>.…`, see `Plugin.permissions`). Left out:
	 *  `<id>.admin` for an `admin` page, else `<id>.use`. Checked by the core (opencinecheck.com/docs/settings/roles). */
	permission?: string;
	/** Return `{ redirect: '/somewhere' }` to send the browser on (a same-app path only). */
	actions?: Record<string, (ctx: PageContext & { form: FormData }) => Record<string, unknown> | Promise<Record<string, unknown>>>;
}

/** An email the core is about to send. `html` is the program's layout around `text`. */
/** A file sent with an email (an invoice's PDF). At most 3, 5 MB together; the type is from a fixed list. */
export interface EmailAttachment { filename: string; type: 'application/pdf' | 'text/csv' | 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'; content: Uint8Array }
/** An email for a plugin that delivers mail. */
export interface OutgoingEmail { to: string; from: string; replyTo?: string; subject: string; text: string; html: string; attachments?: EmailAttachment[] }
/**
 * An email a plugin sends by itself. Settings → Email → Automatic emails lists every one, with a switch and its words to
 * change. Its moment is also an event ("<plugin id>.<key>") that Webhooks passes on, whether the email is on or off.
 * Send it with `core.autoEmail('<plugin id>.<key>', …)`, never with `sendEmail`, which is for a button a person presses.
 */
export interface AutoEmail {
	/** Lower-case letters, digits and _: "overdue". */
	key: string;
	label: string;
	/** What makes it go, in words: "Gear is still out after its return time". */
	when: string;
	/** Who gets it, in words: "The borrower". */
	to: string;
	/** Our words, with {{placeholders}}. "booking" and "gear" are put in the program's own words. */
	subject: string;
	body: string;
	/** What may stand in the words. {{business}} is always there. */
	placeholders: Array<{ key: string; label: string }>;
	/** Off until somebody turns it on. On when not said. */
	on?: boolean;
	/** The plugin's own yes-or-no setting that is its switch (several emails may share one). Leave it out: the list keeps the switch. */
	setting?: string;
	/** What stops working while it is off, said beside its switch: "Nobody can sign in to their account without it." */
	without?: string;
	/** The event that already means this moment ("waitlist.free"): the plugin says it itself, and none is added. */
	event?: string;
	/** The heading it is listed under. The plugin's name when not said. */
	group?: string;
}
/** An automatic email as it stands now: what the list shows. */
export interface AutoEmailRow {
	id: string; /** Null for the core's. */ plugin: string | null; plugin_name: string; /** The heading it is listed under. */ group: string; label: string; when: string; to: string; on: boolean; without: string | null;
	subject: string; body: string; /** Somebody wrote their own words. */ custom: boolean; placeholders: Array<{ key: string; label: string }>; /** The event Webhooks calls it by. */ event: string;
}
/** A line of the email log. */
export interface EmailLogRow {
	id: number; at: string; kind: string; to_email: string; subject: string; status: 'sent' | 'failed' | 'waiting' | 'unsure' | 'stopped';
	/** It went and came back: `bounced`, or `spam` when somebody marked it as such. Empty for the rest. The reason is in `error`. */
	came_back?: '' | 'bounced' | 'spam';
	error: string; tries: number; next_at: string | null; booking_id: number | null; can_send_again: boolean
}
/** An email the service that sends it says came back (`core.emailCameBack`). */
export interface CameBack {
	/** Your plugin's id: only what was sent through it is looked at. */
	via: string;
	/** Who it went to. */
	to: string;
	/** The number your `send` answered with, when the service gives it back. */
	id?: string;
	/** Its subject, to find it by when the number doesn't fit. */
	subject?: string;
	/** Somebody marked it as spam. */
	spam?: boolean;
	/** Why, in the service's words. */
	why?: string;
}
/** What an automatic email is sent with. */
export interface AutoEmailInput {
	/** The address, or a few. '' when there is none: the event is raised all the same. */
	to: string | string[];
	/** What it is about, so it is said and sent once: "12:2026-12-01T09:00:00Z". Leave it out for one that may go again. */
	once?: string;
	/** What each placeholder says. A function is asked only when the email is written. */
	values: Record<string, string> | (() => Promise<Record<string, string>>);
	attachments?: EmailAttachment[] | (() => Promise<EmailAttachment[]>);
	bookingId?: number | null;
	/** The record the event is about, when it isn't the booking. */
	about?: { entity: string; id: number };
	/** More for the event: ids, counts and short codes only, never a name or an address. */
	data?: Record<string, number | string | boolean>;
	/** Worth sending until then: a reminder of a time that has passed is given up. */
	until?: Date;
	/** It holds a link that signs somebody in: kept encrypted while it waits, and gone as soon as it isn't. */
	secret?: boolean;
	/** What the email log calls it. The id when not said. */
	kind?: string;
}
/** What became of it: written and on its way, said and sent before, taken over by a plugin, or why no email goes. */
export interface AutoEmailAnswer {
	did: 'queued' | 'before' | 'taken' | 'off' | 'no_address' | 'email_off' | 'refused' | 'unknown'; first: boolean; message?: string
}
/** An automatic email a plugin may take over (`hooks.autoEmail`). */
export interface AutoEmailEvent {
	id: string; label: string; on: boolean; first: boolean; to: string[]; subject: string; text: string; attachments: EmailAttachment[];
	bookingId: number | null; data: Record<string, unknown>; secret: boolean
}

/** Sent, or why not, in words for the list under Settings → Email. */
export type EmailResult = { ok: true; id?: string } | {
	ok: false; error: string;
	/** Nothing went out, and another try later may work (busy, down, a key it refused): the program keeps the email and tries again. */
	later?: boolean;
	/** It may have gone (no answer came back): never tried again by itself. */
	unsure?: boolean;
	/** Said by `core.sendEmail`: it is kept, and sent by itself once it can be. */
	waiting?: boolean;
};
/** A way to send email (Postmark, EmailIt). Chosen under Settings → Email; only one sends at a time. */
export interface EmailProvider {
	/** Shown in Settings → Email ("Postmark"). */
	label: string;
	/** Why it can't send yet (no key), or null. Read with the plugin's settings. */
	ready(settings: Record<string, unknown>): string | null;
	/** Whether the service is set to tell the program which emails came back. Settings → Email says so either way. Left
	 *  out for a way that can't: the notice then comes to the From address as an email. */
	cameBack?(settings: Record<string, unknown>): boolean;
	send(ctx: { settings: Record<string, unknown>; fetch: typeof fetch; db: PluginDb; core: CoreApi }, msg: OutgoingEmail): Promise<EmailResult>;
}

/** What the core asks a sign-in provider to start (the state, nonce and PKCE challenge are the core's). */
export interface SignInRequest { redirectUri: string; state: string; nonce: string; challenge: string; purpose: SignInPurpose }
/** What somebody goes to the other service for: to sign in, to connect the program's one mailbox (an administrator), or to
 *  connect a mailbox of their own (`own-mail`), which another plugin keeps (`hooks.ownMailConnected`). */
export type SignInPurpose = 'signin' | 'mailbox' | 'own-mail';
/** Who the other service says this is, or why it can't say. */
export type SignInResult = { ok: true; email: string; name?: string; /** For `own-mail`: the lasting key to that person's mail. */ refresh?: string } | { ok: false; error: string };
/** Staff sign in with an outside account (Google Workspace, Microsoft Entra). Only an existing staff account
 *  with the same email is signed in; nobody is made an account by signing in. */
export interface SignInProvider {
	/** "Google" on the button "Sign in with Google". */
	label: string;
	/** Why it can't be used yet (no client id), or null. */
	ready(settings: Record<string, unknown>): string | null;
	/** Where to send the person. `purpose: 'mailbox'` also asks for mail access (an administrator connecting one), and so
	 *  does `own-mail` (anybody on the staff, their own). */
	authorizeUrl(settings: Record<string, unknown>, r: SignInRequest): string;
	/** Exchange the code from the provider's own server and say whose account it is (checked: issuer, audience,
	 *  expiry, nonce, the organization). For 'mailbox' the plugin also keeps the mailbox's offline token itself. */
	finish(
		ctx: { settings: Record<string, unknown>; fetch: typeof fetch; db: PluginDb; core: CoreApi; staffId: number | null },
		r: { code: string; redirectUri: string; nonce: string; verifier: string; purpose: SignInPurpose }
	): Promise<SignInResult>;
}

/** A mail server and how the connection to it is protected. */
export interface MailServer { host: string; port: number; secure: 'tls' | 'starttls' | 'none' }
/** Lets each person reach their own mail through this service, over the ways mail programs use. The plugin only knows the
 *  way; a plugin with a mail page keeps whose mailbox it is and reads it (Mailboxes). */
export interface OwnMailProvider {
	/** "Gmail" on the button that connects one. */
	label: string;
	/** Why nobody can connect one yet, or null. */
	ready(settings: Record<string, unknown>): string | null;
	imap: MailServer; smtp: MailServer;
	/** What is sent through it lands in the Sent folder by itself. */
	keepsSent: boolean;
	/** A short-lived key from the lasting one, and a new lasting one when the service gave one. */
	token(ctx: { settings: Record<string, unknown>; fetch: typeof fetch }, refresh: string): Promise<{ token: string; refresh?: string } | { token: null; refused: boolean }>;
}
/** A service people can connect their own mailbox through, as `core.ownMail` lists it. */
export interface OwnMailWay extends Pick<OwnMailProvider, 'label' | 'imap' | 'smtp' | 'keepsSent'> { id: string; /** Why it can't be used yet, or null. */ problem: string | null }

/** One email from a connected mailbox, as plain text. */
export interface InboxMessage { id: string; from: string; subject: string; at: string; text: string }
/** A mailbox the program can read (the AI helper's inbox). */
export interface InboxProvider {
	label: string;
	/** Why it can't be read yet (not connected), or null. */
	ready(ctx: { settings: Record<string, unknown>; db: PluginDb; core: CoreApi }): Promise<string | null>;
	/** The newest messages in the inbox, at most `max`. */
	list(ctx: { settings: Record<string, unknown>; fetch: typeof fetch; db: PluginDb; core: CoreApi }, o: { max: number }): Promise<InboxMessage[]>;
}

/** What a public page or an incoming endpoint gets: no one is signed in. `rest` is the address after its key. */
export interface PublicContext {
	db: PluginDb; core: CoreApi; settings: Record<string, unknown>; url: URL; rest: string; now: Date; zone: string; terms: Record<string, string>; program: string;
	/** This plugin's own cookies on this browser (public pages and their actions only): a cart's token, say. Names are
	 *  letters, digits and _ (at most 30); the core stores them as `pc_<plugin>_<name>`, httpOnly, SameSite Lax, Secure on
	 *  https, for `/pub/<plugin>/` only (for the whole site when the plugin has short addresses). A value is at most 200 characters of letters, digits, `-` and `_`. Never put
	 *  anything about a person in one: keep a random token and look it up. */
	cookies?: { get(name: string): string | null; set(name: string, value: string, days: number): void; delete(name: string): void };
	/** The visitor's network as a key to count with (public pages, their actions and public files): an HMAC of the
	 *  address with the server's secret, 32 hex characters, never the address itself. For a plugin's own limits per
	 *  network (sign-in emails asked for from one place). */
	network?: string;
	/** Somebody of the staff is looking (a public page's `load` only): their look is no visitor's. Never who. */
	staff?: boolean;
}
/** What a public page that opts into search (`index: true`) says about itself in the page's head. Text only; the
 *  core escapes all of it and caps the lengths. */
export interface PublicHead {
	/** The page's title, before " • <name>" (at most 70 characters are kept). The name is the one on top of the page, so
	 *  leave it out here. */
	title?: string;
	/** The meta description search engines show (at most 300 characters). */
	description?: string;
	/** The page's own address, a path inside this plugin's public pages (`/pub/<id>/…`, no query): made absolute with
	 *  ORIGIN for the canonical link and og:url. Left out: no canonical link. */
	canonical?: string;
	/** A picture for link previews (og:image): a path inside this plugin's public files (`/pub/<id>/files/…`). */
	image?: string;
	/** og:type: `website` (default) or `product`. */
	type?: 'website' | 'product';
	/** Structured data (schema.org) as plain objects, each written as a `<script type="application/ld+json">` data
	 *  block with `<`, `>`, `&` and line separators escaped (never executed, so the CSP holds). At most 20. */
	jsonLd?: Array<Record<string, unknown>>;
	/** The name and home the page's top bar shows in place of the program's (a shop's own name, linking to its home): a
	 *  path inside this plugin's public pages. The program's name stays in the footer. */
	brand?: { name: string; href: string };
	/** This one page stays out of search even on an indexable key (an empty search, a page of nothing). */
	noindex?: boolean;
}
/** A page anyone can open without signing in, at /pub/<id>/<key>/<rest>: a borrower's invoice with Pay buttons. Its
 *  address must carry its own proof (a long random token in `rest`); the core rate-limits it. Blocks only. */
export interface PublicPage {
	/** A shop window, not a private link: the page may be indexed by search engines (no `noindex`), its address needs
	 *  no token, and its load may return `head` (see PublicHead). Only for what is public by design (a catalog, an
	 *  about page): never anything about a person or a booking. Rate-limited more loosely than private pages. */
	index?: boolean;
	/** Answer `{ missing: 'what to say' }` for an address that leads nowhere (a made-up token): a 404 with those words.
	 *  Answer `{ redirect: '/pub/<this id>/…' }` to send the browser on to another of this plugin's own public pages
	 *  (a signed-in portal's sign-in page, a one-time handoff that has just set a cookie); anything else is an error.
	 *  `staffBack` is the staff page this one belongs to: said to signed-in staff only, in a line above the page.
	 */
	load(ctx: PublicContext): ((BlocksPage | Record<string, unknown>) & { head?: PublicHead; staffBack?: { label: string; href: string } })
		| { missing: string }
		| { redirect: string }
		| Promise<((BlocksPage | Record<string, unknown>) & { head?: PublicHead; staffBack?: { label: string; href: string } }) | { missing: string } | { redirect: string }>;
	actions?: Record<string, (ctx: PublicContext & { form: FormData }) => Record<string, unknown> | Promise<Record<string, unknown>>>;
}
/** A post from another service (a payment provider's confirmation, inbound mail) at /in/<id>/<key>. The raw body and
 *  headers come in, so it can check the sender's signature first; answer with a status. Rate-limited, no sign-in. */
export interface IncomingAnswer {
	status: number; body?: string; type?: string; location?: string
}
/**
 * Answers a post from another service at /in/<plugin>/<key>. Nobody is signed in: the handler checks the sender's
 * signature itself.
 */
export type IncomingHandler = (ctx: PublicContext & { method: string; body: string; headers: Record<string, string> }) => Promise<IncomingAnswer> | IncomingAnswer;
/** An invoice a payment plugin is asked to take payment for. Amounts are whole cents. */
/** `reference` is this invoice's own proof (from its secret link): the provider keeps it with the payment and hands it
 *  back, so an event about some other checkout on the same account never pays this invoice. */
export interface PaymentRequest {
	invoiceId: number; number: string; amountCents: number; currency: string; description: string; email: string; returnUrl: string;
	cancelUrl: string; reference: string; until?: Date
}
/** A way to pay an invoice (Stripe, PayPal). The money goes to the administrator's own account. */
export interface PaymentProvider {
	label: string;
	ready(settings: Record<string, unknown>): string | null;
	/** Start paying: answer the provider's page to send the borrower to. Marked paid only by `incoming`, once the
	 *  provider confirms, through `ctx.core.paymentReceived`. */
	start(ctx: { settings: Record<string, unknown>; fetch: typeof fetch; core: CoreApi }, p: PaymentRequest): Promise<{ ok: true; url: string } | { ok: false; error: string }>;
}
/** A confirmed payment, passed to every plugin's `paymentReceived` (Pricing records it once per provider reference). */
export interface PaymentEvent {
	invoiceId: number; amountCents: number; currency: string; provider: string; providerRef: string; reference: string
}

/** A record a plugin can add fields to. */
export const RECORD_KINDS = ['model', 'kit_model', 'item', 'borrower'] as const;
/** A kind of record that can have more fields. */
export type RecordKind = (typeof RECORD_KINDS)[number];
/** A field a plugin adds to a core record: shown on the record's page, in its list's bulk edit and on its
 *  spreadsheet, stored by the core. Plain data, so an uploaded plugin can add one too. */
/** One picture a search found, for `pictureSearch`: the page it is on, the whole picture, a small one to show first (or
 *  nothing) and its size when the search says. Https addresses; an http one is asked for over https. */
export interface FoundPicture { title: string; page: string; image: string; thumb?: string; w?: number; h?: number }
/** What a picture search found, or why it couldn't look. */
export interface PictureAnswer { from: string; results?: FoundPicture[]; problem?: string }
/** A link to a picture and what became of it, for `core.pictureLinks`. One of `model_id` and `kit_model_id` is null. */
export interface PictureLink { id: number; model_id: number | null; kit_model_id: number | null; name: string; url: string; site: string; state: 'waiting' | 'done' | 'failed'; why: string; site_allowed: boolean; created_at: string }
/** A picture on a model or a kit model, for `core.gearPictures`. The first is the main one. */
export interface GearPicture { id: number; src: string; alt: string; w: number; h: number; from: string; from_url: string }
/** The gear a picture is for. */
export type PictureOf = { modelId: number } | { kitModelId: number };
/** A model's main picture, as `core.modelPictures` answers it. `src` is an address on this site. */
export interface ModelPicture { src: string; alt: string; w: number; h: number; /** How many pictures the model has (the gallery on its page). */ count?: number }
/** `core.modelPictures`' answer: the main picture of each model and kit model that has one, by id. */
export interface ModelPictures { models: Record<number, ModelPicture>; kitModels: Record<number, ModelPicture> }

/** A field a plugin adds to a record. The core draws it, saves it, and puts it in the spreadsheet and the API. */
export interface RecordField {
	/** Letters, digits and underscores; the sheet's column is this key. */
	key: string;
	on: RecordKind[];
	label: string;
	/** `money`: typed as 25.00, kept as whole cents. `number`: a whole number. `date`: a day, kept as 2026-07-29.
	 *  `yesno`: a tick. */
	type: 'money' | 'number' | 'text' | 'date' | 'yesno' | 'select';
	/** For `yesno`: it starts on. A record nobody changed reads as yes and has no row; taking the tick off keeps '0'. So your
	 *  own SQL reads a missing row as yes. */
	default?: boolean;
	options?: Array<{ value: string; label: string }>;
	hint?: string;
	/** Shown after the label in brackets: the value of this plugin setting (`currency` → "Day rate (USD)"). */
	unitSetting?: string;
	/** Other headings a spreadsheet may have for it ("daily rate"), read as this field. */
	aliases?: string[];
	min?: number;
	max?: number;
	/** Only administrators change it (anyone on staff sees it). */
	admin?: boolean;
	/** For `text`: a box of several lines, for words people read (a description). `max` is then the most characters, up to 4,000. */
	long?: boolean;
	/** Only staff with this right see it at all (`profit.use`): on the record, in the list, in bulk edit and in the spreadsheet. */
	permission?: string;
	/** A column in the record's list. */
	column?: boolean;
}

/** A link in the menu on top of the home page and of a plugin's own short addresses (`siteMenu`). `end`: at the far
 *  end, where people look for a cart and their account. `count` shows beside it ("Cart 2"). `signIn`: this is where a
 *  visitor signs in, so the page needn't offer the staff sign-in in its place. `drawer`: a press on it slides that page in
 *  over the one somebody is on, so a cart can be looked at without leaving the gear; without JavaScript it opens the page.
 *  The page's component is then given `drawer`, to draw itself narrow. */
export interface SiteLink { label: string; href: string; end?: boolean; count?: number; signIn?: boolean; drawer?: boolean }
/** A picture on the home page: an address under `/pictures/` or this plugin's own public files. */
export interface HomePicture { src: string; alt: string; w: number; h: number }
/** One card: a name, with a page to open, a line of words, a short note ("$45.00 a day") and up to four pictures. */
export interface HomeCard { title: string; href?: string; text?: string; note?: string; pictures?: HomePicture[] }
/** A titled group on the home page: `cards` (at most 6) for things worth reading about, `tiles` (at most 12) for ways in. */
export interface HomeSection { title: string; text?: string; look?: 'cards' | 'tiles'; items: HomeCard[]; more?: { label: string; href: string } }
/** What a plugin adds to the program's home page (`home`). Everything is optional; the core draws it, cuts what is too
 *  long and drops a link that leaves the site or leads to a staff page. */
export interface HomePart {
	/** A pick-up and return date form: it opens `href` with `?from=…&to=…`. The first plugin's is shown. */
	dates?: { href: string; title?: string; hint?: string; button?: string; today: string; from?: string; to?: string };
	sections?: HomeSection[];
	/** Exactly three steps in place of the core's ("How it works"). An administrator's own words come before either. */
	steps?: Array<{ title: string; text: string }>;
	/** The program's front in this plugin's own words, until an administrator writes theirs: a headline, a line under
	 *  it, and the name on top when it isn't the program's. */
	intro?: { headline?: string; words?: string; name?: string };
	/** Where to find it, until an administrator gives an address. */
	places?: Array<{ name: string; lines: string[]; phone?: string }>;
	/** Opening hours, beside the address: whether it is open now, a row a day, and days it is closed soon. */
	hours?: { now?: string; rows: Array<{ label: string; value: string; /** Today's row: it stands out. */ today?: boolean }>; notes?: string[] };
}

/**
 * A plugin. Only the first five are needed; every hook is optional and does nothing while the plugin is off.
 * src/lib/plugin-api.md explains each.
 */
export interface Plugin {
	id: string;
	name: string;
	description: string;
	version: number;
	/** Plain SQL, run in order the first time the plugin is switched on. Tables are prefixed p_<id>_. */
	migrations: Array<{ name: string; sql: string; /** The same migration for Postgres, when the SQLite text won't run there (triggers). */ postgres?: string }>;
	settings?: SettingField[];
	menu?: MenuEntry[];
	/** Things this plugin does that other systems may want to hear about. The Webhooks plugin offers them beside its
	 *  own: `type` is "<plugin id>.<name>", and `actions` are the audit actions (core.audit) that mean it. `about` is the
	 *  kind of record those are about, when it is always the same: `booking`, `item`, `kit`, `model`, `borrower`, `invoice`.
	 *  `permission`: that it happened tells something only these may know (a booking that loses money). Nobody else is shown
	 *  it in the activity record or a workflow's runs, or may start a workflow with it. `gives`: what stands in the audit line's
	 *  `data`, by name, so a workflow can offer it (“How many minutes”). */
	events?: Array<{ type: string; label: string; actions: string[]; about?: string; permission?: string; gives?: EventGives[] }>;
	/** The emails it sends by itself (see AutoEmail). */
	autoEmails?: AutoEmail[];
	/** For the Plugins page: a group, an icon and what installing it adds, one short line each. */
	category?: (typeof PLUGIN_CATEGORIES)[number];
	/** It makes papers with prices on them (invoices, quotes). Settings → Documents then asks whether those are grouped too, and
	 *  its sample is an invoice; without such a plugin the sample is a list of gear and prices are never mentioned. */
	pricedPapers?: boolean;
	/** Who it is best for: tags on its card and the filters on Settings → Plugins (`PLUGIN_AUDIENCES`). */
	bestFor?: PluginAudience[];
	icon?: PluginIcon;
	adds?: string[];
	/** Plugins it does more with, one plain line each of what changes when both are on ("pick the class on the form,
	 *  and its students fill the crew"). Its card lists them, with Install beside a partner that is off. Each must be
	 *  a real crossing, a `core.use` one way or the other (a test checks), and the plugin works without them. */
	worksWith?: Array<{ id: string; line: string }>;
	/** Files to download (a CSV), at /p/<id>/files/<name>. Staff only; `admin` names the ones only admins may get.
	 *  A file that isn't there (a removed photo) answers with `missing` set: a 404 with those words. */
	files?: Record<string, { admin?: boolean; make(ctx: PageContext): Promise<PluginFileOut> | PluginFileOut }>;
	/** Files anyone with the link may download, at /pub/<id>/files/<key>/<rest> (the borrower's PDF of their invoice).
	 *  Like a public page, the address carries its own proof; answer `{ missing }` for one that leads nowhere. */
	publicFiles?: Record<string, (ctx: PublicContext) => Promise<PluginFileOut | { missing: string }> | PluginFileOut | { missing: string }>;
	/** Asked before an administrator uninstalls it: a sentence saying what stops working while it is uninstalled
	 *  ("3 open invoices stop opening for their borrowers…"), or null when nothing does. Written with "borrower",
	 *  "booking" and "gear"; Settings puts the site's own words in. With a sentence the
	 *  uninstall is asked about first; uninstalling still keeps every record. */
	beforeUninstall?(ctx: { db: PluginDb; settings: Record<string, unknown> }): Promise<string | null>;
	/** Optional; nothing by default. Run when it is uninstalled, inside the same transaction as switching it off:
	 *  turn off what must not come back to life by itself when it is installed again (the API turns off every key).
	 *  Records are still kept. A throw stops the uninstall. */
	onUninstall?(ctx: { db: PluginDb; now: Date }): Promise<void>;
	/** Fields on models, kit models, items or borrowers (see RecordField). */
	fields?: RecordField[];
	/** Pages under /p/<id>; the key is the rest of the path ('' for /p/<id>, 'sign' for /p/<id>/sign). */
	pages?: Record<string, PluginPage>;
	/** Sends email for the program when chosen under Settings → Email. */
	email?: EmailProvider;
	/** Takes payment for an invoice (Pricing's Pay buttons). */
	payments?: PaymentProvider;
	/** A "Sign in with …" button for staff. */
	signIn?: SignInProvider;
	/** A mailbox the program can read. */
	inbox?: InboxProvider;
	/** Lets each person connect their own mailbox at this service. */
	ownMail?: OwnMailProvider;
	/** Pages anyone can open, at /pub/<id>/<key>/<rest> (see PublicPage). Blocks, or for a bundled plugin a Svelte
	 *  component named in `PUBLIC_PAGES` (src/plugins/components.ts) that gets the load's data. */
	public?: Record<string, PublicPage>;
	/** Another way to scan, beside "Use camera" on every scan box (Tags: hold a phone to a tag). The words on its button.
	 *  What it does is a Svelte component named in `SCAN_WAYS` (src/plugins/scan-ways.ts), fetched only where the plugin
	 *  is installed: it hands each thing it reads to `onscan`, and the box sends it as if it had been typed. Bundled
	 *  plugins only. */
	scanWay?: string;
	/** Short addresses for this plugin's public pages, address → page: `{ '/gear': 'shop', '/about': 'shop/about' }` opens
	 *  `/pub/<id>/shop` at /gear and `/pub/<id>/shop/m12` at /gear/m12. One or two lower-case words; the app's own
	 *  addresses can't be taken, and the first plugin to name one has it. The long address goes on to the short one. Its
	 *  pages carry the site's menu, and its cookies reach every page. Bundled plugins only. */
	addresses?: Record<string, string>;
	/** Codes for the command card beside the scanner (Scan → Command card): scanned in any label box, one opens `href`, a
	 *  page of this plugin (`/p/<id>/…`). `code` is GO and 5 to 18 capital letters, `says` what it does in a few words. */
	scanCommands?: Array<{ code: string; label: string; says: string; href: string }>;
	/** Links this plugin adds to the menu of the home page and of pages with short addresses. Asked on every such page:
	 *  keep it quick. */
	siteMenu?(ctx: PublicContext): SiteLink[] | Promise<SiteLink[]>;
	/** What this plugin adds to the program's home page (see HomePart). Anyone can open it: nothing about a person. */
	home?(ctx: PublicContext): HomePart | null | Promise<HomePart | null>;
	/** Keys of `publicFiles` search engines may fetch (product photos for an indexable page): robots.txt allows
	 *  `/pub/<id>/files/<key>/`. Only files that hold nothing about a person. */
	indexFiles?: string[];
	/** Addresses of this plugin's indexable public pages for /sitemap.xml: paths under `/pub/<id>/`, at most 5,000. */
	sitemap?(ctx: PublicContext): Array<{ path: string; lastmod?: string }> | Promise<Array<{ path: string; lastmod?: string }>>;
	/** Services other plugins may call through `ctx.core.use(<this id>, name, args)`: plain data in, plain data out.
	 *  Each gets this plugin's own context (its settings) and must check its `args` itself. */
	provides?: Record<string, (ctx: HookContext, args: unknown) => unknown | Promise<unknown>>;
	/** Deliver what `core.notify` sends. The first installed plugin with it has the job; with none, notices go nowhere. */
	deliverNotice?(ctx: HookContext, input: NotifyInput): Promise<{ ok: boolean; delivered: number; message?: string }>;
	/** The currency this program keeps its prices in (ISO 4217, like USD), from this plugin's settings: the first installed
	 *  plugin with an answer says it for the core's own money fields too. */
	currency?(settings: Record<string, unknown>): string;
	/** Endpoints other services post to, at /in/<id>/<key> (see IncomingHandler). */
	incoming?: Record<string, IncomingHandler>;
	/** Permissions this plugin adds to the role form (opencinecheck.com/docs/settings/roles). Every plugin has `<id>.use` (open its pages)
	 *  and `<id>.admin` (its administrator pages and actions) without naming them; name more here, each key starting
	 *  `<id>.`. `admin: true` keeps it from the built-in Staff role. Check one with `ctx.can(key)` in a page. */
	permissions?: Array<{ key: string; label: string; hint?: string; admin?: boolean }>;
	/** What this plugin can show on a kiosk (see KioskMode): offered by the Kiosks plugin's setup page. */
	kioskModes?: KioskMode[];
	/** Answers requests to /api/v1/… (opencinecheck.com/docs/developers/api). The first installed plugin that has it answers; with none
	 *  installed the address is a 404. A person signed in from an app is `ctx.person`; any other proof (a key) is the
	 *  handler's to check. */
	api?: ApiHandler;
	/** Addresses this plugin adds to the API, while both are installed: each is in the OpenAPI document and is a tool for
	 *  assistants, with nothing else to write (see ApiRoute). An address or name something has already is left out. */
	apiRoutes?: ApiRoute[];
	/** What a key may be given for them, beside the API's own scopes. */
	apiScopes?: ApiScope[];
	/** The shapes its routes name in `body` and `ok.schema`, as OpenAPI 3.0 schemas by name. */
	apiSchemas?: Record<string, Record<string, unknown>>;
	/** Columns of this plugin's tables that name gear in a way the database doesn't know: a key like `m12`, an id beside a
	 *  column that says what kind it is, or a list kept as JSON. When two models or kit models are combined they are changed
	 *  too, whether the plugin is on or off. Foreign keys to the core's tables, and whole-number columns called `model_id`,
	 *  `kit_model_id` or `option_id`, are found without this. */
	gearColumns?: GearColumn[];
	/** Numbers this plugin counts (see Figure), what they can be told apart by, and reports made of them (opencinecheck.com/docs/plugins/dashboards). */
	figures?: Figure[];
	dimensions?: Dimension[];
	reports?: Report[];
	/** What people may put on their Home (see HomeWidget): a list, or a function when it depends on what else is installed. */
	homeWidgets?: HomeWidget[] | ((ctx: HookContext) => HomeWidget[] | Promise<HomeWidget[]>);
	hooks?: {
		/** Inside the booking's transaction, before it is written: refuse in words (a limit per person, a blackout
		 *  day). A hold means nothing here: every refusal stops the booking. */
		beforeBooking?(ctx: HookContext, e: NewBookingEvent): HookResult | Promise<HookResult>;
		/** After a booking is made and committed. A failure is logged and never undoes it. */
		afterBooking?(ctx: HookContext, e: BookingEvent): void | Promise<void>;
		/** After gear goes out and the scan committed, once per item. Never undoes it. */
		afterCheckout?(ctx: HookContext, e: OutEvent): void | Promise<void>;
		/** After a booking is cancelled (by staff, or dropped empty) and committed. */
		afterCancel?(ctx: HookContext, e: BookingEvent): void | Promise<void>;
		/** After a cancelled booking is put back and committed: undo what `afterCancel` did. */
		afterReopen?(ctx: HookContext, e: BookingEvent): void | Promise<void>;
		/** Somebody connected their own mailbox at a service (`ownMail`). `ctx.staffId` is that person. Keep `refresh` sealed.
		 *  Answer true when you keep it; the first plugin that does has it. With none, connecting says so. */
		ownMailConnected?(ctx: HookContext, e: { provider: string; address: string; refresh: string }): boolean | Promise<boolean>;
		/** An email that a person sends by pressing a button (`core.sendEmail`: an invoice, a quote). Answer to send it your own
		 *  way, such as from that person's own address, and say how it went; null to let it go the way Settings → Email says.
		 *  Automatic emails never come here. The first answer is used. */
		sendAs?(ctx: HookContext, e: { to: string; subject: string; text: string; kind: string; attachments: EmailAttachment[] }): EmailResult | null | Promise<EmailResult | null>;
		/** An automatic email is about to be written, or would be if its switch were on: answer 'taken' to do something else
		 *  instead (a workflow, a text message), and no email goes. Its event was raised already. Inside a transaction: write
		 *  down what you will do and do it later. The first plugin to take it has it. */
		autoEmail?(ctx: HookContext, e: AutoEmailEvent): 'taken' | void | Promise<'taken' | void>;
		beforeCheckout?(ctx: HookContext, e: CheckoutEvent): HookResult | Promise<HookResult>;
		/** Before a live booking passes to another borrower (a handoff). Refuse or hold it as a scan would, for a rule
		 *  about the person (a user agreement). A rule about the booking itself is asked again after it passes. */
		beforeTransfer?(ctx: HookContext, e: TransferEvent): HookResult | Promise<HookResult>;
		/** After an item comes back and the scan committed. Never undoes it. */
		afterCheckin?(ctx: HookContext, e: CheckinEvent): void | Promise<void>;
		/** About once a minute, outside any transaction, while the plugin is on (deliveries, reminders). Keep it short;
		 *  a failure is logged and the next minute runs again. */
		tick?(ctx: HookContext): void | Promise<void>;
		/** A payment provider confirmed a payment (through `core.paymentReceived`). Record it once per providerRef. */
		paymentReceived?(ctx: HookContext, e: PaymentEvent): void | Promise<void>;
		/** Somebody is about to pay this invoice. Answer `{ refuse }` with why it can't be paid now, `{ until }` when what it
		 *  is for is kept only so long, or nothing. */
		mayPay?(ctx: HookContext, e: { invoiceId: number }): { refuse: string } | { until: Date } | void | Promise<{ refuse: string } | { until: Date } | void>;
		/** The most this booking may hold of the model, or null for no limit. Can only lower what is free. */
		availabilityRules?(ctx: HookContext, e: AvailabilityEvent): number | null | Promise<number | null>;
		/** Stock this plugin lends a labeled model for a time (StockSupply): it can only add, and only inside its dates.
		 *  Read inside the core's transactions whenever that model's stock is counted, so answer from your own tables
		 *  with one quick query. Read-only. No plugin answering it: nothing changes. */
		stockSupply?(ctx: HookContext, e: { modelId: number }): StockSupply[] | Promise<StockSupply[]>;
		/** Label stocks to offer beside the built-in sheet of 30 and 2 × 1 roll, wherever labels are printed (the Labels
		 *  page, `core.labelsPdf`). Read-only. No plugin answering it: only the two built-ins. */
		labelFormats?(ctx: HookContext): LabelFormatsAnswer | Promise<LabelFormatsAnswer>;
		/** Other things a label can say, offered in the label designer under the plugin's name (when a piece is due for
		 *  service, say). `gear` is null when only the names are wanted; otherwise answer for those ids, in one query
		 *  each. Asked only when a design uses one of them. Read-only. No plugin answering it: nothing more is offered. */
		labelPieces?(ctx: HookContext, gear: { items: number[]; kits: number[]; models: number[] } | null): LabelPiece[] | Promise<LabelPiece[]>;
		/** The latest a booking may be due back, as an ISO time, or null for no limit. Read when its return time
		 *  changes: a later time is refused with the plugin's reason. Read-only. */
		latestReturn?(ctx: HookContext, e: { bookingId: number }): { at: string; reason: string } | null | Promise<{ at: string; reason: string } | null>;
		/** Notices on a booking's page (e.g. "Not signed yet" with a Sign now link). Read-only: no writes. `viewer` is the staff
		 *  member who looks, when it is known. */
		bookingNotices?(ctx: HookContext, e: BookingLook): PluginNotice[] | Promise<PluginNotice[]>;
		/** What is waiting for this person (requests for an administrator to decide). Read-only; counted in the
		 *  menu beside the link with the same address and listed on Home. */
		waiting?(ctx: HookContext & { staffRole: 'admin' | 'staff' }): Waiting | null | Promise<Waiting | null>;
		/** What still names somebody who leaves the staff: shifts, classes, links they made. Read-only. Also asked about
		 *  people who left already. */
		staffHolds?(ctx: HookContext, e: StaffLeaver): StaffHold[] | Promise<StaffHold[]>;
		/** They left: give on (`e.to`) or stop what was ticked (`e.keys`), in one transaction of the plugin's own. Answer
		 *  with what a person should know ("2 shifts have nobody yet"). */
		staffLeaves?(ctx: HookContext, e: StaffLeaves): string[] | void | Promise<string[] | void>;
		/** Whose details can't be taken off yet, because something is still open with this plugin: an unpaid invoice, a hold.
		 *  Answer only for those, each with a few words ("an unpaid invoice"). `before` (ISO) is set on the nightly run: a sign-in
		 *  or a visit since then counts too. Read-only; asked for up to 500 at once. A plugin that fails keeps everyone it
		 *  was asked about. */
		keepsPerson?(ctx: HookContext, e: { borrowerIds: number[]; before?: string }): PersonKept[] | Promise<PersonKept[]>;
		/** Somebody's details are taken off: clear what this plugin's own tables say about them. Inside the core's
		 *  transaction, while the person can still be read; throwing keeps everything. Rows that go with a person by a foreign
		 *  key's ON DELETE CASCADE are taken by the core. What they signed, and issued papers, stay as they were. */
		forgetPerson?(ctx: HookContext, e: BorrowerEvent): void | Promise<void>;
		/** The bell in the staff top bar (Bell), asked on every staff page: keep it quick. The first plugin that answers
		 *  is drawn. It may tidy the plugin's own tables (a notifications plugin catches up there), never the core's. */
		bell?(ctx: HookContext & { staffRole: 'admin' | 'staff' }): Bell | null | Promise<Bell | null>;
		/** What a booking being made costs: a rate for each thing on the list and the total of what is chosen (Pricing).
		 *  Asked by New booking each time the dates, the person or a number changes; the first plugin that answers is
		 *  shown. Read-only. */
		bookingPrice?(ctx: HookContext, e: PriceAsk): BookingPrice | null | Promise<BookingPrice | null>;
		/** Gear offered under one name on New booking (Packages): each is booked whole, as ordinary gear lines. The first
		 *  plugin that answers is used. Read-only. */
		gearSets?(ctx: HookContext): GearSet[] | Promise<GearSet[]>;
		/** Inside the transaction that makes a booking: these sets of this plugin's are on it, with the gear they were booked
		 *  with. Keep what the plugin needs to know; throwing undoes the booking. */
		gearSetsBooked?(ctx: HookContext, e: { bookingId: number; sets: Array<{ id: number; qty: number; parts: GearSetPart[] }> }): void | Promise<void>;
		/** Where this plugin takes a report of damage to one item (Incidents: photos, repairs, charges). "Came back
		 *  damaged?" after a check-in goes there, and the core's own page offers it. The first answer is used. Read-only. */
		problemLink?(ctx: HookContext, e: { itemId: number; itemCode: string; bookingId: number | null }): BlockLink | null | Promise<BlockLink | null>;
		/** Minutes past its return time before gear counts as late here (Pricing's grace period): a scan back inside it says so
		 *  instead of "Late". The longest answer counts. Read-only. */
		lateGrace?(ctx: HookContext): number | Promise<number>;
		/** Links on a booking's page ("Pass it to someone else"). Read-only. */
		bookingLinks?(ctx: HookContext, e: BookingEvent): BlockLink[] | Promise<BlockLink[]>;
		/** Links on an item's or a kit's page, beside "Print its label" ("Add a tag"). Shown to staff who may change the
		 *  catalog. Read-only. */
		recordLinks?(ctx: HookContext, e: GearRecord): BlockLink[] | Promise<BlockLink[]>;
		/** Links on any other record's page: a person's, a model's, and every plugin page that names its `record`, whoever's
		 *  plugin it is. Shown to staff who may open the plugin the link belongs to. Read-only. */
		aboutLinks?(ctx: HookContext, e: AboutRecord): BlockLink[] | Promise<BlockLink[]>;
		/** Your part of a model's, kit model's, item's, kit's, person's or booking's page: a few facts and short forms, on a tray
		 *  there. Null when you have nothing to say about this one. Shown to staff who may open your plugin. Read-only: its
		 *  forms press the actions of your own page, which then finds the record in `ctx.record`. */
		recordParts?(ctx: StaffContext, e: PartOf): RecordPart | null | Promise<RecordPart | null>;
		/** More fields on records, for those that depend on what is set up now (a tick for each certification, a choice of price
		 *  lists). Same as `fields`, asked each time. Read-only. */
		recordFields?(ctx: HookContext): RecordField[] | Promise<RecordField[]>;
		/** One of your own fields is about to change on a record, wherever somebody changes it: its page, a list's bulk edit, a
		 *  spreadsheet, the API. Runs inside the change; a throw stops it. */
		fieldChanging?(ctx: HookContext, e: FieldChange): void | Promise<void>;
		/** Links under a plugin's page that shows no one record: the Calendar, the list of quotes, the cash drawer. `href` is
		 *  its address as `core.pluginPages` says it. Shown to staff who may open the plugin the link belongs to. Read-only. */
		pageLinks?(ctx: StaffContext, e: { href: string }): BlockLink[] | Promise<BlockLink[]>;
		/** Links under one of the lists in “Needs attention” on Home: something to do about all of it at once ("Write to
		 *  everybody who is late"). Shown to staff who may open the plugin. Read-only, and quick: Home waits for it. */
		listLinks?(ctx: StaffContext, e: AttentionList): BlockLink[] | Promise<BlockLink[]>;
		/** Your own columns on Bookings and Who has what, for the rows somebody is looking at. Read-only. Answer with your columns even
		 *  when no booking is asked about, so they can be chosen. */
		bookingColumns?(ctx: StaffContext, e: ListAsk): BookingColumn[] | Promise<BookingColumn[]>;
		/** What this plugin has that fits the words somebody typed in Find (its reports, its workflows), the best first.
		 *  Shown under `label` to staff who may open the plugin. Read-only, and quick: it is asked while they type. */
		find?(ctx: StaffContext, e: { words: string }): FoundHere | null | Promise<FoundHere | null>;
		/** What can be done when a new booking is refused because gear isn't free ("Put them on the waitlist"). Shown as
		 *  buttons under what else would work. Read-only. */
		notFree?(ctx: HookContext, e: NotFree): BlockLink[] | Promise<BlockLink[]>;
		/** What can be done next about something scanned at Scan that wasn't a check-in: a case with nothing out ("Read this
		 *  case"), or a tag on nothing yet ("Put this tag on something"). Shown as buttons under the answer. Read-only. */
		scanLinks?(ctx: HookContext, e: ScannedEvent): BlockLink[] | Promise<BlockLink[]>;
		/** A line to say with a scan that went through, for whoever holds the gear ("Service due"). Amber under the answer, and
		 *  in the API's answer: it stops nothing. Asked at every scan, so answer with one quick query. Read-only. */
		scanNotes?(ctx: HookContext, e: ScanDone): string[] | Promise<string[]>;
		/** A tag's number is about to check gear out or in from a scan box. Answer to stop it, where the number says only that
		 *  the gear is near and not that somebody chose it; null to let it through. The first answer is used. Read-only. */
		beforeScan?(ctx: HookContext, e: TagScan): ScanStop | null | Promise<ScanStop | null>;
		/** Look for pictures of gear on the web, for a model's page (Picture search). Answer where you look (`from`, "Brave")
		 *  with what you found, or a `problem` in words; null while you aren't set up. Asked with no words when a page only
		 *  wants to know whether to offer the search: answer `from` and look for nothing. Say only where the pictures are: the
		 *  core fetches them, from public addresses only, and keeps the one somebody picks. The first answer is used. */
		pictureSearch?(ctx: HookContext, e: { words: string }): PictureAnswer | null | Promise<PictureAnswer | null>;
		/** What the group box on a person's form is here, when this plugin keeps those groups (the CRM's companies at a
		 *  rental house): its label, a hint and the names to offer. Null for "not mine". The first answer is used. Read-only. */
		groupField?(ctx: HookContext): GroupField | null | Promise<GroupField | null>;
		/** After staff set or changed the group of these people by hand ('' for none), once committed. */
		afterGroup?(ctx: HookContext, e: { borrowerIds: number[]; group: string }): void | Promise<void>;
		/** Notices on a borrower's page. Read-only. */
		borrowerNotices?(ctx: HookContext, e: BorrowerEvent): PluginNotice[] | Promise<PluginNotice[]>;
		/** What this person needs before they can book or pick up, done or not, in words they read themselves ("You"): their
		 *  account shows it as a list. Never a staff note, and nothing about anybody else. Read-only. */
		bookingSteps?(ctx: HookContext, e: BorrowerEvent): BookingStep[] | Promise<BookingStep[]>;
		/** Who another plugin's document is billed to (Pricing's invoices ask through `core.billTo`). Answer a party to
		 *  replace the borrower under "Bill to" and/or a link to change it; null for nothing. Read-only. */
		billTo?(ctx: HookContext, e: BillToEvent): BillToAnswer | null | Promise<BillToAnswer | null>;
		/** What gear is worth (replacement value, whole cents) for another plugin that needs it (Insurance compares a
		 *  certificate's coverage with it). Answer the items you know; the first plugin to answer an item wins. Read-only. */
		itemValues?(ctx: HookContext, e: { itemIds: number[] }): Record<number, number> | Promise<Record<number, number>>;
		/** The same for one piece of a model, by model id: what a counted model's pieces are worth (opencinecheck.com/docs/catalog/counted-stock). */
		modelValues?(ctx: HookContext, e: { modelIds: number[] }): Record<number, number> | Promise<Record<number, number>>;
		/** Sections this plugin adds at the end of another plugin's document (a damage policy on every invoice, a
		 *  production's number on a signed record). Read-only; `kind` and `ref` say which document. */
		pdfSections?(
			ctx: HookContext,
			e: {
				kind: string; ref: number | null; fill: Record<string, string>; fixedAt?: string | null
			}
		): Array<{ heading?: string; text: string }> | Promise<Array<{ heading?: string; text: string }>>;
		/** Inside the change's transaction, before a made booking's gear lines or return time change: refuse in words
		 *  (a closed project locks its jobs). A hold means nothing here. Not asked for check-out and check-in. */
		beforeBookingChange?(ctx: HookContext, e: BookingChangeEvent): HookResult | Promise<HookResult>;
		/** Billable lines this plugin adds to a booking's bill (services). Read-only; asked through core.extraCharges. */
		extraCharges?(ctx: HookContext, e: { bookingId: number }): ExtraCharge[] | Promise<ExtraCharge[]>;
		/** What this plugin knows comes in on these bookings (invoices, or what one would come to), before tax. Read-only;
		 *  asked through core.bookingResults. Answer with the strongest figure alone. */
		bookingIncome?(ctx: HookContext, e: { bookingIds: number[] }): BookingSum[] | Promise<BookingSum[]>;
		/** Costs this plugin knows of on these bookings (a subrental's cost), before tax. Read-only; asked through
		 *  core.bookingResults and core.bookingCosts. Answer with the strongest figure alone: the bill, and not also the order. */
		bookingCosts?(ctx: HookContext, e: { bookingIds: number[] }): BookingCost[] | Promise<BookingCost[]>;
		/** The bookings whose income or costs these records of yours are a part of, by the kind your `core.audit` names (`invoice`).
		 *  Read-only; asked through core.bookingsBehind when one of them changed. */
		bookingsBehind?(ctx: HookContext, e: { records: Array<{ kind: string; id: number }> }): number[] | Promise<number[]>;
	};
}

/** A choice that means something for a whole group of people (a class), shown where groups are. */
export interface GroupField { label: string; hint: string; names: string[] }
/** A booking being made, for `bookingPrice`: everything on its list, with how many are chosen (0 for none). */
export interface PriceAsk {
	borrowerId: number | null; pickupAt: Date; returnAt: Date;
	gear: Array<{ key: string; name: string; modelId?: number; kitModelId?: number; /** A gear set (`gearSets`), by its plugin's id. */ setId?: number; qty: number }>
}
/** Words ready to show: `rates` by the gear's key ("$45.00 a day"), `total` ("$312.00", null while nothing is chosen or priced),
 *  `text` beside it ("for 3 days, with tax ($24.00)", or why there is no total) and a note (which price list). */
export interface BookingPrice { rates: Record<string, string>; total: string | null; text: string; note: string }

// ---- The API (opencinecheck.com/docs/developers/api, src/lib/plugin-api.md "Adding to the API") ----

/** A parameter of an API address, for its check and its description. */
export interface ApiParam { name: string; type: 'integer' | 'string'; description: string; required?: boolean; format?: 'date-time' | 'date'; values?: readonly string[] }
/** One address of the API, said once: how it is reached, who may use it and what it takes and answers. */
export interface ApiRoute {
	/** Its name in the OpenAPI document (`listLoans`); a tool's name is made from it (`list_loans`). Never changed later. */
	op: string;
	method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
	/** After /api/v1, lower case, with at most one `{id}` (a whole number): `/loans/{id}/close`. */
	path: string;
	/** The scope a key needs, `any` for every key, or null for an address that needs no key at all. */
	scope: string | null;
	/** The permission a person signed in from an app needs. Left out: the scope's own, or any staff member. */
	permission?: string;
	summary: string;
	description?: string;
	query?: readonly ApiParam[];
	/** The name of the shape its body has. */
	body?: string;
	/** What `{id}` is, when "Its id" isn't enough. */
	idOf?: string;
	/** It changes something: it takes an `Idempotency-Key`. */
	writes?: boolean;
	/** It takes away or changes what is there (a tool for it asks the person first). */
	undoes?: boolean;
	/** false: not offered to assistants as a tool (it is for a program that keeps a copy, say). */
	tool?: false;
	/** What a visitor to a website may do without signing in to this app: a website key (`ccs_…`, safe in a page) can call
	 *  it. `only`: it is for a visitor and nobody else, so it is no tool, no workflow step and no operation. It must be as
	 *  safe as a public page: hold it to `call.network`, and never say who is on file. */
	visitor?: 'too' | 'only';
	/** Headers it reads, by their lower-case names, like a cart's token (never put one in an address: addresses are
	 *  written down in logs). They reach `call.headers`; no other header does. */
	headers?: readonly ApiParam[];
	/** false: it takes no `Idempotency-Key`, though it changes something. For an answer that holds a secret (it would be
	 *  kept for a day), where sending it twice is safe anyway. */
	once?: false;
	/** It hands something to another system, or waits for one (a mail server), which the database can't take back: asked
	 *  from inside, it isn't put in a transaction, and a workflow never does it a second time by itself. */
	outside?: true;
	/** Statuses it refuses with besides the usual ones (worked out from the rest of this), for the OpenAPI document. */
	refuses?: readonly number[];
	/** `list`: a page of them, `{ data, next_after }`. */
	ok: { status: number; schema: string; list?: boolean };
	/** Do it, with this plugin's own settings and tables. `ctx.staffId` is the person signed in from an app, or null for a
	 *  key. src/lib/api-kit.ts has the helpers for reading a request and refusing in the API's one shape. */
	run(ctx: HookContext & { origin: string }, call: ApiCall): ApiAnswer | Promise<ApiAnswer>;
}
/** What a key may do, ticked when it is made. `permission`: what a person signed in from an app needs for the same. */
export interface ApiScope {
	key: string; label: string; hint: string; permission?: string;
	/** The part of the left bar it is about, in words. The program fills it in. */
	area?: string
}
/** One request, already let in. `may` asks for a finer scope inside a route; `by` is who did it, for `core.audit`. */
export interface ApiCall {
	id: number | null; query: URLSearchParams; body: string; may(scope: string): boolean; by: Record<string, number | boolean>;
	can?(permission: string): boolean; headers?: Record<string, string>; network?: string;
	site?: { origin: string; origins: readonly string[] }
}
/** Something the program can be asked to do (`core.operations`). `input` and `output` are JSON Schemas with nothing left
 *  to look up. `area` is the part of the program it is about; `undoes` says it takes away or changes what was there. */
export interface Operation {
	op: string; summary: string; description: string; area: string; plugin?: string; writes: boolean; undoes: boolean; outside?: true;
	allowed(can: (permission: string) => boolean): boolean; input: Record<string, unknown>; output: Record<string, unknown>
}
/** A person signed in from an app: what they may do is asked again on every request. */
export interface ApiPerson { id: number; name: string; role: string; device: string; session: string; permissions: readonly string[]; can(permission: string): boolean }
/** What installed plugins add to the API. `off`: the addresses of plugins that aren't installed, so a refusal can say so. */
export interface ApiParts {
	routes: Array<Omit<ApiRoute, 'run'> & { plugin: string }>;
	scopes: ApiScope[];
	schemas: Record<string, Record<string, unknown>>;
	off: Array<{ method: string; path: string; plugin: string }>;
}
/** What the core hands the plugin that answers the API, beside a hook's context. */
export interface ApiHost {
	origin: string;
	/** Who a valid app token signs in (`ctx.staffId` is them too), or null. */
	person: ApiPerson | null;
	/** Run a route another plugin added, with that plugin's own settings. */
	runPart(op: string, call: ApiCall): Promise<ApiAnswer>;
	/** Exchange a code from "Connect a phone" for a token, once. Null when the code is wrong, used or too old. */
	connect(code: string, device: string): Promise<{ token: string; expires: Date; person: ApiPerson } | null>;
	/** Sign this app out. */
	signOut(): Promise<void>;
}

/** A request to /api/v1/<path>. `path` is what follows /api/v1/ (no leading slash); `body` at most 1 MB of text. */
export interface ApiRequest {
	method: string; path: string; query: URLSearchParams; headers: Record<string, string>; body: string; network: string
}
/** The answer: a status and a JSON body. Leave `json` undefined for an answer with no body. `headers` may only carry `allow`,
 *  `retry-after`, `www-authenticate`, `x-ratelimit-*`, `vary` and those that let another site's page read it (`access-control-*`). */
export interface ApiAnswer { status: number; json: unknown; headers?: Record<string, string> }
/** Answers one API address. */
export type ApiHandler = (ctx: HookContext & ApiHost, req: ApiRequest) => ApiAnswer | Promise<ApiAnswer>;

export { readSignature, sectionsOf, SIGNATURE_MAX_BYTES, type Section, type SignatureInput } from './signing.ts';
