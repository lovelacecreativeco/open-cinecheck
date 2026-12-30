<!-- @component
A kit that can't go out because a piece of it is in maintenance: which piece, and the bookings that count on a kit of
its kind. It stands on the kit's page and the piece's. Nothing shows when `waits` is null.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `waits` | `{ kit, pieces, short } \| null` | required | From `kitWaits` on the server. |

It takes no snippets.

```svelte
<KitWaits waits={data.waits} />
```
-->
<script lang="ts">
	import Notice from '$lib/components/ui/Notice.svelte';
	import { whenText } from '$lib/format';
	import type { ShortBooking } from '$lib/plugin-api';
	interface Props {
		/** From `kitWaits` on the server. */
		waits: { kit: string; pieces: Array<{ id: number; code: string; model: string }>; short: ShortBooking[] } | null;
	}
	let { waits }: Props = $props();
	/** Named on the page; more are counted. */
	const FEW = 5;
</script>

{#if waits}
	<Notice tone="warn" title="{waits.kit} can’t go out yet">
		<p>In maintenance: {#each waits.pieces as p, i (p.id)}{i ? ', ' : ''}<a href="/admin/items/{p.id}">{p.model} ({p.code})</a>{/each}. Put another in its place, or put it back in service.</p>
		{#if waits.short.length}
			<p>Too few kits for: {#each waits.short.slice(0, FEW) as b, i (b.bookingId)}{i ? ', ' : ''}<a href="/admin/bookings/{b.bookingId}">#{b.bookingId}</a> ({b.borrower}, {whenText(b.pickupAt)}){/each}{waits.short.length > FEW ? ` and ${waits.short.length - FEW} more` : ''}.</p>
		{/if}
	</Notice>
{/if}
