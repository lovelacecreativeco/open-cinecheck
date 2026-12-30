<!-- @component
A state as a pill. The words always show, so it never depends on color alone. Give it a booking's or an item's
`status` and it picks the words and the color (`STATUS_TONES` in `$lib/format`); gear in service is quiet words, no pill. For anything else give it a tone and words of your own.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `status` | `string` | none | A state such as `out` or `in_service`. |
| `label` | `string` | none | Other words for that state. |
| `tone` | `string` | none | The color: `ok`, `warn`, `danger`, `info` and the names `blue`, `teal`, `violet`, `pink`, `gold`. |
| `ok` | `boolean` | `false` | The tone `ok`, when true. |
| `warn` | `boolean` | `false` | The tone `warn`, when true. |
| `danger` | `boolean` | `false` | The tone `danger`, when true. |
| `info` | `boolean` | `false` | The tone `info`, when true. |
| `as` | `'span' \| 'p'` | `'span'` | `p` when it stands on a line of its own. |
| `class` | `string` | `''` | Extra classes. |
| `children` | `Snippet` | none | The words, in place of a label. |

Snippets: `children`.

```svelte
<StatusBadge status="overdue" /> <StatusBadge tone="warn">Email pending</StatusBadge>
```
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { STATUS_TONES, STATUS_WORDS } from '$lib/format';
	const LABELS: Record<string, string> = {
		...STATUS_WORDS, waiting: 'Waiting to go out', dropped: 'Dropped off', signed: 'Signed', unsigned: 'Not signed', stale: 'Sign again', paper: 'Signed on paper'
	};
	type Props = {
		status?: string;
		label?: string;
		/** A tone name, or any class string the shared `.pill` styles understand. */
		tone?: string;
		ok?: boolean;
		warn?: boolean;
		danger?: boolean;
		info?: boolean;
		/** `p` when the pill stands on its own line. */
		as?: 'span' | 'p';
		class?: string;
		children?: Snippet;
	};
	let { status, label, tone, ok = false, warn = false, danger = false, info = false, as = 'span', class: extra = '', children }: Props = $props();
	const t = $derived(tone ?? (status ? (STATUS_TONES[status] ?? '') : ''));
	/** A status this badge has no word for still reads as words ("checked_out_late" → "Checked out late"), never a code. */
	const words = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ') : '');
	const cls = $derived([t === 'quiet' ? 'muted' : 'pill', t === 'neutral' || t === 'quiet' ? '' : t, ok && 'ok', warn && 'warn', danger && 'danger', info && 'info', extra].filter(Boolean).join(' '));
</script>

<svelte:element this={as} class={cls}>{#if children}{@render children()}{:else}{label ?? LABELS[status ?? ''] ?? words(status ?? '')}{/if}</svelte:element>
