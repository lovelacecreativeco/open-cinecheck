<script lang="ts">
	// One dashboard: the days over it, its widgets, and, for whoever may change it, the tools to arrange, name and share it.
	import { enhance } from '$lib/enhance';
	import { applyAction } from '$app/forms';
	import { refreshAll } from '$app/navigation';
	import { page } from '$app/state';
	import type { SubmitFunction } from '$app/forms';
	import { at } from '$lib/addresses';
	import type { PlacedWidget } from '$lib/server/widgets';
	import type { Place } from '$lib/widgets';
	import HomeGrid from '$lib/components/HomeGrid.svelte';
	import OverPage from '$lib/components/OverPage.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import ConfirmDialog from '$lib/components/ui/ConfirmDialog.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Tabs from '$lib/components/ui/Tabs.svelte';
	import type { Asking } from './asking.ts';
	import type { BoardHead } from './boards.ts';
	import AddFigure from './AddFigure.svelte';
	import Bar from './Bar.svelte';
	import More from './More.svelte';
	type Choice = { value: string; label: string };
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const d = $derived(
		data as {
			barred: boolean; gone: boolean; board: BoardHead; first: string; list: BoardHead[]; widgets: PlacedWidget[]; asking: Asking;
			spans: []; edit: string; admin: boolean; usual: { spans: Choice[]; was: Choice[] };
			kinds: Array<{ key: string; title: string; about: string; icon: string; section: string; of: string }>
		}
	);
	const b = $derived(d.board);
	const here = (more: Record<string, string> = {}) => `?${new URLSearchParams({ board: b.key, ...Object.fromEntries(new URLSearchParams(d.asking.query)), ...more })}`;
	const act = (name: string, more: Record<string, string> = {}) => `?/${name}&${here(more).slice(1)}`;
	const place = $derived<Place>({ from: at('/p/dashboards/files/widget.json') + here(), all: here({ charts: 'all' }), edit: here({ edit: '1' }), act: act('arrange', d.edit ? { edit: d.edit } : {}) });
	const file = (ext: string) => at(`/p/dashboards/files/report.${ext}`) + here();
	const quiet: SubmitFunction = () => async ({ result }) => {
		if (result.type === 'success') { await applyAction({ type: 'success', status: 200, location: location.pathname }); await refreshAll(); } else await applyAction(result);
	};
	const KIND = { mine: 'Only you see it.', shared: 'Everybody who may see reports sees it. A figure somebody’s role can’t see is left out for them.', made: '' };
</script>

