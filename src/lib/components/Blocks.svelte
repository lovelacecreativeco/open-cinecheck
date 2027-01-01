<!-- @component
Draws a plugin's page made of data (src/lib/plugin-api.md, "Pages as data"): text, tables, forms, facts, charts.
Nothing a plugin sends becomes HTML, so no plugin can put a script on a page.

Every form posts to the page's one `act` action, with `_action` for which of the plugin's actions it is and
`_form` for which form, so the answer is shown on it. It works without JavaScript. A section draws the blocks
inside it with this same component.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `page` | `BlocksPage` | none | The whole page: title, intro and blocks. |
| `form` | `Answer` | `null` | The answer to the last post. |
| `nested` | `boolean` | `false` | These blocks are part of a page, not the page: no header is drawn. |
| `boxed` | `boolean` | `false` | With `nested`: they stand on the page itself and not in a section, so each group has its tray. |
| `blocks` | `Block[]` | none | The blocks, when there is no `page`. |
| `context` | `{ group?: string; back?: { href: string; label: string } }` | none | The page's context line: its menu group, or a link back to the plugin's main page. |
| `path` | `string` | `''` | Where these blocks sit inside sections and folds (`2-0-`), so two forms in two folds never share an id. |
| `act` | `string` | the page's own `act` | Where its forms post. |
| `within` | `string` | `''` | The title of the section or fold around them. A table or a form named the same shows no second heading. |

It takes no snippets.

