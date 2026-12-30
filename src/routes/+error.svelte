<script lang="ts">
	import { can } from '$lib/permissions';
	import { page } from '$app/state';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	const off = $derived(page.status === 503 && !page.url.pathname.startsWith('/admin'));
	const title = $derived(
		off ? 'This page is switched off' : page.status === 404 ? 'We can’t find that page' : page.status === 403 ? 'You can’t do that' : page.status === 429 ? 'Too many requests' : 'Something went wrong'
	);
	const site = $derived(page.error?.site ?? null);
	// A paper opened from a page (an invoice's PDF): back to that page.
	const back = $derived(page.error?.back ?? null);
	const gear = $derived(site?.menu.find((l) => /^\/gear(\?|$)/.test(l.href)));
	// "There is no such page." under "We can't find that page" says it twice.
	const says = $derived(
		page.status === 404 && /^(There is no such page\.|Not Found)$/.test(page.error?.message ?? '') ? (site ? 'The address may be old or mistyped.' : '') : (page.error?.message ?? '')
	);
</script>

<svelte:head><title>{off ? 'Switched off' : page.status === 404 ? 'Not found' : title}{page.data.program ? ` • ${page.data.program.name}` : ''}</title></svelte:head>
<PageHeader {title} subtitle={says} />
{#if site}
	{#if site.home || gear}<p class="actions">{#if site.home}<a class="btn" href={site.home}>Go to the home page</a>{/if}{#if gear}{' '}<a class="btn quiet" href={gear.href}>See the {gear.label.toLowerCase()}</a>{/if}</p>{/if}
{:else if back}<p class="actions"><a class="btn" href={back.href}>Back to {back.label}</a>{' '}<a class="btn quiet" href="/admin">Go to Home</a></p>
{:else if page.data.staff && page.url.pathname.startsWith('/admin')}<p class="actions"><a class="btn" href="/admin">Go to Home</a>{#if page.status === 404 && page.url.pathname.startsWith('/admin/p/') && can(page.data.staff, 'settings')}{' '}<a class="btn quiet" href="/admin/settings/plugins">Open Plugins</a>{/if}</p>{/if}
{#if page.status === 404 && !back && page.url.pathname.startsWith('/admin/p/') && can(page.data.staff, 'settings')}<p class="muted">If this page belongs to a plugin, it may be uninstalled. Install it again from Plugins.</p>{/if}
