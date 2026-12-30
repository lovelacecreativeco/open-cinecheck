<!-- @component
A small picture of one label as it prints, as large as its place allows and never larger than twice life size.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `ops` | `Op[]` | none | What is drawn, from `layout`. |
| `qr` | `{ path, n } \| null` | none | The code's squares and how many across (`qrPath`). |
| `w` | `number` | none | The label's width, in inches. |
| `h` | `number` | none | Its height. |
| `look` | `string \| number` | none | The version of the program's logo. |
| `title` | `string` | none | What the picture shows, read aloud. Without it, it is only decoration. |
| `most` | `[number, number]` | `[230, 170]` | The most room it takes, in pixels. |

```svelte
<LabelPicture ops={card.ops} qr={card.qr} w={2} h={1} look={data.look} title="CAM001, as it prints" />
```
-->
<script lang="ts">
	import type { Op } from '$lib/label-template';
	import LabelInk from './LabelInk.svelte';
	let { ops, qr, w, h, look, title, most = [230, 170] }: { ops: Op[]; qr: { path: string; n: number } | null; w: number; h: number; look: string | number; title: string; most?: [number, number] } = $props();
	// Fits its card, whatever the label's shape.
	const scale = $derived(Math.min(most[0] / w, most[1] / h, 192));
</script>

<svg viewBox="0 0 {w} {h}" width={Math.round(w * scale)} height={Math.round(h * scale)} role={title ? 'img' : undefined} aria-label={title || undefined} aria-hidden={title ? undefined : 'true'}>
	<rect class="paper" width={w} height={h} />
	<LabelInk {ops} {qr} {look} />
</svg>

<style>
	svg {
		display: block;
		max-width: 100%;
		height: auto;
		border: 1px solid var(--line-strong, var(--line));
		border-radius: 3px;
	}
	.paper {
		fill: var(--photo-bg);
	}
</style>
