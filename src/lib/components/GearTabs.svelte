<!-- @component
The tabs between Models, Items, Kits and Kit models, the same on each of those pages.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `here` | `'models' \| 'items' \| 'kits' \| 'kit_models'` | required | The page these tabs are on. |
| `bar` | `boolean` | `false` | Draw them as the quiet row a flat list has under its header. |

It takes no snippets.

```svelte
<GearTabs here="items" bar />
```
-->
<script lang="ts">
	import { page } from '$app/state';
	import Tabs from './ui/Tabs.svelte';
	// `bar`: the quiet row a flat list has under its header bar.
	let { here, bar = false }: { here: 'models' | 'items' | 'kits' | 'kit_models'; bar?: boolean } = $props();
	const tabs = $derived([
		{ href: '/admin/models', label: 'Models', current: here === 'models' },
		{ href: '/admin/items', label: 'Items', current: here === 'items' },
		{ href: '/admin/kits', label: 'Kits', current: here === 'kits' },
		{ href: '/admin/kits/models', label: 'Kit models', current: here === 'kit_models' }
	]);
</script>

<Tabs label={page.data.terms.gear} {tabs} variant={bar ? 'bar' : 'underline'} />
