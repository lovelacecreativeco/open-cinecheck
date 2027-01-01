// The tables of Pricing. An applied one is never changed: a new one takes the next number.
import type { Plugin } from '../../lib/plugin-api.ts';
import { mig } from '../kit.ts';
import { NUMBERING_MIGRATION } from './numbering.ts';
import { voidReceiptsMigration, NOTES, PLANS, RECEIPTS } from './documents.ts';
import { ANSWERS_SQL } from './answers.ts';
import { contractsMigration } from './contracts.ts';
import { Q, QL } from './quotes.ts';
import { updatedMigration } from './api-invoices.ts';
import { cashMigration } from './cash.ts';
import { C } from './credits.ts';
import { LISTS_MIGRATION, LISTS_ON_PEOPLE } from './lists.ts';
import { R, I, L, P } from './invoices.ts';

export const migrations: Plugin['migrations'] = [
	mig(
		'001_pricing',
		`CREATE TABLE ${R} (target TEXT PRIMARY KEY, day_cents INTEGER, replacement_cents INTEGER);
		 CREATE TABLE ${I} (id INTEGER PRIMARY KEY, number TEXT UNIQUE, booking_id INTEGER REFERENCES bookings(id), borrower_id INTEGER NOT NULL REFERENCES borrowers(id),
		   status TEXT NOT NULL CHECK (status IN ('draft', 'open', 'paid', 'void')), currency TEXT NOT NULL, subtotal_cents INTEGER NOT NULL DEFAULT 0, tax_cents INTEGER NOT NULL DEFAULT 0,
		   total_cents INTEGER NOT NULL DEFAULT 0, paid_cents INTEGER NOT NULL DEFAULT 0, token TEXT NOT NULL UNIQUE, note TEXT NOT NULL DEFAULT '', due_on TEXT,
		   created_at TEXT NOT NULL, created_by INTEGER, issued_at TEXT, paid_at TEXT);
		 CREATE INDEX ${I}_booking ON ${I}(booking_id);
		 CREATE TABLE ${L} (id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL REFERENCES ${I}(id) ON DELETE CASCADE, kind TEXT NOT NULL, label TEXT NOT NULL, qty INTEGER NOT NULL,
		   unit_cents INTEGER NOT NULL, amount_cents INTEGER NOT NULL, item_id INTEGER, proposed INTEGER NOT NULL DEFAULT 0, auto INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0);
		 CREATE INDEX ${L}_invoice ON ${L}(invoice_id);
		 CREATE TABLE ${P} (id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL REFERENCES ${I}(id), provider TEXT NOT NULL, provider_ref TEXT NOT NULL, amount_cents INTEGER NOT NULL,
		   currency TEXT NOT NULL, at TEXT NOT NULL, staff_id INTEGER, UNIQUE (provider, provider_ref));`
	),
	// A price names its model by id and by when the model was made: a deleted model's id can come back.
	mig(
		'002_price_made',
		`ALTER TABLE ${R} ADD COLUMN made TEXT NOT NULL DEFAULT '';
		 UPDATE ${R} SET made = coalesce((SELECT created_at FROM models WHERE 'm' || id = ${R}.target), (SELECT created_at FROM kit_models WHERE 'k' || id = ${R}.target), '');
		 DELETE FROM ${R} WHERE made = '';`
	),
	// Prices live on the models and kit models now (the core's record fields: their pages, their lists' bulk edit,
	// their sheets). The rates table becomes a view of them, so every invoice reads them as before.
	mig(
		'003_prices_on_records',
		`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value)
		   SELECT 'pricing', 'day_rate', CASE WHEN substr(target, 1, 1) = 'm' THEN 'model' ELSE 'kit_model' END, CAST(substr(target, 2) AS INTEGER), made, CAST(day_cents AS TEXT) FROM ${R} WHERE day_cents IS NOT NULL;
		 INSERT INTO record_fields (plugin, field, entity, entity_id, made, value)
		   SELECT 'pricing', 'replacement_value', CASE WHEN substr(target, 1, 1) = 'm' THEN 'model' ELSE 'kit_model' END, CAST(substr(target, 2) AS INTEGER), made, CAST(replacement_cents AS TEXT) FROM ${R} WHERE replacement_cents IS NOT NULL;
		 DROP TABLE ${R};
		 CREATE VIEW ${R} AS
		   SELECT CASE WHEN entity = 'model' THEN 'm' ELSE 'k' END || CAST(entity_id AS TEXT) AS target, made,
		     max(CASE WHEN field = 'day_rate' THEN CAST(value AS INTEGER) END) AS day_cents,
		     max(CASE WHEN field = 'replacement_value' THEN CAST(value AS INTEGER) END) AS replacement_cents
		   FROM record_fields WHERE plugin = 'pricing' AND entity IN ('model', 'kit_model') GROUP BY entity, entity_id, made;`
	),
	// A second invoice for a booking: a late fee or damage after the first was issued or paid.
	mig('004_followup', `ALTER TABLE ${I} ADD COLUMN followup INTEGER NOT NULL DEFAULT 0;`),
	// The days an invoice charged rental for and what a day of the whole booking cost then: a second invoice bills
	// only days added since, at that rate (comparing money now with money then billed a price rise).
	mig('005_rental_days', `ALTER TABLE ${I} ADD COLUMN rental_days INTEGER;
		 ALTER TABLE ${I} ADD COLUMN day_total_cents INTEGER;`),
	// Quotes, deposits and credit notes (refunds). A quote keeps its tax rate in hundredths of a percent, and so does
	// an invoice made from one, so the two add up alike.
	mig(
		'006_quotes_deposits_credits',
		`ALTER TABLE ${I} ADD COLUMN tax_bp INTEGER;
		 ALTER TABLE ${I} ADD COLUMN deposit_kind TEXT NOT NULL DEFAULT 'none';
		 ALTER TABLE ${I} ADD COLUMN deposit_value INTEGER NOT NULL DEFAULT 0;
		 ALTER TABLE ${I} ADD COLUMN deposit_cents INTEGER NOT NULL DEFAULT 0;
		 ALTER TABLE ${I} ADD COLUMN credited_cents INTEGER NOT NULL DEFAULT 0;
		 ALTER TABLE ${I} ADD COLUMN quote_id INTEGER;
		 CREATE TABLE ${Q} (id INTEGER PRIMARY KEY, number TEXT UNIQUE, booking_id INTEGER REFERENCES bookings(id), borrower_id INTEGER NOT NULL REFERENCES borrowers(id),
		   status TEXT NOT NULL CHECK (status IN ('draft', 'sent', 'accepted', 'declined', 'expired')), currency TEXT NOT NULL, subtotal_cents INTEGER NOT NULL DEFAULT 0,
		   tax_cents INTEGER NOT NULL DEFAULT 0, total_cents INTEGER NOT NULL DEFAULT 0, tax_bp INTEGER NOT NULL DEFAULT 0, deposit_kind TEXT NOT NULL DEFAULT 'none',
		   deposit_value INTEGER NOT NULL DEFAULT 0, deposit_cents INTEGER NOT NULL DEFAULT 0, token TEXT NOT NULL UNIQUE, note TEXT NOT NULL DEFAULT '', valid_until TEXT NOT NULL,
		   pickup_at TEXT, return_at TEXT, created_at TEXT NOT NULL, created_by INTEGER, sent_at TEXT, decided_at TEXT, booking_problem TEXT, invoice_id INTEGER);
		 CREATE INDEX ${Q}_booking ON ${Q}(booking_id);
		 CREATE TABLE ${QL} (id INTEGER PRIMARY KEY, quote_id INTEGER NOT NULL REFERENCES ${Q}(id) ON DELETE CASCADE, kind TEXT NOT NULL, label TEXT NOT NULL, qty INTEGER NOT NULL,
		   days INTEGER NOT NULL DEFAULT 1, rate_cents INTEGER NOT NULL, unit_cents INTEGER NOT NULL, amount_cents INTEGER NOT NULL, model_id INTEGER, kit_model_id INTEGER, sort INTEGER NOT NULL DEFAULT 0);
		 CREATE INDEX ${QL}_quote ON ${QL}(quote_id);
		 CREATE TABLE ${C} (id INTEGER PRIMARY KEY, number TEXT NOT NULL UNIQUE, invoice_id INTEGER NOT NULL REFERENCES ${I}(id), amount_cents INTEGER NOT NULL, currency TEXT NOT NULL,
		   how TEXT NOT NULL, reason TEXT NOT NULL, token TEXT NOT NULL UNIQUE, at TEXT NOT NULL, staff_id INTEGER);
		 CREATE INDEX ${C}_invoice ON ${C}(invoice_id);`
	),
	// Documents for rental houses: numbering rules and one register of every number handed out, quote versions,
	// proformas, billing in parts, counter receipts, delivery notes and contracts (with append-only signatures).
	{ name: '007_rental_documents', sql: rentalDocs('sqlite'), postgres: rentalDocs('postgres') },
	// Payment methods administrators list, the counter's cash drawer, and the gear each rental line is for.
	{ name: '008_methods_cash', sql: cashMigration('sqlite'), postgres: cashMigration('postgres') },
	// The tax rate each invoice's totals were made at, printed as kept, and a rental line's days
	//. An invoice made from a quote already kept its rate; older ones print "Tax" until totalled again.
	mig('009_rate_days', `ALTER TABLE ${I} ADD COLUMN tax_rate_bp INTEGER;
		 ALTER TABLE ${L} ADD COLUMN days INTEGER;
		 ALTER TABLE ${PLANS} ADD COLUMN tax_bp INTEGER;
		 UPDATE ${I} SET tax_rate_bp = tax_bp WHERE tax_bp IS NOT NULL;`),
	// When each invoice last changed (its row, lines, payments, credit notes), for the API's `updated_since`.
	{ name: '010_updated_at', sql: updatedMigration('sqlite'), postgres: updatedMigration('postgres') },
	// What each invoice, quote and credit note printed when it was fixed (who it was to, Pricing's address, the
	// terms), so it never changes after. Older records have none: they print today's.
	mig('011_kept', `ALTER TABLE ${I} ADD COLUMN kept TEXT;
		 ALTER TABLE ${Q} ADD COLUMN kept TEXT;
		 ALTER TABLE ${C} ADD COLUMN kept TEXT;`),
	// Tax rates exact to three decimals (8.875% was kept as 888 basis points and taxed $1,000 as
	// $88.80): thousandths of a percent beside the older hundredths, which older rows carry over to.
	mig('012_tax_exact', `ALTER TABLE ${I} ADD COLUMN tax_mp INTEGER;
		 ALTER TABLE ${I} ADD COLUMN tax_rate_mp INTEGER;
		 ALTER TABLE ${Q} ADD COLUMN tax_mp INTEGER;
		 ALTER TABLE ${PLANS} ADD COLUMN tax_mp INTEGER;
		 UPDATE ${I} SET tax_mp = tax_bp * 10 WHERE tax_bp IS NOT NULL;
		 UPDATE ${I} SET tax_rate_mp = tax_rate_bp * 10 WHERE tax_rate_bp IS NOT NULL;
		 UPDATE ${Q} SET tax_mp = tax_bp * 10;
		 UPDATE ${PLANS} SET tax_mp = tax_bp * 10 WHERE tax_bp IS NOT NULL;`),
	// Price lists (lists.ts: a percent off day rates, given to a person or a company), and the damage waiver on any
	// invoice (waiver.ts): its percent and name kept on the invoice, its line worked out from the rental lines.
	mig('013_price_lists_waiver', `${LISTS_MIGRATION}
		 ALTER TABLE ${I} ADD COLUMN waiver_bp INTEGER;
		 ALTER TABLE ${I} ADD COLUMN waiver_label TEXT;
		 ALTER TABLE ${I} ADD COLUMN no_list INTEGER NOT NULL DEFAULT 0;`),
	// The value if lost is the core's Value now (core migration 030 moved each one there): the rates view reads it.
	mig(
		'014_value_in_core',
		// As core migration 030 does: values its own 003 moved onto the records after 030 ran go too.
		`UPDATE record_fields SET plugin = 'core', field = 'value' WHERE plugin = 'pricing' AND field = 'replacement_value';
		 DROP VIEW ${R};
		 CREATE VIEW ${R} AS
		   SELECT CASE WHEN entity = 'model' THEN 'm' ELSE 'k' END || CAST(entity_id AS TEXT) AS target, made,
		     max(CASE WHEN plugin = 'pricing' AND field = 'day_rate' THEN CAST(value AS INTEGER) END) AS day_cents,
		     max(CASE WHEN plugin = 'core' AND field = 'value' THEN CAST(value AS INTEGER) END) AS replacement_cents
		   FROM record_fields WHERE ((plugin = 'pricing' AND field = 'day_rate') OR (plugin = 'core' AND field = 'value')) AND entity IN ('model', 'kit_model')
		   GROUP BY entity, entity_id, made;`
	),
	// A line is its name, with its codes and what differs under it (line-parts.ts), and what is true of the whole paper
	// is said once above (`about`). Papers from before have none of these and print as they did.
	mig('015_line_parts', [
		...[L, QL].flatMap((x) => [`${x} ADD COLUMN name TEXT`, `${x} ADD COLUMN detail TEXT`, `${x} ADD COLUMN codes TEXT`, `${x} ADD COLUMN grp TEXT`, `${x} ADD COLUMN grp_sort INTEGER`]),
		`${QL} ADD COLUMN target TEXT`, `${L} ADD COLUMN from_lines TEXT`, `${I} ADD COLUMN about TEXT`, `${Q} ADD COLUMN about TEXT`
	].map((x) => `ALTER TABLE ${x};`).join('\n')),
	// What a quote's line has off its day rate, and that rate: the percent most lines share is said once above them.
	mig('016_quote_off', `ALTER TABLE ${QL} ADD COLUMN off_bp INTEGER;
ALTER TABLE ${QL} ADD COLUMN was_cents INTEGER;`),
	// The receipt as it was handed over, so a reprint agrees with the customer's copy.
	mig('017_receipt_kept', `ALTER TABLE ${RECEIPTS} ADD COLUMN kept TEXT;`),
	// A receipt whose payment was taken off is void, not gone.
	mig('018_receipts_void', voidReceiptsMigration),
	// Whether a quote's line typed by hand is charged by the day or once: asked, not guessed from its days.
	mig('019_by_day', `ALTER TABLE ${QL} ADD COLUMN by_day INTEGER;`),
	// Links opened, changes asked for, and contracts turned down.
	mig('020_answers', ANSWERS_SQL),
	// A person's price list is a field of the person's.
	mig('021_lists_on_people', LISTS_ON_PEOPLE)
];

