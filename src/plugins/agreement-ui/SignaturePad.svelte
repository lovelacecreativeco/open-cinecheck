<script lang="ts">
	/**
	 * Draw-your-signature box. Writes a PNG data URL into a hidden `drawing` field. Drawing is a
	 * dragging movement, so there is always a one-press way instead (WCAG 2.5.7): "I can’t draw a signature" signs with
	 * the typed name. Without JavaScript only that way shows, as a tick box. A drawing is never thrown away: the pad is
	 * only hidden, a drawing is asked about first, and "Use my drawing instead" brings it back. No inline styles (CSP).
	 */
	import { tick, untrack } from 'svelte';
	import ConfirmDialog from '$lib/components/ui/ConfirmDialog.svelte';
	let { error, noDraw = false, initial = '', optional = false, label = 'Draw your signature' }: {
		error?: string | null; noDraw?: boolean; initial?: string | null; optional?: boolean; label?: string
	} = $props();
	let canvas: HTMLCanvasElement | undefined = $state();
	let png = $state('');
	let js = $state(false);
	// svelte-ignore state_referenced_locally
	let skip = $state(noDraw);
	let confirming = $state(false);
	let drawBtn: HTMLButtonElement | undefined = $state();
	let skipBtn: HTMLButtonElement | undefined = $state();
	let drawing = false;
	let last: { x: number; y: number } | null = null;

	const usable = (src: string | null | undefined): src is string => !!src && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(src) && src.length < 210_000;
	function paint(src: string) {
		const c = canvas;
		if (!c) return;
		const img = new Image();
		img.onload = () => {
			const r = c.getBoundingClientRect();
			if (!r.width || !r.height || src !== png) return;
			const ctx = c.getContext('2d')!;
			ctx.clearRect(0, 0, r.width, r.height);
			const s = Math.min(r.width / img.width, r.height / img.height);
			ctx.drawImage(img, 0, 0, img.width * s, img.height * s);
		};
		img.src = src;
	}
	$effect(() => {
		js = true;
		if (!canvas) return;
		const c = canvas;
		// A bitmap at the box's size (at most 2×), small enough to stay under the server's 150 KB limit.
		const ratio = Math.min(window.devicePixelRatio || 1, 2);
		const fit = () => {
			const r = c.getBoundingClientRect();
			if (!r.width || !r.height) return;
			const w = Math.round(r.width * ratio);
			const h = Math.round(r.height * ratio);
			if (c.width === w && c.height === h) return;
			c.width = w;
			c.height = h;
			const ctx = c.getContext('2d')!;
			ctx.scale(ratio, ratio);
			ctx.lineCap = 'round';
			ctx.lineJoin = 'round';
			ctx.lineWidth = 2.4;
			ctx.strokeStyle = '#111111';
			const saved = untrack(() => png);
			if (saved) paint(saved);
		};
		const first = untrack(() => initial);
		if (usable(first)) png = first;
		fit();
		const ro = new ResizeObserver(fit);
		ro.observe(c);
		return () => ro.disconnect();
	});
	let lastInitial = untrack(() => initial);
	$effect(() => {
		const src = initial;
		if (src === lastInitial) return;
		lastInitial = src;
		if (!usable(src) || src === untrack(() => png)) return;
		png = src;
		paint(src);
	});
	const pos = (e: PointerEvent) => {
		const r = canvas!.getBoundingClientRect();
		return { x: e.clientX - r.left, y: e.clientY - r.top };
	};
	function down(e: PointerEvent) {
		if (!canvas) return;
		e.preventDefault();
		canvas.setPointerCapture(e.pointerId);
		drawing = true;
		last = pos(e);
		const ctx = canvas.getContext('2d')!;
		ctx.beginPath();
		ctx.arc(last.x, last.y, 1.2, 0, Math.PI * 2);
		ctx.fillStyle = '#111111';
		ctx.fill();
	}
	function move(e: PointerEvent) {
		if (!drawing || !canvas || !last) return;
		const p = pos(e);
		const ctx = canvas.getContext('2d')!;
		ctx.beginPath();
		ctx.moveTo(last.x, last.y);
		ctx.lineTo(p.x, p.y);
		ctx.stroke();
		last = p;
	}
	function up() {
		if (!drawing || !canvas) return;
		drawing = false;
		last = null;
		png = canvas.toDataURL('image/png');
	}
	function clear() {
		if (!canvas) return;
		canvas.getContext('2d')!.clearRect(0, 0, canvas.width, canvas.height);
		png = '';
	}
	function askSkip() {
		if (png) confirming = true;
		else void useTyped();
	}
	async function useTyped() {
		skip = true;
		await tick();
		drawBtn?.focus();
	}
	async function drawAgain() {
		skip = false;
		await tick();
		skipBtn?.focus();
	}
