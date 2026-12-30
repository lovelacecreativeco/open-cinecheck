<script lang="ts">
	// What is on the label, one row each, in the order it is printed: the last one lies on top. Rows are dragged into place,
	// or moved with the arrow keys on their handle.
	import { tick } from 'svelte';
	import { flip } from 'svelte/animate';
	import { prefersReducedMotion } from 'svelte/motion';
	import { followPointer } from '$lib/follow-pointer';
	import Icon from '$lib/components/Icon.svelte';
	import Fold from '$lib/components/ui/Fold.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import type { LabelField } from '$lib/label-fields';
	import type { Canvas } from './canvas.svelte';
	import { js } from '$lib/js-on.svelte';
	import { describe, type Trial } from './trial.svelte';
	let { canvas, trial, fields }: { canvas: Canvas; trial: Trial; fields: readonly LabelField[] } = $props();
	let list = $state<HTMLElement>(), held = $state(-1), said = $state('');
	// A row keeps its key while it is moved, so it slides and keeps the pointer and the keyboard.
	const keys = new WeakMap<object, number>();
	let next = 0;
	const keyOf = (e: object) => { if (!keys.has(e)) keys.set(e, next++); return keys.get(e)!; };
	const place = (i: number) => (said = `${describe(canvas.els[i], fields)} is number ${i + 1} of ${canvas.els.length}.`);
	function grab(e: PointerEvent, at: number) {
		if (e.button) return;
		const from = e.clientY;
		let now = at, dragged = false;
		followPointer(e, (m) => {
			if (!dragged && Math.abs(m.clientY - from) < 4) return;
			dragged = true;
			held = now;
			// Its place is how many of the others have their middle above the pointer.
			const to = [...list!.children].filter((x, i) => { const r = x.getBoundingClientRect(); return i !== now && m.clientY > r.top + r.height / 2; }).length;
			if (to !== now) { canvas.order(now, to, true); now = held = to; }
		}, () => { held = -1; if (dragged) { canvas.commit(); place(now); } });
	}
	async function key(e: KeyboardEvent, i: number) {
		const to = { ArrowUp: i - 1, ArrowDown: i + 1, Home: 0, End: canvas.els.length - 1 }[e.key];
		if (to === undefined) return;
		e.preventDefault();
		if (to < 0 || to >= canvas.els.length || to === i) return;
		canvas.order(i, to);
		await tick();
		list!.querySelectorAll<HTMLElement>('.grip')[to]?.focus();
		place(to);
	}
</script>

<Fold title="What’s on the label" id="label-editor-parts" note={String(canvas.els.length)} remember open>
	{#if canvas.els.length > 1}<p class="hint" id="parts-how">{#if js.on}Drag a row up or down.{' '}{/if}The last one lies on top of the others.</p>{/if}
	<ol bind:this={list}>
		{#each canvas.els as e, i (keyOf(e))}
			<li class:held={held === i} class:on={canvas.picked.includes(i)} animate:flip={{ duration: prefersReducedMotion.current ? 0 : 140 }}>
				<button type="button" class="grip" aria-label="Move {describe(e, fields)}, number {i + 1} of {canvas.els.length}" aria-describedby="parts-how" title="Drag, or use the arrow keys" onpointerdown={(ev) => grab(ev, i)} onkeydown={(ev) => key(ev, i)}><Icon name="menu" /></button>
				<button type="button" class="pick" aria-pressed={canvas.picked.includes(i)} onclick={(ev) => canvas.pick(i, ev.shiftKey || ev.ctrlKey || ev.metaKey || canvas.several)}>{describe(e, fields)}</button>
				<button type="button" class="btn quiet small tool" onclick={() => canvas.remove([i])} aria-label="Remove {describe(e, fields)}" title="Remove"><Icon name="close" /></button>
				{#if trial.flag(i)}<span class="flag-line"><StatusBadge tone={trial.fit(i)?.state === 'over' ? 'danger' : 'warn'}>{trial.flag(i)}</StatusBadge>{#if trial.flagWith(i)}{' '}<span class="small">with {trial.flagWith(i)}</span>{/if}</span>{/if}
			</li>
		{/each}
	</ol>
	{#if !canvas.els.length}<p class="muted">Nothing yet. Add a QR code and some text.</p>{/if}
	<p class="visually-hidden" aria-live="polite">{said}</p>
</Fold>

<style>
	ol { list-style: none; margin: 0; padding: 0; }
	li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-2); padding: var(--space-1) 0; border-top: 1px solid var(--line); background: var(--panel); }
	li:first-child { border-top: 0; }
	.held { position: relative; z-index: 1; background: var(--selected); box-shadow: var(--shadow-2); }
	.grip { flex: none; display: grid; place-items: center; width: 1.75rem; height: 1.75rem; padding: 0; border: 0; border-radius: var(--radius); background: none; color: var(--muted); cursor: grab; touch-action: none; }
	.grip:hover { background: var(--hover); color: var(--text); }
	.held .grip { cursor: grabbing; }
	.pick { flex: 1 1 8rem; min-width: 0; min-height: var(--control-h-sm); padding: 0 var(--space-2); text-align: start; background: none; border: 1px solid transparent; border-radius: var(--radius-sm); color: inherit; font: inherit; cursor: pointer; overflow-wrap: anywhere; }
	.on .pick { border-color: var(--accent); font-weight: var(--weight-semibold); }
	.tool { width: 1.75rem; min-width: 0; padding-inline: 0; justify-content: center; }
	/* A row's warning sits on its own line, so every row keeps its buttons in one place. */
	.flag-line { flex-basis: 100%; }
	@media (pointer: coarse) { .tool, .grip { width: var(--target); min-height: var(--target); } .pick { min-height: var(--target); } }
	@media (scripting: none) { .grip, .tool { display: none; } }
</style>
