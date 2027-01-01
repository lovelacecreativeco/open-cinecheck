<script lang="ts">
	// What starts it: its boxes, when it counts, and the other ways to start.
	import { enhance } from '$app/forms';
	import Icon from '$lib/components/Icon.svelte';
	import CopyLine from '$lib/components/CopyLine.svelte';
	import ConfirmDialog from '$lib/components/ui/ConfirmDialog.svelte';
	import Conditions from '../Conditions.svelte';
	import { js } from '$lib/js-on.svelte';
	import { addresses } from '../editor-page.ts';
	import Box from './Box.svelte';
	import type { SubmitFunction } from '@sveltejs/kit';
	import type { Offers } from '../offers.ts';
	import type { EditorView, TriggerView } from '../editor-page.ts';
	let { d, data, trigger, here, offers, saving, save, quietly }: { d: EditorView; data: Record<string, unknown>; trigger: TriggerView | undefined; here: Record<string, string>; offers: Offers[]; saving: SubmitFunction; save: (e: Event) => void; quietly: SubmitFunction } = $props();
	const { post } = $derived(addresses(d.id));
</script>

<div class="head"><span class="sign"><Icon name={(trigger?.icon ?? 'bolt') as 'bolt'} /></span><div><h2>{trigger?.label ?? 'What starts it'}</h2><p class="muted">Trigger</p></div></div>
{#if trigger}
	<p class="muted">{trigger.does}</p>
	<form method="POST" action={post('trigger', here)} use:enhance={saving} onchange={save} id="edit-form">
		<input type="hidden" name="rev" value={d.rev} /><input type="hidden" name="kind" value={trigger.kind} />
		{#each trigger.boxes as b (b.key)}<Box {b} scope="trigger" {offers} ways={d.ways} />{/each}
		{#if trigger.address}<CopyLine id="address" label="Its address" value={trigger.address} hint="Post JSON to it, with the secret." />{/if}
		<details class="only" open={trigger.only.list.length > 0}><summary>Only when{#if trigger.only.list.length}<span class="count">{trigger.only.list.length}</span>{/if}</summary><Conditions conds={trigger.only} compare={d.compare} {offers} ways={d.ways} legend="Start it only when" /></details>
		{#if !js.on}<button class="btn">Save</button>{/if}
	</form>
	{#if trigger.kind === 'web' && d.may}<ConfirmDialog action={post('secret', here)} title={trigger.secret ? 'Make a new secret?' : 'Make a secret?'} trigger={trigger.secret ? 'Make a new secret' : 'Make a secret'} confirm="Make it" danger={false} quiet small><p>It is shown once.{trigger.secret ? ' The one in use stops working at once.' : ''}</p></ConfirmDialog>{/if}
{/if}
<details class="kinds" open={!trigger}><summary>{trigger ? 'Start it another way' : 'Choose what starts it'}</summary>
	<ul>{#each data.kinds as Array<{ kind: string; label: string; does: string; icon: string }> as k (k.kind)}{#if k.kind !== trigger?.kind}<li><form method="POST" action={post('trigger', here)} use:enhance={quietly}><input type="hidden" name="kind" value={k.kind} /><button class="pick"><span class="sign"><Icon name={k.icon as 'bolt'} /></span><span><strong>{k.label}</strong><span class="why">{k.does}</span></span></button></form></li>{/if}{/each}</ul></details>

<style>
	:global(.beside) h2 { font-size: var(--text-md); margin-bottom: var(--space-2); }
	.head { display: flex; gap: var(--space-3); align-items: flex-start; margin-bottom: var(--space-3); }
	.head h2, .head p { margin: 0; overflow-wrap: anywhere; }
	.head p { font-size: var(--text-sm); }
	.sign { display: grid; place-items: center; flex: none; width: 2.25rem; height: 2.25rem; border-radius: var(--radius); background: var(--quiet); }
	.why { display: block; color: var(--muted); font-size: var(--text-sm); font-weight: var(--weight-regular); }
	.kinds ul { list-style: none; margin: 0; padding: 0; }
	:global(.beside) summary { display: flex; align-items: center; gap: var(--space-2); min-height: max(2rem, 24px); cursor: pointer; font-weight: var(--weight-semibold); list-style: none; }
	:global(.beside) summary::-webkit-details-marker { display: none; }
	:global(.beside) summary::before { content: ''; flex: none; width: 0.4rem; height: 0.4rem; margin-right: 0.125rem; border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; transform: rotate(-45deg); transition: transform var(--fast) var(--ease); }
	details[open] > summary::before { transform: rotate(45deg); }
	.count { margin-left: auto; padding: 0 var(--space-2); border-radius: var(--radius-pill); background: var(--quiet); color: var(--muted); font-size: var(--text-xs); font-weight: var(--weight-medium); font-variant-numeric: tabular-nums; }
	.kinds, .only { border-top: 1px solid var(--line); padding: var(--space-1) 0; }
	.pick { display: flex; align-items: flex-start; gap: var(--space-3); width: 100%; padding: var(--space-2); border: 0; border-radius: var(--radius); background: none; color: var(--text); font: inherit; text-align: left; cursor: pointer; }
	.pick:hover { background: var(--quiet); }
	.pick > span:nth-child(2) { flex: 1 1 auto; min-width: 0; }
	.pick .sign { width: 1.9rem; height: 1.9rem; }
	.pick:hover .sign { background: var(--panel); }
	:global(.beside) h2 { scroll-margin-top: 5.5rem; }
	:global(.beside) h2:focus { outline: none; }
	/* On a phone: the drawing, or the panel of what was pressed, never both squeezed. */
	@media (max-width: 63.99rem) {
		:global(.beside) summary { min-height: var(--target); }
	}
	@media (prefers-reduced-motion: reduce) { summary::before { transition: none; } }
</style>
