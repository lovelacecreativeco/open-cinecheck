<script lang="ts">
	// The editor: the drawing on the left, one panel on the right. Every link and form works as a plain page; with
	// JavaScript a change is saved as it is made, and the drawing can be zoomed, moved about and rearranged by hand.
	import { onMount, tick } from 'svelte';
	import { enhance } from '$app/forms';
	import { afterNavigate, goto, invalidateAll } from '$app/navigation';
	import type { SubmitFunction } from '@sveltejs/kit';
	import Icon from '$lib/components/Icon.svelte';
	import CopyLine from '$lib/components/CopyLine.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import Drawing from './Drawing.svelte';
	import { js } from '$lib/js-on.svelte';
	import { addresses, type EditorView, type StepView, type TriggerView } from './editor-page.ts';
	import OnButtons from './panels/OnButtons.svelte';
	import type { Offers } from './offers.ts';
	import Overview from './panels/Overview.svelte';
	import Trigger from './panels/Trigger.svelte';
	import Picker from './panels/Picker.svelte';
	import Step from './panels/Step.svelte';
	import Try from './panels/Try.svelte';
	import Changes from './panels/Changes.svelte';
	import Versions from './panels/Versions.svelte';
	import About from './panels/About.svelte';
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const d = $derived(data as EditorView);
	const step = $derived(data.step as StepView | undefined), trigger = $derived(data.trigger as TriggerView | undefined), offers = $derived((data.offers ?? []) as Offers[]);
	const place = $derived((data.place as string | undefined) ?? ''), chosen = $derived(d.panel === 'trigger' ? 'trigger' : ['step', 'kind'].includes(d.panel) ? step?.id ?? '' : '');
	const { link, open, post } = $derived(addresses(d.id));
	const here = $derived<Record<string, string>>(d.panel === 'trigger' ? { step: 'trigger' } : step && d.panel === 'step' ? { step: step.id } : d.panel === 'overview' ? {} : { panel: d.panel });
	const STATE: Record<string, string> = { draft: 'Draft', active: 'On', paused: 'Off', archived: 'Archived' };
	const secret = $derived((form?.values as { secret?: string } | undefined)?.secret);

	let said = $state(''), wide = $state(false), zoom = $state(1), canvas: HTMLElement | undefined = $state();
	// One save at a time: a change made while one is on its way goes right after it.
	// Which state of the drawing a change is made to comes from the last answer, not from the page, which may be a step behind.
	let busy = false, again: HTMLFormElement | null = null, waiting: Array<() => void> = [];
	/** The version this page last saw saved. */
	let known = $derived(d.rev);
	const next = () => { busy = false; const f = again; again = null; if (f?.isConnected) f.requestSubmit(); else waiting.splice(0).forEach((go) => go()); };
	/** Once what was typed is saved: nothing is published, moved or taken back before that. */
	const settled = () => new Promise<void>((go) => { if (busy) waiting.push(go); else go(); });
	const saving: SubmitFunction = ({ formData }) => {
		busy = true; said = 'Saving…'; if (formData.has('rev')) formData.set('rev', String(known));
		return async ({ result, update }) => {
			if (result.type === 'success' && result.data?.values && 'rev' in (result.data.values as object)) known = Number((result.data.values as { rev: string }).rev);
			if (again && result.type === 'success') return next();
			again = null;
			await update({ reset: false });
			if (result.type === 'failure') await invalidateAll();
			said = result.type === 'success' ? 'Saved' : ''; next();
		};
	};
	const save = (e: Event) => { const f = (e.currentTarget as HTMLFormElement); if (busy) again = f; else f.requestSubmit(); };
	/** What was turned on a moment ago, in words: by the press on this page, or by the one that led here. */
	const just = $derived(d.status === 'active' ? (form ? (form.ok !== false && form.on ? String(form.message) : '') : String(data.just ?? '')) : '');
	const quietly: SubmitFunction = async () => { await settled(); return async ({ update }) => { said = ''; await update({ reset: false }); }; };

	async function moved(id: string, to: string) {
		await settled();
		const f = new FormData(); f.set('step', id); f.set('place', to);
		await fetch(post('move'), { method: 'POST', body: f, headers: { 'x-sveltekit-action': 'true' } });
		await goto(link({ step: id }), { invalidateAll: true, noScroll: true });
	}
	const by = (n: number) => { zoom = Math.min(1.5, Math.max(0.3, Math.round((zoom + n) * 10) / 10)); };
	function middle() { if (canvas) canvas.scrollLeft = (canvas.scrollWidth - canvas.clientWidth) / 2; }
	async function fit() {
		if (!canvas) return;
		const el = canvas.querySelector<HTMLElement>('.drawing'); if (!el) return;
		const w = el.scrollWidth, h = el.scrollHeight;
		zoom = Math.max(0.3, Math.min(1, Math.floor(Math.min(canvas.clientWidth / w, canvas.clientHeight / h) * 20) / 20)); await tick(); middle(); canvas.scrollTop = 0;
	}
	function hold(e: PointerEvent) {
		if (!canvas || e.button !== 0 || e.pointerType === 'touch' || (e.target as HTMLElement).closest('a, button, input')) return;
		const x = e.clientX, y = e.clientY, l = canvas.scrollLeft, t = canvas.scrollTop, el = canvas;
		el.setPointerCapture(e.pointerId); el.classList.add('held');
		const go = (m: PointerEvent) => { el.scrollLeft = l - (m.clientX - x); el.scrollTop = t - (m.clientY - y); };
		const done = () => { el.classList.remove('held'); el.removeEventListener('pointermove', go); el.removeEventListener('pointerup', done); el.removeEventListener('pointercancel', done); };
		el.addEventListener('pointermove', go); el.addEventListener('pointerup', done); el.addEventListener('pointercancel', done);
	}
	function keys(e: KeyboardEvent) {
		const el = e.target as HTMLElement;
		if (el.closest('input, textarea, select, [contenteditable]')) return;
		if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); document.querySelector<HTMLButtonElement>(e.shiftKey ? '#redo' : '#undo')?.click(); }
	}
	onMount(() => {
		void tick().then(middle);
		// A window made wider or narrower keeps the drawing in the middle.
		let was = canvas?.clientWidth ?? 0;
		const see = new ResizeObserver(() => { if (canvas && canvas.clientWidth !== was) { was = canvas.clientWidth; middle(); } });
		if (canvas) see.observe(canvas);
		return () => see.disconnect();
	});
	// The answer to a try is in sight and has the focus. On a phone so is the panel that took the drawing's place, and the
	// card it was about when the drawing is back.
	let beside: HTMLElement | undefined = $state(), was = '';
	afterNavigate(({ type }) => {
		const now = `${d.panel} ${chosen} ${place}`, moved = now !== was, first = type === 'enter';
		was = now;
		// SvelteKit puts the page back where its #address was, in a timer of its own that began first: this comes after it.
		const go = (el: HTMLElement | null | undefined) => { if (el) setTimeout(() => {
			el.tabIndex = -1; el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'start' });
		}); };
		if (d.panel === 'try' && (data.tried || data.tryNo)) return go(document.querySelector<HTMLElement>('#tried'));
		if (moved && !first && d.panel !== 'overview' && matchMedia('(max-width: 63.99rem)').matches) go(beside?.querySelector<HTMLElement>('h2'));
	});
	// The card that is open is in sight.
	$effect(() => {
		const id = chosen;
		if (id && canvas) void tick().then(() => {
			const c = canvas?.querySelector(`[data-step="${id}"]`), a = c?.getBoundingClientRect(), b = canvas?.getBoundingClientRect();
			if (c && a && b && (a.top < b.top || a.bottom > b.bottom || a.left < b.left || a.right > b.right)) c.scrollIntoView({ block: 'center', inline: 'center' });
		});
	});
	// Steps to add, found while typing.
	let look = $state('');
