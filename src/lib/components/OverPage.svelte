<!-- @component
A panel that opens over the page for one job, such as adding widgets, with its own Done. It is in the page's address, so
without JavaScript it stands in the page instead.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `title` | `string` | required | What the job is. |
| `done` | `string` | required | The address of the page without the panel. |

| Snippet | What goes in it |
| --- | --- |
| `children` | The panel's content. It scrolls inside the panel. |

```svelte
<OverPage title="Add a widget" done="/admin?edit=1">…</OverPage>
```
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Attachment } from 'svelte/attachments';
	import { goto } from '$app/navigation';
	let { title, done, children }: { title: string; done: string; children: Snippet } = $props();
	const uid = $props.id();
	const over: Attachment<HTMLDialogElement> = (el) => { el.removeAttribute('open'); el.showModal(); };
</script>

<dialog open class="panel over-page" aria-labelledby="{uid}-h" {@attach over} onclose={() => goto(done, { noScroll: true, keepFocus: true })} onclick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
	<div class="panel-head"><h2 id="{uid}-h">{title}</h2><a class="btn" href={done} data-sveltekit-noscroll>Done</a></div>
	<div class="panel-body">{@render children()}</div>
</dialog>

<style>
	/* Its head stays, its middle scrolls. */
	.panel.over-page { width: min(58rem, calc(100vw - 2rem)); max-width: none; max-height: calc(100dvh - 4rem); padding: 0; border: 1px solid var(--line-strong); border-radius: var(--radius-card); background: var(--panel); color: var(--text); box-shadow: var(--shadow-2); overflow: hidden; }
	.panel:modal { display: flex; flex-direction: column; height: min(44rem, calc(100dvh - 4rem)); }
	.panel:not(:modal) { position: static; max-height: none; margin: var(--stack-gap) 0; }
	.panel::backdrop { background: rgb(0 0 0 / 0.35); }
	.panel-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: var(--space-3) var(--space-5); border-bottom: 1px solid var(--line); }
	.panel-head h2 { margin: 0; font-size: var(--text-h3); }
	.panel-body { flex: 1; min-height: 0; overflow-y: auto; padding: var(--space-4) var(--space-5); }
	@media (max-width: 40rem) {
		.panel:modal { width: 100vw; max-height: 100dvh; height: 100dvh; margin: 0; border: 0; border-radius: 0; }
		.panel-head, .panel-body { padding-inline: var(--space-4); }
	}
</style>
