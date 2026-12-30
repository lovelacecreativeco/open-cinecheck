<script lang="ts">
	// The settings of the thing that is picked: its words, letters, place and size. `change` does it, so the page keeps the
	// layout and what can be undone.
	import Fold from '$lib/components/ui/Fold.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import { LABEL_FONTS, WEIGHT_NAMES, type FontKey } from '$lib/label-fonts';
	import { ITEMS_DEFAULTS, MAX_WORDS, MIN_QR_IN, MIN_TEXT_PT, ROT_STEP, SPACING, type El, type Fit, type ItemsEl, type TextEl } from '$lib/label-template';
	import { unknownIn, type LabelField } from '$lib/label-fields';
	import FieldPicker from './FieldPicker.svelte';
	/** What each box does: `live` while a number is typed, `num` when the box is left, `set` for a choice. */
	type Change = {
		set: (k: string, v: string | number | boolean | undefined) => void; type: (text: string) => void; done: () => void; rot: (v: string) => void;
		live: (k: string, raw: string) => void; num: (k: string, raw: string) => void; font: (font: FontKey) => void; turn: (by: number) => void;
	};
	let { cur, title, fields, says, fit, flag, flagWith, showKit, change }: {
		cur: El; title: string; fields: readonly LabelField[]; says: (key: string) => string; fit: Fit | undefined; flag: string; flagWith: string; showKit: (() => void) | null; change: Change
	} = $props();
	let textBox = $state<HTMLTextAreaElement>();
	const curText = $derived(cur?.type === 'text' ? (cur as TextEl) : undefined);
	const strange = $derived(curText ? unknownIn(curText.text, fields) : []);
	const curItems = $derived(cur?.type === 'items' ? (cur as ItemsEl) : undefined);
	const pt = (n: number) => String(Math.round(n * 10) / 10);
	function insert(field: string) {
		if (!curText) return;
		const cut = textBox?.selectionStart ?? curText.text.length;
		change.set('text', (curText.text.slice(0, cut) + `{{${field}}}` + curText.text.slice(textBox?.selectionEnd ?? cut)).slice(0, MAX_WORDS));
		textBox?.focus();
	}
</script>

