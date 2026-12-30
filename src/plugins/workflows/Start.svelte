<script lang="ts">
	// Starting a workflow by hand: what it asks first, and one button.
	import { at } from '$lib/addresses';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const d = $derived(
		data as {
			title: string; id: number; name: string; about: string; asks: Array<{ key: string; label: string; type: string; required: boolean }>;
			kind: string; record: number | null; press: string; wrong: boolean; up: { label: string; href: string }
		}
	);
	const values = $derived((form?.values ?? {}) as Record<string, string>), wrong = $derived(Object.keys((form?.errors ?? {}) as object)[0] ?? '');
</script>

<PageHeader title={d.name} back={{ href: at(d.up.href), label: d.up.label }} subtitle={d.about || undefined} />
{#if form?.message}<Notice tone="error" focus>{form.message}</Notice>{/if}
{#if d.wrong}<Notice tone="info">Start this one from the page of the record it is about.</Notice>
{:else}
	<form method="POST" action="?/start&id={d.id}{d.kind ? `&kind=${d.kind}&about=${d.record}` : ''}" class="start">
		<input type="hidden" name="id" value={d.id} /><input type="hidden" name="press" value={d.press} />{#if d.kind}<input type="hidden" name="kind" value={d.kind} /><input type="hidden" name="about" value={d.record} />{/if}
		{#each d.asks as a (a.key)}{@const id = `f-${a.key}`}
			<div class="field"><label for={id}>{a.label}{a.required || a.type === 'yesno' ? '' : ' (optional)'}</label>
				{#if a.type === 'yesno'}<select {id} name="f.{a.key}"><option value="no">No</option><option value="yes" selected={values[a.key] === 'yes'}>Yes</option></select>
				{:else if a.type === 'long'}<textarea {id} name="f.{a.key}" rows="4" value={values[a.key] ?? ''}></textarea>
				{:else}<input {id} type={a.type === 'number' ? 'number' : a.type === 'day' ? 'date' : 'text'} step="any" name="f.{a.key}" value={values[a.key] ?? ''} aria-invalid={wrong === a.key || undefined} aria-describedby={wrong === a.key ? `${id}-no` : undefined} />{/if}
				{#if wrong === a.key}<p class="field-error" id="{id}-no">{form?.message}</p>{/if}</div>
		{/each}
		<button class="btn">Start it</button>
	</form>
{/if}

<style>.start { max-width: 32rem; }</style>
