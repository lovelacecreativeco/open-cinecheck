<script lang="ts">
	// What a checked file leaves open, asked before Apply: words, day rates, how many, headings, gear that is already here.
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Notice from '$lib/components/ui/Notice.svelte';
	import Fold from '$lib/components/ui/Fold.svelte';
	import { whenText } from '$lib/format';
	import { titleCategory } from '$lib/sheets';
	import { n } from './words';
	import type { PageProps } from './$types';
	import type { Plan, SheetAnswer } from './words';
	let { data, form, plan, doable, stale = $bindable(), apart, unknownWords }: Pick<PageProps, 'data' | 'form'> & { plan: Plan; doable: boolean; stale: boolean; apart: string[]; unknownWords: Array<{ col: string; said: string }> } = $props();
	const joined = $derived((form as { joined?: Array<{ said: string; is: string; qty?: number }> } | null)?.joined ?? []);
	const f = $derived(form as SheetAnswer);
	const spec = $derived(data.spec);
	/** Every line shows, up to this many; past it, the rest fold away (never only a line or two). */
	const LISTED = 12, SPARE = 4;
	const heading = (x: { name: string; qty: number }) => x.qty === 1 && !!plan?.titles?.includes(x.name) && !apart.includes(x.name);
	/** A line that is several of a model here, while its tick is on ("Cinema camera body 3" is 3 of it). */
	const several = (x: { name: string; qty: number }) => (x.qty === 1 ? plan?.alike?.find((a) => a.qty && a.said === x.name && !apart.includes(x.name)) : undefined);
	/** Folded lines worth a look: one of a thing whose name ends in a number may be that many of it. */
	const odd = (l: Array<{ name: string; qty: number }>) => l.some((x) => x.qty === 1 && !several(x) && /[a-z]{3,}\s+\d{1,3}$/i.test(x.name));
</script>

