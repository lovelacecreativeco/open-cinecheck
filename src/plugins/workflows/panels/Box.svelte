<script lang="ts">
	// One thing to fill in, drawn by what it takes: a list to choose from, people, a yes or no, or words with things from
	// the steps above put in.
	import FillBox from '../FillBox.svelte';
	import type { BoxView } from '../editor.ts';
	import type { Offers } from '../offers.ts';
	let { b, scope, offers, ways }: { b: BoxView; scope: string; offers: Offers[]; ways: Array<{ key: string; label: string }> } = $props();
	const id = $derived(`b-${scope}-${b.key}`);
</script>

{#if b.groups}
	<fieldset class="field ticks"><legend>{b.label}{#if b.required}{' '}<span class="need" title="Needed">*</span>{/if}</legend>
		{#if b.hint}<p class="hint">{b.hint}</p>{/if}
		<input type="hidden" name="m.{b.key}" value="1" />
		{#each b.groups as g (g.name)}{@const on = g.list.filter((x) => x.on).length}
			<details open={on > 0}><summary>{g.name}<span class="count">{on ? `${on} of ` : ''}{g.list.length}</span></summary>
				<ul>{#each g.list as x (x.value)}<li><label class="check"><input type="checkbox" name="b.{b.key}" value={x.value} checked={x.on} />{x.label}</label></li>{/each}</ul></details>
		{/each}
	</fieldset>
{:else if b.type === 'staff'}
	{@const some = !['admins', 'staff', 'maker', ''].includes(b.value)}
	<div class="field"><label for={id}>{b.label}{#if b.required}{' '}<span class="need" title="Needed">*</span>{/if}</label>
		<select {id} name="b.{b.key}"><option value="admins" selected={b.value === 'admins'}>The administrators</option><option value="staff" selected={b.value === 'staff'}>Everybody on the staff</option><option value="maker" selected={b.value === 'maker'}>Whoever published this workflow</option><option value="people" selected={some}>These people</option></select>
		<details class="people" open={some}><summary>These people</summary><ul>{#each b.people ?? [] as p (p.value)}<li><label class="check"><input type="checkbox" name="p.{b.key}" value={p.value} checked={p.on} onchange={(e) => { const s = (e.currentTarget.form?.elements.namedItem(`b.${b.key}`) as HTMLSelectElement | null); if (s) s.value = 'people'; }} />{p.label}</label></li>{/each}</ul></details>
		{#if b.hint}<p class="hint">{b.hint}</p>{/if}</div>
{:else if b.type === 'path' && !b.required && !b.options?.length}
	<!-- Nothing above gives a list, and it can be left out. -->
{:else if b.options}
	<div class="field"><label for={id}>{b.label}{#if b.required}{' '}<span class="need" title="Needed">*</span>{/if}</label>
		{#if b.type === 'path' && !b.options.length}<p class="hint">No step above gives a list. Add a search first, like “List bookings”.</p><input type="hidden" name="b.{b.key}" value={b.value} />
		{:else}<select {id} name="b.{b.key}">{#if !b.required || !b.value || !b.options.some((o) => o.value === b.value)}<option value="" selected={!b.value}>{b.required ? 'Choose' : 'Not set'}</option>{/if}{#each b.options as o (o.value)}<option value={o.value} selected={o.value === b.value}>{o.label}</option>{/each}</select>{/if}
		{#if b.hint}<p class="hint">{b.hint}</p>{/if}</div>
{:else if b.type === 'yesno'}
	<div class="field"><label for={id}>{b.label}</label><select {id} name="b.{b.key}"><option value="" selected={!b.value}>Not set</option><option value="yes" selected={b.value === 'yes'}>Yes</option><option value="no" selected={b.value === 'no'}>No</option></select>{#if b.hint}<p class="hint">{b.hint}</p>{/if}</div>
{:else if b.key === 'secret' || (b.key === 'at' && scope === 'trigger') || b.key === 'cron'}
	<div class="field"><label for={id}>{b.label}{#if b.required}{' '}<span class="need" title="Needed">*</span>{/if}</label><input type={b.key === 'secret' ? 'password' : b.key === 'at' ? 'time' : 'text'} autocomplete="off" {id} name="b.{b.key}" value={b.value} />{#if b.hint && b.key !== 'at'}<p class="hint">{b.hint}</p>{/if}</div>
{:else if b.key === 'form'}
	<div class="field"><label for={id}>{b.label}</label><textarea {id} name="b.{b.key}" rows="4" value={b.value}></textarea>{#if b.hint}<p class="hint">{b.hint}</p>{/if}</div>
{:else}<FillBox {id} name="b.{b.key}" label={b.label} value={b.value} {offers} {ways} long={b.type === 'long' || b.type === 'json'} hint={b.hint} required={b.required} />{/if}

<style>
	.need { color: var(--err); }
	.ticks ul, .people ul { list-style: none; margin: 0; padding: 0; }
	:global(.beside) summary { display: flex; align-items: center; gap: var(--space-2); min-height: max(2rem, 24px); cursor: pointer; font-weight: var(--weight-semibold); list-style: none; }
	:global(.beside) summary::-webkit-details-marker { display: none; }
	:global(.beside) summary::before { content: ''; flex: none; width: 0.4rem; height: 0.4rem; margin-right: 0.125rem; border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; transform: rotate(-45deg); transition: transform var(--fast) var(--ease); }
	details[open] > summary::before { transform: rotate(45deg); }
	.count { margin-left: auto; padding: 0 var(--space-2); border-radius: var(--radius-pill); background: var(--quiet); color: var(--muted); font-size: var(--text-xs); font-weight: var(--weight-medium); font-variant-numeric: tabular-nums; }
	.ticks, .ticks ul { min-width: 0; }
	.ticks details { border-top: 1px solid var(--line); }
	.ticks li, .people li { padding: 0.125rem 0 0.125rem var(--space-3); }
	.check { display: flex; align-items: flex-start; gap: var(--space-2); font-weight: var(--weight-regular); font-size: var(--text-sm); min-height: 24px; cursor: pointer; }
	/* On a phone: the drawing, or the panel of what was pressed, never both squeezed. */
	@media (max-width: 63.99rem) {
		:global(.beside) summary { min-height: var(--target); }
	}
	@media (prefers-reduced-motion: reduce) { summary::before { transition: none; } }
</style>
