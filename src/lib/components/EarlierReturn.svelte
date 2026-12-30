<!-- @component
"It came back earlier" for a check-in box: a line to open, then a plain GET form that puts the time and the
reason in the page's address. While it is on, a notice above the box says so and has the way out. Put it on the
page twice, once for each part.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `view` | `EarlierView` | required | What the server offers this person (`earlierView`). With null nothing is drawn: they may not do it. |
| `part` | `'on' \| 'form'` | required | `on` is the notice, above the box. `form` is the fold, under it. |
| `to` | `string` | `''` | The page's own address without the time. |
| `done` | `number` | `0` | How many this person has recorded at that time so far. |

It takes no snippets.

```svelte
<EarlierReturn view={data.earlier} part="on" to="/admin/checkin" />
```
-->
<script lang="ts">
	import Field from './ui/Field.svelte';
	import Notice from './ui/Notice.svelte';
	import { whenText } from '$lib/format';
	import type { EarlierView } from '$lib/server/earlier';
	let { view, part, to = '', done = 0 }: {
		done?: number; view: EarlierView; part: 'on' | 'form'; to?: string
	} = $props();
</script>

{#if view && part === 'on'}
	{#if view.on}
		<Notice tone="warn" title="Recording returns as of {whenText(view.on.at)}">
			<p>{view.on.why}. Everything checked in here counts as back then.{#if done}{' '}<strong>{done} recorded so far.</strong>{/if} <a href={to}>Stop, and use the time now</a></p>
		</Notice>
	{:else if view.problem}<Notice tone="error" focus>{view.problem}</Notice>{/if}
{:else if view && !view.on}
	<details class="earlier" open={!!view.problem || undefined}>
		<summary>It came back earlier?</summary>
		<form method="GET" action={to}>
			<p class="hint">For when the app was down or gear was left without a scan. Nobody is late for it: the return counts from the time you give. When you typed it in is kept too.</p>
			<div class="row">
				<Field id="came" label="When it came back" hint="Up to 48 hours ago.">{#snippet control(a)}<input type="datetime-local" name="came" required min={view.min} max={view.max} defaultValue={view.came} {...a} />{/snippet}</Field>
				<Field id="why" label="Why it wasn’t recorded then" hint="Kept with the return.">{#snippet control(a)}<select name="why" required {...a}><option value="">Choose…</option>{#each view.reasons as r (r.key)}<option value={r.key} selected={r.key === view.why}>{r.label}</option>{/each}</select>{/snippet}</Field>
			</div>
			<button class="btn quiet">Use this time</button>
		</form>
	</details>
{/if}

<style>
	.earlier { margin-top: var(--space-3); }
	.earlier form { margin-top: var(--space-2); }
</style>
