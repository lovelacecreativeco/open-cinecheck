<!-- @component
Changes several rows of a list at once. The rows carry tick boxes that name this form (`form="bulk"`), so the
table and the bar are apart in the page and it all works without JavaScript. With it, the bar counts what is
ticked.

On a flat list, `bar` holds the list's own tools. Ticking a row puts what can be done with the ticks in their
place, at the same height, so no row moves under the pointer. "Change them" then opens the form. Without
JavaScript the tools stay and the form is a fold above the list.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `fields` | `BulkField[]` | required | The fields that can be changed. One left empty leaves every row as it is. |
| `many` | `string` | required | What the rows are, in the plural ("models"). |
| `action` | `string` | `'?/bulk'` | Where the form posts. |
| `form` | `{ bulk?: { ok: boolean; message: string; errors?: Record<string, string> } } \| null` | none | The page's answer; `bulk` in it is this bar's. |
| `id` | `string` | `'bulk'` | The form's id, which the tick boxes name. |
| `labels` | `boolean \| 'kits'` | `false` | Offer to print the labels of what is ticked; `'kits'` when the rows are kits. |
| `matching` | `{ query: string; total: number; shown: number }` | none | The list's own address and how long it is: offers to change every row that matches, drawn or not. The page reads it with `meantIds`. |
| `bar` | `Snippet` | none | The list's own tools: its search and chips. |

Snippets: `bar`.

```svelte
<BulkBar fields={data.bulk} many="models" {form}>
  {#snippet bar()}<input type="search" name="q" aria-label="Find a model" />{/snippet}
</BulkBar>
```
-->
<script lang="ts" module>
	/** A field in a bulk bar: empty leaves every ticked row as it is. */
	export interface BulkField {
		name: string;
		label: string;
		type: 'text' | 'money' | 'number' | 'date' | 'select' | 'yesno';
		options?: Array<{ value: string; label: string }>;
		hint?: string;
		/** Offer "Empty it on all of them" (a tick posted as `<name>__clear`). */
		clearable?: boolean;
		/** Suggestions for a text box (categories, groups). */
		list?: string[];
	}
</script>

<script lang="ts">
	import { onMount, tick, type Snippet } from 'svelte';
	import { afterNavigate } from '$app/navigation';
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Fold from './ui/Fold.svelte';
	import Notice from './ui/Notice.svelte';
	let { fields, many, action = '?/bulk', form, id = 'bulk', labels = false, matching, bar }: {
		fields: BulkField[]; many: string; action?: string; labels?: boolean | 'kits'; matching?: { query: string; total: number; shown: number };
		form?: { bulk?: { ok: boolean; message: string; errors?: Record<string, string> } } | null; id?: string; bar?: Snippet
	} = $props();
	let ticked = $state(0);
	let js = $state(false);
	let editing = $state(false);
	/** Every row that matches, not just the ticked ones. */
	let every = $state(false);
	const n = (x: number) => x.toLocaleString('en-US');
	const mayEvery = $derived(!!matching && matching.total > matching.shown);
	const counted = $derived(every && matching ? matching.total : ticked);
	const answer = $derived(form?.bulk ?? null);
	const errors = $derived(answer?.errors ?? {});
	const YESNO = [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }];
	const choices = (f: BulkField) => (f.type === 'yesno' ? YESNO : (f.options ?? []));
	function recount() {
		const rows = document.querySelectorAll(`input[form="${id}"][name="ids"]`).length;
		ticked = document.querySelectorAll(`input[form="${id}"][name="ids"]:checked`).length;
		for (const all of document.querySelectorAll<HTMLInputElement>(`input[data-bulk-all="${id}"]`)) {
			all.checked = rows > 0 && ticked === rows;
			all.indeterminate = ticked > 0 && ticked < rows;
		}
		if (!ticked) editing = false;
		if (rows > ticked) every = false;
	}
	function untick() {
		for (const b of document.querySelectorAll<HTMLInputElement>(`input[form="${id}"][name="ids"], input[data-bulk-all="${id}"]`)) b.checked = false;
		recount();
	}
	async function change() {
		editing = !editing;
		await tick();
		if (editing) document.querySelector<HTMLElement>(`#${id} :is(select, input)`)?.focus();
	}
	// More rows were loaded, or a search changed them: count again, and the header tick says whether every row is ticked.
	afterNavigate(() => {
		if (js) recount();
	});
	onMount(() => {
		js = true;
		recount();
		const on = (e: Event) => {
			const t = e.target as HTMLInputElement;
			if (t?.getAttribute?.('form') === id && t.name === 'ids') recount();
			if (t?.dataset?.bulkAll === id) {
				for (const b of document.querySelectorAll<HTMLInputElement>(`input[form="${id}"][name="ids"]`)) b.checked = t.checked;
				recount();
			}
		};
		// A saved change resets the form, which unticks every row without a change event: count once that has happened.
		const reset = (e: Event) => {
			if ((e.target as HTMLElement)?.id === id) setTimeout(untick);
		};
		document.addEventListener('change', on);
		document.addEventListener('reset', reset);
		return () => {
			document.removeEventListener('change', on);
			document.removeEventListener('reset', reset);
		};
	});
</script>

