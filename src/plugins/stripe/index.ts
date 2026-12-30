// Pay invoices with Stripe Checkout, into the administrator's own Stripe account (their secret key, stored
// encrypted). The borrower goes to Stripe's page; the payment counts only once Stripe itself says it is paid: when
// they come back (the session is fetched from Stripe's API with the secret key) or when Stripe posts
// checkout.session.completed to /in/stripe/events, signed with the webhook secret. Both record it once (the session
// id is the reference). Talks only to Stripe (STRIPE_API_URL overrides it for a test stand-in).
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingAnswer, Plugin, PublicContext } from '../../lib/plugin-api.ts';
import { backPath, fromMinor, pathOf, toMinor } from '../pay-kit.ts';

const API = () => (process.env.STRIPE_API_URL || 'https://api.stripe.com').replace(/\/+$/, '');
const TOLERANCE_S = 300;

/** Stripe's signature header (t=…,v1=…): HMAC-SHA256 of "<t>.<body>" with the webhook secret, within 5 minutes. */
export function stripeSigned(header: string, body: string, secret: string, now = Date.now()): boolean {
	const parts = header.split(',').map((p) => p.trim());
	const t = Number(parts.find((p) => p.startsWith('t='))?.slice(2));
	const sigs = parts.filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
	if (!secret || !Number.isFinite(t) || Math.abs(now / 1000 - t) > TOLERANCE_S || !sigs.length) return false;
	const want = Buffer.from(createHmac('sha256', secret).update(`${t}.${body}`).digest('hex'));
	return sigs.some((s) => s.length === want.length && timingSafeEqual(Buffer.from(s), want));
}

const form = (o: Record<string, string>) => Object.entries(o).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');

interface Session { id?: string; payment_status?: string; amount_total?: number; currency?: string; metadata?: Record<string, string> }

/** Record a session Stripe says is paid; false when nothing installed could record it (Pricing is off). */
async function credit(ctx: PublicContext, s: Session): Promise<boolean> {
	const invoiceId = Number(s.metadata?.invoice_id);
	const reference = String(s.metadata?.invoice_ref ?? '');
	const currency = String(s.currency ?? '').toUpperCase();
	if (s.payment_status !== 'paid' || !s.id || !Number.isInteger(invoiceId) || !(Number(s.amount_total) > 0) || !/^[A-Z]{3}$/.test(currency)) return true;
	return await ctx.core.paymentReceived({ invoiceId, amountCents: fromMinor(Number(s.amount_total), currency), currency, provider: 'stripe', providerRef: s.id, reference });
}

const NOT_RECORDED = 'Your payment went to Stripe. Invoices are switched off here just now, so it isn’t on your invoice yet. Don’t pay again: it is added once they are back on.';

const keyOk = (s: Record<string, unknown>) => /^(sk|rk)_(live|test)_[A-Za-z0-9]{8,}$/.test(String(s.secret_key ?? ''));