```svelte
<Blocks page={data.pageData} {form} context={{ group: 'Reports' }} />
```
-->
<script lang="ts">
	import { js } from '$lib/js-on.svelte';
	import type { Block, BlocksPage, Cell } from '$lib/plugin-api';
	import { safeLink } from '$lib/addresses';
	import type { BlockAnswer } from '$lib/types/answers';
	import AnswerLink from './AnswerLink.svelte';
	import BlockForm from './BlockForm.svelte';
	import PageHeader from './ui/PageHeader.svelte';
	import Card from './ui/Card.svelte';
	import Notice from './ui/Notice.svelte';
	import FactGrid from './ui/FactGrid.svelte';
	import EmptyState from './ui/EmptyState.svelte';
	import Fold from './ui/Fold.svelte';
	import StatusBadge from './ui/StatusBadge.svelte';
	import Tag from '$lib/components/ui/Tag.svelte';
	import ConfirmDialog from './ui/ConfirmDialog.svelte';
	import Tabs from './ui/Tabs.svelte';
	import Icon, { iconNamed } from './Icon.svelte';
	import Self from './Blocks.svelte';
	import ShowMore from './ShowMore.svelte';
	import Chart from './Chart.svelte';
	import Later from './Later.svelte';
	import PaperLink from './PaperLink.svelte';
	import { tones, withUnit } from '$lib/chart';
	import { moreId } from '$lib/more';
	import type { Cut } from '$lib/server/blocks-cut';
	import type { WithList } from '$lib/server/blocks-list';
	import BlockTools from './BlockTools.svelte';
	import SortHead from './SortHead.svelte';
	import { sortedAs } from '$lib/narrow';
	import { LAST } from '$lib/list';
	import { page as here } from '$app/state';

	let { page, form = null, nested = false, boxed = false, blocks: only, context, path = '', within = '', act: to }: {
		page?: BlocksPage; form?: BlockAnswer; nested?: boolean; boxed?: boolean; blocks?: Block[]; within?: string; path?: string; act?: string;
		context?: { group?: string; back?: { href: string; label: string } }
	} = $props();
	// A page's main action (a row of at most two buttons, one of them primary, before any list or form) sits at the top
	// right of the page's header, where the app's own pages keep theirs. So does a row marked `head`, wherever it stands.
	const leadAt = $derived.by(() => {
		if (nested || only || !page) return -1;
		const marked = page.blocks.findIndex((b) => b.type === 'links' && b.head && b.items.length <= 3);
		if (marked >= 0) return marked;
		for (let k = 0; k < Math.min(page.blocks.length, 4); k++) {
			const b = page.blocks[k];
			if (b.type === 'links' && !b.style && b.items.length <= 2 && b.items.some((l) => l.primary)) return k;
			if (b.type === 'table' || b.type === 'form' || b.type === 'section') return -1;
		}
		return -1;
	});
	const lead = $derived(leadAt >= 0 && page ? (page.blocks[leadAt] as Extract<Block, { type: 'links' }>) : null);
	const list = $derived(only ?? (page?.blocks ?? []).filter((_, k) => k !== leadAt));
	// A table named as its card, or (on a page's own top level) as the page itself, shows no second heading.
	const sameAsCard = (cap: string) => {
		const c = cap.trim().toLowerCase();
		return (!!within && c === within.trim().toLowerCase()) || (!nested && !!page?.title && c === page.title.trim().toLowerCase());
	};
	/* On a page every group of things lies on one tray (DESIGN.md), and a plugin never says so itself: a table with its heading and
	   its filters, a form with its boxes, a heading with what follows it, a line of words. Only titles, what a title needs said
	   under it, tabs and buttons stand on the page itself. Empty lists in a row are one tray that says "nothing" once. */
	const onPage = $derived(!nested || boxed);
	type At = { b: Block; i: number };
	type Group = { tray: boolean; none?: boolean; at: At[] };
	const button = (b: Block) => b.type === 'form' && b.method !== 'get' && !b.fields.some((f) => f.type !== 'hidden');
	const row = (b: Block) => b.type === 'links' && b.style !== 'plain' && b.style !== 'list';
	const steers = (b: Block) => button(b) || row(b) || (b.type === 'text' && !!b.printOnly);
	const loose = (b: Block) => b.type === 'text' || b.type === 'copy' || b.type === 'pictures' || (b.type === 'links' && b.style !== 'choices' && !(b.style as string === 'tabs')) || (b.type === 'form' && !b.title);
	const words = (b: Block) => b.type === 'heading' || b.type === 'text';
	const emptyTable = (b: Block | undefined): b is Extract<Block, { type: 'table' }> => b?.type === 'table' && !b.rows.length && !(b as WithList).list;
	const sameEmpty = (a: Block | undefined, b: Block | undefined) => emptyTable(a) && emptyTable(b) && (a.empty ?? '') === (b.empty ?? '');
	const groups = $derived.by(() => {
		if (!onPage) return [{ tray: false, at: list.map((b, i) => ({ b, i })) }] as Group[];
		const out: Group[] = [];
		let open: Group | null = null;
		// What only names the next thing (a heading and a sentence) stays on the page over it.
		const shut = () => { if (open && (open.at.every((x) => steers(x.b)) || (open.at[0].b.type === 'heading' && open.at.every((x) => words(x.b))))) open.tray = false; open = null; };
		list.forEach((b, i) => {
			const one = { b, i }, last = out.at(-1);
			if (last?.none && sameEmpty(last.at[0].b, b)) last.at.push(one);
			else if (sameEmpty(b, list[i + 1])) { shut(); out.push({ tray: true, none: true, at: [one] }); }
			else if (b.type === 'heading') { shut(); out.push((open = { tray: true, at: [one] })); }
			else if (loose(b)) {
				// Places to go next aren't part of the table above them.
				if (b.type === 'links' && b.style === 'list' && open?.at.some((x) => x.b.type === 'table')) shut();
				if (open) open.at.push(one);
				else out.push((open = { tray: true, at: [one] }));
			} else if (b.type === 'table') {
				if (open && !open.at.some((x) => x.b.type === 'table')) open.at.push(one);
				else { shut(); out.push((open = { tray: true, at: [one] })); }
			} else { shut(); out.push({ tray: false, at: [one] }); }
		});
		// The last group is the page's end, not the name of something: a heading over a sentence keeps its tray.
		if (open && (open as Group).at.every((x) => steers(x.b) || x.b.type === 'heading')) (open as Group).tray = false;
		return out;
	});
	const uid = $props.id();
	// Posts keep the page's own address (a kiosk's ?lab=), so a refused post answers on the same page.
	const act = $derived.by(() => {
		if (to) return to;
		const q = new URLSearchParams(here.url.search);
		for (const k of [...q.keys()]) if (k.startsWith('/')) q.delete(k);
		const s = q.toString();
		return s ? `?${s}&/act` : '?/act';
	});

	/** A form's id: the one the plugin gave, else its action name and place on the page. */
	const formId = (b: Extract<Block, { type: 'form' }>, i: number, at = path) => (b.id && /^[a-z][a-z0-9-]{0,40}$/i.test(b.id) ? b.id : `f-${b.action}-${at}${i}`.replace(/[^a-z0-9-]/gi, '-'));
	const answered = (id: string) => form && form._form === id;
	// An answer whose form isn't on the page any more (a row's button) is shown at the top.
	const formIds = $derived(collectIds(list));
	function collectIds(bs: Block[], out = new Set<string>(), at = path): Set<string> {
		bs.forEach((b, i) => {
			if (b.type === 'form') out.add(formId(b, i, at));
			if (b.type === 'section' || b.type === 'fold') collectIds(b.blocks, out, `${at}${i}-`);
		});
		return out;
	}
	const topAnswer = $derived(!nested && form?.message && !(form._form && formIds.has(form._form)) ? form : null);
	const cellText = (c: Cell) => (typeof c === 'object' && c !== null ? c.text : String(c ?? ''));
	// Staff pages link to staff pages: a plugin writes '/bookings/12' and it opens at /admin/bookings/12.
	const staff = $derived(!here.url.pathname.startsWith('/pub/'));
	const safeHref = (h: string | undefined) => safeLink(h, staff);
	const max = (items: Array<{ value: number }>) => Math.max(1, ...items.map((x) => x.value));
	let copied = $state('');
	async function copyText(id: string, v: string) {
		try {
			await navigator.clipboard.writeText(v);
		} catch {
			// No clipboard here (an older browser, or not a secure page): select it so Ctrl or Cmd + C works.
			(document.getElementById(id) as HTMLInputElement | null)?.select();
			return;
		}
		copied = id;
		setTimeout(() => (copied === id ? (copied = '') : null), 3000);
	}
	// Codes, numbers and single words never break inside.
	const solid = (c: Cell) => { const t = cellText(c); return t.length <= 24 && !/\s/.test(t) && !(typeof c === 'object' && c !== null && c.note); };
	/** Nothing in it: a phone's row leaves it out. */
	const blank = (c: Cell) => /^[—–-]?$/.test(cellText(c).trim()) && !(typeof c === 'object' && c !== null && c.note);
	const toneOf = (t?: string) => (t === 'danger' ? 'danger' : t === 'warn' ? 'warn' : t === 'ok' ? 'ok' : t === 'info' ? 'info' : '');
</script>

