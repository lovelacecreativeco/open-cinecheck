<script lang="ts">
	import { js } from '$lib/js-on.svelte';
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import { busy } from '$lib/busy';
	import Field from '$lib/components/Field.svelte';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	import { lower } from '$lib/terms';
	import Icon from '$lib/components/Icon.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	let { data, form } = $props();
	const t = $derived(data.terms);
	const e = $derived((form?.errors ?? {}) as Record<string, string>);
	const v = $derived((form?.values ?? {}) as Record<string, string>);
	const groups = $derived([...new Set(data.gear.map((g) => g.group))]);
	// A filter over the gear list and a running count beside Book it: with JavaScript only; without it the
	// list is the whole catalog, as before.
	let filter = $state('');
	// How many of each are typed, so a number the new dates can't meet is said beside it.
	// svelte-ignore state_referenced_locally
	let typedQty = $state<Record<string, number>>(numbers({ ...data.qty, ...((form?.values ?? {}) as Record<string, string>) }));
	const chosen = $derived(data.gear.reduce((n, g) => n + (typedQty[g.key] ?? 0), 0));
	const tooMany = $derived(data.gear.filter((g) => over(g)).slice(0, 3));
	const over = (x: { key: string; free: number }) => (typedQty[x.key] ?? 0) > x.free;
	function numbers(from: Record<string, string>) {
		return Object.fromEntries(Object.entries(from).filter(([k, n]) => /^[mkos]_\d+$/.test(k) && Number.isInteger(Number(n)) && Number(n) > 0).map(([k, n]) => [k, Number(n)]));
	}
	// With JavaScript the page keeps up by itself: new dates bring the free numbers for them, and a number, a person
	// or a date brings the price (when a plugin prices bookings). Without it, the button under the dates does both.
	let livePrice = $state<typeof data.price | undefined>(undefined);
	const price = $derived(livePrice === undefined ? data.price : livePrice);
	/** Said in the total's place while it is worked out, or when it can't be: an old total never stands beside new numbers. */
	let priceSay = $state('');
	const clearPrice = (say: string) => { if (price) { livePrice = { ...price, total: null, text: '' }; priceSay = say; } };
	let datesSay = $state('');
	let dateError = $state('');
	// svelte-ignore state_referenced_locally
	let noEnd = $state(form ? v.no_end === 'yes' : data.noEnd);
	let checking = $state(false);
	let timer: ReturnType<typeof setTimeout> | undefined;
	let asks = 0;
	let pending = false;
	let formEl = $state<HTMLFormElement>();
	function address(f: HTMLFormElement) {
		const q = new URLSearchParams();
		for (const [k, x] of new FormData(f)) if ((/^[mkos]_\d+$/.test(k) || ['borrower', 'pickup', 'return', 'no_end'].includes(k)) && String(x)) q.set(k, String(x));
		return q;
	}
	function later(ms: number, what: (q: URLSearchParams, mine: number) => Promise<void>) {
		clearTimeout(timer);
		const mine = ++asks;
		timer = setTimeout(() => { if (formEl) void what(address(formEl), mine); }, ms);
	}
	async function askPrice(q: URLSearchParams, mine: number) {
		try {
			const r = await fetch(`/admin/bookings/new/price?${q}`);
			if (!r.ok || r.redirected) throw new Error(String(r.status));
			const answer = await r.json();
			if (mine === asks) { livePrice = answer; priceSay = ''; }
		} catch {
			// Offline, signed out or a server error: say so, and book anyway (the booking's page has its price).
			if (mine === asks) priceSay = 'The price couldn’t be worked out just now. The next page shows it.';
		}
	}
	async function askFree(q: URLSearchParams, mine: number) {
		pending = false;
		checking = true;
		try {
			await goto(`/admin/bookings/new?${q}`, { replaceState: true, keepFocus: true, noScroll: true });
			if (mine === asks) { livePrice = undefined; priceSay = ''; datesSay = 'Free numbers updated for these dates.'; }
		} finally { checking = false; }
	}
	function datesChanged() {
		if (!formEl) return;
		const q = address(formEl), from = q.get('pickup') ?? '', to = noEnd ? '9999' : (q.get('return') ?? '');
		datesSay = '';
		dateError = '';
		stopAsking();
		// No total for dates that aren't there: it comes back with the next answer.
		clearPrice(from && to && to > from ? 'Working out the price…' : '');
		// A year half typed reads as year 2 or 20: wait for the rest.
		if (from < '2000' || to < '2000') return;
		if (to <= from) dateError = 'The return time must be after the pickup time.';
		else { pending = true; later(500, askFree); }
	}
	function stopAsking() { clearTimeout(timer); asks++; pending = false; }
	// On a phone a category starts with six (a store room has a hundred kinds); a number typed or a search shows its row.
	const SOME = 6;
	let whole = $state<Record<string, boolean>>({});
	const folded = (i: number, x: { key: string; group: string }) =>
		js.on && i >= SOME && !whole[x.group] && !filter.trim() && !Number(typedQty?.[x.key] ?? v[x.key] ?? data.qty[x.key] ?? 0) && !e[x.key];
	const shown = (name: string, group: string) => !filter.trim() || `${name} ${group}`.toLowerCase().includes(filter.trim().toLowerCase());
	function changed(ev: Event) {
		const f = ev.currentTarget as HTMLFormElement, name = (ev.target as HTMLInputElement).name;
		if (name === 'no_end') noEnd = (ev.target as HTMLInputElement).checked;
		if (name === 'pickup' || name === 'return' || name === 'no_end') return datesChanged();
		if (/^[mkos]_/.test(name)) typedQty = numbers(Object.fromEntries([...f.querySelectorAll<HTMLInputElement>('.gear input[type=number]')].map((i) => [i.name, i.value])));
		// A date still waiting to be asked about brings the price with it.
		if (price && !dateError && !checking && (/^[mkos]_/.test(name) || name === 'borrower' || name === 'who')) {
			clearPrice('Working out the price…');
			later(250, pending ? askFree : askPrice);
		}
	}
	// Borrower search: typing narrows the list at once and chooses the only match (JavaScript); without it, Find
	// sends the whole form as a GET and the server narrows it, keeping the dates and numbers.
	// svelte-ignore state_referenced_locally
	let who = $state(data.who ?? '');
	// svelte-ignore state_referenced_locally
	let pick = $state((form?.values as Record<string, string> | undefined)?.borrower ?? data.borrower ?? '');
	const words = $derived(who.toLowerCase().split(/\s+/).filter(Boolean));
	const fits = (b: { name: string; group_name: string }) => {
		const hay = `${b.name} ${b.group_name}`.toLowerCase().split(/[^\p{L}\p{N}]+/u);
		return words.every((w) => hay.some((h) => h.startsWith(w)));
	};
	const listed = $derived(js.on && words.length ? data.borrowers.filter((b) => fits(b) || String(b.id) === pick) : data.borrowers);
	const matchCount = $derived(js.on ? (words.length ? data.borrowers.filter(fits).length : null) : data.foundCount);
	function typed() {
		const only = data.borrowers.filter(fits);
		if (words.length && only.length === 1) pick = String(only[0].id);
	}
	const labels = $derived(
		Object.fromEntries([
			['borrower', t.borrower], ['pickup', 'Pickup'], ['return', 'Return'], ['gear', t.gear], ['allow_reason', 'Why'], ['note', 'Note'],
			['refused', 'Refused'], ...data.gear.map((g) => [g.key, g.name])
		])
	);
	type Instead = {
		instead: Array<{ name: string; qty: number; most: number | null; next: { words: string; href: string } | null; like: Array<{ name: string; href: string }> }>;
		links: Array<{ label: string; href: string }>
	};
	const instead = $derived((form as { instead?: Instead | null } | null)?.instead ?? (form ? null : (data.instead as Instead | null)));
	const refusal = $derived(form as { refused?: Array<{ source: string; message: string; key: string }>; mayAllow?: boolean } | null);
	// A rule's refusal about one field (a return day past the end of a term) is said once, under that field: the
	// summary at the top names the field, and the refusal box points to it.
	const underField = $derived(Object.keys(e).filter((k) => k !== 'refused' && refusal?.refused?.some((r) => r.message === e[k])));
	const saidUnder = (m: string) => underField.find((k) => e[k] === m);
