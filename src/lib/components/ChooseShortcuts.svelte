<!-- @component
Choosing Home's shortcuts: the ones on it, numbered in order, and every other page this person may open, with a box to find one. A row is dragged up
or down by its handle, with a mouse or a finger. The same handle takes the arrow keys, and pressing it and then another row's
moves it there. Without JavaScript there are small Up and Down buttons instead.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `chosen` | `Shortcut[]` | required | The ones on Home, in order. |
| `pages` | `Shortcut[]` | required | Every page that could be one. |
| `quiet` | `SubmitFunction` | required | How its small forms are sent without the page moving. |

It takes no snippets.

```svelte
<ChooseShortcuts chosen={data.home.shortcuts} pages={data.home.pages} {quiet} />
```
-->
<script lang="ts">
	import { followPointer } from '$lib/follow-pointer';
	import { tick } from 'svelte';
	import { flip } from 'svelte/animate';
	import { prefersReducedMotion } from 'svelte/motion';
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import type { Shortcut } from '$lib/server/widgets';
	import Icon, { iconNamed, type IconName } from './Icon.svelte';
	let { chosen, pages, quiet }: { chosen: Shortcut[]; pages: Shortcut[]; quiet: SubmitFunction } = $props();
	/** What is typed to find a page: its words, or its area's, in any order. */
	let typed = $state('');
	const fits = (p: Shortcut) => { const all = `${p.label} ${p.areaLabel}`.toLowerCase(); return typed.toLowerCase().split(/\s+/).every((w) => all.includes(w)); };
	const areas = $derived([...new Map(pages.map((p) => [p.area, p.areaLabel])).entries()].map(([key, label]) =>
		({ key, label, links: pages.filter((p) => p.area === key && !chosen.some((c) => c.href === p.href) && fits(p)) })).filter((a) => a.links.length));
	// While a row is moved the list shows where it would land. What was moved is sent once: on letting go, or a moment after
	// the last key.
	let order = $state<string[] | null>(null), held = $state<string | null>(null), picked = $state<string | null>(null), said = $state('');
	let list: HTMLElement | undefined = $state(), sender: HTMLFormElement | undefined = $state();
	let waits: { href: string; timer: ReturnType<typeof setTimeout> } | null = null, sending = 0, justDragged = false;
	const rows = $derived(order ? [...order.flatMap((h) => chosen.find((c) => c.href === h) ?? []), ...chosen.filter((c) => !order!.includes(c.href))] : chosen);
	const now = () => rows.map((r) => r.href);
	const place = (href: string) => `${chosen.find((c) => c.href === href)?.label} is number ${now().indexOf(href) + 1} of ${rows.length}.`;
	/** Puts a row at a place in the list on screen. */
	function put(href: string, at: number) {
		const all = now().filter((h) => h !== href);
		all.splice(Math.max(0, Math.min(at, all.length)), 0, href);
		order = all;
	}
	function send(href: string) {
		if (waits) clearTimeout(waits.timer);
		waits = null;
		const all = now();
		(sender!.elements.namedItem('href') as HTMLInputElement).value = href;
		(sender!.elements.namedItem('before') as HTMLInputElement).value = all[all.indexOf(href) + 1] ?? '';
		sending += 1;
		sender!.requestSubmit();
	}
	const kept: SubmitFunction = (sent) => {
		const then = quiet(sent);
		return async (got) => {
			await (await then)?.(got);
			sending -= 1;
			if (!sending && !held && !waits) order = null;
		};
	};
	function grab(e: PointerEvent, s: Shortcut) {
		if (e.button) return;
		if (waits) send(waits.href);
		const from = e.clientY, before = now().join();
		let dragged = false;
		const move = (m: PointerEvent) => {
			if (!dragged && Math.abs(m.clientY - from) < 4) return;
			dragged = true; held = s.href; picked = null;
			// Its place is how many of the others have their middle above the pointer.
			const others = [...list!.querySelectorAll<HTMLElement>('[data-href]')].filter((x) => x.dataset.href !== s.href);
			const at = others.filter((x) => { const r = x.getBoundingClientRect(); return m.clientY > r.top + r.height / 2; }).length;
			if (now().indexOf(s.href) !== at) put(s.href, at);
			const box = list!.closest('.panel-body'), edge = box?.getBoundingClientRect();
			if (box && edge) { if (m.clientY < edge.top + 40) box.scrollBy(0, -10); else if (m.clientY > edge.bottom - 40) box.scrollBy(0, 10); }
		};
		const end = (letGo: boolean) => {
			held = null;
			if (!dragged) return;
			// The click that follows a drag isn't a press on the handle.
			justDragged = true;
			setTimeout(() => (justDragged = false), 0);
			if (letGo && now().join() !== before) { said = place(s.href); send(s.href); } else if (!sending) order = null;
		};
		followPointer(e, move, end);
	}
	async function keys(e: KeyboardEvent, s: Shortcut) {
		if (e.key === 'Escape' && picked) { e.preventDefault(); e.stopPropagation(); picked = null; return; }
		const at = now().indexOf(s.href), to = { ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: rows.length - 1 }[e.key];
		if (to === undefined) return;
		e.preventDefault();
		if (to < 0 || to >= rows.length || to === at) return;
		const grip = e.currentTarget as HTMLElement;
		if (waits && waits.href !== s.href) send(waits.href);
		if (waits) clearTimeout(waits.timer);
		picked = null;
		put(s.href, to);
		waits = { href: s.href, timer: setTimeout(() => send(s.href), 500) };
		await tick();
		grip.focus();
		said = place(s.href);
	}
	/** A press without dragging: the first picks a row up, the next says where it goes. */
	function press(s: Shortcut) {
		if (justDragged) return;
		if (!picked) { picked = s.href; said = `${s.label} is picked up. Press the handle of the place it should have.`; return; }
		const moving = picked;
		picked = null;
		if (moving === s.href) { said = ''; return; }
		put(moving, now().indexOf(s.href));
		said = place(moving);
		send(moving);
	}