<!-- The panel for what's picked opens each time something is picked. -->
<Fold {title} id="label-editor-selected" remember open force>
	{#if cur.type === 'image'}<p class="small muted">Your logo from Settings → General, fitted inside its box without stretching. A WebP logo can’t go in a PDF: save it as PNG or JPEG to print it.</p>{/if}
	{#if curText}
		<Field id="t-text" label="Words" hint="Fields are filled in for each item. A box whose fields are all blank isn’t printed.">
			<textarea id="t-text" rows="2" maxlength={MAX_WORDS} bind:this={textBox} value={curText.text} oninput={(ev) => change.type(ev.currentTarget.value.replace(/\n/g, ' '))} onchange={change.done} aria-describedby="t-text-hint"></textarea>
		</Field>
		{#if strange.length}<p class="flagline" aria-live="polite"><StatusBadge tone="warn">No field is called {strange.map((k) => `“${k}”`).join(' or ')}</StatusBadge> <span class="small">It prints as nothing. Pick one from the list below.</span></p>{/if}
		<FieldPicker {fields} {says} pick={insert} />
		{#if flag}<p class="flagline"><StatusBadge tone={fit?.state === 'over' ? 'danger' : 'warn'}>{flag}</StatusBadge>{#if flagWith}{' '}<span class="small">with {flagWith}.</span>{/if} <span class="small">Set to {pt(curText.size)} pt. Make the box bigger, the size smaller, pick a narrower font, or let it wrap.</span></p>{/if}
		<p class="inserts">
			<button type="button" class="btn quiet small" onclick={() => change.turn(ROT_STEP)}>Turn left {ROT_STEP}°</button>
			<button type="button" class="btn quiet small" onclick={() => change.turn(-ROT_STEP)}>Turn right {ROT_STEP}°</button>
			{#if curText.rot}<button type="button" class="btn quiet small" onclick={() => change.turn(-curText.rot)}>Straighten</button>{/if}
		</p>
		<div class="pair">
			<Field id="t-font" label="Font">
				<select id="t-font" value={curText.font} onchange={(ev) => change.font(ev.currentTarget.value as FontKey)}>
					{#each Object.entries(LABEL_FONTS) as [k, f] (k)}<option value={k}>{f.name}</option>{/each}
				</select>
			</Field>
			<Field id="t-weight" label="Weight">
				<select id="t-weight" value={curText.weight} onchange={(ev) => change.set('weight', Number(ev.currentTarget.value))}>
					{#each LABEL_FONTS[curText.font].weights as w (w)}<option value={w}>{WEIGHT_NAMES[w]}</option>{/each}
				</select>
			</Field>
		</div>
		<p class="muted small about">{LABEL_FONTS[curText.font].about}</p>
		<div class="pair">
			<Field id="t-size" label="Size (points)">
				<input id="t-size" type="number" min={MIN_TEXT_PT} max="96" step="0.5" value={curText.size} oninput={(ev) => change.live('size', ev.currentTarget.value)} onchange={(ev) => change.num('size', ev.currentTarget.value)} />
			</Field>
			<Field id="t-align" label="Line up">
				<select id="t-align" value={curText.align} onchange={(ev) => change.set('align', ev.currentTarget.value)}>
					<option value="left">Left</option><option value="center">Middle</option><option value="right">Right</option>
				</select>
			</Field>
			<Field id="t-rot" label="Turned (degrees)" hint="In steps of {ROT_STEP}. 90 reads upward.">
				<input id="t-rot" type="number" min="0" max="345" step={ROT_STEP} value={curText.rot} onchange={(ev) => change.rot(ev.currentTarget.value)} aria-describedby="t-rot-hint" />
			</Field>
			<Field id="t-fit" label="When it’s too long">
				<select id="t-fit" value={curText.fit} onchange={(ev) => change.set('fit', ev.currentTarget.value)}>
					<option value="shrink">Shrink on one line</option><option value="wrap">Wrap, then shrink</option>
				</select>
			</Field>
		</div>
	{/if}
	{#if curItems}
		<p class="muted small about">One line for each item in the kit: “• code – name”, the code being its own label code. Printed only on a kit’s label; an item’s label leaves this space empty.{#if showKit} <button type="button" class="btn quiet small" onclick={showKit}>Show a kit</button>{/if}</p>
		{#if flag}<p class="flagline"><StatusBadge tone={fit?.state === 'over' ? 'danger' : 'warn'}>{flag}</StatusBadge>{#if flagWith}{' '}<span class="small">with {flagWith}.</span>{/if} <span class="small">{fit?.more ? 'Make the box taller, the size smaller or the lines closer together.' : `Set to ${pt(curItems.size)} pt.`}</span></p>{/if}
		<div class="pair">
			<Field id="k-font" label="Font">
				<select id="k-font" value={curItems.font} onchange={(ev) => change.font(ev.currentTarget.value as FontKey)}>
					{#each Object.entries(LABEL_FONTS) as [k, f] (k)}<option value={k}>{f.name}</option>{/each}
				</select>
			</Field>
			<Field id="k-size" label="Size (points)" hint="{MIN_TEXT_PT} to 24. The largest; it shrinks to fit.">
				<input id="k-size" type="number" min={MIN_TEXT_PT} max="24" step="0.1" value={curItems.size} oninput={(ev) => change.live('size', ev.currentTarget.value)} onchange={(ev) => change.num('size', ev.currentTarget.value)} aria-describedby="k-size-hint" />
			</Field>
			<Field id="k-weight" label="Name weight">
				<select id="k-weight" value={curItems.weight} onchange={(ev) => change.set('weight', Number(ev.currentTarget.value))}>
					{#each LABEL_FONTS[curItems.font].weights as w (w)}<option value={w}>{WEIGHT_NAMES[w]}</option>{/each}
				</select>
			</Field>
			<Field id="k-code" label="Code weight" hint="Heavier than the name makes the code stand out.">
				<select id="k-code" value={curItems.codeWeight} onchange={(ev) => change.set('codeWeight', Number(ev.currentTarget.value))} aria-describedby="k-code-hint">
					{#each LABEL_FONTS[curItems.font].weights as w (w)}<option value={w}>{WEIGHT_NAMES[w]}</option>{/each}
				</select>
			</Field>
			<Field id="k-indent" label="Wrapped lines in (in)" hint="0 to 0.5. How far a name's second line starts in from the bullet.">
				<input id="k-indent" type="number" min="0" max="0.5" step="0.01" value={curItems.indent} oninput={(ev) => change.live('indent', ev.currentTarget.value)} onchange={(ev) => change.num('indent', ev.currentTarget.value)} aria-describedby="k-indent-hint" />
			</Field>
			<Field id="k-spacing" label="Line spacing" hint="1 to 2. 1 is lines touching; {ITEMS_DEFAULTS.spacing} is the usual kit label.">
				<input id="k-spacing" type="number" min={SPACING[0]} max={SPACING[1]} step="0.01" value={curItems.spacing} oninput={(ev) => change.live('spacing', ev.currentTarget.value)} onchange={(ev) => change.num('spacing', ev.currentTarget.value)} aria-describedby="k-spacing-hint" />
			</Field>
			<Field id="k-fit" label="When the kit is too big" class="wide">
				<select id="k-fit" value={curItems.fit} onchange={(ev) => change.set('fit', ev.currentTarget.value)}>
					<option value="shrink">Shrink, then end with “+N more”</option><option value="line">One line each (long names end “…”), then “+N more”</option><option value="cut">Keep the size, end with “+N more”</option>
				</select>
			</Field>
		</div>
	{/if}
	<div class="pair">
		<Field id="p-x" label="From the left (in)"><input id="p-x" type="number" step="0.001" min="0" value={cur.x} oninput={(ev) => change.live('x', ev.currentTarget.value)} onchange={(ev) => change.num('x', ev.currentTarget.value)} /></Field>
		<Field id="p-y" label="From the top (in)"><input id="p-y" type="number" step="0.001" min="0" value={cur.y} oninput={(ev) => change.live('y', ev.currentTarget.value)} onchange={(ev) => change.num('y', ev.currentTarget.value)} /></Field>
		{#if cur.type === 'qr'}
			<Field id="p-s" label="Size (in)"><input id="p-s" type="number" step="0.001" min={MIN_QR_IN} value={cur.size} oninput={(ev) => change.live('size', ev.currentTarget.value)} onchange={(ev) => change.num('size', ev.currentTarget.value)} /></Field>
		{:else}
			<Field id="p-w" label="Width (in)"><input id="p-w" type="number" step="0.001" min="0" value={cur.w} oninput={(ev) => change.live('w', ev.currentTarget.value)} onchange={(ev) => change.num('w', ev.currentTarget.value)} /></Field>
			<Field id="p-h" label="Height (in)"><input id="p-h" type="number" step="0.001" min="0" value={cur.h} oninput={(ev) => change.live('h', ev.currentTarget.value)} onchange={(ev) => change.num('h', ev.currentTarget.value)} /></Field>
		{/if}
		{#if cur.type === 'box' && !cur.fill}
			<Field id="p-stroke" label="Line (points)"><input id="p-stroke" type="number" step="0.25" min="0.25" max="6" value={cur.stroke} oninput={(ev) => change.live('stroke', ev.currentTarget.value)} onchange={(ev) => change.num('stroke', ev.currentTarget.value)} /></Field>
		{/if}
	</div>
	{#if cur.type === 'text'}<label class="choice" for="t-white"><input type="checkbox" id="t-white" checked={!!cur.white} onchange={(ev) => change.set('white', ev.currentTarget.checked || undefined)} /><span>White letters, for a filled box</span></label>{/if}
	{#if cur.type === 'box'}<label class="choice" for="p-fill"><input type="checkbox" id="p-fill" checked={!!cur.fill} onchange={(ev) => change.set('fill', ev.currentTarget.checked || undefined)} /><span>Filled with black</span></label>{/if}
	{#if cur.type === 'stripes'}
		<p class="muted small about">The same code as the QR code, for older hand scanners. A phone may not read it.</p>
		<label class="choice" for="p-tall"><input type="checkbox" id="p-tall" checked={cur.rot === 90} onchange={(ev) => change.set('rot', ev.currentTarget.checked ? 90 : 0)} /><span>One above the other, for a tall, narrow label</span></label>
		{#if flag}<p class="flagline"><StatusBadge tone="danger">{flag}</StatusBadge>{#if flagWith}{' '}<span class="small">with {flagWith}.</span>{/if}</p>{/if}
	{/if}
	{#if cur.type !== 'qr' && cur.type !== 'stripes' && cur.type !== 'items'}
		<Field id="p-when" label="Print it" hint="A part for something the gear doesn’t have leaves no mark.">
			<select id="p-when" value={cur.when ?? ''} onchange={(ev) => change.set('when', ev.currentTarget.value || undefined)} aria-describedby="p-when-hint">
				<option value="">Always</option>
				<option value="contents">Only on a kit with pieces in it</option>
				{#each fields.filter((f) => f.key !== 'program' && f.key !== 'printed') as f (f.key)}<option value={f.key}>Only when there is: {f.label}</option>{/each}
				{#if cur.when && cur.when !== 'contents' && !fields.some((f) => f.key === cur.when)}<option value={cur.when}>Only when there is a field that is gone</option>{/if}
			</select>
		</Field>
	{/if}
	{#if cur.type === 'qr' && cur.size < 0.3}<p class="flagline"><StatusBadge tone="warn">Small QR code</StatusBadge> <span class="small">Under 0.3″ it may not scan from a thermal label.</span></p>{/if}
</Fold>

<style>
	.inserts {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
	}
	.pair {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(8.5rem, 1fr));
		align-items: end;
		gap: var(--space-3);
		margin-top: var(--space-3);
	}
	.pair :global(.field) {
		margin-bottom: 0;
	}
	.pair :global(.field.wide) {
		grid-column: 1 / -1;
	}
	.inserts, .flagline, .about {
		margin: var(--space-2) 0 0;
	}
	textarea {
		width: 100%;
	}
</style>
