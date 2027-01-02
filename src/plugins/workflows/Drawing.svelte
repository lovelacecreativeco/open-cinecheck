<!-- @component
A workflow drawn from top to bottom: what starts it, then each step as a card, branches side by side that come together
again, and a frame around what is repeated. The same drawing for the editor, a run and a template.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `drawing` | `Drawn` | required | The cards (`draw.ts`). |
| `chosen` | `string` | `''` | The step whose card is marked. |
| `place` | `string` | `''` | The place a new step would go: its + is marked. |
| `href` | `(id: string) => string` | none | Where a card leads. Without it a card is no link. |
| `addHref` | `(place: string) => string` | none | Where a + leads. Without it there are none. |
| `fit` | `boolean` | `false` | Drawn smaller when it is wider than what it stands in. |
| `onmove` | `(id: string, place: string) => void` | none | A card was dragged onto a +. |

It takes no snippets.

```svelte
<Drawing drawing={data.drawing} href={(id) => `?id=1&step=${id}`} />
```
-->
<script lang="ts">
	import Icon, { iconNamed } from '$lib/components/Icon.svelte';
	import type { Card, Drawn, DrawnStep, Went } from './draw.ts';
	let { drawing, chosen = '', place = '', href, addHref, fit = false, onmove }: {
		fit?: boolean; drawing: Drawn; chosen?: string; place?: string; href?: (id: string) => string; addHref?: (place: string) => string;
		onmove?: (id: string, place: string) => void
	} = $props();
	const WENT: Record<Went, string> = { done: 'Done', failed: 'Failed', waiting: 'Waiting', asked: 'Asked', begun: 'Under way', would: 'Would do this' };
	let box: HTMLElement | undefined = $state(), dragged = $state(''), over = $state('');
	let lines = $state<Array<{ d: string; key: string }>>([]), size = $state({ w: 0, h: 0 });
	// The way back of “Go back to a step”: out of its card on the left, up beside the drawing, into the other card.
	function trace() {
		if (!box) return;
		const el = box, zoom = el.getBoundingClientRect().width / el.offsetWidth || 1, o = el.getBoundingClientRect(), out: typeof lines = [];
		if (matchMedia('(max-width: 63.99rem)').matches) { lines = []; return; }
		el.querySelectorAll<HTMLElement>('[data-back]').forEach((from, i) => {
			const to = el.querySelector<HTMLElement>(`[data-step="${from.dataset.back}"]`);
			if (!to) return;
			const a = from.getBoundingClientRect(),
				b = to.getBoundingClientRect(),
				x1 = (a.left - o.left) / zoom,
				y1 = (a.top + a.height / 2 - o.top) / zoom,
				x2 = (b.left - o.left) / zoom,
				y2 = (b.top + b.height / 2 - o.top) / zoom,
				r = 10;
			// Left of everything that stands between the two.
			const between = [
				...el.querySelectorAll<HTMLElement>('[data-step], .frame')
			].map((c) => c.getBoundingClientRect()).filter((c) => c.bottom >= b.top && c.top <= a.bottom).map((c) => (c.left - o.left) / zoom);
			const x = Math.min(x1, x2, ...between) - 22 - i * 12;
			out.push({ key: from.dataset.step!, d: `M${x1} ${y1}H${x + r}Q${x} ${y1} ${x} ${y1 - r}V${y2 + r}Q${x} ${y2} ${x + r} ${y2}H${x2 - 3}` });
		});
		lines = out; size = { w: el.offsetWidth, h: el.offsetHeight };
	}
	let scale = $state(1);
	const look = () => {
		if (fit && box?.parentElement && !matchMedia('(max-width: 63.99rem)').matches) scale = Math.max(
			0.6, Math.min(1, Math.floor((box.parentElement.clientWidth / box.scrollWidth) * 100) / 100)
		); else scale = 1;
		trace();
	};
	$effect(() => {
		void drawing;
		look();
		const see = new ResizeObserver(look);
		if (box) see.observe(box);
		if (fit && box?.parentElement) see.observe(box.parentElement);
		return () => see.disconnect();
	});
	const drop = (e: DragEvent, p: string) => { e.preventDefault(); over = ''; if (dragged && onmove) onmove(dragged, p); dragged = ''; };
