<script lang="ts">
	/**
	 * The counter's sign step, shared by both agreement plugins: each section is one required tick,
	 * a full-width row that turns green once ticked; "N of M sections agreed" links the ones left; then the typed name
	 * and the drawn signature (or "I can’t draw"). A plain form: it signs without JavaScript too.
	 */
	import type { Snippet } from 'svelte';
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import SignaturePad from './SignaturePad.svelte';
	import SectionText from './SectionText.svelte';
	type Section = { heading: string; body: string };
	type Kept = { name: string; ticked: number[]; drawing: string | null; noDraw: boolean };
	let {
		sections,
		version,
		nameOnFile,
		form,
		button = 'Sign',
		open = false,
		fields
	}: {
		sections: Section[];
		version: number;
		nameOnFile: string;
		form: { errors?: Record<string, string>; kept?: Kept } | null;
		button?: string;
		/** On a public page (/pub/…): its forms are posted another way. */
		open?: boolean;
		fields?: Snippet;
	} = $props();
	const errors = $derived(form?.errors ?? {});
	const kept = $derived(form?.kept ?? null);
	// svelte-ignore state_referenced_locally
	let ticked = $state<boolean[]>(sections.map((_, i) => !!form?.kept?.ticked.includes(i)));
	const agreed = $derived(ticked.filter(Boolean).length);
	const labels = $derived(Object.fromEntries([...sections.map((s, i) => [`agree_${i}`, s.heading || `Section ${i + 1}`]), ['name', 'Your name'], ['drawing', 'Signature']]));
	function go(e: MouseEvent, i: number) {
		e.preventDefault();
		const box = document.getElementById(`agree_${i}`) as HTMLInputElement | null;
		if (!box) return;
		const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
		box.closest('.section')?.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
		box.focus({ preventScroll: true });
	}
</script>

<ErrorSummary {errors} {labels} />

<form method="POST" action={open ? '?/act' : '?/sign'} use:enhance={busy} class="sign-form">
	{#if open}<input type="hidden" name="_action" value="sign" /><input type="hidden" name="_form" value="sign" />{/if}
	<input type="hidden" name="version" value={version} />
	{@render fields?.()}
	<ol class="sections">
		{#each sections as s, i (i)}
			<li class="section" aria-labelledby="sec-{i}-h">
				<h2 id="sec-{i}-h">{s.heading}</h2>
				<div class="terms"><SectionText body={s.body} /></div>
				<label class="section-agree" class:is-ticked={ticked[i]} class:has-error={!!errors[`agree_${i}`] && !ticked[i]} for="agree_{i}">
					<input type="checkbox" id="agree_{i}" name="agree_{i}" value="yes" bind:checked={ticked[i]} required aria-invalid={errors[`agree_${i}`] && !ticked[i] ? 'true' : undefined} aria-describedby={errors[`agree_${i}`] && !ticked[i] ? `agree_${i}-error` : undefined} />
					<span>I agree to {s.heading ? `“${s.heading}”` : 'this section'}</span>
				</label>
				{#if errors[`agree_${i}`] && !ticked[i]}<p class="field-error" id="agree_{i}-error">{errors[`agree_${i}`]}</p>{/if}
			</li>
		{/each}
	</ol>

	<div class="card sign-card">
		<Field id="name" label="Type your full name" hint="As it is on this record: {nameOnFile}." error={errors.name}>
			{#snippet control(a)}<input type="text" name="name" autocomplete="name" required defaultValue={kept?.name ?? ''} {...a} />{/snippet}
		</Field>
		<SignaturePad error={errors.drawing} noDraw={kept?.noDraw ?? false} initial={kept?.drawing ?? ''} />
		<p class="progress" id="agree-progress" role="status">
			{agreed} of {sections.length} {sections.length === 1 ? 'section' : 'sections'} agreed{#if agreed < sections.length}:
				{#each sections as s, i (i)}{#if !ticked[i]}{' '}<a href="#agree_{i}" onclick={(e) => go(e, i)}>{s.heading || `section ${i + 1}`}</a>{/if}{/each}{/if}
		</p>
		<button class="btn primary sign-btn">{button}</button>
	</div>
</form>

<style>
	.sections { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--stack-gap); }
	.section { background: var(--panel); border: 1px solid var(--card-line); border-radius: var(--radius-card); padding: var(--card-pad); box-shadow: var(--card-shadow); }
	.section h2 { margin-top: 0; }
	.terms { max-width: var(--reading-w); }
	.terms :global(p) { margin: 0 0 var(--space-3); }
	.terms :global(.terms-list) { margin: 0 0 var(--space-3); padding-left: var(--space-6); }
	/* The tick is the whole row (a 44 px target at least), filled, green once ticked, red-edged with its error. */
	.section-agree { display: flex; align-items: center; gap: var(--space-3); min-height: var(--target); margin-top: var(--space-4); padding: var(--space-3) var(--space-4); border: 2px solid var(--line-strong); border-radius: var(--radius); background: var(--quiet); font-weight: var(--weight-semibold); cursor: pointer; }
	.section-agree input { width: 1.25rem; height: 1.25rem; flex: none; accent-color: var(--ok); }
	.section-agree.is-ticked { border-color: var(--ok); background: var(--ok-bg); color: var(--ok); }
	.section-agree.has-error { border-color: var(--err); }
	.sign-card { margin-top: var(--stack-gap); }
	.progress { margin: var(--space-4) 0; font-weight: var(--weight-semibold); }
	@media (max-width: 40rem) { .progress { line-height: 2.2; } } /* the links in it are pressed with a thumb */
	.progress a { margin-left: var(--space-1); }
	.sign-btn { width: 100%; justify-content: center; }
	@media (min-width: 40rem) { .sign-btn { width: auto; } }
	/* A phone: the text takes the whole width. */
	@media (max-width: 40rem) {
		.section { padding: var(--space-4); }
	}
</style>