{#snippet lines(l: Array<{ name: string; qty: number }>)}
	<ul class="listed">{#each l as x, i (i)}<li class:head={heading(x)}>{#if heading(x)}<span class="muted">Heading:</span> {x.name}{:else}{@const s = several(x)}<b>{(s?.qty ?? x.qty).toLocaleString('en-US')}</b> × {s?.is ?? x.name}{/if}</li>{/each}</ul>
{/snippet}

{#if unknownWords.length && plan.check && data.isAdmin}
	<section class="countable" aria-labelledby="words-h">
		<h3 class="sub-h" id="words-h">{unknownWords.length === 1 ? `What does “${unknownWords[0].said}” mean here?` : 'What do these words mean here?'}</h3>
		<p>Rows with {unknownWords.length === 1 ? 'it' : 'them'} stay out until you say. It’s kept, so the next file reads the same way.{#if data.sheet === 'items'}{' '}Gear that is out with somebody now is in service: bring it in, then check it out here.{/if}</p>
		<form method="POST" action={`?sheet=${data.sheet}&/match`} use:enhance={busy} class="match">
			<input type="hidden" name="sheet" value={data.sheet} />
			<input type="hidden" name="check" value={plan.check} />
			{#each unknownWords as w, i (i)}
				{@const col = spec.columns.find((c) => c.key === w.col)}
				<input type="hidden" name="word_{i}" value={w.said} />
				<input type="hidden" name="wcol_{i}" value={w.col} />
				<label class="pair" for="wto-{i}"><span>{col?.label ?? w.col} <b>“{w.said}”</b></span>
					<select id="wto-{i}" name="wto_{i}">
						<option value="">Leave those rows out</option>
						{#each col?.values ?? [] as v (v)}<option value={v}>Read it as {v.replace(/_/g, ' ')}</option>{/each}
					</select>
				</label>
			{/each}
			<button class="btn" data-busy="Checking again…">Read them this way</button>
		</form>
	</section>
{/if}
{#if plan.list}
	<section class="countable" aria-labelledby="list-h">
		<h3 class="sub-h" id="list-h">Read as a plain list</h3>
		{@render lines(plan.list.length > LISTED + SPARE ? plan.list.slice(0, LISTED) : plan.list)}
		{#if plan.list.length > LISTED + SPARE}
			<Fold title={n((plan.listTotal ?? plan.list.length) - LISTED, 'more line')} level={3} tone="quiet" open={odd(plan.list.slice(LISTED))}>{@render lines(plan.list.slice(LISTED))}{#if (plan.listTotal ?? 0) > plan.list.length}<p class="hint">The first {plan.list.length} are listed.</p>{/if}</Fold>
		{/if}
		<p class="hint">Not what you meant? Put the count after the name with a comma, like “7 Artisans lens, 1”, and check it again.</p>
	</section>
{/if}
{#if plan.prices?.length && plan.check && data.isAdmin}
	<section class="countable" aria-labelledby="price-h">
		<h3 class="sub-h" id="price-h">{plan.prices.length === 1 ? 'Is this price a day rate?' : 'Are these prices day rates?'}</h3>
		<form method="POST" action="?sheet=items&/rates" use:enhance={busy}>
			<input type="hidden" name="check" value={plan.check} />
			<p>The list doesn’t say. Untouched, {plan.prices.length === 1 ? 'it goes' : 'they go'} in the notes and nothing is charged by {plan.prices.length === 1 ? 'it' : 'them'}.</p>
			<ul class="count-list">{#each plan.prices as x, i (x.name)}<li><label class="choice" for="rate-{i}"><input type="checkbox" id="rate-{i}" name="rate" value={x.name} defaultChecked /><span>{x.name} <span class="muted">{x.said}</span></span></label></li>{/each}</ul>
			<button class="btn quiet" data-busy="Checking again…">Yes, set the ticked ones as day rates</button>
		</form>
	</section>
{/if}
{#if plan.columns.counts?.length && plan.check && data.isAdmin}
	<Notice tone="warn" title="Is “{plan.columns.counts[0]}” how many there are?">
		<p>This sheet doesn’t know that column, so each row would come in as one {spec.one}, whatever the number says.</p>
		<form method="POST" action="?sheet=items&/match" use:enhance={busy} class="read-count">
			<input type="hidden" name="sheet" value="items" />
			<input type="hidden" name="check" value={plan.check} />
			<input type="hidden" name="said_0" value={plan.columns.counts[0]} />
			<input type="hidden" name="to_0" value="col:quantity" />
			<button class="btn" data-busy="Checking again…">Yes, read it as Quantity</button>
			<span class="hint">If not, carry on: it is left out.</span>
		</form>
	</Notice>
{/if}
{#each (plan.columns.guessed ?? []).filter((g) => g.kept && g.key === 'quantity') as g (g.said)}
	{#if plan.check && data.isAdmin}
		<Notice tone="info" title="“{g.said}” is read as how many there are">
			<form method="POST" action="?sheet=items&/match" use:enhance={busy} class="read-count">
				<input type="hidden" name="sheet" value="items" />
				<input type="hidden" name="check" value={plan.check} />
				<input type="hidden" name="said_0" value={g.said} />
				<input type="hidden" name="to_0" value="forget" />
				<span>You said so, and later files with this column are read the same way.</span>
				<button class="btn quiet" data-busy="Checking again…">Not this one: forget it</button>
			</form>
		</Notice>
	{/if}
{/each}
{#if plan.again}<Notice tone="warn" title="This file is in already"><p>It was imported {whenText(plan.again)}. Applying it again adds {plan.added === 1 ? 'this' : `these ${plan.added.toLocaleString('en-US')}`} a second time.</p></Notice>{/if}
{#if joined.length}
	<p class="hint" role="status">{joined.map((j) => `“${j.said}” now counts as ${j.qty ? `${j.qty} of ` : ''}“${j.is}”`).join(', ')}. Not right? Check the list again from the start: nothing has been added yet.</p>
{/if}
{#if (plan.titles?.length || plan.alike?.length || plan.countable?.length) && plan.check && data.isAdmin}
	<!-- One form: Apply sends every tick on the page, so what is ticked is what happens. -->
	<form method="POST" action="?sheet=items&/keep" use:enhance={busy} id="ticks" onchange={() => (stale = true)}>
		<input type="hidden" name="check" value={plan.check} />
		{#if plan.titles?.length}
			<section class="countable" aria-labelledby="title-h">
				<h3 class="sub-h" id="title-h">{plan.titles.length === 1 ? `Is “${plan.titles[0]}” a heading?` : 'Are these headings?'}</h3>
				<p>Ticked, {plan.titles.length === 1 ? 'it isn’t gear' : 'they aren’t gear'}, and new gear under a heading goes in its category. Without the tick, {plan.titles.length === 1 ? 'it' : 'each'} comes in as one more thing to book.</p>
				<ul class="count-list">{#each plan.titles as h, i (h)}<li><input type="hidden" name="heading" value={h} /><label class="choice" for="title-{i}"><input type="checkbox" id="title-{i}" name="title" value={h} defaultChecked={!apart.includes(h)} /><span>{h} <span class="muted">{titleCategory(h) ? `category ${titleCategory(h)}` : 'left out'}</span></span></label></li>{/each}</ul>
			</section>
		{/if}
		{#if plan.alike?.length}
			<section class="countable" aria-labelledby="alike-h">
				<h3 class="sub-h" id="alike-h">{plan.alike.length === 1 ? (plan.alike[0].qty ? `Is “${plan.alike[0].said}” ${plan.alike[0].qty} of ${plan.alike[0].is}?` : `Is “${plan.alike[0].said}” your “${plan.alike[0].is}”?`) : 'Are these the same thing?'}</h3>
				<p>Ticked, they go together. Without the tick, {plan.alike.length === 1 ? 'it' : 'each'} becomes a second model with a count of its own.</p>
				<ul class="count-list">{#each plan.alike as a, i (a.said)}<li><input type="hidden" name="alike" value={a.said} /><label class="choice" for="alike-{i}"><input type="checkbox" id="alike-{i}" name="same" value={a.said} defaultChecked={!apart.includes(a.said)} /><span>{a.said} is {a.qty ? `${a.qty} of ` : ''}{a.is}</span></label></li>{/each}</ul>
			</section>
		{/if}
		{#if plan.countable?.length}
			<section class="countable" aria-labelledby="count-h">
				<h3 class="sub-h" id="count-h">Does each piece need its own label?</h3>
				<p>Everything gets one, so you know which piece went out. Tick what you only count, like sandbags and cables: no labels, just how many are on the shelf.</p>
				<ul class="count-list">
					{#each plan.countable as m, i (m.name)}
						<li><input type="hidden" name="asked" value={m.name} /><label class="choice" for="count-{i}"><input type="checkbox" id="count-{i}" name="counted" value={m.name} defaultChecked={m.counted} /><span>{m.name} <span class="muted">{m.qty.toLocaleString('en-US')}</span></span></label></li>
					{/each}
				</ul>
			</section>
		{/if}
		<p class="by-ticks">{#if f && 'kept' in f && f.kept}<span class="hint" role="status">Done. The numbers below are up to date.</span>{:else if doable}<span class="hint">Apply goes by the ticks as you leave them.</span>{/if} <button class="btn quiet" data-busy="Checking again…">See the numbers with these ticks</button></p>
	</form>
{/if}

<style>
	.match { display: grid; gap: var(--space-3); justify-items: start; }
	.pair { display: grid; gap: var(--space-1); max-width: 100%; }
	.pair select { max-width: 100%; }
	.listed { list-style: none; margin: 0 0 var(--space-3); padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 15rem), 1fr)); gap: var(--space-1) var(--space-4); }
	.listed li { overflow-wrap: anywhere; }
	/* What is under a heading is under it: each heading starts a new row. */
	.listed .head { grid-column: 1 / -1; }
	.listed b { display: inline-block; min-width: 2.5em; text-align: right; }
	@media (max-width: 40rem) {
		:global(.page-head.sheets-head + .sub) { display: none; }
	}
	/* A phone on its side (a short screen): the counts and Apply on one line, so Apply is on the first screen after a
	   check, and the header's line dropped as on an upright phone. */
	@media (max-height: 30rem) {
		:global(.page-head.sheets-head + .sub) { display: none; }
	}
	.sub-h { margin: var(--space-4) 0 var(--space-2); }
	.read-count { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); margin-top: var(--space-2); }
	.countable { margin: var(--space-4) 0; padding: var(--space-3) var(--space-4) var(--space-4); border: 1px solid var(--line); border-radius: var(--radius); }
	.countable .sub-h { margin-top: 0; }
	.countable p { margin: 0 0 var(--space-3); }
	.count-list { list-style: none; margin: 0 0 var(--space-3); padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 15rem), 1fr)); gap: 0 var(--space-4); max-height: 22rem; overflow-y: auto; }
	.by-ticks { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); margin: 0 0 var(--space-4); }
	/* On a phone the list is as long as it is: a box that scrolls inside the page hides its last names. */
	@media (max-width: 40rem) { .count-list { max-height: none; } }
</style>