</script>

{#snippet step(what: string, s: Shortcut, name: IconName, label: string, off = false)}
	<form method="POST" action="?/arrange" use:enhance={quiet}><input type="hidden" name="do" value="shortcut_{what}" /><input type="hidden" name="href" value={s.href} /><input type="hidden" name="back" value="shortcuts" /><button class="btn quiet small tool" disabled={off} aria-label={label} title={label}><Icon {name} /></button></form>
{/snippet}

<div class="two">
	<section aria-labelledby="on-home-h">
		<h3 id="on-home-h">On Home ({chosen.length})</h3>
		{#if chosen.length}
			<p class="muted how" id="how-to-move">Drag a row up or down. The first is first on Home.</p>
			<ol bind:this={list}>
				{#each rows as s, i (s.href)}
					<li data-href={s.href} class:held={held === s.href} class:picked={picked === s.href} animate:flip={{ duration: prefersReducedMotion.current ? 0 : 140 }}>
						<button type="button" class="grip" aria-label="Move {s.label}, number {i + 1} of {rows.length}" aria-describedby="how-to-move" aria-pressed={picked === s.href} title="Drag, or use the arrow keys" onpointerdown={(e) => grab(e, s)} onkeydown={(e) => keys(e, s)} onclick={() => press(s)}><Icon name="menu" /></button>
						<span class="number" aria-hidden="true">{i + 1}</span>
						<span class="picture area-{s.area}"><Icon name={iconNamed(s.icon)} /></span><span class="name">{s.label}<span class="muted">{s.areaLabel}</span></span>
						<noscript class="plain">{@render step('earlier', s, 'up', `Move ${s.label} up`, !i)}{@render step('later', s, 'down', `Move ${s.label} down`, i === rows.length - 1)}</noscript>
						{@render step('remove', s, 'close', `Remove ${s.label}`)}
					</li>
				{/each}
			</ol>
		{:else}<p class="muted">None. Add some from the list.</p>{/if}
		<form method="POST" action="?/arrange" use:enhance={quiet}><input type="hidden" name="do" value="shortcut_reset" /><input type="hidden" name="back" value="shortcuts" /><button class="btn quiet small">Back to the usual ones</button></form>
	</section>
	<section aria-labelledby="add-short-h">
		<h3 id="add-short-h">Add</h3>
		<div class="look"><label class="visually-hidden" for="short-q">Find a page to add</label><input id="short-q" type="search" maxlength="60" placeholder="Find a page" bind:value={typed} /></div>
		{#if typed.trim() && !areas.length}<p class="muted">No page has those words.</p>{/if}
		{#each areas as a (a.key)}
			<h4>{a.label}</h4>
			<ul>{#each a.links as s (s.href)}<li><span class="picture area-{s.area}"><Icon name={iconNamed(s.icon)} /></span><span class="name">{s.label}</span>{@render step('add', s, 'plus', `Add ${s.label}`)}</li>{/each}</ul>
		{/each}
	</section>
</div>
<p class="visually-hidden" aria-live="polite">{said}</p>
<form method="POST" action="?/arrange" hidden bind:this={sender} use:enhance={kept}><input name="do" value="shortcut_place" /><input name="href" /><input name="before" /><input name="back" value="shortcuts" /></form>

<style>
	.two { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr)); gap: var(--space-6); }
	h3 { margin: 0 0 var(--space-2); font-size: var(--text-page); }
	h4 { margin: var(--space-3) 0 var(--space-1); color: var(--muted); font-size: var(--text-sm); font-weight: var(--weight-semibold); }
	ol, ul { list-style: none; margin: 0 0 var(--space-3); padding: 0; }
	li { display: flex; align-items: center; gap: var(--space-2); min-height: 2.25rem; padding-block: var(--space-1); border-bottom: 1px solid var(--line); }
	.picture { flex: none; display: grid; place-items: center; width: 1.75rem; height: 1.75rem; border-radius: var(--radius); background: var(--af); color: var(--a); }
	ol li { position: relative; background: var(--panel); }
	.held { z-index: 1; border-radius: var(--radius); background: var(--selected); box-shadow: var(--shadow-2); }
	.picked { background: var(--selected); }
	.grip { flex: none; display: grid; place-items: center; width: 1.75rem; height: 1.75rem; padding: 0; border: 0; border-radius: var(--radius); background: none; color: var(--muted); cursor: grab; touch-action: none; }
	.grip:hover { background: var(--hover); color: var(--text); }
	.held .grip { cursor: grabbing; }
	.number { flex: none; min-width: 1.25rem; color: var(--muted); font-size: var(--text-sm); font-variant-numeric: tabular-nums; text-align: right; }
	.how { margin: 0 0 var(--space-2); font-size: var(--text-sm); }
	.look { margin: 0 0 var(--space-2); }
	@media (scripting: none) { .look { display: none; } }
	.plain { display: flex; gap: var(--space-1); }
	@media (scripting: none) { .grip { display: none; } }
	@media (scripting: enabled) { .plain { display: none; } }
	.name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
	.name .muted { display: block; font-size: var(--text-sm); }
	form { margin: 0; }
	.tool { width: 1.75rem; min-width: 0; padding-inline: 0; justify-content: center; }
	@media (pointer: coarse) { .tool, .grip { width: var(--target); min-height: var(--target); } }
</style>
