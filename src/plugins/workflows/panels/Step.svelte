<script lang="ts">
	// One step: its boxes, what it says on its card, and moving, copying or taking it out.
	import { enhance } from '$app/forms';
	import Icon from '$lib/components/Icon.svelte';
	import ConfirmDialog from '$lib/components/ui/ConfirmDialog.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import Conditions from '../Conditions.svelte';
	import { js } from '$lib/js-on.svelte';
	import { addresses } from '../editor-page.ts';
	import Box from './Box.svelte';
	import type { SubmitFunction } from '@sveltejs/kit';
	import type { Offers } from '../offers.ts';
	import type { EditorView, StepView } from '../editor-page.ts';
	let { d, step, here, offers, saving, save, quietly }: { d: EditorView; step: StepView; here: Record<string, string>; offers: Offers[]; saving: SubmitFunction; save: (e: Event) => void; quietly: SubmitFunction } = $props();
	const { open, post } = $derived(addresses(d.id));
</script>

<div class="head"><span class="sign"><Icon name={step.icon as 'bolt'} /></span><div><h2>{step.title}</h2><p class="muted">{step.title === step.label ? step.badge : step.label}</p></div></div>
{#if step.does}<p class="muted does">{step.does}</p>{/if}
{#if step.bad.length}<Notice tone="error" title="Not ready">{#each step.bad as w, i (i)}<span class="why">{w}</span>{/each}</Notice>{/if}
{#each d.heed.filter((h) => h.id === step.id) as h, i (i)}<Notice tone="warn">{h.why}</Notice>{/each}
{#if step.undoes}<p class="hint warn-line"><Icon name="alert" />This changes something that is there already.</p>{/if}
<form method="POST" action={post('save', here)} use:enhance={saving} onchange={save} id="edit-form">
	<input type="hidden" name="rev" value={d.rev} /><input type="hidden" name="step" value={step.id} />
	{#each step.boxes as b (`${step.id}-${b.key}`)}<Box {b} scope={step.id} {offers} ways={d.ways} />{/each}
	{#each step.cases as c, i (`${step.id}-${c.key}`)}
		{#if c.named}<div class="case"><div class="field"><label for="l-{c.key}">Case {i + 1}</label><input type="text" id="l-{c.key}" name="l.{c.key}" value={c.label} maxlength="80" /></div><Conditions conds={c} compare={d.compare} {offers} ways={d.ways} legend="Goes this way when" />{#if c.removable}<button class="btn quiet small" formaction={post('arm', here)} name="gone" value={c.key} formnovalidate>Take out this case</button>{/if}</div>
		{:else}<Conditions conds={c} compare={d.compare} {offers} ways={d.ways} legend={step.ask} />{/if}
	{/each}
	{#if step.more}<p><button class="btn quiet small" formaction={post('arm', here)}><Icon name="plus" />Add a case</button></p>{/if}
	<details class="only" open={!!(step.name || step.note)}><summary>What it says on the card</summary>
		<div class="field"><label for="name">Its name</label><input type="text" id="name" name="name" value={step.name} maxlength="120" placeholder={step.label} /></div>
		<div class="field"><label for="note">A line under it</label><textarea id="note" name="note" rows="2" maxlength="1000" value={step.note}></textarea><p class="hint">Left empty, it says what the step does here.</p></div></details>
	{#if !js.on}<button class="btn">Save</button>{/if}
</form>
{#if !js.on && offers.length}<details class="only"><summary>What can be put in a box</summary>{#each offers as g (g.key)}<p class="offer-head">{g.title}</p><ul class="codes">{#each g.offers as o (o.path)}<li><code>{`{{${o.path}}}`}</code> {o.label}</li>{/each}</ul>{/each}</details>{/if}
<div class="foot">
	<form method="POST" action={post('move', here)} use:enhance={quietly} class="pair"><input type="hidden" name="step" value={step.id} /><button class="btn quiet small" name="way" value="up" disabled={!step.up}>Up</button><button class="btn quiet small" name="way" value="down" disabled={!step.down}>Down</button></form>
	<form method="POST" action={post('twin', here)} use:enhance={quietly}><input type="hidden" name="step" value={step.id} /><button class="btn quiet small">Copy</button></form>
	<a class="btn quiet small" href={open({ step: step.id, kind: '1' })}>Another kind</a>
	{#if step.inside}<ConfirmDialog action={post('remove')} title="Take out “{step.title}”?" trigger="Take out" confirm="Take out all of it" small enhance><p>The {step.inside === 1 ? 'step' : `${step.inside} steps`} inside {step.inside === 1 ? 'goes' : 'go'} with it. Undo brings {step.inside === 1 ? 'it' : 'them'} back.</p>{#snippet fields()}<input type="hidden" name="step" value={step.id} />{/snippet}</ConfirmDialog>
	{:else}<form method="POST" action={post('remove')} use:enhance={quietly}><input type="hidden" name="step" value={step.id} /><button class="btn danger small">Take out</button></form>{/if}
</div>
<details class="only"><summary>Move it somewhere else</summary><form method="POST" action={post('move', here)} use:enhance={quietly}><input type="hidden" name="step" value={step.id} /><div class="field"><label for="place">Where</label><select id="place" name="place">{#each step.places as p (p.value)}<option value={p.value}>{p.label}</option>{/each}</select></div><button class="btn quiet small">Move it there</button></form></details>

<style>
	:global(.beside) h2 { font-size: var(--text-md); margin-bottom: var(--space-2); }
	.head { display: flex; gap: var(--space-3); align-items: flex-start; margin-bottom: var(--space-3); }
	.head h2, .head p { margin: 0; overflow-wrap: anywhere; }
	.head p { font-size: var(--text-sm); }
	.sign { display: grid; place-items: center; flex: none; width: 2.25rem; height: 2.25rem; border-radius: var(--radius); background: var(--quiet); }
	.does { font-size: var(--text-sm); }
	.small { font-size: var(--text-sm); }
	.why { display: block; color: var(--muted); font-size: var(--text-sm); font-weight: var(--weight-regular); }
	.warn-line { color: var(--warn); }
	.warn-line { display: flex; gap: var(--space-2); align-items: center; }
	.codes { list-style: none; margin: 0; padding: 0; }
	:global(.beside) summary { display: flex; align-items: center; gap: var(--space-2); min-height: max(2rem, 24px); cursor: pointer; font-weight: var(--weight-semibold); list-style: none; }
	:global(.beside) summary::-webkit-details-marker { display: none; }
	:global(.beside) summary::before { content: ''; flex: none; width: 0.4rem; height: 0.4rem; margin-right: 0.125rem; border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; transform: rotate(-45deg); transition: transform var(--fast) var(--ease); }
	details[open] > summary::before { transform: rotate(45deg); }
	.only { border-top: 1px solid var(--line); padding: var(--space-1) 0; }
	.case { margin-bottom: var(--space-4); padding-bottom: var(--space-3); border-bottom: 1px solid var(--line); }
	.foot { display: flex; flex-wrap: wrap; gap: var(--space-2); margin: var(--space-4) 0 var(--space-3); padding-top: var(--space-3); border-top: 1px solid var(--line); }
	.pair { display: flex; flex-wrap: wrap; gap: var(--space-2); }
	:global(.beside) h2 { scroll-margin-top: 5.5rem; }
	:global(.beside) h2:focus { outline: none; }
	.offer-head { margin: var(--space-2) 0 var(--space-1); color: var(--muted); font-size: var(--text-sm); }
	.codes li { font-size: var(--text-sm); overflow-wrap: anywhere; }
	/* On a phone: the drawing, or the panel of what was pressed, never both squeezed. */
	@media (max-width: 63.99rem) {
		:global(.beside) summary { min-height: var(--target); }
	}
	@media (prefers-reduced-motion: reduce) { summary::before { transition: none; } }
</style>
