<!-- @component
"Find" over any page: Ctrl K (or ⌘ K) opens it, arrow keys and Enter go to what was found. Without JavaScript the
link that opens it leads to the page of the same name.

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
	import { afterNavigate } from '$app/navigation';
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
	afterNavigate(() => { open = false; });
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
	const links = () => [...(box?.querySelectorAll<HTMLAnchorElement>('.results a') ?? [])];
	function keys(e: KeyboardEvent) {
		// One press closes it; by itself a search box would only be emptied by the first.
		if (e.key === 'Escape') { e.preventDefault(); open = false; return; }
		if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
		const all = links(), i = all.indexOf(document.activeElement as HTMLAnchorElement), to = e.key === 'ArrowDown' ? i + 1 : i - 1;
		e.preventDefault();
		if (to < 0) box?.querySelector('input')?.focus(); else all[Math.min(to, all.length - 1)]?.focus();
	}
	function go(e: SubmitEvent) {
		// A whole code or number goes straight there; else the first thing found; else the page answers.
		const first = links()[0]?.getAttribute('href');
		if (!exact && !first) return;
		e.preventDefault();
		location.assign(exact ?? first!);
	}
</script>

<svelte:window onkeydown={(e) => { if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); open = !open; } }} />

<dialog bind:this={box} class="find-box" aria-label="Find" onclose={() => (open = false)} onclick={(e) => { if (e.target === box) open = false; }} onkeydown={keys}>
	<form action="/admin/find" method="GET" role="search" onsubmit={go}>
		<label class="visually-hidden" for="find-box-q">Find</label>
		<input id="find-box-q" name="q" type="search" maxlength="100" autocomplete="off" placeholder={words ? `Find ${words}` : 'Find'} bind:value={typed} oninput={look} />
	</form>
	<div class="results">
		<FoundList {groups} />
		<p class="muted said" aria-live="polite">{said}</p>
	</div>
</dialog>

<style>
	.find-box { width: min(38rem, calc(100vw - 2rem)); max-height: min(36rem, calc(100vh - 6rem)); margin: 4rem auto auto; padding: 0; border: 1px solid var(--line-strong); border-radius: var(--radius-card); background: var(--panel); color: var(--text); box-shadow: var(--shadow-2); overflow: hidden; }
	.find-box[open] { display: flex; flex-direction: column; }
	.find-box::backdrop { background: rgb(0 0 0 / 0.35); }
	form { padding: var(--space-3); border-bottom: 1px solid var(--line); }
	input { width: 100%; max-width: none; }
	.results { overflow-y: auto; padding: 0 var(--space-2) var(--space-2); }
	.said:empty { display: none; }
	.said { margin: var(--space-3); }
</style>