{#if d.barred}
	<PageHeader title="Dashboards" />
	<EmptyState title="Dashboards aren’t open to your role">An administrator can allow them under Settings → Staff, on your role.</EmptyState>
{:else}
<PageHeader title={d.edit ? `Edit ${b.name}` : b.name}>
	{#snippet sub()}{#if d.edit}Drag a widget by its handle, or pull its right edge to change its width. It is saved as you go.{:else}{b.about || KIND[b.shared ? 'shared' : 'mine']}{/if}{/snippet}
	{#snippet actions()}
		{#if d.edit}
			<a class="btn quiet" href={here({ edit: 'add' })} data-sveltekit-reset="false"><Icon name="plus" />Add a figure</a><a class="btn" href={here()}>Done</a>
		{:else}
			{#if b.may}<a class="btn quiet" href={here({ edit: '1' })}><Icon name="settings" />Edit</a>{:else}<form method="POST" action="?/new" use:enhance><input type="hidden" name="from" value={b.key} /><button class="btn quiet"><Icon name="copy" />Make it mine</button></form>{/if}
			<form method="POST" action="?/new" use:enhance><button class="btn quiet"><Icon name="plus" />New dashboard</button></form>
			<More>
				<li><a href={file('pdf')} download data-sveltekit-reload><Icon name="doc" />Download as a PDF</a></li>
				<li><a href={file('csv')} download data-sveltekit-reload><Icon name="doc" />Download as a CSV</a></li>
				{#if d.first !== b.key}<li><form method="POST" action={act('open')} use:enhance><input type="hidden" name="board" value={b.key} /><button><Icon name="star" />Open this one first</button></form></li>{/if}
				{#if b.may}<li><form method="POST" action="?/new" use:enhance><input type="hidden" name="from" value={b.key} /><button><Icon name="copy" />Make a copy</button></form></li>{/if}
				{#if d.admin && b.shared}<li><a href={at(`/p/dashboards/tracking?report=board/${b.key}#new-send`)}><Icon name="mail" />Send it regularly</a></li>{/if}
			</More>
		{/if}
	{/snippet}
</PageHeader>

{#if form?.message}<Notice tone={form.ok === false ? 'error' : 'ok'} focus>{form.message}</Notice>{/if}
{#if d.gone}<Notice tone="info">That dashboard isn’t here any more, or it isn’t shared with you.</Notice>{/if}

{#if !d.edit}
	<div class="boards"><Tabs label="Dashboards" variant="filter" tabs={d.list.map((x) => ({ href: `?board=${x.key}`, label: x.name, current: x.key === b.key }))} /></div>
	{#key `${b.key}/${d.asking.query}`}<Bar asking={d.asking} spans={d.spans} keep={{ board: b.key }} usual={{ span: b.span, was: b.was }} />{/key}
{/if}

{#if d.widgets.length}
	<HomeGrid widgets={d.widgets} editing={!!d.edit} {quiet} {place} fixed={!b.may} />
{:else}
	<EmptyState title="Nothing is on it yet">Add figures, charts and lists from any of the reports.{#snippet action()}{#if b.may}<a class="btn" href={here({ edit: 'add' })}>Add a figure</a>{/if}{/snippet}</EmptyState>
{/if}

{#if d.edit}
	<Card title="This dashboard" headingId="about-h">
		<form method="POST" action={act('save', { edit: '1' })} use:enhance>
			<input type="hidden" name="board" value={b.key} />
			<div class="fields-grid">
				<div class="field"><label for="d-name">Name</label><input id="d-name" name="name" value={b.name} maxlength="80" required /></div>
				<div class="field"><label for="d-about">What it is for <span class="muted">(optional)</span></label><input id="d-about" name="about" value={b.about} maxlength="300" /></div>
				<div class="field"><label for="d-span">Days it starts from</label><select id="d-span" name="span">{#each d.usual.spans as o (o.value)}<option value={o.value} selected={o.value === b.span}>{o.label}</option>{/each}</select></div>
				<div class="field"><label for="d-was">Held against</label><select id="d-was" name="was">{#each d.usual.was as o (o.value)}<option value={o.value} selected={o.value === b.was}>{o.label}</option>{/each}</select></div>
			</div>
			<p><label class="check"><input type="checkbox" name="shared" value="yes" checked={b.shared} /> Share it with everybody who may see reports</label></p>
			{#if d.admin}<p><label class="check"><input type="checkbox" name="first" value="yes" checked={b.first} /> Open it first for everybody who hasn’t chosen their own</label></p>{/if}
			<p class="actions"><button class="btn">Save</button></p>
		</form>
		<ConfirmDialog action={act('remove')} title="Delete {b.name}?" trigger="Delete this dashboard" confirm="Delete it" danger quiet small><p>The page goes{b.shared ? ', for everybody it is shared with' : ''}. The numbers belong to the reports and stay.</p>{#snippet fields()}<input type="hidden" name="board" value={b.key} />{/snippet}</ConfirmDialog>
	</Card>
	{#if d.edit === 'add'}
		<OverPage title="Add to {b.name}" done={here({ edit: '1' })}>
			{#if form?.message}<Notice tone="error">{form.message}</Notice>{/if}
			<AddFigure kinds={d.kinds} {place} board={b.key} section={page.url.searchParams.get('section') ?? ''} q={page.url.searchParams.get('q') ?? ''} {quiet} />
		</OverPage>
	{/if}
{/if}
{/if}

<style>
	.boards { margin-bottom: var(--space-3); }
	.check { display: inline-flex; gap: var(--space-2); align-items: center; font-weight: var(--weight-regular); }
</style>