{#snippet leadActions()}{#if lead}{#each lead.items as l, k (k)}{#if safeHref(l.href)}<a class="btn" class:quiet={!l.primary} href={safeHref(l.href)}>{l.label}</a>{/if}{/each}{/if}{/snippet}
{#if page && !nested}
	<PageHeader title={page.title} back={context?.back} subtitle={page.intro} actions={lead ? leadActions : undefined} />
{/if}
{#if !nested && form?.reveal && typeof form.reveal.value === 'string'}
	<Notice tone="warn" title="Copy this now: it is shown only once" focus>
		<div class="field blk-copy">
			<label for="reveal-value">{form.reveal.label}</label>
			{#if form.reveal.hint}<p class="hint" id="reveal-hint">{form.reveal.hint}</p>{/if}
			<div class="blk-copy-row">
				<input id="reveal-value" type="text" readonly value={form.reveal.value} aria-describedby={form.reveal.hint ? 'reveal-hint' : undefined} onfocus={(e) => (e.currentTarget as HTMLInputElement).select()} />
				{#if js.on}<button type="button" class="btn" onclick={() => copyText('reveal-value', form!.reveal!.value)}>Copy</button>{/if}
			</div>
		</div>
		{#if form.reveal.qr}
			<svg class="blk-qr" viewBox="-4 -4 {form.reveal.qr.n + 8} {form.reveal.qr.n + 8}" role="img" aria-label="A picture of it for a phone’s camera to scan"><rect x="-4" y="-4" width="100%" height="100%" /><path d={form.reveal.qr.path} /></svg>
		{/if}
	</Notice>
{/if}
{#if topAnswer}<Notice tone={topAnswer.ok === false ? 'error' : 'ok'} focus>{topAnswer.message}<AnswerLink link={topAnswer.action} /></Notice>{/if}

{#snippet secHead(text: string, hid: string, deep: boolean)}
	{#if deep}<h3 id={hid}>{text}</h3>{:else}<h2 id={hid}>{text}</h2>{/if}
{/snippet}

{#each groups as g (g.at[0].i)}
	{#if g.none}
		<div class="card blk-none">
			<ul>{#each g.at as { b, i } (i)}<li>{#if b.type === 'table'}{@render secHead(b.caption, `${uid}-t${i}`, nested && !boxed)}{/if}</li>{/each}</ul>
			<p class="muted">{(g.at[0].b as Extract<Block, { type: 'table' }>).empty ?? 'Nothing yet.'}</p>
		</div>
	{:else if g.tray}
		<div class="card blk-tray">{#each g.at as { b, i } (i)}{@render block(b, i, g.at[0].b.type === 'heading')}{/each}</div>
	{:else}{#each g.at as { b, i } (i)}{@render block(b, i, nested && !boxed)}{/each}{/if}
{/each}

{#snippet block(b: Block, i: number, deep: boolean)}
	{#if b.type === 'heading'}
		{#if b.level === 3}<h3>{b.text}</h3>{:else}<h2>{b.text}</h2>{/if}
	{:else if b.type === 'text'}
		<p class:muted={b.muted} class:blk-wide={b.wide} class:print-only={b.printOnly}>{b.text}</p>
	{:else if b.type === 'notice'}
		<Notice tone={b.tone} title={b.title}>
			{#if b.text}<p>{b.text}</p>{/if}
			{#if b.items?.length}<ul class="blk-notice-list">{#each b.items as it, ii (ii)}<li>{it}</li>{/each}</ul>{/if}
			{#if b.action && safeHref(b.action.href)}<p><a href={safeHref(b.action.href)}>{b.action.label}</a></p>{/if}
		</Notice>
	{:else if b.type === 'facts'}
		<FactGrid wide facts={b.items.map((x) => ({ label: x.label, value: x.value, flagged: x.flagged }))} />
	{:else if b.type === 'stats'}
		<ul class="tiles blk-stats">
			{#each b.items as s, si (si)}
				<li class="tile"><p class="tile-label">{s.label}</p><p class="tile-value">{#if safeHref(s.href)}<a href={safeHref(s.href)} aria-label="{s.label}: {s.value}">{s.value}</a>{:else}{s.value}{/if}</p>{#if s.hint}<p class="muted blk-hint">{s.hint}</p>{/if}</li>
			{/each}
		</ul>
	{:else if b.type === 'cards'}
		<ul class="blk-cards" aria-label={b.label}>
			{#each b.items as c, k (k)}
				<li class="card blk-card">
					{#if c.icon}<span class="blk-icon"><Icon name={iconNamed(c.icon, 'info')} /></span>{/if}
					<div><h3>{c.title}</h3>{#if c.text}<p>{c.text}</p>{/if}</div>
				</li>
			{/each}
		</ul>
	{:else if b.type === 'pictures'}
		{#if b.items.some((x) => safeHref(x.src))}
			<ul class="blk-pictures" aria-label={b.label}>
				{#each b.items.filter((x) => safeHref(x.src)) as x, k (k)}
					<li class="blk-picture" id={moreId(k, (b as Cut).more)}>
						{#if safeHref(x.href)}<a href={safeHref(x.href)}><img src={safeHref(x.src)} alt={x.alt} width={x.w} height={x.h} loading="lazy" decoding="async" /></a>{:else}<img src={safeHref(x.src)} alt={x.alt} width={x.w} height={x.h} loading="lazy" decoding="async" />{/if}
						{#if x.caption}<p class="blk-picture-caption">{x.caption}</p>{/if}
						{#if x.actions?.length}
							<div class="blk-actions">
								{#each x.actions as a, ai (ai)}
									{#if a.confirm}
										<ConfirmDialog action={act} title={a.name ?? a.label} trigger={a.label} triggerLabel={a.name} confirm={a.label} danger={a.tone === 'danger'} quiet={a.tone !== 'danger'} small>
											<p>{a.confirm}</p>
											{#snippet fields()}<input type="hidden" name="_action" value={a.action} /><input type="hidden" name="_form" value="row" />{#each Object.entries(a.values) as [kk, v] (kk)}<input type="hidden" name={kk} value={v} />{/each}{/snippet}
										</ConfirmDialog>
									{:else}
										<form method="POST" action={act}>
											<input type="hidden" name="_action" value={a.action} /><input type="hidden" name="_form" value="row" />
											{#each Object.entries(a.values) as [kk, v] (kk)}<input type="hidden" name={kk} value={v} />{/each}
											<button class="btn quiet small" class:danger={a.tone === 'danger'} aria-label={a.name ?? `${a.label}: ${x.alt}`}>{a.label}</button>
										</form>
									{/if}
								{/each}
							</div>
						{/if}
					</li>
				{/each}
			</ul>
			{#if (b as Cut).more}<ShowMore more={(b as Cut).more!} many="pictures" />{/if}
		{:else if b.empty}<EmptyState inline>{b.empty}</EmptyState>{/if}
	{:else if b.type === 'later'}
		<Later id={b.id} title={b.title} />
	{:else if b.type === 'bars'}
		<Card title={b.title} level={nested && !boxed ? 3 : 2} class={nested && !boxed ? 'blk-bare' : ''}>
			{#if b.note}<p class="muted blk-bars-note">{b.note}</p>{/if}
			{#if b.items.length && b.over === 'time'}<Chart title={b.title} items={b.items} unit={b.unit} />
			{:else if b.items.length}
				{@const tone = tones(b.items.map((x) => x.label))}
				<ul class="blk-bars">
					{#each b.items as x, xi (xi)}
						<li>
							<span class="blk-bar-label">{x.label}</span>
							<svg class="blk-bar s{tone[xi]}" aria-hidden="true"><rect class="track" width="100%" height="100%" rx="6" /><rect width="{Math.min(100, (Math.max(0, x.value) / (b.whole ?? max(b.items))) * 100)}%" height="100%" rx="6" /></svg>
							<span class="blk-bar-value">{x.shown ?? withUnit(x.value, b.unit)}</span>
						</li>
					{/each}
				</ul>
			{:else if !b.note}<EmptyState inline>Nothing yet.</EmptyState>{/if}
		</Card>
	{:else if b.type === 'table'}
		{@const sorts = (b as WithList).list}
		{#if b.rows.length}
			{@const acts = b.rows.some((x) => x.actions?.length)}
			{@const figs = new Set(b.figures ?? [])}
			{@const groups = new Set(b.tags ?? [])}
			{@const sum = b.figures?.length ? Math.max(...b.figures) : -1}
			{#snippet tbl(rows: typeof b.rows, cap: string, tid: string, withFoot: boolean)}
				<!-- A scrolling table must take keyboard focus (WCAG 2.1.1). -->
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<div class="table-wrap blk-table" class:blk-figures={figs.size > 0} role={sameAsCard(b.caption) ? 'group' : 'region'} aria-labelledby={tid} tabindex="0">
					<table class="stack flow" aria-labelledby={sameAsCard(b.caption) ? undefined : tid}>
						{#if sameAsCard(b.caption)}<caption id={tid} class="visually-hidden">{cap}</caption>{/if}
						<thead><tr>{#each b.columns as c, ci (ci)}{@const col = sorts?.on[ci]}<th scope="col" class:num={figs.has(ci)} aria-sort={sorts && col?.sort ? (sortedAs(sorts.sort, col.key) ?? sortedAs(sorts.sort, col.key + LAST)) : undefined}>{#if c && sorts && col?.sort}<SortHead by={col.key} sort={sorts.sort} name={sorts.sortBy} people={col.people}>{c}</SortHead>{:else if c}{c}{:else}<span class="sr-only">More</span>{/if}</th>{/each}{#if acts}<th scope="col"><span class="sr-only">Actions</span></th>{/if}</tr></thead>
						<tbody>
							{#each rows as r, ri (ri)}
								{#if r.heading}
									<tr id={moreId(ri, (b as Cut).more)} class="blk-gear-group"><th scope="rowgroup" colspan={b.columns.length + (r.heading.value ? -1 : acts ? 1 : 0)}>{r.heading.text}</th>{#if r.heading.value}<td class="blk-group-value" data-label="">{r.heading.value}</td>{#if acts}<td class="blk-group-gap" data-label=""></td>{/if}{/if}</tr>
								{:else}
								<tr id={moreId(ri, (b as Cut).more)}>
									{#each r.cells as c, ci (ci)}
										<td data-label={b.columns[ci] ?? ''} class:solid={solid(c)} class:lead={ci === 0} class:num={figs.has(ci)} class:sum={ci === sum} class:numbered={ci === 0 && !/[a-z]/i.test(cellText(c))} class:pilled={typeof c === 'object' && c !== null && !!(c.status || c.tone)} class:none={ci > 0 && blank(c)}>
											{#if typeof c === 'object' && c !== null && c.status}<StatusBadge status={c.status}>{c.text}</StatusBadge>
											{:else if typeof c === 'object' && c !== null && c.tone}<StatusBadge tone={toneOf(c.tone)}>{c.text}</StatusBadge>
											{:else if groups.has(ci) && cellText(c).trim() && cellText(c) !== '—'}{#if typeof c === 'object' && c !== null && safeHref(c.href)}<a class="tagged" href={safeHref(c.href)}><Tag name={cellText(c)} /></a>{:else}<Tag name={cellText(c)} />{/if}
											{:else if typeof c === 'object' && c !== null && safeHref(c.href)}<a href={safeHref(c.href)}>{c.text}</a>
											{:else}{cellText(c)}{/if}{#if typeof c === 'object' && c !== null && c.note}<span class={['blk-note', c.note.length <= 26 && 'short']}>{c.note}</span>{/if}
										</td>
									{/each}
									{#if acts}
										<td class="blk-actions-cell" class:many={(r.actions?.length ?? 0) > 2} class:one-act={r.actions?.length === 1}><div class="blk-actions">
											{#each r.actions ?? [] as a, ai (ai)}
												{#if a.confirm}
													<ConfirmDialog action={act} title={a.name ?? a.label} trigger={a.label} triggerLabel={a.name} confirm={a.label} danger={a.tone === 'danger'} quiet={a.tone !== 'danger'} small>
														<p>{a.confirm}</p>
														{#snippet fields()}<input type="hidden" name="_action" value={a.action} /><input type="hidden" name="_form" value="row" />{#each Object.entries(a.values) as [k, v] (k)}<input type="hidden" name={k} value={v} />{/each}{/snippet}
													</ConfirmDialog>
												{:else}
													<form method="POST" action={act}>
														<input type="hidden" name="_action" value={a.action} /><input type="hidden" name="_form" value="row" />
														{#each Object.entries(a.values) as [k, v] (k)}<input type="hidden" name={k} value={v} />{/each}
														<button class="btn quiet small" class:danger={a.tone === 'danger'} aria-label={a.name ?? `${a.label}: ${cellText(r.cells[0])}`}>{a.label}</button>
													</form>
												{/if}
											{/each}
										</div></td>
									{/if}
								</tr>
								{/if}
							{/each}
						</tbody>
						{#if withFoot && b.foot?.length}
							<tfoot>
								{#each b.foot as r, ri (ri)}
									<tr>{#each r as c, ci (ci)}{#if ci === 0}<th scope="row" colspan={r.length < b.columns.length ? b.columns.length - r.length + 1 : undefined}>{cellText(c)}</th>{:else}<td data-label={b.columns[b.columns.length - r.length + ci] ?? ''}>{cellText(c)}</td>{/if}{/each}{#if acts}<td></td>{/if}</tr>
								{/each}
							</tfoot>
						{/if}
					</table>
				</div>
			{/snippet}
			<!-- The table's name is the section's heading, the same size as a form's: a page's list never reads smaller than the form that adds to it. -->
			{#if !sameAsCard(b.caption)}{@render secHead(b.caption, `${uid}-t${i}`, deep)}{/if}
			{#if sorts?.tools}<BlockTools list={sorts} title={b.caption} />{/if}
			{@const more = (b as Cut).more}
			{@render tbl(b.rows, b.caption, `${uid}-t${i}`, true)}
			{#if more}<ShowMore {more} many={b.caption.toLowerCase()} />{/if}
		{:else}
			<!-- An empty table keeps its caption, so the line says none of what. -->
			<!-- An empty table keeps its heading and its place, with one line in it. -->
			{#if !sameAsCard(b.caption)}{@render secHead(b.caption, `${uid}-t${i}`, deep)}{/if}
			{#if sorts}<BlockTools list={sorts} title={b.caption} />{/if}
			<div class="blk-empty" class:bare={sameAsCard(b.caption)}><EmptyState inline>{sorts ? 'Nothing in it is like that.' : (b.empty ?? 'Nothing yet.')}</EmptyState></div>
		{/if}
	{:else if b.type === 'form'}
		{@const id = formId(b, i)}
		<BlockForm {b} {id} ans={answered(id) ? form : null} {act} level={deep ? 3 : 2} {within} />
	{:else if b.type === 'copy'}
		{@const ci = `copy-${i}-${b.label.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30)}`}
		<div class="field blk-copy">
			<label for={ci}>{b.label}</label>
			{#if b.hint}<p class="hint" id="{ci}-hint">{b.hint}</p>{/if}
			<div class="blk-copy-row">
				<input id={ci} type="text" readonly value={b.value} aria-describedby={b.hint ? `${ci}-hint` : undefined} onfocus={(e) => (e.currentTarget as HTMLInputElement).select()} />
				{#if js.on}<button type="button" class="btn quiet" onclick={() => copyText(ci, b.value)}>Copy</button>{/if}
			</div>
			<p class="blk-copied" role="status">{copied === ci ? 'Copied.' : ''}</p>
		</div>
	{:else if b.type === 'links' && b.style === 'choices'}
		<Tabs variant="chips" label={b.label ?? 'Show'} tabs={b.items.filter((l) => safeHref(l.href)).map((l) => ({ href: safeHref(l.href)!, label: l.label, current: !!l.current, count: l.count }))} />
	{:else if b.type === 'links' && b.style === 'plain' && b.items.length}
		<p class="blk-plain">{#each b.items.filter((l) => safeHref(l.href)) as l, k (k)}{#if k}<span aria-hidden="true">{' • '}</span>{/if}{#if l.print}<PaperLink class="blk-paper-link" href={safeHref(l.href)!} label={l.label} />{:else}<a href={safeHref(l.href)} aria-current={l.current ? 'page' : undefined}>{l.label}</a>{/if}{/each}</p>
	{:else if b.type === 'links' && b.style === 'list' && b.items.length}
		<div class="blk-linklist">
			<p class="blk-linklist-label" id="ll-{path}{i}">{b.label ?? 'More'}</p>
			<ul aria-labelledby="ll-{path}{i}">{#each b.items.filter((l) => safeHref(l.href)) as l, k (k)}<li><a href={safeHref(l.href)}>{l.label}</a></li>{/each}</ul>
		</div>
	{:else if b.type === 'links' && b.items.length}
		<ul class="blk-links">
			{#each b.items as l, k (k)}{#if safeHref(l.href)}<li>{#if l.print}<PaperLink href={safeHref(l.href)!} label={l.label} />{:else}<a class="btn" class:quiet={!l.primary} href={safeHref(l.href)}>{l.label}</a>{/if}</li>{/if}{/each}
		</ul>
	{:else if b.type === 'section' && b.paper}
		<section class="blk-paper" aria-labelledby={b.id ?? `paper-${i}`}>
			<h2 class="visually-hidden" id={b.id ?? `paper-${i}`}>{b.title}</h2>
			{#if b.note}<p class="muted">{b.note}</p>{/if}
			<Self blocks={b.blocks} {form} act={to} nested path="{path}{i}-" within={b.title} />
		</section>
	{:else if b.type === 'section'}
		<Card title={b.title} headingId={b.id}>
			{#if b.note}<p class="muted">{b.note}</p>{/if}
			<Self blocks={b.blocks} {form} act={to} nested path="{path}{i}-" within={b.title} />
		</Card>
	{:else if b.type === 'fold'}
		<Fold title={b.title} note={b.note} id={b.id} open={b.open || !!(form?._form && collectIds(b.blocks, new Set(), `${path}${i}-`).has(form._form))}>
			<Self blocks={b.blocks} {form} act={to} nested path="{path}{i}-" within={b.title} />
		</Fold>
	{/if}
{/snippet}

<style>
	.tagged { text-decoration: none; }
	.blk-cards { list-style: none; margin: 0 0 var(--stack-gap); padding: 0; display: grid; gap: var(--space-4); grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr)); }
	.blk-cards :global(.card.blk-card) { display: flex; gap: var(--space-3); align-items: flex-start; margin: 0; }
	.blk-icon { flex: none; display: inline-flex; color: var(--accent-ink); }
	.blk-card h3 { margin: 0 0 var(--space-1); font-size: var(--text-md); }
	.blk-card p { margin: 0; color: var(--muted); }
	.blk-hint { margin: var(--space-1) 0 0; font-size: var(--text-sm); }
	.blk-bars-note { margin: 0 0 var(--space-3); }
	.blk-bars { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-2); }
	/* One grid for all the rows, so every bar is on the same scale whatever the width of its number. */
	.blk-bars { grid-template-columns: minmax(6rem, 14rem) 1fr auto; column-gap: var(--space-3); }
	.blk-bars li { display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; align-items: center; }
	.blk-bar { width: 100%; height: var(--space-3); }
	.blk-bar rect { fill: var(--muted); }
	.blk-bar.s1 rect { fill: var(--series-1); }
	.blk-bar.s2 rect { fill: var(--series-2); }
	.blk-bar.s3 rect { fill: var(--series-3); }
	.blk-bar.s4 rect { fill: var(--series-4); }
	.blk-bar.s5 rect { fill: var(--series-5); }
	.blk-bar rect.track { fill: var(--quiet); }
	.blk-bar-label { overflow-wrap: anywhere; }
	.blk-bar-value { text-align: right; font-variant-numeric: tabular-nums; font-weight: var(--weight-semibold); }
	.blk-table { margin-bottom: var(--stack-gap); }
	/* A link in a table is a name, styled once in app.css (td a): the same in core and plugin tables. */
	.blk-table td.solid { white-space: nowrap; }
	/* A wide table breaks lines at spaces, never inside a short word (never "12:0 / 0 pm"); a phone's stacked rows below may still break a long address anywhere. */
	.blk-table td { overflow-wrap: break-word; }
	/* A cell's second line (an email under a name): quieter, and an address may break anywhere. */
	.blk-note { display: block; color: var(--muted); font-size: var(--text-sm); overflow-wrap: anywhere; white-space: pre-line; }
	/* A few words stay on one line: a narrow column of figures would set them one under another. */
	.blk-note.short { white-space: nowrap; }
	/* Lines with prices, as on the paper: the words at the left with the rest of the width, each figure under the one
	   above it at the right. */
	.blk-figures thead th.num, .blk-table.blk-figures td.num, .blk-figures tfoot td, .blk-table.blk-figures .blk-gear-group .blk-group-value { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
	.blk-figures :is(th, td).num { width: 10%; }
	/* The buttons at a line's end take what they need, and the words the rest. */
	.blk-figures .blk-actions-cell { width: 1%; white-space: nowrap; }
	.blk-figures .blk-actions { justify-content: flex-end; flex-wrap: nowrap; }
	/* A heading over a table's rows ("Camera", $450.00): one quiet band across it, on a phone too. */
	.blk-table .blk-gear-group :is(th, td) { padding-block: var(--space-2); background: var(--quiet); color: var(--text); text-align: start; font-size: var(--text-sm); font-weight: var(--weight-semibold); text-transform: none; letter-spacing: normal; }
	.blk-table .blk-group-value { font-variant-numeric: tabular-nums; white-space: nowrap; }
	.blk-actions :global(.btn), .blk-actions :global(summary) { white-space: nowrap; }
	.blk-empty { color: var(--muted); }
	.blk-empty :global(p) { margin: 0; }
	.blk-tray > :global(.blk-table:first-child), .blk-tray > :global(:last-child) { margin-bottom: 0; }
	/* Lists with nothing in them, side by side, and what is true of all of them once under them. */
	.blk-none ul { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-5); margin: 0 0 var(--space-1); padding: 0; list-style: none; }
	.blk-none :is(h2, h3) { margin: 0; font-size: var(--text-h3); }
	.blk-none p { margin: 0; }
	:global(.tile-value) { overflow-wrap: normal; word-break: keep-all; }
	/* Each count is as wide as its figure and its label need, and the row wraps by that, whatever the screen: a big
	   figure ($2,779.85) never runs past its tile, even at 430 px. Two short counts still sit side
	   by side at 320 px. */
	.blk-stats > :global(*) { flex: 1 1 auto; min-width: min(100%, 8rem); }
	/* A figure never breaks inside itself (no spaces in $2,779.85), but two figures (€225.10 + $180.00) may take two
	   lines on a phone rather than run past the tile. */
	.blk-stats :global(.tile-value) { white-space: normal; }
	.blk-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
	/* Three buttons or more stay side by side, two to a line at worst, instead of one tall stack. */
	@media (min-width: 48rem) { .blk-table td.many { min-width: 13rem; } }
	.blk-pictures { list-style: none; margin: 0 0 var(--space-4); padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr)); gap: var(--space-3); }
	.blk-picture { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; }
	.blk-picture img { display: block; width: 100%; height: auto; aspect-ratio: 4 / 3; object-fit: cover; border-radius: var(--radius-sm); border: 1px solid var(--line); }
	.blk-picture-caption { margin: 0; font-size: var(--text-sm); overflow-wrap: anywhere; }
	/* On a phone a table's rows are the app's own compact ones (table.stack.flow in app.css). */
	@media (max-width: 40rem) {
		.blk-table table { position: relative; }
		.blk-table caption { display: block; width: 100%; }
		.blk-table td.solid { white-space: normal; }
		.blk-table td :global(.pill) { white-space: normal; text-align: start; }
		.blk-table .blk-gear-group { flex-wrap: nowrap; justify-content: space-between; background: var(--quiet); }
		.blk-table .blk-gear-group :is(th, td) { display: block; padding: 0; border: 0; background: none; overflow-wrap: anywhere; }
		.blk-note { display: inline; }
		.blk-note::before { content: ' '; }
		/* On a phone a line is its words with its total at the right, the code under them, then how many, the days and a
		   day's price on a line of their own, each with its name. */
		.blk-table.blk-figures tbody tr:not(.blk-gear-group) { flex-wrap: wrap; justify-content: flex-start; align-items: baseline; row-gap: 0; column-gap: var(--space-4); }
		/* Where a total stands on a line of its own the rest still starts a new one, or it would fill the room beside it. */
		.blk-table.blk-figures tbody tr:not(.blk-gear-group):has(> td.sum)::after { content: ''; order: 2; flex: 0 0 100%; }
		.blk-table.blk-figures td.lead { flex: 1 1 calc(100% - 6.75rem); }
		.blk-table.blk-figures td.num { width: auto; order: 3; color: var(--muted); font-size: var(--text-sm); }
		.blk-table.blk-figures td.num:not(.sum)::before { content: attr(data-label) ' '; }
		.blk-table.blk-figures td.sum { order: 1; flex: none; min-width: 5.5rem; margin-left: auto; color: inherit; font-size: var(--text-body); font-weight: var(--weight-semibold); }
		.blk-table.blk-figures td.sum::before { content: none; }
		/* Its button stands after the figures when there is room, else on a line of its own: at its real width, or it covered
		   the price a day at 320 px. */
		.blk-table.blk-figures td.blk-actions-cell { order: 4; flex: 0 0 auto; width: auto; margin-left: auto; }
		.blk-figures .blk-note { display: block; font-weight: var(--weight-regular); }
		.blk-figures .blk-note::before { content: none; }
		/* The sums under a table (Subtotal, Tax, Total) are plain lines, word left and amount right. */
		.blk-table tfoot { display: block; border-top: 1px solid var(--line-strong); }
		.blk-table tfoot tr { display: flex; justify-content: space-between; gap: var(--space-3); padding: var(--space-2) var(--space-4); border-top: 0; }
		.blk-table tfoot tr > th, .blk-table tfoot tr > td { display: block; width: auto; padding: 0; border: 0; }
		.blk-table tfoot td::before { content: none; }
		.blk-table tfoot td:empty { display: none; }
	}
	.blk-table tfoot th, .blk-table tfoot td { font-weight: var(--weight-strong); border-top: 1px solid var(--line-strong); }
	/* One rule over the last sum, the row's whole width: a heading cell's own rule under it stopped short of the figure. */
	.blk-table tfoot :is(th, td) { border-bottom: 0; }
	.blk-table tfoot tr:not(:first-child, :last-child) :is(th, td) { border-top-color: var(--line); }
	/* A sum never breaks between its $ and its cents. */
	.blk-table tfoot td { white-space: nowrap; }
	.blk-table tfoot tr:last-child th, .blk-table tfoot tr:last-child td { font-size: var(--text-md); }
	.blk-copy-row { display: flex; gap: var(--space-2); align-items: stretch; }
	.blk-copy-row input { flex: 1 1 auto; min-width: 0; }
	/* Black on white in both schemes: a phone's camera reads nothing else reliably. */
	.blk-qr { display: block; width: min(100%, 14rem); height: auto; margin-top: var(--space-3); }
	.blk-qr rect { fill: #fff; }
	.blk-qr path { fill: #000; }
	.blk-copied { margin: var(--space-1) 0 0; min-height: 1.2em; color: var(--muted); font-size: var(--text-meta); }
	.blk-notice-list { margin: var(--space-2) 0 0; padding-left: var(--space-5); }
	.blk-notice-list > li + li { margin-top: var(--space-1); }
	.blk-links { list-style: none; margin: 0 0 var(--stack-gap); padding: 0; display: flex; flex-wrap: wrap; gap: var(--space-2); }
	/* Room between the lines, so a wrapped row's links don't sit on each other. */
	.blk-plain { margin: 0 0 var(--stack-gap); color: var(--muted); line-height: 1.9; max-width: none; }
	/* Short labeled lists of where to go next; two in a row sit side by side on a wide screen. */
	.blk-linklist { display: inline-block; vertical-align: top; width: min(100%, 20rem); margin: 0 0 var(--stack-gap); }
	.blk-linklist + .blk-linklist { margin-left: var(--space-6); }
	@media (max-width: 40rem) { .blk-linklist + .blk-linklist { margin-left: 0; } }
	.blk-linklist-label { margin: 0 0 var(--space-1); color: var(--muted); font-size: var(--text-sm); font-weight: var(--weight-semibold); }
	.blk-linklist ul { list-style: none; margin: 0; padding: 0; }
	.blk-linklist li { padding: var(--space-1) 0; }
	.blk-linklist a { color: var(--accent-ink); }
	/* A line of places to go is a row of links, not a sentence: no underline until pointed at; the page you are on
	   reads as plain text. */
	.blk-plain :global(a) { color: var(--accent-ink); text-decoration: none; font-weight: var(--w-ui); }
	.blk-plain :global(a:is(:hover, :focus-visible)) { text-decoration: underline; }
	.blk-plain a[aria-current='page'] { color: var(--text); }
	/* On a touch screen or a phone each link is a whole target tall, side by side while they fit. */
	@media (pointer: coarse), (max-width: 40rem) {
		.blk-plain { display: flex; flex-wrap: wrap; column-gap: var(--space-5); }
		.blk-plain > span { display: none; }
		.blk-plain :global(a) { display: inline-flex; align-items: center; min-height: var(--target); }
	}
	/* A document (an invoice): one sheet, the facts and the charges on it without boxes of their own, amounts in one
	   right-hand column of even figures, the total set apart by a rule. The page's one bold thing. */
	p.blk-wide { max-width: none; }
	.blk-paper { background: var(--panel); border: 1px solid var(--card-line); border-radius: var(--radius-card); box-shadow: var(--card-shadow); padding: var(--space-6); margin: 0 0 var(--stack-gap); }
	.blk-paper :global(.fact-grid) { border: 0; border-radius: 0; background: none; overflow: visible; margin: 0 0 var(--space-6); row-gap: var(--space-4); }
	.blk-paper > :global(* + .fact-grid) { margin-top: var(--space-6); }
	.blk-paper > :global(.fact-grid:last-child) { margin-bottom: 0; }
	.blk-paper :global(.fact-grid > div) { box-shadow: none; padding: 0 var(--space-4) 0 0; }
	.blk-paper :global(.fact-grid dd) { font-size: var(--text-md); font-weight: var(--weight-semibold); }
	.blk-paper :global(.table-wrap:not(.blk-figures)) { border: 0; border-radius: 0; box-shadow: none; background: none; overflow: visible; }
	.blk-paper .blk-table { margin-bottom: var(--space-4); }
	.blk-paper .blk-table:not(.blk-figures) :global(caption) { padding: 0 0 var(--space-2); }
	.blk-paper .blk-table:not(.blk-figures) :global(th), .blk-paper .blk-table:not(.blk-figures) :global(td) { padding-inline: 0; background: none; }
	.blk-paper .blk-table:not(.blk-figures) :global(td + td), .blk-paper .blk-table:not(.blk-figures) :global(th + th), .blk-paper .blk-table:not(.blk-figures) :global(th + td) { padding-left: var(--space-4); }
	.blk-paper .blk-table:not(.blk-figures) :global(tr > :last-child:not(:first-child)) { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
	.blk-paper .blk-table:not(.blk-figures) :global(tfoot tr:last-child > *) { border-top: 2px solid var(--text); border-bottom: 0; padding-top: var(--space-3); font-size: var(--text-lg); }
	.blk-paper > :global(p:last-child) { margin-bottom: 0; }
	@media (max-width: 40rem) {
		.blk-paper { padding: var(--space-4); }
		/* Lines with figures run the sheet's whole width: a frame inside a frame is room they need. */
		.blk-paper .blk-table.blk-figures { margin-inline: calc(-1 * var(--space-4)); border-inline: 0; border-radius: 0; }
		/* On a phone a charge is its words, then its amount on the right: an invoice's lines, not a stack of labels. */
		.blk-paper .blk-table:not(.blk-figures) tr { display: flex; justify-content: space-between; gap: var(--space-3); padding: var(--space-3) 0; }
		.blk-paper .blk-table:not(.blk-figures) td { display: block; width: auto; min-width: 0; padding: 0 !important; }
		.blk-paper .blk-table:not(.blk-figures) td:first-child { flex: 1 1 0; overflow-wrap: anywhere; }
		/* The amount keeps its width; the words wrap beside it. */
		.blk-paper .blk-table:not(.blk-figures) :global(tr > :last-child:not(:first-child)) { flex: none; }
		.blk-paper .blk-table:not(.blk-figures) :global(caption) { white-space: normal; }
		.blk-paper :global(.fact-grid) { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
		.blk-paper :global(.fact-grid dd), .blk-paper :global(.fact-grid dt) { overflow-wrap: anywhere; min-width: 0; }
		/* The table's own boxes stop being a table, so no column can make it wider than the sheet. */
		.blk-paper .blk-table:not(.blk-figures) :global(table), .blk-paper .blk-table:not(.blk-figures) :global(tbody), .blk-paper .blk-table:not(.blk-figures) :global(tfoot) { display: block; width: 100%; min-width: 0; }
		.blk-paper .blk-table:not(.blk-figures) :global(thead) { display: none; }
		.blk-paper .blk-table:not(.blk-figures) :global(th) { display: block; min-width: 0; padding: 0 !important; overflow-wrap: anywhere; }
		.blk-paper .blk-table:not(.blk-figures) td::before { content: none; }
		/* The total's rule is one line across, not one over each word. */
		.blk-paper .blk-table:not(.blk-figures) tfoot tr:last-child { border-top: 2px solid var(--text); }
		.blk-paper .blk-table:not(.blk-figures) :global(tfoot tr:last-child > *) { border-top: 0; }
		.blk-paper .blk-table:not(.blk-figures) tfoot tr { padding: var(--space-2) 0; }
	}
	@media (max-width: 30rem) {
		.blk-bars { grid-template-columns: 1fr auto; row-gap: var(--space-4); }
		.blk-bars li { row-gap: var(--space-1); }
		.blk-bar { grid-column: 1 / -1; grid-row: 2; }
	}
</style>
