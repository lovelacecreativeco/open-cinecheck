<!-- @component
The fields an administrator or a plugin adds to a record, drawn inside the record's own form and saved with it.
Custom fields are one group, each plugin's another. A field only administrators change is shown to others, not
offered.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `fields` | `FieldView[]` | required | The fields, with their values and whether this person may change them. |
| `errors` | `Record<string, string>` | `{}` | An error for each field that is wrong. |
| `values` | `Record<string, string>` | `{}` | What was typed, after a post that failed. |

It takes no snippets.

```svelte
<RecordFields fields={data.fields} errors={form?.errors ?? {}} values={form?.values ?? {}} />
```
-->
<script lang="ts">
	import type { FieldView } from '$lib/record-fields';
	import Tip from './ui/Tip.svelte';
	import { planHint } from '$lib/hints';
	let { fields, errors = {}, values = {} }: { fields: FieldView[]; errors?: Record<string, string>; values?: Record<string, string> } = $props();
	const groups = $derived(
		fields.reduce<Array<{ name: string; fields: FieldView[] }>>((out, f) => {
			const g = out.find((x) => x.name === f.pluginName);
			if (g) g.fields.push(f);
			else out.push({ name: f.pluginName, fields: [f] });
			return out;
		}, [])
	);
	/** Where a kept web address leads: a store's page for a replacement, a maker's manual. */
	const site = (f: FieldView) => {
		if (f.type !== 'text' || !/^https?:\/\/\S+$/i.test(f.value ?? '')) return null;
		try { return new URL(f.value).hostname.replace(/^www\./, ''); } catch { return null; }
	};
	const val = (f: FieldView) => (f.name in values ? values[f.name] : f.value);
</script>

{#each groups as g (g.name)}
	<fieldset class="rf">
		<legend>{g.name}</legend>
		<div class="rf-fields">
			{#each g.fields as f (f.name)}
				{@const err = errors[f.name]}
				{@const hp = planHint(f.hint, f.type === 'yesno')}
				{@const desc = [hp.text ? `${f.name}-hint` : '', err ? `${f.name}-error` : ''].filter(Boolean).join(' ') || undefined}
				{#if f.locked}
					<div class="field">
						<p class="rf-locked"><span class="rf-label">{f.label}</span> {f.shown || 'Not set'}</p>
						<p class="hint">An administrator changes this.</p>
					</div>
				{:else if f.type === 'yesno'}
					<div class="field">
						<label class="check" for={f.name}><input type="checkbox" id={f.name} name={f.name} value="yes" defaultChecked={val(f) === 'yes'} aria-describedby={desc} /> {f.label}</label>
						{#if hp.text}<p class="hint" id="{f.name}-hint">{hp.text}</p>{/if}
					</div>
				{:else}
					<div class="field" class:long={f.long}>
						<label for={f.name}>{f.label}{#if hp.optional}{' '}<span class="muted">(optional)</span>{/if}</label>{#if hp.tip}<Tip id={f.name} text={hp.text} />{/if}
						{#if hp.text && !hp.tip}<p class="hint" id="{f.name}-hint">{hp.text}</p>{/if}
						{#if f.type === 'select'}
							<select id={f.name} name={f.name} aria-invalid={err ? 'true' : undefined} aria-describedby={desc}>
								<option value="">Not set</option>
								{#each f.options ?? [] as o (o.value)}<option value={o.value} selected={o.value === val(f)}>{o.label}</option>{/each}
							</select>
						{:else if f.long}
							<textarea id={f.name} name={f.name} maxlength={f.max} defaultValue={val(f)} aria-invalid={err ? 'true' : undefined} aria-describedby={desc}></textarea>
						{:else}
							<input id={f.name} name={f.name} type={f.type === 'date' ? 'date' : 'text'} inputmode={f.type === 'money' ? 'decimal' : f.type === 'number' ? 'numeric' : undefined} defaultValue={val(f)} autocomplete="off" aria-invalid={err ? 'true' : undefined} aria-describedby={desc} />
						{/if}
						{#if site(f)}<p class="hint"><a href={f.value} rel="noopener noreferrer">Open {site(f)}<span class="visually-hidden">: {f.label}</span></a></p>{/if}
						{#if err}<p class="field-error" id="{f.name}-error">{err}</p>{/if}
					</div>
				{/if}
			{/each}
		</div>
	</fieldset>
{/each}

<style>
	.rf { border: 0; border-top: 1px solid var(--line); margin: var(--space-3) 0 0; padding: var(--space-3) 0 0; min-width: 0; }
	.rf > legend { padding: 0; font-weight: var(--weight-semibold); }
	.rf-fields { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 11rem), 1fr)); column-gap: var(--space-3); margin-top: var(--space-2); }
	.long { grid-column: 1 / -1; }
	.rf-locked { margin: 0; }
	.rf-label { font-weight: var(--weight-semibold); display: block; }
</style>
