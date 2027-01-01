<!-- @component
A box of a step that takes words and values. A value from what started the workflow, or from an earlier step, stands
in it as a tile with its name; “Put in” lists them. Without JavaScript it is a plain box where a value is written
`{{s1.name}}`, with the same thing in words under it.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `id` | `string` | required | The box's id. |
| `name` | `string` | required | Its name in the form. |
| `label` | `string` | required | What it is, over the box. |
| `value` | `string` | required | What is in it. |
| `offers` | `Offers[]` | required | What can be put in. |
| `ways` | `{ key, label }[]` | required | How a value can be written. |
| `long` | `boolean` | `false` | More than one line. |
| `hint` | `string` | none | Said under it. |
| `required` | `boolean` | `false` | Marks it as needed. |
| `bare` | `boolean` | `false` | The label is for screen readers only. |

It takes no snippets.

```svelte
<FillBox id="to" name="b.to" label="To" value="{{s1.email}}" {offers} {ways} />
```
-->
<script lang="ts">
	import { onMount, tick } from 'svelte';
	import Icon from '$lib/components/Icon.svelte';
	import { reads, type Offers } from './offers.ts';
	import { holesIn } from './values.ts';
	let { id, name, label, value, offers, ways, long = false, hint = '', required = false, bare = false }: {
		id: string; name: string; label: string; value: string; offers: Offers[]; ways: Array<{ key: string; label: string }>; long?: boolean;
		hint?: string; required?: boolean; bare?: boolean
	} = $props();
	let rich = $state(false), raw = $state(''), box: HTMLElement | undefined = $state(), area: HTMLTextAreaElement | undefined = $state();
	let open = $state(false), look = $state(''), tile: HTMLElement | null = $state(null), way = $state(''), words = $state('');
	let kept: Range | null = null, sent = '';
	const parts = $derived(reads(raw, offers));
	const shown = $derived(
		offers.map((g) => ({ ...g, offers: g.offers.filter((o) => look.toLowerCase().split(/\s+/).every((w) => `${g.title} ${o.label}`.toLowerCase().includes(w))) })).filter((g) => g.offers.length)
	);
	// svelte-ignore state_referenced_locally
	raw = sent = value;

	const pill = (hole: string): HTMLElement => {
		const p = reads(hole, offers)[0], el = document.createElement('span'), how = holesIn(hole)[0], w = ways.find((x) => x.key === how?.way);
		el.className = `tile${p.lost ? ' lost' : ''}`; el.contentEditable = 'false'; el.dataset.raw = hole; el.textContent = p.text;
		el.title = `${p.lost ? 'Nothing gives this any more. ' : ''}${w ? `${w.label}${how?.words ? `: ${how.words}` : ''}` : 'Press to choose how it is written'}`;
		return el;
	};
	const nodes = (text: string): Node[] => {
		const out: Node[] = []; let rest = text;
		const plain = (t: string) => t.split('\n').forEach((l, i) => { if (i) out.push(document.createElement('br')); if (l) out.push(document.createTextNode(l)); });
		for (const h of holesIn(text)) { const i = rest.indexOf(h.raw); plain(rest.slice(0, i)); out.push(pill(h.raw)); rest = rest.slice(i + h.raw.length); }
		plain(rest);
		return out;
	};
	// eslint-disable-next-line svelte/no-dom-manipulating -- the box is the browser's own to edit: Svelte draws nothing inside it
	function draw() { if (box) { box.replaceChildren(...nodes(raw)); if (raw.endsWith('\n')) box.append(document.createElement('br')); } }
	function read(): string {
		let out = '';
		const walk = (n: Node) => {
			if (n instanceof HTMLElement
				&& n.dataset.raw) out += n.dataset.raw; else if (n.nodeName === 'BR') out += '\n'; else if (n.nodeType === 3) out += (n.textContent ?? '').replace(/\u00a0/g, ' '); else {
				if (n.nodeName === 'DIV' && out && !out.endsWith('\n')) out += '\n';
				n.childNodes.forEach(walk);
			}
		};
		box?.childNodes.forEach(walk);
		// The browser keeps an empty line at the end so the caret has somewhere to stand.
		if (box?.lastChild?.nodeName === 'BR') out = out.slice(0, -1);
		return long ? out : out.replace(/\n/g, ' ');
	}
	async function changed(now = false) { raw = read(); await tick(); if (now && raw !== sent) { sent = raw; area?.dispatchEvent(new Event('change', { bubbles: true })); } }
	// Saved when the box is left, and after a short pause in typing.
	let pause: ReturnType<typeof setTimeout> | undefined;
	const typed = () => { void changed(); clearTimeout(pause); pause = setTimeout(() => void changed(true), 700); };
	function keep() { const s = getSelection(); if (s?.rangeCount && box?.contains(s.anchorNode)) kept = s.getRangeAt(0).cloneRange(); }
	function insert(list: Node[]) {
		if (!box) return;
		let r = kept;
		// eslint-disable-next-line svelte/no-dom-manipulating -- the box is the browser's own to edit: Svelte draws nothing inside it
		if (!r || !box.contains(r.startContainer)) { r = document.createRange(); r.selectNodeContents(box); r.collapse(false); if (box.lastChild?.nodeName === 'BR' && raw === '') box.replaceChildren(); }
		r.deleteContents();
		const f = document.createDocumentFragment(); f.append(...list); const last = f.lastChild; r.insertNode(f);
		if (last) { r.setStartAfter(last); r.collapse(true); box.focus(); const s = getSelection(); s?.removeAllRanges(); s?.addRange(r); }
		keep();
	}
	const put = (path: string) => { insert([pill(`{{${path}}}`)]); open = false; look = ''; void changed(true); };
	function pick(e: MouseEvent) {
		const el = (e.target as HTMLElement).closest<HTMLElement>('.tile');
		if (!el) { tile = null; return; }
		tile = el; open = false; const h = holesIn(el.dataset.raw!)[0]; way = h?.way ?? ''; words = h?.words ?? '';
	}
	function rewrite() {
		if (!tile) return;
		const path = holesIn(tile.dataset.raw!)[0]?.path; if (!path) return;
		const next = pill(`{{${path}${way ? `|${way}${way === 'or' ? `:${words.replace(/[{}]/g, '')}` : ''}` : ''}}}`);
		tile.replaceWith(next); tile = next; void changed(true);
	}
	onMount(() => { rich = true; void tick().then(draw); return () => clearTimeout(pause); });
	// After an undo, or a change somebody else made: what is kept now.
	$effect(() => { const v = value; if (rich && v !== sent && document.activeElement !== box) { raw = sent = v; draw(); } });
