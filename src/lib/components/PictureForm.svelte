<!-- @component
Adds a picture to a model or a kit model: search the web in a new tab and paste the picture back, drop one here,
or choose a file. With JavaScript it is made to fit and shown first. Without it, the file box and the link do
the job.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `name` | `string` | required | What the picture is of. The web search starts with it. |
| `first` | `boolean` | required | It has no picture yet. |
| `left` | `number` | required | How many more it can have. |
| `mine` | `Kept \| null` | required | What was typed and what was wrong, after a post that failed. |

It takes no snippets.

```svelte
<PictureForm name="Tripod" first left={8} mine={null} />
```
-->
<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import { copiedFrom, fitPicture, unread } from '$lib/fit-picture';
	import Field from '$lib/components/ui/Field.svelte';

	type Kept = { errors?: Record<string, string>; values?: Record<string, string> };
	let { name, first, left, mine }: { name: string; first: boolean; left: number; mine: Kept | null } = $props();

	let ready = $state(false), canPaste = $state(false);
	let box = $state<HTMLInputElement>(), section = $state<HTMLElement>();
	let shot = $state<{ url: string; words: string } | null>(null);
	let said = $state(''), wrong = $state(false), over = $state(false), working = $state(false);
	// svelte-ignore state_referenced_locally
	let shows = $state(mine?.values?.alt ?? ''), from = $state(mine?.values?.from ?? '');
	const google = $derived(`https://www.google.com/search?${new URLSearchParams({ udm: '2', q: name })}`);

	onMount(() => {
		ready = true;
		canPaste = typeof navigator.clipboard?.read === 'function';
	});
	const drop = () => {
		if (shot) URL.revokeObjectURL(shot.url);
		shot = null;
	};
	onDestroy(drop);
	const say = (words: string, bad = false) => { said = words; wrong = bad; };

	async function take(given: Blob, source = '') {
		if (working) return;
		working = true;
		say('Reading the picture…');
		const p = await fitPicture(given);
		working = false;
		drop();
		if (!p) {
			box!.value = '';
			return say((await unread(given)).words, true);
		}
		const files = new DataTransfer();
		files.items.add(p.file);
		box!.files = files.files;
		shot = {
			url: URL.createObjectURL(p.file),
			words: `${p.w} × ${p.h}, ${p.file.size < 1024 * 1024 ? `${Math.max(1, Math.round(p.file.size / 1024))} KB` : `${(p.file.size / 1024 / 1024).toFixed(1)} MB`}`
		};
		if (!shows.trim()) shows = name.slice(0, 250);
		if (source) from = source;
		say('This is the picture. Press Add the picture to keep it.');
		await tick();
		section?.scrollIntoView({ block: 'nearest' });
	}
	const pictureIn = (d: DataTransfer | null) => [...(d?.files ?? [])].find((f) => f.type.startsWith('image/'));
	/** A copied picture pasted anywhere on the page; copied words still paste where the cursor is. */
	function onpaste(e: ClipboardEvent) {
		const p = pictureIn(e.clipboardData);
		if (!p || e.defaultPrevented) return;
		e.preventDefault();
		void take(p, copiedFrom(e.clipboardData!.getData('text/html')));
	}
	async function paste() {
		try {
			for (const item of await navigator.clipboard.read()) {
				const type = item.types.find((t) => t.startsWith('image/'));
				if (!type) continue;
				const html = item.types.includes('text/html') ? await (await item.getType('text/html')).text() : '';
				return void take(await item.getType(type), copiedFrom(html));
			}
			say('There is no copied picture. On the picture you want, choose “Copy image”, not “Copy image address”.', true);
		} catch {
			say('This browser didn’t let the page read what you copied. Press Ctrl+V (⌘V on a Mac) instead, or save the picture and choose the file.', true);
		}
	}
	function ondrop(e: DragEvent) {
		e.preventDefault();
		over = false;
		const p = pictureIn(e.dataTransfer);
		if (p) void take(p, copiedFrom(e.dataTransfer!.getData('text/html')));
		else say('That wasn’t a picture. Copy it and paste it here instead, or save it and choose the file.', true);
	}
	/** After it is added (the form is emptied), start again. */
	async function onreset() {
		drop();
		await tick();
		shows = from = said = '';
	}
</script>

<svelte:window {onpaste} />

<form method="POST" action="?/pictureAdd" enctype="multipart/form-data" use:enhance={busy} {onreset}>
	<section aria-labelledby="picture-add-h" bind:this={section} class:over ondragover={(e) => { e.preventDefault(); over = true; }} ondragleave={() => (over = false)} {ondrop}>
		<h3 id="picture-add-h">{first ? 'Add a picture' : 'Add another picture'}</h3>
		<div class="ways">
			<a class="btn quiet" href={google} target="_blank" rel="noopener noreferrer external">Find on Google Images{' '}<span class="sr-only">(opens a new tab)</span><span aria-hidden="true">↗</span></a>
			{#if canPaste}<button type="button" class="btn quiet" onclick={paste}>Paste a picture</button>{/if}
		</div>
		<p class="hint">{ready ? 'Copy a picture there, come back, and paste it. You can also drop one here, or choose a file.' : 'Save a picture there, then choose the file here.'}</p>
		<p class="said" class:wrong role="status">{said}</p>
		{#if shot}
			<figure><img src={shot.url} alt="The one you are adding" /><figcaption>{shot.words}</figcaption></figure>
		{/if}
		<Field id="picture-file" label="Picture file" hint={ready ? `JPEG, PNG or WebP. A large one is made smaller for you. ${left} more can be added.` : `JPEG, PNG or WebP, up to 3 MB. ${left} more can be added.`} keepHint error={mine?.errors?.photo ?? null}>
			{#snippet control(a)}<input type="file" name="photo" accept="image/jpeg,image/png,image/webp" bind:this={box} onchange={() => box?.files?.[0] ? take(box.files[0]) : drop()} {...a} />{/snippet}
		</Field>
		<Field id="picture-alt" label="What the picture shows" hint="Read out to people who can’t see it, like “Camcorder with its lens cap off, side view”." error={mine?.errors?.alt ?? null}>
			{#snippet control(a)}<input type="text" name="alt" maxlength="250" bind:value={shows} {...a} />{/snippet}
		</Field>
		<Field id="picture-from" label="Where it came from" optional hint="The web address of its page. Staff see it under the picture." error={mine?.errors?.from ?? null}>
			{#snippet control(a)}<input type="url" name="from" maxlength="2000" inputmode="url" autocomplete="off" bind:value={from} {...a} />{/snippet}
		</Field>
		<button class="btn" disabled={working}>Add the picture</button>
	</section>
</form>

<style>
	h3 { margin-top: 0; }
	section { border-radius: var(--radius); outline: 2px dashed transparent; outline-offset: var(--space-2); }
	section.over { outline-color: var(--accent); }
	.ways { display: flex; flex-wrap: wrap; gap: var(--space-2); }
	.ways + .hint { margin-top: var(--space-2); }
	.said { margin: 0 0 var(--space-3); font-weight: 600; }
	.said:empty { margin: 0; }
	.said.wrong { color: var(--err); }
	figure { margin: 0 0 var(--space-4); display: flex; align-items: end; gap: var(--space-3); flex-wrap: wrap; }
	figure img { display: block; max-width: min(100%, 16rem); max-height: 12rem; border: 1px solid var(--line); border-radius: var(--radius-sm); background: #fff; }
	figcaption { font-size: var(--text-sm); color: var(--muted); }
</style>
