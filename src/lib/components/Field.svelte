<!-- @component
The older name for a field. It draws `ui/Field.svelte`, so hints, "(optional)" and the ⓘ are the same
everywhere. New pages use that one.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `id` | `string` | required | The control's id. |
| `label` | `string` | required | The words above it. |
| `hint` | `string` | none | A line that helps to fill it in. |
| `error` | `string \| null` | none | What is wrong with it. |
| `class` | `string` | `''` | Extra classes on the outside. |
| `control` | `Snippet<[{ id: string; 'aria-invalid': 'true' \| undefined; 'aria-describedby': string \| undefined }]>` | required | The control itself. It is handed the id and the two ARIA attributes to spread on it. |

Snippets: `control`.

```svelte
<Field id="email" label="Email" error={form?.errors?.email}>
  {#snippet control(a)}<input type="email" name="email" {...a} />{/snippet}
</Field>
```
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import UiField from './ui/Field.svelte';
	interface Props {
		id: string;
		label: string;
		hint?: string;
		error?: string | null;
		class?: string;
		control: Snippet<[{ id: string; 'aria-invalid': 'true' | undefined; 'aria-describedby': string | undefined }]>;
	}
	let { id, label, hint, error, control, class: cls = '' }: Props = $props();
</script>

<UiField {id} {label} {hint} error={error?.trim() ? error : null} class={cls} {control} />
