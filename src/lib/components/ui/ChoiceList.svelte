<!-- @component
A list of radio choices, each a bold name with a line under it that says what it does. Put it inside a `Field`
with a `legend`. The whole label can be pressed, 44 px high.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `name` | `string` | required | The name in the form. |
| `choices` | `Choice[]` | required | The choices: `value`, `label`, and maybe a `hint`, `disabled` or a `class`. A class lets a page show a choice only together with another, by a `:has()` rule and no JavaScript. |
| `checked` | `string` | `''` | The choice to start with. After a post that failed, what was sent. |
| `idPrefix` | `string` | none | Gives each choice the id `<idPrefix>_<value>`, so a page or a test can point at one. |
| `describedby` | `string` | none | The id of text that explains the choices. |

It takes no snippets.

```svelte
<Field legend="How did it come back?">
  <ChoiceList name="condition" idPrefix="condition" choices={[{ value: 'ok', label: 'Everything is fine' }, { value: 'issues', label: 'Something is wrong', hint: 'Say what in the note' }]} />
</Field>
```
-->
<script lang="ts">
	type Choice = { value: string; label: string; hint?: string; disabled?: boolean; class?: string };
	let { name, choices, checked = '', idPrefix, describedby }: { name: string; choices: Choice[]; checked?: string; idPrefix?: string; describedby?: string } = $props();
	const pre = $derived(idPrefix ?? name);
</script>

<div class="ui-choices">
	{#each choices as c (c.value)}
		<label class={['ui-choice', c.disabled && 'off', c.class]} for="{pre}_{c.value}">
			<input type="radio" id="{pre}_{c.value}" {name} value={c.value} defaultChecked={checked === c.value} disabled={c.disabled} aria-describedby={describedby} />
			<span class="ui-choice-words"><strong>{c.label}</strong>{#if c.hint}<span class="muted">{c.hint}</span>{/if}</span>
		</label>
	{/each}
</div>

<style>
	.ui-choices {
		display: grid;
		gap: var(--space-1);
	}
	.ui-choice {
		display: flex;
		gap: var(--space-3);
		align-items: flex-start;
		min-height: var(--control-h);
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--line);
		border-radius: var(--radius-input);
		font-weight: var(--weight-regular);
		cursor: pointer;
	}
	.ui-choice:has(input:checked) {
		border-color: var(--text);
		background: var(--ink-2);
	}
	.ui-choice.off {
		cursor: default;
	}
	.ui-choice.off strong {
		color: var(--muted);
	}
	.ui-choice input {
		flex: none;
		margin: var(--space-1) 0 0;
	}
	.ui-choice-words {
		display: grid;
		gap: var(--space-1);
	}
</style>