{#if bar}
	<div class="list-bar">
		<div class="list-tools" inert={ticked > 0} class:away={ticked > 0}>{@render bar()}</div>
		{#if ticked}
			<div class="picked" role="group" aria-label="With the ticked {many}">
				<b>{every && matching ? `All ${n(matching.total)} that match` : `${ticked} ticked`}</b>
				{#if mayEvery && matching && ticked >= matching.shown}<button type="button" class="text-btn" aria-pressed={every} onclick={() => (every = !every)}>{every ? `Only the ${n(ticked)} ticked` : `All ${n(matching.total)} that match`}</button>{/if}
				<button type="button" class="btn quiet" aria-expanded={editing} aria-controls="{id}-form" onclick={change}>Change them</button>
				{#if labels && !every}<button class="btn quiet" form={id} name="of" value={labels === 'kits' ? 'kits' : 'items'} formmethod="get" formaction="/admin/labels" formnovalidate>Print their labels</button>{/if}
				<button type="button" class="text-btn" onclick={untick}>Clear</button>
			</div>
		{/if}
		<span class="visually-hidden" aria-live="polite">{js && ticked ? `${ticked} ticked. Change them from the bar above the list.` : ''}</span>
	</div>
	{#if answer && !Object.keys(errors).length}<Notice tone={answer.ok ? 'ok' : 'error'} focus>{answer.message}</Notice>{/if}
{/if}
<div id="{id}-form" class={[bar && 'bulk-later', (editing || Object.keys(errors).length > 0) && 'on']}>
<Fold title="Change several at once" headingId="{id}-h" note={js ? (ticked && !bar ? `${ticked} ticked` : undefined) : 'Tick rows below'} open={!!answer} force={ticked > 0} class="bulkbar">
	{#if answer && (!bar || Object.keys(errors).length)}<Notice tone={answer.ok ? 'ok' : 'error'} focus>{answer.message}</Notice>{/if}
	<p class="hint">Tick {many} in the list below, then fill in only what should change. An empty box leaves that as it is on each of them{#if fields.some((f) => f.clearable)}; tick Empty to clear it instead{/if}.</p>
	<form method="POST" {action} {id} use:enhance={busy}>
		{#if every && matching}<input type="hidden" name="matching" value={matching.query} />{:else if mayEvery && matching && !js}<p><label class="check" for="{id}-every"><input type="checkbox" id="{id}-every" name="matching" value={matching.query} /> Change all {n(matching.total)} that match, not only the ticked ones</label></p>{/if}
		<div class="bulk-fields">
			{#each fields as f (f.name)}
				{@const fi = `${id}-${f.name}`}
				{@const err = errors[f.name]}
				<div class="field">
					<label for={fi}>{f.label}</label>
					{#if f.type === 'select' || f.type === 'yesno'}
						<select id={fi} name={f.name} aria-invalid={err ? 'true' : undefined} aria-describedby={[f.hint ? `${fi}-hint` : '', err ? `${fi}-error` : ''].filter(Boolean).join(' ') || undefined}>
							<option value="">Leave as it is</option>
							{#each choices(f) as o (o.value)}<option value={o.value}>{o.label}</option>{/each}
						</select>
					{:else}
						<input id={fi} name={f.name} type={f.type === 'date' ? 'date' : 'text'} inputmode={f.type === 'money' ? 'decimal' : f.type === 'number' ? 'numeric' : undefined} placeholder="Leave as it is" list={f.list?.length ? `${fi}-list` : undefined} autocomplete="off" aria-invalid={err ? 'true' : undefined} aria-describedby={[f.hint ? `${fi}-hint` : '', err ? `${fi}-error` : ''].filter(Boolean).join(' ') || undefined} />
						{#if f.list?.length}<datalist id="{fi}-list">{#each f.list as v (v)}<option value={v}></option>{/each}</datalist>{/if}
					{/if}
					{#if f.hint}<p class="hint" id="{fi}-hint">{f.hint}</p>{/if}
					{#if f.clearable}<label class="check small" for="{fi}-clear"><input type="checkbox" id="{fi}-clear" name="{f.name}__clear" value="yes" aria-label="Empty it on all of them: {f.label}" /> Empty</label>{/if}
					{#if err}<p class="field-error" id="{fi}-error">{err}</p>{/if}
				</div>
			{/each}
		</div>
		<div class="bulk-go">
			<button class="btn">{js ? (every ? `Change all ${n(counted)}` : ticked ? `Change ${ticked} ticked` : 'Change the ticked ones') : 'Change the ticked ones'}</button>
			<!-- The same ticks, sent to the labels page instead: a plain GET, so it works without JavaScript. -->
			{#if labels && !(bar && js)}<button class="btn quiet" name="of" value={labels === 'kits' ? 'kits' : 'items'} formmethod="get" formaction="/admin/labels" formnovalidate>Print their labels</button>{/if}
			{#if js}<span class="muted" aria-live="polite">{ticked ? '' : 'Nothing ticked yet'}</span>{/if}
		</div>
	</form>
</Fold>
</div>

<style>
	.bulk-fields { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 13rem), 1fr)); gap: var(--space-5) var(--space-3); align-items: start; margin-bottom: var(--space-4); }
	.bulk-fields .field { margin-bottom: 0; }
	.bulk-go { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; }
	.small { font-size: var(--text-meta); margin-top: var(--space-1); }
	.bulk-fields .hint { margin: var(--space-1) 0 0; }
</style>
