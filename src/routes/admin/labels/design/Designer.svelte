<script lang="ts">
	// The designer: the label in the middle, drawn as it prints, and what can be done with it beside it. What is drawn is
	// kept in `Canvas`, how it does with real gear in `Trial`; the panels each do one job.
	import '$lib/styles/label-fonts.css';
	import { onMount, tick } from 'svelte';
	import { beforeNavigate } from '$app/navigation';
	import ConfirmDialog from '$lib/components/ui/ConfirmDialog.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import { DEFAULT_FONT, nearestWeight, type FontKey } from '$lib/label-fonts';
	import { fieldValue } from '$lib/label-fields';
	import { kindWords } from '$lib/label-kinds';
	import { measureWith, type Widths } from '$lib/label-measure';
	import { cleanRot, elBox, ITEMS_DEFAULTS, MAX_WORDS, MIN_QR_IN, MIN_TEXT_PT, SPACING, templateWarnings, turn, type El, type ItemsEl, type Template, type TextEl } from '$lib/label-template';
	import { js } from '$lib/js-on.svelte';
	import type { PageProps } from './$types';
	import { Canvas, flat, mid, rotOf } from './canvas.svelte';
	import { describe, Trial } from './trial.svelte';
	import Looks from './Looks.svelte';
	import Paper from './Paper.svelte';
	import Parts from './Parts.svelte';
	import Save from './Save.svelte';
	import Settings from './Settings.svelte';
	import Several from './Several.svelte';
	let { data, form }: Pick<PageProps, 'data' | 'form'> = $props();
	const FORM = 'label-design', stock = $derived(data.stock);
	// What was refused or tried comes back as it was sent, so nothing arranged is lost.
	const sent = () => (form && 'template' in form && form.template ? (form.template as Template) : null);
	// svelte-ignore state_referenced_locally
	const canvas = new Canvas(() => data.stock, sent() ?? (data.template as Template), !!sent());
	const was = $derived(form && 'name' in form ? { name: form.name as string, kind: form.kind!, isDefault: !!form.isDefault } : data.open);
	// Widths are the print's own, sent by the server, so the picture wraps and shrinks exactly as the label prints.
	const measure = $derived(measureWith(data.widths as Widths));
	// svelte-ignore state_referenced_locally
	let forKind = $state(was.kind);
	const trial = new Trial(() => ({ els: canvas.els, samples: data.samples, measure, fields: data.fields, laid: !!canvas.from && !canvas.from.hand, kind: forKind }), 0);
	const now = $derived(data.samples[trial.sample]), cur = $derived(canvas.cur);
	const says = (key: string) => fieldValue(key, now).trim();
	const over = $derived(trial.count('over')), shrunk = $derived(trial.count('shrunk'));
	const warnings = $derived(templateWarnings({ elements: canvas.els }, stock));
	/** Free height under everything on the label: the item list needs 0.3″. */
	const listRoom = $derived(stock.h - Math.max(0, ...canvas.els.map((e) => elBox(e).y + elBox(e).h)) - 0.04), listed = $derived(canvas.els.some((e) => e.type === 'items'));
	const query = $derived(new URLSearchParams([['format', stock.id], ...(data.open.id ? [['design', String(data.open.id)]] : []), ...(data.chosen?.keep ?? [])]).toString());
	const onStock = (id: string, design = '') => `/admin/labels/design?${new URLSearchParams([['format', id], ...(design ? [['design', design]] : []), ...(data.chosen?.keep ?? [])])}`;
	const tryAt = $derived(`/admin/labels/design/print?${query}`);

	// Rulers along the top and left, in inches.
	const RULER_PX = 20;
	const edge = $derived(RULER_PX / canvas.zoom);
	let stage = $state<HTMLDivElement>(), svg = $state<SVGSVGElement>();
	// svelte-ignore state_referenced_locally
	canvas.zoom = Math.round(Math.max(60, Math.min(260, 640 / data.stock.w, 420 / data.stock.h)));
	// Start with the whole label in view, on a phone too.
	onMount(() => {
		if (!stage) return;
		const { paddingLeft, paddingRight } = getComputedStyle(stage), room = stage.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight) - RULER_PX - 2;
		canvas.zoom = Math.floor(Math.max(40, Math.min(canvas.zoom, room / stock.w)));
	});

	// Leaving with changes not saved asks once. A form posts back here, so it never asks for that.
	let leaving = false;
	beforeNavigate((nav) => {
		if (!canvas.dirty || nav.type === 'form' || nav.willUnload) return;
		if (!confirm('The design has changes that aren’t saved. Leave without saving?')) nav.cancel();
	});
	const unload = (e: BeforeUnloadEvent) => { if (canvas.dirty && !leaving) e.preventDefault(); };

	/** The words of one text, changed where they stand. */
	let writing = $state<number | null>(null);
	async function write(i: number) {
		if (canvas.els[i]?.type !== 'text') return;
		canvas.pick(i);
		writing = i;
		await tick();
		document.getElementById('in-place')?.focus();
	}
	const written = () => { if (writing === null) return; writing = null; canvas.commit(); };
	/** A press anywhere on the label that isn't on a thing starts a rectangle around things. */
	function outside(e: PointerEvent) {
		const r = svg!.getBoundingClientRect();
		canvas.downOutside(e, (e.clientX - r.left) / canvas.zoom - edge, (e.clientY - r.top) / canvas.zoom - edge);
	}
	function key(e: KeyboardEvent, i: number) {
		if (e.key !== 'Enter') return void canvas.key(e, i);
		// Enter goes on to its settings: the first box in the picked thing's panel.
		e.preventDefault();
		canvas.pick(i);
		void tick().then(() => document.querySelector<HTMLElement>('#label-editor-selected :is(input, select, textarea)')?.focus());
	}

	const r3 = (n: number) => Math.round(n * 1000) / 1000, pad = 0.04;
	const NEW: Record<string, () => El> = {
		text: () => ({ type: 'text', x: pad, y: pad, w: r3(Math.min(1.2, stock.w - 2 * pad)), h: r3(Math.min(0.22, stock.h - 2 * pad)), text: 'New text', size: 10, font: DEFAULT_FONT, weight: 700, align: 'center', rot: 0, fit: 'shrink' }),
		line: () => ({ type: 'box', x: pad, y: r3(stock.h / 2), w: r3(stock.w - 2 * pad), h: 0.015, stroke: 0.75, fill: true }),
		box: () => ({ type: 'box', x: pad, y: pad, w: r3(stock.w - 2 * pad), h: r3(stock.h - 2 * pad), stroke: 0.75 }),
		qr: () => ({ type: 'qr', x: 0, y: 0, size: r3(Math.max(MIN_QR_IN, Math.min(stock.w, stock.h) * 0.5)) }),
		stripes: () => ({ type: 'stripes', x: 0, y: r3(stock.h * 0.6), w: stock.w, h: r3(Math.max(0.15, stock.h * 0.35)), rot: 0, bar: 0 }),
		image: () => ({ type: 'image', x: pad, y: pad, w: r3(Math.min(stock.w, stock.h) * 0.4), h: r3(Math.min(stock.w, stock.h) * 0.4) }),
		// Under everything else, as wide as the label allows, down to the bottom.
		items: () => {
			const top = r3(Math.min(stock.h - 0.3, Math.max(pad, ...canvas.els.map((e) => elBox(e).y + elBox(e).h + pad))));
			return { type: 'items', x: pad, y: top, w: r3(stock.w - 2 * pad), h: r3(Math.max(0.2, stock.h - top - pad)), font: DEFAULT_FONT, ...ITEMS_DEFAULTS };
		}
	};
	function add(what: string) {
		canvas.add(NEW[what]());
		if (what === 'items' && !now.contents) trial.showKit();
	}

	const put = (k: string, v: unknown) => { (cur as unknown as Record<string, unknown>)[k] = v; };
	/** What the picked thing's settings do to it. */
	const change = {
		set(k: string, v: string | number | boolean | undefined) {
			put(k, v);
			// Turned stripes stand the other way: the same room, its sides changed over.
			if (k === 'rot' && cur?.type === 'stripes') { const { w, h } = cur; put('w', Math.min(h, stock.w)); put('h', Math.min(w, stock.h)); canvas.tidy(); } else canvas.commit();
		},
		/** The words as they are typed: one step to undo once the box is left (`done`). */
		type(text: string) { put('text', text); canvas.dirty = true; },
		done: () => canvas.commit(),
		rot(v: string) { put('rot', cleanRot(v)); canvas.tidy(); },
		/** A number box changes the picture as it's typed, within loose bounds so a half-typed number never draws nonsense. */
		live(k: string, raw: string) {
			const n = Number(raw);
			if (!cur || raw.trim() === '' || !Number.isFinite(n) || n < 0 || n > 100 || (k === 'size' && cur.type !== 'qr' && n < MIN_TEXT_PT) || (k === 'spacing' && n < SPACING[0])) return;
			put(k, n);
			canvas.dirty = true;
		},
		/** A number is settled when its box is left or Enter is pressed: then it is made to fit the label. */
		num(k: string, raw: string) { if (cur && Number.isFinite(Number(raw))) { put(k, Number(raw)); canvas.tidy(); } },
		font(font: FontKey) {
			const t = cur as TextEl | ItemsEl;
			t.font = font;
			t.weight = nearestWeight(font, t.weight);
			if (t.type === 'items') t.codeWeight = nearestWeight(font, t.codeWeight);
			canvas.commit();
		},
		turn: (by: number) => canvas.turnBy(canvas.sel, by)
	};
	const lost = $derived(form && 'lost' in form ? form.lost : null);