export const stripe: Plugin = {
	id: 'stripe',
	name: 'Stripe payments',
	description: 'A Pay button on invoices (from the Pricing plugin) that takes card payments into your own Stripe account.',
	version: 1,
	category: 'Business',
	bestFor: ['rental'],
	icon: 'chart',
	adds: ['Pay with card (Stripe) on each open invoice', 'Marked paid only when Stripe confirms it', 'Your own secret key, stored encrypted'],
	async beforeUninstall(ctx) {
		// Pricing's table, read only if Pricing has made it.
		const n = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM p_pricing_invoices WHERE status = 'open'`).catch(() => undefined))?.n ?? 0);
		return n ? `${n} open ${n === 1 ? 'invoice loses its' : 'invoices lose their'} “Pay with Stripe” button until you install it again.` : null;
	},
	migrations: [],
	settings: [
		{
			key: 'secret_key', label: 'Secret key', type: 'secret', required: true, default: '',
			hint: 'From Stripe: Developers → API keys. A test key (sk_test_…) lets you try it with Stripe’s test cards.'
		},
		{
			key: 'webhook_secret', label: 'Webhook signing secret (optional)', type: 'secret', default: '',
			hint: 'In Stripe, add an endpoint for <this app’s address>/in/stripe/events with the event checkout.session.completed and paste its whsec_… here, so a payment counts even if they close the page before coming back.'
		}
	],
	payments: {
		label: 'card (Stripe)',
		ready: (s) => (keyOk(s) ? null : 'Add your Stripe secret key under Settings → Plugins → Stripe payments.'),
		async start({ settings, fetch, core }, p) {
			const origin = core.origin();
			if (!origin) return { ok: false, error: 'Stripe needs this app’s address, to send people back to it. Ask whoever runs the server to set the address people use (its ORIGIN setting).' };
			const r = await fetch(`${API()}/v1/checkout/sessions`, {
				method: 'POST',
				headers: { authorization: `Bearer ${String(settings.secret_key)}`, 'content-type': 'application/x-www-form-urlencoded' },
				body: form({
					mode: 'payment',
					'line_items[0][quantity]': '1',
					'line_items[0][price_data][currency]': p.currency.toLowerCase(),
					'line_items[0][price_data][unit_amount]': String(toMinor(p.amountCents, p.currency)),
					'line_items[0][price_data][product_data][name]': p.description.slice(0, 200),
					success_url: `${origin}/in/stripe/return?session_id={CHECKOUT_SESSION_ID}`,
					cancel_url: p.cancelUrl,
					client_reference_id: String(p.invoiceId),
					'metadata[invoice_id]': String(p.invoiceId),
					'metadata[invoice_ref]': p.reference,
					'metadata[back]': pathOf(p.returnUrl),
					// What is paid for is kept only so long: the page closes then (30 minutes from now at the soonest, Stripe's own rule).
					...(p.until
						? { expires_at: String(Math.min(Math.max(Math.ceil(p.until.getTime() / 1000), Math.ceil(Date.now() / 1000) + 30 * 60 + 5), Math.floor(Date.now() / 1000) + 24 * 3600 - 60)) }
						: {}),
					...(p.email ? { customer_email: p.email } : {})
				})
			});
			const body = (await r.json().catch(() => ({}))) as { url?: string };
			if (r.status === 401) return { ok: false, error: 'Stripe refused the secret key. Check it under Settings → Plugins.' };
			if (!r.ok || !/^https:\/\//.test(String(body.url ?? ''))) return { ok: false, error: 'Stripe couldn’t start the payment. Try again, or pay at the counter.' };
			return { ok: true, url: String(body.url) };
		}
	},
	hooks: {},
	incoming: {
		/** Stripe sends people back here. Nothing in the address is believed: the session is asked of Stripe. */
		async return(ctx): Promise<IncomingAnswer> {
			const id = ctx.url.searchParams.get('session_id') ?? '';
			if (!/^cs_[A-Za-z0-9_]{6,200}$/.test(id) || !keyOk(ctx.settings)) return { status: 303, location: '/' };
			// Stripe unreachable or slow: the payment may well be done, so never an error page (they'd pay again). Back to
			// the home page; the signed event or the next visit records it.
			let s: Session;
			try {
				const r = await fetch(`${API()}/v1/checkout/sessions/${encodeURIComponent(id)}`, {
					headers: { authorization: `Bearer ${String(ctx.settings.secret_key)}` }, signal: AbortSignal.timeout(15_000)
				});
				if (!r.ok) return { status: 303, location: '/' };
				s = (await r.json()) as Session;
			} catch {
				return {
					status: 503, type: 'text/plain; charset=utf-8',
					body: 'Your payment went to Stripe, and we couldn’t ask Stripe about it just now. Don’t pay again: the invoice is marked paid once Stripe confirms it. Open your invoice link again in a few minutes to see it.'
				};
			}
			if (!(await credit(ctx, s))) return { status: 503, type: 'text/plain; charset=utf-8', body: NOT_RECORDED };
			return { status: 303, location: backPath(s.metadata?.back) };
		},
		/** Stripe's own post, signed with the webhook secret. */
		async events(ctx): Promise<IncomingAnswer> {
			if (ctx.method !== 'POST') return { status: 405 };
			if (!stripeSigned(ctx.headers['stripe-signature'] ?? '', ctx.body, String(ctx.settings.webhook_secret ?? ''))) return { status: 400, body: 'Bad signature.' };
			let ev: { type?: string; data?: { object?: Session } };
			try {
				ev = JSON.parse(ctx.body);
			} catch {
				return { status: 400 };
			}
			if (ev.type === 'checkout.session.completed' || ev.type === 'checkout.session.async_payment_succeeded') {
				// Nothing installed to record it (Pricing uninstalled): Stripe is told to send it again later.
				if (!(await credit(ctx, ev.data?.object ?? {}))) return { status: 503, body: 'Not recorded yet.' };
			}
			return { status: 200, body: 'ok' };
		}
	}
};
