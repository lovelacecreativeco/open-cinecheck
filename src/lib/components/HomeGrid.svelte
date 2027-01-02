<!-- @component
Widgets in their places, on Home and on a dashboard, and, while they are arranged, the tools on each: earlier and later, its sizes, its words,
Remove. With a mouse or a finger a widget is also moved by its grip and made wider or narrower by its right edge. Every
one of these is a small form, so it works without JavaScript and from the keyboard.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `widgets` | `PlacedWidget[]` | required | In their order. |
| `shortcuts` | `Shortcut[]` | `[]` | This person's shortcuts. |
| `editing` | `boolean` | `false` | Home is being arranged. |
| `quiet` | `SubmitFunction` | required | How the small forms are sent without the page moving. |
| `place` | `Place` | Home's | The addresses of the page it stands on (`HomeWidget` has the list). |
| `fixed` | `boolean` | `false` | This person can't change it. |
| `urgent` | `string` | none | The key of a widget that comes first on a phone, where only one is in sight. |

It takes no snippets.

```svelte
<HomeGrid widgets={data.home.widgets} shortcuts={data.home.shortcuts} editing={false} {quiet} />
```
-->
<script lang="ts">
	import { followPointer } from '$lib/follow-pointer';
	import { onMount } from 'svelte';
	import { flip } from 'svelte/animate';
	import { prefersReducedMotion } from 'svelte/motion';
	import { enhance } from '$lib/enhance';
	import type { SubmitFunction } from '$app/forms';
	import type { WidgetSize } from '$lib/plugin-api';
	import type { PlacedWidget, Shortcut } from '$lib/server/widgets';
	import { HOME_PLACE, SIZES, type Place } from '$lib/widgets';
	import Icon from './Icon.svelte';
	import HomeWidget from './HomeWidget.svelte';
	let { widgets, shortcuts = [], editing = false, quiet, place = HOME_PLACE, fixed = false, urgent }: {
		widgets: PlacedWidget[]; shortcuts?: Shortcut[]; editing?: boolean; quiet: SubmitFunction; place?: Place; fixed?: boolean; urgent?: string
	} = $props();
	// While something is dragged the grid shows where it would land; letting go sends it.
	// While something is dragged or pulled wider; what the server then answers takes over by itself.
	let order = $derived.by((): string[] | null => { void widgets; return null; }), wide = $derived.by((): { id: string; size: WidgetSize } | null => { void widgets; return null; });
	let held = $state<string | null>(null), said = $state('');
	let grid: HTMLElement | undefined = $state(), sender: HTMLFormElement | undefined = $state();
	const placed = $derived((order ? order.flatMap((id) => widgets.find((w) => w.id === id) ?? []) : widgets).filter((w) => editing || !w.body?.away));
	// On a phone the urgent one is first for the eye (order, below), so it is first for the ear and the Tab key too.
	let phone = $state(false);
	onMount(() => {
		const mq = matchMedia('(max-width: 40rem)'), sync = () => { phone = mq.matches; };
		sync();
		mq.addEventListener('change', sync);
		return () => mq.removeEventListener('change', sync);
	});
	const drawn = $derived(phone && urgent && !editing ? [...placed].sort((a, b) => Number(b.key === urgent) - Number(a.key === urgent)) : placed);
	const sizeOf = (w: PlacedWidget) => (wide?.id === w.id ? wide.size : w.size);

	function send(fields: Record<string, string>) {
		for (const [k, v] of Object.entries(fields)) (sender!.elements.namedItem(k) as HTMLInputElement).value = v;
		sender!.requestSubmit();
	}
	function over(x: number, y: number) {
		const to = document.elementsFromPoint(x, y).map((e) => (e as HTMLElement).closest<HTMLElement>('[data-widget]')).find((e) => e && e.dataset.widget !== held);
		if (!to || !held) return;
		const r = to.getBoundingClientRect(), id = to.dataset.widget!, list = (order ?? widgets.map((w) => w.id)).filter((v) => v !== held), i = list.indexOf(id);
		// Beside a narrow one: left or right of its middle. Over a whole-width one: above or below it.
		const after = r.width > (grid?.clientWidth ?? 0) * 0.9 ? y > r.top + r.height / 2 : x > r.left + r.width / 2;
		list.splice(after ? i + 1 : i, 0, held);
		if (list.join() !== (order ?? widgets.map((w) => w.id)).join()) order = list;
	}
	function grab(e: PointerEvent, w: PlacedWidget) {
		if (e.button) return;
		e.preventDefault();
		held = w.id;
		const move = (m: PointerEvent) => { over(m.clientX, m.clientY); if (m.clientY < 80) scrollBy(0, -12); else if (m.clientY > innerHeight - 80) scrollBy(0, 12); };
		const end = (letGo: boolean) => {
			const list = order, id = held;
			held = null;
			if (!letGo || !list || !id) { order = null; return; }
			said = `${w.title} moved.`;
			send({ do: 'place', id, before: list[list.indexOf(id) + 1] ?? '', size: '' });
		};
		followPointer(e, move, end);
	}
	function stretch(e: PointerEvent, w: PlacedWidget) {
		if (e.button || !grid) return;
		e.preventDefault();
		const edge = e.currentTarget as HTMLElement, left = edge.closest('[data-widget]')!.getBoundingClientRect().left, column = grid.clientWidth / 12;
		const move = (m: PointerEvent) => {
			const wants = (m.clientX - left) / column;
			const size = [...w.sizes].sort((a, b) => Math.abs(SIZES[a].columns - wants) - Math.abs(SIZES[b].columns - wants))[0];
			if (size !== wide?.size) wide = { id: w.id, size };
		};
		const end = (letGo: boolean) => {
			const to = wide?.size;
			if (!letGo || !to || to === w.size) { wide = null; return; }
			said = `${w.title}: ${SIZES[to].label}.`;
			send({ do: 'size', id: w.id, size: to, before: '' });
		};
		followPointer(e, move, end);
	}
