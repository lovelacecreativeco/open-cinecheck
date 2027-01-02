<script lang="ts">
	// The pictures a checked file asks for by their links: which sites they are on, one press to allow one that isn't
	// on the list yet, and the links that can't be used. The rest of the file comes in either way.
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Notice from '$lib/components/ui/Notice.svelte';
	import { n } from './words';
	import type { PageProps } from './$types';
	import type { Plan } from './words';
	let { data, plan, up }: Pick<PageProps, 'data'> & { plan: Plan; up: number } = $props();
	const FIRST = 10;
	const p = $derived(plan.pictures);
	const held = $derived(p?.sites.filter((x) => !x.allowed) ?? []);
	const going = $derived(p?.sites.filter((x) => x.allowed) ?? []);
	const count = (xs: Array<{ n: number }>) => xs.reduce((a, x) => a + x.n, 0);
</script>

{#if p}
<div class="pictures">
	{#if held.length}
		<Notice tone="warn" title={held.length === 1 ? `${held[0].site} isn’t an allowed site yet` : `${held.length} sites aren’t allowed yet`}>
			<p>{n(count(held), 'picture')} {count(held) === 1 ? 'waits' : 'wait'} until you allow {held.length === 1 ? 'it' : 'them'}, now or later on <a href="/admin/settings/pictures">Settings → Pictures from links</a>. Everything else comes in either way.</p>
			<form method="POST" action={`?sheet=${data.sheet}&/allow`} use:enhance={busy}>
				<input type="hidden" name="check" value={plan.check} />
				<input type="hidden" name="sheet" value={data.sheet} />
				{#if held.length === 1}
					<input type="hidden" name="site" value={held[0].site} />
					<button class="btn quiet" data-busy="Allowing…">Allow {held[0].site}</button>
				{:else}
					<fieldset>
						<legend class="visually-hidden">Sites to allow</legend>
						{#each held.slice(0, FIRST) as s, i (s.site)}
							<label class="choice" for="site-{i}"><input type="checkbox" id="site-{i}" name="site" value={s.site} /> <span><b>{s.site}</b> <span class="muted">{n(s.n, 'picture')}</span></span></label>
						{/each}
					</fieldset>
					{#if held.length > FIRST}<p class="hint">And {n(held.length - FIRST, 'more site')}: they are listed in Settings after the import.</p>{/if}
					<button class="btn quiet" data-busy="Allowing…">Allow the ticked sites</button>
				{/if}
			</form>
		</Notice>
	{/if}
	{#if going.length}<p class="hint">{n(count(going), 'picture')} from {going.slice(0, 3).map((x) => x.site).join(', ')}{going.length > 3 ? ` and ${n(going.length - 3, 'more site')}` : ''}, fetched in the background after you apply.</p>{/if}
	{#if p.leftTotal}
		<Notice tone="info" title="{n(p.leftTotal, 'picture link')} can’t be used">
			<ul class="left">{#each p.left.slice(0, 5) as l, i (i)}<li>{plan.list ? 'Line' : 'Row'} {l.line - up}: “{l.said}” {l.why}.</li>{/each}</ul>
			<p>{p.leftTotal > 5 ? `And ${n(p.leftTotal - 5, 'more')}. ` : ''}{p.leftTotal === 1 ? 'Its row comes in without it.' : 'Their rows come in without them.'}</p>
		</Notice>
	{/if}
</div>
{/if}

<style>
	.pictures { display: grid; gap: var(--space-3); margin-bottom: var(--space-3); }
	.pictures > :global(*) { margin: 0; }
	fieldset { border: 0; margin: 0 0 var(--space-3); padding: 0; }
	.choice { overflow-wrap: anywhere; }
	.left { margin: 0 0 var(--space-2); padding-left: var(--space-5); overflow-wrap: anywhere; }
</style>
