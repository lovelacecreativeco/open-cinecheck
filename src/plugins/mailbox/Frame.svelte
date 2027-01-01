<!-- @component
The folders of a mailbox beside whatever is open in it. On a phone they fold up above it.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `box` | `{ id: number; address: string; state: string; problem: string; checked: string \| null }` | none | The mailbox. |
| `folders` | `Array<{ id: number; kind: string; name: string; unread: number; left: number }>` | none | Its folders, in the order to show them. |
| `boxes` | `Array<{ id: number; address: string; stopped: boolean }>` | `[]` | This person's mailboxes, to change between. |
| `current` | `number` | `0` | The folder that is open. |

| Snippet | What goes in it |
| --- | --- |
| `children` | The list, or the conversation. |

```svelte
<Frame {box} {folders} current={folder.id}>The list</Frame>
```
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { at } from '$lib/addresses';
	import { whenText } from '$lib/format';
	import Icon from '$lib/components/Icon.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	type Folder = { id: number; kind: string; name: string; unread: number; left: number };
	let { box, folders, boxes = [], current = 0, children }: {
		box: { id: number; address: string; state: string; problem: string; checked: string | null }; folders: Folder[];
		boxes?: Array<{ id: number; address: string; stopped: boolean }>; current?: number; children: Snippet
	} = $props();
	const ICONS = { inbox: 'mail', sent: 'right', drafts: 'doc', archive: 'archive', junk: 'alert', trash: 'trash', other: 'list' } as const;
	const open = $derived(folders.find((f) => f.id === current));
	const own = $derived(folders.filter((f) => f.kind !== 'other')), other = $derived(folders.filter((f) => f.kind === 'other'));
</script>

{#snippet list(l: Folder[])}<ul>{#each l as f (f.id)}<li><a href={at(`/p/mailbox?folder=${f.id}`)} aria-current={f.id === current ? 'page' : undefined}><Icon name={ICONS[f.kind as 'inbox'] ?? 'list'} /><span>{f.name}</span>{#if f.unread}<b>{f.unread}{' '}<span class="sr-only">unread</span></b>{/if}</a></li>{/each}</ul>{/snippet}
{#snippet all()}
	{@render list(own)}
	{#if other.length}<h2>Your folders</h2>{@render list(other)}{/if}
	{#if boxes.length > 1}<h2>Mailboxes</h2><ul>{#each boxes as b (b.id)}<li><a href={at(`/p/mailbox?box=${b.id}`)} aria-current={b.id === box.id ? 'true' : undefined}><span>{b.address}</span>{#if b.stopped}<span class="pill error">Stopped</span>{/if}</a></li>{/each}</ul>{/if}
{/snippet}

{#if box.state === 'stopped'}<Notice tone="error" title="{box.address} stopped">{box.problem} <a href={at('/p/mailbox/settings')}>Connect it again</a></Notice>
{:else if box.problem}<Notice tone="warn">{box.address} couldn’t be checked{box.checked ? ` since ${whenText(box.checked)}` : ''}: {box.problem} It is tried again by itself.</Notice>{/if}
<div class="frame">
	<nav class="wide" aria-label="Folders">{@render all()}</nav>
	<details class="narrow"><summary>{open?.name ?? 'Folders'}{#if open?.unread}<span class="muted">, {open.unread} unread</span>{/if}</summary><nav aria-label="Folders">{@render all()}</nav></details>
	<div class="in card">{@render children()}</div>
</div>

<style>
	.frame { display: grid; grid-template-columns: 12rem minmax(0, 1fr); gap: var(--space-5); align-items: start; }
	.in { min-width: 0; margin: 0; }
	.narrow { display: none; }
	ul { list-style: none; margin: 0; padding: 0; }
	h2 { margin: var(--space-4) 0 var(--space-1); padding: 0 var(--space-2); font-size: var(--text-xs); font-weight: var(--weight-semibold); color: var(--muted); }
	.frame li > a:first-child { display: flex; align-items: center; gap: var(--space-2); min-height: max(2rem, var(--control-h)); margin: 0; padding: var(--space-1) var(--space-2); border-radius: var(--radius); color: var(--text); text-decoration: none; }
	.frame li > a:first-child:hover { background: var(--hover); text-decoration: none; }
	li > a > span:first-of-type { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.frame li > a[aria-current] { background: var(--selected); color: var(--selected-text); font-weight: var(--weight-semibold); }
	b { font-weight: var(--weight-semibold); font-size: var(--text-xs); }
	@media (max-width: 63.99rem) {
		.frame { grid-template-columns: minmax(0, 1fr); gap: var(--space-3); }
		.wide { display: none; }
		.narrow { display: block; border: 1px solid var(--card-line); border-radius: var(--radius-card); background: var(--panel); }
		.narrow summary { padding: var(--space-3); cursor: pointer; font-weight: var(--weight-semibold); }
		.narrow nav { padding: 0 var(--space-2) var(--space-2); }
		.frame li > a:first-child { min-height: var(--target); }
	}
</style>
