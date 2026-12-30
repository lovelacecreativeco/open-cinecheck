<script lang="ts">
	import type { OpenKiosk } from './index.ts';
	import { at } from '$lib/addresses';
	// A kiosk's start screen: one big button per choice, each a plain form (works without JavaScript), a question to
	// the customer on top and the kiosk's name small above it. Each button carries the choice's short line written to
	// the customer (`prompt`), never the setup page's description. Before it is locked, staff see what the locked screen will do and what can't show.
	import { page } from '$app/state';
	import Icon, { iconNamed } from '$lib/components/Icon.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const d = $derived(data as unknown as OpenKiosk);
	const f = $derived((form ?? null) as { ok?: boolean; message?: string } | null);
	// Posts keep the page's own address (the kiosk, the cart), as the core's blocks do.
	const act = $derived.by(() => {
		const q = new URLSearchParams(page.url.search);
		for (const k of [...q.keys()]) if (k.startsWith('/') || k === 'added') q.delete(k);
		const s = q.toString();
		return s ? `?${s}&/act` : '?/act';
	});
</script>

<div class="kiosk-start" class:locked={d.locked && d.view === 'start'}>
	{#if d.view === 'missing'}
		<h1>This kiosk isn’t set up</h1>
		<Notice tone="info">It was removed, or its address is wrong.{#if d.admin}{' '}<a href="/admin/p/kiosks">See all kiosks</a>.{:else}{' '}Ask at the counter.{/if}</Notice>
	{:else}
		{#if d.view === 'empty'}<h1>{d.name}</h1>{:else}<p class="where">{d.name}</p><h1>What would you like to do?</h1>{/if}
		{#if d.intro}<p class="intro">{d.intro}</p>{/if}
		{#if d.preview}
			<Notice tone="info">
				{#if d.view === 'empty'}This kiosk offers nothing yet.{:else if d.preview.one}Once locked, this screen opens straight to its one choice.{:else}Once locked, customers see these buttons and nothing else.{/if}
				{#if d.preview.waiting.length}<br />Can’t show now: {d.preview.waiting.join(' ')}{/if}
				{#if d.preview.setup}<br /><a href={at(d.preview.setup)}>Change what it offers</a>{/if}
			</Notice>
		{/if}
		{#if f && !f.ok && f.message}<Notice tone="error" focus>{f.message}</Notice>{/if}
		{#if d.view === 'empty'}
			<p class="intro">Nothing to do on this screen right now. Ask at the counter.</p>
		{:else}
			<ul class="choices" aria-label="What you can do here">
				{#each d.choices as c (c.id)}
					<li>
						<form method="POST" action={act}>
							<input type="hidden" name="_action" value="open" />
							<input type="hidden" name="_form" value="open" />
							<input type="hidden" name="choice" value={c.id} />
							<button class="choice" aria-describedby={c.prompt ? `choice-${c.id}-d` : undefined}>
								<span class="ico"><Icon name={iconNamed(c.icon, 'info')} /></span>
								<span class="words"><span class="label">{c.label}</span>{#if c.prompt}<span class="desc" id="choice-{c.id}-d">{c.prompt}</span>{/if}</span>
							</button>
						</form>
					</li>
				{/each}
			</ul>
		{/if}
	{/if}
</div>

<style>
	.kiosk-start { max-width: 60rem; }
	.where { margin: 0; color: var(--muted); font-size: var(--text-sm); font-weight: var(--weight-semibold); }
	.kiosk-start h1 { margin-top: var(--space-1); }
	.intro { font-size: var(--text-md); color: var(--muted); }
	.choices { list-style: none; margin: var(--space-5) 0 0; padding: 0; display: grid; gap: var(--space-4); grid-template-columns: repeat(auto-fill, minmax(min(100%, 18rem), 1fr)); }
	.choices form { height: 100%; margin: 0; }
	.choice { display: flex; gap: var(--space-4); width: 100%; height: 100%; min-height: 6rem; padding: var(--space-4) var(--space-5); align-items: center; text-align: left; background: var(--panel); color: var(--text); border: 2px solid var(--line-strong); border-radius: var(--radius-card); font: inherit; cursor: pointer; box-shadow: var(--shadow-1); }
	.choice:hover { border-color: var(--accent-ink); }
	.choice:active { transform: translateY(1px); }
	.ico { flex: none; display: grid; place-items: center; width: 3rem; height: 3rem; border-radius: var(--radius); background: var(--accent); color: var(--on-accent); }
	.ico :global(svg) { width: 1.75rem; height: 1.75rem; }
	.words { display: flex; flex-direction: column; gap: var(--space-1); min-width: 0; }
	.label { font-size: var(--text-lg); font-weight: var(--weight-bold); }
	.desc { color: var(--muted); }
	/* Locked on a tablet the choices sit in the middle of the screen, in big cards, not in its top third. The height
	   left is the screen less the kiosk's top row and the footer. */
	:global(.shell.out main:has(.kiosk-start.locked)) { max-width: 60rem; }
	.locked { display: flex; flex-direction: column; justify-content: center; min-height: calc(100vh - 15rem); min-height: calc(100svh - 15rem); }
	.locked .choices { gap: var(--space-5); }
	.locked .choice { min-height: 11rem; padding: var(--space-6); gap: var(--space-5); }
	.locked .ico { width: 4rem; height: 4rem; }
	.locked .ico :global(svg) { width: 2.25rem; height: 2.25rem; }
	.locked .label { font-size: var(--text-xl); }
	.locked .desc { font-size: var(--text-md); }
	@media (max-width: 30rem) {
		.locked .choice { min-height: 8rem; padding: var(--space-4) var(--space-5); }
	}
	@media (prefers-reduced-motion: reduce) {
		.choice:active { transform: none; }
	}
</style>
