<script lang="ts">
	// Every report there is: the starred ones on top, then by section, with a search over names, sections and related words.
	import { enhance } from '$lib/enhance';
	import { at } from '$lib/addresses';
	import Icon from '$lib/components/Icon.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	type One = { key: string; title: string; about: string; words?: string; star: boolean };
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const d = $derived(data as { barred: boolean; gone?: boolean; only?: string | null; q?: string; sections?: Array<{ key: string; label: string; reports: One[] }> });
	let typed = $derived(d.q ?? '');
	const words = $derived(typed.toLowerCase().split(/\s+/).filter(Boolean));
	const shown = $derived((d.sections ?? []).map((s) =>
		({ ...s, reports: s.reports.filter((r) => words.every((w) => `${r.title} ${r.about} ${r.words ?? ''} ${s.label}`.toLowerCase().includes(w))) })).filter((s) => s.reports.length));
	const starred = $derived(words.length ? [] : (d.sections ?? []).flatMap((s) => s.reports.filter((r) => r.star)));
	const found = $derived(shown.reduce((n, s) => n + s.reports.length, 0));
</script>

{#snippet row(r: One)}
	<li>
		<div><a href={at(`/p/dashboards/report?name=${r.key}`)}>{r.title}</a><p class="muted">{r.about}</p></div>
		<form method="POST" action="?/star" use:enhance><input type="hidden" name="report" value={r.key} /><input type="hidden" name="on" value={r.star ? 'no' : 'yes'} /><button class="star" class:lit={r.star} aria-pressed={r.star} title={r.star ? 'Take the star off' : 'Star it, to keep it on top'}><Icon name="star" /><span class="visually-hidden">Star {r.title}</span></button></form>
	</li>
{/snippet}

<PageHeader title={d.only ? `Reports: ${d.only}` : 'Reports'} subtitle="Each opens with the last 30 days held against the 30 before, and can be asked about any days." />

{#if d.barred}
	<EmptyState title="Reports aren’t open to your role">An administrator can allow them under Settings → Staff, on your role.</EmptyState>
{:else}
	{#if form?.ok === false}<Notice tone="error" focus>{form.message}</Notice>{/if}
	{#if d.gone}<Notice tone="info">That report isn’t here: its plugin is off, or your role can’t see it.</Notice>{/if}
	<form method="GET" role="search" class="find"><label for="q" class="visually-hidden">Find a report</label><input type="search" id="q" name="q" placeholder="Find a report: late, unpaid, busiest…" maxlength="60" bind:value={typed} /><noscript><button class="btn quiet">Find</button></noscript></form>
	{#if words.length}<p class="visually-hidden" aria-live="polite">{found} {found === 1 ? 'report' : 'reports'}</p>{/if}
	{#if d.only}<p class="every"><a href={at('/p/dashboards/all')}>Every report</a></p>{/if}
	{#if starred.length && !d.only}<section class="card" aria-labelledby="s-starred"><h2 id="s-starred">Starred</h2><ul>{#each starred as r (r.key)}{@render row(r)}{/each}</ul></section>{/if}
	{#each shown as s (s.key)}<section class="card" aria-labelledby="s-{s.key}"><h2 id="s-{s.key}">{s.label}</h2><ul>{#each s.reports as r (r.key)}{@render row(r)}{/each}</ul></section>
	{:else}<EmptyState title="No report has those words">Try fewer, or another word for it.</EmptyState>{/each}
{/if}

<style>
	.find { margin: 0 0 var(--stack-gap); }
	.find input { max-width: 26rem; }
	.every { margin: 0 0 var(--space-4); }
	h2 { margin: 0 0 var(--space-2); font-size: var(--text-h3); }
	ul { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 24rem), 1fr)); column-gap: var(--space-6); margin: 0; padding: 0; list-style: none; }
	li { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--space-3); padding: var(--space-3) 0; border-top: 1px solid var(--line); }
	li > div { min-width: 0; }
	li a { font-weight: var(--weight-semibold); }
	li p { margin: 0; font-size: var(--text-sm); }
	li form { margin: 0; }
	.star { display: inline-grid; place-items: center; width: var(--control-h); height: var(--control-h); min-width: 24px; padding: 0; border: 0; border-radius: var(--radius); background: none; color: var(--muted); cursor: pointer; }
	/* Its middle is the middle of the name's line, though its target is taller. */
	li > form { margin-block: calc((1.5rem - var(--control-h)) / 2); }
	.star:hover { background: var(--hover); }
	.star.lit { color: var(--warn); }
	@media (pointer: coarse), (max-width: 40rem) { .star { width: var(--target); height: var(--target); } }
</style>
