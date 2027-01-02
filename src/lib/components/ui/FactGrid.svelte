<!-- @component
Labels and their values, the facts on a detail page. A long value without a space, such as an email address,
takes the whole width on a phone, so it doesn't break in the middle of a word.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `facts` | `Item[]` | `[]` | Plain facts. A line break in a value starts a new line (an address). `mono` is for codes, `href` makes the value a link, `flagged` marks one that needs a look, `row` gives it a row of its own. |
| `wide` | `boolean` | `false` | Wider tiles, so a page with many facts wraps into two or three rows and doesn't squeeze narrow columns. |
| `class` | `string` | `''` | Extra classes on the list. |
| `children` | `Snippet` | none | `Fact`s, for values with markup. |

Snippets: `children`.

```svelte
<FactGrid facts={[{ label: 'Serial number', value: 'SN-0001', mono: true }]} />
```
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	type Item = { label: string; value: string | number | null | undefined; mono?: boolean; href?: string; flagged?: boolean; row?: boolean };
	/** A long unbroken value (an email address) takes a phone's whole width, or it would break in the middle of a word. */
	const long = (v: Item['value']) => String(v ?? '').split(/\s+/).some((w) => w.length > 17);
	/** An address or two dates: more than one line. */
	const lines = (v: Item['value']) => String(v ?? '').includes('\n');
	let { facts = [], wide = false, class: extra = '', children }: { facts?: Item[]; wide?: boolean; class?: string; children?: Snippet } = $props();
</script>

<!-- An email address too long for its tile breaks after the @, never in the middle of a word. -->
{#snippet text(v: Item['value'])}{#each String(v).split(/(?<=@)/) as part, pi (pi)}{#if pi}<wbr />{/if}{part}{/each}{/snippet}

<dl class={['fact-grid', wide && 'wide', extra].filter(Boolean).join(' ')}>
	{#each facts as f, fi (fi)}
		<div class:row={f.row} class:flagged={f.flagged} class:long={long(f.value)} class:lines={lines(f.value)}>
			<dt>{f.label}{#if f.flagged}<span class="flag-word">Flagged</span>{/if}</dt>
			<dd class:mono={f.mono}>{#if f.href && f.value}<a href={f.href}>{@render text(f.value)}</a>{:else}{f.value === null || f.value === undefined || f.value === '' ? '—' : ''}{#if f.value !== null && f.value !== undefined}{@render text(f.value)}{/if}{/if}</dd>
		</div>
	{/each}
	{@render children?.()}
</dl>

<style>
	.flagged { background: var(--warn-bg); }
	.flag-word { display: inline-block; margin-left: var(--space-2); font-weight: 600; color: var(--warn); }
</style>
