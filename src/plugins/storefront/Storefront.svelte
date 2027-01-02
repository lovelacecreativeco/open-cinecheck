<script lang="ts">
	// The Storefront's public pages: home and catalog, a product, about, locations, cart, checkout and the order's
	// confirmation. Plain forms that work without JavaScript; every answer to a post lands focused (an error summary
	// linked to each field, or a notice), every control has a real label, targets are 44 px (public pages are
	// "comfortable"), nothing relies on color, and the page fits 320 px.
	import './views/shop.css';
	import type { ShopAnswer, ShopData } from './pages.ts';
	import { mailOf } from '$lib/home';
	import Notice from '$lib/components/ui/Notice.svelte';
	import List from './views/List.svelte';
	import Product from './views/Product.svelte';
	import About from './views/About.svelte';
	import Locations from './views/Locations.svelte';
	import Cart from './views/Cart.svelte';
	import Checkout from './views/Checkout.svelte';
	import Confirm from './views/Confirm.svelte';
	import Order from './views/Order.svelte';
	let { data, form, drawer = false }: { data: Record<string, unknown>; form: Record<string, unknown> | null; drawer?: boolean } = $props();
	// The page loads what its `view` draws (pages.ts), and each part below draws one view.
	const d = $derived(data as unknown as ShopData);
	const f = $derived((form ?? null) as ShopAnswer);
	// An add that was refused is said at its own box; when that box isn't on the page any more (nothing left), on top.
	const refused = $derived(f && !f.ok && f._form?.startsWith('add-') ? f._form.slice(4) : '');
	const atBox = (key: string, free: number | null, dayText: string | null) => refused === key && !!free && (!!dayText || !(d.view === 'list' ? d.priced : d.view === 'product' && d.product.priced));
	const orphan = $derived(!!refused && !(d.view === 'list' ? d.items.some((x) => atBox(x.key, x.free, x.dayText)) : d.view === 'product' && atBox(d.product.key, d.free, d.product.dayText)));
</script>

<div class="shop" class:in-drawer={drawer}>
	{#if orphan && f?.message}<Notice tone="error" focus>{f.message}</Notice>{/if}
	{#if d.view === 'list'}<List {d} form={f} />
	{:else if d.view === 'product'}<Product {d} form={f} />
	{:else if d.view === 'about'}<About {d} />
	{:else if d.view === 'locations'}<Locations {d} />
	{:else if d.view === 'cart'}<Cart {d} form={f} {drawer} />
	{:else if d.view === 'checkout'}<Checkout {d} form={f} />
	{:else if d.view === 'confirm'}<Confirm {d} form={f} />
	{:else if d.view === 'order'}<Order {d} />
	{/if}
	{#if d.shop.contact && !drawer}{@const mail = mailOf(d.shop.contact)}<p class="contact">Questions? {#if mail}<a href={mail}>{d.shop.contact}</a>{:else}{d.shop.contact}{/if}</p>{/if}
</div>