</script>

<svelte:head><title>New {lower(t.booking)} • {data.program.name}</title></svelte:head>

<PageHeader title="New {lower(t.booking)}" crumbs={[{ href: '/admin/bookings', label: t.bookings }]} />

<ErrorSummary errors={form?.errors} {labels} brief={underField} />

<form method="POST" use:enhance={busy} oninput={changed} onsubmit={stopAsking} bind:this={formEl}>
	<!-- After a refusal, Enter (in Why, say) books: the first submit button is the one Enter presses, not Find. -->
	{#if refusal?.refused?.length}<button class="sr-only" tabindex="-1" aria-hidden="true">Book it</button>{/if}
	<section class="panel" aria-labelledby="who-h">
		<h2 id="who-h">Who and when</h2>
		{#if data.borrowers.length === 0}
			<p>No {lower(t.borrowers)} yet. <a href="/admin/borrowers/new?then=book">Add one first.</a></p>
		{/if}
		{#if data.total > 1}
			<div class="find-who">
				<Field id="who" label="Search by name or group" hint="Type part of a name; the list below narrows.">
					{#snippet control(a)}<input type="search" name="who" bind:value={who} oninput={typed} onkeydown={(ev) => { if (ev.key === 'Enter' && js.on) ev.preventDefault(); }} autocomplete="off" {...a} />{/snippet}
				</Field>
				<button class="btn quiet nojs-only" formmethod="GET" formnovalidate>Find</button>
			</div>
			{#if matchCount !== null}<p class="hint" role="status">{matchCount === 0 ? `Nobody matches “${who.trim()}”.` : matchCount === 1 ? 'One match: chosen below.' : `${matchCount} match.`}</p>{/if}
		{/if}
		<div class="row">
			<Field id="borrower" label={t.borrower} error={e.borrower}>
				{#snippet control(a)}
					<select name="borrower" {...a} required bind:value={pick}>
						<option value="">Choose…</option>
						{#each listed as b (b.id)}<option value={String(b.id)}>{b.name}{b.group_name ? ` (${b.group_name})` : ''}</option>{/each}
					</select>
				{/snippet}
			</Field>
			<Field id="pickup" label="Pickup" error={e.pickup}>
				{#snippet control(a)}<input type="datetime-local" name="pickup" {...a} defaultValue={v.pickup ?? data.pickup} required />{/snippet}
			</Field>
			<Field id="return" label="Return" error={dateError || (e.return ?? data.dateProblem)}>
				{#snippet control(a)}<input type="datetime-local" name="return" {...a} defaultValue={v.return ?? data.ret} required disabled={js.on && noEnd} />{/snippet}
			</Field>
		</div>
		<label class="check"><input type="checkbox" name="no_end" value="yes" checked={noEnd} /> <span>No end date <span class="muted">It stays out until it is brought back, and is never late.</span></span></label>
		<button class="btn quiet nojs-only" formmethod="GET" formnovalidate>Show what’s free for these dates</button>
		<p class="hint nojs-only">Changed the dates or the numbers? Press this to update what’s free{data.price ? ' and the price' : ''}.</p>
		{#if js.on}<p class="hint" role="status">{checking ? 'Checking what’s free…' : datesSay}</p>{/if}
		<div class="fast">
			<button class="btn quiet" name="start" value="scan"><Icon name="scan" />Start scanning instead</button>
			<p class="hint">The quick way: skip the list below and scan each label on the next page. Each one is added and goes out.</p>
		</div>
	</section>

	{#if refusal?.refused?.length}
		<section class="refused" id="refused" tabindex="-1" aria-labelledby="refused-h">
			<h2 id="refused-h">Refused by {refusal.refused.length === 1 ? 'a rule' : `${refusal.refused.length} rules`}</h2>
			<ul>
				{#each refusal.refused as r, i (i)}{@const k = saidUnder(r.message)}<li><strong>{r.source}:</strong> {#if k}<a href="#{k}">see {labels[k] ?? k}, above</a>{:else}{r.message}{/if}</li>{/each}
			</ul>
			{#each refusal.refused as r, i (i)}<input type="hidden" name="seen" value={r.key} />{/each}
			{#if refusal.mayAllow}
				<label class="choice" for="allow"><input type="checkbox" id="allow" name="allow" value="yes" checked={v.allow === 'yes'} /> Allow this once</label>
				<p class="hint">Only what is listed here is allowed.</p>
				<Field id="allow_reason" label="Why" hint="Kept on the {lower(t.booking)}’s record and listed under Settings → Rules." error={e.allow_reason}>
					{#snippet control(a)}<input type="text" name="allow_reason" maxlength="300" {...a} defaultValue={v.allow_reason ?? ''} />{/snippet}
				</Field>
				<button class="btn">Book it anyway</button>
			{:else}
				<p class="hint">Change the times or the gear. Someone who may allow a refused {lower(t.booking)} once can make it anyway.</p>
			{/if}
		</section>
	{/if}
	{#if instead?.instead.length}
		<section class="panel instead" aria-labelledby="instead-h">
			<h2 id="instead-h" tabindex="-1">What would work</h2>
			<ul>
				{#each instead.instead as x (x.name)}
					<li>
						<b>{x.qty} × {x.name}</b>
						{#if x.most !== null}<span>There {x.most === 1 ? 'is' : 'are'} only {x.most} in all.</span>
						{:else if x.next}<span>Free for as long from <a href={x.next.href}>{x.next.words}</a></span>
						{:else}<span>Not free for that long in the next 60 days.</span>{/if}
						{#if x.like.length}<span>Free for these dates: {#each x.like as l, i (l.href)}{i ? ' ' : ''}<span class="one"><a href={l.href}>{l.name}</a>{i < x.like.length - 1 ? ',' : ''}</span>{/each}</span>{/if}
					</li>
				{/each}
			</ul>
			{#if instead.links.length}<p class="also">{#each instead.links as l, i (l.href + i)}<a class="btn small quiet" href={l.href}>{l.label}</a>{/each}</p>{/if}
		</section>
	{/if}
	<section class="panel" aria-labelledby="gear-h">
		<h2 id="gear-h">What they’re taking</h2>
		{#if e.gear}<p class="error-text" id="gear">{e.gear}</p>{/if}
		{#if !data.gear.length}
			<p class="muted">{data.datesOk ? `Nothing is in service yet. Add ${lower(t.gear)} first.` : 'Choose dates to see what’s free.'}</p>
		{/if}
		{#if js.on && data.gear.length > 8}
			<div class="field filter"><label for="gear-filter">Find {lower(t.gear)}</label><input id="gear-filter" type="search" bind:value={filter} autocomplete="off" placeholder="Camera, tripod, mic…" /></div>
		{/if}
		{#each groups as g (g)}
			<div class="group" class:hide={!data.gear.some((x) => x.group === g && shown(x.name, x.group))}>
			<h3>{g}</h3>
			<div class="table-wrap gear">
				<table>
					<thead><tr><th>Item</th><th class="num">Free</th><th>How many</th></tr></thead>
					<tbody>
						{#each data.gear.filter((x) => x.group === g) as x, i (x.key)}
							<tr class:hide={!shown(x.name, x.group)} class:later={folded(i, x)}>
								<td><label for={x.key} class="named">{#if x.pic}<img class="thumb" src={x.pic} alt="" width="40" height="30" loading="lazy" decoding="async" />{/if}<span>{x.name}</span></label>{#if x.inside}<details class="inside"><summary>What’s in it<span class="sr-only">: {x.name}</span></summary><ul>{#each x.inside as p, k (k)}<li>{p}</li>{/each}</ul></details>{/if}{#if price?.rates[x.key]}<span class="rate" class:under-pic={!!x.pic} id="{x.key}-rate">{price.rates[x.key]}</span>{/if}{#if x.late}<span class="late" class:under-pic={!!x.pic} id="{x.key}-late">{x.late}</span>{/if}</td>
								<td class="num">{x.free === 0 ? 'None free' : x.free}</td>
								<td>
									<input type="number" id={x.key} name={x.key} min="0" max={x.free} defaultValue={v[x.key] ?? data.qty[x.key] ?? ''}
										aria-invalid={e[x.key] || over(x) ? 'true' : undefined} aria-describedby={[price?.rates[x.key] && `${x.key}-rate`, x.late && `${x.key}-late`, (e[x.key] || over(x)) && `${x.key}-error`].filter(Boolean).join(' ') || undefined} disabled={x.free === 0 && !e[x.key] && !over(x)} />
									{#if e[x.key]}<p class="error-text" id="{x.key}-error">{e[x.key]}</p>
									{:else if over(x)}<p class="error-text" id="{x.key}-error">{x.free ? `Only ${x.free} free` : 'None free'}<span class="wide-only">{' '}for these dates.</span></p>{/if}
									{#if !x.inside && data.datesOk && (x.free === 0 || over(x))}<button class="btn small quiet when" name="ask" value={x.key} formmethod="GET" formaction="/admin/bookings/new#instead-h" formnovalidate>When is it free?<span class="visually-hidden">{' '}{x.name}</span></button>{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			{#if js.on && !whole[g] && !filter.trim()}
				{@const left = data.gear.filter((x) => x.group === g).filter((x, i) => folded(i, x)).length}
				{#if left}<button type="button" class="btn quiet rest" onclick={(ev) => { const rows = (ev.currentTarget.previousElementSibling as HTMLElement).querySelectorAll<HTMLElement>('tr.later input:not([disabled])'); whole[g] = true; rows[0]?.focus({ preventScroll: true }); }}>Show {left} more<span class="visually-hidden">{' '}in {g}</span></button>{/if}
			{/if}
			</div>
		{/each}
	</section>
	<section class="panel" aria-label="Note">
	<Field id="note" label="Note (optional)" hint="For staff: shown at the top of the {lower(t.booking)}’s page and on its pull list." error={e.note}>
		{#snippet control(a)}<textarea name="note" rows="2" maxlength="500" {...a} defaultValue={v.note ?? ''}></textarea>{/snippet}
	</Field>
	</section>
	{#if price?.note}<p class="hint price-note">{price.note}</p>{/if}
	<!-- The bar sticks to the bottom only once something is chosen (always without JavaScript), one line. -->
	<div class="book-bar" class:stuck={!js.on || chosen > 0}>
		<button class="btn">Book it</button>
		{#if js.on || price?.text}<p class="hint" aria-live="polite">{#if price?.text && chosen > 0}{#if price.total}<strong class="total">{price.total}</strong>{' '}{/if}{price.text}.{' '}{:else if priceSay && chosen > 0}{priceSay}{' '}{/if}{chosen === 0 ? 'Nothing chosen yet.' : `${chosen} chosen.`}{#each tooMany as g (g.key)}{' '}<strong class="error-text">{g.name}: {g.free ? `only ${g.free} free` : 'none free'}.</strong>{/each}{#if !price?.text && !priceSay}<span class="more">{' '}The next page takes the scans.</span>{/if}</p>{/if}
	</div>
</form>

<style>
	.rest { display: none; }
	@media (max-width: 40rem) {
		tr.later { display: none; }
		.rest { display: flex; width: 100%; margin-top: var(--space-2); }
	}
	.when { display: block; margin-top: var(--space-1); }
	.instead ul { margin: 0; padding: 0; list-style: none; display: grid; gap: var(--space-3); }
	.instead li { display: grid; gap: var(--space-1); }
	.instead a:not(.btn) { display: inline-block; min-height: 24px; }
	.instead .one { display: inline-block; }
	.instead .also { display: flex; flex-wrap: wrap; gap: var(--space-2); margin: var(--space-3) 0 0; }
	.refused { margin: var(--space-4) 0; padding: var(--space-3) var(--space-4); border: 2px solid var(--err); border-radius: var(--radius); background: var(--err-bg); }
	.refused h2 { font-size: var(--text-lg, 1.125rem); margin: 0 0 var(--space-2); }
	.refused ul { margin: 0 0 var(--space-3); }
	.find-who { display: flex; flex-wrap: wrap; align-items: end; gap: var(--space-3); margin-bottom: var(--field-gap); }
	.find-who :global(.field) { margin-bottom: 0; flex: 1 1 14rem; }
	.gear { margin-bottom: var(--space-4); }
	.gear label { font-weight: var(--weight-regular); margin: 0; }
	.named { display: flex; gap: var(--space-2); align-items: center; }
	.thumb { flex: none; width: 2.5rem; height: 1.875rem; object-fit: contain; background: var(--pic-bg); border-radius: var(--radius-xs); border: 1px solid var(--line); }
	.gear table { table-layout: fixed; }
	.gear th:nth-child(2) { width: 6rem; }
	.gear th:nth-child(3) { width: 8rem; }
	.gear th { white-space: normal; }
	.hide { display: none; }
	.filter { max-width: 24rem; }
	/* Book it stays in reach however long the catalog is. */
	.book-bar { display: flex; flex-wrap: nowrap; align-items: center; gap: var(--space-3); padding: var(--space-3) 0; background: var(--canvas); border-top: 1px solid var(--line); }
	.book-bar.stuck { position: sticky; bottom: 0; z-index: 2; }
	.book-bar .hint { margin: 0; min-width: 0; }
	.book-bar .btn { flex: none; white-space: nowrap; }
	@media (max-width: 30rem), (max-height: 32rem) { .book-bar .more { display: none; } }
	/* At 280 px nothing on this page is wider than the screen. */
	/* An error under one box leaves the three labels on one line. */
	.row { align-items: flex-start; }
	.row :global(.field), .row :global(input), .row :global(select) { min-width: 0; max-width: 100%; }
	/* A phone keeps the names readable: narrow number columns, and the picture goes first. */
	@media (max-width: 40rem) {
		.wide-only { display: none; }
		.gear th:nth-child(2) { width: 3.75rem; }
		.gear th:nth-child(3) { width: 6rem; }
		.gear :is(td, th) { padding-inline: var(--space-2); }
	}
	@media (max-width: 20rem) {
		.gear th:nth-child(2) { width: 4rem; }
		.gear th:nth-child(3) { width: 4.5rem; }
		.gear input { max-width: 100%; }
	}
	.fast { margin-top: var(--space-4); padding-top: var(--space-4); border-top: 1px solid var(--line); }
	.fast .hint { margin: var(--space-2) 0 0; }
	.gear input { max-width: 7rem; }
	:is(.rate, .late).under-pic { padding-left: calc(2.5rem + var(--space-2)); }
	@media (max-width: 24rem) { .thumb { display: none; } :is(.rate, .late).under-pic { padding-left: 0; } }
	.rate { display: block; font-size: var(--text-meta); color: var(--muted); }
	.total { color: var(--text); font-size: var(--text-base, 1rem); font-variant-numeric: tabular-nums; }
	.price-note { margin: 0 0 var(--space-2); }
	.inside { font-size: var(--text-meta); color: var(--muted); }
	.inside summary { display: inline-flex; align-items: center; min-height: var(--target); cursor: pointer; }
	.inside ul { margin: 0 0 var(--space-2); padding-left: var(--space-5); }
	.late { display: block; font-size: var(--text-meta); font-weight: normal; color: var(--muted); overflow-wrap: anywhere; }
</style>
