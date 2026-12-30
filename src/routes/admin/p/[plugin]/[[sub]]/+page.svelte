<script lang="ts">
	import { PLUGIN_PAGES } from '$plugins/components';
	import Blocks from '$lib/components/Blocks.svelte';
	import type { BlocksPage } from '$lib/plugin-api';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { at, sameApp } from '$lib/addresses';
	import AlsoLinks from '$lib/components/AlsoLinks.svelte';
	import KioskTop from '$lib/components/KioskTop.svelte';
	let { data, form } = $props();
	const Page = $derived(data.blocks ? null : PLUGIN_PAGES[data.plugin]?.[data.sub]);
	const pageData = $derived(data.pageData as Record<string, unknown>);
	// The page's own way back ("Back to checkout #3") replaces the link to the plugin's main page: one way back.
	const ownBack = $derived(((pageData.blocks as Array<{ type: string; items?: Array<{ label: string }> }> | undefined)
		?? []).some((b) => b.type === 'links' && b.items?.some((l) => /^Back to /.test(l.label))));
	// A locked kiosk: no link off the page, and a welcome clears itself after a few seconds for the next person.
	let cleared = $state(false);
	$effect(() => {
		cleared = false;
		if (!data.kiosk || !form) return;
		const t = setTimeout(() => {
			cleared = true;
			// The name typed to find someone goes too, so the next person sees no names.
			if (page.url.searchParams.has('find')) {
				const u = new URL(page.url);
				u.searchParams.delete('find');
				void goto(u.pathname + u.search, { replaceState: true, noScroll: true, keepFocus: false });
			}
		}, 8000);
		return () => clearTimeout(t);
	});
	// A page a kiosk's start screen led to: a way back to it, and back by itself after a few quiet minutes (the next
	// person starts clean). Without JavaScript the head's refresh does the same after a while.
	const IDLE_MS = 3 * 60_000;
	$effect(() => {
		if (!data.kioskAway || !data.kioskHome) return;
		const home = data.kioskHome as string;
		let t = setTimeout(go, IDLE_MS);
		function go() {
			void goto(home, { replaceState: true });
		}
		const poke = () => {
			clearTimeout(t);
			t = setTimeout(go, IDLE_MS);
		};
		const evs = ['pointerdown', 'keydown', 'input', 'scroll', 'touchstart'] as const;
		for (const e of evs) window.addEventListener(e, poke, { passive: true });
		return () => {
			clearTimeout(t);
			for (const e of evs) window.removeEventListener(e, poke);
		};
	});
	const up = $derived(pageData.up as { label: string; href: string } | undefined);
	const context = $derived(
		data.kiosk
			? {}
			: up && sameApp(up.href)
				? { back: { href: at(up.href), label: up.label } }
				: data.sub && !ownBack ? { back: { href: `/admin/p/${data.plugin}`, label: data.pluginName } } : data.group ? { group: data.group } : { back: { href: '/admin/settings', label: 'Settings' } }
	);
</script>

<svelte:head><title>{(pageData.title as string | undefined) ? `${pageData.title} • ` : ''}{data.program.name}</title>{#if data.kioskAway && data.kioskHome}<noscript><meta http-equiv="refresh" content="600;url={data.kioskHome}" /></noscript>{/if}</svelte:head>
{#snippet lock(handOver: boolean)}
	<form method="POST" action="/admin/kiosk?/lock" class="kiosk-lock" class:first={handOver}>
		<input type="hidden" name="page" value={page.url.pathname + page.url.search} />
		<button class="btn quiet">{handOver ? 'Lock this screen, then hand it over' : 'Lock this screen as a kiosk'}</button>
		<span class="muted">{handOver ? 'They can only read and sign here: no menu, and no way back to the rest of the app until you type your password.' : 'Hides the menu and keeps this browser on this page until a staff member types their password.'}</span>
	</form>
{/snippet}
<!-- A locked screen's one top row: the name on the left, Start over on the right when a start screen led here. A page
     that draws its own (`kioskHeader`, with the same component) gets no second one. -->
{#if data.kiosk && !pageData.kioskHeader}
	<KioskTop name={data.program.name}>
		{#snippet action()}{#if data.kioskAway && data.kioskHome}<a class="btn quiet big-over" href={data.kioskHome as string}>Start over</a>{/if}{/snippet}
	</KioskTop>
{/if}
<!-- A page someone else is handed (signing) offers the lock first, before the staff member passes the screen. -->
{#if data.kioskable && data.sub === 'sign'}{@render lock(true)}{/if}
{#if data.blocks}<Blocks page={pageData as unknown as BlocksPage} form={(cleared ? null : (form ?? null)) as never} {context} />
{:else if Page}<Page data={pageData} form={form ?? null} />{/if}
<AlsoLinks links={data.links ?? []} />
{#if data.kioskable && data.sub !== 'sign'}{@render lock(false)}{/if}

<style>
	.big-over { min-height: calc(var(--target) * 1.25); padding-inline: var(--space-6); font-size: var(--text-md); }
	.kiosk-lock { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-4); margin-top: var(--stack-gap); }
	.kiosk-lock.first { margin: 0 0 var(--stack-gap); padding-bottom: var(--space-4); border-bottom: 1px solid var(--line); }
</style>
