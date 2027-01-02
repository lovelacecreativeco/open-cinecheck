<!-- @component
"Find" over any page: Ctrl K (or ⌘ K) opens it, arrow keys and Enter go to what was found. A setting opens its page
at that setting, with the cursor in it. What was found stands below the words as they are typed. Without JavaScript the link that opens it leads to the page of the same name.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `open` | `boolean` | `false` | Shows it. Bind it. |
| `words` | `string` | `''` | The kinds of things it finds, for the box's hint. |

It takes no snippets.

```svelte
<FindBox bind:open words="a page, a person, gear" />
```
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { afterNavigate, goto } from '$app/navigation';
	import Icon from '$lib/components/Icon.svelte';
	import FoundList from '$lib/components/FoundList.svelte';
	import type { FoundGroup } from '$lib/server/find';
	let { open = $bindable(false), words = '' }: { open?: boolean; words?: string } = $props();
	let box: HTMLDialogElement | undefined = $state();
	let typed = $state(''), groups = $state<FoundGroup[]>([]), exact = $state<string | null>(null), said = $state('');
	let timer: ReturnType<typeof setTimeout> | undefined, turn = 0;
	$effect(() => {
		if (!box) return;
		if (open && !box.open) { box.showModal(); box.querySelector('input')?.select(); } else if (!open && box.open) box.close();
	});
	// Only the move that was chosen here, or the browser's Back: one that ends just after it was opened again leaves it open.
	let chosen = false;
	afterNavigate(({ to, type }) => { if (open && (chosen || type === 'popstate')) void arrive(to?.url.hash ?? ''); });
	/** Closes, and puts the cursor at what was found: closing gives it back to where it was before. */
	async function arrive(hash: string) {
		open = chosen = false;
		await tick();
		const at = hash && document.getElementById(decodeURIComponent(hash.slice(1)));
		if (!at) return;
		const box = at.matches('input, select, textarea, button, a[href]') ? at : at.tagName === 'FIELDSET' ? at.querySelector<HTMLElement>('input, select, textarea') : null;
		if (!box && at.tabIndex < 0) at.tabIndex = -1;
		(box ?? at).focus({ preventScroll: true });
		at.scrollIntoView({ block: at.getBoundingClientRect().height > innerHeight / 2 ? 'start' : 'center' });
	}
	// A place on the page that is open already is no new page, so nothing else says it was gone to.
	const here = (href: string) => { const u = new URL(href, location.href); return u.hash && u.pathname === location.pathname && u.search === location.search ? u.hash : ''; };
	function pick(e: MouseEvent) {
		const a = (e.target as Element).closest('a');
		if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
		chosen = true;
		if (here(a.href)) setTimeout(() => void arrive(here(a.href)));
	}
	function look() {
		clearTimeout(timer);
		const q = typed.trim(), mine = ++turn;
		if (!q) { groups = []; exact = null; said = ''; return; }
		timer = setTimeout(async () => {
			try {
				const r = await fetch(`/admin/find/rows?q=${encodeURIComponent(q)}`);
				if (!r.ok) throw new Error();
				const a = (await r.json()) as { groups: FoundGroup[]; exact: string | null };
				if (mine !== turn) return;
				groups = a.groups; exact = a.exact;
				said = groups.length ? '' : `Nothing with “${q}”.`;
			} catch { if (mine === turn) said = 'Couldn’t look just now. Press Enter to try the whole page.'; }
		}, 160);
	}
	/** What Enter opens while the cursor is in the box. */
	const first = $derived(exact ?? groups[0]?.rows[0]?.href);
	const links = () => [...(box?.querySelectorAll<HTMLAnchorElement>('.results a') ?? [])];
	function keys(e: KeyboardEvent) {
		// One press closes it; by itself a search box would only be emptied by the first.
		if (e.key === 'Escape') { e.preventDefault(); open = false; return; }
		const all = links(), i = all.indexOf(document.activeElement as HTMLAnchorElement), input = box?.querySelector('input');
		// Typing goes on in the box from any row.
		if (i >= 0 && (e.key.length === 1 || e.key === 'Backspace') && !e.ctrlKey && !e.metaKey && !e.altKey && e.key !== ' ') return input?.focus();
		if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
		e.preventDefault();
		// The first row is marked while the cursor is in the box, so the first press down goes on from there.
		const from = i < 0 ? all.findIndex((a) => a.classList.contains('first')) : i, to = e.key === 'ArrowDown' ? from + 1 : i < 0 ? -1 : i - 1;
		if (to < 0) input?.focus(); else all[Math.min(to, all.length - 1)]?.focus();
	}
	function go(e: SubmitEvent) {
		// A whole code or number goes straight there; else the first thing found; else the page answers.
		if (!first) return;
		e.preventDefault();
		const row = links().find((a) => a.classList.contains('first'));
		if (row) return row.click();
		chosen = true;
		void goto(first);
	}
