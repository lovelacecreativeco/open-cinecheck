<!-- @component
A plugin's settings: the fields it declares (src/lib/plugin-api.md), saved by the `settings` action under Settings →
Plugins. A secret is never shown, only whether one is set, with a tick to remove it.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `id` | `string` | required | The plugin's id. |
| `name` | `string` | required | Its name, for the button and the messages. |
| `fields` | `Fl[]` | required | The fields it declares. |
| `values` | `Record<string, unknown>` | required | What is saved now. |
| `action` | `string` | `'?/settings'` | Where the form posts. |
| `error` | `{ field: string; message: string }` | none | What was refused, said beside its box. |

It takes no snippets.

```svelte
<PluginSettingsForm id={p.id} name={p.name} fields={p.fields} values={p.values} />
```
-->
<script lang="ts">
	import { js } from '$lib/js-on.svelte';
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import { lowerLabel } from '$lib/terms';
	import Field from '$lib/components/ui/Field.svelte';
	type Fl = {
		key: string; label: string; type: string; hint?: string; options?: { value: string; label: string }[]; min?: number; max?: number;
		decimals?: number; maxLength?: number; showWhen?: { field: string; value: string }
	};
	let { id, name, fields, values, action = '?/settings', error }: { id: string; name: string; fields: Fl[]; values: Record<string, unknown>; action?: string; error?: { field?: string; message?: string } | null } = $props();
	const bad = (fl: Fl) => (error?.field === fl.key ? (error.message ?? '').replace(`${fl.label}: `, '') : null);
	/** What stands in each menu now, for a setting that follows another. Out of sight, what was saved is still sent, so it isn't lost. */
	let picked = $state<Record<string, string>>({});
	const off = (fl: Fl) => js.on && !!fl.showWhen && (picked[fl.showWhen.field] ?? String(values[fl.showWhen.field] ?? '')) !== fl.showWhen.value;
	const chose = (e: Event) => {
		const t = e.target;
		if (t instanceof HTMLSelectElement) picked[t.name] = t.value;
	};
</script>

<form method="POST" {action} use:enhance={busy} data-keep aria-label="{name} settings" class="psettings rows" onchange={chose}>
	<input type="hidden" name="id" value={id} />
	{#each fields as fl (fl.key)}
		{#if fl.type === 'secret'}
			<!-- Out of sight nothing is sent, which keeps what is saved. -->
			{#if !off(fl)}
			<Field id="ps-{id}-{fl.key}" label={fl.label} hint={values[fl.key] === true ? `Set and stored encrypted. Leave this empty to keep it.${fl.hint ? ' ' + fl.hint : ''}` : (fl.hint ?? 'Stored encrypted; never shown again.')}>
				{#snippet control(a)}<input type="password" name={fl.key} {...a} autocomplete="new-password" spellcheck="false" />{/snippet}
			</Field>
			{#if values[fl.key] === true}<div class="field"><label class="check" for="ps-{id}-{fl.key}-clear"><input type="checkbox" id="ps-{id}-{fl.key}-clear" name="{fl.key}__clear" value="yes" /> Remove the saved {lowerLabel(fl.label)}</label></div>{/if}
			{/if}
		{:else if fl.type === 'boolean'}
			<div class="field"><label class="check" for="ps-{id}-{fl.key}"><input type="checkbox" id="ps-{id}-{fl.key}" name={fl.key} value="yes" defaultChecked={values[fl.key] === true} /> {fl.label}</label>{#if fl.hint}<p class="hint">{fl.hint}</p>{/if}</div>
		{:else if fl.type === 'fields'}
			{@const on = String(values[fl.key] ?? '').split(',')}
			<fieldset class="field" id="ps-{id}-{fl.key}">
				<legend>{fl.label}</legend>
				{#each fl.options ?? [] as o (o.value)}<label class="check"><input type="checkbox" name={fl.key} value={o.value} defaultChecked={on.includes(o.value)} /> {o.label}</label>{:else}<p class="muted">You have no fields of your own yet. <a href="/admin/settings/fields">Add one</a></p>{/each}
				{#if fl.hint}<p class="hint">{fl.hint}</p>{/if}
			</fieldset>
		{:else if off(fl)}<input type="hidden" name={fl.key} value={String(values[fl.key] ?? '')} />
		{:else}
			<Field id="ps-{id}-{fl.key}" label={fl.label} hint={fl.hint} error={bad(fl)}>
				{#snippet control(a)}{#if fl.type === 'textarea'}<textarea name={fl.key} {...a} rows="6" maxlength={fl.maxLength ?? 4000}>{String(values[fl.key] ?? '')}</textarea>{:else if fl.options?.length}<select name={fl.key} {...a}>{#each fl.options as o (o.value)}<option value={o.value} selected={String(values[fl.key] ?? '') === o.value}>{o.label}</option>{/each}</select>{:else}<input type={fl.type === 'number' || fl.type === 'date' ? fl.type : 'text'} name={fl.key} {...a} min={fl.min} max={fl.max} step={fl.type === 'number' ? (fl.decimals ? 10 ** -fl.decimals : 1) : undefined} defaultValue={String(values[fl.key] ?? '')} inputmode={fl.type === 'monthday' ? 'numeric' : undefined} autocomplete="off" />{/if}{/snippet}
			</Field>
		{/if}
	{/each}
	<button class="btn">Save {name} settings</button>
</form>

<style>
	fieldset.field { margin-top: var(--space-4); }
</style>
