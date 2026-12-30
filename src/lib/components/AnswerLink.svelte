<!-- @component
Where an answer leads next, after its words: "Saved. See the booking". Nothing is drawn for an address outside this app.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `link` | `{ label: string; href: string; print?: boolean }` | none | The link. `print`: it opens a page to print. |

It takes no snippets.

```svelte
<Notice tone="ok">{form.message}<AnswerLink link={form.action} /></Notice>
```
-->
<script lang="ts">
	import { page } from '$app/state';
	import { safeLink } from '$lib/addresses';
	import PaperLink from './PaperLink.svelte';
	let { link }: { link: { label: string; href: string; print?: boolean } | undefined } = $props();
	const href = $derived(safeLink(link?.href, !page.url.pathname.startsWith('/pub/')));
</script>

{#if link && href}{' '}{#if link.print}<PaperLink class="blk-paper-link" {href} label={link.label} />{:else}<a {href}>{link.label}</a>{/if}{/if}
