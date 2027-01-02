<script lang="ts">
	// What the last import did, and taking it back.
	import { enhance } from '$lib/enhance';
	import { page } from '$app/state';
	import { busy } from '$lib/busy';
	import Icon from '$lib/components/Icon.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import { whenText } from '$lib/format';
	import { n, rowsText } from './words';
	import type { PageProps } from './$types';
	let { data }: Pick<PageProps, 'data'> = $props();
	const spec = $derived(data.spec);
	const titleOf = (k: string) => data.sheets.find((s) => s.key === k)?.title ?? k;
	const undone = $derived(page.url.searchParams.has('removed'));
	const q = (k: string) => Number(page.url.searchParams.get(k) ?? 0);
	const listHref = (k: string) => (data.listOf as Record<string, string>)[k] ?? '/admin';
</script>

{#if data.done}
	<Notice tone={undone ? 'info' : 'ok'} focus>
		{#if undone}
			<h2>Import undone.</h2>
			<p>{n(q('removed'), 'record')} taken off and {n(q('restored'), 'value')} put back.{#if q('kept')}{' '}{n(q('kept'), 'record')} stayed as {q('kept') === 1 ? 'it is' : 'they are'}: used or changed since.{/if}</p>
		{:else if data.done.undone_at}
			<p>This import was undone {whenText(data.done.undone_at)}.</p>
		{:else}
			<h2>Imported.</h2>
			<p>{titleOf(data.done.sheet)}: {data.done.pieces ? [data.done.added > data.done.pieces ? n(data.done.added - data.done.pieces, spec.one, spec.many) : '', n(data.done.pieces, 'counted piece')].filter(Boolean).join(' and ') : n(data.done.added, spec.one, spec.many)} added and {n(data.done.changed, 'row')} changed.{#if data.done.skipped}{' '}Left out: {data.leftRows.length ? rowsText(data.leftRows, false, 20) : n(data.done.skipped, 'row')}{data.leftRows.length && data.done.skipped > data.leftRows.length ? ` and ${data.done.skipped - data.leftRows.length} more` : ''}.{/if}</p>
			{#if data.donePictures}
				{@const p = data.donePictures}
				{#if p.done + p.going}<p>{[p.done ? `${n(p.done, 'picture')} fetched` : '', p.going ? `${n(p.going, 'picture')} on ${p.going === 1 ? 'its' : 'their'} way, a few at a time` : ''].filter(Boolean).join(', ')}.</p>{/if}
				{#if p.held.length || p.failed}<p>{[
					p.held.length ? `${n(p.held.reduce((a, h) => a + h.n, 0), 'picture')} waiting for ${p.held.length === 1 ? p.held[0].site : `${p.held.length} sites`} to be allowed` : '',
					p.failed ? `${n(p.failed, 'picture')} couldn’t be fetched` : ''
				].filter(Boolean).join(', and ')}. {#if data.isAdmin}<a href="/admin/settings/pictures">See the pictures from links</a>{/if}</p>{/if}
			{/if}
			<p class="next">
				<a class="btn" href={data.done.pieces && data.done.added <= data.done.pieces ? '/admin/models' : listHref(data.done.sheet)}>See the {data.done.pieces && data.done.added <= data.done.pieces ? 'models' : titleOf(data.done.sheet).toLowerCase()}</a>
				{#if (data.done.sheet === 'items' && data.done.added > data.done.pieces) || data.done.sheet === 'kits'}<a class="btn quiet" href="/admin/labels"><Icon name="print" />Print their labels</a>{/if}
				{#if data.done.left && data.isAdmin}<a class="btn quiet" href="/admin/sheets/left-out/{data.done.id}" download><Icon name="import" />Download the rows left out</a>{/if}
			</p>
			{#if data.done.left && data.isAdmin}<p class="hint">Fix the rows left out and check only that file. {data.done.sheet === 'borrowers' || data.done.sheet === 'bookings' ? 'Checking the whole file again is safe for rows that name someone by email or id; a row added without one would be added a second time.' : 'Checking the whole file again is safe for rows with a code; a new row without one would be added a second time.'}</p>{/if}
			{#if data.isAdmin}<form method="POST" action={`?sheet=${data.sheet}&/undo`} use:enhance={busy} class="undo">
				<input type="hidden" name="import" value={data.done.id} />
				<input type="hidden" name="sheet" value={data.done.sheet} />
				<b>Not right?</b>
				<label class="choice" for="sure-{data.done.id}"><input type="checkbox" id="sure-{data.done.id}" name="sure" value="yes" required /> Yes, undo it</label>
				<button class="btn quiet">Undo this import</button>
				<span class="hint">For 24 hours. It puts back what it changed and takes off what it added, unless someone used or changed it since.</span>
			</form>{/if}
		{/if}
	</Notice>
{/if}

<style>
	.undo { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; margin-top: var(--space-3); }
	.next { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; }
	@media (max-width: 40rem) {
		:global(.page-head.sheets-head + .sub) { display: none; }
	}
	/* A phone on its side (a short screen): the counts and Apply on one line, so Apply is on the first screen after a
	   check, and the header's line dropped as on an upright phone. */
	@media (max-height: 30rem) {
		:global(.page-head.sheets-head + .sub) { display: none; }
	}
</style>
