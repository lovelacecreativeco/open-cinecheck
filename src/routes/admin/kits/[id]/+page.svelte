<script lang="ts">
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Icon from '$lib/components/Icon.svelte';
	import RecordParts from '$lib/components/RecordParts.svelte';
	import OtherCodes from '$lib/components/OtherCodes.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import KitWaits from '$lib/components/KitWaits.svelte';
	import KitCheckLine from '$lib/components/KitCheckLine.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Fold from '$lib/components/ui/Fold.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import FactGrid from '$lib/components/ui/FactGrid.svelte';
	import Fact from '$lib/components/ui/Fact.svelte';
	import Thumb from '$lib/components/ui/Thumb.svelte';
	import CategoryTag from '$lib/components/ui/CategoryTag.svelte';
	let { data, form } = $props();
	const k = $derived(data.kit);
	const main = $derived(data.look.mainItemId);
	/** Where the kit is kept: where most of its pieces are. `apart` counts the ones filed somewhere else. */
	const here = $derived(data.shelves[0]?.name ?? ''), apart = $derived(data.shelves.slice(1).reduce((n, x) => n + x.pieces, 0));
	const typed = $derived(form && 'typed' in form ? (form.typed as Record<'name' | 'location' | 'codes' | 'status', string>) : null);
	const bad = (field: string) => (form && 'field' in form && form.field === field ? form.message : null);
	// The piece scanned is in another kit: one press moves it here.
	const move = $derived(form && 'move' in form ? (form.move as { code: string; what: string; kit: string }) : null);
</script>

<svelte:head><title>{k.name} • {data.program.name}</title></svelte:head>

