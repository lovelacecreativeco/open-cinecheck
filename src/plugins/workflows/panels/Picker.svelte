<script lang="ts">
	// Every step there is, to add one or to put another kind in the place of one.
	import { enhance } from '$app/forms';
	import Icon from '$lib/components/Icon.svelte';
	import { js } from '$lib/js-on.svelte';
	import { addresses } from '../editor-page.ts';
	import type { SubmitFunction } from '@sveltejs/kit';
	import type { EditorView, StepView } from '../editor-page.ts';
	let { d, data, quietly, step, place, look = $bindable() }: { d: EditorView; data: Record<string, unknown>; quietly: SubmitFunction; step: StepView | undefined; place: string; look: string } = $props();
	const { post } = $derived(addresses(d.id));
	const pickers = $derived((data.picker ?? []) as Array<{ name: string; own: boolean; list: Array<{ kind: string; label: string; does: string; badge: string; icon: string; no?: true }> }>);
	const found = $derived(
		look.trim()
			? pickers.map((g) =>
				({ ...g, list: g.list.filter((s) => look.toLowerCase().split(/\s+/).every((w) => `${g.name} ${s.label} ${s.does}`.toLowerCase().includes(w))) })).filter((g) => g.list.length)
			: pickers
	);
</script>

<div class="head"><span class="sign"><Icon name="plus" /></span><div><h2>{d.panel === 'kind' ? `Another kind in place of “${step?.title}”` : 'Add a step'}</h2><p class="muted">{pickers.reduce((x, g) => x + g.list.length, 0)} to choose from</p></div></div>
<form method="GET" class="find" role="search" onsubmit={(e) => { if (js.on) e.preventDefault(); }}><input type="hidden" name="id" value={d.id} />{#if d.panel === 'kind'}<input type="hidden" name="step" value={step?.id} /><input type="hidden" name="kind" value="1" />{:else}<input type="hidden" name="add" value={place} />{/if}<label for="find" class="sr-only">Find a step</label>{#if js.on}<input id="find" type="search" placeholder="Find a step" bind:value={look} />{:else}<input id="find" type="search" name="q" placeholder="Find a step" value={data.find as string} /><button class="btn quiet">Find</button>{/if}</form>
<form method="POST" action={post(d.panel === 'kind' ? 'kind' : 'add', d.panel === 'kind' ? { step: step!.id } : { add: place })} use:enhance={quietly}>
	<input type="hidden" name={d.panel === 'kind' ? 'step' : 'place'} value={d.panel === 'kind' ? step?.id : place} />
	{#each found as g (g.name)}
		<details class="group" open={g.own || !!look.trim() || !!data.find}><summary>{g.name}<span class="count">{g.list.length}</span></summary>
			<ul>{#each g.list as s (s.kind)}<li><button class="pick" name="kind" value={s.kind}><span class="sign"><Icon name={s.icon as 'bolt'} /></span><span><strong>{s.label}</strong><span class="why">{s.does}</span>{#if s.no}<span class="why warn">Your role doesn’t allow this, so you couldn’t publish it.</span>{/if}</span><span class="kind">{s.badge}</span></button></li>{/each}</ul></details>
	{:else}<p class="muted">Nothing by that name. Try another word, like “email” or “booking”.</p>{/each}
</form>

<style>
	:global(.beside) h2 { font-size: var(--text-md); margin-bottom: var(--space-2); }
	.head { display: flex; gap: var(--space-3); align-items: flex-start; margin-bottom: var(--space-3); }
	.head h2, .head p { margin: 0; overflow-wrap: anywhere; }
	.head p { font-size: var(--text-sm); }
	.sign { display: grid; place-items: center; flex: none; width: 2.25rem; height: 2.25rem; border-radius: var(--radius); background: var(--quiet); }
	.why { display: block; color: var(--muted); font-size: var(--text-sm); font-weight: var(--weight-regular); }
	.warn { color: var(--warn); }
	.group ul { list-style: none; margin: 0; padding: 0; }
	:global(.beside) summary { display: flex; align-items: center; gap: var(--space-2); min-height: max(2rem, 24px); cursor: pointer; font-weight: var(--weight-semibold); list-style: none; }
	:global(.beside) summary::-webkit-details-marker { display: none; }
	:global(.beside) summary::before { content: ''; flex: none; width: 0.4rem; height: 0.4rem; margin-right: 0.125rem; border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; transform: rotate(-45deg); transition: transform var(--fast) var(--ease); }
	details[open] > summary::before { transform: rotate(45deg); }
	.count { margin-left: auto; padding: 0 var(--space-2); border-radius: var(--radius-pill); background: var(--quiet); color: var(--muted); font-size: var(--text-xs); font-weight: var(--weight-medium); font-variant-numeric: tabular-nums; }
	.group { border-top: 1px solid var(--line); padding: var(--space-1) 0; }
	.pick { display: flex; align-items: flex-start; gap: var(--space-3); width: 100%; padding: var(--space-2); border: 0; border-radius: var(--radius); background: none; color: var(--text); font: inherit; text-align: left; cursor: pointer; }
	.pick:hover { background: var(--quiet); }
	.pick > span:nth-child(2) { flex: 1 1 auto; min-width: 0; }
	.pick .sign { width: 1.9rem; height: 1.9rem; }
	.pick:hover .sign { background: var(--panel); }
	.kind { flex: none; margin-top: 0.125rem; padding: 0.125rem var(--space-2); border: 1px solid var(--line); border-radius: var(--radius-pill); color: var(--muted); font-size: var(--text-xs); }
	.find { display: flex; gap: var(--space-2); margin-bottom: var(--space-3); }
	:global(.beside) h2 { scroll-margin-top: 5.5rem; }
	:global(.beside) h2:focus { outline: none; }
	/* On a phone: the drawing, or the panel of what was pressed, never both squeezed. */
	@media (max-width: 63.99rem) {
		:global(.beside) summary { min-height: var(--target); }
	}
	@media (prefers-reduced-motion: reduce) { summary::before { transition: none; } }
</style>
