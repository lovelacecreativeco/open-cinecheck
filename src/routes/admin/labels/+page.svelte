<script lang="ts">
	import '$lib/styles/label-fonts.css';
	import LabelPicture from '$lib/components/LabelPicture.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import { lower } from '$lib/terms';
	import LongMenu from '$lib/components/LongMenu.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import { can } from '$lib/permissions';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import { moreId } from '$lib/more';
	import { enhance } from '$app/forms';
	import { whenText } from '$lib/format';
	let { data, form } = $props();
	/** Only an administrator can bring a spreadsheet in: nobody else is sent to a page that says no. */
	const mayImport = $derived(can(data.staff, 'settings'));
	const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
	const scopeWords = $derived(
		data.scope.kind === 'all'
			? 'every item and kit'
			: data.scope.kind === 'waiting'
				? 'the print list'
				: data.scope.kind === 'blank' ? 'blank, for new gear'
				: data.scope.kind === 'items'
					? `the ${count(data.scope.ids.length, 'item')} you picked`
				: data.scope.kind === 'picked'
					? `the ${count(data.scope.kits.length, 'kit')}${data.scope.items.length ? ` and ${count(data.scope.items.length, 'item')}` : ''} you picked`
					: data.scope.kind === 'kits' ? 'every kit' : data.scope.kind === 'model' ? `every ${data.named}` : data.scope.kind === 'kit' ? `the kit ${data.named} and what’s in it` : `item ${data.named}`
	);
	const keep = $derived([...new URLSearchParams(data.query)].filter(([k]) => ['model', 'item', 'kit', 'kits', 'ids', 'blank'].includes(k)));
	const sheets = $derived(Math.ceil(data.count / data.stock.perPage));
	/** The labels that were chosen, as an address carries them. */
	const chosen = $derived([...keep, ...(data.scope.kind === 'kits' || data.scope.kind === 'waiting' ? [['what', data.scope.kind]] : [])] as Array<[string, string]>);
	/** The same for the designer, which prints them once: there “every label” has to be said. */
	const toDesign = (more: Record<string, string>) => link({ ...(data.scope.kind === 'all' ? { what: 'all' } : {}), ...more });
	const link = (more: Record<string, string>) => new URLSearchParams([...chosen, ...Object.entries(more)]).toString();
	const lostWords = (n: number) => (n === data.count ? (n === 1 ? 'This label doesn’t fit' : `None of the ${n} labels fit`) : `${n} of ${data.count} labels ${n === 1 ? 'doesn’t' : 'don’t'} fit`);
</script>

<svelte:head><title>Labels • {data.program.name}</title></svelte:head>