</script>

<svelte:window onkeydown={(e) => { if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); open = !open; } }} />

<dialog bind:this={box} class="find-box" aria-label="Find" onclose={() => (open = false)} onclick={(e) => { if (e.target === box) open = false; }} onkeydown={keys}>
	<form action="/admin/find" method="GET" role="search" onsubmit={go}>
		<label for="find-box-q"><Icon name="search" /><span class="visually-hidden">Find</span></label>
		<input id="find-box-q" name="q" type="search" maxlength="100" autocomplete="off" placeholder={words ? `Find ${words}` : 'Find'} bind:value={typed} oninput={look} />
	</form>
	<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
	<div class="results" onclick={pick}>
		<FoundList {groups} {first} />
		<p class="muted said" aria-live="polite">{said}</p>
	</div>
	{#if groups.length}<p class="keys muted"><span><kbd>↑</kbd> <kbd>↓</kbd> choose</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span></p>{/if}
</dialog>

<style>
	/* A big box in the middle of the page, a fifth of the way down, that grows as things are found (DESIGN.md, "Find"). */
	.find-box { width: min(44rem, calc(100vw - 2rem)); max-width: none; max-height: min(40rem, 72vh); margin: 16vh auto auto; padding: 0; border: 1px solid var(--line-strong); border-radius: calc(var(--radius-lg) + var(--space-1)); background: var(--panel); color: var(--text); box-shadow: var(--shadow-2); overflow: hidden; }
	.find-box[open] { display: flex; flex-direction: column; animation: arrive var(--fast) var(--ease); }
	.find-box::backdrop { background: rgb(0 0 0 / 0.35); }
	@keyframes arrive { from { opacity: 0; transform: scale(0.98); } }
	form { flex: none; display: flex; align-items: center; gap: var(--space-4); padding: 0 var(--space-5); }
	form label { display: flex; margin: 0; color: var(--muted); }
	form label :global(.icon) { width: 1.5rem; height: 1.5rem; }
	/* The box itself is the field: its edge is the dialog's, and the cursor shows where the typing goes. */
	input, input:focus-visible { flex: 1; min-width: 0; max-width: none; height: 4.25rem; padding: 0; border: 0; border-radius: 0; outline: 0; box-shadow: none; background: none; font-size: var(--text-xl); }
	input::placeholder { text-overflow: ellipsis; }
	input::-webkit-search-cancel-button { display: none; }
	.results { flex: 1; min-height: 0; overflow-y: auto; padding: 0 var(--space-3); scroll-padding: var(--space-7) 0 var(--space-3); }
	.results:has(:global(section)), .results:has(.said:not(:empty)) { padding-bottom: var(--space-3); border-top: 1px solid var(--line); }
	.said:empty { display: none; }
	.said { margin: var(--space-4) var(--space-3) var(--space-2); }
	.results :global(a) { flex-wrap: nowrap; min-height: 2.75rem; transition: none; }
	.results :global(a .muted) { flex: none; max-width: 45%; margin-left: auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	/* The one row Enter opens: the first, or the one the arrows went to. */
	.results :global(a:focus), .find-box:has(input:focus) .results :global(a.first) { outline: 0; background: var(--accent); color: var(--on-accent); }
	.results :global(a:focus .muted), .find-box:has(input:focus) .results :global(a.first .muted) { color: inherit; }
	.keys { flex: none; max-width: none; display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); margin: 0; padding: var(--space-3) var(--space-5); border-top: 1px solid var(--line); font-size: var(--text-xs); }
	.keys kbd { font: inherit; font-weight: var(--w-emph); }
	@media (hover: none) { .keys { display: none; } }
	@media (max-width: 40rem) {
		.find-box { max-height: calc(100dvh - 6rem); margin-top: var(--space-6); }
		form { padding: 0 var(--space-4); }
		input, input:focus-visible { height: 3.5rem; font-size: var(--text-lg); }
	}
	@media (prefers-reduced-motion: reduce) { .find-box[open] { animation: none; } }
</style>