</script>

<div class="field sigpad" class:has-error={!!error}>
	<p class="sig-label" id="drawing-label">{js && skip ? 'Signing with your typed name' : label}</p>
	{#if js}
		<div class="pad-area" hidden={skip}>
			<p class="hint" id="drawing-hint">Use your finger, a stylus or the mouse.</p>
			<div class="pad" role="group" aria-labelledby="drawing-label" aria-describedby={error ? 'drawing-hint drawing-error' : 'drawing-hint'}>
				<canvas bind:this={canvas} id="drawing" tabindex="-1" onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up}></canvas>
				<span class="line" aria-hidden="true"></span>
				<span class="x" aria-hidden="true">×</span>
			</div>
			<div class="tools">
				<button class="btn quiet small" type="button" onclick={clear}>Clear signature</button>
				<span class="muted small" role="status">{png ? 'Signature captured.' : ''}</span>
			</div>
			{#if !skip}<input type="hidden" name="drawing" value={png} />{/if}
		</div>
		{#if optional}
			<!-- nothing to choose instead: an empty pad signs off with the name alone -->
		{:else if skip}
			<input type="hidden" name="no_draw" value="yes" />
			<p class="typed-only">You’re signing with the name you typed.{png ? ' Your drawing is kept here if you change your mind.' : ''}</p>
			<p><button bind:this={drawBtn} class="btn quiet" type="button" onclick={drawAgain}>{png ? 'Use my drawing instead' : 'Draw my signature instead'}</button></p>
		{:else}
			<p class="cant-draw"><button bind:this={skipBtn} class="text-btn" type="button" onclick={askSkip}>I can’t draw a signature</button></p>
		{/if}
		<ConfirmDialog title="Sign with your typed name only?" bind:open={confirming} confirm="Use my typed name" cancel="Keep my drawing" danger={false} onconfirm={useTyped}>
			<p>Your drawing won’t go on the agreement. It stays here, so you can switch back before you sign.</p>
		</ConfirmDialog>
	{:else if optional}
		<p class="muted">Drawing needs JavaScript; signing off with your name alone is fine.</p>
	{:else}
		<label class="check" for="no_draw"><input type="checkbox" id="no_draw" name="no_draw" value="yes" defaultChecked={noDraw} /> I can’t draw a signature: sign with my typed name only</label>
	{/if}
	{#if error}<p class="field-error" id="drawing-error">{error}</p>{/if}
</div>

<style>
	.sig-label { font-weight: var(--weight-bold); margin: 0 0 var(--space-1); }
	.pad-area[hidden] { display: none; }
	/* Paper-white in both themes, like a printed form: the ink is always dark. */
	.pad { position: relative; border: 2px dashed var(--control); border-radius: var(--radius-card); background: var(--photo-bg); overflow: hidden; }
	.has-error .pad { border-color: var(--danger); }
	canvas { display: block; width: 100%; height: 10.625rem; touch-action: none; cursor: crosshair; }
	.line { position: absolute; left: 2.25rem; right: 1.25rem; bottom: 2.25rem; border-bottom: 1.5px solid var(--paper-line); pointer-events: none; }
	.x { position: absolute; left: 0.85rem; bottom: 1.85rem; color: var(--paper-muted); font-size: var(--text-lg); pointer-events: none; }
	.tools { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); margin: var(--space-3) 0; }
	.cant-draw { margin: var(--space-6) 0 var(--space-2); }
	.typed-only { margin: var(--space-2) 0; }
</style>