<PageHeader title="Print labels" subtitle="Print at 100% (actual size), not “fit to page”.">
	{#snippet actions()}<a class="btn quiet" href="/admin/labels/design?{link({ format: data.stock.id })}">Design labels</a>{/snippet}
</PageHeader>

{#if form?.message}<Notice tone={'ok' in form && form.ok ? 'ok' : 'error'} focus>{form.message}</Notice>
{:else if data.made}<Notice tone="ok" focus>{data.count} blank {data.count === 1 ? 'label is' : 'labels are'} made. Print them below.</Notice>{/if}
{#if data.missed}<Notice tone="error" focus>{data.missed}</Notice>{/if}
{#if data.waiting.waiting && data.scope.kind !== 'waiting'}
	<Notice tone="info" title="{data.waiting.waiting} {data.waiting.waiting === 1 ? 'label is' : 'labels are'} waiting to be printed">{data.waiting.fresh === data.waiting.waiting ? 'For new gear.' : data.waiting.fresh ? `${data.waiting.fresh} for new gear, the rest to print again.` : 'To print again.'} <a href="/admin/labels?what=waiting">See the print list</a></Notice>
{/if}

<section class="card" aria-labelledby="dl-h">
	<h2 id="dl-h">{data.count} {data.count === 1 ? 'label' : 'labels'}: {scopeWords}</h2>
	{#if data.count === 0 && data.scope.kind === 'waiting'}
		<EmptyState plain title="Every label is printed">New {lower(data.terms.gear)} joins this list by itself. To print a worn label again, press “Print its label” on its page.</EmptyState>
	{:else if data.count === 0 && data.scope.kind === 'blank'}
		<EmptyState plain title="All of these are on gear now">Make new ones below.</EmptyState>
	{:else if data.count === 0}
		<EmptyState plain title="Nothing to print yet">
			{mayImport ? 'Import' : 'Add'} your {lower(data.terms.gear)} first, and every item gets a code.
			{#snippet action()}{#if mayImport}<a class="btn" href="/admin/sheets?sheet=items"><Icon name="import" />Import {lower(data.terms.gear)}</a>{:else}<a class="btn" href="/admin/models">Add a model</a>{/if}{/snippet}
		</EmptyState>
	{:else}
		{#if data.scope.kind === 'items' || data.scope.kind === 'picked'}
			<form method="GET" class="add">
				{#each chosen as [k, v], i (k + i)}<input type="hidden" name={k} value={v} />{/each}
				<input type="hidden" name="format" value={data.stock.id} />
				<label for="add">Add another: scan or type a code, or a kit’s name</label>
				<div><input id="add" name="add" required maxlength="120" autocomplete="off" list="kit-names" /><button class="btn quiet">Add</button></div>
				<datalist id="kit-names">{#each data.kits as k, i (i)}<option value={k}></option>{/each}</datalist>
			</form>
		{/if}
		<h3 id="stock-h">Label stock</h3>
		<nav class="stocks" aria-labelledby="stock-h">
			{#each data.formats as f (f.k)}<a href="/admin/labels?{link({ format: f.k })}" data-sveltekit-noscroll aria-current={f.k === data.stock.id ? 'true' : undefined}>{f.label}</a>{/each}
		</nav>
		{#if data.manage.length}<p class="hint manage">{#each data.manage as m (m.href)}<a href={m.href}>{m.label}</a>{/each}</p>{/if}
		{#key data.query + data.stock.id}
		<form method="GET" action="/admin/labels.pdf">
			{#each chosen as [k, v], i (k + i)}<input type="hidden" name={k} value={v} />{/each}
			<input type="hidden" name="format" value={data.stock.id} />
			{#if data.stock.perPage > 1}
				<div class="field used-field">
					<label for="skip">Labels already used {data.stock.sheet ? 'on the first sheet' : 'in the first row'}</label>
					<p class="hint" id="skip-hint">For a {data.stock.sheet ? 'sheet' : 'row'} with some peeled off: printing starts after them. Leave 0 {data.stock.sheet ? 'for a new sheet' : 'when the row is whole'}.</p>
					<input type="number" id="skip" name="skip" min="0" max={data.stock.perPage - 1} defaultValue="0" aria-describedby="skip-hint" />
				</div>
			{/if}
			<h3>How they look</h3>
			<p class="hint">Your own labels, drawn as they print{data.stock.sheet ? `, on ${sheets} ${sheets === 1 ? 'sheet' : 'sheets'}` : ''}. Press one to get the PDF{data.stock.page ? `, and print it at 100% with the printer set to ${data.stock.page}` : ''}.</p>
			<ul class="cards">
				{#each data.cards as c, i (c.value)}
					<li>
						<button class="pick" name="design" value={c.value} disabled={!!c.refused} aria-describedby="card-{i}">
							<span class="pics">
								{#each c.pictures as p (p.code)}
									{#if p.ops}<LabelPicture ops={p.ops} qr={p.qr} w={data.stock.w} h={data.stock.h} look={data.look} title="The label of {p.code}" />
									{:else}<img src="/admin/labels/sample.svg?{link({ format: data.stock.id, code: p.code })}" alt="The label of {p.code}" width="240" height={Math.round((240 * data.stock.h) / data.stock.w)} />{/if}
								{/each}
							</span>
							<span class="go"><Icon name="print" />{#if i === 0}Print the usual way{:else}<span class="visually-hidden">Print with </span>{c.name}{/if}</span>
						</button>
						<div id="card-{i}" class="about">
							<p class="hint">{c.about}{#if data.mayChange}{#each c.designs as d (d.id)}{' '}<a href="/admin/labels/design?{toDesign({ format: data.stock.id, design: String(d.id) })}">Change{#if c.designs.length > 1}{' '}{d.name}{:else}<span class="visually-hidden">{' '}{d.name}</span>{/if}</a>{/each}{/if}</p>
							{#if c.refused}<p><StatusBadge tone="danger">Can’t be scanned</StatusBadge> {c.refused}</p>
							{:else if c.lost.n}
								<p><StatusBadge tone={c.lost.bad ? 'danger' : 'warn'}>{lostWords(c.lost.n)}</StatusBadge></p>
								<ul class="lost">{#each c.lost.lines as l (l.code)}<li><span class="code">{l.code}</span> loses {l.words}.</li>{/each}{#if c.lost.n > c.lost.lines.length}<li>And {c.lost.n - c.lost.lines.length} more.</li>{/if}</ul>
							{/if}
						</div>
						{#if c.fitted}<button class="btn quiet small" name="design" value={c.fitted.value}>Print with smaller letters<span class="visually-hidden">: {c.name}</span>{c.fitted.left ? ` (${c.fitted.left} still ${c.fitted.left === 1 ? 'doesn’t' : 'don’t'} fit)` : ''}</button>{/if}
					</li>
				{/each}
			</ul>
		</form>
		{/key}
		{#if data.scope.kind === 'waiting'}<p class="hint after">Printing takes them off the print list. If the sheet jams, press “Print them again” below.</p>{/if}
		{#if data.scope.kind === 'blank'}<p class="hint after">Stick one on as you unpack. Then scan them on the model’s page under Add items, or in the box for a kit you make. Until then, scanning it says it is blank.</p>{/if}
		{#if !['all', 'waiting', 'blank'].includes(data.scope.kind)}
			<form method="POST" action="?/add" use:enhance class="later">
				{#each keep as [k, v], i (k + i)}<input type="hidden" name={k} value={v} />{/each}
				{#if data.scope.kind === 'kits'}<input type="hidden" name="what" value="kits" />{/if}
				<button class="btn quiet">Print later: put on the print list</button>
			</form>
		{/if}
		{#if data.first}<p class="next-step">Labels on? <a href="/admin/borrowers/new?then=book">Next: add a {data.terms.borrower.toLowerCase()} and check something out</a></p>{/if}
	{/if}
</section>

{#if data.list?.rows.length}
	<section class="card" aria-labelledby="pl-h">
		<h2 id="pl-h">On the print list</h2>
		<p class="hint">New gear joins by itself. Add a worn label from “Print its label” on the item’s page.</p>
		<ul class="waiting">
			{#each data.list.rows as l, i (l.kind + l.id)}
				<li id={moreId(i, data.list.more)}>
					<span class="what"><a href="/admin/{l.kind === 'kit' ? 'kits' : 'items'}/{l.id}">{l.name}</a> <span class="code">{l.code}</span></span>
					<span class="muted">{l.kind === 'kit' ? 'Kit, ' : ''}{l.why === 'new' ? 'new' : 'print again'}, {whenText(l.added_at)}{l.by ? `, ${l.by}` : ''}</span>
					<form method="POST" action="?/drop&what=waiting" use:enhance><input type="hidden" name={l.kind} value={l.id} /><button class="btn quiet small">Take off<span class="visually-hidden"> {l.name} {l.code}</span></button></form>
				</li>
			{/each}
		</ul>
		<ShowMore more={data.list.more} many="labels" />
		<form method="POST" action="?/drop&what=waiting" use:enhance class="all">
			<label class="choice" for="all"><input type="checkbox" id="all" name="all" value="yes" required /><span>All {data.waiting.waiting} are printed already, or not needed</span></label>
			<button class="btn quiet">Empty the print list</button>
		</form>
	</section>
{/if}

{#if data.lately.length && (data.scope.kind === 'all' || data.scope.kind === 'waiting')}
	<section class="card" aria-labelledby="lp-h">
		<h2 id="lp-h">Printed lately</h2>
		<ul class="waiting">
			{#each data.lately as p (p.at)}
				<li><span class="what">{p.n} {p.n === 1 ? 'label' : 'labels'}</span> <span class="muted">{whenText(p.at)}</span>
					<form method="POST" action="?/back&what=waiting" use:enhance><input type="hidden" name="at" value={p.at} /><button class="btn quiet small">Print them again<span class="visually-hidden">: the {p.n} from {whenText(p.at)}</span></button></form>
				</li>
			{/each}
		</ul>
	</section>
{/if}

{#if ['all', 'waiting', 'blank'].includes(data.scope.kind)}
	<section class="card" aria-labelledby="bl-h">
		<h2 id="bl-h">Blank labels</h2>
		<p class="hint">For a delivery you want to label before it is in the list: print a sheet, stick them on, then scan each one when you add the {lower(data.terms.gear)}.</p>
		<form method="POST" action="?/blank" class="blank">
			<div class="field"><label for="many">How many</label><input type="number" id="many" name="many" min="1" max="300" required defaultValue="30" /></div>
			<button class="btn quiet">Make blank labels</button>
		</form>
		{#if data.blanks.length}
			<ul class="waiting">
				{#each data.blanks as b (b.at)}
					<li><span class="what">{b.left} not on anything yet</span> <span class="muted">made {whenText(b.at)}</span>
						<a href="/admin/labels?blank={b.at}">Print<span class="visually-hidden"> those from {whenText(b.at)}</span></a>
						<form method="POST" action="?/dropBlank" use:enhance><input type="hidden" name="at" value={b.at} /><button class="btn quiet small">Throw away<span class="visually-hidden"> those from {whenText(b.at)}</span></button></form>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
{/if}

{#if data.scope.kind === 'all' || data.scope.kind === 'kits'}
	{#key data.query}
		<form method="GET" class="card" aria-labelledby="set-h">
			<h2 id="set-h">Print a different set</h2>
			<div class="row">
			<div class="field">
				<label for="what">Which labels</label>
				<select id="what" name="what">
					<option value="" selected={data.scope.kind === 'all'}>Every item and kit</option>
					<option value="kits" selected={data.scope.kind === 'kits'}>Kits only</option>
				</select>
			</div>
			<div class="field">
				<label for="model">Or one model</label>
				<LongMenu id="model" name="model" what="models" empty="Every model" groups={[{ options: data.models.map((m) => ({ value: m.id, label: m.name })) }]} />
			</div>
			<div class="field"><button class="btn quiet">Show these labels</button></div>
			</div>
		</form>
	{/key}
{:else}
	<p><a href="/admin/labels">Print a different set</a></p>
{/if}

<style>
	h3 { margin: var(--space-4) 0 var(--space-2); }
	.add div { display: flex; gap: var(--space-2); max-width: 28rem; }
	.add input { flex: 1; min-width: 0; }
	.stocks { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-bottom: var(--space-3); }
	.stocks a { display: inline-flex; align-items: center; min-height: var(--control-h); padding: var(--space-1) var(--space-3); border: 1px solid var(--line-strong); border-radius: var(--radius-sm); color: inherit; text-decoration: none; }
	.stocks a[aria-current] { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); font-weight: var(--weight-semibold); }
	.cards { list-style: none; margin: var(--space-3) 0 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 16rem), 1fr)); gap: var(--space-4); }
	.cards > li { display: flex; flex-direction: column; gap: var(--space-2); align-items: flex-start; }
	.pick { display: flex; flex-direction: column; justify-content: space-between; gap: var(--space-3); width: 100%; padding: var(--space-3); border: 1px solid var(--line-strong); border-radius: var(--radius-card); background: var(--ink-2); color: inherit; font: inherit; text-align: start; cursor: pointer; }
	.pick:hover:not(:disabled) { border-color: var(--accent); }
	.pick:disabled { cursor: not-allowed; opacity: 0.7; }
	.pics { display: grid; gap: var(--space-2); justify-items: center; align-content: center; min-height: 6rem; }
	.pics img { display: block; max-width: 100%; height: auto; }
	.go { display: inline-flex; align-items: center; gap: var(--space-2); font-weight: var(--weight-semibold); }
	.about p { margin: 0 0 var(--space-1); }
	.lost { margin: 0; padding-left: var(--space-4); font-size: var(--text-sm); }
	.lost li { overflow-wrap: anywhere; }
	.used-field input { max-width: 7rem; }
	.next-step { margin: var(--space-4) 0 0; }
	.after { margin: var(--space-2) 0 0; }
	.later { margin-top: var(--space-3); }
	.waiting { list-style: none; margin: 0 0 var(--space-3); padding: 0; }
	.waiting li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-3); padding: var(--space-2) 0; border-top: 1px solid var(--line); }
	.waiting .what { flex: 1 1 14rem; min-width: 0; overflow-wrap: anywhere; }
	.waiting form { margin-left: auto; }
	.blank { display: flex; flex-wrap: wrap; align-items: end; gap: var(--space-3); margin-bottom: var(--space-3); }
	.blank .field { margin: 0; }
	.blank input { max-width: 7rem; }
	.all { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); margin-top: var(--space-3); }
	.manage { margin: 0 0 var(--space-3); display: flex; flex-wrap: wrap; gap: var(--space-3); }
</style>