</script>

{#snippet hidden(w: PlacedWidget, step: string)}<input type="hidden" name="do" value={step} /><input type="hidden" name="id" value={w.id} /><input type="hidden" name="back" value="1" />{/snippet}

<div class="grid wide" class:editing bind:this={grid}>
	{#each drawn as w, i (w.id)}
		<div class="place {sizeOf(w)}" class:held={held === w.id} class:urgent={!editing && w.key === urgent} id="w-{w.id}" data-widget={w.id} animate:flip={{ duration: prefersReducedMotion.current ? 0 : 180 }}>
			{#if editing}
				<div class="tools" role="group" aria-label="Arrange {w.title}">
					<button type="button" class="grip" onpointerdown={(e) => grab(e, w)} tabindex="-1" aria-hidden="true"><Icon name="menu" /></button>
					{#if w.sizes.length > 1}
						<form method="POST" action={place.act} class="sizes" use:enhance={quiet}>
							{@render hidden(w, 'size')}
							<fieldset><legend class="visually-hidden">Width of {w.title}</legend>{#each Object.keys(SIZES).filter((x) => w.sizes.includes(x as WidgetSize)) as x (x)}<button name="size" value={x} aria-pressed={sizeOf(w) === x}>{SIZES[x as WidgetSize].label}</button>{/each}</fieldset>
						</form>
					{/if}
					<span class="gap"></span>
					<form method="POST" action={place.act} use:enhance={quiet}>{@render hidden(w, 'earlier')}<button class="btn quiet small tool" disabled={!i} aria-label="Move {w.title} earlier" title="Earlier"><Icon name="left" /></button></form>
					<form method="POST" action={place.act} use:enhance={quiet}>{@render hidden(w, 'later')}<button class="btn quiet small tool" disabled={i === placed.length - 1} aria-label="Move {w.title} later" title="Later"><Icon name="right" /></button></form>
					<form method="POST" action={place.act} use:enhance={quiet}>{@render hidden(w, 'remove')}<button class="btn quiet small tool" aria-label="Remove {w.title}" title="Remove"><Icon name="close" /></button></form>
				</div>
			{/if}
			<div class="inside" inert={editing || undefined}><HomeWidget {w} {shortcuts} {editing} {quiet} {place} {fixed} /></div>
			{#if editing}
				{#if w.words}
					<form method="POST" action={place.act} class="own-words" use:enhance={quiet}>
						{@render hidden(w, 'words')}
						<label for="words-{w.id}">{w.words.label}</label>
						{#if w.words.lines}<textarea id="words-{w.id}" name="text" rows="4" maxlength={w.words.max} value={w.text}></textarea>{:else}<input id="words-{w.id}" name="text" maxlength={w.words.max} value={w.text} />{/if}
						<button class="btn quiet small">Save</button>
					</form>
				{/if}
				{#if w.key === 'core.shortcuts'}<p class="own-words"><a class="btn quiet small" href="/admin?edit=shortcuts" data-sveltekit-reset="false">Choose shortcuts</a></p>{/if}
				{#if w.sizes.length > 1}<span class="edge" onpointerdown={(e) => stretch(e, w)} aria-hidden="true"></span>{/if}
			{/if}
		</div>
	{/each}
</div>
{#if editing}
	<form method="POST" action={place.act} hidden bind:this={sender} use:enhance={quiet}><input name="do" /><input name="id" /><input name="before" /><input name="size" /><input name="back" value="1" /></form>
	<p class="visually-hidden" aria-live="polite">{said}</p>
{/if}

<style>
	.grid { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: var(--stack-gap); margin-bottom: var(--stack-gap); }
	.place { position: relative; display: flex; flex-direction: column; grid-column: span 12; min-width: 0; scroll-margin-top: var(--space-6); }
	.inside { display: flex; flex: 1; flex-direction: column; min-width: 0; }
	.sixth { grid-column: span 2; }
	.quarter { grid-column: span 3; }
	.third { grid-column: span 4; }
	.half { grid-column: span 6; }
	@media (max-width: 75rem) { .sixth { grid-column: span 3; } .quarter { grid-column: span 4; } .third { grid-column: span 6; } }
	@media (max-width: 40rem) { .urgent { order: -1; } }
	@media (max-width: 50rem) { .third, .half { grid-column: span 12; } .sixth, .quarter { grid-column: span 6; } }
	/* Arranging: each widget has its tools and its sizes over it, inside one dashed frame. */
	.editing .place { padding: var(--space-2); border: 1px dashed var(--line-strong); border-radius: var(--radius-card); background: var(--quiet); gap: var(--space-2); }
	.editing .place.held { opacity: 0.6; border-color: var(--accent); border-style: solid; }
	.editing .sixth, .editing .quarter { grid-column: span 4; }
	@media (min-width: 75rem) { .editing .sixth { grid-column: span 3; } .editing .quarter { grid-column: span 3; } }
	@media (max-width: 50rem) { .editing .place { grid-column: span 12; } }
	.tools { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1); }
	.tools form { margin: 0; }
	.gap { flex: 1; }
	.grip { display: grid; place-items: center; width: 1.75rem; height: 1.75rem; padding: 0; border: 0; border-radius: var(--radius); background: none; color: var(--muted); cursor: grab; touch-action: none; }
	.grip:hover { background: var(--hover); color: var(--text); }
	.grip:active { cursor: grabbing; }
	.tool { width: 1.75rem; min-width: 0; padding-inline: 0; justify-content: center; }
	.own-words { display: grid; gap: var(--space-2); justify-items: start; margin: 0; }
	.own-words :is(input, textarea) { max-width: none; }
	.sizes { margin: 0; }
	.sizes fieldset { display: inline-flex; gap: 2px; margin: 0; padding: 2px; border: 1px solid var(--line); border-radius: var(--radius-menu); background: var(--panel); }
	.sizes button { min-height: 1.75rem; padding: 0 var(--space-3); border: 0; border-radius: var(--radius); background: none; color: var(--muted); font: inherit; font-size: var(--text-sm); cursor: pointer; }
	.sizes button:hover { background: var(--hover); color: var(--text); }
	.sizes button[aria-pressed='true'] { background: var(--selected); color: var(--selected-text); font-weight: var(--weight-semibold); }
	.edge { position: absolute; top: 25%; right: -0.375rem; width: 0.75rem; height: 50%; cursor: ew-resize; touch-action: none; }
	.edge::after { content: ''; position: absolute; inset: 0 0.25rem; border-radius: var(--radius-pill); background: var(--line-strong); }
	.edge:hover::after { background: var(--accent); }
	@media (scripting: none) { .grip, .edge { display: none; } }
	@media (max-width: 50rem) { .edge { display: none; } }
	@media (pointer: coarse) { .grip, .tool, .sizes button { min-width: var(--target); min-height: var(--target); } }
</style>
