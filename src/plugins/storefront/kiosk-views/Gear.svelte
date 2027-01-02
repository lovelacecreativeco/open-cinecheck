<script lang="ts">
	// Step two: what can be rented on the dates, and the list so far.
	import { formAnswer } from '$lib/form-answer';
	import FormName from '$lib/components/FormName.svelte';
	import Steps from './Steps.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import type { RentData } from '../kiosk.ts';
	import type { FormAnswer } from '$lib/form-answer';
	let { d, f, act, stepAt }: { d: Extract<RentData, { view: 'gear' }>; f: FormAnswer | null; act: string; stepAt: (step: string) => string } = $props();
	const { errs, val } = formAnswer(() => f);
</script>

<Steps current="gear" />
<h1>Choose your gear</h1>
<p class="when">From {d.chosen.from} to {d.chosen.to}. <a href={stepAt('dates')}>Change dates</a></p>
{#if d.added && !d.addedKey}<Notice tone="ok" focus>{d.added}</Notice>{/if}
{#if f?.ok && f.message}<Notice tone="ok" focus>{f.message}</Notice>{/if}
{#if d.items.length}
	<ul class="grid" aria-label="Gear you can rent">
		{#each d.items as item (item.key)}
			{@const fid = `add-${item.key}`}
			{@const e = errs(fid)}
			<li class="product" id="item-{item.key}">
				{#if item.photos}<div class="photo many">{#each item.photos as g (g.src)}<img src={g.src} alt="" width={g.w} height={g.h} loading="lazy" decoding="async" />{/each}</div>
				{:else if item.photo}<div class="photo"><img src={item.photo.src} alt={item.photo.alt} width={item.photo.w} height={item.photo.h} loading="lazy" decoding="async" /></div>{/if}
				<h2>{item.name}</h2>
				{#if item.dayText}<p class="price">{item.dayText}</p>{/if}
				{#if item.blurb}<p class="blurb">{item.blurb}</p>{/if}
				{#if item.inside}<details class="inside"><summary>What’s in it<span class="visually-hidden">: {item.name}</span></summary><ul>{#each item.inside as x, k (k)}<li>{x}</li>{/each}</ul></details>{/if}
				{#if item.free === 0 && item.inCart && d.counts}
					<p class="free all-in"><span aria-hidden="true">✓</span> {item.inCart === 1 ? 'It’s on your list' : `All ${item.inCart} are on your list`}</p>
				{:else}
					<p class="free" class:none={item.free === 0}><span aria-hidden="true">{item.free === 0 ? '✕' : '✓'}</span> {item.freeText}{#if item.inCart}{' '}(you have {item.inCart} on your list){/if}</p>
				{/if}
				{#if d.addedKey === item.key && d.added}<Notice tone="ok" focus>{d.added}</Notice>{/if}
				{#if f?._form === fid && f.message && !f.ok}<Notice tone="error" focus>{f.message}</Notice>{/if}
				{#if item.free > 0}
					<form method="POST" action={act} class="add" novalidate>
						<FormName action="add" of={fid} />
						<input type="hidden" name="target" value={item.key} />
						<input type="hidden" name="from" value={d.dates.from} />
						<input type="hidden" name="to" value={d.dates.to} />
						<div class="field qty">
							<label for="qty-{item.key}">How many<span class="visually-hidden">{` of ${item.name}`}</span></label>
							<input id="qty-{item.key}" name="qty" type="number" inputmode="numeric" min="1" max={d.counts ? item.free : undefined} defaultValue={val(fid, 'qty', '1')} required aria-invalid={e?.qty ? 'true' : undefined} aria-describedby={e?.qty ? `qty-${item.key}-error` : undefined} />
							{#if e?.qty}<p class="error-text" id="qty-{item.key}-error">{e.qty}</p>{/if}
						</div>
						<button class="btn primary" aria-label="Add {item.name} to my list">Add</button>
					</form>
				{/if}
			</li>
		{/each}
	</ul>
{:else}
	<p>Nothing can be rented on this screen yet. Ask at the counter.</p>
{/if}
<section class="card list" aria-labelledby="list-h">
	<h2 id="list-h">Your list</h2>
	{#if d.list.length}
		<ul>{#each d.list as l (l.key)}<li>{l.qty} × {l.name}</li>{/each}</ul>
	{:else}
		<p class="muted">Nothing yet. Add gear above.</p>
	{/if}
</section>
<!-- Stuck to the bottom of the screen while the gear scrolls, so Next is always one press away. -->
{#if d.list.length}
	<div class="next-bar">
		<p class="next-count"><a href="#list-h">Your list ({d.count})</a></p>
		<a class="btn primary big" href={stepAt('invoice')}>Next: see your invoice</a>
	</div>
{/if}

<style>
	/* A kiosk is a touch screen: every link is a whole finger's target. */
	:global(.kiosk) a:not(.btn) { display: inline-flex; align-items: center; min-height: max(44px, var(--target)); }
	/* A kiosk is a touch screen: every link (Change dates, Add more gear, Your list) is a whole finger's target. */
	.when { font-size: var(--text-md); }
	.big { min-height: calc(var(--target) * 1.25); padding-inline: var(--space-6); font-size: var(--text-md); }
	.grid { list-style: none; margin: var(--space-4) 0 var(--space-5); padding: 0; display: grid; gap: var(--space-4); grid-template-columns: repeat(auto-fill, minmax(min(100%, 15rem), 1fr)); }
	.product { background: var(--panel); border: 1px solid var(--card-line); border-radius: var(--radius-card); box-shadow: var(--card-shadow); padding: var(--space-4); display: flex; flex-direction: column; gap: var(--space-1); min-width: 0; }
	.product h2 { margin: var(--space-2) 0 0; font-size: var(--text-md); }
	.product p { margin: 0; }
	/* After Add the page lands on this card (its anchor), clear of the bar stuck at the bottom. */
	.product { scroll-margin: var(--space-4) 0 8rem; }
	.product:target { border-color: var(--accent-ink); box-shadow: 0 0 0 1px var(--accent-ink); }
	.photo { aspect-ratio: 4 / 3; background: var(--photo-bg); border-radius: var(--radius-sm); overflow: hidden; display: flex; align-items: center; justify-content: center; }
	.photo img { width: 100%; height: 100%; object-fit: contain; }
	.photo.many { display: grid; grid-template-columns: 1fr 1fr; gap: 2px; }
	.photo.many img { min-width: 0; min-height: 0; }
	.price { font-weight: var(--weight-bold); }
	.blurb { color: var(--muted); }
	.inside { font-size: var(--text-sm); }
	.inside ul { margin: 0 0 var(--space-2); padding-left: var(--space-5); }
	.free { font-weight: var(--weight-semibold); color: var(--ok); }
	.free.none { color: var(--err); }
	.free.all-in { color: var(--muted); }
	.add { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); align-items: flex-end; margin-top: auto; padding-top: var(--space-2); }
	.add .field { margin: 0; }
	.qty input { width: 6rem; }
	.list ul { padding-left: var(--space-5); }
	.next-bar { position: sticky; bottom: 0; z-index: 5; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2) var(--space-4); margin-top: var(--space-4); padding: var(--space-3); background: var(--panel); border: 1px solid var(--line-strong); border-radius: var(--radius-card); box-shadow: var(--shadow-2); }
	.next-count { margin: 0; font-weight: var(--weight-bold); font-size: var(--text-md); }
	.next-count a { color: var(--text); }
	.next-bar .btn { flex: 1 1 14rem; justify-content: center; }
</style>
