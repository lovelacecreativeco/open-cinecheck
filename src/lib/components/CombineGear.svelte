<!-- @component
The page that makes two models, or two kinds of kit, one: pick the other, see what moves, say yes. Plain forms, so it
works without JavaScript.

| Prop | What it is |
| --- | --- |
| `kind` | "model" or "kit model", for the words. |
| `list` | The list the page belongs to: its address and name. |
| `data` | What the page's load returns: the two sides, what was found and what would move. |
| `form` | The answer to the form, when it was refused. |

```svelte
<CombineGear kind="model" list={{ href: '/admin/models', label: 'Gear' }} {data} {form} />
```
-->
<script lang="ts">
	import { enhance } from '$app/forms';
	import { busy } from '$lib/busy';
	import type { CombineSide } from '$lib/server/combine-gear';
	import { lower, type Terms } from '$lib/terms';
	import Card from './ui/Card.svelte';
	import EmptyState from './ui/EmptyState.svelte';
	import Field from './ui/Field.svelte';
	import Notice from './ui/Notice.svelte';
	import PageHeader from './ui/PageHeader.svelte';
	let { kind, list, data, form }: {
		kind: 'model' | 'kit model';
		list: { href: string; label: string };
		data: { keep: CombineSide; other: CombineSide | null; q: string; problem: string | null; found: Array<{ id: number; name: string }>; moves: Array<{ what: string; n: number }>; terms: Terms };
		form: { message?: string; name?: string } | null;
	} = $props();
	const k = $derived(data.keep), o = $derived(data.other);
	const pieces = (x: CombineSide) =>
		(kind === 'kit model' ? `${x.pieces} ${x.pieces === 1 ? 'kit' : 'kits'}` : x.tracking === 'bulk' ? `${x.pieces} on hand, counted` : `${x.pieces} ${x.pieces === 1 ? 'item' : 'items'}`);
	const total = $derived(o && (kind === 'kit model' ? `${k.pieces + o.pieces} kits` : k.tracking === 'bulk' ? `${k.pieces + o.pieces} on hand, counted` : `${k.pieces + o.pieces} items`));
	const rows = $derived(
		o
			? [
					...(kind === 'model' ? [{ label: 'Category', keep: k.category, other: o.category, after: k.category || o.category }] : []),
					{ label: kind === 'model' ? 'Gear' : 'Kits', keep: pieces(k), other: pieces(o), after: total! },
					{ label: data.terms.bookings, keep: String(k.bookings), other: String(o.bookings), after: k.bookings && o.bookings ? 'Both' : String(k.bookings + o.bookings) }
				]
			: []
	);
	const word = (w: string) =>
		(w === 'Bookings'
			? lower(data.terms.bookings)
			: ['Items', 'Kits', 'Pictures', 'Options', 'Kit lists', 'Old labels', 'Counted in and out', 'Main item of a kit model'].includes(w) ? w.toLowerCase() : w);
</script>

<PageHeader title="The same {kind} twice" crumbs={[list, { href: `${list.href}/${k.id}`, label: k.name }]} subtitle="Everything of the other one becomes this one’s, and the other is deleted." />

{#if form?.message}<Notice tone="error" focus>{form.message}</Notice>{/if}

{#if o && data.problem}
	<Notice tone="warn">{data.problem} <a href="{list.href}/{k.id}/combine">Choose another one</a></Notice>
{:else if o}
	<Card title="Make {o.name} part of {k.name}" headingId="c-h" weight="main">
		<!-- A scrolling table must take keyboard focus (WCAG 2.1.1). -->
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div class="table-wrap" role="group" aria-labelledby="c-h" tabindex="0">
			<table class="stack">
				<thead><tr><th><span class="sr-only">What</span></th><th>{k.name}</th><th>{o.name}</th><th>After</th></tr></thead>
				<tbody>{#each rows as r (r.label)}<tr><th scope="row" class="lead">{r.label}</th><td data-label={k.name}>{r.keep || 'None'}</td><td data-label={o.name}>{r.other || 'None'}</td><td data-label="After"><strong>{r.after || 'None'}</strong></td></tr>{/each}</tbody>
			</table>
		</div>
		<p class="moves">{#if data.moves.length}Moves over: {data.moves.map((m) => `${word(m.what)} (${m.n})`).join(', ')}.{:else}Nothing else is kept under {o.name}.{/if} Where both say something, like a price or a description, {k.name}’s stays. Printed labels keep working, and what was already sent or signed stays as it was.</p>
		<form method="POST" use:enhance={busy}>
			<input type="hidden" name="with" value={o.id} />
			<Field id="name" label="What it is called from now on">{#snippet control(a)}<input type="text" name="name" required maxlength="120" defaultValue={form?.name || k.name} {...a} />{/snippet}</Field>
			<label class="choice" for="sure"><input type="checkbox" id="sure" name="sure" value="yes" required /> Yes, make them one. It can’t be undone.</label>
			<div class="acts"><button class="btn danger">Combine them</button><a class="btn quiet" href="{list.href}/{k.id}/combine">Choose another one</a></div>
		</form>
	</Card>
{:else}
	<Card title={data.q ? `Names with “${data.q}”` : 'Names like it'} headingId="f-h">
		{#if data.found.length}
			<ul class="plain found">{#each data.found as p (p.id)}<li><a href="?with={p.id}">{p.name}</a></li>{/each}</ul>
		{:else if data.q}<EmptyState inline>No other {kind} has that in its name.</EmptyState>
		{:else}<EmptyState inline>No other {kind} has a name like {k.name}. Look for it below.</EmptyState>{/if}
		<form method="GET" role="search" class="look">
			<Field id="q" label="Look for another one">{#snippet control(a)}<input type="search" name="q" required defaultValue={data.q} {...a} />{/snippet}</Field>
			<button class="btn quiet">Find</button>
		</form>
	</Card>
{/if}

<style>
	/* On a phone each row is a block: its name stands over the three values, in line with them. */
	@media (max-width: 40rem) { th[scope='row'] { display: block; padding: 0 0 var(--space-1); border: 0; } }
	.moves { margin-top: var(--space-3); max-width: 70ch; }
	.look { margin-top: var(--space-4); }
	.acts { display: flex; flex-wrap: wrap; gap: var(--space-3); margin-top: var(--space-3); }
</style>
