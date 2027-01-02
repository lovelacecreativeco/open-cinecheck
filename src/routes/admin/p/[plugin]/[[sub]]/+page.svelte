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
	// One way back, in the page's header. A page that says its own ("Back to checkout #3") has it moved there, and a
	// link in the page that leads where the header already does isn't said twice.
	// A row of tabs keeps them all.
	type Row = { type: string; style?: string; items?: Array<{ label: string; href: string; current?: boolean }> };
	const tabs = (b: Row) => b.style === 'choices' || !!b.items?.some((l) => l.current);
	const ownBack = $derived(((pageData.blocks as Row[] | undefined) ?? []).flatMap((b) => (b.type === 'links' ? (b.items ?? []) : [])).find((l) => /^Back to /.test(l.label) && sameApp(l.href)));
	const shown = $derived.by(() => {
		const to = context.back?.href;
		if (!to || data.kiosk) return pageData;
		const blocks = ((pageData.blocks as Row[] | undefined) ?? []).map((b) => (b.type === 'links' && b.items && !tabs(b) ? { ...b, items: b.items.filter((l) => at(l.href) !== to) } : b)).filter((b) => b.type !== 'links' || !b.items || b.items.length);
		return { ...pageData, blocks };
	});
	// A locked kiosk: no link off the page, and a welcome clears itself after a few seconds for the next person.
	let cleared = $state(false);
	$effect(() => {
		cleared = false;
		if (!data.kiosk || !form) return;
		const t = setTimeout(() => {
			cleared = true;
			// The name typed to find someone goes too, so the next person sees no names.
			if (page.url.searchParams.has('find')) {
				const u = new URL(page.url.href);
				u.searchParams.delete('find');
				(document.activeElement as HTMLElement | null)?.blur();
				void goto(u.pathname + u.search, { replace: true, reset: false });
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
			void goto(home, { replace: true });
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
	const context: { group?: string; back?: { href: string; label: string } } = $derived(
		data.kiosk
			? {}
			: up && sameApp(up.href)
				? { back: { href: at(up.href), label: up.label } }
				: ownBack ? { back: { href: at(ownBack.href), label: ownBack.label.replace(/^Back to (the )?/, '').replace(/^./, (x) => x.toUpperCase()) } }
				: data.sub ? { back: { href: `/admin/p/${data.plugin}`, label: data.pluginName } } : data.group ? { group: data.group } : { back: { href: '/admin/settings', label: 'Settings' } }
	);
</script>

<svelte:head><title>{(pageData.title as string | undefined) ? `${pageData.title} • ` : ''}{data.program.name}</title>{#if data.kioskAway && data.kioskHome}<noscript><meta http-equiv="refresh" content="600;url={data.kioskHome}" /></noscript>{/if}</svelte:head>
{#snippet lock(handOver: boolean)}
	<form method="POST" action="/admin/kiosk?/lock" class="card kiosk-lock" class:first={handOver}>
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
{#if data.blocks}<Blocks page={shown as unknown as BlocksPage} form={(cleared ? null : (form ?? null)) as never} {context} />
{:else if Page}<Page data={pageData} form={form ?? null} />{/if}
<AlsoLinks links={data.links ?? []} />
{#if data.kioskable && data.sub !== 'sign'}{@render lock(false)}{/if}

<style>
	.big-over { min-height: calc(var(--target) * 1.25); padding-inline: var(--space-6); font-size: var(--text-md); }
	.kiosk-lock { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-4); margin-top: var(--stack-gap); }
	.kiosk-lock.first { margin-top: 0; }
</style>