</script>

{#snippet face(c: Card)}
	<span class="top">
		<span class="sign"><Icon name={iconNamed(c.icon)} /></span>
		<span class="name">{c.title}</span>
		{#if c.bad}<span class="bad"><Icon name="alert" /><span class="sr-only">Not ready: {c.bad.join(' ')}</span></span>{/if}
		{#if c.went}<span class="how {c.went}">{WENT[c.went]}{c.times ? ` ×${c.times}` : ''}</span>{:else if c.id !== 'trigger'}<span class="kind">{c.badge}</span>{/if}
	</span>
	<span class="line">{#if c.parts}{#each c.parts as p, i (i)}{#if p.value}<span class="value">{p.text}</span>{:else}{p.text}{/if}{/each}{:else}{c.line}{/if}</span>
{/snippet}
{#snippet card(c: Card, back?: string)}
	{#if href}<a class="card-box" class:on={chosen === c.id} class:unready={!!c.bad} class:dim={dragged === c.id} id="card-{c.id}" data-step={c.id} data-back={back} data-went={c.went} href={href(c.id)} aria-current={chosen === c.id ? 'true' : undefined} data-sveltekit-reset="false" draggable={onmove && c.id !== 'trigger' ? 'true' : 'false'}
		ondragstart={(e) => { dragged = c.id; e.dataTransfer?.setData('text/plain', c.id); }} ondragend={() => { dragged = ''; over = ''; }}>{@render face(c)}</a>
	{:else}<div class="card-box" data-step={c.id} data-back={back} data-went={c.went}>{@render face(c)}</div>{/if}
{/snippet}
{#snippet plus(p: string, words: string)}
	{#if addHref}<a class="add" class:on={place === p} class:over={over === p} href={addHref(p)} data-sveltekit-reset="false" ondragover={(e) => { if (dragged) { e.preventDefault(); over = p; } }} ondragleave={() => (over = '')} ondrop={(e) => drop(e, p)}><Icon name="plus" /><span class="sr-only">Add a step {words}</span></a>
	{:else}<span class="stem"></span>{/if}
{/snippet}
{#snippet list(steps: DrawnStep[], first: string, words: string)}
	{@render plus(first, words)}
	{#if steps.length}
		<ol class="steps-list">
			{#each steps as s (s.id)}
				<li>
					{#if s.loop}
						<div class="frame">
							{@render card(s)}
							{#each s.arms ?? [] as a (a.key)}
								<div class="inside"><span class="way">{a.label}</span>{@render list(a.steps, `in:${s.id}:${a.key}`, `inside “${s.title}”`)}<span class="again"><Icon name="loop" />then the next one</span></div>
							{/each}
						</div>
					{:else}
						{@render card(s, s.back?.to)}
						{#if s.arms}
							<ul class="ways" class:many={s.arms.length > 2} aria-label="Branches of {s.title}">
								{#each s.arms as a (a.key)}
									<li class:took={a.took}><span class="way" title={a.line || undefined}>{a.label}{#if a.line}<span class="way-line">{a.line}</span>{/if}{#if a.took}{' '}<span class="sr-only">(it went this way)</span>{/if}</span>{@render list(a.steps, `in:${s.id}:${a.key}`, `under “${a.label}”`)}<span class="fill"></span></li>
								{/each}
							</ul>
						{/if}
					{/if}
					{@render plus(`after:${s.id}`, `after “${s.title}”`)}
				</li>
			{/each}
		</ol>
	{/if}
{/snippet}

<div class="drawing" bind:this={box} style:zoom={scale === 1 ? undefined : scale}>
	{#if lines.length}<svg class="backs" width={size.w} height={size.h} aria-hidden="true"><defs><marker id="tip" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M1 1l6 3-6 3" /></marker></defs>{#each lines as l (l.key)}<path d={l.d} marker-end="url(#tip)" />{/each}</svg>{/if}
	<div class="start"><span class="flag"><Icon name="bolt" />Trigger</span>{@render card(drawing.trigger)}</div>
	{@render list(drawing.steps, 'start', 'first of all')}
	{#if !addHref}<span class="end">End</span>{/if}
</div>

<style>
	.drawing { --wire: var(--line-strong); position: relative; display: flex; flex-direction: column; align-items: center; width: max-content; min-width: 100%; padding: var(--space-6) var(--space-7) var(--space-8); }
	.backs { position: absolute; inset: 0; overflow: visible; pointer-events: none; }
	.backs path { fill: none; stroke: var(--wire); stroke-width: 1.5; }
	.start { display: flex; flex-direction: column; align-items: flex-start; }
	.flag { display: inline-flex; align-items: center; gap: var(--space-1); margin-bottom: calc(var(--space-1) * 1.5); padding: 0.125rem var(--space-2); border: 1px solid var(--line); border-radius: var(--radius); background: var(--panel); color: var(--muted); font-size: var(--text-xs); font-weight: var(--weight-semibold); }
	.steps-list, .ways { list-style: none; margin: 0; padding: 0; }
	.steps-list, .steps-list > li { display: flex; flex-direction: column; align-items: center; }
	.drawing .card-box { min-height: 0; padding: 0; }
	.drawing .add { min-height: 0; padding: 0; }
	.card-box { display: block; width: 18rem; border: 1px solid var(--line-strong); border-radius: var(--radius-card, 10px); background: var(--panel); color: var(--text); text-decoration: none; }
	.drawing a.card-box:is(:hover, :focus-visible) { text-decoration: none; }
	a.card-box:hover { border-color: var(--muted); }
	.card-box.on { border-color: var(--accent-ink); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent-ink) 22%, transparent); }
	.card-box.unready { border-color: var(--err); }
	.card-box.dim { opacity: 0.45; }
	.top { display: flex; align-items: center; gap: var(--space-2); min-width: 0; padding: var(--space-2) var(--space-3); border-bottom: 1px solid var(--line); }
	.sign { display: grid; place-items: center; flex: none; width: 1.75rem; height: 1.75rem; border-radius: var(--radius); background: var(--quiet); color: var(--text); font-size: var(--text-sm); }
	.unready .sign { background: var(--err-bg); color: var(--err); }
	.name { flex: 1 1 auto; min-width: 0; font-weight: var(--weight-semibold); overflow-wrap: anywhere; line-height: 1.25; }
	.bad { flex: none; color: var(--err); display: inline-flex; }
	.kind, .how { flex: none; padding: 0.125rem var(--space-2); border: 1px solid var(--line); border-radius: var(--radius-pill); color: var(--muted); font-size: var(--text-xs); font-weight: var(--weight-medium); line-height: 1.3; }
	.how.done { color: var(--ok); background: var(--ok-bg); border-color: transparent; }
	.how.failed { color: var(--err); background: var(--err-bg); border-color: transparent; }
	.how.waiting, .how.asked, .how.begun { color: var(--warn); background: var(--warn-bg); border-color: transparent; }
	.how.would { color: var(--info); background: var(--info-bg); border-color: transparent; }
	[data-went='done'] { border-color: color-mix(in srgb, var(--ok) 50%, var(--line)); }
	[data-went='failed'] { border-color: var(--err); }
	.line { display: block; padding: var(--space-2) var(--space-3); color: var(--muted); font-size: var(--text-sm); line-height: 1.4; overflow-wrap: anywhere; }
	/* A value that is filled in each time, apart from the words around it. */
	.value { padding: 1px var(--space-1); border-radius: var(--radius); background: var(--info-bg); color: var(--info); font-size: var(--text-xs); font-weight: var(--weight-medium); box-decoration-break: clone; -webkit-box-decoration-break: clone; }
	.card-box { scroll-margin-top: 5.5rem; }
	/* The line between two cards, with a + on it: a stem above and below. */
	.add { position: relative; display: grid; place-items: center; width: 1.75rem; height: 1.75rem; margin: 1rem 0; border: 1px solid var(--line-strong); border-radius: 50%; background: var(--panel); color: var(--muted); font-size: var(--text-xs); }
	.add::before, .add::after { content: ''; position: absolute; left: 50%; width: 1px; height: 1rem; background: var(--wire); }
	.add::before { bottom: 100%; }
	.add::after { top: 100%; }
	.add:hover, .add.on, .add.over { border-color: var(--accent-ink); color: var(--accent-ink); }
	.add.on, .add.over { box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent-ink) 22%, transparent); }
	.steps-list > li:last-child > .add:last-child::after { display: none; }
	:is(.ways, .inside) .steps-list > li:last-child > .add:last-child::after { display: block; }
	.stem { width: 1px; height: 1.75rem; background: var(--wire); }
	.drawing > .add::after { display: block; }
	.end { padding: 0.125rem var(--space-3); border: 1px solid var(--line); border-radius: var(--radius-pill); background: var(--panel); color: var(--muted); font-size: var(--text-xs); }
	/* Branches: a line across the top that each one hangs from, and one across the foot that they come back to. */
	.ways { display: flex; align-items: stretch; margin-top: 1rem; position: relative; }
	.ways::before { content: ''; position: absolute; left: 50%; bottom: 100%; height: 1rem; width: 1px; background: var(--wire); }
	.ways > li { position: relative; display: flex; flex-direction: column; align-items: center; padding: 1rem var(--space-3) 0; min-width: 12rem; }
	.ways > li::before, .ways > li::after { content: ''; position: absolute; left: 0; right: 0; height: 1px; background: var(--wire); }
	.ways > li::before { top: 0; }
	.ways > li::after { bottom: 0; }
	.ways > li:first-child::before, .ways > li:first-child::after { left: 50%; }
	.ways > li:last-child::before, .ways > li:last-child::after { right: 50%; }
	.way { position: relative; display: inline-flex; flex-direction: column; align-items: center; max-width: 17rem; padding: var(--space-1) var(--space-3); border: 1px solid var(--line-strong); border-radius: var(--radius-pill); background: var(--panel); font-size: var(--text-xs); font-weight: var(--weight-semibold); text-align: center; }
	.way:has(.way-line) { border-radius: var(--radius); }
	.way-line { color: var(--muted); font-weight: var(--weight-regular); overflow-wrap: anywhere; }
	.ways > li > .way::before { content: ''; position: absolute; left: 50%; bottom: 100%; height: 1rem; width: 1px; background: var(--wire); }
	.fill { flex: 1 1 auto; width: 1px; min-height: 0.25rem; background: var(--wire); }
	.took > .way { border-color: var(--ok); color: var(--ok); }
	/* What is repeated stands in a frame. */
	.frame { display: flex; flex-direction: column; align-items: center; padding: var(--space-3); border: 1px dashed var(--line-strong); border-radius: calc(var(--radius-card, 10px) + 4px); background: color-mix(in srgb, var(--quiet) 45%, transparent); }
	.inside { display: flex; flex-direction: column; align-items: center; padding-top: 1rem; position: relative; }
	.inside::before { content: ''; position: absolute; top: 0; left: 50%; height: 1rem; width: 1px; background: var(--wire); }
	.again { display: inline-flex; align-items: center; gap: var(--space-1); color: var(--muted); font-size: var(--text-xs); }
	/* On a phone the cards take the width and branches stand under each other, behind a rail. */
	@media (max-width: 63.99rem) {
		.drawing { width: 100%; min-width: 0; padding: var(--space-4) 0 var(--space-6); align-items: stretch; }
		.start, .steps-list, .steps-list > li, .inside, .frame { align-items: stretch; }
		.flag { align-self: flex-start; }
		.card-box { width: 100%; }
		.add, .stem, .again, .end { align-self: center; }
		.add { width: var(--target); height: var(--target); margin: 0.5rem 0; }
		.add::before, .add::after { height: 0.5rem; }
		.frame { padding: var(--space-2); }
		.inside > .way { align-self: flex-start; }
		.inside::before, .ways::before, .ways > li::before, .ways > li::after, .ways > li > .way::before, .fill { display: none; }
		.ways { flex-direction: column; gap: var(--space-3); margin-top: var(--space-3); }
		.ways > li { align-items: stretch; min-width: 0; margin-left: var(--space-2); padding: 0 0 0 var(--space-3); border-left: 2px solid var(--line-strong); }
		.ways > li.took { border-left-color: var(--ok); }
		.ways > li > .way { align-self: flex-start; }
		.way { max-width: 100%; align-items: flex-start; text-align: left; }
	}
	@media (forced-colors: active) { .card-box.on { outline: 3px solid; } }
</style>
