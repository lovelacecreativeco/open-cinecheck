<script lang="ts">
	// A new workflow: a name if you have one, and what starts it. Choosing that makes it, so looking here leaves nothing behind.
	import { at } from '$lib/addresses';
	import Icon from '$lib/components/Icon.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const kinds = $derived(data.kinds as Array<{ kind: string; label: string; does: string; icon: string }>), was = $derived((form?.values as { name?: string } | undefined)?.name ?? '');
</script>

<PageHeader title="New workflow" back={{ href: at('/p/workflows'), label: 'Workflows' }}>{#snippet actions()}<a class="btn quiet" href={at('/p/workflows/templates')}>Or take one that is ready to use</a>{/snippet}</PageHeader>
{#if form?.message}<Notice tone="error" focus>{form.message}</Notice>{/if}
<form method="POST" action="?/make" class="card">
	<div class="field"><label for="name">Its name (optional)</label><input type="text" id="name" name="name" value={was} maxlength="100" autocomplete="off" placeholder="Like: Write to everybody who is late" /></div>
	<fieldset><legend>What starts it?</legend>
		<ul>{#each kinds as k (k.kind)}<li><button name="kind" value={k.kind}><span class="sign"><Icon name={k.icon as 'bolt'} /></span><span><strong>{k.label}</strong><span class="why">{k.does}</span></span></button></li>{/each}</ul></fieldset>
</form>

<style>
	fieldset { margin: 0; padding: 0; border: 0; min-width: 0; }
	legend { padding: 0; margin-bottom: var(--space-2); font-weight: var(--weight-semibold); }
	ul { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 20rem), 1fr)); gap: var(--space-2); list-style: none; margin: 0; padding: 0; }
	li { display: flex; }
	button { display: flex; align-items: flex-start; gap: var(--space-3); width: 100%; min-height: var(--target); padding: var(--space-3); border: 1px solid var(--card-line); border-radius: var(--radius-card); background: var(--panel); box-shadow: var(--card-shadow); color: var(--text); font: inherit; text-align: left; cursor: pointer; }
	button:hover { background: var(--hover); border-color: var(--line-strong); }
	.sign { display: grid; place-items: center; flex: none; width: 2.25rem; height: 2.25rem; border-radius: var(--radius); background: var(--quiet); }
	.why { display: block; color: var(--muted); font-size: var(--text-sm); }
</style>
