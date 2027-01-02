<!-- @component
The frame of a demo server's own pages (/demo): the title on the demo's color, going on from the bar above it, and the
page under it in one column.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `title` | `string` | required | The page's name. |
| `subtitle` | `string` | none | A line under it. |
| `back` | `{ href: string; label: string }` | none | One link back, above the title. |
| `note` | `string` | none | What whoever runs the server says to visitors (`DEMO_NOTE`). |
| `over` | `boolean` | `false` | The first trays lie half on the color. |
| `children` | `Snippet` | required | The page. |

Snippets: `children`.

```svelte
<DemoFront title="Try Open CineCheck"><Card title="School">…</Card></DemoFront>
```
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import Icon from './Icon.svelte';
	import PageHeader from './ui/PageHeader.svelte';
	type Props = { title: string; subtitle?: string; back?: { href: string; label: string }; note?: string | null; over?: boolean; children: Snippet };
	let { title, subtitle, back, note, over = false, children }: Props = $props();
</script>

<div class="demo-front" class:over>
	<div class="stage">
		<div class="column">
			<PageHeader {title} {subtitle} {back} />
			{#if note}<p class="note"><Icon name="info" /><span>{note}</span></p>{/if}
		</div>
	</div>
	<div class="column body">{@render children()}</div>
</div>

<style>
	.column { width: 100%; max-width: 56rem; margin-inline: auto; padding-inline: var(--main-px); }
	.stage { --text: var(--on-stage); --muted: var(--on-stage-quiet); --accent-ink: var(--on-stage); color-scheme: dark; padding-block: var(--space-6) var(--space-7); background: var(--stage); color: var(--on-stage); }
	.stage :global(.page-head) { margin-bottom: var(--space-3); }
	.stage :global(.page-head .head-main) { padding-top: 0; }
	.stage :global(h1) { font-size: clamp(2rem, 1.5rem + 2.2vw, 3rem); line-height: 1.1; letter-spacing: -0.02em; }
	.stage :global(.page-sub) { max-width: 60ch; margin: 0; font-size: var(--text-lg); line-height: 1.5; }
	.note { display: flex; align-items: flex-start; gap: var(--space-2); max-width: 60ch; margin: var(--space-4) 0 0; font-size: var(--text-sm); }
	.note :global(.icon) { flex: none; width: 1.125rem; height: 1.125rem; margin-top: 0.125rem; }
	.body { padding-top: var(--space-6); }
	.over .stage { padding-bottom: calc(var(--space-8) + var(--space-7)); }
	.over .body { margin-top: calc(var(--space-8) * -1); padding-top: 0; }
</style>
