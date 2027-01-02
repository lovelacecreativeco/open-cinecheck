<script lang="ts">
	// How many, and into the cart, which then slides in over the page. A refusal is said here, beside the box it is about.
	// Without JavaScript it comes back to the list, or goes on to the cart's page.
	import Notice from '$lib/components/ui/Notice.svelte';
	import { actHere } from '$lib/more';
	import { page } from '$app/state';
	import { refreshAll } from '$app/navigation';
	import type { SubmitFunction } from '$app/forms';
	import { enhance } from '$lib/enhance';
	import { openSide } from '$lib/side-page';
	import { formAnswer } from '$lib/form-answer';
	import FormName from '$lib/components/FormName.svelte';
	import type { ShopAnswer, ShopData } from '../pages.ts';
	let { d, item, max, form }: { d: Extract<ShopData, { view: 'list' | 'product' }>; item: { key: string; name: string }; /** How many are free, when customers are told. */ max: number | undefined; form: ShopAnswer } = $props();
	const { errs, val } = formAnswer(() => form);
	const fid = $derived(`add-${item.key}`), e = $derived(errs(fid));
	let sending = $state(false);
	const add: SubmitFunction = ({ formData, cancel }) => {
		if (sending) return cancel();
		formData.delete('stay');
		sending = true;
		return async ({ result, update }) => {
			try {
				if (result.type !== 'redirect') return await update({ reset: false });
				await refreshAll();
				await openSide({ href: result.location, title: 'Cart' });
			} finally { sending = false; }
		};
	};
</script>

<form method="POST" action={actHere(page.url, { from: d.dates.from, to: d.dates.to })} class="add" novalidate use:enhance={add}>
	<FormName action="add" of={fid} />
	<input type="hidden" name="target" value={item.key} />
	{#if d.view === 'list'}<input type="hidden" name="stay" value="1" />{/if}
	<input type="hidden" name="from" value={d.dates.from} />
	<input type="hidden" name="to" value={d.dates.to} />
	{#if form?._form === fid && form.message}<Notice tone="error" focus>{form.message}</Notice>{/if}
	<div class="field qty">
		<label for="qty-{item.key}">How many{' '}<span class="visually-hidden">of {item.name}</span></label>
		<input id="qty-{item.key}" name="qty" type="number" inputmode="numeric" min="1" max={max} value={val(fid, 'qty', '1')} required aria-invalid={e?.qty ? 'true' : undefined} aria-describedby={e?.qty ? `qty-${item.key}-error` : undefined} />
		{#if e?.qty}<p class="error-text" id="qty-{item.key}-error">{e.qty}</p>{/if}
	</div>
	<button class="btn primary" aria-busy={sending || undefined} aria-label="Add to cart: {item.name}">Add to cart</button>
</form>
