<!-- @component
A panel. Its padding and the gap below come from the density tokens, so a page sets neither. Other attributes go
on the panel. To style one from the page, aim at it with `:global(.your-class)`.

When the heading needs markup of its own, leave `title` out, write the heading as the first child and pass its
id as `labelledby`.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `title` | `string` | none | The heading. |
| `headingId` | `string` | none | The heading's id. Made from the title when left out. |
| `labelledby` | `string` | none | The id of a heading you write yourself. |
| `level` | `2 \| 3` | `2` | The heading's level. |
| `tone` | `'plain' \| 'danger'` | `'plain'` | `danger` for a panel where something is taken away. |
| `weight` | `'main' \| 'normal' \| 'quiet'` | `'normal'` | How much it matters on its page: `main` is the one task the page is for (at most one), `quiet` is side information that steps back. |
| `as` | `'section' \| 'article' \| 'aside' \| 'div' \| 'li'` | `'section'` | The element, for a card that is a list item, an article or an aside. |
| `class` | `string` | `''` | Extra classes on the panel. |
| `action` | `Snippet` | none | Buttons on the right of the heading. |
| `children` | `Snippet` | required | What is in the panel. |

Snippets: `action`, `children`.

```svelte
<Card headingId="hours-h" title="Hours"><p>Open until 5.</p></Card>
```
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';
	type Props = Omit<HTMLAttributes<HTMLElement>, 'class' | 'title'> & {
		title?: string;
		/** The heading's id. Made from the title when left out. */
		headingId?: string;
		labelledby?: string;
		level?: 2 | 3;
		tone?: 'plain' | 'danger';
		/** How much it matters on its page: `main` is the one task the page is for (at most one per page), `quiet` is
		 *  side information that steps back. Left out: an ordinary card. */
		weight?: 'main' | 'normal' | 'quiet';
		as?: 'section' | 'article' | 'aside' | 'div' | 'li';
		class?: string;
		/** Buttons on the right of the heading. */
		action?: Snippet;
		children: Snippet;
	};
	let { title, headingId, labelledby, level = 2, tone = 'plain', weight = 'normal', as = 'section', class: extra = '', action, children, ...rest }: Props = $props();
	// A heading id made from the title alone repeats when two cards share a title (the person page's ?tab=all).
	const uid = $props.id();
	const hid = $derived(headingId ?? (title ? `card-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${uid}` : undefined));
	// A plain div can't carry a name (ARIA): only landmarks, list items and articles get aria-labelledby.
	const named = $derived(as !== 'div');
	const cls = $derived(['card', tone === 'danger' && 'danger-zone', weight === 'main' && 'main', weight === 'quiet' && 'quiet', extra].filter(Boolean).join(' '));
</script>

{#snippet heading()}
	{#if level === 2}<h2 id={hid}>{title}</h2>{:else}<h3 id={hid}>{title}</h3>{/if}
{/snippet}

<svelte:element this={as} class={cls} aria-labelledby={named ? (title ? hid : labelledby) : undefined} {...rest}>
	{#if title && action}
		<div class="ui-card-head">{@render heading()}{@render action()}</div>
	{:else if title}
		{@render heading()}
	{/if}
	{@render children()}
</svelte:element>

<style>
	.ui-card-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		margin-bottom: var(--space-4);
	}
	.ui-card-head :is(h2, h3) {
		margin: 0;
	}
</style>