</script>

<svelte:window onkeydown={keys} />

<div class="flow-page" class:wide class:drawn={d.panel === 'overview'}>
	<header class="bar">
		<nav class="crumb" aria-label="Breadcrumb"><a href="/admin/p/workflows">Workflows</a><span aria-hidden="true">/</span></nav>
		<h1>{d.name}</h1>
		<form method="POST" action={post('star', here)} use:enhance={quietly}><input type="hidden" name="on" value={d.star ? 'no' : 'yes'} /><button class="tool" class:lit={d.star} aria-pressed={d.star} title={d.star ? 'Take the star off' : 'Star it, to find it first'}><Icon name="star" /><span class="sr-only">{d.star ? 'Starred' : 'Star this workflow'}</span></button></form>
		<span class="pill" class:ok={d.status === 'active'}>{STATE[d.status]}</span>
		<nav class="tabs2" aria-label="This workflow"><a href={link()} aria-current="page">Editor</a><a href="/admin/p/workflows/runs?w={d.id}">Runs</a></nav>
		<div class="right">
			<span class="said" aria-live="polite">{said}</span>
			<form method="POST" action={post('undo')} use:enhance={quietly}><button id="undo" class="tool" disabled={d.undo === null} title={d.undo === null ? 'Nothing to undo' : `Undo: ${d.undo}`}><Icon name="undo" /><span class="sr-only">Undo{d.undo ? `: ${d.undo}` : ''}</span></button></form>
			<form method="POST" action={post('redo')} use:enhance={quietly}><button id="redo" class="tool" disabled={d.redo === null} title={d.redo === null ? 'Nothing to do again' : `Again: ${d.redo}`}><Icon name="redo" /><span class="sr-only">Do again{d.redo ? `: ${d.redo}` : ''}</span></button></form>
			<a class="btn quiet" href={open({ panel: 'try' })} aria-current={d.panel === 'try' ? 'true' : undefined}>Try it</a>
			{#if d.status !== 'archived'}
				<form method="POST" action={post('publish')} use:enhance={quietly}><input type="hidden" name="rev" value={d.rev} /><button class="btn" disabled={!d.may || d.bad.length > 0 || (!d.changed && d.status === 'active')} title={!d.may ? 'Only somebody who may publish workflows can turn one on' : d.bad.length ? `${d.bad.length} ${d.bad.length === 1 ? 'thing isn’t' : 'things aren’t'} ready` : !d.changed && d.status === 'active' ? 'This version is on already' : 'Turn this version on'}>Publish</button></form>
			{/if}
		</div>
	</header>
			<!-- Turned on: said on top with the focus there, since on a phone the drawing stands before everything about it. -->
	{#if just}{#key form}<Notice tone="ok" focus id="on"><p><strong>{just}</strong></p>{#if d.may && d.panel === 'overview'}<OnButtons {d} {quietly} />{/if}</Notice>{/key}
	{:else if form?.message && (form.ok === false || !['Saved.'].includes(String(form.message)))}<Notice tone={form.ok === false ? 'error' : 'ok'} role={form.ok === false ? 'alert' : 'status'}>{form.message}</Notice>{/if}
	{#if secret}<CopyLine id="secret" label="The secret" value={secret} hint="Send it as Authorization: Bearer, then this. The old one stops working now." />{/if}

	<div class="work">
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="canvas" bind:this={canvas} onpointerdown={hold} onwheel={(e) => { if (e.ctrlKey) { e.preventDefault(); by(e.deltaY < 0 ? 0.1 : -0.1); } }}>
			<div class="zoomed" style:zoom={js.on && zoom !== 1 ? zoom : undefined}><Drawing drawing={d.drawing} {chosen} {place} href={(id) => open({ step: id })} addHref={d.status === 'archived' ? undefined : (p) => open({ add: p })} onmove={js.on ? moved : undefined} /></div>
		</div>
		{#if js.on}
			<div class="zoom" role="group" aria-label="Zoom">
				<button type="button" onclick={() => by(-0.1)} aria-label="Smaller"><Icon name="minus" /></button><button type="button" class="pct" onclick={() => { zoom = 1; void tick().then(middle); }} aria-label="{Math.round(zoom * 100)} percent. Back to 100">{Math.round(zoom * 100)}%</button><button type="button" onclick={() => by(0.1)} aria-label="Bigger"><Icon name="plus" /></button><button type="button" onclick={fit} aria-label="Show all of it"><Icon name="fit" /></button><button type="button" onclick={() => (wide = !wide)} aria-pressed={wide}>{wide ? 'Show the panel' : 'Hide the panel'}</button>
			</div>
		{/if}

		<aside class="beside" id="beside" bind:this={beside} aria-label={d.panel === 'overview' ? 'About this workflow' : 'Settings of what is chosen'}>
			{#if d.panel !== 'overview'}<a class="to-drawing" href="{link()}{chosen ? `#card-${chosen}` : ''}"><Icon name="back" />Back to the drawing</a>{/if}

			{#if d.panel === 'overview'}
				<Overview {d} {data} {just} {quietly} />
			{:else if d.panel === 'trigger'}
				<Trigger {d} {data} {trigger} {here} {offers} {saving} {save} {quietly} />
			{:else if d.panel === 'add' || d.panel === 'kind'}
				<Picker {d} {data} {quietly} {step} {place} bind:look />
			{:else if d.panel === 'step' && step}
				<Step {d} {step} {here} {offers} {saving} {save} {quietly} />
			{:else if d.panel === 'try'}
				<Try {d} {data} {quietly} />
			{:else if d.panel === 'changes'}
				<Changes {data} />
			{:else if d.panel === 'versions'}
				<Versions {d} {data} {quietly} />
			{:else if d.panel === 'settings'}
				<About {d} {here} {saving} {save} />
			{/if}
		</aside>
	</div>
</div>

<style>
	:global(.content:has(.flow-page) > main) { max-width: none; padding: 0; }
	:global(.content:has(.flow-page) > .site-footer) { display: none; }
	.flow-page { display: flex; flex-direction: column; height: 100dvh; min-height: 34rem; }
	.bar { display: flex; align-items: center; gap: var(--space-2); min-height: 3rem; padding: var(--space-1) var(--space-4); border-bottom: 1px solid var(--line); background: var(--panel); }
	.crumb { display: flex; gap: var(--space-2); color: var(--muted); font-size: var(--text-sm); }
	.crumb a { color: var(--muted); }
	h1 { margin: 0; font-size: var(--text-md); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.tool { display: inline-grid; place-items: center; width: var(--control-h); height: var(--control-h); min-width: 24px; padding: 0; border: 0; border-radius: var(--radius); background: none; color: var(--muted); cursor: pointer; }
	.tool:hover:not(:disabled) { background: var(--quiet); color: var(--text); }
	.tool:disabled { opacity: 0.4; cursor: default; }
	.tool.lit { color: var(--warn); }
	/* Only the name gives way when the bar is short of room. */
	.crumb, .pill, .tabs2, .right, .right :global(.btn) { flex: none; white-space: nowrap; }
	.tabs2 { display: flex; gap: var(--space-1); margin-left: var(--space-3); }
	.tabs2 a { display: inline-flex; align-items: center; min-height: 1.75rem; padding: 0 var(--space-3); border-radius: var(--radius); color: var(--muted); font-size: var(--text-sm); font-weight: var(--weight-medium); text-decoration: none; }
	.tabs2 a[aria-current], .tabs2 a:hover { background: var(--quiet); color: var(--text); }
	.right { display: flex; align-items: center; gap: var(--space-2); margin-left: auto; }
	.said { color: var(--muted); font-size: var(--text-sm); min-width: 3.5rem; text-align: right; }
	.flow-page > :global(.notice), .flow-page > :global(.copy-line) { margin: var(--space-2) var(--space-4); }
	.work { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) 22rem; flex: 1 1 auto; min-height: 0; }
	.wide .work { grid-template-columns: minmax(0, 1fr); }
	.wide .beside { display: none; }
	.canvas { overflow: auto; background-color: var(--canvas); background-image: radial-gradient(circle, var(--line) 1px, transparent 1px); background-size: 18px 18px; cursor: grab; overscroll-behavior: contain; }
	.canvas:global(.held) { cursor: grabbing; user-select: none; }
	.zoomed { width: max-content; min-width: 100%; }
	.zoom { position: absolute; left: calc((100% - 22rem) / 2); bottom: var(--space-4); transform: translateX(-50%); display: flex; align-items: center; border: 1px solid var(--line-strong); border-radius: var(--radius-menu); background: var(--panel); overflow: hidden; }
	.wide .zoom { left: 50%; }
	.zoom button { display: inline-grid; place-items: center; min-width: 2.25rem; height: 2.25rem; padding: 0 var(--space-2); border: 0; background: none; color: var(--text); font: inherit; font-size: var(--text-sm); cursor: pointer; white-space: nowrap; }
	.zoom button:hover { background: var(--quiet); }
	.pct { min-width: 3.5rem; font-variant-numeric: tabular-nums; }
	.beside { overflow: auto; padding: var(--space-4); border-left: 1px solid var(--line); background: var(--panel); }
	.to-drawing { display: none; }
	.beside { scroll-margin-top: 5.5rem; }
	/* A small computer window: the menu beside it says Workflows already, so the name gets that room. */
	@media (min-width: 64rem) and (max-width: 77.99rem) { .crumb { display: none; } }
	/* On a phone: the drawing, or the panel of what was pressed, never both squeezed. */
	@media (max-width: 63.99rem) {
		/* The name stands on a line of its own there, so nothing follows the slash. */
		.crumb span { display: none; }
		.flow-page { height: auto; min-height: 0; }
		.bar { flex-wrap: wrap; padding: var(--space-2) var(--space-4); }
		.crumb { flex-basis: 100%; }
		h1 { white-space: normal; flex: 1 1 8rem; }
		.tabs2 { margin-left: 0; order: 2; }
		.right { order: 3; margin-left: 0; width: 100%; flex: auto; flex-wrap: wrap; }
		.said { text-align: left; min-width: 0; }
		.tool { width: var(--target); height: var(--target); }
		.tabs2 a, .zoom button { min-height: var(--target); }
		.right form:last-child { margin-left: auto; }
		.work { display: block; }
		.canvas { padding: 0 var(--space-4); overflow: visible; cursor: auto; }
		.zoomed { width: auto; }
		.zoom { display: none; }
		.beside { border-left: 0; border-top: 1px solid var(--line); overflow: visible; }
		.to-drawing { display: inline-flex; align-items: center; gap: var(--space-2); min-height: var(--target); margin-bottom: var(--space-2); }
		.flow-page:not(.drawn) .canvas { display: none; }
		.flow-page.drawn .work { display: flex; flex-direction: column; }
	}
</style>
