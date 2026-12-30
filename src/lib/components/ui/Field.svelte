<!-- @component
A control with its label, a hint and its error. An error summary links to `#<id>`; the hint's id is `<id>-hint`
and the error's `<id>-error`. A long hint goes behind an ⓘ.

Pass the control as the `control` snippet and spread what it is handed, or as children when the control sets its
own `id`, `aria-describedby` and `aria-invalid`.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `id` | `string` | `''` | The control's id. |
| `label` | `string \| Snippet` | none | The words above it. |
| `legend` | `string` | none | In place of `label`: makes a group of tick boxes or choices, with this as its name. |
| `hint` | `string` | none | A line that helps to fill it in. |
| `hintAfter` | `boolean` | `false` | Put the hint under the control. |
| `keepHint` | `boolean` | `false` | Keep a long hint on the page: a rule somebody needs while typing. |
| `error` | `string \| null \| false` | none | What is wrong. `false` and null are no error. |
| `optional` | `boolean` | `false` | Say "Optional." beside the label. |
| `class` | `string` | `''` | Extra classes on the outside. |
| `labelClass` | `string` | none | Extra classes on the label. |
| `control` | `Snippet<[Attrs]>` | none | The control, handed its id and the two ARIA attributes. |
| `children` | `Snippet` | none | The control, when it sets those itself. |

Snippets: `label`, `control`, `children`.

```svelte
<Field id="name" label="Name" hint="As on your ID" error={errors.name}>
  {#snippet control(a)}<input name="name" {...a} />{/snippet}
</Field>
```
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import Tip from './Tip.svelte';
	import { planHint } from '$lib/hints';
	type Attrs = { id: string; 'aria-describedby': string | undefined; 'aria-invalid': 'true' | undefined };
	type Props = {
		id?: string;
		label?: string | Snippet;
		legend?: string;
		hint?: string;
		/** Put the hint under the control instead of above it. */
		hintAfter?: boolean;
		/** Keep a long hint on screen: a rule a person needs while typing (DESIGN.md, Hints). */
		keepHint?: boolean;
		error?: string | null | false;
		optional?: boolean;
		class?: string;
		labelClass?: string;
		control?: Snippet<[Attrs]>;
		children?: Snippet;
	};
	let { id = '', label, legend, hint, hintAfter = false, keepHint = false, error, optional = false, class: extra = '', labelClass, control, children }: Props = $props();
	// "Optional." joins the label; a long hint goes behind an ⓘ (only with an id for the bubble to carry).
	const plan = $derived(planHint(hint, keepHint || !id));
	const said = $derived(plan.text);
	const opt = $derived(optional || plan.optional);
	// Without an id there is nothing to point at: no for="" and no "-hint" ids that match nothing.
	const describedby = $derived(id ? [said ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined : undefined);
	const cls = $derived(['field', extra].filter(Boolean).join(' '));
</script>

{#snippet hintLine()}
	{#if said && !plan.tip}<p class="hint" id={id ? `${id}-hint` : undefined}>{said}</p>{/if}
{/snippet}

{#snippet body()}
	{#if !hintAfter}{@render hintLine()}{/if}
	{#if control}{@render control({ id, 'aria-describedby': describedby, 'aria-invalid': error ? 'true' : undefined })}{/if}
	{@render children?.()}
	{#if hintAfter}{@render hintLine()}{/if}
	{#if error}<p class="field-error" id={id ? `${id}-error` : undefined}>{error}</p>{/if}
{/snippet}

{#if legend}
	<!-- The group can be linked to ("Tick what this production uses" → #uses-group) unless a control snippet already carries the id. -->
	<!-- A group without a control snippet carries its own hint and error ids, so a link to it reads them. -->
	<fieldset class={cls} id={id && !control ? id : undefined} aria-describedby={!control ? describedby : undefined}>
		<legend class={labelClass}>{legend}{#if opt}{' '}<span class="muted">(optional)</span>{/if}</legend>{#if plan.tip}<Tip {id} text={said} />{/if}
		{@render body()}
	</fieldset>
{:else}
	<div class={cls}>
		{#if label}
			<label for={id || undefined} class={labelClass}>{#if typeof label === 'string'}{label}{:else}{@render label()}{/if}{#if opt}{' '}<span class="muted">(optional)</span>{/if}</label>{#if plan.tip}<Tip {id} text={said} />{/if}
		{/if}
		{@render body()}
	</div>
{/if}
