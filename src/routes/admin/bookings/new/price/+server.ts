// The price of a booking while it is being made (New booking asks as numbers are typed): the same answer the page
// itself loads with. Null when no installed plugin prices bookings.
import { json } from '@sveltejs/kit';
import { requirePerm } from '$lib/server/roles';
import { bookingPrice, gearSets } from '$lib/server/plugins';
import { asked, bookingGear, qtyIn } from '$lib/server/booking-gear';
import { parseLocal } from '$lib/format';
import { NO_END } from '$lib/no-end';

/**
 * What the chosen gear would cost, asked for as a booking is filled in. The prices come from whichever plugin
 * prices bookings (Pricing). With none, `rates` is empty.
 * @throws error(403) without `bookings`.
 */
export const GET = async ({ url, locals }) => {
	requirePerm(locals, 'bookings');
	const pickupAt = parseLocal(url.searchParams.get('pickup') ?? ''), returnAt = url.searchParams.get('no_end') === 'yes' ? new Date(NO_END) : parseLocal(url.searchParams.get('return') ?? '');
	const ok = pickupAt && returnAt && returnAt > pickupAt;
	return json(
		ok ? await bookingPrice({ borrowerId: Number(url.searchParams.get('borrower')) || null, pickupAt, returnAt, gear: asked(await bookingGear(), qtyIn(url.searchParams), await gearSets()) }) : null,
		{ headers: { 'cache-control': 'no-store' } }
	);
};
