<!-- @component
The fields of a person: name, email, phone, group and notes. The page brings the form around them, so adding and
changing use the same fields.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `values` | `{ name?: string; email?: string; phone?: string; group_name?: string; notes?: string }` | required | What to fill in: the person, or what was typed when the post failed. |
| `errors` | `Record<string, string>` | `{}` | An error for each field that is wrong. |

It takes no snippets.

```svelte
<BorrowerForm values={form?.values ?? data.borrower} errors={form?.errors ?? {}} />
```
-->
<script lang="ts">
	import { NOTE_MAX } from '$lib/sheets';
	import Field from './Field.svelte';
	import { page } from '$app/state';
	import { groupLabel } from '$lib/terms';
	let { values, errors = {} }: { values: { name?: string; email?: string; phone?: string; group_name?: string; notes?: string }; errors?: Record<string, string> } = $props();
</script>

<div class="row">
	<Field id="name" label="Name" error={errors.name}>{#snippet control(a)}<input type="text" name="name" {...a} defaultValue={values.name ?? ''} autocomplete="off" required />{/snippet}</Field>
	<Field id="group_name" label={page.data.groupField?.label ?? groupLabel(page.data.terms ?? {})} hint={page.data.groupField?.hint ?? 'Optional. Choose one from the list or type a new one. Rules can have exceptions for a group (Settings → Rules).'}>{#snippet control(a)}<input type="text" name="group_name" list="group-names" autocomplete="off" {...a} defaultValue={values.group_name ?? ''} />{/snippet}</Field>
	{#if (page.data.groupNames ?? []).length}<datalist id="group-names">{#each page.data.groupNames as g (g)}<option value={g}></option>{/each}</datalist>{/if}
</div>
<div class="row">
	<Field id="email" label="Email" hint="Optional." error={errors.email}>{#snippet control(a)}<input type="email" name="email" {...a} defaultValue={values.email ?? ''} autocomplete="off" />{/snippet}</Field>
	<Field id="phone" label="Phone" hint="Optional.">{#snippet control(a)}<input type="text" name="phone" inputmode="tel" {...a} defaultValue={values.phone ?? ''} autocomplete="off" />{/snippet}</Field>
</div>
<Field id="notes" label="Notes" hint="Optional. Only the people at the counter see this.">{#snippet control(a)}<textarea name="notes" {...a} maxlength={NOTE_MAX} defaultValue={values.notes ?? ''}></textarea>{/snippet}</Field>
