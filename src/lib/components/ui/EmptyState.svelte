<!-- @component
What stands where content would be when there is none: a boxed message with a title, a line of help and one
thing to do next.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `title` | `string` | none | The message in a few words. |
| `inline` | `boolean` | `false` | One quiet line inside a card ("No repairs yet."). |
| `plain` | `boolean` | `false` | The same without the box, inside a panel that has one. |
| `class` | `string` | none | Extra classes on the outside. |
| `children` | `Snippet` | none | The line of help. |
| `action` | `Snippet` | none | The one thing to do next. |

Snippets: `children`, `action`.

```svelte
<EmptyState title="No models yet">
  Add one, or bring in a sheet.
  {#snippet action()}<a class="btn" href="/admin/sheets">Bring in a sheet</a>{/snippet}
</EmptyState>
```
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	type Props = { title?: string; inline?: boolean; plain?: boolean; class?: string; children?: Snippet; action?: Snippet };
	let { title, inline = false, plain = false, class: extra, children, action }: Props = $props();
</script>

{#if inline}
	<p class={['muted', extra]}>{@render children?.()}</p>
{:else}
	<div class={['ui-empty', plain && 'plain', extra]}>
		{#if title}<p class="ui-empty-h">{title}</p>{/if}
		{#if children}<p class="muted">{@render children()}</p>{/if}
		{@render action?.()}
	</div>
{/if}

<style>
	.ui-empty {
		display: grid;
		justify-items: center;
		gap: var(--space-2);
		padding: var(--space-7) var(--space-4);
		text-align: center;
		border: 1px solid var(--card-line);
		border-radius: var(--radius-card);
		background: var(--panel);
		box-shadow: var(--card-shadow);
		margin-bottom: var(--stack-gap);
	}
	/* Inside a tray it is part of it. */
	:global(:is(.card, .panel, .part, .flat, .list-panel, .table-wrap)) .ui-empty {
		border: 0;
		background: none;
		box-shadow: none;
		margin-bottom: 0;
	}
	.ui-empty.plain {
		border: 0;
		padding: var(--space-6) var(--space-4) var(--space-7);
	}
	.ui-empty-h {
		margin: 0;
		font-size: var(--text-lg);
		font-weight: var(--weight-bold);
	}
	.ui-empty .muted {
		margin: 0;
		max-width: 46ch;
	}
</style>
