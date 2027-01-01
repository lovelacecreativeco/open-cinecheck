<!-- @component
A plugin's form made of data (a `form` block, src/lib/plugin-api.md): its boxes one under another, two to a line, in groups or in
folds, with what went wrong beside the box it is about. It works without JavaScript.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `b` | `Block` | none | The form. |
| `id` | `string` | none | Its own name on the page, so the answer to it is shown on it. |
| `ans` | `BlockAnswer` | none | The answer to the last post, when that was this form. |
| `act` | `string` | none | Where it posts. |
| `level` | `2 \| 3` | none | The size of its heading. |
| `within` | `string` | `''` | The title of the section or fold around it: a form named the same shows no second heading. |

It takes no snippets.

```svelte
<BlockForm {b} id="pay" ans={form} act="?/act" level={2} />
```
-->
<script lang="ts">
	import { js } from '$lib/js-on.svelte';
	import type { Block, FieldBlock } from '$lib/plugin-api';
	import AnswerLink from './AnswerLink.svelte';
	import Card from './ui/Card.svelte';
	import Tip from './ui/Tip.svelte';
	import { planHint } from '$lib/hints';
	import Notice from './ui/Notice.svelte';
	import LongMenu from './LongMenu.svelte';
	import PictureInput from './PictureInput.svelte';
	import type { BlockAnswer } from '$lib/types/answers';
	import { page } from '$app/state';
	let { b, id, ans, act, level, within = '' }: { b: Extract<Block, { type: 'form' }>; id: string; ans: BlockAnswer; act: string; level: 2 | 3; within?: string } = $props();
	const plain = (x: string) => x.trim().toLowerCase();
	/** Consecutive fields with the same `group` go in one fieldset (the `groups` layout). */
	function chunks(fields: FieldBlock[]) {
		const out: Array<{ group?: string; fields: FieldBlock[] }> = [];
		for (const f of fields) {
			const last = out.at(-1);
			if (last && f.group && last.group === f.group) last.fields.push(f);
			else out.push({ group: f.group, fields: [f] });
		}
		return out;
	}
	/** The labels every group shares, when they all ask the same things (prices: Per day, Value if lost): drawn once
	 * as column heads on a wide screen instead of above every row. Null when the groups differ. */
	function sharedCols(fields: FieldBlock[]): string[] | null {
		// A tick's label is its box too, and it can't be put away while a hint hangs from it. One last field of its own
		// (a choice for every row) stands under them, with its label.
		const groups = chunks(fields.filter((f) => f.type !== 'hidden')).filter((g, i, all) => g.group || i < all.length - 1);
		if (groups.length < 3 || groups.some((g) => !g.group || g.fields.some((f) => f.type === 'checkbox' && f.hint))) return null;
		const first = groups[0].fields.map((f) => f.label);
		return groups.every((g) => g.fields.length === first.length && g.fields.every((f, i) => f.label === first[i])) ? first : null;
	}
	const fid = (f: FieldBlock) => `${id}-${f.name}`.replace(/[^a-z0-9_-]/gi, '-');
	// A required list with one choice and nothing chosen starts on that choice (the kiosk's one match).
	const valueOf = (f: FieldBlock) => {
		const v = ans?.values && f.name in ans.values ? ans.values[f.name] : f.value;
		if (f.type === 'select' && f.required && (v === undefined || v === '') && f.options?.length === 1) return f.options[0].value;
		return v;
	};
	const errOf = (f: FieldBlock) => ans?.errors?.[f.name];
	const typeFor = (t: FieldBlock['type']) => (t === 'datetime' ? 'datetime-local' : t === 'scan' ? 'text' : t);
	/** What has been picked in the form's boxes since the page loaded ("formId:field" → value), for `showWhen`. */
	let picked = $state<Record<string, string>>({});
	const notePick = (e: Event) => {
		const t = e.target as HTMLInputElement | HTMLSelectElement | null;
		if (t?.name) picked[`${id}:${t.name}`] = t.type === 'checkbox' && !(t as HTMLInputElement).checked ? '' : t.value;
	};
	/** The button's words, by how many of the form's boxes are ticked. */
	const counted = (fields: FieldBlock[], w: { none: string; some: string }) => {
		const n = fields.filter((f) => f.type === 'checkbox' && ticked(f)).length;
		return n ? w.some.replace('{n}', String(n)) : w.none;
	};
	/** A tick box that is ticked now: as the page came, or as somebody changed it since. */
	const ticked = (f: FieldBlock) => ['yes', 'true'].includes(String(picked[`${id}:${f.name}`] ?? valueOf(f) ?? ''));
	/** Its groups share column heads, so a box has no label of its own for an ⓘ to stand beside. */
	/** Of required and optional, the rarer is said, so a long form isn't a column of the same word. The label keeps
	 *  both for a screen reader: only what is drawn changes. */
	const sayNeed = $derived.by(() => {
		const asked = b.fields.filter((f) => f.type !== 'hidden' && f.type !== 'checkbox');
		const must = asked.filter((f) => f.required).length;
		return must > 0 && asked.length - must > must;
	});
	const inCols = $derived(b.layout === 'groups' && !!sharedCols(b.fields));
	/** Which folds of a form lie open, so a tick inside one doesn't shut it. */
	let unfolded = $state<Record<string, boolean>>({});
