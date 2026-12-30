<!-- @component
Draws a guide's blocks (`readMd` in src/lib/md.ts) as headings, text, lists, tables and code. Every piece is text or a
link: no HTML from the file reaches the page.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `blocks` | `MdBlock[]` | required | What to draw. |

It takes no snippets.

```svelte
<Markdown blocks={data.guide.blocks} />
```
-->
<script lang="ts">
	import type { Bit, MdBlock } from '$lib/md';
	let { blocks }: { blocks: MdBlock[] } = $props();
</script>

{#snippet run(bits: Bit[])}{#each bits as b, i (i)}{#if b.href}<a href={b.href}>{b.text}</a>{:else if b.code}<code>{b.text}</code>{:else if b.bold}<strong>{b.text}</strong>{:else}{b.text}{/if}{/each}{/snippet}

<div class="md">
	{#each blocks as b, i (i)}
		{#if b.type === 'heading'}
			{#if b.level === 2}<h2 id={b.id}>{@render run(b.bits)}</h2>{:else}<h3 id={b.id}>{@render run(b.bits)}</h3>{/if}
		{:else if b.type === 'text'}<p>{@render run(b.bits)}</p>
		{:else if b.type === 'list'}
			{#if b.ordered}<ol>{#each b.items as x, k (k)}<li>{@render run(x)}</li>{/each}</ol>{:else}<ul>{#each b.items as x, k (k)}<li>{@render run(x)}</li>{/each}</ul>{/if}
		{:else if b.type === 'code'}<pre><code>{b.text}</code></pre>
		{:else}
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div class="table-wrap" tabindex="0" role="region" aria-label="Table">
				<table><thead><tr>{#each b.head as h, k (k)}<th scope="col">{@render run(h)}</th>{/each}</tr></thead><tbody>{#each b.rows as r, k (k)}<tr>{#each r as c, n (n)}<td>{@render run(c)}</td>{/each}</tr>{/each}</tbody></table>
			</div>
		{/if}
	{/each}
</div>

<style>
	.md { max-width: 44rem; }
	.md h2 { margin: var(--space-7) 0 var(--space-3); padding-top: var(--space-4); border-top: 1px solid var(--line); }
	.md h2:first-child { margin-top: 0; padding-top: 0; border-top: 0; }
	.md h3 { margin: var(--space-5) 0 var(--space-2); }
	.md :is(p, ul, ol, pre, .table-wrap) { margin: 0 0 var(--space-4); }
	.md :is(ul, ol) { padding-left: 1.4em; }
	.md li { margin: var(--space-1) 0; }
	.md pre { overflow-x: auto; padding: var(--space-3); border: 1px solid var(--line); border-radius: var(--radius); background: var(--quiet); font-size: var(--text-sm); }
	.md code { overflow-wrap: anywhere; }
	.md pre code { overflow-wrap: normal; }
	.md td { white-space: normal; min-width: 8rem; }
</style>