<PageHeader title={k.name} crumbs={[{ href: '/admin/kits', label: 'Kits' }]}>
	{#snippet status()}<StatusBadge status={k.status} />{#if data.out}{' '}<StatusBadge status="out" />{/if}{/snippet}
	{#snippet actions()}<a class="btn quiet" href="/admin/labels?kit={k.id}"><Icon name="print" />Print its label</a>{#each data.links as l, n (l.href + n)}<a class="btn quiet" href={l.href}>{l.label}</a>{/each}{/snippet}
</PageHeader>
{#if data.look.picture}
	<img class="kit-picture" src={data.look.picture.src} alt={data.look.picture.alt} width={data.look.picture.w} height={data.look.picture.h} />
{/if}
<FactGrid>
	<Fact label="Label code"><span class="mono">{k.code}</span></Fact>
	<Fact label="Kind"><a href="/admin/kits/models/{k.kit_model_id}">{k.kit_model}</a></Fact>
	<Fact label="Category">{#if data.look.category}<CategoryTag name={data.look.category} />{#if data.look.categoryFrom === 'kind'}{' '}<span class="muted">from {k.kit_model}</span>{/if}{:else}<span class="muted">None</span>{/if}</Fact>
	<Fact label="Items in it">{data.items.length}</Fact>
	<Fact label="Kept at">{#if here}{here}{#if apart}<span class="muted apart">{apart} of its {data.items.length} pieces {apart === 1 ? 'is' : 'are'} filed elsewhere</span>{/if}{:else}<span class="muted">Not set</span>{/if}</Fact>
	{#if data.codes.length}<Fact label="Other codes"><OtherCodes codes={data.codes} /></Fact>{/if}
</FactGrid>
{#if data.created && !form}<Notice tone="ok" focus>Kit added. Scan the items that go in it.</Notice>{/if}
{#if form?.ok}<Notice tone="ok" focus>{form.ok}</Notice>{/if}
{#if move}
	<Notice tone="warn" focus title="{move.what} ({move.code}) is in {move.kit}">
		<p>Move it if it is really in this case now. {move.kit} is then one piece short.</p>
		<form method="POST" action="?/add" use:enhance={busy}>
			<input type="hidden" name="code" value={move.code} /><input type="hidden" name="move" value="yes" />
			<button class="btn quiet">Move it here</button>
		</form>
	</Notice>
{:else if form?.message && form.which !== 'breakUp'}<Notice tone="error" focus>{form.message}</Notice>{/if}
<KitWaits waits={data.waits} />

<Card title="In this kit" headingId="in-h">
	{#if data.check}<div class="check"><KitCheckLine check={data.check} /> <a href="/admin/kits/models/{k.kit_model_id}#contents-h">What it should hold</a></div>{/if}
	{#if data.items.length}
		<p class="muted main-hint">The main item (the lamp head of a light kit) gives the kit its picture and category. Without one, the kit shows its kind’s main model.</p>
		<ul class="members">
			{#each data.items as i (i.id)}
				<li class:main={i.id === main}>
					<span class="what named"><Thumb picture={data.pictures[i.model_id]} category={i.category} /><span><a class="code" href="/admin/items/{i.id}">{i.code}</a> <a href="/admin/models/{i.model_id}">{i.model}</a>{i.serial ? ` • S/N ${i.serial}` : ''}{#if i.id === main}{' '}<span class="pill info">Main item</span>{/if}{#if i.status !== 'in_service'}{' '}<StatusBadge status={i.status} />{/if}</span></span>
					<span class="acts">
						<form method="POST" action="?/main" use:enhance={busy}>
							<input type="hidden" name="item" value={i.id === main ? '' : i.id} />
							<!-- The name read aloud starts with the words on the button (WCAG 2.5.3). -->
							{#if i.id === main}<button class="btn quiet small" aria-label="No main item: {i.model} {i.code} stops being it">No main item</button>
							{:else}<button class="btn quiet small" aria-label="Make it the main item: {i.model} {i.code}">Make it the main item</button>{/if}
						</form>
						{#if !data.out}
							<form method="POST" action="?/remove" use:enhance={busy}>
								<input type="hidden" name="item" value={i.id} />
								<button class="btn quiet small" aria-label="Take out {i.model} {i.code}">Take out</button>
							</form>
						{/if}
					</span>
				</li>
			{/each}
		</ul>
	{:else}<EmptyState inline>Nothing in it yet.</EmptyState>{/if}
</Card>

<div class="grid">
	{#if !data.out}
		<Card title="Put an item in" headingId="add-h">
			<form method="POST" action="?/add" use:enhance={busy} class="scanbox">
				<Field id="code" label="Scan or type the item’s code">
					{#snippet control(a)}<input type="text" name="code" maxlength="200" {...a} autocomplete="off" autocapitalize="characters" spellcheck="false" />{/snippet}
				</Field>
				<button class="btn">Put in</button>
			</form>
		</Card>
	{/if}
	<Card title="About this kit" headingId="about-h">
		{#key [k.name, k.status, here, data.codesText].join('|')}
			<form method="POST" action="?/save" use:enhance={busy}>
				<Field id="kit-name" label="Name" hint="The label holds the code, so a printed label stays good." error={bad('name')}>
					{#snippet control(a)}<input type="text" name="name" {...a} defaultValue={typed?.name ?? k.name} required maxlength="80" />{/snippet}
				</Field>
				{#if data.items.length}
					<Field id="location" label="Location" hint="Put on every item in the kit. A new name makes a new location; empty for none." error={bad('location')}>
						{#snippet control(a)}<input type="text" name="location" {...a} list="places" maxlength="80" autocomplete="off" defaultValue={typed?.location ?? here} />{/snippet}
					</Field>
					<datalist id="places">{#each data.locations as l (l.id)}<option value={l.name}></option>{/each}</datalist>
					{#if apart}<div class="field"><label class="check" for="together"><input type="checkbox" id="together" name="together" value="yes" /> Put the {apart} filed elsewhere there too</label></div>{/if}
				{/if}
				<Field id="kit-codes" label="Other codes" hint="Codes the case also scans as, like an old label. Separate them with commas." error={bad('codes')}>
					{#snippet control(a)}<input type="text" name="codes" {...a} defaultValue={typed?.codes ?? data.codesText} maxlength="1000" autocomplete="off" spellcheck="false" />{/snippet}
				</Field>
				<Field id="status" label="Status" error={bad('status')}>
					{#snippet control(a)}
						<select name="status" {...a}>
							{#each [['in_service', 'In service'], ['maintenance', 'In maintenance'], ['retired', 'Retired'], ['lost', 'Lost']] as [v, l] (v)}<option value={v} selected={(typed?.status ?? k.status) === v}>{l}</option>{/each}
						</select>
					{/snippet}
				</Field>
				<button class="btn">Save</button>
			</form>
		{/key}
	</Card>
</div>

<RecordParts parts={data.parts} {form} />

{#if !data.out && k.status !== 'retired' && data.items.length}
	<Fold title="Break up this kit" id="break-up" tone="danger" note="Its pieces become loose items" open={form?.which === 'breakUp' && !!form.message}>
		{#if form?.which === 'breakUp' && form.message}<Notice tone="error" focus>{form.message}</Notice>{/if}
		<p>For a case that is no longer kept together. {data.items.length === 1 ? 'Its piece is a loose item' : `Its ${data.items.length} pieces are loose items`} again, with the same labels as now, and the kit is retired. Its history stays.</p>
		<form method="POST" action="?/breakUp" use:enhance={busy}>
			<label class="choice" for="sure-break"><input type="checkbox" id="sure-break" name="sure" value="yes" required /> Yes, break up this kit.</label>
			<button class="btn quiet danger">Break it up</button>
		</form>
	</Fold>
{/if}

<style>
	.apart { display: block; font-size: var(--text-meta); }
	.check { margin-bottom: var(--space-3); }
	.members { list-style: none; margin: 0; padding: 0; }
	.members li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2) var(--space-3); padding: var(--space-2) 0; border-bottom: 1px solid var(--line); }
	.members li:last-child { border-bottom: 0; }
	.members .what { min-width: 0; flex: 1 1 18rem; }
	.members .acts { display: flex; flex-wrap: wrap; gap: var(--space-2); }
	.main-hint { margin: 0 0 var(--space-2); font-size: var(--text-meta); }
	.kit-picture { display: block; width: 100%; max-width: 22rem; height: auto; aspect-ratio: 4 / 3; object-fit: contain; background: var(--pic-bg); margin-bottom: var(--space-4); border-radius: var(--radius); border: 1px solid var(--line); }
</style>
