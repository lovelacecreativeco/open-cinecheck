import { requirePerm } from '$lib/server/roles';
// A made-up paper with the letterhead: an invoice where a plugin makes papers with prices, with every installed plugin's
// sections for invoices; anywhere else a checkout list.
import { error } from '@sveltejs/kit';
import type { DocumentSpec } from '$lib/plugin-api';
import { coreFor } from '$lib/server/plugin-core';
import { enabledPlugins } from '$lib/server/plugins';
import { readSettings } from '$lib/server/settings';
import { lower, type Terms } from '$lib/terms';

const stamp = { text: 'Sample', tone: 'info' as const };
const invoice = (terms: Terms): DocumentSpec => ({
	kind: 'invoice',
	title: 'Invoice',
	number: 'SAMPLE-0001',
	stamp,
	parties: [{ label: 'Bill to', lines: [`Sample ${lower(terms.borrower)}`, 'sample@example.org'] }, { label: 'For', lines: [`${terms.booking} #0`] }],
	facts: [{ label: 'Issued', value: 'Today' }, { label: 'Due', value: 'In 14 days' }, { label: 'Amount due', value: '$230.00' }],
	table: {
		columns: [
			{ label: 'Item', width: 4.8 }, { label: 'Qty', align: 'right', width: 0.6 }, { label: 'Days', align: 'right', width: 0.7 },
			{ label: 'Per day', align: 'right', width: 1.4 }, { label: 'Total', align: 'right', width: 1.6 }
		],
		rows: [
			{ group: 'Camera', value: '$150.00' }, { cells: ['Camera kit', '1', '2', '$75.00', '$150.00'], sub: ['KIT-0001'] },
			{ group: 'Grip', value: '$80.00' }, { cells: ['Tripod', '2', '2', '$20.00', '$80.00'], sub: ['TRI-0001, TRI-0002'] }
		],
		totals: [{ label: 'Subtotal', value: '$230.00' }, { label: 'Total', value: '$230.00', strong: true }]
	},
	sections: [{ heading: 'How to pay', text: 'This is a sample. Real invoices say how to pay here.' }]
});
const list = (terms: Terms): DocumentSpec => ({
	kind: 'checkout-list',
	title: 'Checkout list',
	number: `${terms.booking} #0`,
	stamp,
	parties: [{ label: 'Checked out to', lines: [`Sample ${lower(terms.borrower)}`] }],
	facts: [{ label: 'Pickup', value: 'Today' }, { label: 'Due back', value: 'Tomorrow' }],
	table: {
		columns: [{ label: '', width: 0.35, check: true }, { label: 'Qty', align: 'right', width: 0.5 }, { label: 'Item', width: 4 }, { label: 'Code', width: 1.5 }],
		rows: [
			{ group: 'Camera', value: '1 piece' }, { cells: ['', '1', 'Camera body', 'CAM-0001'] }, { group: 'Grip', value: '2 pieces' },
			{ cells: ['', '2', 'Tripod', '2 labels'], sub: ['TRI-0001, TRI-0002'] }
		],
		totals: [{ label: 'Pieces', value: '3', strong: true }]
	},
	sections: [{ text: 'This is a sample. A real list says what went out, and what is still to go.' }]
});

/**
 * A made-up paper with the program’s own name, logo and lines at the top: an invoice where a plugin makes papers with
 * prices, else a checkout list.
 * @throws error(403) without `settings`; error(401) when nobody is signed in; error(500) when it couldn’t be made.
 */
export const GET = async ({ locals }) => {
	requirePerm(locals, 'settings');
	if (!locals.staff) error(401, 'Sign in first.');
	const { terms } = await readSettings(), priced = (await enabledPlugins()).some((e) => e.plugin.pricedPapers);
	const r = await coreFor(locals.staff.id).document(priced ? invoice(terms) : list(terms));
	if (!r.ok) error(500, r.message);
	return new Response(r.pdf as BodyInit, {
		headers: {
			'content-type': 'application/pdf', 'content-disposition': `inline; filename="sample-${priced ? 'invoice' : 'list'}.pdf"`,
			'cache-control': 'no-store', 'x-content-type-options': 'nosniff'
		}
	});
};
