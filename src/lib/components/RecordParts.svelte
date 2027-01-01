<!-- @component
What switched-on plugins know about one record, on the record's own page (the `recordParts` hook, src/lib/plugin-api.md): a tray
for each, with its facts and short forms. A form presses an action of the plugin's own page, and the answer is shown here.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `parts` | `PartShown[]` | none | The parts, from `recordParts` in `$lib/server/plugins`. |
| `form` | `unknown` | `null` | The page's answer to the last post: a part reads only its own. |

It takes no snippets. The page needs the `part` action of `$lib/server/record-part`.

```svelte
<RecordParts parts={data.parts} {form} />
```
-->
<script lang="ts">
	import type { PartShown } from '$lib/server/plugins';
	import type { BlockAnswer } from '$lib/types/answers';
	import AnswerLink from './AnswerLink.svelte';
	import Blocks from './Blocks.svelte';
	import Card from './ui/Card.svelte';
	import Notice from './ui/Notice.svelte';
	import { iconNamed } from './Icon.svelte';
	let { parts, form = null }: { parts: PartShown[]; form?: unknown } = $props();
	const answer = (p: PartShown) => {
		const a = (form as { part?: { of: string } & NonNullable<BlockAnswer> } | null)?.part;
		return a?.of === p.plugin ? a : null;
	};
</script>

{#if parts.length}<div class="parts">{#each parts as p (p.plugin)}
	{@const said = answer(p)}
	<Card title={p.title} headingId="part-{p.plugin}-h" icon={iconNamed(p.icon, 'plug')} area={p.area}>
		{#snippet action()}{#if p.link}<a class="btn quiet small" href={p.link.href}>{p.link.label}</a>{/if}{/snippet}
		{#if said?.message}<Notice tone={said.ok === false ? 'error' : 'ok'} focus>{said.message}<AnswerLink link={said.action} /></Notice>{/if}
		<Blocks nested blocks={p.blocks} path="{p.plugin}-" within={p.title} form={said && { ...said, message: said.errors ? said.message : '' }} act="?/part&of={p.plugin}{p.page ? `&page=${encodeURIComponent(p.page)}` : ''}" />
	</Card>
{/each}</div>{/if}

<style>
	/* Two columns where there is room, each tray as tall as what is in it and the next one right under it; one with a list takes both,
	   and so does one that would stand alone beside it. */
	.parts { columns: 24rem 2; column-gap: var(--stack-gap); margin-bottom: var(--stack-gap); }
	.parts > :global(*) { break-inside: avoid; margin: 0 0 var(--stack-gap); max-width: none; }
	.parts > :global(:last-child) { margin-bottom: 0; }
	.parts > :global(:has(table)), .parts > :global(:only-child), .parts > :global(:first-child:has(+ * table)), .parts > :global(:has(table) + :has(+ * table)), .parts > :global(:has(table) + :last-child) { column-span: all; }
	/* The gap under the columns is lost where one that takes both begins. */
	.parts > :global(:has(table):not(:first-child)) { margin-top: var(--stack-gap); }
	.parts :global(:not(.ui-card-head, .ui-fold) + .ui-fold) { margin-top: var(--space-3); }
	.parts :global(.ui-fold[open]:not(:last-child)) { padding-bottom: var(--space-4); }
	.parts :global(.ui-fold:last-child) { margin-bottom: 0; }
</style>
