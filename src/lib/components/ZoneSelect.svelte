<!-- @component
The program's time zone, grouped by region, so the list isn't 400 names in one run.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `id` | `string` | required | The menu's id. |
| `name` | `string` | `'time_zone'` | Its name in the form. |
| `value` | `string` | required | The zone chosen now. |
| `guess` | `boolean` | `false` | Pick the browser's own zone once the page loads, for a new program. Without JavaScript the server's stands. |
| `disabled` | `boolean` | `false` | It can't be changed. |
| `attrs` | `Record<string, unknown>` | `{}` | More attributes for the menu, such as those a `Field` hands out. |

It takes no snippets.

```svelte
<ZoneSelect id="time_zone" value={data.timeZone} guess />
```
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { zoneList } from '$lib/format';
	import LongMenu from './LongMenu.svelte';
	let { id, name = 'time_zone', value, guess = false, disabled = false, attrs = {} }: {
		id: string; name?: string; value: string; guess?: boolean; disabled?: boolean; attrs?: Record<string, unknown>
	} = $props();
	const zones = zoneList();
	// Grouped by region, so the list reads Africa, America, Asia… rather than 400 names in one run.
	const all = $derived(zones.includes(value) ? zones : [value, ...zones]);
	const groups = $derived.by(() => {
		const m = new Map<string, Array<{ value: string; label: string }>>();
		for (const z of all) {
			const r = z.includes('/') ? z.split('/')[0] : 'Other';
			m.set(r, [...(m.get(r) ?? []), { value: z, label: place(z) }]);
		}
		return [...m].map(([label, options]) => ({ label, options }));
	});
	const place = (z: string) => (z.includes('/') ? z.slice(z.indexOf('/') + 1) : z).replaceAll('_', ' ').replaceAll('/', ', ');
	let here = $state('');
	onMount(() => {
		if (!guess) return;
		const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
		if (zone && zones.includes(zone)) here = zone;
	});
</script>

<LongMenu {id} {name} {groups} value={here || value} what="time zones" {disabled} {attrs} />
