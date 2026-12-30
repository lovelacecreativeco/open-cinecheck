<!-- @component
A link to a paper to print: the printer, the paper's name, and a tab of its own, so the page it was pressed on stays
where it was. A paper to send is a download instead: a plain link named “Download … (PDF)”.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `href` | `string` | required | The PDF. It has to open in the browser (`inline`), not download. |
| `label` | `string` | required | The paper's name: Pull list, Delivery note. |
| `of` | `string` | none | Whose it is, for a screen reader, where several stand in one list. |
| `class` | `string` | `'btn quiet'` | Classes of the link. |
| `icon` | `boolean` | `false` | Only the printer is drawn; the name is read out. |

It takes no snippets.

```svelte
<PaperLink href="/admin/bookings/12/list.pdf?kind=pull" label="Pull list" />
```
-->
<script lang="ts">
	import Icon from './Icon.svelte';
	let { href, label, of = '', class: extra = 'btn quiet', icon = false }: { href: string; label: string; of?: string; class?: string; icon?: boolean } = $props();
</script>

<a class={extra} {href} target="_blank" rel="noopener" title={icon ? label : undefined}><Icon name="print" /><span class={icon ? 'visually-hidden' : undefined}>{label}</span><span class="visually-hidden">{of ? ` for ${of}` : ''} {label.includes('PDF') ? '(opens in a new tab)' : '(PDF, opens in a new tab)'}</span></a>

<style>
	/* In a line of text links the printer stands close to its word. */
	a:not(:global(.btn)) { display: inline-flex; align-items: center; gap: var(--space-1); }
</style>
