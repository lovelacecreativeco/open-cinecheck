<script lang="ts">
	// What the design is called, what it is for, whether it prints by itself, and what else can be done with it.
	import ConfirmDialog from '$lib/components/ui/ConfirmDialog.svelte';
	import Fold from '$lib/components/ui/Fold.svelte';
	import { DESIGN_KINDS, DESIGN_NAME_MAX, kindWords, type DesignKind } from '$lib/label-kinds';
	import type { PageProps } from './$types';
	let { data, form, query, was, wrong, kind = $bindable() }: Pick<PageProps, 'data'> & { kind: DesignKind; form: string; query: string; was: { name: string; kind: DesignKind; isDefault: boolean }; wrong?: string } = $props();
	const now = $derived(data.designs.find((d) => d.isDefault && d.kind === kind && d.id !== data.open.id));
</script>

<Fold title="Name and use" id="label-editor-save" remember open force={!!wrong}>
	<div class="field"><label for="design-name">Name</label><input id="design-name" name="name" {form} required maxlength={DESIGN_NAME_MAX} defaultValue={was.name} aria-invalid={wrong === 'name' || undefined} /></div>
	<div class="field"><label for="design-kind">For</label>
		<select id="design-kind" name="kind" {form} bind:value={kind}>{#each Object.entries(DESIGN_KINDS) as [k, v] (k)}<option value={k} selected={was.kind === k}>{v}</option>{/each}</select></div>
	<label class="choice" for="design-default"><input type="checkbox" id="design-default" name="is_default" {form} defaultChecked={was.isDefault} /><span>Prints by itself for {kindWords(kind)} on {data.stock.name}{#if now}{' '}<span class="hint">(in place of {now.name})</span>{/if}</span></label>
	<p class="acts">
		<button class="btn" {form}>Save</button>
		{#if data.open.id}<button class="btn quiet" {form} name="as" value="new">Save as a new design</button>{/if}
	</p>
	{#if data.open.id}
		<div class="acts">
			<form method="POST" action="?{query}&/copy"><button class="btn quiet small">Make a copy</button></form>
			<ConfirmDialog action="?{query}&/remove" trigger="Delete" title="Delete {data.open.name}?" confirm="Delete the design" small quiet>
				<p>{data.instead ? `It prints by itself for ${kindWords(data.open.kind)}. ${data.instead === 'the built-in layout' ? 'The built-in layout prints' : `${data.instead} prints`} in its place.` : 'It prints nothing by itself.'} Labels already on your gear keep scanning. This can’t be undone.</p>
			</ConfirmDialog>
		</div>
	{/if}
</Fold>

<style>
	.acts { display: flex; flex-wrap: wrap; gap: var(--space-2); margin: var(--space-3) 0 0; }
	form { margin: 0; }
	.field + .field, .field + .choice { margin-top: var(--space-3); }
</style>
