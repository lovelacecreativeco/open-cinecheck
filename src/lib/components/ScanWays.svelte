<!-- @component
The ways to scan that installed plugins add, as buttons beside a scan box (Tags: hold a phone to a tag). The
code of each one is fetched after the page has opened, and only where its plugin is installed.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `onscan` | `(raw: string) => void` | required | Called with what was read. |

It takes no snippets.

```svelte
<ScanWays onscan={(raw) => take(raw)} />
```
-->
<script lang="ts">
	import { page } from '$app/state';
	import { SCAN_WAYS, type ScanWay } from '$plugins/scan-ways';
	let { onscan }: { onscan: (raw: string) => void } = $props();
	let ways: Array<{ label: string; Way: ScanWay }> = $state.raw([]);
	const names = $derived(((page.data.scanWays ?? []) as Array<{ plugin: string; label: string }>).map((w) => `${w.plugin}\n${w.label}`).join('\n\n'));
	$effect(() => {
		let gone = false;
		const want = names.split('\n\n').filter(Boolean).map((x) => x.split('\n')).filter(([id]) => Object.hasOwn(SCAN_WAYS, id));
		// One that can't be fetched (the connection dropped) is left out: the box itself still works.
		void Promise.all(want.map(async ([id, label]) => ({ label, Way: (await SCAN_WAYS[id]()).default })).map((p) => p.catch(() => null))).then((all) => {
			if (!gone) ways = all.filter((x) => x !== null);
		});
		return () => (gone = true);
	});
</script>

{#each ways as w (w.label)}<w.Way label={w.label} {onscan} />{/each}
