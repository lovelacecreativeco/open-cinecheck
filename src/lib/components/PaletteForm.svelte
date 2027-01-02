<!-- @component
Settings → Colors. One main color makes the second and the third (either can be picked by hand), with a choice
of main buttons and a light tint for the grays. The preview shows light and dark: as saved without JavaScript,
and live with it, by the same sums as `/theme.css`.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `palette` | `Palette` | required | The colors as saved. |
| `isAdmin` | `boolean` | required | This person may change them. |
| `form` | `{ which; saved; reset; errors }` | required | The page's answer. |

It takes no snippets.

```svelte
<PaletteForm palette={data.palette} isAdmin={data.isAdmin} {form} />
```
-->
<script lang="ts">
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Notice from '$lib/components/ui/Notice.svelte';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	import { HARMONIES, isHarmony, isHex, makePalette, paletteNotes, paletteVars, type Harmony, type Palette } from '$lib/palette';

	let { palette, isAdmin, form }: { palette: Palette; isAdmin: boolean; form: { which?: string; saved?: boolean; reset?: boolean; errors?: Record<string, string> } | null } = $props();
	const e = $derived(form?.which === 'colors' ? (form.errors ?? {}) : {});

	let formEl = $state<HTMLFormElement>();
	let previews: HTMLElement[] = $state([]);
	// Before the script runs, the preview is drawn by /theme.css, so the saved notes are the right ones.
	let live = $state<string[] | null>(null);
	const notes = $derived(live ?? paletteNotes(palette));
	let secIn = $state<HTMLInputElement>();
	let terIn = $state<HTMLInputElement>();
	let ownSec = $state<HTMLInputElement>();
	let ownTer = $state<HTMLInputElement>();

	function current(): Palette {
		const f = new FormData(formEl);
		const h = String(f.get('harmony') ?? '');
		return makePalette({
			base: String(f.get('accent') ?? ''),
			harmony: (isHarmony(h) ? h : 'calm') as Harmony,
			secondary: f.get('own_secondary') === 'yes' && isHex(f.get('secondary')) ? String(f.get('secondary')) : null,
			tertiary: f.get('own_tertiary') === 'yes' && isHex(f.get('tertiary')) ? String(f.get('tertiary')) : null,
			buttons: f.get('buttons') === 'brand' ? 'brand' : 'dark',
			tint: f.get('tint') === 'yes'
		});
	}

	function redraw(ev?: Event) {
		if (!formEl) return;
		// Picking a second or third color by hand ticks its box; a generated one follows the main color.
		if (ev?.target === secIn && ownSec) ownSec.checked = true;
		if (ev?.target === terIn && ownTer) ownTer.checked = true;
		const p = current();
		if (secIn && !ownSec?.checked) secIn.value = p.generatedSecondary;
		if (terIn && !ownTer?.checked) terIn.value = p.generatedTertiary;
		const vars = { ...SURFACES, ...paletteVars(p) };
		previews.forEach((el, i) => {
			const scheme = i === 0 ? 'light' : 'dark';
			// Each box gets its own theme's value of every color, and see-through fills laid over its menu's color, so
			// what the box shows (and what a contrast checker reads) never depends on the page's theme.
			const sidebar = side(vars['--sidebar'], scheme);
			// Set through the style object (CSSOM), which the content security policy allows; never a style attribute.
			for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, side(v, scheme).replaceAll('transparent', sidebar));
		});
		live = paletteNotes(p);
	}

	// The surfaces a palette may tint (tokens.css), so a box drops a tint that was taken away.
	const SURFACES: Record<string, string> = {
		'--canvas': 'light-dark(#eef0f3, #0b0a09)', '--sidebar': 'light-dark(#ffffff, #131210)', '--panel': 'light-dark(#ffffff, #1f1c18)',
		'--line': 'light-dark(#dcdfe5, #45403a)'
	};
	/** One theme's side of `light-dark(a, b)`; any other value as it is. */
	function side(v: string, scheme: 'light' | 'dark'): string {
		if (!v.startsWith('light-dark(') || !v.endsWith(')')) return v;
		const inner = v.slice('light-dark('.length, -1);
		let depth = 0;
		for (let i = 0; i < inner.length; i++) {
			if (inner[i] === '(') depth++;
			else if (inner[i] === ')') depth--;
			else if (inner[i] === ',' && depth === 0) return (scheme === 'light' ? inner.slice(0, i) : inner.slice(i + 1)).trim();
		}
		return v;
	}

	// Drawn once the script runs, so both boxes carry their own theme's colors from the start.
	$effect(() => {
		if (formEl && previews.length === 2) redraw();
	});
