<!-- @component
A message in the page: "Saved.", a warning, an error. Other attributes go on the box. Pass `role="status"` or
`role="alert"` when it appears without the focus going to it.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `tone` | `string` | `''` | `ok`, `info`, `warn` or `error`. `danger` is another word for `error`. |
| `title` | `string` | none | A bold first line. |
| `focus` | `boolean` | `false` | Move the focus here when it appears. Use it for the answer to a post, so somebody with a keyboard or a screen reader lands on it. |
| `pulse` | `boolean` | `false` | A short pulse when it appears, for answers at the counter. |
| `class` | `string` | `''` | Extra classes on the box. |
| `children` | `Snippet` | required | The message. |

Snippets: `children`.

```svelte
<Notice tone="ok" focus>Saved.</Notice>
```
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';
	import { focusOnMount } from '$lib/focus';
	import { pulse as pulseIn } from '$lib/motion';
	type Props = Omit<HTMLAttributes<HTMLDivElement>, 'class' | 'title'> & {
		tone?: string;
		title?: string;
		focus?: boolean;
		/** A quick pulse when it appears (scan results on the counter pages). */
		pulse?: boolean;
		class?: string;
		children: Snippet;
	};
	let { tone = '', title, focus = false, pulse = false, class: extra = '', children, ...rest }: Props = $props();
	const t = $derived(tone === 'danger' ? 'error' : tone);
	function onMount(node: HTMLElement, opts: { focus: boolean; pulse: boolean }) {
		if (opts.pulse) pulseIn(node);
		if (opts.focus) focusOnMount(node);
	}
</script>

<!-- The answer to a post (focus) is said as a status, or an alert when it's an error; autofocus moves the keyboard
     there without JavaScript too. -->
<!-- svelte-ignore a11y_autofocus, a11y_no_noninteractive_tabindex -->
<div class={['notice', t, extra].filter(Boolean).join(' ')} role={focus ? (t === 'error' ? 'alert' : 'status') : undefined} tabindex={focus ? -1 : undefined} autofocus={focus || undefined} {...rest} use:onMount={{ focus, pulse }}>
	{#if title}<p><strong>{title}</strong></p>{/if}
	{@render children()}
</div>