</script>

{#snippet body()}
	{@const firstBad = ans?.ok === false ? b.fields.find((f) => f.type !== 'hidden' && ans.errors?.[f.name]) : undefined}
	{@const onField = !!firstBad}
	{@const badCount = ans?.ok === false ? b.fields.filter((f) => f.type !== 'hidden' && ans.errors?.[f.name]).length : 0}
	{#if ans?.message}<Notice tone={ans.ok === false ? 'error' : 'ok'} focus>{onField ? (badCount === 1 ? 'Check the marked field below.' : `Check the ${badCount} marked fields below.`) : ans.message}{#if firstBad}{' '}<a href="#{fid(firstBad)}">Go to {firstBad.group ? `${firstBad.group}: ${firstBad.label}` : firstBad.label}</a>{/if}{#if !onField}<AnswerLink link={ans.action} />{/if}</Notice>{/if}
	<form method={b.method === 'get' ? 'GET' : 'POST'} action={b.method === 'get' ? undefined : act} class:row={b.inline} class:pairs={b.layout === 'pairs'} class:groups={b.layout === 'groups'} class:say-need={sayNeed} class:no-opt={b.method === 'get'} class:blk-cols={b.layout === 'groups' && !!sharedCols(b.fields)} class:blk-lone={!b.title && b.method !== 'get' && b.fields.every((f) => f.type === 'hidden')} class:rows={!b.inline && !b.layout && b.method !== 'get' && (!!b.title || (page.url.pathname.startsWith('/admin') && b.fields.filter((f) => f.type !== 'hidden' && f.type !== 'checkbox').length > 1))} class="blk-form" id={id} onchange={(e) => notePick(e)} enctype={b.method !== 'get' && b.fields.some((f) => f.type === 'file') ? 'multipart/form-data' : undefined}>
		{#if b.method !== 'get'}<input type="hidden" name="_action" value={b.action} /><input type="hidden" name="_form" value={id} />{/if}
		{#if b.submitTop}<div class="field blk-submit blk-submit-top"><button class="btn" class:danger={b.tone === 'danger'} class:quiet={b.tone === 'quiet'}>{b.submit}</button></div>{/if}
		{#snippet one(f: FieldBlock)}
			{@const fi = fid(f)}
			{@const err = errOf(f)}
			{@const v = valueOf(f)}
			{@const on = f.showWhen ? b.fields.find((x) => x.name === f.showWhen!.field) : undefined}
			{@const hp = planHint(f.hint, f.type === 'textarea' || f.type === 'file' || inCols)}
			{#if js.on && f.showWhen && (picked[`${id}:${f.showWhen.field}`] ?? String((on ? valueOf(on) : '') ?? '')) !== f.showWhen.value && !err}
				<!-- A follow-up, hidden with JavaScript until its answer is picked; without JavaScript it shows, with its hint. -->
			{:else if f.type === 'hidden'}
				<input type="hidden" name={f.name} value={v ?? ''} />
			{:else if f.type === 'checkbox'}
				<div class="field">
					<label class="check" for={fi}><input type="checkbox" id={fi} name={f.name} value="yes" defaultChecked={v === true || v === 'yes'} required={f.required} aria-invalid={err ? 'true' : undefined} aria-describedby={[f.hint ? `${fi}-hint` : '', err ? `${fi}-error` : ''].filter(Boolean).join(' ') || undefined} /> {f.label}</label>
					{#if f.hint}<p class="hint" id="{fi}-hint">{f.hint}</p>{/if}
					{#if err}<p class="field-error" id="{fi}-error">{err}</p>{/if}
				</div>
			{:else}
				<div class="field" class:blk-long={f.type === 'textarea' && (hp.text ?? '').length > 160}>
					<label for={fi} class:visually-hidden={f.hideLabel} class:need={f.required}>{f.label}{#if (!f.required && f.optionalText !== false) || hp.optional}{' '}<span class="muted opt">(optional)</span>{/if}</label>{#if hp.tip && !f.hideLabel}<Tip id={fi} text={hp.text} />{/if}
					{#if hp.text && (!hp.tip || f.hideLabel)}<p class="hint" id="{fi}-hint">{hp.text}</p>{/if}
					{#if f.type === 'textarea'}
						<textarea id={fi} name={f.name} maxlength={typeof f.max === 'number' ? f.max : undefined} defaultValue={String(v ?? '')} required={f.required} rows="3" aria-invalid={err ? 'true' : undefined} aria-describedby={[hp.text ? `${fi}-hint` : '', err ? `${fi}-error` : ''].filter(Boolean).join(' ') || undefined}></textarea>
					{:else if f.type === 'select'}
						<LongMenu id={fi} name={f.name} what={f.label} groups={[{ options: f.options ?? [] }]} value={v} empty={!f.required || v === undefined || v === '' ? 'Choose…' : undefined} search={f.search} min={f.searchMin} required={f.required} attrs={{ 'aria-invalid': err ? 'true' : undefined, 'aria-describedby': [hp.text ? `${fi}-hint` : '', err ? `${fi}-error` : ''].filter(Boolean).join(' ') || undefined }} />
					{:else if f.type === 'file'}
						<PictureInput id={fi} name={f.name} accept={f.accept} multiple={f.multiple === true} required={f.required} aria-invalid={err ? 'true' : undefined} aria-describedby={[hp.text ? `${fi}-hint` : '', err ? `${fi}-error` : ''].filter(Boolean).join(' ') || undefined} />
					{:else}
						<input id={fi} name={f.name} type={typeFor(f.type)} list={f.suggest?.length ? `${fi}-list` : undefined} defaultValue={typeof v === 'boolean' ? '' : (v ?? '')} required={f.required} min={f.min} max={f.max} maxlength={f.type === 'text' && typeof f.max === 'number' ? f.max : undefined} step={f.type === 'number' ? 'any' : undefined} autocomplete="off" autocapitalize={f.type === 'scan' ? 'characters' : undefined} aria-invalid={err ? 'true' : undefined} aria-describedby={[hp.text ? `${fi}-hint` : '', err ? `${fi}-error` : ''].filter(Boolean).join(' ') || undefined} />
						{#if f.suggest?.length}<datalist id="{fi}-list">{#each f.suggest as w (w)}<option value={w}></option>{/each}</datalist>{/if}
					{/if}
					{#if err}<p class="field-error" id="{fi}-error">{err}</p>{/if}
				</div>
			{/if}
		{/snippet}
		{#if b.layout === 'folds'}
			{#each chunks(b.fields) as c, ci (ci)}
				{#if c.group}
					{@const n = c.fields.filter((f) => ticked(f)).length}
					{@const fold = `${id}-${ci}`}
					<details class="blk-folded" open={unfolded[fold] || c.fields.some((f) => errOf(f))} ontoggle={(e) => (unfolded[fold] = e.currentTarget.open)}>
						<summary>{c.group}{' '}<span class="muted">{n} of {c.fields.length} ticked</span></summary>
						{#each c.fields as f, fj (fj)}{@render one(f)}{/each}
					</details>
				{:else}{#each c.fields as f, fj (fj)}{@render one(f)}{/each}{/if}
			{/each}
		{:else if b.layout === 'groups'}
			{@const cols = sharedCols(b.fields)}
			{#if cols}<div class="blk-group-head" aria-hidden="true"><span></span><span class="blk-group-cols">{#each cols as c, ci (ci)}<span>{c}</span>{/each}</span></div>{/if}
			{#each chunks(b.fields) as c, ci (ci)}
				{#if c.group}<fieldset class="blk-group"><legend>{c.group}</legend><div class="blk-group-fields field-set">{#each c.fields as f, fj (fj)}{@render one(f)}{/each}</div></fieldset>
				{:else}{#each c.fields as f, fj (fj)}{@render one(f)}{/each}{/if}
			{/each}
		{:else}
			{#each b.fields as f, fj (fj)}{@render one(f)}{/each}
		{/if}
		<div class="field blk-submit" class:blk-also={!!b.also}><button class="btn" class:danger={b.tone === 'danger'} class:quiet={b.tone === 'quiet'}>{js.on && b.submitCount ? counted(b.fields, b.submitCount) : b.submit}</button>{#if b.also}<button class="btn" class:quiet={b.tone !== 'quiet'} name="then" value={b.also.value} formnovalidate>{b.also.label}</button>{/if}</div>
	</form>
{/snippet}
{#if b.title && plain(b.title) !== plain(within)}<Card title={b.title} level={level} tone={b.tone === 'danger' ? 'danger' : 'plain'}>{@render body()}</Card>{:else}{@render body()}{/if}

<style>
	.blk-form { margin-bottom: var(--stack-gap); }
	.blk-form.row { margin-bottom: calc(var(--stack-gap) - var(--field-gap)); }
	/* A long text with a long hint (terms, an email) gets a bigger box to write in. */
	.blk-form.blk-form.blk-form > .field.blk-long > textarea { max-width: 48rem; min-height: 16rem; }
	.blk-form.pairs { display: grid; grid-template-columns: minmax(0, 22rem) 5.5rem; column-gap: var(--space-3); align-items: center; }
	.blk-form.pairs > .field { margin-bottom: var(--space-1); }
	.blk-form.groups { container: blkform / inline-size; }
	:is(.say-need, .no-opt) .opt { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
	.say-need .need:not(:global(.visually-hidden))::after { content: ' (required)' / ''; color: var(--muted); font-weight: var(--w-body); }
	.blk-group + .blk-submit { margin-top: var(--submit-gap); }
	.blk-submit-top { margin-bottom: var(--space-5); }
	.blk-group { border: 0; border-radius: 0; border-top: 1px solid var(--line); margin: 0; padding: var(--space-4) 0 0; min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-2); }
	.blk-group > legend { float: left; padding: 0; font-weight: var(--weight-semibold); overflow-wrap: anywhere; }
	/* The fields' own gap closes the group: what follows is counted from there. */
	.blk-group-fields { margin-bottom: calc(var(--space-4) - var(--field-gap)); }
	/* A jump to a box in a group lands with the group's name in view, below a sticky phone header. */
	.blk-group :global(:where(input, select, textarea)) { scroll-margin-top: 9rem; }
	@container blkform (min-width: 40rem) { .blk-group { grid-template-columns: 15rem minmax(0, 1fr); column-gap: var(--space-6); align-items: start; } .blk-form.groups > .blk-submit { margin-left: calc(15rem + var(--space-6)); } }
	/* Groups that all ask the same things read as a table on a wide screen: the labels once, as column heads; each box
	   keeps its label for screen readers ("Tripod" from the legend, then "Per day"). */
	.blk-group-head { display: none; }
	.blk-folded { border-top: 1px solid var(--line); }
	.blk-folded > summary { min-height: var(--target); display: flex; align-items: center; gap: var(--space-1); font-weight: var(--w-emph); cursor: pointer; }
	.blk-folded > summary .muted { margin-left: auto; font-weight: normal; }
	.blk-folded[open] { padding-bottom: var(--space-4); }
	/* The last one closes with a line, and the button stands clear of it. */
	.blk-folded:not(:has(+ .blk-folded)) { border-bottom: 1px solid var(--line); margin-bottom: var(--submit-gap); }
	@container blkform (min-width: 40rem) {
		.blk-form.blk-cols .blk-group-head { display: grid; grid-template-columns: 15rem minmax(0, 1fr); column-gap: var(--space-6); padding: 0 0 var(--space-2); color: var(--muted); font-size: var(--text-meta); font-weight: var(--weight-semibold); }
		.blk-group-cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr)); column-gap: var(--space-3); }
		.blk-form.blk-cols .blk-group { align-items: start; padding: var(--space-2) 0; }
		/* The name stands on the line of its boxes, whether or not a hint runs under them. */
		.blk-form.blk-cols .blk-group > legend { padding-top: calc((var(--control-h) - var(--text-line)) / 2); }
		.blk-form.blk-cols .blk-group-fields { grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr)); margin-bottom: 0; }
		.blk-form.blk-cols .blk-group-fields > :global(.field) { margin-bottom: 0; }
		.blk-form.blk-cols .blk-group-fields :global(label.check) { font-size: 0; gap: 0; }
		.blk-form.blk-cols .blk-group-fields :global(label:not(.check)) { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
	}
	.blk-form.pairs > .blk-submit { grid-column: 1 / -1; margin-top: var(--space-3); }
	/* A form that is only a button (Issue it, Recalculate) sits beside the next one, as one row of actions, instead of
	   each taking a line of its own. */
	.blk-form.blk-lone { display: inline-flex; vertical-align: top; margin: 0 var(--space-2) var(--space-3) 0; }
	.blk-form.blk-lone > .blk-submit { margin: 0; }
	/* A form with a second button: the two side by side, wrapping on a phone. */
	.blk-submit.blk-also { display: flex; flex-wrap: wrap; gap: var(--space-2); }
	.blk-form.pairs > .blk-submit-top, .blk-form.groups > .blk-submit-top { margin: 0 0 var(--space-3); }
</style>
