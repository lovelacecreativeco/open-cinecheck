<!-- @component
A plugin's public page, slid in over the page somebody is on: a cart while they still look around. `openSide` and
`sideways` in `$lib/side-page` open it, and the layout draws it. The plugin's component gets `drawer`, to draw itself
narrow. Its forms are sent from here, and the page under it follows what they change.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `side` | `Side` | required | The page's address and what stands on top of it. |

It takes no snippets.

```svelte
{#if page.state.side}<SidePage side={page.state.side} />{/if}
```
-->
<script lang="ts">
	import type { Attachment } from 'svelte/attachments';
	import { deserialize } from '$app/forms';
	import { goto, preloadData, refreshAll } from '$app/navigation';
	import Icon from './Icon.svelte';
	import PublicPage from './PublicPage.svelte';
	import { openSide, type Side } from '$lib/side-page';
	type Loaded = Record<string, unknown> & { plugin?: string };
	let { side }: { side: Side } = $props();
	const uid = $props.id();
	let data = $state.raw<Loaded | null>(null), form = $state.raw<Record<string, unknown> | null>(null), failed = $state(''), turn = $state(0), sending = $state(false);
	let box = $state<HTMLDialogElement>();
	const path = $derived(side.href.split('?')[0]);

	async function look(href: string, answer: Record<string, unknown> | null = null) {
		const r = await preloadData(href).catch(() => null);
		if (r?.type === 'redirect') return void goto(r.location);
		if (r?.type !== 'loaded' || !r.data.plugin) return void (failed = 'This couldn’t be shown here.');
		[data, form, failed] = [r.data, answer, ''];
		turn++;
	}
	$effect(() => void look(side.href));
	const over: Attachment<HTMLDialogElement> = (el) => { const from = document.activeElement; el.showModal(); return () => { if (from instanceof HTMLElement && from.isConnected) from.focus(); }; };

	/** Its own forms: what they answer is said here, and where they lead is gone to. */
	async function send(e: SubmitEvent) {
		const f = e.target as HTMLFormElement, by = e.submitter as HTMLButtonElement | null;
		const to = new URL(by?.getAttribute('formaction') ?? f.getAttribute('action') ?? '', new URL(side.href, location.href));
		if (f.method !== 'post' || to.origin !== location.origin || to.pathname !== path) return;
		e.preventDefault();
		e.stopPropagation();
		if (sending) return;
		sending = true;
		try {
			const res = await fetch(to, { method: 'POST', headers: { accept: 'application/json', 'x-sveltekit-action': 'true' }, cache: 'no-store', body: new FormData(f, by) });
			const out = deserialize(await res.text());
			if (out.type === 'redirect') return void (out.location.split('?')[0] === path ? await openSide({ ...side, href: out.location }) : await goto(out.location, { refreshAll: true }));
			if (out.type === 'error') return void (failed = 'That didn’t work. Try again in a minute.');
			if (out.type === 'success') await refreshAll();
			await look(path, out.data ?? null);
		} catch {
			failed = 'That didn’t work. Check your connection and try again.';
		} finally { sending = false; }
	}
</script>

<dialog bind:this={box} class="side-page" aria-labelledby="{uid}-h" aria-busy={sending || !data ? 'true' : undefined} {@attach over} onclose={() => history.back()} onclick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }} onsubmitcapture={send}>
	<div class="side-page-head"><h2 id="{uid}-h">{side.title}</h2><button type="button" class="btn quiet tool" aria-label="Close" title="Close" onclick={() => box?.close()}><Icon name="close" /></button></div>
	<div class="side-page-body">
		{#if failed}<p class="notice error" role="alert">{failed} <a href={path}>Open the page</a></p>{/if}
		{#if data}{#key turn}<PublicPage {data} {form} drawer />{/key}{:else if !failed}<p class="muted">One moment…</p>{/if}
	</div>
</dialog>

<style>
	.side-page { position: fixed; inset: 0 0 0 auto; display: flex; flex-direction: column; width: min(29rem, 100vw); max-width: none; height: 100dvh; max-height: none; margin: 0; padding: 0; border: 0; border-left: 1px solid var(--line); background: var(--panel); color: var(--text); box-shadow: var(--shadow-2); overflow: hidden; }
	.side-page::backdrop { background: rgb(0 0 0 / 0.35); }
	.side-page-head { flex: none; display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: var(--space-3) var(--space-3) var(--space-3) var(--space-5); border-bottom: 1px solid var(--line); }
	.side-page-head h2 { margin: 0; font-size: var(--text-h3); }
	.side-page-body { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: var(--space-4) var(--space-5); }
	@media (max-width: 30rem) { .side-page { border: 0; } .side-page-body { padding-inline: var(--space-4); } .side-page-head { padding-left: var(--space-4); } }
	@media (prefers-reduced-motion: no-preference) {
		.side-page { transition: transform var(--dur-base) var(--ease-out); @starting-style { transform: translateX(100%); } }
		.side-page::backdrop { transition: opacity var(--dur-base) var(--ease-out); @starting-style { opacity: 0; } }
	}
</style>
