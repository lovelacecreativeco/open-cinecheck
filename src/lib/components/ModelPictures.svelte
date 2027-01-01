<!-- @component
The pictures of a model or kit model on its page: the main one first, Make main and Remove on each, finding one
on the web when a plugin can look, and the form to add one. Plain forms, so it works without JavaScript. The
server checks the permission; `pictureActions` answers the posts.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `name` | `string` | required | The model's name, for what is searched and said. |
| `pictures` | `Pic[]` | required | Its pictures, the main one first. |
| `max` | `number` | required | The most it can have. |
| `from` | `string \| null` | `null` | Who can search from here (an installed plugin's search), or null. |
| `form` | `Answer \| null` | required | The page's answer. Only what is marked `pictures` is this section's. |

It takes no snippets.

```svelte
<ModelPictures name={m.name} pictures={data.pictures} max={data.maxPictures} from={data.searchFrom} {form} />
```
-->
<script lang="ts">
	import { SvelteSet } from 'svelte/reactivity';
	import { enhance } from '$app/forms';
	import { busy } from '$lib/busy';
	import Card from '$lib/components/ui/Card.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PictureForm from '$lib/components/PictureForm.svelte';
	import ConfirmDialog from '$lib/components/ui/ConfirmDialog.svelte';

	interface Pic { id: number; src: string; alt: string; w: number; h: number; credit?: string; credit_url?: string }
	interface Found { from: string; words: string; results: Array<{ title: string; site: string; page: string; size: string; preview: string; use: string }> }
	type Answer = { which?: string; done?: string; problem?: string; page?: string; find?: string; found?: Found; errors?: Record<string, string>; values?: Record<string, string> };
	/** `from`: who can search from here (an installed plugin's search), or null. */
	let { name, pictures, max, from = null, form }: { name: string; pictures: Pic[]; max: number; from?: string | null; form: Answer | null } = $props();
	const mine = $derived(form?.which === 'pictures' ? form : null);
	// What was found stays while one of its pictures can't be had, so another can be picked. Added, it goes.
	let kept = $state.raw<{ name: string; found: Found } | null>(null);
	const broken = new SvelteSet<string>();
	$effect(() => {
		if (mine?.found) kept = { name, found: mine.found };
		else if (mine?.done) kept = null;
	});
	const shown = $derived(mine?.found ?? (mine?.done || kept?.name !== name ? null : kept.found));
	const results = $derived((shown?.results ?? []).filter((r) => !broken.has(r.use)));
</script>

<Card title="Pictures" headingId="pictures-h">
	{#if mine?.done}<Notice tone="ok" focus>{mine.done}</Notice>{/if}
	{#if mine?.problem}<Notice tone="error" focus>{mine.problem}{#if mine.page}{' '}<a href={mine.page} rel="noopener noreferrer external" target="_blank">Open its page</a>{/if}</Notice>{/if}
	{#if pictures.length}
		<ul class="pics" aria-label="Pictures of {name}">
			{#each pictures as p, i (p.id)}
				<li>
					<a href={p.src}><img src={p.src} alt={p.alt} width={p.w} height={p.h} loading="lazy" decoding="async" /></a>
					<p class="cap">{#if i === 0}<b>Main picture.</b>{' '}{/if}{p.alt}</p>
					{#if p.credit}<p class="credit">{#if p.credit_url}<a href={p.credit_url} rel="noopener noreferrer external" target="_blank">{p.credit}</a>{:else}{p.credit}{/if}</p>{/if}
					<div class="acts">
						{#if i > 0}
							<form method="POST" action="?/pictureMain" use:enhance={busy}><input type="hidden" name="id" value={p.id} /><button class="btn quiet small" aria-label="Make main: picture {i + 1} of {name}">Make main</button></form>
						{/if}
						<ConfirmDialog action="?/pictureRemove" title="Remove picture {i + 1} of {name}" trigger="Remove" triggerLabel="Remove picture {i + 1} of {name}" confirm="Remove" danger small>
							<p>Take this picture off? Upload it again to put it back.</p>
							{#snippet fields()}<input type="hidden" name="id" value={p.id} />{/snippet}
						</ConfirmDialog>
					</div>
				</li>
			{/each}
		</ul>
	{:else}
		<p class="muted">No pictures yet. The first one you add shows on the gear list, bookings, the shop and the kiosk.</p>
	{/if}
	{#if pictures.length < max && from}
		<section class="web" aria-labelledby="web-h">
			<h3 id="web-h">Find a picture on the web</h3>
			<form method="POST" action="?/pictureFind#web-h" use:enhance={busy} class="find" data-keep>
				<Field id="web-find" label="Look for">
					{#snippet control(a)}<input type="search" name="find" maxlength="100" value={shown?.words ?? mine?.find ?? name} {...a} />{/snippet}
				</Field>
				<button class="btn" data-busy="Looking…">Search {from}</button>
			</form>
			{#if results.length}
				<form method="POST" action="?/pictureFromWeb" use:enhance={busy} data-keep>
					<Field id="web-alt" label="What the picture shows" hint="Read out to people who can’t see it.">
						{#snippet control(a)}<input type="text" name="alt" maxlength="250" value={name} {...a} />{/snippet}
					</Field>
					<ul class="pics results" aria-label="Pictures found for {shown?.words}">
						{#each results as r, i (r.use)}
							<li>
								<img src="/admin/models/web-pictures/{r.preview}" alt={r.title} loading="lazy" decoding="async" onerror={() => broken.add(r.use)} />
								<p class="credit"><span class="title">{r.title}</span><a href={r.page} rel="noopener noreferrer external" target="_blank">{r.site}<span class="sr-only">, the page of result {i + 1} (opens a new tab)</span></a>{#if r.size}{' '}<span class="size">{r.size}</span>{/if}</p>
								<button class="btn quiet small" name="web" value={r.use}>Use this<span class="sr-only">: result {i + 1}, {r.title}</span></button>
							</li>
						{/each}
					</ul>
				</form>
			{:else if shown}
				<p class="muted" role="status">{shown.results.length ? `${from} found pictures of “${shown.words}”, but none of their sites hands them over.` : `Nothing found for “${shown.words}”.`} Try fewer or plainer words.</p>
			{/if}
		</section>
	{/if}
	{#if pictures.length < max}
		<PictureForm {name} first={!pictures.length} left={max - pictures.length} {mine} />
	{:else}
		<p class="muted">{name} has {max} pictures, the most it can have. Remove one to add another.</p>
	{/if}
</Card>

<style>
	.pics { list-style: none; margin: 0 0 var(--space-4); padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr)); gap: var(--space-4); }
	.pics li { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; }
	.pics img { display: block; width: 100%; height: auto; aspect-ratio: 4 / 3; object-fit: contain; background: var(--pic-bg); border-radius: var(--radius-sm); border: 1px solid var(--line); }
	.cap { margin: 0; font-size: var(--text-sm); overflow-wrap: anywhere; }
	.acts { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: flex-start; }
	.acts form { margin: 0; }
	.credit { margin: 0; font-size: var(--text-xs, 0.8rem); color: var(--muted, inherit); overflow-wrap: anywhere; }
	.web { margin: 0 0 var(--space-5, 1.5rem); padding-bottom: var(--space-4); border-bottom: 1px solid var(--line); }
	.web h3 { margin-top: 0; }
	.find { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: end; margin-bottom: var(--space-4); }
	.find :global(.field) { flex: 0 1 32rem; min-width: min(100%, 14rem); margin-bottom: 0; }
	.credit .title { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
	.credit .size { white-space: nowrap; }
	.results li > :last-child { margin-top: auto; }
	.results img { object-fit: contain; background: #fff; }
	.results .btn { align-self: start; }
</style>