function rentalDocs(d: 'sqlite' | 'postgres') {
	const id = d === 'postgres' ? 'id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY' : 'id INTEGER PRIMARY KEY';
	return `${NUMBERING_MIGRATION}
	 ALTER TABLE ${Q} ADD COLUMN group_id INTEGER;
	 ALTER TABLE ${Q} ADD COLUMN version TEXT;
	 ALTER TABLE ${Q} ADD COLUMN version_state TEXT;
	 CREATE INDEX ${Q}_group ON ${Q}(group_id);
	 ALTER TABLE ${I} ADD COLUMN proforma_number TEXT;
	 ALTER TABLE ${I} ADD COLUMN proforma_at TEXT;
	 ALTER TABLE ${I} ADD COLUMN part_plan_id INTEGER;
	 ALTER TABLE ${I} ADD COLUMN part_no INTEGER;
	 ALTER TABLE ${I} ADD COLUMN fixed_tax_cents INTEGER;
	 CREATE UNIQUE INDEX ${I}_proforma ON ${I}(proforma_number);
	 CREATE TABLE ${PLANS} (${id}, booking_id INTEGER NOT NULL UNIQUE REFERENCES bookings(id), currency TEXT NOT NULL, subtotal_cents INTEGER NOT NULL, tax_cents INTEGER NOT NULL,
	   start_at TEXT NOT NULL, end_at TEXT NOT NULL, source TEXT NOT NULL, created_at TEXT NOT NULL, created_by INTEGER);
	 CREATE INDEX ${I}_part ON ${I}(part_plan_id);
	 CREATE TABLE ${RECEIPTS} (${id}, number TEXT NOT NULL UNIQUE, payment_id INTEGER NOT NULL UNIQUE REFERENCES ${P}(id), at TEXT NOT NULL, staff_id INTEGER);
	 CREATE TABLE ${NOTES} (booking_id INTEGER PRIMARY KEY REFERENCES bookings(id), number TEXT NOT NULL UNIQUE, at TEXT NOT NULL);
	 ${contractsMigration(d)}`;
}
