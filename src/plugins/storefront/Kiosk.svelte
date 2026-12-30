<script lang="ts">
	import type { RentData } from './kiosk.ts';
	import type { FormAnswer } from '$lib/form-answer';
	import StartOver from './kiosk-views/StartOver.svelte';
	import { at } from '$lib/addresses';
	// The Storefront's rental counter on a kiosk (kiosk.ts): dates, gear, invoice, details, done. Big targets, plain
	// forms that work without JavaScript, one step at a time, a Start over on every step, and back to the start by
	// itself after a few quiet minutes (the list is cleared on the server too). Every answer to a post lands focused.
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import Notice from '$lib/components/ui/Notice.svelte';
	import KioskTop from '$lib/components/KioskTop.svelte';
	import Dates from './kiosk-views/Dates.svelte';
	import Gear from './kiosk-views/Gear.svelte';
	import Invoice from './kiosk-views/Invoice.svelte';
	import Done from './kiosk-views/Done.svelte';
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	/** What the core adds to a kiosk page: whether a start screen led here, and where that is. */
	const here = $derived(page.data as { kioskAway?: boolean; kioskHome?: string | null });
	const d = $derived(data as unknown as RentData);
	const f = $derived((form ?? null) as FormAnswer | null);
	// Posts keep the page's own address (the kiosk, the cart), as the core's blocks do.
	const act = $derived.by(() => {
		const q = new URLSearchParams(page.url.search);
		for (const k of [...q.keys()]) if (k.startsWith('/') || k === 'added') q.delete(k);
		const s = q.toString();
		return s ? `?${s}&/act` : '?/act';
	});
	const cart = $derived('cart' in d ? d.cart : null);
	const stepAt = (k: string) => `${at(d.base)}?cart=${cart}&step=${k}`;
	// Where Done and the quiet timer go: the kiosk's start screen when one led here, else a fresh rental.
	const home = $derived((here.kioskAway && here.kioskHome) || d.base);
	$effect(() => {
		// Back to a page kept whole in the browser's memory (a done screen after Done): ask the server again, which
		// answers with the start, never the last customer's booking.
		const back = (e: PageTransitionEvent) => {
			if (e.persisted) location.reload();
		};
		window.addEventListener('pageshow', back);
		return () => window.removeEventListener('pageshow', back);
	});
	$effect(() => {
		// Under a start screen the core's own timer takes the screen back; on its own this page clears itself.
		if (here.kioskAway || (d.view === 'dates' && !d.cart)) return;
		const IDLE = 3 * 60_000;
		let t = setTimeout(go, IDLE);
		function go() {
			void goto(d.base, { replaceState: true });
		}
		const poke = () => {
			clearTimeout(t);
			t = setTimeout(go, IDLE);
		};
		const evs = ['pointerdown', 'keydown', 'input', 'scroll', 'touchstart'] as const;
		for (const e of evs) window.addEventListener(e, poke, { passive: true });
		return () => {
			clearTimeout(t);
			for (const e of evs) window.removeEventListener(e, poke);
		};
	});
</script>

<div class="kiosk rent-kiosk">
	<!-- The kiosk's one top row: the shop's name on the left, Start over on the right (it ends this customer's list and
	     screen), the same row every kiosk page draws. -->
	<KioskTop name={d.shop.name}>
		{#snippet action()}{#if here.kioskAway || !!cart}<StartOver {act} {home} />{/if}{/snippet}
	</KioskTop>

	{#if d.view === 'closed'}
		<h1>Renting here isn’t open yet</h1>
		<Notice tone="info">Prices aren’t set up, so gear can’t be booked on this screen yet. Ask at the counter{#if d.shop.contact}{' '}or reach us at {d.shop.contact}{/if}.</Notice>
	{:else if d.view === 'dates'}
		<Dates {d} {f} {act} />
	{:else if d.view === 'gear'}
		<Gear {d} {f} {act} {stepAt} />
	{:else if d.view === 'invoice' || d.view === 'details'}
		<Invoice {d} {f} {act} {stepAt} />
	{:else if d.view === 'held'}
		<h1>Check your email</h1>
		<Notice tone="info" focus>This email address is already on our customer list, so nothing is booked yet. We sent a link to that address: open it and press “Confirm my booking”. Or ask at the counter and we’ll book it with you.</Notice>
		<StartOver {act} {home} done />
	{:else if d.view === 'done'}
		<Done {d} {act} {home} />
	{/if}
</div>

<style>
	.kiosk { max-width: 64rem; }
	/* Locked, the page is wider than the signed-out column: two or three gear cards a row on a tablet. */
	:global(.shell.out main:has(.rent-kiosk)) { max-width: 66rem; }
	@media (prefers-reduced-motion: reduce) {
		.kiosk :global(*) { transition: none !important; animation: none !important; }
	}
</style>