</script>

<svelte:window onkeydown={(e) => canvas.hotkeys(e)} onbeforeunload={unload} />

<PageHeader title={data.open.id ? data.open.name : 'New label design'} crumbs={[{ href: '/admin/labels', label: 'Labels' }]} subtitle="{stock.name}, each label {stock.size}.">
	{#snippet status()}{#if canvas.dirty}<StatusBadge tone="warn">Not saved yet</StatusBadge>{:else if !data.open.id}<StatusBadge>Not saved</StatusBadge>{:else if data.open.isDefault}<StatusBadge tone="ok">Prints by itself for {kindWords(data.open.kind)}</StatusBadge>{/if}{/snippet}
	{#snippet actions()}
		{#if data.canSave}<button class="btn" form={FORM}>Save</button>{/if}
		<button class="btn quiet" form={FORM} formaction={tryAt} formtarget="_blank" formnovalidate name="try" value={trial.sample}>Print one to try</button>
		{#if data.chosen?.n}<button class="btn quiet" form={FORM} formaction="?{query}&/once" formtarget="_blank" formnovalidate>Use for this print only ({data.chosen.n} {data.chosen.n === 1 ? 'label' : 'labels'})</button>{/if}
	{/snippet}
</PageHeader>

<form method="POST" id={FORM} action="?{query}&/save" onsubmit={(e) => (leaving = !e.submitter?.hasAttribute('formtarget'))}>
	<input type="hidden" name="template" value={JSON.stringify(canvas.template)} />
</form>

{#if data.done && !form}<Notice tone="ok" focus><p>{data.done}</p></Notice>{/if}
{#if form && 'error' in form && form.error}<Notice tone="error" focus role="alert"><p>{form.error}</p></Notice>{/if}
{#if lost}
	<Notice tone={lost.bad ? 'error' : 'warn'} focus role="alert" title="{lost.n} of {lost.of} labels {lost.n === 1 ? 'doesn’t' : 'don’t'} fit. Nothing is printed yet.">
		<ul>{#each lost.lines as l (l.code)}<li><span class="code">{l.code}</span> loses {l.words}.</li>{/each}{#if lost.n > lost.lines.length}<li>And {lost.n - lost.lines.length} more.</li>{/if}</ul>
		<p class="acts">
			{#if lost.helps}<button class="btn" form={FORM} formaction={tryAt} formtarget="_blank" formnovalidate name="fit" value="1">Print with smaller letters</button>{/if}
			<button class="btn quiet" form={FORM} formaction={tryAt} formtarget="_blank" formnovalidate>Print as it is</button>
		</p>
	</Notice>
{/if}
{#if data.open.damaged}<Notice tone="warn"><p>The saved design can’t be read, so the built-in layout prints in its place. This is a fresh start for it.</p></Notice>{/if}
{#if !data.canSave}<Notice tone="info"><p>Try anything here and print it once. Saving a design for everybody is for someone who can change settings.</p></Notice>{/if}

<nav class="tabs" aria-label="Label formats">
	{#each data.formats as fm (fm.id)}<a class="btn quiet small" href={onStock(fm.id)} aria-current={fm.id === stock.id ? 'page' : undefined}>{fm.label}</a>{/each}
	{#each data.more as m (m.href)}<a class="more-stocks" href={m.href}>{m.label}</a>{/each}
</nav>
{#if data.designs.length}
	<nav class="tabs" aria-label="Designs">
		{#each data.designs as d (d.id)}<a class="btn quiet small" href={onStock(stock.id, String(d.id))} aria-current={d.id === data.open.id ? 'page' : undefined}>{d.name}{#if d.isDefault}<span class="muted">{' • prints for '}{kindWords(d.kind)}</span>{/if}</a>{/each}
		{#if data.canSave}<a class="btn quiet small" href={onStock(stock.id, 'look:classic')} aria-current={data.open.id ? undefined : 'page'}>New design</a>{/if}
	</nav>
{/if}

<div class="card bar" class:off={!js.on}>
	<div class="group">
		<button class="btn quiet" type="button" onclick={() => add('text')}>Add text</button>
		<button class="btn quiet" type="button" onclick={() => add('line')}>Add a line</button>
		<button class="btn quiet" type="button" onclick={() => add('box')}>Add a box</button>
		<button class="btn quiet" type="button" onclick={() => add('qr')}>Add a QR code</button>
		{#if stock.w >= 0.5 && stock.h >= 0.15}<button class="btn quiet" type="button" onclick={() => add('stripes')}>Add stripes</button>{/if}
		<button class="btn quiet" type="button" onclick={() => add('items')} disabled={listed || listRoom < 0.3} title={listed ? 'This design already lists the kit’s items.' : listRoom < 0.3 ? 'There’s no room under what’s on the label: make room at the bottom first.' : undefined}>Add the kit’s items</button>
		{#if data.hasLogo}<button class="btn quiet" type="button" onclick={() => add('image')}>Add the logo</button>{/if}
	</div>
	<div class="group">
		<button class="btn quiet" type="button" disabled={!canvas.canUndo} onclick={() => canvas.step(-1)}>Undo</button>
		<button class="btn quiet" type="button" disabled={!canvas.canRedo} onclick={() => canvas.step(1)}>Redo</button>
		<button class="btn quiet" type="button" disabled={!canvas.picked.length} onclick={() => canvas.duplicate()}>Duplicate</button>
		<button class="btn quiet" type="button" aria-pressed={canvas.several} title="Or hold Shift, or draw a rectangle around them" onclick={() => (canvas.several = !canvas.several)}>Pick several</button>
		<label for="snap">Snap to</label>
		<select id="snap" bind:value={canvas.snap}>
			<option value={1 / 16}>1/16″ grid</option>
			<option value={1 / 32}>1/32″ grid</option>
			<option value={1 / 64}>1/64″ grid</option>
			<option value={0}>No grid</option>
		</select>
		<button class="btn quiet" type="button" onclick={() => (canvas.zoom = Math.max(40, Math.round(canvas.zoom / 1.25)))} aria-label="Zoom out">−</button>
		<button class="btn quiet" type="button" onclick={() => (canvas.zoom = Math.min(600, Math.round(canvas.zoom * 1.25)))} aria-label="Zoom in">+</button>
	</div>
</div>

<div class="work">
	<div class="stage" bind:this={stage}>
		<div class="tried" class:off={!js.on}>
			<label for="sample">Show</label>
			<select id="sample" bind:value={() => trial.sample, (v) => (trial.asked = v)}>{#each trial.pool as i (i)}<option value={i}>{data.samples[i].label}</option>{/each}</select>
			<button class="btn quiet" type="button" aria-pressed={trial.names} onclick={() => (trial.names = !trial.names)}>{trial.names ? 'Show real words' : 'Show the fields’ names'}</button>
		</div>
		<div class="sheet">
			<svg bind:this={svg} class="canvas" viewBox="{-edge} {-edge} {stock.w + edge} {stock.h + edge}" width={Math.round(stock.w * canvas.zoom) + RULER_PX} height={Math.round(stock.h * canvas.zoom) + RULER_PX} onpointerdown={outside} onpointermove={(e) => canvas.move(e)} onpointerup={() => canvas.up()} onpointercancel={() => canvas.up()} role="group" aria-label="The label, {stock.size}">
				<Paper {data} qr={now.qr} zoom={canvas.zoom} snap={canvas.snap} {edge} span={cur ? elBox(cur) : null} ops={trial.ops} />
				{#each canvas.els as e, i (i)}
					{@const b = flat(e)}{@const c = mid(e)}{@const flag = trial.flag(i)}{@const hollow = e.type === 'box' && !e.fill}
					<!-- A frame is taken by its line, so what stands inside it can still be reached. -->
					{#if hollow}<rect class="rim" x={b.x} y={b.y} width={b.w} height={b.h} stroke-width={12 / canvas.zoom} aria-hidden="true" onpointerdown={(ev) => { ev.stopPropagation(); canvas.down(ev, i, 'move'); }} />{/if}
					<rect transform={rotOf(e) ? `rotate(${-rotOf(e)} ${c.x} ${c.y})` : undefined} class="hit" class:hollow class:on={canvas.picked.includes(i)} class:flag={!!flag} x={b.x} y={b.y} width={b.w} height={b.h} stroke-width={1.5 / canvas.zoom}
						stroke-dasharray={flag ? `${4 / canvas.zoom} ${3 / canvas.zoom}` : undefined} role="button" tabindex="0" aria-pressed={canvas.picked.includes(i)}
						aria-label="{describe(e, data.fields)}{flag ? `. ${flag}` : ''}. Arrow keys move it, Shift and arrow keys resize it{e.type === 'text' ? ', the bracket keys turn it' : ''}, Delete removes it."
						onpointerdown={(ev) => { ev.stopPropagation(); canvas.down(ev, i, 'move'); }} ondblclick={() => write(i)} onkeydown={(ev) => key(ev, i)} onfocus={() => { if (!canvas.picked.includes(i)) canvas.pick(i); }} />
				{/each}
				{#if cur}
					{@const f = flat(cur)}{@const c = mid(cur)}{@const [hx, hy] = turn(f.x + f.w, f.y + f.h, c.x, c.y, rotOf(cur))}
					<rect class="handle" x={hx - 5 / canvas.zoom} y={hy - 5 / canvas.zoom} width={10 / canvas.zoom} height={10 / canvas.zoom} stroke-width={1 / canvas.zoom} aria-hidden="true" onpointerdown={(ev) => { ev.stopPropagation(); canvas.down(ev, canvas.sel, 'size'); }} />
				{/if}
				{#if canvas.marquee}<rect class="marquee" x={canvas.marquee.x} y={canvas.marquee.y} width={canvas.marquee.w} height={canvas.marquee.h} stroke-width={1 / canvas.zoom} />{/if}
				{#if canvas.guides.x !== null}<line class="guide" x1={canvas.guides.x} x2={canvas.guides.x} y1="0" y2={stock.h} stroke-width={1 / canvas.zoom} />{/if}
				{#if canvas.guides.y !== null}<line class="guide" y1={canvas.guides.y} y2={canvas.guides.y} x1="0" x2={stock.w} stroke-width={1 / canvas.zoom} />{/if}
			</svg>
			{#if writing !== null && canvas.els[writing]?.type === 'text'}
				{@const t = canvas.els[writing] as TextEl}{@const b = elBox(t)}
				<input id="in-place" class="in-place" aria-label="Words" maxlength={MAX_WORDS} value={t.text} style:left="{(b.x + edge) * canvas.zoom}px" style:top="{(b.y + edge) * canvas.zoom}px" style:width="{Math.max(160, b.w * canvas.zoom)}px"
					oninput={(ev) => { t.text = ev.currentTarget.value; canvas.dirty = true; }} onblur={written} onkeydown={(ev) => { if (ev.key === 'Enter' || ev.key === 'Escape') { ev.preventDefault(); written(); } }} />
			{/if}
		</div>
		<p class="muted small under">Showing: {now.label}. {#if over}<StatusBadge tone="danger">{over} {over === 1 ? 'thing doesn’t' : 'things don’t'} fit</StatusBadge>{/if} {#if shrunk}<StatusBadge tone="warn">{shrunk} {shrunk === 1 ? 'thing shrinks' : 'things shrink'} to fit</StatusBadge>{/if} {#if !over && !shrunk}Everything fits at its size{#if !trial.elsewhere.length}, with every label tried too{/if}.{/if}</p>
		{#if trial.elsewhere.length || warnings.length}
			<ul class="elsewhere">
				{#each warnings as w (w)}<li><StatusBadge tone="warn">Look at this</StatusBadge> <span class="small">{w}</span></li>{/each}
				{#each trial.elsewhere as e (e.i)}<li><StatusBadge tone={trial.fit(e.i)?.state === 'over' ? 'danger' : 'warn'}>{describe(canvas.els[e.i], data.fields)}: {trial.flag(e.i)}</StatusBadge> <span class="small">with {data.samples[e.s].label}</span> {#if js.on}<button type="button" class="btn quiet small" onclick={() => (trial.asked = e.s)}>Show that one</button>{/if}</li>{/each}
			</ul>
		{/if}
	</div>

	<div class="panels">
		<!-- The picked thing's settings come first, so the label and its settings are on screen together. -->
		{#if cur}
			{#key canvas.sel}<Settings {cur} title={describe(cur, data.fields)} fields={data.fields} {says} fit={trial.fit(canvas.sel)} flag={trial.flag(canvas.sel)} flagWith={trial.flagWith(canvas.sel)} showKit={now.contents ? null : () => trial.showKit()} {change} />{/key}
		{/if}
		{#if canvas.picked.length}<Several {canvas} />{/if}
		<Looks {data} {canvas} {measure} sample={trial.sample} form={FORM} />
		{#if data.canSave}<Save {data} form={FORM} {query} {was} bind:kind={forKind} wrong={form && 'field' in form ? String(form.field) : undefined} />{/if}
		<Parts {canvas} {trial} fields={data.fields} />
	</div>
</div>
{#if data.canSave && data.open.id && canvas.dirty}
	<p class="back"><ConfirmDialog onconfirm={() => canvas.use(data.template as Template)} trigger="Go back to what is saved" title="Go back to what is saved?" confirm="Go back" small quiet><p>What you changed since is taken off the screen. Undo brings it back.</p></ConfirmDialog></p>
{/if}
<p class="card hint"><a href="/admin/labels/design/test.pdf?{new URLSearchParams([['format', stock.id], ...(data.open.id ? [['design', String(data.open.id)]] : [])])}" target="_blank" rel="noopener">A test page with every label outlined</a>, to hold against your real sheet or roll{canvas.dirty ? '. It prints what is saved' : ''}.</p>

<style>
	.more-stocks { align-self: center; }
	.bar, .group, .tried, .acts { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
	.tabs { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-bottom: var(--space-3); }
	.tabs a[aria-current='page'] { border-color: var(--accent); font-weight: var(--weight-semibold); }
	.bar { justify-content: space-between; gap: var(--space-2) var(--space-5); padding: var(--space-2) var(--space-3); }
	.bar select, .tried select { width: auto; max-width: 100%; min-width: 0; }
	.group, .tried { min-width: 0; max-width: 100%; }
	.bar label, .tried label { margin: 0; }
	.btn[aria-pressed='true'] { border-color: var(--accent); font-weight: var(--weight-semibold); }
	.tried { margin-bottom: var(--space-4); }
	/* Without scripts nothing can be moved: the looks and their switches do the work. */
	@media (scripting: none) { .off { display: none; } .canvas { max-width: 100%; height: auto; } }
	.work { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--stack-gap); align-items: start; }
	@media (min-width: 75rem) {
		.work { grid-template-columns: minmax(0, 1fr) minmax(20rem, 26rem); }
		.stage { position: sticky; top: var(--space-4); }
	}
	/* In two columns the label stays in view while its settings scroll beside it. */
	/* On a phone each row of tools slides sideways, so the label stays near the top. */
	@media (max-width: 40rem) {
		.bar { flex-wrap: nowrap; flex-direction: column; }
		/* The faded edge says there is more; the room at the end lets the last button slide clear of it. */
		.group { flex-wrap: nowrap; overflow-x: auto; overscroll-behavior-x: contain; padding: 0 var(--space-8) var(--space-1) 0; mask-image: linear-gradient(to right, black calc(100% - var(--space-8)), transparent); }
		.group > * { flex: none; }
	}
	.stage { overflow: auto; max-height: calc(100vh - var(--space-8)); padding: var(--space-5); background: var(--ink-2); border: 1px solid var(--line); border-radius: var(--radius-card); }
	.sheet { position: relative; width: fit-content; margin: 0 auto; }
	.canvas { display: block; touch-action: none; user-select: none; }
	.in-place { position: absolute; min-height: var(--control-h); }
	.under { margin: var(--space-3) 0 0; text-align: center; }
	.hit { fill: transparent; stroke: transparent; cursor: move; }
	.hit.hollow { pointer-events: none; }
	.rim { fill: none; stroke: transparent; cursor: move; pointer-events: stroke; }
	.rim:hover + .hit, .hit:hover { stroke: var(--paper-hover); }
	.hit.flag { stroke: var(--paper-flag); }
	.hit.on, .hit:focus-visible { stroke: var(--paper-pick); outline: none; }
	.handle { fill: var(--photo-bg); stroke: var(--paper-pick); cursor: nwse-resize; }
	.marquee { fill: none; stroke: var(--paper-pick); pointer-events: none; }
	.guide { stroke: var(--paper-guide); pointer-events: none; }
	.panels { min-width: 0; display: grid; gap: var(--stack-gap); }
	.panels :global(.field) { margin-bottom: 0; }
	.elsewhere { list-style: none; margin: var(--space-2) 0 0; padding: 0; display: grid; gap: var(--space-2); justify-items: center; text-align: center; }
	.back { margin: var(--space-4) 0 0; }
</style>
