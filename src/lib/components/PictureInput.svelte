<!-- @component
A file box that takes pictures. With JavaScript, a photo too large to send is made smaller first, one at a time and the
right way up, and a kind of picture the server doesn't take is made a JPEG when this browser can read it. A PDF or
anything else is left alone. Without JavaScript it is an ordinary file box. Every other attribute goes on the box.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `accept` | `string` | `''` | The kinds it takes, as for any file box. Pictures are only touched when it names one. |
| `max` | `number` | `2097152` | The most bytes a picture may be when it is sent. |

It takes no snippets.

```svelte
<PictureInput id="photo" name="photo" accept="image/jpeg,image/png,image/webp" />
```
-->
<script lang="ts">
	import { fileSize as size } from '$lib/text';
	import type { HTMLInputAttributes } from 'svelte/elements';
	import { fitPicture, unread } from '$lib/fit-picture';
	let { accept = '', max = 2 * 1024 * 1024, ...rest }: HTMLInputAttributes & { accept?: string; max?: number } = $props();
	let said = $state(''), wrong = $state(false), turn = 0;
	const types = $derived(accept.split(',').map((t) => t.trim()).filter((t) => t.startsWith('image/')));

	async function onchange(e: Event & { currentTarget: HTMLInputElement }) {
		const box = e.currentTarget, mine = ++turn, given = [...(box.files ?? [])];
		said = ''; wrong = false;
		box.setCustomValidity('');
		if (!types.length || !given.length) return;
		// A form sent before they are ready says so instead of sending the large ones.
		box.setCustomValidity('Your photos are being made ready. Try again in a moment.');
		const out = new DataTransfer(), left: string[] = [];
		let made = 0;
		for (const [i, f] of given.entries()) {
			if (given.length > 1) said = `Making photo ${i + 1} of ${given.length} ready…`;
			const why = await unread(f);
			const fitted = f.type.startsWith('image/') || why.heic ? await fitPicture(f, { max, types }) : null;
			// Another choice was made meanwhile: that one is what counts.
			if (mine !== turn) return;
			if (fitted) { out.items.add(fitted.file); if (fitted.file !== f) made++; }
			else if (why.heic) left.push(why.words);
			else out.items.add(f); // The server says what is wrong with it.
		}
		box.setCustomValidity('');
		if (made || left.length) box.files = out.files;
		const bytes = [...out.files].reduce((n, f) => n + f.size, 0);
		wrong = left.length > 0;
		said = left.length
			? (given.length > 1 ? `${left.length} of ${given.length} left out. ${left[0]}` : left[0])
			: made ? `Made smaller to send: ${size(bytes)}${out.files.length > 1 ? ' together' : ''}.` : '';
	}
</script>

<input type="file" {accept} {onchange} {...rest} />
{#if types.length}<p class="said" class:wrong aria-live="polite">{said}</p>{/if}

<style>
	.said { margin: var(--space-1) 0 0; font-size: var(--text-sm); color: var(--muted); }
	.said:empty { margin: 0; }
	.said.wrong { color: var(--err); font-weight: 600; }
</style>