</script>

{#if form?.which === 'colors' && form.saved}<Notice tone="ok" focus>{form.reset ? 'Saved, with the generated second and third colors.' : 'Saved. The new colors are on every page now.'}</Notice>{/if}
{#if form?.which === 'colors'}<ErrorSummary errors={e} labels={{ accent: 'Main color', harmony: 'Matching colors', secondary: 'Second color', tertiary: 'Third color' }} />{/if}

<form method="POST" action="?/colors" use:enhance={busy} bind:this={formEl} oninput={redraw} onchange={redraw} data-keep class="palette">
	<div class="choose">
		<div class="swatches">
			<div class="field">
				<label for="accent">Main color</label>
				<input type="color" id="accent" name="accent" value={palette.base} disabled={!isAdmin} aria-invalid={e.accent ? 'true' : undefined} />
				{#if e.accent}<p class="field-error">{e.accent}</p>{/if}
			</div>
			<div class="field">
				<label for="secondary">Second</label>
				<input type="color" id="secondary" name="secondary" bind:this={secIn} value={palette.second} disabled={!isAdmin} />
				<label class="own"><input type="checkbox" name="own_secondary" value="yes" bind:this={ownSec} checked={!!palette.secondary} disabled={!isAdmin} /> My own</label>
			</div>
			<div class="field">
				<label for="tertiary">Third</label>
				<input type="color" id="tertiary" name="tertiary" bind:this={terIn} value={palette.third} disabled={!isAdmin} />
				<label class="own"><input type="checkbox" name="own_tertiary" value="yes" bind:this={ownTer} checked={!!palette.tertiary} disabled={!isAdmin} /> My own</label>
			</div>
		</div>
		<p class="hint">The second is a quieter shade for selected rows; the third is for tags and highlights.</p>

		<fieldset class="field">
			<legend>Third color</legend>
			<p class="hint">Calm is a neighbor of the main color, Lively is near its opposite, Contrast is its opposite.</p>
			<div class="inline-opts">
				{#each Object.entries(HARMONIES) as [k, h] (k)}
					<label><input type="radio" name="harmony" value={k} checked={palette.harmony === k} disabled={!isAdmin} /> {h.label}</label>
				{/each}
			</div>
		</fieldset>

		<fieldset class="field">
			<legend>Main buttons</legend>
			<div class="inline-opts">
				<label><input type="radio" name="buttons" value="dark" checked={palette.buttons === 'dark'} disabled={!isAdmin} /> Near-black</label>
				<label><input type="radio" name="buttons" value="brand" checked={palette.buttons === 'brand'} disabled={!isAdmin} /> My main color</label>
			</div>
		</fieldset>

		<label class="own"><input type="checkbox" name="tint" value="yes" checked={palette.tint} disabled={!isAdmin} /> Tint the grays toward my main color</label>
	</div>

	<div class="see" aria-labelledby="preview-h">
		<h2 id="preview-h">Preview</h2>
		<div class="pv-pair">
			{#each ['light', 'dark'] as scheme, i (scheme)}
				<div class="pv pv-{scheme}" bind:this={previews[i]} role="img" aria-label="How the colors look in the {scheme} theme">
					<p class="pv-name">{scheme === 'light' ? 'Light' : 'Dark'}</p>
					<div class="pv-card">
						<p class="pv-nav"><span class="pv-item">Home</span><span class="pv-item pv-current">Checkouts</span></p>
						<p class="pv-text">Ada Park has <span class="pv-link">3 items</span> due back Friday.</p>
						<p class="pv-tags"><span class="pv-tag">Higher ed</span><span class="pv-chip">Selected</span></p>
						<p class="pv-buttons"><span class="pv-btn">Book it</span><span class="pv-btn pv-quiet">Cancel</span></p>
					</div>
				</div>
			{/each}
		</div>
		<div aria-live="polite">
			{#if notes.length}<ul class="pv-notes">{#each notes as n (n)}<li>{n}</li>{/each}</ul>{/if}
		</div>
	</div>

	{#if isAdmin}
		<p class="actions">
			<button class="btn">Save colors</button>
			{#if palette.secondary || palette.tertiary}<button class="btn quiet" name="reset" value="yes">Back to the generated colors</button>{/if}
		</p>
	{/if}
</form>

<style>
	.palette { display: grid; gap: var(--space-5) var(--space-7); grid-template-columns: minmax(0, 1fr); }
	@media (min-width: 64rem) { .palette { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } .actions { grid-column: 1 / -1; } }
	.palette input[type='color'] { width: 5rem; height: 2.75rem; padding: var(--space-1); }
	.swatches { display: flex; flex-wrap: wrap; gap: var(--space-4) var(--space-6); }
	.swatches .field { margin: 0; }
	.swatches + .hint { margin-top: var(--space-2); }
	.own { display: flex; align-items: center; min-height: var(--target); gap: var(--space-2); margin-top: var(--space-1); font-weight: var(--w-body); }
	.inline-opts { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-5); }
	.inline-opts label { display: flex; align-items: center; gap: var(--space-2); min-height: var(--target); margin: 0; font-weight: var(--w-body); }
	.see h2 { margin-top: 0; font-size: var(--text-h3); }
	.pv-pair { display: grid; gap: var(--space-3); grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); }
	/* Each preview draws in its own theme, whatever the page's. */
	.pv { color-scheme: light; background: var(--canvas); color: var(--text); border: 1px solid var(--line); border-radius: var(--radius-card); padding: var(--space-3); }
	/* Each box carries its own theme's neutrals (tokens.css), so it reads the same in a light or dark page. */
	.pv-light { --canvas: #eef0f3; --panel: #ffffff; --sidebar: #ffffff; --quiet: #f1f3f6; --line: #dcdfe5; --line-strong: #868d99; --text: #15181d; --muted: #5b6270; }
	.pv-dark { color-scheme: dark; --canvas: #0b0a09; --panel: #1f1c18; --sidebar: #131210; --quiet: #28251f; --line: #45403a; --line-strong: #8a8172; --text: #f5f1ea; --muted: #9e9687; }
	.pv p { margin: 0; max-width: none; }
	.pv-name { font-size: var(--text-xs); font-weight: var(--w-emph); color: var(--muted); margin-bottom: var(--space-2) !important; }
	.pv-card { display: grid; gap: var(--space-3); background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius); padding: var(--space-3); }
	.pv-nav { display: flex; gap: var(--space-1); background: var(--sidebar); border-radius: var(--radius-sm); padding: var(--space-1); }
	.pv-item { padding: var(--space-1) var(--space-2); border-radius: var(--radius-xs); font-size: var(--text-sm); font-weight: var(--w-ui); }
	.pv-current { background: var(--selected); color: var(--selected-text); font-weight: var(--w-emph); }
	.pv-text { font-size: var(--text-sm); }
	.pv-link { color: var(--accent-ink); text-decoration: underline; text-underline-offset: 0.18em; }
	.pv-tags { display: flex; flex-wrap: wrap; gap: var(--space-2); }
	.pv-tag { font-size: var(--text-xs); padding: 1px var(--space-2); border-radius: var(--radius-pill); border: 1px solid var(--tertiary-ink); background: var(--tertiary-bg); color: var(--tertiary-ink); font-weight: var(--w-ui); }
	.pv-chip { font-size: var(--text-xs); padding: 1px var(--space-2); border-radius: var(--radius-pill); border: 1px solid var(--secondary-ink); background: var(--selected); color: var(--text); font-weight: var(--w-emph); }
	.pv-buttons { display: flex; gap: var(--space-2); }
	.pv-btn { display: inline-flex; align-items: center; min-height: 2rem; padding: 0 var(--space-3); border-radius: var(--radius-btn); background: var(--btn); color: var(--btn-text); font-size: var(--text-sm); font-weight: var(--w-emph); }
	.pv-quiet { background: transparent; color: var(--text); border: 1px solid var(--line-strong); }
	.pv-notes { margin: var(--space-3) 0 0; padding-left: var(--space-5); color: var(--muted); font-size: var(--text-sm); }
	.actions { display: flex; flex-wrap: wrap; gap: var(--space-2); margin: 0; }
</style>