</script>

<div class="fill-box">
	<label id="{id}-l" for={rich ? undefined : id} class:sr-only={bare}>{label}{#if required}{' '}<span class="need" title="Needed">*</span>{/if}</label>
	{#if hint}<p class="hint" id="{id}-h">{hint}</p>{/if}
	{#if rich}
		<div {id} class="rich" class:long contenteditable="true" role="textbox" tabindex="0" aria-multiline={long} aria-labelledby="{id}-l" aria-describedby={hint ? `${id}-h` : undefined} aria-required={required || undefined} spellcheck="true" bind:this={box}
			oninput={typed} onblur={() => { keep(); void changed(true); }} onkeyup={keep} onmouseup={keep} onclick={pick}
			onkeydown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (long) { document.execCommand('insertLineBreak'); } else (area?.form)?.requestSubmit(); } if (e.key === 'Escape') { open = false; tile = null; } }}
			onpaste={(e) => { e.preventDefault(); const t = (e.clipboardData?.getData('text/plain') ?? '').replace(/\r\n/g, '\n'); keep(); insert(nodes(long ? t : t.replace(/\n+/g, ' '))); typed(); }}
			ondrop={(e) => e.preventDefault()}></div>
		<textarea {name} hidden bind:this={area} value={raw}></textarea>
		<div class="tools">
			{#if offers.some((g) => g.offers.length)}<button type="button" class="put" aria-expanded={open} onclick={() => { open = !open; tile = null; }}><Icon name="plus" />Put in{' '}<span class="sr-only">a value: {label}</span></button>{/if}
			{#if tile}
				<span class="tile-how"><label for="{id}-w" class="sr-only">How it is written</label><select id="{id}-w" bind:value={way} onchange={(e) => { e.stopPropagation(); rewrite(); }}><option value="">as it is</option>{#each ways as w (w.key)}<option value={w.key}>{w.label}</option>{/each}</select>
				{#if way === 'or'}<input type="text" aria-label="The words when it is empty" bind:value={words} onchange={(e) => { e.stopPropagation(); rewrite(); }} />{/if}
				<button type="button" class="put" onclick={() => { tile?.remove(); tile = null; void changed(true); }}>Take it out</button></span>
			{/if}
		</div>
		{#if open}
			<div class="offers">
				<input type="search" placeholder="Find a value" aria-label="Find a value" bind:value={look} onchange={(e) => e.stopPropagation()} onkeydown={(e) => { if (e.key === 'Escape') { open = false; box?.focus(); } if (e.key === 'Enter') { e.preventDefault(); const o = shown[0]?.offers[0]; if (o) put(o.path); } }} />
				<div class="offer-list">
					{#each shown as g (g.key)}
						<p class="offer-head">{g.title}</p>
						<ul>{#each g.offers as o (o.path)}<li><button type="button" onclick={() => put(o.path)}><span>{o.label}{#if o.list}{' '}<span class="muted">(a list)</span>{/if}</span>{#if o.example}<span class="example">{o.example}</span>{/if}</button></li>{/each}</ul>
					{:else}<p class="muted none">Nothing by that name.</p>{/each}
				</div>
			</div>
		{/if}
	{:else}
		{#if long}<textarea {id} {name} rows="4" aria-describedby={hint ? `${id}-h` : undefined} value={raw}></textarea>
		{:else}<input type="text" {id} {name} aria-describedby={hint ? `${id}-h` : undefined} value={raw} />{/if}
		{#if raw.includes('{{')}<p class="hint reads">Reads: {#each parts as p, i (i)}{#if p.value}<span class="tile" class:lost={p.lost}>{p.text}</span>{:else}{p.text}{/if}{/each}</p>{/if}
	{/if}
</div>

<style>
	.fill-box { margin-bottom: var(--field-gap); min-width: 0; }
	.need { color: var(--err); }
	label { display: block; margin-bottom: var(--space-1); font-weight: var(--weight-semibold); }
	.hint { margin-bottom: var(--space-1); }
	.rich { min-height: var(--control-h); padding: var(--space-2) var(--space-3); border: 1px solid var(--line-strong); border-radius: var(--radius-input); background: var(--field); color: var(--text); line-height: 1.55; overflow-wrap: anywhere; white-space: pre-wrap; cursor: text; }
	.rich.long { min-height: 6rem; }
	.rich :global(.tile), .tile { display: inline; padding: 0.125rem var(--space-2); border-radius: var(--radius-xs); background: var(--info-bg); color: var(--info); font-size: 0.92em; font-weight: var(--weight-medium); box-decoration-break: clone; -webkit-box-decoration-break: clone; }
	.rich :global(.tile) { cursor: pointer; }
	.rich :global(.tile.lost), .tile.lost { background: var(--err-bg); color: var(--err); }
	.tools { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-3); }
	.put { display: inline-flex; align-items: center; gap: var(--space-1); min-height: max(1.75rem, 24px); padding: 0; border: 0; background: none; color: var(--accent-ink); font: inherit; font-size: var(--text-sm); cursor: pointer; }
	.put:hover { text-decoration: underline; }
	.tile-how { display: inline-flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
	.tile-how select, .tile-how input { width: auto; max-width: 12rem; min-height: 1.75rem; padding-block: 0; font-size: var(--text-sm); }
	.offers { margin-top: var(--space-1); border: 1px solid var(--line-strong); border-radius: var(--radius-menu); background: var(--panel); overflow: hidden; }
	.offers input { border: 0; border-bottom: 1px solid var(--line); border-radius: 0; max-width: none; }
	.offer-list { max-height: 18rem; overflow: auto; padding-bottom: var(--space-1); }
	.offer-head { position: sticky; top: 0; margin: 0; padding: var(--space-2) var(--space-3) var(--space-1); background: var(--panel); color: var(--muted); font-size: var(--text-xs); font-weight: var(--weight-semibold); }
	.offers ul { list-style: none; margin: 0; padding: 0; }
	.offers button { display: flex; justify-content: space-between; gap: var(--space-3); width: 100%; min-height: 1.75rem; padding: var(--space-1) var(--space-3); border: 0; background: none; color: var(--text); font: inherit; font-size: var(--text-sm); text-align: left; cursor: pointer; }
	.offers button:hover, .offers button:focus-visible { background: var(--quiet); }
	.example { flex: 0 1 45%; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); text-align: right; }
	.none { margin: 0; padding: var(--space-3); }
	@media (pointer: coarse), (max-width: 40rem) { .offers button, .put { min-height: var(--target); } }
</style>
