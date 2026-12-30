// Pay invoices with PayPal (Orders v2), into the administrator's own PayPal business account (their app's client id
// and secret, stored encrypted). The borrower approves on PayPal's page and comes back to /in/paypal/return, where
// the order is captured from here with the secret: it counts only when PayPal answers COMPLETED, once per order.
// Talks only to PayPal (PAYPAL_API_URL overrides the sandbox or live address, for a test stand-in).
import type { IncomingAnswer, Plugin } from '../../lib/plugin-api.ts';
import { backPath, decimalCents, decimalText, pathOf } from '../pay-kit.ts';

const API = (live: unknown) => (process.env.PAYPAL_API_URL || (live === true ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com')).replace(/\/+$/, '');
const T = 15_000;

async function token(s: Record<string, unknown>): Promise<string | null> {
	const r = await fetch(`${API(s.live)}/v1/oauth2/token`, {
		method: 'POST',
		headers: { authorization: `Basic ${Buffer.from(`${String(s.client_id)}:${String(s.secret)}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' },
		body: 'grant_type=client_credentials',
		signal: AbortSignal.timeout(T)
	});
	const b = (await r.json().catch(() => ({}))) as { access_token?: string };
	return r.ok && b.access_token ? b.access_token : null;
}

interface Capture { id?: string; status?: string; custom_id?: string; amount?: { value?: string; currency_code?: string } }
interface Order { id?: string; status?: string; purchase_units?: Array<{ reference_id?: string; custom_id?: string; payments?: { captures?: Capture[] } }> }

export const paypal: Plugin = {
	id: 'paypal',
	name: 'PayPal payments',
	description: 'A Pay button on invoices (from the Pricing plugin) that takes PayPal payments into your own PayPal business account.',
	version: 1,
	category: 'Business',
	bestFor: ['rental'],
	icon: 'chart',
	adds: ['Pay with PayPal on each open invoice', 'Marked paid only when PayPal confirms the capture', 'Your own app keys, stored encrypted; sandbox until you switch to live'],
	async beforeUninstall(ctx) {
		// Pricing's table, read only if Pricing has made it.
		const n = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM p_pricing_invoices WHERE status = 'open'`).catch(() => undefined))?.n ?? 0);
		return n ? `${n} open ${n === 1 ? 'invoice loses its' : 'invoices lose their'} “Pay with PayPal” button until you install it again.` : null;
	},
	migrations: [],
	settings: [
		{ key: 'client_id', label: 'Client ID', type: 'text', required: true, default: '', hint: 'From developer.paypal.com: Apps & Credentials → your app.' },
		{ key: 'secret', label: 'Secret', type: 'secret', required: true, default: '' },
		{
			key: 'live', label: 'Live payments (off means PayPal’s sandbox, for trying it)', type: 'boolean', default: false,
			hint: 'A PayPal payment is taken when the borrower comes back from PayPal to this app. If they approve it and close the page instead, nothing is taken and the invoice stays open: they can pay again from its link.'
		}
	],
	payments: {
		label: 'PayPal',
		ready: (s) => (String(s.client_id ?? '').trim() && String(s.secret ?? '') ? null : 'Add your PayPal client ID and secret under Settings → Plugins → PayPal payments.'),
		async start({ settings, fetch, core }, p) {
			const origin = core.origin();
			if (!origin) return { ok: false, error: 'PayPal needs this app’s address, to send people back to it. Ask whoever runs the server to set the address people use (its ORIGIN setting).' };
			const tok = await token(settings);
			if (!tok) return { ok: false, error: 'PayPal refused the client ID and secret. Check them, and whether live payments is set right.' };
			const r = await fetch(`${API(settings.live)}/v2/checkout/orders`, {
				method: 'POST',
				headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' },
				body: JSON.stringify({
					intent: 'CAPTURE',
					purchase_units: [{
						reference_id: pathOf(p.returnUrl).slice(0, 256), custom_id: `${p.invoiceId}:${p.reference}`,
						description: p.description.slice(0, 127), amount: { currency_code: p.currency, value: decimalText(p.amountCents, p.currency) }
					}],
					application_context: { return_url: `${origin}/in/paypal/return`, cancel_url: p.cancelUrl, user_action: 'PAY_NOW', shipping_preference: 'NO_SHIPPING' }
				})
			});
			const b = (await r.json().catch(() => ({}))) as { links?: Array<{ rel?: string; href?: string }> };
			const go = b.links?.find((l) => l.rel === 'approve' || l.rel === 'payer-action')?.href ?? '';
			if (!r.ok || !/^https:\/\//.test(go)) return { ok: false, error: 'PayPal couldn’t start the payment. Try again, or pay at the counter.' };
			return { ok: true, url: go };
		}
	},
	hooks: {},
	incoming: {
		/** PayPal sends people back with ?token=<order id>. The order is captured from here; nothing in the address counts. */
		async return(ctx): Promise<IncomingAnswer> {
			const id = ctx.url.searchParams.get('token') ?? '';
			if (!/^[A-Z0-9]{6,40}$/.test(id) || !ctx.settings.client_id || !ctx.settings.secret) return { status: 303, location: '/' };
			let o: Order;
			try {
				const tok = await token(ctx.settings);
				if (!tok) return { status: 303, location: '/' };
				const base = `${API(ctx.settings.live)}/v2/checkout/orders/${id}`;
				const auth = { authorization: `Bearer ${tok}`, 'content-type': 'application/json' };
				// They agreed to pay a while ago: what it was for may be gone since. Then no money is taken.
				const seen = await fetch(base, { headers: auth, signal: AbortSignal.timeout(T) });
				const before = seen.ok ? ((await seen.json()) as Order) : null;
				if (before?.status === 'APPROVED') {
					const unit = before.purchase_units?.[0], invoiceId = Number(String(unit?.custom_id ?? '').split(':')[0]);
					if (Number.isInteger(invoiceId)
						&& invoiceId > 0
						&& (await ctx.core.mayPay?.(invoiceId))?.ok === false) return { status: 303, location: backPath(unit?.reference_id).replace(/\?paid=1$/, '') };
				}
				let r = await fetch(`${base}/capture`, { method: 'POST', headers: auth, body: '{}', signal: AbortSignal.timeout(T) });
				// Already captured (they came back twice): read the order as it stands.
				if (r.status === 422) r = await fetch(base, { headers: auth, signal: AbortSignal.timeout(T) });
				if (!r.ok) return { status: 303, location: '/' };
				o = (await r.json()) as Order;
			} catch {
				// PayPal unreachable: never an error page they'd answer by paying again. Coming back to this address again
				// captures it then.
				return { status: 503, type: 'text/plain; charset=utf-8', body: 'We couldn’t reach PayPal to finish your payment just now. Don’t pay again: reload this page in a minute to finish it.' };
			}
			const unit = o.purchase_units?.[0];
			const cap = unit?.payments?.captures?.find((c) => c.status === 'COMPLETED');
			const [idPart, reference = ''] = String(cap?.custom_id ?? unit?.custom_id ?? '').split(':');
			const invoiceId = Number(idPart);
			const currency = String(cap?.amount?.currency_code ?? '').toUpperCase();
			const cents = decimalCents(String(cap?.amount?.value ?? ''), currency);
			if (o.status === 'COMPLETED' && cap && o.id && Number.isInteger(invoiceId) && cents > 0 && /^[A-Z]{3}$/.test(currency))
				// Nothing installed to record it (Pricing uninstalled): coming back here later records it.
				if (!(await ctx.core.paymentReceived({ invoiceId, amountCents: cents, currency, provider: 'paypal', providerRef: o.id, reference })))
					return {
						status: 503, type: 'text/plain; charset=utf-8',
						body: 'Your payment went to PayPal. Invoices are switched off here just now, so it isn’t on your invoice yet. Don’t pay again: open this page again later to add it.'
					};
			return { status: 303, location: backPath(unit?.reference_id) };
		}
	}
};
